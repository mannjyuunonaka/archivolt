import express from 'express';
import { db } from '../../db.ts';
import {
  chunkArray,
  parsePositiveInt,
  SQL_IN_CHUNK_SIZE,
} from '../utils.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';
import { parseUniquePositiveIntIds } from './hierarchyService.ts';

const router = express.Router();

interface TagPresetRow {
  id: number;
  name: string;
  tag_ids: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

// 9.5 Tag Presets API (Pinned Tag Sets / 分類プリセット)
router.get('/tag-presets', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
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
    res.status(500).json({
      error: pickLocale(locale, 'タグプリセットの取得に失敗しました', 'Failed to load tag presets'),
    });
  }
});

router.post('/tag-presets', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const { name, tag_ids, sort_order } = req.body || {};
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({
        error: pickLocale(
          locale,
          'プリセット名を入力してください',
          'Preset name is required'
        ),
      });
    }

    let finalTagIds: number[] = [];
    if (Array.isArray(tag_ids)) {
      finalTagIds = parseUniquePositiveIntIds(tag_ids);
    } else {
      // 指定がない場合は現在のピン留めタグを自動抽出
      const currentPinned = db
        .prepare('SELECT id FROM tags WHERE is_pinned = 1 AND is_category = 0 ORDER BY sort_order ASC, id ASC')
        .all() as Array<{ id: number }>;
      finalTagIds = currentPinned.map((t) => t.id);
    }

    const maxOrder = db
      .prepare('SELECT MAX(sort_order) as max_order FROM tag_presets')
      .get() as { max_order: number | null } | undefined;
    let nextOrder = (maxOrder?.max_order ?? 0) + 10;
    if (sort_order !== undefined) {
      const parsedOrder = Number(sort_order);
      if (!Number.isFinite(parsedOrder)) {
        return res.status(400).json({
          error: pickLocale(locale, '並び順(sort_order)が不正です', 'Invalid sort_order'),
        });
      }
      nextOrder = parsedOrder;
    }

    const info = db.prepare(`
      INSERT INTO tag_presets (name, tag_ids, sort_order, updated_at)
      VALUES (?, ?, ?, datetime('now'))
    `).run(name.trim(), JSON.stringify(finalTagIds), nextOrder);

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
    res.status(500).json({
      error: pickLocale(locale, 'タグプリセットの作成に失敗しました', 'Failed to create tag preset'),
    });
  }
});

// Static route MUST be registered before /tag-presets/:id routes
router.post('/tag-presets/clear-pins', (req, res) => {
  try {
    db.prepare('UPDATE tags SET is_pinned = 0 WHERE is_pinned != 0').run();
    res.json({ success: true });
  } catch (err: unknown) {
    console.error('[API] /api/tag-presets/clear-pins error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'ピン留めの解除に失敗しました',
        'Failed to clear pinned tags'
      ),
    });
  }
});

router.patch('/tag-presets/:id', (req, res) => {
  const locale = resolveRequestLocale(req);
  const id = parsePositiveInt(req.params.id);
  if (id === null) {
    return res.status(400).json({
      error: pickLocale(locale, 'プリセットIDが不正です', 'Invalid preset ID'),
    });
  }
  try {
    const { name, tag_ids, sort_order } = req.body || {};
    const existing = db.prepare('SELECT * FROM tag_presets WHERE id = ?').get(id) as
      | TagPresetRow
      | undefined;
    if (!existing) {
      return res.status(404).json({
        error: pickLocale(locale, 'プリセットが見つかりません', 'Preset not found'),
      });
    }

    if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
      return res.status(400).json({
        error: pickLocale(locale, 'プリセット名を入力してください', 'Preset name is required'),
      });
    }

    const newName = name !== undefined ? name.trim() : existing.name;
    const newTagIds =
      tag_ids !== undefined
        ? JSON.stringify(Array.isArray(tag_ids) ? parseUniquePositiveIntIds(tag_ids) : [])
        : existing.tag_ids;

    let newOrder = existing.sort_order;
    if (sort_order !== undefined) {
      const parsedOrder = Number(sort_order);
      if (!Number.isFinite(parsedOrder)) {
        return res.status(400).json({
          error: pickLocale(locale, '並び順(sort_order)が不正です', 'Invalid sort_order'),
        });
      }
      newOrder = parsedOrder;
    }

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
    res.status(500).json({
      error: pickLocale(locale, 'タグプリセットの更新に失敗しました', 'Failed to update tag preset'),
    });
  }
});

router.delete('/tag-presets/:id', (req, res) => {
  const locale = resolveRequestLocale(req);
  const id = parsePositiveInt(req.params.id);
  if (id === null) {
    return res.status(400).json({
      error: pickLocale(locale, 'プリセットIDが不正です', 'Invalid preset ID'),
    });
  }
  try {
    db.prepare('DELETE FROM tag_presets WHERE id = ?').run(id);
    res.json({ success: true });
  } catch (err: unknown) {
    console.error('[API] /api/tag-presets DELETE error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'タグプリセットの削除に失敗しました', 'Failed to delete tag preset'),
    });
  }
});

router.post('/tag-presets/:id/apply', (req, res) => {
  const locale = resolveRequestLocale(req);
  const id = parsePositiveInt(req.params.id);
  if (id === null) {
    return res.status(400).json({
      error: pickLocale(locale, 'プリセットIDが不正です', 'Invalid preset ID'),
    });
  }
  try {
    const preset = db.prepare('SELECT * FROM tag_presets WHERE id = ?').get(id) as
      | TagPresetRow
      | undefined;
    if (!preset) {
      return res.status(404).json({
        error: pickLocale(locale, 'プリセットが見つかりません', 'Preset not found'),
      });
    }

    const parsedIds: unknown = JSON.parse(preset.tag_ids || '[]');
    const tagIds = Array.isArray(parsedIds) ? parseUniquePositiveIntIds(parsedIds) : [];

    const applyTx = db.transaction(() => {
      // 全ピン留めを一旦解除
      db.prepare('UPDATE tags SET is_pinned = 0 WHERE is_pinned != 0').run();

      // プリセットに含まれるタグをピン留めに一括設定（チャンク分割 <= 400）
      for (const chunk of chunkArray(tagIds, SQL_IN_CHUNK_SIZE)) {
        const placeholders = chunk.map(() => '?').join(',');
        db.prepare(`UPDATE tags SET is_pinned = 1 WHERE id IN (${placeholders})`).run(...chunk);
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
    res.status(500).json({
      error: pickLocale(locale, 'タグプリセットの適用に失敗しました', 'Failed to apply tag preset'),
    });
  }
});

export default router;
