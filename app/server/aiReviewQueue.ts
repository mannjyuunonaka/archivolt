import { db, CLIP_MODEL_VERSION, getDbChangeStamp, type DbTagBadge } from './db.ts';
import {
  ensureVectorIndexLoaded,
  dotProductVectorSlot,
  onVectorIndexDropped,
} from './aiEngine.ts';
import {
  SIGLIP2_MODEL_VERSION,
  getActiveEmbeddingModelId,
  getModelSpec,
  isEmbeddingModelFilesReady,
} from './aiModels.ts';
import { WD_TAGGER_MODEL_VERSION } from './wdTaggerClient.ts';
import { evaluateWdTagFusion } from './aiTagSuggestScoring.ts';
import type { WdPredictedTag } from './wdTaggerWorker.ts';
import { buildTagTaxonomyIndex, type TagTaxonomyIndex } from './tagTaxonomy.ts';
import { pickLocale, type ServerLocale } from './i18n.ts';

export type AiReviewQueueMode = 'review' | 'stale' | 'reviewed';
export type AiReviewLevel = 0 | 1 | 2;

export interface AiReviewConflictPair {
  parentTagId: number;
  parentTagName: string;
  tagA: { id: number; name: string; score: number };
  tagB: { id: number; name: string; score: number };
  margin: number;
}

export interface AiReviewQueueItem {
  id: number;
  folder_id: number | null;
  folder_name: string | null;
  relative_path: string;
  filename: string;
  original_name: string | null;
  ext: string;
  media_type: 'image' | 'video' | 'pdf';
  file_size: number;
  file_hash: string;
  content_hash: string | null;
  width: number;
  height: number;
  aspect_ratio: number;
  duration: number;
  page_count: number;
  thumbnail_path: string | null;
  preview_path: string | null;
  taken_at: string | null;
  mtime: number;
  is_deleted: number;
  rating: number;
  is_favorite: number;
  thumb_version: number;
  notes: string;
  rotation: number;
  stack_id: number | null;
  stack_order: number;
  is_stack_cover: number;
  is_animated: number;
  ai_reviewed_at: string | null;
  ai_review_level: AiReviewLevel;
  created_at: string;
  tags: DbTagBadge[];
  reviewScore: number;
  reasons: string[];
  conflictPairs: AiReviewConflictPair[];
  ambiguousCandidateCount: number;
  wdHighConfidenceCount: number;
  suggestedTags: Array<{ id: number; name: string; color: string; score: number }>;
  isStaleForNewTags: boolean;
}

export interface AiReviewQueueOptions {
  mode?: AiReviewQueueMode;
  limit?: number;
  minLevel?: 1 | 2;
  sinceTagId?: number | null;
  sampleLimit?: number;
  locale?: ServerLocale;
}

export interface AiReviewQueueResult {
  mode: AiReviewQueueMode;
  items: AiReviewQueueItem[];
  totalMatched: number;
  scannedCount: number;
  latestTagCreatedAt: string | null;
  summary: AiReviewSummary;
  elapsedMs: number;
}

export interface AiReviewSummary {
  totalImages: number;
  reviewedCount: number;
  goldCount: number;
  unreviewedCount: number;
  staleForNewTagsCount: number;
  latestTagCreatedAt: string | null;
}

interface TagMetaRow {
  id: number;
  name: string;
  color: string;
  parent_id: number | null;
  is_category: number;
  is_exclusive: number;
  created_at: string;
}

interface TagCentroidProto {
  tagId: number;
  name: string;
  color: string;
  parentId: number | null;
  centroid: Float32Array;
  sampleCount: number;
}

