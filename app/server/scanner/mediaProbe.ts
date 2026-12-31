import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import exifReader from 'exif-reader';
import { runFfmpegVideoWithCudaFallback } from '../ffmpegGpu.ts';
import { THUMBNAILS_DIR, PREVIEWS_DIR } from '../paths.ts';
import { renderPdfFirstPageThumbnail } from '../pdfUtils.ts';
import {
  processStandardImageInWorker,
  processHeicFallbackInWorker,
} from '../mediaWorkerClient.ts';

// Windows 環境でのファイル排他ロック (EPERM / EBUSY) を防止するため libvips キャッシュを無効化
sharp.cache(false);

const execFileAsync = promisify(execFile);

/**
 * Windows環境でのプロセス終了直後の瞬間的なファイルロック(EBUSY/EPERM)を考慮し、一時ファイルを確実に削除する
 */
export async function safeUnlinkWithRetry(filePath: string, retries = 3): Promise<void> {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      await fs.promises.unlink(filePath);
      return;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ENOENT') return;
      if ((code === 'EBUSY' || code === 'EPERM') && attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 60 * (attempt + 1)));
        continue;
      }
      return;
    }
  }
}

/**
 * ffmpeg の出力を同一拡張子の一時ファイルへ書き込み、サイズ検証後に原子リネームして
 * try ... finally で一時ファイルを確実に破棄する共通ヘルパー
 */
export async function runFfmpegToTempFile(
  argsWithoutOutput: string[],
  destPath: string,
  timeoutMs = 30000
): Promise<void> {
  const parsed = path.parse(destPath);
  const ext = parsed.ext || '.webp';
  const rand = Math.random().toString(36).slice(2, 8);
  const tmpPath = path.join(
    parsed.dir,
    `${parsed.name}.tmp_${process.pid}_${Date.now()}_${rand}${ext}`
  );

  try {
    await execFileAsync('ffmpeg', [...argsWithoutOutput, tmpPath], {
      timeout: timeoutMs,
      windowsHide: true,
    });
    const st = await fs.promises.stat(tmpPath).catch(() => null);
    if (!st || st.size <= 0) {
      throw new Error(`ffmpeg produced empty output for ${destPath}`);
    }
    await fs.promises.rename(tmpPath, destPath);
  } finally {
    await safeUnlinkWithRetry(tmpPath);
  }
}

const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.avif',
  '.bmp',
  '.tiff',
  '.tif',
  '.heic',
  '.heif',
]);

const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.m4v',
  '.mkv',
  '.webm',
  '.avi',
  '.ts',
  '.wmv',
  '.flv',
]);

const PDF_EXTENSIONS = new Set(['.pdf']);

export function isAnimatedImage(filePath: string, ext: string): boolean {
  const lower = ext.toLowerCase();
  if (lower === '.gif') return true;
  if (lower === '.webp') {
    try {
      const fd = fs.openSync(filePath, 'r');
      try {
        const buf = Buffer.alloc(64);
        fs.readSync(fd, buf, 0, 64, 0);
        const str = buf.toString('latin1');
        return str.includes('ANIM') || (str.includes('VP8X') && Boolean(buf[20] & 0x02));
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return false;
    }
  }
  return false;
}

export function getMediaType(ext: string): 'image' | 'video' | 'pdf' | null {
  const lower = ext.toLowerCase();
  if (IMAGE_EXTENSIONS.has(lower)) return 'image';
  if (VIDEO_EXTENSIONS.has(lower)) return 'video';
  if (PDF_EXTENSIONS.has(lower)) return 'pdf';
  return null;
}

/**
 * Detects and ignores Jellyfin-generated metadata artwork (posters, backdrops, thumbs, actors)
 * so they do not pollute the gallery as separate photos alongside video files.
 */
export function isJellyfinArtworkOrMetadata(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase();
  const filename = path.basename(normalized);

  if (
    normalized.includes('/.actors/') ||
    normalized.includes('/extrafanart/') ||
    normalized.includes('/extrathumbs/')
  ) {
    return true;
  }

  const exactNames = new Set([
    'poster.jpg',
    'poster.jpeg',
    'poster.png',
    'poster.webp',
    'cover.jpg',
    'cover.jpeg',
    'cover.png',
    'cover.webp',
    'folder.jpg',
    'folder.jpeg',
    'folder.png',
    'folder.webp',
    'banner.jpg',
    'banner.jpeg',
    'banner.png',
    'banner.webp',
    'backdrop.jpg',
    'backdrop.jpeg',
    'backdrop.png',
    'backdrop.webp',
    'fanart.jpg',
    'fanart.jpeg',
    'fanart.png',
    'fanart.webp',
    'landscape.jpg',
    'landscape.jpeg',
    'landscape.png',
    'landscape.webp',
    'logo.png',
    'clearlogo.png',
    'disc.png',
    'theme.mp3',
  ]);
  if (exactNames.has(filename)) return true;

  if (
    /-(poster|thumb|fanart|backdrop|landscape|banner)\.(jpg|jpeg|png|webp)$/i.test(filename) ||
    /^season\d+(-(poster|banner|fanart|backdrop))?\.(jpg|jpeg|png|webp)$/i.test(filename)
  ) {
    return true;
  }

  return false;
}

/**
 * Computes full streaming SHA-256 for a file.
 */
export function calculateFileHash(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', (err) => reject(err));
  });
}

