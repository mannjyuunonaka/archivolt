import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { TAG_AVATARS_DIR } from '../../paths.ts';
import { db, getDbChangeStamp } from '../../db.ts';
import {
  chunkArray,
  parsePositiveInt,
  SQL_IN_CHUNK_SIZE,
} from '../utils.ts';
import {
  normalizeFacetRole,
  normalizeMediaScope,
  normalizeMediaDomain,
  suggestInitialTaxonomyMappings,
  type TaxonomyTagInput,
} from '../../tagTaxonomy.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';
import {
  buildTagHierarchyMaps,
  collectTagAvatarPathsByIds,
  findNearestNonExcludedAncestor,
  getStrictAncestorTagIds,
  getStrictDescendantTagIds,
  getSubtreeTagIdsSql,
  invalidateAllTagAiCaches,
  parseUniquePositiveIntIds,
  unlinkTagAvatarFiles,
} from './hierarchyService.ts';

sharp.cache(false);

const router = express.Router();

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
        description?: string;
        aliases?: string;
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
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'タグ一覧の取得に失敗しました',
        'Failed to load tags'
      ),
    });
  }
});

router.post('/tags', (req, res) => {
  const locale = resolveRequestLocale(req);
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
    description = '',
    aliases = '',
    facet_role = '',
    media_scope = '',
    media_domain = '',
  }: {
    name?: unknown;
    parent_id?: unknown;
    color?: unknown;
    is_pinned?: boolean;
    is_category?: boolean;
    is_exclusive?: boolean;
    sort_rule?: string;
    pin_position?: string;
    hide_unclassified_badge?: boolean | number;
    description?: unknown;
    aliases?: unknown;
    facet_role?: unknown;
    media_scope?: unknown;
    media_domain?: unknown;
  } = req.body || {};

  if (typeof name !== 'string' || !name.trim()) {
    res.status(400).json({
      error: pickLocale(locale, 'タグ名を入力してください', 'Tag name is required'),
    });
    return;
  }

  let sanitizedParentId: number | null = null;
  if (parent_id !== undefined && parent_id !== null && parent_id !== '') {
    const parsedParent = parsePositiveInt(parent_id);
    if (parsedParent === null) {
      res.status(400).json({
        error: pickLocale(locale, '親タグIDが不正です', 'Invalid parent_id'),
      });
      return;
    }
    const parentExists = db.prepare('SELECT id FROM tags WHERE id = ?').get(parsedParent);
    if (!parentExists) {
      res.status(400).json({
        error: pickLocale(locale, '指定された親タグが存在しません', 'Parent tag does not exist'),
      });
      return;
    }
    sanitizedParentId = parsedParent;
  }

  const sanitizedColor = typeof color === 'string' && color.trim() ? color.trim() : '#3b82f6';
  const validSortRules = ['manual', 'name-asc', 'name-desc', 'count-desc', 'count-asc'];
  const sanitizedSortRule =
    typeof sort_rule === 'string' && validSortRules.includes(sort_rule) ? sort_rule : 'manual';
  const validPinPositions = ['none', 'top', 'bottom'];
  const sanitizedPinPosition =
    typeof pin_position === 'string' && validPinPositions.includes(pin_position)
      ? pin_position
      : 'none';
  const initialHideUnclassifiedBadge =
    hide_unclassified_badge !== undefined ? (hide_unclassified_badge ? 1 : 0) : 1;

  try {
    const info = db
      .prepare(
        'INSERT INTO tags (name, parent_id, color, is_pinned, is_category, is_exclusive, sort_rule, pin_position, hide_unclassified_badge, description, aliases, facet_role, media_scope, media_domain) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        name.trim(),
        sanitizedParentId,
        sanitizedColor,
        is_pinned ? 1 : 0,
        is_category ? 1 : 0,
        is_exclusive ? 1 : 0,
        sanitizedSortRule,
        sanitizedPinPosition,
        initialHideUnclassifiedBadge,
        typeof description === 'string' ? description.trim() : '',
        typeof aliases === 'string' ? aliases.trim() : '',
        normalizeFacetRole(facet_role),
        normalizeMediaScope(media_scope),
        normalizeMediaDomain(media_domain)
      );

    invalidateAllTagAiCaches();
    const created = db.prepare('SELECT * FROM tags WHERE id = ?').get(info.lastInsertRowid);
    res.json({ tag: created });
  } catch (err) {
    console.error('[API] POST /api/tags error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'タグの作成に失敗しました', 'Failed to create tag'),
    });
  }
});

