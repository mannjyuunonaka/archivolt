import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { TAG_AVATARS_DIR } from '../paths.ts';
import { db, getDbChangeStamp } from '../db.ts';
import { getErrorMessage } from './utils.ts';
import { scheduleAutoAiIndexing } from '../aiAutoScheduler.ts';
import { invalidateTagPrototypeCache } from '../tagAiSearch.ts';

sharp.cache(false);

const router = express.Router();

interface TagHierarchyMaps {
  parentMap: Map<number, number | null>;
  childrenMap: Map<number, number[]>;
}

function buildTagHierarchyMaps(): TagHierarchyMaps {
  const rows = db.prepare('SELECT id, parent_id FROM tags').all() as Array<{
    id: number;
    parent_id: number | null;
  }>;
  const parentMap = new Map<number, number | null>();
  const childrenMap = new Map<number, number[]>();
  for (const r of rows) {
    const id = Number(r.id);
    const pid = r.parent_id !== null && r.parent_id !== undefined ? Number(r.parent_id) : null;
    parentMap.set(id, pid);
    if (pid !== null) {
      const list = childrenMap.get(pid) ?? [];
      list.push(id);
      childrenMap.set(pid, list);
    }
  }
  return { parentMap, childrenMap };
}

/** Walk strictly upward along parent_id (excludes self, siblings, and other branches) */
function getStrictAncestorTagIds(tagId: number, parentMap: Map<number, number | null>): number[] {
  const ancestors: number[] = [];
  const visited = new Set<number>([tagId]);
  let curr = parentMap.get(tagId) ?? null;
  while (curr !== null && !visited.has(curr)) {
    visited.add(curr);
    ancestors.push(curr);
    curr = parentMap.get(curr) ?? null;
  }
  return ancestors;
}

/** Walk strictly downward along children (excludes self) */
function getStrictDescendantTagIds(tagId: number, childrenMap: Map<number, number[]>): Set<number> {
  const descendants = new Set<number>();
  const stack = [...(childrenMap.get(tagId) ?? [])];
  while (stack.length > 0) {
    const curr = stack.pop()!;
    if (curr === tagId || descendants.has(curr)) continue;
    descendants.add(curr);
    const kids = childrenMap.get(curr);
    if (kids && kids.length > 0) {
      for (const k of kids) {
        if (!descendants.has(k)) stack.push(k);
      }
    }
  }
  return descendants;
}

/**
 * Attach addTagIds to fileIds with hierarchical deduplication:
 * - If a file already has any strict descendant of tagId, skip attaching tagId to that file.
 * - Otherwise, remove all strict ancestors of tagId from that file and attach tagId.
 */
export function attachTagsWithHierarchy(
  fileIds: number[],
  addTagIds: number[],
  hierarchy: TagHierarchyMaps = buildTagHierarchyMaps()
): {
  addedCount: number;
  skippedCount: number;
  removedAncestorsCount: number;
  addedFileIds: number[];
  skippedFileIds: number[];
} {
  if (fileIds.length === 0 || addTagIds.length === 0) {
    return {
      addedCount: 0,
      skippedCount: 0,
      removedAncestorsCount: 0,
      addedFileIds: [],
      skippedFileIds: [],
    };
  }

  const getFileTagsStmt = db.prepare('SELECT tag_id FROM file_tags WHERE file_id = ?');
  const insertStmt = db.prepare('INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)');
  const deleteStmt = db.prepare('DELETE FROM file_tags WHERE file_id = ? AND tag_id = ?');

  const tagInfo = addTagIds.map((tid) => ({
    tid,
    ancestors: getStrictAncestorTagIds(tid, hierarchy.parentMap),
    descendants: getStrictDescendantTagIds(tid, hierarchy.childrenMap),
  }));

  let addedCount = 0;
  let skippedCount = 0;
  let removedAncestorsCount = 0;
  const addedFileIdSet = new Set<number>();
  const skippedFileIdSet = new Set<number>();

  for (const fid of fileIds) {
    const existingRows = getFileTagsStmt.all(fid) as Array<{ tag_id: number }>;
    const currentSet = new Set<number>(existingRows.map((r) => Number(r.tag_id)));
    let fileHadSkip = false;
    let fileHadAdd = false;

    for (const { tid, ancestors, descendants } of tagInfo) {
      let hasDescendant = false;
      for (const existingTid of currentSet) {
        if (descendants.has(existingTid)) {
          hasDescendant = true;
          break;
        }
      }

      if (hasDescendant) {
        fileHadSkip = true;
        continue;
      }

      for (const ancId of ancestors) {
        if (currentSet.has(ancId)) {
          const delRes = deleteStmt.run(fid, ancId);
          if (delRes.changes > 0) {
            removedAncestorsCount += delRes.changes;
          }
          currentSet.delete(ancId);
        }
      }

      const insRes = insertStmt.run(fid, tid);
      if (insRes.changes > 0) {
        fileHadAdd = true;
      }
      currentSet.add(tid);
    }

    if (fileHadAdd) {
      addedCount++;
      addedFileIdSet.add(fid);
    } else if (fileHadSkip) {
      skippedCount++;
      skippedFileIdSet.add(fid);
    }
  }

  return {
    addedCount,
    skippedCount,
    removedAncestorsCount,
    addedFileIds: Array.from(addedFileIdSet),
    skippedFileIds: Array.from(skippedFileIdSet),
  };
}

/**
 * Clean up all existing redundant ancestor tags across the entire file_tags table:
 * If a file has both a tag T and any strict ancestor A of T, remove (file_id, A).
 */
