import express from 'express';
import {
  db,
  queryFiles,
  getMediaFileById,
  updateFileBookMeta,
  batchUpdateFileBookMeta,
  getBookMetaSuggestions,
  type BookMetaPatch,
  type SearchQueryOptions,
} from '../../db.ts';
import { pickLocale, resolveRequestLocale } from '../../i18n.ts';
import { parsePositiveInt } from '../utils.ts';

const router = express.Router();

// Query Media (Recursive Tag Search + AND/OR/NOT + SmartList compatible)
router.post('/media/query', (req, res) => {
  try {
    const options: SearchQueryOptions = req.body || {};
    if (options.all || options.limit === undefined) {
      options.all = true;
      options.limit = 200000;
    }
    const result = queryFiles(options);
    res.json({
      items: result.items,
      tagMap: result.tagMap,
      total: result.total,
      count: result.items.length,
      hasMore: result.hasMore,
      nextCursor: result.nextCursor ?? null,
      limit: result.limit,
      offset: result.offset,
    });
  } catch (err) {
    console.error('[API] /api/media/query error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'メディア検索に失敗しました',
        'Failed to query media'
      ),
    });
  }
});

// Media / Files Pagination Query API (LIMIT / OFFSET support & all=true batch fetch)
const handleMediaList = (req: express.Request, res: express.Response) => {
  try {
    const isAll = req.query.all === 'true' || req.query.all === '1' || req.query.limit === undefined;
    const limit = isAll
      ? 200000
      : Math.max(1, parseInt(String(req.query.limit), 10) || 200000);
    const offset =
      req.query.offset !== undefined ? Math.max(0, parseInt(String(req.query.offset), 10) || 0) : 0;
    const mediaType = (req.query.mediaType || 'all') as
      | 'all'
      | 'image'
      | 'video'
      | 'animation'
      | 'pdf';
    const folderId =
      req.query.folderId !== undefined && req.query.folderId !== ''
        ? parseInt(String(req.query.folderId), 10)
        : null;
    const isDeleted = req.query.isDeleted === 'true' || req.query.isDeleted === '1';
    const searchText = req.query.search
      ? String(req.query.search)
      : req.query.searchText
      ? String(req.query.searchText)
      : '';
    const author = req.query.author ? String(req.query.author) : undefined;
    const sourceWork = req.query.sourceWork ? String(req.query.sourceWork) : undefined;
    const seriesName = req.query.seriesName ? String(req.query.seriesName) : undefined;
    let sortBy = (req.query.sortBy || 'taken_at') as SearchQueryOptions['sortBy'];
    let sortOrder = (req.query.sortOrder || 'desc') as 'asc' | 'desc';
    if (req.query.sort === 'custom') {
      sortBy = 'custom';
      sortOrder = 'asc';
    } else if (req.query.sort === 'date_desc') {
      sortBy = 'taken_at';
      sortOrder = 'desc';
    }
    const untaggedOnly = req.query.untaggedOnly === 'true' || req.query.untaggedOnly === '1';
    const favoriteOnly =
      req.query.fav === '1' ||
      req.query.fav === 'true' ||
      req.query.favorite === 'true' ||
      req.query.favorite === '1' ||
      req.query.favoriteOnly === 'true' ||
      req.query.favoriteOnly === '1';

    const favoriteFirst =
      req.query.fav_first === '1' ||
      req.query.fav_first === 'true' ||
      req.query.favoriteFirst === 'true' ||
      req.query.favoriteFirst === '1';

    const collapseStacks =
      req.query.collapse_stacks === '1' ||
      req.query.collapse_stacks === 'true' ||
      req.query.collapseStacks === 'true' ||
      req.query.collapseStacks === '1';

    const daysWithin =
      req.query.daysWithin !== undefined && req.query.daysWithin !== ''
        ? parseInt(String(req.query.daysWithin), 10)
        : undefined;

    const includeMode =
      req.query.mode === 'OR' || req.query.includeMode === 'OR' ? 'OR' : 'AND';

    const includeTagIds: number[] = [];
    if (req.query.tagId) {
      const tid = parseInt(String(req.query.tagId), 10);
      if (!isNaN(tid)) includeTagIds.push(tid);
    }
    if (req.query.include) {
      String(req.query.include)
        .split(',')
        .forEach((id) => {
          const n = parseInt(id.trim(), 10);
          if (!isNaN(n)) includeTagIds.push(n);
        });
    }
    if (req.query.includeTagIds) {
      String(req.query.includeTagIds)
        .split(',')
        .forEach((id) => {
          const n = parseInt(id.trim(), 10);
          if (!isNaN(n)) includeTagIds.push(n);
        });
    }

    const excludeTagIds: number[] = [];
    if (req.query.exclude) {
      String(req.query.exclude)
        .split(',')
        .forEach((id) => {
          const n = parseInt(id.trim(), 10);
          if (!isNaN(n)) excludeTagIds.push(n);
        });
    }
    if (req.query.excludeTagIds) {
      String(req.query.excludeTagIds)
        .split(',')
        .forEach((id) => {
          const n = parseInt(id.trim(), 10);
          if (!isNaN(n)) excludeTagIds.push(n);
        });
    }

    const result = queryFiles({
      all: isAll,
      limit,
      offset,
      mediaType,
      folderId,
      isDeleted,
      searchText,
      author,
      sourceWork,
      seriesName,
      sortBy,
      sortOrder,
      untaggedOnly,
      favoriteOnly,
      favoriteFirst,
      collapseStacks,
      daysWithin,
      includeMode,
      includeTagIds,
      excludeTagIds,
      recursive: req.query.recursive !== 'false' && req.query.recursive !== '0',
    });

    res.json({
      items: result.items,
      files: result.items,
      tagMap: result.tagMap,
      total: result.total,
      count: result.items.length,
      hasMore: result.hasMore,
      limit: result.limit,
      offset: result.offset,
    });
  } catch (err) {
    console.error('[API] /api/media error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        'メディア一覧の取得に失敗しました',
        'Failed to load media list'
      ),
    });
  }
};

