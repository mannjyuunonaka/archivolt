import { Worker } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import { MODELS_DIR } from './paths.ts';
import type { WdPredictedTag } from './wdTaggerWorker.ts';
import { getAiWorkerIdleMs, resolveWorkerEntry } from './workerPaths.ts';

export const WD_TAGGER_MODEL_VERSION = 'SmilingWolf/wd-eva02-large-tagger-v3';
const WD_MODEL_SUBDIR = 'wd-eva02-large-tagger-v3';
const MIN_WD_ONNX_BYTES = 200 * 1024 * 1024; // ~1.17GB for EVA02-Large
const DEFAULT_WD_TAGGER_TIMEOUT_MS = 180_000;

interface PendingRequest {
  resolve: (payload: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timeoutTimer: NodeJS.Timeout | null;
}

interface ActiveWdTaggerWorker {
  worker: Worker;
  pending: Map<number, PendingRequest>;
}

let activeWorker: ActiveWdTaggerWorker | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let terminatingPromise: Promise<void> | null = null;
let activeShutdownCount = 0;
let nextRequestId = 1;

let cachedProvider: {
  provider: string;
  providerKey: 'cuda' | 'dml' | 'cpu' | 'uninitialized';
  isGpu: boolean;
  modelLoaded: boolean;
} = {
  provider: 'Uninitialized (DirectML standby)',
  providerKey: 'uninitialized',
  isGpu: false,
  modelLoaded: false,
};

function getWdTaggerRequestTimeoutMs(): number {
  const raw = process.env.ARCHIVOLT_WD_TAGGER_WORKER_TIMEOUT_MS;
  if (raw && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.max(50, Math.floor(parsed));
    }
  }
  return DEFAULT_WD_TAGGER_TIMEOUT_MS;
}

export function isWdTaggerModelReady(): boolean {
  try {
    const modelAbs = path.join(MODELS_DIR, WD_MODEL_SUBDIR, 'model.onnx');
    const csvAbs = path.join(MODELS_DIR, WD_MODEL_SUBDIR, 'selected_tags.csv');
    return (
      fs.existsSync(modelAbs) &&
      fs.existsSync(csvAbs) &&
      fs.statSync(modelAbs).size >= MIN_WD_ONNX_BYTES &&
      fs.statSync(csvAbs).size > 10_000
    );
  } catch {
    return false;
  }
}

export function getWdTaggerProviderSummary() {
  return {
    modelVersion: WD_TAGGER_MODEL_VERSION,
    modelReady: isWdTaggerModelReady(),
    ...cachedProvider,
  };
}

function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function rejectPendingMap(pending: Map<number, PendingRequest>, err: Error): void {
  if (pending.size === 0) return;
  const entries = Array.from(pending.values());
  pending.clear();
  for (const entry of entries) {
    if (entry.timeoutTimer) {
      clearTimeout(entry.timeoutTimer);
      entry.timeoutTimer = null;
    }
    entry.reject(err);
  }
}

function scheduleIdleUnload(): void {
  clearIdleTimer();
  const idleMs = getAiWorkerIdleMs();
  if (idleMs <= 0 || !activeWorker) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (activeWorker && activeWorker.pending.size === 0) {
      void terminateWdTaggerWorker('idle');
    }
  }, idleMs);
  if (typeof idleTimer.unref === 'function') {
    idleTimer.unref();
  }
}

function updateRefState(): void {
  if (!activeWorker) {
    clearIdleTimer();
    return;
  }
  if (activeWorker.pending.size > 0) {
    clearIdleTimer();
    activeWorker.worker.ref();
  } else {
    activeWorker.worker.unref();
    scheduleIdleUnload();
  }
}

function recycleHungWorker(target: ActiveWdTaggerWorker, err: Error): void {
  if (activeWorker === target) {
    clearIdleTimer();
    activeWorker = null;
    cachedProvider.modelLoaded = false;
  }
  rejectPendingMap(target.pending, err);
  try {
    void target.worker.terminate().catch(() => {});
  } catch {
    // ignore terminate errors
  }
}

export async function terminateWdTaggerWorker(reason = 'shutdown'): Promise<void> {
  const isShutdown = reason === 'shutdown';
  if (isShutdown) {
    activeShutdownCount++;
  }
  clearIdleTimer();

  try {
    while (true) {
      if (terminatingPromise) {
        await terminatingPromise;
        continue;
      }
      const current = activeWorker;
      if (!current) return;
      if (!isShutdown && current.pending.size > 0) {
        return;
      }

      activeWorker = null;
      cachedProvider.modelLoaded = false;
      const { worker: w, pending: myPending } = current;

      terminatingPromise = (async () => {
        const shutdownReqId = nextRequestId++;
        await new Promise<void>((resolve) => {
          let settled = false;
          const done = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timeout);
            w.off('message', onMsg);
            w.off('exit', done);
            resolve();
          };
          const onMsg = (msg: Record<string, unknown>) => {
            if (msg.type === 'response' && Number(msg.requestId) === shutdownReqId) {
              done();
            }
          };
          const timeout = setTimeout(done, 2000);
          if (typeof timeout.unref === 'function') {
            timeout.unref();
          }
          w.on('message', onMsg);
          w.once('exit', done);
          try {
            w.postMessage({ type: 'shutdown', requestId: shutdownReqId });
          } catch {
            done();
          }
        });

        try {
          await w.terminate();
        } catch {
          // ignore terminate errors
        }

        rejectPendingMap(myPending, new Error(`WD Tagger worker terminated (${reason})`));

        if (reason === 'idle') {
          console.log('[WD-Tagger Client] Unloaded idle WD-EVA02 worker to release DirectML/ONNX memory');
        }
      })().finally(() => {
        terminatingPromise = null;
      });

      await terminatingPromise;
    }
  } finally {
    if (isShutdown) {
      activeShutdownCount = Math.max(0, activeShutdownCount - 1);
    }
  }
}

