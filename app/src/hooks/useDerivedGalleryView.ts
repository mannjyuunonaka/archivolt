import { useMemo } from 'react';
import { getIntlLocale, useI18n, type AppLocale } from '../i18n/index.ts';
import type {
  MediaFileItem,
  TagItem,
  BookshelfAxis,
  BookshelfGroupSort,
  SearchQueryState,
  AiSimilarMatchItem,
} from '../types.ts';
import type { AiSearchMetaState } from './useAiSearch.ts';
import {
  buildBookshelfSections,
  getAxisTopCounts,
  type BookshelfResult,
} from '../utils/bookshelf.ts';
import {
  buildGalleryFilterMatcher,
  filterGalleryItemsWithSelectionPin,
  type CompiledGalleryFilterMatcher,
  type GalleryAiFilterContext,
} from '../utils/galleryFilterMatch.ts';

export interface UseDerivedGalleryViewOptions {
  files: MediaFileItem[];
  tags: TagItem[];
  query: SearchQueryState;
  selectedIds: Set<number>;
  shuffleSeed: number;
  isBookshelfMode: boolean;
  bookshelfAxis: BookshelfAxis;
  bookshelfGroupSort: BookshelfGroupSort;
  aiSearchRawMatches: AiSimilarMatchItem[] | null;
  aiSearchMeta: AiSearchMetaState | null;
  aiSearchThreshold: number;
  aiSearchUntaggedOnly: boolean;
  aiSearchIncludeAlreadyTagged: boolean;
  isSearchModeExplicit: boolean;
  isGlobalTagPickerOpen: boolean;
  globalTagPickerSearch: string;
}

export function partitionFavoriteFirstFiles(
  files: MediaFileItem[],
  favoriteFirst?: boolean
): MediaFileItem[] {
  if (!favoriteFirst) return files;
  const favs: MediaFileItem[] = [];
  const normals: MediaFileItem[] = [];
  for (const f of files) {
    if (Boolean(f.is_favorite) || f.rating === 1) {
      favs.push(f);
    } else {
      normals.push(f);
    }
  }
  return [...favs, ...normals];
}

export function buildActiveGalleryFilterMatcher(params: {
  query: SearchQueryState;
  tags: readonly TagItem[];
  baseQueryMatcher: CompiledGalleryFilterMatcher;
  aiSearchRawMatches: AiSimilarMatchItem[] | null;
  aiSearchMeta: AiSearchMetaState | null;
  aiSearchUntaggedOnly: boolean;
  aiSearchIncludeAlreadyTagged: boolean;
}): CompiledGalleryFilterMatcher {
  const {
    query,
    tags,
    baseQueryMatcher,
    aiSearchRawMatches,
    aiSearchMeta,
    aiSearchUntaggedOnly,
    aiSearchIncludeAlreadyTagged,
  } = params;
  if (aiSearchRawMatches === null) {
    return baseQueryMatcher;
  }
  const matchedTagIds = aiSearchMeta?.matchedTags.map((mt) => mt.id) ?? [];
  const explicitNegativeTagIds =
    aiSearchMeta?.negativeTags
      .filter((nt) => nt.reason === 'explicit_query')
      .map((nt) => nt.id) ?? [];
  const exclusiveSiblingTagIds =
    aiSearchMeta?.negativeTags
      .filter((nt) => nt.reason === 'exclusive_sibling')
      .map((nt) => nt.id) ?? [];
  const aiContext: GalleryAiFilterContext = {
    active: true,
    untaggedOnly: aiSearchUntaggedOnly,
    includeAlreadyTagged: aiSearchIncludeAlreadyTagged,
    matchedTagIds,
    explicitNegativeTagIds,
    exclusiveSiblingTagIds,
  };
  return buildGalleryFilterMatcher(query, tags, aiContext);
}

