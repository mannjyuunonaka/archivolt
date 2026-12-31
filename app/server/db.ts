import Database from 'better-sqlite3';
import { DB_PATH, ensureDirectories } from './paths.ts';
import type { ServerLocale } from './i18n.ts';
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
  getAiAutoConfigWithDb,
  saveAiAutoConfigWithDb,
  type UploadDefaultFolders,
  type AiAutoConfig,
} from './db/settingsRepo.ts';
import {
  CLIP_EMBEDDING_DIM,
  CLIP_MODEL_VERSION,
  bufferToFloat32Embedding,
  float32EmbeddingToBuffer,
  migrateFileEmbeddingsCompositePrimaryKeyWithDb,
  upsertFileEmbeddingsBatchWithDb,
  getFileEmbeddingWithDb,
  deleteFileEmbeddingWithDb,
} from './db/embeddingsRepo.ts';
import {
  upsertFileAiTagsBatchWithDb,
  getFileAiTagsWithDb,
  getFileAiTagsCountsWithDb,
  getJapaneseSynonymsForWdTag,
} from './db/wdTagsRepo.ts';
import type { WdPredictedTag } from './wdTaggerWorker.ts';
import type { DbTagBadge, DbFileRow, QueriedMediaFileItem } from './db/types.ts';
import {
  DB_MAINTENANCE_CHUNK_SIZE,
  BackupDestinationError,
  validateBackupDestDirWithDb,
  checkpointWalWithDb,
  getOrphanDbStatsWithDb,
  runDatabaseMaintenanceWithDb,
  syncAnimationFlagsWithDb,
  listDatabaseBackups,
  rotateDatabaseBackups,
  createDatabaseBackupWithDb,
  deleteDatabaseBackup,
  deleteFileRecordsInChunksWithDb,
  cleanupGhostRecordsWithDb,
  cleanupGhostRecordsAsyncWithDb,
  type WalCheckpointMode,
  type WalCheckpointResult,
  type OrphanDbStats,
  type DatabaseMaintenanceResult,
  type BackupFileInfo,
} from './db/maintenanceRepo.ts';
import {
  ensureFilesFtsIndexWithDb,
  expandDescendantTagIdsWithDb,
  buildQueryWhereWithDb,
  countFilesWithDb,
  queryFilesWithDb,
  getMediaFileByIdWithDb,
  type SearchQueryOptions,
  type QueryFilesResult,
} from './db/queryRepo.ts';
import {
  createMediaStackWithDb,
  addToMediaStackWithDb,
  updateStackOrderWithDb,
  setStackCoverWithDb,
  removeFromStackWithDb,
  dissolveStackWithDb,
  getStackFilesWithDb,
  repairStacksIntegrityWithDb,
} from './db/stacksRepo.ts';
import {
  updateFileBookMetaWithDb,
  batchUpdateFileBookMetaWithDb,
  getBookMetaSuggestionsWithDb,
  type BookMetaPatch,
  type BookMetaSuggestionItem,
  type BookMetaSuggestions,
} from './db/bookMetaRepo.ts';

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
  CLIP_EMBEDDING_DIM,
  CLIP_MODEL_VERSION,
  bufferToFloat32Embedding,
  float32EmbeddingToBuffer,
  getJapaneseSynonymsForWdTag,
  DB_MAINTENANCE_CHUNK_SIZE,
  listDatabaseBackups,
  rotateDatabaseBackups,
  deleteDatabaseBackup,
  type UploadDefaultFolders,
  type AiAutoConfig,
  type WdPredictedTag,
  type DbTagBadge,
  type DbFileRow,
  type QueriedMediaFileItem,
  type WalCheckpointMode,
  type WalCheckpointResult,
  type OrphanDbStats,
  type DatabaseMaintenanceResult,
  type BackupFileInfo,
  type SearchQueryOptions,
  type QueryFilesResult,
  type BookMetaPatch,
  type BookMetaSuggestionItem,
  type BookMetaSuggestions,
};

export const db = new Database(DB_PATH, { timeout: 10000 });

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

// ─────────────────────────────────────────────────────────────
// Schema Initialization & Migrations
// ─────────────────────────────────────────────────────────────

