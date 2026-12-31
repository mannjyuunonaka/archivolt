import {
  db,
  getJapaneseSynonymsForWdTag,
  type WdPredictedTag,
} from '../db.ts';
import { WD_TAGGER_MODEL_VERSION } from '../wdTaggerClient.ts';
import { evaluateWdTagFusion } from '../aiTagSuggestScoring.ts';
import type { FlatVectorIndex } from '../aiEngine.ts';
import type { TagTaxonomyIndex } from '../tagTaxonomy.ts';
import { getCorrelatedWdNamesForTagIds } from '../wdCorrelationLearner.ts';
import {
  SQLITE_IN_CHUNK_SIZE,
  type MatchedTagDescriptor,
  type NegativeTagReason,
  type NegativeTagSummary,
  type TagNegativePrototype,
  type TagRow,
  type TagVisualPrototypes,
} from './types.ts';
import { parseTagAliases } from './queryParser.ts';
import { buildNegativePrototypeFromFileIds } from './prototypeCache.ts';
import { computeSiblingCooccurrenceRatio } from './contrastiveScoring.ts';

const AUTO_EXCLUSIVE_MAX_COOCCURRENCE = 0.05;
const AUTO_EXCLUSIVE_MIN_SAMPLES = 3;

export function normalizeWdTagKey(input: string): string {
  return input.normalize('NFKC').trim().toLowerCase().replace(/_/g, ' ');
}

export function loadRejectedFileIdsForMatchedTags(
  matchedTags: MatchedTagDescriptor[]
): {
  rejectedFileIdsByTag: Map<number, Set<number>>;
  hardRejectedFileIds: Set<number>;
} {
  const rejectedFileIdsByTag = new Map<number, Set<number>>();
  const hardRejectedFileIds = new Set<number>();
  if (matchedTags.length === 0) {
    return { rejectedFileIdsByTag, hardRejectedFileIds };
  }

  const tagIds = matchedTags.map((t) => t.id);
  try {
    for (let i = 0; i < tagIds.length; i += SQLITE_IN_CHUNK_SIZE) {
      const chunk = tagIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
      const ph = chunk.map(() => '?').join(',');
      const stmt = db.prepare(
        `SELECT file_id, tag_id
         FROM file_ai_tag_rejections
         WHERE tag_id IN (${ph})`
      );

      for (const r of stmt.iterate(...chunk) as IterableIterator<{
        file_id: number;
        tag_id: number;
      }>) {
        let set = rejectedFileIdsByTag.get(r.tag_id);
        if (!set) {
          set = new Set<number>();
          rejectedFileIdsByTag.set(r.tag_id, set);
        }
        set.add(r.file_id);
        hardRejectedFileIds.add(r.file_id);
      }
    }
  } catch {
    // Table may be unavailable in minimal mock schemas
  }

  return { rejectedFileIdsByTag, hardRejectedFileIds };
}

export function wdScoreByPosTagSet(map: Map<number, number>, fileId: number, score: number): void {
  if (score <= 0) return;
  const prev = map.get(fileId) ?? 0;
  if (score > prev) {
    map.set(fileId, score);
  }
}

/**
 * Loads cached WD-EVA02 tagger match scores for the searched positive tags using
 * normalized name + Japanese synonym matching and category-aware fusion thresholds.
 */
