import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import https from 'node:https';
import { spawn, type ChildProcess } from 'node:child_process';
import sharp from 'sharp';
import * as ort from 'onnxruntime-node';

sharp.cache(false);

const DOWNLOAD_SOCKET_TIMEOUT_MS = 60_000;
const CURL_MAX_TIME_SEC = 600;
const activeDownloadProcs = new Set<ChildProcess>();
const activeDownloadRequests = new Set<http.ClientRequest>();
let isWorkerShuttingDown = false;

const MODELS_DIR: string = String(
  (workerData as { modelsDir?: string } | undefined)?.modelsDir || ''
);

const CLIP_EMBEDDING_DIM = 512;
const CLIP_MODEL_VERSION = 'Xenova/clip-vit-base-patch32';
const CLIP_IMAGE_SIZE = 224;
const CLIP_CHANNEL_PIXELS = CLIP_IMAGE_SIZE * CLIP_IMAGE_SIZE;
const CLIP_INPUT_FLOATS = 3 * CLIP_CHANNEL_PIXELS;
const MICRO_BATCH_SIZE = 16;

const MODEL_SUBDIR = 'clip-vit-base-patch32';
const VISION_MODEL_FILENAME = 'vision_model.onnx';
const TEXT_MODEL_FILENAME = 'text_model.onnx';
const TOKENIZER_FILENAME = 'tokenizer.json';

const VISION_MODEL_URL =
  'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/onnx/vision_model.onnx';
const TEXT_MODEL_URL =
  'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/onnx/text_model.onnx';
const TOKENIZER_URL =
  'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/main/tokenizer.json';

const MIN_VISION_MODEL_BYTES = 100 * 1024 * 1024;
const MIN_TEXT_MODEL_BYTES = 80 * 1024 * 1024;
const CLIP_CONTEXT_LENGTH = 77;
const BOS_TOKEN_ID = 49406;
const EOS_TOKEN_ID = 49407;

export type ExecutionProviderKey = 'cuda' | 'dml' | 'cpu';

// Precomputed OpenAI CLIP channel normalization LUTs (uint8 -> float32)
const LUT_R = new Float32Array(256);
const LUT_G = new Float32Array(256);
const LUT_B = new Float32Array(256);
for (let v = 0; v < 256; v++) {
  const s = v / 255.0;
  LUT_R[v] = (s - 0.48145466) / 0.26862954;
  LUT_G[v] = (s - 0.4578275) / 0.26130258;
  LUT_B[v] = (s - 0.40821073) / 0.27577711;
}

function unlinkQuietly(filePath: string): void {
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // ignore cleanup failure
  }
}

function abortActiveDownloads(): void {
  for (const proc of activeDownloadProcs) {
    try {
      proc.kill('SIGKILL');
    } catch {
      // ignore
    }
  }
  activeDownloadProcs.clear();
  for (const req of activeDownloadRequests) {
    try {
      req.destroy(new Error('AI worker shutting down'));
    } catch {
      // ignore
    }
  }
  activeDownloadRequests.clear();
}

function runTrackedCurlDownload(url: string, tmpPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (isWorkerShuttingDown) {
      reject(new Error('AI worker shutting down'));
      return;
    }

    const proc = spawn(
      'curl.exe',
      [
        '-L',
        '--fail',
        '--silent',
        '--show-error',
        '--connect-timeout',
        '30',
        '--max-time',
        String(CURL_MAX_TIME_SEC),
        '-o',
        tmpPath,
        url,
      ],
      { windowsHide: true, stdio: 'ignore' }
    );
    activeDownloadProcs.add(proc);

    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      activeDownloadProcs.delete(proc);
      if (err) reject(err);
      else resolve();
    };

    const killTimer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(new Error('curl.exe download timed out'));
    }, CURL_MAX_TIME_SEC * 1000 + 5000);
    if (typeof killTimer.unref === 'function') {
      killTimer.unref();
    }

    proc.once('error', (err) => finish(err instanceof Error ? err : new Error(String(err))));
    proc.once('exit', (code, signal) => {
      if (code === 0) finish();
      else finish(new Error(`curl.exe exited with code ${code} signal ${signal ?? 'none'}`));
    });
  });
}

