import express from 'express';
import {
  db,
  CLIP_MODEL_VERSION,
  upsertFileEmbeddingsBatch,
  saveAiAutoConfig,
} from '../../db.ts';
import {
  ensureClipSession,
  getClipProviderSummary,
  resolveSsdThumbnailAbsPath,
  computeClipEmbeddingsForThumbnails,
  ensureVectorIndexLoaded,
  upsertVectorsInMemoryIndex,
  dropModelVectorIndexFromMemory,
} from '../../aiEngine.ts';
import { invalidateTagPrototypeCache } from '../../tagAiSearch.ts';
import { invalidateDomainCenteringCache } from '../../aiDomainCentering.ts';
import {
  EMBEDDING_MODELS,
  SIGLIP2_MODEL_VERSION,
  SIGLIP2_EMBEDDING_DIM,
  getActiveEmbeddingModelId,
  setActiveEmbeddingModelId,
  getModelEmbeddingCounts,
  isEmbeddingModelFilesReady,
  purgeModelEmbeddings,
} from '../../aiModels.ts';
import {
  getSiglip2ProviderSummary,
  warmupSiglip2VisionInWorker,
  embedSiglip2ThumbnailsInWorker,
} from '../../siglip2Client.ts';
import {
  getEmbeddingCounts,
  buildAiStatusPayload,
  startContinuousEmbedJob,
  stopContinuousEmbedJob,
  setManualBatchRunningFlag,
  refreshAiAutoSchedulerTimer,
} from '../../aiAutoScheduler.ts';
import { lText, pickLocale, resolveRequestLocale } from '../../i18n.ts';
import {
  startTrackedTask,
  updateTrackedTask,
  finishTrackedTask,
  recordTaskError,
} from '../../statusTracker.ts';
import { getErrorMessage } from '../utils.ts';
import { notifyAllTaskerAiJobComplete } from '../../alltaskerNotifier.ts';
import {
  sessionSkippedMissingThumbIds,
  siglip2BackfillJobState,
  isEmbedBatchBusy,
  isAnyEmbeddingJobRunning,
  buildEmbedBatchBusyPayload,
  buildPurgeEmbeddingsBusyPayload,
  isKnownEmbeddingModelId,
  type CandidateFileRow,
} from './aiSharedState.ts';

