import { db } from './db.ts';
import {
  dotProductVectorSlot,
  onVectorIndexDropped,
  type FlatVectorIndex,
} from './aiEngine.ts';
import type { WdPredictedTag } from './wdTaggerWorker.ts';
import { ALL_MEDIA_DOMAINS, type MediaDomain, type TagTaxonomyIndex } from './tagTaxonomy.ts';

export const DEFAULT_STYLE_DEBIAS_ALPHA = 0.95;
const MAX_CACHED_MODELS = 2;
const CACHE_TTL_MS = 120_000;
const MIN_SAMPLES_PER_DOMAIN = 5;
const MAX_SAMPLES_PER_DOMAIN = 800;

export interface DomainCenteringCache {
  modelVersion: string;
  dimension: number;
  indexCount: number;
  dbStamp: string;
  cachedAt: number;
  alpha: number;
  centroids: Partial<Record<MediaDomain, Float32Array>>;
  sampleCounts: Record<MediaDomain, number>;
  validDomainCount: number;
  // Compact per-slot scalars (~9 bytes/slot -> ~360 KB for 40,000 items, zero vector cloning)
  slotDomainIdx: Int8Array;
  slotDomainDot: Float32Array;
  slotDebiasedInvNorm: Float32Array;
}

const centeringCacheByModel = new Map<string, DomainCenteringCache>();

export function invalidateDomainCenteringCache(modelVersion?: string): void {
  if (modelVersion) {
    centeringCacheByModel.delete(modelVersion);
  } else {
    centeringCacheByModel.clear();
  }
}

export function getDomainCenteringCacheStats(): { modelCount: number; models: string[] } {
  return {
    modelCount: centeringCacheByModel.size,
    models: Array.from(centeringCacheByModel.keys()),
  };
}

// Automatically release centering cache whenever a vector index is dropped on model switch
onVectorIndexDropped((modelVersion) => {
  invalidateDomainCenteringCache(modelVersion);
});

function domainToIndex(domain: MediaDomain): number {
  if (domain === 'photo') return 0;
  if (domain === 'illust') return 1;
  return 2;
}

function normalizeL2InPlace(vec: Float32Array): Float32Array {
  let sq = 0;
  for (let i = 0; i < vec.length; i++) {
    sq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sq);
  if (norm > 1e-12) {
    const inv = 1 / norm;
    for (let i = 0; i < vec.length; i++) {
      vec[i] *= inv;
    }
  }
  return vec;
}

/**
 * Removes the domain/style centroid projection component from an L2-normalized vector
 * and returns a freshly allocated, L2-normalized content vector (never mutates input).
 */
export function computeStyleDebiasedVector(
  rawVec: Float32Array,
  domainCentroid: Float32Array,
  alpha = DEFAULT_STYLE_DEBIAS_ALPHA
): Float32Array {
  const dim = rawVec.length;
  const out = new Float32Array(dim);
  if (domainCentroid.length !== dim || alpha <= 0) {
    out.set(rawVec);
    return normalizeL2InPlace(out);
  }

  let dot = 0;
  for (let d = 0; d < dim; d++) {
    dot += rawVec[d] * domainCentroid[d];
  }
  const coeff = alpha * dot;
  for (let d = 0; d < dim; d++) {
    out[d] = rawVec[d] - coeff * domainCentroid[d];
  }
  return normalizeL2InPlace(out);
}

function sampleEvenlyIndices(arr: number[], maxCount: number): number[] {
  if (arr.length <= maxCount) return arr;
  const out: number[] = [];
  const step = arr.length / maxCount;
  for (let i = 0; i < maxCount; i++) {
    out.push(arr[Math.floor(i * step)]);
  }
  return out;
}

