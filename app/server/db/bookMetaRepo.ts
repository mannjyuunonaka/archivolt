import type Database from 'better-sqlite3';
import { DB_MAINTENANCE_CHUNK_SIZE } from './maintenanceRepo.ts';

export interface BookMetaPatch {
  author?: string | null;
  source_work?: string | null;
  series_name?: string | null;
  volume_number?: number | null;
}

export interface BookMetaSuggestionItem {
  name: string;
  count: number;
}

export interface BookMetaSuggestions {
  authors: BookMetaSuggestionItem[];
  sourceWorks: BookMetaSuggestionItem[];
  seriesNames: BookMetaSuggestionItem[];
}

function normalizeBookMetaString(val: string | null | undefined): string | null | undefined {
  if (val === undefined) return undefined;
  if (val === null) return null;
  const trimmed = String(val).trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeBookVolumeNumber(val: unknown): number | null | undefined {
  if (val === undefined) return undefined;
  if (val === null || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) ? num : null;
}

export function updateFileBookMetaWithDb(
  db: Database.Database,
  fileId: number,
  patch: BookMetaPatch
): boolean {
  const sets: string[] = [];
  const params: Array<string | number | null> = [];

  const author = normalizeBookMetaString(patch.author);
  if (author !== undefined) {
    sets.push('author = ?');
    params.push(author);
  }
  const sourceWork = normalizeBookMetaString(patch.source_work);
  if (sourceWork !== undefined) {
    sets.push('source_work = ?');
    params.push(sourceWork);
  }
  const seriesName = normalizeBookMetaString(patch.series_name);
  if (seriesName !== undefined) {
    sets.push('series_name = ?');
    params.push(seriesName);
  }
  const volumeNumber = normalizeBookVolumeNumber(patch.volume_number);
  if (volumeNumber !== undefined) {
    sets.push('volume_number = ?');
    params.push(volumeNumber);
  }

  if (sets.length === 0) return false;

  const tx = db.transaction(() => {
    const info = db
      .prepare(`UPDATE files SET ${sets.join(', ')} WHERE id = ?`)
      .run(...params, fileId);
    return info.changes > 0;
  });
  return tx();
}

export function batchUpdateFileBookMetaWithDb(
  db: Database.Database,
  items: Array<{ id: number } & BookMetaPatch>
): number {
  if (!Array.isArray(items) || items.length === 0) return 0;

  let updatedCount = 0;
  for (let i = 0; i < items.length; i += DB_MAINTENANCE_CHUNK_SIZE) {
    const chunk = items.slice(i, i + DB_MAINTENANCE_CHUNK_SIZE);
    const tx = db.transaction(() => {
      for (const item of chunk) {
        const id = Number(item.id);
        if (!Number.isFinite(id) || id <= 0) continue;
        if (updateFileBookMetaWithDb(db, id, item)) {
          updatedCount++;
        }
      }
    });
    tx();
  }
  return updatedCount;
}

export function getBookMetaSuggestionsWithDb(db: Database.Database): BookMetaSuggestions {
  const fetchDistinct = (col: 'author' | 'source_work' | 'series_name'): BookMetaSuggestionItem[] => {
    return db
      .prepare(`
        SELECT ${col} AS name, COUNT(*) AS count
        FROM files
        WHERE is_deleted = 0 AND ${col} IS NOT NULL AND TRIM(${col}) != ''
        GROUP BY ${col}
        ORDER BY count DESC, ${col} ASC
      `)
      .all() as BookMetaSuggestionItem[];
  };

  return {
    authors: fetchDistinct('author'),
    sourceWorks: fetchDistinct('source_work'),
    seriesNames: fetchDistinct('series_name'),
  };
}
