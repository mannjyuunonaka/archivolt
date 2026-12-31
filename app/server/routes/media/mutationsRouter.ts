import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import { runFfmpegVideoWithCudaFallback } from '../../ffmpegGpu.ts';
import {
  THUMBNAILS_DIR,
  PREVIEWS_DIR,
  TRASH_DIR,
  INBOX_DIR,
  DATA_DIR,
  resolvePortableFolderPath,
} from '../../paths.ts';
import {
  db,
  getMediaFileById,
  getUploadDefaultFolders,
  updateFileBookMeta,
  repairStacksIntegrity,
} from '../../db.ts';
import {
  ingestSingleFile,
  runFfmpegToTempFile,
  markPathAsUploadIngesting,
} from '../../scanner.ts';
import { lText, pickLocale, resolveRequestLocale } from '../../i18n.ts';
import { renderPdfFirstPageThumbnail, editPdfPages } from '../../pdfUtils.ts';
import {
  startTrackedTask,
  finishTrackedTask,
  recordTaskError,
} from '../../statusTracker.ts';
import { parsePositiveInt, SQL_IN_CHUNK_SIZE } from '../utils.ts';
import { attachTagsWithHierarchy } from '../tags.ts';
import { invalidateFileEmbeddingEverywhere } from '../../aiEngine.ts';
import { scheduleAutoAiIndexing } from '../../aiAutoScheduler.ts';

sharp.cache(false);

const router = express.Router();

// Configure Multer for iPad / PC multi-file upload into media/inbox/
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    if (!fs.existsSync(INBOX_DIR)) {
      fs.mkdirSync(INBOX_DIR, { recursive: true });
    }
    cb(null, INBOX_DIR);
  },
  filename: (_req, file, cb) => {
    const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const ext = path.extname(originalName);
    const base = path.basename(originalName, ext).replace(/[<>:"/\\|?*]/g, '_');
    const candidate = path.join(INBOX_DIR, `${base}${ext}`);
    if (!fs.existsSync(candidate)) {
      cb(null, `${base}${ext}`);
    } else {
      const uniqueSuffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      cb(null, `${base}_${uniqueSuffix}${ext}`);
    }
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 * 1024 }, // Up to 10GB video files
});

// Rotate Media (Rotate Metadata in DB & Overwrite SSD Thumbnails/Previews)
router.post('/media/:id/rotate', async (req, res) => {
  const locale = resolveRequestLocale(req);
  const fileId = parsePositiveInt(req.params.id);
  const { direction = 'cw' } = req.body || {};
  if (fileId === null) {
    res.status(400).json({
      error: pickLocale(locale, 'ファイルIDが不正です', 'Invalid file ID'),
    });
    return;
  }

  try {
    const fileRow = db
      .prepare(
        'SELECT id, media_type, rotation, thumbnail_path, preview_path, content_hash, file_hash FROM files WHERE id = ?'
      )
      .get(fileId) as
      | {
          id: number;
          media_type: string;
          rotation?: number;
          thumbnail_path?: string;
          preview_path?: string;
          content_hash?: string;
          file_hash?: string;
        }
      | undefined;

    if (!fileRow) {
      res.status(404).json({
        error: pickLocale(locale, 'メディアファイルが見つかりません', 'Media file not found'),
      });
      return;
    }

    const currentRotation = Number(fileRow.rotation || 0);
    const delta = direction === 'ccw' ? -90 : 90;
    const newRotation = (currentRotation + delta + 360) % 360;

    db.prepare('UPDATE files SET rotation = ? WHERE id = ?').run(newRotation, fileId);

    const sharpAngle = direction === 'ccw' ? 270 : 90;
    let thumbnailUpdated = false;
    let previewUpdated = false;

    try {
      const thumbCandidate =
        fileRow.thumbnail_path || `${fileRow.content_hash || fileRow.file_hash}.webp`;
      const thumbAbs = path.join(THUMBNAILS_DIR, thumbCandidate);
      if (fs.existsSync(thumbAbs)) {
        const inputBuf = await fs.promises.readFile(thumbAbs);
        const rotatedBuf = await sharp(inputBuf).rotate(sharpAngle).toBuffer();
        await fs.promises.writeFile(thumbAbs, rotatedBuf);
        thumbnailUpdated = true;
        invalidateFileEmbeddingEverywhere(fileId);
        scheduleAutoAiIndexing('rotate', 5000);
      }
    } catch (err) {
      console.warn(`[Rotate] Failed to rotate thumbnail for file ${fileId}:`, err);
    }

    try {
      if (fileRow.preview_path) {
        const prevAbs = path.join(PREVIEWS_DIR, fileRow.preview_path);
        if (fs.existsSync(prevAbs)) {
          const inputBuf = await fs.promises.readFile(prevAbs);
          const rotatedBuf = await sharp(inputBuf).rotate(sharpAngle).toBuffer();
          await fs.promises.writeFile(prevAbs, rotatedBuf);
          previewUpdated = true;
        }
      }
    } catch (err) {
      console.warn(`[Rotate] Failed to rotate preview for file ${fileId}:`, err);
    }

    res.json({
      ok: true,
      success: true,
      id: fileId,
      rotation: newRotation,
      thumbnailUpdated,
      previewUpdated,
    });
  } catch (error) {
    console.error(`[Rotate] Error rotating file ${fileId}:`, error);
    res.status(500).json({
      error: pickLocale(locale, 'ファイルの回転に失敗しました', 'Failed to rotate file'),
    });
  }
});

