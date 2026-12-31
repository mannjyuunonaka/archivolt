import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ensureH264Transcode } from '../../ffmpegGpu.ts';
import { PREVIEWS_DIR, resolvePortableFolderPath } from '../../paths.ts';
import { db } from '../../db.ts';
import {
  chunkArray,
  getErrorMessage,
  parsePositiveInt,
  pipeFileStreamSafely,
  SQL_IN_CHUNK_SIZE,
} from '../utils.ts';
import {
  streamZipArchive,
  makeUniqueZipEntryName,
  type ZipStreamEntry,
} from '../../zipStream.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';

const router = express.Router();

const ALWAYS_TRANSCODE_VIDEO_EXTS = new Set(['.mkv', '.avi', '.wmv', '.flv', '.ts']);

const MIME_MAP: Record<string, string> = {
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

function isSafariOrIosUserAgent(uaHeader: string | string[] | undefined): boolean {
  const ua = Array.isArray(uaHeader) ? uaHeader.join(' ') : String(uaHeader || '');
  if (!ua) return false;
  const isIos = /iPad|iPhone|iPod/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome|CriOS|FxiOS|EdgiOS|Android/i.test(ua);
  return isIos || isSafari;
}

// HTTP Range Media Streaming Endpoint (Instant Video Seek on iPad Safari & Full-Res Image Viewing)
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

  const origAbsPath = path.join(
    resolvePortableFolderPath(fileRow.folder_path),
    fileRow.relative_path
  );
  if (!fs.existsSync(origAbsPath)) {
    res.status(404).send('Media file missing on disk');
    return;
  }

  let serveAbsPath = origAbsPath;
  const lowerExt = fileRow.ext.toLowerCase();
  let forcedContentType: string | null = null;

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
  } else if (
    fileRow.media_type === 'image' &&
    lowerExt === '.webp' &&
    req.query.transcode === '1' &&
    req.query.raw !== '1'
  ) {
    // アニメーション WebP を GPU (h264_nvenc) で H.264 MP4 へオンデマンド変換・キャッシュして Range 配信
    const cacheKey = fileRow.content_hash || fileRow.file_hash || String(fileRow.id);
    const transcodedAbs = await ensureH264Transcode(origAbsPath, PREVIEWS_DIR, cacheKey);
    if (transcodedAbs && fs.existsSync(transcodedAbs)) {
      serveAbsPath = transcodedAbs;
      forcedContentType = 'video/mp4';
    } else {
      res.status(422).send('Animated WebP transcode unavailable');
      return;
    }
  }

  const stat = fs.statSync(serveAbsPath);
  const fileSize = stat.size;
  const contentType = forcedContentType || MIME_MAP[lowerExt] || 'application/octet-stream';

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

router.get('/media/:id/stream', handleStreamMedia);

// Direct Original File Download & Streaming Multi-File ZIP Download
const BATCH_DOWNLOAD_MAX_FILES = 5000;
const BATCH_DOWNLOAD_TICKET_TTL_MS = 10 * 60 * 1000;
const BATCH_DOWNLOAD_MAX_TICKETS = 64;

interface BatchDownloadTicket {
  id: string;
  filename: string;
  entries: ZipStreamEntry[];
  totalBytes: number;
  createdAt: number;
}

const batchDownloadTickets = new Map<string, BatchDownloadTicket>();

function pruneExpiredDownloadTickets(): void {
  const now = Date.now();
  for (const [key, ticket] of batchDownloadTickets.entries()) {
    if (now - ticket.createdAt > BATCH_DOWNLOAD_TICKET_TTL_MS) {
      batchDownloadTickets.delete(key);
    }
  }
  while (batchDownloadTickets.size > BATCH_DOWNLOAD_MAX_TICKETS) {
    const oldestKey = batchDownloadTickets.keys().next().value;
    if (!oldestKey) break;
    batchDownloadTickets.delete(oldestKey);
  }
}

