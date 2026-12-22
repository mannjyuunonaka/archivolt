import type { BookshelfAxis, BookshelfGroupSort, MediaFileItem } from '../types.ts';

const naturalCollator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' });

export function naturalCompare(a: string, b: string): number {
  return naturalCollator.compare(a, b);
}

/**
 * ファイル名や表示名から巻数（例: 第3巻 / vol.2 / (12) / 末尾数字）を抽出する補助関数
 */
export function extractVolumeFromFilename(filename: string): number | null {
  const stem = filename.replace(/\.[^.]+$/, '');
  const patterns = [
    /(?:第|vol\.?|v\.?|#|巻)\s*(\d+(?:\.\d+)?)/i,
    /(\d+(?:\.\d+)?)\s*(?:巻|話)/i,
    /\(\s*(\d+(?:\.\d+)?)\s*\)\s*$/,
    /[\s_-]+(\d+(?:\.\d+)?)\s*$/,
    /(\d+(?:\.\d+)?)\s*$/,
  ];
  for (const re of patterns) {
    const m = re.exec(stem);
    if (m && m[1]) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n >= 0 && n < 100000) {
        return n;
      }
    }
  }
  return null;
}

export interface BookshelfSection {
  key: string;
  title: string;
  subtitle: string;
  axis: BookshelfAxis;
  filterValue: string | null;
  count: number;
  favoriteCount: number;
  hasFavorite: boolean;
  isUnassigned: boolean;
  items: MediaFileItem[];
}

export interface BookshelfResult {
  sections: BookshelfSection[];
  orderedFiles: MediaFileItem[];
}

function getFileDisplayName(file: MediaFileItem): string {
  return file.original_name || file.filename || '';
}

function compareShelfItems(
  a: MediaFileItem,
  b: MediaFileItem,
  axis: BookshelfAxis,
  isUnassignedSection: boolean,
  favoriteFirst: boolean
): number {
  if (favoriteFirst) {
    const aFav = a.is_favorite ? 1 : 0;
    const bFav = b.is_favorite ? 1 : 0;
    const aHasVol = typeof a.volume_number === 'number' && Number.isFinite(a.volume_number);
    const bHasVol = typeof b.volume_number === 'number' && Number.isFinite(b.volume_number);
    // 未分類棚や巻数未設定アイテムではお気に入りを先頭に寄せる（巻数付きシリーズ内は1,2,3順を維持）
    if (isUnassignedSection || (!aHasVol && !bHasVol)) {
      if (aFav !== bFav) return bFav - aFav;
    }
  }

  // 作者別・原作別表示時は、同じシリーズの作品同士を固めてから巻数順にする
  if (axis !== 'series') {
    const sa = (a.series_name || '').trim();
    const sb = (b.series_name || '').trim();
    if (Boolean(sa) !== Boolean(sb)) return sa ? -1 : 1;
    if (sa !== sb) return naturalCompare(sa, sb);
  }

  const va =
    typeof a.volume_number === 'number' && Number.isFinite(a.volume_number) ? a.volume_number : null;
  const vb =
    typeof b.volume_number === 'number' && Number.isFinite(b.volume_number) ? b.volume_number : null;
  if (va !== null && vb !== null) {
    if (va !== vb) return va - vb;
  } else if (va !== null || vb !== null) {
    return va !== null ? -1 : 1;
  }

  const nameCmp = naturalCompare(getFileDisplayName(a), getFileDisplayName(b));
  if (nameCmp !== 0) return nameCmp;
  return a.id - b.id;
}