export function loadWdTagScoresForMatchedTags(
  matchedTags: MatchedTagDescriptor[],
  allTags: TagRow[]
): {
  usedWdTagger: boolean;
  wdScoreByFileId: Map<number, number>;
} {
  const wdScoreByFileId = new Map<number, number>();
  if (matchedTags.length === 0) {
    return { usedWdTagger: false, wdScoreByFileId };
  }

  // Fast exit if no WD-EVA02 predictions are stored yet
  try {
    const hasAny = db
      .prepare('SELECT 1 FROM file_ai_tags WHERE model_version = ? LIMIT 1')
      .get(WD_TAGGER_MODEL_VERSION);
    if (!hasAny) {
      return { usedWdTagger: false, wdScoreByFileId };
    }
  } catch {
    return { usedWdTagger: false, wdScoreByFileId };
  }

  const tagById = new Map(allTags.map((t) => [t.id, t]));
  const targetKeysByPosTag = new Map<number, Set<string>>();
  const likeTerms = new Set<string>();

  const candidateDescTagIds: number[] = [];
  for (const posTag of matchedTags) {
    for (const tid of posTag.descendantTagIds) candidateDescTagIds.push(tid);
  }
  const learnedWdByTag = getCorrelatedWdNamesForTagIds(candidateDescTagIds);

  for (const posTag of matchedTags) {
    const keys = new Set<string>();
    for (const tid of posTag.descendantTagIds) {
      const t = tagById.get(tid);
      if (!t || Number(t.is_category) === 1) continue;
      const names = [t.name, ...parseTagAliases(t.aliases)];
      for (const n of names) {
        const norm = normalizeWdTagKey(n);
        if (norm) {
          keys.add(norm);
          likeTerms.add(n.trim());
          likeTerms.add(norm);
        }
      }
      const learned = learnedWdByTag.get(tid);
      if (learned) {
        for (const entry of learned) {
          if (entry.pmi >= 1.0 && entry.precision >= 0.12) {
            const norm = normalizeWdTagKey(entry.wdTagName);
            if (norm) {
              keys.add(norm);
              likeTerms.add(norm);
            }
          }
        }
      }
    }
    if (keys.size > 0) {
      targetKeysByPosTag.set(posTag.id, keys);
    }
  }

  if (targetKeysByPosTag.size === 0 || likeTerms.size === 0) {
    return { usedWdTagger: true, wdScoreByFileId };
  }

  // Stream matching rows via .iterate() (zero bulk tags_json materialization), escape LIKE
  // wildcards with ESCAPE '\', and avoid silent 24-term truncation.
  const escapeSqlLikePattern = (term: string): string =>
    term.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');

  const posTagIds = Array.from(targetKeysByPosTag.keys());
  const processWdRow = (row: { file_id: number; tags_json: string }) => {
    let parsedTags: WdPredictedTag[];
    try {
      const raw = JSON.parse(row.tags_json) as WdPredictedTag[];
      if (!Array.isArray(raw) || raw.length === 0) return;
      parsedTags = raw;
    } catch {
      return;
    }

    const bestScoreByPosTag = new Map<number, number>();
    for (const wt of parsedTags) {
      const fusion = evaluateWdTagFusion(wt);
      if (!fusion.accepted) continue;

      const lookupKeys = [
        normalizeWdTagKey(wt.name),
        ...getJapaneseSynonymsForWdTag(wt.name).map(normalizeWdTagKey),
      ];

      for (const posTagId of posTagIds) {
        const targetKeys = targetKeysByPosTag.get(posTagId)!;
        let matched = false;
        for (const k of lookupKeys) {
          if (k && targetKeys.has(k)) {
            matched = true;
            break;
          }
        }
        if (matched) {
          const prev = bestScoreByPosTag.get(posTagId) ?? 0;
          if (wt.score > prev) {
            bestScoreByPosTag.set(posTagId, wt.score);
          }
        }
      }
    }

    if (bestScoreByPosTag.size > 0) {
      // Single target tag: direct best confidence. Multi-tag: require average/min blend.
      if (posTagIds.length === 1) {
        wdScoreByPosTagSet(wdScoreByFileId, row.file_id, bestScoreByPosTag.get(posTagIds[0]) ?? 0);
      } else {
        let minScore = Infinity;
        let sumScore = 0;
        for (const posTagId of posTagIds) {
          const s = bestScoreByPosTag.get(posTagId) ?? 0;
          if (s < minScore) minScore = s;
          sumScore += s;
        }
        const combined = 0.55 * minScore + 0.45 * (sumScore / posTagIds.length);
        if (combined > 0) {
          wdScoreByPosTagSet(wdScoreByFileId, row.file_id, combined);
        }
      }
    }
  };

  const termList = Array.from(likeTerms);
  try {
    if (termList.length <= 24) {
      const likeWhere = termList.map(() => "fat.tags_text LIKE ? ESCAPE '\\'").join(' OR ');
      const likeParams = termList.map((t) => `%${escapeSqlLikePattern(t)}%`);
      const stmt = db.prepare(
        `SELECT fat.file_id, fat.tags_json
         FROM file_ai_tags fat
         INNER JOIN files f ON f.id = fat.file_id
         WHERE f.is_deleted = 0
           AND f.media_type = 'image'
           AND fat.model_version = ?
           AND (${likeWhere})`
      );
      for (const row of stmt.iterate(WD_TAGGER_MODEL_VERSION, ...likeParams) as IterableIterator<{
        file_id: number;
        tags_json: string;
      }>) {
        processWdRow(row);
      }
    } else {
      // Single streaming pass over file_ai_tags with fast tags_text pre-filter (no truncation, O(1) JSON heap)
      const lowerTerms = Array.from(
        new Set(termList.map((t) => t.toLowerCase()).filter(Boolean))
      );
      const stmt = db.prepare(
        `SELECT fat.file_id, fat.tags_text, fat.tags_json
         FROM file_ai_tags fat
         INNER JOIN files f ON f.id = fat.file_id
         WHERE f.is_deleted = 0
           AND f.media_type = 'image'
           AND fat.model_version = ?`
      );
      for (const row of stmt.iterate(WD_TAGGER_MODEL_VERSION) as IterableIterator<{
        file_id: number;
        tags_text: string;
        tags_json: string;
      }>) {
        const hay = (row.tags_text || '').toLowerCase();
        if (!hay) continue;
        let hitTerm = false;
        for (let i = 0; i < lowerTerms.length; i++) {
          if (hay.includes(lowerTerms[i])) {
            hitTerm = true;
            break;
          }
        }
        if (hitTerm) {
          processWdRow(row);
        }
      }
    }
  } catch {
    return { usedWdTagger: false, wdScoreByFileId };
  }

  return { usedWdTagger: true, wdScoreByFileId };
}

