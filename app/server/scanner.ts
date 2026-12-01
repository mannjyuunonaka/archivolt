import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runFfmpegVideoWithCudaFallback } from './ffmpegGpu.ts';
import sharp from 'sharp';
import chokidar, { type FSWatcher } from 'chokidar';
import {
  db,
  deleteFileRecordsInChunks,
  getOrphanDbStats,
  checkpointWal,
  type OrphanDbStats,
} from './db.ts';

// Windows 環境でのファイル排他ロック (EPERM / EBUSY) を防止するため libvips キャッシュを無効化
sharp.cache(false);
import {
  DB_PATH,
  THUMBNAILS_DIR,
  PREVIEWS_DIR,
  TRASH_DIR,
  ICLOUD_PHOTOS_DIR,
  JELLYFIN_VIDEOS_DIR,
  INBOX_DIR,
  resolvePortableFolderPath,
  toPortableFolderPath,
  normalizeSlashes,
} from './paths.ts';
import { renderPdfFirstPageThumbnail } from './pdfUtils.ts';
import {
  processStandardImageInWorker,
  processHeicFallbackInWorker,
} from './mediaWorkerClient.ts';
import {
  startTrackedTask,
  updateTrackedTask,
  finishTrackedTask,
  recordTaskError,
  clearTaskError,
} from './statusTracker.ts';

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
  const tmpPath = path.join(parsed.dir, `${parsed.name}.tmp_${process.pid}_${Date.now()}_${rand}${ext}`);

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
      const buf = Buffer.alloc(64);
      fs.readSync(fd, buf, 0, 64, 0);
      fs.closeSync(fd);
      const str = buf.toString('latin1');
      return str.includes('ANIM') || (str.includes('VP8X') && Boolean(buf[20] & 0x02));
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

  // Ignore Jellyfin hidden actor photos and extra fanart folders
  if (
    normalized.includes('/.actors/') ||
    normalized.includes('/extrafanart/') ||
    normalized.includes('/extrathumbs/')
  ) {
    return true;
  }

  // Exact matches for Jellyfin artwork filenames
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

  // Pattern matches: <video>-poster.jpg, <video>-thumb.jpg, <video>-fanart.jpg, etc.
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
export async function getOrComputeContentHash(filePath: string, fileSize: number): Promise<string> {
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
      // Head
      let bytesRead = fs.readSync(fd, buf, 0, CHUNK_SIZE, 0);
      hash.update(buf.subarray(0, bytesRead));
      // Middle
      const midOffset = Math.floor(fileSize / 2) - Math.floor(CHUNK_SIZE / 2);
      bytesRead = fs.readSync(fd, buf, 0, CHUNK_SIZE, midOffset);
      hash.update(buf.subarray(0, bytesRead));
      // Tail
      const tailOffset = Math.max(0, fileSize - CHUNK_SIZE);
      bytesRead = fs.readSync(fd, buf, 0, CHUNK_SIZE, tailOffset);
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').slice(0, 32);
}

async function processImageFile(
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
      // Try ffmpeg first for rapid HEIC decoding on Windows, fallback to heic-convert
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
      // 専用 mediaWorker スレッド上で sharp デコード・サムネイル生成を実行（Express メインスレッド非ブロック）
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

async function processVideoFile(
  filePath: string,
  fileHash: string
): Promise<{
  width: number;
  height: number;
  aspectRatio: number;
  duration: number;
  thumbnailPath: string;
}> {
  const thumbFilename = `${fileHash}.webp`;
  const thumbAbsPath = path.join(THUMBNAILS_DIR, thumbFilename);

  let width = 1280;
  let height = 720;
  let duration = 0;

  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height,duration:format=duration',
        '-of',
        'json',
        filePath,
      ],
      { timeout: 20000 }
    );
    const info = JSON.parse(stdout);
    const stream = info?.streams?.[0];
    if (stream?.width) width = Number(stream.width);
    if (stream?.height) height = Number(stream.height);
    const rawDuration = stream?.duration ?? info?.format?.duration;
    if (rawDuration && !Number.isNaN(Number(rawDuration))) {
      duration = Number(Number(rawDuration).toFixed(2));
    }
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
  };
}