const router = express.Router();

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
  if (isEmbedBatchBusy()) {
    res.status(409).json(buildEmbedBatchBusyPayload(req));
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
      label: lText(
        `CLIP AIベクトル解析中 (${clipState.providerLabel})`,
        `Indexing CLIP embeddings (${clipState.providerLabel})`
      ),
      processed: 0,
      total: validItems.length,
      detail: lText(
        `0 / ${validItems.length} 件`,
        `0 / ${validItems.length} items`
      ),
    });

    const computed = await computeClipEmbeddingsForThumbnails(validItems, (done) => {
      updateTrackedTask(taskId, {
        processed: done,
        detail: lText(
          `${done} / ${validItems.length} 件`,
          `${done} / ${validItems.length} items`
        ),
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

// 7. Multi-Model Embedding Registry, Zero-Downtime SigLIP 2 Backfill, Switching & Legacy Purge APIs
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
      isBackfilling: isSiglip ? siglip2BackfillJobState.isRunning : false,
      isStopping: isSiglip
        ? siglip2BackfillJobState.isRunning && siglip2BackfillJobState.stopRequested
        : false,
      speedImgPerSec:
        isSiglip && siglip2BackfillJobState.isRunning
          ? siglip2BackfillJobState.speedImgPerSec
          : null,
      processedInRun: isSiglip ? siglip2BackfillJobState.processedInRun : 0,
      lastError: isSiglip ? siglip2BackfillJobState.lastError : null,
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
      label: lText(
        `SigLIP 2 バックグラウンド構築中 (${warmed.provider})`,
        `Indexing SigLIP 2 embeddings (${warmed.provider})`
      ),
      processed: initial.embeddedCount,
      total: initial.totalImages,
      detail: lText(
        `${initial.embeddedCount} / ${initial.totalImages} 件`,
        `${initial.embeddedCount} / ${initial.totalImages} items`
      ),
    });

    // Phase 1: Tagged images first; Phase 2: Remaining images (zero-downtime while CLIP serves searches)
    for (const taggedOnly of [true, false]) {
      let cursorId: number | null = null;
      const taggedClause = taggedOnly
        ? ' AND EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id)'
        : '';

      while (!siglip2BackfillJobState.stopRequested) {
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
            siglip2BackfillJobState.processedInRun += computed.length;
            const sec = Math.max(0.05, (performance.now() - tChunk) / 1000);
            const speed = computed.length / sec;
            siglip2BackfillJobState.speedImgPerSec =
              siglip2BackfillJobState.speedImgPerSec === null
                ? +speed.toFixed(1)
                : +(siglip2BackfillJobState.speedImgPerSec * 0.6 + speed * 0.4).toFixed(1);
          }
        }

        cursorId = candidates[candidates.length - 1].id;
        const latest = getModelEmbeddingCounts(SIGLIP2_MODEL_VERSION);
        updateTrackedTask(taskId, {
          label: lText(
            `SigLIP 2 バックグラウンド構築中 (${warmed.provider})${taggedOnly ? ' [タグ付優先]' : ''}`,
            `Indexing SigLIP 2 embeddings (${warmed.provider})${taggedOnly ? ' [Tagged first]' : ''}`
          ),
          processed: latest.embeddedCount,
          total: latest.totalImages,
          detail: lText(
            `${latest.embeddedCount} / ${latest.totalImages} 件`,
            `${latest.embeddedCount} / ${latest.totalImages} items`
          ),
        });

        await new Promise((resolve) => setTimeout(resolve, 80));
      }
      if (siglip2BackfillJobState.stopRequested) break;
    }
    if (siglip2BackfillJobState.processedInRun > 0) {
      void notifyAllTaskerAiJobComplete({
        engine: 'SigLIP 2',
        processedCount: siglip2BackfillJobState.processedInRun,
        speedImgPerSec: siglip2BackfillJobState.speedImgPerSec,
        stopped: siglip2BackfillJobState.stopRequested,
      });
    }
  } catch (err: unknown) {
    siglip2BackfillJobState.lastError = getErrorMessage(err);
    recordTaskError('SigLIP 2 Backfill', err);
    console.error('[SigLIP2 Backfill] Error:', err);
  } finally {
    finishTrackedTask(taskId);
    siglip2BackfillJobState.isRunning = false;
    siglip2BackfillJobState.stopRequested = false;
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
    const locale = resolveRequestLocale(req);
    const modelId = String(req.body?.modelId || '').trim();
    if (!isKnownEmbeddingModelId(modelId)) {
      res.status(400).json({
        error: pickLocale(locale, '未対応のモデルIDです', 'Unsupported model ID'),
      });
      return;
    }
    if (!isEmbeddingModelFilesReady(modelId)) {
      res.status(400).json({
        error: pickLocale(
          locale,
          '選択されたモデルの ONNX ファイルが未配置です',
          'ONNX model files for the selected model are not installed'
        ),
      });
      return;
    }
    const prevModelId = getActiveEmbeddingModelId();
    setActiveEmbeddingModelId(modelId);
    if (prevModelId !== modelId) {
      dropModelVectorIndexFromMemory(prevModelId);
      invalidateTagPrototypeCache();
      invalidateDomainCenteringCache();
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
      res.status(503).json({
        error: pickLocale(
          resolveRequestLocale(req),
          'SigLIP 2 モデルファイルが未配置です',
          'SigLIP 2 model files are not installed'
        ),
      });
      return;
    }
    if (siglip2BackfillJobState.isRunning) {
      siglip2BackfillJobState.stopRequested = false;
      res.json({ ...buildAiModelsPayload(), alreadyRunning: true });
      return;
    }
    const requestedChunk = Number(req.body?.batchSize);
    const chunkSize = Number.isFinite(requestedChunk)
      ? Math.max(8, Math.min(120, Math.floor(requestedChunk)))
      : 40;
    siglip2BackfillJobState.isRunning = true;
    siglip2BackfillJobState.stopRequested = false;
    siglip2BackfillJobState.processedInRun = 0;
    siglip2BackfillJobState.speedImgPerSec = null;
    siglip2BackfillJobState.lastError = null;
    void runSiglip2BackfillJob(chunkSize);
    res.json({ ...buildAiModelsPayload(), started: true });
  } catch (err: unknown) {
    siglip2BackfillJobState.isRunning = false;
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/ai/models/backfill/stop', (_req, res) => {
  if (siglip2BackfillJobState.isRunning) {
    siglip2BackfillJobState.stopRequested = true;
  }
  res.json({ ...buildAiModelsPayload(), stopRequested: siglip2BackfillJobState.isRunning });
});

router.delete('/ai/models/embeddings', (req, res) => {
  try {
    const locale = resolveRequestLocale(req);
    const modelId = String(req.query.modelId || req.body?.modelId || '').trim();
    if (!isKnownEmbeddingModelId(modelId)) {
      res.status(400).json({
        error: pickLocale(locale, '無効なモデルIDです', 'Invalid model ID'),
      });
      return;
    }
    if (isAnyEmbeddingJobRunning()) {
      res.status(409).json(buildPurgeEmbeddingsBusyPayload(locale));
      return;
    }
    const deletedCount = purgeModelEmbeddings(modelId, locale);
    dropModelVectorIndexFromMemory(modelId);
    res.json({ ...buildAiModelsPayload(), deletedCount });
  } catch (err: unknown) {
    res.status(400).json({ error: getErrorMessage(err) });
  }
});

export default router;