export function loadReviewedNegativeFileIdsForTag(
  tagCreatedAt: string | undefined,
  posFileSet: ReadonlySet<number>,
  limit = 120
): number[] {
  if (!tagCreatedAt) return [];
  try {
    const rows = db
      .prepare(
        `SELECT f.id
         FROM files f
         WHERE f.is_deleted = 0
           AND f.media_type = 'image'
           AND f.ai_reviewed_at IS NOT NULL
           AND f.ai_review_level >= 1
           AND f.ai_reviewed_at >= ?
         ORDER BY f.ai_review_level DESC, f.ai_reviewed_at DESC
         LIMIT ?`
      )
      .all(tagCreatedAt, limit * 2) as Array<{ id: number }>;

    const result: number[] = [];
    for (const r of rows) {
      if (!posFileSet.has(r.id)) {
        result.push(r.id);
        if (result.length >= limit) break;
      }
    }
    return result;
  } catch {
    return [];
  }
}

export function batchGetSiblingTagFileStats(
  siblingIds: Iterable<number>,
  descendantMap: Map<number, number[]>,
  idx: FlatVectorIndex
): Map<number, { allTaggedFileIds: Set<number>; indexedFileIds: number[] }> {
  const result = new Map<number, { allTaggedFileIds: Set<number>; indexedFileIds: number[] }>();
  const descToSiblingIds = new Map<number, number[]>();
  const allDescTagIds: number[] = [];

  for (const sibId of siblingIds) {
    const descIds = descendantMap.get(sibId) || [sibId];
    for (const did of descIds) {
      let owners = descToSiblingIds.get(did);
      if (!owners) {
        owners = [];
        descToSiblingIds.set(did, owners);
        allDescTagIds.push(did);
      }
      owners.push(sibId);
    }
  }

  if (allDescTagIds.length === 0) return result;

  const directIndexedBySib = new Map<number, Set<number>>();
  const childIndexedBySib = new Map<number, Set<number>>();

  for (let i = 0; i < allDescTagIds.length; i += SQLITE_IN_CHUNK_SIZE) {
    const chunk = allDescTagIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
    const ph = chunk.map(() => '?').join(',');
    const stmt = db.prepare(
      `SELECT ft.tag_id, ft.file_id
       FROM file_tags ft
       INNER JOIN files f ON f.id = ft.file_id
       WHERE ft.tag_id IN (${ph})
         AND f.is_deleted = 0
         AND f.media_type = 'image'`
    );
    for (const row of stmt.iterate(...chunk) as IterableIterator<{
      tag_id: number;
      file_id: number;
    }>) {
      const owners = descToSiblingIds.get(row.tag_id);
      if (!owners) continue;
      const isIndexed = idx.idToSlot.has(row.file_id);
      for (const sibId of owners) {
        let entry = result.get(sibId);
        if (!entry) {
          entry = { allTaggedFileIds: new Set<number>(), indexedFileIds: [] };
          result.set(sibId, entry);
        }
        entry.allTaggedFileIds.add(row.file_id);
        if (isIndexed) {
          if (row.tag_id === sibId) {
            let set = directIndexedBySib.get(sibId);
            if (!set) {
              set = new Set<number>();
              directIndexedBySib.set(sibId, set);
            }
            set.add(row.file_id);
          } else {
            let set = childIndexedBySib.get(sibId);
            if (!set) {
              set = new Set<number>();
              childIndexedBySib.set(sibId, set);
            }
            set.add(row.file_id);
          }
        }
      }
    }
  }

  for (const [sibId, entry] of result.entries()) {
    const directSet = directIndexedBySib.get(sibId);
    const childSet = childIndexedBySib.get(sibId);
    const directArr = directSet ? Array.from(directSet).sort((a, b) => b - a) : [];
    const childArr = childSet
      ? Array.from(childSet)
          .filter((fid) => !directSet?.has(fid))
          .sort((a, b) => b - a)
      : [];
    entry.indexedFileIds = directArr.length >= 60 ? directArr : [...directArr, ...childArr];
  }

  return result;
}