export function getOrBuildDomainCenteringCache(
  idx: FlatVectorIndex,
  taxonomy: TagTaxonomyIndex,
  dbStamp: string,
  alpha = DEFAULT_STYLE_DEBIAS_ALPHA
): DomainCenteringCache {
  const existing = centeringCacheByModel.get(idx.modelVersion);
  if (
    existing &&
    existing.indexCount === idx.count &&
    existing.dimension === idx.dimension &&
    existing.dbStamp === dbStamp &&
    existing.alpha === alpha &&
    Date.now() - existing.cachedAt < CACHE_TTL_MS
  ) {
    return existing;
  }

  const dim = idx.dimension;
  const count = idx.count;
  const centroids: Partial<Record<MediaDomain, Float32Array>> = {};
  const sampleCounts: Record<MediaDomain, number> = { photo: 0, illust: 0, '3d': 0 };
  const slotDomainIdx = new Int8Array(count);
  slotDomainIdx.fill(-1);
  const slotDomainDot = new Float32Array(count);
  const slotDebiasedInvNorm = new Float32Array(count);
  slotDebiasedInvNorm.fill(1);

  if (!taxonomy.hasAnyMediaDomains || count === 0) {
    const empty: DomainCenteringCache = {
      modelVersion: idx.modelVersion,
      dimension: dim,
      indexCount: count,
      dbStamp,
      cachedAt: Date.now(),
      alpha,
      centroids,
      sampleCounts,
      validDomainCount: 0,
      slotDomainIdx,
      slotDomainDot,
      slotDebiasedInvNorm,
    };
    setBoundedCenteringCache(idx.modelVersion, empty);
    return empty;
  }

  // Assign each file_id to a domain bitmask (1=photo, 2=illust, 4=3d) using only non-category domain tags
  const fileDomainMask = new Map<number, number>();
  for (const domain of ALL_MEDIA_DOMAINS) {
    const tagSet = taxonomy.domainTagIds[domain];
    if (tagSet.size === 0) continue;
    const bit = 1 << domainToIndex(domain);
    const tagArr = Array.from(tagSet);
    for (let i = 0; i < tagArr.length; i += 400) {
      const chunk = tagArr.slice(i, i + 400);
      const ph = chunk.map(() => '?').join(',');
      const stmt = db.prepare(
        `SELECT DISTINCT ft.file_id
         FROM file_tags ft
         INNER JOIN files f ON f.id = ft.file_id
         WHERE f.is_deleted = 0 AND ft.tag_id IN (${ph})`
      );
      for (const row of stmt.iterate(...chunk) as IterableIterator<{ file_id: number }>) {
        fileDomainMask.set(row.file_id, (fileDomainMask.get(row.file_id) ?? 0) | bit);
      }
    }
  }

  // Collect slots with a single unambiguous domain
  const slotsByDomain: Record<MediaDomain, number[]> = {
    photo: [],
    illust: [],
    '3d': [],
  };

  for (let slot = 0; slot < count; slot++) {
    const mask = fileDomainMask.get(idx.fileIds[slot]) ?? 0;
    if (mask === 1) {
      slotsByDomain.photo.push(slot);
      slotDomainIdx[slot] = 0;
    } else if (mask === 2) {
      slotsByDomain.illust.push(slot);
      slotDomainIdx[slot] = 1;
    } else if (mask === 4) {
      slotsByDomain['3d'].push(slot);
      slotDomainIdx[slot] = 2;
    }
  }

  // Compute fresh L2-normalized centroid per domain (no subarray views retained)
  let validDomainCount = 0;
  for (const domain of ALL_MEDIA_DOMAINS) {
    const domainSlots = slotsByDomain[domain];
    sampleCounts[domain] = domainSlots.length;
    if (domainSlots.length < MIN_SAMPLES_PER_DOMAIN) continue;

    const chosenSlots = sampleEvenlyIndices(domainSlots, MAX_SAMPLES_PER_DOMAIN);
    const centroid = new Float32Array(dim);
    for (const slot of chosenSlots) {
      const base = slot * dim;
      for (let d = 0; d < dim; d++) {
        centroid[d] += idx.vectors[base + d];
      }
    }
    let normSq = 0;
    for (let d = 0; d < dim; d++) {
      normSq += centroid[d] * centroid[d];
    }
    if (!Number.isFinite(normSq) || normSq <= 1e-12) continue;
    const invNorm = 1 / Math.sqrt(normSq);
    for (let d = 0; d < dim; d++) {
      centroid[d] *= invNorm;
    }
    centroids[domain] = centroid;
    validDomainCount++;
  }

  // Precompute per-slot scalar dot product and debiased inverse norm
  if (validDomainCount > 0) {
    const alphaQuad = 2 * alpha - alpha * alpha;
    for (let slot = 0; slot < count; slot++) {
      const dIdx = slotDomainIdx[slot];
      if (dIdx < 0) continue;
      const domain = ALL_MEDIA_DOMAINS[dIdx];
      const centroid = centroids[domain];
      if (!centroid) {
        slotDomainIdx[slot] = -1;
        continue;
      }
      const dot = dotProductVectorSlot(centroid, idx.vectors, slot * dim, dim);
      slotDomainDot[slot] = dot;
      const denomSq = Math.max(0.04, 1 - alphaQuad * dot * dot);
      slotDebiasedInvNorm[slot] = 1 / Math.sqrt(denomSq);
    }
  }

  const built: DomainCenteringCache = {
    modelVersion: idx.modelVersion,
    dimension: dim,
    indexCount: count,
    dbStamp,
    cachedAt: Date.now(),
    alpha,
    centroids,
    sampleCounts,
    validDomainCount,
    slotDomainIdx,
    slotDomainDot,
    slotDebiasedInvNorm,
  };
  setBoundedCenteringCache(idx.modelVersion, built);
  return built;
}

