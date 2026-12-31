import express from 'express';
import { db } from '../../db.ts';
import {
  chunkArray,
  parsePositiveInt,
  SQL_IN_CHUNK_SIZE,
} from '../utils.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';
import {
  attachTagsWithHierarchy,
  buildTagHierarchyMaps,
  collectTagAvatarPathsByIds,
  findNearestNonExcludedAncestor,
  getStrictAncestorTagIds,
  invalidateAllTagAiCaches,
  unlinkTagAvatarFiles,
} from './hierarchyService.ts';

const router = express.Router();

/**
 * Shared hierarchy-safe, cycle-free, cascade-safe tag merge implementation
 * used by both /tags/merge and /tags/bulk-merge.
 */
export function executeSafeTagMerge(
  targetId: number,
  validSourceIds: number[],
  reparentChildrenToGrandparent: boolean
): { affectedMediaCount: number; promotedChildrenCount: number; avatarsToUnlink: string[] } {
  const sourceSet = new Set<number>(validSourceIds);
  let affectedMediaCount = 0;
  let promotedChildrenCount = 0;
  let avatarsToUnlink: string[] = [];

  const tx = db.transaction(() => {
    const hierarchy = buildTagHierarchyMaps();
    const targetAncestors = new Set<number>(
      getStrictAncestorTagIds(targetId, hierarchy.parentMap)
    );
    avatarsToUnlink = collectTagAvatarPathsByIds(validSourceIds);

    // 1. If targetTag's direct parent is in sourceSet, promote targetTag to its nearest non-source ancestor
    //    so deleting validSourceIds NEVER triggers ON DELETE CASCADE on targetTag.
    const origTargetParent = hierarchy.parentMap.get(targetId) ?? null;
    if (origTargetParent !== null && sourceSet.has(origTargetParent)) {
      const safeTargetParent = findNearestNonExcludedAncestor(
        origTargetParent,
        hierarchy.parentMap,
        sourceSet,
        new Set([targetId])
      );
      db.prepare('UPDATE tags SET parent_id = ? WHERE id = ?').run(safeTargetParent, targetId);
      hierarchy.parentMap.set(targetId, safeTargetParent);
    }

    // 2. Reparent every surviving child whose parent is in sourceSet past ALL validSourceIds
    //    without ever placing an ancestor of targetTag underneath targetTag (preventing cycles).
    const reparentStmt = db.prepare('UPDATE tags SET parent_id = ? WHERE id = ?');
    for (const [childId, parentId] of hierarchy.parentMap.entries()) {
      if (childId === targetId || sourceSet.has(childId)) continue;
      if (parentId === null || !sourceSet.has(parentId)) continue;

      let nextParent: number | null;
      if (reparentChildrenToGrandparent || targetAncestors.has(childId)) {
        nextParent = findNearestNonExcludedAncestor(
          parentId,
          hierarchy.parentMap,
          sourceSet,
          new Set([childId])
        );
      } else {
        nextParent = targetId;
      }

      const info = reparentStmt.run(nextParent, childId);
      promotedChildrenCount += info.changes;
      hierarchy.parentMap.set(childId, nextParent);
    }

    // 3. Collect all media associated with any source tag (chunked <= 400)
    const affectedFileIdSet = new Set<number>();
    for (const chunk of chunkArray(validSourceIds, SQL_IN_CHUNK_SIZE)) {
      const ph = chunk.map(() => '?').join(',');
      const rows = db
        .prepare(`SELECT DISTINCT file_id FROM file_tags WHERE tag_id IN (${ph})`)
        .all(...chunk) as Array<{ file_id: number }>;
      for (const r of rows) {
        affectedFileIdSet.add(Number(r.file_id));
      }
    }
    const affectedFileIds = Array.from(affectedFileIdSet);
    affectedMediaCount = affectedFileIds.length;

    // 4. Remove media associations for source tags (chunked <= 400)
    for (const chunk of chunkArray(validSourceIds, SQL_IN_CHUNK_SIZE)) {
      const ph = chunk.map(() => '?').join(',');
      db.prepare(`DELETE FROM file_tags WHERE tag_id IN (${ph})`).run(...chunk);
    }

    // 5. Detach parent links on source tags, then delete source tags safely (chunked <= 400)
    for (const chunk of chunkArray(validSourceIds, SQL_IN_CHUNK_SIZE)) {
      const ph = chunk.map(() => '?').join(',');
      db.prepare(`UPDATE tags SET parent_id = NULL WHERE id IN (${ph})`).run(...chunk);
      db.prepare(`DELETE FROM tags WHERE id IN (${ph})`).run(...chunk);
    }

    // 6. Attach target tag to affected media using post-merge hierarchy (preserves ancestor/descendant invariant)
    if (affectedFileIds.length > 0) {
      attachTagsWithHierarchy(affectedFileIds, [targetId]);
    }
  });

  tx();
  return { affectedMediaCount, promotedChildrenCount, avatarsToUnlink };
}