export function deriveDisplayFiles(params: {
  files: MediaFileItem[];
  aiSearchRawMatches: AiSimilarMatchItem[] | null;
  activeGalleryFilterMatcher: CompiledGalleryFilterMatcher;
  selectedIds: ReadonlySet<number>;
  bookshelfData: BookshelfResult | null;
  favoritePartitionedFiles: MediaFileItem[];
}): MediaFileItem[] {
  const {
    files,
    aiSearchRawMatches,
    activeGalleryFilterMatcher,
    selectedIds,
    bookshelfData,
    favoritePartitionedFiles,
  } = params;
  if (aiSearchRawMatches !== null) {
    const liveMap = new Map<number, MediaFileItem>();
    for (const f of files) {
      liveMap.set(f.id, f);
    }
    const mergedHits = aiSearchRawMatches.map((hit) => {
      const live = liveMap.get(hit.id);
      return live ? { ...hit, ...live } : hit;
    });
    return filterGalleryItemsWithSelectionPin(
      mergedHits,
      activeGalleryFilterMatcher,
      selectedIds
    );
  }
  return bookshelfData ? bookshelfData.orderedFiles : favoritePartitionedFiles;
}

export function computeDerivedGalleryFlags(
  query: SearchQueryState,
  isSearchModeExplicit: boolean,
  aiSearchRawMatches: AiSimilarMatchItem[] | null
): {
  isMultiTag: boolean;
  isSearchMode: boolean;
  hasTagCondition: boolean;
  showRelatedTagsBar: boolean;
  hasActiveTagFilters: boolean;
} {
  const isMultiTag = query.includeTagIds.length + query.excludeTagIds.length >= 2;
  const isSearchMode = isMultiTag || isSearchModeExplicit;
  const hasTagCondition = query.includeTagIds.length > 0 || query.excludeTagIds.length > 0;
  const showRelatedTagsBar =
    isSearchMode ||
    hasTagCondition ||
    Boolean(query.favoriteOnly) ||
    Boolean(query.searchText.trim()) ||
    aiSearchRawMatches !== null;
  const hasActiveTagFilters =
    query.includeTagIds.length > 0 ||
    query.excludeTagIds.length > 0 ||
    query.untaggedOnly ||
    Boolean(query.favoriteOnly) ||
    Boolean(query.favoriteFirst) ||
    query.mediaType === 'animation' ||
    query.mediaType === 'pdf' ||
    Boolean(query.author) ||
    Boolean(query.sourceWork) ||
    Boolean(query.seriesName) ||
    query.searchText.trim().length > 0;

  return {
    isMultiTag,
    isSearchMode,
    hasTagCondition,
    showRelatedTagsBar,
    hasActiveTagFilters,
  };
}

export function computeRelatedTagCounts(
  displayFiles: readonly MediaFileItem[],
  enabled: boolean
): Map<number, number> {
  const counts = new Map<number, number>();
  if (!enabled) return counts;
  for (const item of displayFiles) {
    if (item.tags && Array.isArray(item.tags)) {
      const seenInFile = new Set<number>();
      for (const t of item.tags) {
        if (seenInFile.has(t.id)) continue;
        seenInFile.add(t.id);
        counts.set(t.id, (counts.get(t.id) || 0) + 1);
      }
    }
  }
  return counts;
}

export function computeRelatedTags(params: {
  showRelatedTagsBar: boolean;
  relatedTagCounts: ReadonlyMap<number, number>;
  includeTagIds: readonly number[];
  excludeTagIds: readonly number[];
  tagMap: ReadonlyMap<number, TagItem>;
  intlLocale: string;
}): Array<{ tag: TagItem; count: number }> {
  const { showRelatedTagsBar, relatedTagCounts, includeTagIds, excludeTagIds, tagMap, intlLocale } =
    params;
  if (!showRelatedTagsBar) return [];
  const activeIds = new Set([...includeTagIds, ...excludeTagIds]);
  const list: Array<{ tag: TagItem; count: number }> = [];

  for (const [tagId, count] of relatedTagCounts.entries()) {
    if (activeIds.has(tagId)) continue;
    const t = tagMap.get(tagId);
    if (t) {
      list.push({ tag: t, count });
    }
  }

  list.sort((a, b) => b.count - a.count || a.tag.name.localeCompare(b.tag.name, intlLocale));
  return list.slice(0, 20);
}

