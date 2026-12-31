import { useCallback } from 'react';
import type React from 'react';
import type { MediaFileItem, SearchQueryState } from '../types.ts';
import { setStackCache, invalidateStackCache } from '../utils/stackCache.ts';
import { t } from '../i18n/index.ts';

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
      const orderedIds = Array.from(new Set(fileIds));
      if (orderedIds.length < 2) return;

      const idsSet = new Set(orderedIds);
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
        const stackFiles: MediaFileItem[] = data.files || [];

        setStackCache(stackId, stackFiles);

        setFiles((prev) => {
          const map = new Map<number, MediaFileItem>();
          for (const sf of stackFiles) {
            map.set(sf.id, sf);
          }
          if (query.collapseStacks !== false) {
            return prev
              .map((f) => {
                if (map.has(f.id)) {
                  const sf = map.get(f.id)!;
                  return { ...f, ...sf, stack_count: stackFiles.length };
                }
                return f;
              })
              .filter((f) => !idsSet.has(f.id) || f.id === coverId);
          } else {
            return prev.map((f) => {
              if (map.has(f.id)) {
                const sf = map.get(f.id)!;
                return { ...f, ...sf, stack_count: stackFiles.length };
              }
              return f;
            });
          }
        });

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
      const idsSet = new Set(fileIds);
      const targetStackIds = new Set<number>();
      for (const f of files) {
        if (idsSet.has(f.id) && f.stack_id) {
          targetStackIds.add(f.stack_id);
        }
      }
      if (targetStackIds.size === 0) return;

      try {
        for (const sId of targetStackIds) {
          invalidateStackCache(sId);
          await fetch(`/api/stacks/${sId}`, { method: 'DELETE' });
        }
        setFiles((prev) =>
          prev.map((f) =>
            f.stack_id && targetStackIds.has(f.stack_id)
              ? { ...f, stack_id: null, stack_order: 0, is_stack_cover: 0, stack_count: undefined }
              : f
          )
        );
        setSelectedIds(new Set());
        setLastSelectedId(null);
        void fetchFiles(query);
        setActionToast({
          message: t('hook.stackDissolvedCount', { count: targetStackIds.size }),
        });
      } catch (err) {
        console.error('[Dissolve Stacks] Error:', err);
        setActionToast({
          message: t('hook.stackDissolveErrToast'),
        });
      }
    },
    [files, query, fetchFiles, setFiles, setSelectedIds, setLastSelectedId, setActionToast]
  );

  const handleStackUpdated = useCallback(
    (_stackId: number, updatedFiles: MediaFileItem[]) => {
      setFiles((prev) => {
        const updatedMap = new Map<number, MediaFileItem>();
        for (const uf of updatedFiles) {
          updatedMap.set(uf.id, uf);
        }
        const newCover = updatedFiles.find((f) => Boolean(f.is_stack_cover)) || updatedFiles[0];

        if (query.collapseStacks !== false) {
          return prev.map((f) => {
            if (f.stack_id === _stackId || updatedMap.has(f.id)) {
              return {
                ...newCover,
                stack_count: updatedFiles.length,
              };
            }
            return f;
          });
        } else {
          return prev.map((f) => {
            if (updatedMap.has(f.id)) {
              return { ...f, ...updatedMap.get(f.id)!, stack_count: updatedFiles.length };
            }
            return f;
          });
        }
      });
    },
    [query.collapseStacks, setFiles]
  );

  const handleStackDissolved = useCallback(
    (stackId: number) => {
      invalidateStackCache(stackId);
      setSelectedIds(new Set());
      setLastSelectedId(null);
      setFiles((prev) =>
        prev.map((f) =>
          f.stack_id === stackId
            ? { ...f, stack_id: null, stack_order: 0, is_stack_cover: 0, stack_count: undefined }
            : f
        )
      );
      void fetchFiles(query);
    },
    [fetchFiles, query, setFiles, setSelectedIds, setLastSelectedId]
  );

  const handleStackItemRemoved = useCallback(
    (stackId: number, removedFileId: number, remainingFiles: MediaFileItem[]) => {
      handleStackUpdated(stackId, remainingFiles);
      setFiles((prev) =>
        prev.map((f) =>
          f.id === removedFileId
            ? { ...f, stack_id: null, stack_order: 0, is_stack_cover: 0, stack_count: undefined }
            : f
        )
      );
      void fetchFiles(query);
    },
    [handleStackUpdated, fetchFiles, query, setFiles]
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
