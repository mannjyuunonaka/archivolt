import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_QUERY,
  buildCurrentUrl,
  buildQueryString,
  collectTagBranchIds,
  getInitialGridSettings,
  getInitialQuery,
  isSameQueryExceptSearch,
  parseUrlState,
  rehydrateMediaFile,
  resetInitialGridSettingsCache,
} from '../utils/appQueryState.ts';
import {
  buildGalleryFilterMatcher,
  cleanupDeselectedItems,
  computeOptimisticNextTags,
  filterGalleryItemsWithSelectionPin,
  matchesGalleryFilter,
} from '../utils/galleryFilterMatch.ts';
import {
  buildBookshelfSections,
  extractVolumeFromFilename,
  getAxisTopCounts,
  naturalCompare,
} from '../utils/bookshelf.ts';
import {
  buildGridQueryKey,
  computeDerivedGalleryView,
  partitionFavoriteFirstFiles,
  type UseDerivedGalleryViewOptions,
} from '../hooks/useDerivedGalleryView.ts';
import type { AppLocale } from '../i18n/index.ts';
import type { AiSearchMetaState } from '../hooks/useAiSearch.ts';
import type {
  AiSimilarMatchItem,
  FileTagBadge,
  MediaFileItem,
  RawMediaFileItem,
  SearchQueryState,
  TagItem,
} from '../types.ts';

function makeTag(id: number, name: string, parent_id: number | null = null, extra?: Partial<TagItem>): TagItem {
  return {
    id,
    name,
    parent_id,
    color: '#3b82f6',
    is_pinned: 0,
    sort_order: 0,
    created_at: '2026-01-01T00:00:00Z',
    ...extra,
  };
}

function makeBadge(id: number, name = `tag-${id}`, parent_id: number | null = null): FileTagBadge {
  return { id, name, color: '#3b82f6', parent_id };
}

function makeFile(
  overrides: Partial<MediaFileItem> & { id: number; filename?: string }
): MediaFileItem {
  const filename = overrides.filename ?? `file_${overrides.id}.jpg`;
  return {
    folder_id: 1,
    relative_path: filename,
    filename,
    original_name: filename,
    ext: '.jpg',
    media_type: 'image',
    file_size: 1024,
    file_hash: `hash_${overrides.id}`,
    width: 800,
    height: 600,
    aspect_ratio: 800 / 600,
    duration: 0,
    thumbnail_path: `hash_${overrides.id}.webp`,
    preview_path: null,
    taken_at: '2026-01-01T00:00:00Z',
    mtime: 1700000000000,
    is_deleted: 0,
    deleted_at: null,
    rating: 0,
    is_favorite: 0,
    notes: '',
    tags: [],
    ...overrides,
  };
}

function makeAiHit(
  overrides: Partial<AiSimilarMatchItem> & { id: number; similarity: number }
): AiSimilarMatchItem {
  return {
    ...makeFile({ id: overrides.id }),
    ...overrides,
  };
}

function makeDerivedOptions(
  overrides: Partial<UseDerivedGalleryViewOptions & { locale?: AppLocale }> = {}
): UseDerivedGalleryViewOptions & { locale?: AppLocale } {
  return {
    files: [],
    tags: [],
    query: { ...DEFAULT_QUERY },
    selectedIds: new Set<number>(),
    shuffleSeed: 42,
    isBookshelfMode: false,
    bookshelfAxis: 'series',
    bookshelfGroupSort: 'count_desc',
    aiSearchRawMatches: null,
    aiSearchMeta: null,
    aiSearchThreshold: 0.25,
    aiSearchUntaggedOnly: false,
    aiSearchIncludeAlreadyTagged: true,
    isSearchModeExplicit: false,
    isGlobalTagPickerOpen: false,
    globalTagPickerSearch: '',
    ...overrides,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetInitialGridSettingsCache();
});

