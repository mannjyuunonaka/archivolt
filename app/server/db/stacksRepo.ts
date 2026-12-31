import type Database from 'better-sqlite3';
import type { DbTagBadge, DbFileRow, QueriedMediaFileItem } from './types.ts';
import { pickLocale, type ServerLocale } from '../i18n.ts';
import { chunkArray, SQL_IN_CHUNK_SIZE } from '../routes/utils.ts';

/**
 * スタックから1枚除外（残りが1枚ならスタック自動解消）
 */
export function removeFromStackWithDb(db: Database.Database, fileId: number): void {
  const file = db
    .prepare('SELECT stack_id, is_stack_cover FROM files WHERE id = ?')
    .get(fileId) as { stack_id: number | null; is_stack_cover: number } | undefined;
  if (!file || !file.stack_id) return;
  const stackId = file.stack_id;

  const tx = db.transaction(() => {
    db.prepare(
      'UPDATE files SET stack_id = NULL, stack_order = 0, is_stack_cover = 0 WHERE id = ?'
    ).run(fileId);

    const remaining = db
      .prepare('SELECT id FROM files WHERE stack_id = ? AND is_deleted = 0 ORDER BY stack_order ASC')
      .all(stackId) as Array<{ id: number }>;

    if (remaining.length <= 1) {
      db.prepare(
        'UPDATE files SET stack_id = NULL, stack_order = 0, is_stack_cover = 0 WHERE stack_id = ?'
      ).run(stackId);
    } else if (file.is_stack_cover === 1) {
      db.prepare('UPDATE files SET is_stack_cover = 1 WHERE id = ?').run(remaining[0].id);
    }
  });
  tx();
}

/**
 * Ensures every stack has valid cover/member integrity:
 * - If dissolveSingleMember is true and a stack has <= 1 remaining total files, clears stack columns.
 * - If a stack has active (is_deleted = 0) members and its active cover count !== 1, promotes the first active member.
 */
export function repairStacksIntegrityWithDb(
  db: Database.Database,
  stackIds?: number[],
  options?: { dissolveSingleMember?: boolean }
): { repairedCovers: number; dissolvedStacks: number } {
  const dissolveSingle = Boolean(options?.dissolveSingleMember);
  let repairedCovers = 0;
  let dissolvedStacks = 0;

  const tx = db.transaction(() => {
    let targetStackIds: number[];
    if (stackIds !== undefined) {
      targetStackIds = Array.from(
        new Set(stackIds.filter((id): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0))
      );
    } else {
      const sql = dissolveSingle
        ? `
          SELECT stack_id
          FROM files
          WHERE stack_id IS NOT NULL
          GROUP BY stack_id
          HAVING COUNT(*) <= 1
             OR (
               SUM(CASE WHEN is_deleted = 0 THEN 1 ELSE 0 END) > 0
               AND SUM(CASE WHEN is_deleted = 0 AND is_stack_cover = 1 THEN 1 ELSE 0 END) != 1
             )
        `
        : `
          SELECT stack_id
          FROM files
          WHERE stack_id IS NOT NULL AND is_deleted = 0
          GROUP BY stack_id
          HAVING COUNT(*) > 0
             AND SUM(CASE WHEN is_stack_cover = 1 THEN 1 ELSE 0 END) != 1
        `;
      targetStackIds = (db.prepare(sql).all() as Array<{ stack_id: number }>).map(
        (r) => r.stack_id
      );
    }

    if (targetStackIds.length === 0) return;

    const countAllStmt = db.prepare('SELECT COUNT(*) AS cnt FROM files WHERE stack_id = ?');
    const clearStackStmt = db.prepare(
      'UPDATE files SET stack_id = NULL, stack_order = 0, is_stack_cover = 0 WHERE stack_id = ?'
    );
    const activeMembersStmt = db.prepare(
      'SELECT id, is_stack_cover FROM files WHERE stack_id = ? AND is_deleted = 0 ORDER BY is_stack_cover DESC, stack_order ASC, id ASC'
    );
    const clearActiveCoversStmt = db.prepare(
      'UPDATE files SET is_stack_cover = 0 WHERE stack_id = ? AND is_deleted = 0'
    );
    const setCoverByIdStmt = db.prepare('UPDATE files SET is_stack_cover = 1 WHERE id = ?');

    for (const stackId of targetStackIds) {
      if (dissolveSingle) {
        const totalRow = countAllStmt.get(stackId) as { cnt: number };
        if (totalRow.cnt <= 1) {
          if (totalRow.cnt === 1) {
            clearStackStmt.run(stackId);
            dissolvedStacks++;
          }
          continue;
        }
      }

      const active = activeMembersStmt.all(stackId) as Array<{
        id: number;
        is_stack_cover: number;
      }>;
      if (active.length === 0) continue;

      let coverCount = 0;
      for (const m of active) {
        if (m.is_stack_cover === 1) coverCount++;
      }
      if (coverCount !== 1) {
        clearActiveCoversStmt.run(stackId);
        setCoverByIdStmt.run(active[0].id);
        repairedCovers++;
      }
    }
  });

  tx();
  return { repairedCovers, dissolvedStacks };
}

