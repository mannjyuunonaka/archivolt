import { Worker } from 'node:worker_threads';

interface PendingMediaRequest {
  resolve: (result: { width: number; height: number }) => void;
  reject: (err: Error) => void;
}

let workerInstance: Worker | null = null;
let nextRequestId = 1;
const pendingRequests = new Map<number, PendingMediaRequest>();

function updateRefState(): void {
  if (!workerInstance) return;
  if (pendingRequests.size > 0) {
    workerInstance.ref();
  } else {
    workerInstance.unref();
  }
}

function ensureMediaWorker(): Worker {
  if (workerInstance) return workerInstance;

  const workerUrl = new URL('./mediaWorker.ts', import.meta.url);
  const w = new Worker(workerUrl, {
    execArgv: process.execArgv,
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

export function processStandardImageInWorker(
  filePath: string,
  thumbAbsPath: string
): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const w = ensureMediaWorker();
    const requestId = nextRequestId++;
    pendingRequests.set(requestId, { resolve, reject });
    updateRefState();
    w.postMessage({
      type: 'process_standard_image',
      requestId,
      filePath,
      thumbAbsPath,
    });
  });
}

export function processHeicFallbackInWorker(
  filePath: string,
  thumbAbsPath: string,
  previewAbsPath: string | null
): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const w = ensureMediaWorker();
    const requestId = nextRequestId++;
    pendingRequests.set(requestId, { resolve, reject });
    updateRefState();
    w.postMessage({
      type: 'process_heic_fallback',
      requestId,
      filePath,
      thumbAbsPath,
      previewAbsPath,
    });
  });
}
