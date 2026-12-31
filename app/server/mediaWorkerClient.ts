import { Worker } from 'node:worker_threads';
import { getMediaWorkerIdleMs, resolveWorkerEntry } from './workerPaths.ts';

interface PendingMediaRequest {
  resolve: (result: { width: number; height: number }) => void;
  reject: (err: Error) => void;
  timeoutTimer: NodeJS.Timeout | null;
}

interface ActiveMediaWorker {
  worker: Worker;
  pending: Map<number, PendingMediaRequest>;
}

const DEFAULT_MEDIA_TIMEOUT_MS = 60_000;
const DEFAULT_HEIC_TIMEOUT_MS = 120_000;

let activeWorker: ActiveMediaWorker | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let terminatingPromise: Promise<void> | null = null;
let activeShutdownCount = 0;
let nextRequestId = 1;

function getMediaRequestTimeoutMs(isHeic: boolean): number {
  const raw = process.env.ARCHIVOLT_MEDIA_WORKER_TIMEOUT_MS;
  if (raw && raw.trim() !== '') {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.max(50, Math.floor(parsed));
    }
  }
  return isHeic ? DEFAULT_HEIC_TIMEOUT_MS : DEFAULT_MEDIA_TIMEOUT_MS;
}

function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function rejectPendingMap(pending: Map<number, PendingMediaRequest>, err: Error): void {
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
  const idleMs = getMediaWorkerIdleMs();
  if (idleMs <= 0 || !activeWorker) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (activeWorker && activeWorker.pending.size === 0) {
      void terminateMediaWorker('idle');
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

function recycleHungWorker(target: ActiveMediaWorker, err: Error): void {
  if (activeWorker === target) {
    clearIdleTimer();
    activeWorker = null;
  }
  rejectPendingMap(target.pending, err);
  try {
    void target.worker.terminate().catch(() => {});
  } catch {
    // ignore terminate errors
  }
}

export async function terminateMediaWorker(reason = 'shutdown'): Promise<void> {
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

        rejectPendingMap(myPending, new Error(`Media worker terminated (${reason})`));

        if (reason === 'idle') {
          console.log('[MediaWorker] Unloaded idle media worker');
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

function ensureMediaWorker(): ActiveMediaWorker {
  if (activeWorker) return activeWorker;

  const { url: workerUrl, execArgv } = resolveWorkerEntry('mediaWorker', import.meta.url);
  const w = new Worker(workerUrl, {
    execArgv,
  });
  const myPending = new Map<number, PendingMediaRequest>();
  const instance: ActiveMediaWorker = { worker: w, pending: myPending };

  w.on('message', (msg: Record<string, unknown>) => {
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
      pending.resolve({
        width: Number(msg.width || 800),
        height: Number(msg.height || 600),
      });
    } else {
      pending.reject(new Error(String(msg.error || 'Media worker error')));
    }
  });

  const handleWorkerFatal = (err: Error) => {
    if (activeWorker === instance) {
      clearIdleTimer();
      activeWorker = null;
    }
    rejectPendingMap(myPending, err);
  };

  w.on('error', (err) => {
    console.warn('[MediaWorker] Worker error:', err);
    handleWorkerFatal(err instanceof Error ? err : new Error(String(err)));
  });

  w.on('exit', (code) => {
    if (activeWorker === instance) {
      clearIdleTimer();
      activeWorker = null;
    }
    if (myPending.size > 0) {
      rejectPendingMap(myPending, new Error(`Media worker exited unexpectedly with code ${code}`));
    }
  });

  activeWorker = instance;
  updateRefState();
  return instance;
}

async function sendMediaRequest(
  payload: Record<string, unknown>,
  timeoutMs: number
): Promise<{ width: number; height: number }> {
  while (terminatingPromise) {
    if (activeShutdownCount > 0) {
      throw new Error('Media worker is shutting down');
    }
    await terminatingPromise;
  }
  if (activeShutdownCount > 0) {
    throw new Error('Media worker is shutting down');
  }

  return new Promise((resolve, reject) => {
    const instance = ensureMediaWorker();
    const requestId = nextRequestId++;

    const entry: PendingMediaRequest = {
      resolve,
      reject,
      timeoutTimer: null,
    };

    entry.timeoutTimer = setTimeout(() => {
      if (!instance.pending.has(requestId)) return;
      instance.pending.delete(requestId);
      entry.timeoutTimer = null;
      const timeoutErr = new Error(`Media worker request timed out after ${timeoutMs}ms`);
      reject(timeoutErr);
      recycleHungWorker(instance, timeoutErr);
    }, timeoutMs);
    if (typeof entry.timeoutTimer.unref === 'function') {
      entry.timeoutTimer.unref();
    }

    instance.pending.set(requestId, entry);
    updateRefState();

    try {
      instance.worker.postMessage({
        ...payload,
        requestId,
      });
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

export function processStandardImageInWorker(
  filePath: string,
  thumbAbsPath: string
): Promise<{ width: number; height: number }> {
  return sendMediaRequest(
    {
      type: 'process_standard_image',
      filePath,
      thumbAbsPath,
    },
    getMediaRequestTimeoutMs(false)
  );
}

export function processHeicFallbackInWorker(
  filePath: string,
  thumbAbsPath: string,
  previewAbsPath: string | null
): Promise<{ width: number; height: number }> {
  return sendMediaRequest(
    {
      type: 'process_heic_fallback',
      filePath,
      thumbAbsPath,
      previewAbsPath,
    },
    getMediaRequestTimeoutMs(true)
  );
}