export function computeFilteredTagsForPicker(params: {
  isGlobalTagPickerOpen: boolean;
  tags: readonly TagItem[];
  globalTagPickerSearch: string;
  includeTagIds: readonly number[];
  excludeTagIds: readonly number[];
  relatedTagCounts: ReadonlyMap<number, number>;
  intlLocale: string;
}): TagItem[] {
  const {
    isGlobalTagPickerOpen,
    tags,
    globalTagPickerSearch,
    includeTagIds,
    excludeTagIds,
    relatedTagCounts,
    intlLocale,
  } = params;
  if (!isGlobalTagPickerOpen) return [];
  const q = globalTagPickerSearch.trim().toLowerCase();
  const activeIds = new Set([...includeTagIds, ...excludeTagIds]);
  return tags
    .filter((t) => !activeIds.has(t.id))
    .filter((t) => !q || t.name.toLowerCase().includes(q))
    .sort((a, b) => {
      const countA = relatedTagCounts.get(a.id) ?? 0;
      const countB = relatedTagCounts.get(b.id) ?? 0;
      if (countA !== countB) return countB - countA;
      return a.name.localeCompare(b.name, intlLocale);
    })
    .slice(0, 40);
}

export function buildGridQueryKey(params: {
  query: SearchQueryState;
  isBookshelfMode: boolean;
  bookshelfAxis: BookshelfAxis;
  bookshelfGroupSort: BookshelfGroupSort;
  aiSearchMeta: AiSearchMetaState | null;
  aiSearchThreshold: number;
  aiSearchUntaggedOnly: boolean;
  aiSearchIncludeAlreadyTagged: boolean;
  shuffleSeed: number;
}): string {
  const {
    query,
    isBookshelfMode,
    bookshelfAxis,
    bookshelfGroupSort,
    aiSearchMeta,
    aiSearchThreshold,
    aiSearchUntaggedOnly,
    aiSearchIncludeAlreadyTagged,
    shuffleSeed,
  } = params;
  return `grid-${query.includeMode}-${query.includeTagIds.join('_')}-${query.excludeTagIds.join(
    '_'
  )}-${query.favoriteOnly ? 1 : 0}-${query.favoriteFirst ? 1 : 0}-${
    query.collapseStacks !== false ? 1 : 0
  }-${query.untaggedOnly ? 1 : 0}-${query.recursive ? 1 : 0}-${query.daysWithin ?? 'any'}-${
    query.mediaType
  }-${query.folderId ?? 'all'}-${query.author || ''}-${query.sourceWork || ''}-${
    query.seriesName || ''
  }-${isBookshelfMode ? `shelf_${bookshelfAxis}_${bookshelfGroupSort}` : 'flat'}-${
    query.isDeleted ? 1 : 0
  }-${query.searchText}-${
    aiSearchMeta
      ? `ai_${aiSearchMeta.query}_${aiSearchThreshold}_${aiSearchUntaggedOnly ? 1 : 0}_${
          aiSearchIncludeAlreadyTagged ? 1 : 0
        }`
      : 'noai'
  }-${query.sortBy}-${query.sortOrder}-${query.sortBy === 'random' ? shuffleSeed : 0}`;
}

