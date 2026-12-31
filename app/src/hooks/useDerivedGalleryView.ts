import { useMemo } from 'react';
import { useI18n } from '../i18n/index.ts';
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
} from '../utils/bookshelf.ts';
import {
  buildGalleryFilterMatcher,
  filterGalleryItemsWithSelectionPin,
  type GalleryAiFilterContext,
} from '../utils/galleryFilterMatch.ts';

interface UseDerivedGalleryViewOptions {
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

  const favoritePartitionedFiles = useMemo(() => {
    if (query.favoriteFirst) {
      const favs: MediaFileItem[] = [];
      const normals: MediaFileItem[] = [];
      for (const f of files) {
        if (f.is_favorite === 1 || f.rating === 1) {
          favs.push(f);
        } else {
          normals.push(f);
        }
      }
      return [...favs, ...normals];
    }
    return files;
  }, [files, query.favoriteFirst]);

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

  const activeGalleryFilterMatcher = useMemo(() => {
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
  }, [
    aiSearchRawMatches,
    baseQueryMatcher,
    aiSearchMeta,
    aiSearchUntaggedOnly,
    aiSearchIncludeAlreadyTagged,
    query,
    tags,
  ]);

  const displayFiles = useMemo(() => {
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
  }, [
    aiSearchRawMatches,
    files,
    activeGalleryFilterMatcher,
    selectedIds,
    bookshelfData,
    favoritePartitionedFiles,
  ]);

  const isMultiTag = query.includeTagIds.length + query.excludeTagIds.length >= 2;
  const isSearchMode = isMultiTag || isSearchModeExplicit;
  const hasTagCondition = query.includeTagIds.length > 0 || query.excludeTagIds.length > 0;
  const showRelatedTagsBar =
    isSearchMode ||
    hasTagCondition ||
    Boolean(query.favoriteOnly) ||
    Boolean(query.searchText.trim()) ||
    aiSearchRawMatches !== null;

  const relatedTagCounts = useMemo(() => {
    const counts = new Map<number, number>();
    if (!showRelatedTagsBar && !isGlobalTagPickerOpen) {
      return counts;
    }
    for (const item of displayFiles) {
      if (item.tags && Array.isArray(item.tags)) {
        for (const t of item.tags) {
          counts.set(t.id, (counts.get(t.id) || 0) + 1);
        }
      }
    }
    return counts;
  }, [displayFiles, showRelatedTagsBar, isGlobalTagPickerOpen]);

  const relatedTags = useMemo(() => {
    if (!showRelatedTagsBar) return [];
    const activeIds = new Set([...query.includeTagIds, ...query.excludeTagIds]);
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
  }, [showRelatedTagsBar, relatedTagCounts, query.includeTagIds, query.excludeTagIds, tagMap, intlLocale]);

  const filteredTagsForPicker = useMemo(() => {
    if (!isGlobalTagPickerOpen) return [];
    const q = globalTagPickerSearch.trim().toLowerCase();
    const activeIds = new Set([...query.includeTagIds, ...query.excludeTagIds]);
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
  }, [
    isGlobalTagPickerOpen,
    tags,
    globalTagPickerSearch,
    query.includeTagIds,
    query.excludeTagIds,
    relatedTagCounts,
    intlLocale,
  ]);

  const gridQueryKey = useMemo(() => {
    return `grid-${query.includeMode}-${query.includeTagIds.join('_')}-${query.excludeTagIds.join(
      '_'
    )}-${query.favoriteOnly ? 1 : 0}-${query.favoriteFirst ? 1 : 0}-${
      query.collapseStacks !== false ? 1 : 0
    }-${query.untaggedOnly ? 1 : 0}-${query.mediaType}-${query.folderId ?? 'all'}-${
      query.author || ''
    }-${query.sourceWork || ''}-${query.seriesName || ''}-${
      isBookshelfMode ? `shelf_${bookshelfAxis}_${bookshelfGroupSort}` : 'flat'
    }-${query.isDeleted ? 1 : 0}-${query.searchText}-${
      aiSearchMeta
        ? `ai_${aiSearchMeta.query}_${aiSearchThreshold}_${aiSearchUntaggedOnly ? 1 : 0}`
        : 'noai'
    }-${query.sortBy}-${query.sortOrder}-${query.sortBy === 'random' ? shuffleSeed : 0}`;
  }, [
    query.includeMode,
    query.includeTagIds,
    query.excludeTagIds,
    query.favoriteOnly,
    query.favoriteFirst,
    query.collapseStacks,
    query.untaggedOnly,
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
    query.sortBy,
    query.sortOrder,
    shuffleSeed,
  ]);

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
