import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import * as ort from 'onnxruntime-node';

sharp.cache(false);

const SIGLIP2_SUBDIR = 'siglip2-base-patch16-384';
const SIGLIP2_INPUT_SIZE = 384;
const SIGLIP2_DIM = 768;
const SIGLIP2_MAX_SEQ_LEN = 64;
const SIGLIP2_VISION_MICRO_BATCH = 8; // Safe VRAM micro-batch for 384x384 ViT-B/16

type ProviderKey = 'cuda' | 'dml' | 'cpu';

const modelsDir = String(workerData?.modelsDir || '');
const modelDir = path.join(modelsDir, SIGLIP2_SUBDIR);
const visionModelPath = path.join(modelDir, 'vision_model.onnx');
const textModelPath = path.join(modelDir, 'text_model.onnx');
const tokenizerJsonPath = path.join(modelDir, 'tokenizer.json');

let visionSession: ort.InferenceSession | null = null;
let visionPromise: Promise<ort.InferenceSession> | null = null;
let visionForceCpu = false;
let textSession: ort.InferenceSession | null = null;
let textPromise: Promise<ort.InferenceSession> | null = null;
let isWorkerShuttingDown = false;

let visionInputName = 'pixel_values';
let visionOutputName = 'pooler_output';
let textInputName = 'input_ids';
let textOutputName = 'pooler_output';

let activeProviderKey: ProviderKey = 'cpu';
let activeProviderLabel = 'Uninitialized';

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

let onnxQueue: Promise<unknown> = Promise.resolve();
function runSerialized<T>(fn: () => Promise<T>): Promise<T> {
  const next = onnxQueue.then(fn, fn);
  onnxQueue = next.catch(() => {});
  return next;
}

// ─────────────────────────────────────────────────────────────
// Lightweight SentencePiece / Unigram-BPE Tokenizer (Gemma 256k vocab)
// ─────────────────────────────────────────────────────────────
interface LoadedTokenizer {
  vocab: Map<string, number>;
  mergesRank: Map<string, number>;
  eosId: number;
  padId: number;
  unkId: number;
  byteFallbackPrefix: boolean;
}

let cachedTokenizer: LoadedTokenizer | null = null;

function loadTokenizer(): LoadedTokenizer {
  if (cachedTokenizer) return cachedTokenizer;
  if (!fs.existsSync(tokenizerJsonPath)) {
    throw new Error(`SigLIP 2 tokenizer.json not found: ${tokenizerJsonPath}`);
  }
  const raw = JSON.parse(fs.readFileSync(tokenizerJsonPath, 'utf8')) as {
    model?: {
      vocab?: Record<string, number> | Array<[string, number]>;
      merges?: Array<string | [string, string]>;
    };
    added_tokens?: Array<{ id: number; content: string }>;
  };

  const vocab = new Map<string, number>();
  const rawVocab = raw.model?.vocab;
  if (Array.isArray(rawVocab)) {
    for (let i = 0; i < rawVocab.length; i++) {
      vocab.set(rawVocab[i][0], i);
    }
  } else if (rawVocab && typeof rawVocab === 'object') {
    for (const [tok, id] of Object.entries(rawVocab)) {
      vocab.set(tok, Number(id));
    }
  }
  if (Array.isArray(raw.added_tokens)) {
    for (const at of raw.added_tokens) {
      vocab.set(at.content, at.id);
    }
  }

  const mergesRank = new Map<string, number>();
  const rawMerges = raw.model?.merges;
  if (Array.isArray(rawMerges)) {
    for (let i = 0; i < rawMerges.length; i++) {
      const m = rawMerges[i];
      const key = Array.isArray(m) ? `${m[0]} ${m[1]}` : String(m);
      mergesRank.set(key, i);
    }
  }

  const eosId = vocab.get('<eos>') ?? vocab.get('</s>') ?? 1;
  const padId = vocab.get('<pad>') ?? 0;
  const unkId = vocab.get('<unk>') ?? 3;
  const byteFallbackPrefix = vocab.has('<0x20>');

  cachedTokenizer = { vocab, mergesRank, eosId, padId, unkId, byteFallbackPrefix };
  return cachedTokenizer;
}