function buildContentDispositionAttachment(rawFilename: string): string {
  const cleaned =
    path
      .basename(rawFilename || 'download')
      .replace(/[\r\n\x00-\x1f]/g, '_')
      .trim() || 'download';
  const asciiFallback =
    cleaned.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || 'download';
  const encoded = encodeURIComponent(cleaned).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function formatArchiveTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(
    d.getHours()
  )}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

// Single original file download (no transcode, original bytes intact)
router.get('/media/:id/download', (req, res) => {
  const locale = resolveRequestLocale(req);
  const fileId = parsePositiveInt(req.params.id);
  if (fileId === null) {
    res.status(400).json({
      error: pickLocale(locale, 'ファイルIDが不正です', 'Invalid file ID'),
    });
    return;
  }

  const fileRow = db
    .prepare(
      `
      SELECT f.id, f.filename, f.relative_path, f.ext, wf.path AS folder_path
      FROM files f
      LEFT JOIN watched_folders wf ON wf.id = f.folder_id
      WHERE f.id = ?
      `
    )
    .get(fileId) as
    | {
        id: number;
        filename: string;
        relative_path: string;
        ext: string;
        folder_path: string | null;
      }
    | undefined;

  if (!fileRow || !fileRow.folder_path) {
    res.status(404).json({
      error: pickLocale(locale, 'ファイルが見つかりません', 'File not found'),
    });
    return;
  }

  const origAbsPath = path.join(
    resolvePortableFolderPath(fileRow.folder_path),
    fileRow.relative_path
  );
  if (!fs.existsSync(origAbsPath)) {
    res.status(404).json({
      error: pickLocale(locale, 'メディアファイルがディスク上に存在しません', 'Media file missing on disk'),
    });
    return;
  }

  let stat: fs.Stats;
  try {
    stat = fs.statSync(origAbsPath);
  } catch {
    res.status(404).json({
      error: pickLocale(locale, 'メディアファイルの情報を取得できません', 'Unable to stat media file'),
    });
    return;
  }

  const downloadName = fileRow.filename || path.basename(origAbsPath);
  const lowerExt = (fileRow.ext || path.extname(downloadName)).toLowerCase();
  const contentType = MIME_MAP[lowerExt] || 'application/octet-stream';

  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Content-Disposition', buildContentDispositionAttachment(downloadName));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  pipeFileStreamSafely(origAbsPath, res);
});

