import { Worker } from 'node:worker_threads';
import { getMediaWorkerIdleMs, resolveWorkerEntry } from './workerPaths.ts';

interface PendingMediaRequest {
  resolve: (result: { width: number; height: number }) => void;
  reject: (err: Error) => void;
}

let workerInstance: Worker | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let terminatingPromise: Promise<void> | null = null;
let nextRequestId = 1;
const pendingRequests = new Map<number, PendingMediaRequest>();

function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleUnload(): void {
  clearIdleTimer();
  const idleMs = getMediaWorkerIdleMs();
  if (idleMs <= 0 || !workerInstance) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (pendingRequests.size === 0 && workerInstance) {
      void terminateMediaWorker('idle');
    }
  }, idleMs);
  if (typeof idleTimer.unref === 'function') {
    idleTimer.unref();
  }
}

function updateRefState(): void {
  if (!workerInstance) {
    clearIdleTimer();
    return;
  }
  if (pendingRequests.size > 0) {
    clearIdleTimer();
    workerInstance.ref();
  } else {
    workerInstance.unref();
    scheduleIdleUnload();
  }
}

export async function terminateMediaWorker(reason = 'shutdown'): Promise<void> {
  clearIdleTimer();
  if (terminatingPromise) {
    await terminatingPromise;
    return;
  }
  if (reason === 'idle' && pendingRequests.size > 0) {
    return;
  }
  const w = workerInstance;
  if (!w) return;

  workerInstance = null;
  terminatingPromise = (async () => {
    try {
      await w.terminate();
    } catch {
      // ignore terminate errors
    }
    if (reason === 'idle') {
      console.log('[MediaWorker] Unloaded idle media worker');
    }
  })().finally(() => {
    terminatingPromise = null;
  });

  await terminatingPromise;
}

function ensureMediaWorker(): Worker {
  if (workerInstance) return workerInstance;

  const { url: workerUrl, execArgv } = resolveWorkerEntry('mediaWorker', import.meta.url);
  const w = new Worker(workerUrl, {
    execArgv,
  });

  w.on('message', (msg: Record<string, unknown>) => {
    if (msg.type !== 'response') return;
    const requestId = Number(msg.requestId);
    const pending = pendingRequests.get(requestId);
    if (!pending) return;

    pendingRequests.delete(requestId);
    updateRefState();

    if (msg.ok) {
      pending.resolve({
        width: Number(msg.width || 800),
        height: Number(msg.height || 600),
      });
    } else {
      pending.reject(new Error(String(msg.error || 'Media worker error')));
    }
  });

  const handleFatal = (err: Error) => {
    if (workerInstance === w) {
      clearIdleTimer();
      workerInstance = null;
    }
    for (const [, pending] of pendingRequests.entries()) {
      pending.reject(err);
    }
    pendingRequests.clear();
  };

  w.on('error', (err) => {
    console.warn('[MediaWorker] Worker error:', err);
    handleFatal(err instanceof Error ? err : new Error(String(err)));
  });

  w.on('exit', (code) => {
    if (workerInstance === w) {
      workerInstance = null;
    }
    if (pendingRequests.size > 0) {
      handleFatal(new Error(`Media worker exited unexpectedly with code ${code}`));
    }
  });

  workerInstance = w;
  updateRefState();
  return w;
}

async function sendMediaRequest(
  payload: Record<string, unknown>
): Promise<{ width: number; height: number }> {
  if (terminatingPromise) {
    await terminatingPromise;
  }
  return new Promise((resolve, reject) => {
    const w = ensureMediaWorker();
    const requestId = nextRequestId++;
    pendingRequests.set(requestId, { resolve, reject });
    updateRefState();
    w.postMessage({
      ...payload,
      requestId,
    });
  });
}

export function processStandardImageInWorker(
  filePath: string,
  thumbAbsPath: string
): Promise<{ width: number; height: number }> {
  return sendMediaRequest({
    type: 'process_standard_image',
    filePath,
    thumbAbsPath,
  });
}

export function processHeicFallbackInWorker(
  filePath: string,
  thumbAbsPath: string,
  previewAbsPath: string | null
): Promise<{ width: number; height: number }> {
  return sendMediaRequest({
    type: 'process_heic_fallback',
    filePath,
    thumbAbsPath,
    previewAbsPath,
  });
}
