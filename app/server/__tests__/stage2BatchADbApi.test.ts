import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import sharp from 'sharp';
import {
  db,
  initDatabase,
  createMediaStack,
  getStackFiles,
  listDeviceSessions,
  completeInitialAuthSetup,
  AUTH_CONFIG_PATH,
} from '../db.ts';
import {
  APP_DIR,
  MEDIA_DIR,
  INBOX_DIR,
  TAG_AVATARS_DIR,
  ensureDirectories,
} from '../paths.ts';
import tagsRouter from '../routes/tags.ts';
import systemRouter from '../routes/system.ts';
import duplicatesRouter from '../routes/duplicates.ts';
import mediaRouter from '../routes/media.ts';
import { sanitizeJsonForDevtoolsPrivacy } from '../devtoolsPrivacy.ts';
import {
  updateAllTaskerConfig,
  sendAllTaskerMessage,
  resetAllTaskerNotifierStateForTests,
} from '../alltaskerNotifier.ts';

describe('Stage 2 Batch A: DB Integrity, API Security & Privacy Regressions', () => {
  let server: http.Server;
  let baseUrl = '';
  let folderId = 0;
  let tempBackupRoot = '';

  const insertFile = (
    name: string,
    extra?: { stackId?: number | null; isCover?: number; stackOrder?: number }
  ): number => {
    const hash = `hash_${name}_${Math.random().toString(36).slice(2, 8)}`;
    return Number(
      db
        .prepare(
          `INSERT INTO files
           (folder_id, filename, relative_path, ext, media_type, file_size, file_hash, content_hash, width, height, aspect_ratio, stack_id, is_stack_cover, stack_order)
           VALUES (?, ?, ?, '.png', 'image', 512, ?, ?, 100, 100, 1.0, ?, ?, ?)`
        )
        .run(
          folderId,
          name,
          name,
          hash,
          hash,
          extra?.stackId ?? null,
          extra?.isCover ?? 0,
          extra?.stackOrder ?? 0
        ).lastInsertRowid
    );
  };

  const createTag = async (name: string, parent_id: number | null = null): Promise<number> => {
    const res = await fetch(`${baseUrl}/api/tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, parent_id, color: '#3b82f6' }),
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as { tag: { id: number } };
    return json.tag.id;
  };

  beforeAll(async () => {
    ensureDirectories();
    initDatabase();

    folderId = Number(
      db
        .prepare(
          'INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 1, 1)'
        )
        .run('Stage2Inbox', INBOX_DIR).lastInsertRowid
    );

    tempBackupRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'archivolt-stage2-backup-'));

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api', tagsRouter);
    app.use('/api', systemRouter);
    app.use('/api', duplicatesRouter);
    app.use('/api', mediaRouter);

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    resetAllTaskerNotifierStateForTests();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    if (tempBackupRoot && fs.existsSync(tempBackupRoot)) {
      fs.rmSync(tempBackupRoot, { recursive: true, force: true });
    }
  });

  // ─────────────────────────────────────────────────────────────
  // Critical #1: /api/tags/merge & /api/tags/bulk-merge
  // ─────────────────────────────────────────────────────────────
  it('Critical #1: merging ancestor A into direct child B preserves B and merged file_tags', async () => {
    const rootId = await createTag('MergeRoot');
    const aId = await createTag('MergeAncA', rootId);
    const bId = await createTag('MergeChildB', aId);
    const sibId = await createTag('MergeSiblingS', aId);
    const fileId = insertFile('merge_ab.png');

    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fileId, aId);

    const res = await fetch(`${baseUrl}/api/tags/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceTagIds: [aId], targetTagId: bId }),
    });
    expect(res.status).toBe(200);

    const rowA = db.prepare('SELECT id FROM tags WHERE id = ?').get(aId);
    const rowB = db.prepare('SELECT id, parent_id FROM tags WHERE id = ?').get(bId) as
      | { id: number; parent_id: number | null }
      | undefined;
    const rowSib = db.prepare('SELECT id, parent_id FROM tags WHERE id = ?').get(sibId) as
      | { id: number; parent_id: number | null }
      | undefined;

    expect(rowA).toBeUndefined();
    expect(rowB).toBeDefined();
    expect(rowB!.parent_id).toBe(rootId);
    expect(rowSib?.parent_id).toBe(bId);

    const tagsOnFile = (
      db.prepare('SELECT tag_id FROM file_tags WHERE file_id = ?').all(fileId) as Array<{
        tag_id: number;
      }>
    ).map((r) => r.tag_id);
    expect(tagsOnFile).toEqual([bId]);
  });

  it('Critical #1: merging ancestor A into grandchild C creates zero parent_id cycles', async () => {
    const rootId = await createTag('GrandRoot');
    const aId = await createTag('GrandA', rootId);
    const bId = await createTag('GrandB', aId);
    const cId = await createTag('GrandC', bId);
    const otherChildId = await createTag('GrandOtherChild', aId);

    const res = await fetch(`${baseUrl}/api/tags/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceTagIds: [aId], targetTagId: cId }),
    });
    expect(res.status).toBe(200);

    const rowB = db.prepare('SELECT parent_id FROM tags WHERE id = ?').get(bId) as {
      parent_id: number | null;
    };
    const rowC = db.prepare('SELECT parent_id FROM tags WHERE id = ?').get(cId) as {
      parent_id: number | null;
    };
    const rowOther = db.prepare('SELECT parent_id FROM tags WHERE id = ?').get(otherChildId) as {
      parent_id: number | null;
    };

    // B must be promoted to rootId (NOT reparented under C, which would create B <-> C cycle!)
    expect(rowB.parent_id).toBe(rootId);
    expect(rowC.parent_id).toBe(bId);
    expect(rowOther.parent_id).toBe(cId);

    // Verify PATCH cycle-check CTE terminates cleanly and recognizes B as ancestor of C
    const cycleCheck = await fetch(`${baseUrl}/api/tags/${bId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ parent_id: cId }),
    });
    expect(cycleCheck.status).toBe(400);
  });

  it('Critical #1: bulk-merge with nested sources [A, B] promotes surviving child D past both sources', async () => {
    const rootId = await createTag('BulkRoot');
    const aId = await createTag('BulkA', rootId);
    const bId = await createTag('BulkB', aId);
    const dId = await createTag('BulkSurvivorD', bId);
    const targetId = await createTag('BulkTarget');

    const res = await fetch(`${baseUrl}/api/tags/bulk-merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceTagIds: [aId, bId],
        targetTagId: targetId,
        reparentChildrenToGrandparent: true,
      }),
    });
    expect(res.status).toBe(200);

    const rowD = db.prepare('SELECT id, parent_id FROM tags WHERE id = ?').get(dId) as
      | { id: number; parent_id: number | null }
      | undefined;
    expect(rowD).toBeDefined();
    expect(rowD!.parent_id).toBe(rootId);
  });

  // ─────────────────────────────────────────────────────────────
  // High #2: DevTools Privacy Mode sanitizer
  // ─────────────────────────────────────────────────────────────
  it('High #2: sanitizes all newly exposed tag, AI, folder, and backup privacy fields', () => {
    const tagsSanitized = sanitizeJsonForDevtoolsPrivacy(
      {
        tags: [
          {
            id: 7,
            name: 'SecretPersonalTag',
            description: 'My private memo',
            aliases: 'secret_alias_1, secret_alias_2',
            parent_id: null,
            color: '#fff',
          },
        ],
      },
      '/api/tags'
    ) as { tags: Array<Record<string, unknown>> };
    expect(tagsSanitized.tags[0].name).toBe('Tag_7');
    expect(tagsSanitized.tags[0].description).toBe('[Masked Description]');
    expect(tagsSanitized.tags[0].aliases).toBe('[Masked Aliases]');

    const suggestSanitized = sanitizeJsonForDevtoolsPrivacy(
      {
        suggestions: [{ tagId: 11, name: 'RealChar', parentPath: 'Series / RealChar', color: '#abc' }],
        suggestionsByFacet: {
          character: {
            items: [{ id: 11, name: 'RealChar', parentPath: 'Series / RealChar' }],
          },
        },
        guidance: {
          exclusiveConflicts: [
            {
              exclusiveRootId: 2,
              exclusiveRootName: 'RealCreatorRoot',
              conflictingTags: [{ id: 15, name: 'ArtistA', parentPath: 'RealCreatorRoot / ArtistA' }],
            },
          ],
          softHints: [
            {
              suggestedTags: [{ id: 16, name: 'RealPose', parentPath: 'Pose / RealPose' }],
            },
          ],
        },
        wdTags: [{ name: 'secret_danbooru_tag', category: 'character', score: 0.91 }],
      },
      '/api/ai/suggest-tags/42'
    );
    const suggestJson = JSON.stringify(suggestSanitized);
    for (const secret of [
      'RealChar',
      'Series / RealChar',
      'RealCreatorRoot',
      'ArtistA',
      'RealPose',
      'secret_danbooru_tag',
    ]) {
      expect(suggestJson).not.toContain(secret);
    }

    const reviewSanitized = sanitizeJsonForDevtoolsPrivacy(
      {
        items: [
          {
            id: 5,
            suggestedTags: [{ id: 20, name: 'SecretSuggested', color: '#000', score: 0.8 }],
            conflictPairs: [
              {
                parentTagId: 3,
                parentTagName: 'SecretParent',
                tagA: { id: 21, name: 'SecretTagA', score: 0.7 },
                tagB: { id: 22, name: 'SecretTagB', score: 0.6 },
              },
            ],
          },
        ],
      },
      '/api/ai/review-queue'
    );
    const reviewJson = JSON.stringify(reviewSanitized);
    for (const secret of ['SecretSuggested', 'SecretParent', 'SecretTagA', 'SecretTagB']) {
      expect(reviewJson).not.toContain(secret);
    }

    const searchSanitized = sanitizeJsonForDevtoolsPrivacy(
      { negativeTags: [{ id: 30, name: 'SecretNegTag' }] },
      '/api/ai/search-text'
    );
    expect(JSON.stringify(searchSanitized)).not.toContain('SecretNegTag');

    const folderAndBackupSanitized = sanitizeJsonForDevtoolsPrivacy(
      {
        folders: [{ id: 1, name: 'Vault', path: 'E:\\MediaVault', absPath: 'E:\\MediaVault\\Private' }],
        backups: [{ filename: 'library-2026.sqlite', backupPath: 'D:\\MediaManager\\data\\backups\\library-2026.sqlite' }],
      },
      '/api/folders'
    );
    const fbJson = JSON.stringify(folderAndBackupSanitized);
    expect(fbJson).not.toContain('MediaVault');
    expect(fbJson).not.toContain('MediaManager');
  });

  // ─────────────────────────────────────────────────────────────
  // High #3: POST /api/tags/restore upsert (no CASCADE wipe)
  // ─────────────────────────────────────────────────────────────
  it('High #3: POST /api/tags/restore updates existing tag without ON DELETE CASCADE wipe', async () => {
    const parentId = await createTag('RestoreParent');
    const childId = await createTag('RestoreChild', parentId);
    const fileId = insertFile('restore_keep.png');

    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fileId, parentId);
    db.prepare(
      'UPDATE tags SET thumbnail_file_id = ?, sort_rule = ?, pin_position = ? WHERE id = ?'
    ).run(fileId, 'name-asc', 'top', parentId);
    db.prepare(
      'INSERT INTO file_ai_tag_rejections (file_id, tag_id) VALUES (?, ?)'
    ).run(fileId, parentId);
    db.prepare(
      `INSERT INTO tag_wd_correlations (tag_id, wd_tag_name, wd_category, cooccur_count, pmi_score, lift_score, precision_score)
       VALUES (?, 'test_wd', 'general', 5, 1.2, 2.0, 0.8)`
    ).run(parentId);

    // Invalid id must return 400
    const badRes = await fetch(`${baseUrl}/api/tags/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag: { id: -5, name: 'Bad' } }),
    });
    expect(badRes.status).toBe(400);

    // Double-Undo / restore onto an ALREADY existing tag ID must NOT wipe children, file_tags, rejections, correlations, or avatar/thumbnail columns
    const restoreRes = await fetch(`${baseUrl}/api/tags/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tag: { id: parentId, name: 'RestoreParentUpdated', parent_id: null, color: '#ef4444' },
        fileIds: [fileId],
        childIds: [childId],
      }),
    });
    expect(restoreRes.status).toBe(200);

    const survivingChild = db.prepare('SELECT id, parent_id FROM tags WHERE id = ?').get(childId) as
      | { id: number; parent_id: number | null }
      | undefined;
    expect(survivingChild?.parent_id).toBe(parentId);

    const parentMeta = db
      .prepare('SELECT name, thumbnail_file_id, sort_rule, pin_position FROM tags WHERE id = ?')
      .get(parentId) as {
      name: string;
      thumbnail_file_id: number | null;
      sort_rule: string;
      pin_position: string;
    };
    expect(parentMeta.name).toBe('RestoreParentUpdated');
    expect(parentMeta.thumbnail_file_id).toBe(fileId);
    expect(parentMeta.sort_rule).toBe('name-asc');
    expect(parentMeta.pin_position).toBe('top');

    expect(
      db.prepare('SELECT 1 FROM file_ai_tag_rejections WHERE file_id = ? AND tag_id = ?').get(fileId, parentId)
    ).toBeDefined();
    expect(
      db.prepare('SELECT 1 FROM tag_wd_correlations WHERE tag_id = ?').get(parentId)
    ).toBeDefined();
  });

  // ─────────────────────────────────────────────────────────────
  // High #4: POST /api/backup customDestDir validation
  // ─────────────────────────────────────────────────────────────
  it('High #4: POST /api/backup rejects APP_DIR, MEDIA_DIR, watched folders, and non-directory files', async () => {
    const fileAsDest = path.join(tempBackupRoot, 'not_a_dir.txt');
    fs.writeFileSync(fileAsDest, 'hello');

    for (const unsafeDest of [
      path.join(APP_DIR, 'dist'),
      MEDIA_DIR,
      INBOX_DIR,
      fileAsDest,
      12345,
    ]) {
      const res = await fetch(`${baseUrl}/api/backup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customDestDir: unsafeDest }),
      });
      expect(res.status).toBe(400);
    }

    // Valid external backup directory succeeds
    const safeDir = path.join(tempBackupRoot, 'valid_backups');
    const okRes = await fetch(`${baseUrl}/api/backup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customDestDir: safeDir }),
    });
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as { ok: boolean; backupPath: string };
    expect(okJson.ok).toBe(true);
    expect(fs.existsSync(okJson.backupPath)).toBe(true);
  });

  // ─────────────────────────────────────────────────────────────
  // High #5: Duplicate & ghost resolvers validation & hierarchy
  // ─────────────────────────────────────────────────────────────
  it('High #5: duplicate & ghost resolvers reject self-merge, preserve tag hierarchy, clean ignored_duplicates & repair stacks', async () => {
    const ancTag = await createTag('DupAnc');
    const descTag = await createTag('DupDesc', ancTag);
    const keepFile = insertFile('dup_keep.png');
    const removeFile = insertFile('dup_remove.png');

    // keepFile has descendant tag; removeFile has ancestor tag -> merge must skip redundant ancestor
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(keepFile, descTag);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(removeFile, ancTag);

    // Self-merge on resolve-duplicate rejected with 400
    const selfDupRes = await fetch(`${baseUrl}/api/system/resolve-duplicate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keepId: keepFile, removeId: keepFile, action: 'merge_tags_and_trash' }),
    });
    expect(selfDupRes.status).toBe(400);

    // ignore-duplicate rejects non-numeric string and equal IDs with 400 (not 500)
    const badIgnoreRes = await fetch(`${baseUrl}/api/system/ignore-duplicate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIdA: 'not-a-num', fileIdB: keepFile }),
    });
    expect(badIgnoreRes.status).toBe(400);

    // Legitimate merge_tags_and_trash preserves hierarchy invariant (does NOT attach redundant ancTag)
    const dupMergeRes = await fetch(`${baseUrl}/api/system/resolve-duplicate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keepId: keepFile, removeId: removeFile, action: 'merge_tags_and_trash' }),
    });
    expect(dupMergeRes.status).toBe(200);
    const keepTags = (
      db.prepare('SELECT tag_id FROM file_tags WHERE file_id = ?').all(keepFile) as Array<{
        tag_id: number;
      }>
    ).map((r) => r.tag_id);
    expect(keepTags).toEqual([descTag]);

    // Ghost resolver: self-merge must be rejected (file MUST NOT be deleted!)
    const stackId = 9901;
    const ghostCover = insertFile('ghost_cover.png', { stackId, isCover: 1, stackOrder: 0 });
    const stackMember2 = insertFile('stack_member2.png', { stackId, isCover: 0, stackOrder: 1 });
    const stackMember3 = insertFile('stack_member3.png', { stackId, isCover: 0, stackOrder: 2 });
    const liveCandidate = insertFile('live_candidate.png');

    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(liveCandidate, ancTag);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(ghostCover, descTag);
    db.prepare(
      "INSERT OR IGNORE INTO ignored_duplicates (file_id_a, file_id_b, created_at) VALUES (?, ?, datetime('now'))"
    ).run(Math.min(ghostCover, liveCandidate), Math.max(ghostCover, liveCandidate));

    const selfGhostRes = await fetch(`${baseUrl}/api/system/resolve-ghost`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'merge', ghostId: liveCandidate, candidateId: liveCandidate }),
    });
    expect(selfGhostRes.status).toBe(400);
    expect(db.prepare('SELECT id FROM files WHERE id = ?').get(liveCandidate)).toBeDefined();

    const selfManualRes = await fetch(`${baseUrl}/api/system/resolve-ghost-manual`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'merge', ghostId: liveCandidate, targetFileId: liveCandidate }),
    });
    expect(selfManualRes.status).toBe(400);

    // Valid ghost merge transfers descendant tag (removing ancestor!), cleans ignored_duplicates, and promotes new stack cover
    const ghostMergeRes = await fetch(`${baseUrl}/api/system/resolve-ghost`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'merge', ghostId: ghostCover, candidateId: liveCandidate }),
    });
    expect(ghostMergeRes.status).toBe(200);

    expect(db.prepare('SELECT id FROM files WHERE id = ?').get(ghostCover)).toBeUndefined();
    const candTags = (
      db.prepare('SELECT tag_id FROM file_tags WHERE file_id = ?').all(liveCandidate) as Array<{
        tag_id: number;
      }>
    ).map((r) => r.tag_id);
    expect(candTags).toEqual([descTag]);

    const orphanIgnored = db
      .prepare('SELECT * FROM ignored_duplicates WHERE file_id_a = ? OR file_id_b = ?')
      .all(ghostCover, ghostCover);
    expect(orphanIgnored).toHaveLength(0);

    const remainingCovers = db
      .prepare('SELECT id FROM files WHERE stack_id = ? AND is_stack_cover = 1')
      .all(stackId) as Array<{ id: number }>;
    expect(remainingCovers).toHaveLength(1);
    expect([stackMember2, stackMember3]).toContain(remainingCovers[0].id);
  });

  // ─────────────────────────────────────────────────────────────
  // Medium #5, #13, #14: Locale, strict localhost, auth settings
  // ─────────────────────────────────────────────────────────────
  it('Medium #5, #13, #14: forwards locale in createMediaStack, blocks proxied auth/setup, hardens auth/settings', async () => {
    // Medium #5: locale forwarded through db.ts createMediaStack facade and stacksRouter
    expect(() => createMediaStack([1], undefined, 'ja')).toThrow('スタックには2枚以上のメディアが必要です');
    const stackJaRes = await fetch(`${baseUrl}/api/stacks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-archivolt-lang': 'ja' },
      body: JSON.stringify({ fileIds: [1] }),
    });
    expect(stackJaRes.status).toBe(400);
    const stackJaJson = (await stackJaRes.json()) as { error: string };
    expect(stackJaJson.error).toContain('2枚以上');

    // Medium #13: proxied /api/auth/setup rejected with 403
    if (fs.existsSync(AUTH_CONFIG_PATH)) {
      fs.unlinkSync(AUTH_CONFIG_PATH);
    }
    const proxiedSetupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': '198.51.100.10',
      },
      body: JSON.stringify({ authEnabled: false }),
    });
    expect(proxiedSetupRes.status).toBe(403);

    const proxiedHostSetupRes = await fetch(`${baseUrl}/api/auth/setup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Host': 'evil.example.com',
      },
      body: JSON.stringify({ authEnabled: false }),
    });
    expect(proxiedHostSetupRes.status).toBe(403);

    // Medium #14: passwordless initial setup -> re-enabling auth without password returns 400 (no lockout!)
    const initial = completeInitialAuthSetup({
      authEnabled: false,
      userAgent: 'Vitest',
      ip: '127.0.0.1',
    });

    const lockoutRes = await fetch(`${baseUrl}/api/auth/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${initial.newToken}`,
      },
      body: JSON.stringify({ authEnabled: true }),
    });
    expect(lockoutRes.status).toBe(400);

    // Short (<4) password rejected with 400
    const shortPwdRes = await fetch(`${baseUrl}/api/auth/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${initial.newToken}`,
      },
      body: JSON.stringify({ authEnabled: true, newPassword: 'abc' }),
    });
    expect(shortPwdRes.status).toBe(400);

    // Setting valid >=4 password succeeds
    const validPwdRes = await fetch(`${baseUrl}/api/auth/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${initial.newToken}`,
      },
      body: JSON.stringify({ authEnabled: true, newPassword: 'ValidPassword123!' }),
    });
    expect(validPwdRes.status).toBe(200);
    const cookieHeader = validPwdRes.headers.get('set-cookie') || '';
    const tokenMatch = /mm_session=([^;]+)/.exec(cookieHeader);
    const activeToken = tokenMatch ? decodeURIComponent(tokenMatch[1]) : '';
    expect(activeToken.startsWith('s1.')).toBe(true);

    // Non-password edit (hint only) must NOT spawn duplicate device sessions
    const sessionsBefore = listDeviceSessions(activeToken).length;
    const hintRes = await fetch(`${baseUrl}/api/auth/settings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${activeToken}`,
      },
      body: JSON.stringify({ hint: 'My updated hint' }),
    });
    expect(hintRes.status).toBe(200);
    expect(listDeviceSessions(activeToken).length).toBe(sessionsBefore);
  });

  // ─────────────────────────────────────────────────────────────
  // Medium #16 & #17 & Low: Validation, Chunking, Avatars, AllTasker
  // ─────────────────────────────────────────────────────────────
  it('Medium #16 & #17 & Low: validates inputs/FKs, chunks >400 IN queries, cleans orphan avatars, restricts AllTasker URL', async () => {
    const fileId = insertFile('val_test.png');
    const tagId = await createTag('ValTag');

    // Non-array removeTagIds does not crash batch-tags
    const batchRes = await fetch(`${baseUrl}/api/media/batch-tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [fileId], addTagIds: [tagId], removeTagIds: 'not-array' }),
    });
    expect(batchRes.status).toBe(200);

    // Invalid POST /tags & PATCH /tags/:id return 400 (not 500)
    expect(
      (
        await fetch(`${baseUrl}/api/tags`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 12345 }),
        })
      ).status
    ).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/tags`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'BadParent', parent_id: 9999999 }),
        })
      ).status
    ).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/tags/${tagId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sort_order: 'not-a-number' }),
        })
      ).status
    ).toBe(400);
    expect(
      (
        await fetch(`${baseUrl}/api/tags/${tagId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ thumbnail_file_id: 9999999 }),
        })
      ).status
    ).toBe(400);

    // Invalid smart-lists return 400
    expect(
      (
        await fetch(`${baseUrl}/api/smart-lists`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: { bad: true } }),
        })
      ).status
    ).toBe(400);

    // Medium #17: avatar upload validates tag (404) and thumbnail_file_id FK (400) BEFORE writing .webp
    const tinyPngBase64 = (
      await sharp({
        create: { width: 16, height: 16, channels: 3, background: { r: 20, g: 120, b: 220 } },
      })
        .png()
        .toBuffer()
    ).toString('base64');

    const missingTagId = 888888;
    const missingAvatarPath = path.join(TAG_AVATARS_DIR, `tag_${missingTagId}.webp`);
    const avatar404 = await fetch(`${baseUrl}/api/tags/${missingTagId}/avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_base64: `data:image/png;base64,${tinyPngBase64}` }),
    });
    expect(avatar404.status).toBe(404);
    expect(fs.existsSync(missingAvatarPath)).toBe(false);

    const tagAvatarPath = path.join(TAG_AVATARS_DIR, `tag_${tagId}.webp`);
    const avatarBadFk = await fetch(`${baseUrl}/api/tags/${tagId}/avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image_base64: `data:image/png;base64,${tinyPngBase64}`,
        thumbnail_file_id: 9999999,
      }),
    });
    expect(avatarBadFk.status).toBe(400);
    expect(fs.existsSync(tagAvatarPath)).toBe(false);

    // Valid avatar upload writes file, and DELETE /api/tags/:id unlinks it
    const avatarOk = await fetch(`${baseUrl}/api/tags/${tagId}/avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        image_base64: `data:image/png;base64,${tinyPngBase64}`,
        thumbnail_file_id: fileId,
      }),
    });
    expect(avatarOk.status).toBe(200);
    expect(fs.existsSync(tagAvatarPath)).toBe(true);

    const delTagRes = await fetch(`${baseUrl}/api/tags/${tagId}`, { method: 'DELETE' });
    expect(delTagRes.status).toBe(200);
    expect(fs.existsSync(tagAvatarPath)).toBe(false);

    // Chunked IN (...) > 400 items in createMediaStack & getStackFiles
    const manyFileIds: number[] = [];
    const insertManyTx = db.transaction(() => {
      for (let i = 0; i < 420; i++) {
        manyFileIds.push(insertFile(`chunk_stack_${i}.png`));
      }
    });
    insertManyTx();
    const bigStackId = createMediaStack(manyFileIds);
    expect(getStackFiles(bigStackId).length).toBe(420);

    // Low: GET /api/tag-presets does not seed personal parent_id=1359 preset
    const presetsRes = await fetch(`${baseUrl}/api/tag-presets`);
    expect(presetsRes.status).toBe(200);
    const presetsJson = (await presetsRes.json()) as { presets: unknown[] };
    expect(presetsJson.presets).toEqual([]);

    // Low: AllTasker apiUrl blocks external/metadata URLs and omits upstream response body reflection
    const ssrfRes = await fetch(`${baseUrl}/api/system/alltasker`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiUrl: 'http://169.254.169.254/latest/meta-data' }),
    });
    expect(ssrfRes.status).toBe(400);

    const mockUpstream = http.createServer((_req, res) => {
      res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end('INTERNAL_UPSTREAM_SECRET_BODY_DO_NOT_REFLECT');
    });
    await new Promise<void>((resolve) => mockUpstream.listen(0, '127.0.0.1', () => resolve()));
    const mockPort = (mockUpstream.address() as AddressInfo).port;
    try {
      updateAllTaskerConfig({ enabled: true, apiUrl: `http://127.0.0.1:${mockPort}` });
      const sendRes = await sendAllTaskerMessage({ title: 'Ping', body: 'Body' });
      expect(sendRes.sent).toBe(false);
      expect(sendRes.status).toBe(502);
      expect(sendRes.error).toBe('HTTP 502');
      expect(sendRes.error).not.toContain('INTERNAL_UPSTREAM_SECRET_BODY_DO_NOT_REFLECT');
    } finally {
      await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
    }
  });
});
