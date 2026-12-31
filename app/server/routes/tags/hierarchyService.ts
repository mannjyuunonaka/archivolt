import fs from 'node:fs';
import path from 'node:path';
import { TAG_AVATARS_DIR } from '../../paths.ts';
import { db } from '../../db.ts';
import {
  chunkArray,
  parsePositiveInt,
  SQL_IN_CHUNK_SIZE,
} from '../utils.ts';
import { invalidateTagPrototypeCache } from '../../tagAiSearch.ts';
import { invalidateDomainCenteringCache } from '../../aiDomainCentering.ts';
import { invalidateWdCorrelationCache } from '../../wdCorrelationLearner.ts';

export interface TagHierarchyMaps {
  parentMap: Map<number, number | null>;
  childrenMap: Map<number, number[]>;
}

export function invalidateAllTagAiCaches(): void {
  invalidateTagPrototypeCache();
  invalidateDomainCenteringCache();
  invalidateWdCorrelationCache();
}

export function parseUniquePositiveIntIds(values: unknown[]): number[] {
  return Array.from(
    new Set(
      values
        .map((v) => parsePositiveInt(v))
        .filter((id): id is number => id !== null)
    )
  );
}

export function getExistingTagIds(tagIds: number[]): Set<number> {
  const existing = new Set<number>();
  for (const chunk of chunkArray(tagIds, SQL_IN_CHUNK_SIZE)) {
    const ph = chunk.map(() => '?').join(',');
    const rows = db.prepare(`SELECT id FROM tags WHERE id IN (${ph})`).all(...chunk) as Array<{
      id: number;
    }>;
    for (const r of rows) {
      existing.add(Number(r.id));
    }
  }
  return existing;
}

export function filterExistingFileIds(fileIds: number[]): number[] {
  const existing: number[] = [];
  for (const chunk of chunkArray(fileIds, SQL_IN_CHUNK_SIZE)) {
    const ph = chunk.map(() => '?').join(',');
    const rows = db.prepare(`SELECT id FROM files WHERE id IN (${ph})`).all(...chunk) as Array<{
      id: number;
    }>;
    for (const r of rows) {
      existing.push(Number(r.id));
    }
  }
  return existing;
}

/**
 * Collect tagId and all of its descendants via SQLite recursive UNION CTE (cycle-safe).
 */
export function getSubtreeTagIdsSql(rootTagId: number): number[] {
  const rows = db
    .prepare(`
      WITH RECURSIVE sub(id) AS (
        SELECT ?
        UNION
        SELECT t.id FROM tags t JOIN sub s ON t.parent_id = s.id
      )
      SELECT id FROM sub
    `)
    .all(rootTagId) as Array<{ id: number }>;
  return rows.map((r) => Number(r.id));
}

/**
 * Collect strict ancestors of tagId via SQLite recursive UNION CTE (cycle-safe).
 */
export function getStrictAncestorTagIdsSql(tagId: number): number[] {
  const rows = db
    .prepare(`
      WITH RECURSIVE anc(id) AS (
        SELECT parent_id FROM tags WHERE id = ? AND parent_id IS NOT NULL
        UNION
        SELECT t.parent_id FROM tags t JOIN anc a ON t.id = a.id WHERE t.parent_id IS NOT NULL
      )
      SELECT id FROM anc
    `)
    .all(tagId) as Array<{ id: number }>;
  return rows.map((r) => Number(r.id));
}

export function unlinkTagAvatarFiles(avatarPaths: Iterable<string | null | undefined>): void {
  const avatarsRoot = path.resolve(TAG_AVATARS_DIR);
  for (const rel of avatarPaths) {
    if (!rel || typeof rel !== 'string') continue;
    const safeName = path.basename(rel);
    if (!safeName || safeName !== rel) continue;
    const abs = path.resolve(avatarsRoot, safeName);
    if (!abs.startsWith(`${avatarsRoot}${path.sep}`)) continue;
    try {
      if (fs.existsSync(abs)) {
        fs.unlinkSync(abs);
      }
    } catch {
      // Ignore unlink failure
    }
  }
}

export function collectTagAvatarPathsByIds(tagIds: number[]): string[] {
  const out: string[] = [];
  for (const chunk of chunkArray(tagIds, SQL_IN_CHUNK_SIZE)) {
    const ph = chunk.map(() => '?').join(',');
    const rows = db
      .prepare(`SELECT custom_avatar_path FROM tags WHERE id IN (${ph}) AND custom_avatar_path IS NOT NULL`)
      .all(...chunk) as Array<{ custom_avatar_path: string | null }>;
    for (const r of rows) {
      if (r.custom_avatar_path) out.push(r.custom_avatar_path);
    }
  }
  return out;
}

export function findNearestNonExcludedAncestor(
  startParentId: number | null,
  parentMap: Map<number, number | null>,
  excludedSet: Set<number>,
  forbiddenSet?: Set<number>
): number | null {
  let curr = startParentId;
  const visited = new Set<number>();
  while (curr !== null) {
    if (visited.has(curr)) return null;
    visited.add(curr);
    if (!excludedSet.has(curr) && !(forbiddenSet && forbiddenSet.has(curr))) {
      return curr;
    }
    curr = parentMap.get(curr) ?? null;
  }
  return null;
}

export function buildTagHierarchyMaps(): TagHierarchyMaps {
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
export function getStrictAncestorTagIds(
  tagId: number,
  parentMap: Map<number, number | null>
): number[] {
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
export function getStrictDescendantTagIds(
  tagId: number,
  childrenMap: Map<number, number[]>
): Set<number> {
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