// Regenerate Corrupted Thumbnail & Preview API
router.post('/media/:id/regenerate-thumbnail', async (req, res) => {
    const locale = resolveRequestLocale(req);
    const fileId = parsePositiveInt(req.params.id);
    if (fileId === null) {
      res.status(400).json({
        error: pickLocale(locale, 'ファイルIDが不正です', 'Invalid file ID'),
      });
      return;
    }

    const thumbTaskId = `thumb-${fileId}`;
    try {
      const fileRow = db
        .prepare(
          `SELECT f.*, wf.path as folder_path 
         FROM files f 
         LEFT JOIN watched_folders wf ON wf.id = f.folder_id 
         WHERE f.id = ?`
        )
        .get(fileId) as
        | {
            id: number;
            folder_id: number;
            relative_path: string;
            filename: string;
            ext: string;
            media_type: string;
            rotation?: number;
            duration?: number;
            thumbnail_path?: string;
            preview_path?: string;
            content_hash?: string;
            file_hash?: string;
            folder_path?: string;
          }
        | undefined;

      if (!fileRow || !fileRow.folder_path) {
        res.status(404).json({
          error: pickLocale(
            locale,
            'データベース上にメディアレコードまたはフォルダが見つかりません',
            'Media record or folder not found in database'
          ),
        });
        return;
      }

      const origAbsPath = path.join(
        resolvePortableFolderPath(fileRow.folder_path),
        fileRow.relative_path
      );
      if (!fs.existsSync(origAbsPath)) {
        res.status(404).json({
          error: pickLocale(
            locale,
            '元ファイルがディスク上に存在しません',
            'Original file does not exist on disk'
          ),
        });
        return;
      }

      const thumbCandidate =
        fileRow.thumbnail_path || `${fileRow.content_hash || fileRow.file_hash || fileId}.webp`;
      const thumbAbsPath = path.join(THUMBNAILS_DIR, thumbCandidate);

      const previewCandidate =
        fileRow.preview_path || `${fileRow.content_hash || fileRow.file_hash || fileId}.webp`;
      const previewAbsPath = path.join(PREVIEWS_DIR, previewCandidate);

      startTrackedTask({
        id: thumbTaskId,
        type: 'thumbnail',
        label: lText('サムネイル再生成', 'Regenerating thumbnail'),
        processed: 0,
        total: 1,
        detail: fileRow.filename,
      });

      try {
        if (fs.existsSync(thumbAbsPath)) await fs.promises.unlink(thumbAbsPath);
      } catch {
        // ignore
      }
      try {
        if (fs.existsSync(previewAbsPath)) await fs.promises.unlink(previewAbsPath);
      } catch {
        // ignore
      }

      const isVideo = fileRow.media_type === 'video';
      const isPdf = fileRow.media_type === 'pdf';
      const ext = String(fileRow.ext || '').toLowerCase();
      const isHeic = ext === '.heic' || ext === '.heif';

      if (isPdf) {
        const rendered = await renderPdfFirstPageThumbnail(
          origAbsPath,
          thumbAbsPath,
          previewAbsPath
        );
        db.prepare(
          'UPDATE files SET width = ?, height = ?, aspect_ratio = ?, page_count = ? WHERE id = ?'
        ).run(
          rendered.width,
          rendered.height,
          rendered.height > 0 ? Number((rendered.width / rendered.height).toFixed(4)) : 0.7073,
          rendered.pageCount,
          fileId
        );
      } else if (isVideo) {
        const duration = Number(fileRow.duration || 0);
        const seekSec = duration > 4 ? Math.min(3, Math.floor(duration * 0.15)) : 0;
        await runFfmpegVideoWithCudaFallback(
          (useCuda) => [
            '-y',
            ...(useCuda ? ['-hwaccel', 'cuda'] : []),
            '-ss',
            String(seekSec),
            '-i',
            origAbsPath,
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
      } else if (isHeic) {
        try {
          await runFfmpegToTempFile(
            [
              '-y',
              '-i',
              origAbsPath,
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
          await runFfmpegToTempFile(
            [
              '-y',
              '-i',
              origAbsPath,
              '-vf',
              "scale='min(1920,iw)':-1",
              '-vframes',
              '1',
              '-quality',
              '85',
            ],
            previewAbsPath,
            30000
          );
        } catch {
          const heicConvert = (await import('heic-convert')).default;
          const inputBuf = await fs.promises.readFile(origAbsPath);
          const outputBuffer = await heicConvert({
            buffer: inputBuf,
            format: 'JPEG',
            quality: 0.9,
          });
          const img = sharp(Buffer.from(outputBuffer), { failOn: 'none' });
          const thumbBuf = await img
            .clone()
            .rotate()
            .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 80 })
            .toBuffer();
          await fs.promises.writeFile(thumbAbsPath, thumbBuf);

          const prevBuf = await img
            .clone()
            .rotate()
            .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 85 })
            .toBuffer();
          await fs.promises.writeFile(previewAbsPath, prevBuf);
        }
      } else {
        const inputBuffer = await fs.promises.readFile(origAbsPath);
        let img = sharp(inputBuffer, { failOn: 'none' }).rotate();
        if (fileRow.rotation) {
          img = img.rotate(fileRow.rotation);
        }

        const thumbBuffer = await img
          .clone()
          .resize({ width: 480, height: 480, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 80 })
          .toBuffer();
        await fs.promises.writeFile(thumbAbsPath, thumbBuffer);

        const previewBuffer = await img
          .clone()
          .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 85 })
          .toBuffer();
        await fs.promises.writeFile(previewAbsPath, previewBuffer);
      }

      const now = Date.now();
      db.prepare(`
        UPDATE files 
        SET thumbnail_path = ?, 
            preview_path = ?, 
            thumb_version = COALESCE(thumb_version, 0) + 1,
            mtime = ? 
        WHERE id = ?
      `).run(thumbCandidate, previewCandidate, now, fileId);

      const updatedRow = db
        .prepare('SELECT thumb_version, rotation FROM files WHERE id = ?')
        .get(fileId) as { thumb_version?: number; rotation?: number } | undefined;
      const newVersion = updatedRow?.thumb_version || 1;
      const rot = updatedRow?.rotation || 0;

      res.json({
        success: true,
        id: fileId,
        thumb_version: newVersion,
        thumbnail_url: `/thumbnails/${thumbCandidate}?v=${newVersion}&r=${rot}`,
        timestamp: now,
      });
    } catch (error) {
      recordTaskError('thumbnail', error);
      console.error(`[Thumbnail] Error regenerating thumbnail for ${fileId}:`, error);
      res.status(500).json({
        error: pickLocale(
          locale,
          'サムネイルの再生成に失敗しました',
          'Failed to regenerate thumbnail'
        ),
      });
    } finally {
      finishTrackedTask(thumbTaskId);
    }
  }
);

