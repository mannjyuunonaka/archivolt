import {
  db,
  upsertFileEmbeddingsBatch,
  getAiAutoConfig,
  type AiAutoConfig,
} from './db.ts';
import {
  getActiveEmbeddingModelId,
  getModelSpec,
  isEmbeddingModelFilesReady,
  SIGLIP2_MODEL_VERSION,
} from './aiModels.ts';
import {
  ensureClipSession,
  getClipProviderSummary,
  resolveSsdThumbnailAbsPath,
  computeClipEmbeddingsForThumbnails,
  ensureVectorIndexLoaded,
  upsertVectorsInMemoryIndex,
} from './aiEngine.ts';
import {
  getSiglip2ProviderSummary,
  warmupSiglip2VisionInWorker,
  embedSiglip2ThumbnailsInWorker,
} from './siglip2Client.ts';
import {
  startTrackedTask,
  updateTrackedTask,
  finishTrackedTask,
  recordTaskError,
} from './statusTracker.ts';
import { lText } from './i18n.ts';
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
const SKIPPED_RETRY_BACKOFF_MS = 6 * 60 * 60 * 1000;
const MAX_SKIPPED_ENTRIES = 5000;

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

// Tracks missing-thumbnail / undecodable file IDs with a 6h backoff so periodic cycles never spin up GPU workers endlessly
const skippedFileRetryUntil = new Map<string, number>();
// Tracks per-model "all unembedded images are currently backed off" timestamp to avoid repeated SQLite scans
const allSkippedBackoffUntil = new Map<string, number>();

function makeSkippedKey(modelVersion: string, fileId: number): string {
  return `${modelVersion}:${fileId}`;
}

function pruneSkippedBackoffMap(nowMs: number): void {
  if (skippedFileRetryUntil.size < MAX_SKIPPED_ENTRIES) return;
  for (const [k, untilMs] of skippedFileRetryUntil.entries()) {
    if (untilMs <= nowMs) {
      skippedFileRetryUntil.delete(k);
    }
  }
  while (skippedFileRetryUntil.size >= MAX_SKIPPED_ENTRIES) {
    const oldestKey = skippedFileRetryUntil.keys().next().value;
    if (oldestKey === undefined) break;
    skippedFileRetryUntil.delete(oldestKey);
  }
}

function isFileSkippedInBackoff(modelVersion: string, fileId: number, nowMs: number): boolean {
  const key = makeSkippedKey(modelVersion, fileId);
  const untilMs = skippedFileRetryUntil.get(key);
  if (untilMs === undefined) return false;
  if (untilMs <= nowMs) {
    skippedFileRetryUntil.delete(key);
    return false;
  }
  return true;
}

function markFileSkipped(modelVersion: string, fileId: number, nowMs = Date.now()): void {
  pruneSkippedBackoffMap(nowMs);
  skippedFileRetryUntil.set(makeSkippedKey(modelVersion, fileId), nowMs + SKIPPED_RETRY_BACKOFF_MS);
}

export function clearSkippedAutoEmbedIds(fileId?: number): void {
  allSkippedBackoffUntil.clear();
  if (fileId === undefined) {
    skippedFileRetryUntil.clear();
    return;
  }
  const suffix = `:${fileId}`;
  for (const key of skippedFileRetryUntil.keys()) {
    if (key.endsWith(suffix)) {
      skippedFileRetryUntil.delete(key);
    }
  }
}

export function getSkippedAutoEmbedCount(modelVersion?: string): number {
  const nowMs = Date.now();
  const targetModel = modelVersion || getActiveEmbeddingModelId();
  const prefix = `${targetModel}:`;
  let count = 0;
  for (const [key, untilMs] of skippedFileRetryUntil.entries()) {
    if (untilMs <= nowMs) {
      skippedFileRetryUntil.delete(key);
      continue;
    }
    if (key.startsWith(prefix)) count++;
  }
  return count;
}

export function isAiBatchJobRunning(): boolean {
  return isBatchRunning;
}

export function setManualBatchRunningFlag(running: boolean): void {
  isBatchRunning = running;
}

export function getEmbeddingCounts(modelVersion?: string): {
  totalImages: number;
  embeddedCount: number;
  unembeddedCount: number;
  unembeddedTaggedCount: number;
} {
  const targetModel = modelVersion || getActiveEmbeddingModelId();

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
    .get(targetModel) as { cnt: number };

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
    .get(targetModel) as { cnt: number };

  const totalImages = totalRow?.cnt ?? 0;
  const embeddedCount = embeddedRow?.cnt ?? 0;
  const unembeddedCount = Math.max(0, totalImages - embeddedCount);
  const unembeddedTaggedCount = unembeddedTaggedRow?.cnt ?? 0;
  return { totalImages, embeddedCount, unembeddedCount, unembeddedTaggedCount };
}