/**
 * Computes deterministic content hash:
 * - Full streaming SHA-256 for images and files <= 64MB.
 * - Fast deterministic fingerprint (head/middle/tail SHA-256 + size) for large videos > 64MB to prevent HDD thrashing.
 */
export async function getOrComputeContentHash(
  filePath: string,
  fileSize: number
): Promise<string> {
  if (fileSize <= 64 * 1024 * 1024) {
    try {
      return await calculateFileHash(filePath);
    } catch {
      return computeFastFingerprint(filePath, fileSize);
    }
  }
  return computeFastFingerprint(filePath, fileSize);
}

/**
 * Computes a fast, deterministic fingerprint (partial SHA-256 + file size)
 * so large videos (1GB+) hash in <2ms while maintaining uniqueness across moves/renames.
 */
export function computeFastFingerprint(filePath: string, fileSize: number): string {
  const CHUNK_SIZE = 65536; // 64KB
  const hash = crypto.createHash('sha256');
  hash.update(`size:${fileSize}:`);

  const fd = fs.openSync(filePath, 'r');
  try {
    if (fileSize <= CHUNK_SIZE * 3) {
      const buf = Buffer.allocUnsafe(fileSize);
      const bytesRead = fs.readSync(fd, buf, 0, fileSize, 0);
      hash.update(buf.subarray(0, bytesRead));
    } else {
      const buf = Buffer.allocUnsafe(CHUNK_SIZE);
      let bytesRead = fs.readSync(fd, buf, 0, CHUNK_SIZE, 0);
      hash.update(buf.subarray(0, bytesRead));
      const midOffset = Math.floor(fileSize / 2) - Math.floor(CHUNK_SIZE / 2);
      bytesRead = fs.readSync(fd, buf, 0, CHUNK_SIZE, midOffset);
      hash.update(buf.subarray(0, bytesRead));
      const tailOffset = Math.max(0, fileSize - CHUNK_SIZE);
      bytesRead = fs.readSync(fd, buf, 0, CHUNK_SIZE, tailOffset);
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').slice(0, 32);
}

const MIN_VALID_TIMESTAMP_MS = Date.UTC(1975, 0, 1);

export function isValidTimestampMs(ms: number): boolean {
  if (!Number.isFinite(ms) || ms < MIN_VALID_TIMESTAMP_MS) return false;
  return ms <= Date.now() + 48 * 60 * 60 * 1000;
}

export function parseMediaDateToIso(raw: unknown): string | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    const ms = raw.getTime();
    return isValidTimestampMs(ms) ? raw.toISOString() : null;
  }
  if (typeof raw === 'number') {
    return isValidTimestampMs(raw) ? new Date(raw).toISOString() : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const normalized = /^\d{4}:\d{2}:\d{2}\s+\d{2}:\d{2}:\d{2}/.test(trimmed)
      ? trimmed.replace(/^(\d{4}):(\d{2}):(\d{2})\s+/, '$1-$2-$3T')
      : trimmed;
    const parsed = new Date(normalized);
    const ms = parsed.getTime();
    return isValidTimestampMs(ms) ? parsed.toISOString() : null;
  }
  return null;
}