// Edit PDF page order / delete pages
router.put('/media/:id/pdf-pages', async (req, res) => {
  const locale = resolveRequestLocale(req);
  const fileId = parsePositiveInt(req.params.id);
  if (fileId === null) {
    res.status(400).json({
      error: pickLocale(locale, 'ファイルIDが不正です', 'Invalid file ID'),
    });
    return;
  }
  const pageOrder = (req.body as { pageOrder?: unknown })?.pageOrder;

  if (
    !Array.isArray(pageOrder) ||
    pageOrder.length === 0 ||
    !pageOrder.every((n) => Number.isInteger(n))
  ) {
    res.status(400).json({
      error: pickLocale(
        locale,
        '有効なページ順序配列（pageOrder）を指定してください',
        'Provide a valid pageOrder array of integers'
      ),
    });
    return;
  }

  try {
    const fileRow = db
      .prepare(`
        SELECT f.*, wf.path AS folder_path
        FROM files f
        LEFT JOIN watched_folders wf ON wf.id = f.folder_id
        WHERE f.id = ?
      `)
      .get(fileId) as
      | {
          id: number;
          folder_path: string | null;
          relative_path: string;
          media_type: string;
          thumbnail_path: string | null;
          preview_path: string | null;
          file_hash: string | null;
          content_hash: string | null;
          thumb_version: number | null;
          rotation: number | null;
        }
      | undefined;

    if (!fileRow || !fileRow.folder_path) {
      res.status(404).json({
        error: pickLocale(locale, 'ファイルが見つかりません', 'File not found'),
      });
      return;
    }
    if (fileRow.media_type !== 'pdf') {
      res.status(400).json({
        error: pickLocale(locale, '対象ファイルはPDFではありません', 'Target file is not a PDF'),
      });
      return;
    }

    const origAbsPath = path.join(
      resolvePortableFolderPath(fileRow.folder_path),
      fileRow.relative_path
    );
    if (!fs.existsSync(origAbsPath)) {
      res.status(404).json({
        error: pickLocale(
          locale,
          '元のPDFファイルがディスク上に存在しません',
          'Original PDF file does not exist on disk'
        ),
      });
      return;
    }

    const pdfBackupDir = path.join(DATA_DIR, 'pdf_backups');
    const editResult = await editPdfPages(origAbsPath, pageOrder as number[], pdfBackupDir, fileId, locale);

    const thumbCandidate =
      fileRow.thumbnail_path || `${fileRow.content_hash || fileRow.file_hash || fileId}.webp`;
    const thumbAbsPath = path.join(THUMBNAILS_DIR, thumbCandidate);
    const previewCandidate =
      fileRow.preview_path ||
      `${fileRow.content_hash || fileRow.file_hash || fileId}_preview.webp`;
    const previewAbsPath = path.join(PREVIEWS_DIR, previewCandidate);

    let width = 800;
    let height = 1131;
    let aspectRatio = 0.7073;
    try {
      const rendered = await renderPdfFirstPageThumbnail(
        origAbsPath,
        thumbAbsPath,
        previewAbsPath
      );
      width = rendered.width;
      height = rendered.height;
      aspectRatio = height > 0 ? Number((width / height).toFixed(4)) : 0.7073;
    } catch (thumbErr) {
      console.warn(`[PDF Edit] Thumbnail regeneration warning for ${fileId}:`, thumbErr);
    }

    const now = Date.now();
    const newVersion = (fileRow.thumb_version || 0) + 1;
    db.prepare(`
      UPDATE files
      SET file_size = ?,
          file_hash = ?,
          content_hash = ?,
          width = ?,
          height = ?,
          aspect_ratio = ?,
          page_count = ?,
          thumbnail_path = ?,
          preview_path = ?,
          thumb_version = ?,
          mtime = ?
      WHERE id = ?
    `).run(
      editResult.fileSize,
      editResult.fileHash,
      editResult.fileHash,
      width,
      height,
      aspectRatio,
      editResult.pageCount,
      thumbCandidate,
      previewCandidate,
      newVersion,
      now,
      fileId
    );

    res.json({
      success: true,
      id: fileId,
      page_count: editResult.pageCount,
      file_size: editResult.fileSize,
      file_hash: editResult.fileHash,
      width,
      height,
      aspect_ratio: aspectRatio,
      thumb_version: newVersion,
      timestamp: now,
    });
  } catch (error) {
    console.error(`[PDF Edit] Failed to update PDF pages for ${fileId}:`, error);
    res.status(500).json({
      error:
        error instanceof Error
          ? error.message
          : pickLocale(locale, 'PDFの編集保存に失敗しました', 'Failed to save PDF edits'),
    });
  }
});