function downloadFileFollowRedirects(
  url: string,
  destTmpPath: string,
  maxRedirects = 8
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (isWorkerShuttingDown) {
      reject(new Error('AI worker shutting down'));
      return;
    }
    if (maxRedirects <= 0) {
      reject(new Error('Too many redirects while downloading CLIP ONNX asset'));
      return;
    }

    let settled = false;
    let outStream: fs.WriteStream | null = null;
    let activeRes: http.IncomingMessage | null = null;

    const req = https.get(
      url,
      {
        headers: { 'User-Agent': 'ArchivoltMediaManager/1.0' },
        timeout: DOWNLOAD_SOCKET_TIMEOUT_MS,
      },
      (res) => {
        activeRes = res;
        const status = res.statusCode ?? 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          activeDownloadRequests.delete(req);
          const nextUrl = new URL(res.headers.location, url).toString();
          downloadFileFollowRedirects(nextUrl, destTmpPath, maxRedirects - 1).then(resolve, reject);
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          fail(new Error(`Download failed with HTTP ${status}`));
          return;
        }

        const out = fs.createWriteStream(destTmpPath);
        outStream = out;

        res.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));
        res.on('aborted', () => fail(new Error('Download response aborted before completion')));
        out.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));
        out.on('finish', () => {
          out.close((closeErr) => {
            if (settled) return;
            settled = true;
            activeDownloadRequests.delete(req);
            if (closeErr) {
              unlinkQuietly(destTmpPath);
              reject(closeErr);
            } else {
              resolve();
            }
          });
        });

        res.pipe(out);
      }
    );

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      activeDownloadRequests.delete(req);
      try {
        activeRes?.destroy();
      } catch {
        // ignore
      }
      try {
        outStream?.destroy();
      } catch {
        // ignore
      }
      try {
        req.destroy();
      } catch {
        // ignore
      }
      unlinkQuietly(destTmpPath);
      reject(err);
    };

    activeDownloadRequests.add(req);
    req.setTimeout(DOWNLOAD_SOCKET_TIMEOUT_MS, () => {
      fail(new Error(`Download timed out after ${DOWNLOAD_SOCKET_TIMEOUT_MS}ms of inactivity`));
    });
    req.on('error', (err) => fail(err instanceof Error ? err : new Error(String(err))));
  });
}

