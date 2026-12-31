import { useCallback } from 'react';
import type React from 'react';
import type { MediaFileItem, SearchQueryState } from '../types.ts';
import { setStackCache, invalidateStackCache } from '../utils/stackCache.ts';
import { t } from '../i18n/index.ts';

export function normalizeCreateStackFileIds(fileIds: readonly number[]): number[] {
  const seen = new Set<number>();
  const ordered: number[] = [];
  for (const id of fileIds) {
    if (Number.isInteger(id) && id > 0 && !seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
  }
  return ordered;
}

export function collectTargetStackIdsForFiles(
  files: readonly MediaFileItem[],
  fileIds: readonly number[]
): Set<number> {
  const idsSet = new Set(fileIds);
  const targetStackIds = new Set<number>();
  for (const f of files) {
    if (idsSet.has(f.id) && f.stack_id) {
      targetStackIds.add(f.stack_id);
    }
  }
  return targetStackIds;
}

export function applyCreatedStackToFiles(
  prevFiles: readonly MediaFileItem[],
  orderedIds: readonly number[],
  coverId: number,
  stackFiles: readonly MediaFileItem[],
  collapseStacks: boolean
): MediaFileItem[] {
  const map = new Map<number, MediaFileItem>();
  for (const sf of stackFiles) {
    map.set(sf.id, sf);
  }
  const effectiveCoverId =
    stackFiles.find((sf) => Boolean(sf.is_stack_cover))?.id ?? coverId;
  const allStackMemberIds = new Set<number>([...orderedIds, ...map.keys()]);
  const stackCount = stackFiles.length > 0 ? stackFiles.length : orderedIds.length;

  const updated = prevFiles.map((f) => {
    if (map.has(f.id)) {
      const sf = map.get(f.id)!;
      return { ...f, ...sf, stack_count: stackCount };
    }
    return f;
  });

  if (collapseStacks) {
    return updated.filter((f) => !allStackMemberIds.has(f.id) || f.id === effectiveCoverId);
  }
  return updated;
}

export function applyDissolvedStacksToFiles(
  prevFiles: readonly MediaFileItem[],
  targetStackIds: ReadonlySet<number>
): MediaFileItem[] {
  if (targetStackIds.size === 0) return [...prevFiles];
  return prevFiles.map((f) =>
    f.stack_id && targetStackIds.has(f.stack_id)
      ? { ...f, stack_id: null, stack_order: 0, is_stack_cover: 0, stack_count: undefined }
      : f
  );
}

export function applyUpdatedStackToFiles(
  prevFiles: readonly MediaFileItem[],
  stackId: number,
  updatedFiles: readonly MediaFileItem[],
  collapseStacks: boolean
): MediaFileItem[] {
  // スタックが空（2枚→1枚除外で自動解散等）の場合は該当アイテムを安全に通常アイテムへ戻す
  if (updatedFiles.length === 0) {
    return prevFiles.map((f) =>
      f.stack_id === stackId
        ? { ...f, stack_id: null, stack_order: 0, is_stack_cover: 0, stack_count: undefined }
        : f
    );
  }

  const updatedMap = new Map<number, MediaFileItem>();
  for (const uf of updatedFiles) {
    updatedMap.set(uf.id, uf);
  }
  const newCover = updatedFiles.find((f) => Boolean(f.is_stack_cover)) || updatedFiles[0];
  const isDissolvedSingle = updatedFiles.length === 1 && !newCover.stack_id;
  const nextStackCount = isDissolvedSingle ? undefined : updatedFiles.length;

  if (collapseStacks) {
    let emittedCover = false;
    const next: MediaFileItem[] = [];
    for (const f of prevFiles) {
      if (f.stack_id === stackId || updatedMap.has(f.id)) {
        if (!emittedCover) {
          emittedCover = true;
          next.push({
            ...newCover,
            stack_count: nextStackCount,
          });
        }
        continue;
      }
      next.push(f);
    }
    return next;
  }

  return prevFiles.map((f) => {
    if (updatedMap.has(f.id)) {
      return { ...f, ...updatedMap.get(f.id)!, stack_count: nextStackCount };
    }
    return f;
  });
}

export function applyStackItemRemovedToFiles(
  prevFiles: readonly MediaFileItem[],
  stackId: number,
  removedFileId: number,
  remainingFiles: readonly MediaFileItem[],
  collapseStacks: boolean
): MediaFileItem[] {
  const afterStackUpdate = applyUpdatedStackToFiles(
    prevFiles,
    stackId,
    remainingFiles,
    collapseStacks
  );
  return afterStackUpdate.map((f) =>
    f.id === removedFileId
      ? { ...f, stack_id: null, stack_order: 0, is_stack_cover: 0, stack_count: undefined }
      : f
  );
}

interface UseStackOperationsOptions {
  files: MediaFileItem[];
  setFiles: React.Dispatch<React.SetStateAction<MediaFileItem[]>>;
  query: SearchQueryState;
  fetchFiles: (q: SearchQueryState) => Promise<void>;
  setSelectedIds: React.Dispatch<React.SetStateAction<Set<number>>>;
  setLastSelectedId: React.Dispatch<React.SetStateAction<number | null>>;
  setStackManagerTargetFile: React.Dispatch<React.SetStateAction<MediaFileItem | null>>;
  setActionToast: React.Dispatch<
    React.SetStateAction<{ message: string; undo?: () => Promise<void> } | null>
  >;
}

export function useStackOperations({
  files,
  setFiles,
  query,
  fetchFiles,
  setSelectedIds,
  setLastSelectedId,
  setStackManagerTargetFile,
  setActionToast,
}: UseStackOperationsOptions) {
  const handleOpenStackManager = useCallback(
    (file: MediaFileItem) => {
      setStackManagerTargetFile(file);
    },
    [setStackManagerTargetFile]
  );

  const handleCreateStack = useCallback(
    async (fileIds: number[]) => {
      const orderedIds = normalizeCreateStackFileIds(fileIds);
      if (orderedIds.length < 2) return;

      const coverId = orderedIds[0];

      try {
        const res = await fetch('/api/stacks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileIds: orderedIds, coverFileId: coverId }),
        });
        if (!res.ok) throw new Error(t('hook.stackCreateErrMsg'));
        const data = await res.json();
        const stackId = data.stackId;
        const stackFiles: MediaFileItem[] = Array.isArray(data.files) ? data.files : [];

        if (typeof stackId === 'number' && stackId > 0) {
          setStackCache(stackId, stackFiles);
        }

        setFiles((prev) =>
          applyCreatedStackToFiles(
            prev,
            orderedIds,
            coverId,
            stackFiles,
            query.collapseStacks !== false
          )
        );

        setSelectedIds(new Set());
        setLastSelectedId(null);

        setActionToast({
          message: t('hook.stackCreatedCount', { count: orderedIds.length }),
        });
      } catch (err) {
        console.error('[Create Stack] Error:', err);
        setActionToast({
          message: t('hook.stackCreateErrToast'),
        });
      }
    },
    [query.collapseStacks, setFiles, setSelectedIds, setLastSelectedId, setActionToast]
  );

  const handleDissolveSelectedStacks = useCallback(
    async (fileIds: number[]) => {
      const targetStackIds = collectTargetStackIdsForFiles(files, fileIds);
      if (targetStackIds.size === 0) return;

      const dissolvedStackIds = new Set<number>();
      let hadFailure = false;

      try {
        for (const sId of targetStackIds) {
          const res = await fetch(`/api/stacks/${sId}`, { method: 'DELETE' });
          if (!res.ok) {
            hadFailure = true;
            continue;
          }
          invalidateStackCache(sId);
          dissolvedStackIds.add(sId);
        }

        if (dissolvedStackIds.size > 0) {
          setFiles((prev) => applyDissolvedStacksToFiles(prev, dissolvedStackIds));
          setSelectedIds(new Set());
          setLastSelectedId(null);
          void fetchFiles(query);
        } else if (hadFailure) {
          void fetchFiles(query);
        }

        if (hadFailure) {
          setActionToast({
            message: t('hook.stackDissolveErrToast'),
          });
        } else {
          setActionToast({
            message: t('hook.stackDissolvedCount', { count: dissolvedStackIds.size }),
          });
        }
      } catch (err) {
        console.error('[Dissolve Stacks] Error:', err);
        if (dissolvedStackIds.size > 0) {
          setFiles((prev) => applyDissolvedStacksToFiles(prev, dissolvedStackIds));
          void fetchFiles(query);
        }
        setActionToast({
          message: t('hook.stackDissolveErrToast'),
        });
      }
    },
    [files, query, fetchFiles, setFiles, setSelectedIds, setLastSelectedId, setActionToast]
  );

  const handleStackUpdated = useCallback(
    (_stackId: number, updatedFiles: MediaFileItem[]) => {
      setFiles((prev) =>
        applyUpdatedStackToFiles(prev, _stackId, updatedFiles, query.collapseStacks !== false)
      );
    },
    [query.collapseStacks, setFiles]
  );

  const handleStackDissolved = useCallback(
    (stackId: number) => {
      invalidateStackCache(stackId);
      setSelectedIds(new Set());
      setLastSelectedId(null);
      setFiles((prev) => applyDissolvedStacksToFiles(prev, new Set([stackId])));
      void fetchFiles(query);
    },
    [fetchFiles, query, setFiles, setSelectedIds, setLastSelectedId]
  );

  const handleStackItemRemoved = useCallback(
    (stackId: number, removedFileId: number, remainingFiles: MediaFileItem[]) => {
      setFiles((prev) =>
        applyStackItemRemovedToFiles(
          prev,
          stackId,
          removedFileId,
          remainingFiles,
          query.collapseStacks !== false
        )
      );
      void fetchFiles(query);
    },
    [fetchFiles, query, setFiles]
  );

  return {
    handleOpenStackManager,
    handleCreateStack,
    handleDissolveSelectedStacks,
    handleStackUpdated,
    handleStackDissolved,
    handleStackItemRemoved,
  };
}