function getProviderSummaryForModel(modelVersion: string): {
  provider: string;
  providerKey: 'cuda' | 'dml' | 'cpu' | 'uninitialized';
  isGpu: boolean;
  modelLoaded: boolean;
  modelFileReady: boolean;
} {
  if (modelVersion === SIGLIP2_MODEL_VERSION) {
    const s = getSiglip2ProviderSummary();
    return {
      provider: s.provider,
      providerKey: s.modelLoaded ? (s.isGpu ? 'dml' : 'cpu') : 'uninitialized',
      isGpu: s.isGpu,
      modelLoaded: s.modelLoaded,
      modelFileReady: isEmbeddingModelFilesReady(modelVersion),
    };
  }
  return getClipProviderSummary();
}

export function buildAiStatusPayload() {
  const activeModelId = getActiveEmbeddingModelId();
  const spec = getModelSpec(activeModelId);
  const providerInfo = getProviderSummaryForModel(spec.id);
  const { totalImages, embeddedCount, unembeddedCount, unembeddedTaggedCount } =
    getEmbeddingCounts(spec.id);
  const progressPercent =
    totalImages > 0 ? +((embeddedCount / totalImages) * 100).toFixed(1) : 100;
  const autoConfig: AiAutoConfig = getAiAutoConfig();

  return {
    ok: true,
    modelVersion: spec.id,
    embeddingDim: spec.dim,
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

function hasEligibleUnembeddedCandidate(modelVersion: string): boolean {
  const nowMs = Date.now();
  const cachedAllSkippedUntil = allSkippedBackoffUntil.get(modelVersion);
  if (cachedAllSkippedUntil !== undefined) {
    if (cachedAllSkippedUntil > nowMs) {
      return false;
    }
    allSkippedBackoffUntil.delete(modelVersion);
  }

  const pageSize = 500;
  let cursorId: number | null = null;
  let earliestBackoffUntil = Number.POSITIVE_INFINITY;
  let seenAny = false;

  const firstPageStmt = db.prepare(
    `SELECT f.id
     FROM files f
     LEFT JOIN file_embeddings fe ON fe.file_id = f.id AND fe.model_version = ?
     WHERE f.is_deleted = 0
       AND f.media_type = 'image'
       AND fe.file_id IS NULL
     ORDER BY f.id DESC
     LIMIT ?`
  );
  const nextPageStmt = db.prepare(
    `SELECT f.id
     FROM files f
     LEFT JOIN file_embeddings fe ON fe.file_id = f.id AND fe.model_version = ?
     WHERE f.is_deleted = 0
       AND f.media_type = 'image'
       AND fe.file_id IS NULL
       AND f.id < ?
     ORDER BY f.id DESC
     LIMIT ?`
  );

  while (true) {
    const rows = (
      cursorId === null
        ? firstPageStmt.all(modelVersion, pageSize)
        : nextPageStmt.all(modelVersion, cursorId, pageSize)
    ) as Array<{ id: number }>;

    if (rows.length === 0) break;
    seenAny = true;

    for (const row of rows) {
      if (!isFileSkippedInBackoff(modelVersion, row.id, nowMs)) {
        return true;
      }
      const untilMs = skippedFileRetryUntil.get(makeSkippedKey(modelVersion, row.id));
      if (untilMs !== undefined && untilMs < earliestBackoffUntil) {
        earliestBackoffUntil = untilMs;
      }
    }

    if (rows.length < pageSize) break;
    cursorId = rows[rows.length - 1].id;
  }

  if (seenAny && Number.isFinite(earliestBackoffUntil) && earliestBackoffUntil > nowMs) {
    allSkippedBackoffUntil.set(modelVersion, earliestBackoffUntil);
  }
  return false;
}

async function runContinuousEmbedJob(options: {
  chunkSize: number;
  mode: AiJobMode;
  chunkDelayMs: number;
  maxProcessed: number | null;
  triggerReason: AiTriggerReason;
  modelVersion: string;
}): Promise<void> {
  const { chunkSize, mode, chunkDelayMs, maxProcessed, triggerReason, modelVersion } = options;
  const spec = getModelSpec(modelVersion);
  const isSiglip = spec.id === SIGLIP2_MODEL_VERSION;
  const engineLabel = isSiglip ? 'SigLIP 2' : 'CLIP';
  const taskId = 'ai-embed-job';

  let sessionReady = false;
  let activeProviderLabel = '';
  let taskStarted = false;

  try {
    const initialCounts = getEmbeddingCounts(spec.id);
    if (initialCounts.unembeddedCount === 0) {
      return;
    }

    const modeBadgeJa = mode === 'auto' ? ' [自動・省負荷]' : '';
    const modeBadgeEn = mode === 'auto' ? ' [Auto / Low-load]' : '';

    // Phase 1: Prioritize tagged images so tag visual prototypes become accurate immediately
    // Phase 2: Process remaining untagged unembedded images
    for (const taggedOnlyPass of [true, false]) {
      let cursorId: number | null = null;
      const taggedClause = taggedOnlyPass
        ? ' AND EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id)'
        : '';

      while (!stopJobRequested) {
        if (mode === 'auto' && isScanActiveCheck()) {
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
            ? db.prepare(sql).all(spec.id, cursorId, effectiveLimit)
            : db.prepare(sql).all(spec.id, effectiveLimit)
        ) as CandidateFileRow[];

        if (candidates.length === 0) {
          break;
        }

        const nowMs = Date.now();
        const validItems: Array<{ fileId: number; thumbAbsPath: string }> = [];
        for (const row of candidates) {
          if (mode === 'auto' && isFileSkippedInBackoff(spec.id, row.id, nowMs)) {
            continue;
          }
          const thumbAbsPath = resolveSsdThumbnailAbsPath(row);
          if (thumbAbsPath) {
            validItems.push({ fileId: row.id, thumbAbsPath });
          } else {
            markFileSkipped(spec.id, row.id, nowMs);
          }
        }

        cursorId = candidates[candidates.length - 1].id;

        if (validItems.length === 0) {
          // Do not spin up ONNX/DirectML workers when every candidate is missing or backed off
          continue;
        }

        // Lazy initialization: only load ONNX worker + RAM vector index once at least 1 valid item exists
        if (!sessionReady) {
          if (isSiglip) {
            const warmed = await warmupSiglip2VisionInWorker();
            activeProviderLabel = warmed.provider;
          } else {
            const clipState = await ensureClipSession();
            activeProviderLabel = clipState.providerLabel;
          }
          ensureVectorIndexLoaded(spec.id, spec.dim);
          sessionReady = true;

          const startCounts = getEmbeddingCounts(spec.id);
          startTrackedTask({
            id: taskId,
            type: 'ai',
            label: lText(
              `${engineLabel} AIベクトル解析中 (${activeProviderLabel})${modeBadgeJa}`.trim(),
              `Indexing ${engineLabel} embeddings (${activeProviderLabel})${modeBadgeEn}`.trim()
            ),
            processed: startCounts.embeddedCount,
            total: startCounts.totalImages,
            detail: lText(
              `${startCounts.embeddedCount} / ${startCounts.totalImages} 件`,
              `${startCounts.embeddedCount} / ${startCounts.totalImages} items`
            ),
          });
          taskStarted = true;
        }

        const chunkStart = performance.now();
        const computed = isSiglip
          ? await embedSiglip2ThumbnailsInWorker(validItems)
          : await computeClipEmbeddingsForThumbnails(validItems);

        const computedIdSet = new Set<number>(computed.map((item) => item.fileId));
        for (const item of validItems) {
          if (!computedIdSet.has(item.fileId)) {
            markFileSkipped(spec.id, item.fileId);
          }
        }

        if (computed.length > 0) {
          upsertFileEmbeddingsBatch(
            computed.map((item) => ({
              fileId: item.fileId,
              embedding: item.embedding,
              modelVersion: spec.id,
            }))
          );
          upsertVectorsInMemoryIndex(computed, spec.id);
          jobProcessedInRun += computed.length;
          const chunkSec = Math.max(0.05, (performance.now() - chunkStart) / 1000);
          const instantSpeed = computed.length / chunkSec;
          jobSpeedImgPerSec =
            jobSpeedImgPerSec === null
              ? Math.round(instantSpeed)
              : Math.round(jobSpeedImgPerSec * 0.6 + instantSpeed * 0.4);
        }

        const latestCounts = getEmbeddingCounts(spec.id);
        const latestProvider = getProviderSummaryForModel(spec.id);
        updateTrackedTask(taskId, {
          label: lText(
            `${engineLabel} AIベクトル解析中 (${latestProvider.provider})${modeBadgeJa}${taggedOnlyPass ? ' [タグ付優先]' : ''}`,
            `Indexing ${engineLabel} embeddings (${latestProvider.provider})${modeBadgeEn}${taggedOnlyPass ? ' [Tagged first]' : ''}`
          ),
          processed: latestCounts.embeddedCount,
          total: latestCounts.totalImages,
          detail: lText(
            `${latestCounts.embeddedCount} / ${latestCounts.totalImages} 件`,
            `${latestCounts.embeddedCount} / ${latestCounts.totalImages} items`
          ),
        });

        await new Promise((resolve) => setTimeout(resolve, chunkDelayMs));
      }

      if (stopJobRequested) break;
      if (mode === 'auto' && isScanActiveCheck()) break;
      if (maxProcessed !== null && jobProcessedInRun >= maxProcessed) break;
    }

    if (mode === 'auto' && jobProcessedInRun > 0) {
      console.log(
        `[AI Auto] Cycle complete (model=${engineLabel}, reason=${triggerReason}, processed=${jobProcessedInRun}, speed=${jobSpeedImgPerSec ?? '-'} img/s)`
      );
    }
    if (jobProcessedInRun > 0) {
      void notifyAllTaskerAiJobComplete({
        engine: engineLabel,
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
    if (taskStarted) {
      finishTrackedTask(taskId);
    }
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
  modelVersion?: string;
}): { started: boolean; alreadyRunning: boolean } {
  if (isBatchRunning) {
    if (options.mode === 'manual' && isStoppingJob) {
      stopJobRequested = false;
      isStoppingJob = false;
    }
    return { started: false, alreadyRunning: true };
  }

  const targetModel = options.modelVersion || getActiveEmbeddingModelId();
  if (!isEmbeddingModelFilesReady(targetModel)) {
    return { started: false, alreadyRunning: false };
  }

  if (options.mode === 'manual') {
    clearSkippedAutoEmbedIds();
  }

  const config = getAiAutoConfig();
  const counts = getEmbeddingCounts(targetModel);
  if (counts.unembeddedCount === 0) {
    return { started: false, alreadyRunning: false };
  }

  if (options.mode === 'auto' && !hasEligibleUnembeddedCandidate(targetModel)) {
    return { started: false, alreadyRunning: false };
  }

  const isAuto = options.mode === 'auto';
  const defaultChunk = targetModel === SIGLIP2_MODEL_VERSION ? 40 : isAuto ? 48 : 100;
  const chunkSize = options.chunkSize
    ? Math.max(16, Math.min(250, Math.floor(options.chunkSize)))
    : defaultChunk;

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
    modelVersion: targetModel,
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
  if (isEventTrigger) {
    allSkippedBackoffUntil.clear();
  }
  if (isEventTrigger && !config.triggerOnIngest) return;
  if (reason === 'periodic' && !config.periodicEnabled) return;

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

    const activeModelId = getActiveEmbeddingModelId();
    if (!isEmbeddingModelFilesReady(activeModelId)) return;

    const counts = getEmbeddingCounts(activeModelId);
    if (counts.unembeddedCount === 0) return;

    startContinuousEmbedJob({
      mode: 'auto',
      triggerReason: activeReason,
      modelVersion: activeModelId,
    });
  }, delayMs);
  if (typeof debounceTimer.unref === 'function') {
    debounceTimer.unref();
  }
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

export function stopAiAutoScheduler(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (periodicTimer) {
    clearInterval(periodicTimer);
    periodicTimer = null;
  }
  if (startupTimer) {
    clearTimeout(startupTimer);
    startupTimer = null;
  }
  pendingReason = null;
  stopContinuousEmbedJob(false);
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
    const activeModelId = getActiveEmbeddingModelId();
    startupTimer = setTimeout(() => {
      startupTimer = null;
      scheduleAutoAiIndexing('startup', 2000);
    }, STARTUP_DELAY_MS);
    if (typeof startupTimer.unref === 'function') {
      startupTimer.unref();
    }
    console.log(
      `[AI Auto] Enabled (model=${activeModelId}, startup check in ${Math.round(STARTUP_DELAY_MS / 1000)}s, interval=${config.intervalMinutes}m, delay=${config.chunkDelayMs}ms, cap=${config.maxImagesPerAutoCycle}/cycle)`
    );
  }
}