function encodeTextToSiglip2Ids(text: string): BigInt64Array {
  const tok = loadTokenizer();
  // SigLIP 2 lowercases text and uses SentencePiece metaspace '▁'
  const cleaned = text.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
  const spText = cleaned ? `▁${cleaned.replace(/ /g, '▁')}` : '';

  const tokenIds: number[] = [];

  if (spText) {
    if (tok.mergesRank.size > 0) {
      // BPE merge encoding
      let symbols = Array.from(spText);
      while (symbols.length > 1) {
        let bestRank = Infinity;
        let bestIdx = -1;
        for (let i = 0; i < symbols.length - 1; i++) {
          const rank = tok.mergesRank.get(`${symbols[i]} ${symbols[i + 1]}`);
          if (rank !== undefined && rank < bestRank) {
            bestRank = rank;
            bestIdx = i;
          }
        }
        if (bestIdx < 0) break;
        symbols = [
          ...symbols.slice(0, bestIdx),
          symbols[bestIdx] + symbols[bestIdx + 1],
          ...symbols.slice(bestIdx + 2),
        ];
      }
      for (const sym of symbols) {
        const id = tok.vocab.get(sym);
        if (id !== undefined) {
          tokenIds.push(id);
        } else if (tok.byteFallbackPrefix) {
          const bytes = Buffer.from(sym, 'utf8');
          for (const b of bytes) {
            const hex = `<0x${b.toString(16).toUpperCase().padStart(2, '0')}>`;
            tokenIds.push(tok.vocab.get(hex) ?? tok.unkId);
          }
        } else {
          tokenIds.push(tok.unkId);
        }
      }
    } else {
      // Greedy longest-match fallback for unigram SentencePiece vocabs
      const chars = Array.from(spText);
      let idx = 0;
      while (idx < chars.length) {
        let matchedId: number | undefined;
        let matchedLen = 0;
        const maxLen = Math.min(24, chars.length - idx);
        for (let len = maxLen; len >= 1; len--) {
          const sub = chars.slice(idx, idx + len).join('');
          const id = tok.vocab.get(sub);
          if (id !== undefined) {
            matchedId = id;
            matchedLen = len;
            break;
          }
        }
        if (matchedId !== undefined) {
          tokenIds.push(matchedId);
          idx += matchedLen;
        } else {
          if (tok.byteFallbackPrefix) {
            const bytes = Buffer.from(chars[idx], 'utf8');
            for (const b of bytes) {
              const hex = `<0x${b.toString(16).toUpperCase().padStart(2, '0')}>`;
              tokenIds.push(tok.vocab.get(hex) ?? tok.unkId);
            }
          } else {
            tokenIds.push(tok.unkId);
          }
          idx++;
        }
      }
    }
  }

  // SigLIP 2 expects fixed 64-token sequence padded with eosId/padId (eos at end)
  const seq = new BigInt64Array(SIGLIP2_MAX_SEQ_LEN);
  const usable = Math.min(tokenIds.length, SIGLIP2_MAX_SEQ_LEN - 1);
  for (let i = 0; i < usable; i++) {
    seq[i] = BigInt(tokenIds[i]);
  }
  seq[usable] = BigInt(tok.eosId);
  for (let i = usable + 1; i < SIGLIP2_MAX_SEQ_LEN; i++) {
    seq[i] = BigInt(tok.padId);
  }
  return seq;
}

function l2NormalizeInPlace(vec: Float32Array): Float32Array {
  let sq = 0;
  for (let i = 0; i < vec.length; i++) sq += vec[i] * vec[i];
  const norm = Math.sqrt(sq);
  if (norm > 1e-12) {
    const inv = 1 / norm;
    for (let i = 0; i < vec.length; i++) vec[i] *= inv;
  }
  return vec;
}

function emitProviderState(): void {
  parentPort?.postMessage({
    type: 'provider_state',
    provider: activeProviderLabel,
    providerKey: activeProviderKey,
    isGpu: activeProviderKey === 'cuda' || activeProviderKey === 'dml',
    modelLoaded: Boolean(visionSession),
  });
}