export function initDatabase(): void {
  const hadWatchedFolders = Boolean(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='watched_folders'")
      .get()
  );

  ensureAuthConfigInitialized();
  migrateFileEmbeddingsCompositePrimaryKey();

  // Single Source of Truth: 全 10 コアテーブルを 1 回ずつ作成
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
      phash TEXT,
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
      ai_reviewed_at TEXT DEFAULT NULL,
      ai_review_level INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(folder_id, relative_path)
    );

    CREATE TABLE IF NOT EXISTS stack_sequences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      parent_id INTEGER REFERENCES tags(id) ON DELETE CASCADE,
      color TEXT NOT NULL DEFAULT '#3b82f6',
      is_pinned INTEGER NOT NULL DEFAULT 0,
      thumbnail_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
      custom_avatar_path TEXT,
      avatar_updated_at INTEGER,
      is_category INTEGER NOT NULL DEFAULT 0,
      is_exclusive INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      sort_rule TEXT NOT NULL DEFAULT 'manual',
      pin_position TEXT NOT NULL DEFAULT 'none',
      hide_unclassified_badge INTEGER NOT NULL DEFAULT 1,
      description TEXT NOT NULL DEFAULT '',
      aliases TEXT NOT NULL DEFAULT '',
      facet_role TEXT NOT NULL DEFAULT '',
      media_scope TEXT NOT NULL DEFAULT '',
      media_domain TEXT NOT NULL DEFAULT '',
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

    CREATE TABLE IF NOT EXISTS ignored_duplicates (
      file_id_a INTEGER NOT NULL,
      file_id_b INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (file_id_a, file_id_b)
    );

    CREATE TABLE IF NOT EXISTS file_ai_tag_rejections (
      file_id INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (file_id, tag_id)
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

    CREATE TABLE IF NOT EXISTS tag_wd_correlations (
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      wd_tag_name TEXT NOT NULL,
      wd_category TEXT NOT NULL DEFAULT 'general',
      cooccur_count INTEGER NOT NULL,
      pmi_score REAL NOT NULL,
      lift_score REAL NOT NULL,
      precision_score REAL NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (tag_id, wd_tag_name)
    );
  `);

  // 既存 DB 向け冪等カラムマイグレーション ＆ データバックフィル
  try {
    const fileCols = db.prepare('PRAGMA table_info(files)').all() as Array<{ name: string }>;
    const fileColNames = new Set(fileCols.map((c) => c.name));

    if (!fileColNames.has('content_hash')) db.exec('ALTER TABLE files ADD COLUMN content_hash TEXT;');
    if (!fileColNames.has('original_name')) db.exec('ALTER TABLE files ADD COLUMN original_name TEXT;');
    if (!fileColNames.has('rotation')) db.exec('ALTER TABLE files ADD COLUMN rotation INTEGER NOT NULL DEFAULT 0;');
    if (!fileColNames.has('is_favorite')) db.exec('ALTER TABLE files ADD COLUMN is_favorite INTEGER DEFAULT 0;');
    if (!fileColNames.has('custom_order')) db.exec('ALTER TABLE files ADD COLUMN custom_order REAL;');
    if (!fileColNames.has('thumb_version')) db.exec('ALTER TABLE files ADD COLUMN thumb_version INTEGER NOT NULL DEFAULT 0;');
    if (!fileColNames.has('phash')) db.exec('ALTER TABLE files ADD COLUMN phash TEXT;');
    if (!fileColNames.has('stack_id')) db.exec('ALTER TABLE files ADD COLUMN stack_id INTEGER;');
    if (!fileColNames.has('stack_order')) db.exec('ALTER TABLE files ADD COLUMN stack_order INTEGER NOT NULL DEFAULT 0;');
    if (!fileColNames.has('is_stack_cover')) db.exec('ALTER TABLE files ADD COLUMN is_stack_cover INTEGER NOT NULL DEFAULT 0;');
    if (!fileColNames.has('is_animated')) db.exec('ALTER TABLE files ADD COLUMN is_animated INTEGER NOT NULL DEFAULT 0;');
    if (!fileColNames.has('page_count')) db.exec('ALTER TABLE files ADD COLUMN page_count INTEGER NOT NULL DEFAULT 0;');
    if (!fileColNames.has('author')) db.exec('ALTER TABLE files ADD COLUMN author TEXT DEFAULT NULL;');
    if (!fileColNames.has('source_work')) db.exec('ALTER TABLE files ADD COLUMN source_work TEXT DEFAULT NULL;');
    if (!fileColNames.has('series_name')) db.exec('ALTER TABLE files ADD COLUMN series_name TEXT DEFAULT NULL;');
    if (!fileColNames.has('volume_number')) db.exec('ALTER TABLE files ADD COLUMN volume_number REAL DEFAULT NULL;');
    if (!fileColNames.has('ai_reviewed_at')) db.exec('ALTER TABLE files ADD COLUMN ai_reviewed_at TEXT DEFAULT NULL;');
    if (!fileColNames.has('ai_review_level')) db.exec('ALTER TABLE files ADD COLUMN ai_review_level INTEGER NOT NULL DEFAULT 0;');

    const tagCols = db.prepare('PRAGMA table_info(tags)').all() as Array<{ name: string }>;
    const tagColNames = new Set(tagCols.map((c) => c.name));

    if (!tagColNames.has('thumbnail_file_id')) {
      db.exec('ALTER TABLE tags ADD COLUMN thumbnail_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL;');
    }
    if (!tagColNames.has('custom_avatar_path')) {
      db.exec('ALTER TABLE tags ADD COLUMN custom_avatar_path TEXT;');
    }
    if (!tagColNames.has('avatar_updated_at')) {
      db.exec('ALTER TABLE tags ADD COLUMN avatar_updated_at INTEGER;');
    }
    if (!tagColNames.has('is_category')) {
      db.exec('ALTER TABLE tags ADD COLUMN is_category INTEGER NOT NULL DEFAULT 0;');
    }
    if (!tagColNames.has('is_exclusive')) {
      db.exec('ALTER TABLE tags ADD COLUMN is_exclusive INTEGER NOT NULL DEFAULT 0;');
    }
    if (!tagColNames.has('sort_rule')) {
      db.exec("ALTER TABLE tags ADD COLUMN sort_rule TEXT NOT NULL DEFAULT 'manual';");
    }
    if (!tagColNames.has('pin_position')) {
      db.exec("ALTER TABLE tags ADD COLUMN pin_position TEXT NOT NULL DEFAULT 'none';");
    }
    if (!tagColNames.has('hide_unclassified_badge')) {
      db.exec('ALTER TABLE tags ADD COLUMN hide_unclassified_badge INTEGER NOT NULL DEFAULT 1;');
    }
    if (!tagColNames.has('description')) {
      db.exec("ALTER TABLE tags ADD COLUMN description TEXT NOT NULL DEFAULT '';");
    }
    if (!tagColNames.has('aliases')) {
      db.exec("ALTER TABLE tags ADD COLUMN aliases TEXT NOT NULL DEFAULT '';");
    }
    if (!tagColNames.has('facet_role')) {
      db.exec("ALTER TABLE tags ADD COLUMN facet_role TEXT NOT NULL DEFAULT '';");
    }
    if (!tagColNames.has('media_scope')) {
      db.exec("ALTER TABLE tags ADD COLUMN media_scope TEXT NOT NULL DEFAULT '';");
    }
    if (!tagColNames.has('media_domain')) {
      db.exec("ALTER TABLE tags ADD COLUMN media_domain TEXT NOT NULL DEFAULT '';");
    }
    const hideUnclassifiedMigrated = db
      .prepare(
        "SELECT value FROM app_settings WHERE key = 'migration_hide_unclassified_badge_default_v1'"
      )
      .get() as { value?: string } | undefined;
    if (!hideUnclassifiedMigrated) {
      db.exec('UPDATE tags SET hide_unclassified_badge = 1 WHERE hide_unclassified_badge = 0;');
      db.prepare(
        "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('migration_hide_unclassified_badge_default_v1', '1')"
      ).run();
    }

    const maxFileStackRow = db
      .prepare('SELECT COALESCE(MAX(stack_id), 0) AS max_id FROM files')
      .get() as { max_id: number };
    const maxSeqRow = db
      .prepare('SELECT COALESCE(MAX(id), 0) AS max_id FROM stack_sequences')
      .get() as { max_id: number };
    const targetMax = Math.max(maxFileStackRow.max_id, maxSeqRow.max_id);
    if (targetMax > maxSeqRow.max_id) {
      db.prepare("INSERT INTO stack_sequences (id, created_at) VALUES (?, datetime('now'))").run(
        targetMax
      );
    }

    const needsCustomOrder = db.prepare('SELECT 1 FROM files WHERE custom_order IS NULL LIMIT 1').get();
    if (needsCustomOrder) {
      db.exec('UPDATE files SET custom_order = id * 1000.0 WHERE custom_order IS NULL;');
    }

    const needsContentHash = db
      .prepare("SELECT 1 FROM files WHERE content_hash IS NULL OR content_hash = '' LIMIT 1")
      .get();
    if (needsContentHash) {
      db.exec(
        "UPDATE files SET content_hash = file_hash WHERE content_hash IS NULL OR content_hash = '';"
      );
    }

    const needsOriginalName = db
      .prepare("SELECT 1 FROM files WHERE original_name IS NULL OR original_name = '' LIMIT 1")
      .get();
    if (needsOriginalName) {
      db.exec(
        "UPDATE files SET original_name = filename WHERE original_name IS NULL OR original_name = '';"
      );
    }

    const filesTableSqlRow = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'files'")
      .get() as { sql?: string } | undefined;
    if (filesTableSqlRow?.sql && !filesTableSqlRow.sql.includes("'pdf'")) {
      const fileIndexSqls = (
        db
          .prepare(
            "SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'files' AND sql IS NOT NULL"
          )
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
  } catch (err) {
    console.warn('[DB] Migration check warning:', err);
  }

  // Single Source of Truth: 全コアインデックスを統合定義
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_files_phash ON files(phash);
    CREATE INDEX IF NOT EXISTS idx_files_active_animated ON files(is_deleted, is_animated);
    CREATE INDEX IF NOT EXISTS idx_files_stack ON files(stack_id, stack_order ASC);
    CREATE INDEX IF NOT EXISTS idx_files_stack_cover ON files(is_stack_cover, stack_id);
    CREATE INDEX IF NOT EXISTS idx_files_author ON files(author);
    CREATE INDEX IF NOT EXISTS idx_files_source_work ON files(source_work);
    CREATE INDEX IF NOT EXISTS idx_files_series_name ON files(series_name);
    CREATE INDEX IF NOT EXISTS idx_files_pdf_bookshelf ON files(media_type, is_deleted, author, source_work, series_name, volume_number);
    CREATE INDEX IF NOT EXISTS idx_files_active_taken_at ON files(is_deleted, taken_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_files_active_effective_taken_at ON files(is_deleted, COALESCE(taken_at, created_at) DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_files_active_fav_effective_taken_at ON files(is_deleted, is_favorite DESC, COALESCE(taken_at, created_at) DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_files_gallery_visible ON files(is_deleted, media_type, stack_id, is_stack_cover);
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
    CREATE INDEX IF NOT EXISTS idx_ignored_duplicates_b ON ignored_duplicates(file_id_b, file_id_a);
    CREATE INDEX IF NOT EXISTS idx_file_embeddings_model ON file_embeddings(model_version);
    CREATE INDEX IF NOT EXISTS idx_tag_wd_corr_wd ON tag_wd_correlations(wd_tag_name);
    CREATE INDEX IF NOT EXISTS idx_tag_wd_corr_tag ON tag_wd_correlations(tag_id, pmi_score DESC);
  `);

  runDatabaseMaintenance({ runWalCheckpoint: true });
  ensureFilesFtsIndex();

  if (!hadWatchedFolders) {
    syncAnimationFlags();
  }
}

