import {
  db,
  CLIP_EMBEDDING_DIM,
  CLIP_MODEL_VERSION,
  upsertFileEmbeddingsBatch,
  getAiAutoConfig,
  type AiAutoConfig,
} from './db.ts';
import {
  ensureClipSession,
  getClipProviderSummary,
  resolveSsdThumbnailAbsPath,
  computeClipEmbeddingsForThumbnails,
  ensureVectorIndexLoaded,
  upsertVectorsInMemoryIndex,
} from './aiEngine.ts';
import {
  startTrackedTask,
  updateTrackedTask,
  finishTrackedTask,
  recordTaskError,
} from './statusTracker.ts';
import { getErrorMessage } from './routes/utils.ts';
import { notifyAllTaskerAiJobComplete } from './alltaskerNotifier.ts';

export type AiJobMode = 'manual' | 'auto';
export type AiTriggerReason =
  | 'manual'
  | 'startup'
  | 'periodic'
  | 'scan'
  | 'watcher'
  | 'upload'
  | 'rotate'
  | 'tag';

interface CandidateFileRow {
  id: number;
  thumbnail_path: string | null;
  file_hash: string;
  content_hash: string | null;
}

const STARTUP_DELAY_MS = 45_000;
const SCAN_DEFER_RETRY_MS = 15_000;

let isBatchRunning = false;
let isStoppingJob = false;
let stopJobRequested = false;
let jobMode: AiJobMode | null = null;
let jobTriggerReason: AiTriggerReason | null = null;
let jobStartedAt: string | null = null;
let jobProcessedInRun = 0;
let jobSpeedImgPerSec: number | null = null;
let jobLastError: string | null = null;

let debounceTimer: NodeJS.Timeout | null = null;
let periodicTimer: NodeJS.Timeout | null = null;
let startupTimer: NodeJS.Timeout | null = null;
let pendingReason: AiTriggerReason | null = null;
let isScanActiveCheck: () => boolean = () => false;

export function isAiBatchJobRunning(): boolean {
  return isBatchRunning;
}

export function setManualBatchRunningFlag(running: boolean): void {
  isBatchRunning = running;
}

export function getEmbeddingCounts(): {
  totalImages: number;
  embeddedCount: number;
  unembeddedCount: number;
  unembeddedTaggedCount: number;
} {
  const totalRow = db
    .prepare("SELECT COUNT(*) AS cnt FROM files WHERE is_deleted = 0 AND media_type = 'image'")
    .get() as { cnt: number };

  const embeddedRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM file_embeddings fe
       INNER JOIN files f ON f.id = fe.file_id
       WHERE f.is_deleted = 0 AND f.media_type = 'image' AND fe.model_version = ?`
    )
    .get(CLIP_MODEL_VERSION) as { cnt: number };

  const unembeddedTaggedRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt
       FROM files f
       LEFT JOIN file_embeddings fe ON fe.file_id = f.id AND fe.model_version = ?
       WHERE f.is_deleted = 0
         AND f.media_type = 'image'
         AND fe.file_id IS NULL
         AND EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id)`
    )
    .get(CLIP_MODEL_VERSION) as { cnt: number };

  const totalImages = totalRow?.cnt ?? 0;
  const embeddedCount = embeddedRow?.cnt ?? 0;
  const unembeddedCount = Math.max(0, totalImages - embeddedCount);
  const unembeddedTaggedCount = unembeddedTaggedRow?.cnt ?? 0;
  return { totalImages, embeddedCount, unembeddedCount, unembeddedTaggedCount };
}

export function buildAiStatusPayload() {
  const providerInfo = getClipProviderSummary();
  const { totalImages, embeddedCount, unembeddedCount, unembeddedTaggedCount } =
    getEmbeddingCounts();
  const progressPercent =
    totalImages > 0 ? +((embeddedCount / totalImages) * 100).toFixed(1) : 100;
  const autoConfig: AiAutoConfig = getAiAutoConfig();

  return {
    ok: true,
    modelVersion: CLIP_MODEL_VERSION,
    embeddingDim: CLIP_EMBEDDING_DIM,
    provider: providerInfo.provider,
    providerKey: providerInfo.providerKey,
    isGpu: providerInfo.isGpu,
    modelLoaded: providerInfo.modelLoaded,
    modelFileReady: providerInfo.modelFileReady,
    totalImages,
    embeddedCount,
    unembeddedCount,
    unembeddedTaggedCount,
    progressPercent,
    isBatchRunning,
    isStopping: isBatchRunning && isStoppingJob,
    jobMode: isBatchRunning ? jobMode : null,
    triggerReason: isBatchRunning ? jobTriggerReason : null,
    speedImgPerSec: isBatchRunning ? jobSpeedImgPerSec : null,
    processedInRun: jobProcessedInRun,
    startedAt: jobStartedAt,
    lastError: jobLastError,
    autoConfig,
  };
}

