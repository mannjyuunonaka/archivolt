import { Worker } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODELS_DIR } from './paths.ts';
import { CLIP_EMBEDDING_DIM } from './db.ts';
import { getAiWorkerIdleMs, resolveWorkerEntry } from './workerPaths.ts';

export type ExecutionProviderKey = 'cuda' | 'dml' | 'cpu';

const VISION_MODEL_SUBPATH = path.join('clip-vit-base-patch32', 'vision_model.onnx');
const MIN_VISION_MODEL_BYTES = 100 * 1024 * 1024;
const DEFAULT_AI_TIMEOUT_MS = 180_000;
const DOWNLOAD_AI_TIMEOUT_MS = 10 * 60 * 1000;

interface PendingWorkerRequest {
  resolve: (payload: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  onProgress?: (doneCount: number) => void;
  timeoutTimer: NodeJS.Timeout | null;
  timeoutMs: number;
  resetTimeout: () => void;
}

interface ActiveAiWorker {
  worker: Worker;
  pending: Map<number, PendingWorkerRequest>;
}

let activeWorker: ActiveAiWorker | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let terminatingPromise: Promise<void> | null = null;
let activeShutdownCount = 0;
let nextRequestId = 1;

let cachedVisionProvider: {
  provider: string;
  providerKey: ExecutionProviderKey | 'uninitialized';
  isGpu: boolean;
  modelLoaded: boolean;
} | null = null;

function getAiRequestTimeoutMs(): number {
  const raw = process.env.ARCHIVOLT_AI_WORKER_TIMEOUT_MS;
  if (raw && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.max(50, Math.floor(parsed));
    }
  }
  return isVisionModelFileReady() ? DEFAULT_AI_TIMEOUT_MS : DOWNLOAD_AI_TIMEOUT_MS;
}

export function isVisionModelFileReady(): boolean {
  try {
    const abs = path.join(MODELS_DIR, VISION_MODEL_SUBPATH);
    return fs.existsSync(abs) && fs.statSync(abs).size >= MIN_VISION_MODEL_BYTES;
  } catch {
    return false;
  }
}

function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function rejectPendingMap(pending: Map<number, PendingWorkerRequest>, err: Error): void {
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
      void terminateAiWorker('idle');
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

function recycleHungWorker(target: ActiveAiWorker, err: Error): void {
  if (activeWorker === target) {
    clearIdleTimer();
    activeWorker = null;
    cachedVisionProvider = null;
  }
  rejectPendingMap(target.pending, err);
  try {
    void target.worker.terminate().catch(() => {});
  } catch {
    // ignore terminate errors
  }
}

export async function terminateAiWorker(reason = 'shutdown'): Promise<void> {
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
      cachedVisionProvider = null;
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
            w.postMessage({ action: 'shutdown', requestId: shutdownReqId });
          } catch {
            done();
          }
        });

        try {
          await w.terminate();
        } catch {
          // ignore terminate errors
        }

        rejectPendingMap(myPending, new Error(`AI Worker terminated (${reason})`));

        if (reason === 'idle') {
          console.log('[AI Worker Client] Unloaded idle CLIP worker to release DirectML/ONNX memory');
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

function ensureAiWorker(): ActiveAiWorker {
  if (activeWorker) return activeWorker;

  const { url: workerUrl, execArgv } = resolveWorkerEntry('aiWorker', import.meta.url);
  const w = new Worker(workerUrl, {
    execArgv,
    workerData: { modelsDir: MODELS_DIR },
  });
  const myPending = new Map<number, PendingWorkerRequest>();
  const instance: ActiveAiWorker = { worker: w, pending: myPending };

  w.on('message', (msg: Record<string, unknown>) => {
    if (msg.type === 'provider_state') {
      if (activeWorker === instance) {
        cachedVisionProvider = {
          provider: String(msg.provider || 'GPU / CPU [Worker]'),
          providerKey: (msg.providerKey as ExecutionProviderKey) || 'dml',
          isGpu: Boolean(msg.isGpu),
          modelLoaded: Boolean(msg.modelLoaded),
        };
      }
      return;
    }

    const requestId = Number(msg.requestId);
    const pending = myPending.get(requestId);
    if (!pending) return;

    if (msg.type === 'progress') {
      pending.resetTimeout();
      pending.onProgress?.(Number(msg.doneCount ?? 0));
      return;
    }

    if (msg.type === 'response') {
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
        pending.reject(new Error(String(msg.error || 'AI Worker execution failed')));
      }
    }
  });

  const handleWorkerFatal = (reason: Error) => {
    if (activeWorker === instance) {
      clearIdleTimer();
      activeWorker = null;
      cachedVisionProvider = null;
    }
    rejectPendingMap(myPending, reason);
  };

  w.on('error', (err) => {
    console.error('[AI Worker Client] Worker thread error:', err);
    handleWorkerFatal(err instanceof Error ? err : new Error(String(err)));
  });

  w.on('exit', (code) => {
    if (activeWorker === instance) {
      clearIdleTimer();
      activeWorker = null;
      cachedVisionProvider = null;
    }
    if (code !== 0) {
      console.warn(`[AI Worker Client] Worker exited with code ${code}; will respawn on next task`);
    }
    if (myPending.size > 0) {
      rejectPendingMap(myPending, new Error(`AI Worker exited (code ${code})`));
    }
  });

  w.unref();
  activeWorker = instance;
  return instance;
}