export function cleanupRedundantAncestorFileTags(): { removedCount: number; affectedFiles: number } {
  const hierarchy = buildTagHierarchyMaps();
  const ancestorsCache = new Map<number, number[]>();
  for (const tid of hierarchy.parentMap.keys()) {
    const anc = getStrictAncestorTagIds(tid, hierarchy.parentMap);
    if (anc.length > 0) {
      ancestorsCache.set(tid, anc);
    }
  }

  if (ancestorsCache.size === 0) {
    return { removedCount: 0, affectedFiles: 0 };
  }

  const allPairs = db.prepare('SELECT file_id, tag_id FROM file_tags').all() as Array<{
    file_id: number;
    tag_id: number;
  }>;

  const byFile = new Map<number, number[]>();
  for (const row of allPairs) {
    const fid = Number(row.file_id);
    const tid = Number(row.tag_id);
    const list = byFile.get(fid);
    if (list) {
      list.push(tid);
    } else {
      byFile.set(fid, [tid]);
    }
  }

  const toDelete: Array<[number, number]> = [];
  const affectedFileSet = new Set<number>();

  for (const [fid, tagList] of byFile.entries()) {
    if (tagList.length < 2) continue;
    const tagSet = new Set<number>(tagList);
    const redundantAncestors = new Set<number>();
    for (const tid of tagList) {
      const ancs = ancestorsCache.get(tid);
      if (!ancs) continue;
      for (const a of ancs) {
        if (tagSet.has(a)) {
          redundantAncestors.add(a);
        }
      }
    }
    if (redundantAncestors.size > 0) {
      affectedFileSet.add(fid);
      for (const a of redundantAncestors) {
        toDelete.push([fid, a]);
      }
    }
  }

  if (toDelete.length === 0) {
    return { removedCount: 0, affectedFiles: 0 };
  }

  const deleteStmt = db.prepare('DELETE FROM file_tags WHERE file_id = ? AND tag_id = ?');
  const tx = db.transaction(() => {
    for (const [fid, tid] of toDelete) {
      deleteStmt.run(fid, tid);
    }
  });
  tx();

  return { removedCount: toDelete.length, affectedFiles: affectedFileSet.size };
}

// 3. Batch Tag Assignment / Removal / Move (for drag-and-drop tag move, iPad dock & single view)
/**
 * 指定された fileIds にスタック所属アイテムが含まれる場合、同一 stack_id 配下の全有効メンバーIDへ展開する
 */
function expandFileIdsWithStacks(fileIds: number[]): number[] {
  if (fileIds.length === 0) return [];
  const uniqueInput = Array.from(new Set(fileIds));
  const stackIds = new Set<number>();
  const CHUNK_SIZE = 500;

  for (let i = 0; i < uniqueInput.length; i += CHUNK_SIZE) {
    const chunk = uniqueInput.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(',');
    const rows = db
      .prepare(
        `SELECT DISTINCT stack_id FROM files WHERE id IN (${placeholders}) AND stack_id IS NOT NULL AND is_deleted = 0`
      )
      .all(...chunk) as Array<{ stack_id: number }>;
    for (const r of rows) {
      if (Number.isFinite(r.stack_id) && r.stack_id > 0) {
        stackIds.add(Number(r.stack_id));
      }
    }
  }

  if (stackIds.size === 0) return uniqueInput;

  const expanded = new Set<number>(uniqueInput);
  const stackIdArr = Array.from(stackIds);
  for (let i = 0; i < stackIdArr.length; i += CHUNK_SIZE) {
    const chunk = stackIdArr.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(',');
    const memberRows = db
      .prepare(
        `SELECT id FROM files WHERE stack_id IN (${placeholders}) AND is_deleted = 0`
      )
      .all(...chunk) as Array<{ id: number }>;
    for (const r of memberRows) {
      if (Number.isFinite(r.id) && r.id > 0) {
        expanded.add(Number(r.id));
      }
    }
  }

  return Array.from(expanded);
}

router.post('/media/batch-tags', (req, res) => {
  const {
    fileIds = [],
    addTagIds = [],
    removeTagIds = [],
    removeRecursiveTagIds = [],
    clearAllTags = false,
    expandStacks = false,
  }: {
    fileIds: number[];
    addTagIds?: number[];
    removeTagIds?: number[];
    removeRecursiveTagIds?: number[];
    clearAllTags?: boolean;
    expandStacks?: boolean;
  } = req.body;

  if (!Array.isArray(fileIds) || fileIds.length === 0) {
    res.status(400).json({ error: 'fileIds required' });
    return;
  }

  const rawValidFileIds = fileIds.map(Number).filter((id) => Number.isFinite(id) && id > 0);
  const validFileIds = expandStacks ? expandFileIdsWithStacks(rawValidFileIds) : rawValidFileIds;
  const validAddTagIds = Array.isArray(addTagIds)
    ? addTagIds.map(Number).filter((id) => Number.isFinite(id) && id > 0)
    : [];

  // Expand removeRecursiveTagIds to include any child/descendant tags
  const expandedRemoveIds = new Set<number>(removeTagIds.map(Number));
  if (Array.isArray(removeRecursiveTagIds) && removeRecursiveTagIds.length > 0) {
    const subQuery = db.prepare(`
      WITH RECURSIVE sub(id) AS (
        SELECT ?
        UNION ALL
        SELECT t.id FROM tags t JOIN sub s ON t.parent_id = s.id
      )
      SELECT id FROM sub
    `);
    for (const rootTid of removeRecursiveTagIds) {
      const rows = subQuery.all(Number(rootTid)) as Array<{ id: number }>;
      for (const r of rows) {
        expandedRemoveIds.add(Number(r.id));
      }
    }
  }

  // Ensure we don't remove a tag that we are simultaneously adding
  for (const addId of validAddTagIds) {
    expandedRemoveIds.delete(addId);
  }

  const clearAllStmt = db.prepare('DELETE FROM file_tags WHERE file_id = ?');
  const deleteStmt = db.prepare('DELETE FROM file_tags WHERE file_id = ? AND tag_id = ?');

  let attachResult = {
    addedCount: 0,
    skippedCount: 0,
    removedAncestorsCount: 0,
    addedFileIds: [] as number[],
    skippedFileIds: [] as number[],
  };

  const hierarchy = validAddTagIds.length > 0 ? buildTagHierarchyMaps() : undefined;

  const tx = db.transaction(() => {
    for (const fid of validFileIds) {
      if (clearAllTags) {
        clearAllStmt.run(fid);
      } else {
        for (const tid of expandedRemoveIds) {
          deleteStmt.run(fid, tid);
        }
      }
    }
    if (validAddTagIds.length > 0) {
      attachResult = attachTagsWithHierarchy(validFileIds, validAddTagIds, hierarchy);
    }
  });

  tx();
  invalidateTagPrototypeCache();
  if (attachResult.addedCount > 0) {
    scheduleAutoAiIndexing('tag', 8000);
  }
  res.json({
    ok: true,
    updatedCount: validFileIds.length,
    expandedFileIds: validFileIds,
    ...attachResult,
  });
});