function setBoundedCenteringCache(modelVersion: string, entry: DomainCenteringCache): void {
  if (centeringCacheByModel.has(modelVersion)) {
    centeringCacheByModel.delete(modelVersion);
  }
  while (centeringCacheByModel.size >= MAX_CACHED_MODELS) {
    const oldestKey = centeringCacheByModel.keys().next().value;
    if (oldestKey === undefined) break;
    centeringCacheByModel.delete(oldestKey);
  }
  centeringCacheByModel.set(modelVersion, entry);
}

const WD_PHOTO_SIGNALS = new Set([
  'photo (medium)',
  'photorealistic',
  'realistic',
  'cosplay',
  'cosplay photo',
]);
const WD_3D_SIGNALS = new Set(['3d', 'cg', 'render']);
const WD_ILLUST_SIGNALS = new Set([
  'sketch',
  'lineart',
  'anime coloring',
  'cel rendering',
  'watercolor (medium)',
  'traditional media',
  'monochrome',
]);

export function inferFileMediaDomain(
  queryVec: Float32Array,
  wdTags: WdPredictedTag[],
  cache: DomainCenteringCache
): {
  domain: MediaDomain | null;
  confidence: number;
  scores: Partial<Record<MediaDomain, number>>;
} {
  const scores: Partial<Record<MediaDomain, number>> = {};
  if (cache.validDomainCount < 2 || queryVec.length !== cache.dimension) {
    return { domain: null, confidence: 0, scores };
  }

  const wdPrior: Record<MediaDomain, number> = { photo: 0, illust: 0, '3d': 0 };
  for (const wt of wdTags) {
    const s = Number.isFinite(wt.score) ? wt.score : 0;
    if (s < 0.35) continue;
    const key = wt.name.toLowerCase().replace(/_/g, ' ').trim();
    if (WD_PHOTO_SIGNALS.has(key)) {
      wdPrior.photo = Math.max(wdPrior.photo, s * 0.14);
    } else if (WD_3D_SIGNALS.has(key)) {
      wdPrior['3d'] = Math.max(wdPrior['3d'], s * 0.14);
    } else if (WD_ILLUST_SIGNALS.has(key)) {
      wdPrior.illust = Math.max(wdPrior.illust, s * 0.08);
    }
  }

  const ranked: Array<{ domain: MediaDomain; score: number }> = [];
  for (const domain of ALL_MEDIA_DOMAINS) {
    const centroid = cache.centroids[domain];
    if (!centroid) continue;
    const sim = dotProductVectorSlot(centroid, queryVec, 0, cache.dimension) + wdPrior[domain];
    scores[domain] = +sim.toFixed(4);
    ranked.push({ domain, score: sim });
  }

  if (ranked.length < 2) {
    return { domain: null, confidence: 0, scores };
  }
  ranked.sort((a, b) => b.score - a.score);
  const margin = Math.max(0, ranked[0].score - ranked[1].score);
  return {
    domain: ranked[0].domain,
    confidence: +margin.toFixed(4),
    scores,
  };
}