async function sendWorkerRequest(
  payload: Record<string, unknown>,
  onProgress?: (doneCount: number) => void
): Promise<Record<string, unknown>> {
  while (terminatingPromise) {
    if (activeShutdownCount > 0) {
      throw new Error('AI Worker is shutting down');
    }
    await terminatingPromise;
  }
  if (activeShutdownCount > 0) {
    throw new Error('AI Worker is shutting down');
  }

  const instance = ensureAiWorker();
  const requestId = nextRequestId++;
  const timeoutMs = getAiRequestTimeoutMs();

  return new Promise((resolve, reject) => {
    const entry: PendingWorkerRequest = {
      resolve,
      reject,
      onProgress,
      timeoutTimer: null,
      timeoutMs,
      resetTimeout: () => {
        if (entry.timeoutTimer) {
          clearTimeout(entry.timeoutTimer);
        }
        entry.timeoutTimer = setTimeout(() => {
          if (!instance.pending.has(requestId)) return;
          instance.pending.delete(requestId);
          entry.timeoutTimer = null;
          const timeoutErr = new Error(`AI Worker request timed out after ${entry.timeoutMs}ms`);
          reject(timeoutErr);
          recycleHungWorker(instance, timeoutErr);
        }, entry.timeoutMs);
        if (typeof entry.timeoutTimer.unref === 'function') {
          entry.timeoutTimer.unref();
        }
      },
    };

    entry.resetTimeout();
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

export function getWorkerVisionProviderSummary(): {
  provider: string;
  providerKey: ExecutionProviderKey | 'uninitialized';
  isGpu: boolean;
  modelLoaded: boolean;
  modelFileReady: boolean;
} {
  if (cachedVisionProvider) {
    return {
      ...cachedVisionProvider,
      modelFileReady: true,
    };
  }
  const hasDmlDll =
    process.platform === 'win32' &&
    fs.existsSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../node_modules/onnxruntime-node/bin/napi-v6/win32/x64/DirectML.dll'
      )
    );
  return {
    provider: hasDmlDll
      ? 'GPU (DirectML standby [Worker])'
      : 'Auto (GPU preferred / CPU [Worker])',
    providerKey: 'uninitialized',
    isGpu: hasDmlDll,
    modelLoaded: false,
    modelFileReady: isVisionModelFileReady(),
  };
}

export async function warmupVisionInWorker(): Promise<{
  providerLabel: string;
  providerKey: ExecutionProviderKey;
  isGpu: boolean;
}> {
  const res = await sendWorkerRequest({ action: 'warmup_vision' });
  const providerLabel = String(res.provider || 'GPU / CPU [Worker]');
  const providerKey = (res.providerKey as ExecutionProviderKey) || 'dml';
  const isGpu = Boolean(res.isGpu);
  cachedVisionProvider = {
    provider: providerLabel,
    providerKey,
    isGpu,
    modelLoaded: true,
  };
  return { providerLabel, providerKey, isGpu };
}

export async function embedThumbnailsInWorker(
  items: Array<{ fileId: number; thumbAbsPath: string }>,
  onProgress?: (doneCount: number) => void
): Promise<Array<{ fileId: number; embedding: Float32Array }>> {
  if (items.length === 0) return [];

  const res = await sendWorkerRequest({ action: 'embed_thumbnails', items }, onProgress);
  const count = Number(res.count ?? 0);
  if (count === 0) return [];

  const fileIdsBuf = res.fileIdsBuffer as ArrayBuffer;
  const vectorsBuf = res.vectorsBuffer as ArrayBuffer;
  const fileIds = new Int32Array(fileIdsBuf);
  const flatVectors = new Float32Array(vectorsBuf);

  const out: Array<{ fileId: number; embedding: Float32Array }> = new Array(count);
  for (let i = 0; i < count; i++) {
    const start = i * CLIP_EMBEDDING_DIM;
    out[i] = {
      fileId: fileIds[i],
      embedding: flatVectors.subarray(start, start + CLIP_EMBEDDING_DIM),
    };
  }
  return out;
}

export async function embedTextTemplatesInWorker(templates: string[]): Promise<{
  embedding: Float32Array;
  provider: string;
}> {
  const res = await sendWorkerRequest({ action: 'embed_text_templates', templates });
  const vectorBuffer = res.vectorBuffer as ArrayBuffer;
  return {
    embedding: new Float32Array(vectorBuffer),
    provider: String(res.provider || 'GPU / CPU [Worker]'),
  };
}
