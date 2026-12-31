import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type express from 'express';
import { db } from './db.ts';
import { PREVIEWS_DIR } from './paths.ts';
import { isDirectLocalhostRequest, pipeFileStreamSafely } from './routes/utils.ts';

const execFileAsync = promisify(execFile);

export const DEVTOOLS_PRIVACY_COOKIE = 'archivolt_dt_privacy';
export const DEVTOOLS_PRIVACY_HEADER = 'x-archivolt-devtools-privacy';
export const DEVTOOLS_PRIVACY_QUERY = '__dt_privacy';

// 最小構成の有効な 1ページ空白 PDF (pdfjs-dist でエラーなく読み込み可能)
const BLANK_PDF_BUFFER = Buffer.from(
  '%PDF-1.4\n' +
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n' +
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>\nendobj\n' +
    'xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000115 00000 n \n' +
    'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n190\n%%EOF\n',
  'ascii'
);

let blankVideoPromise: Promise<string | null> | null = null;

/**
 * DevTools 検証用の 1秒黒画面 MP4 を 1度だけ生成してキャッシュする (ffmpeg 不在環境では null)
 */
async function ensureBlankVideoFile(): Promise<string | null> {
  const outPath = path.join(PREVIEWS_DIR, 'devtools_blank_v1.mp4');
  try {
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) {
      return outPath;
    }
  } catch {}

  if (blankVideoPromise) return blankVideoPromise;

  blankVideoPromise = (async () => {
    const tmpPath = path.join(
      PREVIEWS_DIR,
      `devtools_blank_tmp_${process.pid}_${Date.now()}.mp4`
    );
    try {
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-f',
          'lavfi',
          '-i',
          'color=c=0x18181b:s=320x180:d=1',
          '-f',
          'lavfi',
          '-i',
          'anullsrc=r=44100:cl=stereo',
          '-t',
          '1',
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-movflags',
          '+faststart',
          tmpPath,
        ],
        { timeout: 15000, windowsHide: true }
      );
      if (fs.existsSync(tmpPath) && fs.statSync(tmpPath).size > 0) {
        fs.renameSync(tmpPath, outPath);
        return outPath;
      }
    } catch {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {}
    }
    return null;
  })().finally(() => {
    blankVideoPromise = null;
  });

  return blankVideoPromise;
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (key) result[key] = val;
  }
  return result;
}

/**
 * ローカルPC (localhost / 127.0.0.1 / ::1) からのリクエストのみ許可する
 */
export function isLocalDevtoolsRequest(req: express.Request): boolean {
  // リバースプロキシ（Tailscale Serve 等）経由のアクセスは除外し、直接のローカルアクセスのみ許可
  if (!isDirectLocalhostRequest(req)) {
    return false;
  }

  const host = String(req.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

/**
 * DevTools プライバシー保護モードが有効か判定する
 */
export function isDevtoolsPrivacyActive(req: express.Request): boolean {
  if (!isLocalDevtoolsRequest(req)) return false;

  const qVal = req.query?.[DEVTOOLS_PRIVACY_QUERY];
  if (qVal === '0') return false;
  if (qVal === '1') return true;

  const headerVal = String(req.headers[DEVTOOLS_PRIVACY_HEADER] || '').trim();
  if (headerVal === '1') return true;
  if (headerVal === '0') return false;

  const cookies = parseCookies(req.headers.cookie);
  return cookies[DEVTOOLS_PRIVACY_COOKIE] === '1';
}

function buildMaskedSvgPlaceholder(
  seed: string,
  label: string,
  width = 480,
  height = 360
): string {
  const w = Math.max(120, Math.min(1280, Math.round(width) || 480));
  const h = Math.max(90, Math.min(1280, Math.round(height) || 360));
  const digest = crypto.createHash('md5').update(seed).digest();
  const hue = (digest[0] * 360) / 256;
  const accent = `hsl(${Math.round(hue)}, 45%, 52%)`;
  const bgSub = `hsl(${Math.round(hue)}, 18%, 16%)`;
  const safeLabel = label.replace(/[<>&"']/g, '');

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
    `<rect width="${w}" height="${h}" fill="#18181b"/>`,
    `<rect x="6" y="6" width="${w - 12}" height="${h - 12}" rx="10" fill="${bgSub}" stroke="${accent}" stroke-opacity="0.45" stroke-width="2"/>`,
    `<circle cx="${Math.round(w * 0.5)}" cy="${Math.round(h * 0.44)}" r="${Math.round(Math.min(w, h) * 0.1)}" fill="${accent}" fill-opacity="0.22" stroke="${accent}" stroke-width="2"/>`,
    `<text x="50%" y="${Math.round(h * 0.68)}" text-anchor="middle" fill="#a1a1aa" font-family="system-ui, sans-serif" font-size="${Math.max(12, Math.round(Math.min(w, h) * 0.055))}" font-weight="600">${safeLabel}</text>`,
    `</svg>`,
  ].join('');
}

function sendMaskedBufferWithRange(
  req: express.Request,
  res: express.Response,
  buf: Buffer,
  contentType: string
): void {
  const total = buf.length;
  res.setHeader('Cache-Control', 'no-store, private');
  res.setHeader('Pragma', 'no-cache');

  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, '').split('-');
    const start = Number.parseInt(parts[0], 10) || 0;
    const end = parts[1] ? Number.parseInt(parts[1], 10) : total - 1;
    if (start >= total || end >= total || start > end) {
      res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
      return;
    }
    const slice = buf.subarray(start, end + 1);
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': slice.length,
      'Content-Type': contentType,
      'Cache-Control': 'no-store, private',
    });
    res.end(slice);
    return;
  }

  res.writeHead(200, {
    'Content-Length': total,
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store, private',
  });
  res.end(buf);
}