describe('appQueryState: tag branches, query equality, URL state, grid settings, and rehydration', () => {
  describe('collectTagBranchIds', () => {
    it('collects multi-level descendants and handles leaf or unknown roots', () => {
      const tags = [
        makeTag(1, 'Root'),
        makeTag(2, 'ChildA', 1),
        makeTag(3, 'ChildB', 1),
        makeTag(4, 'GrandChildA1', 2),
        makeTag(5, 'GreatGrandChild', 4),
        makeTag(6, 'Unrelated'),
      ];
      expect(Array.from(collectTagBranchIds(tags, 1)).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
      expect(Array.from(collectTagBranchIds(tags, 3))).toEqual([3]);
      expect(Array.from(collectTagBranchIds(tags, 999))).toEqual([999]);
      expect(Array.from(collectTagBranchIds([], 1))).toEqual([1]);
    });

    it('terminates safely on self-loops, 2-cycles, 3-cycles, and undefined parent_id', () => {
      const tags: TagItem[] = [
        makeTag(1, 'SelfLoop', 1),
        makeTag(2, 'CycleA', 3),
        makeTag(3, 'CycleB', 2),
        makeTag(4, 'CycleChild', 3),
        makeTag(10, 'TriA', 12),
        makeTag(11, 'TriB', 10),
        makeTag(12, 'TriC', 11),
        { ...makeTag(20, 'UndefinedParent', null), parent_id: undefined as unknown as null },
      ];
      expect(Array.from(collectTagBranchIds(tags, 1))).toEqual([1]);
      expect(Array.from(collectTagBranchIds(tags, 2)).sort((a, b) => a - b)).toEqual([2, 3, 4]);
      expect(Array.from(collectTagBranchIds(tags, 10)).sort((a, b) => a - b)).toEqual([10, 11, 12]);
      expect(Array.from(collectTagBranchIds(tags, 20))).toEqual([20]);
    });
  });

  describe('isSameQueryExceptSearch', () => {
    it('ignores searchText and treats equivalent optional defaults as identical', () => {
      const base: SearchQueryState = { ...DEFAULT_QUERY, searchText: 'sunset' };
      const diffSearch: SearchQueryState = {
        ...DEFAULT_QUERY,
        searchText: 'ocean',
        collapseStacks: undefined,
        author: '',
        sourceWork: undefined,
        seriesName: null,
        favoriteOnly: undefined,
        favoriteFirst: undefined,
      };
      expect(isSameQueryExceptSearch(base, diffSearch)).toBe(true);
    });

    it('detects differences across every non-search query field and tag list order', () => {
      const base: SearchQueryState = {
        ...DEFAULT_QUERY,
        includeTagIds: [1, 2],
        excludeTagIds: [9],
      };
      const variants: Partial<SearchQueryState>[] = [
        { includeMode: 'OR' },
        { untaggedOnly: true },
        { favoriteOnly: true },
        { favoriteFirst: true },
        { collapseStacks: false },
        { daysWithin: 7 },
        { mediaType: 'video' },
        { folderId: 3 },
        { author: 'Alice' },
        { sourceWork: 'OrigWork' },
        { seriesName: 'Saga' },
        { isDeleted: true },
        { recursive: false },
        { sortBy: 'filename' },
        { sortOrder: 'asc' },
        { includeTagIds: [2, 1] },
        { includeTagIds: [1] },
        { excludeTagIds: [9, 10] },
      ];
      for (const patch of variants) {
        expect(isSameQueryExceptSearch(base, { ...base, ...patch })).toBe(false);
      }
    });
  });

  describe('parseUrlState, getInitialQuery, buildQueryString, and buildCurrentUrl', () => {
    it('returns safe fallbacks in SSR / Node when window is undefined', () => {
      vi.stubGlobal('window', undefined);
      expect(parseUrlState()).toEqual({
        initialView: 'gallery',
        initialIncludeTags: [],
        initialExcludeTags: [],
        initialTagMode: 'AND',
        initialMediaType: 'all',
        initialFav: false,
        initialFavFirst: false,
        initialCollapseStacks: true,
        initialSearchText: '',
      });
      expect(buildCurrentUrl('gallery', DEFAULT_QUERY)).toBe('');
      expect(getInitialGridSettings()).toBeNull();
    });

    it('round-trips full query parameters cleanly across buildQueryString -> parseUrlState -> getInitialQuery', () => {
      const customQuery: SearchQueryState = {
        ...DEFAULT_QUERY,
        includeTagIds: [10, 25, 3],
        excludeTagIds: [99, 100],
        includeMode: 'OR',
        mediaType: 'animation',
        favoriteOnly: true,
        favoriteFirst: true,
        collapseStacks: false,
        searchText: '  東京 夜景  ',
      };

      const qs = buildQueryString('smart-list-manager', customQuery);
      vi.stubGlobal('window', {
        location: {
          pathname: '/',
          search: `?${qs}`,
          hash: '',
        },
      });

      const parsed = parseUrlState();
      expect(parsed).toEqual({
        initialView: 'smart-list-manager',
        initialIncludeTags: [10, 25, 3],
        initialExcludeTags: [99, 100],
        initialTagMode: 'OR',
        initialMediaType: 'animation',
        initialFav: true,
        initialFavFirst: true,
        initialCollapseStacks: false,
        initialSearchText: '東京 夜景',
      });

      const initialQuery = getInitialQuery();
      expect(initialQuery.includeTagIds).toEqual([10, 25, 3]);
      expect(initialQuery.excludeTagIds).toEqual([99, 100]);
      expect(initialQuery.includeMode).toBe('OR');
      expect(initialQuery.mediaType).toBe('animation');
      expect(initialQuery.favoriteOnly).toBe(true);
      expect(initialQuery.favoriteFirst).toBe(true);
      expect(initialQuery.collapseStacks).toBe(false);
      expect(initialQuery.searchText).toBe('東京 夜景');
    });

    it('rejects malformed numeric tag IDs, deduplicates IDs, and normalizes case/whitespace', () => {
      vi.stubGlobal('window', {
        location: {
          pathname: '/',
          search:
            '?view=unknown&include=12abc,3.5,1e4,-5,0,NaN,999999999999999999999,7,7,15&exclude=foo,4,4,0&mode=%20or%20&type=bogus&fav=TRUE&fav_first=1&collapse_stacks=FALSE&search=hello',
          hash: '',
        },
      });

      const parsed = parseUrlState();
      expect(parsed.initialView).toBe('gallery');
      expect(parsed.initialIncludeTags).toEqual([7, 15]);
      expect(parsed.initialExcludeTags).toEqual([4]);
      expect(parsed.initialTagMode).toBe('OR');
      expect(parsed.initialMediaType).toBe('all');
      expect(parsed.initialFav).toBe(true);
      expect(parsed.initialFavFirst).toBe(true);
      expect(parsed.initialCollapseStacks).toBe(false);
      expect(parsed.initialSearchText).toBe('hello');
    });

    it('handles sandbox routes and preserves non-sandbox paths with /sandbox prefix in buildCurrentUrl', () => {
      vi.stubGlobal('window', {
        location: { pathname: '/sandbox/ui', search: '', hash: '' },
      });
      expect(buildCurrentUrl('gallery', DEFAULT_QUERY)).toBe('/');
      expect(buildCurrentUrl('tag-manager', DEFAULT_QUERY)).toBe('/?view=tag-manager');

      vi.stubGlobal('window', {
        location: { pathname: '/sandbox', search: '', hash: '' },
      });
      expect(buildCurrentUrl('gallery', { ...DEFAULT_QUERY, favoriteOnly: true })).toBe('/?fav=1');

      // /sandbox-archive is NOT /sandbox or /sandbox/*
      vi.stubGlobal('window', {
        location: { pathname: '/sandbox-archive', search: '', hash: '' },
      });
      expect(buildCurrentUrl('gallery', { ...DEFAULT_QUERY, favoriteOnly: true })).toBe(
        '/sandbox-archive?fav=1'
      );
    });

    it('recovers cleanly when window.location throws in parseUrlState and buildCurrentUrl', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const brokenWindow = {};
        Object.defineProperty(brokenWindow, 'location', {
          get() {
            throw new Error('Blocked location access');
          },
        });
        vi.stubGlobal('window', brokenWindow);

        expect(parseUrlState().initialView).toBe('gallery');
        expect(parseUrlState().initialIncludeTags).toEqual([]);
        expect(buildCurrentUrl('gallery', DEFAULT_QUERY)).toBe('/');
      } finally {
        errorSpy.mockRestore();
      }
    });
  });

  describe('getInitialGridSettings', () => {
    function stubStorage(rawValue: string | null | (() => string | null)) {
      const getItem = vi.fn(() => {
        if (typeof rawValue === 'function') return rawValue();
        return rawValue;
      });
      const storage = { getItem };
      vi.stubGlobal('window', { location: { pathname: '/', search: '' }, localStorage: storage });
      vi.stubGlobal('localStorage', storage);
      return getItem;
    }

    it('parses and caches valid settings and supports legacy gridColumns/layoutMode keys', () => {
      const getItem = stubStorage(
        JSON.stringify({ columns: 6, gridColumns: 5, gridMode: 'aspect', layoutMode: 'square' })
      );
      const first = getInitialGridSettings();
      const second = getInitialGridSettings();
      expect(first).toEqual({
        columns: 6,
        gridColumns: 5,
        gridMode: 'aspect',
        layoutMode: 'square',
      });
      expect(second).toBe(first);
      expect(getItem).toHaveBeenCalledTimes(1);
    });

    it('sanitizes partial corrupt settings and rejects arrays, primitives, invalid JSON, and empty objects', () => {
      stubStorage(JSON.stringify({ columns: 4, gridMode: 'masonry', extra: true }));
      expect(getInitialGridSettings()).toEqual({ columns: 4 });

      resetInitialGridSettingsCache();
      stubStorage('[1, 2, 3]');
      expect(getInitialGridSettings()).toBeNull();

      resetInitialGridSettingsCache();
      stubStorage('"just-a-string"');
      expect(getInitialGridSettings()).toBeNull();

      resetInitialGridSettingsCache();
      stubStorage('{not-valid-json');
      expect(getInitialGridSettings()).toBeNull();

      resetInitialGridSettingsCache();
      stubStorage(JSON.stringify({ columns: 'five', gridMode: 'unknown' }));
      expect(getInitialGridSettings()).toBeNull();
    });

    it('returns null without throwing when localStorage throws SecurityError', () => {
      stubStorage(() => {
        throw new Error('SecurityError: storage disabled');
      });
      expect(getInitialGridSettings()).toBeNull();

      resetInitialGridSettingsCache();
      const restrictedWindow = {};
      Object.defineProperty(restrictedWindow, 'localStorage', {
        get() {
          throw new Error('SecurityError: getter blocked');
        },
      });
      vi.stubGlobal('window', restrictedWindow);
      expect(getInitialGridSettings()).toBeNull();
    });
  });

  describe('rehydrateMediaFile', () => {
    it('rehydrates numeric and object tags, skips malformed entries, and normalizes invalid aspect_ratio', () => {
      const dict = new Map<number, FileTagBadge>([
        [1, makeBadge(1, 'Landscape')],
      ]);
      const raw: RawMediaFileItem = {
        id: 77,
        filename: 'photo.png',
        file_hash: 'abc123',
        width: 1200,
        height: 600,
        aspect_ratio: Number.NaN,
        is_deleted: true,
        is_favorite: true,
        is_stack_cover: true,
        is_animated: true,
        author: 'Sensei',
        source_work: 'Original',
        series_name: 'Artworks',
        volume_number: 2,
        tags: [
          1,
          999,
          { id: 5, name: 'Inline', color: '#10b981' },
          null as unknown as number,
          undefined as unknown as number,
        ],
      };

      const item = rehydrateMediaFile(raw, dict);
      expect(item.aspect_ratio).toBe(2);
      expect(item.thumbnail_path).toBe('abc123.webp');
      expect(item.content_hash).toBe('abc123');
      expect(item.original_name).toBe('photo.png');
      expect(item.relative_path).toBe('photo.png');
      expect(item.custom_order).toBe(77000);
      expect(item.is_deleted).toBe(1);
      expect(item.is_favorite).toBe(1);
      expect(item.is_stack_cover).toBe(1);
      expect(item.is_animated).toBe(1);
      expect(item.tags).toEqual([
        { id: 1, name: 'Landscape', color: '#3b82f6', parent_id: null },
        { id: 999, name: '', color: '#3b82f6', parent_id: null },
        { id: 5, name: 'Inline', color: '#10b981', parent_id: null },
      ]);

      // Zero dimensions + negative aspect_ratio falls back to 1
      const minimal = rehydrateMediaFile({ id: 2, aspect_ratio: -3 }, dict);
      expect(minimal.aspect_ratio).toBe(1);
      expect(minimal.thumbnail_path).toBeNull();
      expect(minimal.tags).toEqual([]);
    });
  });
});

