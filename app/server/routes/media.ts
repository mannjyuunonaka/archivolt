import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import {
  runFfmpegVideoWithCudaFallback,
  spawnFfmpegVideoWithCudaFallback,
  ensureH264Transcode,
} from '../ffmpegGpu.ts';
import {
  THUMBNAILS_DIR,
  PREVIEWS_DIR,
  TRASH_DIR,
  INBOX_DIR,
  DATA_DIR,
  resolvePortableFolderPath,
} from '../paths.ts';
import {
  db,
  queryFiles,
  getMediaFileById,
  createMediaStack,
  addToMediaStack,
  updateStackOrder,
  setStackCover,
  removeFromStack,
  dissolveStack,
  getStackFiles,
  getUploadDefaultFolders,
  type SearchQueryOptions,
} from '../db.ts';
import {
  ingestSingleFile,
  runFfmpegToTempFile,
  markPathAsUploadIngesting,
} from '../scanner.ts';
import { renderPdfFirstPageThumbnail } from '../pdfUtils.ts';
import {
  startTrackedTask,
  finishTrackedTask,
  recordTaskError,
} from '../statusTracker.ts';
import { getErrorMessage, pipeFileStreamSafely } from './utils.ts';
import { attachTagsWithHierarchy } from './tags.ts';
import {
  buildContentDisposition,
  resolveUniqueZipEntryNames,
  streamFilesAsZip,
} from '../utils/zipDownload.ts';

sharp.cache(false);

const router = express.Router();

// Alias: /api/thumbnails/:hash
router.get('/thumbnails/:hash', (req, res) => {
  const rawHash = String(req.params.hash || '');
  const safeBase = path.basename(rawHash);
  if (!safeBase || safeBase !== rawHash || safeBase.includes('..') || !/^[a-zA-Z0-9_-]+(\.webp)?$/.test(safeBase)) {
    res.status(400).send('Invalid thumbnail identifier');
    return;
  }
  const filename = safeBase.endsWith('.webp') ? safeBase : `${safeBase}.webp`;
  const thumbRoot = path.resolve(THUMBNAILS_DIR);
  const fileAbs = path.resolve(thumbRoot, filename);
  if (!fileAbs.startsWith(`${thumbRoot}${path.sep}`)) {
    res.status(403).send('Forbidden');
    return;
  }
  if (fs.existsSync(fileAbs)) {
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    pipeFileStreamSafely(fileAbs, res);
  } else {
    res.status(404).send('Thumbnail not found');
  }
});

// ID-based Thumbnail and Preview endpoints
router.get('/media/:id/thumbnail', (req, res) => {
  const fileId = Number(req.params.id);
  if (!Number.isFinite(fileId)) {
    res.status(400).json({ error: 'Invalid file ID' });
    return;
  }
  const fileRow = db
    .prepare('SELECT thumbnail_path, content_hash, file_hash, folder_id, relative_path FROM files WHERE id = ?')
    .get(fileId) as
    | {
        thumbnail_path?: string;
        content_hash?: string;
        file_hash?: string;
        folder_id: number;
        relative_path: string;
      }
    | undefined;

  if (!fileRow) {
    res.status(404).send('Not found');
    return;
  }

  const thumbCandidate = fileRow.thumbnail_path || `${fileRow.content_hash || fileRow.file_hash}.webp`;
  const thumbAbs = path.join(THUMBNAILS_DIR, thumbCandidate);
  if (fs.existsSync(thumbAbs)) {
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    pipeFileStreamSafely(thumbAbs, res);
    return;
  }

  // Fallback: stream original file
  const folder = db
    .prepare('SELECT path FROM watched_folders WHERE id = ?')
    .get(fileRow.folder_id) as { path: string } | undefined;
  if (folder) {
    const origAbs = path.join(resolvePortableFolderPath(folder.path), fileRow.relative_path);
    if (fs.existsSync(origAbs)) {
      res.setHeader('Cache-Control', 'public, max-age=86400');
      pipeFileStreamSafely(origAbs, res);
      return;
    }
  }
  res.status(404).send('Thumbnail not found');
});

router.get('/media/:id/preview', (req, res) => {
  const fileId = Number(req.params.id);
  if (!Number.isFinite(fileId)) {
    res.status(400).json({ error: 'Invalid file ID' });
    return;
  }
  const fileRow = db
    .prepare('SELECT preview_path, thumbnail_path, content_hash, file_hash, folder_id, relative_path FROM files WHERE id = ?')
    .get(fileId) as
    | {
        preview_path?: string;
        thumbnail_path?: string;
        content_hash?: string;
        file_hash?: string;
        folder_id: number;
        relative_path: string;
      }
    | undefined;

  if (!fileRow) {
    res.status(404).send('Not found');
    return;
  }

  if (fileRow.preview_path) {
    const prevAbs = path.join(PREVIEWS_DIR, fileRow.preview_path);
    if (fs.existsSync(prevAbs)) {
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
      pipeFileStreamSafely(prevAbs, res);
      return;
    }
  }

  const thumbCandidate = fileRow.thumbnail_path || `${fileRow.content_hash || fileRow.file_hash}.webp`;
  const thumbAbs = path.join(THUMBNAILS_DIR, thumbCandidate);
  if (fs.existsSync(thumbAbs)) {
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    pipeFileStreamSafely(thumbAbs, res);
    return;
  }

  res.status(404).send('Preview not found');
});

// Alias: /api/files/:id/thumbnail -> /api/media/:id/thumbnail
router.get('/files/:id/thumbnail', (req, res) => {
  const fileId = Number(req.params.id);
  if (!Number.isInteger(fileId) || fileId <= 0) {
    res.status(400).json({ error: 'Invalid file ID' });
    return;
  }
  res.redirect(`/api/media/${fileId}/thumbnail`);
});

// In-flight deduplication map for animated WebP preview generation
const inflightAnimPreviews = new Map<string, Promise<boolean>>();

