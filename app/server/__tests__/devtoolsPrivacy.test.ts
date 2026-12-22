import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { initDatabase, db } from '../db.ts';
import { ensureDirectories } from '../paths.ts';
import {
  DEVTOOLS_PRIVACY_COOKIE,
  DEVTOOLS_PRIVACY_HEADER,
  devtoolsPrivacyMiddleware,
  sanitizeJsonForDevtoolsPrivacy,
} from '../devtoolsPrivacy.ts';

describe('Internal DevTools Privacy Mode', () => {
  let server: http.Server;
  let baseUrl = '';
  let realBinaryHits = 0;

  beforeAll(async () => {
    ensureDirectories();
    initDatabase();

    // Seed a synthetic folder & PDF row for stream type lookup
    db.prepare('INSERT OR IGNORE INTO watched_folders (id, name, path) VALUES (901, ?, ?)').run(
      'SecretFolderName',
      'E:\\SecretVault\\PrivateSub'
    );
    db.prepare(
      `INSERT OR IGNORE INTO files
       (id, folder_id, relative_path, filename, ext, media_type, file_size, file_hash, width, height, aspect_ratio)
       VALUES (901, 901, 'SecretDir/secret_doc.pdf', 'secret_doc.pdf', '.pdf', 'pdf', 1234, 'hash901', 800, 1200, 0.6667)`
    ).run();

    const app = express();
    app.use(express.json());
    app.use(devtoolsPrivacyMiddleware);

    app.get('/', (_req, res) => {
      res.send('<html>ok</html>');
    });

    app.get('/thumbnails/:hash', (_req, res) => {
      realBinaryHits++;
      res.send('REAL_THUMB_DATA');
    });

    app.get('/api/media/:id/thumbnail', (_req, res) => {
      realBinaryHits++;
      res.send('REAL_MEDIA_THUMB');
    });

    app.get('/tag-avatars/:file', (_req, res) => {
      realBinaryHits++;
      res.send('REAL_AVATAR');
    });

    app.get('/stream/:id', (_req, res) => {
      realBinaryHits++;
      res.send('REAL_STREAM');
    });

    app.get('/api/media/:id/download', (_req, res) => {
      realBinaryHits++;
      res.send('REAL_DOWNLOAD');
    });

    app.get('/api/media/query', (_req, res) => {
      res.json({
        items: [
          {
            id: 901,
            folder_id: 901,
            folder_name: 'PrivatePhotos',
            filename: 'JohnDoe_Passport.jpg',
            original_name: 'IMG_JohnDoe.jpg',
            relative_path: '2026/Family/JohnDoe_Passport.jpg',
            ext: '.jpg',
            media_type: 'image',
            width: 1200,
            height: 800,
            aspect_ratio: 1.5,
            notes: 'Confidential personal notes',
            author: 'RealAuthorName',
            tags: [{ id: 12, name: 'FamilyPrivateTag', color: '#ff00ff', parent_id: null }],
          },
        ],
        totalCount: 1,
      });
    });

    app.get('/api/tags', (_req, res) => {
      res.json([
        { id: 12, name: 'FamilyPrivateTag', color: '#ff00ff', parent_id: null, count: 42 },
      ]);
    });

    app.get('/api/smart-lists', (_req, res) => {
      res.json([
        {
          id: 5,
          name: 'SecretSmartList',
          rules: JSON.stringify([{ field: 'tag', op: 'eq', value: 'SecretTag' }]),
        },
      ]);
    });

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('passes through unmodified for normal requests without privacy opt-in', async () => {
    const prevHits = realBinaryHits;
    const res = await fetch(`${baseUrl}/api/media/query`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-archivolt-privacy-mode')).toBeNull();
    const json = (await res.json()) as { items: Array<Record<string, unknown>> };
    expect(json.items[0].filename).toBe('JohnDoe_Passport.jpg');
    expect(json.items[0].notes).toBe('Confidential personal notes');

    const thumbRes = await fetch(`${baseUrl}/thumbnails/abc.webp`);
    expect(await thumbRes.text()).toBe('REAL_THUMB_DATA');
    expect(realBinaryHits).toBe(prevHits + 1);
  });

  it('activates session cookie on localhost via ?__dt_privacy=1 and clears via ?__dt_privacy=0', async () => {
    const enableRes = await fetch(`${baseUrl}/?__dt_privacy=1`, { redirect: 'manual' });
    expect(enableRes.status).toBe(302);
    const setCookie = enableRes.headers.get('set-cookie') || '';
    expect(setCookie).toContain(`${DEVTOOLS_PRIVACY_COOKIE}=1`);
    expect(setCookie).toContain('HttpOnly');

    const disableRes = await fetch(`${baseUrl}/?__dt_privacy=0`, { redirect: 'manual' });
    expect(disableRes.status).toBe(302);
    const clearCookie = disableRes.headers.get('set-cookie') || '';
    expect(clearCookie).toContain('Max-Age=0');
  });

  it('does NOT activate privacy mode if Host header is non-localhost or proxied (LAN/Tailscale)', async () => {
    const addr = server.address() as AddressInfo;
    const rawResult = await new Promise<{ status: number; header: string | undefined; body: string }>(
      (resolve, reject) => {
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port: addr.port,
            path: '/api/media/query',
            method: 'GET',
            headers: {
              Host: '192.168.2.100:3000',
              Cookie: `${DEVTOOLS_PRIVACY_COOKIE}=1`,
              [DEVTOOLS_PRIVACY_HEADER]: '1',
            },
          },
          (res) => {
            let body = '';
            res.on('data', (chunk) => {
              body += String(chunk);
            });
            res.on('end', () => {
              resolve({
                status: res.statusCode || 0,
                header: res.headers['x-archivolt-privacy-mode'] as string | undefined,
                body,
              });
            });
          }
        );
        req.on('error', reject);
        req.end();
      }
    );
    expect(rawResult.status).toBe(200);
    expect(rawResult.header).toBeUndefined();
    const parsed = JSON.parse(rawResult.body) as { items: Array<Record<string, unknown>> };
    expect(parsed.items[0].filename).toBe('JohnDoe_Passport.jpg');

    const proxiedRes = await fetch(`${baseUrl}/api/media/query`, {
      headers: {
        'X-Forwarded-For': '100.64.0.5',
        Cookie: `${DEVTOOLS_PRIVACY_COOKIE}=1`,
        [DEVTOOLS_PRIVACY_HEADER]: '1',
      },
    });
    expect(proxiedRes.headers.get('x-archivolt-privacy-mode')).toBeNull();
  });

  it('masks sensitive JSON fields while preserving layout metadata & hierarchy when active', async () => {
    const headers = { Cookie: `${DEVTOOLS_PRIVACY_COOKIE}=1` };

    const mediaRes = await fetch(`${baseUrl}/api/media/query`, { headers });
    expect(mediaRes.headers.get('x-archivolt-privacy-mode')).toBe('1');
    expect(mediaRes.headers.get('cache-control')).toContain('no-store');
    const mediaJson = (await mediaRes.json()) as {
      items: Array<Record<string, unknown> & { tags: Array<Record<string, unknown>> }>;
      totalCount: number;
    };
    const item = mediaJson.items[0];
    expect(mediaJson.totalCount).toBe(1);
    expect(item.id).toBe(901);
    expect(item.width).toBe(1200);
    expect(item.height).toBe(800);
    expect(item.aspect_ratio).toBe(1.5);
    expect(item.filename).toBe('Media_901.jpg');
    expect(item.original_name).toBe('Media_901.jpg');
    expect(item.relative_path).not.toContain('JohnDoe');
    expect(item.folder_name).toBe('Folder_901');
    expect(item.notes).toBe('[Masked Note]');
    expect(item.author).toBe('Author_901');
    expect(item.tags[0].id).toBe(12);
    expect(item.tags[0].color).toBe('#ff00ff');
    expect(item.tags[0].name).toBe('Tag_12');

    const tagsRes = await fetch(`${baseUrl}/api/tags`, { headers });
    const tagsJson = (await tagsRes.json()) as Array<Record<string, unknown>>;
    expect(tagsJson[0].name).toBe('Tag_12');
    expect(tagsJson[0].count).toBe(42);

    const slRes = await fetch(`${baseUrl}/api/smart-lists`, { headers });
    const slJson = (await slRes.json()) as Array<{ id: number; name: string; rules: string }>;
    expect(slJson[0].name).toBe('SmartList_5');
    expect(slJson[0].rules).not.toContain('SecretTag');
  });

  it('intercepts thumbnails, avatars, PDF stream, and blocks downloads without hitting disk', async () => {
    const prevHits = realBinaryHits;
    const headers = { [DEVTOOLS_PRIVACY_HEADER]: '1' };

    const thumbRes = await fetch(`${baseUrl}/thumbnails/secret_hash.webp`, { headers });
    expect(thumbRes.status).toBe(200);
    expect(thumbRes.headers.get('content-type')).toContain('image/svg+xml');
    expect(thumbRes.headers.get('cache-control')).toContain('no-store');
    const thumbSvg = await thumbRes.text();
    expect(thumbSvg).toContain('<svg');
    expect(thumbSvg).not.toContain('REAL_THUMB_DATA');

    const idThumbRes = await fetch(`${baseUrl}/api/media/901/thumbnail`, { headers });
    expect(idThumbRes.status).toBe(200);
    expect(idThumbRes.headers.get('content-type')).toContain('image/svg+xml');
    const idThumbSvg = await idThumbRes.text();
    expect(idThumbSvg).toContain('width="800" height="1200"');

    const avatarRes = await fetch(`${baseUrl}/tag-avatars/secret.png`, { headers });
    expect(avatarRes.status).toBe(200);
    expect(avatarRes.headers.get('content-type')).toContain('image/svg+xml');

    const pdfStreamRes = await fetch(`${baseUrl}/stream/901`, { headers });
    expect(pdfStreamRes.status).toBe(200);
    expect(pdfStreamRes.headers.get('content-type')).toContain('application/pdf');
    const pdfText = await pdfStreamRes.text();
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);

    const dlRes = await fetch(`${baseUrl}/api/media/901/download`, { headers });
    expect(dlRes.status).toBe(403);

    expect(realBinaryHits).toBe(prevHits);
  });

  it('sanitizes folders, backups, and book-meta suggestions cleanly', () => {
    const foldersOut = sanitizeJsonForDevtoolsPrivacy(
      [{ id: 3, name: 'RealPrivateFolder', path: 'E:\\SampleLibrary\\Private' }],
      '/api/folders'
    ) as Array<{ name: string; path: string }>;
    expect(foldersOut[0].name).toBe('Folder_3');
    expect(foldersOut[0].path).toBe('Masked:\\Folder_3');

    const backupsOut = sanitizeJsonForDevtoolsPrivacy(
      { backups: [{ filename: 'library-20261207.sqlite', size: 100 }] },
      '/api/backups'
    ) as { backups: Array<{ filename: string }> };
    expect(backupsOut.backups[0].filename).toBe('backup_masked_1.sqlite');

    const suggOut = sanitizeJsonForDevtoolsPrivacy(
      { authors: ['SecretAuthor'], sourceWorks: ['SecretWork'], seriesNames: ['SecretSeries'] },
      '/api/media/book-meta-suggestions'
    ) as { authors: string[]; sourceWorks: string[]; seriesNames: string[] };
    expect(suggOut.authors).toEqual(['Author_1']);
    expect(suggOut.sourceWorks).toEqual(['Work_1']);
    expect(suggOut.seriesNames).toEqual(['Series_1']);
  });
});
