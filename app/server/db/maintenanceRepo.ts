import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import {
  APP_DIR,
  DATA_DIR,
  DB_PATH,
  BACKUPS_DIR,
  MEDIA_DIR,
  THUMBNAILS_DIR,
  PREVIEWS_DIR,
  TAG_AVATARS_DIR,
  TRASH_DIR,
  MODELS_DIR,
  resolvePortableFolderPath,
  normalizeSlashes,
} from '../paths.ts';
import { repairStacksIntegrityWithDb } from './stacksRepo.ts';
import { pickLocale, type ServerLocale } from '../i18n.ts';

export const DB_MAINTENANCE_CHUNK_SIZE = 500;

export type WalCheckpointMode = 'PASSIVE' | 'FULL' | 'RESTART' | 'TRUNCATE';

export interface WalCheckpointResult {
  ok: boolean;
  mode: WalCheckpointMode;
  busy: number;
  logPages: number;
  checkpointedPages: number;
  walBytesBefore: number;
  walBytesAfter: number;
}

export interface OrphanDbStats {
  orphanFileTagsMissingFile: number;
  orphanFileTagsMissingTag: number;
  orphanFileTagsTotal: number;
  orphanIgnoredDuplicates: number;
  staleTagThumbnailRefs: number;
  orphanFileFolderRefs: number;
}

export interface DatabaseMaintenanceResult {
  purgedFileTags: number;
  purgedFileTagsMissingFile: number;
  purgedFileTagsMissingTag: number;
  purgedIgnoredDuplicates: number;
  clearedTagThumbnails: number;
  walCheckpoint?: WalCheckpointResult;
}

export interface BackupFileInfo {
  filename: string;
  backupPath: string;
  size: number;
  createdAt: string;
}

function getWalFileSizeBytes(): number {
  try {
    const walPath = `${DB_PATH}-wal`;
    if (fs.existsSync(walPath)) {
      return fs.statSync(walPath).size;
    }
  } catch {
    // ignore stat errors
  }
  return 0;
}

function tableExists(db: Database.Database, tableName: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(tableName)
  );
}

/**
 * WALファイルのチェックポイントを実行し、不要に肥大化した -wal 領域を切り詰める
 */
export function checkpointWalWithDb(
  db: Database.Database,
  mode: WalCheckpointMode = 'TRUNCATE'
): WalCheckpointResult {
  const walBytesBefore = getWalFileSizeBytes();
  try {
    const rows = db.pragma(`wal_checkpoint(${mode})`) as Array<{
      busy: number;
      log: number;
      checkpointed: number;
    }>;
    const first = rows[0] ?? { busy: 0, log: 0, checkpointed: 0 };
    const walBytesAfter = getWalFileSizeBytes();
    if (first.busy !== 0) {
      console.warn(
        `[DB WAL] wal_checkpoint(${mode}) finished with busy=${first.busy} (log=${first.log}, checkpointed=${first.checkpointed})`
      );
    }
    return {
      ok: first.busy === 0,
      mode,
      busy: first.busy,
      logPages: first.log,
      checkpointedPages: first.checkpointed,
      walBytesBefore,
      walBytesAfter,
    };
  } catch (err) {
    console.warn(`[DB WAL] wal_checkpoint(${mode}) failed:`, err);
    return {
      ok: false,
      mode,
      busy: 1,
      logPages: 0,
      checkpointedPages: 0,
      walBytesBefore,
      walBytesAfter: getWalFileSizeBytes(),
    };
  }
}

/**
 * DB内の孤立レコード件数を読み取り専用で診断する
 */