// Reorder Media (Fractional Indexing)
router.patch('/media/reorder', (req, res) => {
  const locale = resolveRequestLocale(req);
  const { movedIds, prevOrder, nextOrder } = req.body || {};
  const validMovedIds = Array.isArray(movedIds)
    ? movedIds
        .map((v) => parsePositiveInt(v))
        .filter((id): id is number => id !== null)
    : [];
  if (validMovedIds.length === 0) {
    res.status(400).json({
      error: pickLocale(locale, 'movedIds 配列を指定してください', 'movedIds array is required'),
    });
    return;
  }

  const base =
    prevOrder !== null && prevOrder !== undefined && Number.isFinite(Number(prevOrder))
      ? Number(prevOrder)
      : null;
  const target =
    nextOrder !== null && nextOrder !== undefined && Number.isFinite(Number(nextOrder))
      ? Number(nextOrder)
      : null;

  let startBase = 0;
  let step = 1000.0;

  if (base !== null && target !== null) {
    step = (target - base) / (validMovedIds.length + 1);
    startBase = base;
  } else if (base !== null) {
    step = 1000.0;
    startBase = base;
  } else if (target !== null) {
    step = 1000.0;
    startBase = target - step * (validMovedIds.length + 1);
  } else {
    startBase = 0;
    step = 1000.0;
  }

  if (Math.abs(step) < 1e-6) {
    console.log('[Reorder] Gap too small, rebalancing custom_order sequence');
    try {
      db.exec(`
        WITH ordered AS (
          SELECT id, ROW_NUMBER() OVER (ORDER BY COALESCE(custom_order, id * 1000.0) ASC, id ASC) * 1000.0 AS new_seq
          FROM files
        )
        UPDATE files
        SET custom_order = (SELECT new_seq FROM ordered WHERE ordered.id = files.id);
      `);
      const newBaseRow =
        base !== null
          ? (db
              .prepare(
                'SELECT custom_order FROM files WHERE custom_order <= ? ORDER BY custom_order DESC LIMIT 1'
              )
              .get(base) as { custom_order: number } | undefined)
          : undefined;
      const newTargetRow =
        target !== null
          ? (db
              .prepare(
                'SELECT custom_order FROM files WHERE custom_order >= ? ORDER BY custom_order ASC LIMIT 1'
              )
              .get(target) as { custom_order: number } | undefined)
          : undefined;
      if (newBaseRow && newTargetRow) {
        step = (newTargetRow.custom_order - newBaseRow.custom_order) / (validMovedIds.length + 1);
        startBase = newBaseRow.custom_order;
      }
    } catch (e) {
      console.warn('[Reorder] Auto-rebalance warning:', e);
    }
  }

  const updateStmt = db.prepare('UPDATE files SET custom_order = ? WHERE id = ?');
  const updateMany = db.transaction((ids: number[], start: number, gap: number) => {
    ids.forEach((id, index) => {
      const newOrder = start + gap * (index + 1);
      updateStmt.run(newOrder, id);
    });
  });

  try {
    updateMany(validMovedIds, startBase, step);
    res.json({
      ok: true,
      success: true,
      movedCount: validMovedIds.length,
      startBase,
      step,
    });
  } catch (error) {
    console.error('[Reorder] Error reordering files:', error);
    res.status(500).json({
      error: pickLocale(locale, 'ファイルの並び替えに失敗しました', 'Failed to reorder files'),
    });
  }
});

function isPathInsideDir(targetAbs: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetAbs);
  const rel = path.relative(resolvedBase, resolvedTarget);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Unlinks cached thumbnail/preview artifacts ONLY after the DB transaction commits
 * AND confirms no surviving files row references the same content-addressed file.
 */
function deleteUnreferencedMediaArtifacts(
  records: Array<{
    thumbnail_path?: string | null;
    preview_path?: string | null;
    content_hash?: string | null;
    file_hash?: string | null;
  }>
): void {
  const thumbCandidates = new Set<string>();
  const previewCandidates = new Set<string>();

  for (const f of records) {
    const hash = f.content_hash || f.file_hash;
    const thumbFile = f.thumbnail_path || (hash ? `${hash}.webp` : null);
    if (thumbFile) thumbCandidates.add(thumbFile);

    const prevFile = f.preview_path || (hash ? `${hash}_preview.webp` : null);
    if (prevFile) previewCandidates.add(prevFile);
  }

  for (const thumbFile of thumbCandidates) {
    const baseHash = thumbFile.endsWith('.webp') ? path.basename(thumbFile, '.webp') : '';
    const stillUsed = baseHash
      ? db
          .prepare(
            'SELECT 1 FROM files WHERE thumbnail_path = ? OR content_hash = ? OR file_hash = ? LIMIT 1'
          )
          .get(thumbFile, baseHash, baseHash)
      : db.prepare('SELECT 1 FROM files WHERE thumbnail_path = ? LIMIT 1').get(thumbFile);
    if (stillUsed) continue;

    const absThumb = path.join(THUMBNAILS_DIR, thumbFile);
    if (!isPathInsideDir(absThumb, THUMBNAILS_DIR)) continue;
    try {
      if (fs.existsSync(absThumb)) {
        fs.unlinkSync(absThumb);
      }
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        console.warn(`[Delete] Failed to unlink thumbnail ${absThumb}:`, err);
      }
    }
  }

  for (const prevFile of previewCandidates) {
    const previewBaseHash = prevFile.endsWith('_preview.webp')
      ? path.basename(prevFile, '_preview.webp')
      : '';
    const stillUsed = previewBaseHash
      ? db
          .prepare(
            'SELECT 1 FROM files WHERE preview_path = ? OR content_hash = ? OR file_hash = ? LIMIT 1'
          )
          .get(prevFile, previewBaseHash, previewBaseHash)
      : db.prepare('SELECT 1 FROM files WHERE preview_path = ? LIMIT 1').get(prevFile);
    if (stillUsed) continue;

    const absPrev = path.join(PREVIEWS_DIR, prevFile);
    if (!isPathInsideDir(absPrev, PREVIEWS_DIR)) continue;
    try {
      if (fs.existsSync(absPrev)) {
        fs.unlinkSync(absPrev);
      }
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
        console.warn(`[Delete] Failed to unlink preview ${absPrev}:`, err);
      }
    }
  }
}

