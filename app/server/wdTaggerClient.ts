import { Worker } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import { MODELS_DIR } from './paths.ts';
import type { WdPredictedTag } from './wdTaggerWorker.ts';
import { getAiWorkerIdleMs, resolveWorkerEntry } from './workerPaths.ts';

export const WD_TAGGER_MODEL_VERSION = 'SmilingWolf/wd-eva02-large-tagger-v3';
const WD_MODEL_SUBDIR = 'wd-eva02-large-tagger-v3';
const MIN_WD_ONNX_BYTES = 200 * 1024 * 1024; // ~1.17GB for EVA02-Large

interface PendingRequest {
  resolve: (payload: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

let workerInstance: Worker | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let terminatingPromise: Promise<void> | null = null;
let nextRequestId = 1;
const pendingRequests = new Map<number, PendingRequest>();

let cachedProvider: {
  provider: string;
  providerKey: 'cuda' | 'dml' | 'cpu' | 'uninitialized';
  isGpu: boolean;
  modelLoaded: boolean;
} = {
  provider: '未初期化 (DirectML待機)',
  providerKey: 'uninitialized',
  isGpu: false,
  modelLoaded: false,
};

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

function scheduleIdleUnload(): void {
  clearIdleTimer();
  const idleMs = getAiWorkerIdleMs();
  if (idleMs <= 0 || !workerInstance) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (pendingRequests.size === 0 && workerInstance) {
      void terminateWdTaggerWorker('idle');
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

export async function terminateWdTaggerWorker(reason = 'shutdown'): Promise<void> {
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
      console.log('[WD-Tagger Client] Unloaded idle WD-EVA02 worker to release DirectML/ONNX memory');
    }
  })().finally(() => {
    terminatingPromise = null;
  });

  await terminatingPromise;
}

function ensureWdTaggerWorker(): Worker {
  if (workerInstance) return workerInstance;

  const { url: workerUrl, execArgv } = resolveWorkerEntry('wdTaggerWorker', import.meta.url);
  const w = new Worker(workerUrl, {
    execArgv,
    workerData: { modelsDir: MODELS_DIR },
  });

  w.on('message', (msg: Record<string, unknown>) => {
    if (msg.type === 'provider_state') {
      cachedProvider = {
        provider: String(msg.provider || 'GPU / CPU [Worker]'),
        providerKey: (msg.providerKey as 'cuda' | 'dml' | 'cpu') || 'dml',
        isGpu: Boolean(msg.isGpu),
        modelLoaded: Boolean(msg.modelLoaded),
      };
      return;
    }

    if (msg.type !== 'response') return;
    const requestId = Number(msg.requestId);
    const pending = pendingRequests.get(requestId);
    if (!pending) return;

    pendingRequests.delete(requestId);
    updateRefState();

    if (msg.ok) {
      pending.resolve(msg);
    } else {
      pending.reject(new Error(String(msg.error || 'WD Tagger worker error')));
    }
  });

  const handleFatal = (err: Error) => {
    if (workerInstance === w) {
      clearIdleTimer();
      workerInstance = null;
      cachedProvider.modelLoaded = false;
    }
    for (const [, p] of pendingRequests.entries()) {
      p.reject(err);
    }
    pendingRequests.clear();
  };

  w.on('error', (err) => {
    console.warn('[WD-Tagger Client] Worker error:', err);
    handleFatal(err instanceof Error ? err : new Error(String(err)));
  });

  w.on('exit', (code) => {
    if (workerInstance === w) {
      workerInstance = null;
      cachedProvider.modelLoaded = false;
    }
    if (pendingRequests.size > 0) {
      handleFatal(new Error(`WD Tagger worker exited unexpectedly with code ${code}`));
    }
  });

  workerInstance = w;
  updateRefState();
  return w;
}

async function sendWdTaggerRequest(
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  if (terminatingPromise) {
    await terminatingPromise;
  }
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const w = ensureWdTaggerWorker();
    const requestId = nextRequestId++;
    pendingRequests.set(requestId, { resolve, reject });
    updateRefState();
    w.postMessage({ ...payload, requestId });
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
