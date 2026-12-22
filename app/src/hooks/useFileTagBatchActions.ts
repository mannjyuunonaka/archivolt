import { useState, useCallback, useMemo, useRef } from 'react';
import type React from 'react';
import type {
  MediaFileItem,
  AiSimilarMatchItem,
  TagItem,
  FileTagBadge,
  SearchQueryState,
} from '../types.ts';
import { flushStackReorder, invalidateStackCache } from '../utils/stackCache.ts';

interface UseFileTagBatchActionsOptions {
  files: MediaFileItem[];
  setFiles: React.Dispatch<React.SetStateAction<MediaFileItem[]>>;
  displayFiles: MediaFileItem[];
  tags: TagItem[];
  setTags: React.Dispatch<React.SetStateAction<TagItem[]>>;
  tagMap: Map<number, TagItem>;
  query: SearchQueryState;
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

  const hasTagOrDescendantCheck = useCallback(
    (fileTagIds: Set<number>, targetTagId: number): boolean => {
      const targetIdNum = Number(targetTagId);
      if (fileTagIds.has(targetIdNum)) return true;
      if (!query.recursive) return false;
      for (const tid of fileTagIds) {
        let p = tagMap.get(Number(tid))?.parent_id ?? null;
        const visited = new Set<number>();
        while (p !== null && !visited.has(p)) {
          visited.add(p);
          if (Number(p) === targetIdNum) return true;
          p = tagMap.get(Number(p))?.parent_id ?? null;
        }
      }
      return false;
    },
    [query.recursive, tagMap]
  );

  const checkFileMatchesCurrentQuery = useCallback(
    (file: MediaFileItem, updatedTags?: (TagItem | FileTagBadge)[]): boolean => {
      if (query.favoriteOnly && !file.is_favorite && file.rating !== 1) {
        return false;
      }

      const currentTags = updatedTags ?? file.tags ?? [];
      if (query.untaggedOnly) {
        return currentTags.length === 0;
      }

      const currentTagIds = new Set(currentTags.map((t) => Number(t.id)));

      if (query.excludeTagIds && query.excludeTagIds.length > 0) {
        for (const excId of query.excludeTagIds) {
          if (hasTagOrDescendantCheck(currentTagIds, Number(excId))) {
            return false;
          }
        }
      }

      if (!query.includeTagIds || query.includeTagIds.length === 0) {
        return true;
      }

      if (query.includeMode === 'AND') {
        return query.includeTagIds.every((id) =>
          hasTagOrDescendantCheck(currentTagIds, Number(id))
        );
      }

      if (query.includeMode === 'OR') {
        return query.includeTagIds.some((id) =>
          hasTagOrDescendantCheck(currentTagIds, Number(id))
        );
      }

      return true;
    },
    [
      query.favoriteOnly,
      query.untaggedOnly,
      query.excludeTagIds,
      query.includeTagIds,
      query.includeMode,
      hasTagOrDescendantCheck,
    ]
  );

