import type {
  MediaFileItem,
  RawMediaFileItem,
  TagItem,
  FileTagBadge,
  SearchQueryState,
} from '../types.ts';

export type ActivePageView = 'gallery' | 'tag-manager' | 'smart-list-manager' | 'sandbox';

export const DEFAULT_QUERY: SearchQueryState = {
  includeMode: 'AND',
  includeTagIds: [],
  excludeTagIds: [],
  untaggedOnly: false,
  favoriteOnly: false,
  favoriteFirst: false,
  collapseStacks: true,
  mediaType: 'all',
  folderId: null,
  isDeleted: false,
  searchText: '',
  author: null,
  sourceWork: null,
  seriesName: null,
  recursive: true,
  sortBy: 'taken_at',
  sortOrder: 'desc',
};

export interface NavStateSnapshot {
  activePage: ActivePageView;
  query: SearchQueryState;
  activeSmartListId: number | null;
  previewFileId: number | null;
  isFolderModalOpen: boolean;
}

export interface InitialUrlState {
  initialView: ActivePageView;
  initialIncludeTags: number[];
  initialExcludeTags: number[];
  initialTagMode: 'AND' | 'OR';
  initialMediaType: SearchQueryState['mediaType'];
  initialFav: boolean;
  initialFavFirst: boolean;
  initialCollapseStacks: boolean;
  initialSearchText: string;
}

export interface GridSettings {
  columns?: number;
  gridColumns?: number;
  gridMode?: 'square' | 'aspect';
  layoutMode?: 'square' | 'aspect';
}

export function collectTagBranchIds(allTags: TagItem[], rootTagId: number): Set<number> {
  const childrenMap = new Map<number, number[]>();
  for (const t of allTags) {
    if (t.parent_id !== null) {
      const arr = childrenMap.get(t.parent_id);
      if (arr) arr.push(t.id);
      else childrenMap.set(t.parent_id, [t.id]);
    }
  }
  const result = new Set<number>();
  const stack = [rootTagId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (result.has(cur)) continue;
    result.add(cur);
    const children = childrenMap.get(cur);
    if (children) stack.push(...children);
  }
  return result;
}

export function isSameQueryExceptSearch(a: SearchQueryState, b: SearchQueryState): boolean {
  return (
    a.includeMode === b.includeMode &&
    a.untaggedOnly === b.untaggedOnly &&
    Boolean(a.favoriteOnly) === Boolean(b.favoriteOnly) &&
    Boolean(a.favoriteFirst) === Boolean(b.favoriteFirst) &&
    Boolean(a.collapseStacks) === Boolean(b.collapseStacks) &&
    a.daysWithin === b.daysWithin &&
    a.mediaType === b.mediaType &&
    a.folderId === b.folderId &&
    (a.author || null) === (b.author || null) &&
    (a.sourceWork || null) === (b.sourceWork || null) &&
    (a.seriesName || null) === (b.seriesName || null) &&
    a.isDeleted === b.isDeleted &&
    a.recursive === b.recursive &&
    a.sortBy === b.sortBy &&
    a.sortOrder === b.sortOrder &&
    a.includeTagIds.length === b.includeTagIds.length &&
    a.includeTagIds.every((id, i) => id === b.includeTagIds[i]) &&
    a.excludeTagIds.length === b.excludeTagIds.length &&
    a.excludeTagIds.every((id, i) => id === b.excludeTagIds[i])
  );
}

export function parseUrlState(): InitialUrlState {
  const fallback: InitialUrlState = {
    initialView: 'gallery',
    initialIncludeTags: [],
    initialExcludeTags: [],
    initialTagMode: 'AND',
    initialMediaType: 'all',
    initialFav: false,
    initialFavFirst: false,
    initialCollapseStacks: true,
    initialSearchText: '',
  };

  if (typeof window === 'undefined') return fallback;

  try {
    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get('view');
    let initialView: ActivePageView = 'gallery';
    if (
      import.meta.env.DEV &&
      (viewParam === 'sandbox' ||
        window.location.pathname === '/sandbox' ||
        window.location.pathname.startsWith('/sandbox/') ||
        window.location.hash === '#sandbox')
    ) {
      initialView = 'sandbox';
    } else if (viewParam === 'tag-manager') {
      initialView = 'tag-manager';
    } else if (viewParam === 'smart-list-manager') {
      initialView = 'smart-list-manager';
    } else if (viewParam === 'gallery') {
      initialView = 'gallery';
    }

    const parseIdList = (val: string | null): number[] => {
      if (!val) return [];
      return val
        .split(',')
        .map((s) => parseInt(s.trim(), 10))
        .filter((n) => Number.isInteger(n) && n > 0);
    };

    const initialIncludeTags = parseIdList(params.get('include'));
    const initialExcludeTags = parseIdList(params.get('exclude'));
    const modeParam = params.get('mode');
    const initialTagMode: 'AND' | 'OR' = modeParam?.toUpperCase() === 'OR' ? 'OR' : 'AND';
    const typeParam = params.get('type');
    const initialMediaType: SearchQueryState['mediaType'] =
      typeParam === 'image' || typeParam === 'video' || typeParam === 'animation' || typeParam === 'pdf'
        ? typeParam
        : 'all';
    const favParam = params.get('fav');
    const initialFav = favParam === '1' || favParam === 'true';
    const favFirstParam = params.get('fav_first');
    const initialFavFirst = favFirstParam === '1' || favFirstParam === 'true';
    const collapseParam = params.get('collapse_stacks');
    const initialCollapseStacks = collapseParam === '0' || collapseParam === 'false' ? false : true;
    const initialSearchText = params.get('search') || '';

    return {
      initialView,
      initialIncludeTags,
      initialExcludeTags,
      initialTagMode,
      initialMediaType,
      initialFav,
      initialFavFirst,
      initialCollapseStacks,
      initialSearchText,
    };
  } catch (err) {
    console.error('Failed to parse URL state:', err);
    return fallback;
  }
}