// 3.1 Attach Tag API (Safe additive tag attach for DnD & batch operations)
router.post('/media/attach-tag', (req, res) => {
  const { mediaIds, fileIds, tagId, expandStacks = false } = req.body || {};
  const rawIds = mediaIds ?? fileIds;
  if (!rawIds || !tagId) {
    res.status(400).json({ error: 'Missing mediaIds or tagId' });
    return;
  }

  const ids = Array.isArray(rawIds) ? rawIds.map(Number) : [Number(rawIds)];
  const rawValidIds = ids.filter((id) => Number.isFinite(id) && id > 0);
  const targetTagId = Number(tagId);

  if (rawValidIds.length === 0 || !Number.isFinite(targetTagId)) {
    res.status(400).json({ error: 'Invalid parameters' });
    return;
  }

  const validIds = Boolean(expandStacks) ? expandFileIdsWithStacks(rawValidIds) : rawValidIds;

  try {
    const hierarchy = buildTagHierarchyMaps();
    let result = {
      addedCount: 0,
      skippedCount: 0,
      removedAncestorsCount: 0,
      addedFileIds: [] as number[],
      skippedFileIds: [] as number[],
    };
    const attachTx = db.transaction(() => {
      result = attachTagsWithHierarchy(validIds, [targetTagId], hierarchy);
    });
    attachTx();
    invalidateTagPrototypeCache();
    if (result.addedCount > 0) {
      scheduleAutoAiIndexing('tag', 8000);
    }
    res.json({
      success: true,
      message: 'Tag attached successfully',
      count: result.addedCount,
      expandedFileIds: validIds,
      ...result,
    });
  } catch (error) {
    console.error('Attach tag error:', error);
    res.status(500).json({ error: 'Failed to attach tag' });
  }
});

// 3.2 Single Media Tag Additive API
router.post('/media/:id/tags', (req, res) => {
  const mediaId = Number(req.params.id);
  const { tagId, tagIds = [], expandStacks = false } = req.body || {};
  if (!Number.isFinite(mediaId) || mediaId <= 0) {
    res.status(400).json({ error: 'Invalid media ID' });
    return;
  }

  const targetTagIds: number[] = [];
  if (tagId !== undefined) targetTagIds.push(Number(tagId));
  if (Array.isArray(tagIds)) targetTagIds.push(...tagIds.map(Number));

  const validTagIds = targetTagIds.filter((t) => Number.isFinite(t) && t > 0);
  if (validTagIds.length === 0) {
    res.status(400).json({ error: 'tagId or tagIds required' });
    return;
  }

  const targetIds = Boolean(expandStacks) ? expandFileIdsWithStacks([mediaId]) : [mediaId];

  try {
    const hierarchy = buildTagHierarchyMaps();
    let result = {
      addedCount: 0,
      skippedCount: 0,
      removedAncestorsCount: 0,
      addedFileIds: [] as number[],
      skippedFileIds: [] as number[],
    };
    const attachTx = db.transaction(() => {
      result = attachTagsWithHierarchy(targetIds, validTagIds, hierarchy);
    });
    attachTx();
    invalidateTagPrototypeCache();
    if (result.addedCount > 0) {
      scheduleAutoAiIndexing('tag', 8000);
    }
    res.json({
      success: true,
      attachedCount: result.addedCount,
      expandedFileIds: targetIds,
      ...result,
    });
  } catch (error) {
    console.error('Single media attach tag error:', error);
    res.status(500).json({ error: 'Failed to attach tags' });
  }
});

let tagsListCache: { stamp: string; tags: unknown[] } | null = null;

// 8. Tags API (Hierarchical Tags + Recursive File Counts + Pinning)
router.get('/tags', (req, res) => {
  try {
    const isLightweight = req.query.lightweight === '1' || req.query.lightweight === 'true';

    // If lightweight mode is requested, return metadata only for ultra-fast initial paint
    if (isLightweight) {
      const tags = db
        .prepare(`
          SELECT t.*, 
                 f.thumbnail_path, 
                 COALESCE(f.content_hash, f.file_hash) AS file_hash_val,
                 0 AS direct_count, 
                 0 AS recursive_count
          FROM tags t
          LEFT JOIN files f ON f.id = t.thumbnail_file_id
          ORDER BY t.sort_order ASC, t.name ASC
        `)
        .all();
      return res.json({ tags });
    }

    const dbStamp = getDbChangeStamp();
    if (tagsListCache && tagsListCache.stamp === dbStamp) {
      return res.json({ tags: tagsListCache.tags });
    }

    // High performance tags fetch with single-pass file_tags aggregation
    const tags = db
      .prepare(`
        SELECT t.*,
               f.thumbnail_path,
               COALESCE(f.content_hash, f.file_hash) AS file_hash_val
        FROM tags t
        LEFT JOIN files f ON f.id = t.thumbnail_file_id
        ORDER BY t.sort_order ASC, t.name ASC
      `)
      .all() as Array<{
        id: number;
        name: string;
        parent_id: number | null;
        color: string;
        is_pinned: number;
        is_category?: number;
        thumbnail_file_id: number | null;
        custom_avatar_path?: string | null;
        avatar_updated_at?: number | null;
        thumbnail_path: string | null;
        file_hash_val: string | null;
        sort_order: number;
        sort_rule?: string;
        pin_position?: string;
        hide_unclassified_badge?: number;
        created_at: string;
      }>;

    // Get trashed file IDs via idx_files_deleted (typically very small) so we can scan file_tags covering index directly without 400k random table JOIN lookups
    const deletedRows = db
      .prepare('SELECT id FROM files WHERE is_deleted = 1')
      .all() as Array<{ id: number }>;
    const deletedSet = deletedRows.length > 0 ? new Set(deletedRows.map((d) => d.id)) : null;

    const fileTagRows = db
      .prepare('SELECT tag_id, file_id FROM file_tags')
      .all() as Array<{ tag_id: number; file_id: number }>;

    // Map: tagId -> Set<fileId>
    const tagFilesMap = new Map<number, Set<number>>();
    for (const r of fileTagRows) {
      if (deletedSet && deletedSet.has(r.file_id)) continue;
      let s = tagFilesMap.get(r.tag_id);
      if (!s) {
        s = new Set<number>();
        tagFilesMap.set(r.tag_id, s);
      }
      s.add(r.file_id);
    }

    // Map: parentId -> childIds[]
    const childrenMap = new Map<number, number[]>();
    for (const t of tags) {
      if (t.parent_id) {
        let arr = childrenMap.get(t.parent_id);
        if (!arr) {
          arr = [];
          childrenMap.set(t.parent_id, arr);
        }
        arr.push(t.id);
      }
    }

    // Helper: collect all descendant tag ids for recursive count (cycle-safe)
    const getDescendants = (rootId: number): number[] => {
      const seen = new Set<number>([rootId]);
      const result = [rootId];
      const q = [rootId];
      while (q.length > 0) {
        const cur = q.pop()!;
        const kids = childrenMap.get(cur);
        if (kids) {
          for (const kid of kids) {
            if (seen.has(kid)) continue;
            seen.add(kid);
            result.push(kid);
            q.push(kid);
          }
        }
      }
      return result;
    };

    const enrichedTags = tags.map((t) => {
      const directSet = tagFilesMap.get(t.id);
      const direct_count = directSet ? directSet.size : 0;
      const desc = getDescendants(t.id);
      let recursive_count = direct_count;
      if (desc.length > 1) {
        const unionSet = new Set<number>();
        for (const dt of desc) {
          const s = tagFilesMap.get(dt);
          if (s) {
            for (const fid of s) unionSet.add(fid);
          }
        }
        recursive_count = unionSet.size;
      }
      const thumbUrl = t.custom_avatar_path
        ? `/tag-avatars/${t.custom_avatar_path}?v=${t.avatar_updated_at || ''}`
        : t.thumbnail_path
        ? `/thumbnails/${t.thumbnail_path}`
        : t.file_hash_val
        ? `/thumbnails/${t.file_hash_val}.webp`
        : t.thumbnail_file_id
        ? `/api/media/${t.thumbnail_file_id}/thumbnail`
        : null;

      return {
        ...t,
        thumbnail_url: thumbUrl,
        direct_count,
        recursive_count,
      };
    });

    tagsListCache = { stamp: dbStamp, tags: enrichedTags };
    res.json({ tags: enrichedTags });
  } catch (err) {
    console.error('[API] /api/tags error:', err);
    res.status(500).json({ error: String(err) });
  }
});

