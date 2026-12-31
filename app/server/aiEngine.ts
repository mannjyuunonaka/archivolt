import fs from 'node:fs';
import path from 'node:path';
import { MODELS_DIR, THUMBNAILS_DIR } from './paths.ts';
import {
  db,
  CLIP_EMBEDDING_DIM,
  CLIP_MODEL_VERSION,
  bufferToFloat32Embedding,
  getFileEmbedding,
  upsertFileEmbeddingsBatch,
  deleteFileEmbedding,
} from './db.ts';
import {
  type ExecutionProviderKey,
  isVisionModelFileReady,
  getWorkerVisionProviderSummary,
  warmupVisionInWorker,
  embedThumbnailsInWorker,
} from './aiWorkerClient.ts';
import { SIGLIP2_MODEL_VERSION, SIGLIP2_EMBEDDING_DIM } from './aiModels.ts';
import { embedSiglip2ThumbnailsInWorker } from './siglip2Client.ts';

export type { ExecutionProviderKey };
export { isVisionModelFileReady };

export function getVisionModelPath(): string {
  return path.join(MODELS_DIR, 'clip-vit-base-patch32', 'vision_model.onnx');
}

export async function ensureClipSession(): Promise<{
  providerLabel: string;
  providerKey: ExecutionProviderKey;
  isGpu: boolean;
}> {
  return warmupVisionInWorker();
}

export function getClipProviderSummary(): {
  provider: string;
  providerKey: ExecutionProviderKey | 'uninitialized';
  isGpu: boolean;
  modelLoaded: boolean;
  modelFileReady: boolean;
} {
  return getWorkerVisionProviderSummary();
}

/**
 * Resolve ONLY SSD WebP thumbnails inside THUMBNAILS_DIR.
 * Strictly prohibits accessing any watched_folder original media path.
 */
export function resolveSsdThumbnailAbsPath(file: {
  thumbnail_path: string | null;
  content_hash?: string | null;
  file_hash: string;
}): string | null {
  const candidates: string[] = [];
  if (file.thumbnail_path) {
    candidates.push(path.basename(file.thumbnail_path));
  }
  const hashName = file.content_hash || file.file_hash;
  if (hashName) {
    candidates.push(`${hashName}.webp`);
  }

  const rootNorm = path.resolve(THUMBNAILS_DIR);
  for (const relName of candidates) {
    const abs = path.resolve(rootNorm, relName);
    if (!abs.startsWith(rootNorm + path.sep)) continue;
    if (fs.existsSync(abs)) {
      return abs;
    }
  }
  return null;
}

/**
 * Offload WebP decoding + CLIP normalization + ONNX Runtime GPU/CPU inference
 * entirely to the dedicated background worker_threads worker with zero-copy ArrayBuffer transfer.
 */
export async function computeClipEmbeddingsForThumbnails(
  items: Array<{ fileId: number; thumbAbsPath: string }>,
  onProgress?: (doneCount: number) => void
): Promise<Array<{ fileId: number; embedding: Float32Array }>> {
  return embedThumbnailsInWorker(items, onProgress);
}

// ─────────────────────────────────────────────────────────────
// High-Speed Multi-Model Contiguous Float32Array Vector Index
// ─────────────────────────────────────────────────────────────

export interface FlatVectorIndex {
  modelVersion: string;
  dimension: number;
  capacity: number;
  count: number;
  fileIds: Int32Array;
  vectors: Float32Array;
  idToSlot: Map<number, number>;
}

const vectorIndexesByModel = new Map<string, FlatVectorIndex>();
const vectorIndexDropListeners = new Set<(modelVersion: string) => void>();

/**
 * Registers a cleanup listener invoked whenever a model vector index is dropped
 * from RAM, preventing dependent caches from holding stale metadata or centroids.
 */
export function onVectorIndexDropped(listener: (modelVersion: string) => void): () => void {
  vectorIndexDropListeners.add(listener);
  return () => {
    vectorIndexDropListeners.delete(listener);
  };
}

function createFlatVectorIndex(
  modelVersion: string,
  dimension: number,
  initialCapacity: number
): FlatVectorIndex {
  const cap = Math.max(256, initialCapacity);
  return {
    modelVersion,
    dimension,
    capacity: cap,
    count: 0,
    fileIds: new Int32Array(cap),
    vectors: new Float32Array(cap * dimension),
    idToSlot: new Map<number, number>(),
  };
}