function ensureWdTaggerWorker(): ActiveWdTaggerWorker {
  if (activeWorker) return activeWorker;

  const { url: workerUrl, execArgv } = resolveWorkerEntry('wdTaggerWorker', import.meta.url);
  const w = new Worker(workerUrl, {
    execArgv,
    workerData: { modelsDir: MODELS_DIR },
  });
  const myPending = new Map<number, PendingRequest>();
  const instance: ActiveWdTaggerWorker = { worker: w, pending: myPending };

  w.on('message', (msg: Record<string, unknown>) => {
    if (msg.type === 'provider_state') {
      if (activeWorker === instance) {
        cachedProvider = {
          provider: String(msg.provider || 'GPU / CPU [Worker]'),
          providerKey: (msg.providerKey as 'cuda' | 'dml' | 'cpu') || 'dml',
          isGpu: Boolean(msg.isGpu),
          modelLoaded: Boolean(msg.modelLoaded),
        };
      }
      return;
    }

    if (msg.type !== 'response') return;
    const requestId = Number(msg.requestId);
    const pending = myPending.get(requestId);
    if (!pending) return;

    myPending.delete(requestId);
    if (pending.timeoutTimer) {
      clearTimeout(pending.timeoutTimer);
      pending.timeoutTimer = null;
    }
    if (activeWorker === instance) {
      updateRefState();
    }

    if (msg.ok) {
      pending.resolve(msg);
    } else {
      pending.reject(new Error(String(msg.error || 'WD Tagger worker error')));
    }
  });

  const handleFatal = (err: Error) => {
    if (activeWorker === instance) {
      clearIdleTimer();
      activeWorker = null;
      cachedProvider.modelLoaded = false;
    }
    rejectPendingMap(myPending, err);
  };

  w.on('error', (err) => {
    console.warn('[WD-Tagger Client] Worker error:', err);
    handleFatal(err instanceof Error ? err : new Error(String(err)));
  });

  w.on('exit', (code) => {
    if (activeWorker === instance) {
      clearIdleTimer();
      activeWorker = null;
      cachedProvider.modelLoaded = false;
    }
    if (myPending.size > 0) {
      rejectPendingMap(myPending, new Error(`WD Tagger worker exited unexpectedly with code ${code}`));
    }
  });

  activeWorker = instance;
  updateRefState();
  return instance;
}

async function sendWdTaggerRequest(
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  while (terminatingPromise) {
    if (activeShutdownCount > 0) {
      throw new Error('WD Tagger worker is shutting down');
    }
    await terminatingPromise;
  }
  if (activeShutdownCount > 0) {
    throw new Error('WD Tagger worker is shutting down');
  }

  const timeoutMs = getWdTaggerRequestTimeoutMs();

  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const instance = ensureWdTaggerWorker();
    const requestId = nextRequestId++;
    const entry: PendingRequest = {
      resolve,
      reject,
      timeoutTimer: null,
    };

    entry.timeoutTimer = setTimeout(() => {
      if (!instance.pending.has(requestId)) return;
      instance.pending.delete(requestId);
      entry.timeoutTimer = null;
      const timeoutErr = new Error(`WD Tagger worker request timed out after ${timeoutMs}ms`);
      reject(timeoutErr);
      recycleHungWorker(instance, timeoutErr);
    }, timeoutMs);
    if (typeof entry.timeoutTimer.unref === 'function') {
      entry.timeoutTimer.unref();
    }

    instance.pending.set(requestId, entry);
    updateRefState();

    try {
      instance.worker.postMessage({ ...payload, requestId });
    } catch (err) {
      instance.pending.delete(requestId);
      if (entry.timeoutTimer) {
        clearTimeout(entry.timeoutTimer);
        entry.timeoutTimer = null;
      }
      updateRefState();
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

export async function warmupWdTaggerInWorker(): Promise<{
  provider: string;
  isGpu: boolean;
}> {
  const res = await sendWdTaggerRequest({ type: 'warmup' });
  return {
    provider: String(res.provider || cachedProvider.provider),
    isGpu: Boolean(res.isGpu),
  };
}

export async function predictWdTagsInWorker(
  items: Array<{ fileId: number; thumbAbsPath: string }>,
  options?: {
    generalThreshold?: number;
    characterThreshold?: number;
    maxTags?: number;
  }
): Promise<Array<{ fileId: number; tags: WdPredictedTag[] }>> {
  if (items.length === 0) return [];
  const res = await sendWdTaggerRequest({
    type: 'predict_batch',
    items,
    generalThreshold: options?.generalThreshold ?? 0.35,
    characterThreshold: options?.characterThreshold ?? 0.7,
    maxTags: options?.maxTags ?? 32,
  });

  return (res.predictions as Array<{ fileId: number; tags: WdPredictedTag[] }>) || [];
}
