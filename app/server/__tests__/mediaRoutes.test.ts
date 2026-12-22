import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import sharp from 'sharp';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { initDatabase } from '../db.ts';
import mediaRouter, { handleStreamMedia } from '../routes/media.ts';

describe('mediaRouter split integration characterization', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    initDatabase();
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', mediaRouter);
    app.get('/stream/:id', handleStreamMedia);

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = (server.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('handles upload with lastModified, query, stack creation, single download, and batch ZIP download', async () => {
    const img1 = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 200, g: 50, b: 50 } },
    })
      .png()
      .toBuffer();
    const img2 = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 50, g: 200, b: 80 } },
    })
      .png()
      .toBuffer();

    const tsOlder = Date.UTC(2022, 3, 1, 12, 0, 0);
    const tsNewer = Date.UTC(2024, 8, 20, 15, 30, 0);

    // Upload 1 (newer) first, then Upload 2 (older) second to verify date sorting works regardless of upload order
    const fd1 = new FormData();
    fd1.append('files', new Blob([new Uint8Array(img1)], { type: 'image/png' }), 'newer.png');
    fd1.append('lastModified', String(tsNewer));
    const up1 = await fetch(`${baseUrl}/api/upload`, { method: 'POST', body: fd1 });
    expect(up1.status).toBe(200);
    const up1Json = (await up1.json()) as { file: { id: number; taken_at: string } };
    expect(up1Json.file.taken_at).toBe('2024-09-20T15:30:00.000Z');

    const fd2 = new FormData();
    fd2.append('files', new Blob([new Uint8Array(img2)], { type: 'image/png' }), 'older.png');
    fd2.append('lastModified', String(tsOlder));
    const up2 = await fetch(`${baseUrl}/api/upload`, { method: 'POST', body: fd2 });
    expect(up2.status).toBe(200);
    const up2Json = (await up2.json()) as { file: { id: number; taken_at: string } };
    expect(up2Json.file.taken_at).toBe('2022-04-01T12:00:00.000Z');

    // Query sorted by taken_at desc -> newer.png must come first even though older.png was uploaded later
    const qRes = await fetch(`${baseUrl}/api/media/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sortBy: 'taken_at', sortOrder: 'desc' }),
    });
    expect(qRes.status).toBe(200);
    const qData = (await qRes.json()) as { items: Array<{ id: number; filename: string }> };
    expect(qData.items.map((i) => i.id)).toEqual([up1Json.file.id, up2Json.file.id]);

    // Stack creation & dissolve via stacksRouter
    const stRes = await fetch(`${baseUrl}/api/stacks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [up1Json.file.id, up2Json.file.id] }),
    });
    expect(stRes.status).toBe(200);
    const stData = (await stRes.json()) as { stackId: number };
    expect(stData.stackId).toBeGreaterThan(0);

    const delStack = await fetch(`${baseUrl}/api/stacks/${stData.stackId}`, { method: 'DELETE' });
    expect(delStack.status).toBe(200);

    // Single file download via transferRouter
    const dlRes = await fetch(`${baseUrl}/api/media/${up1Json.file.id}/download`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get('content-disposition')).toContain('attachment');
    const dlBuf = Buffer.from(await dlRes.arrayBuffer());
    expect(dlBuf.equals(img1)).toBe(true);

    // HTTP Range stream via handleStreamMedia
    const rangeRes = await fetch(`${baseUrl}/stream/${up1Json.file.id}`, {
      headers: { Range: 'bytes=0-15' },
    });
    expect(rangeRes.status).toBe(206);
    expect((await rangeRes.arrayBuffer()).byteLength).toBe(16);

    // Batch ZIP download via transferRouter
    const prepRes = await fetch(`${baseUrl}/api/media/batch-download/prepare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [up1Json.file.id, up2Json.file.id] }),
    });
    expect(prepRes.status).toBe(200);
    const prepData = (await prepRes.json()) as { mode: string; downloadUrl: string; fileCount: number };
    expect(prepData.mode).toBe('zip');
    expect(prepData.fileCount).toBe(2);

    const zipRes = await fetch(`${baseUrl}${prepData.downloadUrl}`);
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get('content-type')).toContain('application/zip');
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    expect(zipBuf.readUInt32LE(0)).toBe(0x04034b50); // PK\x03\x04
    expect(zipBuf.readUInt32LE(zipBuf.length - 22)).toBe(0x06054b50); // EOCD

    // Reorder allows PATCH /api/media/reorder only (not POST or GET)
    const reorderPatchRes = await fetch(`${baseUrl}/api/media/reorder`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ movedIds: [up2Json.file.id], prevOrder: 0, nextOrder: 2000 }),
    });
    expect(reorderPatchRes.status).toBe(200);

    const reorderPostRes = await fetch(`${baseUrl}/api/media/reorder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ movedIds: [up2Json.file.id] }),
    });
    expect(reorderPostRes.status).toBe(404);

    const reorderGetRes = await fetch(`${baseUrl}/api/media/reorder`);
    expect(reorderGetRes.status).toBe(404);

    // Removed legacy /api/files/* aliases must return 404
    const legacyQueryRes = await fetch(`${baseUrl}/api/files/query`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(legacyQueryRes.status).toBe(404);

    const legacyThumbRes = await fetch(`${baseUrl}/api/files/${up1Json.file.id}/thumbnail`);
    expect(legacyThumbRes.status).toBe(404);

    const legacyReorderRes = await fetch(`${baseUrl}/api/files/reorder`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ movedIds: [up2Json.file.id] }),
    });
    expect(legacyReorderRes.status).toBe(404);
  });
});
