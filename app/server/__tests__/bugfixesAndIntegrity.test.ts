import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import {
  db,
  initDatabase,
  createMediaStack,
  repairStacksIntegrity,
  queryFiles,
} from '../db.ts';
import { ensureDirectories, INBOX_DIR, THUMBNAILS_DIR } from '../paths.ts';
import mediaRouter from '../routes/media.ts';
import systemRouter from '../routes/system.ts';

describe('Data Integrity, Shared Artifact Protection, Folder Guard & Untagged Query Fixes', () => {
  let server: http.Server;
  let baseUrl = '';
  let defaultInboxId = 0;

  beforeAll(async () => {
    ensureDirectories();
    initDatabase();

    defaultInboxId = Number(
      db
        .prepare(
          'INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 1, 1)'
        )
        .run('DefaultInbox', INBOX_DIR).lastInsertRowid
    );

    const app = express();
    app.use(express.json());
    app.use('/api', mediaRouter);
    app.use('/api', systemRouter);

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

  it('promotes next stack cover on batch-trash, prevents duplicate covers on restore, dissolves 1-item stack on DELETE, and heals 0-cover stacks', async () => {
    const ins = db.prepare(
      `INSERT INTO files (folder_id, relative_path, filename, ext, media_type, file_size, file_hash, width, height, aspect_ratio)
       VALUES (?, ?, ?, '.jpg', 'image', 100, ?, 100, 100, 1.0)`
    );
    const id1 = Number(ins.run(defaultInboxId, 'st_cov1.jpg', 'st_cov1.jpg', 'stcov1').lastInsertRowid);
    const id2 = Number(ins.run(defaultInboxId, 'st_cov2.jpg', 'st_cov2.jpg', 'stcov2').lastInsertRowid);
    const id3 = Number(ins.run(defaultInboxId, 'st_cov3.jpg', 'st_cov3.jpg', 'stcov3').lastInsertRowid);
    const stackId = createMediaStack([id1, id2, id3], id1);

    // 1. Trash cover id1 -> id2 is auto-promoted so stack remains visible
    const trashRes = await fetch(`${baseUrl}/api/media/batch-trash`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [id1], restore: false }),
    });
    expect(trashRes.status).toBe(200);

    const activeCoversAfterTrash = db
      .prepare('SELECT id, is_stack_cover FROM files WHERE stack_id = ? AND is_deleted = 0')
      .all(stackId) as Array<{ id: number; is_stack_cover: number }>;
    expect(activeCoversAfterTrash.filter((r) => r.is_stack_cover === 1).map((r) => r.id)).toEqual([id2]);

    // 2. Restore id1 -> single cover invariant maintained (no duplicate active covers)
    const restoreRes = await fetch(`${baseUrl}/api/media/batch-trash`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [id1], restore: true }),
    });
    expect(restoreRes.status).toBe(200);
    const activeCoversAfterRestore = (
      db
        .prepare('SELECT id FROM files WHERE stack_id = ? AND is_deleted = 0 AND is_stack_cover = 1')
        .all(stackId) as Array<{ id: number }>
    ).map((r) => r.id);
    expect(activeCoversAfterRestore).toHaveLength(1);

    // 3. Permanently delete id1 and id2 -> remaining id3 dissolves into standalone item
    await fetch(`${baseUrl}/api/media/${id1}`, { method: 'DELETE' });
    await fetch(`${baseUrl}/api/media/${id2}`, { method: 'DELETE' });

    const remainingRow = db
      .prepare('SELECT stack_id, is_stack_cover, stack_order FROM files WHERE id = ?')
      .get(id3) as { stack_id: number | null; is_stack_cover: number; stack_order: number };
    expect(remainingRow).toEqual({ stack_id: null, is_stack_cover: 0, stack_order: 0 });

    // 4. Directly corrupt a stack to 0 covers and verify repairStacksIntegrity heals it
    const idA = Number(ins.run(defaultInboxId, 'cor_a.jpg', 'cor_a.jpg', 'cora').lastInsertRowid);
    const idB = Number(ins.run(defaultInboxId, 'cor_b.jpg', 'cor_b.jpg', 'corb').lastInsertRowid);
    const corruptedStackId = createMediaStack([idA, idB], idA);
    db.prepare('UPDATE files SET is_stack_cover = 0 WHERE stack_id = ?').run(corruptedStackId);

    const repairRes = repairStacksIntegrity();
    expect(repairRes.repairedCovers).toBeGreaterThanOrEqual(1);
    const healedCount = (
      db
        .prepare('SELECT COUNT(*) AS c FROM files WHERE stack_id = ? AND is_deleted = 0 AND is_stack_cover = 1')
        .get(corruptedStackId) as { c: number }
    ).c;
    expect(healedCount).toBe(1);
  });

  it('preserves shared content-addressed thumbnails when deleting one duplicate copy and removes after deleting last copy', async () => {
    const sharedHash = 'shared_thumb_hash_001';
    const sharedThumbName = `${sharedHash}.webp`;
    const thumbAbs = path.join(THUMBNAILS_DIR, sharedThumbName);
    fs.writeFileSync(thumbAbs, Buffer.from('FAKE_WEBP'));

    const ins = db.prepare(
      `INSERT INTO files (folder_id, relative_path, filename, ext, media_type, file_size, file_hash, content_hash, thumbnail_path, width, height, aspect_ratio)
       VALUES (?, ?, ?, '.jpg', 'image', 100, ?, ?, ?, 100, 100, 1.0)`
    );
    const copy1 = Number(
      ins.run(defaultInboxId, 'dup1.jpg', 'dup1.jpg', sharedHash, sharedHash, sharedThumbName).lastInsertRowid
    );
    const copy2 = Number(
      ins.run(defaultInboxId, 'dup2.jpg', 'dup2.jpg', sharedHash, sharedHash, sharedThumbName).lastInsertRowid
    );

    const del1 = await fetch(`${baseUrl}/api/media/${copy1}`, { method: 'DELETE' });
    expect(del1.status).toBe(200);
    expect(fs.existsSync(thumbAbs)).toBe(true);

    const del2 = await fetch(`${baseUrl}/api/media/${copy2}`, { method: 'DELETE' });
    expect(del2.status).toBe(200);
    expect(fs.existsSync(thumbAbs)).toBe(false);
  });

  it('refuses to delete active (non-trashed) items via POST /api/media/empty-trash', async () => {
    const activeId = Number(
      db
        .prepare(
          `INSERT INTO files (folder_id, relative_path, filename, ext, media_type, file_size, file_hash, width, height, aspect_ratio, is_deleted)
           VALUES (?, 'active_keep.jpg', 'active_keep.jpg', '.jpg', 'image', 100, 'actkeep', 100, 100, 1.0, 0)`
        )
        .run(defaultInboxId).lastInsertRowid
    );

    const res = await fetch(`${baseUrl}/api/media/empty-trash`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [activeId], permanent: true }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { removedCount: number };
    expect(json.removedCount).toBe(0);

    const stillExists = db.prepare('SELECT id, is_deleted FROM files WHERE id = ?').get(activeId) as
      | { id: number; is_deleted: number }
      | undefined;
    expect(stillExists).toEqual({ id: activeId, is_deleted: 0 });
  });

  it('rejects DELETE /api/folders/:id for default inbox without wiping files or file_tags', async () => {
    const tagId = Number(
      db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)').run('InboxKeepTag', '#3b82f6')
        .lastInsertRowid
    );
    const fileId = Number(
      db
        .prepare(
          `INSERT INTO files (folder_id, relative_path, filename, ext, media_type, file_size, file_hash, width, height, aspect_ratio)
           VALUES (?, 'inbox_safe.jpg', 'inbox_safe.jpg', '.jpg', 'image', 100, 'inbsafe', 100, 100, 1.0)`
        )
        .run(defaultInboxId).lastInsertRowid
    );
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fileId, tagId);

    const res = await fetch(`${baseUrl}/api/folders/${defaultInboxId}`, { method: 'DELETE' });
    expect(res.status).toBe(400);

    expect(db.prepare('SELECT id FROM files WHERE id = ?').get(fileId)).toBeDefined();
    expect(
      db.prepare('SELECT 1 FROM file_tags WHERE file_id = ? AND tag_id = ?').get(fileId, tagId)
    ).toBeDefined();
  });

  it('returns untaggedOnly files sorted by taken_at DESC cleanly with +orderExpr', () => {
    const folderId = Number(
      db
        .prepare(
          'INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 0, 1)'
        )
        .run('UntaggedSortFolder', path.join(INBOX_DIR, 'untagged_sort')).lastInsertRowid
    );
    const tagId = Number(
      db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)').run('SomeTag', '#ef4444')
        .lastInsertRowid
    );
    const ins = db.prepare(
      `INSERT INTO files (folder_id, relative_path, filename, ext, media_type, file_size, file_hash, width, height, aspect_ratio, taken_at)
       VALUES (?, ?, ?, '.jpg', 'image', 100, ?, 100, 100, 1.0, ?)`
    );
    const uOld = Number(ins.run(folderId, 'u_old.jpg', 'u_old.jpg', 'uo1', '2026-01-01T00:00:00Z').lastInsertRowid);
    const taggedMid = Number(ins.run(folderId, 't_mid.jpg', 't_mid.jpg', 'tm1', '2026-02-01T00:00:00Z').lastInsertRowid);
    const uNew = Number(ins.run(folderId, 'u_new.jpg', 'u_new.jpg', 'un1', '2026-03-01T00:00:00Z').lastInsertRowid);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(taggedMid, tagId);

    const q = queryFiles({
      folderId,
      untaggedOnly: true,
      sortBy: 'taken_at',
      sortOrder: 'desc',
      limit: 50,
    });
    expect(q.items.map((f) => f.id)).toEqual([uNew, uOld]);
  });
});