interface FileDetailRow {
  id: number;
  folder_id: number | null;
  folder_name: string | null;
  relative_path: string;
  filename: string;
  original_name: string | null;
  ext: string;
  media_type: 'image' | 'video' | 'pdf';
  file_size: number;
  file_hash: string;
  content_hash: string | null;
  width: number;
  height: number;
  aspect_ratio: number;
  duration: number;
  page_count: number;
  thumbnail_path: string | null;
  preview_path: string | null;
  taken_at: string | null;
  mtime: number;
  is_deleted: number;
  rating: number;
  is_favorite: number;
  thumb_version: number;
  notes: string;
  rotation: number;
  stack_id: number | null;
  stack_order: number;
  is_stack_cover: number;
  is_animated: number;
  ai_reviewed_at: string | null;
  ai_review_level: number;
  created_at: string;
}

const MAX_ACTIVE_TAG_PROTOS = 80;
const MAX_SAMPLES_PER_PROTO = 160;
const SQLITE_IN_CHUNK_SIZE = 400;
const REVIEW_PROTO_CACHE_TTL_MS = 120_000;
const MAX_REVIEW_PROTO_CACHED_MODELS = 2;

interface ReviewPrototypeCacheEntry {
  modelVersion: string;
  dimension: number;
  indexCount: number;
  dbStamp: string;
  cachedAt: number;
  protos: TagCentroidProto[];
}

const reviewPrototypeCacheByModel = new Map<string, ReviewPrototypeCacheEntry>();

export function invalidateReviewQueuePrototypeCache(modelVersion?: string): void {
  if (modelVersion) {
    reviewPrototypeCacheByModel.delete(modelVersion);
  } else {
    reviewPrototypeCacheByModel.clear();
  }
}

onVectorIndexDropped((modelVersion) => {
  invalidateReviewQueuePrototypeCache(modelVersion);
});

