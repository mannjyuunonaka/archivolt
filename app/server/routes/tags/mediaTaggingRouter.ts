import express from 'express';
import { db } from '../../db.ts';
import {
  chunkArray,
  parsePositiveInt,
  SQL_IN_CHUNK_SIZE,
} from '../utils.ts';
import { scheduleAutoAiIndexing } from '../../aiAutoScheduler.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';
import {
  attachTagsWithHierarchy,
  buildTagHierarchyMaps,
  filterExistingFileIds,
  getExistingTagIds,
  getSubtreeTagIdsSql,
  invalidateAllTagAiCaches,
  parseUniquePositiveIntIds,
} from './hierarchyService.ts';

const router = express.Router();

/**
 * 指定された fileIds にスタック所属アイテムが含まれる場合、同一 stack_id 配下の全有効メンバーIDへ展開する
 */
function expandFileIdsWithStacks(fileIds: number[]): number[] {
  if (fileIds.length === 0) return [];
  const uniqueInput = Array.from(new Set(fileIds));
  const stackIds = new Set<number>();

  for (const chunk of chunkArray(uniqueInput, SQL_IN_CHUNK_SIZE)) {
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
  for (const chunk of chunkArray(stackIdArr, SQL_IN_CHUNK_SIZE)) {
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

// 3. Batch Tag Assignment / Removal / Move (for drag-and-drop tag move, iPad dock & single view)
router.post('/media/batch-tags', (req, res) => {
  const locale = resolveRequestLocale(req);
  const {
    fileIds = [],
    addTagIds = [],
    removeTagIds = [],
    removeRecursiveTagIds = [],
    clearAllTags = false,
    expandStacks = false,
  }: {
    fileIds?: unknown[];
    addTagIds?: unknown[];
    removeTagIds?: unknown[];
    removeRecursiveTagIds?: unknown[];
    clearAllTags?: boolean;
    expandStacks?: boolean;
  } = req.body || {};

  if (!Array.isArray(fileIds) || fileIds.length === 0) {
    res.status(400).json({
      error: pickLocale(locale, 'fileIds を指定してください', 'fileIds required'),
    });
    return;
  }

  const rawValidFileIds = parseUniquePositiveIntIds(fileIds);
  if (rawValidFileIds.length === 0) {
    res.status(400).json({
      error: pickLocale(locale, '有効な fileIds を指定してください', 'Valid fileIds required'),
    });
    return;
  }

  try {
    const validFileIds = expandStacks ? expandFileIdsWithStacks(rawValidFileIds) : rawValidFileIds;
    const validAddTagIds = Array.isArray(addTagIds) ? parseUniquePositiveIntIds(addTagIds) : [];

    // Verify referenced addTagIds exist before attaching to avoid raw FK constraint 500s
    if (validAddTagIds.length > 0) {
      const existingTagIds = getExistingTagIds(validAddTagIds);
      if (existingTagIds.size !== validAddTagIds.length) {
        res.status(404).json({
          error: pickLocale(locale, '指定されたタグが存在しません', 'One or more tags not found'),
        });
        return;
      }
    }

    // Expand removeRecursiveTagIds to include any child/descendant tags
    const expandedRemoveIds = new Set<number>(
      Array.isArray(removeTagIds) ? parseUniquePositiveIntIds(removeTagIds) : []
    );
    if (Array.isArray(removeRecursiveTagIds) && removeRecursiveTagIds.length > 0) {
      for (const rawRootTid of removeRecursiveTagIds) {
        const rootTid = parsePositiveInt(rawRootTid);
        if (rootTid === null) continue;
        for (const subId of getSubtreeTagIdsSql(rootTid)) {
          expandedRemoveIds.add(subId);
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

    // Filter target files to existing rows so missing file IDs do not throw FK errors
    const existingFileIds = filterExistingFileIds(validFileIds);

    const tx = db.transaction(() => {
      for (const fid of existingFileIds) {
        if (clearAllTags) {
          clearAllStmt.run(fid);
        } else {
          for (const tid of expandedRemoveIds) {
            deleteStmt.run(fid, tid);
          }
        }
      }
      if (validAddTagIds.length > 0 && existingFileIds.length > 0) {
        attachResult = attachTagsWithHierarchy(existingFileIds, validAddTagIds, hierarchy);
      }
    });

    tx();
    invalidateAllTagAiCaches();
    if (attachResult.addedCount > 0) {
      scheduleAutoAiIndexing('tag', 8000);
    }
    res.json({
      ok: true,
      updatedCount: existingFileIds.length,
      expandedFileIds: existingFileIds,
      ...attachResult,
    });
  } catch (err) {
    console.error('[API] /api/media/batch-tags error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'タグの一括更新に失敗しました', 'Failed to update tags'),
    });
  }
});

// 3.1 Attach Tag API (Safe additive tag attach for DnD & batch operations)
router.post('/media/attach-tag', (req, res) => {
  const locale = resolveRequestLocale(req);
  const { mediaIds, fileIds, tagId, expandStacks = false } = req.body || {};
  const rawIds = mediaIds ?? fileIds;
  if (!rawIds || tagId === undefined || tagId === null) {
    res.status(400).json({
      error: pickLocale(locale, 'mediaIds と tagId を指定してください', 'Missing mediaIds or tagId'),
    });
    return;
  }

  const rawList = Array.isArray(rawIds) ? rawIds : [rawIds];
  const rawValidIds = parseUniquePositiveIntIds(rawList);
  const targetTagId = parsePositiveInt(tagId);

  if (rawValidIds.length === 0 || targetTagId === null) {
    res.status(400).json({
      error: pickLocale(locale, 'パラメータが不正です', 'Invalid parameters'),
    });
    return;
  }

  try {
    const tagExists = db.prepare('SELECT id FROM tags WHERE id = ?').get(targetTagId);
    if (!tagExists) {
      res.status(404).json({
        error: pickLocale(locale, '指定されたタグが見つかりません', 'Tag not found'),
      });
      return;
    }

    const expandedIds = Boolean(expandStacks) ? expandFileIdsWithStacks(rawValidIds) : rawValidIds;
    const validIds = filterExistingFileIds(expandedIds);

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
    invalidateAllTagAiCaches();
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
    res.status(500).json({
      error: pickLocale(locale, 'タグの付与に失敗しました', 'Failed to attach tag'),
    });
  }
});

// 3.2 Single Media Tag Additive API
router.post('/media/:id/tags', (req, res) => {
  const locale = resolveRequestLocale(req);
  const mediaId = parsePositiveInt(req.params.id);
  const { tagId, tagIds = [], expandStacks = false } = req.body || {};
  if (mediaId === null) {
    res.status(400).json({
      error: pickLocale(locale, 'メディアIDが不正です', 'Invalid media ID'),
    });
    return;
  }

  const targetTagIds: number[] = [];
  if (tagId !== undefined) {
    const parsed = parsePositiveInt(tagId);
    if (parsed !== null) targetTagIds.push(parsed);
  }
  if (Array.isArray(tagIds)) {
    for (const v of tagIds) {
      const parsed = parsePositiveInt(v);
      if (parsed !== null) targetTagIds.push(parsed);
    }
  }

  const validTagIds = Array.from(new Set(targetTagIds));
  if (validTagIds.length === 0) {
    res.status(400).json({
      error: pickLocale(locale, 'tagId または tagIds を指定してください', 'tagId or tagIds required'),
    });
    return;
  }

  try {
    const mediaExists = db.prepare('SELECT id FROM files WHERE id = ?').get(mediaId);
    if (!mediaExists) {
      res.status(404).json({
        error: pickLocale(locale, 'メディアが見つかりません', 'Media not found'),
      });
      return;
    }

    const existingTagIds = getExistingTagIds(validTagIds);
    if (existingTagIds.size !== validTagIds.length) {
      res.status(404).json({
        error: pickLocale(locale, '指定されたタグが存在しません', 'One or more tags not found'),
      });
      return;
    }

    const targetIds = Boolean(expandStacks) ? expandFileIdsWithStacks([mediaId]) : [mediaId];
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
    invalidateAllTagAiCaches();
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
    res.status(500).json({
      error: pickLocale(locale, 'タグの付与に失敗しました', 'Failed to attach tags'),
    });
  }
});

export default router;