export function getOrphanDbStatsWithDb(db: Database.Database): OrphanDbStats {
  const hasFiles = tableExists(db, 'files');
  const hasTags = tableExists(db, 'tags');
  const hasFileTags = tableExists(db, 'file_tags');
  const hasIgnored = tableExists(db, 'ignored_duplicates');
  const hasFolders = tableExists(db, 'watched_folders');

  let orphanFileTagsMissingFile = 0;
  let orphanFileTagsMissingTag = 0;
  let orphanFileTagsTotal = 0;
  let orphanIgnoredDuplicates = 0;
  let staleTagThumbnailRefs = 0;
  let orphanFileFolderRefs = 0;

  if (hasFileTags && hasFiles && hasTags) {
    const row = db
      .prepare(`
        SELECT
          COUNT(CASE WHEN NOT EXISTS (SELECT 1 FROM files f WHERE f.id = ft.file_id) THEN 1 END) AS missingFile,
          COUNT(CASE WHEN NOT EXISTS (SELECT 1 FROM tags t WHERE t.id = ft.tag_id) THEN 1 END) AS missingTag,
          COUNT(
            CASE
              WHEN NOT EXISTS (SELECT 1 FROM files f WHERE f.id = ft.file_id)
                OR NOT EXISTS (SELECT 1 FROM tags t WHERE t.id = ft.tag_id)
              THEN 1
            END
          ) AS totalOrphan
        FROM file_tags ft
      `)
      .get() as { missingFile: number; missingTag: number; totalOrphan: number } | undefined;

    orphanFileTagsMissingFile = row?.missingFile ?? 0;
    orphanFileTagsMissingTag = row?.missingTag ?? 0;
    orphanFileTagsTotal = row?.totalOrphan ?? 0;
  }

  if (hasIgnored && hasFiles) {
    const row = db
      .prepare(`
        SELECT COUNT(*) AS cnt
        FROM ignored_duplicates ig
        WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.id = ig.file_id_a)
           OR NOT EXISTS (SELECT 1 FROM files f WHERE f.id = ig.file_id_b)
      `)
      .get() as { cnt: number } | undefined;
    orphanIgnoredDuplicates = row?.cnt ?? 0;
  }

  if (hasTags && hasFiles) {
    const row = db
      .prepare(`
        SELECT COUNT(*) AS cnt
        FROM tags
        WHERE thumbnail_file_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM files f
            WHERE f.id = tags.thumbnail_file_id AND f.is_deleted = 0
          )
      `)
      .get() as { cnt: number } | undefined;
    staleTagThumbnailRefs = row?.cnt ?? 0;
  }

  if (hasFiles && hasFolders) {
    const row = db
      .prepare(`
        SELECT COUNT(*) AS cnt
        FROM files f
        WHERE f.folder_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM watched_folders wf WHERE wf.id = f.folder_id)
      `)
      .get() as { cnt: number } | undefined;
    orphanFileFolderRefs = row?.cnt ?? 0;
  }

  return {
    orphanFileTagsMissingFile,
    orphanFileTagsMissingTag,
    orphanFileTagsTotal,
    orphanIgnoredDuplicates,
    staleTagThumbnailRefs,
    orphanFileFolderRefs,
  };
}

function processIdsInChunks(
  db: Database.Database,
  selectSql: string,
  applyChunkSqlPrefix: string,
  chunkSize = DB_MAINTENANCE_CHUNK_SIZE
): number {
  let totalChanged = 0;
  const selectStmt = db.prepare(`${selectSql} LIMIT ?`);

  while (true) {
    const rows = selectStmt.all(chunkSize) as Array<{ keyId: number }>;
    if (rows.length === 0) break;

    const ids = rows.map((r) => r.keyId);
    const placeholders = ids.map(() => '?').join(',');
    const chunkStmt = db.prepare(`${applyChunkSqlPrefix} (${placeholders})`);

    const tx = db.transaction((targetIds: number[]) => {
      return chunkStmt.run(...targetIds).changes;
    });

    const changed = tx(ids);
    totalChanged += changed;

    if (changed === 0) break;
  }

  return totalChanged;
}

/**
 * 孤立した file_tags, ignored_duplicates, および削除済みファイルを参照する tags.thumbnail_file_id を
 * 500件チャンク単位のトランザクションで安全に一掃するメンテナンス関数（WALロック最小化）
 */