// ─────────────────────────────────────────────────────────────
// Delegated Repository Facade Functions
// ─────────────────────────────────────────────────────────────

let totalChangesStmt: Database.Statement | null = null;

/**
 * Returns a lightweight monotonic change stamp combining local connection writes
 * (`total_changes()`) and external WAL commits (`PRAGMA data_version`).
 */
export function getDbChangeStamp(): string {
  if (!totalChangesStmt) {
    totalChangesStmt = db.prepare('SELECT total_changes() AS tc');
  }
  const row = totalChangesStmt.get() as { tc: number };
  const dataVersion = db.pragma('data_version', { simple: true }) as number;
  return `${row.tc}:${dataVersion}`;
}

export function checkpointWal(mode: WalCheckpointMode = 'TRUNCATE'): WalCheckpointResult {
  return checkpointWalWithDb(db, mode);
}

export function getOrphanDbStats(): OrphanDbStats {
  return getOrphanDbStatsWithDb(db);
}

export function runDatabaseMaintenance(options?: {
  runWalCheckpoint?: boolean;
}): DatabaseMaintenanceResult {
  return runDatabaseMaintenanceWithDb(db, options);
}

export function ensureFilesFtsIndex(): void {
  ensureFilesFtsIndexWithDb(db);
}

export function syncAnimationFlags(): { updatedGif: number; updatedWebp: number } {
  return syncAnimationFlagsWithDb(db);
}

