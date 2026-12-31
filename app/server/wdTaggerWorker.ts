import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import * as ort from 'onnxruntime-node';

sharp.cache(false);

const WD_MODEL_DIR_NAME = 'wd-eva02-large-tagger-v3';
const WD_MODEL_FILENAME = 'model.onnx';
const WD_TAGS_CSV_FILENAME = 'selected_tags.csv';
const WD_INPUT_SIZE = 448;
const WD_MICRO_BATCH_SIZE = 4; // Safe VRAM & thermal micro-batch for 448x448 EVA02-Large

const KAOMOJI_SET = new Set([
  '0_0', '(o)_(o)', '+_+', '+_-', '._.', '<o>_<o>', '<|>_<|>', '=_=', '>_<',
  '3_3', '6_9', '>_o', '@_@', '^_^', 'o_o', 'u_u', 'x_x', '|_|', '||_||',
]);

type ProviderKey = 'cuda' | 'dml' | 'cpu';

interface CsvTagEntry {
  name: string;
  rawName: string;
  category: 'general' | 'character' | 'rating';
}

export interface WdPredictedTag {
  name: string;
  rawName: string;
  category: 'general' | 'character' | 'rating';
  score: number;
}

const modelsDir: string = String(workerData?.modelsDir || '');
const modelDirPath = path.join(modelsDir, WD_MODEL_DIR_NAME);
const modelPath = path.join(modelDirPath, WD_MODEL_FILENAME);
const tagsCsvPath = path.join(modelDirPath, WD_TAGS_CSV_FILENAME);

let session: ort.InferenceSession | null = null;
let sessionPromise: Promise<ort.InferenceSession> | null = null;
let forceCpu = false;
let isWorkerShuttingDown = false;
let activeProviderKey: ProviderKey = 'cpu';
let activeProviderLabel = 'Uninitialized';
let inputName = 'input';
let outputName = 'output';
let tagEntries: CsvTagEntry[] | null = null;

function disposeTensorSafe(t: unknown): void {
  try {
    const disposable = t as { dispose?: () => void } | null | undefined;
    if (disposable && typeof disposable.dispose === 'function') {
      disposable.dispose();
    }
  } catch {
    // ignore
  }
}

function disposeTensorMap(map: Record<string, unknown> | null | undefined): void {
  if (!map) return;
  for (const val of Object.values(map)) {
    disposeTensorSafe(val);
  }
}

async function releaseSessionSafe(session: ort.InferenceSession | null | undefined): Promise<void> {
  if (!session) return;
  try {
    await session.release();
  } catch {
    // ignore
  }
}

// Strictly serialize ONNX GPU calls so DirectML never races
let onnxQueue: Promise<unknown> = Promise.resolve();
function runSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = onnxQueue.then(fn, fn);
  onnxQueue = next.catch(() => {});
  return next;
}

function loadSelectedTagsCsv(): CsvTagEntry[] {
  if (tagEntries) return tagEntries;
  if (!fs.existsSync(tagsCsvPath)) {
    throw new Error(`WD-EVA02 tags CSV not found: ${tagsCsvPath}`);
  }
  const raw = fs.readFileSync(tagsCsvPath, 'utf8');
  const lines = raw.split(/\r?\n/);
  const parsed: CsvTagEntry[] = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    // CSV format: tag_id,name,category,count (name may be quoted if containing commas)
    let rawName = '';
    let categoryCode = 0;
    if (line.includes('"')) {
      const m = line.match(/^[^,]+,"((?:[^"]|"")*)",(\d+),/);
      if (!m) continue;
      rawName = m[1].replace(/""/g, '"');
      categoryCode = Number(m[2]);
    } else {
      const parts = line.split(',');
      if (parts.length < 3) continue;
      rawName = parts[1];
      categoryCode = Number(parts[2]);
    }
    const category: CsvTagEntry['category'] =
      categoryCode === 4 ? 'character' : categoryCode === 9 ? 'rating' : 'general';
    const name = KAOMOJI_SET.has(rawName) ? rawName : rawName.replace(/_/g, ' ');
    parsed.push({ name, rawName, category });
  }
  tagEntries = parsed;
  return parsed;
}

function emitProviderState(): void {
  parentPort?.postMessage({
    type: 'provider_state',
    provider: activeProviderLabel,
    providerKey: activeProviderKey,
    isGpu: activeProviderKey === 'cuda' || activeProviderKey === 'dml',
    modelLoaded: Boolean(session),
  });
}