export function runDatabaseMaintenanceWithDb(
  db: Database.Database,
  options?: { runWalCheckpoint?: boolean }
): DatabaseMaintenanceResult {
  let purgedFileTagsMissingFile = 0;
  let purgedFileTagsMissingTag = 0;
  let purgedIgnoredDuplicates = 0;
  let clearedTagThumbnails = 0;

  try {
    const hasFiles = tableExists(db, 'files');
    const hasTags = tableExists(db, 'tags');
    const hasFileTags = tableExists(db, 'file_tags');
    const hasIgnored = tableExists(db, 'ignored_duplicates');
    const hasEmbeddings = tableExists(db, 'file_embeddings');

    if (hasEmbeddings && hasFiles) {
      processIdsInChunks(
        db,
        `SELECT rowid AS keyId FROM file_embeddings
         WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.id = file_embeddings.file_id)`,
        'DELETE FROM file_embeddings WHERE rowid IN'
      );
    }

    if (hasFileTags && hasFiles) {
      purgedFileTagsMissingFile = processIdsInChunks(
        db,
        `SELECT rowid AS keyId FROM file_tags
         WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.id = file_tags.file_id)`,
        'DELETE FROM file_tags WHERE rowid IN'
      );
    }

    if (hasFileTags && hasTags) {
      purgedFileTagsMissingTag = processIdsInChunks(
        db,
        `SELECT rowid AS keyId FROM file_tags
         WHERE NOT EXISTS (SELECT 1 FROM tags t WHERE t.id = file_tags.tag_id)`,
        'DELETE FROM file_tags WHERE rowid IN'
      );
    }

    if (hasIgnored && hasFiles) {
      purgedIgnoredDuplicates = processIdsInChunks(
        db,
        `SELECT rowid AS keyId FROM ignored_duplicates
         WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.id = ignored_duplicates.file_id_a)
            OR NOT EXISTS (SELECT 1 FROM files f WHERE f.id = ignored_duplicates.file_id_b)`,
        'DELETE FROM ignored_duplicates WHERE rowid IN'
      );
    }

    if (hasTags && hasFiles) {
      clearedTagThumbnails = processIdsInChunks(
        db,
        `SELECT id AS keyId FROM tags
         WHERE thumbnail_file_id IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM files f
             WHERE f.id = tags.thumbnail_file_id AND f.is_deleted = 0
           )`,
        'UPDATE tags SET thumbnail_file_id = NULL WHERE id IN'
      );
    }

    if (hasFiles) {
      const stackRepair = repairStacksIntegrityWithDb(db, undefined, {
        dissolveSingleMember: false,
      });
      if (stackRepair.repairedCovers > 0) {
        console.log(
          `[DB Maintenance] Repaired ${stackRepair.repairedCovers} stack(s) with missing or duplicate covers.`
        );
      }

      try {
        db.pragma('analysis_limit = 400');
        const hasStat1 = Boolean(
          db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sqlite_stat1'").get()
        );
        if (!hasStat1) {
          db.exec('ANALYZE');
        } else {
          db.pragma('optimize');
        }
      } catch {
        // Ignore if DB is temporarily locked
      }
    }
  } catch (err) {
    console.warn('[DB Maintenance] Cleanup warning:', err);
  }

  const purgedFileTags = purgedFileTagsMissingFile + purgedFileTagsMissingTag;
  const shouldCheckpoint = options?.runWalCheckpoint ?? false;
  const walCheckpoint = shouldCheckpoint ? checkpointWalWithDb(db, 'TRUNCATE') : undefined;

  if (purgedFileTags > 0 || purgedIgnoredDuplicates > 0 || clearedTagThumbnails > 0) {
    console.log(
      `[DB Maintenance] Purged orphan records: file_tags=${purgedFileTags} (missing_file=${purgedFileTagsMissingFile}, missing_tag=${purgedFileTagsMissingTag}), ignored_duplicates=${purgedIgnoredDuplicates}, cleared_tag_thumbs=${clearedTagThumbnails}`
    );
  }

  return {
    purgedFileTags,
    purgedFileTagsMissingFile,
    purgedFileTagsMissingTag,
    purgedIgnoredDuplicates,
    clearedTagThumbnails,
    walCheckpoint,
  };
}

/**
 * GIF および WebP アニメーションを高速検出し、is_animated フラグを整合させる
 */
