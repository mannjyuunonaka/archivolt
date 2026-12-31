import fs from 'node:fs';
import path from 'node:path';
import { db, repairStacksIntegrity } from '../db.ts';
import {
  THUMBNAILS_DIR,
  resolvePortableFolderPath,
  normalizeSlashes,
} from '../paths.ts';
import {
  createFolderWatchers,
  normalizeWatcherPathKey,
  type FolderWatcherController,
} from './folderWatcher.ts';
import { scheduleAutoAiIndexing } from '../aiAutoScheduler.ts';
import { notifyAllTaskerScanComplete } from '../alltaskerNotifier.ts';
import {
  startTrackedTask,
  updateTrackedTask,
  finishTrackedTask,
  recordTaskError,
  clearTaskError,
} from '../statusTracker.ts';
import { lText } from '../i18n.ts';
import {
  isJellyfinArtworkOrMetadata,
  getMediaType,
  isValidTimestampMs,
  getOrComputeContentHash,
  processImageFile,
  extractImageTakenAt,
  processPdfFile,
  processVideoFile,
  isAnimatedImage,
  walkDirectoryRecursiveAsync,
  yieldEventLoop,
} from './mediaProbe.ts';

export interface IngestSingleFileOptions {
  preferClientLastModified?: boolean;
}

export async function ingestSingleFile(
  folderId: number,
  folderRootAbs: string,
  fileAbsPath: string,
  originalName?: string,
  clientLastModifiedMs?: number | null,
  options?: IngestSingleFileOptions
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
    path.isAbsolute(rel) || rel.startsWith('..') ? path.basename(fileAbsPath) : rel
  );

  const filename = path.basename(fileAbsPath);
  const displayName = originalName || filename;
  const validClientMs =
    typeof clientLastModifiedMs === 'number' && isValidTimestampMs(clientLastModifiedMs)
      ? Math.floor(clientLastModifiedMs)
      : null;
  const preferClientTimestamp = Boolean(
    options?.preferClientLastModified && validClientMs !== null
  );
  const mtime = validClientMs ?? Math.floor(stat.mtimeMs);
  const birthMs =
    stat.birthtime && isValidTimestampMs(stat.birthtime.getTime())
      ? stat.birthtime.getTime()
      : null;
  const diskFallbackMs =
    validClientMs ??
    (birthMs !== null && isValidTimestampMs(stat.mtimeMs)
      ? Math.min(birthMs, stat.mtimeMs)
      : isValidTimestampMs(stat.mtimeMs)
      ? stat.mtimeMs
      : birthMs ?? Date.now());
  let takenAt = new Date(diskFallbackMs).toISOString();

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
    const expectedThumb =
      existingByPath.thumbnail_path ||
      (existingByPath.content_hash || existingByPath.file_hash
        ? `${existingByPath.content_hash || existingByPath.file_hash}.webp`
        : null);
    if (expectedThumb && fs.existsSync(path.join(THUMBNAILS_DIR, expectedThumb))) {
      return existingByPath.id;
    }
  }

  const contentHash = await getOrComputeContentHash(fileAbsPath, stat.size);
  const fileHash = contentHash;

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
    const [info, exifTakenAt] = await Promise.all([
      processImageFile(fileAbsPath, ext, contentHash),
      preferClientTimestamp ? Promise.resolve(null) : extractImageTakenAt(fileAbsPath),
    ]);
    width = info.width;
    height = info.height;
    aspectRatio = info.aspectRatio;
    thumbnailPath = info.thumbnailPath;
    previewPath = info.previewPath;
    if (exifTakenAt && !preferClientTimestamp) {
      takenAt = exifTakenAt;
    }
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
    if (info.takenAt && !preferClientTimestamp) {
      takenAt = info.takenAt;
    }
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
      // Thumbnail file is already written on disk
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
  scanState.currentFile = 'Checking folder structure...';
  const scanStartedAt = Date.now();
  const scanTaskId = 'scan-active';
  let hadFatalScanError = false;
  startTrackedTask({
    id: scanTaskId,
    type: 'scan',
    label: lText('フォルダスキャン', 'Folder Scan'),
    processed: 0,
    total: 0,
    detail: lText('フォルダ構成を確認中...', 'Checking folder structure...'),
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
      if (++loopIdx % 25 === 0) {
        await yieldEventLoop();
      }
    }

    const now = new Date().toISOString();
    try {
      db.prepare('UPDATE watched_folders SET last_scanned_at = ? WHERE enabled = 1').run(now);
    } catch {
      // Ignore if DB is locked by external tool
    }
    scanState.lastCompletedAt = now;
    scanState.currentFile = '';
    if (scanState.processedFiles > 0) {
      void notifyAllTaskerScanComplete({
        processedFiles: scanState.processedFiles,
        totalFiles: scanState.totalFiles,
        durationMs: Date.now() - scanStartedAt,
      });
    }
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
    scheduleAutoAiIndexing('scan');
  }

  return scanState;
}

