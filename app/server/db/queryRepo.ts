import type Database from 'better-sqlite3';
import type { DbTagBadge, DbFileRow, QueriedMediaFileItem } from './types.ts';
import { ensureFileAiTagsSchemaWithDb, isWdTagsFtsReady } from './wdTagsRepo.ts';

const FILES_FTS_VERSION = 'v1_trigram';
let isFilesFtsReady = false;

export function ensureFilesFtsIndexWithDb(db: Database.Database): void {
  try {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS files_fts USING fts5(
        filename,
        relative_path,
        notes,
        author,
        source_work,
        series_name,
        content='files',
        content_rowid='id',
        tokenize='trigram'
      );

      CREATE TRIGGER IF NOT EXISTS files_fts_ai AFTER INSERT ON files BEGIN
        INSERT INTO files_fts(rowid, filename, relative_path, notes, author, source_work, series_name)
        VALUES (new.id, COALESCE(new.filename, ''), COALESCE(new.relative_path, ''), COALESCE(new.notes, ''), COALESCE(new.author, ''), COALESCE(new.source_work, ''), COALESCE(new.series_name, ''));
      END;

      CREATE TRIGGER IF NOT EXISTS files_fts_ad AFTER DELETE ON files BEGIN
        INSERT INTO files_fts(files_fts, rowid, filename, relative_path, notes, author, source_work, series_name)
        VALUES ('delete', old.id, COALESCE(old.filename, ''), COALESCE(old.relative_path, ''), COALESCE(old.notes, ''), COALESCE(old.author, ''), COALESCE(old.source_work, ''), COALESCE(old.series_name, ''));
      END;

      CREATE TRIGGER IF NOT EXISTS files_fts_au AFTER UPDATE OF filename, relative_path, notes, author, source_work, series_name ON files BEGIN
        INSERT INTO files_fts(files_fts, rowid, filename, relative_path, notes, author, source_work, series_name)
        VALUES ('delete', old.id, COALESCE(old.filename, ''), COALESCE(old.relative_path, ''), COALESCE(old.notes, ''), COALESCE(old.author, ''), COALESCE(old.source_work, ''), COALESCE(old.series_name, ''));
        INSERT INTO files_fts(rowid, filename, relative_path, notes, author, source_work, series_name)
        VALUES (new.id, COALESCE(new.filename, ''), COALESCE(new.relative_path, ''), COALESCE(new.notes, ''), COALESCE(new.author, ''), COALESCE(new.source_work, ''), COALESCE(new.series_name, ''));
      END;
    `);

    const marker = db
      .prepare("SELECT value FROM app_settings WHERE key = 'files_fts_version'")
      .get() as { value?: string } | undefined;

    if (marker?.value !== FILES_FTS_VERSION) {
      const t0 = performance.now();
      db.exec("INSERT INTO files_fts(files_fts) VALUES('rebuild');");
      db.prepare(`
        INSERT INTO app_settings (key, value, updated_at)
        VALUES ('files_fts_version', ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET
          value = excluded.value,
          updated_at = datetime('now')
      `).run(FILES_FTS_VERSION);
      const elapsed = (performance.now() - t0).toFixed(1);
      console.log(`[DB FTS5] Built files_fts (${FILES_FTS_VERSION}) index in ${elapsed}ms`);
    }

    isFilesFtsReady = true;
  } catch (err) {
    isFilesFtsReady = false;
    console.warn('[DB FTS5] Failed to initialize files_fts (falling back to LIKE):', err);
  }
  ensureFileAiTagsSchemaWithDb(db);
}

function toFts5TrigramPhrase(term: string): string {
  return `"${term.replace(/"/g, '""')}"`;
}