// Video Hover Preview: On-demand & cached animated WebP digest (fps=4, width=240px, loop)
router.get('/media/:id/animated-preview', async (req, res) => {
  const fileId = Number(req.params.id);
  if (!Number.isFinite(fileId)) {
    res.status(400).send('Invalid file ID');
    return;
  }

  const file = db
    .prepare(
      `
      SELECT
        f.id,
        f.folder_id,
        f.relative_path,
        f.filename,
        f.content_hash,
        f.file_hash,
        f.media_type,
        f.duration,
        wf.path AS folder_path
      FROM files f
      LEFT JOIN watched_folders wf ON wf.id = f.folder_id
      WHERE f.id = ?
      `
    )
    .get(fileId) as
    | {
        id: number;
        folder_id: number;
        relative_path: string;
        filename: string;
        content_hash?: string;
        file_hash?: string;
        media_type?: string;
        duration?: number;
        folder_path?: string;
      }
    | undefined;

  if (!file) {
    res.status(404).send('Not found');
    return;
  }

  const cacheKey = file.content_hash || file.file_hash || String(file.id);
  const previewPath = path.join(PREVIEWS_DIR, `${cacheKey}_anim.webp`);

  // 1. キャッシュが存在すればそのまま超高速配信
  try {
    if (fs.existsSync(previewPath) && fs.statSync(previewPath).size > 0) {
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.sendFile(previewPath);
      return;
    }
  } catch {}

  // 動画でない場合は静止画サムネイルへリダイレクト
  const isVideo =
    file.media_type === 'video' ||
    /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(file.relative_path || file.filename || '');
  if (!isVideo) {
    res.redirect(`/api/media/${file.id}/thumbnail`);
    return;
  }

  const folderAbs = file.folder_path ? resolvePortableFolderPath(file.folder_path) : '';
  const inputPath = folderAbs
    ? path.join(folderAbs, file.relative_path)
    : resolvePortableFolderPath(file.relative_path || '');

  if (!inputPath || !fs.existsSync(inputPath)) {
    res.redirect(`/api/media/${file.id}/thumbnail`);
    return;
  }

  // 2. FFmpegで動画のダイジェスト（4fps、幅240px、高品質WebP無限ループ）を生成（CUDAデコード優先 + 同一ファイルの多重生成を防止）
  let genPromise = inflightAnimPreviews.get(previewPath);
  if (!genPromise) {
    const durationSec = Number(file.duration || 0);
    const startSec = durationSec > 2 ? '1' : '0';
    genPromise = spawnFfmpegVideoWithCudaFallback(
      (useCuda) => [
        '-y',
        ...(useCuda ? ['-hwaccel', 'cuda'] : []),
        '-ss',
        startSec,
        '-t',
        '6', // 最大6秒間分をダイジェスト対象
        '-i',
        inputPath,
        '-vf',
        'fps=4,scale=240:-1:flags=lanczos',
        '-vcodec',
        'libwebp',
        '-lossless',
        '0',
        '-q:v',
        '65',
        '-loop',
        '0', // 無限ループ
        '-an', // 音声なし
      ],
      previewPath,
      25000
    ).finally(() => {
      inflightAnimPreviews.delete(previewPath);
    });
    inflightAnimPreviews.set(previewPath, genPromise);
  }

  const ok = await genPromise;
  if (ok && fs.existsSync(previewPath)) {
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.sendFile(previewPath);
  } else {
    res.redirect(`/api/media/${file.id}/thumbnail`);
  }
});