export const uploadIgnoredPaths = new Set<string>();
const uploadIgnoreTimers = new Map<string, NodeJS.Timeout>();

function escapeSqlLikePrefix(prefix: string): string {
  return prefix.replace(/[\\%_]/g, '\\$&');
}

export function markPathAsUploadIngesting(absPath: string): void {
  const key = normalizeWatcherPathKey(absPath);
  const existingTimer = uploadIgnoreTimers.get(key);
  if (existingTimer) {
    clearTimeout(existingTimer);
  }
  uploadIgnoredPaths.add(key);
  const timer = setTimeout(() => {
    uploadIgnoreTimers.delete(key);
    uploadIgnoredPaths.delete(key);
  }, 10000);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  uploadIgnoreTimers.set(key, timer);
}

let activeWatcherController: FolderWatcherController | null = null;

export function getActiveWatcherCount(): number {
  return activeWatcherController ? activeWatcherController.getActiveWatcherCount() : 0;
}

export function stopFolderWatchers(): void {
  if (activeWatcherController) {
    activeWatcherController.stop();
    activeWatcherController = null;
  }
}

export function softDeleteMissingDirectoryRows(folderId: number, relativeDirPath: string): number {
  const cleaned = normalizeSlashes(relativeDirPath).replace(/^\/+|\/+$/g, '');
  if (!cleaned) return 0;
  const likePattern = `${escapeSqlLikePrefix(cleaned)}/%`;
  const rows = db
    .prepare(
      `SELECT id, relative_path, stack_id
       FROM files
       WHERE folder_id = ? AND is_deleted = 0 AND relative_path LIKE ? ESCAPE '\\'`
    )
    .all(folderId, likePattern) as Array<{
    id: number;
    relative_path: string;
    stack_id: number | null;
  }>;
  if (rows.length === 0) return 0;

  const nowIso = new Date().toISOString();
  const affectedStacks = new Set<number>();
  const updateStmt = db.prepare(
    `UPDATE files
     SET is_deleted = 1,
         deleted_at = ?,
         original_path_before_trash = ?
     WHERE id = ? AND is_deleted = 0`
  );
  const tx = db.transaction(() => {
    for (const row of rows) {
      updateStmt.run(nowIso, `watcher_unlink:${row.relative_path}`, row.id);
      if (row.stack_id) affectedStacks.add(row.stack_id);
    }
  });
  tx();

  if (affectedStacks.size > 0) {
    repairStacksIntegrity(Array.from(affectedStacks), { dissolveSingleMember: false });
  }
  console.log(
    `[Watcher] Soft-deleted ${rows.length} missing file(s) under removed directory: ${cleaned}`
  );
  return rows.length;
}

export function startFolderWatchers(): void {
  stopFolderWatchers();

  const folders = db
    .prepare('SELECT id, path FROM watched_folders WHERE enabled = 1')
    .all() as Array<{ id: number; path: string }>;

  const watchTargets = folders
    .map((folder) => ({
      id: folder.id,
      rootAbs: resolvePortableFolderPath(folder.path),
    }))
    .filter((target) => fs.existsSync(target.rootAbs));

  if (watchTargets.length === 0) return;

  activeWatcherController = createFolderWatchers(watchTargets, {
    shouldIgnorePath: (normPath) => uploadIgnoredPaths.has(normalizeWatcherPathKey(normPath)),
    onFilePresent: async (folderId, rootAbs, filePath) => {
      await ingestSingleFile(folderId, rootAbs, filePath);
      scheduleAutoAiIndexing('watcher', 8000);
    },
    onFileMissing: (folderId, _rootAbs, _filePath, relativePath) => {
      const row = db
        .prepare('SELECT id, is_deleted, stack_id FROM files WHERE folder_id = ? AND relative_path = ?')
        .get(folderId, relativePath) as
        | { id: number; is_deleted: number; stack_id: number | null }
        | undefined;
      if (row && row.is_deleted === 0) {
        const nowIso = new Date().toISOString();
        db.prepare(
          `UPDATE files
           SET is_deleted = 1,
               deleted_at = ?,
               original_path_before_trash = ?
           WHERE id = ? AND is_deleted = 0`
        ).run(nowIso, `watcher_unlink:${relativePath}`, row.id);
        if (row.stack_id) {
          repairStacksIntegrity([row.stack_id], { dissolveSingleMember: false });
        }
        console.log(
          `[Watcher] Soft-deleted missing file (metadata/tags/vectors preserved): ${relativePath} (id=${row.id})`
        );
      }
    },
    onDirMissing: (folderId, _rootAbs, _dirAbsPath, relativeDirPath) => {
      softDeleteMissingDirectoryRows(folderId, relativeDirPath);
    },
    onOverflowRescan: () => {
      void scanAllWatchedFolders();
    },
  });
}