// 8.1 Taxonomy Preview Suggestions (Read-only heuristics; never modifies DB)
router.get('/tags/taxonomy/suggestions', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const allTags = db
      .prepare(
        `SELECT id, name, parent_id, color, is_category, is_exclusive, description, aliases, facet_role, media_scope, media_domain
         FROM tags
         ORDER BY sort_order ASC, id ASC`
      )
      .all() as TaxonomyTagInput[];
    const suggestions = suggestInitialTaxonomyMappings(allTags, locale);
    res.json({ ok: true, suggestions, totalTags: allTags.length });
  } catch (err) {
    console.error('[API] GET /api/tags/taxonomy/suggestions error:', err);
    res.status(500).json({
      error: pickLocale(
        locale,
        'タクソノミー候補の取得に失敗しました',
        'Failed to generate taxonomy suggestions'
      ),
    });
  }
});

// 8.2 Batch Apply Confirmed Taxonomy Metadata Updates (Single Transaction)
router.post('/tags/taxonomy/batch', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const rawUpdates = req.body?.updates;
    if (!Array.isArray(rawUpdates) || rawUpdates.length === 0) {
      res.status(400).json({
        error: pickLocale(locale, 'updates 配列を指定してください', 'updates array is required'),
      });
      return;
    }

    const selectStmt = db.prepare(
      'SELECT id, facet_role, media_scope, media_domain, is_exclusive, is_category FROM tags WHERE id = ?'
    );
    const updateStmt = db.prepare(
      `UPDATE tags
       SET facet_role = ?, media_scope = ?, media_domain = ?, is_exclusive = ?, is_category = ?
       WHERE id = ?`
    );

    let updatedCount = 0;
    const tx = db.transaction((items: Array<Record<string, unknown>>) => {
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const tagId = parsePositiveInt(item.id ?? item.tagId);
        if (tagId === null) continue;
        const cur = selectStmt.get(tagId) as
          | {
              id: number;
              facet_role: string;
              media_scope: string;
              media_domain: string;
              is_exclusive: number;
              is_category: number;
            }
          | undefined;
        if (!cur) continue;

        const nextRole =
          item.facet_role !== undefined ? normalizeFacetRole(item.facet_role) : cur.facet_role;
        const nextScope =
          item.media_scope !== undefined ? normalizeMediaScope(item.media_scope) : cur.media_scope;
        const nextDomain =
          item.media_domain !== undefined
            ? normalizeMediaDomain(item.media_domain)
            : cur.media_domain;
        const nextExclusive =
          item.is_exclusive !== undefined ? (item.is_exclusive ? 1 : 0) : cur.is_exclusive;
        const nextCategory =
          item.is_category !== undefined ? (item.is_category ? 1 : 0) : cur.is_category;

        const info = updateStmt.run(
          nextRole,
          nextScope,
          nextDomain,
          nextExclusive,
          nextCategory,
          tagId
        );
        if (info.changes > 0) updatedCount++;
      }
    });

    tx(rawUpdates as Array<Record<string, unknown>>);
    invalidateAllTagAiCaches();
    res.json({ ok: true, updatedCount });
  } catch (err) {
    console.error('[API] POST /api/tags/taxonomy/batch error:', err);
    res.status(500).json({
      error: pickLocale(
        locale,
        'タクソノミーの一括更新に失敗しました',
        'Failed to update tag taxonomy'
      ),
    });
  }
});