export interface SearchQueryOptions {
  includeMode?: 'AND' | 'OR';
  includeTagIds?: number[];
  excludeTagIds?: number[];
  untaggedOnly?: boolean;
  favoriteOnly?: boolean;
  favoriteFirst?: boolean;
  collapseStacks?: boolean;
  daysWithin?: number;
  mediaType?: 'all' | 'image' | 'video' | 'animation' | 'pdf';
  folderId?: number | null;
  isDeleted?: boolean;
  searchText?: string;
  author?: string | null;
  sourceWork?: string | null;
  seriesName?: string | null;
  recursive?: boolean;
  sortBy?:
    | 'taken_at'
    | 'created_at'
    | 'file_size'
    | 'filename'
    | 'rating'
    | 'custom'
    | 'custom_order'
    | 'random';
  sortOrder?: 'asc' | 'desc';
  randomSeed?: number;
  limit?: number;
  offset?: number;
  cursor?: string | null;
  all?: boolean;
}

export interface QueryFilesResult {
  items: QueriedMediaFileItem[];
  files: QueriedMediaFileItem[];
  total: number;
  count: number;
  hasMore: boolean;
  nextCursor?: string | null;
  limit?: number;
  offset?: number;
  tagMap?: Record<number, DbTagBadge>;
}

interface FilesKeysetCursorPayload {
  s: string;
  o: 'asc' | 'desc';
  f: 0 | 1;
  fav: 0 | 1;
  v: string | number;
  id: number;
}

function encodeFilesCursor(payload: FilesKeysetCursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function decodeFilesCursor(raw: string | null | undefined): FilesKeysetCursorPayload | null {
  if (!raw || typeof raw !== 'string' || raw.length > 512) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(raw, 'base64url').toString('utf8')
    ) as Partial<FilesKeysetCursorPayload>;
    if (
      typeof parsed.s !== 'string' ||
      (parsed.o !== 'asc' && parsed.o !== 'desc') ||
      (parsed.f !== 0 && parsed.f !== 1) ||
      (parsed.fav !== 0 && parsed.fav !== 1) ||
      (typeof parsed.v !== 'string' && typeof parsed.v !== 'number') ||
      typeof parsed.id !== 'number' ||
      !Number.isInteger(parsed.id) ||
      parsed.id <= 0
    ) {
      return null;
    }
    return parsed as FilesKeysetCursorPayload;
  } catch {
    return null;
  }
}

function extractSortKeyValue(row: DbFileRow, sortBy: string): string | number {
  switch (sortBy) {
    case 'created_at':
      return row.created_at;
    case 'file_size':
      return row.file_size;
    case 'filename':
      return row.filename;
    case 'rating':
      return row.rating;
    case 'custom':
    case 'custom_order':
      return row.custom_order ?? row.id * 1000.0;
    case 'taken_at':
    default:
      return row.taken_at ?? row.created_at;
  }
}

function buildTagChildrenMap(db: Database.Database): Map<number, number[]> {
  const allTags = db
    .prepare('SELECT id, parent_id FROM tags')
    .all() as Array<{ id: number; parent_id: number | null }>;
  const childMap = new Map<number, number[]>();
  for (const t of allTags) {
    if (t.parent_id !== null) {
      let list = childMap.get(t.parent_id);
      if (!list) {
        list = [];
        childMap.set(t.parent_id, list);
      }
      list.push(t.id);
    }
  }
  return childMap;
}

function expandDescendantIdsFromMap(
  childMap: Map<number, number[]>,
  seedTagIds: number[]
): number[] {
  if (seedTagIds.length === 0) return [];
  const result = new Set<number>();
  const queue = [...seedTagIds];
  while (queue.length > 0) {
    const cur = queue.pop()!;
    if (!result.has(cur)) {
      result.add(cur);
      const children = childMap.get(cur);
      if (children) {
        queue.push(...children);
      }
    }
  }
  return Array.from(result);
}

/**
 * 子孫タグID群をメモリ上のツリー走査で高速に事前展開
 */
export function expandDescendantTagIdsWithDb(
  db: Database.Database,
  seedTagIds: number[]
): number[] {
  if (seedTagIds.length === 0) return [];
  const childMap = buildTagChildrenMap(db);
  return expandDescendantIdsFromMap(childMap, seedTagIds);
}