/**
 * 差分・シリーズ（スタック）の新規作成
 */
export function createMediaStackWithDb(
  db: Database.Database,
  fileIds: number[],
  coverFileId?: number,
  locale: ServerLocale = 'en'
): number {
  if (!Array.isArray(fileIds) || fileIds.length < 2) {
    throw new Error(
      pickLocale(
        locale,
        'スタックには2枚以上のメディアが必要です',
        'A stack requires at least 2 media items'
      )
    );
  }

  const uniqueFileIds = Array.from(new Set(fileIds));
  if (uniqueFileIds.length < 2) {
    throw new Error(
      pickLocale(
        locale,
        'スタックには2枚以上のメディアが必要です',
        'A stack requires at least 2 media items'
      )
    );
  }

  let createdStackId = 0;
  const tx = db.transaction(() => {
    const affectedOldStackSet = new Set<number>();
    for (const chunk of chunkArray(uniqueFileIds, SQL_IN_CHUNK_SIZE)) {
      const ph = chunk.map(() => '?').join(',');
      const oldStackRows = db
        .prepare(`SELECT DISTINCT stack_id FROM files WHERE id IN (${ph}) AND stack_id IS NOT NULL`)
        .all(...chunk) as Array<{ stack_id: number }>;
      for (const r of oldStackRows) {
        affectedOldStackSet.add(r.stack_id);
      }
    }
    const affectedOldStackIds = Array.from(affectedOldStackSet);

    const info = db.prepare("INSERT INTO stack_sequences (created_at) VALUES (datetime('now'))").run();
    createdStackId = Number(info.lastInsertRowid);
    const coverId = coverFileId && uniqueFileIds.includes(coverFileId) ? coverFileId : uniqueFileIds[0];

    const updateStmt = db.prepare(`
      UPDATE files
      SET stack_id = ?, stack_order = ?, is_stack_cover = ?
      WHERE id = ?
    `);

    uniqueFileIds.forEach((id, index) => {
      const isCover = id === coverId ? 1 : 0;
      updateStmt.run(createdStackId, index, isCover, id);
    });

    if (affectedOldStackIds.length > 0) {
      repairStacksIntegrityWithDb(db, affectedOldStackIds, { dissolveSingleMember: true });
    }
  });
  tx();

  return createdStackId;
}

/**
 * 既存スタックへメディアを追加
 */