export function expandDescendantTagIds(seedTagIds: number[]): number[] {
  return expandDescendantTagIdsWithDb(db, seedTagIds);
}

export function buildQueryWhere(options: SearchQueryOptions): {
  whereClauses: string[];
  params: (string | number)[];
} {
  return buildQueryWhereWithDb(db, options);
}

export function countFiles(options: SearchQueryOptions): number {
  return countFilesWithDb(db, options);
}

export function queryFiles(options: SearchQueryOptions): QueryFilesResult {
  return queryFilesWithDb(db, options);
}

export {
  BackupDestinationError,
  validateBackupDestDirWithDb,
};

export function createDatabaseBackup(
  customDestDir?: string,
  maxGenerations = 10,
  locale?: ServerLocale
): { filename: string; backupPath: string; size: number; createdAt: string; rotatedOut: string[] } {
  return createDatabaseBackupWithDb(db, customDestDir, maxGenerations, locale);
}

export function getMediaFileById(fileId: number): QueriedMediaFileItem | null {
  return getMediaFileByIdWithDb(db, fileId);
}

export function deleteFileRecordsInChunks(
  fileIds: number[],
  chunkSize = DB_MAINTENANCE_CHUNK_SIZE
): number {
  return deleteFileRecordsInChunksWithDb(db, fileIds, chunkSize);
}

