import { useState, useCallback, useMemo, useRef } from 'react';
import type React from 'react';
import type {
  MediaFileItem,
  AiSimilarMatchItem,
  TagItem,
  SearchQueryState,
} from '../types.ts';
import { flushStackReorder, invalidateStackCache } from '../utils/stackCache.ts';
import {
  matchesGalleryFilter,
  cleanupDeselectedItems,
  computeOptimisticNextTags,
  type CompiledGalleryFilterMatcher,
} from '../utils/galleryFilterMatch.ts';
import { t } from '../i18n/index.ts';

export interface SingleFileTagToggleResult {
  ok: boolean;
  skipped: boolean;
  removedAncestorIds: number[];
}

interface UseFileTagBatchActionsOptions {
  files: MediaFileItem[];
  setFiles: React.Dispatch<React.SetStateAction<MediaFileItem[]>>;
  displayFiles: MediaFileItem[];
  tags: TagItem[];
  setTags: React.Dispatch<React.SetStateAction<TagItem[]>>;
  tagMap: Map<number, TagItem>;
  query: SearchQueryState;
  baseQueryMatcher: CompiledGalleryFilterMatcher;
  activeGalleryFilterMatcher: CompiledGalleryFilterMatcher;
  selectedIds: Set<number>;
  setSelectedIds: React.Dispatch<React.SetStateAction<Set<number>>>;
  lastSelectedId: number | null;
  setLastSelectedId: React.Dispatch<React.SetStateAction<number | null>>;
  setDraggingFileIds: React.Dispatch<React.SetStateAction<number[]>>;
  setTotalFilesCount: React.Dispatch<React.SetStateAction<number>>;
  previewFile: MediaFileItem | null;
  setPreviewFile: React.Dispatch<React.SetStateAction<MediaFileItem | null>>;
  aiSearchRawMatches: AiSimilarMatchItem[] | null;
  setAiSearchRawMatches: React.Dispatch<React.SetStateAction<AiSimilarMatchItem[] | null>>;
  fetchTags: () => Promise<void>;
  fetchOtherMetadata: () => Promise<void>;
  refreshAll: () => Promise<void>;
  showToast: (message: string) => void;
  setActionToast: React.Dispatch<
    React.SetStateAction<{ message: string; undo?: () => Promise<void> } | null>
  >;
}