// Logical Delete (Move to Trash) & Restore from Trash
router.post('/media/batch-trash', (req, res) => {
  const locale = resolveRequestLocale(req);
  const { fileIds = [], restore = false }: { fileIds?: unknown[]; restore?: boolean } =
    req.body || {};
  const validIds = Array.isArray(fileIds)
    ? Array.from(
        new Set(
          fileIds
            .map((v) => parsePositiveInt(v))
            .filter((id): id is number => id !== null)
        )
      )
    : [];
  if (validIds.length === 0) {
    res.status(400).json({
      error: pickLocale(locale, 'fileIds を指定してください', 'fileIds required'),
    });
    return;
  }

  try {
    const now = new Date().toISOString();
    const stmt = db.prepare(`
      UPDATE files
      SET is_deleted = ?, deleted_at = ?
      WHERE id = ?
    `);
    const stackQueryStmt = db.prepare('SELECT stack_id FROM files WHERE id = ?');

    const tx = db.transaction(() => {
      const affectedStackIds = new Set<number>();
      for (const id of validIds) {
        const row = stackQueryStmt.get(id) as { stack_id: number | null } | undefined;
        if (row?.stack_id) affectedStackIds.add(row.stack_id);
        stmt.run(restore ? 0 : 1, restore ? null : now, id);
      }
      if (affectedStackIds.size > 0) {
        repairStacksIntegrity(Array.from(affectedStackIds), { dissolveSingleMember: false });
      }
    });
    tx();

    res.json({ ok: true, count: validIds.length, restored: Boolean(restore) });
  } catch (err: unknown) {
    console.error('[BatchTrash] Error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'ゴミ箱状態の更新に失敗しました', 'Failed to update trash state'),
    });
  }
});

// Permanent Delete of Single Media File
router.delete('/media/:id', async (req, res) => {
  const locale = resolveRequestLocale(req);
  const id = parsePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({
      error: pickLocale(locale, 'ファイルIDが不正です', 'Invalid file ID'),
    });
    return;
  }

  try {
    const file = db
      .prepare(
        'SELECT id, folder_id, relative_path, filename, thumbnail_path, preview_path, content_hash, file_hash, stack_id FROM files WHERE id = ?'
      )
      .get(id) as
      | {
          id: number;
          folder_id: number | null;
          relative_path: string;
          filename: string;
          thumbnail_path: string | null;
          preview_path: string | null;
          content_hash: string | null;
          file_hash: string | null;
          stack_id: number | null;
        }
      | undefined;

    if (!file) {
      res.status(404).json({
        error: pickLocale(locale, 'メディアが見つかりません', 'Media not found'),
      });
      return;
    }

    if (file.folder_id !== null) {
      const folder = db
        .prepare('SELECT path FROM watched_folders WHERE id = ?')
        .get(file.folder_id) as { path: string } | undefined;
      if (folder) {
        const absPath = path.join(resolvePortableFolderPath(folder.path), file.relative_path);
        try {
          if (fs.existsSync(absPath)) {
            fs.unlinkSync(absPath);
          }
        } catch (err: unknown) {
          if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
            console.warn(`[Delete] Failed to unlink file ${absPath}:`, err);
          }
        }
      }
    }

    const deleteTx = db.transaction(() => {
      db.prepare('DELETE FROM file_tags WHERE file_id = ?').run(id);
      db.prepare('DELETE FROM ignored_duplicates WHERE file_id_a = ? OR file_id_b = ?').run(id, id);
      db.prepare('UPDATE tags SET thumbnail_file_id = NULL WHERE thumbnail_file_id = ?').run(id);
      db.prepare('DELETE FROM files WHERE id = ?').run(id);
      if (file.stack_id) {
        repairStacksIntegrity([file.stack_id], { dissolveSingleMember: true });
      }
    });
    deleteTx();

    // Shared thumbnail/preview protection: unlink cached artifacts ONLY if no remaining DB row references them
    deleteUnreferencedMediaArtifacts([file]);

    res.json({ success: true, message: 'Media and associated files deleted successfully', id });
  } catch (error) {
    console.error('[Delete] Error:', error);
    res.status(500).json({
      error: pickLocale(
        locale,
        '削除処理中にエラーが発生しました',
        'Internal server error during deletion'
      ),
    });
  }
});

