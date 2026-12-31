import express from 'express';
import {
  runDatabaseMaintenance,
  getOrphanDbStats,
  checkpointWal,
  BackupDestinationError,
  createDatabaseBackup,
  listDatabaseBackups,
  deleteDatabaseBackup,
  cleanupGhostRecords as cleanupGhostRecordsDb,
} from '../../db.ts';
import {
  runStorageHealthCheck,
  relinkMissingFiles,
  cleanupMissingFileRecords,
  inspectOrphanThumbnails,
  purgeOrphanThumbnails,
} from '../../scanner.ts';
import {
  startTrackedTask,
  updateTrackedTask,
  finishTrackedTask,
  recordTaskError,
} from '../../statusTracker.ts';
import {
  lText,
  pickLocale,
  resolveRequestLocale,
  type ServerLocale,
} from '../../i18n.ts';
import { notifyAllTaskerBackupComplete } from '../../alltaskerNotifier.ts';

const router = express.Router();

/** ステータス監視用・バックアップ処理の共通トラッキングラッパー */
export function runTrackedBackup(
  customDestDir?: string,
  trigger: 'startup' | 'periodic' | 'manual' = 'manual',
  locale: ServerLocale = 'en'
) {
  const taskId = `backup-${Date.now()}`;
  startTrackedTask({
    id: taskId,
    type: 'backup',
    label: lText('バックアップ作成', 'Creating backup'),
    processed: 0,
    total: 1,
    detail: lText('library.sqlite を保存中...', 'Saving library.sqlite...'),
  });
  try {
    const result = createDatabaseBackup(customDestDir, 10, locale);
    updateTrackedTask(taskId, { processed: 1, detail: result.filename });
    void notifyAllTaskerBackupComplete({
      filename: result.filename,
      sizeBytes: result.size,
      trigger,
    });
    return result;
  } catch (err) {
    if (!(err instanceof BackupDestinationError)) {
      recordTaskError('backup', err);
    }
    throw err;
  } finally {
    finishTrackedTask(taskId);
  }
}

// 11. Database Backup & Maintenance / Health Check API
router.get('/backups', (req, res) => {
  try {
    const backups = listDatabaseBackups();
    res.json({ ok: true, backups, maxGenerations: 10 });
  } catch (err) {
    console.error('[Backup] GET /api/backups error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'バックアップ一覧の取得に失敗しました',
        'Failed to list backups'
      ),
    });
  }
});

router.post('/backup', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const rawCustomDestDir = req.body?.customDestDir;
    if (
      rawCustomDestDir !== undefined &&
      rawCustomDestDir !== null &&
      rawCustomDestDir !== '' &&
      typeof rawCustomDestDir !== 'string'
    ) {
      res.status(400).json({
        error: pickLocale(locale, 'バックアップ先パスが不正です', 'Invalid backup destination directory'),
      });
      return;
    }
    const customDestDir =
      typeof rawCustomDestDir === 'string' && rawCustomDestDir.length > 0
        ? rawCustomDestDir
        : undefined;
    const result = runTrackedBackup(customDestDir, 'manual', locale);
    const backups = listDatabaseBackups();
    res.json({ ok: true, ...result, backups, maxGenerations: 10 });
  } catch (err) {
    if (err instanceof BackupDestinationError) {
      res.status(400).json({ error: err.message });
      return;
    }
    console.error('[Backup] POST /api/backup error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'バックアップの作成に失敗しました', 'Failed to create backup'),
    });
  }
});

router.delete('/backups/:filename', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const deleted = deleteDatabaseBackup(req.params.filename, locale);
    const backups = listDatabaseBackups();
    res.json({ ok: true, deleted, backups, maxGenerations: 10 });
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : pickLocale(locale, '不正なバックアップファイル名です', 'Invalid backup filename'),
    });
  }
});

router.get('/maintenance/health', (req, res) => {
  try {
    const report = runStorageHealthCheck();
    res.json({ ok: true, report });
  } catch (err) {
    console.error('[Maintenance] Health check error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'ストレージ診断の実行に失敗しました',
        'Failed to run storage health check'
      ),
    });
  }
});

router.post('/maintenance/relink', (req, res) => {
  try {
    const result = relinkMissingFiles();
    if (result.relinkedCount > 0) {
      checkpointWal('TRUNCATE');
    }
    const report = runStorageHealthCheck();
    res.json({ ok: true, ...result, report });
  } catch (err) {
    console.error('[Maintenance] Relink error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        '行方不明ファイルの再リンクに失敗しました',
        'Failed to relink missing files'
      ),
    });
  }
});

router.post('/maintenance/cleanup-missing', (req, res) => {
  try {
    const { fileIds } = req.body || {};
    const result = cleanupMissingFileRecords(Array.isArray(fileIds) ? fileIds : undefined);
    const report = runStorageHealthCheck();
    res.json({ ok: true, ...result, report });
  } catch (err) {
    console.error('[Maintenance] Cleanup missing records error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        '欠損レコードの整理に失敗しました',
        'Failed to clean up missing file records'
      ),
    });
  }
});

router.get('/maintenance/orphan-thumbnails', (req, res) => {
  try {
    const rawScope = String(req.query.scope || 'all');
    const scope =
      rawScope === 'thumbnails' || rawScope === 'previews' ? rawScope : 'all';
    const limit =
      req.query.limit !== undefined ? Number(req.query.limit) : 200;
    const offset =
      req.query.offset !== undefined ? Number(req.query.offset) : 0;

    const diagnostic = inspectOrphanThumbnails({ scope, limit, offset });
    res.json({ ok: true, ...diagnostic });
  } catch (err: unknown) {
    console.error('[Maintenance] Orphan thumbnails diagnostic error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        '孤立サムネイルの検査に失敗しました',
        'Failed to inspect orphan thumbnails'
      ),
    });
  }
});

router.post('/maintenance/db-cleanup', (req, res) => {
  try {
    const maintenance = runDatabaseMaintenance({ runWalCheckpoint: true });
    const dbIntegrity = getOrphanDbStats();
    const report = runStorageHealthCheck();
    res.json({ ok: true, maintenance, dbIntegrity, report });
  } catch (err: unknown) {
    console.error('[Maintenance] DB cleanup error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'データベースのクリーンアップに失敗しました',
        'Failed to clean up database'
      ),
    });
  }
});

router.post('/maintenance/purge-orphans', (req, res) => {
  try {
    const result = purgeOrphanThumbnails();
    const report = runStorageHealthCheck();
    res.json({ ok: true, ...result, report });
  } catch (err) {
    console.error('[Maintenance] Purge orphan thumbnails error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        '孤立サムネイルの削除に失敗しました',
        'Failed to purge orphan thumbnails'
      ),
    });
  }
});

// Ghost Records Cleanup API: Removes records whose physical file is missing from disk
router.post(
  [
    '/system/cleanup-ghosts',
    '/maintenance/cleanup-ghosts',
    '/maintenance/cleanup-ghost-records',
  ],
  async (req, res) => {
    try {
      const removedCount = cleanupGhostRecordsDb();
      const report = runStorageHealthCheck();
      res.json({ success: true, removedCount, report });
    } catch (err: unknown) {
      console.error('[Maintenance] Cleanup ghost records error:', err);
      res.status(500).json({
        success: false,
        error: pickLocale(
          resolveRequestLocale(req),
          'ゴーストレコードの削除に失敗しました',
          'Failed to clean up ghost records'
        ),
      });
    }
  }
);

export default router;