export function getInitialQuery(): SearchQueryState {
  const init = parseUrlState();
  return {
    ...DEFAULT_QUERY,
    includeTagIds: init.initialIncludeTags,
    excludeTagIds: init.initialExcludeTags,
    includeMode: init.initialTagMode,
    mediaType: init.initialMediaType,
    favoriteOnly: init.initialFav,
    favoriteFirst: init.initialFavFirst,
    collapseStacks: init.initialCollapseStacks,
    searchText: init.initialSearchText,
  };
}

let cachedGridSettings: GridSettings | null | undefined;
export function getInitialGridSettings(): GridSettings | null {
  if (typeof window === 'undefined') return null;
  if (cachedGridSettings !== undefined) return cachedGridSettings;
  try {
    const raw = localStorage.getItem('mm_grid_settings');
    if (!raw) {
      cachedGridSettings = null;
      return null;
    }
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      cachedGridSettings = null;
      return null;
    }
    const validSettings: GridSettings = parsed as GridSettings;
    cachedGridSettings = validSettings;
    return validSettings;
  } catch {
    cachedGridSettings = null;
    return null;
  }
}

export function buildQueryString(page: ActivePageView, q: SearchQueryState): string {
  const params = new URLSearchParams();

  if (page && page !== 'gallery') {
    params.set('view', page);
  }

  if (q.includeTagIds && q.includeTagIds.length > 0) {
    params.set('include', q.includeTagIds.join(','));
  }

  if (q.excludeTagIds && q.excludeTagIds.length > 0) {
    params.set('exclude', q.excludeTagIds.join(','));
  }

  if (q.includeMode === 'OR') {
    params.set('mode', 'OR');
  }

  if (q.mediaType && q.mediaType !== 'all') {
    params.set('type', q.mediaType);
  }

  if (q.favoriteOnly) {
    params.set('fav', '1');
  }

  if (q.favoriteFirst) {
    params.set('fav_first', '1');
  }

  if (q.collapseStacks === false) {
    params.set('collapse_stacks', '0');
  }

  if (q.searchText && q.searchText.trim() !== '') {
    params.set('search', q.searchText.trim());
  }

  return params.toString();
}

export function buildCurrentUrl(page: ActivePageView, q: SearchQueryState): string {
  if (typeof window === 'undefined') return '';
  try {
    const qs = buildQueryString(page, q);
    const base = window.location.pathname.startsWith('/sandbox') ? '/' : window.location.pathname;
    return qs ? `${base}?${qs}` : base;
  } catch {
    return window.location.pathname;
  }
}

export function rehydrateMediaFile(
  raw: RawMediaFileItem,
  tagDict: Map<number, FileTagBadge>
): MediaFileItem {
  const fileHash = raw.file_hash || '';
  const filename = raw.filename || '';

  const rawTags = raw.tags;
  let tags: FileTagBadge[] = [];
  if (Array.isArray(rawTags) && rawTags.length > 0) {
    tags = new Array(rawTags.length);
    for (let i = 0; i < rawTags.length; i++) {
      const t = rawTags[i];
      if (typeof t === 'number') {
        const badge = tagDict.get(t);
        tags[i] = badge || { id: t, name: '', color: '#3b82f6', parent_id: null };
      } else {
        tags[i] = { id: t.id, name: t.name, color: t.color, parent_id: t.parent_id ?? null };
      }
    }
  }

  const width = raw.width || 0;
  const height = raw.height || 0;
  const id = raw.id;

  return {
    id,
    folder_id: raw.folder_id ?? null,
    folder_name: raw.folder_name ?? undefined,
    relative_path: raw.relative_path ?? filename,
    filename,
    original_name: raw.original_name ?? filename,
    ext: raw.ext || '',
    media_type: raw.media_type || 'image',
    file_size: raw.file_size || 0,
    file_hash: fileHash,
    content_hash: raw.content_hash ?? fileHash,
    width,
    height,
    aspect_ratio: raw.aspect_ratio || (width && height ? width / height : 1),
    duration: raw.duration || 0,
    page_count: raw.page_count || 0,
    thumbnail_path: raw.thumbnail_path ?? (fileHash ? `${fileHash}.webp` : null),
    preview_path: raw.preview_path ?? null,
    taken_at: raw.taken_at || '',
    mtime: raw.mtime || 0,
    is_deleted: raw.is_deleted ? 1 : 0,
    deleted_at: raw.deleted_at ?? null,
    rating: raw.rating || 0,
    is_favorite: raw.is_favorite ? 1 : 0,
    notes: raw.notes || '',
    rotation: raw.rotation || 0,
    custom_order: raw.custom_order ?? id * 1000.0,
    stack_id: raw.stack_id ?? null,
    stack_order: raw.stack_order ?? 0,
    is_stack_cover: raw.is_stack_cover ? 1 : 0,
    stack_count: raw.stack_count,
    thumb_version: raw.thumb_version,
    is_animated: raw.is_animated ? 1 : 0,
    author: raw.author ?? null,
    source_work: raw.source_work ?? null,
    series_name: raw.series_name ?? null,
    volume_number: raw.volume_number ?? null,
    tags,
  };
}