// 8a-2. Restore Deleted Tag with Exact Original ID & File Bindings (Undo Support)
router.post('/tags/restore', (req, res) => {
  const locale = resolveRequestLocale(req);
  const { tag, fileIds = [], childIds = [] } = req.body || {};
  const tagId = parsePositiveInt(tag?.id);
  if (!tag || typeof tag !== 'object' || tagId === null || typeof tag.name !== 'string' || !tag.name.trim()) {
    res.status(400).json({
      error: pickLocale(
        locale,
        '有効な id と name を含む tag オブジェクトが必要です',
        'tag object with valid positive integer id and non-empty name required'
      ),
    });
    return;
  }

  let validatedParentId: number | null = null;
  if (tag.parent_id !== undefined && tag.parent_id !== null && tag.parent_id !== '') {
    const parsedParent = parsePositiveInt(tag.parent_id);
    if (parsedParent === null || parsedParent === tagId) {
      res.status(400).json({
        error: pickLocale(locale, '親タグIDが不正です', 'Invalid parent_id'),
      });
      return;
    }
    validatedParentId = parsedParent;
  }

  try {
    const tx = db.transaction(() => {
      // If parent_id was deleted or would create a cycle, safely fall back to null
      let safeParentId: number | null = null;
      if (validatedParentId !== null) {
        const parentExists = db.prepare('SELECT id FROM tags WHERE id = ?').get(validatedParentId);
        if (parentExists) {
          const hierarchy = buildTagHierarchyMaps();
          const descendants = getStrictDescendantTagIds(tagId, hierarchy.childrenMap);
          if (!descendants.has(validatedParentId)) {
            safeParentId = validatedParentId;
          }
        }
      }

      const sortOrderVal =
        tag.sort_order !== undefined && Number.isFinite(Number(tag.sort_order))
          ? Number(tag.sort_order)
          : 0;
      const colorVal =
        typeof tag.color === 'string' && tag.color.trim() ? tag.color.trim() : '#3b82f6';

      // Upsert without DELETE so ON DELETE CASCADE never wipes child tags / file_tags / rejections / correlations
      db.prepare(`
        INSERT INTO tags (id, name, parent_id, color, is_pinned, sort_order, hide_unclassified_badge, facet_role, media_scope, media_domain, is_category, is_exclusive, description, aliases)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          parent_id = excluded.parent_id,
          color = excluded.color,
          is_pinned = excluded.is_pinned,
          sort_order = excluded.sort_order,
          hide_unclassified_badge = excluded.hide_unclassified_badge,
          facet_role = excluded.facet_role,
          media_scope = excluded.media_scope,
          media_domain = excluded.media_domain,
          is_category = excluded.is_category,
          is_exclusive = excluded.is_exclusive,
          description = excluded.description,
          aliases = excluded.aliases
      `).run(
        tagId,
        tag.name.trim(),
        safeParentId,
        colorVal,
        tag.is_pinned ? 1 : 0,
        sortOrderVal,
        tag.hide_unclassified_badge !== undefined ? (tag.hide_unclassified_badge ? 1 : 0) : 1,
        normalizeFacetRole(tag.facet_role),
        normalizeMediaScope(tag.media_scope),
        normalizeMediaDomain(tag.media_domain),
        tag.is_category ? 1 : 0,
        tag.is_exclusive ? 1 : 0,
        typeof tag.description === 'string' ? tag.description : '',
        typeof tag.aliases === 'string' ? tag.aliases : ''
      );

      // 子タグの親IDを復元（循環参照防止のため tagId の先祖・自身は除外）
      if (Array.isArray(childIds) && childIds.length > 0) {
        const postHierarchy = buildTagHierarchyMaps();
        const ancestorsOfRestored = new Set(getStrictAncestorTagIds(tagId, postHierarchy.parentMap));
        const updateChildStmt = db.prepare('UPDATE tags SET parent_id = ? WHERE id = ?');
        for (const rawCid of childIds) {
          const cid = parsePositiveInt(rawCid);
          if (cid === null || cid === tagId || ancestorsOfRestored.has(cid)) continue;
          updateChildStmt.run(tagId, cid);
        }
      }

      // メディアとの紐付け（file_tags）も復元（存在ファイルのみ・チャンク分割）
      if (Array.isArray(fileIds) && fileIds.length > 0) {
        const validFileIds = parseUniquePositiveIntIds(fileIds);
        for (const chunk of chunkArray(validFileIds, SQL_IN_CHUNK_SIZE)) {
          const ph = chunk.map(() => '?').join(',');
          db.prepare(
            `INSERT OR IGNORE INTO file_tags (file_id, tag_id)
             SELECT id, ? FROM files WHERE id IN (${ph})`
          ).run(tagId, ...chunk);
        }
      }
    });
    tx();
    invalidateAllTagAiCaches();

    const restored = db.prepare('SELECT * FROM tags WHERE id = ?').get(tagId);
    res.json({ ok: true, tag: restored });
  } catch (err) {
    console.error('[API] /api/tags/restore error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'タグの復元に失敗しました', 'Failed to restore tag'),
    });
  }
});