export async function extractImageTakenAt(filePath: string): Promise<string | null> {
  try {
    const meta = await sharp(filePath, { failOn: 'none' }).metadata();
    if (!meta.exif || meta.exif.length === 0) return null;
    const parsed = exifReader(meta.exif) as {
      Photo?: { DateTimeOriginal?: unknown; DateTimeDigitized?: unknown };
      Image?: { DateTime?: unknown };
    };
    return (
      parseMediaDateToIso(parsed?.Photo?.DateTimeOriginal) ||
      parseMediaDateToIso(parsed?.Photo?.DateTimeDigitized) ||
      parseMediaDateToIso(parsed?.Image?.DateTime) ||
      null
    );
  } catch {
    return null;
  }
}

export async function processImageFile(
  filePath: string,
  ext: string,
  fileHash: string
): Promise<{
  width: number;
  height: number;
  aspectRatio: number;
  thumbnailPath: string;
  previewPath: string | null;
}> {
  const thumbFilename = `${fileHash}.webp`;
  const thumbAbsPath = path.join(THUMBNAILS_DIR, thumbFilename);
  const isHeic = ext.toLowerCase() === '.heic' || ext.toLowerCase() === '.heif';
  const previewFilename = isHeic ? `${fileHash}_preview.webp` : null;
  const previewAbsPath = previewFilename ? path.join(PREVIEWS_DIR, previewFilename) : null;

  let width = 800;
  let height = 600;

  try {
    if (isHeic) {
      try {
        if (!fs.existsSync(thumbAbsPath)) {
          await runFfmpegToTempFile(
            ['-y', '-i', filePath, '-vf', "scale='min(480,iw)':-1", '-vframes', '1', '-quality', '80'],
            thumbAbsPath,
            30000
          );
        }
        if (previewAbsPath && !fs.existsSync(previewAbsPath)) {
          await runFfmpegToTempFile(
            ['-y', '-i', filePath, '-vf', "scale='min(1920,iw)':-1", '-vframes', '1', '-quality', '85'],
            previewAbsPath,
            30000
          );
        }
        if (fs.existsSync(thumbAbsPath)) {
          const thumbBuf = await fs.promises.readFile(thumbAbsPath);
          const meta = await sharp(thumbBuf, { failOn: 'none' }).metadata();
          if (meta.width && meta.height) {
            width = meta.width;
            height = meta.height;
          }
        }
      } catch {
        const heicMeta = await processHeicFallbackInWorker(
          filePath,
          thumbAbsPath,
          previewAbsPath
        );
        width = heicMeta.width;
        height = heicMeta.height;
      }
    } else {
      const stdMeta = await processStandardImageInWorker(filePath, thumbAbsPath);
      width = stdMeta.width;
      height = stdMeta.height;
    }
  } catch (err) {
    console.warn(`[Scanner] Thumbnail generation warning for ${filePath}:`, err);
  }

  const aspectRatio = height > 0 ? Number((width / height).toFixed(4)) : 1.0;
  return {
    width,
    height,
    aspectRatio,
    thumbnailPath: thumbFilename,
    previewPath: previewFilename,
  };
}