function growFlatVectorIndex(idx: FlatVectorIndex, minCapacity: number): void {
  let nextCap = idx.capacity * 2;
  while (nextCap < minCapacity) nextCap *= 2;
  const nextIds = new Int32Array(nextCap);
  nextIds.set(idx.fileIds.subarray(0, idx.count));
  const nextVecs = new Float32Array(nextCap * idx.dimension);
  nextVecs.set(idx.vectors.subarray(0, idx.count * idx.dimension));
  idx.capacity = nextCap;
  idx.fileIds = nextIds;
  idx.vectors = nextVecs;
}

export function ensureVectorIndexLoaded(
  modelVersion = CLIP_MODEL_VERSION,
  dimension = CLIP_EMBEDDING_DIM
): FlatVectorIndex {
  const existing = vectorIndexesByModel.get(modelVersion);
  if (existing) return existing;

  const t0 = performance.now();
  const countRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM file_embeddings fe
       INNER JOIN files f ON f.id = fe.file_id
       WHERE f.is_deleted = 0 AND fe.model_version = ?`
    )
    .get(modelVersion) as { cnt: number };

  const idx = createFlatVectorIndex(modelVersion, dimension, (countRow?.cnt ?? 0) + 512);

  const stmt = db.prepare(`
    SELECT fe.file_id, fe.embedding
    FROM file_embeddings fe
    INNER JOIN files f ON f.id = fe.file_id
    WHERE f.is_deleted = 0 AND fe.model_version = ?
  `);

  for (const row of stmt.iterate(modelVersion) as IterableIterator<{
    file_id: number;
    embedding: Buffer;
  }>) {
    const parsed = bufferToFloat32Embedding(row.embedding);
    if (!parsed || parsed.length !== dimension) continue;
    if (idx.count >= idx.capacity) {
      growFlatVectorIndex(idx, idx.count + 1);
    }
    const slot = idx.count++;
    idx.fileIds[slot] = row.file_id;
    idx.vectors.set(parsed, slot * dimension);
    idx.idToSlot.set(row.file_id, slot);
  }

  vectorIndexesByModel.set(modelVersion, idx);
  console.log(
    `[AI VectorIndex] Loaded ${idx.count} normalized ${dimension}-d vectors (${modelVersion}) into RAM in ${(
      performance.now() - t0
    ).toFixed(1)}ms`
  );
  return idx;
}

export function upsertVectorsInMemoryIndex(
  items: Array<{ fileId: number; embedding: Float32Array }>,
  modelVersion = CLIP_MODEL_VERSION
): void {
  const idx = vectorIndexesByModel.get(modelVersion);
  if (!idx || items.length === 0) return;

  const dim = idx.dimension;
  for (const item of items) {
    if (item.embedding.length !== dim) continue;
    const existingSlot = idx.idToSlot.get(item.fileId);
    if (existingSlot !== undefined) {
      idx.vectors.set(item.embedding, existingSlot * dim);
    } else {
      if (idx.count >= idx.capacity) {
        growFlatVectorIndex(idx, idx.count + items.length);
      }
      const slot = idx.count++;
      idx.fileIds[slot] = item.fileId;
      idx.vectors.set(item.embedding, slot * dim);
      idx.idToSlot.set(item.fileId, slot);
    }
  }
}

export function invalidateFileEmbeddingEverywhere(fileId: number, modelVersion?: string): void {
  deleteFileEmbedding(fileId, modelVersion);

  const targetIndexes = modelVersion
    ? [vectorIndexesByModel.get(modelVersion)].filter((x): x is FlatVectorIndex => Boolean(x))
    : Array.from(vectorIndexesByModel.values());

  for (const idx of targetIndexes) {
    const slot = idx.idToSlot.get(fileId);
    if (slot === undefined) continue;
    const dim = idx.dimension;
    const lastSlot = idx.count - 1;
    if (slot !== lastSlot) {
      const movedFileId = idx.fileIds[lastSlot];
      idx.fileIds[slot] = movedFileId;
      idx.vectors.copyWithin(slot * dim, lastSlot * dim, (lastSlot + 1) * dim);
      idx.idToSlot.set(movedFileId, slot);
    }
    idx.count--;
    idx.idToSlot.delete(fileId);
  }
}

export function dropModelVectorIndexFromMemory(modelVersion: string): void {
  vectorIndexesByModel.delete(modelVersion);
  for (const listener of vectorIndexDropListeners) {
    try {
      listener(modelVersion);
    } catch {
      // Ignore listener errors during index eviction
    }
  }
}

export async function getOrComputeSingleFileEmbedding(
  file: {
    id: number;
    thumbnail_path: string | null;
    content_hash?: string | null;
    file_hash: string;
  },
  modelVersion = CLIP_MODEL_VERSION
): Promise<Float32Array | null> {
  const dim = modelVersion === SIGLIP2_MODEL_VERSION ? SIGLIP2_EMBEDDING_DIM : CLIP_EMBEDDING_DIM;
  const idx = ensureVectorIndexLoaded(modelVersion, dim);
  const existingSlot = idx.idToSlot.get(file.id);
  if (existingSlot !== undefined) {
    const start = existingSlot * idx.dimension;
    return idx.vectors.slice(start, start + idx.dimension);
  }

  const fromDb = getFileEmbedding(file.id, modelVersion);
  if (fromDb && fromDb.length === dim) {
    upsertVectorsInMemoryIndex([{ fileId: file.id, embedding: fromDb }], modelVersion);
    return fromDb;
  }

  const thumbAbsPath = resolveSsdThumbnailAbsPath(file);
  if (!thumbAbsPath) {
    return null;
  }

  const computed =
    modelVersion === SIGLIP2_MODEL_VERSION
      ? await embedSiglip2ThumbnailsInWorker([{ fileId: file.id, thumbAbsPath }])
      : await computeClipEmbeddingsForThumbnails([{ fileId: file.id, thumbAbsPath }]);
  if (computed.length === 0) return null;

  upsertFileEmbeddingsBatch([
    {
      fileId: file.id,
      embedding: computed[0].embedding,
      modelVersion,
    },
  ]);
  upsertVectorsInMemoryIndex(computed, modelVersion);
  return computed[0].embedding;
}

/**
 * Fast 4-lane unrolled inner product between a query vector and a vector slab slice.
 */
export function dotProductVectorSlot(
  queryEmbedding: Float32Array,
  vectors: Float32Array,
  base: number,
  dimension: number
): number {
  let sum0 = 0;
  let sum1 = 0;
  let sum2 = 0;
  let sum3 = 0;

  let d = 0;
  const unrollEnd = dimension - (dimension % 4);
  for (; d < unrollEnd; d += 4) {
    sum0 += queryEmbedding[d] * vectors[base + d];
    sum1 += queryEmbedding[d + 1] * vectors[base + d + 1];
    sum2 += queryEmbedding[d + 2] * vectors[base + d + 2];
    sum3 += queryEmbedding[d + 3] * vectors[base + d + 3];
  }
  let sim = sum0 + sum1 + sum2 + sum3;
  for (; d < dimension; d++) {
    sim += queryEmbedding[d] * vectors[base + d];
  }
  return sim;
}

/**
 * Pure inner-product cosine similarity scan over L2-normalized contiguous Float32Array slab.
 */
export function searchSimilarByCosine(
  queryEmbedding: Float32Array,
  excludeFileId: number,
  limit = 40,
  minSimilarity = 0.58,
  modelVersion = CLIP_MODEL_VERSION
): {
  matches: Array<{ fileId: number; similarity: number }>;
  indexedCount: number;
  elapsedMs: number;
} {
  const idx = ensureVectorIndexLoaded(modelVersion, queryEmbedding.length);
  const t0 = performance.now();

  const candidateCap = Math.min(Math.max(limit * 2, 60), 300);
  const topIds = new Int32Array(candidateCap);
  const topScores = new Float32Array(candidateCap);
  let topSize = 0;
  let minTopIdx = 0;
  let minTopScore = minSimilarity;

  const { count, fileIds, vectors, dimension } = idx;

  for (let slot = 0; slot < count; slot++) {
    const fid = fileIds[slot];
    if (fid === excludeFileId) continue;

    const sim = dotProductVectorSlot(queryEmbedding, vectors, slot * dimension, dimension);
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

  return {
    matches: results.slice(0, candidateCap),
    indexedCount: count,
    elapsedMs: +(performance.now() - t0).toFixed(2),
  };
}