// 8b. Batch Reorder / Reparent Tags (for Tag Management Dedicated Page)
router.post('/tags/reorder', (req, res) => {
  const locale = resolveRequestLocale(req);
  const {
    updates = [],
  }: {
    updates?: Array<{ id: unknown; parent_id?: unknown; sort_order?: unknown }>;
  } = req.body || {};

  if (!Array.isArray(updates) || updates.length === 0) {
    res.status(400).json({
      error: pickLocale(locale, 'updates 配列を指定してください', 'updates array required'),
    });
    return;
  }

  const getTagStmt = db.prepare('SELECT id, parent_id, sort_order FROM tags WHERE id = ?');
  const updateBothStmt = db.prepare(
    'UPDATE tags SET parent_id = ?, sort_order = ? WHERE id = ?'
  );
  const updateSortStmt = db.prepare('UPDATE tags SET sort_order = ? WHERE id = ?');

  try {
    const tx = db.transaction(() => {
      for (const item of updates) {
        if (!item || typeof item !== 'object') continue;
        const tagId = parsePositiveInt(item.id);
        if (tagId === null) {
          throw new Error(pickLocale(locale, 'タグIDが不正です', 'Invalid tag ID'));
        }
        const sortOrderVal = item.sort_order !== undefined ? Number(item.sort_order) : 0;
        if (!Number.isFinite(sortOrderVal)) {
          throw new Error(pickLocale(locale, '並び順(sort_order)が不正です', 'Invalid sort_order'));
        }

        const current = getTagStmt.get(tagId) as
          | { id: number; parent_id: number | null; sort_order: number }
          | undefined;
        if (!current) continue;

        if (item.parent_id !== undefined) {
          let nextParent: number | null = null;
          if (item.parent_id !== null && item.parent_id !== '') {
            const parsedParent = parsePositiveInt(item.parent_id);
            if (parsedParent === null) {
              throw new Error(pickLocale(locale, '親タグIDが不正です', 'Invalid parent_id'));
            }
            if (parsedParent === tagId) {
              throw new Error(
                pickLocale(
                  locale,
                  '自分自身を親タグには設定できません',
                  'A tag cannot be its own parent'
                )
              );
            }
            const parentExists = getTagStmt.get(parsedParent);
            if (!parentExists) {
              throw new Error(
                pickLocale(locale, '指定された親タグが存在しません', 'Parent tag does not exist')
              );
            }
            const descendants = getSubtreeTagIdsSql(tagId);
            if (descendants.includes(parsedParent)) {
              throw new Error(
                pickLocale(
                  locale,
                  '子孫タグを親タグに設定することはできません',
                  'A descendant tag cannot be set as the parent'
                )
              );
            }
            nextParent = parsedParent;
          }
          updateBothStmt.run(nextParent, sortOrderVal, tagId);
        } else {
          updateSortStmt.run(sortOrderVal, tagId);
        }
      }
    });
    tx();
    invalidateAllTagAiCaches();
    res.json({ ok: true, count: updates.length });
  } catch (err) {
    res.status(400).json({
      error:
        err instanceof Error
          ? err.message
          : pickLocale(locale, 'タグの並び替えに失敗しました', 'Failed to reorder tags'),
    });
  }
});

