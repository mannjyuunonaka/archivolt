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

interface PendingWorkerRequest {
  resolve: (payload: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  onProgress?: (doneCount: number) => void;
}

let workerInstance: Worker | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let terminatingPromise: Promise<void> | null = null;
let nextRequestId = 1;
const pendingRequests = new Map<number, PendingWorkerRequest>();

let cachedVisionProvider: {
  provider: string;
  providerKey: ExecutionProviderKey | 'uninitialized';
  isGpu: boolean;
  modelLoaded: boolean;
} | null = null;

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

function scheduleIdleUnload(): void {
  clearIdleTimer();
  const idleMs = getAiWorkerIdleMs();
  if (idleMs <= 0 || !workerInstance) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    if (pendingRequests.size === 0 && workerInstance) {
      void terminateAiWorker('idle');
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

export async function terminateAiWorker(reason = 'shutdown'): Promise<void> {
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
  cachedVisionProvider = null;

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

    if (reason === 'idle') {
      console.log('[AI Worker Client] Unloaded idle CLIP worker to release DirectML/ONNX memory');
    }
  })().finally(() => {
    terminatingPromise = null;
  });

  await terminatingPromise;
}

function ensureAiWorker(): Worker {
  if (workerInstance) return workerInstance;

  const { url: workerUrl, execArgv } = resolveWorkerEntry('aiWorker', import.meta.url);
  const w = new Worker(workerUrl, {
    execArgv,
    workerData: { modelsDir: MODELS_DIR },
  });

  w.on('message', (msg: Record<string, unknown>) => {
    if (msg.type === 'provider_state') {
      cachedVisionProvider = {
        provider: String(msg.provider || 'GPU / CPU [Worker]'),
        providerKey: (msg.providerKey as ExecutionProviderKey) || 'dml',
        isGpu: Boolean(msg.isGpu),
        modelLoaded: Boolean(msg.modelLoaded),
      };
      return;
    }

    const requestId = Number(msg.requestId);
    const pending = pendingRequests.get(requestId);
    if (!pending) return;

    if (msg.type === 'progress') {
      pending.onProgress?.(Number(msg.doneCount ?? 0));
      return;
    }

    if (msg.type === 'response') {
      pendingRequests.delete(requestId);
      updateRefState();
      if (msg.ok) {
        pending.resolve(msg);
      } else {
        pending.reject(new Error(String(msg.error || 'AI Worker execution failed')));
      }
    }
  });

  const rejectAllPending = (reason: Error) => {
    if (workerInstance === w) {
      clearIdleTimer();
      workerInstance = null;
      cachedVisionProvider = null;
    }
    const entries = Array.from(pendingRequests.values());
    pendingRequests.clear();
    for (const entry of entries) {
      entry.reject(reason);
    }
  };

  w.on('error', (err) => {
    console.error('[AI Worker Client] Worker thread error:', err);
    rejectAllPending(err instanceof Error ? err : new Error(String(err)));
  });

  w.on('exit', (code) => {
    if (code !== 0) {
      console.warn(`[AI Worker Client] Worker exited with code ${code}; will respawn on next task`);
    }
    rejectAllPending(new Error(`AI Worker exited (code ${code})`));
  });

  w.unref();
  workerInstance = w;
  return w;
}

async function sendWorkerRequest(
  payload: Record<string, unknown>,
  onProgress?: (doneCount: number) => void
): Promise<Record<string, unknown>> {
  if (terminatingPromise) {
    await terminatingPromise;
  }
  const w = ensureAiWorker();
  const requestId = nextRequestId++;
  return new Promise((resolve, reject) => {
    pendingRequests.set(requestId, { resolve, reject, onProgress });
    updateRefState();
    w.postMessage({ ...payload, requestId });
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
      ? 'GPU (DirectML 待機中 [Worker])'
      : '自動選択 (GPU優先 / CPU [Worker])',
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