export function computeDerivedGalleryView(
  options: UseDerivedGalleryViewOptions & { locale?: AppLocale }
) {
  const locale: AppLocale = options.locale ?? 'en';
  const intlLocale = getIntlLocale(locale);
  const tagMap = new Map(options.tags.map((t) => [t.id, t]));
  const favoritePartitionedFiles = partitionFavoriteFirstFiles(
    options.files,
    options.query.favoriteFirst
  );
  const bookshelfData =
    !options.isBookshelfMode || options.query.isDeleted
      ? null
      : buildBookshelfSections(
          favoritePartitionedFiles,
          options.bookshelfAxis,
          options.bookshelfGroupSort,
          Boolean(options.query.favoriteFirst),
          locale
        );
  const bookshelfAxisTopItems =
    !options.isBookshelfMode || options.query.isDeleted
      ? []
      : getAxisTopCounts(favoritePartitionedFiles, options.bookshelfAxis, 12, locale);
  const baseQueryMatcher = buildGalleryFilterMatcher(options.query, options.tags);
  const activeGalleryFilterMatcher = buildActiveGalleryFilterMatcher({
    query: options.query,
    tags: options.tags,
    baseQueryMatcher,
    aiSearchRawMatches: options.aiSearchRawMatches,
    aiSearchMeta: options.aiSearchMeta,
    aiSearchUntaggedOnly: options.aiSearchUntaggedOnly,
    aiSearchIncludeAlreadyTagged: options.aiSearchIncludeAlreadyTagged,
  });
  const displayFiles = deriveDisplayFiles({
    files: options.files,
    aiSearchRawMatches: options.aiSearchRawMatches,
    activeGalleryFilterMatcher,
    selectedIds: options.selectedIds,
    bookshelfData,
    favoritePartitionedFiles,
  });
  const flags = computeDerivedGalleryFlags(
    options.query,
    options.isSearchModeExplicit,
    options.aiSearchRawMatches
  );
  const relatedTagCounts = computeRelatedTagCounts(
    displayFiles,
    flags.showRelatedTagsBar || options.isGlobalTagPickerOpen
  );
  const relatedTags = computeRelatedTags({
    showRelatedTagsBar: flags.showRelatedTagsBar,
    relatedTagCounts,
    includeTagIds: options.query.includeTagIds,
    excludeTagIds: options.query.excludeTagIds,
    tagMap,
    intlLocale,
  });
  const filteredTagsForPicker = computeFilteredTagsForPicker({
    isGlobalTagPickerOpen: options.isGlobalTagPickerOpen,
    tags: options.tags,
    globalTagPickerSearch: options.globalTagPickerSearch,
    includeTagIds: options.query.includeTagIds,
    excludeTagIds: options.query.excludeTagIds,
    relatedTagCounts,
    intlLocale,
  });
  const gridQueryKey = buildGridQueryKey({
    query: options.query,
    isBookshelfMode: options.isBookshelfMode,
    bookshelfAxis: options.bookshelfAxis,
    bookshelfGroupSort: options.bookshelfGroupSort,
    aiSearchMeta: options.aiSearchMeta,
    aiSearchThreshold: options.aiSearchThreshold,
    aiSearchUntaggedOnly: options.aiSearchUntaggedOnly,
    aiSearchIncludeAlreadyTagged: options.aiSearchIncludeAlreadyTagged,
    shuffleSeed: options.shuffleSeed,
  });

  return {
    tagMap,
    baseQueryMatcher,
    activeGalleryFilterMatcher,
    bookshelfData,
    bookshelfAxisTopItems,
    displayFiles,
    isSearchMode: flags.isSearchMode,
    showRelatedTagsBar: flags.showRelatedTagsBar,
    relatedTagCounts,
    relatedTags,
    filteredTagsForPicker,
    gridQueryKey,
    hasActiveTagFilters: flags.hasActiveTagFilters,
  };
}

/**
 * ギャラリー表示向けの純粋派生データ（タグマップ、統一フィルタマッチャー、本棚セクション、AI検索フィルタ済みリスト、関連タグ集計、gridQueryKey）算出フック
 */