// 8c. Batch Delete Tags (with option to keep & promote child tags)
router.post('/tags/batch-delete', (req, res) => {
  const locale = resolveRequestLocale(req);
  const {
    tagIds = [],
    keepChildren = true,
  }: { tagIds?: unknown[]; keepChildren?: boolean } = req.body || {};

  if (!Array.isArray(tagIds) || tagIds.length === 0) {
    res.status(400).json({
      error: pickLocale(locale, 'tagIds を指定してください', 'tagIds required'),
    });
    return;
  }

  const validTagIds = parseUniquePositiveIntIds(tagIds);
  if (validTagIds.length === 0) {
    res.status(400).json({
      error: pickLocale(locale, '有効な tagIds を指定してください', 'Valid tagIds required'),
    });
    return;
  }

  try {
    let avatarsToUnlink: string[] = [];
    const deleteSet = new Set<number>(validTagIds);

    const tx = db.transaction(() => {
      const hierarchy = buildTagHierarchyMaps();
      const idsBeingDeleted = new Set<number>(validTagIds);
      if (!keepChildren) {
        for (const tid of validTagIds) {
          for (const descId of getStrictDescendantTagIds(tid, hierarchy.childrenMap)) {
            idsBeingDeleted.add(descId);
          }
        }
      }
      avatarsToUnlink = collectTagAvatarPathsByIds(Array.from(idsBeingDeleted));

      if (keepChildren) {
        // Promote every surviving child of any deleted tag past ALL deleted ancestors
        const promoteStmt = db.prepare('UPDATE tags SET parent_id = ? WHERE id = ?');
        for (const [childId, parentId] of hierarchy.parentMap.entries()) {
          if (deleteSet.has(childId)) continue;
          if (parentId !== null && deleteSet.has(parentId)) {
            const safeParent = findNearestNonExcludedAncestor(
              parentId,
              hierarchy.parentMap,
              deleteSet,
              new Set([childId])
            );
            promoteStmt.run(safeParent, childId);
          }
        }
      }

      // Detach parent links among deleted rows before chunked deletion
      for (const chunk of chunkArray(validTagIds, SQL_IN_CHUNK_SIZE)) {
        const ph = chunk.map(() => '?').join(',');
        if (keepChildren) {
          db.prepare(`UPDATE tags SET parent_id = NULL WHERE id IN (${ph})`).run(...chunk);
        }
        db.prepare(`DELETE FROM tags WHERE id IN (${ph})`).run(...chunk);
      }
    });
    tx();
    unlinkTagAvatarFiles(avatarsToUnlink);
    invalidateAllTagAiCaches();

    res.json({ ok: true, deletedCount: validTagIds.length });
  } catch (err) {
    console.error('[API] /api/tags/batch-delete error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'タグの一括削除に失敗しました', 'Failed to batch delete tags'),
    });
  }
});

// 8c-2. Batch Update Tag Colors (uniform color with optional descendants, or per-tag restore map for Undo)
router.post('/tags/batch-color', (req, res) => {
  const locale = resolveRequestLocale(req);
  const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
  const {
    tagIds = [],
    color,
    updates,
    includeDescendants = false,
  }: {
    tagIds?: unknown[];
    color?: string;
    updates?: Array<{ id: unknown; color: unknown }>;
    includeDescendants?: boolean;
  } = req.body || {};

  try {
    // Mode 1: per-tag color updates (used by Ctrl+Z Undo to restore individual colors atomically)
    if (Array.isArray(updates) && updates.length > 0) {
      const validUpdates: Array<{ id: number; color: string }> = [];
      for (const item of updates) {
        const tid = parsePositiveInt(item?.id);
        const col = typeof item?.color === 'string' ? item.color.trim() : '';
        if (tid === null || !HEX_COLOR_RE.test(col)) {
          res.status(400).json({
            error: pickLocale(
              locale,
              'updates には有効な id と HEX カラーが必要です',
              'Each item in updates must include a valid id and HEX color'
            ),
          });
          return;
        }
        validUpdates.push({ id: tid, color: col });
      }

      const updateStmt = db.prepare('UPDATE tags SET color = ? WHERE id = ?');
      let updatedCount = 0;
      const updatedTagIds: number[] = [];
      const tx = db.transaction(() => {
        for (const u of validUpdates) {
          const info = updateStmt.run(u.color, u.id);
          if (info.changes > 0) {
            updatedCount += info.changes;
            updatedTagIds.push(u.id);
          }
        }
      });
      tx();
      res.json({ ok: true, updatedCount, updatedTagIds });
      return;
    }

    // Mode 2: uniform color for selected tagIds (optionally including descendants)
    const cleanColor = typeof color === 'string' ? color.trim() : '';
    if (!HEX_COLOR_RE.test(cleanColor)) {
      res.status(400).json({
        error: pickLocale(
          locale,
          '有効な HEX カラー（例: #3b82f6）を指定してください',
          'Provide a valid HEX color (e.g. #3b82f6)'
        ),
      });
      return;
    }

    const seedIds = Array.isArray(tagIds) ? parseUniquePositiveIntIds(tagIds) : [];
    if (seedIds.length === 0) {
      res.status(400).json({
        error: pickLocale(locale, 'tagIds を指定してください', 'tagIds required'),
      });
      return;
    }

    let targetIds = seedIds;
    if (includeDescendants) {
      const hierarchy = buildTagHierarchyMaps();
      const expanded = new Set<number>(seedIds);
      for (const sid of seedIds) {
        const desc = getStrictDescendantTagIds(sid, hierarchy.childrenMap);
        for (const did of desc) expanded.add(did);
      }
      targetIds = Array.from(expanded);
    }

    const updateStmt = db.prepare('UPDATE tags SET color = ? WHERE id = ?');
    let updatedCount = 0;
    const updatedTagIds: number[] = [];
    const tx = db.transaction(() => {
      for (const tid of targetIds) {
        const info = updateStmt.run(cleanColor, tid);
        if (info.changes > 0) {
          updatedCount += info.changes;
          updatedTagIds.push(tid);
        }
      }
    });
    tx();

    res.json({ ok: true, updatedCount, updatedTagIds, color: cleanColor });
  } catch (err) {
    console.error('[API] /api/tags/batch-color error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'タグ色の一括更新に失敗しました', 'Failed to update tag colors'),
    });
  }
});

