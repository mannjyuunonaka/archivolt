import type { BookshelfAxis, BookshelfGroupSort, MediaFileItem } from '../types.ts';
import { getCurrentLocale, getIntlLocale, t, type AppLocale } from '../i18n/index.ts';

const collatorCache = new Map<string, Intl.Collator>();
function getNaturalCollator(locale?: AppLocale): Intl.Collator {
  const loc = getIntlLocale(locale ?? getCurrentLocale());
  let col = collatorCache.get(loc);
  if (!col) {
    col = new Intl.Collator(loc, { numeric: true, sensitivity: 'base' });
    collatorCache.set(loc, col);
  }
  return col;
}

export function naturalCompare(a: string, b: string, locale?: AppLocale): number {
  return getNaturalCollator(locale).compare(a, b);
}

function normalizeFullWidthAscii(input: string): string {
  return input
    .replace(/\u3000/g, ' ')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

function isFavoriteFile(file: Pick<MediaFileItem, 'is_favorite' | 'rating'>): boolean {
  return Boolean(file.is_favorite) || file.rating === 1;
}

/**
 * ファイル名や表示名から巻数（例: 第3巻 / vol.2 / (12) / 末尾数字）を抽出する補助関数
 */
export function extractVolumeFromFilename(filename: string): number | null {
  if (!filename) return null;
  const baseName = filename.split(/[\\/]/).pop() ?? filename;
  const normalized = normalizeFullWidthAscii(baseName).trim();
  if (!normalized) return null;
  // Strip real file extensions (e.g. .pdf, .cbz, .7z) without stripping decimal numbers like "vol.2" or "1.5"
  const stem = normalized.replace(/\.(?!\d+$)[a-zA-Z0-9]{1,8}$/, '').trim();
  if (!stem) return null;
  const patterns = [
    /(?:第|巻|#|(?<![a-zA-Z])(?:vol\.?|v\.?))\s*(\d+(?:\.\d+)?)/i,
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
  favoriteFirst: boolean,
  locale: AppLocale
): number {
  const aFav = isFavoriteFile(a) ? 1 : 0;
  const bFav = isFavoriteFile(b) ? 1 : 0;

  // 未分類棚ではお気に入りを常に先頭へ（厳密な弱順序を維持）
  if (favoriteFirst && isUnassignedSection && aFav !== bFav) {
    return bFav - aFav;
  }

  // 作者別・原作別表示時は、同じシリーズの作品同士を固めてから巻数順にする
  if (axis !== 'series') {
    const sa = (a.series_name || '').trim();
    const sb = (b.series_name || '').trim();
    if (Boolean(sa) !== Boolean(sb)) return sa ? -1 : 1;
    if (sa !== sb) {
      const seriesCmp = naturalCompare(sa, sb, locale);
      if (seriesCmp !== 0) return seriesCmp;
      if (sa < sb) return -1;
      if (sa > sb) return 1;
    }
  }

  const va =
    typeof a.volume_number === 'number' && Number.isFinite(a.volume_number) ? a.volume_number : null;
  const vb =
    typeof b.volume_number === 'number' && Number.isFinite(b.volume_number) ? b.volume_number : null;
  if (va !== null && vb !== null) {
    if (va !== vb) return va - vb;
  } else if (va !== null || vb !== null) {
    return va !== null ? -1 : 1;
  } else if (favoriteFirst && !isUnassignedSection && aFav !== bFav) {
    // 巻数付きシリーズ内は1,2,3順を維持しつつ、巻数未設定アイテム同士はお気に入りを先頭に寄せる
    return bFav - aFav;
  }

  const nameCmp = naturalCompare(getFileDisplayName(a), getFileDisplayName(b), locale);
  if (nameCmp !== 0) return nameCmp;
  return a.id - b.id;
}

export function buildBookshelfSections(
  files: MediaFileItem[],
  axis: BookshelfAxis,
  groupSort: BookshelfGroupSort,
  favoriteFirst: boolean,
  locale?: AppLocale
): BookshelfResult {
  const effectiveLocale = locale ?? getCurrentLocale();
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
      ? t('bookshelf.unassignedSeries', undefined, effectiveLocale)
      : axis === 'author'
      ? t('bookshelf.unassignedAuthor', undefined, effectiveLocale)
      : t('bookshelf.unassignedSource', undefined, effectiveLocale);

  const sections: BookshelfSection[] = [];
  for (const [bucketKey, rawItems] of buckets.entries()) {
    const isUnassigned = bucketKey === '__unassigned__';
    const filterValue = isUnassigned ? null : bucketKey.slice(4);
    const items = [...rawItems].sort((a, b) =>
      compareShelfItems(a, b, axis, isUnassigned, favoriteFirst, effectiveLocale)
    );
    const favoriteCount = items.reduce((acc, item) => acc + (isFavoriteFile(item) ? 1 : 0), 0);

    const metaParts: string[] = [];
    if (!isUnassigned) {
      if (axis !== 'author') {
        const authors = Array.from(
          new Set(items.map((i) => (i.author || '').trim()).filter(Boolean))
        );
        if (authors.length > 0) {
          const names = `${authors.slice(0, 2).join(', ')}${
            authors.length > 2 ? t('bookshelf.etAl', undefined, effectiveLocale) : ''
          }`;
          metaParts.push(t('bookshelf.metaAuthor', { names }, effectiveLocale));
        }
      }
      if (axis !== 'source_work') {
        const sources = Array.from(
          new Set(items.map((i) => (i.source_work || '').trim()).filter(Boolean))
        );
        if (sources.length > 0) {
          const names = `${sources.slice(0, 2).join(', ')}${
            sources.length > 2 ? t('bookshelf.etAl', undefined, effectiveLocale) : ''
          }`;
          metaParts.push(t('bookshelf.metaSource', { names }, effectiveLocale));
        }
      }
      if (axis !== 'series') {
        const seriesCount = new Set(
          items.map((i) => (i.series_name || '').trim()).filter(Boolean)
        ).size;
        if (seriesCount > 0) {
          metaParts.push(t('bookshelf.seriesCount', { count: seriesCount }, effectiveLocale));
        }
      }
    }

    sections.push({
      key: `${axis}:${bucketKey}`,
      title: isUnassigned ? unassignedLabel : (filterValue as string),
      subtitle: metaParts.join(' · '),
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
    const titleCmp = naturalCompare(a.title, b.title, effectiveLocale);
    if (titleCmp !== 0) return titleCmp;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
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
  limit = 12,
  locale?: AppLocale
): Array<{ name: string; count: number; favoriteCount: number }> {
  if (!Number.isFinite(limit) || limit <= 0) return [];
  const effectiveLocale = locale ?? getCurrentLocale();
  const counts = new Map<string, { count: number; favoriteCount: number }>();
  for (const f of files) {
    const val = (
      axis === 'series' ? f.series_name : axis === 'author' ? f.author : f.source_work
    )?.trim();
    if (!val) continue;
    const prev = counts.get(val) || { count: 0, favoriteCount: 0 };
    prev.count += 1;
    if (isFavoriteFile(f)) prev.favoriteCount += 1;
    counts.set(val, prev);
  }
  return Array.from(counts.entries())
    .map(([name, stat]) => ({ name, count: stat.count, favoriteCount: stat.favoriteCount }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      const cmp = naturalCompare(a.name, b.name, effectiveLocale);
      if (cmp !== 0) return cmp;
      return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    })
    .slice(0, Math.floor(limit));
}
