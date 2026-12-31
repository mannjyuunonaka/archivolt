import express from 'express';
import fs from 'node:fs';
import { getFfmpegGpuCapabilities } from '../../ffmpegGpu.ts';
import { toPortableFolderPath, resolvePortableFolderPath } from '../../paths.ts';
import {
  db,
  getUploadDefaultFolders,
  saveUploadDefaultFolders,
  repairStacksIntegrity,
} from '../../db.ts';
import {
  scanAllWatchedFolders,
  scanState,
  startFolderWatchers,
  convertFolderHierarchyToTags,
} from '../../scanner.ts';
import { parsePositiveInt } from '../utils.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';

const router = express.Router();

// 10. Watched Folders & Scanner API
router.get('/folders', (_req, res) => {
  const folders = db
    .prepare(`
      SELECT
        wf.*,
        (SELECT COUNT(*) FROM files f WHERE f.folder_id = wf.id AND f.is_deleted = 0) AS file_count
      FROM watched_folders wf
      ORDER BY wf.id ASC
    `)
    .all() as Array<{
      id: number;
      name: string;
      path: string;
      is_default_inbox: number;
      enabled: number;
      last_scanned_at: string | null;
      created_at: string;
      file_count: number;
    }>;

  const enriched = folders.map((f) => {
    const absPath = resolvePortableFolderPath(f.path);
    return {
      ...f,
      absPath,
      exists: fs.existsSync(absPath),
    };
  });

  res.json({ folders: enriched, scanState, uploadDefaults: getUploadDefaultFolders() });
});

router.put('/folders/upload-defaults', (req, res) => {
  try {
    const { defaultFolderId, imageFolderId, videoFolderId, pdfFolderId } = req.body || {};
    const uploadDefaults = saveUploadDefaultFolders({
      defaultFolderId,
      imageFolderId,
      videoFolderId,
      pdfFolderId,
    });
    res.json({ ok: true, uploadDefaults });
  } catch (err: unknown) {
    console.error('[API] PUT /api/folders/upload-defaults error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'アップロード先フォルダ設定の保存に失敗しました',
        'Failed to save upload default folders'
      ),
    });
  }
});

router.post('/folders', async (req, res) => {
  const locale = resolveRequestLocale(req);
  const { name, folderPath }: { name?: unknown; folderPath?: unknown } = req.body || {};
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    typeof folderPath !== 'string' ||
    !folderPath.trim()
  ) {
    res.status(400).json({
      error: pickLocale(
        locale,
        'フォルダ名とパスを指定してください',
        'Folder name and path are required'
      ),
    });
    return;
  }

  const portablePath = toPortableFolderPath(folderPath.trim());
  const absPath = resolvePortableFolderPath(portablePath);

  if (!fs.existsSync(absPath)) {
    try {
      fs.mkdirSync(absPath, { recursive: true });
    } catch (err) {
      console.error('[Folders] Failed to access/create folder:', err);
      res.status(400).json({
        error: pickLocale(
          locale,
          '指定されたフォルダにアクセスまたは作成できません',
          'Cannot access or create the specified folder'
        ),
      });
      return;
    }
  }

  try {
    const info = db
      .prepare('INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 0, 1)')
      .run(name.trim(), portablePath);
    startFolderWatchers();
    void getFfmpegGpuCapabilities();
    void scanAllWatchedFolders();
    res.json({ ok: true, id: info.lastInsertRowid, portablePath, absPath });
  } catch (err) {
    console.error('[Folders] Failed to insert watched folder:', err);
    res.status(400).json({
      error: pickLocale(
        locale,
        'すでに登録されているか無効なパスです',
        'Folder path is already registered or invalid'
      ),
    });
  }
});

router.post('/folders/auto-tag-hierarchy', async (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const {
      folderId = null,
      rootParentTagId = null,
      attachMode = 'leaf_only',
      includeRootFolderName = false,
      dryRun = false,
    } = req.body || {};

    const result = await convertFolderHierarchyToTags({
      folderId: folderId !== null && folderId !== '' ? Number(folderId) : null,
      rootParentTagId:
        rootParentTagId !== null && rootParentTagId !== '' ? Number(rootParentTagId) : null,
      attachMode: attachMode === 'all_levels' ? 'all_levels' : 'leaf_only',
      includeRootFolderName: Boolean(includeRootFolderName),
      dryRun: Boolean(dryRun),
    });

    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('[API] /api/folders/auto-tag-hierarchy error:', err);
    res.status(500).json({
      error: pickLocale(
        locale,
        'フォルダ階層のタグ変換に失敗しました',
        'Failed to convert folder hierarchy to tags'
      ),
    });
  }
});

router.delete('/folders/:id', (req, res) => {
  const locale = resolveRequestLocale(req);
  const id = parsePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({
      error: pickLocale(locale, 'フォルダIDが不正です', 'Invalid folder ID'),
    });
    return;
  }

  try {
    const folder = db
      .prepare('SELECT id, is_default_inbox FROM watched_folders WHERE id = ?')
      .get(id) as { id: number; is_default_inbox: number } | undefined;
    if (!folder) {
      res.status(404).json({
        error: pickLocale(locale, 'フォルダが見つかりません', 'Folder not found'),
      });
      return;
    }
    if (folder.is_default_inbox === 1) {
      res.status(400).json({
        error: pickLocale(
          locale,
          'デフォルトインボックスフォルダは削除できません',
          'Cannot delete the default inbox folder'
        ),
      });
      return;
    }

    const deleteFolderTx = db.transaction(() => {
      const affectedStacks = db
        .prepare('SELECT DISTINCT stack_id FROM files WHERE folder_id = ? AND stack_id IS NOT NULL')
        .all(id) as Array<{ stack_id: number }>;

      db.prepare(`
        DELETE FROM file_tags
        WHERE file_id IN (SELECT id FROM files WHERE folder_id = ?)
      `).run(id);
      db.prepare(`
        DELETE FROM ignored_duplicates
        WHERE file_id_a IN (SELECT id FROM files WHERE folder_id = ?)
           OR file_id_b IN (SELECT id FROM files WHERE folder_id = ?)
      `).run(id, id);
      db.prepare('DELETE FROM files WHERE folder_id = ?').run(id);
      db.prepare('DELETE FROM watched_folders WHERE id = ? AND is_default_inbox = 0').run(id);

      if (affectedStacks.length > 0) {
        repairStacksIntegrity(
          affectedStacks.map((s) => s.stack_id),
          { dissolveSingleMember: true }
        );
      }
    });
    deleteFolderTx();
    startFolderWatchers();
    res.json({ ok: true });
  } catch (err: unknown) {
    console.error('[Folders] DELETE /folders/:id error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'フォルダの削除に失敗しました', 'Failed to delete folder'),
    });
  }
});

router.post('/scan', (_req, res) => {
  void scanAllWatchedFolders();
  res.json({ ok: true, scanState });
});

export default router;