async function runContinuousEmbedJob(options: {
  chunkSize: number;
  mode: AiJobMode;
  chunkDelayMs: number;
  maxProcessed: number | null;
  triggerReason: AiTriggerReason;
}): Promise<void> {
  const { chunkSize, mode, chunkDelayMs, maxProcessed, triggerReason } = options;
  const taskId = 'ai-embed-job';

  try {
    const clipState = await ensureClipSession();
    ensureVectorIndexLoaded();

    const initialCounts = getEmbeddingCounts();
    if (initialCounts.unembeddedCount === 0) {
      return;
    }

    const modeBadge = mode === 'auto' ? '[自動・省負荷]' : '';
    startTrackedTask({
      id: taskId,
      type: 'ai',
      label: `CLIP AIベクトル解析中 (${clipState.providerLabel}) ${modeBadge}`.trim(),
      processed: initialCounts.embeddedCount,
      total: initialCounts.totalImages,
      detail: `${initialCounts.embeddedCount} / ${initialCounts.totalImages} 件`,
    });

    // Phase 1: Prioritize tagged images so tag visual prototypes become accurate immediately
    // Phase 2: Process remaining untagged unembedded images
    for (const taggedOnlyPass of [true, false]) {
      let cursorId: number | null = null;
      const taggedClause = taggedOnlyPass
        ? ' AND EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id)'
        : '';

      while (!stopJobRequested) {
        if (mode === 'auto' && isScanActiveCheck()) {
          // Pause auto GPU indexing cleanly while folder scan is running; scan completion will re-trigger
          break;
        }
        if (maxProcessed !== null && jobProcessedInRun >= maxProcessed) {
          break;
        }

        const effectiveLimit =
          maxProcessed !== null
            ? Math.min(chunkSize, Math.max(1, maxProcessed - jobProcessedInRun))
            : chunkSize;

        const sql = `SELECT f.id, f.thumbnail_path, f.file_hash, f.content_hash
           FROM files f
           LEFT JOIN file_embeddings fe ON fe.file_id = f.id AND fe.model_version = ?
           WHERE f.is_deleted = 0
             AND f.media_type = 'image'
             AND fe.file_id IS NULL${taggedClause}${cursorId !== null ? '\n             AND f.id < ?' : ''}
           ORDER BY f.id DESC
           LIMIT ?`;

        const candidates = (
          cursorId !== null
            ? db.prepare(sql).all(CLIP_MODEL_VERSION, cursorId, effectiveLimit)
            : db.prepare(sql).all(CLIP_MODEL_VERSION, effectiveLimit)
        ) as CandidateFileRow[];

        if (candidates.length === 0) {
          break;
        }

        const validItems: Array<{ fileId: number; thumbAbsPath: string }> = [];
        for (const row of candidates) {
          const thumbAbsPath = resolveSsdThumbnailAbsPath(row);
          if (thumbAbsPath) {
            validItems.push({ fileId: row.id, thumbAbsPath });
          }
        }

        const chunkStart = performance.now();
        if (validItems.length > 0) {
          const computed = await computeClipEmbeddingsForThumbnails(validItems);
          if (computed.length > 0) {
            upsertFileEmbeddingsBatch(
              computed.map((item) => ({
                fileId: item.fileId,
                embedding: item.embedding,
                modelVersion: CLIP_MODEL_VERSION,
              }))
            );
            upsertVectorsInMemoryIndex(computed);
            jobProcessedInRun += computed.length;
            const chunkSec = Math.max(0.05, (performance.now() - chunkStart) / 1000);
            const instantSpeed = computed.length / chunkSec;
            jobSpeedImgPerSec =
              jobSpeedImgPerSec === null
                ? Math.round(instantSpeed)
                : Math.round(jobSpeedImgPerSec * 0.6 + instantSpeed * 0.4);
          }
        }

        cursorId = candidates[candidates.length - 1].id;
        const latestCounts = getEmbeddingCounts();
        const latestProvider = getClipProviderSummary();
        updateTrackedTask(taskId, {
          label: `CLIP AIベクトル解析中 (${latestProvider.provider})${mode === 'auto' ? ' [自動・省負荷]' : ''}${taggedOnlyPass ? ' [タグ付優先]' : ''}`,
          processed: latestCounts.embeddedCount,
          total: latestCounts.totalImages,
          detail: `${latestCounts.embeddedCount} / ${latestCounts.totalImages} 件`,
        });

        await new Promise((resolve) => setTimeout(resolve, chunkDelayMs));
      }

      if (stopJobRequested) break;
      if (mode === 'auto' && isScanActiveCheck()) break;
      if (maxProcessed !== null && jobProcessedInRun >= maxProcessed) break;
    }

    if (mode === 'auto' && jobProcessedInRun > 0) {
      console.log(
        `[AI Auto] Cycle complete (reason=${triggerReason}, processed=${jobProcessedInRun}, speed=${jobSpeedImgPerSec ?? '-'} img/s)`
      );
    }
    if (jobProcessedInRun > 0) {
      void notifyAllTaskerAiJobComplete({
        engine: 'CLIP',
        processedCount: jobProcessedInRun,
        speedImgPerSec: jobSpeedImgPerSec,
        triggerReason,
        stopped: stopJobRequested,
      });
    }
  } catch (err: unknown) {
    jobLastError = getErrorMessage(err);
    recordTaskError('AI Embed Job', err);
    console.error('[AI Embed Job] Error:', err);
  } finally {
    finishTrackedTask(taskId);
    isBatchRunning = false;
    isStoppingJob = false;
    stopJobRequested = false;
    jobMode = null;
    jobTriggerReason = null;
  }
}