export function syncAnimationFlagsWithDb(db: Database.Database): {
  updatedGif: number;
  updatedWebp: number;
} {
  let updatedGif = 0;
  let updatedWebp = 0;
  try {
    const gifRes = db
      .prepare("UPDATE files SET is_animated = 1 WHERE ext = '.gif' AND is_animated = 0")
      .run();
    updatedGif = gifRes.changes;

    const webpRows = db
      .prepare(`
        SELECT f.id, f.relative_path, wf.path as folder_path
        FROM files f
        JOIN watched_folders wf ON wf.id = f.folder_id
        WHERE f.ext = '.webp' AND f.is_animated = 0
      `)
      .all() as Array<{ id: number; relative_path: string; folder_path: string }>;

    const animWebpIds: number[] = [];
    for (const r of webpRows) {
      const fullPath = path.join(r.folder_path, r.relative_path);
      try {
        const fd = fs.openSync(fullPath, 'r');
        try {
          const buf = Buffer.alloc(64);
          fs.readSync(fd, buf, 0, 64, 0);
          const str = buf.toString('latin1');
          if (str.includes('ANIM') || (str.includes('VP8X') && Boolean(buf[20] & 0x02))) {
            animWebpIds.push(r.id);
          }
        } finally {
          fs.closeSync(fd);
        }
      } catch {
        // ignore missing or unreadable file
      }
    }

    if (animWebpIds.length > 0) {
      const updateStmt = db.prepare('UPDATE files SET is_animated = 1 WHERE id = ?');
      const tx = db.transaction(() => {
        for (const id of animWebpIds) {
          updateStmt.run(id);
        }
      });
      tx();
      updatedWebp = animWebpIds.length;
    }
  } catch (err) {
    console.warn('[AnimationSync] Error syncing animation flags:', err);
  }
  return { updatedGif, updatedWebp };
}

function formatBackupTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad(date.getMonth() + 1);
  const dd = pad(date.getDate());
  const hh = pad(date.getHours());
  const min = pad(date.getMinutes());
  const ss = pad(date.getSeconds());
  return `${yyyy}${mm}${dd}-${hh}${min}${ss}`;
}

export function listDatabaseBackups(): BackupFileInfo[] {
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  }
  const entries = fs.readdirSync(BACKUPS_DIR, { withFileTypes: true });
  const backups: BackupFileInfo[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.sqlite')) continue;
    const fullPath = path.join(BACKUPS_DIR, entry.name);
    try {
      const stat = fs.statSync(fullPath);
      backups.push({
        filename: entry.name,
        backupPath: fullPath,
        size: stat.size,
        createdAt: stat.mtime.toISOString(),
      });
    } catch {
      // ignore unreadable file
    }
  }
  backups.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return backups;
}

export function rotateDatabaseBackups(maxGenerations = 10): string[] {
  const backups = listDatabaseBackups();
  const deletedFilenames: string[] = [];
  if (backups.length > maxGenerations) {
    const toDelete = backups.slice(maxGenerations);
    for (const item of toDelete) {
      try {
        fs.unlinkSync(item.backupPath);
        deletedFilenames.push(item.filename);
      } catch {
        // ignore deletion failure
      }
    }
  }
  return deletedFilenames;
}

export class BackupDestinationError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'BackupDestinationError';
  }
}