router.post('/tags', (req, res) => {
  const {
    name,
    parent_id = null,
    color = '#3b82f6',
    is_pinned = false,
    is_category = false,
    is_exclusive = false,
    sort_rule = 'manual',
    pin_position = 'none',
    hide_unclassified_badge,
  }: {
    name: string;
    parent_id?: number | null;
    color?: string;
    is_pinned?: boolean;
    is_category?: boolean;
    is_exclusive?: boolean;
    sort_rule?: string;
    pin_position?: string;
    hide_unclassified_badge?: boolean | number;
  } = req.body;

  if (!name || !name.trim()) {
    res.status(400).json({ error: 'タグ名を入力してください' });
    return;
  }

  const validSortRules = ['manual', 'name-asc', 'name-desc', 'count-desc', 'count-asc'];
  const sanitizedSortRule = validSortRules.includes(sort_rule) ? sort_rule : 'manual';
  const validPinPositions = ['none', 'top', 'bottom'];
  const sanitizedPinPosition = validPinPositions.includes(pin_position) ? pin_position : 'none';
  const initialHideUnclassifiedBadge =
    hide_unclassified_badge !== undefined ? (hide_unclassified_badge ? 1 : 0) : 1;

  const info = db
    .prepare(
      'INSERT INTO tags (name, parent_id, color, is_pinned, is_category, is_exclusive, sort_rule, pin_position, hide_unclassified_badge) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      name.trim(),
      parent_id || null,
      color,
      is_pinned ? 1 : 0,
      is_category ? 1 : 0,
      is_exclusive ? 1 : 0,
      sanitizedSortRule,
      sanitizedPinPosition,
      initialHideUnclassifiedBadge
    );

  const created = db.prepare('SELECT * FROM tags WHERE id = ?').get(info.lastInsertRowid);
  res.json({ tag: created });
});

router.patch('/tags/:id', (req, res) => {
  const tagId = Number(req.params.id);
  const {
    name,
    parent_id,
    color,
    is_pinned,
    is_category,
    is_exclusive,
    sort_order,
    thumbnail_file_id,
    sort_rule,
    pin_position,
    hide_unclassified_badge,
  } = req.body;

  // Prevent circular parent assignment
  if (parent_id !== undefined && parent_id !== null) {
    if (Number(parent_id) === tagId) {
      res.status(400).json({ error: '自分自身を親タグには設定できません' });
      return;
    }
    const descendants = db
      .prepare(`
        WITH RECURSIVE sub(id) AS (
          SELECT ?
          UNION ALL
          SELECT t.id FROM tags t JOIN sub s ON t.parent_id = s.id
        )
        SELECT id FROM sub
      `)
      .all(tagId) as Array<{ id: number }>;
    if (descendants.some((d) => d.id === Number(parent_id))) {
      res.status(400).json({ error: '子孫タグを親タグに設定することはできません' });
      return;
    }
  }

  const current = db.prepare('SELECT * FROM tags WHERE id = ?').get(tagId) as
    | {
        id: number;
        name: string;
        parent_id: number | null;
        color: string;
        is_pinned: number;
        is_category: number;
        is_exclusive?: number;
        thumbnail_file_id: number | null;
        sort_order: number;
        sort_rule?: string;
        pin_position?: string;
        hide_unclassified_badge?: number;
        created_at: string;
      }
    | undefined;
  if (!current) {
    res.status(404).json({ error: 'Tag not found' });
    return;
  }

  const validSortRules = ['manual', 'name-asc', 'name-desc', 'count-desc', 'count-asc'];
  const nextSortRule =
    sort_rule !== undefined && validSortRules.includes(sort_rule)
      ? sort_rule
      : current.sort_rule || 'manual';

  const validPinPositions = ['none', 'top', 'bottom'];
  const nextPinPosition =
    pin_position !== undefined && validPinPositions.includes(pin_position)
      ? pin_position
      : current.pin_position || 'none';

  const nextThumbnailFileId =
    thumbnail_file_id !== undefined
      ? (thumbnail_file_id === null || thumbnail_file_id === 0 ? null : Number(thumbnail_file_id))
      : current.thumbnail_file_id;

  const nextHideUnclassifiedBadge =
    hide_unclassified_badge !== undefined
      ? hide_unclassified_badge
        ? 1
        : 0
      : (current.hide_unclassified_badge ?? 1);

  // thumbnail_file_id が明示的に解除された場合はカスタムアバターもクリア
  const shouldClearCustomAvatar = thumbnail_file_id === null || thumbnail_file_id === 0;

  if (shouldClearCustomAvatar) {
    db.prepare(`
      UPDATE tags
      SET name = ?, parent_id = ?, color = ?, is_pinned = ?, is_category = ?, is_exclusive = ?, sort_order = ?, sort_rule = ?, pin_position = ?, hide_unclassified_badge = ?, thumbnail_file_id = NULL, custom_avatar_path = NULL, avatar_updated_at = NULL
      WHERE id = ?
    `).run(
      name !== undefined ? String(name).trim() : current.name,
      parent_id !== undefined ? parent_id : current.parent_id,
      color !== undefined ? color : current.color,
      is_pinned !== undefined ? (is_pinned ? 1 : 0) : current.is_pinned,
      is_category !== undefined ? (is_category ? 1 : 0) : (current.is_category ?? 0),
      is_exclusive !== undefined ? (is_exclusive ? 1 : 0) : (current.is_exclusive ?? 0),
      sort_order !== undefined ? Number(sort_order) : current.sort_order,
      nextSortRule,
      nextPinPosition,
      nextHideUnclassifiedBadge,
      tagId
    );
  } else {
    db.prepare(`
      UPDATE tags
      SET name = ?, parent_id = ?, color = ?, is_pinned = ?, is_category = ?, is_exclusive = ?, sort_order = ?, sort_rule = ?, pin_position = ?, hide_unclassified_badge = ?, thumbnail_file_id = ?
      WHERE id = ?
    `).run(
      name !== undefined ? String(name).trim() : current.name,
      parent_id !== undefined ? parent_id : current.parent_id,
      color !== undefined ? color : current.color,
      is_pinned !== undefined ? (is_pinned ? 1 : 0) : current.is_pinned,
      is_category !== undefined ? (is_category ? 1 : 0) : (current.is_category ?? 0),
      is_exclusive !== undefined ? (is_exclusive ? 1 : 0) : (current.is_exclusive ?? 0),
      sort_order !== undefined ? Number(sort_order) : current.sort_order,
      nextSortRule,
      nextPinPosition,
      nextHideUnclassifiedBadge,
      nextThumbnailFileId,
      tagId
    );
  }

  invalidateTagPrototypeCache();

  interface TagJoinedRow {
    id: number;
    name: string;
    parent_id: number | null;
    color: string;
    is_pinned: number;
    is_category?: number;
    thumbnail_file_id: number | null;
    custom_avatar_path?: string | null;
    avatar_updated_at?: number | null;
    thumbnail_path?: string | null;
    file_hash_val?: string | null;
    thumbnail_url?: string | null;
    sort_order: number;
    sort_rule?: string;
    pin_position?: string;
    created_at: string;
  }

  const updated = db
    .prepare(`
    SELECT t.*, 
           f.thumbnail_path,
           COALESCE(f.content_hash, f.file_hash) AS file_hash_val
    FROM tags t
    LEFT JOIN files f ON f.id = t.thumbnail_file_id
    WHERE t.id = ?
  `)
    .get(tagId) as TagJoinedRow | undefined;

  if (updated) {
    updated.thumbnail_url = updated.custom_avatar_path
      ? `/tag-avatars/${updated.custom_avatar_path}?v=${updated.avatar_updated_at || ''}`
      : updated.thumbnail_path
      ? `/thumbnails/${updated.thumbnail_path}`
      : updated.file_hash_val
      ? `/thumbnails/${updated.file_hash_val}.webp`
      : updated.thumbnail_file_id
      ? `/api/media/${updated.thumbnail_file_id}/thumbnail`
      : null;
  }

  res.json({ tag: updated });
});