// Configure Multer for iPad / PC multi-file upload into media/inbox/
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    if (!fs.existsSync(INBOX_DIR)) {
      fs.mkdirSync(INBOX_DIR, { recursive: true });
    }
    cb(null, INBOX_DIR);
  },
  filename: (_req, file, cb) => {
    // Decode UTF-8 original filename safely
    const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const ext = path.extname(originalName);
    const base = path.basename(originalName, ext).replace(/[<>:"/\\|?*]/g, '_');
    const candidate = path.join(INBOX_DIR, `${base}${ext}`);
    if (!fs.existsSync(candidate)) {
      cb(null, `${base}${ext}`);
    } else {
      // Append unique timestamp and short hash to avoid any physical overwrite on disk
      const uniqueSuffix = `${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      cb(null, `${base}_${uniqueSuffix}${ext}`);
    }
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 * 1024 }, // Up to 10GB video files
});

// 2. Query Files (Recursive Tag Search + AND/OR/NOT + SmartList compatible)
router.post('/files/query', (req, res) => {
  try {
    const options: SearchQueryOptions = req.body || {};
    if (options.all || options.limit === undefined) {
      options.all = true;
      options.limit = 200000;
    }
    const result = queryFiles(options);
    res.json({
      items: result.items,
      tagMap: result.tagMap,
      total: result.total,
      count: result.items.length,
      hasMore: result.hasMore,
      nextCursor: result.nextCursor ?? null,
      limit: result.limit,
      offset: result.offset,
    });
  } catch (err) {
    console.error('[API] /api/files/query error:', err);
    res.status(500).json({ error: String(err) });
  }
});

// Media / Files Pagination Query API (LIMIT / OFFSET support & all=true batch fetch)
const handleMediaList = (req: express.Request, res: express.Response) => {
  try {
    const isAll = req.query.all === 'true' || req.query.all === '1' || req.query.limit === undefined;
    const limit = isAll
      ? 200000
      : Math.max(1, parseInt(String(req.query.limit), 10) || 200000);
    const offset = req.query.offset !== undefined ? Math.max(0, parseInt(String(req.query.offset), 10) || 0) : 0;
    const mediaType = (req.query.mediaType || 'all') as 'all' | 'image' | 'video' | 'animation' | 'pdf';
    const folderId = req.query.folderId !== undefined && req.query.folderId !== '' ? parseInt(String(req.query.folderId), 10) : null;
    const isDeleted = req.query.isDeleted === 'true' || req.query.isDeleted === '1';
    const searchText = req.query.search
      ? String(req.query.search)
      : req.query.searchText
      ? String(req.query.searchText)
      : '';
    const author = req.query.author ? String(req.query.author) : undefined;
    const sourceWork = req.query.sourceWork ? String(req.query.sourceWork) : undefined;
    const seriesName = req.query.seriesName ? String(req.query.seriesName) : undefined;
    let sortBy = (req.query.sortBy || 'taken_at') as SearchQueryOptions['sortBy'];
    let sortOrder = (req.query.sortOrder || 'desc') as 'asc' | 'desc';
    if (req.query.sort === 'custom') {
      sortBy = 'custom';
      sortOrder = 'asc';
    } else if (req.query.sort === 'date_desc') {
      sortBy = 'taken_at';
      sortOrder = 'desc';
    }
    const untaggedOnly = req.query.untaggedOnly === 'true' || req.query.untaggedOnly === '1';
    const favoriteOnly =
      req.query.fav === '1' ||
      req.query.fav === 'true' ||
      req.query.favorite === 'true' ||
      req.query.favorite === '1' ||
      req.query.favoriteOnly === 'true' ||
      req.query.favoriteOnly === '1';

    const favoriteFirst =
      req.query.fav_first === '1' ||
      req.query.fav_first === 'true' ||
      req.query.favoriteFirst === 'true' ||
      req.query.favoriteFirst === '1';

    const collapseStacks =
      req.query.collapse_stacks === '1' ||
      req.query.collapse_stacks === 'true' ||
      req.query.collapseStacks === 'true' ||
      req.query.collapseStacks === '1';

    const daysWithin =
      req.query.daysWithin !== undefined && req.query.daysWithin !== ''
        ? parseInt(String(req.query.daysWithin), 10)
        : undefined;

    const includeMode = (req.query.mode === 'OR' || req.query.includeMode === 'OR') ? 'OR' : 'AND';

    const includeTagIds: number[] = [];
    if (req.query.tagId) {
      const tid = parseInt(String(req.query.tagId), 10);
      if (!isNaN(tid)) includeTagIds.push(tid);
    }
    if (req.query.include) {
      String(req.query.include).split(',').forEach((id) => {
        const n = parseInt(id.trim(), 10);
        if (!isNaN(n)) includeTagIds.push(n);
      });
    }
    if (req.query.includeTagIds) {
      String(req.query.includeTagIds).split(',').forEach((id) => {
        const n = parseInt(id.trim(), 10);
        if (!isNaN(n)) includeTagIds.push(n);
      });
    }

    const excludeTagIds: number[] = [];
    if (req.query.exclude) {
      String(req.query.exclude).split(',').forEach((id) => {
        const n = parseInt(id.trim(), 10);
        if (!isNaN(n)) excludeTagIds.push(n);
      });
    }
    if (req.query.excludeTagIds) {
      String(req.query.excludeTagIds).split(',').forEach((id) => {
        const n = parseInt(id.trim(), 10);
        if (!isNaN(n)) excludeTagIds.push(n);
      });
    }

    const result = queryFiles({
      all: isAll,
      limit,
      offset,
      mediaType,
      folderId,
      isDeleted,
      searchText,
      author,
      sourceWork,
      seriesName,
      sortBy,
      sortOrder,
      untaggedOnly,
      favoriteOnly,
      favoriteFirst,
      collapseStacks,
      daysWithin,
      includeMode,
      includeTagIds,
      excludeTagIds,
      recursive: req.query.recursive !== 'false',
    });

    res.json({
      items: result.items,
      files: result.items,
      tagMap: result.tagMap,
      total: result.total,
      count: result.items.length,
      hasMore: result.hasMore,
      limit: result.limit,
      offset: result.offset,
    });
  } catch (err) {
    console.error('[API] /api/media error:', err);
    res.status(500).json({ error: String(err) });
  }
};

router.get('/media', handleMediaList);
router.get('/files', handleMediaList);

// 4. Update File Metadata (Rating / Notes)
router.patch('/files/:id', (req, res) => {
  const fileId = Number(req.params.id);
  const { rating, notes } = req.body;

  if (typeof rating === 'number') {
    db.prepare('UPDATE files SET rating = ? WHERE id = ?').run(rating, fileId);
  }
  if (typeof notes === 'string') {
    db.prepare('UPDATE files SET notes = ? WHERE id = ?').run(notes, fileId);
  }
  res.json({ ok: true });
});

// 4.0 Favorite Toggle & Batch APIs
router.patch(['/media/:id/favorite', '/files/:id/favorite'], (req, res) => {
  const fileId = Number(req.params.id);
  const { isFavorite } = req.body;
  if (!Number.isFinite(fileId) || fileId <= 0) {
    res.status(400).json({ error: 'Invalid file ID' });
    return;
  }
  const favVal = isFavorite ? 1 : 0;
  const ratingVal = isFavorite ? 5 : 0;
  try {
    db.prepare('UPDATE files SET is_favorite = ?, rating = ? WHERE id = ?').run(favVal, ratingVal, fileId);
    res.json({ success: true, id: fileId, is_favorite: favVal });
  } catch (err) {
    console.error('[API] favorite toggle error:', err);
    res.status(500).json({ error: String(err) });
  }
});

router.post(['/media/batch-favorite', '/files/batch-favorite'], (req, res) => {
  const { fileIds = [], mediaIds = [], ids: reqIds = [], isFavorite, is_favorite } = req.body || {};
  const rawIds = fileIds.length > 0 ? fileIds : (mediaIds.length > 0 ? mediaIds : reqIds);
  const ids = rawIds
    .map(Number)
    .filter((id: number) => Number.isFinite(id) && id > 0);
  if (ids.length === 0) {
    res.status(400).json({ error: 'fileIds required' });
    return;
  }
  const favBool = is_favorite !== undefined ? Boolean(is_favorite) : (isFavorite !== undefined ? Boolean(isFavorite) : true);
  const favVal = favBool ? 1 : 0;
  const ratingVal = favBool ? 5 : 0;
  try {
    const stmt = db.prepare('UPDATE files SET is_favorite = ?, rating = ? WHERE id = ?');
    const tx = db.transaction(() => {
      for (const id of ids) {
        stmt.run(favVal, ratingVal, id);
      }
    });
    tx();
    res.json({ success: true, count: ids.length, is_favorite: favVal });
  } catch (err) {
    console.error('[API] batch-favorite error:', err);
    res.status(500).json({ error: String(err) });
  }
});

// --- Media Stacks (Series / Variations) APIs ---

// Create a new stack
router.post(['/stacks', '/files/stacks'], (req, res) => {
  try {
    const { fileIds = [], coverFileId } = req.body || {};
    const ids = (fileIds as unknown[])
      .map(Number)
      .filter((id) => Number.isFinite(id) && id > 0);
    if (ids.length < 2) {
      res.status(400).json({ error: 'At least 2 files are required to create a stack' });
      return;
    }
    const coverId = Number.isFinite(Number(coverFileId)) && Number(coverFileId) > 0 ? Number(coverFileId) : undefined;
    const stackId = createMediaStack(ids, coverId);
    const files = getStackFiles(stackId);
    res.json({ success: true, stackId, files });
  } catch (err) {
    console.error('[API] create stack error:', err);
    res.status(500).json({ error: String(err) });
  }
});

// Add files to an existing stack
router.post('/stacks/:id/add', (req, res) => {
  try {
    const stackId = Number(req.params.id);
    if (!Number.isFinite(stackId) || stackId <= 0) {
      res.status(400).json({ error: 'Invalid stack ID' });
      return;
    }
    const { fileIds = [] } = req.body || {};
    const ids = (fileIds as unknown[])
      .map(Number)
      .filter((id) => Number.isFinite(id) && id > 0);
    if (ids.length === 0) {
      res.status(400).json({ error: 'No files provided' });
      return;
    }
    addToMediaStack(stackId, ids);
    const files = getStackFiles(stackId);
    res.json({ success: true, stackId, files });
  } catch (err) {
    console.error('[API] add to stack error:', err);
    res.status(500).json({ error: String(err) });
  }
});

// Get stack files
router.get('/stacks/:id/files', (req, res) => {
  try {
    const stackId = Number(req.params.id);
    if (!Number.isFinite(stackId) || stackId <= 0) {
      res.status(400).json({ error: 'Invalid stack ID' });
      return;
    }
    const files = getStackFiles(stackId);
    res.json({ success: true, stackId, files });
  } catch (err) {
    console.error('[API] get stack files error:', err);
    res.status(500).json({ error: String(err) });
  }
});

// Update stack order
router.put('/stacks/:id/reorder', (req, res) => {
  try {
    const stackId = Number(req.params.id);
    if (!Number.isFinite(stackId) || stackId <= 0) {
      res.status(400).json({ error: 'Invalid stack ID' });
      return;
    }
    const { orderedFileIds = [] } = req.body || {};
    const ids = (orderedFileIds as unknown[])
      .map(Number)
      .filter((id) => Number.isFinite(id) && id > 0);
    if (ids.length === 0) {
      res.status(400).json({ error: 'orderedFileIds required' });
      return;
    }
    updateStackOrder(stackId, ids);
    const files = getStackFiles(stackId);
    res.json({ success: true, stackId, files });
  } catch (err) {
    console.error('[API] reorder stack error:', err);
    res.status(500).json({ error: String(err) });
  }
});

// Change stack cover
router.put('/stacks/:id/cover', (req, res) => {
  try {
    const stackId = Number(req.params.id);
    const coverFileId = Number(req.body?.coverFileId);
    if (!Number.isFinite(stackId) || stackId <= 0 || !Number.isFinite(coverFileId) || coverFileId <= 0) {
      res.status(400).json({ error: 'Invalid stack ID or coverFileId' });
      return;
    }
    setStackCover(stackId, coverFileId);
    const files = getStackFiles(stackId);
    res.json({ success: true, stackId, files });
  } catch (err) {
    console.error('[API] set stack cover error:', err);
    res.status(500).json({ error: String(err) });
  }
});

// Remove a single file from stack
router.delete('/stacks/:id/files/:fileId', (req, res) => {
  try {
    const stackId = Number(req.params.id);
    const fileId = Number(req.params.fileId);
    if (!Number.isFinite(stackId) || stackId <= 0 || !Number.isFinite(fileId) || fileId <= 0) {
      res.status(400).json({ error: 'Invalid stack ID or file ID' });
      return;
    }
    removeFromStack(fileId);
    const remainingFiles = getStackFiles(stackId);
    res.json({ success: true, stackId, files: remainingFiles });
  } catch (err) {
    console.error('[API] remove from stack error:', err);
    res.status(500).json({ error: String(err) });
  }
});

// Dissolve stack (release all files)
router.delete('/stacks/:id', (req, res) => {
  try {
    const stackId = Number(req.params.id);
    if (!Number.isFinite(stackId) || stackId <= 0) {
      res.status(400).json({ error: 'Invalid stack ID' });
      return;
    }
    dissolveStack(stackId);
    res.json({ success: true, stackId });
  } catch (err) {
    console.error('[API] dissolve stack error:', err);
    res.status(500).json({ error: String(err) });
  }
});

// 4.1 Rotate Media (Rotate Metadata in DB & Overwrite SSD Thumbnails/Previews)
router.post(['/media/:id/rotate', '/files/:id/rotate'], async (req, res) => {
  const fileId = Number(req.params.id);
  const { direction = 'cw' } = req.body || {}; // 'cw' (+90) or 'ccw' (-90)
  if (!Number.isFinite(fileId) || fileId <= 0) {
    res.status(400).json({ error: 'Invalid file ID' });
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
      res.status(404).json({ error: 'Media file not found' });
      return;
    }

    const currentRotation = Number(fileRow.rotation || 0);
    const delta = direction === 'ccw' ? -90 : 90;
    const newRotation = (currentRotation + delta + 360) % 360;

    // 1. Update DB rotation metadata
    db.prepare('UPDATE files SET rotation = ? WHERE id = ?').run(newRotation, fileId);

    // 2. Rotate SSD thumbnail & preview (sharp) without touching the original master file
    const sharpAngle = direction === 'ccw' ? 270 : 90;
    let thumbnailUpdated = false;
    let previewUpdated = false;

    try {
      const thumbCandidate = fileRow.thumbnail_path || `${fileRow.content_hash || fileRow.file_hash}.webp`;
      const thumbAbs = path.join(THUMBNAILS_DIR, thumbCandidate);
      if (fs.existsSync(thumbAbs)) {
        const inputBuf = await fs.promises.readFile(thumbAbs);
        const rotatedBuf = await sharp(inputBuf).rotate(sharpAngle).toBuffer();
        await fs.promises.writeFile(thumbAbs, rotatedBuf);
        thumbnailUpdated = true;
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
    res.status(500).json({ error: 'Failed to rotate file' });
  }
});

// 4.15 Regenerate Corrupted Thumbnail & Preview API
router.post(['/files/:id/regenerate-thumbnail', '/media/:id/regenerate-thumbnail'], async (req, res) => {
  const fileId = Number(req.params.id);
  if (!Number.isFinite(fileId) || fileId <= 0) {
    res.status(400).json({ error: 'Invalid file ID' });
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
      res.status(404).json({ error: 'Media record or folder not found in database' });
      return;
    }

    const origAbsPath = path.join(resolvePortableFolderPath(fileRow.folder_path), fileRow.relative_path);
    if (!fs.existsSync(origAbsPath)) {
      res.status(404).json({ error: `Original file does not exist on disk: ${origAbsPath}` });
      return;
    }

    const thumbCandidate = fileRow.thumbnail_path || `${fileRow.content_hash || fileRow.file_hash || fileId}.webp`;
    const thumbAbsPath = path.join(THUMBNAILS_DIR, thumbCandidate);

    const previewCandidate = fileRow.preview_path || `${fileRow.content_hash || fileRow.file_hash || fileId}.webp`;
    const previewAbsPath = path.join(PREVIEWS_DIR, previewCandidate);

    startTrackedTask({
      id: thumbTaskId,
      type: 'thumbnail',
      label: 'サムネイル再生成',
      processed: 0,
      total: 1,
      detail: fileRow.filename,
    });

    // Delete existing corrupted thumbnail/preview files if present
    try {
      if (fs.existsSync(thumbAbsPath)) await fs.promises.unlink(thumbAbsPath);
    } catch {}
    try {
      if (fs.existsSync(previewAbsPath)) await fs.promises.unlink(previewAbsPath);
    } catch {}

    const isVideo = fileRow.media_type === 'video';
    const isPdf = fileRow.media_type === 'pdf';
    const ext = String(fileRow.ext || '').toLowerCase();
    const isHeic = ext === '.heic' || ext === '.heif';

    if (isPdf) {
      const rendered = await renderPdfFirstPageThumbnail(origAbsPath, thumbAbsPath, previewAbsPath);
      db.prepare('UPDATE files SET width = ?, height = ?, aspect_ratio = ?, page_count = ? WHERE id = ?').run(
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
        const outputBuffer = await heicConvert({ buffer: inputBuf, format: 'JPEG', quality: 0.9 });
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
      // Standard image
      const inputBuffer = await fs.promises.readFile(origAbsPath);
      let img = sharp(inputBuffer, { failOn: 'none' }).rotate(); // Auto EXIF orientation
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

    // Ensure DB has thumbnail_path, preview_path, and incremented thumb_version populated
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
    res.status(500).json({ error: 'Failed to regenerate thumbnail', details: String(error) });
  } finally {
    finishTrackedTask(thumbTaskId);
  }
});

// 4.2 Reorder Media (Fractional Indexing / Middle-value gap calculation)
router.all(['/media/reorder', '/files/reorder'], (req, res) => {
  if (req.method !== 'PATCH' && req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const { movedIds, prevOrder, nextOrder } = req.body || {};
  if (!Array.isArray(movedIds) || movedIds.length === 0) {
    res.status(400).json({ error: 'movedIds array is required' });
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
    step = (target - base) / (movedIds.length + 1);
    startBase = base;
  } else if (base !== null) {
    step = 1000.0;
    startBase = base;
  } else if (target !== null) {
    step = 1000.0;
    startBase = target - step * (movedIds.length + 1);
  } else {
    startBase = 0;
    step = 1000.0;
  }

  // If floating point step became dangerously small (< 1e-6), trigger an auto-rebalance for safety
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
        step = (newTargetRow.custom_order - newBaseRow.custom_order) / (movedIds.length + 1);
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
    updateMany(movedIds, startBase, step);
    res.json({
      ok: true,
      success: true,
      movedCount: movedIds.length,
      startBase,
      step,
    });
  } catch (error) {
    console.error('[Reorder] Error reordering files:', error);
    res.status(500).json({ error: 'Failed to reorder files' });
  }
});

// 5. Logical Delete (Move to Trash) & Restore from Trash
router.post('/files/batch-trash', (req, res) => {
  const { fileIds = [], restore = false }: { fileIds: number[]; restore?: boolean } = req.body;
  if (!Array.isArray(fileIds) || fileIds.length === 0) {
    res.status(400).json({ error: 'fileIds required' });
    return;
  }

  const now = new Date().toISOString();
  const stmt = db.prepare(`
    UPDATE files
    SET is_deleted = ?, deleted_at = ?
    WHERE id = ?
  `);

  const tx = db.transaction(() => {
    for (const id of fileIds) {
      stmt.run(restore ? 0 : 1, restore ? null : now, id);
    }
  });
  tx();

  res.json({ ok: true, count: fileIds.length, restored: restore });
});

// 5b. Permanent Delete of Single Media File & Associated Thumbnails/Previews
router.delete(['/media/:id', '/files/:id'], async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: 'Invalid file ID' });
    return;
  }

  try {
    const file = db
      .prepare('SELECT id, folder_id, relative_path, filename, thumbnail_path, preview_path, content_hash, file_hash FROM files WHERE id = ?')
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
        }
      | undefined;

    if (!file) {
      res.status(404).json({ error: 'Media not found' });
      return;
    }

    const filesToDelete: string[] = [];

    // 1. Resolve actual physical media file path on disk
    if (file.folder_id !== null) {
      const folder = db
        .prepare('SELECT path FROM watched_folders WHERE id = ?')
        .get(file.folder_id) as { path: string } | undefined;
      if (folder) {
        const absPath = path.join(resolvePortableFolderPath(folder.path), file.relative_path);
        filesToDelete.push(absPath);
      }
    }

    // 2. Resolve thumbnail and preview paths
    const hash = file.content_hash || file.file_hash;
    const thumbFile = file.thumbnail_path || (hash ? `${hash}.webp` : null);
    if (thumbFile) {
      filesToDelete.push(path.join(THUMBNAILS_DIR, thumbFile));
    }
    const prevFile = file.preview_path || (hash ? `${hash}_preview.webp` : null);
    if (prevFile) {
      filesToDelete.push(path.join(PREVIEWS_DIR, prevFile));
    }

    // 3. Physical file deletion with safe try/catch
    for (const filePath of filesToDelete) {
      try {
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') {
          console.warn(`[Delete] Failed to unlink file ${filePath}:`, err);
        }
      }
    }

    // 4. DB Transaction: delete file_tags and files record
    const deleteTx = db.transaction(() => {
      db.prepare('DELETE FROM file_tags WHERE file_id = ?').run(id);
      db.prepare('DELETE FROM files WHERE id = ?').run(id);
    });
    deleteTx();

    res.json({ success: true, message: 'Media and associated files deleted successfully', id });
  } catch (error) {
    console.error('[Delete] Error:', error);
    res.status(500).json({ error: 'Internal server error during deletion' });
  }
});

// 5c. Permanent Delete Batch Media Files & Associated Thumbnails/Previews
router.post(['/media/batch-delete', '/files/batch-delete'], async (req, res) => {
  const { fileIds = [] }: { fileIds: number[] } = req.body || {};
  if (!Array.isArray(fileIds) || fileIds.length === 0) {
    res.status(400).json({ error: 'fileIds array required' });
    return;
  }

  try {
    // 1. 監視フォルダのパスを一括事前キャッシュ（N+1クエリ解消）
    const watchedFolders = db.prepare('SELECT id, path FROM watched_folders').all() as Array<{
      id: number;
      path: string;
    }>;
    const folderPathMap = new Map<number, string>(
      watchedFolders.map((f) => [f.id, resolvePortableFolderPath(f.path)])
    );

    const CHUNK_SIZE = 500;
    let totalDeleted = 0;

    for (let i = 0; i < fileIds.length; i += CHUNK_SIZE) {
      const chunk = fileIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(',');

      const records = db
        .prepare(`
          SELECT id, folder_id, relative_path, filename, thumbnail_path, preview_path, content_hash, file_hash 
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
        }>;

      // 実ファイル・サムネイル・プレビューの物理削除
      for (const file of records) {
        const filesToDelete: string[] = [];

        if (file.folder_id !== null) {
          const folderAbs = folderPathMap.get(file.folder_id);
          if (folderAbs) {
            filesToDelete.push(path.join(folderAbs, file.relative_path));
          }
        }

        const hash = file.content_hash || file.file_hash;
        const thumbFile = file.thumbnail_path || (hash ? `${hash}.webp` : null);
        if (thumbFile) filesToDelete.push(path.join(THUMBNAILS_DIR, thumbFile));

        const prevFile = file.preview_path || (hash ? `${hash}_preview.webp` : null);
        if (prevFile) filesToDelete.push(path.join(PREVIEWS_DIR, prevFile));

        for (const filePath of filesToDelete) {
          try {
            if (fs.existsSync(filePath)) {
              fs.unlinkSync(filePath);
            }
          } catch (err: unknown) {
            const errCode = (err as NodeJS.ErrnoException)?.code;
            if (errCode !== 'ENOENT') {
              console.warn(`[BatchDelete] Failed to unlink file ${filePath}:`, err);
            }
          }
        }
      }

      // DBレコードのトランザクション削除（チャンク単位）
      const deleteTx = db.transaction(() => {
        db.prepare(`DELETE FROM file_tags WHERE file_id IN (${placeholders})`).run(...chunk);
        db.prepare(`DELETE FROM files WHERE id IN (${placeholders})`).run(...chunk);
      });
      deleteTx();

      totalDeleted += records.length;
    }

    res.json({ success: true, count: totalDeleted });
  } catch (error: unknown) {
    console.error('[BatchDelete] Error:', error);
    res.status(500).json({ error: 'Internal server error during batch deletion' });
  }
});