/**
 * Searches the contiguous RAM vector index using style-debiased cosine similarity
 * with O(1) extra vector allocation, enabling cross-domain retrieval (photo <-> illust <-> 3d)
 * for shared concepts such as poses, camera viewpoints, costumes, and subject scale.
 */
export function searchSimilarContentDebiased(params: {
  queryVec: Float32Array;
  queryDomain: MediaDomain | null;
  excludeFileId: number;
  idx: FlatVectorIndex;
  cache: DomainCenteringCache;
  limit?: number;
  minSimilarity?: number;
}): Array<{ fileId: number; similarity: number }> {
  const {
    queryVec,
    queryDomain,
    excludeFileId,
    idx,
    cache,
    limit = 30,
    minSimilarity = 0.42,
  } = params;

  if (
    !queryDomain ||
    cache.validDomainCount < 2 ||
    cache.indexCount !== idx.count ||
    queryVec.length !== idx.dimension
  ) {
    return [];
  }

  const queryCentroid = cache.centroids[queryDomain];
  if (!queryCentroid) return [];

  const dim = idx.dimension;
  const alpha = cache.alpha;
  const qContent = computeStyleDebiasedVector(queryVec, queryCentroid, alpha);

  // Precompute 3 scalar dot products: <qContent, mu_d>
  const qDotDomain = new Float32Array(3);
  for (let i = 0; i < ALL_MEDIA_DOMAINS.length; i++) {
    const c = cache.centroids[ALL_MEDIA_DOMAINS[i]];
    if (c) {
      qDotDomain[i] = dotProductVectorSlot(qContent, c, 0, dim);
    }
  }

  const candidateCap = Math.min(Math.max(limit * 2, 40), 200);
  const topIds = new Int32Array(candidateCap);
  const topScores = new Float32Array(candidateCap);
  let topSize = 0;
  let minTopIdx = 0;
  let minTopScore = minSimilarity;

  const { count, fileIds, vectors } = idx;
  const { slotDomainIdx, slotDomainDot, slotDebiasedInvNorm } = cache;

  for (let slot = 0; slot < count; slot++) {
    const fid = fileIds[slot];
    if (fid === excludeFileId) continue;

    const rawDot = dotProductVectorSlot(qContent, vectors, slot * dim, dim);
    const dIdx = slotDomainIdx[slot];
    const sim =
      dIdx >= 0
        ? (rawDot - alpha * slotDomainDot[slot] * qDotDomain[dIdx]) * slotDebiasedInvNorm[slot]
        : rawDot;

    if (sim < minTopScore) continue;

    if (topSize < candidateCap) {
      topIds[topSize] = fid;
      topScores[topSize] = sim;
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
      topScores[minTopIdx] = sim;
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

  const results: Array<{ fileId: number; similarity: number }> = [];
  for (let k = 0; k < topSize; k++) {
    results.push({
      fileId: topIds[k],
      similarity: Math.min(1, Math.max(-1, topScores[k])),
    });
  }
  results.sort((a, b) => b.similarity - a.similarity);
  return results.slice(0, limit);
}