// タグのトリミングアバター画像保存
router.post('/tags/:id/avatar', async (req, res) => {
  const tagId = Number(req.params.id);
  if (!Number.isInteger(tagId) || tagId <= 0) {
    res.status(400).json({ error: 'Invalid tag ID' });
    return;
  }
  const { image_base64, thumbnail_file_id, color } = req.body;

  if (!image_base64 || typeof image_base64 !== 'string') {
    res.status(400).json({ error: '画像データが不足しています' });
    return;
  }

  try {
    const base64Data = image_base64.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64Data, 'base64');

    const avatarFilename = `tag_${tagId}.webp`;
    const avatarPath = path.join(TAG_AVATARS_DIR, avatarFilename);

    // Windows でのファイル排他ロック (EPERM / EBUSY) を回避するため toBuffer() 経由で書き込み
    const avatarOutBuf = await sharp(buffer, { failOn: 'none' })
      .resize(256, 256, { fit: 'cover' })
      .webp({ quality: 90 })
      .toBuffer();
    await fs.promises.writeFile(avatarPath, avatarOutBuf);

    const now = Date.now();
    const targetFileId = thumbnail_file_id ? Number(thumbnail_file_id) : null;
    const targetColor = color && typeof color === 'string' && color.trim() ? color.trim() : null;

    db.prepare(`
      UPDATE tags
      SET custom_avatar_path = ?,
          avatar_updated_at = ?,
          thumbnail_file_id = COALESCE(?, thumbnail_file_id),
          color = COALESCE(?, color)
      WHERE id = ?
    `).run(avatarFilename, now, targetFileId, targetColor, tagId);

    const updated = db
      .prepare(`
      SELECT t.*,
             f.thumbnail_path,
             COALESCE(f.content_hash, f.file_hash) AS file_hash_val
      FROM tags t
      LEFT JOIN files f ON f.id = t.thumbnail_file_id
      WHERE t.id = ?
    `)
      .get(tagId) as
      | (Record<string, unknown> & { custom_avatar_path?: string | null; thumbnail_url?: string | null })
      | undefined;

    if (updated) {
      updated.thumbnail_url = `/tag-avatars/${updated.custom_avatar_path}?v=${now}`;
    }

    res.json({ tag: updated });
  } catch (err) {
    console.error('[API] /api/tags/:id/avatar error:', err);
    res.status(500).json({ error: 'アバター画像の保存に失敗しました' });
  }
});

// タグのトリミングアバター画像削除
router.delete('/tags/:id/avatar', async (req, res) => {
  const tagId = Number(req.params.id);
  if (!Number.isInteger(tagId) || tagId <= 0) {
    res.status(400).json({ error: 'Invalid tag ID' });
    return;
  }
  try {
    const avatarFilename = `tag_${tagId}.webp`;
    const avatarPath = path.join(TAG_AVATARS_DIR, avatarFilename);
    if (fs.existsSync(avatarPath)) {
      try {
        await fs.promises.unlink(avatarPath);
      } catch {}
    }

    db.prepare(`
      UPDATE tags
      SET custom_avatar_path = NULL,
          avatar_updated_at = NULL,
          thumbnail_file_id = NULL
      WHERE id = ?
    `).run(tagId);

    const updated = db.prepare('SELECT * FROM tags WHERE id = ?').get(tagId) as
      | (Record<string, unknown> & { thumbnail_url?: string | null })
      | undefined;
    if (updated) {
      updated.thumbnail_url = null;
    }

    res.json({ tag: updated });
  } catch (err) {
    console.error('[API] DELETE /api/tags/:id/avatar error:', err);
    res.status(500).json({ error: 'アバター画像の削除に失敗しました' });
  }
});