describe('galleryFilterMatch: normal filters, AI exclusivity, cycles, pinning, and optimistic tags', () => {
  it('enforces symmetric trash/active visibility, legacy rating favorite, folderId, and overrideTags', () => {
    const tags = [makeTag(1, 'Art'), makeTag(2, 'Sketch', 1)];
    const activeFav = makeFile({ id: 1, is_deleted: 0, is_favorite: false, rating: 1, folder_id: 10, tags: [] });
    const activeBoolFav = makeFile({ id: 2, is_deleted: 0, is_favorite: true, rating: 0, folder_id: 10, tags: [] });
    const activeNonFav = makeFile({ id: 3, is_deleted: 0, is_favorite: 0, rating: 5, folder_id: 10, tags: [] });
    const deletedFav = makeFile({ id: 4, is_deleted: 1, is_favorite: 1, folder_id: 10, tags: [] });

    const activeMatcher = buildGalleryFilterMatcher(
      { ...DEFAULT_QUERY, favoriteOnly: true, folderId: 10, isDeleted: false },
      tags
    );
    expect(matchesGalleryFilter(activeFav, activeMatcher)).toBe(true);
    expect(matchesGalleryFilter(activeBoolFav, activeMatcher)).toBe(true);
    expect(matchesGalleryFilter(activeNonFav, activeMatcher)).toBe(false);
    expect(matchesGalleryFilter(deletedFav, activeMatcher)).toBe(false);

    // Trash view must accept deleted items and reject restored (is_deleted: 0) items
    const trashMatcher = buildGalleryFilterMatcher({ ...DEFAULT_QUERY, isDeleted: true }, tags);
    expect(matchesGalleryFilter(deletedFav, trashMatcher)).toBe(true);
    expect(matchesGalleryFilter(activeFav, trashMatcher)).toBe(false);

    // overrideTags takes precedence over file.tags
    const untaggedMatcher = buildGalleryFilterMatcher({ ...DEFAULT_QUERY, untaggedOnly: true }, tags);
    const taggedFile = makeFile({ id: 5, tags: [makeBadge(1)] });
    expect(matchesGalleryFilter(taggedFile, untaggedMatcher)).toBe(false);
    expect(matchesGalleryFilter(taggedFile, untaggedMatcher, [])).toBe(true);
  });

  it('handles AND/OR/NOT tag combinations and cyclic tag hierarchies without hanging', () => {
    const cyclicTags = [
      makeTag(1, 'CycleA', 2),
      makeTag(2, 'CycleB', 1),
      makeTag(3, 'LeafOfB', 2),
      makeTag(10, 'Other'),
      makeTag(20, 'BannedParent'),
      makeTag(21, 'BannedChild', 20),
    ];

    const fCycleLeaf = makeFile({ id: 1, tags: [makeBadge(3, 'LeafOfB', 2)] });
    const fBoth = makeFile({ id: 2, tags: [makeBadge(3), makeBadge(10)] });
    const fBanned = makeFile({ id: 3, tags: [makeBadge(3), makeBadge(10), makeBadge(21)] });

    const andMatcher = buildGalleryFilterMatcher(
      { ...DEFAULT_QUERY, includeTagIds: [1, 10], excludeTagIds: [20], includeMode: 'AND', recursive: true },
      cyclicTags
    );
    expect(matchesGalleryFilter(fCycleLeaf, andMatcher)).toBe(false);
    expect(matchesGalleryFilter(fBoth, andMatcher)).toBe(true);
    expect(matchesGalleryFilter(fBanned, andMatcher)).toBe(false);

    const orMatcher = buildGalleryFilterMatcher(
      { ...DEFAULT_QUERY, includeTagIds: [1, 10], excludeTagIds: [20], includeMode: 'OR', recursive: true },
      cyclicTags
    );
    expect(matchesGalleryFilter(fCycleLeaf, orMatcher)).toBe(true);
    expect(matchesGalleryFilter(fBanned, orMatcher)).toBe(false);
  });

  it('handles multiple positive tags under the same exclusive root without mutual self-cancellation', () => {
    const tags = [
      makeTag(1, 'MediumRoot', null, { is_category: 1, is_exclusive: 1 }),
      makeTag(2, 'PhotoGroup', 1, { is_category: 1 }),
      makeTag(3, 'Portrait', 2),
      makeTag(4, 'IllustGroup', 1, { is_category: 1 }),
      makeTag(5, 'Watercolor', 4),
      makeTag(6, 'ThreeDGroup', 1, { is_category: 1 }),
      makeTag(7, 'Blender', 6),
    ];

    const fPortrait = makeFile({ id: 1, tags: [makeBadge(3)] });
    const fWatercolor = makeFile({ id: 2, tags: [makeBadge(5)] });
    const fBlender = makeFile({ id: 3, tags: [makeBadge(7)] });
    const fBothPos = makeFile({ id: 4, tags: [makeBadge(3), makeBadge(5)] });

    // Both Portrait (under PhotoGroup) and Watercolor (under IllustGroup) are matched positive tags
    const matcherIncludeTagged = buildGalleryFilterMatcher(DEFAULT_QUERY, tags, {
      active: true,
      untaggedOnly: false,
      includeAlreadyTagged: true,
      matchedTagIds: [3, 5],
      explicitNegativeTagIds: [],
      exclusiveSiblingTagIds: [6, 4], // even if server fallback mentions 4, 5 is positive inside 4's branch
    });

    expect(matchesGalleryFilter(fPortrait, matcherIncludeTagged)).toBe(true);
    expect(matchesGalleryFilter(fWatercolor, matcherIncludeTagged)).toBe(true);
    expect(matchesGalleryFilter(fBothPos, matcherIncludeTagged)).toBe(true);
    // Third exclusive sibling branch (ThreeDGroup -> Blender) is still excluded!
    expect(matchesGalleryFilter(fBlender, matcherIncludeTagged)).toBe(false);

    // When includeAlreadyTagged=false, only files having ALL matched tags are excluded
    const matcherExcludeFullyTagged = buildGalleryFilterMatcher(DEFAULT_QUERY, tags, {
      active: true,
      untaggedOnly: false,
      includeAlreadyTagged: false,
      matchedTagIds: [3, 5],
      explicitNegativeTagIds: [],
    });
    expect(matchesGalleryFilter(fPortrait, matcherExcludeFullyTagged)).toBe(true);
    expect(matchesGalleryFilter(fWatercolor, matcherExcludeFullyTagged)).toBe(true);
    expect(matchesGalleryFilter(fBothPos, matcherExcludeFullyTagged)).toBe(false);
    expect(matchesGalleryFilter(fBlender, matcherExcludeFullyTagged)).toBe(false);
  });

  it('ignores AI context when active=false and pins/cleans selection symmetrically across normal and trash views', () => {
    const tags = [makeTag(1, 'A'), makeTag(2, 'B')];
    const inactiveAi = buildGalleryFilterMatcher(DEFAULT_QUERY, tags, {
      active: false,
      untaggedOnly: true,
      includeAlreadyTagged: false,
      matchedTagIds: [1],
      explicitNegativeTagIds: [2],
    });
    const fileWithB = makeFile({ id: 10, tags: [makeBadge(2)] });
    expect(matchesGalleryFilter(fileWithB, inactiveAi)).toBe(true);

    // Selection pinning: deleted items are NEVER pinned in normal view; restored items NEVER pinned in trash view
    const favMatcher = buildGalleryFilterMatcher({ ...DEFAULT_QUERY, favoriteOnly: true }, tags);
    const items = [
      makeFile({ id: 1, is_favorite: 1, is_deleted: 0 }),
      makeFile({ id: 2, is_favorite: 0, is_deleted: 0 }),
      makeFile({ id: 3, is_favorite: 1, is_deleted: 1 }),
    ];
    const pinned = filterGalleryItemsWithSelectionPin(items, favMatcher, new Set([2, 3]));
    expect(pinned.map((f) => f.id)).toEqual([1, 2]);

    const trashMatcher = buildGalleryFilterMatcher({ ...DEFAULT_QUERY, isDeleted: true }, tags);
    const trashPinned = filterGalleryItemsWithSelectionPin(items, trashMatcher, new Set([1, 3]));
    expect(trashPinned.map((f) => f.id)).toEqual([3]);

    // cleanupDeselectedItems preserves reference on empty set or no removals
    const emptyRes = cleanupDeselectedItems(pinned, new Set(), favMatcher);
    expect(emptyRes.items).toBe(pinned);
    expect(emptyRes.removedCount).toBe(0);

    const dropNonFav = cleanupDeselectedItems(pinned, new Set([2]), favMatcher);
    expect(dropNonFav.removedCount).toBe(1);
    expect(dropNonFav.items.map((f) => f.id)).toEqual([1]);
  });

  it('guards computeOptimisticNextTags against inclusive/cyclic ancestor or descendant sets and missing tagObj', () => {
    const midTag = makeTag(2, 'Mid', 1);

    // Inclusive sets containing targetTagId (2) must not falsely skip or strip-and-readd tag 2
    const alreadyPresent = computeOptimisticNextTags({
      currentTags: [makeBadge(1, 'Root'), makeBadge(2, 'Mid', 1)],
      tagId: 2,
      tagObj: midTag,
      action: 'add',
      ancestorSet: new Set([1, 2]),
      descendantSet: new Set([2, 3]),
    });
    expect(alreadyPresent.skipped).toBe(false);
    expect(alreadyPresent.added).toBe(false);
    expect(alreadyPresent.removedAncestorIds).toEqual([1]);
    expect(alreadyPresent.nextTags.map((t) => t.id)).toEqual([2]);

    // Missing tagObj strips ancestors cleanly without pushing undefined
    const missingObj = computeOptimisticNextTags({
      currentTags: [makeBadge(1, 'Root')],
      tagId: 2,
      tagObj: undefined,
      action: 'add',
      ancestorSet: new Set([1]),
      descendantSet: new Set(),
    });
    expect(missingObj.added).toBe(false);
    expect(missingObj.removedAncestorIds).toEqual([1]);
    expect(missingObj.nextTags).toEqual([]);
  });
});