export function addToMediaStackWithDb(
  db: Database.Database,
  stackId: number,
  fileIds: number[]
): void {
  if (!Array.isArray(fileIds) || fileIds.length === 0) return;

  const uniqueFileIds = Array.from(new Set(fileIds));

  const tx = db.transaction(() => {
    const affectedSet = new Set<number>([stackId]);
    for (const chunk of chunkArray(uniqueFileIds, SQL_IN_CHUNK_SIZE)) {
      const ph = chunk.map(() => '?').join(',');
      const oldStackRows = db
        .prepare(
          `SELECT DISTINCT stack_id FROM files WHERE id IN (${ph}) AND stack_id IS NOT NULL AND stack_id != ?`
        )
        .all(...chunk, stackId) as Array<{ stack_id: number }>;
      for (const r of oldStackRows) {
        affectedSet.add(r.stack_id);
      }
    }

    const maxOrderRow = db
      .prepare('SELECT COALESCE(MAX(stack_order), -1) AS max_order FROM files WHERE stack_id = ?')
      .get(stackId) as { max_order: number };
    let curOrder = maxOrderRow.max_order + 1;

    const updateStmt = db.prepare(
      'UPDATE files SET stack_id = ?, stack_order = ?, is_stack_cover = 0 WHERE id = ?'
    );
    for (const fid of uniqueFileIds) {
      updateStmt.run(stackId, curOrder++, fid);
    }

    repairStacksIntegrityWithDb(db, Array.from(affectedSet), { dissolveSingleMember: true });
  });
  tx();
}

/**
 * スタック内メディアの前後並び順序を更新
 */
export function updateStackOrderWithDb(
  db: Database.Database,
  stackId: number,
  orderedFileIds: number[]
): void {
  const updateStmt = db.prepare('UPDATE files SET stack_order = ? WHERE stack_id = ? AND id = ?');
  const tx = db.transaction(() => {
    orderedFileIds.forEach((fid, index) => {
      updateStmt.run(index, stackId, fid);
    });
  });
  tx();
}

/**
 * スタック代表カバー画像の指定
 */
export function setStackCoverWithDb(
  db: Database.Database,
  stackId: number,
  coverFileId: number
): void {
  const tx = db.transaction(() => {
    db.prepare('UPDATE files SET is_stack_cover = 0 WHERE stack_id = ?').run(stackId);
    db.prepare('UPDATE files SET is_stack_cover = 1 WHERE stack_id = ? AND id = ?').run(
      stackId,
      coverFileId
    );
  });
  tx();
}

/**
 * スタック解散（バラに戻す）
 */
export function dissolveStackWithDb(db: Database.Database, stackId: number): void {
  db.prepare(
    'UPDATE files SET stack_id = NULL, stack_order = 0, is_stack_cover = 0 WHERE stack_id = ?'
  ).run(stackId);
}

/**
 * スタック内メディア一覧の取得（前後順に整列）
 */
export function getStackFilesWithDb(
  db: Database.Database,
  stackId: number
): QueriedMediaFileItem[] {
  const fileRows = db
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
      WHERE f.stack_id = ? AND f.is_deleted = 0
      ORDER BY f.stack_order ASC, f.id ASC
    `)
    .all(stackId) as DbFileRow[];

  if (fileRows.length === 0) return [];

  const fileIds = fileRows.map((r) => r.id);
  const fileTagsMap = new Map<number, DbTagBadge[]>();
  for (const chunk of chunkArray(fileIds, SQL_IN_CHUNK_SIZE)) {
    const placeholders = chunk.map(() => '?').join(',');
    const ftRows = db
      .prepare(`
        SELECT ft.file_id, t.id, t.name, t.color, t.parent_id
        FROM file_tags ft
        JOIN tags t ON t.id = ft.tag_id
        WHERE ft.file_id IN (${placeholders})
      `)
      .all(...chunk) as Array<{
      file_id: number;
      id: number;
      name: string;
      color: string;
      parent_id: number | null;
    }>;

    for (const ft of ftRows) {
      let arr = fileTagsMap.get(ft.file_id);
      if (!arr) {
        arr = [];
        fileTagsMap.set(ft.file_id, arr);
      }
      arr.push({
        id: ft.id,
        name: ft.name,
        color: ft.color,
        parent_id: ft.parent_id,
      });
    }
  }

  const stackCount = fileRows.length;
  return fileRows.map((row) => ({
    ...row,
    thumbnail_path: row.thumbnail_path || (row.file_hash ? `${row.file_hash}.webp` : null),
    stack_count: stackCount,
    tags: fileTagsMap.get(row.id) || [],
  }));
}
