import { Worker } from 'node:worker_threads';
import { MODELS_DIR } from './paths.ts';
import { SIGLIP2_EMBEDDING_DIM } from './aiModels.ts';
import { getAiWorkerIdleMs, resolveWorkerEntry } from './workerPaths.ts';

interface PendingReq {
  resolve: (msg: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

let workerInstance: Worker | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let terminatingPromise: Promise<void> | null = null;
let nextRequestId = 1;
const pendingRequests = new Map<number, PendingReq>();

let cachedProvider = {
  provider: '未初期化 (DirectML待機)',
  isGpu: false,
  modelLoaded: false,
};

function clearIdleTimer(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleUnload(): void {
  clearIdleTimer();
  const idleMs = getAiWorkerIdleMs();
  if (idleMs <= 0 || !workerInstance) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (pendingRequests.size === 0 && workerInstance) {
      void terminateSiglip2Worker('idle');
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

export async function terminateSiglip2Worker(reason = 'shutdown'): Promise<void> {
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
  cachedProvider.modelLoaded = false;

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

    if (reason === 'idle') {
      console.log('[SigLIP2 Client] Unloaded idle SigLIP 2 worker to release DirectML/ONNX memory');
    }
  })().finally(() => {
    terminatingPromise = null;
  });

  await terminatingPromise;
}

function ensureSiglip2Worker(): Worker {
  if (workerInstance) return workerInstance;

  const { url: workerUrl, execArgv } = resolveWorkerEntry('siglip2Worker', import.meta.url);
  const w = new Worker(workerUrl, {
    execArgv,
    workerData: { modelsDir: MODELS_DIR },
  });

  w.on('message', (msg: Record<string, unknown>) => {
    if (msg.type === 'provider_state') {
      cachedProvider = {
        provider: String(msg.provider || 'GPU (DirectML)'),
        isGpu: Boolean(msg.isGpu),
        modelLoaded: Boolean(msg.modelLoaded),
      };
      return;
    }
    if (msg.type !== 'response') return;
    const reqId = Number(msg.requestId);
    const pending = pendingRequests.get(reqId);
    if (!pending) return;
    pendingRequests.delete(reqId);
    updateRefState();
    if (msg.ok) pending.resolve(msg);
    else pending.reject(new Error(String(msg.error || 'SigLIP 2 worker error')));
  });

  const handleFatal = (err: Error) => {
    if (workerInstance === w) {
      clearIdleTimer();
      workerInstance = null;
      cachedProvider.modelLoaded = false;
    }
    for (const [, p] of pendingRequests.entries()) p.reject(err);
    pendingRequests.clear();
  };

  w.on('error', (err) => handleFatal(err instanceof Error ? err : new Error(String(err))));
  w.on('exit', (code) => {
    if (workerInstance === w) {
      workerInstance = null;
      cachedProvider.modelLoaded = false;
    }
    if (pendingRequests.size > 0) {
      handleFatal(new Error(`SigLIP 2 worker exited with code ${code}`));
    }
  });

  workerInstance = w;
  updateRefState();
  return w;
}

async function sendSiglip2Request(
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (terminatingPromise) {
    await terminatingPromise;
  }
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const w = ensureSiglip2Worker();
    const requestId = nextRequestId++;
    pendingRequests.set(requestId, { resolve, reject });
    updateRefState();
    w.postMessage({ ...payload, requestId });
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