function normalizePathForCompare(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function resolveRealPathOrExistingAncestor(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  const tailSegments: string[] = [];
  let cursor = resolved;
  while (true) {
    try {
      if (fs.existsSync(cursor)) {
        const real = fs.realpathSync(cursor);
        return tailSegments.length > 0 ? path.join(real, ...tailSegments.reverse()) : real;
      }
    } catch {
      // fall through
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    tailSegments.push(path.basename(cursor));
    cursor = parent;
  }
  return resolved;
}

function isSameOrSubPath(candidate: string, protectedRoot: string): boolean {
  const base = normalizePathForCompare(resolveRealPathOrExistingAncestor(protectedRoot));
  const target = normalizePathForCompare(resolveRealPathOrExistingAncestor(candidate));
  const rel = path.relative(base, target);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function validateBackupDestDirWithDb(
  db: Database.Database,
  customDestDir: unknown,
  locale: ServerLocale = 'en'
): string {
  if (typeof customDestDir !== 'string') {
    throw new BackupDestinationError(
      pickLocale(locale, 'バックアップ先パスが不正です', 'Invalid backup destination directory')
    );
  }
  const trimmed = customDestDir.trim();
  if (!trimmed || trimmed.includes('\0')) {
    throw new BackupDestinationError(
      pickLocale(locale, 'バックアップ先パスが不正です', 'Invalid backup destination directory')
    );
  }

  const resolved = path.resolve(trimmed);
  const root = path.parse(resolved).root;
  if (normalizePathForCompare(resolved) === normalizePathForCompare(root)) {
    throw new BackupDestinationError(
      pickLocale(
        locale,
        'ドライブ直下やルートディレクトリはバックアップ先に指定できません',
        'Cannot write backups directly to a filesystem root directory'
      )
    );
  }

  // If the destination already exists, it must be a directory (not a file/device)
  if (fs.existsSync(resolved)) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolved);
    } catch {
      throw new BackupDestinationError(
        pickLocale(
          locale,
          '指定されたバックアップ先にアクセスできません',
          'Cannot access the specified backup destination'
        )
      );
    }
    if (!stat.isDirectory()) {
      throw new BackupDestinationError(
        pickLocale(
          locale,
          'バックアップ先にはディレクトリを指定してください',
          'Backup destination must be a directory'
        )
      );
    }
  }

  // Allow default BACKUPS_DIR (and subdirectories inside it) explicitly
  if (isSameOrSubPath(resolved, BACKUPS_DIR)) {
    return resolved;
  }

  const protectedRoots: string[] = [
    APP_DIR,
    MEDIA_DIR,
    THUMBNAILS_DIR,
    PREVIEWS_DIR,
    TAG_AVATARS_DIR,
    TRASH_DIR,
    MODELS_DIR,
  ];

  // Also protect DATA_DIR root itself (where live library.sqlite & auth_config.json reside)
  if (normalizePathForCompare(resolveRealPathOrExistingAncestor(resolved)) === normalizePathForCompare(resolveRealPathOrExistingAncestor(DATA_DIR))) {
    throw new BackupDestinationError(
      pickLocale(
        locale,
        'アプリケーションのデータ領域直下にはバックアップを作成できません',
        'Cannot write backups directly into the application data root directory'
      )
    );
  }

  // Protect all configured watched_folders (e.g. read-only media vaults)
  if (tableExists(db, 'watched_folders')) {
    const folders = db
      .prepare('SELECT path FROM watched_folders')
      .all() as Array<{ path: string }>;
    for (const f of folders) {
      if (f.path) {
        protectedRoots.push(resolvePortableFolderPath(f.path));
      }
    }
  }

  for (const rootDir of protectedRoots) {
    if (isSameOrSubPath(resolved, rootDir)) {
      throw new BackupDestinationError(
        pickLocale(
          locale,
          'アプリ実行フォルダ・監視フォルダ・メディア領域はバックアップ先に指定できません',
          'Backup destination cannot be inside the application directory, media directory, or watched folders'
        )
      );
    }
  }

  return resolved;
}

export function createDatabaseBackupWithDb(
  db: Database.Database,
  customDestDir?: string,
  maxGenerations = 10,
  locale: ServerLocale = 'en'
): { filename: string; backupPath: string; size: number; createdAt: string; rotatedOut: string[] } {
  const hasCustom = customDestDir !== undefined && customDestDir !== null && customDestDir !== '';
  const targetDir = hasCustom
    ? validateBackupDestDirWithDb(db, customDestDir, locale)
    : BACKUPS_DIR;
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  const now = new Date();
  let filename = `library-${formatBackupTimestamp(now)}.sqlite`;
  let backupPath = path.join(targetDir, filename);
  if (fs.existsSync(backupPath)) {
    filename = `library-${formatBackupTimestamp(now)}-${now.getMilliseconds()}.sqlite`;
    backupPath = path.join(targetDir, filename);
  }

  const walResult = checkpointWalWithDb(db, 'TRUNCATE');
  if (walResult.walBytesBefore > 0) {
    console.log(
      `[Backup] Pre-backup wal_checkpoint(TRUNCATE): ok=${walResult.ok}, busy=${walResult.busy}, wal=${Math.round(walResult.walBytesBefore / 1024)}KB -> ${Math.round(walResult.walBytesAfter / 1024)}KB`
    );
  }
  fs.copyFileSync(DB_PATH, backupPath);
  const stat = fs.statSync(backupPath);

  let rotatedOut: string[] = [];
  if (!hasCustom || normalizePathForCompare(targetDir) === normalizePathForCompare(BACKUPS_DIR)) {
    rotatedOut = rotateDatabaseBackups(maxGenerations);
  }

  return {
    filename,
    backupPath,
    size: stat.size,
    createdAt: stat.mtime.toISOString(),
    rotatedOut,
  };
}