function lookupFileDisplayMeta(fileId: number): {
  media_type: 'image' | 'video' | 'pdf';
  width: number;
  height: number;
} | null {
  if (!Number.isInteger(fileId) || fileId <= 0) return null;
  try {
    const row = db
      .prepare('SELECT media_type, width, height FROM files WHERE id = ?')
      .get(fileId) as
      | { media_type?: string; width?: number; height?: number }
      | undefined;
    if (!row) return null;
    const media_type =
      row.media_type === 'video' ? 'video' : row.media_type === 'pdf' ? 'pdf' : 'image';
    return {
      media_type,
      width: Number(row.width) > 0 ? Number(row.width) : 480,
      height: Number(row.height) > 0 ? Number(row.height) : 360,
    };
  } catch {
    return null;
  }
}

function sanitizeSmartListRulesJson(raw: unknown): unknown {
  if (typeof raw !== 'string' || !raw.trim()) return raw;
  try {
    const parsed = JSON.parse(raw);
    const maskRules = (node: unknown, idx = 0): unknown => {
      if (Array.isArray(node)) return node.map((item, i) => maskRules(item, i));
      if (node && typeof node === 'object') {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
          if (
            (k === 'value' || k === 'text' || k === 'keyword' || k === 'tagName' || k === 'label') &&
            typeof v === 'string' &&
            v.trim().length > 0
          ) {
            out[k] = `Masked_${idx + 1}`;
          } else {
            out[k] = maskRules(v, idx);
          }
        }
        return out;
      }
      return node;
    };
    return JSON.stringify(maskRules(parsed));
  } catch {
    return raw;
  }
}

/**
 * API の JSON レスポンスから個人情報・ファイル名・パス・タグ名等を再帰的にマスクする
 * ID・件数・アスペクト比・タグ階層構造・状態数値はそのまま保持する
 */
