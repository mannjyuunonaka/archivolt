import {
  db,
  CLIP_MODEL_VERSION,
  expandDescendantTagIds,
} from '../db.ts';
import {
  ensureVectorIndexLoaded,
  dotProductVectorSlot,
} from '../aiEngine.ts';
import {
  translateVisualQueryToClipEnglish,
  computeClipTextQueryEmbedding,
} from '../clipTextEncoder.ts';
import {
  SIGLIP2_MODEL_VERSION,
  getActiveEmbeddingModelId,
  getModelSpec,
  isEmbeddingModelFilesReady,
} from '../aiModels.ts';
import { embedSiglip2TextInWorker } from '../siglip2Client.ts';
import {
  SQLITE_IN_CHUNK_SIZE,
  type AiMatchSource,
  type HybridTagSearchHit,
  type HybridTagSearchOptions,
  type HybridTagSearchResult,
  type MatchedTagDescriptor,
  type SmartFilterSets,
  type TagVisualPrototypes,
} from './types.ts';
import { parseQueryAndMatchTags } from './queryParser.ts';
import {
  ensureMatchedTagsEmbeddedOnGpu,
  computeTagVisualPrototypes,
} from './prototypeCache.ts';
import { scoreContrastivePrototype } from './contrastiveScoring.ts';
import {
  loadRejectedFileIdsForMatchedTags,
  loadWdTagScoresForMatchedTags,
  resolveExclusiveSiblingNegatives,
} from './wdAndNegatives.ts';

export function queryFileIdsHavingAnyTag(tagIds: number[]): Set<number> {
  const result = new Set<number>();
  if (tagIds.length === 0) return result;
  const uniqueIds = Array.from(new Set(tagIds));
  for (let i = 0; i < uniqueIds.length; i += SQLITE_IN_CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
    const ph = chunk.map(() => '?').join(',');
    const stmt = db.prepare(`SELECT DISTINCT file_id FROM file_tags WHERE tag_id IN (${ph})`);
    for (const r of stmt.iterate(...chunk) as IterableIterator<{ file_id: number }>) {
      result.add(r.file_id);
    }
  }
  return result;
}

export function loadOptionalFilterSets(options: {
  untaggedOnly: boolean;
  favoriteOnly: boolean;
  includeTagIds: number[];
  excludeTagIds: number[];
  includeMode: 'AND' | 'OR';
  recursive: boolean;
  folderId: number | null;
}): SmartFilterSets {
  let taggedFileIds: Set<number> | null = null;
  let favoriteFileIds: Set<number> | null = null;
  let allowedIncludeFileIds: Set<number> | null = null;
  let excludedTagFileIds: Set<number> | null = null;
  let folderAllowedFileIds: Set<number> | null = null;

  if (options.untaggedOnly) {
    taggedFileIds = new Set<number>();
    const rows = db
      .prepare('SELECT DISTINCT file_id FROM file_tags')
      .all() as Array<{ file_id: number }>;
    for (const r of rows) taggedFileIds.add(r.file_id);
  }

  if (options.favoriteOnly) {
    favoriteFileIds = new Set<number>();
    const rows = db
      .prepare(
        "SELECT id FROM files WHERE is_deleted = 0 AND media_type = 'image' AND is_favorite = 1"
      )
      .all() as Array<{ id: number }>;
    for (const r of rows) favoriteFileIds.add(r.id);
  }

  if (!options.untaggedOnly && options.includeTagIds.length > 0) {
    if (options.includeMode === 'AND') {
      const branchSets = options.includeTagIds.map((tid) => {
        const expanded = options.recursive ? expandDescendantTagIds([tid]) : [tid];
        return queryFileIdsHavingAnyTag(expanded);
      });
      branchSets.sort((a, b) => a.size - b.size);
      const intersected = new Set<number>();
      for (const fid of branchSets[0]) {
        if (branchSets.every((s) => s.has(fid))) {
          intersected.add(fid);
        }
      }
      allowedIncludeFileIds = intersected;
    } else {
      const expanded = options.recursive
        ? expandDescendantTagIds(options.includeTagIds)
        : options.includeTagIds;
      allowedIncludeFileIds = queryFileIdsHavingAnyTag(expanded);
    }
  }

  if (options.excludeTagIds.length > 0) {
    const expandedExclude = options.recursive
      ? expandDescendantTagIds(options.excludeTagIds)
      : options.excludeTagIds;
    excludedTagFileIds = queryFileIdsHavingAnyTag(expandedExclude);
  }

  if (options.folderId !== null && options.folderId > 0) {
    folderAllowedFileIds = new Set<number>();
    const rows = db
      .prepare(
        "SELECT id FROM files WHERE is_deleted = 0 AND media_type = 'image' AND folder_id = ?"
      )
      .all(options.folderId) as Array<{ id: number }>;
    for (const r of rows) folderAllowedFileIds.add(r.id);
  }

  return {
    taggedFileIds,
    favoriteFileIds,
    allowedIncludeFileIds,
    excludedTagFileIds,
    folderAllowedFileIds,
  };
}