export function buildQueryWhereWithDb(
  db: Database.Database,
  options: SearchQueryOptions
): {
  whereClauses: string[];
  params: (string | number)[];
} {
  const {
    includeMode = 'AND',
    includeTagIds = [],
    excludeTagIds = [],
    untaggedOnly = false,
    favoriteOnly = false,
    daysWithin,
    mediaType = 'all',
    folderId = null,
    isDeleted = false,
    searchText = '',
    recursive = true,
  } = options;

  const whereClauses: string[] = ['f.is_deleted = ?'];
  const params: (string | number)[] = [isDeleted ? 1 : 0];

  if (favoriteOnly) {
    whereClauses.push('f.is_favorite = 1');
  }

  if (options.collapseStacks) {
    whereClauses.push('(f.stack_id IS NULL OR f.is_stack_cover = 1)');
  }

  if (daysWithin !== undefined && Number(daysWithin) > 0) {
    whereClauses.push("COALESCE(f.taken_at, f.created_at) >= datetime('now', ?)");
    params.push(`-${Number(daysWithin)} days`);
  }

  if (mediaType === 'image' || mediaType === 'video' || mediaType === 'pdf') {
    whereClauses.push('f.media_type = ?');
    params.push(mediaType);
  } else if (mediaType === 'animation') {
    whereClauses.push('f.is_animated = 1');
  } else if (!isDeleted) {
    whereClauses.push("(f.media_type IS NULL OR f.media_type != 'pdf')");
  }

  if (folderId !== null && folderId !== undefined) {
    whereClauses.push('f.folder_id = ?');
    params.push(folderId);
  }

  if (options.author && options.author.trim()) {
    whereClauses.push('f.author = ?');
    params.push(options.author.trim());
  }

  if (options.sourceWork && options.sourceWork.trim()) {
    whereClauses.push('f.source_work = ?');
    params.push(options.sourceWork.trim());
  }

  if (options.seriesName && options.seriesName.trim()) {
    whereClauses.push('f.series_name = ?');
    params.push(options.seriesName.trim());
  }

  const trimmedSearch = searchText.trim();
  if (trimmedSearch) {
    if (isFilesFtsReady && trimmedSearch.length >= 3) {
      const ftsPhrase = toFts5TrigramPhrase(trimmedSearch);
      if (isWdTagsFtsReady()) {
        whereClauses.push(
          '(f.id IN (SELECT rowid FROM files_fts WHERE files_fts MATCH ?) OR f.id IN (SELECT rowid FROM file_ai_tags_fts WHERE file_ai_tags_fts MATCH ?))'
        );
        params.push(ftsPhrase, ftsPhrase);
      } else {
        whereClauses.push('f.id IN (SELECT rowid FROM files_fts WHERE files_fts MATCH ?)');
        params.push(ftsPhrase);
      }
    } else {
      whereClauses.push(
        '(f.filename LIKE ? OR f.relative_path LIKE ? OR f.notes LIKE ? OR f.author LIKE ? OR f.source_work LIKE ? OR f.series_name LIKE ?)'
      );
      const likeParam = `%${trimmedSearch}%`;
      params.push(likeParam, likeParam, likeParam, likeParam, likeParam, likeParam);
    }
  }

  let cachedChildMap: Map<number, number[]> | null = null;
  const getChildMap = (): Map<number, number[]> => {
    if (!cachedChildMap) {
      cachedChildMap = buildTagChildrenMap(db);
    }
    return cachedChildMap;
  };

  if (untaggedOnly) {
    whereClauses.push('NOT EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id)');
  } else if (includeTagIds.length > 0) {
    if (includeMode === 'AND') {
      for (const tagId of includeTagIds) {
        const expanded = recursive
          ? expandDescendantIdsFromMap(getChildMap(), [tagId])
          : [tagId];
        if (expanded.length === 1) {
          whereClauses.push(
            'EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id = ?)'
          );
          params.push(expanded[0]);
        } else {
          const ph = expanded.map(() => '?').join(',');
          whereClauses.push(
            `EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id IN (${ph}))`
          );
          params.push(...expanded);
        }
        // 非再帰モード（親タグ直下・子タグ未設定のみ）時は、配下の子孫タグを持つファイルを厳密に除外
        if (!recursive) {
          const strictDescendants = expandDescendantIdsFromMap(getChildMap(), [tagId]).filter(
            (id) => id !== tagId
          );
          if (strictDescendants.length > 0) {
            const phDesc = strictDescendants.map(() => '?').join(',');
            whereClauses.push(
              `NOT EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id IN (${phDesc}))`
            );
            params.push(...strictDescendants);
          }
        }
      }
    } else {
      const expanded = recursive
        ? expandDescendantIdsFromMap(getChildMap(), includeTagIds)
        : includeTagIds;
      if (expanded.length === 1) {
        whereClauses.push(
          'EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id = ?)'
        );
        params.push(expanded[0]);
      } else {
        const ph = expanded.map(() => '?').join(',');
        whereClauses.push(
          `EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id IN (${ph}))`
        );
        params.push(...expanded);
      }
      if (!recursive) {
        const includeSet = new Set(includeTagIds);
        const strictDescendants = expandDescendantIdsFromMap(getChildMap(), includeTagIds).filter(
          (id) => !includeSet.has(id)
        );
        if (strictDescendants.length > 0) {
          const phDesc = strictDescendants.map(() => '?').join(',');
          whereClauses.push(
            `NOT EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id IN (${phDesc}))`
          );
          params.push(...strictDescendants);
        }
      }
    }
  }

  if (excludeTagIds.length > 0) {
    const expanded = recursive
      ? expandDescendantIdsFromMap(getChildMap(), excludeTagIds)
      : excludeTagIds;
    if (expanded.length === 1) {
      whereClauses.push(
        'NOT EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id = ?)'
      );
      params.push(expanded[0]);
    } else {
      const ph = expanded.map(() => '?').join(',');
      whereClauses.push(
        `NOT EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = f.id AND ft.tag_id IN (${ph}))`
      );
      params.push(...expanded);
    }
  }

  return { whereClauses, params };
}