router.delete('/tags/:id', (req, res) => {
  const tagId = Number(req.params.id);
  // 子タグ保護のため、明示的に 'false' が指定されない限りデフォルト true
  const keepChildren = req.query.keepChildren !== 'false';

  let affectedFileIds: number[] = [];
  let affectedChildIds: number[] = [];

  try {
    const tx = db.transaction(() => {
      // 削除前の紐付けと子タグを記録（Undo復元用）
      const ftRows = db
        .prepare('SELECT file_id FROM file_tags WHERE tag_id = ?')
        .all(tagId) as Array<{ file_id: number }>;
      affectedFileIds = ftRows.map((r) => r.file_id);

      const childRows = db
        .prepare('SELECT id FROM tags WHERE parent_id = ?')
        .all(tagId) as Array<{ id: number }>;
      affectedChildIds = childRows.map((r) => r.id);

      if (keepChildren) {
        const current = db.prepare('SELECT parent_id FROM tags WHERE id = ?').get(tagId) as
          | { parent_id: number | null }
          | undefined;
        if (current) {
          db.prepare('UPDATE tags SET parent_id = ? WHERE parent_id = ?').run(
            current.parent_id,
            tagId
          );
        }
      }
      db.prepare('DELETE FROM tags WHERE id = ?').run(tagId);
    });
    tx();
    res.json({ ok: true, fileIds: affectedFileIds, childIds: affectedChildIds });
  } catch (err) {
    console.error('[API] /api/tags/:id delete error:', err);
    res.status(500).json({ error: 'Failed to delete tag' });
  }
});

