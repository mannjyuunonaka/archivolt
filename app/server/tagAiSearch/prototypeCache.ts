import {
  db,
  upsertFileEmbeddingsBatch,
} from '../db.ts';
import {
  ensureClipSession,
  resolveSsdThumbnailAbsPath,
  computeClipEmbeddingsForThumbnails,
  upsertVectorsInMemoryIndex,
  dotProductVectorSlot,
  onVectorIndexDropped,
  type FlatVectorIndex,
} from '../aiEngine.ts';
import {
  ALL_MEDIA_DOMAINS,
  STYLE_DEBIASED_FACETS,
  type MediaDomain,
  type TagTaxonomyIndex,
} from '../tagTaxonomy.ts';
import { SIGLIP2_MODEL_VERSION } from '../aiModels.ts';
import { embedSiglip2ThumbnailsInWorker } from '../siglip2Client.ts';
import {
  SQLITE_IN_CHUNK_SIZE,
  type CachedPrototypeEntry,
  type MatchedTagDescriptor,
  type TagNegativePrototype,
  type TagVisualPrototypes,
} from './types.ts';
import { getTagFileStats } from './queryParser.ts';

export const MAX_TAG_SAMPLE_VECTORS = 420;
const MAX_SUB_PROTOTYPES = 8;
const MAX_NEG_SUB_PROTOTYPES = 6;
const ON_DEMAND_EMBED_TRIGGER_THRESHOLD = 32;
const ON_DEMAND_EMBED_MAX_ITEMS = 32;
const PROTOTYPE_CACHE_MAX_ENTRIES = 64;
const PROTOTYPE_CACHE_TTL_MS = 120_000;

const tagPrototypeCache = new Map<number, CachedPrototypeEntry>();

export function invalidateTagPrototypeCache(): void {
  tagPrototypeCache.clear();
}

export function getTagPrototypeCacheStats(): { size: number; maxEntries: number } {
  return {
    size: tagPrototypeCache.size,
    maxEntries: PROTOTYPE_CACHE_MAX_ENTRIES,
  };
}

// Release cached prototypes immediately when a vector index is dropped (e.g. model switch)
onVectorIndexDropped(() => {
  invalidateTagPrototypeCache();
});

export function cacheTagPrototype(
  tagId: number,
  signature: string,
  prototype: TagVisualPrototypes | null
): void {
  if (tagPrototypeCache.size >= PROTOTYPE_CACHE_MAX_ENTRIES && !tagPrototypeCache.has(tagId)) {
    const oldestKey = tagPrototypeCache.keys().next().value;
    if (oldestKey !== undefined) {
      tagPrototypeCache.delete(oldestKey);
    }
  }
  tagPrototypeCache.set(tagId, {
    signature,
    prototype,
    cachedAt: Date.now(),
  });
}

