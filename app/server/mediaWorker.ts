import { parentPort } from 'node:worker_threads';
import fs from 'node:fs';
import sharp from 'sharp';

// Windows 環境でのファイル排他ロック (EPERM / EBUSY) を防止
sharp.cache(false);

const MAX_MEDIA_WORKER_CONCURRENCY = 2;

interface ProcessImageMessage {
  type: 'process_standard_image' | 'process_heic_fallback' | 'shutdown';
  requestId: number;
  filePath?: string;
  thumbAbsPath?: string;
  previewAbsPath?: string | null;
}

function isNonEmptyFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).size > 0;
  } catch {
    return false;
  }
}

async function writeFileAtomic(destPath: string, data: Buffer): Promise<void> {
  const tmpPath = `${destPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  let renamed = false;
  try {
    await fs.promises.writeFile(tmpPath, data);
    await fs.promises.rename(tmpPath, destPath);
    renamed = true;
  } catch (err) {
    if (!renamed && isNonEmptyFile(destPath)) {
      return;
    }
    throw err;
  } finally {
    if (!renamed) {
      try {
        if (fs.existsSync(tmpPath)) {
          await fs.promises.unlink(tmpPath);
        }
      } catch {
        // ignore temp cleanup failure
      }
    }
  }
}

async function handleStandardImage(msg: ProcessImageMessage): Promise<{
  width: number;
  height: number;
}> {
  const filePath = String(msg.filePath || '');
  const thumbAbsPath = String(msg.thumbAbsPath || '');
  const fileBuf = await fs.promises.readFile(filePath);
  const image = sharp(fileBuf, { failOn: 'none' });
  const meta = await image.metadata();
  let width = meta.width || 800;
  let height = meta.height || 600;
  if (meta.orientation && meta.orientation >= 5 && meta.orientation <= 8) {
    [width, height] = [height, width];
  }

  if (!isNonEmptyFile(thumbAbsPath)) {
    const thumbBuf = await image
      .rotate()
      .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    await writeFileAtomic(thumbAbsPath, thumbBuf);
  }

  return { width, height };
}

async function handleHeicFallback(msg: ProcessImageMessage): Promise<{
  width: number;
  height: number;
}> {
  const filePath = String(msg.filePath || '');
  const thumbAbsPath = String(msg.thumbAbsPath || '');
  const heicConvert = (await import('heic-convert')).default;
  const inputBuffer = await fs.promises.readFile(filePath);
  const outputBuffer = await heicConvert({
    buffer: inputBuffer,
    format: 'JPEG',
    quality: 0.9,
  });
  const img = sharp(Buffer.from(outputBuffer), { failOn: 'none' });
  const meta = await img.metadata();
  const width = meta.width || 800;
  const height = meta.height || 600;

  if (!isNonEmptyFile(thumbAbsPath)) {
    const thumbBuf = await img
      .clone()
      .rotate()
      .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    await writeFileAtomic(thumbAbsPath, thumbBuf);
  }
  if (msg.previewAbsPath && !isNonEmptyFile(msg.previewAbsPath)) {
    const prevBuf = await img
      .clone()
      .rotate()
      .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 86 })
      .toBuffer();
    await writeFileAtomic(msg.previewAbsPath, prevBuf);
  }

  return { width, height };
}

let activeTasks = 0;
let shuttingDown = false;
const queuedTasks: Array<{
  msg: ProcessImageMessage;
  run: () => void;
}> = [];
const drainWaiters: Array<() => void> = [];

function notifyDrainedIfIdle(): void {
  if (activeTasks === 0 && queuedTasks.length === 0) {
    while (drainWaiters.length > 0) {
      drainWaiters.shift()!();
    }
  }
}

function waitForActiveTasksToDrain(): Promise<void> {
  if (activeTasks === 0) return Promise.resolve();
  return new Promise((resolve) => {
    drainWaiters.push(resolve);
  });
}

function pumpQueue(): void {
  while (!shuttingDown && activeTasks < MAX_MEDIA_WORKER_CONCURRENCY && queuedTasks.length > 0) {
    const next = queuedTasks.shift()!;
    next.run();
  }
  notifyDrainedIfIdle();
}

if (parentPort) {
  parentPort.on('message', (msg: ProcessImageMessage) => {
    if (msg.type === 'shutdown') {
      shuttingDown = true;
      while (queuedTasks.length > 0) {
        const dropped = queuedTasks.shift()!;
        parentPort!.postMessage({
          type: 'response',
          requestId: dropped.msg.requestId,
          ok: false,
          error: 'Media worker is shutting down',
        });
      }
      void waitForActiveTasksToDrain().finally(() => {
        parentPort!.postMessage({
          type: 'response',
          requestId: msg.requestId,
          ok: true,
        });
      });
      return;
    }

    if (shuttingDown) {
      parentPort!.postMessage({
        type: 'response',
        requestId: msg.requestId,
        ok: false,
        error: 'Media worker is shutting down',
      });
      return;
    }

    const execute = () => {
      activeTasks++;
      void (async () => {
        try {
          const result =
            msg.type === 'process_heic_fallback'
              ? await handleHeicFallback(msg)
              : await handleStandardImage(msg);
          parentPort!.postMessage({
            type: 'response',
            requestId: msg.requestId,
            ok: true,
            width: result.width,
            height: result.height,
          });
        } catch (err: unknown) {
          const error = err instanceof Error ? err.message : String(err);
          parentPort!.postMessage({
            type: 'response',
            requestId: msg.requestId,
            ok: false,
            error,
          });
        } finally {
          activeTasks--;
          pumpQueue();
        }
      })();
    };

    if (activeTasks < MAX_MEDIA_WORKER_CONCURRENCY) {
      execute();
    } else {
      queuedTasks.push({ msg, run: execute });
    }
  });
}