export function useFileTagBatchActions({
  files,
  setFiles,
  displayFiles,
  tags,
  setTags,
  tagMap,
  query,
  baseQueryMatcher,
  activeGalleryFilterMatcher,
  selectedIds,
  setSelectedIds,
  lastSelectedId,
  setLastSelectedId,
  setDraggingFileIds,
  setTotalFilesCount,
  previewFile,
  setPreviewFile,
  aiSearchRawMatches,
  setAiSearchRawMatches,
  fetchTags,
  fetchOtherMetadata,
  refreshAll,
  showToast,
  setActionToast,
}: UseFileTagBatchActionsOptions) {
  const pendingRemovalIdsRef = useRef<Set<number>>(new Set());
  const [hasLightboxTagChanges, setHasLightboxTagChanges] = useState(false);

  const cleanupUnselectedDanglingFiles = useCallback(
    (deselectedFileIds: number[]) => {
      if (deselectedFileIds.length === 0) return;
      const deselectedSet = new Set(deselectedFileIds);

      setFiles((prevFiles) => {
        const { items, removedCount } = cleanupDeselectedItems(
          prevFiles,
          deselectedSet,
          baseQueryMatcher
        );
        if (removedCount === 0) return prevFiles;
        setTotalFilesCount((prevTotal) => Math.max(0, prevTotal - removedCount));
        return items;
      });

      if (aiSearchRawMatches !== null) {
        setAiSearchRawMatches((prev) => {
          if (!prev) return prev;
          const { items, removedCount } = cleanupDeselectedItems(
            prev,
            deselectedSet,
            activeGalleryFilterMatcher
          );
          return removedCount === 0 ? prev : items;
        });
      }
    },
    [
      baseQueryMatcher,
      activeGalleryFilterMatcher,
      aiSearchRawMatches,
      setFiles,
      setTotalFilesCount,
      setAiSearchRawMatches,
    ]
  );

  const childrenByParentMap = useMemo(() => {
    const map = new Map<number, number[]>();
    for (const t of tags) {
      if (t.parent_id !== null && t.parent_id !== undefined) {
        const pid = Number(t.parent_id);
        const list = map.get(pid) ?? [];
        list.push(Number(t.id));
        map.set(pid, list);
      }
    }
    return map;
  }, [tags]);

  const getStrictAncestorTagIds = useCallback(
    (targetTagId: number): Set<number> => {
      const ancestors = new Set<number>();
      const visited = new Set<number>([Number(targetTagId)]);
      let curr = tagMap.get(Number(targetTagId))?.parent_id ?? null;
      while (curr !== null && curr !== undefined && !visited.has(Number(curr))) {
        const numCurr = Number(curr);
        visited.add(numCurr);
        ancestors.add(numCurr);
        curr = tagMap.get(numCurr)?.parent_id ?? null;
      }
      return ancestors;
    },
    [tagMap]
  );

  const getStrictDescendantTagIds = useCallback(
    (targetTagId: number): Set<number> => {
      const descendants = new Set<number>();
      const stack = [...(childrenByParentMap.get(Number(targetTagId)) ?? [])];
      while (stack.length > 0) {
        const curr = stack.pop()!;
        if (curr === Number(targetTagId) || descendants.has(curr)) continue;
        descendants.add(curr);
        const kids = childrenByParentMap.get(curr);
        if (kids) {
          for (const k of kids) {
            if (!descendants.has(k)) stack.push(k);
          }
        }
      }
      return descendants;
    },
    [childrenByParentMap]
  );

  const applyOptimisticTagChanges = useCallback(
    (
      fileIds: number[],
      tagId: number,
      action: 'add' | 'remove'
    ): { addedCount: number; skippedCount: number; removedAncestorIds: Set<number> } => {
      const fileIdSet = new Set(fileIds);
      const tagObj = tagMap.get(Number(tagId));
      const activeLightboxFileId = previewFile?.id ?? null;

      const ancestorSet = action === 'add' ? getStrictAncestorTagIds(tagId) : new Set<number>();
      const descendantSet = action === 'add' ? getStrictDescendantTagIds(tagId) : new Set<number>();
      const isAiView = aiSearchRawMatches !== null;
      const processedIds = new Set<number>();
      let addedCount = 0;
      let skippedCount = 0;
      const removedAncestorIds = new Set<number>();

      let removedFromFilesCount = 0;
      const removedIdSet = new Set<number>();
      let updatedActiveLightboxFile: MediaFileItem | null = null;
      let activeLightboxExcluded = false;

      const nextFilesList: MediaFileItem[] = [];
      for (const f of files) {
        if (!fileIdSet.has(f.id)) {
          nextFilesList.push(f);
          continue;
        }

        const opt = computeOptimisticNextTags({
          currentTags: f.tags || [],
          tagId,
          tagObj,
          action,
          ancestorSet,
          descendantSet,
        });
        processedIds.add(f.id);
        if (opt.added) addedCount++;
        if (opt.skipped) skippedCount++;
        for (const aid of opt.removedAncestorIds) {
          removedAncestorIds.add(aid);
        }

        const updatedFile: MediaFileItem = { ...f, tags: opt.nextTags };
        const stillMatchesBase = matchesGalleryFilter(updatedFile, baseQueryMatcher, opt.nextTags);
        const isSelected = selectedIds.has(f.id);

        if (!isAiView && activeLightboxFileId !== null && f.id === activeLightboxFileId) {
          updatedActiveLightboxFile = updatedFile;
          if (!stillMatchesBase && !isSelected) {
            activeLightboxExcluded = true;
          }
        }

        if (!stillMatchesBase && !isSelected) {
          removedFromFilesCount++;
          removedIdSet.add(f.id);
          pendingRemovalIdsRef.current.delete(f.id);
          continue;
        }

        pendingRemovalIdsRef.current.delete(f.id);
        nextFilesList.push(updatedFile);
      }

      setFiles(nextFilesList);

      if (isAiView) {
        const liveFilesById = new Map<number, MediaFileItem>();
        for (const f of files) {
          liveFilesById.set(f.id, f);
        }
        const nextAiMatches: AiSimilarMatchItem[] = [];
        for (const hit of aiSearchRawMatches) {
          if (!fileIdSet.has(hit.id)) {
            nextAiMatches.push(hit);
            continue;
          }

          const live = liveFilesById.get(hit.id);
          const mergedBase: AiSimilarMatchItem = live ? { ...hit, ...live } : hit;
          const opt = computeOptimisticNextTags({
            currentTags: mergedBase.tags || [],
            tagId,
            tagObj,
            action,
            ancestorSet,
            descendantSet,
          });
          if (!processedIds.has(hit.id)) {
            processedIds.add(hit.id);
            if (opt.added) addedCount++;
            if (opt.skipped) skippedCount++;
            for (const aid of opt.removedAncestorIds) {
              removedAncestorIds.add(aid);
            }
          }

          const updatedHit: AiSimilarMatchItem = { ...mergedBase, tags: opt.nextTags };
          const stillMatchesActive = matchesGalleryFilter(
            updatedHit,
            activeGalleryFilterMatcher,
            opt.nextTags
          );
          const isSelected = selectedIds.has(hit.id);

          if (activeLightboxFileId !== null && hit.id === activeLightboxFileId) {
            updatedActiveLightboxFile = updatedHit;
            if (!stillMatchesActive && !isSelected) {
              activeLightboxExcluded = true;
            }
          }

          if (!stillMatchesActive && !isSelected) {
            removedIdSet.add(hit.id);
            pendingRemovalIdsRef.current.delete(hit.id);
            continue;
          }

          pendingRemovalIdsRef.current.delete(hit.id);
          nextAiMatches.push(updatedHit);
        }
        setAiSearchRawMatches(nextAiMatches);
      }

      if (activeLightboxFileId !== null && fileIdSet.has(activeLightboxFileId)) {
        if (activeLightboxExcluded) {
          const currentIdx = displayFiles.findIndex((df) => df.id === activeLightboxFileId);
          if (currentIdx !== -1) {
            let nextTarget: MediaFileItem | null = null;
            for (let i = currentIdx + 1; i < displayFiles.length; i++) {
              const cand = displayFiles[i];
              if (!removedIdSet.has(cand.id)) {
                nextTarget = cand;
                break;
              }
            }
            if (!nextTarget) {
              for (let i = currentIdx - 1; i >= 0; i--) {
                const cand = displayFiles[i];
                if (!removedIdSet.has(cand.id)) {
                  nextTarget = cand;
                  break;
                }
              }
            }
            setPreviewFile(nextTarget);
            if (!nextTarget) {
              showToast(t('hook.triageComplete'));
            }
          }
        } else if (updatedActiveLightboxFile) {
          setPreviewFile(updatedActiveLightboxFile);
        } else {
          setPreviewFile((prev) => {
            if (!prev || prev.id !== activeLightboxFileId) return prev;
            const opt = computeOptimisticNextTags({
              currentTags: prev.tags || [],
              tagId,
              tagObj,
              action,
              ancestorSet,
              descendantSet,
            });
            return { ...prev, tags: opt.nextTags };
          });
        }
      }

      if (removedFromFilesCount > 0) {
        setTotalFilesCount((prev) => Math.max(0, prev - removedFromFilesCount));
      }
      if (removedIdSet.size > 0) {
        setSelectedIds((prev) => {
          let changed = false;
          const next = new Set(prev);
          removedIdSet.forEach((id) => {
            if (next.delete(id)) changed = true;
          });
          if (!changed) return prev;
          if (next.size === 0) {
            setLastSelectedId(null);
          } else if (lastSelectedId !== null && removedIdSet.has(lastSelectedId)) {
            const remaining = Array.from(next);
            setLastSelectedId(remaining.length > 0 ? remaining[remaining.length - 1] : null);
          }
          return next;
        });
      }

      return { addedCount, skippedCount, removedAncestorIds };
    },
    [
      files,
      setFiles,
      aiSearchRawMatches,
      setAiSearchRawMatches,
      displayFiles,
      tagMap,
      previewFile?.id,
      setPreviewFile,
      baseQueryMatcher,
      activeGalleryFilterMatcher,
      selectedIds,
      setSelectedIds,
      lastSelectedId,
      setLastSelectedId,
      setTotalFilesCount,
      showToast,
      getStrictAncestorTagIds,
      getStrictDescendantTagIds,
    ]
  );

  const handleBatchTagToggle = useCallback(
    async (tagId: number, action: 'add' | 'remove') => {
      const fileIds = Array.from(selectedIds);
      if (fileIds.length === 0) return;
      const expandStacks = query.collapseStacks !== false;

      const optResult = applyOptimisticTagChanges(fileIds, tagId, action);
      const targetTag = tagMap.get(tagId);
      const label = targetTag ? `#${targetTag.name}` : t('hook.specifiedTag');

      if (action === 'add' && optResult.skippedCount > 0) {
        if (optResult.addedCount > 0) {
          setActionToast({
            message: t('hook.batchTagAddedWithSkipped', {
              added: optResult.addedCount,
              label,
              skipped: optResult.skippedCount,
            }),
          });
        } else {
          setActionToast({
            message: t('hook.batchTagSkippedAll', { skipped: optResult.skippedCount, label }),
          });
        }
      }

      try {
        const res = await fetch('/api/media/batch-tags', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileIds,
            addTagIds: action === 'add' ? [tagId] : [],
            removeTagIds: action === 'remove' ? [tagId] : [],
            expandStacks,
          }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          if (
            expandStacks &&
            data &&
            Array.isArray(data.expandedFileIds) &&
            data.expandedFileIds.length > fileIds.length
          ) {
            invalidateStackCache();
          }
          if (
            action === 'add' &&
            data &&
            typeof data.skippedCount === 'number' &&
            data.skippedCount > 0 &&
            optResult.skippedCount === 0
          ) {
            if (data.addedCount > 0) {
              setActionToast({
                message: t('hook.batchTagAddedWithSkipped', {
                  added: data.addedCount,
                  label,
                  skipped: data.skippedCount,
                }),
              });
            } else {
              setActionToast({
                message: t('hook.batchTagSkippedAll', { skipped: data.skippedCount, label }),
              });
            }
          }
          void fetchTags();
          void fetchOtherMetadata();
        }
      } catch (err) {
        console.error('Batch tag toggle error:', err);
        setActionToast({ message: t('hook.batchTagUpdateFailed') });
      }
    },
    [
      selectedIds,
      query.collapseStacks,
      applyOptimisticTagChanges,
      tagMap,
      setActionToast,
      fetchTags,
      fetchOtherMetadata,
    ]
  );

  const handleDropFilesToTag = useCallback(
    async (targetTagId: number, explicitFileIds?: number[], _forceAdd?: boolean) => {
      const fileIds =
        explicitFileIds && explicitFileIds.length > 0
          ? explicitFileIds
          : Array.from(selectedIds);
      if (fileIds.length === 0) return;
      const expandStacks = query.collapseStacks !== false;

      const targetTag = tagMap.get(targetTagId);
      const optResult = applyOptimisticTagChanges(fileIds, targetTagId, 'add');
      setDraggingFileIds([]);

      const label = targetTag ? `#${targetTag.name}` : t('hook.specifiedTag');
      const buildDropToast = (added: number, skipped: number, undoIds: number[]) => {
        if (added === 0 && skipped > 0) {
          return {
            message: t('hook.batchTagSkippedAll', { skipped, label }),
          };
        }
        const msg =
          skipped > 0
            ? t('hook.batchTagAddedWithSkipped', { added, label, skipped })
            : t('hook.batchTagAdded', { count: added > 0 ? added : fileIds.length, label });
        return {
          message: msg,
          undo: async () => {
            await fetch('/api/media/batch-tags', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                fileIds: undoIds.length > 0 ? undoIds : fileIds,
                addTagIds: [],
                removeTagIds: [targetTagId],
                expandStacks: false,
              }),
            });
            invalidateStackCache();
            setActionToast(null);
            await refreshAll();
          },
        };
      };

      setActionToast(buildDropToast(optResult.addedCount, optResult.skippedCount, fileIds));

      try {
        const res = await fetch('/api/media/attach-tag', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mediaIds: fileIds,
            tagId: targetTagId,
            expandStacks,
          }),
        });
        if (res.ok) {
          const data = await res.json().catch(() => null);
          const expandedIds: number[] = Array.isArray(data?.expandedFileIds)
            ? data.expandedFileIds
            : fileIds;
          if (expandStacks && expandedIds.length > fileIds.length) {
            invalidateStackCache();
          }
          if (data && typeof data.skippedCount === 'number') {
            if (
              data.skippedCount !== optResult.skippedCount ||
              data.addedCount !== optResult.addedCount ||
              expandedIds.length > fileIds.length
            ) {
              setActionToast(
                buildDropToast(
                  data.addedCount ?? optResult.addedCount,
                  data.skippedCount ?? optResult.skippedCount,
                  Array.isArray(data.addedFileIds) && data.addedFileIds.length > 0
                    ? data.addedFileIds
                    : expandedIds
                )
              );
            }
          }
          void fetchTags();
          void fetchOtherMetadata();
        }
      } catch (err) {
        console.error('Attach tag error:', err);
        setActionToast({ message: t('hook.batchTagAddFailed') });
      }
    },
    [
      selectedIds,
      query.collapseStacks,
      tagMap,
      applyOptimisticTagChanges,
      setDraggingFileIds,
      setActionToast,
      refreshAll,
      fetchTags,
      fetchOtherMetadata,
    ]
  );

  const handleDropFilesToUntagged = useCallback(
    async (explicitFileIds?: number[]) => {
      const fileIds =
        explicitFileIds && explicitFileIds.length > 0
          ? explicitFileIds
          : Array.from(selectedIds);
      if (fileIds.length === 0) return;
      const expandStacks = query.collapseStacks !== false;

      const fileIdSet = new Set(fileIds);
      setFiles((prev) => {
        let removed = 0;
        const next: MediaFileItem[] = [];
        for (const f of prev) {
          if (!fileIdSet.has(f.id)) {
            next.push(f);
            continue;
          }
          const updated: MediaFileItem = { ...f, tags: [] };
          if (matchesGalleryFilter(updated, baseQueryMatcher, [])) {
            next.push(updated);
          } else {
            removed++;
          }
        }
        if (removed > 0) {
          setTotalFilesCount((t) => Math.max(0, t - removed));
        }
        return next;
      });
      if (aiSearchRawMatches !== null) {
        setAiSearchRawMatches((prev) => {
          if (!prev) return prev;
          const next: AiSimilarMatchItem[] = [];
          for (const hit of prev) {
            if (!fileIdSet.has(hit.id)) {
              next.push(hit);
              continue;
            }
            const updated: AiSimilarMatchItem = { ...hit, tags: [] };
            if (matchesGalleryFilter(updated, activeGalleryFilterMatcher, [])) {
              next.push(updated);
            }
          }
          return next;
        });
      }

      setDraggingFileIds([]);
      setSelectedIds(new Set());
      setLastSelectedId(null);
      setActionToast({
        message: t('hook.clearedAllTagsToUntagged', { count: fileIds.length }),
      });

      try {
        const res = await fetch('/api/media/batch-tags', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileIds,
            clearAllTags: true,
            expandStacks,
          }),
        });
        if (res.ok) {
          if (expandStacks) {
            invalidateStackCache();
          }
          void fetchTags();
          void fetchOtherMetadata();
        }
      } catch (err) {
        console.error('Clear tags error:', err);
      }
    },
    [
      selectedIds,
      query.collapseStacks,
      baseQueryMatcher,
      activeGalleryFilterMatcher,
      aiSearchRawMatches,
      setAiSearchRawMatches,
      setFiles,
      setTotalFilesCount,
      setDraggingFileIds,
      setSelectedIds,
      setLastSelectedId,
      setActionToast,
      fetchTags,
      fetchOtherMetadata,
    ]
  );

  const handleDropFilesToTrash = useCallback(
    async (explicitFileIds?: number[]) => {
      const fileIds =
        explicitFileIds && explicitFileIds.length > 0
          ? explicitFileIds
          : Array.from(selectedIds);
      if (fileIds.length === 0) return;

      const fileIdSet = new Set(fileIds);
      if (!query.isDeleted) {
        setFiles((prev) => prev.filter((f) => !fileIdSet.has(f.id)));
        setTotalFilesCount((prev) => Math.max(0, prev - fileIds.length));
        if (aiSearchRawMatches !== null) {
          setAiSearchRawMatches((prev) =>
            prev ? prev.filter((hit) => !fileIdSet.has(hit.id)) : prev
          );
        }
      }

      setDraggingFileIds([]);
      setSelectedIds(new Set());
      setLastSelectedId(null);
      setActionToast({
        message: t('hook.movedCountToTrash', { count: fileIds.length }),
        undo: async () => {
          await fetch('/api/media/batch-trash', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fileIds, restore: true }),
          });
          setActionToast(null);
          await refreshAll();
        },
      });

      try {
        const res = await fetch('/api/media/batch-trash', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileIds, restore: false }),
        });
        if (res.ok) {
          void fetchOtherMetadata();
        }
      } catch (err) {
        console.error('Trash error:', err);
      }
    },
    [
      selectedIds,
      query.isDeleted,
      aiSearchRawMatches,
      setAiSearchRawMatches,
      setFiles,
      setTotalFilesCount,
      setDraggingFileIds,
      setSelectedIds,
      setLastSelectedId,
      setActionToast,
      refreshAll,
      fetchOtherMetadata,
    ]
  );

  const handleSingleFileTagToggle = useCallback(
    async (
      fileId: number,
      tagId: number,
      hasTag: boolean,
      options?: { expandStacks?: boolean }
    ): Promise<SingleFileTagToggleResult> => {
      const action = hasTag ? 'remove' : 'add';
      const expandStacks = options?.expandStacks ?? query.collapseStacks !== false;
      const optResult = applyOptimisticTagChanges([fileId], tagId, action);
      const targetTag = tagMap.get(tagId);
      const label = targetTag ? `#${targetTag.name}` : t('hook.specifiedTag');

      if (action === 'add' && optResult.skippedCount > 0) {
        setActionToast({
          message: t('hook.singleTagSkipped', { label }),
        });
        return { ok: true, skipped: true, removedAncestorIds: [] };
      }

      setHasLightboxTagChanges(true);

      const delta = action === 'add' ? 1 : -1;
      setTags((prev) =>
        prev.map((t) => {
          if (t.id === tagId) {
            return {
              ...t,
              direct_count: Math.max(0, (t.direct_count ?? 0) + delta),
              recursive_count: Math.max(0, (t.recursive_count ?? t.direct_count ?? 0) + delta),
            };
          }
          if (action === 'add' && optResult.removedAncestorIds.has(t.id)) {
            return {
              ...t,
              direct_count: Math.max(0, (t.direct_count ?? 0) - 1),
            };
          }
          return t;
        })
      );

      try {
        const res = await fetch('/api/media/batch-tags', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fileIds: [fileId],
            addTagIds: action === 'add' ? [tagId] : [],
            removeTagIds: action === 'remove' ? [tagId] : [],
            expandStacks,
          }),
        });
        if (!res.ok) {
          setActionToast({ message: t('hook.batchTagUpdateFailed') });
          void refreshAll();
          return { ok: false, skipped: false, removedAncestorIds: [] };
        }
        const data = await res.json().catch(() => null);
        if (
          expandStacks &&
          data &&
          Array.isArray(data.expandedFileIds) &&
          data.expandedFileIds.length > 1
        ) {
          invalidateStackCache();
        }
        const serverSkipped =
          action === 'add' &&
          data &&
          typeof data.skippedCount === 'number' &&
          data.skippedCount > 0;
        if (serverSkipped) {
          setActionToast({
            message: t('hook.singleTagSkipped', { label }),
          });
        }
        if (!previewFile) {
          void fetchTags();
          void fetchOtherMetadata();
        }
        return {
          ok: true,
          skipped: Boolean(serverSkipped),
          removedAncestorIds: Array.from(optResult.removedAncestorIds),
        };
      } catch (err) {
        console.error('Single tag toggle error:', err);
        setActionToast({ message: t('hook.batchTagUpdateFailed') });
        void refreshAll();
        return { ok: false, skipped: false, removedAncestorIds: [] };
      }
    },
    [
      query.collapseStacks,
      applyOptimisticTagChanges,
      tagMap,
      setActionToast,
      setTags,
      previewFile,
      fetchTags,
      fetchOtherMetadata,
      refreshAll,
    ]
  );

  const handleNavigateLightbox = useCallback(
    (nextFile: MediaFileItem) => {
      if (pendingRemovalIdsRef.current.size > 0) {
        const removeIds = new Set(pendingRemovalIdsRef.current);
        removeIds.delete(nextFile.id);
        if (removeIds.size > 0) {
          setFiles((prev) => prev.filter((f) => !removeIds.has(f.id)));
          setTotalFilesCount((prev) => Math.max(0, prev - removeIds.size));
          setSelectedIds((prev) => {
            const next = new Set(prev);
            removeIds.forEach((id) => next.delete(id));
            if (next.size === 0) {
              setLastSelectedId(null);
            } else if (lastSelectedId !== null && removeIds.has(lastSelectedId)) {
              const remaining = Array.from(next);
              setLastSelectedId(remaining.length > 0 ? remaining[remaining.length - 1] : null);
            }
            return next;
          });
          for (const rid of removeIds) {
            pendingRemovalIdsRef.current.delete(rid);
          }
        }
      }
      setPreviewFile(nextFile);
    },
    [lastSelectedId, setFiles, setTotalFilesCount, setSelectedIds, setLastSelectedId, setPreviewFile]
  );

  const handleCloseLightbox = useCallback(() => {
    if (previewFile?.stack_id) {
      void flushStackReorder(previewFile.stack_id);
    }
    setPreviewFile(null);
    if (pendingRemovalIdsRef.current.size > 0) {
      const removeIds = new Set(pendingRemovalIdsRef.current);
      setFiles((prev) => prev.filter((f) => !removeIds.has(f.id)));
      setTotalFilesCount((prev) => Math.max(0, prev - removeIds.size));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        removeIds.forEach((id) => next.delete(id));
        if (next.size === 0) {
          setLastSelectedId(null);
        } else if (lastSelectedId !== null && removeIds.has(lastSelectedId)) {
          const remaining = Array.from(next);
          setLastSelectedId(remaining.length > 0 ? remaining[remaining.length - 1] : null);
        }
        return next;
      });
      pendingRemovalIdsRef.current.clear();
    }
    if (hasLightboxTagChanges) {
      setHasLightboxTagChanges(false);
      void fetchTags();
      void fetchOtherMetadata();
    }
  }, [
    previewFile?.stack_id,
    setPreviewFile,
    setFiles,
    setTotalFilesCount,
    setSelectedIds,
    setLastSelectedId,
    lastSelectedId,
    hasLightboxTagChanges,
    fetchTags,
    fetchOtherMetadata,
  ]);

  const handleDismissMediaFromList = useCallback(
    (mediaId: number) => {
      setFiles((prev) => prev.filter((f) => f.id !== mediaId));
      setTotalFilesCount((prev) => Math.max(0, prev - 1));
      setSelectedIds((prev) => {
        if (!prev.has(mediaId)) return prev;
        const next = new Set(prev);
        next.delete(mediaId);
        if (next.size === 0) {
          setLastSelectedId(null);
        } else if (lastSelectedId === mediaId) {
          const remaining = Array.from(next);
          setLastSelectedId(remaining.length > 0 ? remaining[remaining.length - 1] : null);
        }
        return next;
      });
      pendingRemovalIdsRef.current.delete(mediaId);
    },
    [lastSelectedId, setFiles, setTotalFilesCount, setSelectedIds, setLastSelectedId]
  );

  return {
    cleanupUnselectedDanglingFiles,
    handleBatchTagToggle,
    handleDropFilesToTag,
    handleDropFilesToUntagged,
    handleDropFilesToTrash,
    handleSingleFileTagToggle,
    handleNavigateLightbox,
    handleCloseLightbox,
    handleDismissMediaFromList,
  };
}