export function sanitizeJsonForDevtoolsPrivacy(
  payload: unknown,
  reqPath: string
): unknown {
  const pathLower = reqPath.toLowerCase();

  const walk = (node: unknown, parentKey = '', arrayIndex = 0): unknown => {
    if (node === null || node === undefined) return node;
    if (Array.isArray(node)) {
      if (parentKey === 'authors') {
        return node.map((_, i) => `Author_${i + 1}`);
      }
      if (parentKey === 'sourceWorks') {
        return node.map((_, i) => `Work_${i + 1}`);
      }
      if (parentKey === 'seriesNames') {
        return node.map((_, i) => `Series_${i + 1}`);
      }
      if (parentKey === 'sampleFiles') {
        return node.map((_, i) => `masked_orphan_${i + 1}.webp`);
      }
      if (parentKey === 'aliases') {
        return node.map((_, i) => `Alias_${i + 1}`);
      }
      return node.map((item, i) => walk(item, parentKey, i));
    }
    if (typeof node !== 'object') return node;

    const record = node as Record<string, unknown>;
    const idSuffix =
      record.id !== undefined && record.id !== null ? String(record.id) : String(arrayIndex + 1);
    const tagIdSuffix =
      record.tag_id !== undefined && record.tag_id !== null
        ? String(record.tag_id)
        : record.tagId !== undefined && record.tagId !== null
          ? String(record.tagId)
          : idSuffix;
    const extStr = typeof record.ext === 'string' ? record.ext : '';

    const isFileLike =
      typeof record.relative_path === 'string' ||
      typeof record.filename === 'string' ||
      typeof record.file_hash === 'string' ||
      typeof record.media_type === 'string';
    const isWdTagLike = parentKey === 'wdTags';
    const isTagLike =
      !isWdTagLike &&
      (parentKey === 'tags' ||
        parentKey === 'suggestedTags' ||
        parentKey === 'conflictingTags' ||
        parentKey === 'negativeTags' ||
        parentKey === 'matchedTags' ||
        parentKey === 'suggestions' ||
        parentKey === 'tagA' ||
        parentKey === 'tagB' ||
        pathLower.includes('/tags') ||
        pathLower.includes('/tag-presets') ||
        (parentKey === 'items' && pathLower.includes('/suggest-tags')) ||
        ('parent_id' in record && 'color' in record) ||
        ('tagId' in record && ('name' in record || 'parentPath' in record)) ||
        ('parentPath' in record && 'name' in record));
    const isFolderLike =
      parentKey === 'folders' ||
      pathLower.startsWith('/api/folders') ||
      ('mount' in record && 'probePath' in record);
    const isSmartListLike =
      parentKey === 'smartLists' ||
      parentKey === 'lists' ||
      pathLower.startsWith('/api/smart-lists') ||
      'rules' in record ||
      'query_json' in record;
    const isBackupLike =
      parentKey === 'backups' ||
      pathLower.startsWith('/api/backups') ||
      pathLower.startsWith('/api/backup');
    const isSessionLike =
      parentKey === 'sessions' || pathLower.startsWith('/api/auth/sessions');

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(record)) {
      if (v === null || v === undefined) {
        out[k] = v;
        continue;
      }

      if (
        (k === 'filename' || k === 'original_name' || k === 'originalName') &&
        typeof v === 'string'
      ) {
        if (isBackupLike) {
          out[k] = `backup_masked_${arrayIndex + 1}.sqlite`;
        } else {
          out[k] = `Media_${idSuffix}${extStr}`;
        }
        continue;
      }

      if (k === 'backupPath' && typeof v === 'string') {
        out[k] = `MaskedPath\\backup_masked_${arrayIndex + 1}.sqlite`;
        continue;
      }

      if (k === 'absPath' && typeof v === 'string') {
        out[k] = isFolderLike ? `Masked:\\Folder_${idSuffix}` : `MaskedPath\\Item_${idSuffix}${extStr}`;
        continue;
      }

      if (
        (k === 'relative_path' ||
          k === 'relativePath' ||
          k === 'original_path_before_trash' ||
          k === 'fullPath' ||
          k === 'folder_path' ||
          k === 'folderPath' ||
          k === 'expectedPath' ||
          k === 'oldPath' ||
          k === 'newPath' ||
          k === 'sourcePath' ||
          k === 'destPath' ||
          k === 'filePath' ||
          k === 'thumbPath' ||
          k === 'rootDir' ||
          k === 'currentFile' ||
          k === 'currentFolder' ||
          k === 'probePath') &&
        typeof v === 'string'
      ) {
        out[k] = `MaskedPath\\Item_${idSuffix}${extStr}`;
        continue;
      }

      if (k === 'path' && typeof v === 'string' && !pathLower.startsWith('/api/auth')) {
        out[k] = isFolderLike ? `Masked:\\Folder_${idSuffix}` : `MaskedPath\\Item_${idSuffix}`;
        continue;
      }

      if ((k === 'folder_name' || k === 'folderName') && typeof v === 'string') {
        const fid =
          record.folder_id !== undefined && record.folder_id !== null
            ? String(record.folder_id)
            : idSuffix;
        out[k] = `Folder_${fid}`;
        continue;
      }

      if ((k === 'notes' || k === 'memo') && typeof v === 'string') {
        out[k] = v.length > 0 ? '[Masked Note]' : '';
        continue;
      }

      if (k === 'description' && typeof v === 'string') {
        out[k] = v.length > 0 ? '[Masked Description]' : '';
        continue;
      }

      if (k === 'aliases' && typeof v === 'string') {
        out[k] = v.length > 0 ? '[Masked Aliases]' : '';
        continue;
      }

      if ((k === 'parentPath' || k === 'breadcrumbPath') && typeof v === 'string') {
        out[k] = v.trim().length > 0 ? `Category_${tagIdSuffix}` : '';
        continue;
      }

      if (k === 'exclusiveRootName' && typeof v === 'string') {
        const rootId =
          record.exclusiveRootId !== undefined && record.exclusiveRootId !== null
            ? String(record.exclusiveRootId)
            : idSuffix;
        out[k] = v.length > 0 ? `ExclusiveRoot_${rootId}` : '';
        continue;
      }

      if (k === 'parentTagName' && typeof v === 'string') {
        const pid =
          record.parentTagId !== undefined && record.parentTagId !== null
            ? String(record.parentTagId)
            : idSuffix;
        out[k] = v.length > 0 ? `ParentTag_${pid}` : '';
        continue;
      }

      if (k === 'targetTagName' && typeof v === 'string') {
        const tid =
          record.targetTagId !== undefined && record.targetTagId !== null
            ? String(record.targetTagId)
            : idSuffix;
        out[k] = v.length > 0 ? `Tag_${tid}` : '';
        continue;
      }

      if ((k === 'wdTagName' || k === 'wd_tag_name') && typeof v === 'string') {
        out[k] = `WdTag_${arrayIndex + 1}`;
        continue;
      }

      if (k === 'author' && typeof v === 'string' && v.length > 0) {
        out[k] = `Author_${idSuffix}`;
        continue;
      }
      if ((k === 'source_work' || k === 'sourceWork') && typeof v === 'string' && v.length > 0) {
        out[k] = `Work_${idSuffix}`;
        continue;
      }
      if ((k === 'series_name' || k === 'seriesName') && typeof v === 'string' && v.length > 0) {
        out[k] = `Series_${idSuffix}`;
        continue;
      }
      if (k === 'searchText' && typeof v === 'string' && v.length > 0) {
        out[k] = '[Masked Query]';
        continue;
      }

      if ((k === 'tag_name' || k === 'tagName') && typeof v === 'string') {
        out[k] = `Tag_${tagIdSuffix}`;
        continue;
      }

      if (k === 'name' && typeof v === 'string') {
        if (isWdTagLike) {
          out[k] = `WdTag_${arrayIndex + 1}`;
          continue;
        }
        if (isTagLike) {
          out[k] = `Tag_${tagIdSuffix}`;
          continue;
        }
        if (isFolderLike) {
          out[k] = `Folder_${idSuffix}`;
          continue;
        }
        if (isSmartListLike) {
          out[k] = `SmartList_${idSuffix}`;
          continue;
        }
        if (pathLower.includes('/stacks')) {
          out[k] = `Stack_${idSuffix}`;
          continue;
        }
        if (isFileLike) {
          out[k] = `Media_${idSuffix}${extStr}`;
          continue;
        }
      }

      if (k === 'title' && typeof v === 'string' && (pathLower.includes('/stacks') || 'stack_id' in record)) {
        out[k] = `Stack_${idSuffix}`;
        continue;
      }

      if ((k === 'rules' || k === 'query_json') && isSmartListLike) {
        out[k] = sanitizeSmartListRulesJson(v);
        continue;
      }

      if (isSessionLike && (k === 'deviceName' || k === 'userAgent' || k === 'ip') && typeof v === 'string') {
        out[k] = k === 'ip' ? '127.0.0.1' : `Masked Device #${arrayIndex + 1}`;
        continue;
      }

      out[k] = walk(v, k, arrayIndex);
    }
    return out;
  };

  return walk(payload);
}