// Parameterized /tags/:id routes MUST be registered AFTER all static /tags/* routes above.
router.patch('/tags/:id', (req, res) => {
  const locale = resolveRequestLocale(req);
  const tagId = parsePositiveInt(req.params.id);
  if (tagId === null) {
    res.status(400).json({
      error: pickLocale(locale, 'タグIDが不正です', 'Invalid tag ID'),
    });
    return;
  }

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
    description,
    aliases,
    facet_role,
    media_scope,
    media_domain,
  } = req.body || {};

  if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
    res.status(400).json({
      error: pickLocale(locale, 'タグ名を入力してください', 'Tag name must be a non-empty string'),
    });
    return;
  }

  if (sort_order !== undefined) {
    const parsedSortOrder = Number(sort_order);
    if (
      typeof sort_order === 'boolean' ||
      sort_order === null ||
      sort_order === '' ||
      !Number.isFinite(parsedSortOrder)
    ) {
      res.status(400).json({
        error: pickLocale(locale, '並び順(sort_order)が不正です', 'Invalid sort_order'),
      });
      return;
    }
  }

  let validatedParentId: number | null | undefined = undefined;
  if (parent_id !== undefined) {
    if (parent_id === null || parent_id === '') {
      validatedParentId = null;
    } else {
      const parsedParent = parsePositiveInt(parent_id);
      if (parsedParent === null) {
        res.status(400).json({
          error: pickLocale(locale, '親タグIDが不正です', 'Invalid parent_id'),
        });
        return;
      }
      if (parsedParent === tagId) {
        res.status(400).json({
          error: pickLocale(
            locale,
            '自分自身を親タグには設定できません',
            'A tag cannot be its own parent'
          ),
        });
        return;
      }
      const parentExists = db.prepare('SELECT id FROM tags WHERE id = ?').get(parsedParent);
      if (!parentExists) {
        res.status(400).json({
          error: pickLocale(locale, '指定された親タグが存在しません', 'Parent tag does not exist'),
        });
        return;
      }
      const descendants = getSubtreeTagIdsSql(tagId);
      if (descendants.includes(parsedParent)) {
        res.status(400).json({
          error: pickLocale(
            locale,
            '子孫タグを親タグに設定することはできません',
            'A descendant tag cannot be set as the parent'
          ),
        });
        return;
      }
      validatedParentId = parsedParent;
    }
  }

  try {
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
          description?: string;
          aliases?: string;
          facet_role?: string;
          media_scope?: string;
          media_domain?: string;
          created_at: string;
        }
      | undefined;
    if (!current) {
      res.status(404).json({
        error: pickLocale(locale, 'タグが見つかりません', 'Tag not found'),
      });
      return;
    }

    let nextThumbnailFileId: number | null = current.thumbnail_file_id;
    if (thumbnail_file_id !== undefined) {
      if (thumbnail_file_id === null || thumbnail_file_id === 0 || thumbnail_file_id === '') {
        nextThumbnailFileId = null;
      } else {
        const parsedThumbId = parsePositiveInt(thumbnail_file_id);
        if (parsedThumbId === null) {
          res.status(400).json({
            error: pickLocale(locale, 'thumbnail_file_id が不正です', 'Invalid thumbnail_file_id'),
          });
          return;
        }
        const fileExists = db.prepare('SELECT id FROM files WHERE id = ?').get(parsedThumbId);
        if (!fileExists) {
          res.status(400).json({
            error: pickLocale(
              locale,
              '指定されたサムネイル対象ファイルが存在しません',
              'Referenced thumbnail file does not exist'
            ),
          });
          return;
        }
        nextThumbnailFileId = parsedThumbId;
      }
    }

    const validSortRules = ['manual', 'name-asc', 'name-desc', 'count-desc', 'count-asc'];
    const nextSortRule =
      typeof sort_rule === 'string' && validSortRules.includes(sort_rule)
        ? sort_rule
        : current.sort_rule || 'manual';

    const validPinPositions = ['none', 'top', 'bottom'];
    const nextPinPosition =
      typeof pin_position === 'string' && validPinPositions.includes(pin_position)
        ? pin_position
        : current.pin_position || 'none';

    const nextHideUnclassifiedBadge =
      hide_unclassified_badge !== undefined
        ? hide_unclassified_badge
          ? 1
          : 0
        : (current.hide_unclassified_badge ?? 1);
    const nextDescription =
      description !== undefined ? String(description).trim() : (current.description ?? '');
    const nextAliases =
      aliases !== undefined ? String(aliases).trim() : (current.aliases ?? '');
    const nextFacetRole =
      facet_role !== undefined ? normalizeFacetRole(facet_role) : (current.facet_role ?? '');
    const nextMediaScope =
      media_scope !== undefined ? normalizeMediaScope(media_scope) : (current.media_scope ?? '');
    const nextMediaDomain =
      media_domain !== undefined ? normalizeMediaDomain(media_domain) : (current.media_domain ?? '');

    const nextColor =
      typeof color === 'string' && color.trim() ? color.trim() : current.color;
    const nextParentId = validatedParentId !== undefined ? validatedParentId : current.parent_id;

    // thumbnail_file_id が明示的に解除された場合はカスタムアバターもクリア
    const shouldClearCustomAvatar = thumbnail_file_id === null || thumbnail_file_id === 0;

    if (shouldClearCustomAvatar) {
      db.prepare(`
        UPDATE tags
        SET name = ?, parent_id = ?, color = ?, is_pinned = ?, is_category = ?, is_exclusive = ?, sort_order = ?, sort_rule = ?, pin_position = ?, hide_unclassified_badge = ?, description = ?, aliases = ?, facet_role = ?, media_scope = ?, media_domain = ?, thumbnail_file_id = NULL, custom_avatar_path = NULL, avatar_updated_at = NULL
        WHERE id = ?
      `).run(
        name !== undefined ? name.trim() : current.name,
        nextParentId,
        nextColor,
        is_pinned !== undefined ? (is_pinned ? 1 : 0) : current.is_pinned,
        is_category !== undefined ? (is_category ? 1 : 0) : (current.is_category ?? 0),
        is_exclusive !== undefined ? (is_exclusive ? 1 : 0) : (current.is_exclusive ?? 0),
        sort_order !== undefined ? Number(sort_order) : current.sort_order,
        nextSortRule,
        nextPinPosition,
        nextHideUnclassifiedBadge,
        nextDescription,
        nextAliases,
        nextFacetRole,
        nextMediaScope,
        nextMediaDomain,
        tagId
      );
    } else {
      db.prepare(`
        UPDATE tags
        SET name = ?, parent_id = ?, color = ?, is_pinned = ?, is_category = ?, is_exclusive = ?, sort_order = ?, sort_rule = ?, pin_position = ?, hide_unclassified_badge = ?, description = ?, aliases = ?, facet_role = ?, media_scope = ?, media_domain = ?, thumbnail_file_id = ?
        WHERE id = ?
      `).run(
        name !== undefined ? name.trim() : current.name,
        nextParentId,
        nextColor,
        is_pinned !== undefined ? (is_pinned ? 1 : 0) : current.is_pinned,
        is_category !== undefined ? (is_category ? 1 : 0) : (current.is_category ?? 0),
        is_exclusive !== undefined ? (is_exclusive ? 1 : 0) : (current.is_exclusive ?? 0),
        sort_order !== undefined ? Number(sort_order) : current.sort_order,
        nextSortRule,
        nextPinPosition,
        nextHideUnclassifiedBadge,
        nextDescription,
        nextAliases,
        nextFacetRole,
        nextMediaScope,
        nextMediaDomain,
        nextThumbnailFileId,
        tagId
      );
    }

    invalidateAllTagAiCaches();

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
  } catch (err) {
    console.error('[API] PATCH /api/tags/:id error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'タグの更新に失敗しました', 'Failed to update tag'),
    });
  }
});

