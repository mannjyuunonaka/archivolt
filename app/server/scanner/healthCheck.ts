import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  db,
  deleteFileRecordsInChunks,
  getOrphanDbStats,
  checkpointWal,
  type OrphanDbStats,
} from '../db.ts';
import {
  DB_PATH,
  THUMBNAILS_DIR,
  PREVIEWS_DIR,
  TRASH_DIR,
  resolvePortableFolderPath,
  normalizeSlashes,
} from '../paths.ts';
import { computeFastFingerprint, walkDirectoryRecursive } from './mediaProbe.ts';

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
  const dbBytes = safeStatSize(DB_PATH);
  const walBytes = safeStatSize(`${DB_PATH}-wal`);
  const shmBytes = safeStatSize(`${DB_PATH}-shm`);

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

  const trashDirScan = scanDirectoryWebpStats(TRASH_DIR);
  trashBytes += trashDirScan.totalBytes;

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

function computeSyncSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(65536);
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

export function relinkMissingFiles(): RelinkResult {
  const allRows = db
    .prepare(`
      SELECT f.id, f.folder_id, f.relative_path, f.filename, f.file_size, f.file_hash, f.content_hash, wf.name AS folder_name, wf.path AS folder_path
      FROM files f
      LEFT JOIN watched_folders wf ON wf.id = f.folder_id
      WHERE f.is_deleted = 0
    `)
    .all() as Array<{
    id: number;
    folder_id: number | null;
    relative_path: string;
    filename: string;
    file_size: number;
    file_hash: string;
    content_hash: string | null;
    folder_name: string | null;
    folder_path: string | null;
  }>;

  const existingDiskPathsLower = new Set<string>();
  const missingByHash = new Map<string, typeof allRows>();
  const missingSizes = new Set<number>();
  const unresolvedIds = new Set<number>();

  const registerHashKey = (key: string | null | undefined, row: (typeof allRows)[number]) => {
    if (!key) return;
    const list = missingByHash.get(key) || [];
    if (!list.some((item) => item.id === row.id)) {
      list.push(row);
      missingByHash.set(key, list);
    }
  };

  for (const row of allRows) {
    const absPath = row.folder_path
      ? path.join(resolvePortableFolderPath(row.folder_path), row.relative_path)
      : '';
    if (absPath && fs.existsSync(absPath)) {
      existingDiskPathsLower.add(path.resolve(absPath).toLowerCase());
    } else if (row.file_hash || row.content_hash) {
      unresolvedIds.add(row.id);
      if (row.file_size > 0) missingSizes.add(row.file_size);
      registerHashKey(row.content_hash, row);
      registerHashKey(row.file_hash, row);
    }
  }

  if (unresolvedIds.size === 0) {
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

  const popNextUnresolvedCandidate = (hashKey: string) => {
    const candidates = missingByHash.get(hashKey);
    if (!candidates) return null;
    while (candidates.length > 0) {
      const cand = candidates.shift()!;
      if (unresolvedIds.has(cand.id)) {
        if (candidates.length === 0) missingByHash.delete(hashKey);
        return cand;
      }
    }
    missingByHash.delete(hashKey);
    return null;
  };

  for (const folder of folders) {
    const folderRootAbs = resolvePortableFolderPath(folder.path);
    if (!fs.existsSync(folderRootAbs)) continue;

    const diskFiles = walkDirectoryRecursive(folderRootAbs);
    for (const fileAbsPath of diskFiles) {
      const normalizedAbsLower = path.resolve(fileAbsPath).toLowerCase();
      if (existingDiskPathsLower.has(normalizedAbsLower)) continue;

      let stat: fs.Stats;
      try {
        stat = fs.statSync(fileAbsPath);
      } catch {
        continue;
      }
      if (stat.size === 0 || !missingSizes.has(stat.size)) continue;

      let targetRecord: (typeof allRows)[number] | null = null;
      try {
        const fastHash = computeFastFingerprint(fileAbsPath, stat.size);
        targetRecord = popNextUnresolvedCandidate(fastHash);
        if (!targetRecord && stat.size <= 64 * 1024 * 1024) {
          const fullSha = computeSyncSha256(fileAbsPath);
          targetRecord = popNextUnresolvedCandidate(fullSha);
        }
      } catch {
        continue;
      }

      if (!targetRecord) continue;

      const newRelPath = normalizeSlashes(path.relative(folderRootAbs, fileAbsPath));
      const newFilename = path.basename(fileAbsPath);
      const newExt = path.extname(newFilename).toLowerCase();
      const newMtime = Math.floor(stat.mtimeMs);

      const tx = db.transaction(() => {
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
          db.prepare('DELETE FROM ignored_duplicates WHERE file_id_a = ? OR file_id_b = ?').run(
            conflictRow.id,
            conflictRow.id
          );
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
        unresolvedIds.delete(targetRecord.id);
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

      if (unresolvedIds.size === 0) break;
    }
    if (unresolvedIds.size === 0) break;
  }

  const remainingMissingCount = unresolvedIds.size;

  return {
    relinkedCount: relinkedItems.length,
    relinkedItems,
    remainingMissingCount,
  };
}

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

    for (const thumbFile of thumbsToCheck) {
      const thumbName = path.basename(thumbFile);
      const hashBase = thumbName.replace(/\.webp$|_preview\.webp$/, '');
      const inUse = db
        .prepare(
          'SELECT 1 FROM files WHERE thumbnail_path = ? OR preview_path = ? OR content_hash = ? OR file_hash = ? LIMIT 1'
        )
        .get(thumbName, thumbName, hashBase, hashBase);

      if (!inUse) {
        const tPath = path.join(THUMBNAILS_DIR, thumbName);
        if (fs.existsSync(tPath)) {
          try {
            fs.unlinkSync(tPath);
          } catch {
            // ignore
          }
        }
        const pPath = path.join(PREVIEWS_DIR, thumbName);
        if (fs.existsSync(pPath)) {
          try {
            fs.unlinkSync(pPath);
          } catch {
            // ignore
          }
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
