import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { spawnFfmpegVideoWithCudaFallback } from '../../ffmpegGpu.ts';
import {
  THUMBNAILS_DIR,
  PREVIEWS_DIR,
  resolvePortableFolderPath,
} from '../../paths.ts';
import { db } from '../../db.ts';
import { parsePositiveInt, pipeFileStreamSafely } from '../utils.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';

const router = express.Router();

// Alias: /api/thumbnails/:hash
router.get('/thumbnails/:hash', (req, res) => {
  const rawHash = String(req.params.hash || '');
  const safeBase = path.basename(rawHash);
  if (
    !safeBase ||
    safeBase !== rawHash ||
    safeBase.includes('..') ||
    !/^[a-zA-Z0-9_-]+(\.webp)?$/.test(safeBase)
  ) {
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
  const fileId = parsePositiveInt(req.params.id);
  if (fileId === null) {
    res.status(400).json({
      error: pickLocale(resolveRequestLocale(req), 'ファイルIDが不正です', 'Invalid file ID'),
    });
    return;
  }
  const fileRow = db
    .prepare(
      'SELECT thumbnail_path, content_hash, file_hash, folder_id, relative_path FROM files WHERE id = ?'
    )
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

  const thumbCandidate =
    fileRow.thumbnail_path || `${fileRow.content_hash || fileRow.file_hash}.webp`;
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
  const fileId = parsePositiveInt(req.params.id);
  if (fileId === null) {
    res.status(400).json({
      error: pickLocale(resolveRequestLocale(req), 'ファイルIDが不正です', 'Invalid file ID'),
    });
    return;
  }
  const fileRow = db
    .prepare(
      'SELECT preview_path, thumbnail_path, content_hash, file_hash, folder_id, relative_path FROM files WHERE id = ?'
    )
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

  const thumbCandidate =
    fileRow.thumbnail_path || `${fileRow.content_hash || fileRow.file_hash}.webp`;
  const thumbAbs = path.join(THUMBNAILS_DIR, thumbCandidate);
  if (fs.existsSync(thumbAbs)) {
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    pipeFileStreamSafely(thumbAbs, res);
    return;
  }

  res.status(404).send('Preview not found');
});

// In-flight deduplication map for animated WebP preview generation
const inflightAnimPreviews = new Map<string, Promise<boolean>>();

// Video Hover Preview: On-demand & cached animated WebP digest (fps=4, width=240px, loop)
router.get('/media/:id/animated-preview', async (req, res) => {
  const fileId = parsePositiveInt(req.params.id);
  if (fileId === null) {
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

  try {
    if (fs.existsSync(previewPath) && fs.statSync(previewPath).size > 0) {
      res.setHeader('Content-Type', 'image/webp');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      res.sendFile(previewPath);
      return;
    }
  } catch {
    // ignore stat error
  }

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
        '6',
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
        '0',
        '-an',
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

export default router;