export function cleanupGhostRecords(): number {
  return cleanupGhostRecordsWithDb(db);
}

export async function cleanupGhostRecordsAsync(): Promise<number> {
  return cleanupGhostRecordsAsyncWithDb(db);
}

export function createMediaStack(
  fileIds: number[],
  coverFileId?: number,
  locale?: ServerLocale
): number {
  return createMediaStackWithDb(db, fileIds, coverFileId, locale);
}

export function addToMediaStack(stackId: number, fileIds: number[]): void {
  addToMediaStackWithDb(db, stackId, fileIds);
}

export function updateStackOrder(stackId: number, orderedFileIds: number[]): void {
  updateStackOrderWithDb(db, stackId, orderedFileIds);
}

export function setStackCover(stackId: number, coverFileId: number): void {
  setStackCoverWithDb(db, stackId, coverFileId);
}

export function removeFromStack(fileId: number): void {
  removeFromStackWithDb(db, fileId);
}

export function dissolveStack(stackId: number): void {
  dissolveStackWithDb(db, stackId);
}

export function getStackFiles(stackId: number): QueriedMediaFileItem[] {
  return getStackFilesWithDb(db, stackId);
}

export function repairStacksIntegrity(
  stackIds?: number[],
  options?: { dissolveSingleMember?: boolean }
): { repairedCovers: number; dissolvedStacks: number } {
  return repairStacksIntegrityWithDb(db, stackIds, options);
}

export function getUploadDefaultFolders(): UploadDefaultFolders {
  return getUploadDefaultFoldersWithDb(db);
}

export function saveUploadDefaultFolders(
  next: Partial<UploadDefaultFolders>
): UploadDefaultFolders {
  return saveUploadDefaultFoldersWithDb(db, next);
}

export function getAiAutoConfig(): AiAutoConfig {
  return getAiAutoConfigWithDb(db);
}

export function saveAiAutoConfig(patch: Partial<AiAutoConfig>): AiAutoConfig {
  return saveAiAutoConfigWithDb(db, patch);
}

export function updateFileBookMeta(fileId: number, patch: BookMetaPatch): boolean {
  return updateFileBookMetaWithDb(db, fileId, patch);
}

export function batchUpdateFileBookMeta(items: Array<{ id: number } & BookMetaPatch>): number {
  return batchUpdateFileBookMetaWithDb(db, items);
}

export function getBookMetaSuggestions(): BookMetaSuggestions {
  return getBookMetaSuggestionsWithDb(db);
}

export function migrateFileEmbeddingsCompositePrimaryKey(): void {
  migrateFileEmbeddingsCompositePrimaryKeyWithDb(db);
}

migrateFileEmbeddingsCompositePrimaryKey();

export function upsertFileEmbeddingsBatch(
  items: Array<{ fileId: number; embedding: Float32Array; modelVersion?: string }>
): number {
  return upsertFileEmbeddingsBatchWithDb(db, items);
}

export function getFileEmbedding(
  fileId: number,
  modelVersion = CLIP_MODEL_VERSION
): Float32Array | null {
  return getFileEmbeddingWithDb(db, fileId, modelVersion);
}

export function deleteFileEmbedding(fileId: number, modelVersion?: string): void {
  deleteFileEmbeddingWithDb(db, fileId, modelVersion);
}

export function upsertFileAiTagsBatch(
  modelVersion: string,
  items: Array<{ fileId: number; tags: WdPredictedTag[] }>
): number {
  return upsertFileAiTagsBatchWithDb(db, modelVersion, items);
}

export function getFileAiTags(
  fileId: number,
  modelVersion?: string
): WdPredictedTag[] | null {
  return getFileAiTagsWithDb(db, fileId, modelVersion);
}

export function getFileAiTagsCounts(modelVersion: string): {
  totalImages: number;
  taggedCount: number;
  untaggedCount: number;
} {
  return getFileAiTagsCountsWithDb(db, modelVersion);
}
