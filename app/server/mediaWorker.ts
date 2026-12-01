import { parentPort } from 'node:worker_threads';
import fs from 'node:fs';
import sharp from 'sharp';

// Windows 環境でのファイル排他ロック (EPERM / EBUSY) を防止
sharp.cache(false);

interface ProcessImageMessage {
  type: 'process_standard_image' | 'process_heic_fallback';
  requestId: number;
  filePath: string;
  thumbAbsPath: string;
  previewAbsPath?: string | null;
}

async function handleStandardImage(msg: ProcessImageMessage): Promise<{
  width: number;
  height: number;
}> {
  const fileBuf = await fs.promises.readFile(msg.filePath);
  const image = sharp(fileBuf, { failOn: 'none' });
  const meta = await image.metadata();
  let width = meta.width || 800;
  let height = meta.height || 600;
  if (meta.orientation && meta.orientation >= 5 && meta.orientation <= 8) {
    [width, height] = [height, width];
  }

  if (!fs.existsSync(msg.thumbAbsPath)) {
    const thumbBuf = await image
      .rotate()
      .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    await fs.promises.writeFile(msg.thumbAbsPath, thumbBuf);
  }

  return { width, height };
}

async function handleHeicFallback(msg: ProcessImageMessage): Promise<{
  width: number;
  height: number;
}> {
  const heicConvert = (await import('heic-convert')).default;
  const inputBuffer = await fs.promises.readFile(msg.filePath);
  const outputBuffer = await heicConvert({
    buffer: inputBuffer,
    format: 'JPEG',
    quality: 0.9,
  });
  const img = sharp(Buffer.from(outputBuffer), { failOn: 'none' });
  const meta = await img.metadata();
  const width = meta.width || 800;
  const height = meta.height || 600;

  if (!fs.existsSync(msg.thumbAbsPath)) {
    const thumbBuf = await img
      .clone()
      .rotate()
      .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    await fs.promises.writeFile(msg.thumbAbsPath, thumbBuf);
  }
  if (msg.previewAbsPath && !fs.existsSync(msg.previewAbsPath)) {
    const prevBuf = await img
      .clone()
      .rotate()
      .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 86 })
      .toBuffer();
    await fs.promises.writeFile(msg.previewAbsPath, prevBuf);
  }

  return { width, height };
}

if (parentPort) {
  parentPort.on('message', async (msg: ProcessImageMessage) => {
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
    }
  });
}