export function buildBookshelfSections(
  files: MediaFileItem[],
  axis: BookshelfAxis,
  groupSort: BookshelfGroupSort,
  favoriteFirst: boolean
): BookshelfResult {
  const buckets = new Map<string, MediaFileItem[]>();

  for (const f of files) {
    const rawVal =
      axis === 'series'
        ? f.series_name
        : axis === 'author'
        ? f.author
        : f.source_work;
    const key = (rawVal || '').trim();
    const bucketKey = key ? `val:${key}` : '__unassigned__';
    let list = buckets.get(bucketKey);
    if (!list) {
      list = [];
      buckets.set(bucketKey, list);
    }
    list.push(f);
  }

  const unassignedLabel =
    axis === 'series'
      ? 'シリーズ未設定 / 単発'
      : axis === 'author'
      ? '作者未設定'
      : '原作未設定';

  const sections: BookshelfSection[] = [];
  for (const [bucketKey, rawItems] of buckets.entries()) {
    const isUnassigned = bucketKey === '__unassigned__';
    const filterValue = isUnassigned ? null : bucketKey.slice(4);
    const items = [...rawItems].sort((a, b) =>
      compareShelfItems(a, b, axis, isUnassigned, favoriteFirst)
    );
    const favoriteCount = items.reduce((acc, item) => acc + (item.is_favorite ? 1 : 0), 0);

    // 補助メタ情報（見出し横に「作者: ○○ / 原作: △△」等をまとめる）
    const metaParts: string[] = [];
    if (!isUnassigned) {
      if (axis !== 'author') {
        const authors = Array.from(
          new Set(items.map((i) => (i.author || '').trim()).filter(Boolean))
        );
        if (authors.length > 0) {
          metaParts.push(`作者: ${authors.slice(0, 2).join(', ')}${authors.length > 2 ? ' 他' : ''}`);
        }
      }
      if (axis !== 'source_work') {
        const sources = Array.from(
          new Set(items.map((i) => (i.source_work || '').trim()).filter(Boolean))
        );
        if (sources.length > 0) {
          metaParts.push(`原作: ${sources.slice(0, 2).join(', ')}${sources.length > 2 ? ' 他' : ''}`);
        }
      }
      if (axis !== 'series') {
        const seriesCount = new Set(
          items.map((i) => (i.series_name || '').trim()).filter(Boolean)
        ).size;
        if (seriesCount > 0) {
          metaParts.push(`${seriesCount}シリーズ`);
        }
      }
    }

    sections.push({
      key: `${axis}:${bucketKey}`,
      title: isUnassigned ? unassignedLabel : (filterValue as string),
      subtitle: metaParts.join(' ・ '),
      axis,
      filterValue,
      count: items.length,
      favoriteCount,
      hasFavorite: favoriteCount > 0,
      isUnassigned,
      items,
    });
  }

  sections.sort((a, b) => {
    // 任意のお気に入り最優先ON時は★を含む棚を最上段へ
    if (favoriteFirst && a.hasFavorite !== b.hasFavorite) {
      return a.hasFavorite ? -1 : 1;
    }
    // 分類済み棚を常に先、未分類棚を末尾に配置
    if (a.isUnassigned !== b.isUnassigned) {
      return a.isUnassigned ? 1 : -1;
    }
    if (groupSort === 'count_desc' && a.count !== b.count) {
      return b.count - a.count;
    }
    return naturalCompare(a.title, b.title);
  });

  const orderedFiles: MediaFileItem[] = [];
  for (const sec of sections) {
    orderedFiles.push(...sec.items);
  }

  return { sections, orderedFiles };
}

export function getAxisTopCounts(
  files: MediaFileItem[],
  axis: BookshelfAxis,
  limit = 12
): Array<{ name: string; count: number; favoriteCount: number }> {
  const counts = new Map<string, { count: number; favoriteCount: number }>();
  for (const f of files) {
    const val = (
      axis === 'series' ? f.series_name : axis === 'author' ? f.author : f.source_work
    )?.trim();
    if (!val) continue;
    const prev = counts.get(val) || { count: 0, favoriteCount: 0 };
    prev.count += 1;
    if (f.is_favorite) prev.favoriteCount += 1;
    counts.set(val, prev);
  }
  return Array.from(counts.entries())
    .map(([name, stat]) => ({ name, count: stat.count, favoriteCount: stat.favoriteCount }))
    .sort((a, b) => (b.count !== a.count ? b.count - a.count : naturalCompare(a.name, b.name)))
    .slice(0, limit);
}