// 8d. Merge Tags (move all media & child tags from sourceTagIds into targetTagId, then delete sourceTagIds)
router.post('/tags/merge', (req, res) => {
  const locale = resolveRequestLocale(req);
  const {
    sourceTagIds = [],
    targetTagId,
  }: { sourceTagIds?: unknown[]; targetTagId?: unknown } = req.body || {};

  const targetId = parsePositiveInt(targetTagId);
  const sources = Array.from(
    new Set(
      (Array.isArray(sourceTagIds) ? sourceTagIds : [])
        .map((v) => parsePositiveInt(v))
        .filter((id): id is number => id !== null && id !== targetId)
    )
  );

  if (targetId === null || sources.length === 0) {
    res.status(400).json({
      error: pickLocale(
        locale,
        '統合元タグと統合先タグを指定してください',
        'Specify both source tags and a target tag'
      ),
    });
    return;
  }

  try {
    // 1. Check if target tag exists
    const targetTag = db.prepare('SELECT id, name FROM tags WHERE id = ?').get(targetId) as
      | { id: number; name: string }
      | undefined;
    if (!targetTag) {
      res.status(404).json({
        error: pickLocale(locale, '統合先のタグが存在しません', 'Target tag not found'),
      });
      return;
    }

    // 2. Validate existing source tags (chunked <= 400)
    const existingSources: Array<{ id: number; name: string }> = [];
    for (const chunk of chunkArray(sources, SQL_IN_CHUNK_SIZE)) {
      const ph = chunk.map(() => '?').join(',');
      const rows = db
        .prepare(`SELECT id, name FROM tags WHERE id IN (${ph})`)
        .all(...chunk) as Array<{ id: number; name: string }>;
      existingSources.push(...rows);
    }

    if (existingSources.length === 0) {
      res.status(404).json({
        error: pickLocale(locale, '有効な統合元タグが見つかりません', 'No valid source tags found'),
      });
      return;
    }

    const validSourceIds = existingSources.map((s) => s.id);
    const { affectedMediaCount, avatarsToUnlink } = executeSafeTagMerge(
      targetId,
      validSourceIds,
      false
    );

    unlinkTagAvatarFiles(avatarsToUnlink);
    invalidateAllTagAiCaches();

    res.json({
      success: true,
      ok: true,
      message: pickLocale(locale, 'タグの統合が完了しました', 'Tags merged successfully'),
      mergedCount: validSourceIds.length,
      targetTagId: targetId,
      targetTagName: targetTag.name,
      affectedMediaCount,
    });
  } catch (err: unknown) {
    console.error('[API] /api/tags/merge error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'タグの統合に失敗しました', 'Failed to merge tags'),
    });
  }
});

// 8e. Bulk Duplicate Tag Merge (merges dispersed same-name tags into a single target tag, reparenting children to grandparent)
router.post(['/tags/bulk-merge', '/tags/bulk-duplicate-merge'], (req, res) => {
  const locale = resolveRequestLocale(req);
  const {
    sourceTagIds = [],
    targetTagId,
    reparentChildrenToGrandparent = true,
  }: {
    sourceTagIds?: unknown[];
    targetTagId?: unknown;
    reparentChildrenToGrandparent?: boolean;
  } = req.body || {};

  const targetId = parsePositiveInt(targetTagId);
  const sources = Array.from(
    new Set(
      (Array.isArray(sourceTagIds) ? sourceTagIds : [])
        .map((v) => parsePositiveInt(v))
        .filter((id): id is number => id !== null && id !== targetId)
    )
  );

  if (targetId === null || sources.length === 0) {
    res.status(400).json({
      error: pickLocale(
        locale,
        '統合元タグと統合先タグを指定してください',
        'Specify both source tags and a target tag'
      ),
    });
    return;
  }

  try {
    const targetTag = db.prepare('SELECT id, name FROM tags WHERE id = ?').get(targetId) as
      | { id: number; name: string }
      | undefined;
    if (!targetTag) {
      res.status(404).json({
        error: pickLocale(locale, '統合先のタグが存在しません', 'Target tag not found'),
      });
      return;
    }

    const existingSources: Array<{ id: number; name: string; parent_id: number | null }> = [];
    for (const chunk of chunkArray(sources, SQL_IN_CHUNK_SIZE)) {
      const ph = chunk.map(() => '?').join(',');
      const rows = db
        .prepare(`SELECT id, name, parent_id FROM tags WHERE id IN (${ph})`)
        .all(...chunk) as Array<{ id: number; name: string; parent_id: number | null }>;
      existingSources.push(...rows);
    }

    if (existingSources.length === 0) {
      res.status(404).json({
        error: pickLocale(locale, '有効な統合元タグが見つかりません', 'No valid source tags found'),
      });
      return;
    }

    const validSourceIds = existingSources.map((s) => s.id);
    const { affectedMediaCount, promotedChildrenCount, avatarsToUnlink } = executeSafeTagMerge(
      targetId,
      validSourceIds,
      Boolean(reparentChildrenToGrandparent)
    );

    unlinkTagAvatarFiles(avatarsToUnlink);
    invalidateAllTagAiCaches();

    res.json({
      success: true,
      ok: true,
      message: pickLocale(
        locale,
        '同名タグの一括統合が完了しました',
        'Duplicate tags merged successfully'
      ),
      mergedCount: validSourceIds.length,
      targetTagId: targetId,
      targetTagName: targetTag.name,
      affectedMediaCount,
      promotedChildrenCount,
    });
  } catch (err: unknown) {
    console.error('[API] /api/tags/bulk-merge error:', err);
    res.status(500).json({
      error: pickLocale(
        locale,
        '同名タグの一括統合に失敗しました',
        'Failed to merge duplicate tags'
      ),
    });
  }
});

export default router;