// タグのトリミングアバター画像保存
router.post('/tags/:id/avatar', async (req, res) => {
  const locale = resolveRequestLocale(req);
  const tagId = parsePositiveInt(req.params.id);
  if (tagId === null) {
    res.status(400).json({
      error: pickLocale(locale, 'タグIDが不正です', 'Invalid tag ID'),
    });
    return;
  }
  const { image_base64, thumbnail_file_id, color } = req.body || {};

  if (!image_base64 || typeof image_base64 !== 'string') {
    res.status(400).json({
      error: pickLocale(locale, '画像データが不足しています', 'Image data is missing'),
    });
    return;
  }

  try {
    // 1. Verify tag existence BEFORE running sharp / writing to SSD
    const existingTag = db.prepare('SELECT id FROM tags WHERE id = ?').get(tagId);
    if (!existingTag) {
      res.status(404).json({
        error: pickLocale(locale, 'タグが見つかりません', 'Tag not found'),
      });
      return;
    }

    // 2. Verify optional thumbnail_file_id FK BEFORE writing to SSD
    let targetFileId: number | null = null;
    if (thumbnail_file_id !== undefined && thumbnail_file_id !== null && thumbnail_file_id !== '') {
      const parsedThumbId = parsePositiveInt(thumbnail_file_id);
      if (parsedThumbId === null) {
        res.status(400).json({
          error: pickLocale(locale, 'thumbnail_file_id が不正です', 'Invalid thumbnail_file_id'),
        });
        return;
      }
      const fileExists = db.prepare('SELECT id FROM files WHERE id = ?').get(parsedThumbId);
      if (!fileExists) {
        res.status(400).json({
          error: pickLocale(
            locale,
            '指定されたサムネイル対象ファイルが存在しません',
            'Referenced thumbnail file does not exist'
          ),
        });
        return;
      }
      targetFileId = parsedThumbId;
    }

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
    res.status(500).json({
      error: pickLocale(
        locale,
        'アバター画像の保存に失敗しました',
        'Failed to save avatar image'
      ),
    });
  }
});