/**
 * DevTools プライバシー保護ミドルウェア
 * localhost 上で明示的に有効化されたセッションのみ、実メディア配信をダミー化し JSON 内の個人情報を匿名化する
 */
export function devtoolsPrivacyMiddleware(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): void {
  const isLocal = isLocalDevtoolsRequest(req);

  // URL クエリ (?__dt_privacy=1 / 0) によるセッション Cookie のオン・オフ（localhost 限定・UI非表示）
  if (isLocal && req.method === 'GET') {
    const qVal = req.query?.[DEVTOOLS_PRIVACY_QUERY];
    if (qVal === '1') {
      res.setHeader(
        'Set-Cookie',
        `${DEVTOOLS_PRIVACY_COOKIE}=1; Path=/; HttpOnly; SameSite=Lax`
      );
      if (req.path === '/') {
        res.redirect(302, '/');
        return;
      }
    } else if (qVal === '0') {
      res.setHeader(
        'Set-Cookie',
        `${DEVTOOLS_PRIVACY_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`
      );
      if (req.path === '/') {
        res.redirect(302, '/');
        return;
      }
    }
  }

  if (!isDevtoolsPrivacyActive(req)) {
    next();
    return;
  }

  res.setHeader('X-Archivolt-Privacy-Mode', '1');
  const p = req.path;

  // 1. ダウンロード系エンドポイントは実ファイル流出防止のためブロック
  if (p.includes('/download') || p.includes('/batch-download')) {
    res.setHeader('Cache-Control', 'no-store, private');
    res.status(403).json({ error: 'Blocked in DevTools privacy mode' });
    return;
  }

  // 2. ストリーミング (/stream/:id, /api/media/:id/stream)
  const streamMatch = p.match(/^\/(?:api\/media\/)?(\d+)\/stream$|^\/stream\/(\d+)$/);
  if (req.method === 'GET' && streamMatch) {
    const fileId = Number(streamMatch[1] || streamMatch[2]);
    const meta = lookupFileDisplayMeta(fileId);
    const mediaType = meta?.media_type || 'image';

    if (mediaType === 'pdf') {
      sendMaskedBufferWithRange(req, res, BLANK_PDF_BUFFER, 'application/pdf');
      return;
    }

    if (mediaType === 'video') {
      void ensureBlankVideoFile().then((blankMp4) => {
        if (blankMp4 && fs.existsSync(blankMp4)) {
          const stat = fs.statSync(blankMp4);
          const fileSize = stat.size;
          const range = req.headers.range;
          res.setHeader('Cache-Control', 'no-store, private');
          if (range) {
            const parts = range.replace(/bytes=/, '').split('-');
            const start = Number.parseInt(parts[0], 10) || 0;
            const end = parts[1] ? Number.parseInt(parts[1], 10) : fileSize - 1;
            if (start >= fileSize || end >= fileSize || start > end) {
              res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
              return;
            }
            res.writeHead(206, {
              'Content-Range': `bytes ${start}-${end}/${fileSize}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': end - start + 1,
              'Content-Type': 'video/mp4',
              'Cache-Control': 'no-store, private',
            });
            pipeFileStreamSafely(blankMp4, res, { start, end });
          } else {
            res.writeHead(200, {
              'Content-Length': fileSize,
              'Content-Type': 'video/mp4',
              'Accept-Ranges': 'bytes',
              'Cache-Control': 'no-store, private',
            });
            pipeFileStreamSafely(blankMp4, res);
          }
          return;
        }
        const svg = buildMaskedSvgPlaceholder(`vid-${fileId}`, `VIDEO #${fileId}`, meta?.width, meta?.height);
        res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, private');
        res.send(svg);
      });
      return;
    }

    const svg = buildMaskedSvgPlaceholder(`img-${fileId}`, `MEDIA #${fileId}`, meta?.width, meta?.height);
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, private');
    res.send(svg);
    return;
  }

  // 3. サムネイル・プレビュー・タグアバター等の静的/動的バイナリ配信をすべてダミーSVG化
  const idMediaThumbMatch = p.match(/^\/api\/media\/(\d+)\/(thumbnail|preview|animated-preview)$/);
  if (
    req.method === 'GET' &&
    (p.startsWith('/thumbnails') ||
      p.startsWith('/api/thumbnails') ||
      p.startsWith('/previews') ||
      p.startsWith('/tag-avatars') ||
      idMediaThumbMatch)
  ) {
    let svg: string;
    if (idMediaThumbMatch) {
      const fileId = Number(idMediaThumbMatch[1]);
      const kind = idMediaThumbMatch[2].toUpperCase();
      const meta = lookupFileDisplayMeta(fileId);
      const typeTag = meta ? meta.media_type.toUpperCase() : 'MEDIA';
      svg = buildMaskedSvgPlaceholder(
        `${kind}-${fileId}`,
        `${typeTag} #${fileId}`,
        meta?.width,
        meta?.height
      );
    } else if (p.startsWith('/tag-avatars')) {
      svg = buildMaskedSvgPlaceholder(p, 'TAG');
    } else {
      svg = buildMaskedSvgPlaceholder(p, 'MASKED');
    }

    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, private');
    res.setHeader('Pragma', 'no-cache');
    res.send(svg);
    return;
  }

  // 4. API JSON レスポンスを匿名化
  if (p.startsWith('/api')) {
    res.setHeader('Cache-Control', 'no-store, private');
    const originalJson = res.json.bind(res);
    res.json = function (body?: unknown): express.Response {
      const sanitized = sanitizeJsonForDevtoolsPrivacy(body, p);
      return originalJson(sanitized);
    };
  }

  next();
}
