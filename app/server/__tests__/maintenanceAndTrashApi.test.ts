import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import sharp from 'sharp';
import { db, initDatabase, cleanupGhostRecords, countFiles } from '../db.ts';
import { ensureDirectories, INBOX_DIR } from '../paths.ts';
import {
  ingestSingleFile,
  runStorageHealthCheck,
  relinkMissingFiles,
} from '../scanner.ts';
import mediaRouter from '../routes/media.ts';

describe('Soft-Delete Trash, Storage Health Relink & Offline Root Protection', () => {
  let server: http.Server;
  let baseUrl = '';
  let folderId = 0;

  beforeAll(async () => {
    ensureDirectories();
    initDatabase();

    folderId = Number(
      db
        .prepare(
          'INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 1, 1)'
        )
        .run('TestVault', INBOX_DIR).lastInsertRowid
    );

    const app = express();
    app.use(express.json());
    app.use('/api', mediaRouter);

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('soft-deletes to trash and restores via /api/media/batch-trash without losing file on disk', async () => {
    const imgPath = path.join(INBOX_DIR, 'trash_cycle.png');
    const buf = await sharp({
      create: { width: 48, height: 48, channels: 3, background: { r: 220, g: 50, b: 90 } },
    })
      .png()
      .toBuffer();
    fs.writeFileSync(imgPath, buf);

    const recId = await ingestSingleFile(folderId, INBOX_DIR, imgPath);
    expect(recId).not.toBeNull();
    const fileId = recId!;

    // Move to Trash
    const trashRes = await fetch(`${baseUrl}/api/media/batch-trash`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [fileId], restore: false }),
    });
    expect(trashRes.status).toBe(200);
    expect(countFiles({ isDeleted: true })).toBe(1);
    expect(countFiles({ isDeleted: false })).toBe(0);

    // Restore from Trash
    const restoreRes = await fetch(`${baseUrl}/api/media/batch-trash`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [fileId], restore: true }),
    });
    expect(restoreRes.status).toBe(200);
    expect(countFiles({ isDeleted: true })).toBe(0);
    expect(countFiles({ isDeleted: false })).toBe(1);
    expect(fs.existsSync(imgPath)).toBe(true);
  });

  it('detects moved files in runStorageHealthCheck and auto-relinks by SHA-256 while preserving tags', async () => {
    const origPath = path.join(INBOX_DIR, 'move_target.png');
    const buf = await sharp({
      create: { width: 64, height: 40, channels: 3, background: { r: 30, g: 180, b: 140 } },
    })
      .png()
      .toBuffer();
    fs.writeFileSync(origPath, buf);

    const recId = await ingestSingleFile(folderId, INBOX_DIR, origPath);
    expect(recId).not.toBeNull();
    const fileId = recId!;

    // Attach a tag before moving the file externally
    const tagId = Number(
      db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)').run('KeepAcrossMove', '#ec4899')
        .lastInsertRowid
    );
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fileId, tagId);

    // Move file externally into a subdirectory
    const subDir = path.join(INBOX_DIR, 'relocated_album');
    fs.mkdirSync(subDir, { recursive: true });
    const movedPath = path.join(subDir, 'renamed_after_move.png');
    fs.renameSync(origPath, movedPath);

    // 1. Storage health check reports 1 missing file
    const report = await runStorageHealthCheck();
    expect(report.missingFiles.count).toBe(1);
    expect(report.missingFiles.items[0].id).toBe(fileId);

    // 2. Relink missing files finds movedPath by fingerprint and preserves tags!
    const relink = await relinkMissingFiles();
    expect(relink.relinkedCount).toBe(1);
    expect(relink.remainingMissingCount).toBe(0);

    const updatedRow = db
      .prepare('SELECT filename, relative_path FROM files WHERE id = ?')
      .get(fileId) as { filename: string; relative_path: string };
    expect(updatedRow.filename).toBe('renamed_after_move.png');
    expect(updatedRow.relative_path.replace(/\\/g, '/')).toBe(
      'relocated_album/renamed_after_move.png'
    );

    const preservedTags = db
      .prepare('SELECT tag_id FROM file_tags WHERE file_id = ?')
      .all(fileId) as Array<{ tag_id: number }>;
    expect(preservedTags.map((t) => t.tag_id)).toEqual([tagId]);
  });

  it('protects records in offline/unmounted watched folders during cleanupGhostRecords', () => {
    const offlinePath = path.join(INBOX_DIR, '__non_existent_unmounted_drive_root__');
    // Ensure directory does NOT exist on disk (simulates unmounted external HDD/NAS)
    expect(fs.existsSync(offlinePath)).toBe(false);

    const offlineFolderId = Number(
      db
        .prepare(
          'INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 0, 1)'
        )
        .run('OfflineExternalDrive', offlinePath).lastInsertRowid
    );

    const offlineFileId = Number(
      db
        .prepare(
          `INSERT INTO files (folder_id, filename, relative_path, ext, media_type, file_size, file_hash, content_hash, width, height, aspect_ratio, taken_at, mtime)
           VALUES (?, 'precious.png', 'precious.png', '.png', 'image', 4096, 'offline_hash_1', 'offline_hash_1', 100, 100, 1, '2026-01-01T00:00:00Z', 1700000000000)`
        )
        .run(offlineFolderId).lastInsertRowid
    );

    // cleanupGhostRecords MUST skip folders whose root directory does not exist!
    const removedCount = cleanupGhostRecords();
    expect(removedCount).toBe(0);

    const stillExists = db.prepare('SELECT id FROM files WHERE id = ?').get(offlineFileId);
    expect(stillExists).toBeDefined();
  });
});