// タグのトリミングアバター画像削除
router.delete('/tags/:id/avatar', async (req, res) => {
  const locale = resolveRequestLocale(req);
  const tagId = parsePositiveInt(req.params.id);
  if (tagId === null) {
    res.status(400).json({
      error: pickLocale(locale, 'タグIDが不正です', 'Invalid tag ID'),
    });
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
    res.status(500).json({
      error: pickLocale(
        locale,
        'アバター画像の削除に失敗しました',
        'Failed to delete avatar image'
      ),
    });
  }
});

router.delete('/tags/:id', (req, res) => {
  const locale = resolveRequestLocale(req);
  const tagId = parsePositiveInt(req.params.id);
  if (tagId === null) {
    res.status(400).json({
      error: pickLocale(locale, 'タグIDが不正です', 'Invalid tag ID'),
    });
    return;
  }
  // 子タグ保護のため、明示的に 'false' が指定されない限りデフォルト true
  const keepChildren = req.query.keepChildren !== 'false';

  let affectedFileIds: number[] = [];
  let affectedChildIds: number[] = [];
  let avatarsToUnlink: string[] = [];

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

      const idsBeingDeleted = new Set<number>([tagId]);
      if (!keepChildren) {
        const hierarchy = buildTagHierarchyMaps();
        for (const descId of getStrictDescendantTagIds(tagId, hierarchy.childrenMap)) {
          idsBeingDeleted.add(descId);
        }
      }
      avatarsToUnlink = collectTagAvatarPathsByIds(Array.from(idsBeingDeleted));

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
    unlinkTagAvatarFiles(avatarsToUnlink);
    invalidateAllTagAiCaches();
    res.json({ ok: true, fileIds: affectedFileIds, childIds: affectedChildIds });
  } catch (err) {
    console.error('[API] /api/tags/:id delete error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'タグの削除に失敗しました', 'Failed to delete tag'),
    });
  }
});

export default router;
