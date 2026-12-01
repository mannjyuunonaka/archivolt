import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import {
  DB_PATH,
  BACKUPS_DIR,
  ensureDirectories,
  resolvePortableFolderPath,
  normalizeSlashes,
} from './paths.ts';
import {
  AUTH_CONFIG_PATH,
  hashPasswordScrypt,
  ensureAuthConfigInitialized,
  getAuthConfig,
  computeExpectedSessionToken,
  verifyPasswordAndCreateToken,
  verifySessionToken,
  verifyLocalApiKey,
  revokeSessionToken,
  listDeviceSessions,
  revokeDeviceSessionById,
  completeInitialAuthSetup,
  updateAuthSettings,
  type PublicDeviceSession,
} from './db/authStore.ts';
import {
  getUploadDefaultFoldersWithDb,
  saveUploadDefaultFoldersWithDb,
  type UploadDefaultFolders,
} from './db/settingsRepo.ts';

ensureDirectories();

export {
  AUTH_CONFIG_PATH,
  hashPasswordScrypt,
  ensureAuthConfigInitialized,
  getAuthConfig,
  computeExpectedSessionToken,
  verifyPasswordAndCreateToken,
  verifySessionToken,
  verifyLocalApiKey,
  revokeSessionToken,
  listDeviceSessions,
  revokeDeviceSessionById,
  completeInitialAuthSetup,
  updateAuthSettings,
  type PublicDeviceSession,
  type UploadDefaultFolders,
};

export const db = new Database(DB_PATH, { timeout: 10000 });

// 永続的なタグプリセットテーブルおよび設定テーブルを即時初期化
try {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tag_presets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      tag_ids TEXT NOT NULL DEFAULT '[]',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // tags テーブルのマイグレーション（thumbnail_file_id, custom_avatar_path, avatar_updated_at, is_category, sort_rule, pin_position）
  const tagTableInfo = db.prepare('PRAGMA table_info(tags)').all() as Array<{ name: string }>;
  if (tagTableInfo.length > 0) {
    if (!tagTableInfo.some((col) => col.name === 'thumbnail_file_id')) {
      db.exec('ALTER TABLE tags ADD COLUMN thumbnail_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL');
    }
    if (!tagTableInfo.some((col) => col.name === 'custom_avatar_path')) {
      db.exec('ALTER TABLE tags ADD COLUMN custom_avatar_path TEXT');
    }
    if (!tagTableInfo.some((col) => col.name === 'avatar_updated_at')) {
      db.exec('ALTER TABLE tags ADD COLUMN avatar_updated_at INTEGER');
    }
    if (!tagTableInfo.some((col) => col.name === 'is_category')) {
      db.exec('ALTER TABLE tags ADD COLUMN is_category INTEGER NOT NULL DEFAULT 0');
    }
    if (!tagTableInfo.some((col) => col.name === 'sort_rule')) {
      db.exec("ALTER TABLE tags ADD COLUMN sort_rule TEXT NOT NULL DEFAULT 'manual'");
    }
    if (!tagTableInfo.some((col) => col.name === 'pin_position')) {
      db.exec("ALTER TABLE tags ADD COLUMN pin_position TEXT NOT NULL DEFAULT 'none'");
    }
  }
} catch (e) {
  console.warn('[DB] Could not ensure ignored_duplicates / tags columns:', e);
}

// Enable high-performance WAL mode and memory tuning
try {
  db.pragma('busy_timeout = 10000');
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.pragma('temp_store = MEMORY');
  db.pragma('cache_size = -64000'); // 64MB cache
  db.pragma('mmap_size = 268435456'); // 256MB Memory-mapped I/O
  db.pragma('wal_autocheckpoint = 1000');
  db.pragma('journal_size_limit = 67108864'); // 64MB
} catch {
  // Ignore lock warnings during background commits
}

export interface DbTagBadge {
  id: number;
  name: string;
  color: string;
  parent_id?: number | null;
}

export interface DbFileRow {
  id: number;
  folder_id: number | null;
  folder_name: string | null;
  relative_path: string;
  filename: string;
  original_name: string | null;
  ext: string;
  media_type: 'image' | 'video' | 'pdf';
  file_size: number;
  file_hash: string;
  content_hash: string | null;
  width: number;
  height: number;
  aspect_ratio: number;
  duration: number;
  page_count?: number;
  thumbnail_path: string | null;
  preview_path: string | null;
  taken_at: string | null;
  mtime: number;
  is_deleted: number;
  deleted_at: string | null;
  original_path_before_trash: string | null;
  rating: number;
  is_favorite?: number;
  thumb_version?: number;
  notes: string;
  rotation: number;
  custom_order: number | null;
  stack_id?: number | null;
  stack_order?: number;
  is_stack_cover?: number;
  stack_count?: number;
  is_animated?: number;
  author?: string | null;
  source_work?: string | null;
  series_name?: string | null;
  volume_number?: number | null;
  created_at: string;
}

export interface QueriedMediaFileItem extends Partial<DbFileRow> {
  id: number;
  ext: string;
  media_type: 'image' | 'video' | 'pdf';
  file_size: number;
  file_hash: string;
  width: number;
  height: number;
  aspect_ratio?: number;
  page_count?: number;
  filename: string;
  taken_at: string | null;
  mtime: number;
  created_at?: string;
  tags?: number[] | DbTagBadge[];
  stack_count?: number;
  is_animated?: number;
  author?: string | null;
  source_work?: string | null;
  series_name?: string | null;
  volume_number?: number | null;
}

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

function tableExists(tableName: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(tableName)
  );
}

/**
 * WALファイルのチェックポイントを実行し、不要に肥大化した -wal 領域を切り詰める
 */
export function checkpointWal(mode: WalCheckpointMode = 'TRUNCATE'): WalCheckpointResult {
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
export function getOrphanDbStats(): OrphanDbStats {
  const hasFiles = tableExists('files');
  const hasTags = tableExists('tags');
  const hasFileTags = tableExists('file_tags');
  const hasIgnored = tableExists('ignored_duplicates');
  const hasFolders = tableExists('watched_folders');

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

    // 無限ループ防止の安全ガード
    if (changed === 0) break;
  }

  return totalChanged;
}

/**
 * 孤立した file_tags, ignored_duplicates, および削除済みファイルを参照する tags.thumbnail_file_id を
 * 500件チャンク単位のトランザクションで安全に一掃するメンテナンス関数（WALロック最小化）
 */