async function createSessionForProvider(providerKey: ProviderKey): Promise<ort.InferenceSession> {
  if (!fs.existsSync(modelPath)) {
    throw new Error(`WD-EVA02 ONNX model not found: ${modelPath}`);
  }
  const opts: ort.InferenceSession.SessionOptions =
    providerKey === 'dml'
      ? {
          executionProviders: ['dml'],
          enableMemPattern: false,
          executionMode: 'sequential',
          graphOptimizationLevel: 'all',
        }
      : providerKey === 'cuda'
        ? {
            executionProviders: ['cuda'],
            graphOptimizationLevel: 'all',
          }
        : {
            executionProviders: ['cpu'],
            graphOptimizationLevel: 'all',
          };

  const s = await ort.InferenceSession.create(modelPath, opts);
  inputName = s.inputNames[0] || 'input';
  outputName = s.outputNames[0] || 'output';
  return s;
}

async function ensureSession(): Promise<ort.InferenceSession> {
  if (session) return session;
  if (sessionPromise) return sessionPromise;
  if (isWorkerShuttingDown) {
    throw new Error('WD-Tagger worker is shutting down');
  }

  let created: Promise<ort.InferenceSession> | null = null;
  created = (async () => {
    try {
      loadSelectedTagsCsv();
      const candidates: Array<{ key: ProviderKey; label: string }> = forceCpu
        ? [{ key: 'cpu', label: 'CPU (ONNX)' }]
        : [
            { key: 'dml', label: 'GPU (DirectML)' },
            { key: 'cpu', label: 'CPU (ONNX)' },
          ];

      let lastErr: unknown = null;
      for (const cand of candidates) {
        let s: ort.InferenceSession | null = null;
        try {
          s = await createSessionForProvider(cand.key);

          // Warmup inference to confirm GPU/CPU execution before caching session
          const warmTensor = new ort.Tensor(
            'float32',
            new Float32Array(WD_INPUT_SIZE * WD_INPUT_SIZE * 3),
            [1, WD_INPUT_SIZE, WD_INPUT_SIZE, 3]
          );
          let warmOut: ort.InferenceSession.OnnxValueMapType | null = null;
          let validOut = false;
          try {
            warmOut = await s.run({ [inputName]: warmTensor });
            const outTensor = warmOut[outputName] || Object.values(warmOut)[0];
            validOut = Boolean(outTensor && outTensor.data && (outTensor.data as Float32Array).length > 0);
          } finally {
            disposeTensorSafe(warmTensor);
            disposeTensorMap(warmOut);
          }
          if (!validOut) {
            await releaseSessionSafe(s);
            s = null;
            throw new Error('WD-EVA02 warmup inference produced empty output');
          }
          if (isWorkerShuttingDown) {
            await releaseSessionSafe(s);
            s = null;
            throw new Error('WD-Tagger worker is shutting down');
          }

          session = s;
          activeProviderKey = cand.key;
          activeProviderLabel = cand.label;
          console.log(
            `[WD-Tagger Worker] Initialized ${WD_MODEL_DIR_NAME} using ${cand.label} (input=${inputName}, output=${outputName})`
          );
          emitProviderState();
          return s;
        } catch (err) {
          if (s) {
            await releaseSessionSafe(s);
          }
          lastErr = err;
          console.warn(`[WD-Tagger Worker] Provider ${cand.key} failed, trying fallback:`, err);
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    } finally {
      if (sessionPromise === created) {
        sessionPromise = null;
      }
    }
  })();

  sessionPromise = created;
  return created;
}

/**
 * Official SmilingWolf WD14/EVA02 v3 preprocessing:
 * Alpha composite onto white, square pad preserving aspect ratio, resize to 448x448 (cubic),
 * convert RGB uint8 -> BGR float32 [0..255] in NHWC layout.
 */
async function preprocessThumbnailToBgr448(thumbAbsPath: string): Promise<Float32Array> {
  const inputBuf = await fs.promises.readFile(thumbAbsPath);
  const { data } = await sharp(inputBuf, { failOn: 'none' })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .resize(WD_INPUT_SIZE, WD_INPUT_SIZE, {
      fit: 'contain',
      background: { r: 255, g: 255, b: 255, alpha: 1 },
      kernel: sharp.kernel.cubic,
    })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixelCount = WD_INPUT_SIZE * WD_INPUT_SIZE;
  const out = new Float32Array(pixelCount * 3);
  for (let i = 0; i < pixelCount; i++) {
    const base = i * 3;
    // RGB -> BGR float32 [0..255]
    out[base] = data[base + 2];
    out[base + 1] = data[base + 1];
    out[base + 2] = data[base];
  }
  return out;
}

async function runPredictBatch(
  items: Array<{ fileId: number; thumbAbsPath: string }>,
  generalThreshold: number,
  characterThreshold: number,
  maxTags: number
): Promise<Array<{ fileId: number; tags: WdPredictedTag[] }>> {
  let s = await ensureSession();
  const entries = loadSelectedTagsCsv();
  const results: Array<{ fileId: number; tags: WdPredictedTag[] }> = [];
  const stride = WD_INPUT_SIZE * WD_INPUT_SIZE * 3;

  for (let start = 0; start < items.length; start += WD_MICRO_BATCH_SIZE) {
    const chunk = items.slice(start, start + WD_MICRO_BATCH_SIZE);
    const prepared: Array<{ fileId: number; tensorData: Float32Array }> = [];

    for (const item of chunk) {
      try {
        const tensorData = await preprocessThumbnailToBgr448(item.thumbAbsPath);
        prepared.push({ fileId: item.fileId, tensorData });
      } catch (err) {
        console.warn(`[WD-Tagger Worker] Skipped unreadable thumbnail for file ${item.fileId}:`, err);
      }
    }

    if (prepared.length === 0) continue;

    const batchSize = prepared.length;
    const batchBuffer = new Float32Array(batchSize * stride);
    for (let b = 0; b < batchSize; b++) {
      batchBuffer.set(prepared[b].tensorData, b * stride);
    }

    const runChunkOnSession = async (activeSession: ort.InferenceSession): Promise<Float32Array> => {
      const inputTensor = new ort.Tensor('float32', batchBuffer, [
        batchSize,
        WD_INPUT_SIZE,
        WD_INPUT_SIZE,
        3,
      ]);
      let outputMap: ort.InferenceSession.OnnxValueMapType | null = null;
      try {
        outputMap = await activeSession.run({ [inputName]: inputTensor });
        const outTensor = outputMap[outputName] || Object.values(outputMap)[0];
        const probs = outTensor.data as Float32Array;
        const copied = new Float32Array(probs.length);
        copied.set(probs);
        return copied;
      } finally {
        disposeTensorSafe(inputTensor);
        disposeTensorMap(outputMap);
      }
    };

    let probs: Float32Array;
    try {
      probs = await runSerialized(() => runChunkOnSession(s));
    } catch (err) {
      if (activeProviderKey !== 'cpu' && !forceCpu) {
        console.warn('[WD-Tagger Worker] GPU inference error; falling back to CPU:', err);
        const failedSession = s;
        await runSerialized(async () => {
          forceCpu = true;
          if (session === failedSession) {
            session = null;
            await releaseSessionSafe(failedSession);
          }
        });
        s = await ensureSession();
        probs = await runSerialized(() => runChunkOnSession(s));
      } else {
        throw err;
      }
    }

    const numTags = Math.min(entries.length, Math.floor(probs.length / batchSize));
    for (let b = 0; b < batchSize; b++) {
      const offset = b * numTags;
      const picked: WdPredictedTag[] = [];
      for (let t = 0; t < numTags; t++) {
        const entry = entries[t];
        if (entry.category === 'rating') continue;
        const score = probs[offset + t];
        const minTh = entry.category === 'character' ? characterThreshold : generalThreshold;
        if (score >= minTh) {
          picked.push({
            name: entry.name,
            rawName: entry.rawName,
            category: entry.category,
            score: +score.toFixed(4),
          });
        }
      }
      picked.sort((a, bTag) => bTag.score - a.score);
      results.push({
        fileId: prepared[b].fileId,
        tags: picked.slice(0, maxTags),
      });
    }
  }

  return results;
}

if (parentPort) {
  parentPort.on('message', async (msg: Record<string, unknown>) => {
    const requestId = Number(msg.requestId);
    try {
      if (msg.type === 'warmup') {
        await ensureSession();
        parentPort!.postMessage({
          type: 'response',
          requestId,
          ok: true,
          provider: activeProviderLabel,
          providerKey: activeProviderKey,
          isGpu: activeProviderKey === 'cuda' || activeProviderKey === 'dml',
        });
        return;
      }

      if (msg.type === 'predict_batch') {
        const items = (msg.items as Array<{ fileId: number; thumbAbsPath: string }>) || [];
        const generalThreshold = Number(msg.generalThreshold ?? 0.35);
        const characterThreshold = Number(msg.characterThreshold ?? 0.7);
        const maxTags = Number(msg.maxTags ?? 32);

        const predictions = await runPredictBatch(
          items,
          generalThreshold,
          characterThreshold,
          maxTags
        );
        parentPort!.postMessage({
          type: 'response',
          requestId,
          ok: true,
          predictions,
          provider: activeProviderLabel,
          isGpu: activeProviderKey === 'cuda' || activeProviderKey === 'dml',
        });
        return;
      }

      if (msg.type === 'shutdown') {
        isWorkerShuttingDown = true;
        if (sessionPromise) {
          await sessionPromise.catch(() => {});
        }
        await runSerialized(async () => {
          const prevSession = session;
          session = null;
          tagEntries = null;
          await releaseSessionSafe(prevSession);
        });
        parentPort!.postMessage({
          type: 'response',
          requestId,
          ok: true,
        });
        return;
      }

      throw new Error(`Unknown wdTaggerWorker message type: ${String(msg.type)}`);
    } catch (err: unknown) {
      parentPort!.postMessage({
        type: 'response',
        requestId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}
