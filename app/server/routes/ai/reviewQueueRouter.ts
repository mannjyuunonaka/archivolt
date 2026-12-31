import express from 'express';
import {
  getAiReviewQueue,
  getAiReviewSummary,
  markFileAiReview,
  batchMarkFilesAiReview,
  type AiReviewLevel,
  type AiReviewQueueMode,
} from '../../aiReviewQueue.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';
import { getErrorMessage } from '../utils.ts';
import { parsePositiveFileIdParam, sendInvalidFileIdResponse } from './aiSharedState.ts';

const router = express.Router();

// 5c. AI Active-Learning Review Queue & Gold-Set Stamp APIs
// Static paths (/summary, /batch-mark) are registered before parameterized /:fileId/mark
router.get('/ai/review-queue/summary', (_req, res) => {
  try {
    res.json({ ok: true, ...getAiReviewSummary() });
  } catch (err: unknown) {
    console.error('[API] GET /api/ai/review-queue/summary error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.get('/ai/review-queue', (req, res) => {
  try {
    const rawMode = String(req.query.mode || 'review').toLowerCase();
    const mode: AiReviewQueueMode =
      rawMode === 'stale' || rawMode === 'reviewed' ? rawMode : 'review';
    const rawLimit = Number(req.query.limit);
    const rawMinLevel = Number(req.query.minLevel);
    const rawSinceTagId = Number(req.query.sinceTagId);
    const rawSampleLimit = Number(req.query.sampleLimit);

    const result = getAiReviewQueue({
      mode,
      limit: Number.isFinite(rawLimit) ? rawLimit : undefined,
      minLevel: rawMinLevel === 2 ? 2 : 1,
      sinceTagId: Number.isInteger(rawSinceTagId) && rawSinceTagId > 0 ? rawSinceTagId : null,
      sampleLimit: Number.isFinite(rawSampleLimit) ? rawSampleLimit : undefined,
      locale: resolveRequestLocale(req),
    });
    res.json({ ok: true, ...result });
  } catch (err: unknown) {
    console.error('[API] GET /api/ai/review-queue error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/ai/review-queue/batch-mark', (req, res) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const rawIds = Array.isArray(body.fileIds) ? body.fileIds : [];
    const fileIds = rawIds.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0);
    if (fileIds.length === 0) {
      res.status(400).json({
        error: pickLocale(
          resolveRequestLocale(req),
          'fileIds を1件以上指定してください',
          'fileIds is required'
        ),
      });
      return;
    }
    const level: AiReviewLevel =
      body.level === 0 || body.level === 1 || body.level === 2 ? body.level : 1;
    const updatedCount = batchMarkFilesAiReview(fileIds, level);
    res.json({ ok: true, updatedCount, level, summary: getAiReviewSummary() });
  } catch (err: unknown) {
    console.error('[API] POST /api/ai/review-queue/batch-mark error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/ai/review-queue/:fileId/mark', (req, res) => {
  try {
    const fileId = parsePositiveFileIdParam(req.params.fileId);
    if (fileId === null) {
      sendInvalidFileIdResponse(req, res);
      return;
    }
    const body = (req.body || {}) as Record<string, unknown>;
    let level: AiReviewLevel = 1;
    if (body.level === 0 || body.level === 1 || body.level === 2) {
      level = body.level;
    } else if (body.reviewed === false) {
      level = 0;
    } else if (body.gold === true) {
      level = 2;
    }
    const updated = markFileAiReview(fileId, level);
    if (!updated) {
      res.status(404).json({
        error: pickLocale(
          resolveRequestLocale(req),
          '指定されたファイルが見つかりません',
          'Requested file not found'
        ),
      });
      return;
    }
    res.json({ ok: true, ...updated, summary: getAiReviewSummary() });
  } catch (err: unknown) {
    console.error('[API] POST /api/ai/review-queue/:fileId/mark error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

export default router;
