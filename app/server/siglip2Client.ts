import { Worker } from 'node:worker_threads';
import { MODELS_DIR } from './paths.ts';
import { SIGLIP2_EMBEDDING_DIM } from './aiModels.ts';
import { getAiWorkerIdleMs, resolveWorkerEntry } from './workerPaths.ts';

interface PendingReq {
  resolve: (msg: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timeoutTimer: NodeJS.Timeout | null;
}

interface ActiveSiglip2Worker {
  worker: Worker;
  pending: Map<number, PendingReq>;
}

const DEFAULT_SIGLIP2_TIMEOUT_MS = 180_000;

let activeWorker: ActiveSiglip2Worker | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let terminatingPromise: Promise<void> | null = null;
let activeShutdownCount = 0;
let nextRequestId = 1;

let cachedProvider = {
  provider: 'Uninitialized (DirectML standby)',
  isGpu: false,
  modelLoaded: false,
};

function getSiglip2RequestTimeoutMs(): number {
  const raw = process.env.ARCHIVOLT_SIGLIP2_WORKER_TIMEOUT_MS;
  if (raw && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.max(50, Math.floor(parsed));
    }
  }
  return DEFAULT_SIGLIP2_TIMEOUT_MS;
}

function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function rejectPendingMap(pending: Map<number, PendingReq>, err: Error): void {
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
      void terminateSiglip2Worker('idle');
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

function recycleHungWorker(target: ActiveSiglip2Worker, err: Error): void {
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

export async function terminateSiglip2Worker(reason = 'shutdown'): Promise<void> {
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

        rejectPendingMap(myPending, new Error(`SigLIP 2 worker terminated (${reason})`));

        if (reason === 'idle') {
          console.log('[SigLIP2 Client] Unloaded idle SigLIP 2 worker to release DirectML/ONNX memory');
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

function ensureSiglip2Worker(): ActiveSiglip2Worker {
  if (activeWorker) return activeWorker;

  const { url: workerUrl, execArgv } = resolveWorkerEntry('siglip2Worker', import.meta.url);
  const w = new Worker(workerUrl, {
    execArgv,
    workerData: { modelsDir: MODELS_DIR },
  });
  const myPending = new Map<number, PendingReq>();
  const instance: ActiveSiglip2Worker = { worker: w, pending: myPending };

  w.on('message', (msg: Record<string, unknown>) => {
    if (msg.type === 'provider_state') {
      if (activeWorker === instance) {
        cachedProvider = {
          provider: String(msg.provider || 'GPU (DirectML)'),
          isGpu: Boolean(msg.isGpu),
          modelLoaded: Boolean(msg.modelLoaded),
        };
      }
      return;
    }
    if (msg.type !== 'response') return;
    const reqId = Number(msg.requestId);
    const pending = myPending.get(reqId);
    if (!pending) return;

    myPending.delete(reqId);
    if (pending.timeoutTimer) {
      clearTimeout(pending.timeoutTimer);
      pending.timeoutTimer = null;
    }
    if (activeWorker === instance) {
      updateRefState();
    }

    if (msg.ok) pending.resolve(msg);
    else pending.reject(new Error(String(msg.error || 'SigLIP 2 worker error')));
  });

  const handleFatal = (err: Error) => {
    if (activeWorker === instance) {
      clearIdleTimer();
      activeWorker = null;
      cachedProvider.modelLoaded = false;
    }
    rejectPendingMap(myPending, err);
  };

  w.on('error', (err) => handleFatal(err instanceof Error ? err : new Error(String(err))));
  w.on('exit', (code) => {
    if (activeWorker === instance) {
      clearIdleTimer();
      activeWorker = null;
      cachedProvider.modelLoaded = false;
    }
    if (myPending.size > 0) {
      rejectPendingMap(myPending, new Error(`SigLIP 2 worker exited with code ${code}`));
    }
  });

  activeWorker = instance;
  updateRefState();
  return instance;
}

async function sendSiglip2Request(
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  while (terminatingPromise) {
    if (activeShutdownCount > 0) {
      throw new Error('SigLIP 2 worker is shutting down');
    }
    await terminatingPromise;
  }
  if (activeShutdownCount > 0) {
    throw new Error('SigLIP 2 worker is shutting down');
  }

  const timeoutMs = getSiglip2RequestTimeoutMs();

  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const instance = ensureSiglip2Worker();
    const requestId = nextRequestId++;
    const entry: PendingReq = {
      resolve,
      reject,
      timeoutTimer: null,
    };

    entry.timeoutTimer = setTimeout(() => {
      if (!instance.pending.has(requestId)) return;
      instance.pending.delete(requestId);
      entry.timeoutTimer = null;
      const timeoutErr = new Error(`SigLIP 2 worker request timed out after ${timeoutMs}ms`);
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

export function getSiglip2ProviderSummary() {
  return { ...cachedProvider };
}

export async function warmupSiglip2VisionInWorker(): Promise<{ provider: string; isGpu: boolean }> {
  const res = await sendSiglip2Request({ type: 'warmup_vision' });
  return {
    provider: String(res.provider || cachedProvider.provider),
    isGpu: Boolean(res.isGpu),
  };
}

export async function embedSiglip2ThumbnailsInWorker(
  items: Array<{ fileId: number; thumbAbsPath: string }>
): Promise<Array<{ fileId: number; embedding: Float32Array }>> {
  if (items.length === 0) return [];
  const res = await sendSiglip2Request({ type: 'embed_vision', items });

  const count = Number(res.count || 0);
  const fileIds = new Int32Array(res.fileIds as ArrayBuffer);
  const vectors = new Float32Array(res.vectors as ArrayBuffer);
  const out: Array<{ fileId: number; embedding: Float32Array }> = [];
  for (let i = 0; i < count; i++) {
    out.push({
      fileId: fileIds[i],
      embedding: vectors.slice(i * SIGLIP2_EMBEDDING_DIM, (i + 1) * SIGLIP2_EMBEDDING_DIM),
    });
  }
  return out;
}

export async function embedSiglip2TextInWorker(
  rawQuery: string
): Promise<{ embedding: Float32Array; provider: string }> {
  const cleaned = rawQuery.trim();
  const templates = [cleaned, `a photo of ${cleaned}`, `an illustration of ${cleaned}`];
  const res = await sendSiglip2Request({ type: 'embed_text', templates });

  return {
    embedding: new Float32Array(res.vector as ArrayBuffer),
    provider: String(res.provider || 'SigLIP 2 Multilingual'),
  };
}
