import express from 'express';
import { db, countFiles, type SearchQueryOptions } from '../../db.ts';
import { parsePositiveInt } from '../utils.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';

const router = express.Router();

interface SmartListRow {
  id: number;
  name: string;
  icon: string;
  color: string;
  query_json: string;
  sort_order: number;
  created_at: string;
}

// 9. Smart Lists API (Saved AND/OR/NOT Search Queries)
router.get('/smart-lists', (_req, res) => {
  const lists = db
    .prepare('SELECT * FROM smart_lists ORDER BY sort_order ASC, id ASC')
    .all() as SmartListRow[];

  const parsed = lists.map((item) => {
    let query: SearchQueryOptions = {};
    try {
      query = JSON.parse(String(item.query_json || '{}'));
    } catch {
      query = {};
    }
    const matchingCount = countFiles(query);
    return {
      ...item,
      query,
      matchingCount,
    };
  });

  res.json({ smartLists: parsed });
});

// スマートリストの並び順一括更新
router.post('/smart-lists/reorder', (req, res) => {
  const locale = resolveRequestLocale(req);
  const { updates }: { updates?: Array<{ id: unknown; sort_order: unknown }> } = req.body || {};
  if (!Array.isArray(updates) || updates.length === 0) {
    res.status(400).json({
      error: pickLocale(locale, 'updates 配列を指定してください', 'updates array is required'),
    });
    return;
  }

  const normalized: Array<{ id: number; sort_order: number }> = [];
  for (const item of updates) {
    const id = parsePositiveInt(item?.id);
    const sortOrder = Number(item?.sort_order);
    if (id === null || !Number.isFinite(sortOrder)) {
      res.status(400).json({
        error: pickLocale(
          locale,
          'updates には有効な id と sort_order が必要です',
          'Each item in updates must include a valid id and sort_order'
        ),
      });
      return;
    }
    normalized.push({ id, sort_order: sortOrder });
  }

  const runTransaction = db.transaction(() => {
    const stmt = db.prepare('UPDATE smart_lists SET sort_order = ? WHERE id = ?');
    for (const item of normalized) {
      stmt.run(item.sort_order, item.id);
    }
  });

  try {
    runTransaction();
    res.json({ success: true });
  } catch (err: unknown) {
    console.error('Failed to reorder smart lists:', err);
    res.status(500).json({
      error: pickLocale(locale, 'スマートリストの並び替えに失敗しました', 'Failed to reorder smart lists'),
    });
  }
});

router.post('/smart-lists', (req, res) => {
  const locale = resolveRequestLocale(req);
  const { name, icon = 'Sparkles', color = '#8b5cf6', query = {}, sort_order } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) {
    res.status(400).json({
      error: pickLocale(
        locale,
        'スマートリスト名を入力してください',
        'Smart list name is required'
      ),
    });
    return;
  }

  if (sort_order !== undefined) {
    const parsedOrder = Number(sort_order);
    if (
      typeof sort_order === 'boolean' ||
      sort_order === null ||
      sort_order === '' ||
      !Number.isFinite(parsedOrder)
    ) {
      res.status(400).json({
        error: pickLocale(locale, '並び順(sort_order)が不正です', 'Invalid sort_order'),
      });
      return;
    }
  }

  try {
    const maxOrder = db
      .prepare('SELECT MAX(sort_order) as max_order FROM smart_lists')
      .get() as { max_order: number | null } | undefined;
    const nextOrder = sort_order !== undefined ? Number(sort_order) : ((maxOrder?.max_order ?? 0) + 10);
    const safeIcon = typeof icon === 'string' && icon.trim() ? icon.trim() : 'Sparkles';
    const safeColor = typeof color === 'string' && color.trim() ? color.trim() : '#8b5cf6';

    const info = db
      .prepare('INSERT INTO smart_lists (name, icon, color, query_json, sort_order) VALUES (?, ?, ?, ?, ?)')
      .run(name.trim(), safeIcon, safeColor, JSON.stringify(query || {}), nextOrder);

    const created = db
      .prepare('SELECT * FROM smart_lists WHERE id = ?')
      .get(info.lastInsertRowid) as SmartListRow | undefined;
    res.json({
      success: true,
      smartList: created,
      item: created ? { ...created, query: JSON.parse(created.query_json || '{}') } : null,
    });
  } catch (err: unknown) {
    console.error('[API] POST /api/smart-lists error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'スマートリストの作成に失敗しました', 'Failed to create smart list'),
    });
  }
});

router.patch('/smart-lists/:id', (req, res) => {
  const locale = resolveRequestLocale(req);
  const id = parsePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({
      error: pickLocale(locale, 'スマートリストIDが不正です', 'Invalid smart list ID'),
    });
    return;
  }
  const { name, icon, color, query, sort_order } = req.body || {};
  if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
    res.status(400).json({
      error: pickLocale(locale, 'スマートリスト名を入力してください', 'Smart list name is required'),
    });
    return;
  }
  if (sort_order !== undefined) {
    const parsedOrder = Number(sort_order);
    if (
      typeof sort_order === 'boolean' ||
      sort_order === null ||
      sort_order === '' ||
      !Number.isFinite(parsedOrder)
    ) {
      res.status(400).json({
        error: pickLocale(locale, '並び順(sort_order)が不正です', 'Invalid sort_order'),
      });
      return;
    }
  }

  try {
    const existing = db.prepare('SELECT * FROM smart_lists WHERE id = ?').get(id) as
      | SmartListRow
      | undefined;
    if (!existing) {
      res.status(404).json({
        error: pickLocale(locale, 'スマートリストが見つかりません', 'Not found'),
      });
      return;
    }

    const newName = name !== undefined ? name.trim() : existing.name;
    const newIcon = typeof icon === 'string' && icon.trim() ? icon.trim() : existing.icon;
    const newColor = typeof color === 'string' && color.trim() ? color.trim() : existing.color;
    const newOrder = sort_order !== undefined ? Number(sort_order) : existing.sort_order;
    const newQueryJson = query !== undefined ? JSON.stringify(query) : existing.query_json;

    db.prepare(`
      UPDATE smart_lists 
      SET name = ?, icon = ?, color = ?, query_json = ?, sort_order = ?
      WHERE id = ?
    `).run(newName, newIcon, newColor, newQueryJson, newOrder, id);

    const updated = db.prepare('SELECT * FROM smart_lists WHERE id = ?').get(id) as
      | SmartListRow
      | undefined;
    res.json({
      success: true,
      item: updated ? { ...updated, query: JSON.parse(updated.query_json || '{}') } : null,
      smartList: updated,
    });
  } catch (err: unknown) {
    console.error('[API] PATCH /api/smart-lists/:id error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'スマートリストの更新に失敗しました', 'Failed to update smart list'),
    });
  }
});

router.delete('/smart-lists/:id', (req, res) => {
  const locale = resolveRequestLocale(req);
  const id = parsePositiveInt(req.params.id);
  if (id === null) {
    res.status(400).json({
      error: pickLocale(locale, 'スマートリストIDが不正です', 'Invalid smart list ID'),
    });
    return;
  }
  try {
    db.prepare('DELETE FROM smart_lists WHERE id = ?').run(id);
    res.json({ ok: true });
  } catch (err: unknown) {
    console.error('[API] DELETE /api/smart-lists/:id error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'スマートリストの削除に失敗しました', 'Failed to delete smart list'),
    });
  }
});

export default router;
