export interface TagVoteBucket {
  weightSum: number;
  knnWeightSum: number;
  hitCount: number;
  maxSim: number;
}

export interface TagMetaMinimal {
  id: number;
  parent_id: number | null;
  is_category?: number;
  is_exclusive?: number;
}

export interface WdTagFusionDecision {
  accepted: boolean;
  weight: number;
  hitIncrement: number;
}

/**
 * Temperature-scaled similarity weight anchored at `minSim`, so very similar
 * neighbors contribute substantially more than borderline neighbors.
 */
export function computeTemperatureNeighborWeight(
  similarity: number,
  minSim = 0.6,
  temperature = 0.1
): number {
  if (!Number.isFinite(similarity) || similarity <= 0) return 0;
  const clampedTemp = Math.max(0.03, temperature);
  const delta = Math.max(0, similarity - minSim);
  // Cap exponent to avoid runaway weights for exact duplicates
  const expFactor = Math.exp(Math.min(2.5, delta / clampedTemp));
  return similarity * similarity * expFactor;
}

/**
 * Mild sublinear IDF damping so overly broad, high-frequency tags do not
 * drown out distinctive/rare tags with comparable neighbor similarity.
 */
export function computeTagIdfFactor(tagDocCount: number): number {
  const safeCount = Math.max(0, Number.isFinite(tagDocCount) ? tagDocCount : 0);
  return 1 / Math.pow(Math.log2(2 + safeCount), 0.35);
}

/**
 * Category-aware WD-EVA02 fusion gate & weight normalization.
 * Prevents low-confidence WD predictions from bypassing the `hitCount >= 2` filter.
 */
export function evaluateWdTagFusion(wt: {
  category: string;
  score: number;
}): WdTagFusionDecision {
  const score = Number.isFinite(wt.score) ? wt.score : 0;
  const cat = wt.category || 'general';

  if (cat === 'rating') {
    if (score < 0.7) {
      return { accepted: false, weight: 0, hitIncrement: 0 };
    }
    const norm = (score - 0.7) / 0.3;
    return {
      accepted: true,
      weight: 1.2 * (0.35 + 0.65 * norm),
      hitIncrement: 1,
    };
  }

  const isChar = cat === 'character';
  const minScore = isChar ? 0.45 : 0.35;
  const standaloneScore = isChar ? 0.6 : 0.55;

  if (score < minScore) {
    return { accepted: false, weight: 0, hitIncrement: 0 };
  }

  const norm = Math.min(1, (score - minScore) / (1 - minScore));
  const scale = isChar ? 2.6 : 2.0;
  return {
    accepted: true,
    weight: scale * (0.35 + 0.65 * norm),
    hitIncrement: score >= standaloneScore ? 2 : 1,
  };
}

/**
 * Accumulates kNN neighbor tag votes while deduplicating multiple images from
 * the same `stack_id` (keeping only the highest-similarity vote per tag & stack).
 */