router.get('/media', handleMediaList);

// Smart Bookshelf Book Metadata APIs
router.get('/media/book-meta-suggestions', (req, res) => {
  try {
    res.json({ ok: true, ...getBookMetaSuggestions() });
  } catch (err) {
    console.error('[BookMeta] suggestions error:', err);
    res.status(500).json({
      error: pickLocale(
        resolveRequestLocale(req),
        '書誌メタデータ候補の取得に失敗しました',
        'Failed to load book metadata suggestions'
      ),
    });
  }
});

router.patch('/media/:id/book-meta', (req, res) => {
  const locale = resolveRequestLocale(req);
  const fileId = parsePositiveInt(req.params.id);
  if (fileId === null) {
    res.status(400).json({
      error: pickLocale(locale, 'ファイルIDが不正です', 'Invalid file ID'),
    });
    return;
  }
  try {
    const body = req.body || {};
    const patch: BookMetaPatch = {
      ...(body.author !== undefined ? { author: body.author } : {}),
      ...(body.source_work !== undefined
        ? { source_work: body.source_work }
        : body.sourceWork !== undefined
        ? { source_work: body.sourceWork }
        : {}),
      ...(body.series_name !== undefined
        ? { series_name: body.series_name }
        : body.seriesName !== undefined
        ? { series_name: body.seriesName }
        : {}),
      ...(body.volume_number !== undefined
        ? { volume_number: body.volume_number }
        : body.volumeNumber !== undefined
        ? { volume_number: body.volumeNumber }
        : {}),
    };
    updateFileBookMeta(fileId, patch);
    const updated = getMediaFileById(fileId);
    res.json({ ok: true, file: updated });
  } catch (err) {
    console.error('[BookMeta] single update error:', err);
    res.status(500).json({
      error: pickLocale(locale, '書誌メタデータの更新に失敗しました', 'Failed to update book metadata'),
    });
  }
});

router.post('/media/batch-book-meta', (req, res) => {
  const locale = resolveRequestLocale(req);
  try {
    const body = req.body || {};
    let updates: Array<{ id: number } & BookMetaPatch> = [];

    if (Array.isArray(body.items)) {
      updates = body.items
        .map((raw: Record<string, unknown>) => {
          const id = parsePositiveInt(raw?.id);
          if (id === null) return null;
          return {
            id,
            ...(raw.author !== undefined ? { author: raw.author as string | null } : {}),
            ...(raw.source_work !== undefined
              ? { source_work: raw.source_work as string | null }
              : raw.sourceWork !== undefined
              ? { source_work: raw.sourceWork as string | null }
              : {}),
            ...(raw.series_name !== undefined
              ? { series_name: raw.series_name as string | null }
              : raw.seriesName !== undefined
              ? { series_name: raw.seriesName as string | null }
              : {}),
            ...(raw.volume_number !== undefined
              ? { volume_number: raw.volume_number as number | null }
              : raw.volumeNumber !== undefined
              ? { volume_number: raw.volumeNumber as number | null }
              : {}),
          };
        })
        .filter((u: ({ id: number } & BookMetaPatch) | null): u is { id: number } & BookMetaPatch => u !== null);
    } else if (Array.isArray(body.fileIds)) {
      const ids = (body.fileIds as unknown[])
        .map((v) => parsePositiveInt(v))
        .filter((n): n is number => n !== null);
      updates = ids.map((id) => ({
        id,
        ...(body.author !== undefined ? { author: body.author } : {}),
        ...(body.source_work !== undefined
          ? { source_work: body.source_work }
          : body.sourceWork !== undefined
          ? { source_work: body.sourceWork }
          : {}),
        ...(body.series_name !== undefined
          ? { series_name: body.series_name }
          : body.seriesName !== undefined
          ? { series_name: body.seriesName }
          : {}),
        ...(body.volume_number !== undefined
          ? { volume_number: body.volume_number }
          : body.volumeNumber !== undefined
          ? { volume_number: body.volumeNumber }
          : {}),
      }));
    } else {
      res.status(400).json({
        error: pickLocale(
          locale,
          'items または fileIds 配列を指定してください',
          'items or fileIds array required'
        ),
      });
      return;
    }

    const updatedCount = batchUpdateFileBookMeta(updates);
    res.json({ ok: true, updatedCount, suggestions: getBookMetaSuggestions() });
  } catch (err) {
    console.error('[BookMeta] batch update error:', err);
    res.status(500).json({
      error: pickLocale(
        locale,
        '書誌メタデータの一括更新に失敗しました',
        'Failed to batch update book metadata'
      ),
    });
  }
});