function calibrateCentroidSim(rawSim: number): number {
  const scaled = 0.21 + (rawSim - 0.58) * 1.15;
  return Math.min(0.99, Math.max(0, scaled));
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

function getLatestTagCreatedAt(): string | null {
  try {
    const row = db
      .prepare('SELECT MAX(created_at) AS max_created FROM tags WHERE is_category = 0')
      .get() as { max_created?: string | null } | undefined;
    return row?.max_created ?? null;
  } catch {
    return null;
  }
}

function getReferenceTagCreatedAt(sinceTagId?: number | null): string | null {
  if (sinceTagId && Number.isInteger(sinceTagId) && sinceTagId > 0) {
    const row = db
      .prepare('SELECT created_at FROM tags WHERE id = ?')
      .get(sinceTagId) as { created_at?: string | null } | undefined;
    if (row?.created_at) return row.created_at;
  }
  return getLatestTagCreatedAt();
}

export function getAiReviewSummary(): AiReviewSummary {
  const latestTagCreatedAt = getLatestTagCreatedAt();
  const countsRow = db
    .prepare(
      `SELECT
         COUNT(*) AS total_images,
         SUM(CASE WHEN ai_reviewed_at IS NOT NULL AND ai_review_level >= 1 THEN 1 ELSE 0 END) AS reviewed_count,
         SUM(CASE WHEN ai_reviewed_at IS NOT NULL AND ai_review_level >= 2 THEN 1 ELSE 0 END) AS gold_count
       FROM files
       WHERE is_deleted = 0 AND media_type = 'image'`
    )
    .get() as {
    total_images?: number;
    reviewed_count?: number;
    gold_count?: number;
  };

  const totalImages = countsRow.total_images ?? 0;
  const reviewedCount = countsRow.reviewed_count ?? 0;
  const goldCount = countsRow.gold_count ?? 0;
  const unreviewedCount = Math.max(0, totalImages - reviewedCount);

  let staleForNewTagsCount = 0;
  if (latestTagCreatedAt && reviewedCount > 0) {
    const staleRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM files
         WHERE is_deleted = 0
           AND media_type = 'image'
           AND ai_reviewed_at IS NOT NULL
           AND ai_review_level >= 1
           AND ai_reviewed_at < ?`
      )
      .get(latestTagCreatedAt) as { cnt?: number };
    staleForNewTagsCount = staleRow.cnt ?? 0;
  }

  return {
    totalImages,
    reviewedCount,
    goldCount,
    unreviewedCount,
    staleForNewTagsCount,
    latestTagCreatedAt,
  };
}

export function markFileAiReview(
  fileId: number,
  level: AiReviewLevel
): { fileId: number; ai_reviewed_at: string | null; ai_review_level: AiReviewLevel } | null {
  const existing = db
    .prepare('SELECT id FROM files WHERE id = ? AND is_deleted = 0')
    .get(fileId) as { id: number } | undefined;
  if (!existing) return null;

  if (level === 0) {
    db.prepare(
      'UPDATE files SET ai_reviewed_at = NULL, ai_review_level = 0 WHERE id = ?'
    ).run(fileId);
    return { fileId, ai_reviewed_at: null, ai_review_level: 0 };
  }

  db.prepare(
    "UPDATE files SET ai_reviewed_at = datetime('now'), ai_review_level = ? WHERE id = ?"
  ).run(level, fileId);
  const updated = db
    .prepare('SELECT ai_reviewed_at, ai_review_level FROM files WHERE id = ?')
    .get(fileId) as { ai_reviewed_at: string | null; ai_review_level: number };
  return {
    fileId,
    ai_reviewed_at: updated.ai_reviewed_at,
    ai_review_level: (updated.ai_review_level === 2 ? 2 : 1) as AiReviewLevel,
  };
}

export function batchMarkFilesAiReview(
  fileIds: number[],
  level: AiReviewLevel
): number {
  const uniqueIds = Array.from(
    new Set(fileIds.filter((id) => Number.isInteger(id) && id > 0))
  );
  if (uniqueIds.length === 0) return 0;

  const stmt =
    level === 0
      ? db.prepare(
          "UPDATE files SET ai_reviewed_at = NULL, ai_review_level = 0 WHERE id = ? AND is_deleted = 0"
        )
      : db.prepare(
          "UPDATE files SET ai_reviewed_at = datetime('now'), ai_review_level = ? WHERE id = ? AND is_deleted = 0"
        );

  const tx = db.transaction((ids: number[]) => {
    let changed = 0;
    for (const id of ids) {
      const info = level === 0 ? stmt.run(id) : stmt.run(level, id);
      changed += info.changes;
    }
    return changed;
  });

  return tx(uniqueIds);
}

function loadTagsByFileId(fileIds: number[]): Map<number, DbTagBadge[]> {
  const map = new Map<number, DbTagBadge[]>();
  if (fileIds.length === 0) return map;

  for (let i = 0; i < fileIds.length; i += SQLITE_IN_CHUNK_SIZE) {
    const chunk = fileIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
    const ph = chunk.map(() => '?').join(',');
    const stmt = db.prepare(
      `SELECT ft.file_id, t.id, t.name, t.color, t.parent_id
       FROM file_tags ft
       INNER JOIN tags t ON t.id = ft.tag_id
       WHERE ft.file_id IN (${ph})
       ORDER BY t.sort_order ASC, t.id ASC`
    );

    for (const r of stmt.iterate(...chunk) as IterableIterator<{
      file_id: number;
      id: number;
      name: string;
      color: string;
      parent_id: number | null;
    }>) {
      let list = map.get(r.file_id);
      if (!list) {
        list = [];
        map.set(r.file_id, list);
      }
      list.push({
        id: r.id,
        name: r.name,
        color: r.color,
        parent_id: r.parent_id,
      });
    }
  }
  return map;
}

function loadFileDetailsByIds(fileIds: number[]): Map<number, FileDetailRow> {
  const map = new Map<number, FileDetailRow>();
  if (fileIds.length === 0) return map;

  for (let i = 0; i < fileIds.length; i += SQLITE_IN_CHUNK_SIZE) {
    const chunk = fileIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
    const ph = chunk.map(() => '?').join(',');
    const stmt = db.prepare(
      `SELECT f.*, wf.name AS folder_name
       FROM files f
       LEFT JOIN watched_folders wf ON wf.id = f.folder_id
       WHERE f.is_deleted = 0 AND f.id IN (${ph})`
    );
    for (const r of stmt.iterate(...chunk) as IterableIterator<FileDetailRow>) {
      map.set(r.id, r);
    }
  }
  return map;
}

function buildTagPrototypesForReview(
  allTags: TagMetaRow[],
  taxonomy: TagTaxonomyIndex,
  idx: {
    modelVersion: string;
    count: number;
    dimension: number;
    vectors: Float32Array;
    idToSlot: Map<number, number>;
  },
  dbStamp: string
): TagCentroidProto[] {
  const cached = reviewPrototypeCacheByModel.get(idx.modelVersion);
  if (
    cached &&
    cached.dimension === idx.dimension &&
    cached.indexCount === idx.count &&
    cached.dbStamp === dbStamp &&
    Date.now() - cached.cachedAt < REVIEW_PROTO_CACHE_TTL_MS
  ) {
    return cached.protos;
  }

  const tagById = new Map(allTags.map((t) => [t.id, t]));
  const countStmt = db.prepare(
    `SELECT ft.tag_id, ft.file_id
     FROM file_tags ft
     INNER JOIN files f ON f.id = ft.file_id
     WHERE f.is_deleted = 0 AND f.media_type = 'image'`
  );

  const fileIdsByTag = new Map<number, number[]>();
  for (const r of countStmt.iterate() as IterableIterator<{ tag_id: number; file_id: number }>) {
    const tag = tagById.get(r.tag_id);
    if (!tag || tag.is_category === 1) continue;
    if (!idx.idToSlot.has(r.file_id)) continue;
    let arr = fileIdsByTag.get(r.tag_id);
    if (!arr) {
      arr = [];
      fileIdsByTag.set(r.tag_id, arr);
    }
    arr.push(r.file_id);
  }

  // Prioritize tags under any (direct or deep) exclusive ancestor first, then by sample count
  const candidates = Array.from(fileIdsByTag.entries())
    .filter(([, fids]) => fids.length >= 2)
    .sort((a, b) => {
      const excA = (taxonomy.byId.get(a[0])?.exclusiveAncestors.length ?? 0) > 0 ? 1 : 0;
      const excB = (taxonomy.byId.get(b[0])?.exclusiveAncestors.length ?? 0) > 0 ? 1 : 0;
      if (excA !== excB) return excB - excA;
      return b[1].length - a[1].length;
    })
    .slice(0, MAX_ACTIVE_TAG_PROTOS);

  const dim = idx.dimension;
  const protos: TagCentroidProto[] = [];

  for (const [tagId, fids] of candidates) {
    const tag = tagById.get(tagId)!;
    const step = fids.length > MAX_SAMPLES_PER_PROTO ? fids.length / MAX_SAMPLES_PER_PROTO : 1;
    const limit = Math.min(fids.length, MAX_SAMPLES_PER_PROTO);
    const centroid = new Float32Array(dim);
    let used = 0;

    for (let i = 0; i < limit; i++) {
      const fid = fids[Math.floor(i * step)];
      const slot = idx.idToSlot.get(fid);
      if (slot === undefined) continue;
      const base = slot * dim;
      for (let d = 0; d < dim; d++) {
        centroid[d] += idx.vectors[base + d];
      }
      used++;
    }

    if (used < 2) continue;
    normalizeL2InPlace(centroid);
    protos.push({
      tagId: tag.id,
      name: tag.name,
      color: tag.color,
      parentId: tag.parent_id,
      centroid,
      sampleCount: used,
    });
  }

  if (reviewPrototypeCacheByModel.has(idx.modelVersion)) {
    reviewPrototypeCacheByModel.delete(idx.modelVersion);
  }
  while (reviewPrototypeCacheByModel.size >= MAX_REVIEW_PROTO_CACHED_MODELS) {
    const oldest = reviewPrototypeCacheByModel.keys().next().value;
    if (oldest === undefined) break;
    reviewPrototypeCacheByModel.delete(oldest);
  }
  reviewPrototypeCacheByModel.set(idx.modelVersion, {
    modelVersion: idx.modelVersion,
    dimension: idx.dimension,
    indexCount: idx.count,
    dbStamp,
    cachedAt: Date.now(),
    protos,
  });

  return protos;
}

function loadWdHighConfidenceCountMap(fileIds: number[]): Map<number, number> {
  const map = new Map<number, number>();
  if (fileIds.length === 0) return map;

  try {
    for (let i = 0; i < fileIds.length; i += SQLITE_IN_CHUNK_SIZE) {
      const chunk = fileIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
      const ph = chunk.map(() => '?').join(',');
      const stmt = db.prepare(
        `SELECT file_id, tags_json
         FROM file_ai_tags
         WHERE model_version = ? AND file_id IN (${ph})`
      );

      for (const r of stmt.iterate(WD_TAGGER_MODEL_VERSION, ...chunk) as IterableIterator<{
        file_id: number;
        tags_json: string;
      }>) {
        try {
          const tags = JSON.parse(r.tags_json) as WdPredictedTag[];
          if (!Array.isArray(tags)) continue;
          let cnt = 0;
          for (const wt of tags) {
            const fusion = evaluateWdTagFusion(wt);
            if (fusion.accepted && wt.score >= 0.5) cnt++;
          }
          if (cnt > 0) map.set(r.file_id, cnt);
        } catch {
          // Ignore malformed JSON row
        }
      }
    }
  } catch {
    // file_ai_tags unavailable in minimal schema
  }

  return map;
}

/**
 * Returns a prioritized AI review queue:
 * - mode='review': unreviewed items ranked by exclusive-category conflicts,
 *   ambiguous multi-tag density, and WD-EVA02 richness.
 * - mode='stale': reviewed items (gold-set first) that were reviewed before a new tag was created.
 * - mode='reviewed': all reviewed items (gold-set first).
 */
export function getAiReviewQueue(options: AiReviewQueueOptions = {}): AiReviewQueueResult {
  const t0 = performance.now();
  const locale: ServerLocale = options.locale ?? 'en';
  const mode: AiReviewQueueMode =
    options.mode === 'stale' || options.mode === 'reviewed' ? options.mode : 'review';
  const limit = Number.isFinite(options.limit)
    ? Math.max(1, Math.min(120, Math.floor(Number(options.limit))))
    : 40;
  const minLevel: 1 | 2 = options.minLevel === 2 ? 2 : 1;
  const sampleLimit = Number.isFinite(options.sampleLimit)
    ? Math.max(20, Math.min(400, Math.floor(Number(options.sampleLimit))))
    : 180;

  const summary = getAiReviewSummary();
  const referenceTagCreatedAt = getReferenceTagCreatedAt(options.sinceTagId);

  if (mode === 'stale' || mode === 'reviewed') {
    const whereClause =
      mode === 'stale' && referenceTagCreatedAt
        ? `f.is_deleted = 0 AND f.media_type = 'image' AND f.ai_reviewed_at IS NOT NULL AND f.ai_review_level >= ? AND f.ai_reviewed_at < ?`
        : mode === 'stale'
          ? `1 = 0`
          : `f.is_deleted = 0 AND f.media_type = 'image' AND f.ai_reviewed_at IS NOT NULL AND f.ai_review_level >= ?`;

    const params =
      mode === 'stale' && referenceTagCreatedAt
        ? [minLevel, referenceTagCreatedAt]
        : mode === 'stale'
          ? []
          : [minLevel];

    const orderClause =
      mode === 'stale'
        ? 'ORDER BY f.ai_review_level DESC, f.ai_reviewed_at ASC, f.id DESC'
        : 'ORDER BY f.ai_review_level DESC, f.ai_reviewed_at DESC, f.id DESC';

    const rows = db
      .prepare(
        `SELECT f.*, wf.name AS folder_name
         FROM files f
         LEFT JOIN watched_folders wf ON wf.id = f.folder_id
         WHERE ${whereClause}
         ${orderClause}
         LIMIT ?`
      )
      .all(...params, limit) as FileDetailRow[];

    const totalRow = db
      .prepare(`SELECT COUNT(*) AS cnt FROM files f WHERE ${whereClause}`)
      .get(...params) as { cnt?: number };

    const tagsByFileId = loadTagsByFileId(rows.map((r) => r.id));
    const items: AiReviewQueueItem[] = rows.map((row) => {
      const level = (row.ai_review_level === 2 ? 2 : row.ai_review_level === 1 ? 1 : 0) as AiReviewLevel;
      const isStale = Boolean(
        referenceTagCreatedAt && row.ai_reviewed_at && row.ai_reviewed_at < referenceTagCreatedAt
      );
      const reasons: string[] = [];
      if (level === 2) {
        reasons.push(
          pickLocale(locale, '重要サンプル（ゴールドセット）', 'Gold sample')
        );
      }
      if (isStale) {
        reasons.push(
          pickLocale(locale, '新規タグ群の追加後に未再確認', 'Needs re-check after new tags')
        );
      }
      return {
        ...row,
        ai_review_level: level,
        tags: tagsByFileId.get(row.id) || [],
        reviewScore: level === 2 ? 1.0 : 0.7,
        reasons,
        conflictPairs: [],
        ambiguousCandidateCount: 0,
        wdHighConfidenceCount: 0,
        suggestedTags: [],
        isStaleForNewTags: isStale,
      };
    });

    return {
      mode,
      items,
      totalMatched: totalRow.cnt ?? items.length,
      scannedCount: rows.length,
      latestTagCreatedAt: summary.latestTagCreatedAt,
      summary,
      elapsedMs: +(performance.now() - t0).toFixed(1),
    };
  }

  // mode === 'review': Rank unreviewed images by conflict / ambiguity / WD richness
  const activeModelId = getActiveEmbeddingModelId();
  const useSiglip2 =
    activeModelId === SIGLIP2_MODEL_VERSION && isEmbeddingModelFilesReady(SIGLIP2_MODEL_VERSION);
  const effectiveModelId = useSiglip2 ? SIGLIP2_MODEL_VERSION : CLIP_MODEL_VERSION;
  const spec = getModelSpec(effectiveModelId);
  const idx = ensureVectorIndexLoaded(effectiveModelId, spec.dim);

  const allTags = db
    .prepare(
      'SELECT id, name, color, parent_id, is_category, is_exclusive, facet_role, media_scope, media_domain, created_at FROM tags'
    )
    .all() as TagMetaRow[];
  const tagById = new Map(allTags.map((t) => [t.id, t]));
  const taxonomy = buildTagTaxonomyIndex(allTags);
  const protos = buildTagPrototypesForReview(allTags, taxonomy, idx, getDbChangeStamp());

  const candidateRows = db
    .prepare(
      `SELECT f.id
       FROM files f
       WHERE f.is_deleted = 0
         AND f.media_type = 'image'
         AND f.ai_reviewed_at IS NULL
       ORDER BY f.id DESC
       LIMIT ?`
    )
    .all(sampleLimit) as Array<{ id: number }>;

  const candidateIds = candidateRows.map((r) => r.id);
  const tagsByFileId = loadTagsByFileId(candidateIds);
  const wdCountByFileId = loadWdHighConfidenceCountMap(candidateIds);

  // Group prototypes under ALL explicit exclusive ancestor roots, keyed by distinct branch child
  const exclusiveProtoGroups = new Map<
    number,
    Array<{ proto: TagCentroidProto; branchChildId: number }>
  >();
  for (const p of protos) {
    const meta = taxonomy.byId.get(p.tagId);
    if (!meta || meta.exclusiveAncestors.length === 0) continue;
    for (const link of meta.exclusiveAncestors) {
      let group = exclusiveProtoGroups.get(link.exclusiveRootId);
      if (!group) {
        group = [];
        exclusiveProtoGroups.set(link.exclusiveRootId, group);
      }
      group.push({ proto: p, branchChildId: link.branchChildId });
    }
  }

  interface ScoredCandidate {
    fileId: number;
    reviewScore: number;
    reasons: string[];
    conflictPairs: AiReviewConflictPair[];
    ambiguousCandidateCount: number;
    wdHighConfidenceCount: number;
    suggestedTags: Array<{ id: number; name: string; color: string; score: number }>;
  }

  const scored: ScoredCandidate[] = [];
  const fallbackUntagged: ScoredCandidate[] = [];
  const fallbackTagged: ScoredCandidate[] = [];
  const { dimension, vectors, idToSlot } = idx;

  for (const fileId of candidateIds) {
    const slot = idToSlot.get(fileId);
    const attached = tagsByFileId.get(fileId) || [];
    const attachedIds = new Set(attached.map((t) => t.id));
    const wdCount = wdCountByFileId.get(fileId) ?? 0;

    let score = 0;
    const reasons: string[] = [];
    const conflictPairs: AiReviewConflictPair[] = [];
    let ambiguousCandidateCount = 0;
    const suggestedTags: Array<{ id: number; name: string; color: string; score: number }> = [];

    if (slot !== undefined && protos.length > 0) {
      const base = slot * dimension;
      const simByTagId = new Map<number, number>();
      const candidateTagScores: Array<{ id: number; name: string; color: string; score: number }> = [];

      for (const p of protos) {
        const raw = dotProductVectorSlot(p.centroid, vectors, base, dimension);
        const cal = calibrateCentroidSim(raw);
        simByTagId.set(p.tagId, cal);
        if (!attachedIds.has(p.tagId) && cal >= 0.22) {
          ambiguousCandidateCount++;
          candidateTagScores.push({
            id: p.tagId,
            name: p.name,
            color: p.color,
            score: +cal.toFixed(3),
          });
        }
      }

      candidateTagScores.sort((a, b) => b.score - a.score);
      suggestedTags.push(...candidateTagScores.slice(0, 6));

      // 1. Multi-level exclusive category conflict: top-2 distinct branches both strong and close together
      let maxConflictBonus = 0;
      for (const [parentId, group] of exclusiveProtoGroups.entries()) {
        if (group.length < 2) continue;
        // Keep the strongest prototype per distinct branchChildId
        const bestByBranch = new Map<number, { proto: TagCentroidProto; score: number }>();
        for (const entry of group) {
          const s = simByTagId.get(entry.proto.tagId) ?? 0;
          const prev = bestByBranch.get(entry.branchChildId);
          if (!prev || s > prev.score) {
            bestByBranch.set(entry.branchChildId, { proto: entry.proto, score: s });
          }
        }
        if (bestByBranch.size < 2) continue;

        const rankedSibs = Array.from(bestByBranch.values()).sort((a, b) => b.score - a.score);

        const first = rankedSibs[0];
        const second = rankedSibs[1];
        if (first.score >= 0.16 && second.score >= 0.14) {
          const margin = first.score - second.score;
          if (margin <= 0.12) {
            const parentMeta = tagById.get(parentId);
            const conflictStrength = (1 - margin / 0.12) * 0.55 + Math.min(0.25, second.score * 0.8);
            if (conflictStrength > maxConflictBonus) {
              maxConflictBonus = conflictStrength;
            }
            conflictPairs.push({
              parentTagId: parentId,
              parentTagName: parentMeta?.name || '',
              tagA: { id: first.proto.tagId, name: first.proto.name, score: +first.score.toFixed(3) },
              tagB: { id: second.proto.tagId, name: second.proto.name, score: +second.score.toFixed(3) },
              margin: +margin.toFixed(3),
            });
          }
        }
      }

      if (maxConflictBonus > 0) {
        score += maxConflictBonus;
        reasons.push(
          pickLocale(
            locale,
            '排他カテゴリ内で候補が拮抗・矛盾',
            'Conflicting candidates in exclusive category'
          )
        );
      }

      // 2. Ambiguous multi-tag density
      if (ambiguousCandidateCount >= 2) {
        score += Math.min(0.35, ambiguousCandidateCount * 0.06);
        reasons.push(
          pickLocale(
            locale,
            `未付与の有力候補が多い (${ambiguousCandidateCount}件)`,
            `Many strong untagged candidates (${ambiguousCandidateCount})`
          )
        );
      } else if (ambiguousCandidateCount === 1 && attached.length === 0) {
        score += 0.12;
        reasons.push(pickLocale(locale, '未タグ・候補あり', 'Untagged with candidate'));
      }
    }

    // 3. WD-EVA02 high-confidence richness on unreviewed / lightly-tagged items
    if (wdCount > 0 && attached.length < 3) {
      score += Math.min(0.28, wdCount * 0.05);
      reasons.push(
        pickLocale(
          locale,
          `WD-EVA02高信頼タグ検出 (${wdCount}件)`,
          `High-confidence WD-EVA02 tags (${wdCount})`
        )
      );
    }

    // 4. Mild boost for completely untagged items
    if (attached.length === 0 && score > 0) {
      score += 0.08;
    }

    if (score > 0) {
      if (reasons.length === 0) {
        reasons.push(pickLocale(locale, '未確認・未タグ', 'Unreviewed & untagged'));
      }
      scored.push({
        fileId,
        reviewScore: +score.toFixed(4),
        reasons,
        conflictPairs: conflictPairs.slice(0, 3),
        ambiguousCandidateCount,
        wdHighConfidenceCount: wdCount,
        suggestedTags,
      });
    } else if (attached.length === 0) {
      fallbackUntagged.push({
        fileId,
        reviewScore: 0,
        reasons: [pickLocale(locale, '未確認・未タグ', 'Unreviewed & untagged')],
        conflictPairs: [],
        ambiguousCandidateCount,
        wdHighConfidenceCount: wdCount,
        suggestedTags,
      });
    } else {
      fallbackTagged.push({
        fileId,
        reviewScore: 0,
        reasons: [pickLocale(locale, '未確認', 'Unreviewed')],
        conflictPairs: [],
        ambiguousCandidateCount,
        wdHighConfidenceCount: wdCount,
        suggestedTags,
      });
    }
  }

  scored.sort((a, b) => b.reviewScore - a.reviewScore || b.fileId - a.fileId);
  const topScored: ScoredCandidate[] = scored.slice(0, limit);
  if (topScored.length < limit) {
    for (const fb of fallbackUntagged) {
      if (topScored.length >= limit) break;
      topScored.push(fb);
    }
  }
  if (topScored.length < limit) {
    for (const fb of fallbackTagged) {
      if (topScored.length >= limit) break;
      topScored.push(fb);
    }
  }
  const totalMatched =
    scored.length >= limit
      ? scored.length
      : scored.length + fallbackUntagged.length + fallbackTagged.length;
  const detailMap = loadFileDetailsByIds(topScored.map((s) => s.fileId));

  const items: AiReviewQueueItem[] = [];
  for (const s of topScored) {
    const row = detailMap.get(s.fileId);
    if (!row) continue;
    items.push({
      ...row,
      ai_review_level: (row.ai_review_level === 2 ? 2 : row.ai_review_level === 1 ? 1 : 0) as AiReviewLevel,
      tags: tagsByFileId.get(s.fileId) || [],
      reviewScore: s.reviewScore,
      reasons: s.reasons,
      conflictPairs: s.conflictPairs,
      ambiguousCandidateCount: s.ambiguousCandidateCount,
      wdHighConfidenceCount: s.wdHighConfidenceCount,
      suggestedTags: s.suggestedTags,
      isStaleForNewTags: false,
    });
  }

  return {
    mode: 'review',
    items,
    totalMatched,
    scannedCount: candidateIds.length,
    latestTagCreatedAt: summary.latestTagCreatedAt,
    summary,
    elapsedMs: +(performance.now() - t0).toFixed(1),
  };
}