export function deleteDatabaseBackup(filename: string, locale: ServerLocale = 'en'): boolean {
  const safeName = path.basename(filename);
  if (!safeName || !safeName.endsWith('.sqlite') || safeName !== filename) {
    throw new Error(
      pickLocale(locale, '不正なバックアップファイル名です', 'Invalid backup filename')
    );
  }
  const fullPath = path.join(BACKUPS_DIR, safeName);
  if (!fs.existsSync(fullPath)) {
    return false;
  }
  fs.unlinkSync(fullPath);
  return true;
}

/**
 * 指定ファイルID群および関連テーブル（file_tags, ignored_duplicates, icloud_assets_map, tags.thumbnail_file_id）を
 * 500件チャンク分割＋トランザクション単位で安全に削除する共通ヘルパー
 */
export function deleteFileRecordsInChunksWithDb(
  db: Database.Database,
  fileIds: number[],
  chunkSize = DB_MAINTENANCE_CHUNK_SIZE
): number {
  if (!Array.isArray(fileIds) || fileIds.length === 0) {
    return 0;
  }

  const hasIcloudMap = tableExists(db, 'icloud_assets_map');
  const hasTags = tableExists(db, 'tags');
  let totalDeleted = 0;

  for (let i = 0; i < fileIds.length; i += chunkSize) {
    const chunk = fileIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(',');

    const tx = db.transaction(() => {
      db.prepare(`DELETE FROM file_tags WHERE file_id IN (${placeholders})`).run(...chunk);
      db.prepare(
        `DELETE FROM ignored_duplicates WHERE file_id_a IN (${placeholders}) OR file_id_b IN (${placeholders})`
      ).run(...chunk, ...chunk);
      if (hasIcloudMap) {
        db.prepare(`DELETE FROM icloud_assets_map WHERE file_id IN (${placeholders})`).run(
          ...chunk
        );
      }
      if (hasTags) {
        db.prepare(
          `UPDATE tags SET thumbnail_file_id = NULL WHERE thumbnail_file_id IN (${placeholders})`
        ).run(...chunk);
      }
      return db.prepare(`DELETE FROM files WHERE id IN (${placeholders})`).run(...chunk).changes;
    });

    totalDeleted += tx();
  }

  return totalDeleted;
}

interface GhostCheckItem {
  id: number;
  folder_id: number | null;
  relative_path: string;
  filename: string;
  folder_path: string | null;
}

type GhostCandidateResolution =
  | { status: 'offline' }
  | { status: 'ready'; targetPath: string | null; isAbs: boolean; folderAbs: string | null };

function checkPathExistsCached(targetPath: string, cache: Map<string, boolean>): boolean {
  const cached = cache.get(targetPath);
  if (cached !== undefined) return cached;
  let exists = false;
  try {
    exists = fs.existsSync(targetPath);
  } catch {
    exists = false;
  }
  cache.set(targetPath, exists);
  return exists;
}

function resolveGhostCandidatePath(
  item: GhostCheckItem,
  existsCache: Map<string, boolean>,
  loggedOfflineRoots: Set<string>
): GhostCandidateResolution {
  const isAbs = Boolean(
    item.relative_path &&
      (path.isAbsolute(item.relative_path) || /^[a-zA-Z]:[/\\]/.test(item.relative_path))
  );

  let folderAbs: string | null = null;
  if (item.folder_path) {
    folderAbs = resolvePortableFolderPath(item.folder_path);
    if (!checkPathExistsCached(folderAbs, existsCache)) {
      if (!loggedOfflineRoots.has(folderAbs)) {
        loggedOfflineRoots.add(folderAbs);
        console.warn(`[Cleanup] Skipping ghost check for offline watched folder: ${folderAbs}`);
      }
      return { status: 'offline' };
    }
  }

  let targetPath: string | null = null;
  if (isAbs) {
    targetPath = path.normalize(item.relative_path);
    const rootPath = path.parse(targetPath).root;
    if (rootPath && !checkPathExistsCached(rootPath, existsCache)) {
      if (!loggedOfflineRoots.has(rootPath)) {
        loggedOfflineRoots.add(rootPath);
        console.warn(`[Cleanup] Skipping ghost check for offline drive/root: ${rootPath}`);
      }
      return { status: 'offline' };
    }
  } else if (folderAbs) {
    targetPath = path.join(folderAbs, item.relative_path);
  } else if (item.relative_path) {
    targetPath = resolvePortableFolderPath(item.relative_path);
  }

  return { status: 'ready', targetPath, isAbs, folderAbs };
}