// Update Media Metadata (Rating / Notes)
router.patch('/media/:id', (req, res, next) => {
  if (req.params.id === 'reorder') {
    next();
    return;
  }
  const locale = resolveRequestLocale(req);
  const fileId = parsePositiveInt(req.params.id);
  if (fileId === null) {
    res.status(400).json({
      error: pickLocale(locale, 'ファイルIDが不正です', 'Invalid file ID'),
    });
    return;
  }
  const { rating, notes } = req.body || {};

  try {
    if (typeof rating === 'number' && Number.isFinite(rating)) {
      db.prepare('UPDATE files SET rating = ? WHERE id = ?').run(rating, fileId);
    }
    if (typeof notes === 'string') {
      db.prepare('UPDATE files SET notes = ? WHERE id = ?').run(notes, fileId);
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('[API] PATCH /api/media/:id error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'メタデータの更新に失敗しました', 'Failed to update media metadata'),
    });
  }
});

// Favorite Toggle & Batch APIs
router.patch('/media/:id/favorite', (req, res) => {
  const locale = resolveRequestLocale(req);
  const fileId = parsePositiveInt(req.params.id);
  const { isFavorite } = req.body || {};
  if (fileId === null) {
    res.status(400).json({
      error: pickLocale(locale, 'ファイルIDが不正です', 'Invalid file ID'),
    });
    return;
  }
  const favVal = isFavorite ? 1 : 0;
  const ratingVal = isFavorite ? 5 : 0;
  try {
    db.prepare('UPDATE files SET is_favorite = ?, rating = ? WHERE id = ?').run(
      favVal,
      ratingVal,
      fileId
    );
    res.json({ success: true, id: fileId, is_favorite: favVal });
  } catch (err) {
    console.error('[API] favorite toggle error:', err);
    res.status(500).json({
      error: pickLocale(locale, 'お気に入り状態の更新に失敗しました', 'Failed to update favorite state'),
    });
  }
});

router.post('/media/batch-favorite', (req, res) => {
  const locale = resolveRequestLocale(req);
  const {
    fileIds = [],
    mediaIds = [],
    ids: reqIds = [],
    isFavorite,
    is_favorite,
  } = req.body || {};
  const rawIds =
    Array.isArray(fileIds) && fileIds.length > 0
      ? fileIds
      : Array.isArray(mediaIds) && mediaIds.length > 0
      ? mediaIds
      : Array.isArray(reqIds)
      ? reqIds
      : [];
  const ids = rawIds
    .map((v: unknown) => parsePositiveInt(v))
    .filter((id: number | null): id is number => id !== null);
  if (ids.length === 0) {
    res.status(400).json({
      error: pickLocale(locale, 'fileIds を指定してください', 'fileIds required'),
    });
    return;
  }
  const favBool =
    is_favorite !== undefined
      ? Boolean(is_favorite)
      : isFavorite !== undefined
      ? Boolean(isFavorite)
      : true;
  const favVal = favBool ? 1 : 0;
  const ratingVal = favBool ? 5 : 0;
  try {
    const stmt = db.prepare('UPDATE files SET is_favorite = ?, rating = ? WHERE id = ?');
    const tx = db.transaction(() => {
      for (const id of ids) {
        stmt.run(favVal, ratingVal, id);
      }
    });
    tx();
    res.json({ success: true, count: ids.length, is_favorite: favVal });
  } catch (err) {
    console.error('[API] batch-favorite error:', err);
    res.status(500).json({
      error: pickLocale(
        locale,
        'お気に入りの一括更新に失敗しました',
        'Failed to batch update favorites'
      ),
    });
  }
});

export default router;