export function countFilesWithDb(db: Database.Database, options: SearchQueryOptions): number {
  const { whereClauses, params } = buildQueryWhereWithDb(db, options);
  const sql = `SELECT COUNT(*) AS total FROM files f WHERE ${whereClauses.join(' AND ')}`;
  const row = db.prepare(sql).get(...params) as { total: number } | undefined;
  return row ? row.total : 0;
}

export function queryFilesWithDb(
  db: Database.Database,
  options: SearchQueryOptions
): QueryFilesResult {
  const {
    limit,
    offset = 0,
    sortBy = 'taken_at',
    sortOrder = 'desc',
  } = options;

  const { whereClauses, params } = buildQueryWhereWithDb(db, options);

  const validSortColumns: Record<string, string> = {
    taken_at: 'COALESCE(f.taken_at, f.created_at)',
    created_at: 'f.created_at',
    file_size: 'f.file_size',
    filename: 'f.filename',
    rating: 'f.rating',
    custom: 'COALESCE(f.custom_order, f.id * 1000.0)',
    custom_order: 'COALESCE(f.custom_order, f.id * 1000.0)',
    random: 'RANDOM()',
  };
  const hasSeededRandom =
    sortBy === 'random' &&
    typeof options.randomSeed === 'number' &&
    Number.isFinite(options.randomSeed);
  const orderCol = hasSeededRandom
    ? '((((f.id + ?) * 2654435761) >> 8) & 2147483647)'
    : validSortColumns[sortBy] || validSortColumns.taken_at;
  const normalizedOrder: 'asc' | 'desc' = sortOrder === 'asc' ? 'asc' : 'desc';
  const orderDir = sortBy === 'random' ? '' : normalizedOrder === 'asc' ? 'ASC' : 'DESC';
  const favoriteFlag: 0 | 1 = options.favoriteFirst ? 1 : 0;
  const favoritePrefix = options.favoriteFirst ? 'f.is_favorite DESC, ' : '';

  const isPaginated = !options.all && limit !== undefined && limit > 0;
  const parsedCursor =
    isPaginated && sortBy !== 'random' ? decodeFilesCursor(options.cursor) : null;
  const activeCursor =
    parsedCursor &&
    parsedCursor.s === sortBy &&
    parsedCursor.o === normalizedOrder &&
    parsedCursor.f === favoriteFlag
      ? parsedCursor
      : null;

  let total = -1;
  if (isPaginated && !activeCursor) {
    total = countFilesWithDb(db, options);
  }

  const effectiveWhere = [...whereClauses];
  const queryParams: (string | number)[] = [...params];

  if (activeCursor) {
    const afterCoreClause =
      normalizedOrder === 'desc'
        ? `(${orderCol}, f.id) < (?, ?)`
        : `((${orderCol} > ?) OR (${orderCol} = ? AND f.id < ?))`;
    const afterCoreParams: (string | number)[] =
      normalizedOrder === 'desc'
        ? [activeCursor.v, activeCursor.id]
        : [activeCursor.v, activeCursor.v, activeCursor.id];

    if (options.favoriteFirst) {
      if (activeCursor.fav === 1) {
        effectiveWhere.push(`(f.is_favorite = 0 OR (f.is_favorite = 1 AND ${afterCoreClause}))`);
      } else {
        effectiveWhere.push(`(f.is_favorite = 0 AND ${afterCoreClause})`);
      }
      queryParams.push(...afterCoreParams);
    } else {
      effectiveWhere.push(afterCoreClause);
      queryParams.push(...afterCoreParams);
    }
  }

  const effectiveOrderExpr =
    options.untaggedOnly && !activeCursor && (sortBy === 'taken_at' || sortBy === 'created_at')
      ? `+${orderCol}`
      : orderCol;

  let sql = `
    SELECT
      f.id, f.folder_id, f.relative_path, f.filename, f.original_name, f.ext,
      f.media_type, f.file_size, f.file_hash, f.content_hash,
      f.width, f.height, f.aspect_ratio, f.duration, f.page_count,
      f.thumbnail_path, f.preview_path, f.taken_at, f.mtime,
      f.is_deleted, f.deleted_at, f.original_path_before_trash,
      f.rating, f.is_favorite, f.thumb_version, f.notes, f.rotation, f.custom_order, f.created_at,
      f.stack_id, f.stack_order, f.is_stack_cover, f.is_animated,
      f.author, f.source_work, f.series_name, f.volume_number,
      wf.name AS folder_name
    FROM files f
    LEFT JOIN watched_folders wf ON wf.id = f.folder_id
    WHERE ${effectiveWhere.join(' AND ')}
    ORDER BY ${favoritePrefix}${effectiveOrderExpr} ${orderDir}, f.id DESC
  `;

  if (hasSeededRandom) {
    queryParams.push(Math.floor(options.randomSeed!));
  }
  const safeLimit = options.all ? 200000 : limit !== undefined && limit > 0 ? limit : 200000;
  if (activeCursor) {
    sql += ' LIMIT ?';
    queryParams.push(safeLimit + 1);
  } else {
    sql += ' LIMIT ? OFFSET ?';
    queryParams.push(safeLimit, offset);
  }

  const rawFileRows = db.prepare(sql).all(...queryParams) as DbFileRow[];
  const cursorHasMore = activeCursor ? rawFileRows.length > safeLimit : false;
  const fileRows = activeCursor && cursorHasMore ? rawFileRows.slice(0, safeLimit) : rawFileRows;

  if (fileRows.length === 0) {
    return {
      items: [],
      files: [],
      total: activeCursor ? -1 : total,
      count: 0,
      hasMore: false,
      nextCursor: null,
      limit,
      offset,
    };
  }

  const fileIdList = fileRows.map((r) => r.id);
  const fileTagIdMap = new Map<number, number[]>();
  const referencedTagIds = new Set<number>();

  const CHUNK_SIZE = 500;
  if (fileIdList.length > 2000) {
    // Large bulk load (e.g., timeline scrub all=true): single covering-index pass avoids ~90 IN(...) queries
    const fileIdSet = new Set(fileIdList);
    const linkIter = db
      .prepare('SELECT file_id, tag_id FROM file_tags')
      .raw(true)
      .iterate() as IterableIterator<[number, number]>;
    for (const [fid, tid] of linkIter) {
      if (!fileIdSet.has(fid)) continue;
      let list = fileTagIdMap.get(fid);
      if (!list) {
        list = [];
        fileTagIdMap.set(fid, list);
      }
      list.push(tid);
      if (activeCursor) referencedTagIds.add(tid);
    }
  } else {
    for (let i = 0; i < fileIdList.length; i += CHUNK_SIZE) {
      const chunk = fileIdList.slice(i, i + CHUNK_SIZE);
      const ph = chunk.map(() => '?').join(',');
      const tagLinks = db
        .prepare(`SELECT file_id, tag_id FROM file_tags WHERE file_id IN (${ph})`)
        .all(...chunk) as Array<{ file_id: number; tag_id: number }>;

      for (const link of tagLinks) {
        let list = fileTagIdMap.get(link.file_id);
        if (!list) {
          list = [];
          fileTagIdMap.set(link.file_id, list);
        }
        list.push(link.tag_id);
        if (activeCursor) referencedTagIds.add(link.tag_id);
      }
    }
  }

  const tagMap: Record<number, DbTagBadge> = {};
  if (activeCursor) {
    if (referencedTagIds.size > 0) {
      const tagIds = Array.from(referencedTagIds);
      for (let i = 0; i < tagIds.length; i += CHUNK_SIZE) {
        const chunk = tagIds.slice(i, i + CHUNK_SIZE);
        const ph = chunk.map(() => '?').join(',');
        const matchedTags = db
          .prepare(`SELECT id, name, color, parent_id FROM tags WHERE id IN (${ph})`)
          .all(...chunk) as DbTagBadge[];
        for (const t of matchedTags) {
          tagMap[t.id] = t;
        }
      }
    }
  } else {
    const allDbTags = db.prepare('SELECT id, name, color, parent_id FROM tags').all() as DbTagBadge[];
    for (const t of allDbTags) {
      tagMap[t.id] = t;
    }
  }

  const stackCountMap = new Map<number, number>();
  const uniqueStackIds = Array.from(
    new Set(
      fileRows
        .map((r) => r.stack_id)
        .filter((sid): sid is number => typeof sid === 'number' && sid > 0)
    )
  );
  if (uniqueStackIds.length > 0) {
    for (let i = 0; i < uniqueStackIds.length; i += CHUNK_SIZE) {
      const chunk = uniqueStackIds.slice(i, i + CHUNK_SIZE);
      const ph = chunk.map(() => '?').join(',');
      const rows = db
        .prepare(
          `SELECT stack_id, COUNT(*) AS count FROM files WHERE is_deleted = 0 AND stack_id IN (${ph}) GROUP BY stack_id`
        )
        .all(...chunk) as Array<{ stack_id: number; count: number }>;
      for (const r of rows) {
        stackCountMap.set(r.stack_id, r.count);
      }
    }
  }

  const items: QueriedMediaFileItem[] = fileRows.map((row) => {
    const item: QueriedMediaFileItem = {
      id: row.id,
      ext: row.ext,
      media_type:
        row.media_type === 'video' ? 'video' : row.media_type === 'pdf' ? 'pdf' : 'image',
      file_size: row.file_size,
      file_hash: row.file_hash,
      width: row.width,
      height: row.height,
      filename: row.filename,
      taken_at: row.taken_at,
      mtime: row.mtime,
    };

    if (row.original_name && row.original_name !== row.filename) {
      item.original_name = row.original_name;
    }
    if (row.relative_path && row.relative_path !== row.filename) {
      item.relative_path = row.relative_path;
    }
    if (row.content_hash && row.content_hash !== row.file_hash) {
      item.content_hash = row.content_hash;
    }
    const standardThumb = row.file_hash ? `${row.file_hash}.webp` : null;
    if (row.thumbnail_path && row.thumbnail_path !== standardThumb) {
      item.thumbnail_path = row.thumbnail_path;
    }
    if (row.duration) item.duration = row.duration;
    if (row.page_count) item.page_count = row.page_count;
    if (row.preview_path) item.preview_path = row.preview_path;
    if (row.folder_id) item.folder_id = row.folder_id;
    if (row.is_favorite) item.is_favorite = 1;
    if (row.rating) item.rating = row.rating;
    if (row.rotation) item.rotation = row.rotation;
    if (row.notes) item.notes = row.notes;
    if (row.thumb_version) item.thumb_version = row.thumb_version;
    if (row.custom_order != null && row.custom_order !== row.id * 1000.0) {
      item.custom_order = row.custom_order;
    }
    if (row.stack_id) {
      item.stack_id = row.stack_id;
      if (row.stack_order) item.stack_order = row.stack_order;
      if (row.is_stack_cover) item.is_stack_cover = 1;
      const count = stackCountMap.get(row.stack_id);
      if (count) item.stack_count = count;
    }
    if (row.is_animated) {
      item.is_animated = 1;
    }
    if (row.author) item.author = row.author;
    if (row.source_work) item.source_work = row.source_work;
    if (row.series_name) item.series_name = row.series_name;
    if (row.volume_number !== null && row.volume_number !== undefined) {
      item.volume_number = row.volume_number;
    }
    if (row.is_deleted) {
      item.is_deleted = 1;
      if (row.deleted_at) item.deleted_at = row.deleted_at;
      if (row.original_path_before_trash) {
        item.original_path_before_trash = row.original_path_before_trash;
      }
    }

    const tags = fileTagIdMap.get(row.id);
    if (tags && tags.length > 0) {
      item.tags = tags;
    }

    return item;
  });

  if (options.all || limit === undefined) {
    total = items.length;
  }

  const hasMore = activeCursor
    ? cursorHasMore
    : isPaginated
    ? offset + items.length < total
    : false;

  const lastRow = fileRows[fileRows.length - 1];
  const nextCursor =
    hasMore && lastRow && sortBy !== 'random'
      ? encodeFilesCursor({
          s: sortBy,
          o: normalizedOrder,
          f: favoriteFlag,
          fav: lastRow.is_favorite ? 1 : 0,
          v: extractSortKeyValue(lastRow, sortBy),
          id: lastRow.id,
        })
      : null;

  return {
    items,
    files: items,
    tagMap,
    total,
    count: items.length,
    hasMore,
    nextCursor,
    limit,
    offset,
  };
}