async function ensureAssetDownloaded(
  destPath: string,
  url: string,
  minBytes: number
): Promise<string> {
  if (fs.existsSync(destPath) && fs.statSync(destPath).size >= minBytes) {
    return destPath;
  }
  if (isWorkerShuttingDown) {
    throw new Error('AI worker shutting down');
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const tmpPath = `${destPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  let renamed = false;

  try {
    let downloaded = false;
    if (process.platform === 'win32') {
      try {
        await runTrackedCurlDownload(url, tmpPath);
        if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size >= minBytes) {
          downloaded = true;
        } else {
          unlinkQuietly(tmpPath);
        }
      } catch {
        unlinkQuietly(tmpPath);
        if (isWorkerShuttingDown) {
          throw new Error('AI worker shutting down');
        }
        // fallback to node:https
      }
    }
    if (!downloaded) {
      await downloadFileFollowRedirects(url, tmpPath);
    }
    if (!fs.existsSync(tmpPath) || fs.statSync(tmpPath).size < minBytes) {
      throw new Error(`Downloaded ONNX asset incomplete: ${destPath}`);
    }
    fs.renameSync(tmpPath, destPath);
    renamed = true;
    return destPath;
  } finally {
    if (!renamed) {
      unlinkQuietly(tmpPath);
    }
  }
}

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

// Serialize all GPU/CPU ONNX session.run calls inside this dedicated worker thread
let workerInferenceQueue: Promise<unknown> = Promise.resolve();

function runSerializedOnnx<T>(fn: () => Promise<T>): Promise<T> {
  const next = workerInferenceQueue.then(fn, fn);
  workerInferenceQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

// ─────────────────────────────────────────────────────────────
// 1. Vision Encoder Session & Preprocessing
// ─────────────────────────────────────────────────────────────

interface ClipVisionState {
  session: ort.InferenceSession;
  inputName: string;
  outputName: string;
  providerKey: ExecutionProviderKey;
  providerLabel: string;
  isGpu: boolean;
}

let visionState: ClipVisionState | null = null;
let visionInitPromise: Promise<ClipVisionState> | null = null;
let visionForceCpu = false;

function notifyVisionProviderState(state: ClipVisionState): void {
  parentPort?.postMessage({
    type: 'provider_state',
    provider: `${state.providerLabel} [Worker]`,
    providerKey: state.providerKey,
    isGpu: state.isGpu,
    modelLoaded: true,
    modelFileReady: true,
  });
}

async function ensureVisionSession(): Promise<ClipVisionState> {
  if (visionState) return visionState;
  if (visionInitPromise) return visionInitPromise;

  visionInitPromise = (async () => {
    try {
      const modelPath = await ensureAssetDownloaded(
        path.join(MODELS_DIR, MODEL_SUBDIR, VISION_MODEL_FILENAME),
        VISION_MODEL_URL,
        MIN_VISION_MODEL_BYTES
      );

      const candidates: Array<{
        key: ExecutionProviderKey;
        label: string;
        isGpu: boolean;
        options: ort.InferenceSession.SessionOptions;
      }> = [];

      if (!visionForceCpu) {
        if (process.platform === 'win32') {
          candidates.push({
            key: 'dml',
            label: 'GPU (DirectML)',
            isGpu: true,
            options: {
              executionProviders: [{ name: 'dml' }],
              enableMemPattern: false,
              executionMode: 'sequential',
              graphOptimizationLevel: 'all',
              logSeverityLevel: 3,
            },
          });
        }
        candidates.push({
          key: 'cuda',
          label: 'GPU (CUDA)',
          isGpu: true,
          options: {
            executionProviders: [{ name: 'cuda' }],
            graphOptimizationLevel: 'all',
            logSeverityLevel: 3,
          },
        });
      }

      candidates.push({
        key: 'cpu',
        label: 'CPU (ONNX Native)',
        isGpu: false,
        options: {
          executionProviders: [{ name: 'cpu' }],
          intraOpNumThreads: 4,
          graphOptimizationLevel: 'all',
          logSeverityLevel: 3,
        },
      });

      let lastErr: unknown = null;
      for (const cand of candidates) {
        try {
          const session = await ort.InferenceSession.create(modelPath, cand.options);
          const inputName = session.inputNames[0] || 'pixel_values';
          const outputName = session.outputNames.includes('image_embeds')
            ? 'image_embeds'
            : session.outputNames[0];

          const warmTensor = new ort.Tensor(
            'float32',
            new Float32Array(CLIP_INPUT_FLOATS),
            [1, 3, CLIP_IMAGE_SIZE, CLIP_IMAGE_SIZE]
          );
          let warmOut: ort.InferenceSession.OnnxValueMapType | null = null;
          let dimsValid = false;
          let badDims: readonly number[] | undefined;
          try {
            warmOut = await session.run({ [inputName]: warmTensor });
            const embeds = warmOut[outputName];
            badDims = embeds?.dims;
            dimsValid = Boolean(embeds && embeds.dims[embeds.dims.length - 1] === CLIP_EMBEDDING_DIM);
          } finally {
            disposeTensorSafe(warmTensor);
            disposeTensorMap(warmOut);
          }
          if (!dimsValid) {
            await releaseSessionSafe(session);
            throw new Error(`Unexpected vision output shape: ${JSON.stringify(badDims)}`);
          }
          if (isWorkerShuttingDown) {
            await releaseSessionSafe(session);
            throw new Error('AI worker shutting down');
          }

          console.log(`[AI Worker] Initialized ${CLIP_MODEL_VERSION} vision using ${cand.label}`);
          visionState = {
            session,
            inputName,
            outputName,
            providerKey: cand.key,
            providerLabel: cand.label,
            isGpu: cand.isGpu,
          };
          notifyVisionProviderState(visionState);
          return visionState;
        } catch (err) {
          lastErr = err;
        }
      }

      throw lastErr instanceof Error ? lastErr : new Error('Failed to initialize vision session');
    } finally {
      visionInitPromise = null;
    }
  })();

  return visionInitPromise;
}

async function preprocessThumbnailIntoBatchBuffer(
  thumbAbsPath: string,
  targetBatchBuffer: Float32Array,
  batchItemIndex: number
): Promise<boolean> {
  try {
    const rawRgb = await sharp(thumbAbsPath)
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .resize(CLIP_IMAGE_SIZE, CLIP_IMAGE_SIZE, {
        fit: 'cover',
        position: 'centre',
        kernel: 'cubic',
      })
      .removeAlpha()
      .toColorspace('srgb')
      .raw()
      .toBuffer();

    if (rawRgb.byteLength < CLIP_CHANNEL_PIXELS * 3) {
      return false;
    }

    const rBase = batchItemIndex * CLIP_INPUT_FLOATS;
    const gBase = rBase + CLIP_CHANNEL_PIXELS;
    const bBase = gBase + CLIP_CHANNEL_PIXELS;

    let srcIdx = 0;
    for (let px = 0; px < CLIP_CHANNEL_PIXELS; px++) {
      targetBatchBuffer[rBase + px] = LUT_R[rawRgb[srcIdx]];
      targetBatchBuffer[gBase + px] = LUT_G[rawRgb[srcIdx + 1]];
      targetBatchBuffer[bBase + px] = LUT_B[rawRgb[srcIdx + 2]];
      srcIdx += 3;
    }
    return true;
  } catch {
    return false;
  }
}

function l2NormalizeCopyTo(
  rawData: Float32Array,
  srcOffset: number,
  destSlab: Float32Array,
  destOffset: number
): void {
  let sumSq = 0;
  for (let i = 0; i < CLIP_EMBEDDING_DIM; i++) {
    const val = rawData[srcOffset + i];
    sumSq += val * val;
  }
  const invNorm = sumSq > 1e-12 ? 1.0 / Math.sqrt(sumSq) : 0;
  for (let i = 0; i < CLIP_EMBEDDING_DIM; i++) {
    destSlab[destOffset + i] = rawData[srcOffset + i] * invNorm;
  }
}

async function handleEmbedThumbnails(
  requestId: number,
  items: Array<{ fileId: number; thumbAbsPath: string }>
): Promise<void> {
  let state = await ensureVisionSession();

  const outFileIds: number[] = [];
  const outSlab = new Float32Array(items.length * CLIP_EMBEDDING_DIM);
  let outCount = 0;

  for (let offset = 0; offset < items.length; offset += MICRO_BATCH_SIZE) {
    const slice = items.slice(offset, offset + MICRO_BATCH_SIZE);
    const batchFloat = new Float32Array(slice.length * CLIP_INPUT_FLOATS);
    const validFileIds: number[] = [];

    const decodedFlags = await Promise.all(
      slice.map((item, idx) =>
        preprocessThumbnailIntoBatchBuffer(item.thumbAbsPath, batchFloat, idx)
      )
    );

    let packedCount = 0;
    for (let idx = 0; idx < slice.length; idx++) {
      if (!decodedFlags[idx]) continue;
      if (packedCount !== idx) {
        batchFloat.copyWithin(
          packedCount * CLIP_INPUT_FLOATS,
          idx * CLIP_INPUT_FLOATS,
          (idx + 1) * CLIP_INPUT_FLOATS
        );
      }
      validFileIds.push(slice[idx].fileId);
      packedCount++;
    }

    if (packedCount > 0) {
      const activeSlice =
        packedCount === slice.length
          ? batchFloat
          : batchFloat.subarray(0, packedCount * CLIP_INPUT_FLOATS);

      const runMicro = async (activeState: ClipVisionState): Promise<Float32Array> => {
        const inputTensor = new ort.Tensor('float32', activeSlice, [
          packedCount,
          3,
          CLIP_IMAGE_SIZE,
          CLIP_IMAGE_SIZE,
        ]);
        let outMap: ort.InferenceSession.OnnxValueMapType | null = null;
        try {
          outMap = await activeState.session.run({ [activeState.inputName]: inputTensor });
          const raw = outMap[activeState.outputName].data as Float32Array;
          const copied = new Float32Array(raw.length);
          copied.set(raw);
          return copied;
        } finally {
          disposeTensorSafe(inputTensor);
          disposeTensorMap(outMap);
        }
      };

      let rawOutput: Float32Array;
      try {
        rawOutput = await runSerializedOnnx(() => runMicro(state));
      } catch (err) {
        if (state.isGpu && !visionForceCpu) {
          console.warn('[AI Worker] Vision GPU error; falling back to CPU:', err);
          await runSerializedOnnx(async () => {
            visionForceCpu = true;
            if (visionState && visionState.session === state.session) {
              const prevSession = visionState.session;
              visionState = null;
              await releaseSessionSafe(prevSession);
            }
          });
          state = await ensureVisionSession();
          rawOutput = await runSerializedOnnx(() => runMicro(state));
        } else {
          throw err;
        }
      }

      for (let b = 0; b < packedCount; b++) {
        outFileIds.push(validFileIds[b]);
        l2NormalizeCopyTo(
          rawOutput,
          b * CLIP_EMBEDDING_DIM,
          outSlab,
          outCount * CLIP_EMBEDDING_DIM
        );
        outCount++;
      }
    }

    parentPort?.postMessage({
      type: 'progress',
      requestId,
      doneCount: Math.min(items.length, offset + slice.length),
    });
  }

  const trimmed =
    outCount === items.length
      ? outSlab
      : new Float32Array(outSlab.subarray(0, outCount * CLIP_EMBEDDING_DIM));
  const finalFileIds = new Int32Array(outFileIds);

  parentPort?.postMessage(
    {
      type: 'response',
      requestId,
      ok: true,
      fileIdsBuffer: finalFileIds.buffer,
      vectorsBuffer: trimmed.buffer,
      count: outCount,
      provider: `${state.providerLabel} [Worker]`,
      providerKey: state.providerKey,
      isGpu: state.isGpu,
    },
    [finalFileIds.buffer, trimmed.buffer]
  );
}

// ─────────────────────────────────────────────────────────────
// 2. Text Encoder Session & Byte-Level BPE Tokenizer
// ─────────────────────────────────────────────────────────────

interface ClipTokenizerData {
  vocab: Map<string, number>;
  bpeRanks: Map<string, number>;
}

let tokenizerData: ClipTokenizerData | null = null;
const bpeCache = new Map<string, string[]>();

function buildBytesToUnicodeMap(): Map<number, string> {
  const bs: number[] = [];
  for (let b = 33; b <= 126; b++) bs.push(b);
  for (let b = 161; b <= 172; b++) bs.push(b);
  for (let b = 174; b <= 255; b++) bs.push(b);

  const cs = [...bs];
  let n = 0;
  for (let b = 0; b < 256; b++) {
    if (!bs.includes(b)) {
      bs.push(b);
      cs.push(256 + n);
      n++;
    }
  }

  const map = new Map<number, string>();
  for (let i = 0; i < bs.length; i++) {
    map.set(bs[i], String.fromCodePoint(cs[i]));
  }
  return map;
}

const BYTE_ENCODER = buildBytesToUnicodeMap();
const CLIP_SPLIT_REGEX =
  /<\|startoftext\|>|<\|endoftext\|>|'s|'t|'re|'ve|'m|'ll|'d|[\p{L}]+|[\p{N}]|[^\s\p{L}\p{N}]+/gu;

async function ensureTokenizerLoaded(): Promise<ClipTokenizerData> {
  if (tokenizerData) return tokenizerData;
  const tokPath = await ensureAssetDownloaded(
    path.join(MODELS_DIR, MODEL_SUBDIR, TOKENIZER_FILENAME),
    TOKENIZER_URL,
    100_000
  );

  const raw = JSON.parse(fs.readFileSync(tokPath, 'utf-8')) as {
    model: { vocab: Record<string, number>; merges: string[] };
  };

  const vocab = new Map<string, number>();
  for (const [token, id] of Object.entries(raw.model.vocab)) {
    vocab.set(token, id);
  }
  const bpeRanks = new Map<string, number>();
  raw.model.merges.forEach((pairStr, idx) => {
    bpeRanks.set(pairStr, idx);
  });

  tokenizerData = { vocab, bpeRanks };
  return tokenizerData;
}

function applyBpe(token: string, bpeRanks: Map<string, number>): string[] {
  const cached = bpeCache.get(token);
  if (cached) return cached;

  if (token.length <= 1) {
    const single = [`${token}</w>`];
    bpeCache.set(token, single);
    return single;
  }

  let word = Array.from(token);
  word[word.length - 1] = `${word[word.length - 1]}</w>`;

  while (word.length > 1) {
    let bestPair: [string, string] | null = null;
    let bestRank = Number.POSITIVE_INFINITY;

    for (let i = 0; i < word.length - 1; i++) {
      const rank = bpeRanks.get(`${word[i]} ${word[i + 1]}`);
      if (rank !== undefined && rank < bestRank) {
        bestRank = rank;
        bestPair = [word[i], word[i + 1]];
      }
    }
    if (!bestPair) break;

    const [first, second] = bestPair;
    const nextWord: string[] = [];
    let i = 0;
    while (i < word.length) {
      const j = word.indexOf(first, i);
      if (j === -1) {
        for (let k = i; k < word.length; k++) nextWord.push(word[k]);
        break;
      }
      for (let k = i; k < j; k++) nextWord.push(word[k]);
      i = j;
      if (word[i] === first && i < word.length - 1 && word[i + 1] === second) {
        nextWord.push(first + second);
        i += 2;
      } else {
        nextWord.push(word[i]);
        i += 1;
      }
    }
    word = nextWord;
  }

  if (bpeCache.size > 8000) bpeCache.clear();
  bpeCache.set(token, word);
  return word;
}

function encodeSinglePromptIds(text: string, tok: ClipTokenizerData): BigInt64Array {
  const normalized = text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  const ids: number[] = [BOS_TOKEN_ID];

  const matches = normalized.match(CLIP_SPLIT_REGEX) || [];
  for (const part of matches) {
    if (part === '<|startoftext|>') {
      ids.push(BOS_TOKEN_ID);
      continue;
    }
    if (part === '<|endoftext|>') {
      ids.push(EOS_TOKEN_ID);
      continue;
    }

    const utf8Bytes = Buffer.from(part, 'utf-8');
    let byteUnicode = '';
    for (let i = 0; i < utf8Bytes.length; i++) {
      byteUnicode += BYTE_ENCODER.get(utf8Bytes[i]) || '';
    }
    for (const piece of applyBpe(byteUnicode, tok.bpeRanks)) {
      const id = tok.vocab.get(piece);
      if (id !== undefined) ids.push(id);
    }
    if (ids.length >= CLIP_CONTEXT_LENGTH - 1) break;
  }

  const truncated = ids.slice(0, CLIP_CONTEXT_LENGTH - 1);
  truncated.push(EOS_TOKEN_ID);

  const out = new BigInt64Array(CLIP_CONTEXT_LENGTH).fill(BigInt(EOS_TOKEN_ID));
  for (let i = 0; i < truncated.length; i++) {
    out[i] = BigInt(truncated[i]);
  }
  return out;
}

interface ClipTextState {
  session: ort.InferenceSession;
  inputName: string;
  outputName: string;
  providerLabel: string;
  isGpu: boolean;
}

let textState: ClipTextState | null = null;
let textInitPromise: Promise<ClipTextState> | null = null;
let textForceCpu = false;

async function ensureTextSession(): Promise<ClipTextState> {
  if (textState) return textState;
  if (textInitPromise) return textInitPromise;

  textInitPromise = (async () => {
    try {
      const modelPath = await ensureAssetDownloaded(
        path.join(MODELS_DIR, MODEL_SUBDIR, TEXT_MODEL_FILENAME),
        TEXT_MODEL_URL,
        MIN_TEXT_MODEL_BYTES
      );

      const candidates: Array<{
        label: string;
        isGpu: boolean;
        options: ort.InferenceSession.SessionOptions;
      }> = [];

      if (!textForceCpu) {
        if (process.platform === 'win32') {
          candidates.push({
            label: 'GPU (DirectML)',
            isGpu: true,
            options: {
              executionProviders: [{ name: 'dml' }],
              enableMemPattern: false,
              executionMode: 'sequential',
              graphOptimizationLevel: 'all',
              logSeverityLevel: 3,
            },
          });
        }
        candidates.push({
          label: 'GPU (CUDA)',
          isGpu: true,
          options: {
            executionProviders: [{ name: 'cuda' }],
            graphOptimizationLevel: 'all',
            logSeverityLevel: 3,
          },
        });
      }

      candidates.push({
        label: 'CPU (ONNX Native)',
        isGpu: false,
        options: {
          executionProviders: [{ name: 'cpu' }],
          intraOpNumThreads: 4,
          graphOptimizationLevel: 'all',
          logSeverityLevel: 3,
        },
      });

      let lastErr: unknown = null;
      for (const cand of candidates) {
        try {
          const session = await ort.InferenceSession.create(modelPath, cand.options);
          const inputName = session.inputNames[0] || 'input_ids';
          const outputName = session.outputNames.includes('text_embeds')
            ? 'text_embeds'
            : session.outputNames[0];

          const warmIds = new BigInt64Array(CLIP_CONTEXT_LENGTH).fill(BigInt(EOS_TOKEN_ID));
          warmIds[0] = BigInt(BOS_TOKEN_ID);
          const warmFeeds: Record<string, ort.Tensor> = {
            [inputName]: new ort.Tensor('int64', warmIds, [1, CLIP_CONTEXT_LENGTH]),
          };
          if (session.inputNames.includes('attention_mask')) {
            const mask = new BigInt64Array(CLIP_CONTEXT_LENGTH).fill(0n);
            mask[0] = 1n;
            mask[1] = 1n;
            warmFeeds.attention_mask = new ort.Tensor('int64', mask, [1, CLIP_CONTEXT_LENGTH]);
          }
          let warmOut: ort.InferenceSession.OnnxValueMapType | null = null;
          let dimsValid = false;
          let badDims: readonly number[] | undefined;
          try {
            warmOut = await session.run(warmFeeds);
            const embeds = warmOut[outputName];
            badDims = embeds?.dims;
            dimsValid = Boolean(embeds && embeds.dims[embeds.dims.length - 1] === CLIP_EMBEDDING_DIM);
          } finally {
            disposeTensorMap(warmFeeds);
            disposeTensorMap(warmOut);
          }
          if (!dimsValid) {
            await releaseSessionSafe(session);
            throw new Error(`Unexpected text output shape: ${JSON.stringify(badDims)}`);
          }
          if (isWorkerShuttingDown) {
            await releaseSessionSafe(session);
            throw new Error('AI worker shutting down');
          }

          console.log(`[AI Worker] Initialized ${CLIP_MODEL_VERSION} text using ${cand.label}`);
          textState = {
            session,
            inputName,
            outputName,
            providerLabel: cand.label,
            isGpu: cand.isGpu,
          };
          return textState;
        } catch (err) {
          lastErr = err;
        }
      }

      throw lastErr instanceof Error ? lastErr : new Error('Failed to initialize text session');
    } finally {
      textInitPromise = null;
    }
  })();

  return textInitPromise;
}

function l2NormalizeInPlace(vec: Float32Array): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i] * vec[i];
  const inv = sumSq > 1e-12 ? 1.0 / Math.sqrt(sumSq) : 0;
  for (let i = 0; i < vec.length; i++) vec[i] *= inv;
  return vec;
}

async function handleEmbedTextTemplates(requestId: number, templates: string[]): Promise<void> {
  const tok = await ensureTokenizerLoaded();
  let state = await ensureTextSession();

  const batchSize = templates.length;
  const batchedIds = new BigInt64Array(batchSize * CLIP_CONTEXT_LENGTH);
  for (let b = 0; b < batchSize; b++) {
    batchedIds.set(encodeSinglePromptIds(templates[b], tok), b * CLIP_CONTEXT_LENGTH);
  }

  const runBatch = async (activeState: ClipTextState): Promise<Float32Array> => {
    const feeds: Record<string, ort.Tensor> = {
      [activeState.inputName]: new ort.Tensor('int64', batchedIds, [
        batchSize,
        CLIP_CONTEXT_LENGTH,
      ]),
    };
    if (activeState.session.inputNames.includes('attention_mask')) {
      feeds.attention_mask = new ort.Tensor(
        'int64',
        new BigInt64Array(batchSize * CLIP_CONTEXT_LENGTH).fill(1n),
        [batchSize, CLIP_CONTEXT_LENGTH]
      );
    }
    let outMap: ort.InferenceSession.OnnxValueMapType | null = null;
    try {
      outMap = await activeState.session.run(feeds);
      const raw = outMap[activeState.outputName].data as Float32Array;
      const copied = new Float32Array(raw.length);
      copied.set(raw);
      return copied;
    } finally {
      disposeTensorMap(feeds);
      disposeTensorMap(outMap);
    }
  };

  let rawOut: Float32Array;
  try {
    rawOut = await runSerializedOnnx(() => runBatch(state));
  } catch (err) {
    if (state.isGpu && !textForceCpu) {
      await runSerializedOnnx(async () => {
        textForceCpu = true;
        if (textState && textState.session === state.session) {
          const prevSession = textState.session;
          textState = null;
          await releaseSessionSafe(prevSession);
        }
      });
      state = await ensureTextSession();
      rawOut = await runSerializedOnnx(() => runBatch(state));
    } else {
      throw err;
    }
  }

  const meanVec = new Float32Array(CLIP_EMBEDDING_DIM);
  for (let b = 0; b < batchSize; b++) {
    const start = b * CLIP_EMBEDDING_DIM;
    const single = l2NormalizeInPlace(rawOut.slice(start, start + CLIP_EMBEDDING_DIM));
    for (let d = 0; d < CLIP_EMBEDDING_DIM; d++) {
      meanVec[d] += single[d];
    }
  }
  l2NormalizeInPlace(meanVec);

  parentPort?.postMessage(
    {
      type: 'response',
      requestId,
      ok: true,
      vectorBuffer: meanVec.buffer,
      provider: `${state.providerLabel} [Worker]`,
    },
    [meanVec.buffer]
  );
}

// ─────────────────────────────────────────────────────────────
// Worker Message Dispatcher
// ─────────────────────────────────────────────────────────────

interface WorkerRequestMessage {
  requestId: number;
  action: 'warmup_vision' | 'embed_thumbnails' | 'embed_text_templates' | 'shutdown';
  items?: Array<{ fileId: number; thumbAbsPath: string }>;
  templates?: string[];
}

async function handleShutdown(): Promise<void> {
  isWorkerShuttingDown = true;
  abortActiveDownloads();

  const inFlightInits: Array<Promise<unknown>> = [];
  if (visionInitPromise) inFlightInits.push(visionInitPromise);
  if (textInitPromise) inFlightInits.push(textInitPromise);
  if (inFlightInits.length > 0) {
    await Promise.allSettled(inFlightInits);
  }

  await runSerializedOnnx(async () => {
    const prevVision = visionState?.session;
    const prevText = textState?.session;
    visionState = null;
    textState = null;
    tokenizerData = null;
    bpeCache.clear();
    await releaseSessionSafe(prevVision);
    await releaseSessionSafe(prevText);
  });
}

parentPort?.on('message', (msg: WorkerRequestMessage) => {
  void (async () => {
    try {
      if (msg.action === 'warmup_vision') {
        const st = await ensureVisionSession();
        parentPort?.postMessage({
          type: 'response',
          requestId: msg.requestId,
          ok: true,
          provider: `${st.providerLabel} [Worker]`,
          providerKey: st.providerKey,
          isGpu: st.isGpu,
        });
      } else if (msg.action === 'embed_thumbnails') {
        await handleEmbedThumbnails(msg.requestId, msg.items || []);
      } else if (msg.action === 'embed_text_templates') {
        await handleEmbedTextTemplates(msg.requestId, msg.templates || []);
      } else if (msg.action === 'shutdown') {
        await handleShutdown();
        parentPort?.postMessage({
          type: 'response',
          requestId: msg.requestId,
          ok: true,
        });
      } else {
        throw new Error(`Unknown worker action: ${String((msg as { action?: unknown }).action)}`);
      }
    } catch (err) {
      parentPort?.postMessage({
        type: 'response',
        requestId: msg.requestId,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  })();
});