  const cleanupUnselectedDanglingFiles = useCallback(
    (deselectedFileIds: number[]) => {
      if (deselectedFileIds.length === 0) return;
      const deselectedSet = new Set(deselectedFileIds);

      setFiles((prevFiles) => {
        let hasRemoval = false;
        const remaining: MediaFileItem[] = [];
        for (const f of prevFiles) {
          if (deselectedSet.has(f.id)) {
            const matches = checkFileMatchesCurrentQuery(f);
            if (!matches) {
              hasRemoval = true;
              continue;
            }
          }
          remaining.push(f);
        }
        if (!hasRemoval) return prevFiles;
        setTotalFilesCount((prevTotal) =>
          Math.max(0, prevTotal - (prevFiles.length - remaining.length))
        );
        return remaining;
      });
    },
    [checkFileMatchesCurrentQuery, setFiles, setTotalFilesCount]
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
      let addedCount = 0;
      let skippedCount = 0;
      const removedAncestorIds = new Set<number>();

      let removedFromListCount = 0;
      const removedIdSet = new Set<number>();
      let updatedActiveLightboxFile: MediaFileItem | null = null;
      let activeLightboxExcluded = false;

      const nextFilesList: MediaFileItem[] = [];
      for (const f of files) {
        if (!fileIdSet.has(f.id)) {
          nextFilesList.push(f);
          continue;
        }

        const currentTags = f.tags || [];
        let nextTags: (FileTagBadge | TagItem)[];

        if (action === 'add') {
          const hasDescendant = currentTags.some((t) => descendantSet.has(Number(t.id)));
          if (hasDescendant) {
            skippedCount++;
            nextTags = currentTags;
          } else {
            const filtered = currentTags.filter((t) => {
              const tid = Number(t.id);
              if (ancestorSet.has(tid)) {
                removedAncestorIds.add(tid);
                return false;
              }
              return true;
            });
            if (filtered.some((t) => Number(t.id) === Number(tagId))) {
              nextTags = filtered;
            } else if (tagObj) {
              nextTags = [...filtered, tagObj];
              addedCount++;
            } else {
              nextTags = filtered;
            }
          }
        } else {
          nextTags = currentTags.filter((t) => Number(t.id) !== Number(tagId));
        }

        const updatedFile: MediaFileItem = { ...f, tags: nextTags as FileTagBadge[] };
        const stillMatches = checkFileMatchesCurrentQuery(updatedFile, nextTags);
        const isSelected = selectedIds.has(f.id);

        if (activeLightboxFileId !== null && f.id === activeLightboxFileId) {
          updatedActiveLightboxFile = updatedFile;
          if (!stillMatches && !isSelected) {
            activeLightboxExcluded = true;
          }
        }

        if (!stillMatches && !isSelected) {
          removedFromListCount++;
          removedIdSet.add(f.id);
          pendingRemovalIdsRef.current.delete(f.id);
          continue;
        }

        pendingRemovalIdsRef.current.delete(f.id);
        nextFilesList.push(updatedFile);
      }

      setFiles(nextFilesList);

      if (aiSearchRawMatches !== null) {
        setAiSearchRawMatches((prev) => {
          if (!prev) return prev;
          return prev.map((hit) => {
            if (!fileIdSet.has(hit.id)) return hit;
            const curTags = hit.tags || [];
            let nextHitTags: (FileTagBadge | TagItem)[];
            if (action === 'add') {
              if (curTags.some((t) => descendantSet.has(Number(t.id)))) {
                return hit;
              }
              const cleaned = curTags.filter((t) => !ancestorSet.has(Number(t.id)));
              nextHitTags =
                tagObj && !cleaned.some((t) => Number(t.id) === Number(tagId))
                  ? [...cleaned, tagObj]
                  : cleaned;
            } else {
              nextHitTags = curTags.filter((t) => Number(t.id) !== Number(tagId));
            }
            return { ...hit, tags: nextHitTags as FileTagBadge[] };
          });
        });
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
              showToast('✨ 仕分けが完了しました');
            }
          }
        } else if (updatedActiveLightboxFile) {
          setPreviewFile(updatedActiveLightboxFile);
        } else {
          setPreviewFile((prev) => {
            if (!prev || prev.id !== activeLightboxFileId) return prev;
            const currentTags = prev.tags || [];
            if (action === 'add') {
              return tagObj && !currentTags.some((t) => Number(t.id) === Number(tagId))
                ? { ...prev, tags: [...currentTags, tagObj] }
                : prev;
            }
            return { ...prev, tags: currentTags.filter((t) => Number(t.id) !== Number(tagId)) };
          });
        }
      }

      if (removedFromListCount > 0) {
        setTotalFilesCount((prev) => Math.max(0, prev - removedFromListCount));
        setSelectedIds((prev) => {
          const next = new Set(prev);
          removedIdSet.forEach((id) => next.delete(id));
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
      checkFileMatchesCurrentQuery,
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
      const label = targetTag ? `#${targetTag.name}` : '指定タグ';

      if (action === 'add' && optResult.skippedCount > 0) {
        if (optResult.addedCount > 0) {
          setActionToast({
            message: `✨ ${optResult.addedCount}件に「${label}」を追加しました（${optResult.skippedCount}件は既に配下の子タグが付与済みのためスキップ）`,
          });
        } else {
          setActionToast({
            message: `ℹ️ ${optResult.skippedCount}件の「${label}」付与をスキップしました（既に配下の子タグが付与済み）`,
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
                message: `✨ ${data.addedCount}件に「${label}」を追加しました（${data.skippedCount}件は既に配下の子タグが付与済みのためスキップ）`,
              });
            } else {
              setActionToast({
                message: `ℹ️ ${data.skippedCount}件の「${label}」付与をスキップしました（既に配下の子タグが付与済み）`,
              });
            }
          }
          void fetchTags();
          void fetchOtherMetadata();
        }
      } catch (err) {
        console.error('Batch tag toggle error:', err);
        setActionToast({ message: '⚠️ タグの更新に失敗しました' });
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

      const label = targetTag ? `#${targetTag.name}` : '指定タグ';
      const buildDropToast = (added: number, skipped: number, undoIds: number[]) => {
        if (added === 0 && skipped > 0) {
          return {
            message: `ℹ️ ${skipped}件の「${label}」付与をスキップしました（既に配下の子タグが付与済み）`,
          };
        }
        const msg =
          skipped > 0
            ? `✨ ${added}件に「${label}」を追加しました（${skipped}件は既に配下の子タグが付与済みのためスキップ）`
            : `✨ ${added > 0 ? added : fileIds.length}件のメディアに「${label}」を追加しました`;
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
        setActionToast({ message: '⚠️ タグの追加に失敗しました' });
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

      if (query.includeTagIds.length > 0) {
        setFiles((prev) => prev.filter((f) => !fileIds.includes(f.id)));
        setTotalFilesCount((prev) => Math.max(0, prev - fileIds.length));
      } else {
        setFiles((prev) =>
          prev.map((f) => (fileIds.includes(f.id) ? { ...f, tags: [] } : f))
        );
      }

      setDraggingFileIds([]);
      setSelectedIds(new Set());
      setLastSelectedId(null);
      setActionToast({
        message: `${fileIds.length}件のメディアのタグをすべて解除し「未タグ付け」へ移動しました`,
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
      query.includeTagIds.length,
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

      if (!query.isDeleted) {
        setFiles((prev) => prev.filter((f) => !fileIds.includes(f.id)));
        setTotalFilesCount((prev) => Math.max(0, prev - fileIds.length));
      }

      setDraggingFileIds([]);
      setSelectedIds(new Set());
      setLastSelectedId(null);
      setActionToast({
        message: `${fileIds.length}件のメディアを「ゴミ箱」へ移動しました`,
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
    ) => {
      const action = hasTag ? 'remove' : 'add';
      const expandStacks = options?.expandStacks ?? query.collapseStacks !== false;
      const optResult = applyOptimisticTagChanges([fileId], tagId, action);
      const targetTag = tagMap.get(tagId);
      const label = targetTag ? `#${targetTag.name}` : '指定タグ';

      if (action === 'add' && optResult.skippedCount > 0) {
        setActionToast({
          message: `ℹ️ 「${label}」の付与をスキップしました（既に配下の子タグが付与済み）`,
        });
        return;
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
        if (res.ok) {
          const data = await res.json().catch(() => null);
          if (
            expandStacks &&
            data &&
            Array.isArray(data.expandedFileIds) &&
            data.expandedFileIds.length > 1
          ) {
            invalidateStackCache();
          }
          if (
            action === 'add' &&
            data &&
            typeof data.skippedCount === 'number' &&
            data.skippedCount > 0
          ) {
            setActionToast({
              message: `ℹ️ 「${label}」の付与をスキップしました（既に配下の子タグが付与済み）`,
            });
          }
          if (!previewFile) {
            void fetchTags();
            void fetchOtherMetadata();
          }
        }
      } catch (err) {
        console.error('Single tag toggle error:', err);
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