describe('bookshelf: volume extraction, natural collation, section grouping, and transitivity', () => {
  describe('extractVolumeFromFilename', () => {
    it('extracts integers and decimals from standard Japanese, English, and delimited patterns', () => {
      const cases: Array<[string, number | null]> = [
        ['第3巻.pdf', 3],
        ['第12.5話.pdf', 12.5],
        ['巻04.cbz', 4],
        ['Series vol.2.pdf', 2],
        ['Series Vol 10.pdf', 10],
        ['Series v03.pdf', 3],
        ['Series_v2.5.pdf', 2.5],
        ['作品v2.pdf', 2],
        ['Series #7.pdf', 7],
        ['Title 3巻.pdf', 3],
        ['Title 12話.pdf', 12],
        ['Title (08).pdf', 8],
        ['Title_04.pdf', 4],
        ['Title - 15.pdf', 15],
        ['Title09.pdf', 9],
        ['vol.0.pdf', 0],
        ['vol.99999.pdf', 99999],
        ['vol.100000.pdf', null],
      ];
      for (const [name, expected] of cases) {
        expect(extractVolumeFromFilename(name), `filename=${name}`).toBe(expected);
      }
    });

    it('handles extensionless decimals, full-width Japanese characters, directory paths, and word-boundary v pitfalls', () => {
      // Extensionless names with dots must not lose ".2" or ".5"
      expect(extractVolumeFromFilename('Manga vol.2')).toBe(2);
      expect(extractVolumeFromFilename('Series 1.5')).toBe(1.5);
      expect(extractVolumeFromFilename('Title. Subtitle (3)')).toBe(3);
      expect(extractVolumeFromFilename('Archive.7z')).toBeNull();

      // Full-width digits, letters, dots, parentheses, and spaces
      expect(extractVolumeFromFilename('第３巻.pdf')).toBe(3);
      expect(extractVolumeFromFilename('作品名（１２）.pdf')).toBe(12);
      expect(extractVolumeFromFilename('作品 Ｖｏｌ．２.pdf')).toBe(2);
      expect(extractVolumeFromFilename('作品　０５.pdf')).toBe(5);

      // Words ending in 'v' must not falsely trigger v-prefix volume match
      expect(extractVolumeFromFilename('nov 5 special.pdf')).toBeNull();
      expect(extractVolumeFromFilename('rev2_final.pdf')).toBeNull();
      expect(extractVolumeFromFilename('tv3_opening.mp4')).toBeNull();

      // Parent directory numbers are ignored
      expect(extractVolumeFromFilename('2024/vol1/cover.pdf')).toBeNull();
      expect(extractVolumeFromFilename('books\\Series vol.4.pdf')).toBe(4);

      // Empty / whitespace / extension-only
      expect(extractVolumeFromFilename('')).toBeNull();
      expect(extractVolumeFromFilename('   ')).toBeNull();
      expect(extractVolumeFromFilename('.pdf')).toBeNull();
      expect(extractVolumeFromFilename('PlainTitle.pdf')).toBeNull();
    });
  });

  describe('buildBookshelfSections and getAxisTopCounts', () => {
    it('maintains a strict weak order (transitivity) across all permutations for author axis with favoriteFirst', () => {
      // Regression test for non-transitive comparator cycle (A < C < B < A)
      const baseItems: MediaFileItem[] = [
        makeFile({ id: 1, filename: 'gamma_fav.pdf', author: 'Auth', series_name: 'Gamma', volume_number: null, is_favorite: 1 }),
        makeFile({ id: 2, filename: 'beta_v1.pdf', author: 'Auth', series_name: 'Beta', volume_number: 1, is_favorite: 0 }),
        makeFile({ id: 3, filename: 'alpha_novol.pdf', author: 'Auth', series_name: 'Alpha', volume_number: null, is_favorite: 0 }),
        makeFile({ id: 4, filename: 'alpha_fav_novol.pdf', author: 'Auth', series_name: 'Alpha', volume_number: null, is_favorite: 1 }),
        makeFile({ id: 5, filename: 'alpha_v1.pdf', author: 'Auth', series_name: 'Alpha', volume_number: 1, is_favorite: 0 }),
        makeFile({ id: 6, filename: 'noseries_fav.pdf', author: 'Auth', series_name: null, volume_number: null, is_favorite: 1 }),
        makeFile({ id: 7, filename: 'noseries_plain.pdf', author: 'Auth', series_name: null, volume_number: null, is_favorite: 0 }),
      ];

      // Expected: series grouped Alpha (v1, fav_novol, novol) -> Beta (v1) -> Gamma (fav_novol) -> no series (fav, plain)
      const expectedIds = [5, 4, 3, 2, 1, 6, 7];

      const rotations = baseItems.map((_, offset) => [
        ...baseItems.slice(offset),
        ...baseItems.slice(0, offset),
      ]);
      rotations.push([...baseItems].reverse());

      for (const perm of rotations) {
        const res = buildBookshelfSections(perm, 'author', 'name_asc', true, 'en');
        expect(res.sections).toHaveLength(1);
        expect(res.sections[0].items.map((f) => f.id)).toEqual(expectedIds);
      }
    });

    it('formats localized subtitles with etAl truncation, seriesCount, unassigned labels, and rating===1 favorites', () => {
      const files: MediaFileItem[] = [
        makeFile({ id: 1, filename: 'a1.pdf', series_name: 'Saga', author: 'A1', source_work: 'W1', volume_number: 1, rating: 1 }),
        makeFile({ id: 2, filename: 'a2.pdf', series_name: 'Saga', author: 'A2', source_work: 'W2', volume_number: 2 }),
        makeFile({ id: 3, filename: 'a3.pdf', series_name: 'Saga', author: 'A3', source_work: 'W3', volume_number: 3 }),
        makeFile({ id: 4, filename: 'u1.pdf', series_name: '  ', author: 'A1', source_work: 'W1', is_favorite: 0 }),
        makeFile({ id: 5, filename: 'u2.pdf', series_name: null, author: 'A1', source_work: 'W1', is_favorite: 1 }),
      ];

      const enSeries = buildBookshelfSections(files, 'series', 'name_asc', true, 'en');
      expect(enSeries.sections).toHaveLength(2);
      expect(enSeries.sections[0].title).toBe('Saga');
      expect(enSeries.sections[0].favoriteCount).toBe(1);
      expect(enSeries.sections[0].hasFavorite).toBe(true);
      expect(enSeries.sections[0].subtitle).toContain('A1, A2');
      expect(enSeries.sections[0].subtitle).toContain('W1, W2');
      expect(enSeries.sections[1].isUnassigned).toBe(true);
      expect(enSeries.sections[1].subtitle).toBe('');
      // Inside unassigned section, favorite comes first
      expect(enSeries.sections[1].items.map((f) => f.id)).toEqual([5, 4]);

      const jaAuthor = buildBookshelfSections(files, 'author', 'count_desc', false, 'ja');
      expect(jaAuthor.sections[0].title).toBe('A1');
      expect(jaAuthor.sections[0].count).toBe(3);
      expect(jaAuthor.sections[0].subtitle).toContain('1');
    });

    it('breaks case-colliding section and top-count ties deterministically and handles non-positive limits', () => {
      const files: MediaFileItem[] = [
        makeFile({ id: 1, filename: 'b.pdf', source_work: 'alpha' }),
        makeFile({ id: 2, filename: 'a.pdf', source_work: 'Alpha' }),
      ];
      expect(naturalCompare('File 2', 'File 10', 'en')).toBeLessThan(0);

      const forward = buildBookshelfSections(files, 'source_work', 'name_asc', false, 'en');
      const reversed = buildBookshelfSections([...files].reverse(), 'source_work', 'name_asc', false, 'en');
      expect(forward.sections.map((s) => s.title)).toEqual(reversed.sections.map((s) => s.title));

      expect(getAxisTopCounts(files, 'source_work', 0, 'en')).toEqual([]);
      expect(getAxisTopCounts(files, 'source_work', -5, 'en')).toEqual([]);
      expect(getAxisTopCounts(files, 'source_work', Number.NaN, 'en')).toEqual([]);
      expect(getAxisTopCounts(files, 'source_work', 1, 'en')).toHaveLength(1);
    });
  });
});

