import {
  ALL_MEDIA_DOMAINS,
  FACET_DISPLAY_ORDER,
  INFERRED_MEDIA_DOMAIN_MIN_CONFIDENCE,
  getFacetDisplayLabel,
  isTagApplicableToDomains,
  type MediaDomain,
  type TagFacetRole,
  type TagTaxonomyIndex,
} from './tagTaxonomy.ts';
import { pickLocale, type ServerLocale } from './i18n.ts';

export interface TagVoteBucket {
  weightSum: number;
  knnWeightSum: number;
  hitCount: number;
  maxSim: number;
  contentKnnWeightSum?: number;
  wdLearnedWeightSum?: number;
  sources?: Set<string>;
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
 * - When `taxonomy` is supplied, competition operates across arbitrary nesting
 *   depth (`exclusiveAncestors`: e.g. `媒体 > 絵 > 厚塗り` vs `媒体 > 写真`,
 *   `作者 > 通常 > A` vs `作者 > AI > B`).
 * - Otherwise falls back to direct-parent exclusivity for backward compatibility.
 */
export function applyExclusiveCategoryCompetition(
  voteMap: Map<number, TagVoteBucket>,
  tagDict: ReadonlyMap<number, TagMetaMinimal>,
  taxonomy?: TagTaxonomyIndex
): void {
  if (taxonomy) {
    // exclusiveRootId -> branchChildId -> summed weight
    const branchWeightByRoot = new Map<number, Map<number, number>>();
    const totalWeightByRoot = new Map<number, number>();

    for (const [tagId, v] of voteMap.entries()) {
      const meta = taxonomy.byId.get(tagId);
      if (!meta || meta.exclusiveAncestors.length === 0) continue;
      for (const link of meta.exclusiveAncestors) {
        let branchMap = branchWeightByRoot.get(link.exclusiveRootId);
        if (!branchMap) {
          branchMap = new Map<number, number>();
          branchWeightByRoot.set(link.exclusiveRootId, branchMap);
        }
        branchMap.set(
          link.branchChildId,
          (branchMap.get(link.branchChildId) ?? 0) + v.weightSum
        );
        totalWeightByRoot.set(
          link.exclusiveRootId,
          (totalWeightByRoot.get(link.exclusiveRootId) ?? 0) + v.weightSum
        );
      }
    }

    if (branchWeightByRoot.size === 0) return;

    for (const [tagId, v] of voteMap.entries()) {
      const meta = taxonomy.byId.get(tagId);
      if (!meta || meta.exclusiveAncestors.length === 0) continue;
      let maxRivalWeight = 0;
      for (const link of meta.exclusiveAncestors) {
        const total = totalWeightByRoot.get(link.exclusiveRootId) ?? 0;
        const ownBranch =
          branchWeightByRoot.get(link.exclusiveRootId)?.get(link.branchChildId) ?? v.weightSum;
        const rival = total - ownBranch;
        if (rival > maxRivalWeight) {
          maxRivalWeight = rival;
        }
      }
      if (maxRivalWeight > 0) {
        v.weightSum = Math.max(0, v.weightSum - 0.35 * maxRivalWeight);
      }
    }
    return;
  }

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

/**
 * Applies media-domain scoping to candidate votes:
 * - Confirmed domain tag(s) -> hard-exclude out-of-scope tags (e.g. hide anime creator on photo).
 * - High-confidence inferred domain only -> soft-attenuate out-of-scope tags by 0.45x.
 */
export function applyMediaScopeAdjustment(params: {
  voteMap: Map<number, TagVoteBucket>;
  taxonomy: TagTaxonomyIndex;
  confirmedDomains: ReadonlySet<MediaDomain>;
  inferredDomain: MediaDomain | null;
  inferredConfidence: number;
}): { excludedCount: number; attenuatedCount: number } {
  const { voteMap, taxonomy, confirmedDomains, inferredDomain, inferredConfidence } = params;
  let excludedCount = 0;
  let attenuatedCount = 0;

  if (confirmedDomains.size > 0) {
    for (const tagId of Array.from(voteMap.keys())) {
      const meta = taxonomy.byId.get(tagId);
      if (!meta) continue;
      if (meta.effectiveMediaScope.size >= ALL_MEDIA_DOMAINS.length) continue;
      if (!isTagApplicableToDomains(meta, confirmedDomains)) {
        voteMap.delete(tagId);
        excludedCount++;
      }
    }
    return { excludedCount, attenuatedCount };
  }

  if (inferredDomain && inferredConfidence >= INFERRED_MEDIA_DOMAIN_MIN_CONFIDENCE) {
    const inferredSet = new Set<MediaDomain>([inferredDomain]);
    for (const [tagId, bucket] of voteMap.entries()) {
      const meta = taxonomy.byId.get(tagId);
      if (!meta) continue;
      if (meta.effectiveMediaScope.size >= ALL_MEDIA_DOMAINS.length) continue;
      if (!isTagApplicableToDomains(meta, inferredSet)) {
        bucket.weightSum *= 0.45;
        attenuatedCount++;
      }
    }
  }

  return { excludedCount, attenuatedCount };
}

/**
 * Converts a learned WD-EVA02 PMI/Precision correlation hit into a bounded vote
 * weight (capped per-tag by caller at <= 2.8 to avoid overfitting).
 */
export function evaluateLearnedWdCorrelationWeight(
  wdScore: number,
  corr: { pmi: number; precision: number }
): { accepted: boolean; weight: number; hitIncrement: number } {
  if (
    !Number.isFinite(wdScore) ||
    wdScore < 0.35 ||
    !Number.isFinite(corr.pmi) ||
    !Number.isFinite(corr.precision)
  ) {
    return { accepted: false, weight: 0, hitIncrement: 0 };
  }
  const pmiFactor = Math.min(1.5, Math.max(0.25, corr.pmi / 3.0));
  const precFactor = Math.min(1.2, Math.max(0.25, corr.precision / 0.55));
  const scoreFactor = Math.min(1.0, (wdScore - 0.3) / 0.65);
  const weight = Math.min(1.6, 1.35 * scoreFactor * pmiFactor * precFactor);
  if (!Number.isFinite(weight) || weight < 0.08) {
    return { accepted: false, weight: 0, hitIncrement: 0 };
  }
  const hitIncrement = corr.precision >= 0.35 && wdScore >= 0.65 ? 2 : 1;
  return { accepted: true, weight, hitIncrement };
}

export interface BalancedSuggestionEntry {
  id: number;
  name: string;
  color: string;
  parent_id: number | null;
  parentPath: string;
  facetRole: TagFacetRole | '';
  isDuplicateName: boolean;
  hitCount: number;
  maxSimilarity: number;
  weightScore: number;
  sources: string[];
}

export interface FacetSuggestionGroup {
  facetRole: TagFacetRole | 'other';
  label: string;
  items: BalancedSuggestionEntry[];
}

/**
 * Selects balanced tag suggestions across facets (round-robin prioritizing missing
 * applicable facets first) so a single dominant facet cannot crowd out pose, camera,
 * or costume suggestions.
 */
export function selectFacetBalancedSuggestions(params: {
  voteMap: ReadonlyMap<number, TagVoteBucket>;
  taxonomy: TagTaxonomyIndex;
  missingFacets?: ReadonlyArray<{ facetRole: TagFacetRole }>;
  limit?: number;
  maxPerFacet?: number;
  locale?: ServerLocale;
}): {
  suggestions: BalancedSuggestionEntry[];
  suggestionsByFacet: FacetSuggestionGroup[];
} {
  const { voteMap, taxonomy, missingFacets = [], limit = 10, maxPerFacet = 4, locale = 'en' } = params;

  const qualified: BalancedSuggestionEntry[] = [];
  for (const [tagId, v] of voteMap.entries()) {
    if (!Number.isFinite(v.weightSum) || v.weightSum <= 0) continue;
    if (!(v.hitCount >= 2 || v.maxSim >= 0.78)) continue;
    const meta = taxonomy.byId.get(tagId);
    if (!meta || meta.isCategory) continue;
    qualified.push({
      id: meta.id,
      name: meta.name,
      color: meta.color,
      parent_id: meta.parent_id,
      parentPath: meta.parentPath,
      facetRole: meta.effectiveFacetRole,
      isDuplicateName: meta.isDuplicateName,
      hitCount: v.hitCount,
      maxSimilarity: +v.maxSim.toFixed(3),
      weightScore: +v.weightSum.toFixed(3),
      sources: v.sources ? Array.from(v.sources) : [],
    });
  }

  const compareScore = (a: BalancedSuggestionEntry, b: BalancedSuggestionEntry) => {
    if (Math.abs(b.weightScore - a.weightScore) > 0.01) {
      return b.weightScore - a.weightScore;
    }
    return b.maxSimilarity - a.maxSimilarity;
  };
  qualified.sort(compareScore);

  // Fallback when no facets are configured
  if (!taxonomy.hasConfiguredFacets) {
    const flat = qualified.slice(0, limit);
    return {
      suggestions: flat,
      suggestionsByFacet:
        flat.length > 0
          ? [{ facetRole: 'other', label: pickLocale(locale, 'おすすめ', 'Recommended'), items: flat }]
          : [],
    };
  }

  const buckets = new Map<TagFacetRole | 'other', BalancedSuggestionEntry[]>();
  for (const item of qualified) {
    const key: TagFacetRole | 'other' = item.facetRole || 'other';
    let arr = buckets.get(key);
    if (!arr) {
      arr = [];
      buckets.set(key, arr);
    }
    if (arr.length < maxPerFacet) {
      arr.push(item);
    }
  }

  // Round-robin pick: missing facets first, then canonical facet order, then 'other'
  const priorityOrder: Array<TagFacetRole | 'other'> = [];
  const seenKeys = new Set<TagFacetRole | 'other'>();
  for (const mf of missingFacets) {
    if (!seenKeys.has(mf.facetRole) && buckets.has(mf.facetRole)) {
      seenKeys.add(mf.facetRole);
      priorityOrder.push(mf.facetRole);
    }
  }
  for (const role of FACET_DISPLAY_ORDER) {
    if (!seenKeys.has(role) && buckets.has(role)) {
      seenKeys.add(role);
      priorityOrder.push(role);
    }
  }
  if (buckets.has('other')) {
    priorityOrder.push('other');
  }

  const pickedIds = new Set<number>();
  const balanced: BalancedSuggestionEntry[] = [];

  // Pass 1: 1 top candidate from each prioritized missing/active facet
  for (const key of priorityOrder) {
    if (balanced.length >= limit) break;
    const arr = buckets.get(key);
    if (arr && arr.length > 0) {
      const top = arr[0];
      if (!pickedIds.has(top.id)) {
        pickedIds.add(top.id);
        balanced.push(top);
      }
    }
  }

  // Pass 2: 2nd candidate from missing facets first
  for (const mf of missingFacets) {
    if (balanced.length >= limit) break;
    const arr = buckets.get(mf.facetRole);
    if (arr && arr.length > 1) {
      const item = arr[1];
      if (!pickedIds.has(item.id)) {
        pickedIds.add(item.id);
        balanced.push(item);
      }
    }
  }

  // Pass 3: fill remaining slots by global score
  for (const item of qualified) {
    if (balanced.length >= limit) break;
    if (!pickedIds.has(item.id)) {
      pickedIds.add(item.id);
      balanced.push(item);
    }
  }

  const suggestionsByFacet: FacetSuggestionGroup[] = [];
  for (const role of FACET_DISPLAY_ORDER) {
    const items = buckets.get(role);
    if (items && items.length > 0) {
      suggestionsByFacet.push({
        facetRole: role,
        label: getFacetDisplayLabel(role, locale),
        items,
      });
    }
  }
  const otherItems = buckets.get('other');
  if (otherItems && otherItems.length > 0) {
    suggestionsByFacet.push({
      facetRole: 'other',
      label: pickLocale(locale, 'その他', 'Other'),
      items: otherItems,
    });
  }

  return { suggestions: balanced, suggestionsByFacet };
}