// 6. Empty Trash (Move files to data/trash/ or permanently delete if requested)
router.post('/files/empty-trash', (req, res) => {
  const { permanent = false, fileIds }: { permanent?: boolean; fileIds?: number[] } = req.body || {};

  try {
    // フォルダパスの一括キャッシュ
    const watchedFolders = db.prepare('SELECT id, path FROM watched_folders').all() as Array<{
      id: number;
      path: string;
    }>;
    const folderPathMap = new Map<number, string>(
      watchedFolders.map((f) => [f.id, resolvePortableFolderPath(f.path)])
    );

    const hasTargetIds = Array.isArray(fileIds) && fileIds.length > 0;
    const CHUNK_SIZE = 500;
    let targetIdsToProcess: number[] = [];

    if (hasTargetIds) {
      targetIdsToProcess = fileIds!;
    } else {
      const allTrash = db.prepare('SELECT id FROM files WHERE is_deleted = 1').all() as Array<{ id: number }>;
      targetIdsToProcess = allTrash.map((r) => r.id);
    }

    if (targetIdsToProcess.length === 0) {
      return res.json({ ok: true, removedCount: 0 });
    }

    let totalRemoved = 0;

    for (let i = 0; i < targetIdsToProcess.length; i += CHUNK_SIZE) {
      const chunk = targetIdsToProcess.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(',');

      const trashedFiles = db
        .prepare(`
          SELECT id, folder_id, relative_path, filename, thumbnail_path, preview_path, content_hash, file_hash 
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
          content_hash?: string | null;
          file_hash?: string | null;
        }>;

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

        // サムネイル・プレビュー削除
        if (permanent) {
          const hash = f.content_hash || f.file_hash;
          const thumbFile = f.thumbnail_path || (hash ? `${hash}.webp` : null);
          if (thumbFile) {
            const tPath = path.join(THUMBNAILS_DIR, thumbFile);
            if (fs.existsSync(tPath)) {
              try { fs.unlinkSync(tPath); } catch {}
            }
          }
          const prevFile = f.preview_path || (hash ? `${hash}_preview.webp` : null);
          if (prevFile) {
            const pPath = path.join(PREVIEWS_DIR, prevFile);
            if (fs.existsSync(pPath)) {
              try { fs.unlinkSync(pPath); } catch {}
            }
          }
        }
      }

      // DBレコードを一括トランザクション削除
      const deleteTx = db.transaction(() => {
        db.prepare(`DELETE FROM file_tags WHERE file_id IN (${placeholders})`).run(...chunk);
        db.prepare(`DELETE FROM files WHERE id IN (${placeholders})`).run(...chunk);
      });
      deleteTx();

      totalRemoved += trashedFiles.length;
    }

    res.json({ ok: true, removedCount: totalRemoved });
  } catch (error: unknown) {
    console.error('[EmptyTrash] Error:', error);
    res.status(500).json({ error: 'Failed to empty trash' });
  }
});

// 7. iPad / Browser Multi-file & Single-file Upload to media/inbox/ with Atomic Tag Binding
router.post(['/upload', '/files/upload'], upload.any(), async (req, res) => {
  try {
    const uploadedFiles = (req.files as Express.Multer.File[]) || (req.file ? [req.file] : []);
    if (uploadedFiles.length === 0) {
      return res.status(400).json({ error: 'No files uploaded' });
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
        const parsed = typeof req.body.tagIds === 'string' ? JSON.parse(req.body.tagIds) : req.body.tagIds;
        initialTagIds = Array.isArray(parsed)
          ? parsed.map(Number).filter((n: number) => !isNaN(n) && n > 0)
          : String(req.body.tagIds).split(',').map(Number).filter((n: number) => !isNaN(n) && n > 0);
      } catch {
        initialTagIds = String(req.body.tagIds).split(',').map(Number).filter((n: number) => !isNaN(n) && n > 0);
      }
    }

    let inboxFolder = db
      .prepare('SELECT id, path FROM watched_folders WHERE is_default_inbox = 1 LIMIT 1')
      .get() as { id: number; path: string } | undefined;

    if (!inboxFolder) {
      const info = db
        .prepare('INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 1, 1)')
        .run('iPad アップロード (inbox)', 'media/inbox');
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

    const createdFiles: NonNullable<ReturnType<typeof getMediaFileById>>[] = [];

    for (let uploadIdx = 0; uploadIdx < uploadedFiles.length; uploadIdx++) {
      const file = uploadedFiles[uploadIdx];
      // 1. Immediately mark path as ingesting to block Chokidar duplicate detection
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

      // 2. Ingest file into DB (creates WebP thumbnail, extracts dimensions, inserts into files)
      const fileId = await ingestSingleFile(targetFolder.id, targetAbs, finalFilePath, originalName);

      if (fileId) {
        // 3. 同一トランザクション内でタグを即時一括紐付け
        if (initialTagIds.length > 0) {
          const tx = db.transaction(() => {
            attachTagsWithHierarchy([fileId], initialTagIds);
          });
          tx();
        }

        // 4. 最新の確定レコード（タグ情報・サムネイル結合済み）を取得
        const fullRecord = getMediaFileById(fileId);
        if (fullRecord) {
          createdFiles.push(fullRecord);
        }
      }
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
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

const ALWAYS_TRANSCODE_VIDEO_EXTS = new Set(['.mkv', '.avi', '.wmv', '.flv', '.ts']);

function isSafariOrIosUserAgent(uaHeader: string | string[] | undefined): boolean {
  const ua = Array.isArray(uaHeader) ? uaHeader.join(' ') : String(uaHeader || '');
  if (!ua) return false;
  const isIos = /iPad|iPhone|iPod/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome|CriOS|FxiOS|EdgiOS|Android/i.test(ua);
  return isIos || isSafari;
}

// 12. HTTP Range Media Streaming Endpoint (Instant Video Seek on iPad Safari & Full-Res Image Viewing)
export const handleStreamMedia: express.RequestHandler = async (req, res) => {
  const fileId = Number(req.params.id);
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
        ext: string;
        media_type: 'image' | 'video' | 'pdf';
        preview_path: string | null;
        content_hash?: string | null;
        file_hash?: string | null;
      }
    | undefined;

  if (!fileRow || !fileRow.folder_path) {
    res.status(404).send('File not found');
    return;
  }

  // If image is HEIC/HEIF and a WebP preview exists, serve the WebP preview unless raw=1
  if (
    fileRow.media_type === 'image' &&
    (fileRow.ext === '.heic' || fileRow.ext === '.heif') &&
    fileRow.preview_path &&
    req.query.raw !== '1'
  ) {
    const previewAbs = path.join(PREVIEWS_DIR, fileRow.preview_path);
    if (fs.existsSync(previewAbs)) {
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      pipeFileStreamSafely(previewAbs, res);
      return;
    }
  }

  const origAbsPath = path.join(resolvePortableFolderPath(fileRow.folder_path), fileRow.relative_path);
  if (!fs.existsSync(origAbsPath)) {
    res.status(404).send('Media file missing on disk');
    return;
  }

  let serveAbsPath = origAbsPath;
  const lowerExt = fileRow.ext.toLowerCase();
  let forcedContentType: string | null = null;

  // iPad / Safari 互換または明示的フォールバック要求時は NVENC で H.264/AAC MP4 へオンデマンド変換して Range 配信
  if (fileRow.media_type === 'video' && req.query.raw !== '1') {
    const needsTranscode =
      req.query.transcode === '1' ||
      ALWAYS_TRANSCODE_VIDEO_EXTS.has(lowerExt) ||
      (lowerExt === '.webm' && isSafariOrIosUserAgent(req.headers['user-agent']));

    if (needsTranscode) {
      const cacheKey = fileRow.content_hash || fileRow.file_hash || String(fileRow.id);
      const transcodedAbs = await ensureH264Transcode(origAbsPath, PREVIEWS_DIR, cacheKey);
      if (transcodedAbs && fs.existsSync(transcodedAbs)) {
        serveAbsPath = transcodedAbs;
        forcedContentType = 'video/mp4';
      }
    }
  }

  const stat = fs.statSync(serveAbsPath);
  const fileSize = stat.size;
  const mimeMap: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
    '.ts': 'video/mp2t',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.avif': 'image/avif',
    '.heic': 'image/heic',
    '.heif': 'image/heif',
    '.pdf': 'application/pdf',
  };
  const contentType = forcedContentType || mimeMap[lowerExt] || 'application/octet-stream';

  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
    if (!match || fileSize <= 0) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    const [, startStr, endStr] = match;
    if (!startStr && !endStr) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    let start: number;
    let end: number;
    if (!startStr) {
      // Suffix byte-range-spec: bytes=-N
      const suffixLen = Number.parseInt(endStr, 10);
      if (!Number.isSafeInteger(suffixLen) || suffixLen <= 0) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }
      start = Math.max(0, fileSize - suffixLen);
      end = fileSize - 1;
    } else {
      start = Number.parseInt(startStr, 10);
      end = endStr ? Math.min(Number.parseInt(endStr, 10), fileSize - 1) : fileSize - 1;
    }

    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      start >= fileSize ||
      end < start
    ) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=3600',
    });

    pipeFileStreamSafely(serveAbsPath, res, { start, end });
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Content-Type': contentType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'public, max-age=3600',
    });
    pipeFileStreamSafely(serveAbsPath, res);
  }
};

router.get(['/media/:id/stream', '/files/:id/stream'], handleStreamMedia);

// Single-file original download (non-destructive)
router.get(['/files/:id/download', '/media/:id/download'], (req, res) => {
  const fileId = Number(req.params.id);
  if (!Number.isSafeInteger(fileId) || fileId <= 0) {
    res.status(400).json({ error: 'Invalid file ID' });
    return;
  }

  const row = db
    .prepare(
      `SELECT f.id, f.filename, f.relative_path, wf.path AS folder_path
       FROM files f
       LEFT JOIN watched_folders wf ON wf.id = f.folder_id
       WHERE f.id = ? AND COALESCE(f.is_deleted, 0) = 0`
    )
    .get(fileId) as
    | { id: number; filename: string; relative_path: string; folder_path?: string }
    | undefined;

  if (!row || !row.folder_path) {
    res.status(404).json({ error: 'File not found' });
    return;
  }

  const folderRoot = path.resolve(resolvePortableFolderPath(row.folder_path));
  const fileAbs = path.resolve(folderRoot, row.relative_path);
  const rootPrefix = folderRoot.endsWith(path.sep) ? folderRoot : `${folderRoot}${path.sep}`;
  if (fileAbs !== folderRoot && !fileAbs.toLowerCase().startsWith(rootPrefix.toLowerCase())) {
    res.status(403).json({ error: 'Forbidden path' });
    return;
  }

  if (!fs.existsSync(fileAbs)) {
    res.status(404).json({ error: 'File is currently offline or missing on disk' });
    return;
  }

  const stat = fs.statSync(fileAbs);
  if (!stat.isFile()) {
    res.status(404).json({ error: 'Not a regular file' });
    return;
  }

  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Content-Disposition', buildContentDisposition(row.filename || path.basename(fileAbs)));
  res.setHeader('Cache-Control', 'no-store');
  pipeFileStreamSafely(fileAbs, res);
});

// Multi-select streaming ZIP download (STORE / level 0, 1..5000 items)
router.post(['/files/download-zip', '/media/download-zip'], async (req, res) => {
  try {
    const rawIds = req.body?.ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0) {
      res.status(400).json({ error: 'ダウンロード対象のファイルIDを指定してください' });
      return;
    }

    const uniqueIds: number[] = [];
    const seen = new Set<number>();
    for (const v of rawIds) {
      const id = Number(v);
      if (Number.isSafeInteger(id) && id > 0 && !seen.has(id)) {
        seen.add(id);
        uniqueIds.push(id);
      }
    }

    if (uniqueIds.length === 0) {
      res.status(400).json({ error: '有効なファイルIDが含まれていません' });
      return;
    }
    if (uniqueIds.length > 5000) {
      res.status(400).json({ error: '一度にZIPダウンロードできるのは最大5,000件までです' });
      return;
    }

    type DownloadRow = {
      id: number;
      filename: string;
      relative_path: string;
      folder_path?: string;
    };
    const rowMap = new Map<number, DownloadRow>();
    const CHUNK = 500;
    for (let i = 0; i < uniqueIds.length; i += CHUNK) {
      const slice = uniqueIds.slice(i, i + CHUNK);
      const placeholders = slice.map(() => '?').join(',');
      const rows = db
        .prepare(
          `SELECT f.id, f.filename, f.relative_path, wf.path AS folder_path
           FROM files f
           LEFT JOIN watched_folders wf ON wf.id = f.folder_id
           WHERE f.id IN (${placeholders}) AND COALESCE(f.is_deleted, 0) = 0`
        )
        .all(...slice) as DownloadRow[];
      for (const r of rows) {
        rowMap.set(r.id, r);
      }
    }

    const resolvedFiles: { absPath: string; filename: string }[] = [];
    for (const id of uniqueIds) {
      const row = rowMap.get(id);
      if (!row || !row.folder_path) continue;
      const folderRoot = path.resolve(resolvePortableFolderPath(row.folder_path));
      const fileAbs = path.resolve(folderRoot, row.relative_path);
      const rootPrefix = folderRoot.endsWith(path.sep) ? folderRoot : `${folderRoot}${path.sep}`;
      if (fileAbs !== folderRoot && !fileAbs.toLowerCase().startsWith(rootPrefix.toLowerCase())) {
        continue;
      }
      try {
        if (fs.existsSync(fileAbs) && fs.statSync(fileAbs).isFile()) {
          resolvedFiles.push({
            absPath: fileAbs,
            filename: row.filename || path.basename(fileAbs),
          });
        }
      } catch {
        // skip unreadable/offline file
      }
    }

    if (resolvedFiles.length === 0) {
      res.status(404).json({
        error: 'ダウンロード可能なファイルが見つかりませんでした（ドライブがオフラインの可能性があります）',
      });
      return;
    }

    const entryNames = resolveUniqueZipEntryNames(resolvedFiles.map((f) => f.filename));
    const entries = resolvedFiles.map((f, idx) => ({
      absPath: f.absPath,
      entryName: entryNames[idx],
    }));

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const defaultArchiveName = `archivolt-download-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.zip`;
    const requestedName = typeof req.body?.filename === 'string' && req.body.filename.trim()
      ? req.body.filename.trim()
      : defaultArchiveName;
    const archiveFilename = requestedName.toLowerCase().endsWith('.zip')
      ? requestedName
      : `${requestedName}.zip`;

    await streamFilesAsZip(res, entries, archiveFilename);
  } catch (error) {
    console.error('[DownloadZip] Error streaming zip:', error);
    if (!res.headersSent) {
      res.status(500).json({ error: `ZIP生成に失敗しました: ${getErrorMessage(error)}` });
    } else {
      try {
        res.end();
      } catch {}
    }
  }
});

export default router;