// 8a-2. Restore Deleted Tag with Exact Original ID & File Bindings (Undo Support)
router.post('/tags/restore', (req, res) => {
  const { tag, fileIds = [], childIds = [] } = req.body || {};
  if (!tag || !tag.id || !tag.name) {
    res.status(400).json({ error: 'tag object with id and name required' });
    return;
  }
  try {
    const tx = db.transaction(() => {
      // 元のID、名前、親ID、色、ピン留め、並び順で完全復元
      db.prepare(`
        INSERT OR REPLACE INTO tags (id, name, parent_id, color, is_pinned, sort_order, hide_unclassified_badge)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        Number(tag.id),
        String(tag.name),
        tag.parent_id !== undefined && tag.parent_id !== null ? Number(tag.parent_id) : null,
        tag.color || '#3b82f6',
        tag.is_pinned ? 1 : 0,
        Number(tag.sort_order ?? 0),
        tag.hide_unclassified_badge !== undefined ? (tag.hide_unclassified_badge ? 1 : 0) : 1
      );

      // 子タグの親IDを復元
      if (Array.isArray(childIds) && childIds.length > 0) {
        const updateChildStmt = db.prepare('UPDATE tags SET parent_id = ? WHERE id = ?');
        for (const cid of childIds) {
          updateChildStmt.run(Number(tag.id), Number(cid));
        }
      }

      // メディアとの紐付け（file_tags）も復元
      if (Array.isArray(fileIds) && fileIds.length > 0) {
        const insertFt = db.prepare('INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)');
        for (const fid of fileIds) {
          insertFt.run(Number(fid), Number(tag.id));
        }
      }
    });
    tx();

    const restored = db.prepare('SELECT * FROM tags WHERE id = ?').get(tag.id);
    res.json({ ok: true, tag: restored });
  } catch (err) {
    console.error('[API] /api/tags/restore error:', err);
    res.status(500).json({ error: 'Failed to restore tag' });
  }
});

// 8b. Batch Reorder / Reparent Tags (for Tag Management Dedicated Page)
router.post('/tags/reorder', (req, res) => {
  const {
    updates = [],
  }: {
    updates: Array<{ id: number; parent_id?: number | null; sort_order: number }>;
  } = req.body || {};

  if (!Array.isArray(updates) || updates.length === 0) {
    res.status(400).json({ error: 'updates array required' });
    return;
  }

  const getTagStmt = db.prepare('SELECT id, parent_id, sort_order FROM tags WHERE id = ?');
  const checkDescStmt = db.prepare(`
    WITH RECURSIVE sub(id) AS (
      SELECT ?
      UNION ALL
      SELECT t.id FROM tags t JOIN sub s ON t.parent_id = s.id
    )
    SELECT id FROM sub
  `);
  const updateBothStmt = db.prepare(
    'UPDATE tags SET parent_id = ?, sort_order = ? WHERE id = ?'
  );
  const updateSortStmt = db.prepare('UPDATE tags SET sort_order = ? WHERE id = ?');

  try {
    const tx = db.transaction(() => {
      for (const item of updates) {
        const tagId = Number(item.id);
        const current = getTagStmt.get(tagId) as
          | { id: number; parent_id: number | null; sort_order: number }
          | undefined;
        if (!current) continue;

        if (item.parent_id !== undefined) {
          const nextParent = item.parent_id === null ? null : Number(item.parent_id);
          if (nextParent !== null) {
            if (nextParent === tagId) {
              throw new Error('自分自身を親タグには設定できません');
            }
            const descendants = checkDescStmt.all(tagId) as Array<{ id: number }>;
            if (descendants.some((d) => d.id === nextParent)) {
              throw new Error('子孫タグを親タグに設定することはできません');
            }
          }
          updateBothStmt.run(nextParent, Number(item.sort_order ?? 0), tagId);
        } else {
          updateSortStmt.run(Number(item.sort_order ?? 0), tagId);
        }
      }
    });
    tx();
    res.json({ ok: true, count: updates.length });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// 8c. Batch Delete Tags (with option to keep & promote child tags)
router.post('/tags/batch-delete', (req, res) => {
  const {
    tagIds = [],
    keepChildren = true,
  }: { tagIds: number[]; keepChildren?: boolean } = req.body || {};

  if (!Array.isArray(tagIds) || tagIds.length === 0) {
    res.status(400).json({ error: 'tagIds required' });
    return;
  }

  const getParentStmt = db.prepare('SELECT parent_id FROM tags WHERE id = ?');
  const promoteChildrenStmt = db.prepare(
    'UPDATE tags SET parent_id = ? WHERE parent_id = ?'
  );
  const deleteStmt = db.prepare('DELETE FROM tags WHERE id = ?');

  const tx = db.transaction(() => {
    for (const rawId of tagIds) {
      const tid = Number(rawId);
      if (keepChildren) {
        const row = getParentStmt.get(tid) as { parent_id: number | null } | undefined;
        if (row !== undefined) {
          promoteChildrenStmt.run(row.parent_id, tid);
        }
      }
      deleteStmt.run(tid);
    }
  });
  tx();

  res.json({ ok: true, deletedCount: tagIds.length });
});

// 8d. Merge Tags (move all media & child tags from sourceTagIds into targetTagId, then delete sourceTagIds)
router.post('/tags/merge', (req, res) => {
  const {
    sourceTagIds = [],
    targetTagId,
  }: { sourceTagIds: number[]; targetTagId: number } = req.body || {};

  const targetId = Number(targetTagId);
  const sources = (Array.isArray(sourceTagIds) ? sourceTagIds : [])
    .map(Number)
    .filter((id) => !isNaN(id) && id > 0 && id !== targetId);

  if (!targetId || sources.length === 0) {
    res.status(400).json({ error: '統合元タグと統合先タグを指定してください' });
    return;
  }

  try {
    // 1. Check if target tag exists
    const targetTag = db.prepare('SELECT id, name FROM tags WHERE id = ?').get(targetId) as
      | { id: number; name: string }
      | undefined;
    if (!targetTag) {
      res.status(404).json({ error: '統合先のタグが存在しません' });
      return;
    }

    // 2. Validate existing source tags
    const placeholders = sources.map(() => '?').join(',');
    const existingSources = db
      .prepare(`SELECT id, name FROM tags WHERE id IN (${placeholders})`)
      .all(...sources) as Array<{ id: number; name: string }>;

    if (existingSources.length === 0) {
      res.status(404).json({ error: '有効な統合元タグが見つかりません' });
      return;
    }

    const validSourceIds = existingSources.map((s) => s.id);
    const validPlaceholders = validSourceIds.map(() => '?').join(',');

    let affectedMediaCount = 0;

    const tx = db.transaction(() => {
      // 3. Find all media associated with any of the source tags
      const affectedMedia = db
        .prepare(`SELECT DISTINCT file_id FROM file_tags WHERE tag_id IN (${validPlaceholders})`)
        .all(...validSourceIds) as Array<{ file_id: number }>;

      affectedMediaCount = affectedMedia.length;

      // 4. Attach target tag to affected media (INSERT OR IGNORE to prevent duplicate primary key violation)
      const insertStmt = db.prepare('INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)');
      for (const { file_id } of affectedMedia) {
        insertStmt.run(file_id, targetId);
      }

      // 5. Remove media associations for source tags
      db.prepare(`DELETE FROM file_tags WHERE tag_id IN (${validPlaceholders})`).run(...validSourceIds);

      // 6. Reparent child tags of source tags to target tag (prevent self-reference or cycles)
      db.prepare(`
        UPDATE tags
        SET parent_id = ?
        WHERE parent_id IN (${validPlaceholders}) AND id != ?
      `).run(targetId, ...validSourceIds, targetId);

      // 7. Delete source tags
      db.prepare(`DELETE FROM tags WHERE id IN (${validPlaceholders})`).run(...validSourceIds);
    });

    tx();
    invalidateTagPrototypeCache();

    res.json({
      success: true,
      ok: true,
      message: 'Tags merged successfully',
      mergedCount: validSourceIds.length,
      targetTagId: targetId,
      targetTagName: targetTag.name,
      affectedMediaCount,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[API] /api/tags/merge error:', err);
    res.status(500).json({ error: message || 'タグの統合に失敗しました' });
  }
});

// 8e. Bulk Duplicate Tag Merge (merges dispersed same-name tags into a single target tag, reparenting children to grandparent)
router.post(['/tags/bulk-merge', '/tags/bulk-duplicate-merge'], (req, res) => {
  const {
    sourceTagIds = [],
    targetTagId,
    reparentChildrenToGrandparent = true,
  }: {
    sourceTagIds: number[];
    targetTagId: number;
    reparentChildrenToGrandparent?: boolean;
  } = req.body || {};

  const targetId = Number(targetTagId);
  const sources = (Array.isArray(sourceTagIds) ? sourceTagIds : [])
    .map(Number)
    .filter((id) => !isNaN(id) && id > 0 && id !== targetId);

  if (!targetId || sources.length === 0) {
    res.status(400).json({ error: '統合元タグと統合先タグを指定してください' });
    return;
  }

  try {
    const targetTag = db.prepare('SELECT id, name FROM tags WHERE id = ?').get(targetId) as
      | { id: number; name: string }
      | undefined;
    if (!targetTag) {
      res.status(404).json({ error: '統合先のタグが存在しません' });
      return;
    }

    const placeholders = sources.map(() => '?').join(',');
    const existingSources = db
      .prepare(`SELECT id, name, parent_id FROM tags WHERE id IN (${placeholders})`)
      .all(...sources) as Array<{ id: number; name: string; parent_id: number | null }>;

    if (existingSources.length === 0) {
      res.status(404).json({ error: '有効な統合元タグが見つかりません' });
      return;
    }

    const validSourceIds = existingSources.map((s) => s.id);
    const validPlaceholders = validSourceIds.map(() => '?').join(',');
    let affectedMediaCount = 0;
    let promotedChildrenCount = 0;

    const tx = db.transaction(() => {
      // 1. Reparent children of each source tag
      const reparentStmt = db.prepare('UPDATE tags SET parent_id = ? WHERE parent_id = ? AND id != ?');
      for (const src of existingSources) {
        if (reparentChildrenToGrandparent) {
          // 子タグを祖父（親の親）へ昇格
          const info = reparentStmt.run(src.parent_id, src.id, targetId);
          promotedChildrenCount += info.changes;
        } else {
          // 統合先タグの下へ移動
          const info = reparentStmt.run(targetId, src.id, targetId);
          promotedChildrenCount += info.changes;
        }
      }

      // 2. Find all media associated with source tags
      const affectedMedia = db
        .prepare(`SELECT DISTINCT file_id FROM file_tags WHERE tag_id IN (${validPlaceholders})`)
        .all(...validSourceIds) as Array<{ file_id: number }>;

      affectedMediaCount = affectedMedia.length;

      // 3. Attach target tag to affected media
      const insertStmt = db.prepare('INSERT OR IGNORE INTO file_tags (file_id, tag_id) VALUES (?, ?)');
      for (const { file_id } of affectedMedia) {
        insertStmt.run(file_id, targetId);
      }

      // 4. Remove associations from source tags
      db.prepare(`DELETE FROM file_tags WHERE tag_id IN (${validPlaceholders})`).run(...validSourceIds);

      // 5. Delete source tags
      db.prepare(`DELETE FROM tags WHERE id IN (${validPlaceholders})`).run(...validSourceIds);
    });

    tx();
    invalidateTagPrototypeCache();

    res.json({
      success: true,
      ok: true,
      message: '同名タグの一括統合が完了しました',
      mergedCount: validSourceIds.length,
      targetTagId: targetId,
      targetTagName: targetTag.name,
      affectedMediaCount,
      promotedChildrenCount,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[API] /api/tags/bulk-merge error:', err);
    res.status(500).json({ error: message || '同名タグの一括統合に失敗しました' });
  }
});

interface TagPresetRow {
  id: number;
  name: string;
  tag_ids: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

// 9.5 Tag Presets API (Pinned Tag Sets / 分類プリセット)
router.get('/tag-presets', (_req, res) => {
  try {
    // 初回データが空ならデフォルトの体型分類プリセットを登録
    const countRow = db.prepare('SELECT COUNT(*) as count FROM tag_presets').get() as { count: number };
    if (countRow.count === 0) {
      const seedTags = db.prepare("SELECT id FROM tags WHERE parent_id = 1359 AND name IN ('大', '中', '小', '男の娘') ORDER BY id ASC").all() as Array<{ id: number }>;
      const seedIds = seedTags.length > 0 ? seedTags.map(t => t.id) : [254, 255, 256, 257];
      db.prepare(`
        INSERT INTO tag_presets (name, tag_ids, sort_order)
        VALUES (?, ?, 0)
      `).run('体型（大・中・小）', JSON.stringify(seedIds));
    }

    const rows = db
      .prepare('SELECT * FROM tag_presets ORDER BY sort_order ASC, id ASC')
      .all() as TagPresetRow[];

    const presets = rows.map((r) => ({
      ...r,
      tag_ids: JSON.parse(r.tag_ids || '[]') as number[],
    }));

    res.json({ presets });
  } catch (err: unknown) {
    console.error('[API] /api/tag-presets GET error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/tag-presets', (req, res) => {
  try {
    const { name, tag_ids, sort_order } = req.body || {};
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'プリセット名を入力してください' });
    }

    let finalTagIds: number[] = [];
    if (Array.isArray(tag_ids)) {
      finalTagIds = tag_ids.map(Number).filter((n) => !isNaN(n));
    } else {
      // 指定がない場合は現在のピン留めタグを自動抽出
      const currentPinned = db.prepare('SELECT id FROM tags WHERE is_pinned = 1 AND is_category = 0 ORDER BY sort_order ASC, id ASC').all() as Array<{ id: number }>;
      finalTagIds = currentPinned.map((t) => t.id);
    }

    const maxOrder = db
      .prepare('SELECT MAX(sort_order) as max_order FROM tag_presets')
      .get() as { max_order: number | null } | undefined;
    const nextOrder = sort_order !== undefined ? Number(sort_order) : ((maxOrder?.max_order ?? 0) + 10);

    const info = db.prepare(`
      INSERT INTO tag_presets (name, tag_ids, sort_order, updated_at)
      VALUES (?, ?, ?, datetime('now'))
    `).run(String(name).trim(), JSON.stringify(finalTagIds), nextOrder);

    const created = db
      .prepare('SELECT * FROM tag_presets WHERE id = ?')
      .get(info.lastInsertRowid) as TagPresetRow | undefined;
    res.json({
      success: true,
      preset: created
        ? {
            ...created,
            tag_ids: JSON.parse(created.tag_ids || '[]'),
          }
        : null,
    });
  } catch (err: unknown) {
    console.error('[API] /api/tag-presets POST error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.patch('/tag-presets/:id', (req, res) => {
  try {
    const id = Number(req.params.id);
    const { name, tag_ids, sort_order } = req.body || {};
    const existing = db.prepare('SELECT * FROM tag_presets WHERE id = ?').get(id) as
      | TagPresetRow
      | undefined;
    if (!existing) {
      return res.status(404).json({ error: 'プリセットが見つかりません' });
    }

    const newName = name !== undefined ? String(name).trim() : existing.name;
    const newTagIds = tag_ids !== undefined
      ? JSON.stringify(Array.isArray(tag_ids) ? tag_ids.map(Number).filter((n: number) => !isNaN(n)) : [])
      : existing.tag_ids;
    const newOrder = sort_order !== undefined ? Number(sort_order) : existing.sort_order;

    db.prepare(`
      UPDATE tag_presets
      SET name = ?, tag_ids = ?, sort_order = ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(newName, newTagIds, newOrder, id);

    const updated = db.prepare('SELECT * FROM tag_presets WHERE id = ?').get(id) as
      | TagPresetRow
      | undefined;
    res.json({
      success: true,
      preset: updated
        ? {
            ...updated,
            tag_ids: JSON.parse(updated.tag_ids || '[]'),
          }
        : null,
    });
  } catch (err: unknown) {
    console.error('[API] /api/tag-presets PATCH error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.delete('/tag-presets/:id', (req, res) => {
  try {
    const id = Number(req.params.id);
    db.prepare('DELETE FROM tag_presets WHERE id = ?').run(id);
    res.json({ success: true });
  } catch (err: unknown) {
    console.error('[API] /api/tag-presets DELETE error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/tag-presets/:id/apply', (req, res) => {
  try {
    const id = Number(req.params.id);
    const preset = db.prepare('SELECT * FROM tag_presets WHERE id = ?').get(id) as
      | TagPresetRow
      | undefined;
    if (!preset) {
      return res.status(404).json({ error: 'プリセットが見つかりません' });
    }

    const tagIds: number[] = JSON.parse(preset.tag_ids || '[]');

    const applyTx = db.transaction(() => {
      // 全ピン留めを一旦解除
      db.prepare('UPDATE tags SET is_pinned = 0 WHERE is_pinned != 0').run();

      // プリセットに含まれるタグをピン留めに一括設定
      if (tagIds.length > 0) {
        const placeholders = tagIds.map(() => '?').join(',');
        db.prepare(`UPDATE tags SET is_pinned = 1 WHERE id IN (${placeholders})`).run(...tagIds);
      }
    });

    applyTx();

    res.json({
      success: true,
      preset: {
        ...preset,
        tag_ids: tagIds,
      },
      appliedCount: tagIds.length,
    });
  } catch (err: unknown) {
    console.error('[API] /api/tag-presets/:id/apply error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

router.post('/tag-presets/clear-pins', (_req, res) => {
  try {
    db.prepare('UPDATE tags SET is_pinned = 0 WHERE is_pinned != 0').run();
    res.json({ success: true });
  } catch (err: unknown) {
    console.error('[API] /api/tag-presets/clear-pins error:', err);
    res.status(500).json({ error: getErrorMessage(err) });
  }
});

export default router;
