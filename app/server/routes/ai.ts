import express from 'express';
import {
  db,
  CLIP_MODEL_VERSION,
  upsertFileEmbeddingsBatch,
  saveAiAutoConfig,
  upsertFileAiTagsBatch,
  getFileAiTags,
  getFileAiTagsCounts,
  getJapaneseSynonymsForWdTag,
  type DbTagBadge,
  type WdPredictedTag,
} from '../db.ts';
import {
  ensureClipSession,
  getClipProviderSummary,
  resolveSsdThumbnailAbsPath,
  computeClipEmbeddingsForThumbnails,
  ensureVectorIndexLoaded,
  upsertVectorsInMemoryIndex,
  dropModelVectorIndexFromMemory,
  getOrComputeSingleFileEmbedding,
  searchSimilarByCosine,
} from '../aiEngine.ts';
import {
  executeHybridTagAiSearch,
  scoreCandidateTagsWithContrastivePrototypes,
} from '../tagAiSearch.ts';
import {
  accumulateStackDedupedKnnVotes,
  applyIdfDampingToVotes,
  applyPrototypeContrastiveBoost,
  applyExclusiveCategoryCompetition,
  evaluateWdTagFusion,
} from '../aiTagSuggestScoring.ts';
import {
  EMBEDDING_MODELS,
  SIGLIP2_MODEL_VERSION,
  SIGLIP2_EMBEDDING_DIM,
  getActiveEmbeddingModelId,
  setActiveEmbeddingModelId,
  getModelEmbeddingCounts,
  isEmbeddingModelFilesReady,
  purgeModelEmbeddings,
} from '../aiModels.ts';
import {
  getSiglip2ProviderSummary,
  warmupSiglip2VisionInWorker,
  embedSiglip2ThumbnailsInWorker,
} from '../siglip2Client.ts';
import {
  WD_TAGGER_MODEL_VERSION,
  isWdTaggerModelReady,
  getWdTaggerProviderSummary,
  warmupWdTaggerInWorker,
  predictWdTagsInWorker,
} from '../wdTaggerClient.ts';
import {
  getEmbeddingCounts,
  buildAiStatusPayload,
  startContinuousEmbedJob,
  stopContinuousEmbedJob,
  isAiBatchJobRunning,
  setManualBatchRunningFlag,
  refreshAiAutoSchedulerTimer,
} from '../aiAutoScheduler.ts';
import {
  startTrackedTask,
  updateTrackedTask,
  finishTrackedTask,
  recordTaskError,
} from '../statusTracker.ts';
import { getErrorMessage } from './utils.ts';
import { notifyAllTaskerAiJobComplete } from '../alltaskerNotifier.ts';

const router = express.Router();

const sessionSkippedMissingThumbIds = new Set<number>();

interface CandidateFileRow {
  id: number;
  thumbnail_path: string | null;
  file_hash: string;
  content_hash: string | null;
}

