import express from 'express';
import {
  db,
  upsertFileAiTagsBatch,
  getFileAiTags,
  getFileAiTagsCounts,
} from '../../db.ts';
import { resolveSsdThumbnailAbsPath } from '../../aiEngine.ts';
import {
  getWdCorrelationStatus,
  rebuildTagWdCorrelations,
} from '../../wdCorrelationLearner.ts';
import {
  WD_TAGGER_MODEL_VERSION,
  isWdTaggerModelReady,
  getWdTaggerProviderSummary,
  warmupWdTaggerInWorker,
  predictWdTagsInWorker,
} from '../../wdTaggerClient.ts';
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
  wdTaggerJobState,
  parsePositiveFileIdParam,
  sendInvalidFileIdResponse,
  type CandidateFileRow,
} from './aiSharedState.ts';

const router = express.Router();

// 6. WD-EVA02-Large-Tagger-v3 (ONNX DirectML) Status, Single Predict & Safe Batch Indexing APIs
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
    isBatchRunning: wdTaggerJobState.isRunning,
    isStopping: wdTaggerJobState.isRunning && wdTaggerJobState.stopRequested,
    processedInRun: wdTaggerJobState.processedInRun,
    speedImgPerSec: wdTaggerJobState.isRunning ? wdTaggerJobState.speedImgPerSec : null,
    lastError: wdTaggerJobState.lastError,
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
      label: lText(
        `WD-EVA02 AIタグ推論中 (${warmed.provider})`,
        `Running WD-EVA02 tagger (${warmed.provider})`
      ),
      processed: initial.taggedCount,
      total: initial.totalImages,
      detail: lText(
        `${initial.taggedCount} / ${initial.totalImages} 件`,
        `${initial.taggedCount} / ${initial.totalImages} items`
      ),
    });

    let cursorId: number | null = null;
    while (!wdTaggerJobState.stopRequested) {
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
          wdTaggerJobState.processedInRun += preds.length;
          const sec = Math.max(0.05, (performance.now() - tChunk) / 1000);
          const speed = preds.length / sec;
          wdTaggerJobState.speedImgPerSec =
            wdTaggerJobState.speedImgPerSec === null
              ? +speed.toFixed(1)
              : +(wdTaggerJobState.speedImgPerSec * 0.6 + speed * 0.4).toFixed(1);
        }
      }

      cursorId = candidates[candidates.length - 1].id;
      const latest = getFileAiTagsCounts(WD_TAGGER_MODEL_VERSION);
      updateTrackedTask(taskId, {
        processed: latest.taggedCount,
        total: latest.totalImages,
        detail: lText(
          `${latest.taggedCount} / ${latest.totalImages} 件`,
          `${latest.taggedCount} / ${latest.totalImages} items`
        ),
      });

      // Gentle yield to protect GPU thermals & keep UI responsive
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    if (wdTaggerJobState.processedInRun > 0) {
      try {
        await rebuildTagWdCorrelations();
      } catch (corrErr) {
        console.warn('[WD-Tagger Job] Auto correlation rebuild skipped:', corrErr);
      }
      void notifyAllTaskerAiJobComplete({
        engine: 'WD-EVA02',
        processedCount: wdTaggerJobState.processedInRun,
        speedImgPerSec: wdTaggerJobState.speedImgPerSec,
        stopped: wdTaggerJobState.stopRequested,
      });
    }
  } catch (err: unknown) {
    wdTaggerJobState.lastError = getErrorMessage(err);
    recordTaskError('WD-EVA02 Tagger Job', err);
    console.error('[WD-Tagger Job] Error:', err);
  } finally {
    finishTrackedTask(taskId);
    wdTaggerJobState.isRunning = false;
    wdTaggerJobState.stopRequested = false;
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
    const locale = resolveRequestLocale(req);
    const fileId = parsePositiveFileIdParam(req.params.fileId);
    if (fileId === null) {
      sendInvalidFileIdResponse(req, res);
      return;
    }
    if (!isWdTaggerModelReady()) {
      res.status(503).json({
        error: pickLocale(
          locale,
          'WD-EVA02-Large-Tagger-v3 モデルが未配置です',
          'WD-EVA02-Large-Tagger-v3 model files are not installed'
        ),
      });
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
      res.status(404).json({
        error: pickLocale(
          locale,
          '対象の画像ファイルが見つかりません',
          'Image file not found'
        ),
      });
      return;
    }
    const thumbAbsPath = resolveSsdThumbnailAbsPath(row);
    if (!thumbAbsPath) {
      res.status(404).json({
        error: pickLocale(
          locale,
          'SSD上のサムネイルが見つかりません',
          'SSD thumbnail not found'
        ),
      });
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
      res.status(503).json({
        error: pickLocale(
          resolveRequestLocale(req),
          'WD-EVA02-Large-Tagger-v3 モデルが未配置です',
          'WD-EVA02-Large-Tagger-v3 model files are not installed'
        ),
      });
      return;
    }
    if (wdTaggerJobState.isRunning) {
      wdTaggerJobState.stopRequested = false;
      res.json({ ...buildWdTaggerStatusPayload(), alreadyRunning: true });
      return;
    }
    const requestedChunk = Number(req.body?.batchSize);
    const chunkSize = Number.isFinite(requestedChunk)
      ? Math.max(4, Math.min(64, Math.floor(requestedChunk)))
      : 24;
    wdTaggerJobState.isRunning = true;
    wdTaggerJobState.stopRequested = false;
    wdTaggerJobState.processedInRun = 0;
    wdTaggerJobState.speedImgPerSec = null;
    wdTaggerJobState.lastError = null;
    void runWdTaggerBatchJob(chunkSize);
    res.json({ ...buildWdTaggerStatusPayload(), started: true });
  } catch (err: unknown) {
    wdTaggerJobState.isRunning = false;
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/ai/wd-tagger/job/stop', (_req, res) => {
  if (wdTaggerJobState.isRunning) {
    wdTaggerJobState.stopRequested = true;
  }
  res.json({ ...buildWdTaggerStatusPayload(), stopRequested: wdTaggerJobState.isRunning });
});

// 6b. WD-EVA02 Local Tag Correlation (PMI / Lift / Precision) Status & Rebuild APIs
router.get('/ai/wd-correlations/status', (_req, res) => {
  try {
    res.json({ ok: true, ...getWdCorrelationStatus() });
  } catch (err: unknown) {
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/ai/wd-correlations/rebuild', async (_req, res) => {
  try {
    const result = await rebuildTagWdCorrelations();
    res.json({ ok: true, ...result, status: getWdCorrelationStatus() });
  } catch (err: unknown) {
    console.error('[API] POST /api/ai/wd-correlations/rebuild error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

export default router;
