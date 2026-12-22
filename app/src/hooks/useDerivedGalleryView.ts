import { useMemo } from 'react';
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
import { collectTagBranchIds } from '../utils/appQueryState.ts';

interface UseDerivedGalleryViewOptions {
  files: MediaFileItem[];
  tags: TagItem[];
  query: SearchQueryState;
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
 * ギャラリー表示向けの純粋派生データ（タグマップ、本棚セクション、AI検索フィルタ済みリスト、関連タグ集計、gridQueryKey）算出フック
 */
export function useDerivedGalleryView({
  files,
  tags,
  query,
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
      Boolean(query.favoriteFirst)
    );
  }, [
    isBookshelfMode,
    query.isDeleted,
    favoritePartitionedFiles,
    bookshelfAxis,
    bookshelfGroupSort,
    query.favoriteFirst,
  ]);

  const bookshelfAxisTopItems = useMemo(() => {
    if (!isBookshelfMode || query.isDeleted) return [];
    return getAxisTopCounts(favoritePartitionedFiles, bookshelfAxis, 12);
  }, [isBookshelfMode, query.isDeleted, favoritePartitionedFiles, bookshelfAxis]);

  const displayFiles = useMemo(() => {
    if (aiSearchRawMatches !== null) {
      const liveMap = new Map<number, MediaFileItem>();
      for (const f of files) {
        liveMap.set(f.id, f);
      }
      const matchedBranches =
        !aiSearchIncludeAlreadyTagged && aiSearchMeta && aiSearchMeta.matchedTags.length > 0
          ? aiSearchMeta.matchedTags.map((mt) => collectTagBranchIds(tags, mt.id))
          : null;
      const includeBranches =
        query.includeTagIds.length > 0
          ? query.includeTagIds.map((tid) =>
              query.recursive ? collectTagBranchIds(tags, tid) : new Set([tid])
            )
          : null;
      const excludeBranches =
        query.excludeTagIds.length > 0
          ? query.excludeTagIds.map((tid) =>
              query.recursive ? collectTagBranchIds(tags, tid) : new Set([tid])
            )
          : null;

      return aiSearchRawMatches
        .map((hit) => {
          const live = liveMap.get(hit.id);
          return live ? { ...hit, ...live } : hit;
        })
        .filter((f) => {
          if (f.is_deleted) return false;
          if (query.favoriteOnly && f.is_favorite !== 1 && f.rating !== 1) return false;
          if (query.folderId !== null && f.folder_id !== query.folderId) return false;
          const fileTagIds = new Set((f.tags || []).map((t) => Number(t.id)));
          if (aiSearchUntaggedOnly && fileTagIds.size > 0) return false;

          if (includeBranches) {
            const branchMatches = (branch: Iterable<number>) => {
              for (const tid of branch) {
                if (fileTagIds.has(tid)) return true;
              }
              return false;
            };
            const passedInclude =
              query.includeMode === 'OR'
                ? includeBranches.some(branchMatches)
                : includeBranches.every(branchMatches);
            if (!passedInclude) return false;
          }

          if (excludeBranches) {
            for (const branch of excludeBranches) {
              for (const tid of branch) {
                if (fileTagIds.has(tid)) return false;
              }
            }
          }

          if (matchedBranches) {
            const hasAllMatched = matchedBranches.every((branch) => {
              for (const tid of branch) {
                if (fileTagIds.has(tid)) return true;
              }
              return false;
            });
            if (hasAllMatched) return false;
          }
          return true;
        });
    }
    return bookshelfData ? bookshelfData.orderedFiles : favoritePartitionedFiles;
  }, [
    aiSearchRawMatches,
    files,
    aiSearchUntaggedOnly,
    aiSearchIncludeAlreadyTagged,
    aiSearchMeta,
    tags,
    query.includeTagIds,
    query.excludeTagIds,
    query.includeMode,
    query.recursive,
    query.favoriteOnly,
    query.folderId,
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

    list.sort((a, b) => b.count - a.count || a.tag.name.localeCompare(b.tag.name, 'ja'));
    return list.slice(0, 20);
  }, [showRelatedTagsBar, relatedTagCounts, query.includeTagIds, query.excludeTagIds, tagMap]);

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
        return a.name.localeCompare(b.name, 'ja');
      })
      .slice(0, 40);
  }, [
    isGlobalTagPickerOpen,
    tags,
    globalTagPickerSearch,
    query.includeTagIds,
    query.excludeTagIds,
    relatedTagCounts,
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