export function resolveExclusiveSiblingNegatives(params: {
  allTags: TagRow[];
  taxonomy: TagTaxonomyIndex;
  descendantMap: Map<number, number[]>;
  matchedTags: MatchedTagDescriptor[];
  explicitNegativeTags: MatchedTagDescriptor[];
  taggedFileSetsByTag: Map<number, Set<number>>;
  explicitNegativeFileSetsByTag: Map<number, Set<number>>;
  rejectedFileIdsByTag: Map<number, Set<number>>;
  posProtoByTagId: Map<number, TagVisualPrototypes>;
  idx: FlatVectorIndex;
}): {
  negProtoByPosTagId: Map<number, TagNegativePrototype>;
  hardExclusiveExcludedFileIds: Set<number>;
  softConflictingSiblingFileIds: Set<number>;
  negativeTagsSummary: NegativeTagSummary[];
  reviewedNegativeSampleCount: number;
} {
  const {
    allTags,
    taxonomy,
    descendantMap,
    matchedTags,
    explicitNegativeTags,
    taggedFileSetsByTag,
    explicitNegativeFileSetsByTag,
    rejectedFileIdsByTag,
    posProtoByTagId,
    idx,
  } = params;

  const tagById = new Map(allTags.map((t) => [t.id, t]));
  const positiveTagIds = new Set(matchedTags.map((t) => t.id));
  const explicitNegativeTagIds = new Set(explicitNegativeTags.map((t) => t.id));
  const negProtoByPosTagId = new Map<number, TagNegativePrototype>();
  const hardExclusiveExcludedFileIds = new Set<number>();
  const softConflictingSiblingFileIds = new Set<number>();
  const negativeSummaryMap = new Map<number, NegativeTagSummary>();
  let reviewedNegativeSampleCount = 0;

  for (const nt of explicitNegativeTags) {
    negativeSummaryMap.set(nt.id, {
      id: nt.id,
      name: nt.name,
      color: nt.color,
      reason: 'explicit_query',
      indexedSampleCount: nt.indexedVectorCount,
    });
  }

  for (const posTag of matchedTags) {
    const posProto = posProtoByTagId.get(posTag.id);
    const posFileSet = taggedFileSetsByTag.get(posTag.id) || new Set<number>();
    const strongSampleIds: number[] = [];
    const softSampleIds: number[] = [];
    const seenStrong = new Set<number>();
    const seenSoft = new Set<number>();

    // Explicit -tag negative samples also feed contrastive learning for this positive tag
    for (const negTag of explicitNegativeTags) {
      const negSet = explicitNegativeFileSetsByTag.get(negTag.id) || new Set<number>();
      for (const fid of negSet) {
        if (!posFileSet.has(fid) && idx.idToSlot.has(fid) && !seenStrong.has(fid)) {
          seenStrong.add(fid);
          strongSampleIds.push(fid);
        }
      }
    }

    // Previously rejected (negative feedback) files softly push visually similar false positives down
    const rejectedSet = rejectedFileIdsByTag.get(posTag.id);
    if (rejectedSet) {
      for (const fid of rejectedSet) {
        if (!posFileSet.has(fid) && idx.idToSlot.has(fid) && !seenSoft.has(fid)) {
          seenSoft.add(fid);
          softSampleIds.push(fid);
        }
      }
    }

    // Reviewed items (ai_reviewed_at >= tag.created_at) without this tag serve as confirmed soft negatives
    const posTagRow = tagById.get(posTag.id);
    const reviewedNegIds = loadReviewedNegativeFileIdsForTag(posTagRow?.created_at, posFileSet);
    for (const fid of reviewedNegIds) {
      if (idx.idToSlot.has(fid) && !seenSoft.has(fid)) {
        seenSoft.add(fid);
        softSampleIds.push(fid);
        reviewedNegativeSampleCount++;
      }
    }

    // 1. Collect all deep exclusive sibling branches & direct-parent siblings, then batch-query in chunks (<= 400)
    const deepExclusiveSiblingIds: number[] = [];
    const handledSiblingIds = new Set<number>();
    const posMeta = taxonomy.byId.get(posTag.id);
    if (posMeta && posMeta.exclusiveAncestors.length > 0) {
      for (const link of posMeta.exclusiveAncestors) {
        const branchChildren = taxonomy.childrenByParent.get(link.exclusiveRootId) ?? [];
        for (const sibId of branchChildren) {
          if (sibId === link.branchChildId || handledSiblingIds.has(sibId)) continue;
          if (positiveTagIds.has(sibId) || explicitNegativeTagIds.has(sibId)) continue;
          if (!tagById.has(sibId)) continue;
          handledSiblingIds.add(sibId);
          deepExclusiveSiblingIds.push(sibId);
        }
      }
    }

    const directSiblings: TagRow[] = [];
    let isExplicitExclusiveParent = false;
    if (posTag.parent_id !== null) {
      const parentTag = tagById.get(posTag.parent_id);
      isExplicitExclusiveParent = Number(parentTag?.is_exclusive) === 1;
      for (const t of allTags) {
        if (
          t.parent_id === posTag.parent_id &&
          t.id !== posTag.id &&
          !t.is_category &&
          !positiveTagIds.has(t.id) &&
          !explicitNegativeTagIds.has(t.id) &&
          !handledSiblingIds.has(t.id)
        ) {
          directSiblings.push(t);
        }
      }
    }

    const allCandidateSiblingIds = [
      ...deepExclusiveSiblingIds,
      ...directSiblings.map((s) => s.id),
    ];
    const sibStatsById = batchGetSiblingTagFileStats(allCandidateSiblingIds, descendantMap, idx);

    for (const sibId of deepExclusiveSiblingIds) {
      const sib = tagById.get(sibId);
      const sibStats = sibStatsById.get(sibId);
      if (!sib || !sibStats || sibStats.allTaggedFileIds.size === 0) continue;

      negativeSummaryMap.set(sib.id, {
        id: sib.id,
        name: sib.name,
        color: sib.color,
        reason: 'exclusive_sibling',
        indexedSampleCount: sibStats.indexedFileIds.length,
      });

      for (const fid of sibStats.allTaggedFileIds) {
        if (!posFileSet.has(fid)) {
          hardExclusiveExcludedFileIds.add(fid);
        }
      }
      for (const fid of sibStats.indexedFileIds) {
        if (!posFileSet.has(fid) && !seenStrong.has(fid)) {
          seenStrong.add(fid);
          strongSampleIds.push(fid);
        }
      }
    }

    // 2. Direct-parent auto-inferred low co-occurrence siblings (soft exclusivity)
    for (const sib of directSiblings) {
      const sibStats = sibStatsById.get(sib.id);
      const sibSet = sibStats?.allTaggedFileIds ?? new Set<number>();
      const sibIndexed = sibStats?.indexedFileIds ?? [];

      let inferredReason: NegativeTagReason | null = null;
      if (isExplicitExclusiveParent) {
        inferredReason = 'exclusive_sibling';
      } else if (
        posFileSet.size >= AUTO_EXCLUSIVE_MIN_SAMPLES &&
        sibSet.size >= AUTO_EXCLUSIVE_MIN_SAMPLES &&
        computeSiblingCooccurrenceRatio(posFileSet, sibSet) <= AUTO_EXCLUSIVE_MAX_COOCCURRENCE
      ) {
        inferredReason = 'auto_inferred_sibling';
      }

      if (!inferredReason) continue;

      const existingSummary = negativeSummaryMap.get(sib.id);
      if (!existingSummary || inferredReason === 'exclusive_sibling') {
        negativeSummaryMap.set(sib.id, {
          id: sib.id,
          name: sib.name,
          color: sib.color,
          reason: inferredReason,
          indexedSampleCount: sibIndexed.length,
        });
      }

      if (inferredReason === 'exclusive_sibling') {
        for (const fid of sibSet) {
          if (!posFileSet.has(fid)) {
            hardExclusiveExcludedFileIds.add(fid);
          }
        }
        for (const fid of sibIndexed) {
          if (!posFileSet.has(fid) && !seenStrong.has(fid)) {
            seenStrong.add(fid);
            strongSampleIds.push(fid);
          }
        }
      } else {
        for (const fid of sibSet) {
          if (!posFileSet.has(fid)) {
            softConflictingSiblingFileIds.add(fid);
          }
        }
        for (const fid of sibIndexed) {
          if (!posFileSet.has(fid) && !seenSoft.has(fid)) {
            seenSoft.add(fid);
            softSampleIds.push(fid);
          }
        }
      }
    }

    if (posProto) {
      if (strongSampleIds.length > 0) {
        const negProto = buildNegativePrototypeFromFileIds(
          strongSampleIds,
          posProto.centroid,
          'strong',
          idx
        );
        if (negProto) negProtoByPosTagId.set(posTag.id, negProto);
      } else if (softSampleIds.length > 0) {
        const negProto = buildNegativePrototypeFromFileIds(
          softSampleIds,
          posProto.centroid,
          'soft',
          idx
        );
        if (negProto) negProtoByPosTagId.set(posTag.id, negProto);
      }
    }
  }

  return {
    negProtoByPosTagId,
    hardExclusiveExcludedFileIds,
    softConflictingSiblingFileIds,
    negativeTagsSummary: Array.from(negativeSummaryMap.values()),
    reviewedNegativeSampleCount,
  };
}