function reconcileGhostOrNormalizePath(
  db: Database.Database,
  item: GhostCheckItem,
  exists: boolean,
  resolution: Extract<GhostCandidateResolution, { status: 'ready' }>,
  ghostIds: number[]
): void {
  if (!resolution.targetPath || !exists) {
    ghostIds.push(item.id);
    return;
  }
  if (resolution.isAbs && resolution.folderAbs) {
    const properRel = normalizeSlashes(
      path.relative(path.resolve(resolution.folderAbs), path.resolve(resolution.targetPath))
    );
    const duplicate = db
      .prepare(
        'SELECT id FROM files WHERE folder_id = ? AND relative_path = ? AND id != ? LIMIT 1'
      )
      .get(item.folder_id, properRel, item.id) as { id: number } | undefined;

    if (duplicate) {
      ghostIds.push(item.id);
    } else {
      try {
        db.prepare('UPDATE files SET relative_path = ? WHERE id = ?').run(properRel, item.id);
      } catch {
        ghostIds.push(item.id);
      }
    }
  }
}

export function cleanupGhostRecordsWithDb(db: Database.Database): number {
  const allFiles = db
    .prepare(
      `SELECT f.id, f.folder_id, f.relative_path, f.filename, wf.path AS folder_path
       FROM files f
       LEFT JOIN watched_folders wf ON wf.id = f.folder_id`
    )
    .all() as GhostCheckItem[];

  const ghostIds: number[] = [];
  const existsCache = new Map<string, boolean>();
  const loggedOfflineRoots = new Set<string>();

  for (const item of allFiles) {
    const resolution = resolveGhostCandidatePath(item, existsCache, loggedOfflineRoots);
    if (resolution.status === 'offline') continue;

    const exists = Boolean(resolution.targetPath && fs.existsSync(resolution.targetPath));
    reconcileGhostOrNormalizePath(db, item, exists, resolution, ghostIds);
  }

  if (ghostIds.length > 0) {
    deleteFileRecordsInChunksWithDb(db, ghostIds);
    checkpointWalWithDb(db, 'TRUNCATE');
    console.log(`[Cleanup] Removed ${ghostIds.length} ghost file records from DB.`);
  }

  return ghostIds.length;
}

export async function cleanupGhostRecordsAsyncWithDb(db: Database.Database): Promise<number> {
  const allFiles = db
    .prepare(
      `SELECT f.id, f.folder_id, f.relative_path, f.filename, wf.path AS folder_path
       FROM files f
       LEFT JOIN watched_folders wf ON wf.id = f.folder_id`
    )
    .all() as GhostCheckItem[];

  const ghostIds: number[] = [];
  const existsCache = new Map<string, boolean>();
  const loggedOfflineRoots = new Set<string>();
  let checked = 0;

  for (const item of allFiles) {
    const resolution = resolveGhostCandidatePath(item, existsCache, loggedOfflineRoots);
    if (resolution.status !== 'offline') {
      let exists = false;
      if (resolution.targetPath) {
        try {
          await fs.promises.access(resolution.targetPath);
          exists = true;
        } catch {
          exists = false;
        }
      }
      reconcileGhostOrNormalizePath(db, item, exists, resolution, ghostIds);
    }

    if (++checked % 50 === 0) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  if (ghostIds.length > 0) {
    deleteFileRecordsInChunksWithDb(db, ghostIds);
    checkpointWalWithDb(db, 'TRUNCATE');
    console.log(`[Cleanup] Removed ${ghostIds.length} ghost file records from DB.`);
  }

  return ghostIds.length;
}