// Prepare multi-file download ticket
router.post('/media/batch-download/prepare', (req, res) => {
  pruneExpiredDownloadTickets();

  const rawIds = Array.isArray(req.body?.fileIds)
    ? req.body.fileIds
    : Array.isArray(req.body?.ids)
    ? req.body.ids
    : [];

  const uniqueIds: number[] = [];
  const seen = new Set<number>();
  for (const val of rawIds) {
    const num = Number(val);
    if (Number.isInteger(num) && num > 0 && !seen.has(num)) {
      seen.add(num);
      uniqueIds.push(num);
    }
  }

  if (uniqueIds.length === 0) {
    res.status(400).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'ダウンロードするファイルが選択されていません',
        'No files selected for download'
      ),
    });
    return;
  }

  if (uniqueIds.length > BATCH_DOWNLOAD_MAX_FILES) {
    res.status(400).json({
      error: pickLocale(
        resolveRequestLocale(req),
        `一度にダウンロードできる上限（${BATCH_DOWNLOAD_MAX_FILES}件）を超えています`,
        `Selection exceeds maximum batch download limit (${BATCH_DOWNLOAD_MAX_FILES} files)`
      ),
    });
    return;
  }

  const rowMap = new Map<
    number,
    {
      id: number;
      filename: string;
      relative_path: string;
      folder_path: string | null;
    }
  >();

  for (const chunk of chunkArray(uniqueIds, SQL_IN_CHUNK_SIZE)) {
    const placeholders = chunk.map(() => '?').join(',');
    const rows = db
      .prepare(
        `
        SELECT f.id, f.filename, f.relative_path, wf.path AS folder_path
        FROM files f
        LEFT JOIN watched_folders wf ON wf.id = f.folder_id
        WHERE f.id IN (${placeholders})
        `
      )
      .all(...chunk) as Array<{
      id: number;
      filename: string;
      relative_path: string;
      folder_path: string | null;
    }>;
    for (const row of rows) {
      rowMap.set(row.id, row);
    }
  }

  const usedNames = new Set<string>();
  const entries: ZipStreamEntry[] = [];
  let singleFileId: number | null = null;
  let singleFilename = '';
  let totalBytes = 0;
  let missingCount = 0;

  for (const id of uniqueIds) {
    const row = rowMap.get(id);
    if (!row || !row.folder_path) {
      missingCount++;
      continue;
    }
    const absPath = path.join(resolvePortableFolderPath(row.folder_path), row.relative_path);
    try {
      const stat = fs.statSync(absPath);
      if (!stat.isFile()) {
        missingCount++;
        continue;
      }
      const entryName = makeUniqueZipEntryName(
        row.filename || path.basename(absPath),
        usedNames
      );
      entries.push({
        absPath,
        entryName,
        size: stat.size,
        mtime: stat.mtime,
      });
      totalBytes += stat.size;
      if (singleFileId === null) {
        singleFileId = row.id;
        singleFilename = row.filename || path.basename(absPath);
      }
    } catch {
      missingCount++;
    }
  }

  if (entries.length === 0) {
    res.status(404).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'ダウンロード可能な実ファイルが見つかりませんでした',
        'No downloadable files found on disk'
      ),
    });
    return;
  }

  if (entries.length === 1 && singleFileId !== null) {
    res.json({
      mode: 'single',
      fileId: singleFileId,
      filename: singleFilename,
      fileCount: 1,
      missingCount,
      totalBytes,
      downloadUrl: `/api/media/${singleFileId}/download`,
    });
    return;
  }

  const rawArchiveName =
    typeof req.body?.archiveName === 'string' ? req.body.archiveName.trim() : '';
  const sanitizedBase = rawArchiveName
    ? rawArchiveName.replace(/[\x00-\x1f<>:"/\\|?*]+/g, '_').replace(/\.zip$/i, '')
    : `archivolt-${formatArchiveTimestamp()}-${entries.length}files`;
  const zipFilename = `${sanitizedBase || 'archivolt-download'}.zip`;

  const ticketId = crypto.randomBytes(16).toString('hex');
  batchDownloadTickets.set(ticketId, {
    id: ticketId,
    filename: zipFilename,
    entries,
    totalBytes,
    createdAt: Date.now(),
  });

  res.json({
    mode: 'zip',
    ticket: ticketId,
    filename: zipFilename,
    fileCount: entries.length,
    missingCount,
    totalBytes,
    downloadUrl: `/api/media/batch-download/${ticketId}`,
  });
});

// Stream ZIP archive for a prepared batch-download ticket
router.get('/media/batch-download/:ticket', async (req, res) => {
  pruneExpiredDownloadTickets();

  const ticketId = String(req.params.ticket || '').trim();
  if (!/^[a-f0-9]{32}$/.test(ticketId)) {
    res.status(400).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'ダウンロードチケットが不正です',
        'Invalid download ticket'
      ),
    });
    return;
  }

  const ticket = batchDownloadTickets.get(ticketId);
  if (!ticket) {
    res.status(404).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'ダウンロードの有効期限が切れています。再度お試しください。',
        'Download link expired. Please try again.'
      ),
    });
    return;
  }

  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', buildContentDispositionAttachment(ticket.filename));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  const abortController = new AbortController();
  res.once('close', () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  try {
    await streamZipArchive(res, ticket.entries, abortController.signal);
    if (!res.writableEnded && !res.destroyed) {
      res.end();
    }
  } catch (err) {
    if (!abortController.signal.aborted) {
      console.error('[BatchDownload] ZIP streaming failed:', getErrorMessage(err));
    }
    if (!res.headersSent) {
      res.status(500).json({
        error: pickLocale(
          resolveRequestLocale(req),
          'ZIP 生成中にエラーが発生しました',
          'Failed to generate ZIP archive'
        ),
      });
    } else if (!res.writableEnded && !res.destroyed) {
      res.destroy();
    }
  }
});

export default router;