// Permanent Delete Batch Media Files
router.post('/media/batch-delete', async (req, res) => {
  const locale = resolveRequestLocale(req);
  const { fileIds = [] }: { fileIds?: unknown[] } = req.body || {};
  const validFileIds = Array.isArray(fileIds)
    ? Array.from(
        new Set(
          fileIds
            .map((v) => parsePositiveInt(v))
            .filter((id): id is number => id !== null)
        )
      )
    : [];
  if (validFileIds.length === 0) {
    res.status(400).json({
      error: pickLocale(locale, 'fileIds 配列を指定してください', 'fileIds array required'),
    });
    return;
  }

  try {
    const watchedFolders = db.prepare('SELECT id, path FROM watched_folders').all() as Array<{
      id: number;
      path: string;
    }>;
    const folderPathMap = new Map<number, string>(
      watchedFolders.map((f) => [f.id, resolvePortableFolderPath(f.path)])
    );

    const CHUNK_SIZE = SQL_IN_CHUNK_SIZE;
    let totalDeleted = 0;

    for (let i = 0; i < validFileIds.length; i += CHUNK_SIZE) {
      const chunk = validFileIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(',');

      const records = db
        .prepare(`
          SELECT id, folder_id, relative_path, filename, thumbnail_path, preview_path, content_hash, file_hash, stack_id 
          FROM files 
          WHERE id IN (${placeholders})
        `)
        .all(...chunk) as Array<{
          id: number;
          folder_id: number | null;
          relative_path: string;
          filename: string;
          thumbnail_path: string | null;
          preview_path: string | null;
          content_hash: string | null;
          file_hash: string | null;
          stack_id: number | null;
        }>;

      const affectedStackIds = Array.from(
        new Set(records.map((r) => r.stack_id).filter((sid): sid is number => typeof sid === 'number' && sid > 0))
      );

      for (const file of records) {
        if (file.folder_id !== null) {
          const folderAbs = folderPathMap.get(file.folder_id);
          if (folderAbs) {
            const absPath = path.join(folderAbs, file.relative_path);
            try {
              if (fs.existsSync(absPath)) {
                fs.unlinkSync(absPath);
              }
            } catch (err: unknown) {
              const errCode = (err as NodeJS.ErrnoException)?.code;
              if (errCode !== 'ENOENT') {
                console.warn(`[BatchDelete] Failed to unlink file ${absPath}:`, err);
              }
            }
          }
        }
      }

      const deleteTx = db.transaction(() => {
        db.prepare(`DELETE FROM file_tags WHERE file_id IN (${placeholders})`).run(...chunk);
        db.prepare(
          `DELETE FROM ignored_duplicates WHERE file_id_a IN (${placeholders}) OR file_id_b IN (${placeholders})`
        ).run(...chunk, ...chunk);
        db.prepare(
          `UPDATE tags SET thumbnail_file_id = NULL WHERE thumbnail_file_id IN (${placeholders})`
        ).run(...chunk);
        db.prepare(`DELETE FROM files WHERE id IN (${placeholders})`).run(...chunk);
        if (affectedStackIds.length > 0) {
          repairStacksIntegrity(affectedStackIds, { dissolveSingleMember: true });
        }
      });
      deleteTx();

      deleteUnreferencedMediaArtifacts(records);

      totalDeleted += records.length;
    }

    res.json({ success: true, count: totalDeleted });
  } catch (error: unknown) {
    console.error('[BatchDelete] Error:', error);
    res.status(500).json({
      error: pickLocale(
        locale,
        '一括削除中にエラーが発生しました',
        'Internal server error during batch deletion'
      ),
    });
  }
});

// Empty Trash
router.post('/media/empty-trash', (req, res) => {
  const locale = resolveRequestLocale(req);
  const { permanent = false, fileIds }: { permanent?: boolean; fileIds?: unknown[] } =
    req.body || {};

  try {
    const watchedFolders = db.prepare('SELECT id, path FROM watched_folders').all() as Array<{
      id: number;
      path: string;
    }>;
    const folderPathMap = new Map<number, string>(
      watchedFolders.map((f) => [f.id, resolvePortableFolderPath(f.path)])
    );

    const hasTargetIds = Array.isArray(fileIds) && fileIds.length > 0;
    const CHUNK_SIZE = SQL_IN_CHUNK_SIZE;
    let targetIdsToProcess: number[] = [];

    if (hasTargetIds) {
      targetIdsToProcess = Array.from(
        new Set(
          fileIds!
            .map((v) => parsePositiveInt(v))
            .filter((id): id is number => id !== null)
        )
      );
    } else {
      const allTrash = db
        .prepare('SELECT id FROM files WHERE is_deleted = 1')
        .all() as Array<{ id: number }>;
      targetIdsToProcess = allTrash.map((r) => r.id);
    }

    if (targetIdsToProcess.length === 0) {
      return res.json({ ok: true, removedCount: 0 });
    }

    let totalRemoved = 0;

    for (let i = 0; i < targetIdsToProcess.length; i += CHUNK_SIZE) {
      const chunk = targetIdsToProcess.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(',');

      // Strict is_deleted = 1 guard so active items passed via fileIds are never emptied/unlinked
      const trashedFiles = db
        .prepare(`
          SELECT id, folder_id, relative_path, filename, thumbnail_path, preview_path, content_hash, file_hash, stack_id 
          FROM files 
          WHERE id IN (${placeholders}) AND is_deleted = 1
        `)
        .all(...chunk) as Array<{
          id: number;
          folder_id: number | null;
          relative_path: string;
          filename: string;
          thumbnail_path: string | null;
          preview_path: string | null;
          content_hash?: string | null;
          file_hash?: string | null;
          stack_id?: number | null;
        }>;

      if (trashedFiles.length === 0) continue;

      const trashedIds = trashedFiles.map((f) => f.id);
      const trashedPlaceholders = trashedIds.map(() => '?').join(',');
      const affectedStackIds = Array.from(
        new Set(
          trashedFiles
            .map((f) => f.stack_id)
            .filter((sid): sid is number => typeof sid === 'number' && sid > 0)
        )
      );

      for (const f of trashedFiles) {
        if (f.folder_id !== null) {
          const folderAbs = folderPathMap.get(f.folder_id);
          if (folderAbs) {
            const absPath = path.join(folderAbs, f.relative_path);
            if (fs.existsSync(absPath)) {
              try {
                if (permanent) {
                  fs.unlinkSync(absPath);
                } else {
                  if (!fs.existsSync(TRASH_DIR)) {
                    fs.mkdirSync(TRASH_DIR, { recursive: true });
                  }
                  const destTrash = path.join(TRASH_DIR, `${f.id}_${f.filename}`);
                  try {
                    fs.renameSync(absPath, destTrash);
                  } catch (renameErr: unknown) {
                    if ((renameErr as NodeJS.ErrnoException)?.code === 'EXDEV') {
                      fs.copyFileSync(absPath, destTrash);
                      fs.unlinkSync(absPath);
                    } else {
                      throw renameErr;
                    }
                  }
                }
              } catch (err) {
                console.warn(`[Trash] Could not move/delete file ${absPath}:`, err);
              }
            }
          }
        }
      }

      const deleteTx = db.transaction(() => {
        db.prepare(`DELETE FROM file_tags WHERE file_id IN (${trashedPlaceholders})`).run(...trashedIds);
        db.prepare(
          `DELETE FROM ignored_duplicates WHERE file_id_a IN (${trashedPlaceholders}) OR file_id_b IN (${trashedPlaceholders})`
        ).run(...trashedIds, ...trashedIds);
        db.prepare(
          `UPDATE tags SET thumbnail_file_id = NULL WHERE thumbnail_file_id IN (${trashedPlaceholders})`
        ).run(...trashedIds);
        db.prepare(`DELETE FROM files WHERE id IN (${trashedPlaceholders}) AND is_deleted = 1`).run(...trashedIds);
        if (affectedStackIds.length > 0) {
          repairStacksIntegrity(affectedStackIds, { dissolveSingleMember: true });
        }
      });
      deleteTx();

      if (permanent) {
        deleteUnreferencedMediaArtifacts(trashedFiles);
      }

      totalRemoved += trashedFiles.length;
    }

    res.json({ ok: true, removedCount: totalRemoved });
  } catch (error: unknown) {
    console.error('[EmptyTrash] Error:', error);
    res.status(500).json({
      error: pickLocale(locale, 'ゴミ箱を空にできませんでした', 'Failed to empty trash'),
    });
  }
});