export function computeAlreadyMatchedFileSet(
  matchedTags: MatchedTagDescriptor[],
  taggedFileSetsByTag: Map<number, Set<number>>
): Set<number> {
  if (matchedTags.length === 0) return new Set<number>();
  if (matchedTags.length === 1) {
    return new Set(taggedFileSetsByTag.get(matchedTags[0].id) || []);
  }
  // For multi-tag queries, an image is considered "already matched" if it has ALL searched tags
  const sets = matchedTags.map((t) => taggedFileSetsByTag.get(t.id) || new Set<number>());
  sets.sort((a, b) => a.size - b.size);
  const intersection = new Set<number>();
  for (const fid of sets[0]) {
    if (sets.every((s) => s.has(fid))) {
      intersection.add(fid);
    }
  }
  return intersection;
}

/**
 * Executes unified Tag-Visual Prototype + CLIP Text hybrid search across the in-memory
 * normalized vector index, honoring `includeAlreadyTagged`, `untaggedOnly`, and `favoriteOnly`.
 */
export async function executeHybridTagAiSearch(
  options: HybridTagSearchOptions
): Promise<HybridTagSearchResult> {
  const {
    rawQuery,
    limit,
    threshold,
    untaggedOnly,
    favoriteOnly,
    includeAlreadyTagged,
    includeTagIds = [],
    excludeTagIds = [],
    includeMode = 'AND',
    recursive = true,
    folderId = null,
  } = options;

  const activeModelId = getActiveEmbeddingModelId();
  const useSiglip2 =
    activeModelId === SIGLIP2_MODEL_VERSION && isEmbeddingModelFilesReady(SIGLIP2_MODEL_VERSION);
  const effectiveModelId = useSiglip2 ? SIGLIP2_MODEL_VERSION : CLIP_MODEL_VERSION;
  const spec = getModelSpec(effectiveModelId);

  const idx = ensureVectorIndexLoaded(effectiveModelId, spec.dim);
  const parsed = parseQueryAndMatchTags(rawQuery, excludeTagIds, idx);

  let autoEmbeddedCount = 0;
  if (parsed.matchedTags.length > 0) {
    autoEmbeddedCount = await ensureMatchedTagsEmbeddedOnGpu(
      parsed.matchedTags,
      parsed.taggedFileSetsByTag,
      idx,
      effectiveModelId
    );
  }

  const prototypes: TagVisualPrototypes[] = [];
  const posProtoByTagId = new Map<number, TagVisualPrototypes>();
  for (const tag of parsed.matchedTags) {
    const proto = computeTagVisualPrototypes(tag, idx, parsed.taxonomy);
    if (proto) {
      prototypes.push(proto);
      posProtoByTagId.set(tag.id, proto);
    }
  }

  const explicitNegativePrototypes: TagVisualPrototypes[] = [];
  const explicitNegativeFileIds = new Set<number>();
  for (const negTag of parsed.explicitNegativeTags) {
    const negSet = parsed.explicitNegativeFileSetsByTag.get(negTag.id);
    if (negSet) {
      for (const fid of negSet) explicitNegativeFileIds.add(fid);
    }
    const negProto = computeTagVisualPrototypes(negTag, idx, parsed.taxonomy);
    if (negProto) explicitNegativePrototypes.push(negProto);
  }

  const { rejectedFileIdsByTag, hardRejectedFileIds } = loadRejectedFileIdsForMatchedTags(
    parsed.matchedTags
  );
  const { usedWdTagger, wdScoreByFileId } = loadWdTagScoresForMatchedTags(
    parsed.matchedTags,
    parsed.allTags
  );

  const {
    negProtoByPosTagId,
    hardExclusiveExcludedFileIds,
    softConflictingSiblingFileIds,
    negativeTagsSummary,
    reviewedNegativeSampleCount,
  } = resolveExclusiveSiblingNegatives({
    allTags: parsed.allTags,
    taxonomy: parsed.taxonomy,
    descendantMap: parsed.descendantMap,
    matchedTags: parsed.matchedTags,
    explicitNegativeTags: parsed.explicitNegativeTags,
    taggedFileSetsByTag: parsed.taggedFileSetsByTag,
    explicitNegativeFileSetsByTag: parsed.explicitNegativeFileSetsByTag,
    rejectedFileIdsByTag,
    posProtoByTagId,
    idx,
  });

  const hasUsablePrototypes = prototypes.length > 0;
  const clipTransCheck = parsed.clipVisualQuery
    ? translateVisualQueryToClipEnglish(parsed.clipVisualQuery)
    : { englishPrompt: '', wasTranslated: false };
  const clipIsAscii = /^[\x20-\x7E]+$/.test(parsed.clipVisualQuery);

  // Build positive-only cleaned text queries (never embed raw `-negTag` or `#`/`tag:` prefixes).
  // Skip SigLIP 2 text encoding on pure explicit `#`/`tag:` queries when usable prototypes exist.
  const siglipEffectiveTextQuery = parsed.hasExplicitVisualText
    ? parsed.clipVisualQuery || parsed.positiveTextQuery
    : parsed.positiveTextQuery;
  const clipEffectiveTextQuery = parsed.clipVisualQuery || parsed.positiveTextQuery;

  const shouldRunTextEncoder = useSiglip2
    ? siglipEffectiveTextQuery.length > 0 &&
      (!hasUsablePrototypes ||
        parsed.hasExplicitVisualText ||
        !parsed.allPositiveTokensExplicitTag)
    : clipEffectiveTextQuery.length > 0 &&
      (!hasUsablePrototypes ||
        (parsed.clipVisualQuery.length > 0 &&
          (parsed.hasExplicitVisualText || clipTransCheck.wasTranslated || clipIsAscii)));

  let textEmbedding: Float32Array | null = null;
  let negTextEmbedding: Float32Array | null = null;
  let translatedPrompt = '';
  let wasTranslated = false;
  let providerLabel = hasUsablePrototypes
    ? `Tag Visual Prototype (${spec.displayName})`
    : spec.displayName;

  if (shouldRunTextEncoder) {
    if (useSiglip2) {
      const siglipRes = await embedSiglip2TextInWorker(siglipEffectiveTextQuery);
      textEmbedding = siglipRes.embedding;
      translatedPrompt = siglipEffectiveTextQuery;
      wasTranslated = false;
      providerLabel = hasUsablePrototypes
        ? `Tag Prototype + ${siglipRes.provider}`
        : siglipRes.provider;
    } else {
      const textResult = await computeClipTextQueryEmbedding(clipEffectiveTextQuery);
      textEmbedding = textResult.embedding;
      translatedPrompt = textResult.englishPrompt;
      wasTranslated = textResult.wasTranslated;
      providerLabel = hasUsablePrototypes
        ? `Tag Prototype + ${textResult.provider}`
        : textResult.provider;
    }
  } else {
    translatedPrompt = parsed.matchedTags.map((t) => `#${t.name}`).join(' ');
    wasTranslated = false;
  }

  if (parsed.negativeVisualQuery.length > 0) {
    if (useSiglip2) {
      const negSiglip = await embedSiglip2TextInWorker(parsed.negativeVisualQuery);
      negTextEmbedding = negSiglip.embedding;
    } else {
      const negClip = await computeClipTextQueryEmbedding(parsed.negativeVisualQuery);
      negTextEmbedding = negClip.embedding;
    }
  }

  const tScanStart = performance.now();
  const {
    taggedFileIds,
    favoriteFileIds,
    allowedIncludeFileIds,
    excludedTagFileIds,
    folderAllowedFileIds,
  } = loadOptionalFilterSets({
    untaggedOnly,
    favoriteOnly,
    includeTagIds,
    excludeTagIds,
    includeMode,
    recursive,
    folderId,
  });
  const alreadyMatchedFileIds = computeAlreadyMatchedFileSet(
    parsed.matchedTags,
    parsed.taggedFileSetsByTag
  );

  const candidateCap = Math.min(Math.max(limit, 80), 300);
  const topIds = new Int32Array(candidateCap);
  const topScores = new Float32Array(candidateCap);
  const topAlreadyMatched = new Uint8Array(candidateCap);
  let topSize = 0;
  let minTopIdx = 0;
  let minTopScore = threshold;
  let alreadyTaggedExcludedCount = 0;
  let exclusiveSiblingExcludedCount = 0;
  let rejectedExcludedCount = 0;

  const { count, fileIds, vectors, dimension } = idx;
  const protoCount = prototypes.length;
  const negProtoPairs = prototypes.map((p) => negProtoByPosTagId.get(p.tagId) ?? null);
  const expNegCount = explicitNegativePrototypes.length;

  for (let slot = 0; slot < count; slot++) {
    const fid = fileIds[slot];

    if (taggedFileIds && taggedFileIds.has(fid)) continue;
    if (favoriteFileIds && !favoriteFileIds.has(fid)) continue;
    if (allowedIncludeFileIds && !allowedIncludeFileIds.has(fid)) continue;
    if (excludedTagFileIds && excludedTagFileIds.has(fid)) continue;
    if (folderAllowedFileIds && !folderAllowedFileIds.has(fid)) continue;
    if (explicitNegativeFileIds.has(fid)) continue;
    if (hardRejectedFileIds.has(fid)) {
      rejectedExcludedCount++;
      continue;
    }
    if (hardExclusiveExcludedFileIds.has(fid)) {
      exclusiveSiblingExcludedCount++;
      continue;
    }

    const base = slot * dimension;
    let combinedProtoScore = 0;

    if (hasUsablePrototypes) {
      let minProtoScore = Infinity;
      let sumProtoScore = 0;

      for (let p = 0; p < protoCount; p++) {
        const cal = scoreContrastivePrototype(
          vectors,
          base,
          dimension,
          prototypes[p],
          negProtoPairs[p]
        );
        if (cal < minProtoScore) minProtoScore = cal;
        sumProtoScore += cal;
      }

      combinedProtoScore =
        protoCount === 1
          ? sumProtoScore
          : 0.55 * minProtoScore + 0.45 * (sumProtoScore / protoCount);
    }

    let textSim = 0;
    if (textEmbedding) {
      const rawTextDot = dotProductVectorSlot(textEmbedding, vectors, base, dimension);
      // Calibrate SigLIP 2 text-image cosine (~0.08..0.22) into the UI threshold scale (~0.15..0.35)
      textSim = useSiglip2
        ? Math.min(0.99, Math.max(0, 0.21 + (rawTextDot - 0.11) * 1.6))
        : rawTextDot;
    }

    let finalScore: number;
    if (hasUsablePrototypes && textEmbedding) {
      const protoWeight = parsed.hasExplicitVisualText ? 0.62 : 0.78;
      finalScore = protoWeight * combinedProtoScore + (1 - protoWeight) * textSim;
      if (parsed.hasExplicitVisualText && textSim < 0.14) {
        finalScore *= 0.85;
      }
    } else if (hasUsablePrototypes) {
      finalScore = combinedProtoScore;
    } else {
      finalScore = textSim;
    }

    // Apply explicit -tag negative visual prototype penalty to untagged/non-excluded candidates
    if (expNegCount > 0) {
      let maxExpNegSim = -Infinity;
      for (let n = 0; n < expNegCount; n++) {
        const np = explicitNegativePrototypes[n];
        const cSim = dotProductVectorSlot(np.centroid, vectors, base, dimension);
        let mSub = np.subPrototypes.length > 0 ? -Infinity : cSim;
        for (let k = 0; k < np.subPrototypes.length; k++) {
          const s = dotProductVectorSlot(np.subPrototypes[k], vectors, base, dimension);
          if (s > mSub) mSub = s;
        }
        const sim = 0.35 * cSim + 0.65 * mSub;
        if (sim > maxExpNegSim) maxExpNegSim = sim;
      }
      if (maxExpNegSim > 0.56) {
        finalScore = Math.max(0, finalScore - (maxExpNegSim - 0.56) * 0.85);
      }
    }

    // Apply explicit -text negative embedding penalty
    if (negTextEmbedding) {
      const rawNegTextDot = dotProductVectorSlot(negTextEmbedding, vectors, base, dimension);
      const negTextSim = useSiglip2
        ? Math.min(0.99, Math.max(0, 0.21 + (rawNegTextDot - 0.11) * 1.6))
        : rawNegTextDot;
      if (negTextSim > 0.18) {
        finalScore = Math.max(0, finalScore - (negTextSim - 0.18) * 0.75);
      }
    }

    // Fuse cached WD-EVA02 tagger prediction score for matched target tags
    const wdRawScore = wdScoreByFileId.get(fid) ?? 0;
    if (wdRawScore > 0) {
      const wdBoost = Math.min(0.18, 0.05 + wdRawScore * 0.14);
      finalScore = Math.min(0.99, finalScore + wdBoost);
    }

    // Auto-inferred sibling (soft exclusivity): demote items already tagged with a rarely co-occurring sibling
    if (softConflictingSiblingFileIds.has(fid)) {
      finalScore = Math.max(0, finalScore - 0.06);
    }

    const isAlreadyTagged = alreadyMatchedFileIds.has(fid);
    if (!includeAlreadyTagged && isAlreadyTagged) {
      if (finalScore >= threshold) {
        alreadyTaggedExcludedCount++;
      }
      continue;
    }

    // Confirmed tagged items get a mild Bayesian affinity prior when included
    const effectiveScore = isAlreadyTagged
      ? Math.min(0.99, finalScore + 0.035)
      : finalScore;

    if (effectiveScore < minTopScore) continue;

    if (topSize < candidateCap) {
      topIds[topSize] = fid;
      topScores[topSize] = effectiveScore;
      topAlreadyMatched[topSize] = isAlreadyTagged ? 1 : 0;
      topSize++;
      if (topSize === candidateCap) {
        minTopIdx = 0;
        minTopScore = topScores[0];
        for (let k = 1; k < candidateCap; k++) {
          if (topScores[k] < minTopScore) {
            minTopScore = topScores[k];
            minTopIdx = k;
          }
        }
      }
    } else {
      topIds[minTopIdx] = fid;
      topScores[minTopIdx] = effectiveScore;
      topAlreadyMatched[minTopIdx] = isAlreadyTagged ? 1 : 0;
      minTopIdx = 0;
      minTopScore = topScores[0];
      for (let k = 1; k < candidateCap; k++) {
        if (topScores[k] < minTopScore) {
          minTopScore = topScores[k];
          minTopIdx = k;
        }
      }
    }
  }

  const matchSourceDefault: AiMatchSource =
    hasUsablePrototypes && textEmbedding
      ? 'hybrid'
      : hasUsablePrototypes
        ? 'visual_tag_candidate'
        : 'clip_text';

  const hits: HybridTagSearchHit[] = [];
  for (let k = 0; k < topSize; k++) {
    const isAlready = topAlreadyMatched[k] === 1;
    hits.push({
      fileId: topIds[k],
      similarity: Math.min(1, Math.max(-1, topScores[k])),
      alreadyMatchedTag: isAlready,
      matchSource: isAlready ? 'tag_and_visual' : matchSourceDefault,
    });
  }
  hits.sort((a, b) => b.similarity - a.similarity);

  const searchElapsedMs = +(performance.now() - tScanStart).toFixed(2);
  const protoByTagId = new Map(prototypes.map((p) => [p.tagId, p.sampleCount]));

  const finalMatches = hits.slice(0, limit);
  let wdMatchedCount = 0;
  for (const h of finalMatches) {
    if ((wdScoreByFileId.get(h.fileId) ?? 0) > 0) {
      wdMatchedCount++;
    }
  }

  return {
    matches: finalMatches,
    matchedTags: parsed.matchedTags.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      parent_id: t.parent_id,
      matchType: t.matchType,
      taggedCount: t.descendantFileCount,
      indexedSampleCount: protoByTagId.get(t.id) ?? t.indexedVectorCount,
    })),
    negativeTags: negativeTagsSummary,
    exclusiveSiblingExcludedCount,
    rejectedExcludedCount,
    reviewedNegativeSampleCount,
    usedNegativeLearning: Boolean(
      negativeTagsSummary.length > 0 ||
        negTextEmbedding ||
        hardRejectedFileIds.size > 0 ||
        reviewedNegativeSampleCount > 0
    ),
    usedWdTagger,
    wdMatchedCount,
    translatedPrompt,
    wasTranslated,
    provider: providerLabel,
    indexedCount: count,
    searchElapsedMs,
    autoEmbeddedCount,
    alreadyTaggedExcludedCount,
    includeAlreadyTagged,
    usedTagPrototypes: hasUsablePrototypes,
    usedClipText: Boolean(textEmbedding),
  };
}