async function ensureVisionSession(): Promise<ort.InferenceSession> {
  if (visionSession) return visionSession;
  if (visionPromise) return visionPromise;
  if (isWorkerShuttingDown) {
    throw new Error('SigLIP 2 worker is shutting down');
  }

  let created: Promise<ort.InferenceSession> | null = null;
  created = (async () => {
    try {
      if (!fs.existsSync(visionModelPath)) {
        throw new Error(`SigLIP 2 vision_model.onnx not found: ${visionModelPath}`);
      }
      const candidates: Array<{ key: ProviderKey; label: string }> = visionForceCpu
        ? [{ key: 'cpu', label: 'CPU (ONNX)' }]
        : [
            { key: 'dml', label: 'GPU (DirectML)' },
            { key: 'cpu', label: 'CPU (ONNX)' },
          ];
      let lastErr: unknown = null;
      for (const cand of candidates) {
        let s: ort.InferenceSession | null = null;
        try {
          const opts: ort.InferenceSession.SessionOptions =
            cand.key === 'dml'
              ? {
                  executionProviders: ['dml'],
                  enableMemPattern: false,
                  executionMode: 'sequential',
                  graphOptimizationLevel: 'all',
                }
              : { executionProviders: ['cpu'], graphOptimizationLevel: 'all' };

          s = await ort.InferenceSession.create(visionModelPath, opts);
          const inName = s.inputNames[0] || 'pixel_values';
          const outName =
            s.outputNames.find((n) => n.includes('pooler') || n.includes('embed')) ||
            s.outputNames[s.outputNames.length - 1] ||
            'pooler_output';

          // Warmup inference to validate DirectML/CPU kernel execution before caching session
          const warmTensor = new ort.Tensor(
            'float32',
            new Float32Array(3 * SIGLIP2_INPUT_SIZE * SIGLIP2_INPUT_SIZE),
            [1, 3, SIGLIP2_INPUT_SIZE, SIGLIP2_INPUT_SIZE]
          );
          let warmOut: ort.InferenceSession.OnnxValueMapType | null = null;
          let dimsValid = false;
          try {
            warmOut = await s.run({ [inName]: warmTensor });
            const outTensor = warmOut[outName] || Object.values(warmOut)[0];
            dimsValid = Boolean(outTensor && outTensor.data && (outTensor.data as Float32Array).length >= SIGLIP2_DIM);
          } finally {
            disposeTensorSafe(warmTensor);
            disposeTensorMap(warmOut);
          }
          if (!dimsValid) {
            await releaseSessionSafe(s);
            s = null;
            throw new Error('SigLIP 2 vision warmup returned unexpected output shape');
          }
          if (isWorkerShuttingDown) {
            await releaseSessionSafe(s);
            s = null;
            throw new Error('SigLIP 2 worker is shutting down');
          }

          visionInputName = inName;
          visionOutputName = outName;
          visionSession = s;
          activeProviderKey = cand.key;
          activeProviderLabel = cand.label;
          console.log(
            `[SigLIP2 Worker] Initialized vision_model.onnx using ${cand.label} (in=${visionInputName}, out=${visionOutputName})`
          );
          emitProviderState();
          return s;
        } catch (err) {
          if (s) {
            await releaseSessionSafe(s);
          }
          lastErr = err;
          console.warn(`[SigLIP2 Worker] Vision provider ${cand.key} failed:`, err);
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
    } finally {
      if (visionPromise === created) {
        visionPromise = null;
      }
    }
  })();

  visionPromise = created;
  return created;
}

async function ensureTextSession(): Promise<ort.InferenceSession> {
  if (textSession) return textSession;
  if (textPromise) return textPromise;
  if (isWorkerShuttingDown) {
    throw new Error('SigLIP 2 worker is shutting down');
  }

  let created: Promise<ort.InferenceSession> | null = null;
  created = (async () => {
    try {
      if (!fs.existsSync(textModelPath)) {
        throw new Error(`SigLIP 2 text_model.onnx not found: ${textModelPath}`);
      }
      loadTokenizer();
      // Run INT8 text encoder on CPU to keep GPU VRAM dedicated to vision/tagger inference
      const s = await ort.InferenceSession.create(textModelPath, {
        executionProviders: ['cpu'],
        graphOptimizationLevel: 'all',
      });
      if (isWorkerShuttingDown) {
        await releaseSessionSafe(s);
        throw new Error('SigLIP 2 worker is shutting down');
      }
      textInputName = s.inputNames[0] || 'input_ids';
      textOutputName =
        s.outputNames.find((n) => n.includes('pooler') || n.includes('embed')) ||
        s.outputNames[s.outputNames.length - 1] ||
        'pooler_output';
      textSession = s;
      console.log(
        `[SigLIP2 Worker] Initialized text_model.onnx on CPU (in=${textInputName}, out=${textOutputName})`
      );
      return s;
    } finally {
      if (textPromise === created) {
        textPromise = null;
      }
    }
  })();

  textPromise = created;
  return created;
}

async function preprocessThumbToSiglip2Tensor(thumbAbsPath: string): Promise<Float32Array> {
  const inputBuf = await fs.promises.readFile(thumbAbsPath);
  const { data } = await sharp(inputBuf, { failOn: 'none' })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .resize(SIGLIP2_INPUT_SIZE, SIGLIP2_INPUT_SIZE, {
      fit: 'fill',
      kernel: sharp.kernel.cubic,
    })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const plane = SIGLIP2_INPUT_SIZE * SIGLIP2_INPUT_SIZE;
  const out = new Float32Array(3 * plane);
  // mean = 0.5, std = 0.5 => (pixel / 255 - 0.5) / 0.5 = pixel / 127.5 - 1.0
  const inv127_5 = 1 / 127.5;
  for (let i = 0; i < plane; i++) {
    const base = i * 3;
    out[i] = data[base] * inv127_5 - 1.0;
    out[plane + i] = data[base + 1] * inv127_5 - 1.0;
    out[2 * plane + i] = data[base + 2] * inv127_5 - 1.0;
  }
  return out;
}

async function embedVisionBatch(
  items: Array<{ fileId: number; thumbAbsPath: string }>
): Promise<Array<{ fileId: number; embedding: Float32Array }>> {
  let s = await ensureVisionSession();
  const plane = 3 * SIGLIP2_INPUT_SIZE * SIGLIP2_INPUT_SIZE;
  const results: Array<{ fileId: number; embedding: Float32Array }> = [];

  for (let start = 0; start < items.length; start += SIGLIP2_VISION_MICRO_BATCH) {
    const chunk = items.slice(start, start + SIGLIP2_VISION_MICRO_BATCH);
    const prepared: Array<{ fileId: number; tensor: Float32Array }> = [];
    for (const item of chunk) {
      try {
        const tensor = await preprocessThumbToSiglip2Tensor(item.thumbAbsPath);
        prepared.push({ fileId: item.fileId, tensor });
      } catch (err) {
        console.warn(`[SigLIP2 Worker] Skipped thumbnail for file ${item.fileId}:`, err);
      }
    }
    if (prepared.length === 0) continue;

    const batchSize = prepared.length;
    const batchData = new Float32Array(batchSize * plane);
    for (let b = 0; b < batchSize; b++) {
      batchData.set(prepared[b].tensor, b * plane);
    }

    const runChunkOnSession = async (activeSession: ort.InferenceSession): Promise<Float32Array> => {
      const inputTensor = new ort.Tensor('float32', batchData, [
        batchSize,
        3,
        SIGLIP2_INPUT_SIZE,
        SIGLIP2_INPUT_SIZE,
      ]);
      let outMap: ort.InferenceSession.OnnxValueMapType | null = null;
      try {
        outMap = await activeSession.run({ [visionInputName]: inputTensor });
        const outTensor = outMap[visionOutputName] || Object.values(outMap)[0];
        const raw = outTensor.data as Float32Array;
        const copied = new Float32Array(raw.length);
        copied.set(raw);
        return copied;
      } finally {
        disposeTensorSafe(inputTensor);
        disposeTensorMap(outMap);
      }
    };

    let raw: Float32Array;
    try {
      raw = await runSerialized(() => runChunkOnSession(s));
    } catch (err) {
      if (activeProviderKey !== 'cpu' && !visionForceCpu) {
        console.warn('[SigLIP2 Worker] Vision GPU inference error; falling back to CPU:', err);
        const failedSession = s;
        await runSerialized(async () => {
          visionForceCpu = true;
          if (visionSession === failedSession) {
            visionSession = null;
            await releaseSessionSafe(failedSession);
          }
        });
        s = await ensureVisionSession();
        raw = await runSerialized(() => runChunkOnSession(s));
      } else {
        throw err;
      }
    }

    const dim = Math.floor(raw.length / batchSize);
    for (let b = 0; b < batchSize; b++) {
      const vec = new Float32Array(dim);
      vec.set(raw.subarray(b * dim, (b + 1) * dim));
      l2NormalizeInPlace(vec);
      if (vec.length === SIGLIP2_DIM) {
        results.push({ fileId: prepared[b].fileId, embedding: vec });
      }
    }
  }

  return results;
}

async function embedTextTemplates(templates: string[]): Promise<Float32Array> {
  const s = await ensureTextSession();
  const valid = templates.map((t) => t.trim()).filter(Boolean);
  if (valid.length === 0) {
    return new Float32Array(SIGLIP2_DIM);
  }

  const batchSize = valid.length;
  const idsBuf = new BigInt64Array(batchSize * SIGLIP2_MAX_SEQ_LEN);
  for (let b = 0; b < batchSize; b++) {
    idsBuf.set(encodeTextToSiglip2Ids(valid[b]), b * SIGLIP2_MAX_SEQ_LEN);
  }

  const feeds: Record<string, ort.Tensor> = {
    [textInputName]: new ort.Tensor('int64', idsBuf, [batchSize, SIGLIP2_MAX_SEQ_LEN]),
  };
  if (s.inputNames.includes('attention_mask')) {
    const mask = new BigInt64Array(batchSize * SIGLIP2_MAX_SEQ_LEN).fill(1n);
    feeds.attention_mask = new ort.Tensor('int64', mask, [batchSize, SIGLIP2_MAX_SEQ_LEN]);
  }

  return runSerialized(async () => {
    let outMap: ort.InferenceSession.OnnxValueMapType | null = null;
    try {
      outMap = await s.run(feeds);
      const outTensor = outMap[textOutputName] || Object.values(outMap)[0];
      const raw = outTensor.data as Float32Array;
      const dim = Math.floor(raw.length / batchSize);

      const avg = new Float32Array(dim);
      for (let b = 0; b < batchSize; b++) {
        const v = new Float32Array(dim);
        v.set(raw.subarray(b * dim, (b + 1) * dim));
        l2NormalizeInPlace(v);
        for (let d = 0; d < dim; d++) avg[d] += v[d];
      }
      return l2NormalizeInPlace(avg);
    } finally {
      disposeTensorMap(feeds);
      disposeTensorMap(outMap);
    }
  });
}

if (parentPort) {
  parentPort.on('message', async (msg: Record<string, unknown>) => {
    const requestId = Number(msg.requestId);
    try {
      if (msg.type === 'warmup_vision') {
        await ensureVisionSession();
        parentPort!.postMessage({
          type: 'response',
          requestId,
          ok: true,
          provider: activeProviderLabel,
          isGpu: activeProviderKey === 'cuda' || activeProviderKey === 'dml',
        });
        return;
      }

      if (msg.type === 'embed_vision') {
        const items = (msg.items as Array<{ fileId: number; thumbAbsPath: string }>) || [];
        const embedded = await embedVisionBatch(items);
        const fileIds = new Int32Array(embedded.length);
        const flat = new Float32Array(embedded.length * SIGLIP2_DIM);
        for (let i = 0; i < embedded.length; i++) {
          fileIds[i] = embedded[i].fileId;
          flat.set(embedded[i].embedding, i * SIGLIP2_DIM);
        }
        parentPort!.postMessage(
          {
            type: 'response',
            requestId,
            ok: true,
            count: embedded.length,
            fileIds: fileIds.buffer,
            vectors: flat.buffer,
            provider: activeProviderLabel,
            isGpu: activeProviderKey === 'cuda' || activeProviderKey === 'dml',
          },
          [fileIds.buffer as ArrayBuffer, flat.buffer as ArrayBuffer]
        );
        return;
      }

      if (msg.type === 'embed_text') {
        const templates = (msg.templates as string[]) || [];
        const vec = await embedTextTemplates(templates);
        parentPort!.postMessage(
          {
            type: 'response',
            requestId,
            ok: true,
            vector: vec.buffer,
            provider: 'SigLIP 2 Multilingual (CPU INT8)',
          },
          [vec.buffer as ArrayBuffer]
        );
        return;
      }

      if (msg.type === 'shutdown') {
        isWorkerShuttingDown = true;
        const inFlightInits: Array<Promise<unknown>> = [];
        if (visionPromise) inFlightInits.push(visionPromise);
        if (textPromise) inFlightInits.push(textPromise);
        if (inFlightInits.length > 0) {
          await Promise.allSettled(inFlightInits);
        }
        await runSerialized(async () => {
          const prevVision = visionSession;
          const prevText = textSession;
          visionSession = null;
          textSession = null;
          cachedTokenizer = null;
          await releaseSessionSafe(prevVision);
          await releaseSessionSafe(prevText);
        });
        parentPort!.postMessage({
          type: 'response',
          requestId,
          ok: true,
        });
        return;
      }

      throw new Error(`Unknown siglip2Worker message type: ${String(msg.type)}`);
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