// 1. AI Vector Search Status API
router.get('/ai/status', async (req, res) => {
  try {
    if (req.query.warmup === '1' || req.query.warmup === 'true') {
      await ensureClipSession();
    }
    res.json(buildAiStatusPayload());
  } catch (err: unknown) {
    console.error('[API] GET /api/ai/status error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

// 1a. Update Auto AI Indexing Config (Trigger + Periodic Low-Load GPU Scheduler)
router.put('/ai/auto-config', (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    saveAiAutoConfig({
      ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
      ...(typeof body.triggerOnIngest === 'boolean'
        ? { triggerOnIngest: body.triggerOnIngest }
        : {}),
      ...(typeof body.periodicEnabled === 'boolean'
        ? { periodicEnabled: body.periodicEnabled }
        : {}),
      ...(body.intervalMinutes !== undefined
        ? { intervalMinutes: Number(body.intervalMinutes) }
        : {}),
      ...(body.chunkDelayMs !== undefined ? { chunkDelayMs: Number(body.chunkDelayMs) } : {}),
      ...(body.maxImagesPerAutoCycle !== undefined
        ? { maxImagesPerAutoCycle: Number(body.maxImagesPerAutoCycle) }
        : {}),
      ...(body.debounceMs !== undefined ? { debounceMs: Number(body.debounceMs) } : {}),
    });
    refreshAiAutoSchedulerTimer();
    res.json(buildAiStatusPayload());
  } catch (err: unknown) {
    console.error('[API] PUT /api/ai/auto-config error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

// 1b. Persistent Server-Side Background Embedding Job Controls (Survives Modal Close / Reload)
router.post('/ai/embed-job/start', (req, res) => {
  try {
    const requestedBatchSize = Number(req.body?.batchSize);
    const result = startContinuousEmbedJob({
      chunkSize: Number.isFinite(requestedBatchSize) ? requestedBatchSize : 100,
      mode: 'manual',
      triggerReason: 'manual',
    });
    res.json({ ...buildAiStatusPayload(), ...result });
  } catch (err: unknown) {
    console.error('[API] POST /api/ai/embed-job/start error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/ai/embed-job/stop', (_req, res) => {
  try {
    const stopRequested = stopContinuousEmbedJob(false);
    res.json({ ...buildAiStatusPayload(), stopRequested });
  } catch (err: unknown) {
    console.error('[API] POST /api/ai/embed-job/stop error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

// 2. Background Batch CLIP Vector Computation API (SSD THUMBNAILS_DIR WebP only)
router.post('/ai/embed-batch', async (req, res) => {
  if (isAiBatchJobRunning()) {
    const counts = getEmbeddingCounts(CLIP_MODEL_VERSION);
    const providerInfo = getClipProviderSummary();
    res.status(409).json({
      ok: false,
      busy: true,
      error: '現在別のAIベクトル一括計算バッチが実行中です',
      remaining: counts.unembeddedCount,
      embeddedCount: counts.embeddedCount,
      totalImages: counts.totalImages,
      provider: providerInfo.provider,
    });
    return;
  }

  setManualBatchRunningFlag(true);
  const taskId = 'ai-embed-batch';
  const t0 = performance.now();

  try {
    const body = req.body || {};
    const requestedBatchSize = Number(body.batchSize);
    const batchSize = Number.isFinite(requestedBatchSize)
      ? Math.max(1, Math.min(250, Math.floor(requestedBatchSize)))
      : 100;
    const cursorId =
      body.cursorId !== undefined && body.cursorId !== null && Number.isFinite(Number(body.cursorId))
        ? Number(body.cursorId)
        : null;

    if (cursorId === null && body.resetSkipped === true) {
      sessionSkippedMissingThumbIds.clear();
    }

    // Ensure session & RAM index are ready
    const clipState = await ensureClipSession();
    ensureVectorIndexLoaded();

    interface CandidateFileRow {
      id: number;
      thumbnail_path: string | null;
      file_hash: string;
      content_hash: string | null;
    }

    const candidates: CandidateFileRow[] =
      cursorId !== null
        ? (db
            .prepare(
              `SELECT f.id, f.thumbnail_path, f.file_hash, f.content_hash
               FROM files f
               LEFT JOIN file_embeddings fe ON fe.file_id = f.id AND fe.model_version = ?
               WHERE f.is_deleted = 0
                 AND f.media_type = 'image'
                 AND fe.file_id IS NULL
                 AND f.id < ?
               ORDER BY f.id DESC
               LIMIT ?`
            )
            .all(CLIP_MODEL_VERSION, cursorId, batchSize) as CandidateFileRow[])
        : (db
            .prepare(
              `SELECT f.id, f.thumbnail_path, f.file_hash, f.content_hash
               FROM files f
               LEFT JOIN file_embeddings fe ON fe.file_id = f.id AND fe.model_version = ?
               WHERE f.is_deleted = 0
                 AND f.media_type = 'image'
                 AND fe.file_id IS NULL
               ORDER BY f.id DESC
               LIMIT ?`
            )
            .all(CLIP_MODEL_VERSION, batchSize + sessionSkippedMissingThumbIds.size) as CandidateFileRow[])
            .filter((r) => !sessionSkippedMissingThumbIds.has(r.id))
            .slice(0, batchSize);

    if (candidates.length === 0) {
      sessionSkippedMissingThumbIds.clear();
      const counts = getEmbeddingCounts(CLIP_MODEL_VERSION);
      res.json({
        ok: true,
        success: true,
        processed: 0,
        skippedMissingThumb: 0,
        remaining: 0,
        unembeddedCount: counts.unembeddedCount,
        embeddedCount: counts.embeddedCount,
        totalImages: counts.totalImages,
        provider: clipState.providerLabel,
        isGpu: clipState.isGpu,
        elapsedMs: +(performance.now() - t0).toFixed(1),
        nextCursorId: null,
      });
      return;
    }

    const validItems: Array<{ fileId: number; thumbAbsPath: string }> = [];
    let skippedMissingThumb = 0;

    for (const row of candidates) {
      const thumbAbsPath = resolveSsdThumbnailAbsPath(row);
      if (thumbAbsPath) {
        validItems.push({ fileId: row.id, thumbAbsPath });
      } else {
        skippedMissingThumb++;
        sessionSkippedMissingThumbIds.add(row.id);
      }
    }

    startTrackedTask({
      id: taskId,
      type: 'ai',
      label: `CLIP AIベクトル解析中 (${clipState.providerLabel})`,
      processed: 0,
      total: validItems.length,
      detail: `0 / ${validItems.length} 件`,
    });

    const computed = await computeClipEmbeddingsForThumbnails(validItems, (done) => {
      updateTrackedTask(taskId, {
        processed: done,
        detail: `${done} / ${validItems.length} 件`,
      });
    });

    if (computed.length > 0) {
      upsertFileEmbeddingsBatch(
        computed.map((item) => ({
          fileId: item.fileId,
          embedding: item.embedding,
          modelVersion: CLIP_MODEL_VERSION,
        }))
      );
      upsertVectorsInMemoryIndex(computed);
    }

    const nextCursorId = candidates[candidates.length - 1].id;
    const counts = getEmbeddingCounts(CLIP_MODEL_VERSION);

    // Remaining rows strictly after nextCursorId (so missing-thumbnail rows never cause an infinite client loop)
    const remainingAfterCursor =
      cursorId !== null
        ? (
            db
              .prepare(
                `SELECT COUNT(*) AS cnt
                 FROM files f
                 LEFT JOIN file_embeddings fe ON fe.file_id = f.id AND fe.model_version = ?
                 WHERE f.is_deleted = 0
                   AND f.media_type = 'image'
                   AND fe.file_id IS NULL
                   AND f.id < ?`
              )
              .get(CLIP_MODEL_VERSION, nextCursorId) as { cnt: number }
          )?.cnt ?? 0
        : Math.max(0, counts.unembeddedCount - sessionSkippedMissingThumbIds.size);

    const latestProvider = getClipProviderSummary();

    res.json({
      ok: true,
      success: true,
      processed: computed.length,
      skippedMissingThumb,
      remaining: remainingAfterCursor,
      unembeddedCount: counts.unembeddedCount,
      embeddedCount: counts.embeddedCount,
      totalImages: counts.totalImages,
      provider: latestProvider.provider,
      isGpu: latestProvider.isGpu,
      elapsedMs: +(performance.now() - t0).toFixed(1),
      nextCursorId,
    });
  } catch (err: unknown) {
    recordTaskError('AI Embed Batch', err);
    console.error('[API] POST /api/ai/embed-batch error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  } finally {
    finishTrackedTask(taskId);
    setManualBatchRunningFlag(false);
  }
});

// 3. Fast Cosine Similarity Search API (Inner product over L2-normalized Float32Array)
router.get('/ai/similar/:fileId', async (req, res) => {
  try {
    const fileId = Number(req.params.fileId);
    if (!Number.isFinite(fileId) || fileId <= 0) {
      res.status(400).json({ error: 'Invalid fileId' });
      return;
    }

    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(120, Math.floor(rawLimit)))
      : 40;

    const rawThreshold =
      req.query.threshold !== undefined ? Number(req.query.threshold) : Number(req.query.minScore);
    const threshold = Number.isFinite(rawThreshold)
      ? Math.max(0.1, Math.min(0.99, rawThreshold))
      : 0.58;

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
      created_at: string;
    }

    const targetRow = db
      .prepare(
        `SELECT f.*, wf.name AS folder_name
         FROM files f
         LEFT JOIN watched_folders wf ON wf.id = f.folder_id
         WHERE f.id = ?`
      )
      .get(fileId) as FileDetailRow | undefined;

    if (!targetRow) {
      res.status(404).json({ error: '指定されたファイルが見つかりません' });
      return;
    }

    const queryEmbedding = await getOrComputeSingleFileEmbedding(targetRow);
    if (!queryEmbedding) {
      res.status(422).json({
        error:
          'SSD上のサムネイル（WebP）が存在しないため、原本HDD保護ルールによりAIベクトルを生成できません。先にサムネイル生成を行ってください。',
      });
      return;
    }

    const searchResult = searchSimilarByCosine(queryEmbedding, fileId, limit, threshold);
    const providerInfo = getClipProviderSummary();
    const counts = getEmbeddingCounts();

    if (searchResult.matches.length === 0) {
      res.json({
        ok: true,
        success: true,
        targetId: fileId,
        provider: providerInfo.provider,
        isGpu: providerInfo.isGpu,
        indexedCount: searchResult.indexedCount,
        totalImages: counts.totalImages,
        unembeddedCount: counts.unembeddedCount,
        searchElapsedMs: searchResult.elapsedMs,
        threshold,
        matches: [],
      });
      return;
    }

    const candidateIds = searchResult.matches.map((m) => m.fileId);
    const placeholders = candidateIds.map(() => '?').join(',');

    const matchedRows = db
      .prepare(
        `SELECT f.*, wf.name AS folder_name
         FROM files f
         LEFT JOIN watched_folders wf ON wf.id = f.folder_id
         WHERE f.is_deleted = 0 AND f.id IN (${placeholders})`
      )
      .all(...candidateIds) as FileDetailRow[];

    const rowMap = new Map<number, FileDetailRow>(matchedRows.map((r) => [r.id, r]));

    // Attach tag badges for matched files + target file
    const allLookupIds = [fileId, ...matchedRows.map((r) => r.id)];
    const tagPlaceholders = allLookupIds.map(() => '?').join(',');
    const tagLinks = db
      .prepare(
        `SELECT ft.file_id, t.id, t.name, t.color, t.parent_id
         FROM file_tags ft
         INNER JOIN tags t ON t.id = ft.tag_id
         WHERE ft.file_id IN (${tagPlaceholders})
         ORDER BY t.sort_order ASC, t.id ASC`
      )
      .all(...allLookupIds) as Array<{
      file_id: number;
      id: number;
      name: string;
      color: string;
      parent_id: number | null;
    }>;

    const tagsByFileId = new Map<number, DbTagBadge[]>();
    for (const link of tagLinks) {
      let list = tagsByFileId.get(link.file_id);
      if (!list) {
        list = [];
        tagsByFileId.set(link.file_id, list);
      }
      list.push({
        id: link.id,
        name: link.name,
        color: link.color,
        parent_id: link.parent_id,
      });
    }

    const enrichedMatches = [];
    for (const hit of searchResult.matches) {
      const row = rowMap.get(hit.fileId);
      if (!row) continue;
      enrichedMatches.push({
        ...row,
        similarity: +hit.similarity.toFixed(4),
        tags: tagsByFileId.get(row.id) || [],
      });
      if (enrichedMatches.length >= limit) break;
    }

    res.json({
      ok: true,
      success: true,
      targetId: fileId,
      target: {
        ...targetRow,
        tags: tagsByFileId.get(fileId) || [],
      },
      provider: providerInfo.provider,
      isGpu: providerInfo.isGpu,
      indexedCount: searchResult.indexedCount,
      totalImages: counts.totalImages,
      unembeddedCount: counts.unembeddedCount,
      searchElapsedMs: searchResult.elapsedMs,
      threshold,
      matches: enrichedMatches,
    });
  } catch (err: unknown) {
    console.error('[API] GET /api/ai/similar/:fileId error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

// 4. Natural Language / Tag-Integrated Hybrid CLIP Search API
router.get('/ai/search-text', async (req, res) => {
  const tStart = performance.now();
  try {
    const rawQuery = String(req.query.q || req.query.query || '').trim();
    if (!rawQuery) {
      res.status(400).json({ error: '検索テキストまたはタグ名（q）を入力してください' });
      return;
    }

    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(240, Math.floor(rawLimit)))
      : 120;

    const rawThreshold = Number(req.query.threshold);
    // CLIP & calibrated prototype similarity typically ranges 0.16 - 0.45
    const threshold = Number.isFinite(rawThreshold)
      ? Math.max(0.05, Math.min(0.6, rawThreshold))
      : 0.21;

    const untaggedOnly = req.query.untaggedOnly === '1' || req.query.untaggedOnly === 'true';
    const favoriteOnly = req.query.favoriteOnly === '1' || req.query.favoriteOnly === 'true';
    const includeAlreadyTagged =
      req.query.includeAlreadyTagged !== '0' && req.query.includeAlreadyTagged !== 'false';

    const parseTagIdList = (val: unknown): number[] => {
      if (!val) return [];
      return String(val)
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
    };
    const includeTagIds = parseTagIdList(req.query.includeTagIds);
    const excludeTagIds = parseTagIdList(req.query.excludeTagIds);
    const includeMode: 'AND' | 'OR' =
      String(req.query.includeMode || 'AND').toUpperCase() === 'OR' ? 'OR' : 'AND';
    const recursive = req.query.recursive !== '0' && req.query.recursive !== 'false';
    const rawFolderId = req.query.folderId !== undefined ? Number(req.query.folderId) : NaN;
    const folderId = Number.isInteger(rawFolderId) && rawFolderId > 0 ? rawFolderId : null;

    const searchResult = await executeHybridTagAiSearch({
      rawQuery,
      limit,
      threshold,
      untaggedOnly,
      favoriteOnly,
      includeAlreadyTagged,
      includeTagIds,
      excludeTagIds,
      includeMode,
      recursive,
      folderId,
    });
    const counts = getEmbeddingCounts();

    if (searchResult.matches.length === 0) {
      res.json({
        ok: true,
        success: true,
        query: rawQuery,
        translatedPrompt: searchResult.translatedPrompt,
        wasTranslated: searchResult.wasTranslated,
        provider: searchResult.provider,
        indexedCount: searchResult.indexedCount,
        totalImages: counts.totalImages,
        unembeddedCount: counts.unembeddedCount,
        searchElapsedMs: searchResult.searchElapsedMs,
        totalElapsedMs: +(performance.now() - tStart).toFixed(1),
        threshold,
        matchedTags: searchResult.matchedTags,
        includeAlreadyTagged: searchResult.includeAlreadyTagged,
        alreadyTaggedExcludedCount: searchResult.alreadyTaggedExcludedCount,
        autoEmbeddedCount: searchResult.autoEmbeddedCount,
        usedTagPrototypes: searchResult.usedTagPrototypes,
        usedClipText: searchResult.usedClipText,
        negativeTags: searchResult.negativeTags,
        exclusiveSiblingExcludedCount: searchResult.exclusiveSiblingExcludedCount,
        usedNegativeLearning: searchResult.usedNegativeLearning,
        matches: [],
      });
      return;
    }

    const candidateIds = searchResult.matches.map((m) => m.fileId);
    const placeholders = candidateIds.map(() => '?').join(',');

    let filterSql = '';
    const sqlFilterParams: (number | string)[] = [];
    if (favoriteOnly) {
      filterSql += ' AND f.is_favorite = 1';
    }
    if (untaggedOnly) {
      filterSql += ' AND NOT EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id)';
    }
    if (folderId !== null) {
      filterSql += ' AND f.folder_id = ?';
      sqlFilterParams.push(folderId);
    }

    interface TextMatchFileRow {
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
      created_at: string;
    }

    const matchedRows = db
      .prepare(
        `SELECT f.*, wf.name AS folder_name
         FROM files f
         LEFT JOIN watched_folders wf ON wf.id = f.folder_id
         WHERE f.is_deleted = 0 AND f.media_type = 'image' AND f.id IN (${placeholders})${filterSql}`
      )
      .all(...candidateIds, ...sqlFilterParams) as TextMatchFileRow[];

    const rowMap = new Map<number, TextMatchFileRow>(matchedRows.map((r) => [r.id, r]));

    const tagsByFileId = new Map<number, DbTagBadge[]>();
    if (matchedRows.length > 0) {
      const validIds = matchedRows.map((r) => r.id);
      const tagPh = validIds.map(() => '?').join(',');
      const tagLinks = db
        .prepare(
          `SELECT ft.file_id, t.id, t.name, t.color, t.parent_id
           FROM file_tags ft
           INNER JOIN tags t ON t.id = ft.tag_id
           WHERE ft.file_id IN (${tagPh})
           ORDER BY t.sort_order ASC, t.id ASC`
        )
        .all(...validIds) as Array<{
        file_id: number;
        id: number;
        name: string;
        color: string;
        parent_id: number | null;
      }>;

      for (const link of tagLinks) {
        let list = tagsByFileId.get(link.file_id);
        if (!list) {
          list = [];
          tagsByFileId.set(link.file_id, list);
        }
        list.push({
          id: link.id,
          name: link.name,
          color: link.color,
          parent_id: link.parent_id,
        });
      }
    }

    const enrichedMatches = [];
    for (const hit of searchResult.matches) {
      const row = rowMap.get(hit.fileId);
      if (!row) continue;
      enrichedMatches.push({
        ...row,
        similarity: +hit.similarity.toFixed(4),
        alreadyMatchedTag: hit.alreadyMatchedTag,
        matchSource: hit.matchSource,
        tags: tagsByFileId.get(row.id) || [],
      });
      if (enrichedMatches.length >= limit) break;
    }

    res.json({
      ok: true,
      success: true,
      query: rawQuery,
      translatedPrompt: searchResult.translatedPrompt,
      wasTranslated: searchResult.wasTranslated,
      provider: searchResult.provider,
      indexedCount: searchResult.indexedCount,
      totalImages: counts.totalImages,
      unembeddedCount: counts.unembeddedCount,
      searchElapsedMs: searchResult.searchElapsedMs,
      totalElapsedMs: +(performance.now() - tStart).toFixed(1),
      threshold,
      matchedTags: searchResult.matchedTags,
      includeAlreadyTagged: searchResult.includeAlreadyTagged,
      alreadyTaggedExcludedCount: searchResult.alreadyTaggedExcludedCount,
      autoEmbeddedCount: searchResult.autoEmbeddedCount,
      usedTagPrototypes: searchResult.usedTagPrototypes,
      usedClipText: searchResult.usedClipText,
      negativeTags: searchResult.negativeTags,
      exclusiveSiblingExcludedCount: searchResult.exclusiveSiblingExcludedCount,
      usedNegativeLearning: searchResult.usedNegativeLearning,
      matches: enrichedMatches,
    });
  } catch (err: unknown) {
    console.error('[API] GET /api/ai/search-text error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

// 5. AI Auto-Tag Candidate Suggestions API (k-NN Visual Similarity Weighted Tag Voting)
router.get('/ai/suggest-tags/:fileId', async (req, res) => {
  const t0 = performance.now();
  try {
    const fileId = Number(req.params.fileId);
    if (!Number.isFinite(fileId) || fileId <= 0) {
      res.status(400).json({ error: 'Invalid fileId' });
      return;
    }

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
      ? Math.max(0.4, Math.min(0.95, rawMinSim))
      : 0.6;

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

    const queryVec = await getOrComputeSingleFileEmbedding(targetRow);
    if (!queryVec) {
      res.json({ ok: true, fileId, neighborCount: 0, elapsedMs: 0, suggestions: [] });
      return;
    }

    const simResult = searchSimilarByCosine(queryVec, fileId, neighbors, minSim);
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

    // Build tag dictionary & parent map to respect tag hierarchy (skip already-attached & their ancestors, skip category-only headers, and exclude conflicting siblings in exclusive categories)
    const allTags = db
      .prepare('SELECT id, name, color, parent_id, is_category, is_exclusive FROM tags')
      .all() as Array<{
      id: number;
      name: string;
      color: string;
      parent_id: number | null;
      is_category: number;
      is_exclusive?: number;
    }>;
    const tagDict = new Map(allTags.map((t) => [t.id, t]));
    const childrenByParent = new Map<number, number[]>();
    for (const t of allTags) {
      if (t.parent_id !== null) {
        const list = childrenByParent.get(t.parent_id) ?? [];
        list.push(t.id);
        childrenByParent.set(t.parent_id, list);
      }
    }

    const attachedRows = db
      .prepare('SELECT tag_id FROM file_tags WHERE file_id = ?')
      .all(fileId) as Array<{ tag_id: number }>;

    const excludeDescendantSubtree = (rootId: number, out: Set<number>) => {
      const stack = [rootId];
      while (stack.length > 0) {
        const cid = stack.pop()!;
        if (out.has(cid)) continue;
        out.add(cid);
        const ch = childrenByParent.get(cid);
        if (ch) {
          for (const subId of ch) stack.push(subId);
        }
      }
    };

    const excludedTagIds = new Set<number>();
    for (const r of attachedRows) {
      excludedTagIds.add(r.tag_id);
      const attachedMeta = tagDict.get(r.tag_id);
      if (
        attachedMeta &&
        attachedMeta.parent_id !== null &&
        Number(tagDict.get(attachedMeta.parent_id)?.is_exclusive) === 1
      ) {
        const siblings = childrenByParent.get(attachedMeta.parent_id) || [];
        for (const sibId of siblings) {
          if (sibId !== r.tag_id) {
            excludeDescendantSubtree(sibId, excludedTagIds);
          }
        }
      }

      let curParent = attachedMeta?.parent_id ?? null;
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

    // 1. Temperature-weighted kNN votes with stack_id deduplication (1 vote per tag per stack)
    const voteMap = accumulateStackDedupedKnnVotes({
      neighborLinks,
      simByFileId,
      stackIdByFileId,
      minSim,
      excludedTagIds,
      categoryTagIds,
      temperature: 0.1,
    });

    // 2. Mild IDF damping on kNN votes so generic high-frequency tags do not swamp specific tags
    const knnCandidateIds = Array.from(voteMap.keys());
    if (knnCandidateIds.length > 0) {
      const placeholders = knnCandidateIds.map(() => '?').join(',');
      const docCountRows = db
        .prepare(
          `SELECT ft.tag_id, COUNT(*) AS cnt
           FROM file_tags ft
           INNER JOIN files f ON f.id = ft.file_id
           WHERE f.is_deleted = 0 AND ft.tag_id IN (${placeholders})
           GROUP BY ft.tag_id`
        )
        .all(...knnCandidateIds) as Array<{ tag_id: number; cnt: number }>;
      const docCountByTagId = new Map<number, number>(
        docCountRows.map((r) => [r.tag_id, r.cnt])
      );
      applyIdfDampingToVotes(voteMap, docCountByTagId);
    }

    // 3. Fuse WD-EVA02-Large-Tagger-v3 predictions with category-aware thresholds (no unconditional hitCount bypass)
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

    if (wdTags.length > 0) {
      const normalizeTagKey = (s: string) =>
        s.normalize('NFKC').trim().toLowerCase().replace(/_/g, ' ');
      const userTagsByKey = new Map<string, number[]>();
      for (const t of allTags) {
        if (t.is_category === 1 || excludedTagIds.has(t.id)) continue;
        const key = normalizeTagKey(t.name);
        if (!key) continue;
        const list = userTagsByKey.get(key);
        if (list) list.push(t.id);
        else userTagsByKey.set(key, [t.id]);
      }

      for (const wt of wdTags) {
        const fusion = evaluateWdTagFusion(wt);
        if (!fusion.accepted) continue;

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
          const prev = voteMap.get(tagId);
          if (prev) {
            prev.weightSum += fusion.weight;
            prev.hitCount += fusion.hitIncrement;
            if (wt.score > prev.maxSim) prev.maxSim = wt.score;
          } else {
            voteMap.set(tagId, {
              weightSum: fusion.weight,
              knnWeightSum: 0,
              hitCount: fusion.hitIncrement,
              maxSim: wt.score,
            });
          }
        }
      }
    }

    // 4. Blend contrastive visual prototype scores for top candidate tags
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
        24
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

    // 5. Contrastive competition inside exclusive categories
    applyExclusiveCategoryCompetition(voteMap, tagDict);

    const ranked = Array.from(voteMap.entries())
      .filter(([, v]) => v.hitCount >= 2 || v.maxSim >= 0.78)
      .sort((a, b) => {
        if (Math.abs(b[1].weightSum - a[1].weightSum) > 0.01) {
          return b[1].weightSum - a[1].weightSum;
        }
        return b[1].maxSim - a[1].maxSim;
      })
      .slice(0, limit)
      .map(([tagId, v]) => {
        const meta = tagDict.get(tagId)!;
        return {
          id: meta.id,
          name: meta.name,
          color: meta.color,
          parent_id: meta.parent_id,
          hitCount: v.hitCount,
          maxSimilarity: +v.maxSim.toFixed(3),
          weightScore: +v.weightSum.toFixed(3),
        };
      });

    res.json({
      ok: true,
      fileId,
      neighborCount: simResult.matches.length,
      elapsedMs: +(performance.now() - t0).toFixed(1),
      suggestions: ranked,
      wdTags,
      algorithm: {
        version: 'v2_hybrid_idf_stackdedup_proto',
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
      res.status(400).json({ error: 'Invalid fileId or tagId' });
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
      res.status(400).json({ error: 'Invalid fileId or tagId' });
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

// 6. WD-EVA02-Large-Tagger-v3 (ONNX DirectML) Status, Single Predict & Safe Batch Indexing APIs
let isWdBatchRunning = false;
let stopWdBatchRequested = false;
let wdProcessedInRun = 0;
let wdSpeedImgPerSec: number | null = null;
let wdLastError: string | null = null;

function buildWdTaggerStatusPayload() {
  const providerInfo = getWdTaggerProviderSummary();
  const counts = getFileAiTagsCounts(WD_TAGGER_MODEL_VERSION);
  const progressPercent =
    counts.totalImages > 0 ? +((counts.taggedCount / counts.totalImages) * 100).toFixed(1) : 100;
  return {
    ok: true,
    ...providerInfo,
    ...counts,
    progressPercent,
    isBatchRunning: isWdBatchRunning,
    isStopping: isWdBatchRunning && stopWdBatchRequested,
    processedInRun: wdProcessedInRun,
    speedImgPerSec: isWdBatchRunning ? wdSpeedImgPerSec : null,
    lastError: wdLastError,
  };
}

async function runWdTaggerBatchJob(chunkSize = 24): Promise<void> {
  const taskId = 'ai-wd-tagger-job';
  try {
    const warmed = await warmupWdTaggerInWorker();
    const initial = getFileAiTagsCounts(WD_TAGGER_MODEL_VERSION);
    if (initial.untaggedCount === 0) return;

    startTrackedTask({
      id: taskId,
      type: 'ai',
      label: `WD-EVA02 AIタグ推論中 (${warmed.provider})`,
      processed: initial.taggedCount,
      total: initial.totalImages,
      detail: `${initial.taggedCount} / ${initial.totalImages} 件`,
    });

    let cursorId: number | null = null;
    while (!stopWdBatchRequested) {
      const sql = `SELECT f.id, f.thumbnail_path, f.file_hash, f.content_hash
        FROM files f
        LEFT JOIN file_ai_tags fat ON fat.file_id = f.id AND fat.model_version = ?
        WHERE f.is_deleted = 0
          AND f.media_type = 'image'
          AND fat.file_id IS NULL${cursorId !== null ? '\n          AND f.id < ?' : ''}
        ORDER BY f.id DESC
        LIMIT ?`;
      const candidates = (
        cursorId !== null
          ? db.prepare(sql).all(WD_TAGGER_MODEL_VERSION, cursorId, chunkSize)
          : db.prepare(sql).all(WD_TAGGER_MODEL_VERSION, chunkSize)
      ) as CandidateFileRow[];

      if (candidates.length === 0) break;

      const validItems: Array<{ fileId: number; thumbAbsPath: string }> = [];
      for (const row of candidates) {
        const thumbAbsPath = resolveSsdThumbnailAbsPath(row);
        if (thumbAbsPath) validItems.push({ fileId: row.id, thumbAbsPath });
      }

      const tChunk = performance.now();
      if (validItems.length > 0) {
        const preds = await predictWdTagsInWorker(validItems);
        if (preds.length > 0) {
          upsertFileAiTagsBatch(WD_TAGGER_MODEL_VERSION, preds);
          wdProcessedInRun += preds.length;
          const sec = Math.max(0.05, (performance.now() - tChunk) / 1000);
          const speed = preds.length / sec;
          wdSpeedImgPerSec =
            wdSpeedImgPerSec === null ? +speed.toFixed(1) : +(wdSpeedImgPerSec * 0.6 + speed * 0.4).toFixed(1);
        }
      }

      cursorId = candidates[candidates.length - 1].id;
      const latest = getFileAiTagsCounts(WD_TAGGER_MODEL_VERSION);
      updateTrackedTask(taskId, {
        processed: latest.taggedCount,
        total: latest.totalImages,
        detail: `${latest.taggedCount} / ${latest.totalImages} 件`,
      });

      // Gentle yield to protect GPU thermals & keep UI responsive
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    if (wdProcessedInRun > 0) {
      void notifyAllTaskerAiJobComplete({
        engine: 'WD-EVA02',
        processedCount: wdProcessedInRun,
        speedImgPerSec: wdSpeedImgPerSec,
        stopped: stopWdBatchRequested,
      });
    }
  } catch (err: unknown) {
    wdLastError = getErrorMessage(err);
    recordTaskError('WD-EVA02 Tagger Job', err);
    console.error('[WD-Tagger Job] Error:', err);
  } finally {
    finishTrackedTask(taskId);
    isWdBatchRunning = false;
    stopWdBatchRequested = false;
  }
}

router.get('/ai/wd-tagger/status', async (req, res) => {
  try {
    if ((req.query.warmup === '1' || req.query.warmup === 'true') && isWdTaggerModelReady()) {
      await warmupWdTaggerInWorker();
    }
    res.json(buildWdTaggerStatusPayload());
  } catch (err: unknown) {
    console.error('[API] GET /api/ai/wd-tagger/status error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/ai/wd-tagger/predict/:fileId', async (req, res) => {
  const t0 = performance.now();
  try {
    const fileId = Number(req.params.fileId);
    if (!Number.isFinite(fileId) || fileId <= 0) {
      res.status(400).json({ error: 'Invalid fileId' });
      return;
    }
    if (!isWdTaggerModelReady()) {
      res.status(503).json({ error: 'WD-EVA02-Large-Tagger-v3 モデルが未配置です' });
      return;
    }
    const force = req.query.force === '1' || req.body?.force === true;
    if (!force) {
      const cached = getFileAiTags(fileId, WD_TAGGER_MODEL_VERSION);
      if (cached) {
        res.json({
          ok: true,
          fileId,
          cached: true,
          modelVersion: WD_TAGGER_MODEL_VERSION,
          elapsedMs: +(performance.now() - t0).toFixed(1),
          tags: cached,
        });
        return;
      }
    }

    const row = db
      .prepare(
        'SELECT id, media_type, thumbnail_path, file_hash, content_hash FROM files WHERE id = ? AND is_deleted = 0'
      )
      .get(fileId) as (CandidateFileRow & { media_type: string }) | undefined;
    if (!row || row.media_type !== 'image') {
      res.status(404).json({ error: 'Image file not found' });
      return;
    }
    const thumbAbsPath = resolveSsdThumbnailAbsPath(row);
    if (!thumbAbsPath) {
      res.status(404).json({ error: 'SSD thumbnail not found' });
      return;
    }

    const preds = await predictWdTagsInWorker([{ fileId, thumbAbsPath }]);
    const tags = preds[0]?.tags || [];
    upsertFileAiTagsBatch(WD_TAGGER_MODEL_VERSION, [{ fileId, tags }]);

    res.json({
      ok: true,
      fileId,
      cached: false,
      modelVersion: WD_TAGGER_MODEL_VERSION,
      elapsedMs: +(performance.now() - t0).toFixed(1),
      tags,
    });
  } catch (err: unknown) {
    console.error('[API] POST /api/ai/wd-tagger/predict/:fileId error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/ai/wd-tagger/job/start', (req, res) => {
  try {
    if (!isWdTaggerModelReady()) {
      res.status(503).json({ error: 'WD-EVA02-Large-Tagger-v3 モデルが未配置です' });
      return;
    }
    if (isWdBatchRunning) {
      stopWdBatchRequested = false;
      res.json({ ...buildWdTaggerStatusPayload(), alreadyRunning: true });
      return;
    }
    const requestedChunk = Number(req.body?.batchSize);
    const chunkSize = Number.isFinite(requestedChunk)
      ? Math.max(4, Math.min(64, Math.floor(requestedChunk)))
      : 24;
    isWdBatchRunning = true;
    stopWdBatchRequested = false;
    wdProcessedInRun = 0;
    wdSpeedImgPerSec = null;
    wdLastError = null;
    void runWdTaggerBatchJob(chunkSize);
    res.json({ ...buildWdTaggerStatusPayload(), started: true });
  } catch (err: unknown) {
    isWdBatchRunning = false;
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/ai/wd-tagger/job/stop', (_req, res) => {
  if (isWdBatchRunning) {
    stopWdBatchRequested = true;
  }
  res.json({ ...buildWdTaggerStatusPayload(), stopRequested: isWdBatchRunning });
});

// 7. Multi-Model Embedding Registry, Zero-Downtime SigLIP 2 Backfill, Switching & Legacy Purge APIs
let isSiglip2BackfillRunning = false;
let stopSiglip2BackfillRequested = false;
let siglip2ProcessedInRun = 0;
let siglip2SpeedImgPerSec: number | null = null;
let siglip2LastError: string | null = null;

function buildAiModelsPayload() {
  const activeModelId = getActiveEmbeddingModelId();
  const models = Object.values(EMBEDDING_MODELS).map((spec) => {
    const counts = getModelEmbeddingCounts(spec.id);
    const isSiglip = spec.id === SIGLIP2_MODEL_VERSION;
    return {
      id: spec.id,
      displayName: spec.displayName,
      dim: spec.dim,
      inputSize: spec.inputSize,
      multilingual: spec.multilingual,
      modelReady: isEmbeddingModelFilesReady(spec.id),
      isActive: spec.id === activeModelId,
      isBackfilling: isSiglip ? isSiglip2BackfillRunning : false,
      isStopping: isSiglip ? isSiglip2BackfillRunning && stopSiglip2BackfillRequested : false,
      speedImgPerSec: isSiglip && isSiglip2BackfillRunning ? siglip2SpeedImgPerSec : null,
      processedInRun: isSiglip ? siglip2ProcessedInRun : 0,
      lastError: isSiglip ? siglip2LastError : null,
      provider: isSiglip ? getSiglip2ProviderSummary().provider : getClipProviderSummary().provider,
      ...counts,
    };
  });
  return {
    ok: true,
    activeModelId,
    models,
  };
}

async function runSiglip2BackfillJob(chunkSize = 40): Promise<void> {
  const taskId = 'ai-siglip2-backfill';
  try {
    const warmed = await warmupSiglip2VisionInWorker();
    ensureVectorIndexLoaded(SIGLIP2_MODEL_VERSION, SIGLIP2_EMBEDDING_DIM);

    const initial = getModelEmbeddingCounts(SIGLIP2_MODEL_VERSION);
    if (initial.unembeddedCount === 0) return;

    startTrackedTask({
      id: taskId,
      type: 'ai',
      label: `SigLIP 2 バックグラウンド構築中 (${warmed.provider})`,
      processed: initial.embeddedCount,
      total: initial.totalImages,
      detail: `${initial.embeddedCount} / ${initial.totalImages} 件`,
    });

    // Phase 1: Tagged images first; Phase 2: Remaining images (zero-downtime while CLIP serves searches)
    for (const taggedOnly of [true, false]) {
      let cursorId: number | null = null;
      const taggedClause = taggedOnly
        ? ' AND EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id)'
        : '';

      while (!stopSiglip2BackfillRequested) {
        const sql = `SELECT f.id, f.thumbnail_path, f.file_hash, f.content_hash
          FROM files f
          LEFT JOIN file_embeddings fe ON fe.file_id = f.id AND fe.model_version = ?
          WHERE f.is_deleted = 0
            AND f.media_type = 'image'
            AND fe.file_id IS NULL${taggedClause}${cursorId !== null ? '\n            AND f.id < ?' : ''}
          ORDER BY f.id DESC
          LIMIT ?`;
        const candidates = (
          cursorId !== null
            ? db.prepare(sql).all(SIGLIP2_MODEL_VERSION, cursorId, chunkSize)
            : db.prepare(sql).all(SIGLIP2_MODEL_VERSION, chunkSize)
        ) as CandidateFileRow[];

        if (candidates.length === 0) break;

        const validItems: Array<{ fileId: number; thumbAbsPath: string }> = [];
        for (const row of candidates) {
          const thumbAbsPath = resolveSsdThumbnailAbsPath(row);
          if (thumbAbsPath) validItems.push({ fileId: row.id, thumbAbsPath });
        }

        const tChunk = performance.now();
        if (validItems.length > 0) {
          const computed = await embedSiglip2ThumbnailsInWorker(validItems);
          if (computed.length > 0) {
            upsertFileEmbeddingsBatch(
              computed.map((item) => ({
                fileId: item.fileId,
                embedding: item.embedding,
                modelVersion: SIGLIP2_MODEL_VERSION,
              }))
            );
            upsertVectorsInMemoryIndex(computed, SIGLIP2_MODEL_VERSION);
            siglip2ProcessedInRun += computed.length;
            const sec = Math.max(0.05, (performance.now() - tChunk) / 1000);
            const speed = computed.length / sec;
            siglip2SpeedImgPerSec =
              siglip2SpeedImgPerSec === null
                ? +speed.toFixed(1)
                : +(siglip2SpeedImgPerSec * 0.6 + speed * 0.4).toFixed(1);
          }
        }

        cursorId = candidates[candidates.length - 1].id;
        const latest = getModelEmbeddingCounts(SIGLIP2_MODEL_VERSION);
        updateTrackedTask(taskId, {
          label: `SigLIP 2 バックグラウンド構築中 (${warmed.provider})${taggedOnly ? ' [タグ付優先]' : ''}`,
          processed: latest.embeddedCount,
          total: latest.totalImages,
          detail: `${latest.embeddedCount} / ${latest.totalImages} 件`,
        });

        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      if (stopSiglip2BackfillRequested) break;
    }
    if (siglip2ProcessedInRun > 0) {
      void notifyAllTaskerAiJobComplete({
        engine: 'SigLIP 2',
        processedCount: siglip2ProcessedInRun,
        speedImgPerSec: siglip2SpeedImgPerSec,
        stopped: stopSiglip2BackfillRequested,
      });
    }
  } catch (err: unknown) {
    siglip2LastError = getErrorMessage(err);
    recordTaskError('SigLIP 2 Backfill', err);
    console.error('[SigLIP2 Backfill] Error:', err);
  } finally {
    finishTrackedTask(taskId);
    isSiglip2BackfillRunning = false;
    stopSiglip2BackfillRequested = false;
  }
}

router.get('/ai/models', (_req, res) => {
  try {
    res.json(buildAiModelsPayload());
  } catch (err: unknown) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/ai/models/active', (req, res) => {
  try {
    const modelId = String(req.body?.modelId || '').trim();
    if (!EMBEDDING_MODELS[modelId]) {
      res.status(400).json({ error: '未対応のモデルIDです' });
      return;
    }
    if (!isEmbeddingModelFilesReady(modelId)) {
      res.status(400).json({ error: '選択されたモデルの ONNX ファイルが未配置です' });
      return;
    }
    const prevModelId = getActiveEmbeddingModelId();
    setActiveEmbeddingModelId(modelId);
    if (prevModelId !== modelId) {
      dropModelVectorIndexFromMemory(prevModelId);
    }
    const spec = EMBEDDING_MODELS[modelId];
    ensureVectorIndexLoaded(spec.id, spec.dim);
    res.json(buildAiModelsPayload());
  } catch (err: unknown) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/ai/models/backfill/start', (req, res) => {
  try {
    if (!isEmbeddingModelFilesReady(SIGLIP2_MODEL_VERSION)) {
      res.status(503).json({ error: 'SigLIP 2 モデルファイルが未配置です' });
      return;
    }
    if (isSiglip2BackfillRunning) {
      stopSiglip2BackfillRequested = false;
      res.json({ ...buildAiModelsPayload(), alreadyRunning: true });
      return;
    }
    const requestedChunk = Number(req.body?.batchSize);
    const chunkSize = Number.isFinite(requestedChunk)
      ? Math.max(8, Math.min(120, Math.floor(requestedChunk)))
      : 40;
    isSiglip2BackfillRunning = true;
    stopSiglip2BackfillRequested = false;
    siglip2ProcessedInRun = 0;
    siglip2SpeedImgPerSec = null;
    siglip2LastError = null;
    void runSiglip2BackfillJob(chunkSize);
    res.json({ ...buildAiModelsPayload(), started: true });
  } catch (err: unknown) {
    isSiglip2BackfillRunning = false;
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/ai/models/backfill/stop', (_req, res) => {
  if (isSiglip2BackfillRunning) {
    stopSiglip2BackfillRequested = true;
  }
  res.json({ ...buildAiModelsPayload(), stopRequested: isSiglip2BackfillRunning });
});

router.delete('/ai/models/embeddings', (req, res) => {
  try {
    const modelId = String(req.query.modelId || req.body?.modelId || '').trim();
    if (!EMBEDDING_MODELS[modelId]) {
      res.status(400).json({ error: '無効なモデルIDです' });
      return;
    }
    const deletedCount = purgeModelEmbeddings(modelId);
    dropModelVectorIndexFromMemory(modelId);
    res.json({ ...buildAiModelsPayload(), deletedCount });
  } catch (err: unknown) {
    res.status(400).json({ error: getErrorMessage(err) });
  }
});

export default router;