// Multi-file & Single-file Upload with Atomic Tag Binding & EXIF/LastModified Preservation
router.post('/upload', upload.any(), async (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const uploadedFiles =
      (req.files as Express.Multer.File[]) || (req.file ? [req.file] : []);
    if (uploadedFiles.length === 0) {
      return res.status(400).json({
        error: pickLocale(locale, 'アップロードするファイルがありません', 'No files uploaded'),
      });
    }

    let initialTagIds: number[] = [];
    if (req.body?.tags) {
      if (Array.isArray(req.body.tags)) {
        initialTagIds = req.body.tags.map(Number).filter((n: number) => !isNaN(n) && n > 0);
      } else {
        initialTagIds = String(req.body.tags)
          .split(',')
          .map(Number)
          .filter((n: number) => !isNaN(n) && n > 0);
      }
    } else if (req.body?.tagIds) {
      try {
        const parsed =
          typeof req.body.tagIds === 'string' ? JSON.parse(req.body.tagIds) : req.body.tagIds;
        initialTagIds = Array.isArray(parsed)
          ? parsed.map(Number).filter((n: number) => !isNaN(n) && n > 0)
          : String(req.body.tagIds)
              .split(',')
              .map(Number)
              .filter((n: number) => !isNaN(n) && n > 0);
      } catch {
        initialTagIds = String(req.body.tagIds)
          .split(',')
          .map(Number)
          .filter((n: number) => !isNaN(n) && n > 0);
      }
    }

    let inboxFolder = db
      .prepare('SELECT id, path FROM watched_folders WHERE is_default_inbox = 1 LIMIT 1')
      .get() as { id: number; path: string } | undefined;

    if (!inboxFolder) {
      const info = db
        .prepare(
          'INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 1, 1)'
        )
        .run('Uploads (inbox)', 'media/inbox');
      inboxFolder = { id: Number(info.lastInsertRowid), path: 'media/inbox' };
    }

    const rawTargetFolderId =
      req.body?.targetFolderId && req.body.targetFolderId !== 'auto'
        ? Number(req.body.targetFolderId)
        : NaN;
    const explicitFolder =
      !isNaN(rawTargetFolderId) && rawTargetFolderId > 0
        ? (db
            .prepare('SELECT id, path FROM watched_folders WHERE id = ? AND enabled = 1 LIMIT 1')
            .get(rawTargetFolderId) as { id: number; path: string } | undefined)
        : undefined;

    const uploadDefaults = getUploadDefaultFolders();
    const resolveFolderById = (folderId: number | null) => {
      if (!folderId) return undefined;
      return db
        .prepare('SELECT id, path FROM watched_folders WHERE id = ? AND enabled = 1 LIMIT 1')
        .get(folderId) as { id: number; path: string } | undefined;
    };

    const VIDEO_EXTS = new Set(['.mp4', '.mov', '.m4v', '.mkv', '.webm', '.avi', '.wmv', '.flv']);
    const defaultFolder = resolveFolderById(uploadDefaults.defaultFolderId) ?? inboxFolder;
    const imageFolder = resolveFolderById(uploadDefaults.imageFolderId) ?? defaultFolder;
    const videoFolder = resolveFolderById(uploadDefaults.videoFolderId) ?? defaultFolder;
    const pdfFolder = resolveFolderById(uploadDefaults.pdfFolderId) ?? defaultFolder;

    const moveUploadedFileToFolder = async (
      srcPath: string,
      destDir: string,
      originalName: string
    ): Promise<string> => {
      const resolvedDestDir = path.resolve(destDir);
      await fs.promises.mkdir(resolvedDestDir, { recursive: true });
      const rawName = path.basename(String(originalName || 'upload'));
      const rawExt = path.extname(rawName);
      const safeExt = rawExt.replace(/[^a-zA-Z0-9._-]/g, '');
      let base = path.basename(rawName, rawExt).replace(/[<>:"/\\|?*]/g, '_').trim();
      if (!base || base === '.' || base === '..') {
        base = 'upload';
      }
      let destPath = path.resolve(resolvedDestDir, `${base}${safeExt}`);
      if (fs.existsSync(destPath)) {
        const uniqueSuffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
        destPath = path.resolve(resolvedDestDir, `${base}_${uniqueSuffix}${safeExt}`);
      }
      if (!destPath.startsWith(`${resolvedDestDir}${path.sep}`)) {
        throw new Error('Invalid destination path');
      }
      markPathAsUploadIngesting(destPath);
      try {
        await fs.promises.rename(srcPath, destPath);
      } catch (renameErr: unknown) {
        if ((renameErr as NodeJS.ErrnoException)?.code === 'EXDEV') {
          await fs.promises.copyFile(srcPath, destPath);
          await fs.promises.unlink(srcPath).catch(() => {});
        } else {
          throw renameErr;
        }
      }
      return destPath;
    };

    const uploadAuthor =
      typeof req.body?.author === 'string' && req.body.author.trim()
        ? req.body.author.trim()
        : null;
    const rawSourceWork = req.body?.source_work ?? req.body?.sourceWork;
    const uploadSourceWork =
      typeof rawSourceWork === 'string' && rawSourceWork.trim() ? rawSourceWork.trim() : null;
    const rawSeriesName = req.body?.series_name ?? req.body?.seriesName;
    const uploadSeriesName =
      typeof rawSeriesName === 'string' && rawSeriesName.trim() ? rawSeriesName.trim() : null;
    const rawVolumeStart =
      req.body?.volume_start ?? req.body?.volumeStart ?? req.body?.volume_number;
    const parsedVolumeStart =
      rawVolumeStart !== undefined &&
      rawVolumeStart !== '' &&
      Number.isFinite(Number(rawVolumeStart))
        ? Number(rawVolumeStart)
        : null;

    const rawLastModified = req.body?.lastModified ?? req.body?.lastModifiedList;
    const parseClientLastModifiedList = (): Array<number | null> => {
      if (rawLastModified === undefined || rawLastModified === null) return [];
      if (Array.isArray(rawLastModified)) {
        return rawLastModified.map((v) => {
          const n = Number(v);
          return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
        });
      }
      const str = String(rawLastModified).trim();
      if (!str) return [];
      if (str.startsWith('[')) {
        try {
          const parsed = JSON.parse(str);
          if (Array.isArray(parsed)) {
            return parsed.map((v) => {
              const n = Number(v);
              return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
            });
          }
        } catch {
          // fallback
        }
      }
      return str.split(',').map((v) => {
        const n = Number(v.trim());
        return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
      });
    };
    const clientLastModifiedList = parseClientLastModifiedList();
    const rawPreferClientTs =
      req.body?.preferClientLastModified ?? req.body?.preserveOrder ?? '';
    const preferClientLastModified =
      rawPreferClientTs === true ||
      rawPreferClientTs === '1' ||
      rawPreferClientTs === 'true';

    const createdFiles: NonNullable<ReturnType<typeof getMediaFileById>>[] = [];

    for (let uploadIdx = 0; uploadIdx < uploadedFiles.length; uploadIdx++) {
      const file = uploadedFiles[uploadIdx];
      markPathAsUploadIngesting(file.path);

      const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
      const ext = path.extname(originalName).toLowerCase();
      const targetFolder =
        explicitFolder ??
        (ext === '.pdf' ? pdfFolder : VIDEO_EXTS.has(ext) ? videoFolder : imageFolder);
      const targetAbs = resolvePortableFolderPath(targetFolder.path);

      let finalFilePath = file.path;
      if (path.resolve(path.dirname(file.path)) !== path.resolve(targetAbs)) {
        finalFilePath = await moveUploadedFileToFolder(file.path, targetAbs, originalName);
      }

      const clientLastModMs = clientLastModifiedList[uploadIdx] ?? null;
      if (
        clientLastModMs !== null &&
        clientLastModMs >= Date.UTC(1975, 0, 1) &&
        clientLastModMs <= Date.now() + 48 * 60 * 60 * 1000
      ) {
        const preservedDate = new Date(clientLastModMs);
        await fs.promises.utimes(finalFilePath, preservedDate, preservedDate).catch(() => {});
      }

      const fileId = await ingestSingleFile(
        targetFolder.id,
        targetAbs,
        finalFilePath,
        originalName,
        clientLastModMs,
        { preferClientLastModified }
      );

      if (fileId) {
        const volNum = parsedVolumeStart !== null ? parsedVolumeStart + uploadIdx : undefined;
        if (
          initialTagIds.length > 0 ||
          uploadAuthor !== null ||
          uploadSourceWork !== null ||
          uploadSeriesName !== null ||
          volNum !== undefined
        ) {
          const tx = db.transaction(() => {
            if (initialTagIds.length > 0) {
              attachTagsWithHierarchy([fileId], initialTagIds);
            }
            if (
              uploadAuthor !== null ||
              uploadSourceWork !== null ||
              uploadSeriesName !== null ||
              volNum !== undefined
            ) {
              updateFileBookMeta(fileId, {
                ...(uploadAuthor !== null ? { author: uploadAuthor } : {}),
                ...(uploadSourceWork !== null ? { source_work: uploadSourceWork } : {}),
                ...(uploadSeriesName !== null ? { series_name: uploadSeriesName } : {}),
                ...(volNum !== undefined ? { volume_number: volNum } : {}),
              });
            }
          });
          tx();
        }

        const fullRecord = getMediaFileById(fileId);
        if (fullRecord) {
          createdFiles.push(fullRecord);
        }
      }
    }

    if (createdFiles.length > 0) {
      scheduleAutoAiIndexing('upload');
    }

    res.json({
      success: true,
      ok: true,
      count: createdFiles.length,
      file: createdFiles[0] || null,
      files: createdFiles,
      ingestedIds: createdFiles.map((f) => f.id),
    });
  } catch (err: unknown) {
    console.error('[Upload] Error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'アップロード処理に失敗しました', 'Failed to upload files'),
    });
  }
});

export default router;
