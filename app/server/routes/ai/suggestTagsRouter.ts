import express from 'express';
import {
  db,
  getDbChangeStamp,
  upsertFileAiTagsBatch,
  getFileAiTags,
  getJapaneseSynonymsForWdTag,
  type WdPredictedTag,
} from '../../db.ts';
import {
  resolveSsdThumbnailAbsPath,
  ensureVectorIndexLoaded,
  getOrComputeSingleFileEmbedding,
  searchSimilarByCosine,
} from '../../aiEngine.ts';
import {
  scoreCandidateTagsWithContrastivePrototypes,
  parseTagAliases,
} from '../../tagAiSearch.ts';
import {
  INFERRED_MEDIA_DOMAIN_MIN_CONFIDENCE,
  STYLE_DEBIASED_FACETS,
  buildTagTaxonomyIndex,
  resolveConfirmedDomainsFromTags,
  detectFileTaxonomyGuidance,
  type MediaDomain,
  type TagFacetRole,
} from '../../tagTaxonomy.ts';
import {
  getOrBuildDomainCenteringCache,
  inferFileMediaDomain,
  searchSimilarContentDebiased,
} from '../../aiDomainCentering.ts';
import { getWdCorrelationLookup } from '../../wdCorrelationLearner.ts';
import {
  accumulateStackDedupedKnnVotes,
  applyIdfDampingToVotes,
  applyPrototypeContrastiveBoost,
  applyExclusiveCategoryCompetition,
  applyMediaScopeAdjustment,
  evaluateWdTagFusion,
  evaluateLearnedWdCorrelationWeight,
  selectFacetBalancedSuggestions,
  type TagVoteBucket,
} from '../../aiTagSuggestScoring.ts';
import { SIGLIP2_MODEL_VERSION } from '../../aiModels.ts';
import {
  WD_TAGGER_MODEL_VERSION,
  isWdTaggerModelReady,
  predictWdTagsInWorker,
} from '../../wdTaggerClient.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';
import { getErrorMessage } from '../utils.ts';
import {
  chunkForSqliteIn,
  resolveEffectiveEmbeddingModelId,
  parsePositiveFileIdParam,
  sendInvalidFileIdResponse,
} from './aiSharedState.ts';

const router = express.Router();