/**
 * ID指定で完全なメディアレコード（付与タグ一覧付き）を取得
 */
export function getMediaFileByIdWithDb(
  db: Database.Database,
  fileId: number
): QueriedMediaFileItem | null {
  const row = db
    .prepare(`
      SELECT
        f.id, f.folder_id, f.relative_path, f.filename, f.original_name, f.ext,
        f.media_type, f.file_size, f.file_hash, f.content_hash,
        f.width, f.height, f.aspect_ratio, f.duration, f.page_count,
        f.thumbnail_path, f.preview_path, f.taken_at, f.mtime,
        f.is_deleted, f.deleted_at, f.original_path_before_trash,
        f.rating, f.is_favorite, f.thumb_version, f.notes, f.rotation, f.custom_order, f.created_at,
        f.stack_id, f.stack_order, f.is_stack_cover, f.is_animated,
        f.author, f.source_work, f.series_name, f.volume_number,
        wf.name AS folder_name
      FROM files f
      LEFT JOIN watched_folders wf ON wf.id = f.folder_id
      WHERE f.id = ?
    `)
    .get(fileId) as DbFileRow | undefined;

  if (!row) return null;

  const tagRows = db
    .prepare(`
      SELECT t.id, t.name, t.color, t.parent_id
      FROM file_tags ft
      JOIN tags t ON t.id = ft.tag_id
      WHERE ft.file_id = ?
      ORDER BY t.sort_order ASC, t.name ASC
    `)
    .all(fileId) as DbTagBadge[];

  return {
    ...row,
    thumbnail_path:
      row.thumbnail_path ||
      (row.content_hash || row.file_hash ? `${row.content_hash || row.file_hash}.webp` : null),
    preview_path:
      row.preview_path ||
      (row.content_hash || row.file_hash
        ? `${row.content_hash || row.file_hash}_preview.webp`
        : null),
    tags: tagRows,
  };
}