async function processPdfFile(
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

export async function ingestSingleFile(
  folderId: number,
  folderRootAbs: string,
  fileAbsPath: string,
  originalName?: string
): Promise<number | null> {
  if (isJellyfinArtworkOrMetadata(fileAbsPath)) return null;
  if (!fs.existsSync(fileAbsPath)) return null;
  const stat = fs.statSync(fileAbsPath);
  if (!stat.isFile() || stat.size === 0) return null;

  const ext = path.extname(fileAbsPath);
  const mediaType = getMediaType(ext);
  if (!mediaType) return null;

  const rel = path.relative(path.resolve(folderRootAbs), path.resolve(fileAbsPath));
  const relativePath = normalizeSlashes(
    (path.isAbsolute(rel) || rel.startsWith('..')) ? path.basename(fileAbsPath) : rel
  );

  const filename = path.basename(fileAbsPath);
  const displayName = originalName || filename;
  const mtime = Math.floor(stat.mtimeMs);
  const takenAt = (stat.birthtime && stat.birthtime.getTime() > 0 ? stat.birthtime : stat.mtime).toISOString();

  // 1. 高速チェック: パスとサイズから既登録判定（ディスクハッシュ計算を完全スキップ）
  const existingByPath = db
    .prepare(
      'SELECT id, mtime, file_size, thumbnail_path, file_hash, content_hash, is_deleted, original_path_before_trash FROM files WHERE folder_id = ? AND relative_path = ?'
    )
    .get(folderId, relativePath) as
    | {
        id: number;
        mtime: number;
        file_size: number;
        thumbnail_path: string | null;
        file_hash: string;
        content_hash?: string | null;
        is_deleted: number;
        original_path_before_trash?: string | null;
      }
    | undefined;

  const isWatcherSoftDeletedPath = Boolean(
    existingByPath &&
      existingByPath.is_deleted === 1 &&
      existingByPath.original_path_before_trash?.startsWith('watcher_unlink:')
  );

  if (existingByPath && existingByPath.file_size === stat.size) {
    if (isWatcherSoftDeletedPath) {
      try {
        db.prepare(
          'UPDATE files SET is_deleted = 0, deleted_at = NULL, original_path_before_trash = NULL, mtime = ? WHERE id = ?'
        ).run(mtime, existingByPath.id);
        console.log(`[Watcher] Restored reappeared file: ${relativePath} (id=${existingByPath.id})`);
      } catch {
        // ignore if locked
      }
    }
    const expectedThumb = existingByPath.thumbnail_path || (existingByPath.content_hash || existingByPath.file_hash ? `${existingByPath.content_hash || existingByPath.file_hash}.webp` : null);
    if (expectedThumb && fs.existsSync(path.join(THUMBNAILS_DIR, expectedThumb))) {
      // 完全に一致しておりサムネイルも存在するため、ディスク再ハッシュもSQLiteへのUPDATEも一切行わず即終了
      return existingByPath.id;
    }
  }

  // 変更または新規ファイルのみ、初めてハッシュを計算する
  const contentHash = await getOrComputeContentHash(fileAbsPath, stat.size);
  const fileHash = contentHash;

  // Check if file was moved or renamed (same content_hash, different path)
  if (!existingByPath) {
    const existingByHash = db
      .prepare(
        `SELECT id, folder_id, relative_path, is_deleted, original_path_before_trash
         FROM files
         WHERE content_hash = ? OR file_hash = ?
         ORDER BY CASE WHEN original_path_before_trash LIKE 'watcher_unlink:%' THEN 0 ELSE 1 END, is_deleted ASC, id ASC
         LIMIT 1`
      )
      .get(contentHash, contentHash) as
      | {
          id: number;
          folder_id: number | null;
          relative_path: string;
          is_deleted: number;
          original_path_before_trash?: string | null;
        }
      | undefined;

    if (existingByHash && existingByHash.folder_id !== null) {
      const oldFolder = db
        .prepare('SELECT path FROM watched_folders WHERE id = ?')
        .get(existingByHash.folder_id) as { path: string } | undefined;
      const oldAbsPath = oldFolder
        ? path.join(resolvePortableFolderPath(oldFolder.path), existingByHash.relative_path)
        : null;

      // If old file no longer exists on disk, treat as move/rename to preserve tags & AI embeddings!
      if (!oldAbsPath || !fs.existsSync(oldAbsPath)) {
        const shouldRestoreDeleted =
          existingByHash.is_deleted === 0 ||
          Boolean(existingByHash.original_path_before_trash?.startsWith('watcher_unlink:'));
        try {
          if (shouldRestoreDeleted) {
            db.prepare(`
              UPDATE files
              SET folder_id = ?, relative_path = ?, filename = ?, original_name = COALESCE(original_name, ?),
                  content_hash = ?, mtime = ?, is_deleted = 0, deleted_at = NULL, original_path_before_trash = NULL
              WHERE id = ?
            `).run(folderId, relativePath, filename, displayName, contentHash, mtime, existingByHash.id);
          } else {
            db.prepare(`
              UPDATE files
              SET folder_id = ?, relative_path = ?, filename = ?, original_name = COALESCE(original_name, ?),
                  content_hash = ?, mtime = ?
              WHERE id = ?
            `).run(folderId, relativePath, filename, displayName, contentHash, mtime, existingByHash.id);
          }
        } catch {
          // ignore if locked
        }
        return existingByHash.id;
      } else if (path.normalize(oldAbsPath) === path.normalize(fileAbsPath)) {
        return existingByHash.id;
      }
    }
  }

  let width = 0;
  let height = 0;
  let aspectRatio = 1.0;
  let duration = 0;
  let pageCount = 0;
  let thumbnailPath: string | null = null;
  let previewPath: string | null = null;

  if (mediaType === 'image') {
    const info = await processImageFile(fileAbsPath, ext, contentHash);
    width = info.width;
    height = info.height;
    aspectRatio = info.aspectRatio;
    thumbnailPath = info.thumbnailPath;
    previewPath = info.previewPath;
  } else if (mediaType === 'pdf') {
    const info = await processPdfFile(fileAbsPath, contentHash);
    width = info.width;
    height = info.height;
    aspectRatio = info.aspectRatio;
    pageCount = info.pageCount;
    thumbnailPath = info.thumbnailPath;
    previewPath = info.previewPath;
  } else {
    const info = await processVideoFile(fileAbsPath, contentHash);
    width = info.width;
    height = info.height;
    aspectRatio = info.aspectRatio;
    duration = info.duration;
    thumbnailPath = info.thumbnailPath;
  }

  const isAnimated = isAnimatedImage(fileAbsPath, ext) ? 1 : 0;

  if (existingByPath) {
    try {
      const restoreClause = isWatcherSoftDeletedPath
        ? ', is_deleted = 0, deleted_at = NULL, original_path_before_trash = NULL'
        : '';
      db.prepare(`
        UPDATE files
        SET filename = ?, original_name = COALESCE(original_name, ?), ext = ?, media_type = ?, file_size = ?,
            file_hash = ?, content_hash = ?,
            width = ?, height = ?, aspect_ratio = ?, duration = ?, page_count = ?,
            thumbnail_path = ?, preview_path = ?, mtime = ?, is_animated = ?${restoreClause}
        WHERE id = ?
      `).run(
        filename,
        displayName,
        ext.toLowerCase(),
        mediaType,
        stat.size,
        fileHash,
        contentHash,
        width,
        height,
        aspectRatio,
        duration,
        pageCount,
        thumbnailPath,
        previewPath,
        mtime,
        isAnimated,
        existingByPath.id
      );
    } catch {
      // Thumbnail file is already written to data/thumbnails/<contentHash>.webp on disk!
    }
    return existingByPath.id;
  }

  try {
    const res = db
      .prepare(`
        INSERT INTO files (
          folder_id, relative_path, filename, original_name, ext, media_type, file_size,
          file_hash, content_hash,
          width, height, aspect_ratio, duration, page_count, thumbnail_path, preview_path, taken_at, mtime, is_animated
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        folderId,
        relativePath,
        filename,
        displayName,
        ext.toLowerCase(),
        mediaType,
        stat.size,
        fileHash,
        contentHash,
        width,
        height,
        aspectRatio,
        duration,
        pageCount,
        thumbnailPath,
        previewPath,
        takenAt,
        mtime,
        isAnimated
      );
    return Number(res.lastInsertRowid);
  } catch {
    return null;
  }
}

function walkDirectoryRecursive(dirPath: string): string[] {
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

const yieldEventLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

async function walkDirectoryRecursiveAsync(dirPath: string): Promise<string[]> {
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

export interface ScanProgress {
  isScanning: boolean;
  totalFiles: number;
  processedFiles: number;
  currentFile: string;
  lastCompletedAt: string | null;
}

export const scanState: ScanProgress = {
  isScanning: false,
  totalFiles: 0,
  processedFiles: 0,
  currentFile: '',
  lastCompletedAt: null,
};

export async function scanAllWatchedFolders(): Promise<ScanProgress> {
  if (scanState.isScanning) return scanState;

  scanState.isScanning = true;
  scanState.processedFiles = 0;
  scanState.totalFiles = 0;
  scanState.currentFile = 'フォルダ構成を確認中...';
  const scanTaskId = 'scan-active';
  let hadFatalScanError = false;
  startTrackedTask({
    id: scanTaskId,
    type: 'scan',
    label: 'フォルダスキャン',
    processed: 0,
    total: 0,
    detail: scanState.currentFile,
  });

  try {
    const folders = db
      .prepare('SELECT id, name, path FROM watched_folders WHERE enabled = 1')
      .all() as Array<{ id: number; name: string; path: string }>;

    const tasks: Array<{ folderId: number; folderRootAbs: string; fileAbsPath: string }> = [];
    for (const folder of folders) {
      const folderRootAbs = resolvePortableFolderPath(folder.path);
      if (!fs.existsSync(folderRootAbs)) continue;
      const files = await walkDirectoryRecursiveAsync(folderRootAbs);
      for (const fileAbsPath of files) {
        tasks.push({ folderId: folder.id, folderRootAbs, fileAbsPath });
      }
    }

    scanState.totalFiles = tasks.length;
    updateTrackedTask(scanTaskId, { total: tasks.length });

    let loopIdx = 0;
    for (const task of tasks) {
      scanState.currentFile = path.basename(task.fileAbsPath);
      updateTrackedTask(scanTaskId, { detail: scanState.currentFile });
      try {
        await ingestSingleFile(task.folderId, task.folderRootAbs, task.fileAbsPath);
      } catch (err) {
        console.warn(`[Scanner] Skipped busy file ${task.fileAbsPath}:`, err);
      }
      scanState.processedFiles++;
      updateTrackedTask(scanTaskId, { processed: scanState.processedFiles });
      // イベントループのI/Oフェーズを占有しないよう定期的に制御を返す
      if (++loopIdx % 25 === 0) {
        await yieldEventLoop();
      }
    }

    const now = new Date().toISOString();
    try {
      db.prepare('UPDATE watched_folders SET last_scanned_at = ? WHERE enabled = 1').run(now);
    } catch {
      // Ignore if DB is locked by icloud_migrator.py
    }
    scanState.lastCompletedAt = now;
    scanState.currentFile = '';
  } catch (err) {
    hadFatalScanError = true;
    recordTaskError('scan', err);
    console.warn('[Scanner] Scan warning:', err);
  } finally {
    if (!hadFatalScanError) {
      clearTaskError();
    }
    finishTrackedTask(scanTaskId);
    scanState.isScanning = false;
  }

  return scanState;
}

export const uploadIgnoredPaths = new Set<string>();

export function markPathAsUploadIngesting(absPath: string): void {
  const norm = path.normalize(absPath);
  uploadIgnoredPaths.add(norm);
  // 10秒後にクリーンアップしてメモリリーク防止
  setTimeout(() => {
    uploadIgnoredPaths.delete(norm);
  }, 10000);
}

let activeWatcher: FSWatcher | null = null;

export function startFolderWatchers(): void {
  if (activeWatcher) {
    void activeWatcher.close();
  }

  const folders = db
    .prepare('SELECT id, path FROM watched_folders WHERE enabled = 1')
    .all() as Array<{ id: number; path: string }>;

  const watchMap = new Map<string, number>();
  const watchPaths: string[] = [];

  for (const folder of folders) {
    const abs = resolvePortableFolderPath(folder.path);
    if (fs.existsSync(abs)) {
      watchPaths.push(abs);
      watchMap.set(abs, folder.id);
    }
  }

  if (watchPaths.length === 0) return;

  activeWatcher = chokidar.watch(watchPaths, {
    ignoreInitial: true,
    persistent: true,
    awaitWriteFinish: {
      stabilityThreshold: 800,
      pollInterval: 200,
    },
  });

  activeWatcher.on('add', async (filePath) => {
    const normPath = path.normalize(filePath);
    if (uploadIgnoredPaths.has(normPath)) {
      return; // アップロードAPI側で登録処理中のため二重検知を無視
    }
    if (isJellyfinArtworkOrMetadata(filePath)) return;
    for (const [rootAbs, folderId] of watchMap.entries()) {
      if (filePath.startsWith(rootAbs)) {
        try {
          await ingestSingleFile(folderId, rootAbs, filePath);
        } catch (err) {
          console.error('[Watcher] Error ingesting added file:', err);
        }
        break;
      }
    }
  });

  activeWatcher.on('change', async (filePath) => {
    const normPath = path.normalize(filePath);
    if (uploadIgnoredPaths.has(normPath)) {
      return; // アップロードAPI側で処理中のため無視
    }
    if (isJellyfinArtworkOrMetadata(filePath)) return;
    for (const [rootAbs, folderId] of watchMap.entries()) {
      if (filePath.startsWith(rootAbs)) {
        try {
          await ingestSingleFile(folderId, rootAbs, filePath);
        } catch (err) {
          console.error('[Watcher] Error ingesting changed file:', err);
        }
        break;
      }
    }
  });

  activeWatcher.on('unlink', async (filePath) => {
    const normPath = path.normalize(filePath);
    if (uploadIgnoredPaths.has(normPath)) {
      return; // アップロードAPI側で移動処理中のため無視
    }
    if (isJellyfinArtworkOrMetadata(filePath)) return;

    // 1.5秒の猶予を置き、エディタのアトミック保存や瞬間的なドライブ切断による誤検知を防ぐ
    await new Promise((resolve) => setTimeout(resolve, 1500));
    if (fs.existsSync(filePath)) {
      return;
    }

    for (const [rootAbs, folderId] of watchMap.entries()) {
      if (filePath.startsWith(rootAbs)) {
        // 監視フォルダのルート自体が外れている場合（外付けHDD切断・スリープ等）は一括誤削除を防ぐため処理しない
        if (!fs.existsSync(rootAbs)) {
          console.warn(`[Watcher] Skipped unlink because watched root is temporarily offline: ${rootAbs}`);
          break;
        }
        const relativePath = normalizeSlashes(path.relative(rootAbs, filePath));
        try {
          const row = db
            .prepare('SELECT id, is_deleted FROM files WHERE folder_id = ? AND relative_path = ?')
            .get(folderId, relativePath) as
            | { id: number; is_deleted: number }
            | undefined;
          if (row && row.is_deleted === 0) {
            // 即座の物理削除を行わずソフトデリートに留め、タグ・AIベクトル・サムネイルを保全する
            // （リネーム/移動や再出現時は ingestSingleFile が自動で復元・再紐付けする）
            const nowIso = new Date().toISOString();
            db.prepare(
              `UPDATE files
               SET is_deleted = 1,
                   deleted_at = ?,
                   original_path_before_trash = ?
               WHERE id = ? AND is_deleted = 0`
            ).run(nowIso, `watcher_unlink:${relativePath}`, row.id);
            console.log(
              `[Watcher] Soft-deleted missing file (metadata/tags/vectors preserved): ${relativePath} (id=${row.id})`
            );
          }
        } catch (err) {
          console.warn('[Watcher] Error handling unlinked file:', err);
        }
        break;
      }
    }
  });
}

/**
 * Generates initial demo images and sample video in media/icloud_photos and media/jellyfin_videos
 * ONLY if the library is completely empty, so the UI is immediately testable on PC and iPad.
 */
export async function generateDemoMediaIfEmpty(): Promise<void> {
  const existingCount = (db.prepare('SELECT COUNT(*) as cnt FROM files').get() as { cnt: number }).cnt;
  if (existingCount > 0) return;

  console.log('[DemoSeed] Generating initial sample images and video for prototype verification...');

  // Ensure default watched folders exist on a brand-new library
  const folderCount = (db.prepare('SELECT COUNT(*) as cnt FROM watched_folders').get() as { cnt: number }).cnt;
  if (folderCount === 0) {
    const insertFolder = db.prepare(
      'INSERT OR IGNORE INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, ?, 1)'
    );
    insertFolder.run('インボックス (Upload)', toPortableFolderPath(INBOX_DIR), 1);
    insertFolder.run('サンプル写真', toPortableFolderPath(ICLOUD_PHOTOS_DIR), 0);
    insertFolder.run('サンプル動画', toPortableFolderPath(JELLYFIN_VIDEOS_DIR), 0);
  }

  // Ensure starter tags exist when library starts empty
  const existingTagCount = (db.prepare('SELECT COUNT(*) as cnt FROM tags').get() as { cnt: number }).cnt;
  if (existingTagCount === 0) {
    const insertTag = db.prepare(
      'INSERT INTO tags (name, parent_id, color, is_pinned, sort_order) VALUES (?, ?, ?, ?, ?)'
    );
    const seedTags: Array<{ name: string; color: string; pinned: number; order: number }> = [
      { name: 'お気に入り', color: '#f59e0b', pinned: 1, order: 10 },
      { name: 'サンプル', color: '#3b82f6', pinned: 1, order: 20 },
      { name: 'サンプル動画', color: '#8b5cf6', pinned: 1, order: 30 },
      { name: '夜景', color: '#6366f1', pinned: 0, order: 40 },
      { name: '自然・空', color: '#10b981', pinned: 0, order: 50 },
      { name: '室内', color: '#14b8a6', pinned: 0, order: 60 },
      { name: '人物・ポートレート', color: '#ec4899', pinned: 0, order: 70 },
      { name: '料理・カフェ', color: '#f97316', pinned: 0, order: 80 },
      { name: 'あとで整理', color: '#64748b', pinned: 1, order: 90 },
    ];
    for (const t of seedTags) {
      insertTag.run(t.name, null, t.color, t.pinned, t.order);
    }
    const sampleParent = db
      .prepare('SELECT id FROM tags WHERE name = ? LIMIT 1')
      .get('サンプル') as { id: number } | undefined;
    if (sampleParent) {
      insertTag.run('風景', sampleParent.id, '#0ea5e9', 0, 10);
      insertTag.run('建築', sampleParent.id, '#94a3b8', 0, 20);
    }
  }

  const sampleItems = [
    {
      name: 'tokyo_night_skyline.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1600,
      h: 1000,
      c1: '#0f172a',
      c2: '#1d4ed8',
      accent: '#38bdf8',
      title: 'Tokyo Night Skyline',
      subtitle: 'Archivolt Sample • 16:10 Landscape',
      tagNames: ['お気に入り', '夜景', 'サンプル'],
    },
    {
      name: 'minimal_architectural_interior.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1200,
      h: 1500,
      c1: '#18181b',
      c2: '#3f3f46',
      accent: '#f59e0b',
      title: 'Warm Minimalist Interior',
      subtitle: 'Archivolt Sample • 4:5 Portrait',
      tagNames: ['室内', 'サンプル'],
    },
    {
      name: 'alpine_aurora_peaks.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1800,
      h: 1012,
      c1: '#064e3b',
      c2: '#0f766e',
      accent: '#34d399',
      title: 'Aurora Mountain Peaks',
      subtitle: 'Archivolt Sample • 16:9 Wide',
      tagNames: ['お気に入り', '自然・空', 'サンプル'],
    },
    {
      name: 'portrait_studio_lighting.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1080,
      h: 1440,
      c1: '#2e1065',
      c2: '#6d28d9',
      accent: '#c084fc',
      title: 'Studio Portrait Session',
      subtitle: 'Archivolt Sample • 3:4 Portrait',
      tagNames: ['人物・ポートレート', '室内', 'サンプル'],
    },
    {
      name: 'specialty_latte_art.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1200,
      h: 1200,
      c1: '#451a03',
      c2: '#78350f',
      accent: '#fb923c',
      title: 'Morning Espresso &amp; Latte',
      subtitle: 'Archivolt Sample • 1:1 Square',
      tagNames: ['料理・カフェ', 'サンプル'],
    },
    {
      name: 'cyberpunk_alley_rain.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1000,
      h: 1600,
      c1: '#1e1b4b',
      c2: '#701a75',
      accent: '#f472b6',
      title: 'Neon Rain Reflections',
      subtitle: 'Archivolt Sample • 10:16 Vertical',
      tagNames: ['お気に入り', '夜景', 'あとで整理'],
    },
    {
      name: 'untagged_sunset_horizon.webp',
      dir: ICLOUD_PHOTOS_DIR,
      w: 1600,
      h: 1066,
      c1: '#4c0519',
      c2: '#9f1239',
      accent: '#fda4af',
      title: 'Golden Horizon (Untagged Sample)',
      subtitle: 'Untagged Filter Test Image',
      tagNames: [],
    },
  ];

  for (const item of sampleItems) {
    const svg = `
      <svg width="${item.w}" height="${item.h}" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stop-color="${item.c1}"/>
            <stop offset="100%" stop-color="${item.c2}"/>
          </linearGradient>
        </defs>
        <rect width="100%" height="100%" fill="url(#bg)"/>
        <circle cx="${Math.round(item.w * 0.78)}" cy="${Math.round(item.h * 0.25)}" r="${Math.round(Math.min(item.w, item.h) * 0.16)}" fill="${item.accent}" opacity="0.22"/>
        <circle cx="${Math.round(item.w * 0.22)}" cy="${Math.round(item.h * 0.75)}" r="${Math.round(Math.min(item.w, item.h) * 0.24)}" fill="${item.accent}" opacity="0.12"/>
        <rect x="60" y="${item.h - 220}" width="${item.w - 120}" height="160" rx="24" fill="#121214" opacity="0.65"/>
        <text x="100" y="${item.h - 145}" font-family="Segoe UI, sans-serif" font-size="44" font-weight="bold" fill="#ffffff">${item.title}</text>
        <text x="100" y="${item.h - 95}" font-family="Segoe UI, sans-serif" font-size="28" fill="${item.accent}">${item.subtitle} (${item.w}×${item.h})</text>
      </svg>
    `;
    const outPath = path.join(item.dir, item.name);
    const outBuf = await sharp(Buffer.from(svg), { failOn: 'none' }).webp({ quality: 88 }).toBuffer();
    await fs.promises.writeFile(outPath, outBuf);
  }

  // Generate a 6-second sample MP4 video using FFmpeg testsrc2 so HTTP Range video streaming works out-of-the-box
  const sampleVideoPath = path.join(JELLYFIN_VIDEOS_DIR, 'sample_cinematic_demo_1080p.mp4');
  try {
    await runFfmpegToTempFile(
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=1280x720:rate=30:duration=6',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=6',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'ultrafast',
        '-c:a',
        'aac',
        '-shortest',
      ],
      sampleVideoPath,
      30000
    );
  } catch (err) {
    console.warn('[DemoSeed] Sample video generation skipped:', err);
  }

  await scanAllWatchedFolders();

  // Attach initial tags to demo files
  const allTags = db.prepare('SELECT id, name FROM tags').all() as Array<{ id: number; name: string }>;
  const tagMap = new Map(allTags.map((t) => [t.name, t.id]));
  const insertFileTag = db.prepare('INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)');

  for (const item of sampleItems) {
    const fileRow = db
      .prepare('SELECT id FROM files WHERE filename = ?')
      .get(item.name) as { id: number } | undefined;
    if (fileRow) {
      for (const tName of item.tagNames) {
        const tid = tagMap.get(tName);
        if (tid) insertFileTag.run(fileRow.id, tid);
      }
    }
  }

  const videoRow = db
    .prepare('SELECT id FROM files WHERE filename = ?')
    .get('sample_cinematic_demo_1080p.mp4') as { id: number } | undefined;
  if (videoRow) {
    for (const tName of ['お気に入り', 'サンプル動画', '夜景']) {
      const tid = tagMap.get(tName);
      if (tid) insertFileTag.run(videoRow.id, tid);
    }
  }
}

const HIERARCHY_PALETTE = [
  '#3b82f6',
  '#10b981',
  '#8b5cf6',
  '#f59e0b',
  '#ec4899',
  '#06b6d4',
  '#6366f1',
  '#14b8a6',
  '#f97316',
  '#84cc16',
];

function pickColorForSegment(segment: string, depth: number): string {
  let hash = depth * 31;
  for (let i = 0; i < segment.length; i++) {
    hash = (hash * 33 + segment.charCodeAt(i)) >>> 0;
  }
  return HIERARCHY_PALETTE[hash % HIERARCHY_PALETTE.length];
}

export interface FolderTagConversionOptions {
  folderId?: number | null;
  rootParentTagId?: number | null;
  attachMode?: 'leaf_only' | 'all_levels';
  includeRootFolderName?: boolean;
  dryRun?: boolean;
}

export interface FolderTagConversionResult {
  dryRun: boolean;
  scannedFilesCount: number;
  filesWithSubfoldersCount: number;
  createdTagsCount: number;
  taggedFilesCount: number;
  tagLinksCreated: number;
  hierarchyPaths: Array<{
    pathString: string;
    fileCount: number;
    newTagsInPath: string[];
  }>;
}

/**
 * Scans files in watched folders, extracts their relative directory hierarchy
 * (e.g. "親フォルダ/子フォルダ/孫フォルダ/file.jpg"), automatically creates matching
 * parent -> child -> grandchild tags in SQLite, and links files to those tags.
 */
export async function convertFolderHierarchyToTags(
  options: FolderTagConversionOptions = {}
): Promise<FolderTagConversionResult> {
  const {
    folderId = null,
    rootParentTagId = null,
    attachMode = 'leaf_only',
    includeRootFolderName = false,
    dryRun = false,
  } = options;

  // Ensure any new files/subfolders on disk are indexed first
  await scanAllWatchedFolders();

  const whereClauses = ['f.is_deleted = 0'];
  const params: (number | string)[] = [];
  if (folderId !== null && folderId !== undefined) {
    whereClauses.push('f.folder_id = ?');
    params.push(Number(folderId));
  }

  const files = db
    .prepare(`
      SELECT f.id, f.folder_id, f.relative_path, wf.name AS folder_name, wf.path AS folder_path
      FROM files f
      LEFT JOIN watched_folders wf ON wf.id = f.folder_id
      WHERE ${whereClauses.join(' AND ')}
    `)
    .all(...params) as Array<{
    id: number;
    folder_id: number | null;
    relative_path: string;
    folder_name: string | null;
    folder_path: string | null;
  }>;

  // Load existing tags to resolve parent-child relationships
  const existingTags = db
    .prepare('SELECT id, name, parent_id FROM tags')
    .all() as Array<{ id: number; name: string; parent_id: number | null }>;

  // Key: `${parentId ?? 'root'}:::${name.toLowerCase()}` -> tagId
  const tagLookup = new Map<string, number>();
  for (const t of existingTags) {
    tagLookup.set(`${t.parent_id ?? 'root'}:::${t.name.toLowerCase()}`, t.id);
  }

  let nextVirtualTagId = -1;
  let createdTagsCount = 0;
  let taggedFilesCount = 0;
  let tagLinksCreated = 0;
  let filesWithSubfoldersCount = 0;

  const pathSummaryMap = new Map<
    string,
    { pathString: string; fileCount: number; newTagsInPath: Set<string> }
  >();

  const insertTagStmt = db.prepare(`
    INSERT INTO tags (name, parent_id, color, is_pinned, sort_order)
    VALUES (?, ?, ?, 0, 0)
  `);
  const insertFileTagStmt = db.prepare(`
    INSERT OR IGNORE INTO file_tags (file_id, tag_id)
    VALUES (?, ?)
  `);

  const runConversion = () => {
    for (const file of files) {
      const normalizedRel = normalizeSlashes(file.relative_path);
      const dirPart = path.posix.dirname(normalizedRel);
      const rawSegments =
        dirPart === '.' || dirPart === ''
          ? []
          : dirPart.split('/').filter((s) => s.trim().length > 0);

      const segments: string[] = [];
      if (includeRootFolderName && file.folder_path) {
        const rootBase = path.basename(resolvePortableFolderPath(file.folder_path));
        if (rootBase) segments.push(rootBase);
      }
      segments.push(...rawSegments);

      if (segments.length === 0) {
        continue;
      }

      filesWithSubfoldersCount++;
      const pathString = segments.join(' > ');
      let summary = pathSummaryMap.get(pathString);
      if (!summary) {
        summary = { pathString, fileCount: 0, newTagsInPath: new Set() };
        pathSummaryMap.set(pathString, summary);
      }
      summary.fileCount++;

      let currentParentId: number | null = rootParentTagId ?? null;
      const resolvedTagIdsForFile: number[] = [];

      for (let depth = 0; depth < segments.length; depth++) {
        const segName = segments[depth].trim();
        const key = `${currentParentId ?? 'root'}:::${segName.toLowerCase()}`;
        let tagId = tagLookup.get(key);

        if (tagId === undefined) {
          createdTagsCount++;
          summary.newTagsInPath.add(segName);
          if (!dryRun) {
            const color = pickColorForSegment(segName, depth);
            const info = insertTagStmt.run(segName, currentParentId, color);
            tagId = Number(info.lastInsertRowid);
          } else {
            tagId = nextVirtualTagId--;
          }
          tagLookup.set(key, tagId);
        }

        resolvedTagIdsForFile.push(tagId);
        currentParentId = tagId;
      }

      if (resolvedTagIdsForFile.length > 0) {
        taggedFilesCount++;
        const targetTagIds =
          attachMode === 'all_levels'
            ? resolvedTagIdsForFile
            : [resolvedTagIdsForFile[resolvedTagIdsForFile.length - 1]];

        for (const tid of targetTagIds) {
          if (!dryRun && tid > 0) {
            const res = insertFileTagStmt.run(file.id, tid);
            if (res.changes > 0) {
              tagLinksCreated++;
            }
          } else if (dryRun) {
            tagLinksCreated++;
          }
        }
      }
    }
  };

  if (dryRun) {
    runConversion();
  } else {
    const tx = db.transaction(runConversion);
    tx();
  }

  const hierarchyPaths = Array.from(pathSummaryMap.values())
    .map((item) => ({
      pathString: item.pathString,
      fileCount: item.fileCount,
      newTagsInPath: Array.from(item.newTagsInPath),
    }))
    .sort((a, b) => b.fileCount - a.fileCount);

  return {
    dryRun,
    scannedFilesCount: files.length,
    filesWithSubfoldersCount,
    createdTagsCount,
    taggedFilesCount,
    tagLinksCreated,
    hierarchyPaths,
  };
}

export interface MissingFileItem {
  id: number;
  folder_id: number | null;
  folder_name: string | null;
  relative_path: string;
  absolute_path: string;
  filename: string;
  media_type: 'image' | 'video';
  file_size: number;
  file_hash: string;
  rating: number;
  notes: string;
  is_deleted: number;
  tags: Array<{ id: number; name: string; color: string }>;
}

export interface StorageHealthReport {
  checkedAt: string;
  storage: {
    sqlite: {
      dbBytes: number;
      walBytes: number;
      shmBytes: number;
      totalBytes: number;
    };
    thumbnails: {
      thumbnailsCount: number;
      thumbnailsBytes: number;
      previewsCount: number;
      previewsBytes: number;
      totalCount: number;
      totalBytes: number;
    };
    media: {
      imageCount: number;
      imageBytes: number;
      videoCount: number;
      videoBytes: number;
      trashCount: number;
      trashBytes: number;
      totalCount: number;
      totalBytes: number;
    };
  };
  missingFiles: {
    count: number;
    totalBytes: number;
    items: MissingFileItem[];
  };
  orphanThumbnails: {
    count: number;
    totalBytes: number;
    thumbnailsCount: number;
    thumbnailsBytes: number;
    previewsCount: number;
    previewsBytes: number;
    sampleFiles: string[];
  };
  dbIntegrity?: OrphanDbStats;
}

export interface OrphanThumbnailItem {
  category: 'thumbnail' | 'preview';
  filename: string;
  relativePath: string;
  sizeBytes: number;
  mtime: string;
}

export interface OrphanThumbnailsDiagnosticResult {
  checkedAt: string;
  scope: 'all' | 'thumbnails' | 'previews';
  thumbnailsDir: string;
  previewsDir: string;
  totalCount: number;
  totalBytes: number;
  thumbnails: {
    orphanCount: number;
    orphanBytes: number;
    dirTotalCount: number;
    dirTotalBytes: number;
  };
  previews: {
    orphanCount: number;
    orphanBytes: number;
    dirTotalCount: number;
    dirTotalBytes: number;
  };
  items: OrphanThumbnailItem[];
  limit: number;
  offset: number;
  hasMore: boolean;
}

function safeStatInfo(p: string): { size: number; mtimeMs: number } {
  try {
    if (fs.existsSync(p)) {
      const st = fs.statSync(p);
      return { size: st.size, mtimeMs: st.mtimeMs };
    }
  } catch {
    // ignore
  }
  return { size: 0, mtimeMs: 0 };
}

function safeStatSize(p: string): number {
  return safeStatInfo(p).size;
}

function scanDirectoryWebpStats(dirPath: string): {
  files: Array<{ name: string; fullPath: string; size: number; mtimeMs: number }>;
  totalBytes: number;
} {
  const files: Array<{ name: string; fullPath: string; size: number; mtimeMs: number }> = [];
  let totalBytes = 0;
  if (!fs.existsSync(dirPath)) return { files, totalBytes };
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const fullPath = path.join(dirPath, entry.name);
      const { size, mtimeMs } = safeStatInfo(fullPath);
      files.push({ name: entry.name, fullPath, size, mtimeMs });
      totalBytes += size;
    }
  } catch {
    // ignore
  }
  return { files, totalBytes };
}

function collectValidCacheFileNames(): {
  validThumbNames: Set<string>;
  validPreviewNames: Set<string>;
} {
  const rows = db
    .prepare('SELECT file_hash, content_hash, thumbnail_path, preview_path FROM files')
    .all() as Array<{
    file_hash: string;
    content_hash: string | null;
    thumbnail_path: string | null;
    preview_path: string | null;
  }>;

  const validThumbNames = new Set<string>();
  const validPreviewNames = new Set<string>();

  for (const row of rows) {
    if (row.thumbnail_path) {
      validThumbNames.add(path.basename(row.thumbnail_path).toLowerCase());
    }
    if (row.file_hash) {
      validThumbNames.add(`${row.file_hash}.webp`.toLowerCase());
      validPreviewNames.add(`${row.file_hash}_preview.webp`.toLowerCase());
    }
    if (row.content_hash) {
      validThumbNames.add(`${row.content_hash}.webp`.toLowerCase());
      validPreviewNames.add(`${row.content_hash}_preview.webp`.toLowerCase());
    }
    if (row.preview_path) {
      validPreviewNames.add(path.basename(row.preview_path).toLowerCase());
    }
  }

  return { validThumbNames, validPreviewNames };
}

export function runStorageHealthCheck(): StorageHealthReport {
  // 1. SQLite DB file sizes (.sqlite + .sqlite-wal + .sqlite-shm)
  const dbBytes = safeStatSize(DB_PATH);
  const walBytes = safeStatSize(`${DB_PATH}-wal`);
  const shmBytes = safeStatSize(`${DB_PATH}-shm`);

  // 2. Load all DB file records with folder paths (defer tag loading to only missing items)
  const allFileRows = db
    .prepare(`
      SELECT
        f.id,
        f.folder_id,
        f.relative_path,
        f.filename,
        f.ext,
        f.media_type,
        f.file_size,
        f.file_hash,
        f.content_hash,
        f.thumbnail_path,
        f.preview_path,
        f.rating,
        f.notes,
        f.is_deleted,
        wf.name AS folder_name,
        wf.path AS folder_path
      FROM files f
      LEFT JOIN watched_folders wf ON wf.id = f.folder_id
      ORDER BY f.id DESC
    `)
    .all() as Array<{
    id: number;
    folder_id: number | null;
    relative_path: string;
    filename: string;
    ext: string;
    media_type: 'image' | 'video';
    file_size: number;
    file_hash: string;
    content_hash: string | null;
    thumbnail_path: string | null;
    preview_path: string | null;
    rating: number;
    notes: string;
    is_deleted: number;
    folder_name: string | null;
    folder_path: string | null;
  }>;

  let imageCount = 0;
  let imageBytes = 0;
  let videoCount = 0;
  let videoBytes = 0;
  let trashCount = 0;
  let trashBytes = 0;

  const validThumbNames = new Set<string>();
  const validPreviewNames = new Set<string>();
  const missingItems: MissingFileItem[] = [];
  let missingTotalBytes = 0;

  // Cache resolved folder root paths
  const folderAbsMap = new Map<string, string>();
  const getFolderAbs = (fp: string): string => {
    let cached = folderAbsMap.get(fp);
    if (!cached) {
      cached = resolvePortableFolderPath(fp);
      folderAbsMap.set(fp, cached);
    }
    return cached;
  };

  const getMissingFileTagsStmt = db.prepare(`
    SELECT t.id, t.name, t.color
    FROM file_tags ft
    JOIN tags t ON t.id = ft.tag_id
    WHERE ft.file_id = ?
  `);

  for (const row of allFileRows) {
    // Track valid thumbnails & previews referenced by this DB record
    if (row.thumbnail_path) {
      validThumbNames.add(path.basename(row.thumbnail_path).toLowerCase());
    }
    if (row.file_hash) {
      validThumbNames.add(`${row.file_hash}.webp`.toLowerCase());
      validPreviewNames.add(`${row.file_hash}_preview.webp`.toLowerCase());
    }
    if (row.content_hash) {
      validThumbNames.add(`${row.content_hash}.webp`.toLowerCase());
      validPreviewNames.add(`${row.content_hash}_preview.webp`.toLowerCase());
    }
    if (row.preview_path) {
      validPreviewNames.add(path.basename(row.preview_path).toLowerCase());
    }

    // Media storage breakdown
    const size = Number(row.file_size || 0);
    if (row.is_deleted === 1) {
      trashCount++;
      trashBytes += size;
    } else if (row.media_type === 'video') {
      videoCount++;
      videoBytes += size;
    } else {
      imageCount++;
      imageBytes += size;
    }

    // Check if physical file exists on disk
    const absPath = row.folder_path
      ? path.join(getFolderAbs(row.folder_path), row.relative_path)
      : row.relative_path;

    if (!row.folder_path || !fs.existsSync(absPath)) {
      const parsedTags = getMissingFileTagsStmt.all(row.id) as Array<{
        id: number;
        name: string;
        color: string;
      }>;
      missingItems.push({
        id: row.id,
        folder_id: row.folder_id,
        folder_name: row.folder_name,
        relative_path: row.relative_path,
        absolute_path: absPath,
        filename: row.filename,
        media_type: row.media_type,
        file_size: size,
        file_hash: row.file_hash,
        rating: row.rating,
        notes: row.notes || '',
        is_deleted: row.is_deleted,
        tags: parsedTags,
      });
      missingTotalBytes += size;
    }
  }

  // Also include physical files inside data/trash/ if any exist
  const trashDirScan = scanDirectoryWebpStats(TRASH_DIR);
  trashBytes += trashDirScan.totalBytes;

  // 3. Scan thumbnails and previews directories for stats & orphans
  const thumbScan = scanDirectoryWebpStats(THUMBNAILS_DIR);
  const previewScan = scanDirectoryWebpStats(PREVIEWS_DIR);

  let orphanThumbCount = 0;
  let orphanThumbBytes = 0;
  let orphanPreviewCount = 0;
  let orphanPreviewBytes = 0;
  const sampleOrphans: string[] = [];

  for (const f of thumbScan.files) {
    if (!f.name.toLowerCase().endsWith('.webp')) continue;
    if (!validThumbNames.has(f.name.toLowerCase())) {
      orphanThumbCount++;
      orphanThumbBytes += f.size;
      if (sampleOrphans.length < 25) {
        sampleOrphans.push(`thumbnails/${f.name}`);
      }
    }
  }

  for (const f of previewScan.files) {
    if (!f.name.toLowerCase().endsWith('.webp')) continue;
    if (!validPreviewNames.has(f.name.toLowerCase())) {
      orphanPreviewCount++;
      orphanPreviewBytes += f.size;
      if (sampleOrphans.length < 25) {
        sampleOrphans.push(`previews/${f.name}`);
      }
    }
  }

  const dbIntegrity = getOrphanDbStats();

  return {
    checkedAt: new Date().toISOString(),
    storage: {
      sqlite: {
        dbBytes,
        walBytes,
        shmBytes,
        totalBytes: dbBytes + walBytes + shmBytes,
      },
      thumbnails: {
        thumbnailsCount: thumbScan.files.length,
        thumbnailsBytes: thumbScan.totalBytes,
        previewsCount: previewScan.files.length,
        previewsBytes: previewScan.totalBytes,
        totalCount: thumbScan.files.length + previewScan.files.length,
        totalBytes: thumbScan.totalBytes + previewScan.totalBytes,
      },
      media: {
        imageCount,
        imageBytes,
        videoCount,
        videoBytes,
        trashCount,
        trashBytes,
        totalCount: imageCount + videoCount + trashCount,
        totalBytes: imageBytes + videoBytes + trashBytes,
      },
    },
    missingFiles: {
      count: missingItems.length,
      totalBytes: missingTotalBytes,
      items: missingItems,
    },
    orphanThumbnails: {
      count: orphanThumbCount + orphanPreviewCount,
      totalBytes: orphanThumbBytes + orphanPreviewBytes,
      thumbnailsCount: orphanThumbCount,
      thumbnailsBytes: orphanThumbBytes,
      previewsCount: orphanPreviewCount,
      previewsBytes: orphanPreviewBytes,
      sampleFiles: sampleOrphans,
    },
    dbIntegrity,
  };
}

/**
 * DBに紐づかないSSD側サムネイル/プレビュー（THUMBNAILS_DIR / PREVIEWS_DIR）の
 * 孤立キャッシュ件数・容量・ファイル一覧を読み取り専用で診断する
 */
export function inspectOrphanThumbnails(options?: {
  scope?: 'all' | 'thumbnails' | 'previews';
  limit?: number;
  offset?: number;
}): OrphanThumbnailsDiagnosticResult {
  const scope = options?.scope || 'all';
  const limit = Math.min(2000, Math.max(1, Number(options?.limit ?? 200) || 200));
  const offset = Math.max(0, Number(options?.offset ?? 0) || 0);

  const { validThumbNames, validPreviewNames } = collectValidCacheFileNames();

  const thumbScan = scanDirectoryWebpStats(THUMBNAILS_DIR);
  const previewScan = scanDirectoryWebpStats(PREVIEWS_DIR);

  const thumbOrphans: OrphanThumbnailItem[] = [];
  let thumbOrphanBytes = 0;
  for (const f of thumbScan.files) {
    if (!f.name.toLowerCase().endsWith('.webp')) continue;
    if (!validThumbNames.has(f.name.toLowerCase())) {
      thumbOrphanBytes += f.size;
      thumbOrphans.push({
        category: 'thumbnail',
        filename: f.name,
        relativePath: `thumbnails/${f.name}`,
        sizeBytes: f.size,
        mtime: f.mtimeMs ? new Date(f.mtimeMs).toISOString() : '',
      });
    }
  }

  const previewOrphans: OrphanThumbnailItem[] = [];
  let previewOrphanBytes = 0;
  for (const f of previewScan.files) {
    if (!f.name.toLowerCase().endsWith('.webp')) continue;
    if (!validPreviewNames.has(f.name.toLowerCase())) {
      previewOrphanBytes += f.size;
      previewOrphans.push({
        category: 'preview',
        filename: f.name,
        relativePath: `previews/${f.name}`,
        sizeBytes: f.size,
        mtime: f.mtimeMs ? new Date(f.mtimeMs).toISOString() : '',
      });
    }
  }

  const combined =
    scope === 'thumbnails'
      ? thumbOrphans
      : scope === 'previews'
        ? previewOrphans
        : [...thumbOrphans, ...previewOrphans];

  const totalCount = combined.length;
  const totalBytes =
    scope === 'thumbnails'
      ? thumbOrphanBytes
      : scope === 'previews'
        ? previewOrphanBytes
        : thumbOrphanBytes + previewOrphanBytes;

  const items = combined.slice(offset, offset + limit);

  return {
    checkedAt: new Date().toISOString(),
    scope,
    thumbnailsDir: THUMBNAILS_DIR,
    previewsDir: PREVIEWS_DIR,
    totalCount,
    totalBytes,
    thumbnails: {
      orphanCount: thumbOrphans.length,
      orphanBytes: thumbOrphanBytes,
      dirTotalCount: thumbScan.files.length,
      dirTotalBytes: thumbScan.totalBytes,
    },
    previews: {
      orphanCount: previewOrphans.length,
      orphanBytes: previewOrphanBytes,
      dirTotalCount: previewScan.files.length,
      dirTotalBytes: previewScan.totalBytes,
    },
    items,
    limit,
    offset,
    hasMore: offset + items.length < totalCount,
  };
}

export interface RelinkResult {
  relinkedCount: number;
  relinkedItems: Array<{
    id: number;
    filename: string;
    oldPath: string;
    newPath: string;
    folderName: string;
  }>;
  remainingMissingCount: number;
}

/**
 * Automatically tracks and relinks missing DB records by scanning watched folders
 * for untracked files whose fingerprint (partial SHA-256 + file size) matches
 * a missing record's file_hash, preserving all tags, ratings, and notes.
 */
export function relinkMissingFiles(): RelinkResult {
  const allRows = db
    .prepare(`
      SELECT f.id, f.folder_id, f.relative_path, f.filename, f.file_size, f.file_hash, wf.name AS folder_name, wf.path AS folder_path
      FROM files f
      LEFT JOIN watched_folders wf ON wf.id = f.folder_id
    `)
    .all() as Array<{
    id: number;
    folder_id: number | null;
    relative_path: string;
    filename: string;
    file_size: number;
    file_hash: string;
    folder_name: string | null;
    folder_path: string | null;
  }>;

  const existingDiskPathsLower = new Set<string>();
  const missingByHash = new Map<string, typeof allRows>();

  for (const row of allRows) {
    const absPath = row.folder_path
      ? path.join(resolvePortableFolderPath(row.folder_path), row.relative_path)
      : '';
    if (absPath && fs.existsSync(absPath)) {
      existingDiskPathsLower.add(path.resolve(absPath).toLowerCase());
    } else if (row.file_hash) {
      const list = missingByHash.get(row.file_hash) || [];
      list.push(row);
      missingByHash.set(row.file_hash, list);
    }
  }

  let totalMissingCount = 0;
  for (const list of missingByHash.values()) {
    totalMissingCount += list.length;
  }

  if (totalMissingCount === 0) {
    return { relinkedCount: 0, relinkedItems: [], remainingMissingCount: 0 };
  }

  const folders = db
    .prepare('SELECT id, name, path FROM watched_folders WHERE enabled = 1')
    .all() as Array<{ id: number; name: string; path: string }>;

  const updateFileStmt = db.prepare(`
    UPDATE files
    SET folder_id = ?, relative_path = ?, filename = ?, ext = ?, mtime = ?, file_size = ?
    WHERE id = ?
  `);

  const checkDuplicateDestStmt = db.prepare(`
    SELECT id FROM files WHERE folder_id = ? AND relative_path = ? AND id != ?
  `);

  const relinkedItems: RelinkResult['relinkedItems'] = [];

  for (const folder of folders) {
    const folderRootAbs = resolvePortableFolderPath(folder.path);
    if (!fs.existsSync(folderRootAbs)) continue;

    const diskFiles = walkDirectoryRecursive(folderRootAbs);
    for (const fileAbsPath of diskFiles) {
      const normalizedAbsLower = path.resolve(fileAbsPath).toLowerCase();
      // Skip files that are already properly linked to an existing DB record
      if (existingDiskPathsLower.has(normalizedAbsLower)) continue;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(fileAbsPath);
      } catch {
        continue;
      }
      if (stat.size === 0) continue;

      let fileHash: string;
      try {
        fileHash = computeFastFingerprint(fileAbsPath, stat.size);
      } catch {
        continue;
      }

      const candidates = missingByHash.get(fileHash);
      if (!candidates || candidates.length === 0) continue;

      const targetRecord = candidates.shift()!;
      if (candidates.length === 0) {
        missingByHash.delete(fileHash);
      }

      const newRelPath = normalizeSlashes(path.relative(folderRootAbs, fileAbsPath));
      const newFilename = path.basename(fileAbsPath);
      const newExt = path.extname(newFilename).toLowerCase();
      const newMtime = Math.floor(stat.mtimeMs);

      const tx = db.transaction(() => {
        // If scanner already created a duplicate untagged row at the destination, merge its tags and remove the duplicate
        const conflictRow = checkDuplicateDestStmt.get(
          folder.id,
          newRelPath,
          targetRecord.id
        ) as { id: number } | undefined;

        if (conflictRow) {
          db.prepare(`
            INSERT OR IGNORE INTO file_tags (file_id, tag_id)
            SELECT ?, tag_id FROM file_tags WHERE file_id = ?
          `).run(targetRecord.id, conflictRow.id);
          db.prepare('DELETE FROM file_tags WHERE file_id = ?').run(conflictRow.id);
          db.prepare('DELETE FROM files WHERE id = ?').run(conflictRow.id);
        }

        updateFileStmt.run(
          folder.id,
          newRelPath,
          newFilename,
          newExt,
          newMtime,
          stat.size,
          targetRecord.id
        );
      });

      try {
        tx();
        existingDiskPathsLower.add(normalizedAbsLower);
        relinkedItems.push({
          id: targetRecord.id,
          filename: newFilename,
          oldPath: targetRecord.relative_path,
          newPath: newRelPath,
          folderName: folder.name,
        });
      } catch (err) {
        console.warn(`[Relink] Could not relink record ${targetRecord.id}:`, err);
      }

      if (missingByHash.size === 0) break;
    }
    if (missingByHash.size === 0) break;
  }

  let remainingMissingCount = 0;
  for (const list of missingByHash.values()) {
    remainingMissingCount += list.length;
  }

  return {
    relinkedCount: relinkedItems.length,
    relinkedItems,
    remainingMissingCount,
  };
}

/**
 * Deletes unrecoverable missing file records from SQLite (files + icloud_assets_map if present).
 * Only deletes records whose physical file is confirmed missing on disk.
 */
export function cleanupMissingFileRecords(fileIds?: number[]): {
  deletedCount: number;
  deletedIds: number[];
} {
  const report = runStorageHealthCheck();
  const missingMap = new Map(report.missingFiles.items.map((item) => [item.id, item]));

  const targetIds =
    Array.isArray(fileIds) && fileIds.length > 0
      ? fileIds.map(Number).filter((id) => missingMap.has(id))
      : Array.from(missingMap.keys());

  if (targetIds.length === 0) {
    return { deletedCount: 0, deletedIds: [] };
  }

  deleteFileRecordsInChunks(targetIds);
  checkpointWal('TRUNCATE');

  return {
    deletedCount: targetIds.length,
    deletedIds: targetIds,
  };
}

let isCleaningGhosts = false;

/**
 * Detects and safely purges active DB records whose underlying physical media file
 * does not exist on disk, cleaning up orphan thumbnails/previews and file_tags.
 *
 * Safety: Never deletes or modifies valid master files inside watched folders.
 * If a watched folder's root path is inaccessible (e.g. unmounted drive),
 * records in that folder are safely skipped.
 */
export async function cleanupGhostRecords(): Promise<{
  success: boolean;
  removedGhostCount: number;
  removedIds: number[];
}> {
  if (isCleaningGhosts) {
    return { success: true, removedGhostCount: 0, removedIds: [] };
  }
  isCleaningGhosts = true;

  try {
    const allRows = db
      .prepare(`
        SELECT f.id, f.folder_id, f.relative_path, f.thumbnail_path, f.preview_path, f.content_hash, f.file_hash, wf.path AS folder_path
        FROM files f
        LEFT JOIN watched_folders wf ON wf.id = f.folder_id
        WHERE f.is_deleted = 0
      `)
      .all() as Array<{
        id: number;
        folder_id: number | null;
        relative_path: string;
        thumbnail_path: string | null;
        preview_path: string | null;
        content_hash: string | null;
        file_hash: string | null;
        folder_path: string | null;
      }>;

    const ghostIds: number[] = [];
    const thumbsToCheck: string[] = [];
    let counter = 0;

    for (const file of allRows) {
      counter++;
      if (counter % 200 === 0) {
        // Yield to event loop to keep server responsive
        await new Promise((resolve) => setImmediate(resolve));
      }

      if (!file.folder_path) {
        ghostIds.push(file.id);
        continue;
      }

      const folderAbs = resolvePortableFolderPath(file.folder_path);
      if (!fs.existsSync(folderAbs)) {
        continue;
      }

      const fileAbs = path.join(folderAbs, file.relative_path);
      if (!fs.existsSync(fileAbs)) {
        ghostIds.push(file.id);

        const hash = file.content_hash || file.file_hash;
        if (file.thumbnail_path) {
          thumbsToCheck.push(file.thumbnail_path);
        } else if (hash) {
          thumbsToCheck.push(`${hash}.webp`);
        }
        if (file.preview_path) {
          thumbsToCheck.push(file.preview_path);
        } else if (hash) {
          thumbsToCheck.push(`${hash}_preview.webp`);
        }
      }
    }

    if (ghostIds.length === 0) {
      return {
        success: true,
        removedGhostCount: 0,
        removedIds: [],
      };
    }

    deleteFileRecordsInChunks(ghostIds);
    checkpointWal('TRUNCATE');

    // Clean up thumbnails/previews from disk if no other remaining active record uses them
    for (const thumbFile of thumbsToCheck) {
      const thumbName = path.basename(thumbFile);
      const hashBase = thumbName.replace(/\.webp$|_preview\.webp$/, '');
      const inUse = db
        .prepare('SELECT 1 FROM files WHERE thumbnail_path = ? OR preview_path = ? OR content_hash = ? OR file_hash = ? LIMIT 1')
        .get(thumbName, thumbName, hashBase, hashBase);

      if (!inUse) {
        const tPath = path.join(THUMBNAILS_DIR, thumbName);
        if (fs.existsSync(tPath)) {
          try { fs.unlinkSync(tPath); } catch {}
        }
        const pPath = path.join(PREVIEWS_DIR, thumbName);
        if (fs.existsSync(pPath)) {
          try { fs.unlinkSync(pPath); } catch {}
        }
      }
    }

    console.log(`[GhostCleanup] Successfully cleaned up ${ghostIds.length} ghost record(s).`);

    return {
      success: true,
      removedGhostCount: ghostIds.length,
      removedIds: ghostIds,
    };
  } finally {
    isCleaningGhosts = false;
  }
}

/**
 * Deletes orphan WebP thumbnails & previews that do not correspond to any DB record.
 */
export function purgeOrphanThumbnails(): {
  deletedCount: number;
  freedBytes: number;
} {
  const { validThumbNames, validPreviewNames } = collectValidCacheFileNames();

  let deletedCount = 0;
  let freedBytes = 0;

  const thumbScan = scanDirectoryWebpStats(THUMBNAILS_DIR);
  for (const f of thumbScan.files) {
    if (!f.name.toLowerCase().endsWith('.webp')) continue;
    if (!validThumbNames.has(f.name.toLowerCase())) {
      try {
        fs.unlinkSync(f.fullPath);
        deletedCount++;
        freedBytes += f.size;
      } catch {
        // ignore
      }
    }
  }

  const previewScan = scanDirectoryWebpStats(PREVIEWS_DIR);
  for (const f of previewScan.files) {
    if (!f.name.toLowerCase().endsWith('.webp')) continue;
    if (!validPreviewNames.has(f.name.toLowerCase())) {
      try {
        fs.unlinkSync(f.fullPath);
        deletedCount++;
        freedBytes += f.size;
      } catch {
        // ignore
      }
    }
  }

  return { deletedCount, freedBytes };
}