describe('useDerivedGalleryView pure derivation helpers', () => {
  it('stably partitions favoriteFirst files for numeric, boolean, and legacy rating===1 flags', () => {
    const f1 = makeFile({ id: 1, is_favorite: 0, rating: 0 });
    const f2 = makeFile({ id: 2, is_favorite: true, rating: 0 });
    const f3 = makeFile({ id: 3, is_favorite: 0, rating: 1 });
    const f4 = makeFile({ id: 4, is_favorite: 1, rating: 0 });
    const f5 = makeFile({ id: 5, is_favorite: 0, rating: 5 });
    const input = [f1, f2, f3, f4, f5];

    expect(partitionFavoriteFirstFiles(input, false)).toBe(input);
    expect(partitionFavoriteFirstFiles(input, true).map((f) => f.id)).toEqual([2, 3, 4, 1, 5]);
  });

  it('merges live file state over AI matches, applies AI filters + selection pin, and disables bookshelf in trash', () => {
    const tags = [
      makeTag(1, 'ExclusiveRoot', null, { is_category: 1, is_exclusive: 1 }),
      makeTag(2, 'Cat', 1),
      makeTag(3, 'Dog', 1),
      makeTag(4, 'Outdoor'),
      makeTag(5, 'Banned'),
    ];

    const liveFiles: MediaFileItem[] = [
      // Live update attached tag 3 (exclusive sibling Dog) to id=101
      makeFile({ id: 101, tags: [makeBadge(3, 'Dog', 1)], series_name: 'S1' }),
      // Live update attached tag 4 (Outdoor) to id=102
      makeFile({ id: 102, tags: [makeBadge(4, 'Outdoor')], series_name: 'S1' }),
      // Live update deleted id=103
      makeFile({ id: 103, is_deleted: 1, tags: [] }),
    ];

    const aiMatches: AiSimilarMatchItem[] = [
      makeAiHit({ id: 101, similarity: 0.95, matchSource: 'hybrid', tags: [] }),
      makeAiHit({ id: 102, similarity: 0.88, matchSource: 'clip_text', tags: [] }),
      makeAiHit({ id: 103, similarity: 0.80, matchSource: 'clip_text', tags: [] }),
      makeAiHit({ id: 104, similarity: 0.72, matchSource: 'visual_tag_candidate', tags: [makeBadge(5, 'Banned')] }),
      makeAiHit({ id: 105, similarity: 0.65, matchSource: 'visual_tag_candidate', tags: [makeBadge(2, 'Cat', 1)] }),
    ];

    const aiMeta: AiSearchMetaState = {
      query: 'cat -banned',
      translatedPrompt: 'cat',
      wasTranslated: false,
      elapsedMs: 12,
      indexedCount: 5,
      matchedTags: [
        { id: 2, name: 'Cat', color: '#3b82f6', parent_id: 1, matchType: 'exact', taggedCount: 1, indexedSampleCount: 1 },
      ],
      negativeTags: [
        { id: 5, name: 'Banned', color: '#ef4444', reason: 'explicit_query', indexedSampleCount: 1 },
        { id: 3, name: 'Dog', color: '#f59e0b', reason: 'exclusive_sibling', indexedSampleCount: 1 },
      ],
      exclusiveSiblingExcludedCount: 1,
      usedNegativeLearning: true,
      includeAlreadyTagged: false,
      alreadyTaggedExcludedCount: 1,
      autoEmbeddedCount: 0,
      usedTagPrototypes: true,
    };

    const derived = computeDerivedGalleryView(
      makeDerivedOptions({
        files: liveFiles,
        tags,
        selectedIds: new Set([101, 103]), // 101 pinned despite Dog tag; 103 deleted so NOT pinned
        aiSearchRawMatches: aiMatches,
        aiSearchMeta: aiMeta,
        aiSearchIncludeAlreadyTagged: false,
        locale: 'en',
      })
    );

    expect(derived.displayFiles.map((f) => f.id)).toEqual([101, 102]);
    // Preserves AI similarity score while reflecting live tags
    const merged102 = derived.displayFiles.find((f) => f.id === 102) as AiSimilarMatchItem;
    expect(merged102.similarity).toBe(0.88);
    expect(merged102.tags.map((t) => t.id)).toEqual([4]);

    // Trash view disables bookshelf grouping even when isBookshelfMode=true
    const trashView = computeDerivedGalleryView(
      makeDerivedOptions({
        files: liveFiles,
        tags,
        query: { ...DEFAULT_QUERY, isDeleted: true },
        isBookshelfMode: true,
        locale: 'en',
      })
    );
    expect(trashView.bookshelfData).toBeNull();
    expect(trashView.bookshelfAxisTopItems).toEqual([]);
  });

  it('computes relatedTags and filteredTagsForPicker with per-file deduplication, exclusions, and limits', () => {
    const tags: TagItem[] = Array.from({ length: 50 }, (_, i) =>
      makeTag(i + 1, `Tag_${String(i + 1).padStart(2, '0')}`)
    );

    const files: MediaFileItem[] = [
      // Duplicate badge id=3 on same file should count once, not twice
      makeFile({ id: 1, tags: [makeBadge(1), makeBadge(2), makeBadge(3), makeBadge(3)] }),
      makeFile({ id: 2, tags: [makeBadge(1), makeBadge(2), makeBadge(4)] }),
      makeFile({ id: 3, tags: [makeBadge(1), makeBadge(5)] }),
    ];

    // Closed related bar + closed picker -> lazy empty counts
    const idle = computeDerivedGalleryView(
      makeDerivedOptions({ files, tags, locale: 'en' })
    );
    expect(idle.showRelatedTagsBar).toBe(false);
    expect(idle.relatedTagCounts.size).toBe(0);
    expect(idle.relatedTags).toEqual([]);
    expect(idle.filteredTagsForPicker).toEqual([]);

    // Active include tag [1], exclude tag [4], picker open
    const active = computeDerivedGalleryView(
      makeDerivedOptions({
        files,
        tags,
        query: { ...DEFAULT_QUERY, includeTagIds: [1], excludeTagIds: [4] },
        isGlobalTagPickerOpen: true,
        globalTagPickerSearch: '',
        locale: 'en',
      })
    );

    expect(active.isSearchMode).toBe(true); // 1 include + 1 exclude >= 2
    expect(active.showRelatedTagsBar).toBe(true);
    expect(active.hasActiveTagFilters).toBe(true);
    expect(active.relatedTagCounts.get(3)).toBe(1); // deduplicated
    expect(active.relatedTagCounts.get(2)).toBe(2);
    // Excludes active include(1) and exclude(4) tags
    expect(active.relatedTags.map((r) => r.tag.id)).toEqual([2, 3, 5]);
    // Picker capped at 40, excludes [1, 4], ranks co-occurring tags first
    expect(active.filteredTagsForPicker).toHaveLength(40);
    expect(active.filteredTagsForPicker.slice(0, 3).map((t) => t.id)).toEqual([2, 3, 5]);
    expect(active.filteredTagsForPicker.some((t) => t.id === 1 || t.id === 4)).toBe(false);

    // Search query narrows picker case-insensitively
    const searched = computeDerivedGalleryView(
      makeDerivedOptions({
        files,
        tags,
        isGlobalTagPickerOpen: true,
        globalTagPickerSearch: '  tag_05 ',
        locale: 'en',
      })
    );
    expect(searched.filteredTagsForPicker.map((t) => t.id)).toEqual([5]);
  });

  it('produces distinct gridQueryKey values when query, bookshelf, random seed, or AI flags change', () => {
    const baseParams = {
      query: { ...DEFAULT_QUERY },
      isBookshelfMode: false,
      bookshelfAxis: 'series' as const,
      bookshelfGroupSort: 'count_desc' as const,
      aiSearchMeta: {
        query: 'sunset',
        translatedPrompt: 'sunset',
        wasTranslated: false,
        elapsedMs: 10,
        indexedCount: 10,
        matchedTags: [],
        negativeTags: [],
        exclusiveSiblingExcludedCount: 0,
        usedNegativeLearning: false,
        includeAlreadyTagged: true,
        alreadyTaggedExcludedCount: 0,
        autoEmbeddedCount: 0,
        usedTagPrototypes: false,
      },
      aiSearchThreshold: 0.25,
      aiSearchUntaggedOnly: false,
      aiSearchIncludeAlreadyTagged: true,
      shuffleSeed: 1,
    };

    const kBase = buildGridQueryKey(baseParams);
    // shuffleSeed ignored when sortBy !== 'random'
    expect(buildGridQueryKey({ ...baseParams, shuffleSeed: 999 })).toBe(kBase);
    // shuffleSeed changes key when sortBy === 'random'
    const kRand1 = buildGridQueryKey({ ...baseParams, query: { ...DEFAULT_QUERY, sortBy: 'random' }, shuffleSeed: 1 });
    const kRand2 = buildGridQueryKey({ ...baseParams, query: { ...DEFAULT_QUERY, sortBy: 'random' }, shuffleSeed: 2 });
    expect(kRand1).not.toBe(kRand2);

    // Newly hardened key dimensions must produce distinct keys
    expect(buildGridQueryKey({ ...baseParams, aiSearchIncludeAlreadyTagged: false })).not.toBe(kBase);
    expect(buildGridQueryKey({ ...baseParams, query: { ...DEFAULT_QUERY, recursive: false } })).not.toBe(kBase);
    expect(buildGridQueryKey({ ...baseParams, query: { ...DEFAULT_QUERY, daysWithin: 30 } })).not.toBe(kBase);
    expect(buildGridQueryKey({ ...baseParams, isBookshelfMode: true })).not.toBe(kBase);
  });
});