export async function processVideoFile(
  filePath: string,
  fileHash: string
): Promise<{
  width: number;
  height: number;
  aspectRatio: number;
  duration: number;
  thumbnailPath: string;
  takenAt: string | null;
}> {
  const thumbFilename = `${fileHash}.webp`;
  const thumbAbsPath = path.join(THUMBNAILS_DIR, thumbFilename);

  let width = 1280;
  let height = 720;
  let duration = 0;
  let takenAt: string | null = null;

  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height,duration:format=duration:format_tags=creation_time:stream_tags=creation_time',
        '-of',
        'json',
        filePath,
      ],
      { timeout: 20000, windowsHide: true }
    );
    const info = JSON.parse(stdout);
    const stream = info?.streams?.[0];
    if (stream?.width) width = Number(stream.width);
    if (stream?.height) height = Number(stream.height);
    const rawDuration = stream?.duration ?? info?.format?.duration;
    if (rawDuration && !Number.isNaN(Number(rawDuration))) {
      duration = Number(Number(rawDuration).toFixed(2));
    }
    const rawCreationTime =
      info?.format?.tags?.creation_time ?? stream?.tags?.creation_time ?? null;
    takenAt = parseMediaDateToIso(rawCreationTime);
  } catch (err) {
    console.warn(`[Scanner] ffprobe metadata warning for ${filePath}:`, err);
  }

  if (!fs.existsSync(thumbAbsPath)) {
    const seekSec = duration > 4 ? Math.min(3, Math.floor(duration * 0.15)) : 0;
    try {
      await runFfmpegVideoWithCudaFallback(
        (useCuda) => [
          '-y',
          ...(useCuda ? ['-hwaccel', 'cuda'] : []),
          '-ss',
          String(seekSec),
          '-i',
          filePath,
          '-vf',
          "scale='min(480,iw)':-1",
          '-vframes',
          '1',
          '-quality',
          '80',
        ],
        thumbAbsPath,
        30000
      );
    } catch (err) {
      console.warn(`[Scanner] ffmpeg video thumbnail warning for ${filePath}:`, err);
    }
  }

  const aspectRatio = height > 0 ? Number((width / height).toFixed(4)) : 1.7778;
  return {
    width,
    height,
    aspectRatio,
    duration,
    thumbnailPath: thumbFilename,
    takenAt,
  };
}

export async function processPdfFile(
  filePath: string,
  fileHash: string
): Promise<{
  width: number;
  height: number;
  aspectRatio: number;
  pageCount: number;
  thumbnailPath: string;
  previewPath: string | null;
}> {
  const thumbFilename = `${fileHash}.webp`;
  const thumbAbsPath = path.join(THUMBNAILS_DIR, thumbFilename);
  const previewFilename = `${fileHash}_preview.webp`;
  const previewAbsPath = path.join(PREVIEWS_DIR, previewFilename);

  let width = 800;
  let height = 1131;
  let pageCount = 0;

  try {
    const rendered = await renderPdfFirstPageThumbnail(filePath, thumbAbsPath, previewAbsPath);
    width = rendered.width;
    height = rendered.height;
    pageCount = rendered.pageCount;
  } catch (err) {
    console.warn(`[Scanner] PDF thumbnail/metadata warning for ${filePath}:`, err);
  }

  const aspectRatio = height > 0 ? Number((width / height).toFixed(4)) : 0.7073;
  return {
    width,
    height,
    aspectRatio,
    pageCount,
    thumbnailPath: thumbFilename,
    previewPath: fs.existsSync(previewAbsPath) ? previewFilename : null,
  };
}

export function walkDirectoryRecursive(dirPath: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dirPath)) return results;

  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDirectoryRecursive(fullPath));
    } else if (entry.isFile()) {
      if (isJellyfinArtworkOrMetadata(fullPath)) continue;
      if (getMediaType(path.extname(entry.name))) {
        results.push(fullPath);
      }
    }
  }
  return results;
}

export const yieldEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export async function walkDirectoryRecursiveAsync(dirPath: string): Promise<string[]> {
  const results: string[] = [];
  if (!fs.existsSync(dirPath)) return results;

  const stack: string[] = [dirPath];
  let visitedDirs = 0;

  while (stack.length > 0) {
    const currentDir = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
      } else if (entry.isFile()) {
        if (isJellyfinArtworkOrMetadata(fullPath)) continue;
        if (getMediaType(path.extname(entry.name))) {
          results.push(fullPath);
        }
      }
    }

    if (++visitedDirs % 20 === 0) {
      await yieldEventLoop();
    }
  }

  return results;
}