export function runDatabaseMaintenance(options?: {
  runWalCheckpoint?: boolean;
}): DatabaseMaintenanceResult {
  let purgedFileTagsMissingFile = 0;
  let purgedFileTagsMissingTag = 0;
  let purgedIgnoredDuplicates = 0;
  let clearedTagThumbnails = 0;

  try {
    const hasFiles = tableExists('files');
    const hasTags = tableExists('tags');
    const hasFileTags = tableExists('file_tags');
    const hasIgnored = tableExists('ignored_duplicates');

    if (hasFileTags && hasFiles) {
      purgedFileTagsMissingFile = processIdsInChunks(
        `SELECT rowid AS keyId FROM file_tags
         WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.id = file_tags.file_id)`,
        'DELETE FROM file_tags WHERE rowid IN'
      );
    }

    if (hasFileTags && hasTags) {
      purgedFileTagsMissingTag = processIdsInChunks(
        `SELECT rowid AS keyId FROM file_tags
         WHERE NOT EXISTS (SELECT 1 FROM tags t WHERE t.id = file_tags.tag_id)`,
        'DELETE FROM file_tags WHERE rowid IN'
      );
    }

    if (hasIgnored && hasFiles) {
      purgedIgnoredDuplicates = processIdsInChunks(
        `SELECT rowid AS keyId FROM ignored_duplicates
         WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.id = ignored_duplicates.file_id_a)
            OR NOT EXISTS (SELECT 1 FROM files f WHERE f.id = ignored_duplicates.file_id_b)`,
        'DELETE FROM ignored_duplicates WHERE rowid IN'
      );
    }

    if (hasTags && hasFiles) {
      clearedTagThumbnails = processIdsInChunks(
        `SELECT id AS keyId FROM tags
         WHERE thumbnail_file_id IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM files f
             WHERE f.id = tags.thumbnail_file_id AND f.is_deleted = 0
           )`,
        'UPDATE tags SET thumbnail_file_id = NULL WHERE id IN'
      );
    }
  } catch (err) {
    console.warn('[DB Maintenance] Cleanup warning:', err);
  }

  const purgedFileTags = purgedFileTagsMissingFile + purgedFileTagsMissingTag;
  const shouldCheckpoint = options?.runWalCheckpoint ?? false;
  const walCheckpoint = shouldCheckpoint ? checkpointWal('TRUNCATE') : undefined;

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

export function initDatabase(): void {
  ensureAuthConfigInitialized();

  try {
    const filesTableExists = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='files'")
      .get();
    if (filesTableExists) {
      const tableInfo = db.prepare('PRAGMA table_info(files)').all() as Array<{ name: string }>;
      const colNames = new Set(tableInfo.map((c) => c.name));

      if (!colNames.has('content_hash')) db.exec('ALTER TABLE files ADD COLUMN content_hash TEXT;');
      if (!colNames.has('original_name')) db.exec('ALTER TABLE files ADD COLUMN original_name TEXT;');
      if (!colNames.has('rotation')) db.exec('ALTER TABLE files ADD COLUMN rotation INTEGER NOT NULL DEFAULT 0;');
      if (!colNames.has('is_favorite')) db.exec('ALTER TABLE files ADD COLUMN is_favorite INTEGER DEFAULT 0;');
      if (!colNames.has('custom_order')) db.exec('ALTER TABLE files ADD COLUMN custom_order REAL;');
      if (!colNames.has('thumb_version')) db.exec('ALTER TABLE files ADD COLUMN thumb_version INTEGER NOT NULL DEFAULT 0;');
      if (!colNames.has('phash')) {
        db.exec('ALTER TABLE files ADD COLUMN phash TEXT;');
      }
      db.exec('CREATE INDEX IF NOT EXISTS idx_files_phash ON files(phash);');

      // 差分・シリーズ（スタック）用カラム & インデックス
      if (!colNames.has('stack_id')) db.exec('ALTER TABLE files ADD COLUMN stack_id INTEGER;');
      if (!colNames.has('stack_order')) db.exec('ALTER TABLE files ADD COLUMN stack_order INTEGER NOT NULL DEFAULT 0;');
      if (!colNames.has('is_stack_cover')) db.exec('ALTER TABLE files ADD COLUMN is_stack_cover INTEGER NOT NULL DEFAULT 0;');
      db.exec('CREATE INDEX IF NOT EXISTS idx_files_stack ON files(stack_id, stack_order ASC);');
      db.exec('CREATE INDEX IF NOT EXISTS idx_files_stack_cover ON files(is_stack_cover, stack_id);');

      // 厳密に単調増加するスタック採番テーブル（解散後のID再利用によるキャッシュ混入を永久防止）
      db.exec(`
        CREATE TABLE IF NOT EXISTS stack_sequences (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
      `);
      const maxFileStackRow = db.prepare('SELECT COALESCE(MAX(stack_id), 0) AS max_id FROM files').get() as { max_id: number };
      const maxSeqRow = db.prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM stack_sequences').get() as { max_id: number };
      const targetMax = Math.max(maxFileStackRow.max_id, maxSeqRow.max_id);
      if (targetMax > maxSeqRow.max_id) {
        db.prepare('INSERT INTO stack_sequences (id, created_at) VALUES (?, datetime(\'now\'))').run(targetMax);
      }

      // 起動ごとの無駄な全件UPDATEロックをガード（未設定行が存在する場合のみ実行）
      const needsCustomOrder = db.prepare('SELECT 1 FROM files WHERE custom_order IS NULL LIMIT 1').get();
      if (needsCustomOrder) {
        db.exec('UPDATE files SET custom_order = id * 1000.0 WHERE custom_order IS NULL;');
      }

      const needsContentHash = db.prepare("SELECT 1 FROM files WHERE content_hash IS NULL OR content_hash = '' LIMIT 1").get();
      if (needsContentHash) {
        db.exec("UPDATE files SET content_hash = file_hash WHERE content_hash IS NULL OR content_hash = '';");
      }

      const needsOriginalName = db.prepare("SELECT 1 FROM files WHERE original_name IS NULL OR original_name = '' LIMIT 1").get();
      if (needsOriginalName) {
        db.exec("UPDATE files SET original_name = filename WHERE original_name IS NULL OR original_name = '';");
      }

      if (!colNames.has('is_animated')) {
        db.exec('ALTER TABLE files ADD COLUMN is_animated INTEGER NOT NULL DEFAULT 0;');
        db.exec('CREATE INDEX IF NOT EXISTS idx_files_active_animated ON files(is_deleted, is_animated);');
      }
      if (!colNames.has('page_count')) {
        db.exec('ALTER TABLE files ADD COLUMN page_count INTEGER NOT NULL DEFAULT 0;');
      }
      if (!colNames.has('author')) {
        db.exec('ALTER TABLE files ADD COLUMN author TEXT DEFAULT NULL;');
      }
      if (!colNames.has('source_work')) {
        db.exec('ALTER TABLE files ADD COLUMN source_work TEXT DEFAULT NULL;');
      }
      if (!colNames.has('series_name')) {
        db.exec('ALTER TABLE files ADD COLUMN series_name TEXT DEFAULT NULL;');
      }
      if (!colNames.has('volume_number')) {
        db.exec('ALTER TABLE files ADD COLUMN volume_number REAL DEFAULT NULL;');
      }
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_files_author ON files(author);
        CREATE INDEX IF NOT EXISTS idx_files_source_work ON files(source_work);
        CREATE INDEX IF NOT EXISTS idx_files_series_name ON files(series_name);
        CREATE INDEX IF NOT EXISTS idx_files_pdf_bookshelf ON files(media_type, is_deleted, author, source_work, series_name, volume_number);
      `);

      // マイグレーション: files.media_type の CHECK 制約に 'pdf' が含まれていない場合は安全に再構築
      const filesTableSqlRow = db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'files'")
        .get() as { sql?: string } | undefined;
      if (filesTableSqlRow?.sql && !filesTableSqlRow.sql.includes("'pdf'")) {
        const fileIndexSqls = (
          db
            .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'files' AND sql IS NOT NULL")
            .all() as Array<{ sql: string }>
        ).map((r) => r.sql);
        const migratedSql = filesTableSqlRow.sql
          .replace(/^CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["'`]?files["'`]?/i, 'CREATE TABLE files_new')
          .replace(
            /CHECK\s*\(\s*media_type\s+IN\s*\(\s*'image'\s*,\s*'video'\s*\)\s*\)/i,
            "CHECK(media_type IN ('image', 'video', 'pdf'))"
          );
        if (migratedSql !== filesTableSqlRow.sql && migratedSql.includes("'pdf'")) {
          db.pragma('foreign_keys = OFF');
          try {
            const migrateTx = db.transaction(() => {
              db.exec(migratedSql);
              db.exec('INSERT INTO files_new SELECT * FROM files;');
              db.exec('DROP TABLE files;');
              db.exec('ALTER TABLE files_new RENAME TO files;');
              for (const idxSql of fileIndexSqls) {
                db.exec(idxSql);
              }
            });
            migrateTx();
            console.log('[DB Migration] Migrated files.media_type CHECK constraint to include pdf');
          } finally {
            db.pragma('foreign_keys = ON');
          }
        }
      }

      // 10万件向け複合インデックス整備
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_files_active_taken_at ON files(is_deleted, taken_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_files_active_created_at ON files(is_deleted, created_at DESC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_files_active_custom_order ON files(is_deleted, custom_order ASC, id DESC);
        CREATE INDEX IF NOT EXISTS idx_files_active_folder ON files(folder_id, is_deleted);
        CREATE INDEX IF NOT EXISTS idx_files_active_media_type ON files(is_deleted, media_type);
        CREATE INDEX IF NOT EXISTS idx_files_active_size ON files(is_deleted, media_type, file_size);
        CREATE INDEX IF NOT EXISTS idx_files_active_favorite ON files(is_deleted, is_favorite);
        CREATE INDEX IF NOT EXISTS idx_files_is_favorite ON files(is_favorite);
        CREATE INDEX IF NOT EXISTS idx_files_custom_order ON files(custom_order);
        CREATE INDEX IF NOT EXISTS idx_files_content_hash ON files(content_hash);
        CREATE INDEX IF NOT EXISTS idx_files_hash ON files(file_hash);
        CREATE INDEX IF NOT EXISTS idx_file_tags_tag ON file_tags(tag_id);
        CREATE INDEX IF NOT EXISTS idx_file_tags_file ON file_tags(file_id);
        CREATE INDEX IF NOT EXISTS idx_file_tags_tag_file ON file_tags(tag_id, file_id);
        CREATE INDEX IF NOT EXISTS idx_file_tags_file_tag ON file_tags(file_id, tag_id);
        CREATE INDEX IF NOT EXISTS idx_tags_parent_sort ON tags(parent_id, sort_order, name);
      `);
    }
  } catch (err) {
    console.warn('[DB] Migration check warning:', err);
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS ignored_duplicates (
      file_id_a INTEGER NOT NULL,
      file_id_b INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (file_id_a, file_id_b)
    );
    CREATE INDEX IF NOT EXISTS idx_ignored_duplicates_b ON ignored_duplicates(file_id_b, file_id_a);

    CREATE TABLE IF NOT EXISTS tag_presets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      tag_ids TEXT NOT NULL DEFAULT '[]',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS file_embeddings (
      file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      model_version TEXT NOT NULL,
      embedding BLOB NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (file_id, model_version)
    );
    CREATE INDEX IF NOT EXISTS idx_file_embeddings_model ON file_embeddings(model_version);
  `);

  // 孤立した file_tags / ignored_duplicates / 削除済みサムネイル参照の500件チャンク一掃 ＋ 起動時WALチェックポイント(TRUNCATE)
  runDatabaseMaintenance({ runWalCheckpoint: true });

  const existingTable = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='watched_folders'")
    .get();
  if (existingTable) {
    ensureFilesFtsIndex();
    return;
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS watched_folders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      path TEXT NOT NULL UNIQUE,
      is_default_inbox INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_scanned_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      folder_id INTEGER REFERENCES watched_folders(id) ON DELETE SET NULL,
      relative_path TEXT NOT NULL,
      filename TEXT NOT NULL,
      original_name TEXT,
      ext TEXT NOT NULL,
      media_type TEXT NOT NULL CHECK(media_type IN ('image', 'video', 'pdf')),
      file_size INTEGER NOT NULL,
      file_hash TEXT NOT NULL,
      content_hash TEXT,
      width INTEGER DEFAULT 0,
      height INTEGER DEFAULT 0,
      aspect_ratio REAL DEFAULT 1.0,
      duration REAL DEFAULT 0,
      page_count INTEGER NOT NULL DEFAULT 0,
      thumbnail_path TEXT,
      preview_path TEXT,
      taken_at TEXT,
      mtime INTEGER NOT NULL DEFAULT 0,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      deleted_at TEXT,
      original_path_before_trash TEXT,
      rating INTEGER NOT NULL DEFAULT 0,
      is_favorite INTEGER NOT NULL DEFAULT 0,
      thumb_version INTEGER NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      rotation INTEGER NOT NULL DEFAULT 0,
      custom_order REAL,
      stack_id INTEGER,
      stack_order INTEGER NOT NULL DEFAULT 0,
      is_stack_cover INTEGER NOT NULL DEFAULT 0,
      is_animated INTEGER NOT NULL DEFAULT 0,
      author TEXT DEFAULT NULL,
      source_work TEXT DEFAULT NULL,
      series_name TEXT DEFAULT NULL,
      volume_number REAL DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(folder_id, relative_path)
    );

    CREATE INDEX IF NOT EXISTS idx_files_active_animated ON files(is_deleted, is_animated);

    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      parent_id INTEGER REFERENCES tags(id) ON DELETE CASCADE,
      color TEXT NOT NULL DEFAULT '#3b82f6',
      is_pinned INTEGER NOT NULL DEFAULT 0,
      thumbnail_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
      is_category INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      sort_rule TEXT NOT NULL DEFAULT 'manual',
      pin_position TEXT NOT NULL DEFAULT 'none',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS file_tags (
      file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (file_id, tag_id)
    );

    CREATE TABLE IF NOT EXISTS smart_lists (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      icon TEXT NOT NULL DEFAULT 'Sparkles',
      color TEXT NOT NULL DEFAULT '#8b5cf6',
      query_json TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tag_presets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      tag_ids TEXT NOT NULL DEFAULT '[]',
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS file_embeddings (
      file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      model_version TEXT NOT NULL,
      embedding BLOB NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (file_id, model_version)
    );
    CREATE INDEX IF NOT EXISTS idx_file_embeddings_model ON file_embeddings(model_version);
  `);

  // マイグレーション: tags テーブルに thumbnail_file_id, custom_avatar_path, avatar_updated_at カラムが存在しない場合は安全に追加
  try {
    const tagTableInfo = db.prepare('PRAGMA table_info(tags)').all() as Array<{ name: string }>;
    if (!tagTableInfo.some((col) => col.name === 'thumbnail_file_id')) {
      db.exec('ALTER TABLE tags ADD COLUMN thumbnail_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL');
    }
    if (!tagTableInfo.some((col) => col.name === 'custom_avatar_path')) {
      db.exec('ALTER TABLE tags ADD COLUMN custom_avatar_path TEXT');
    }
    if (!tagTableInfo.some((col) => col.name === 'avatar_updated_at')) {
      db.exec('ALTER TABLE tags ADD COLUMN avatar_updated_at INTEGER');
    }
    if (!tagTableInfo.some((col) => col.name === 'is_category')) {
      db.exec('ALTER TABLE tags ADD COLUMN is_category INTEGER NOT NULL DEFAULT 0');
    }

    const fileCols = db.prepare('PRAGMA table_info(files)').all() as Array<{ name: string }>;
    if (!fileCols.some((col) => col.name === 'is_animated')) {
      db.exec('ALTER TABLE files ADD COLUMN is_animated INTEGER NOT NULL DEFAULT 0');
      db.exec('CREATE INDEX IF NOT EXISTS idx_files_active_animated ON files(is_deleted, is_animated)');
    }
    if (!fileCols.some((col) => col.name === 'page_count')) {
      db.exec('ALTER TABLE files ADD COLUMN page_count INTEGER NOT NULL DEFAULT 0');
    }
    if (!fileCols.some((col) => col.name === 'author')) {
      db.exec('ALTER TABLE files ADD COLUMN author TEXT DEFAULT NULL');
    }
    if (!fileCols.some((col) => col.name === 'source_work')) {
      db.exec('ALTER TABLE files ADD COLUMN source_work TEXT DEFAULT NULL');
    }
    if (!fileCols.some((col) => col.name === 'series_name')) {
      db.exec('ALTER TABLE files ADD COLUMN series_name TEXT DEFAULT NULL');
    }
    if (!fileCols.some((col) => col.name === 'volume_number')) {
      db.exec('ALTER TABLE files ADD COLUMN volume_number REAL DEFAULT NULL');
    }
  } catch (e) {
    console.warn('[DB Migration] columns check warning:', e);
  }

  // FTS5 trigram 全文検索インデックスおよび同期トリガーを構築
  ensureFilesFtsIndex();

  // 初回起動時・スキャン時に GIF および WebPアニメフラグを整合
  syncAnimationFlags();
}

const FILES_FTS_VERSION = 'v1_trigram';
let isFilesFtsReady = false;

export function ensureFilesFtsIndex(): void {
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS files_fts USING fts5(
        filename,
        relative_path,
        notes,
        author,
        source_work,
        series_name,
        content='files',
        content_rowid='id',
        tokenize='trigram'
      );

      CREATE TRIGGER IF NOT EXISTS files_fts_ai AFTER INSERT ON files BEGIN
        INSERT INTO files_fts(rowid, filename, relative_path, notes, author, source_work, series_name)
        VALUES (new.id, COALESCE(new.filename, ''), COALESCE(new.relative_path, ''), COALESCE(new.notes, ''), COALESCE(new.author, ''), COALESCE(new.source_work, ''), COALESCE(new.series_name, ''));
      END;

      CREATE TRIGGER IF NOT EXISTS files_fts_ad AFTER DELETE ON files BEGIN
        INSERT INTO files_fts(files_fts, rowid, filename, relative_path, notes, author, source_work, series_name)
        VALUES ('delete', old.id, COALESCE(old.filename, ''), COALESCE(old.relative_path, ''), COALESCE(old.notes, ''), COALESCE(old.author, ''), COALESCE(old.source_work, ''), COALESCE(old.series_name, ''));
      END;

      CREATE TRIGGER IF NOT EXISTS files_fts_au AFTER UPDATE OF filename, relative_path, notes, author, source_work, series_name ON files BEGIN
        INSERT INTO files_fts(files_fts, rowid, filename, relative_path, notes, author, source_work, series_name)
        VALUES ('delete', old.id, COALESCE(old.filename, ''), COALESCE(old.relative_path, ''), COALESCE(old.notes, ''), COALESCE(old.author, ''), COALESCE(old.source_work, ''), COALESCE(old.series_name, ''));
        INSERT INTO files_fts(rowid, filename, relative_path, notes, author, source_work, series_name)
        VALUES (new.id, COALESCE(new.filename, ''), COALESCE(new.relative_path, ''), COALESCE(new.notes, ''), COALESCE(new.author, ''), COALESCE(new.source_work, ''), COALESCE(new.series_name, ''));
      END;
    `);

    const marker = db
      .prepare("SELECT value FROM app_settings WHERE key = 'files_fts_version'")
      .get() as { value?: string } | undefined;

    if (marker?.value !== FILES_FTS_VERSION) {
      const t0 = performance.now();
      db.exec("INSERT INTO files_fts(files_fts) VALUES('rebuild');");
      db.prepare(`
        INSERT INTO app_settings (key, value, updated_at)
        VALUES ('files_fts_version', ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_at = datetime('now')
      `).run(FILES_FTS_VERSION);
      const elapsed = (performance.now() - t0).toFixed(1);
      console.log(`[DB FTS5] Built files_fts (${FILES_FTS_VERSION}) index in ${elapsed}ms`);
    }

    isFilesFtsReady = true;
  } catch (err) {
    isFilesFtsReady = false;
    console.warn('[DB FTS5] Failed to initialize files_fts (falling back to LIKE):', err);
  }
}

function toFts5TrigramPhrase(term: string): string {
  return `"${term.replace(/"/g, '""')}"`;
}

/**
 * GIF および WebP アニメーションを高速検出し、is_animated フラグを整合させる
 */
export function syncAnimationFlags(): { updatedGif: number; updatedWebp: number } {
  let updatedGif = 0;
  let updatedWebp = 0;
  try {
    // 1. .gif は全件アニメーション扱い
    const gifRes = db.prepare("UPDATE files SET is_animated = 1 WHERE ext = '.gif' AND is_animated = 0").run();
    updatedGif = gifRes.changes;

    // 2. .webp のうち ANIM チャンクまたは VP8X アニメーションビットを含むファイルを走査
    const webpRows = db.prepare(`
      SELECT f.id, f.relative_path, wf.path as folder_path
      FROM files f
      JOIN watched_folders wf ON wf.id = f.folder_id
      WHERE f.ext = '.webp' AND f.is_animated = 0
    `).all() as Array<{ id: number; relative_path: string; folder_path: string }>;

    const animWebpIds: number[] = [];
    for (const r of webpRows) {
      const fullPath = path.join(r.folder_path, r.relative_path);
      try {
        const fd = fs.openSync(fullPath, 'r');
        const buf = Buffer.alloc(64);
        fs.readSync(fd, buf, 0, 64, 0);
        fs.closeSync(fd);
        const str = buf.toString('latin1');
        if (str.includes('ANIM') || (str.includes('VP8X') && Boolean(buf[20] & 0x02))) {
          animWebpIds.push(r.id);
        }
      } catch {}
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

export interface SearchQueryOptions {
  includeMode?: 'AND' | 'OR';
  includeTagIds?: number[];
  excludeTagIds?: number[];
  untaggedOnly?: boolean;
  favoriteOnly?: boolean;
  favoriteFirst?: boolean;
  collapseStacks?: boolean;
  daysWithin?: number; // 追加: 直近N日以内
  mediaType?: 'all' | 'image' | 'video' | 'animation' | 'pdf';
  folderId?: number | null;
  isDeleted?: boolean;
  searchText?: string;
  author?: string | null;
  sourceWork?: string | null;
  seriesName?: string | null;
  recursive?: boolean;
  sortBy?: 'taken_at' | 'created_at' | 'file_size' | 'filename' | 'rating' | 'custom' | 'custom_order' | 'random';
  sortOrder?: 'asc' | 'desc';
  randomSeed?: number;
  limit?: number;
  offset?: number;
  cursor?: string | null;
  all?: boolean;
}

export interface QueryFilesResult {
  items: QueriedMediaFileItem[];
  files: QueriedMediaFileItem[];
  total: number;
  count: number;
  hasMore: boolean;
  nextCursor?: string | null;
  limit?: number;
  offset?: number;
  tagMap?: Record<number, DbTagBadge>;
}

interface FilesKeysetCursorPayload {
  s: string;
  o: 'asc' | 'desc';
  f: 0 | 1;
  fav: 0 | 1;
  v: string | number;
  id: number;
}

function encodeFilesCursor(payload: FilesKeysetCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeFilesCursor(raw: string | null | undefined): FilesKeysetCursorPayload | null {
  if (!raw || typeof raw !== 'string' || raw.length > 512) return null;
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as Partial<FilesKeysetCursorPayload>;
    if (
      typeof parsed.s !== 'string' ||
      (parsed.o !== 'asc' && parsed.o !== 'desc') ||
      (parsed.f !== 0 && parsed.f !== 1) ||
      (parsed.fav !== 0 && parsed.fav !== 1) ||
      (typeof parsed.v !== 'string' && typeof parsed.v !== 'number') ||
      typeof parsed.id !== 'number' ||
      !Number.isInteger(parsed.id) ||
      parsed.id <= 0
    ) {
      return null;
    }
    return parsed as FilesKeysetCursorPayload;
  } catch {
    return null;
  }
}

function extractSortKeyValue(row: DbFileRow, sortBy: string): string | number {
  switch (sortBy) {
    case 'created_at':
      return row.created_at;
    case 'file_size':
      return row.file_size;
    case 'filename':
      return row.filename;
    case 'rating':
      return row.rating;
    case 'custom':
    case 'custom_order':
      return row.custom_order ?? row.id * 1000.0;
    case 'taken_at':
    default:
      return row.taken_at ?? row.created_at;
  }
}

/**
 * 子孫タグID群をメモリ上のツリー走査で高速に事前展開（相関再帰CTEのクエリプランナ負荷を完全解消）
 */
export function expandDescendantTagIds(seedTagIds: number[]): number[] {
  if (seedTagIds.length === 0) return [];
  const allTags = db.prepare('SELECT id, parent_id FROM tags').all() as Array<{ id: number; parent_id: number | null }>;
  const childMap = new Map<number, number[]>();
  for (const t of allTags) {
    if (t.parent_id !== null) {
      const list = childMap.get(t.parent_id) || [];
      list.push(t.id);
      childMap.set(t.parent_id, list);
    }
  }

  const result = new Set<number>();
  const queue = [...seedTagIds];
  while (queue.length > 0) {
    const cur = queue.pop()!;
    if (!result.has(cur)) {
      result.add(cur);
      const children = childMap.get(cur);
      if (children) {
        queue.push(...children);
      }
    }
  }
  return Array.from(result);
}

export function buildQueryWhere(options: SearchQueryOptions): {
  whereClauses: string[];
  params: (string | number)[];
} {
  const {
    includeMode = 'AND',
    includeTagIds = [],
    excludeTagIds = [],
    untaggedOnly = false,
    favoriteOnly = false,
    daysWithin,
    mediaType = 'all',
    folderId = null,
    isDeleted = false,
    searchText = '',
    recursive = true,
  } = options;

  const whereClauses: string[] = ['f.is_deleted = ?'];
  const params: (string | number)[] = [isDeleted ? 1 : 0];

  if (favoriteOnly) {
    whereClauses.push('f.is_favorite = 1');
  }

  // 差分・シリーズを代表画像のみに束ねる（非スタック画像 + スタック代表カバー画像）
  if (options.collapseStacks) {
    whereClauses.push('(f.stack_id IS NULL OR f.is_stack_cover = 1)');
  }

  if (daysWithin !== undefined && Number(daysWithin) > 0) {
    whereClauses.push("COALESCE(f.taken_at, f.created_at) >= datetime('now', ?)");
    params.push(`-${Number(daysWithin)} days`);
  }

  if (mediaType === 'image' || mediaType === 'video' || mediaType === 'pdf') {
    whereClauses.push('f.media_type = ?');
    params.push(mediaType);
  } else if (mediaType === 'animation') {
    whereClauses.push('f.is_animated = 1');
  } else if (!isDeleted) {
    // PDF は全体リスト (mediaType === 'all') には出力せず、PDF本棚 (mediaType === 'pdf') を開いたときのみ表示する
    whereClauses.push("(f.media_type IS NULL OR f.media_type != 'pdf')");
  }

  if (folderId !== null && folderId !== undefined) {
    whereClauses.push('f.folder_id = ?');
    params.push(folderId);
  }

  if (options.author && options.author.trim()) {
    whereClauses.push('f.author = ?');
    params.push(options.author.trim());
  }

  if (options.sourceWork && options.sourceWork.trim()) {
    whereClauses.push('f.source_work = ?');
    params.push(options.sourceWork.trim());
  }

  if (options.seriesName && options.seriesName.trim()) {
    whereClauses.push('f.series_name = ?');
    params.push(options.seriesName.trim());
  }

  const trimmedSearch = searchText.trim();
  if (trimmedSearch) {
    // FTS5 trigram は3文字以上の部分一致（日本語/英語/ファイル名・メモ）を高速インデックス検索
    if (isFilesFtsReady && trimmedSearch.length >= 3) {
      const ftsPhrase = toFts5TrigramPhrase(trimmedSearch);
      whereClauses.push('f.id IN (SELECT rowid FROM files_fts WHERE files_fts MATCH ?)');
      params.push(ftsPhrase);
    } else {
      whereClauses.push(
        '(f.filename LIKE ? OR f.relative_path LIKE ? OR f.notes LIKE ?)'
      );
      const likeParam = `%${trimmedSearch}%`;
      params.push(likeParam, likeParam, likeParam);
    }
  }

  if (untaggedOnly) {
    whereClauses.push('NOT EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id)');
  } else if (includeTagIds.length > 0) {
    if (includeMode === 'AND') {
      for (const tagId of includeTagIds) {
        const expanded = recursive ? expandDescendantTagIds([tagId]) : [tagId];
        if (expanded.length === 1) {
          whereClauses.push('EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id = ?)');
          params.push(expanded[0]);
        } else {
          const ph = expanded.map(() => '?').join(',');
          whereClauses.push(`EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id IN (${ph}))`);
          params.push(...expanded);
        }
      }
    } else {
      // OR mode
      const expanded = recursive ? expandDescendantTagIds(includeTagIds) : includeTagIds;
      if (expanded.length === 1) {
        whereClauses.push('EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id = ?)');
        params.push(expanded[0]);
      } else {
        const ph = expanded.map(() => '?').join(',');
        whereClauses.push(`EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id IN (${ph}))`);
        params.push(...expanded);
      }
    }
  }

  if (excludeTagIds.length > 0) {
    const expanded = recursive ? expandDescendantTagIds(excludeTagIds) : excludeTagIds;
    if (expanded.length === 1) {
      whereClauses.push('NOT EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id = ?)');
      params.push(expanded[0]);
    } else {
      const ph = expanded.map(() => '?').join(',');
      whereClauses.push(`NOT EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id IN (${ph}))`);
      params.push(...expanded);
    }
  }

  return { whereClauses, params };
}

export function countFiles(options: SearchQueryOptions): number {
  const { whereClauses, params } = buildQueryWhere(options);
  const sql = `SELECT COUNT(*) AS total FROM files f WHERE ${whereClauses.join(' AND ')}`;
  const row = db.prepare(sql).get(...params) as { total: number } | undefined;
  return row ? row.total : 0;
}

export function queryFiles(options: SearchQueryOptions): QueryFilesResult {
  const {
    limit,
    offset = 0,
    sortBy = 'taken_at',
    sortOrder = 'desc',
  } = options;

  const { whereClauses, params } = buildQueryWhere(options);

  const validSortColumns: Record<string, string> = {
    taken_at: 'COALESCE(f.taken_at, f.created_at)',
    created_at: 'f.created_at',
    file_size: 'f.file_size',
    filename: 'f.filename',
    rating: 'f.rating',
    custom: 'COALESCE(f.custom_order, f.id * 1000.0)',
    custom_order: 'COALESCE(f.custom_order, f.id * 1000.0)',
    random: 'RANDOM()',
  };
  const hasSeededRandom = sortBy === 'random' && typeof options.randomSeed === 'number' && Number.isFinite(options.randomSeed);
  const orderCol = hasSeededRandom
    ? '((((f.id + ?) * 2654435761) >> 8) & 2147483647)'
    : (validSortColumns[sortBy] || validSortColumns.taken_at);
  const normalizedOrder: 'asc' | 'desc' = sortOrder === 'asc' ? 'asc' : 'desc';
  const orderDir = sortBy === 'random' ? '' : normalizedOrder === 'asc' ? 'ASC' : 'DESC';
  const favoriteFlag: 0 | 1 = options.favoriteFirst ? 1 : 0;
  const favoritePrefix = options.favoriteFirst ? 'f.is_favorite DESC, ' : '';

  // キーセットカーソル検証（random 以外の決定的ソートでは OFFSET 走査と毎ページ COUNT(*) を回避）
  const isPaginated = !options.all && limit !== undefined && limit > 0;
  const parsedCursor =
    isPaginated && sortBy !== 'random' ? decodeFilesCursor(options.cursor) : null;
  const activeCursor =
    parsedCursor &&
    parsedCursor.s === sortBy &&
    parsedCursor.o === normalizedOrder &&
    parsedCursor.f === favoriteFlag
      ? parsedCursor
      : null;

  let total = -1;
  if (isPaginated && !activeCursor) {
    total = countFiles(options);
  }

  const effectiveWhere = [...whereClauses];
  const queryParams: (string | number)[] = [...params];

  if (activeCursor) {
    const afterCoreClause =
      normalizedOrder === 'desc'
        ? `(${orderCol}, f.id) < (?, ?)`
        : `((${orderCol} > ?) OR (${orderCol} = ? AND f.id < ?))`;
    const afterCoreParams: (string | number)[] =
      normalizedOrder === 'desc'
        ? [activeCursor.v, activeCursor.id]
        : [activeCursor.v, activeCursor.v, activeCursor.id];

    if (options.favoriteFirst) {
      if (activeCursor.fav === 1) {
        effectiveWhere.push(`(f.is_favorite = 0 OR (f.is_favorite = 1 AND ${afterCoreClause}))`);
      } else {
        effectiveWhere.push(`(f.is_favorite = 0 AND ${afterCoreClause})`);
      }
      queryParams.push(...afterCoreParams);
    } else {
      effectiveWhere.push(afterCoreClause);
      queryParams.push(...afterCoreParams);
    }
  }

  // 10万件スケール対応: json_group_array と JSON.parse の 10万回実行を完全撤廃
  let sql = `
    SELECT
      f.id, f.folder_id, f.relative_path, f.filename, f.original_name, f.ext,
      f.media_type, f.file_size, f.file_hash, f.content_hash,
      f.width, f.height, f.aspect_ratio, f.duration, f.page_count,
      f.thumbnail_path, f.preview_path, f.taken_at, f.mtime,
      f.is_deleted, f.deleted_at, f.original_path_before_trash,
      f.rating, f.is_favorite, f.thumb_version, f.notes, f.rotation, f.custom_order, f.created_at,
      f.stack_id, f.stack_order, f.is_stack_cover, f.is_animated,
      f.author, f.source_work, f.series_name, f.volume_number,
      wf.name AS folder_name
    FROM files f
    LEFT JOIN watched_folders wf ON wf.id = f.folder_id
    WHERE ${effectiveWhere.join(' AND ')}
    ORDER BY ${favoritePrefix}${orderCol} ${orderDir}, f.id DESC
  `;

  if (hasSeededRandom) {
    queryParams.push(Math.floor(options.randomSeed!));
  }
  // 一括取得時の上限を 200,000 件へ引き上げ
  const safeLimit = options.all ? 200000 : (limit !== undefined && limit > 0 ? limit : 200000);
  if (activeCursor) {
    sql += ' LIMIT ?';
    queryParams.push(safeLimit + 1);
  } else {
    sql += ' LIMIT ? OFFSET ?';
    queryParams.push(safeLimit, offset);
  }

  const rawFileRows = db.prepare(sql).all(...queryParams) as DbFileRow[];
  const cursorHasMore = activeCursor ? rawFileRows.length > safeLimit : false;
  const fileRows = activeCursor && cursorHasMore ? rawFileRows.slice(0, safeLimit) : rawFileRows;

  if (fileRows.length === 0) {
    return {
      items: [],
      files: [],
      total: activeCursor ? -1 : total,
      count: 0,
      hasMore: false,
      nextCursor: null,
      limit,
      offset,
    };
  }

  // タグ辞書を作成
  const allDbTags = db.prepare('SELECT id, name, color, parent_id FROM tags').all() as DbTagBadge[];
  const tagMap: Record<number, DbTagBadge> = {};
  for (const t of allDbTags) {
    tagMap[t.id] = t;
  }

  // カバリングインデックス経由で対象ファイルのタグ紐付けをシーケンシャル取得
  const fileIdList = fileRows.map((r) => r.id);
  const fileTagIdMap = new Map<number, number[]>();
  
  const CHUNK_SIZE = 500;
  for (let i = 0; i < fileIdList.length; i += CHUNK_SIZE) {
    const chunk = fileIdList.slice(i, i + CHUNK_SIZE);
    const ph = chunk.map(() => '?').join(',');
    const tagLinks = db
      .prepare(`SELECT file_id, tag_id FROM file_tags WHERE file_id IN (${ph})`)
      .all(...chunk) as Array<{ file_id: number; tag_id: number }>;

    for (const link of tagLinks) {
      let list = fileTagIdMap.get(link.file_id);
      if (!list) {
        list = [];
        fileTagIdMap.set(link.file_id, list);
      }
      list.push(link.tag_id);
    }
  }

  // スタックに属するメディアの内包件数を一括集計
  const stackCountMap = new Map<number, number>();
  const uniqueStackIds = Array.from(
    new Set(fileRows.map((r) => r.stack_id).filter((sid): sid is number => typeof sid === 'number' && sid > 0))
  );
  if (uniqueStackIds.length > 0) {
    for (let i = 0; i < uniqueStackIds.length; i += CHUNK_SIZE) {
      const chunk = uniqueStackIds.slice(i, i + CHUNK_SIZE);
      const ph = chunk.map(() => '?').join(',');
      const rows = db
        .prepare(`SELECT stack_id, COUNT(*) AS count FROM files WHERE is_deleted = 0 AND stack_id IN (${ph}) GROUP BY stack_id`)
        .all(...chunk) as Array<{ stack_id: number; count: number }>;
      for (const r of rows) {
        stackCountMap.set(r.stack_id, r.count);
      }
    }
  }

  const items: QueriedMediaFileItem[] = fileRows.map((row) => {
    const item: QueriedMediaFileItem = {
      id: row.id,
      ext: row.ext,
      media_type:
        row.media_type === 'video' ? 'video' : row.media_type === 'pdf' ? 'pdf' : 'image',
      file_size: row.file_size,
      file_hash: row.file_hash,
      width: row.width,
      height: row.height,
      filename: row.filename,
      taken_at: row.taken_at,
      mtime: row.mtime,
    };

    if (row.original_name && row.original_name !== row.filename) {
      item.original_name = row.original_name;
    }
    if (row.relative_path && row.relative_path !== row.filename) {
      item.relative_path = row.relative_path;
    }
    if (row.content_hash && row.content_hash !== row.file_hash) {
      item.content_hash = row.content_hash;
    }
    const standardThumb = row.file_hash ? `${row.file_hash}.webp` : null;
    if (row.thumbnail_path && row.thumbnail_path !== standardThumb) {
      item.thumbnail_path = row.thumbnail_path;
    }
    if (row.duration) item.duration = row.duration;
    if (row.page_count) item.page_count = row.page_count;
    if (row.preview_path) item.preview_path = row.preview_path;
    if (row.folder_id) item.folder_id = row.folder_id;
    if (row.is_favorite) item.is_favorite = 1;
    if (row.rating) item.rating = row.rating;
    if (row.rotation) item.rotation = row.rotation;
    if (row.notes) item.notes = row.notes;
    if (row.thumb_version) item.thumb_version = row.thumb_version;
    if (row.custom_order != null && row.custom_order !== row.id * 1000.0) {
      item.custom_order = row.custom_order;
    }
    if (row.stack_id) {
      item.stack_id = row.stack_id;
      if (row.stack_order) item.stack_order = row.stack_order;
      if (row.is_stack_cover) item.is_stack_cover = 1;
      const count = stackCountMap.get(row.stack_id);
      if (count) item.stack_count = count;
    }
    if (row.is_animated) {
      item.is_animated = 1;
    }
    if (row.author) item.author = row.author;
    if (row.source_work) item.source_work = row.source_work;
    if (row.series_name) item.series_name = row.series_name;
    if (row.volume_number !== null && row.volume_number !== undefined) {
      item.volume_number = row.volume_number;
    }
    if (row.is_deleted) {
      item.is_deleted = 1;
      if (row.deleted_at) item.deleted_at = row.deleted_at;
      if (row.original_path_before_trash) item.original_path_before_trash = row.original_path_before_trash;
    }

    const tags = fileTagIdMap.get(row.id);
    if (tags && tags.length > 0) {
      item.tags = tags;
    }

    return item;
  });

  if (options.all || limit === undefined) {
    total = items.length;
  }

  const hasMore = activeCursor
    ? cursorHasMore
    : isPaginated
      ? offset + items.length < total
      : false;

  const lastRow = fileRows[fileRows.length - 1];
  const nextCursor =
    hasMore && lastRow && sortBy !== 'random'
      ? encodeFilesCursor({
          s: sortBy,
          o: normalizedOrder,
          f: favoriteFlag,
          fav: lastRow.is_favorite ? 1 : 0,
          v: extractSortKeyValue(lastRow, sortBy),
          id: lastRow.id,
        })
      : null;

  return {
    items,
    files: items,
    tagMap,
    total,
    count: items.length,
    hasMore,
    nextCursor,
    limit,
    offset,
  };
}

export interface BackupFileInfo {
  filename: string;
  backupPath: string;
  size: number;
  createdAt: string;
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

export function createDatabaseBackup(
  customDestDir?: string,
  maxGenerations = 10
): { filename: string; backupPath: string; size: number; createdAt: string; rotatedOut: string[] } {
  const targetDir = customDestDir ? path.resolve(customDestDir) : BACKUPS_DIR;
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

  const walResult = checkpointWal('TRUNCATE');
  if (walResult.walBytesBefore > 0) {
    console.log(
      `[Backup] Pre-backup wal_checkpoint(TRUNCATE): ok=${walResult.ok}, busy=${walResult.busy}, wal=${Math.round(walResult.walBytesBefore / 1024)}KB -> ${Math.round(walResult.walBytesAfter / 1024)}KB`
    );
  }
  fs.copyFileSync(DB_PATH, backupPath);
  const stat = fs.statSync(backupPath);

  let rotatedOut: string[] = [];
  if (!customDestDir || path.resolve(customDestDir) === path.resolve(BACKUPS_DIR)) {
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

export function deleteDatabaseBackup(filename: string): boolean {
  const safeName = path.basename(filename);
  if (!safeName || !safeName.endsWith('.sqlite') || safeName !== filename) {
    throw new Error('不正なバックアップファイル名です');
  }
  const fullPath = path.join(BACKUPS_DIR, safeName);
  if (!fs.existsSync(fullPath)) {
    return false;
  }
  fs.unlinkSync(fullPath);
  return true;
}

/**
 * ID指定で完全なメディアレコード（付与タグ一覧付き）を取得
 */
export function getMediaFileById(fileId: number): QueriedMediaFileItem | null {
  const row = db
    .prepare(`
      SELECT
        f.id, f.folder_id, f.relative_path, f.filename, f.original_name, f.ext,
        f.media_type, f.file_size, f.file_hash, f.content_hash,
        f.width, f.height, f.aspect_ratio, f.duration, f.page_count,
        f.thumbnail_path, f.preview_path, f.taken_at, f.mtime,
        f.is_deleted, f.deleted_at, f.original_path_before_trash,
        f.rating, f.is_favorite, f.thumb_version, f.notes, f.rotation, f.custom_order, f.created_at, f.is_animated,
        f.author, f.source_work, f.series_name, f.volume_number,
        wf.name AS folder_name
      FROM files f
      LEFT JOIN watched_folders wf ON wf.id = f.folder_id
      WHERE f.id = ?
    `)
    .get(fileId) as DbFileRow | undefined;

  if (!row) return null;

  const tagRows = db
    .prepare(`
      SELECT t.id, t.name, t.color, t.parent_id
      FROM file_tags ft
      JOIN tags t ON t.id = ft.tag_id
      WHERE ft.file_id = ?
      ORDER BY t.sort_order ASC, t.name ASC
    `)
    .all(fileId) as DbTagBadge[];

  return {
    ...row,
    thumbnail_path:
      row.thumbnail_path ||
      (row.content_hash || row.file_hash ? `${row.content_hash || row.file_hash}.webp` : null),
    preview_path:
      row.preview_path ||
      (row.content_hash || row.file_hash ? `${row.content_hash || row.file_hash}_preview.webp` : null),
    tags: tagRows,
  };
}

/**
 * 指定ファイルID群および関連テーブル（file_tags, ignored_duplicates, icloud_assets_map, tags.thumbnail_file_id）を
 * 500件チャンク分割＋トランザクション単位で安全に削除する共通ヘルパー
 */
export function deleteFileRecordsInChunks(
  fileIds: number[],
  chunkSize = DB_MAINTENANCE_CHUNK_SIZE
): number {
  if (!Array.isArray(fileIds) || fileIds.length === 0) {
    return 0;
  }

  const hasIcloudMap = tableExists('icloud_assets_map');
  const hasIgnoredDuplicates = tableExists('ignored_duplicates');
  const hasTags = tableExists('tags');
  let totalDeleted = 0;

  for (let i = 0; i < fileIds.length; i += chunkSize) {
    const chunk = fileIds.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => '?').join(',');

    const tx = db.transaction(() => {
      db.prepare(`DELETE FROM file_tags WHERE file_id IN (${placeholders})`).run(...chunk);
      if (hasIgnoredDuplicates) {
        db.prepare(
          `DELETE FROM ignored_duplicates WHERE file_id_a IN (${placeholders}) OR file_id_b IN (${placeholders})`
        ).run(...chunk, ...chunk);
      }
      if (hasIcloudMap) {
        db.prepare(`DELETE FROM icloud_assets_map WHERE file_id IN (${placeholders})`).run(...chunk);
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
    // Do not treat files as ghosts when a watched folder's root/drive is temporarily disconnected.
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
    // 実体は存在するが、relative_path に誤って絶対パスが保存されていた場合
    const properRel = normalizeSlashes(
      path.relative(path.resolve(resolution.folderAbs), path.resolve(resolution.targetPath))
    );
    const duplicate = db
      .prepare(
        'SELECT id FROM files WHERE folder_id = ? AND relative_path = ? AND id != ? LIMIT 1'
      )
      .get(item.folder_id, properRel, item.id) as { id: number } | undefined;

    if (duplicate) {
      // 正規の相対パスレコードが既に存在していれば、この重複レコードを削除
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

/**
 * ディスク上に実体ファイルが存在しない孤立ゴーストレコードおよび誤った絶対パス重複の自動クリーンアップ
 */
export function cleanupGhostRecords(): number {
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
    reconcileGhostOrNormalizePath(item, exists, resolution, ghostIds);
  }

  if (ghostIds.length > 0) {
    deleteFileRecordsInChunks(ghostIds);
    checkpointWal('TRUNCATE');
    console.log(`[Cleanup] Removed ${ghostIds.length} ghost file records from DB.`);
  }

  return ghostIds.length;
}

/**
 * イベントループをブロックせずに非同期バッチで孤立ゴーストレコードを検出・削除する
 */
export async function cleanupGhostRecordsAsync(): Promise<number> {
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
      reconcileGhostOrNormalizePath(item, exists, resolution, ghostIds);
    }

    if (++checked % 50 === 0) {
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  }

  if (ghostIds.length > 0) {
    deleteFileRecordsInChunks(ghostIds);
    checkpointWal('TRUNCATE');
    console.log(`[Cleanup] Removed ${ghostIds.length} ghost file records from DB.`);
  }

  return ghostIds.length;
}

/**
 * 差分・シリーズ（スタック）の新規作成
 */
export function createMediaStack(fileIds: number[], coverFileId?: number): number {
  if (!Array.isArray(fileIds) || fileIds.length < 2) {
    throw new Error('スタックには2枚以上のメディアが必要です');
  }

  // 1. 選択されたメディアが既に別のスタックに属している場合、安全に旧スタックから離脱・旧スタックを整頓
  for (const id of fileIds) {
    removeFromStack(id);
  }

  // 2. 厳密に単調増加する新しいユニーク stack_id を採番（絶対に過去の解散済みIDを再利用しない）
  const info = db.prepare("INSERT INTO stack_sequences (created_at) VALUES (datetime('now'))").run();
  const nextStackId = Number(info.lastInsertRowid);
  const coverId = coverFileId && fileIds.includes(coverFileId) ? coverFileId : fileIds[0];

  const updateStmt = db.prepare(`
    UPDATE files
    SET stack_id = ?, stack_order = ?, is_stack_cover = ?
    WHERE id = ?
  `);

  const tx = db.transaction(() => {
    fileIds.forEach((id, index) => {
      const isCover = id === coverId ? 1 : 0;
      updateStmt.run(nextStackId, index, isCover, id);
    });
  });
  tx();

  return nextStackId;
}

/**
 * 既存スタックへメディアを追加
 */
export function addToMediaStack(stackId: number, fileIds: number[]): void {
  const maxOrderRow = db
    .prepare('SELECT COALESCE(MAX(stack_order), -1) AS max_order FROM files WHERE stack_id = ?')
    .get(stackId) as { max_order: number };
  let curOrder = maxOrderRow.max_order + 1;

  const updateStmt = db.prepare(
    'UPDATE files SET stack_id = ?, stack_order = ?, is_stack_cover = 0 WHERE id = ?'
  );
  const tx = db.transaction(() => {
    for (const fid of fileIds) {
      updateStmt.run(stackId, curOrder++, fid);
    }
  });
  tx();
}

/**
 * スタック内メディアの前後並び順序を更新
 */
export function updateStackOrder(stackId: number, orderedFileIds: number[]): void {
  const updateStmt = db.prepare('UPDATE files SET stack_order = ? WHERE stack_id = ? AND id = ?');
  const tx = db.transaction(() => {
    orderedFileIds.forEach((fid, index) => {
      updateStmt.run(index, stackId, fid);
    });
  });
  tx();
}

/**
 * スタック代表カバー画像の指定
 */
export function setStackCover(stackId: number, coverFileId: number): void {
  const tx = db.transaction(() => {
    db.prepare('UPDATE files SET is_stack_cover = 0 WHERE stack_id = ?').run(stackId);
    db.prepare('UPDATE files SET is_stack_cover = 1 WHERE stack_id = ? AND id = ?').run(
      stackId,
      coverFileId
    );
  });
  tx();
}

/**
 * スタックから1枚除外（残りが1枚ならスタック自動解消）
 */
export function removeFromStack(fileId: number): void {
  const file = db
    .prepare('SELECT stack_id, is_stack_cover FROM files WHERE id = ?')
    .get(fileId) as { stack_id: number | null; is_stack_cover: number } | undefined;
  if (!file || !file.stack_id) return;
  const stackId = file.stack_id;

  const tx = db.transaction(() => {
    // 対象メディアのスタック解除
    db.prepare('UPDATE files SET stack_id = NULL, stack_order = 0, is_stack_cover = 0 WHERE id = ?').run(fileId);

    // 残りのアクティブメディアを確認
    const remaining = db
      .prepare('SELECT id FROM files WHERE stack_id = ? AND is_deleted = 0 ORDER BY stack_order ASC')
      .all(stackId) as Array<{ id: number }>;

    if (remaining.length <= 1) {
      // 1枚以下ならスタック自動解散
      db.prepare('UPDATE files SET stack_id = NULL, stack_order = 0, is_stack_cover = 0 WHERE stack_id = ?').run(stackId);
    } else if (file.is_stack_cover === 1) {
      // 代表画像が除外された場合は、残りの先頭メディアを代表に自動昇格
      db.prepare('UPDATE files SET is_stack_cover = 1 WHERE id = ?').run(remaining[0].id);
    }
  });
  tx();
}

/**
 * スタック解散（バラに戻す）
 */
export function dissolveStack(stackId: number): void {
  db.prepare('UPDATE files SET stack_id = NULL, stack_order = 0, is_stack_cover = 0 WHERE stack_id = ?').run(stackId);
}

/**
 * スタック内メディア一覧の取得（前後順に整列）
 */
export function getStackFiles(stackId: number): QueriedMediaFileItem[] {
  const fileRows = db
    .prepare(`
      SELECT
        f.id, f.folder_id, f.relative_path, f.filename, f.original_name, f.ext,
        f.media_type, f.file_size, f.file_hash, f.content_hash,
        f.width, f.height, f.aspect_ratio, f.duration, f.page_count,
        f.thumbnail_path, f.preview_path, f.taken_at, f.mtime,
        f.is_deleted, f.deleted_at, f.original_path_before_trash,
        f.rating, f.is_favorite, f.thumb_version, f.notes, f.rotation, f.custom_order, f.created_at,
        f.stack_id, f.stack_order, f.is_stack_cover, f.is_animated,
        f.author, f.source_work, f.series_name, f.volume_number,
        wf.name AS folder_name
      FROM files f
      LEFT JOIN watched_folders wf ON wf.id = f.folder_id
      WHERE f.stack_id = ? AND f.is_deleted = 0
      ORDER BY f.stack_order ASC, f.id ASC
    `)
    .all(stackId) as DbFileRow[];

  if (fileRows.length === 0) return [];

  const allDbTags = db.prepare('SELECT id, name, color, parent_id FROM tags').all() as DbTagBadge[];
  const tagBadgeMap = new Map<number, DbTagBadge>(allDbTags.map((t) => [t.id, t]));

  const fileIds = fileRows.map((r) => r.id);
  const placeholders = fileIds.map(() => '?').join(',');
  const ftRows = db
    .prepare(`
      SELECT ft.file_id, ft.tag_id
      FROM file_tags ft
      WHERE ft.file_id IN (${placeholders})
    `)
    .all(...fileIds) as Array<{ file_id: number; tag_id: number }>;

  const fileTagsMap = new Map<number, DbTagBadge[]>();
  for (const ft of ftRows) {
    const badge = tagBadgeMap.get(ft.tag_id);
    if (badge) {
      let arr = fileTagsMap.get(ft.file_id);
      if (!arr) {
        arr = [];
        fileTagsMap.set(ft.file_id, arr);
      }
      arr.push(badge);
    }
  }

  const stackCount = fileRows.length;
  return fileRows.map((row) => ({
    ...row,
    thumbnail_path: row.thumbnail_path || (row.file_hash ? `${row.file_hash}.webp` : null),
    stack_count: stackCount,
    tags: fileTagsMap.get(row.id) || [],
  }));
}

export function getUploadDefaultFolders(): UploadDefaultFolders {
  return getUploadDefaultFoldersWithDb(db);
}

export function saveUploadDefaultFolders(
  next: Partial<UploadDefaultFolders>
): UploadDefaultFolders {
  return saveUploadDefaultFoldersWithDb(db, next);
}