export function normalizeL2InPlace(vec: Float32Array): Float32Array {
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

export function dotArrays(a: Float32Array, b: Float32Array): number {
  return dotProductVectorSlot(a, b, 0, a.length);
}

export function sampleEvenly(fileIds: number[], maxCount: number): number[] {
  if (fileIds.length <= maxCount) return fileIds;
  const sampled: number[] = [];
  const step = fileIds.length / maxCount;
  for (let i = 0; i < maxCount; i++) {
    sampled.push(fileIds[Math.floor(i * step)]);
  }
  return sampled;
}

export function buildSubPrototypes(
  sampleVecs: Float32Array[],
  centroid: Float32Array,
  dim: number,
  maxSubPrototypes: number
): Float32Array[] {
  const targetK = Math.min(maxSubPrototypes, sampleVecs.length);
  const seedIndices: number[] = [];

  let bestCentralIdx = 0;
  let bestCentralSim = -Infinity;
  for (let i = 0; i < sampleVecs.length; i++) {
    const sim = dotArrays(centroid, sampleVecs[i]);
    if (sim > bestCentralSim) {
      bestCentralSim = sim;
      bestCentralIdx = i;
    }
  }
  seedIndices.push(bestCentralIdx);

  const maxSimToSeeds = new Float32Array(sampleVecs.length);
  for (let i = 0; i < sampleVecs.length; i++) {
    maxSimToSeeds[i] = dotArrays(sampleVecs[bestCentralIdx], sampleVecs[i]);
  }

  while (seedIndices.length < targetK) {
    let farthestIdx = -1;
    let lowestMaxSim = Infinity;
    for (let i = 0; i < sampleVecs.length; i++) {
      if (maxSimToSeeds[i] < lowestMaxSim) {
        lowestMaxSim = maxSimToSeeds[i];
        farthestIdx = i;
      }
    }
    if (farthestIdx < 0 || lowestMaxSim >= 0.86) break;
    seedIndices.push(farthestIdx);
    const newSeed = sampleVecs[farthestIdx];
    for (let i = 0; i < sampleVecs.length; i++) {
      const s = dotArrays(newSeed, sampleVecs[i]);
      if (s > maxSimToSeeds[i]) {
        maxSimToSeeds[i] = s;
      }
    }
  }

  const accum = seedIndices.map(() => new Float32Array(dim));
  const counts = new Int32Array(seedIndices.length);

  for (let i = 0; i < sampleVecs.length; i++) {
    const vec = sampleVecs[i];
    let bestSeed = 0;
    let bestSim = -Infinity;
    for (let s = 0; s < seedIndices.length; s++) {
      const sim = dotArrays(sampleVecs[seedIndices[s]], vec);
      if (sim > bestSim) {
        bestSim = sim;
        bestSeed = s;
      }
    }
    counts[bestSeed]++;
    const targetAcc = accum[bestSeed];
    for (let d = 0; d < dim; d++) {
      targetAcc[d] += vec[d];
    }
  }

  const minClusterSize = sampleVecs.length >= 10 ? 2 : 1;
  const subPrototypes: Float32Array[] = [];
  for (let s = 0; s < seedIndices.length; s++) {
    if (counts[s] >= minClusterSize) {
      subPrototypes.push(normalizeL2InPlace(accum[s]));
    }
  }
  if (subPrototypes.length === 0) {
    subPrototypes.push(centroid);
  }
  return subPrototypes;
}

/**
 * Builds a centroid plus up to MAX_SUB_PROTOTYPES greedy farthest-point visual cluster prototypes
 * for a tag, filtering singleton outliers when sufficient samples exist.
 */
export function computeTagVisualPrototypes(
  tag: MatchedTagDescriptor,
  idx: FlatVectorIndex,
  taxonomy?: TagTaxonomyIndex
): TagVisualPrototypes | null {
  const stats = getTagFileStats(tag.id, tag.descendantTagIds, idx);
  const signature = `${idx.modelVersion}:${stats.directCount}:${stats.descendantCount}:${stats.indexedFileIds.length}`;

  const cached = tagPrototypeCache.get(tag.id);
  if (
    cached &&
    cached.signature === signature &&
    Date.now() - cached.cachedAt < PROTOTYPE_CACHE_TTL_MS
  ) {
    return cached.prototype;
  }

  if (stats.indexedFileIds.length === 0) {
    cacheTagPrototype(tag.id, signature, null);
    return null;
  }

  const chosenIds = sampleEvenly(stats.indexedFileIds, MAX_TAG_SAMPLE_VECTORS);
  const dim = idx.dimension;
  const sampleVecs: Float32Array[] = [];
  const sampleFileIds: number[] = [];

  const centroid = new Float32Array(dim);
  for (const fid of chosenIds) {
    const slot = idx.idToSlot.get(fid);
    if (slot === undefined) continue;
    const slice = idx.vectors.subarray(slot * dim, (slot + 1) * dim);
    sampleVecs.push(slice);
    sampleFileIds.push(fid);
    for (let d = 0; d < dim; d++) {
      centroid[d] += slice[d];
    }
  }

  if (sampleVecs.length === 0) {
    cacheTagPrototype(tag.id, signature, null);
    return null;
  }

  normalizeL2InPlace(centroid);

  // Fair per-domain sub-prototype allocation for style-debiased shared facets (pose/camera/costume/scale)
  // so minority photo/3D samples are not drowned out by majority illustrations, while preserving
  // unlabelled samples and deterministically excluding ambiguous multi-domain files via bitmask.
  const tagMeta = taxonomy?.byId.get(tag.id);
  let subPrototypes: Float32Array[] = [];
  if (
    taxonomy &&
    taxonomy.hasAnyMediaDomains &&
    tagMeta &&
    tagMeta.effectiveFacetRole &&
    STYLE_DEBIASED_FACETS.has(tagMeta.effectiveFacetRole) &&
    sampleFileIds.length >= 4
  ) {
    const domainTagIdsAll: number[] = [];
    const domainBitOfTagId = new Map<number, number>();
    for (const domain of ALL_MEDIA_DOMAINS) {
      const bit = domain === 'photo' ? 1 : domain === 'illust' ? 2 : 4;
      for (const dtid of taxonomy.domainTagIds[domain]) {
        domainTagIdsAll.push(dtid);
        domainBitOfTagId.set(dtid, bit);
      }
    }
    if (domainTagIdsAll.length > 0) {
      const domainMaskByFile = new Map<number, number>();
      const halfChunk = Math.floor(SQLITE_IN_CHUNK_SIZE / 2);
      for (let fi = 0; fi < sampleFileIds.length; fi += halfChunk) {
        const fChunk = sampleFileIds.slice(fi, fi + halfChunk);
        const fPh = fChunk.map(() => '?').join(',');
        for (let di = 0; di < domainTagIdsAll.length; di += halfChunk) {
          const dChunk = domainTagIdsAll.slice(di, di + halfChunk);
          const dPh = dChunk.map(() => '?').join(',');
          const stmt = db.prepare(
            `SELECT file_id, tag_id FROM file_tags WHERE file_id IN (${fPh}) AND tag_id IN (${dPh})`
          );
          for (const lr of stmt.iterate(...fChunk, ...dChunk) as IterableIterator<{
            file_id: number;
            tag_id: number;
          }>) {
            const bit = domainBitOfTagId.get(lr.tag_id) ?? 0;
            if (bit > 0) {
              domainMaskByFile.set(lr.file_id, (domainMaskByFile.get(lr.file_id) ?? 0) | bit);
            }
          }
        }
      }

      const vecsByDomain: Record<MediaDomain, Float32Array[]> = {
        photo: [],
        illust: [],
        '3d': [],
      };
      const unlabelledVecs: Float32Array[] = [];
      for (let i = 0; i < sampleFileIds.length; i++) {
        const mask = domainMaskByFile.get(sampleFileIds[i]) ?? 0;
        if (mask === 1) vecsByDomain.photo.push(sampleVecs[i]);
        else if (mask === 2) vecsByDomain.illust.push(sampleVecs[i]);
        else if (mask === 4) vecsByDomain['3d'].push(sampleVecs[i]);
        else unlabelledVecs.push(sampleVecs[i]);
      }

      const populatedDomains = ALL_MEDIA_DOMAINS.filter((d) => vecsByDomain[d].length >= 2);
      if (populatedDomains.length >= 2) {
        const labelledCount = populatedDomains.reduce(
          (sum, d) => sum + vecsByDomain[d].length,
          0
        );
        const includeUnlabelledBucket = unlabelledVecs.length >= 2;
        const lowLabelCoverage = labelledCount / sampleVecs.length < 0.25;
        const perDomainBudget = includeUnlabelledBucket
          ? lowLabelCoverage
            ? 1
            : Math.max(
                1,
                Math.min(2, Math.floor((MAX_SUB_PROTOTYPES - 2) / populatedDomains.length))
              )
          : Math.max(2, Math.floor(MAX_SUB_PROTOTYPES / populatedDomains.length));

        const appendGroupPrototypes = (groupVecs: Float32Array[], budget: number) => {
          if (groupVecs.length === 0 || budget <= 0 || subPrototypes.length >= MAX_SUB_PROTOTYPES) {
            return;
          }
          const groupCentroid = new Float32Array(dim);
          for (const v of groupVecs) {
            for (let k = 0; k < dim; k++) groupCentroid[k] += v[k];
          }
          normalizeL2InPlace(groupCentroid);
          const groupSubs = buildSubPrototypes(groupVecs, groupCentroid, dim, budget);
          for (const sp of groupSubs) {
            if (subPrototypes.length < MAX_SUB_PROTOTYPES) {
              subPrototypes.push(sp);
            }
          }
        };

        for (const d of populatedDomains) {
          appendGroupPrototypes(vecsByDomain[d], perDomainBudget);
        }
        if (includeUnlabelledBucket && subPrototypes.length < MAX_SUB_PROTOTYPES) {
          appendGroupPrototypes(unlabelledVecs, MAX_SUB_PROTOTYPES - subPrototypes.length);
        }
      }
    }
  }

  if (subPrototypes.length === 0) {
    subPrototypes = buildSubPrototypes(sampleVecs, centroid, dim, MAX_SUB_PROTOTYPES);
  }

  const proto: TagVisualPrototypes = {
    tagId: tag.id,
    centroid,
    subPrototypes,
    sampleCount: sampleVecs.length,
  };
  cacheTagPrototype(tag.id, signature, proto);
  return proto;
}

export function buildNegativePrototypeFromFileIds(
  fileIds: number[],
  posCentroid: Float32Array,
  strength: 'strong' | 'soft',
  idx: FlatVectorIndex
): TagNegativePrototype | null {
  if (fileIds.length === 0) return null;
  const chosen = sampleEvenly(fileIds, MAX_TAG_SAMPLE_VECTORS);
  const dim = idx.dimension;
  const sampleVecs: Float32Array[] = [];
  const negCentroid = new Float32Array(dim);

  for (const fid of chosen) {
    const slot = idx.idToSlot.get(fid);
    if (slot === undefined) continue;
    const slice = idx.vectors.subarray(slot * dim, (slot + 1) * dim);
    sampleVecs.push(slice);
    for (let d = 0; d < dim; d++) {
      negCentroid[d] += slice[d];
    }
  }

  if (sampleVecs.length === 0) return null;
  normalizeL2InPlace(negCentroid);
  const subPrototypes = buildSubPrototypes(sampleVecs, negCentroid, dim, MAX_NEG_SUB_PROTOTYPES);

  const alpha = strength === 'strong' ? 0.55 : 0.35;
  const discriminativeDir = new Float32Array(dim);
  for (let d = 0; d < dim; d++) {
    discriminativeDir[d] = posCentroid[d] - alpha * negCentroid[d];
  }
  normalizeL2InPlace(discriminativeDir);

  return {
    centroid: negCentroid,
    subPrototypes,
    discriminativeDir,
    sampleCount: sampleVecs.length,
    strength,
  };
}

/**
 * Safely embeds missing SSD thumbnails on the GPU for matched tags that currently have
 * too few indexed vectors, ensuring immediate visual prototype accuracy without touching HDD originals.
 */
export async function ensureMatchedTagsEmbeddedOnGpu(
  matchedTags: MatchedTagDescriptor[],
  taggedFileSetsByTag: Map<number, Set<number>>,
  idx: FlatVectorIndex,
  activeModelId: string
): Promise<number> {
  if (matchedTags.length === 0) return 0;

  const candidateIds: number[] = [];
  const seen = new Set<number>();

  for (const tag of matchedTags) {
    if (tag.indexedVectorCount >= ON_DEMAND_EMBED_TRIGGER_THRESHOLD) continue;
    const tagFiles = taggedFileSetsByTag.get(tag.id);
    if (!tagFiles || tagFiles.size === 0) continue;

    for (const fileId of tagFiles) {
      if (seen.has(fileId) || idx.idToSlot.has(fileId)) continue;
      seen.add(fileId);
      candidateIds.push(fileId);
      if (candidateIds.length >= ON_DEMAND_EMBED_MAX_ITEMS) break;
    }
    if (candidateIds.length >= ON_DEMAND_EMBED_MAX_ITEMS) break;
  }

  if (candidateIds.length === 0) return 0;

  const ph = candidateIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT f.id, f.thumbnail_path, f.file_hash, f.content_hash
       FROM files f
       LEFT JOIN file_embeddings fe ON fe.file_id = f.id AND fe.model_version = ?
       WHERE f.id IN (${ph})
         AND f.is_deleted = 0
         AND f.media_type = 'image'
         AND fe.file_id IS NULL`
    )
    .all(activeModelId, ...candidateIds) as Array<{
    id: number;
    thumbnail_path: string | null;
    file_hash: string;
    content_hash: string | null;
  }>;

  if (rows.length === 0) return 0;

  const validItems: Array<{ fileId: number; thumbAbsPath: string }> = [];
  for (const row of rows) {
    const thumbAbsPath = resolveSsdThumbnailAbsPath(row);
    if (thumbAbsPath) {
      validItems.push({ fileId: row.id, thumbAbsPath });
    }
  }

  if (validItems.length === 0) return 0;

  let computed: Array<{ fileId: number; embedding: Float32Array }>;
  if (activeModelId === SIGLIP2_MODEL_VERSION) {
    computed = await embedSiglip2ThumbnailsInWorker(validItems);
  } else {
    await ensureClipSession();
    computed = await computeClipEmbeddingsForThumbnails(validItems);
  }
  if (computed.length === 0) return 0;

  upsertFileEmbeddingsBatch(
    computed.map((item) => ({
      fileId: item.fileId,
      embedding: item.embedding,
      modelVersion: activeModelId,
    }))
  );
  upsertVectorsInMemoryIndex(computed, activeModelId);

  // Refresh indexed counts and invalidate stale prototypes for updated tags
  for (const tag of matchedTags) {
    tagPrototypeCache.delete(tag.id);
    const filesForTag = taggedFileSetsByTag.get(tag.id);
    if (filesForTag) {
      let indexed = 0;
      for (const fid of filesForTag) {
        if (idx.idToSlot.has(fid)) indexed++;
      }
      tag.indexedVectorCount = indexed;
    }
  }

  return computed.length;
}