export function useDerivedGalleryView({
  files,
  tags,
  query,
  selectedIds,
  shuffleSeed,
  isBookshelfMode,
  bookshelfAxis,
  bookshelfGroupSort,
  aiSearchRawMatches,
  aiSearchMeta,
  aiSearchThreshold,
  aiSearchUntaggedOnly,
  aiSearchIncludeAlreadyTagged,
  isSearchModeExplicit,
  isGlobalTagPickerOpen,
  globalTagPickerSearch,
}: UseDerivedGalleryViewOptions) {
  const { locale, intlLocale } = useI18n();
  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

  const favoritePartitionedFiles = useMemo(
    () => partitionFavoriteFirstFiles(files, query.favoriteFirst),
    [files, query.favoriteFirst]
  );

  const bookshelfData = useMemo(() => {
    if (!isBookshelfMode || query.isDeleted) return null;
    return buildBookshelfSections(
      favoritePartitionedFiles,
      bookshelfAxis,
      bookshelfGroupSort,
      Boolean(query.favoriteFirst),
      locale
    );
  }, [
    isBookshelfMode,
    query.isDeleted,
    favoritePartitionedFiles,
    bookshelfAxis,
    bookshelfGroupSort,
    query.favoriteFirst,
    locale,
  ]);

  const bookshelfAxisTopItems = useMemo(() => {
    if (!isBookshelfMode || query.isDeleted) return [];
    return getAxisTopCounts(favoritePartitionedFiles, bookshelfAxis, 12, locale);
  }, [isBookshelfMode, query.isDeleted, favoritePartitionedFiles, bookshelfAxis, locale]);

  const baseQueryMatcher = useMemo(
    () => buildGalleryFilterMatcher(query, tags),
    [query, tags]
  );

  const activeGalleryFilterMatcher = useMemo(
    () =>
      buildActiveGalleryFilterMatcher({
        query,
        tags,
        baseQueryMatcher,
        aiSearchRawMatches,
        aiSearchMeta,
        aiSearchUntaggedOnly,
        aiSearchIncludeAlreadyTagged,
      }),
    [
      aiSearchRawMatches,
      baseQueryMatcher,
      aiSearchMeta,
      aiSearchUntaggedOnly,
      aiSearchIncludeAlreadyTagged,
      query,
      tags,
    ]
  );

  const displayFiles = useMemo(
    () =>
      deriveDisplayFiles({
        files,
        aiSearchRawMatches,
        activeGalleryFilterMatcher,
        selectedIds,
        bookshelfData,
        favoritePartitionedFiles,
      }),
    [
      aiSearchRawMatches,
      files,
      activeGalleryFilterMatcher,
      selectedIds,
      bookshelfData,
      favoritePartitionedFiles,
    ]
  );

  const { isSearchMode, showRelatedTagsBar, hasActiveTagFilters } = computeDerivedGalleryFlags(
    query,
    isSearchModeExplicit,
    aiSearchRawMatches
  );

  const relatedTagCounts = useMemo(
    () => computeRelatedTagCounts(displayFiles, showRelatedTagsBar || isGlobalTagPickerOpen),
    [displayFiles, showRelatedTagsBar, isGlobalTagPickerOpen]
  );

  const relatedTags = useMemo(
    () =>
      computeRelatedTags({
        showRelatedTagsBar,
        relatedTagCounts,
        includeTagIds: query.includeTagIds,
        excludeTagIds: query.excludeTagIds,
        tagMap,
        intlLocale,
      }),
    [showRelatedTagsBar, relatedTagCounts, query.includeTagIds, query.excludeTagIds, tagMap, intlLocale]
  );

  const filteredTagsForPicker = useMemo(
    () =>
      computeFilteredTagsForPicker({
        isGlobalTagPickerOpen,
        tags,
        globalTagPickerSearch,
        includeTagIds: query.includeTagIds,
        excludeTagIds: query.excludeTagIds,
        relatedTagCounts,
        intlLocale,
      }),
    [
      isGlobalTagPickerOpen,
      tags,
      globalTagPickerSearch,
      query.includeTagIds,
      query.excludeTagIds,
      relatedTagCounts,
      intlLocale,
    ]
  );

  const gridQueryKey = useMemo(
    () =>
      buildGridQueryKey({
        query,
        isBookshelfMode,
        bookshelfAxis,
        bookshelfGroupSort,
        aiSearchMeta,
        aiSearchThreshold,
        aiSearchUntaggedOnly,
        aiSearchIncludeAlreadyTagged,
        shuffleSeed,
      }),
    [
      query.includeMode,
      query.includeTagIds,
      query.excludeTagIds,
      query.favoriteOnly,
      query.favoriteFirst,
      query.collapseStacks,
      query.untaggedOnly,
      query.recursive,
      query.daysWithin,
      query.mediaType,
      query.folderId,
      query.author,
      query.sourceWork,
      query.seriesName,
      isBookshelfMode,
      bookshelfAxis,
      bookshelfGroupSort,
      query.isDeleted,
      query.searchText,
      aiSearchMeta,
      aiSearchThreshold,
      aiSearchUntaggedOnly,
      aiSearchIncludeAlreadyTagged,
      query.sortBy,
      query.sortOrder,
      shuffleSeed,
    ]
  );

  return {
    tagMap,
    baseQueryMatcher,
    activeGalleryFilterMatcher,
    bookshelfData,
    bookshelfAxisTopItems,
    displayFiles,
    isSearchMode,
    showRelatedTagsBar,
    relatedTagCounts,
    relatedTags,
    filteredTagsForPicker,
    gridQueryKey,
    hasActiveTagFilters,
  };
}
