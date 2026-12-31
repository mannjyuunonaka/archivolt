import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { db, initDatabase } from '../db.ts';
import { ensureDirectories, INBOX_DIR } from '../paths.ts';
import tagsRouter from '../routes/tags.ts';
import systemRouter from '../routes/system.ts';

describe('Hierarchical Tags, Tag Merge & Smart Lists API', () => {
  let server: http.Server;
  let baseUrl = '';
  let fileA = 0;
  let fileB = 0;

  beforeAll(async () => {
    ensureDirectories();
    initDatabase();

    const folderInfo = db
      .prepare('INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 1, 1)')
      .run('Inbox', INBOX_DIR);
    const folderId = Number(folderInfo.lastInsertRowid);

    fileA = Number(
      db
        .prepare(
          `INSERT INTO files (folder_id, filename, relative_path, ext, media_type, file_size, file_hash, content_hash, width, height, aspect_ratio, taken_at, mtime)
           VALUES (?, 'a.png', 'a.png', '.png', 'image', 100, 'hash_a', 'hash_a', 100, 100, 1, '2026-01-01T00:00:00Z', 1700000000000)`
        )
        .run(folderId).lastInsertRowid
    );
    fileB = Number(
      db
        .prepare(
          `INSERT INTO files (folder_id, filename, relative_path, ext, media_type, file_size, file_hash, content_hash, width, height, aspect_ratio, taken_at, mtime)
           VALUES (?, 'b.png', 'b.png', '.png', 'image', 100, 'hash_b', 'hash_b', 100, 100, 1, '2026-01-01T00:00:00Z', 1700000000000)`
        )
        .run(folderId).lastInsertRowid
    );

    const app = express();
    app.use(express.json());
    app.use('/api', tagsRouter);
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

  it('enforces ancestor auto-removal and descendant skip when attaching hierarchical tags', async () => {
    // Create Parent -> Child -> Grandchild + Sibling
    const createTag = async (name: string, parent_id: number | null = null) => {
      const res = await fetch(`${baseUrl}/api/tags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, parent_id, color: '#3b82f6' }),
      });
      expect(res.status).toBe(200);
      const data = (await res.json()) as { tag: { id: number; name: string } };
      return data.tag.id;
    };

    const parentId = await createTag('Character');
    const childId = await createTag('SeriesA', parentId);
    const grandChildId = await createTag('HeroineX', childId);
    const otherBranchId = await createTag('Background');

    // 1. Attach Parent tag to fileA
    const attachParentRes = await fetch(`${baseUrl}/api/media/attach-tag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaIds: [fileA], tagId: parentId }),
    });
    const attachParentJson = (await attachParentRes.json()) as { addedCount: number };
    expect(attachParentJson.addedCount).toBe(1);

    // 2. Attach Grandchild tag to fileA -> Parent must be automatically removed!
    const attachGrandRes = await fetch(`${baseUrl}/api/media/attach-tag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaIds: [fileA], tagId: grandChildId }),
    });
    const attachGrandJson = (await attachGrandRes.json()) as {
      addedCount: number;
      removedAncestorsCount: number;
    };
    expect(attachGrandJson.addedCount).toBe(1);
    expect(attachGrandJson.removedAncestorsCount).toBe(1);

    const fileATagsAfterGrand = (
      db.prepare('SELECT tag_id FROM file_tags WHERE file_id = ?').all(fileA) as Array<{
        tag_id: number;
      }>
    ).map((r) => r.tag_id);
    expect(fileATagsAfterGrand).toEqual([grandChildId]);

    // 3. Attempt to re-attach Parent or Child to fileA -> MUST skip because Grandchild is already attached!
    const skipRes = await fetch(`${baseUrl}/api/media/attach-tag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaIds: [fileA], tagId: childId }),
    });
    const skipJson = (await skipRes.json()) as { addedCount: number; skippedCount: number };
    expect(skipJson.addedCount).toBe(0);
    expect(skipJson.skippedCount).toBe(1);

    // 4. Attaching an unrelated branch tag succeeds alongside Grandchild
    const branchRes = await fetch(`${baseUrl}/api/media/attach-tag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaIds: [fileA], tagId: otherBranchId }),
    });
    expect(((await branchRes.json()) as { addedCount: number }).addedCount).toBe(1);

    // 5. Cycle prevention on /api/tags/reorder (cannot reparent Parent under Grandchild)
    const cycleRes = await fetch(`${baseUrl}/api/tags/reorder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        updates: [{ id: parentId, parent_id: grandChildId, sort_order: 0 }],
      }),
    });
    expect(cycleRes.status).toBe(400);

    // 6. Verify recursive_count vs direct_count on GET /api/tags
    const listTagsRes = await fetch(`${baseUrl}/api/tags`);
    const listTagsJson = (await listTagsRes.json()) as {
      tags: Array<{ id: number; direct_count: number; recursive_count: number }>;
    };
    const parentStat = listTagsJson.tags.find((t) => t.id === parentId)!;
    const grandStat = listTagsJson.tags.find((t) => t.id === grandChildId)!;
    expect(parentStat.direct_count).toBe(0);
    expect(parentStat.recursive_count).toBe(1);
    expect(grandStat.direct_count).toBe(1);
  });

  it('merges source tags into target tag while migrating media associations', async () => {
    const createTag = async (name: string) => {
      const res = await fetch(`${baseUrl}/api/tags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, color: '#10b981' }),
      });
      return ((await res.json()) as { tag: { id: number } }).tag.id;
    };

    const typoTagId = await createTag('Landscpe_Typo');
    const canonicalTagId = await createTag('Landscape');

    await fetch(`${baseUrl}/api/media/batch-tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [fileB], addTagIds: [typoTagId], removeTagIds: [] }),
    });

    const mergeRes = await fetch(`${baseUrl}/api/tags/merge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sourceTagIds: [typoTagId], targetTagId: canonicalTagId }),
    });
    expect(mergeRes.status).toBe(200);
    const mergeData = (await mergeRes.json()) as {
      ok: boolean;
      mergedCount: number;
      affectedMediaCount: number;
    };
    expect(mergeData.ok).toBe(true);
    expect(mergeData.mergedCount).toBe(1);
    expect(mergeData.affectedMediaCount).toBe(1);

    const fileBTags = (
      db.prepare('SELECT tag_id FROM file_tags WHERE file_id = ?').all(fileB) as Array<{
        tag_id: number;
      }>
    ).map((r) => r.tag_id);
    expect(fileBTags).toContain(canonicalTagId);
    expect(fileBTags).not.toContain(typoTagId);
  });

  it('creates, updates, lists, and deletes Smart Lists with persisted JSON queries', async () => {
    const createRes = await fetch(`${baseUrl}/api/smart-lists`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'お気に入りイラスト',
        color: '#f59e0b',
        icon: 'Star',
        query: { favoriteOnly: true, includeMode: 'AND', includeTagIds: [1] },
      }),
    });
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as {
      item: { id: number; name: string; query: { favoriteOnly: boolean } };
    };
    expect(created.item.name).toBe('お気に入りイラスト');
    expect(created.item.query.favoriteOnly).toBe(true);

    const patchRes = await fetch(`${baseUrl}/api/smart-lists/${created.item.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '厳選お気に入り' }),
    });
    expect(patchRes.status).toBe(200);

    const listRes = await fetch(`${baseUrl}/api/smart-lists`);
    const listJson = (await listRes.json()) as {
      smartLists: Array<{ id: number; name: string }>;
    };
    expect(listJson.smartLists.some((s) => s.id === created.item.id && s.name === '厳選お気に入り')).toBe(
      true
    );

    const delRes = await fetch(`${baseUrl}/api/smart-lists/${created.item.id}`, {
      method: 'DELETE',
    });
    expect(delRes.status).toBe(200);
  });

  it('expands tags to all stack members when expandStacks=true, and edits individually when expandStacks=false', async () => {
    const folderId = (db.prepare('SELECT id FROM watched_folders LIMIT 1').get() as { id: number }).id;
    const stackId = 777;

    const insertFile = db.prepare(
      `INSERT INTO files (folder_id, relative_path, filename, ext, media_type, file_size, file_hash, width, height, aspect_ratio, stack_id, is_stack_cover, stack_order)
       VALUES (?, ?, ?, '.jpg', 'image', 100, ?, 100, 100, 1.0, ?, ?, ?)`
    );
    const f1 = Number(insertFile.run(folderId, 'st1.jpg', 'st1.jpg', 'hash_st1', stackId, 1, 0).lastInsertRowid);
    const f2 = Number(insertFile.run(folderId, 'st2.jpg', 'st2.jpg', 'hash_st2', stackId, 0, 1).lastInsertRowid);
    const f3 = Number(insertFile.run(folderId, 'st3.jpg', 'st3.jpg', 'hash_st3', stackId, 0, 2).lastInsertRowid);

    const tag1 = Number(
      db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)').run('StackAllTag', '#3b82f6').lastInsertRowid
    );
    const tag2 = Number(
      db.prepare('INSERT INTO tags (name, color) VALUES (?, ?)').run('SingleOnlyTag', '#10b981').lastInsertRowid
    );

    const getTags = (fid: number) =>
      (db.prepare('SELECT tag_id FROM file_tags WHERE file_id = ?').all(fid) as Array<{ tag_id: number }>).map(
        (r) => r.tag_id
      );

    // 1. Stacked view (expandStacks: true): attaching tag to cover applies to all 3 members
    const attachRes = await fetch(`${baseUrl}/api/media/attach-tag`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mediaIds: [f1], tagId: tag1, expandStacks: true }),
    });
    expect(attachRes.status).toBe(200);
    const attachData = (await attachRes.json()) as { expandedFileIds: number[]; addedCount: number };
    expect(attachData.expandedFileIds.sort()).toEqual([f1, f2, f3].sort());
    expect(getTags(f1)).toContain(tag1);
    expect(getTags(f2)).toContain(tag1);
    expect(getTags(f3)).toContain(tag1);

    // 2. Unstacked view (expandStacks: false): modifying f2 leaves f1 and f3 untouched
    const singleRes = await fetch(`${baseUrl}/api/media/batch-tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileIds: [f2],
        addTagIds: [tag2],
        removeTagIds: [tag1],
        expandStacks: false,
      }),
    });
    expect(singleRes.status).toBe(200);
    expect(getTags(f1)).toEqual([tag1]);
    expect(getTags(f2)).toEqual([tag2]);
    expect(getTags(f3)).toEqual([tag1]);
  });

  it('defaults hide_unclassified_badge to 1 on create and preserves manual opt-in across PATCH and initDatabase', async () => {
    const createRes = await fetch(`${baseUrl}/api/tags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'DefaultHiddenBadgeTag', color: '#3b82f6' }),
    });
    expect(createRes.status).toBe(200);
    const createdJson = (await createRes.json()) as {
      tag: { id: number; hide_unclassified_badge: number };
    };
    expect(createdJson.tag.hide_unclassified_badge).toBe(1);

    const tagId = createdJson.tag.id;

    // Manually opt in to showing the unclassified badge
    const showRes = await fetch(`${baseUrl}/api/tags/${tagId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ hide_unclassified_badge: false }),
    });
    expect(showRes.status).toBe(200);
    const shownJson = (await showRes.json()) as {
      tag: { id: number; hide_unclassified_badge: number };
    };
    expect(shownJson.tag.hide_unclassified_badge).toBe(0);

    // Updating another property without hide_unclassified_badge preserves 0
    const renameRes = await fetch(`${baseUrl}/api/tags/${tagId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'DefaultHiddenBadgeTagRenamed' }),
    });
    expect(renameRes.status).toBe(200);
    const renamedJson = (await renameRes.json()) as {
      tag: { id: number; hide_unclassified_badge: number };
    };
    expect(renamedJson.tag.hide_unclassified_badge).toBe(0);

    // Re-running initDatabase() must NOT reset manually shown tags back to 1
    initDatabase();
    const afterInit = db
      .prepare('SELECT hide_unclassified_badge FROM tags WHERE id = ?')
      .get(tagId) as { hide_unclassified_badge: number };
    expect(afterInit.hide_unclassified_badge).toBe(0);
  });

  it('batch-updates tag colors uniformly, with optional descendants, per-tag undo updates, and validation', async () => {
    const createTag = async (name: string, color: string, parent_id: number | null = null) => {
      const res = await fetch(`${baseUrl}/api/tags`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, color, parent_id }),
      });
      return ((await res.json()) as { tag: { id: number } }).tag.id;
    };

    const getColor = (id: number) =>
      (db.prepare('SELECT color FROM tags WHERE id = ?').get(id) as { color: string }).color;

    const parentId = await createTag('ColorParent', '#111111');
    const childId = await createTag('ColorChild', '#222222', parentId);
    const grandChildId = await createTag('ColorGrandChild', '#333333', childId);
    const siblingId = await createTag('ColorOther', '#444444');

    // Validation errors
    const badColorRes = await fetch(`${baseUrl}/api/tags/batch-color`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tagIds: [parentId], color: 'not-a-hex' }),
    });
    expect(badColorRes.status).toBe(400);

    const emptyIdsRes = await fetch(`${baseUrl}/api/tags/batch-color`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tagIds: [], color: '#ef4444' }),
    });
    expect(emptyIdsRes.status).toBe(400);

    // Uniform update without descendants
    const uniformRes = await fetch(`${baseUrl}/api/tags/batch-color`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tagIds: [parentId, siblingId],
        color: '#ef4444',
        includeDescendants: false,
      }),
    });
    expect(uniformRes.status).toBe(200);
    const uniformJson = (await uniformRes.json()) as { ok: boolean; updatedCount: number };
    expect(uniformJson.ok).toBe(true);
    expect(uniformJson.updatedCount).toBe(2);
    expect(getColor(parentId)).toBe('#ef4444');
    expect(getColor(siblingId)).toBe('#ef4444');
    expect(getColor(childId)).toBe('#222222');

    // Uniform update WITH descendants
    const descRes = await fetch(`${baseUrl}/api/tags/batch-color`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tagIds: [parentId],
        color: '#10b981',
        includeDescendants: true,
      }),
    });
    expect(descRes.status).toBe(200);
    expect(getColor(parentId)).toBe('#10b981');
    expect(getColor(childId)).toBe('#10b981');
    expect(getColor(grandChildId)).toBe('#10b981');
    expect(getColor(siblingId)).toBe('#ef4444');

    // Per-tag updates (Ctrl+Z Undo path restoring distinct original colors)
    const undoRes = await fetch(`${baseUrl}/api/tags/batch-color`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        updates: [
          { id: parentId, color: '#111111' },
          { id: childId, color: '#222222' },
          { id: grandChildId, color: '#333333' },
          { id: siblingId, color: '#444444' },
        ],
      }),
    });
    expect(undoRes.status).toBe(200);
    expect(getColor(parentId)).toBe('#111111');
    expect(getColor(childId)).toBe('#222222');
    expect(getColor(grandChildId)).toBe('#333333');
    expect(getColor(siblingId)).toBe('#444444');
  });
});