export function startContinuousEmbedJob(options: {
  chunkSize?: number;
  mode: AiJobMode;
  triggerReason: AiTriggerReason;
}): { started: boolean; alreadyRunning: boolean } {
  if (isBatchRunning) {
    if (options.mode === 'manual' && isStoppingJob) {
      stopJobRequested = false;
      isStoppingJob = false;
    }
    return { started: false, alreadyRunning: true };
  }

  const config = getAiAutoConfig();
  const counts = getEmbeddingCounts();
  if (counts.unembeddedCount === 0) {
    return { started: false, alreadyRunning: false };
  }

  const isAuto = options.mode === 'auto';
  const chunkSize = options.chunkSize
    ? Math.max(16, Math.min(250, Math.floor(options.chunkSize)))
    : isAuto
      ? 48
      : 100;

  isBatchRunning = true;
  isStoppingJob = false;
  stopJobRequested = false;
  jobMode = options.mode;
  jobTriggerReason = options.triggerReason;
  jobStartedAt = new Date().toISOString();
  jobProcessedInRun = 0;
  jobSpeedImgPerSec = null;
  jobLastError = null;

  void runContinuousEmbedJob({
    chunkSize,
    mode: options.mode,
    chunkDelayMs: isAuto ? config.chunkDelayMs : 25,
    maxProcessed: isAuto ? config.maxImagesPerAutoCycle : null,
    triggerReason: options.triggerReason,
  });

  return { started: true, alreadyRunning: false };
}

export function stopContinuousEmbedJob(onlyIfAuto = false): boolean {
  if (!isBatchRunning) return false;
  if (onlyIfAuto && jobMode !== 'auto') return false;
  stopJobRequested = true;
  isStoppingJob = true;
  return true;
}

/**
 * Schedules a debounced low-load GPU AI indexing pass if auto-indexing is enabled.
 * Safe to invoke frequently from scan completion, watchers, uploads, rotations, or tagging.
 */
export function scheduleAutoAiIndexing(
  reason: AiTriggerReason,
  overrideDelayMs?: number
): void {
  const config = getAiAutoConfig();
  if (!config.enabled) return;

  const isEventTrigger = reason !== 'periodic' && reason !== 'startup';
  if (isEventTrigger && !config.triggerOnIngest) return;
  if (reason === 'periodic' && !config.periodicEnabled) return;

  // Never override an active manual/auto run; retry later if scan is busy
  if (isBatchRunning) return;

  pendingReason = reason;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
  }

  const delayMs = overrideDelayMs ?? config.debounceMs;
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    const latestConfig = getAiAutoConfig();
    if (!latestConfig.enabled) return;
    if (isBatchRunning) return;

    const activeReason = pendingReason || reason;
    pendingReason = null;

    if (isScanActiveCheck()) {
      scheduleAutoAiIndexing(activeReason, SCAN_DEFER_RETRY_MS);
      return;
    }

    const counts = getEmbeddingCounts();
    if (counts.unembeddedCount === 0) return;

    startContinuousEmbedJob({
      mode: 'auto',
      triggerReason: activeReason,
    });
  }, delayMs);
}

export function refreshAiAutoSchedulerTimer(): void {
  if (periodicTimer) {
    clearInterval(periodicTimer);
    periodicTimer = null;
  }

  const config = getAiAutoConfig();
  if (!config.enabled) {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    stopContinuousEmbedJob(true);
    return;
  }

  if (config.periodicEnabled) {
    const intervalMs = config.intervalMinutes * 60_000;
    periodicTimer = setInterval(() => {
      scheduleAutoAiIndexing('periodic', 1000);
    }, intervalMs);
    if (typeof periodicTimer.unref === 'function') {
      periodicTimer.unref();
    }
  }
}

export function initAiAutoScheduler(opts?: { isScanActive?: () => boolean }): void {
  if (opts?.isScanActive) {
    isScanActiveCheck = opts.isScanActive;
  }

  refreshAiAutoSchedulerTimer();

  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }

  const config = getAiAutoConfig();
  if (config.enabled) {
    startupTimer = setTimeout(() => {
      startupTimer = null;
      scheduleAutoAiIndexing('startup', 2000);
    }, STARTUP_DELAY_MS);
    if (typeof startupTimer.unref === 'function') {
      startupTimer.unref();
    }
    console.log(
      `[AI Auto] Enabled (startup check in ${Math.round(STARTUP_DELAY_MS / 1000)}s, interval=${config.intervalMinutes}m, delay=${config.chunkDelayMs}ms, cap=${config.maxImagesPerAutoCycle}/cycle)`
    );
  }
}