export function accumulateStackDedupedKnnVotes(params: {
  neighborLinks: Array<{ file_id: number; tag_id: number }>;
  simByFileId: ReadonlyMap<number, number>;
  stackIdByFileId: ReadonlyMap<number, number | null>;
  minSim: number;
  excludedTagIds: ReadonlySet<number>;
  categoryTagIds: ReadonlySet<number>;
  temperature?: number;
}): Map<number, TagVoteBucket> {
  const {
    neighborLinks,
    simByFileId,
    stackIdByFileId,
    minSim,
    excludedTagIds,
    categoryTagIds,
    temperature = 0.1,
  } = params;

  // Track best similarity per (tagId -> stackId -> bestSim)
  const bestStackSimByTag = new Map<number, Map<number, number>>();
  const voteMap = new Map<number, TagVoteBucket>();

  for (const link of neighborLinks) {
    const tagId = link.tag_id;
    if (excludedTagIds.has(tagId) || categoryTagIds.has(tagId)) continue;

    const sim = simByFileId.get(link.file_id) ?? 0;
    if (sim <= 0) continue;

    const stackId = stackIdByFileId.get(link.file_id) ?? null;
    if (stackId !== null && stackId > 0) {
      let stackMap = bestStackSimByTag.get(tagId);
      if (!stackMap) {
        stackMap = new Map<number, number>();
        bestStackSimByTag.set(tagId, stackMap);
      }
      const prevBest = stackMap.get(stackId);
      if (prevBest === undefined || sim > prevBest) {
        stackMap.set(stackId, sim);
      }
      continue;
    }

    const weight = computeTemperatureNeighborWeight(sim, minSim, temperature);
    const prev = voteMap.get(tagId);
    if (prev) {
      prev.weightSum += weight;
      prev.knnWeightSum += weight;
      prev.hitCount += 1;
      if (sim > prev.maxSim) prev.maxSim = sim;
    } else {
      voteMap.set(tagId, {
        weightSum: weight,
        knnWeightSum: weight,
        hitCount: 1,
        maxSim: sim,
      });
    }
  }

  // Fold deduplicated stack votes (1 vote per tag per stack, using highest-similarity item)
  for (const [tagId, stackMap] of bestStackSimByTag.entries()) {
    for (const sim of stackMap.values()) {
      const weight = computeTemperatureNeighborWeight(sim, minSim, temperature);
      const prev = voteMap.get(tagId);
      if (prev) {
        prev.weightSum += weight;
        prev.knnWeightSum += weight;
        prev.hitCount += 1;
        if (sim > prev.maxSim) prev.maxSim = sim;
      } else {
        voteMap.set(tagId, {
          weightSum: weight,
          knnWeightSum: weight,
          hitCount: 1,
          maxSim: sim,
        });
      }
    }
  }

  return voteMap;
}

/**
 * Applies mild IDF damping strictly to the kNN portion of each tag's vote weight.
 */
export function applyIdfDampingToVotes(
  voteMap: Map<number, TagVoteBucket>,
  docCountByTagId: ReadonlyMap<number, number>
): void {
  for (const [tagId, bucket] of voteMap.entries()) {
    if (bucket.knnWeightSum <= 0) continue;
    const idf = computeTagIdfFactor(docCountByTagId.get(tagId) ?? 1);
    const dampedKnn = bucket.knnWeightSum * idf;
    const delta = dampedKnn - bucket.knnWeightSum;
    bucket.knnWeightSum = dampedKnn;
    bucket.weightSum = Math.max(0, bucket.weightSum + delta);
  }
}

/**
 * Blends calibrated contrastive prototype score (0..1) into an existing vote bucket.
 */
export function applyPrototypeContrastiveBoost(
  bucket: TagVoteBucket,
  protoScore: number
): void {
  if (!Number.isFinite(protoScore)) return;
  if (protoScore >= 0.25) {
    const boost = Math.min(1.8, (protoScore - 0.18) * 3.2);
    bucket.weightSum += boost;
    if (protoScore > bucket.maxSim) {
      bucket.maxSim = protoScore;
    }
  } else if (protoScore < 0.15) {
    bucket.weightSum = Math.max(0, bucket.weightSum - 0.25);
  }
}

/**
 * In exclusive categories, siblings compete contrastively:
 * strong votes for rival siblings penalize each sibling inside the same parent.
 */
export function applyExclusiveCategoryCompetition(
  voteMap: Map<number, TagVoteBucket>,
  tagDict: ReadonlyMap<number, TagMetaMinimal>
): void {
  const exclusiveCategoryVoteSum = new Map<number, number>();
  for (const [tagId, v] of voteMap.entries()) {
    const meta = tagDict.get(tagId);
    if (
      meta &&
      meta.parent_id !== null &&
      Number(tagDict.get(meta.parent_id)?.is_exclusive) === 1
    ) {
      exclusiveCategoryVoteSum.set(
        meta.parent_id,
        (exclusiveCategoryVoteSum.get(meta.parent_id) ?? 0) + v.weightSum
      );
    }
  }
  if (exclusiveCategoryVoteSum.size === 0) return;

  for (const [tagId, v] of voteMap.entries()) {
    const meta = tagDict.get(tagId);
    if (meta && meta.parent_id !== null) {
      const totalParentWeight = exclusiveCategoryVoteSum.get(meta.parent_id);
      if (totalParentWeight !== undefined && totalParentWeight > v.weightSum) {
        const rivalWeight = totalParentWeight - v.weightSum;
        v.weightSum = Math.max(0, v.weightSum - 0.35 * rivalWeight);
      }
    }
  }
}