// 5. AI Auto-Tag Candidate Suggestions API (v3: Multi-Model + Style-Debiased Cross-Domain + WD-PMI + Deep Exclusivity + Facet Guide)
router.get('/ai/suggest-tags/:fileId', async (req, res) => {
  const t0 = performance.now();
  try {
    const fileId = parsePositiveFileIdParam(req.params.fileId);
    if (fileId === null) {
      sendInvalidFileIdResponse(req, res);
      return;
    }

    const effectiveModelId = resolveEffectiveEmbeddingModelId();
    const isSiglip2Active = effectiveModelId === SIGLIP2_MODEL_VERSION;
    const defaultMinSim = isSiglip2Active ? 0.55 : 0.6;

    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(24, Math.floor(rawLimit)))
      : 10;

    const rawNeighbors = Number(req.query.neighbors);
    const neighbors = Number.isFinite(rawNeighbors)
      ? Math.max(5, Math.min(50, Math.floor(rawNeighbors)))
      : 20;

    const rawMinSim = Number(req.query.minSim);
    const minSim = Number.isFinite(rawMinSim)
      ? Math.max(0.35, Math.min(0.95, rawMinSim))
      : defaultMinSim;

    const targetRow = db
      .prepare(
        'SELECT id, media_type, thumbnail_path, file_hash, content_hash FROM files WHERE id = ? AND is_deleted = 0'
      )
      .get(fileId) as
      | {
          id: number;
          media_type: string;
          thumbnail_path: string | null;
          file_hash: string;
          content_hash: string | null;
        }
      | undefined;

    if (!targetRow || targetRow.media_type !== 'image') {
      res.json({ ok: true, fileId, neighborCount: 0, elapsedMs: 0, suggestions: [] });
      return;
    }

    const queryVec = await getOrComputeSingleFileEmbedding(targetRow, effectiveModelId);
    if (!queryVec) {
      res.json({ ok: true, fileId, neighborCount: 0, elapsedMs: 0, suggestions: [] });
      return;
    }

    const simResult = searchSimilarByCosine(
      queryVec,
      fileId,
      neighbors,
      minSim,
      effectiveModelId
    );
    if (simResult.matches.length === 0 && !isWdTaggerModelReady()) {
      res.json({
        ok: true,
        fileId,
        neighborCount: 0,
        elapsedMs: +(performance.now() - t0).toFixed(1),
        suggestions: [],
      });
      return;
    }

    // Build taxonomy index (respecting deep exclusive ancestors, facet inheritance, media scope/domain & duplicate names)
    const allTags = db
      .prepare(
        'SELECT id, name, color, parent_id, is_category, is_exclusive, description, aliases, facet_role, media_scope, media_domain FROM tags'
      )
      .all() as Array<{
      id: number;
      name: string;
      color: string;
      parent_id: number | null;
      is_category: number;
      is_exclusive?: number;
      description?: string;
      aliases?: string;
      facet_role?: string;
      media_scope?: string;
      media_domain?: string;
    }>;
    const tagDict = new Map(allTags.map((t) => [t.id, t]));
    const taxonomy = buildTagTaxonomyIndex(allTags);

    const attachedRows = db
      .prepare('SELECT tag_id FROM file_tags WHERE file_id = ?')
      .all(fileId) as Array<{ tag_id: number }>;
    const attachedTagIdSet = new Set<number>(attachedRows.map((r) => r.tag_id));

    const excludeDescendantSubtree = (rootId: number, out: Set<number>) => {
      const desc = taxonomy.descendantsByTagId.get(rootId) ?? [rootId];
      for (const did of desc) out.add(did);
    };

    const excludedTagIds = new Set<number>();
    for (const tid of attachedTagIdSet) {
      excludedTagIds.add(tid);
      const attachedMeta = taxonomy.byId.get(tid);

      // Deep multi-level exclusive branch exclusion (works across intermediate group folders)
      if (attachedMeta && attachedMeta.exclusiveAncestors.length > 0) {
        for (const link of attachedMeta.exclusiveAncestors) {
          const branchChildren = taxonomy.childrenByParent.get(link.exclusiveRootId) ?? [];
          for (const sibId of branchChildren) {
            if (sibId !== link.branchChildId) {
              excludeDescendantSubtree(sibId, excludedTagIds);
            }
          }
        }
      }

      let curParent = tagDict.get(tid)?.parent_id ?? null;
      let guard = 0;
      while (curParent !== null && guard++ < 32) {
        excludedTagIds.add(curParent);
        curParent = tagDict.get(curParent)?.parent_id ?? null;
      }
    }

    // Exclude rejected (negative feedback) suggestions for this file
    const rejectedRows = db
      .prepare('SELECT tag_id FROM file_ai_tag_rejections WHERE file_id = ?')
      .all(fileId) as Array<{ tag_id: number }>;
    let rejectedExcludedCount = 0;
    for (const r of rejectedRows) {
      if (!excludedTagIds.has(r.tag_id)) {
        excludedTagIds.add(r.tag_id);
        rejectedExcludedCount++;
      }
    }

    const categoryTagIds = new Set<number>();
    for (const t of allTags) {
      if (t.is_category === 1) categoryTagIds.add(t.id);
    }

    // Fetch WD-EVA02 predictions early so they can aid media domain inference too
    let wdTags: WdPredictedTag[] = [];
    if (isWdTaggerModelReady()) {
      try {
        const cachedWd = getFileAiTags(fileId, WD_TAGGER_MODEL_VERSION);
        if (cachedWd) {
          wdTags = cachedWd;
        } else {
          const thumbAbsPath = resolveSsdThumbnailAbsPath(targetRow);
          if (thumbAbsPath) {
            const predicted = await predictWdTagsInWorker([{ fileId, thumbAbsPath }]);
            if (predicted.length > 0) {
              wdTags = predicted[0].tags;
              upsertFileAiTagsBatch(WD_TAGGER_MODEL_VERSION, [{ fileId, tags: wdTags }]);
            }
          }
        }
      } catch (wdErr) {
        console.warn('[API] WD-EVA02 suggest-tags enrichment skipped:', wdErr);
      }
    }

    // Resolve media domain (confirmed tags win; otherwise soft centroid+WD inference)
    const confirmedDomains = resolveConfirmedDomainsFromTags(attachedTagIdSet, taxonomy);
    const activeIdx = ensureVectorIndexLoaded(effectiveModelId, queryVec.length);
    const domainCache = getOrBuildDomainCenteringCache(activeIdx, taxonomy, getDbChangeStamp());
    const inferredInfo =
      confirmedDomains.size === 0
        ? inferFileMediaDomain(queryVec, wdTags, domainCache)
        : { domain: null as MediaDomain | null, confidence: 0, scores: {} };

    const neighborIds = simResult.matches.map((m) => m.fileId);
    const simByFileId = new Map<number, number>(
      simResult.matches.map((m) => [m.fileId, m.similarity])
    );

    const stackIdByFileId = new Map<number, number | null>();
    const neighborLinks =
      neighborIds.length > 0
        ? (db
            .prepare(
              `SELECT ft.file_id, ft.tag_id, f.stack_id
               FROM file_tags ft
               INNER JOIN files f ON f.id = ft.file_id
               WHERE f.is_deleted = 0 AND ft.file_id IN (${neighborIds.map(() => '?').join(',')})`
            )
            .all(...neighborIds) as Array<{ file_id: number; tag_id: number; stack_id: number | null }>)
        : [];
    for (const link of neighborLinks) {
      if (!stackIdByFileId.has(link.file_id)) {
        stackIdByFileId.set(link.file_id, link.stack_id ?? null);
      }
    }

    // Channel A: Temperature-weighted raw kNN votes with stack_id deduplication
    const voteMap = accumulateStackDedupedKnnVotes({
      neighborLinks,
      simByFileId,
      stackIdByFileId,
      minSim,
      excludedTagIds,
      categoryTagIds,
      temperature: 0.1,
    });
    for (const bucket of voteMap.values()) {
      bucket.sources = new Set(['knn']);
    }

    // IDF damping helper (chunked IN <= 400)
    const applyIdfForVoteMap = (map: Map<number, TagVoteBucket>) => {
      const ids = Array.from(map.keys());
      if (ids.length === 0) return;
      const docCountByTagId = new Map<number, number>();
      for (const chunk of chunkForSqliteIn(ids)) {
        const ph = chunk.map(() => '?').join(',');
        const stmt = db.prepare(
          `SELECT ft.tag_id, COUNT(*) AS cnt
           FROM file_tags ft
           INNER JOIN files f ON f.id = ft.file_id
           WHERE f.is_deleted = 0 AND ft.tag_id IN (${ph})
           GROUP BY ft.tag_id`
        );
        for (const r of stmt.iterate(...chunk) as IterableIterator<{ tag_id: number; cnt: number }>) {
          docCountByTagId.set(r.tag_id, r.cnt);
        }
      }
      applyIdfDampingToVotes(map, docCountByTagId);
    };
    applyIdfForVoteMap(voteMap);

    // Channel B: Style-Debiased cross-domain kNN votes (only for camera/pose/costume/subject_scale)
    let usedStyleDebiasedKnn = false;
    const queryDomainForDebias: MediaDomain | null =
      confirmedDomains.size === 1
        ? Array.from(confirmedDomains)[0]
        : inferredInfo.confidence >= INFERRED_MEDIA_DOMAIN_MIN_CONFIDENCE
          ? inferredInfo.domain
          : null;

    if (queryDomainForDebias && domainCache.validDomainCount >= 2) {
      const debiasedHits = searchSimilarContentDebiased({
        queryVec,
        queryDomain: queryDomainForDebias,
        excludeFileId: fileId,
        idx: activeIdx,
        cache: domainCache,
        limit: neighbors,
        minSimilarity: 0.42,
      });
      if (debiasedHits.length > 0) {
        usedStyleDebiasedKnn = true;
        const dIds = debiasedHits.map((h) => h.fileId);
        const dSimByFile = new Map(debiasedHits.map((h) => [h.fileId, h.similarity]));
        const dLinks = db
          .prepare(
            `SELECT ft.file_id, ft.tag_id, f.stack_id
             FROM file_tags ft
             INNER JOIN files f ON f.id = ft.file_id
             WHERE f.is_deleted = 0 AND ft.file_id IN (${dIds.map(() => '?').join(',')})`
          )
          .all(...dIds) as Array<{ file_id: number; tag_id: number; stack_id: number | null }>;
        const dStackByFile = new Map<number, number | null>();
        const sharedFacetLinks: Array<{ file_id: number; tag_id: number }> = [];
        for (const l of dLinks) {
          if (!dStackByFile.has(l.file_id)) dStackByFile.set(l.file_id, l.stack_id ?? null);
          const meta = taxonomy.byId.get(l.tag_id);
          if (meta && meta.effectiveFacetRole && STYLE_DEBIASED_FACETS.has(meta.effectiveFacetRole)) {
            sharedFacetLinks.push(l);
          }
        }
        if (sharedFacetLinks.length > 0) {
          const debiasedVotes = accumulateStackDedupedKnnVotes({
            neighborLinks: sharedFacetLinks,
            simByFileId: dSimByFile,
            stackIdByFileId: dStackByFile,
            minSim: 0.42,
            excludedTagIds,
            categoryTagIds,
            temperature: 0.12,
          });
          applyIdfForVoteMap(debiasedVotes);
          for (const [tid, dbucket] of debiasedVotes.entries()) {
            const scaledWeight = dbucket.weightSum * 0.85;
            const prev = voteMap.get(tid);
            if (prev) {
              prev.weightSum += scaledWeight;
              prev.contentKnnWeightSum = (prev.contentKnnWeightSum ?? 0) + scaledWeight;
              prev.hitCount += Math.min(2, dbucket.hitCount);
              if (dbucket.maxSim > prev.maxSim) prev.maxSim = dbucket.maxSim;
              if (!prev.sources) prev.sources = new Set();
              prev.sources.add('cross_domain');
            } else {
              voteMap.set(tid, {
                weightSum: scaledWeight,
                knnWeightSum: 0,
                contentKnnWeightSum: scaledWeight,
                hitCount: dbucket.hitCount,
                maxSim: dbucket.maxSim,
                sources: new Set(['cross_domain']),
              });
            }
          }
        }
      }
    }

    // Channel C: WD-EVA02 fusion (expanded dictionary + learned PMI correlations)
    let usedWdPmiCorrelations = false;
    const isStrictPhoto = confirmedDomains.size === 1 && confirmedDomains.has('photo');
    const hasWorkCharAttached = Array.from(attachedTagIdSet).some(
      (tid) => taxonomy.byId.get(tid)?.effectiveFacetRole === 'work_character'
    );

    if (wdTags.length > 0) {
      const normalizeTagKey = (s: string) =>
        s.normalize('NFKC').trim().toLowerCase().replace(/_/g, ' ');
      const userTagsByKey = new Map<string, number[]>();
      for (const t of allTags) {
        if (t.is_category === 1 || excludedTagIds.has(t.id)) continue;
        const keys = [t.name, ...parseTagAliases(t.aliases)];
        for (const rawKey of keys) {
          const key = normalizeTagKey(rawKey);
          if (!key) continue;
          const list = userTagsByKey.get(key);
          if (list) list.push(t.id);
          else userTagsByKey.set(key, [t.id]);
        }
      }

      const wdCorrLookup = getWdCorrelationLookup();

      for (const wt of wdTags) {
        const fusion = evaluateWdTagFusion(wt);
        if (!fusion.accepted) continue;

        // Reduce anime character WD tag weight on confirmed real photos unless user explicitly tagged work_character
        const photoCharFactor =
          isStrictPhoto && wt.category === 'character' && !hasWorkCharAttached ? 0.4 : 1.0;

        const lookupKeys = [
          normalizeTagKey(wt.name),
          ...getJapaneseSynonymsForWdTag(wt.name).map(normalizeTagKey),
        ];
        const matchedIds = new Set<number>();
        for (const key of lookupKeys) {
          const ids = userTagsByKey.get(key);
          if (ids) {
            for (const id of ids) matchedIds.add(id);
          }
        }
        for (const tagId of matchedIds) {
          const w = fusion.weight * photoCharFactor;
          const prev = voteMap.get(tagId);
          if (prev) {
            prev.weightSum += w;
            prev.hitCount += fusion.hitIncrement;
            if (wt.score > prev.maxSim) prev.maxSim = wt.score;
            if (!prev.sources) prev.sources = new Set();
            prev.sources.add('wd_dict');
          } else {
            voteMap.set(tagId, {
              weightSum: w,
              knnWeightSum: 0,
              hitCount: fusion.hitIncrement,
              maxSim: wt.score,
              sources: new Set(['wd_dict']),
            });
          }
        }

        // Learned local PMI/Precision correlations (bounded per-tag <= 2.8)
        if (wdCorrLookup.size > 0 && wt.category !== 'rating') {
          const wdKey = normalizeTagKey(wt.name);
          const corrEntries = wdCorrLookup.get(wdKey);
          if (corrEntries) {
            for (const corr of corrEntries) {
              if (
                excludedTagIds.has(corr.tagId) ||
                categoryTagIds.has(corr.tagId) ||
                matchedIds.has(corr.tagId)
              ) {
                continue;
              }
              const learnedEval = evaluateLearnedWdCorrelationWeight(wt.score, corr);
              if (!learnedEval.accepted) continue;
              const adjWeight = learnedEval.weight * photoCharFactor;
              const prev = voteMap.get(corr.tagId);
              if (prev) {
                const alreadyLearned = prev.wdLearnedWeightSum ?? 0;
                const remainingCap = Math.max(0, 2.8 - alreadyLearned);
                if (remainingCap <= 0) continue;
                const applied = Math.min(remainingCap, adjWeight);
                prev.weightSum += applied;
                prev.wdLearnedWeightSum = alreadyLearned + applied;
                prev.hitCount += learnedEval.hitIncrement;
                if (wt.score > prev.maxSim) prev.maxSim = wt.score;
                if (!prev.sources) prev.sources = new Set();
                prev.sources.add('wd_pmi');
                usedWdPmiCorrelations = true;
              } else {
                const applied = Math.min(2.8, adjWeight);
                voteMap.set(corr.tagId, {
                  weightSum: applied,
                  knnWeightSum: 0,
                  wdLearnedWeightSum: applied,
                  hitCount: learnedEval.hitIncrement,
                  maxSim: wt.score,
                  sources: new Set(['wd_pmi']),
                });
                usedWdPmiCorrelations = true;
              }
            }
          }
        }
      }
    }

    // Apply media_scope filtering (hard exclude on confirmed domain, soft 0.45x on inferred domain)
    applyMediaScopeAdjustment({
      voteMap,
      taxonomy,
      confirmedDomains,
      inferredDomain: inferredInfo.domain,
      inferredConfidence: inferredInfo.confidence,
    });

    // 4. Blend contrastive visual prototype scores for top candidate tags (matched to effectiveModelId dim!)
    let usedContrastivePrototypes = false;
    const preProtoCandidates = Array.from(voteMap.entries())
      .sort((a, b) => b[1].weightSum - a[1].weightSum)
      .slice(0, 24)
      .map(([tagId]) => tagId);
    if (preProtoCandidates.length > 0) {
      const protoScores = scoreCandidateTagsWithContrastivePrototypes(
        fileId,
        queryVec,
        preProtoCandidates,
        24,
        effectiveModelId,
        taxonomy
      );
      if (protoScores.size > 0) {
        usedContrastivePrototypes = true;
        for (const [tagId, protoScore] of protoScores.entries()) {
          const bucket = voteMap.get(tagId);
          if (bucket) {
            applyPrototypeContrastiveBoost(bucket, protoScore);
          }
        }
      }
    }

    // 5. Deep multi-level exclusive competition
    applyExclusiveCategoryCompetition(voteMap, tagDict, taxonomy);

    // 6. Initial guidance (missing facets + exclusive conflicts + non-destructive hints)
    const locale = resolveRequestLocale(req);
    const preliminaryGuidance = detectFileTaxonomyGuidance({
      attachedTagIds: attachedTagIdSet,
      taxonomy,
      confirmedDomains,
      inferredDomain: inferredInfo.domain,
      inferredConfidence: inferredInfo.confidence,
      locale,
    });

    // 7. Facet-balanced selection so 1 facet does not crowd out pose/camera/costume
    const { suggestions, suggestionsByFacet } = selectFacetBalancedSuggestions({
      voteMap,
      taxonomy,
      missingFacets: preliminaryGuidance.missingFacets,
      limit,
      maxPerFacet: 4,
      locale,
    });

    // Populate AI visual subject_scale candidates for soft hint if applicable
    const aiVisualCandidatesByFacet: Partial<
      Record<TagFacetRole, Array<{ id: number; name: string; color: string; parentPath: string }>>
    > = {};
    const scaleGroup = suggestionsByFacet.find((g) => g.facetRole === 'subject_scale');
    if (scaleGroup && scaleGroup.items.length > 0) {
      aiVisualCandidatesByFacet.subject_scale = scaleGroup.items.map((it) => ({
        id: it.id,
        name: it.name,
        color: it.color,
        parentPath: it.parentPath,
      }));
    }

    const guidance = detectFileTaxonomyGuidance({
      attachedTagIds: attachedTagIdSet,
      taxonomy,
      confirmedDomains,
      inferredDomain: inferredInfo.domain,
      inferredConfidence: inferredInfo.confidence,
      aiVisualCandidatesByFacet,
      locale,
    });

    res.json({
      ok: true,
      fileId,
      neighborCount: simResult.matches.length,
      elapsedMs: +(performance.now() - t0).toFixed(1),
      suggestions,
      suggestionsByFacet,
      mediaContext: {
        confirmedDomains: Array.from(confirmedDomains),
        inferredDomain: inferredInfo.domain,
        inferredConfidence: inferredInfo.confidence,
        activeDomainCentroids: domainCache.validDomainCount,
      },
      guidance,
      wdTags,
      algorithm: {
        version: 'v3_facet_domain_wdpmi',
        activeModelId: effectiveModelId,
        usedStyleDebiasedKnn,
        usedWdPmiCorrelations,
        usedStackDedup: true,
        usedContrastivePrototypes,
        rejectedExcludedCount,
      },
    });
  } catch (err: unknown) {
    console.error('[API] GET /api/ai/suggest-tags/:fileId error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

// 5b. Negative feedback (reject / unreject) endpoints for AI tag suggestions
router.post('/ai/suggest-tags/:fileId/reject', (req, res) => {
  try {
    const fileId = Number(req.params.fileId);
    const tagId = Number(req.body?.tagId);
    if (!Number.isFinite(fileId) || fileId <= 0 || !Number.isFinite(tagId) || tagId <= 0) {
      res.status(400).json({
        error: pickLocale(
          resolveRequestLocale(req),
          '無効なファイルIDまたはタグIDです',
          'Invalid fileId or tagId'
        ),
      });
      return;
    }
    db.prepare(
      `INSERT OR REPLACE INTO file_ai_tag_rejections (file_id, tag_id, created_at)
       VALUES (?, ?, datetime('now'))`
    ).run(fileId, tagId);
    res.json({ ok: true, fileId, tagId });
  } catch (err: unknown) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.delete('/ai/suggest-tags/:fileId/reject/:tagId', (req, res) => {
  try {
    const fileId = Number(req.params.fileId);
    const tagId = Number(req.params.tagId);
    if (!Number.isFinite(fileId) || fileId <= 0 || !Number.isFinite(tagId) || tagId <= 0) {
      res.status(400).json({
        error: pickLocale(
          resolveRequestLocale(req),
          '無効なファイルIDまたはタグIDです',
          'Invalid fileId or tagId'
        ),
      });
      return;
    }
    const info = db
      .prepare('DELETE FROM file_ai_tag_rejections WHERE file_id = ? AND tag_id = ?')
      .run(fileId, tagId);
    res.json({ ok: true, fileId, tagId, deleted: info.changes > 0 });
  } catch (err: unknown) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

export default router;
