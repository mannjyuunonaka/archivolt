import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { MediaFileItem } from '../types.ts';

interface UseGridSelectionAndShortcutsOptions {
  selectedIds: Set<number>;
  setSelectedIds: React.Dispatch<React.SetStateAction<Set<number>>>;
  lastSelectedId: number | null;
  setLastSelectedId: React.Dispatch<React.SetStateAction<number | null>>;
  setSelectionMode: React.Dispatch<React.SetStateAction<boolean>>;
  displayFiles: MediaFileItem[];
  cleanupUnselectedDanglingFiles: (deselectedIds: number[]) => void;
  handleToggleFavorite: (fileId: number, isFavorite?: boolean) => Promise<void>;
  previewFile: MediaFileItem | null;
  isUploadOpen: boolean;
  isSaveSmartOpen: boolean;
  isFolderModalOpen: boolean;
  isMergeModalOpen: boolean;
  isBookMetaModalOpen: boolean;
}

/**
 * 複数選択（Shift範囲選択・全選択・解除キャッシュ）および Escape/F グローバルショートカット制御フック
 */
export function useGridSelectionAndShortcuts({
  selectedIds,
  setSelectedIds,
  lastSelectedId,
  setLastSelectedId,
  setSelectionMode,
  displayFiles,
  cleanupUnselectedDanglingFiles,
  handleToggleFavorite,
  previewFile,
  isUploadOpen,
  isSaveSmartOpen,
  isFolderModalOpen,
  isMergeModalOpen,
  isBookMetaModalOpen,
}: UseGridSelectionAndShortcutsOptions) {
  const [selectedFilesCache, setSelectedFilesCache] = useState<Map<number, MediaFileItem>>(
    new Map()
  );

  useEffect(() => {
    if (selectedIds.size === 0) {
      setSelectedFilesCache(new Map());
      return;
    }
    setSelectedFilesCache((prev) => {
      const next = new Map(prev);
      for (const f of displayFiles) {
        if (selectedIds.has(f.id)) {
          next.set(f.id, f);
        }
      }
      for (const id of next.keys()) {
        if (!selectedIds.has(id)) {
          next.delete(id);
        }
      }
      return next;
    });
  }, [selectedIds, displayFiles]);

  const displayFilesRef = useRef<MediaFileItem[]>(displayFiles);
  displayFilesRef.current = displayFiles;
  const selectedIdsRef = useRef<Set<number>>(selectedIds);
  selectedIdsRef.current = selectedIds;
  const lastSelectedIdRef = useRef<number | null>(lastSelectedId);
  lastSelectedIdRef.current = lastSelectedId;

  const handleToggleSelectFile = useCallback(
    (id: number, shiftKey?: boolean) => {
      setSelectedIds((prev) => {
        const currentAnchor = lastSelectedIdRef.current;
        const currentDisplayFiles = displayFilesRef.current;
        if (shiftKey) {
          if (currentAnchor === null || prev.size === 0) {
            setLastSelectedId(id);
            return new Set([id]);
          }
          const idx1 = currentDisplayFiles.findIndex((f) => f.id === currentAnchor);
          const idx2 = currentDisplayFiles.findIndex((f) => f.id === id);
          if (idx1 === -1 || idx2 === -1) {
            setLastSelectedId(id);
            return new Set([id]);
          }
          const next = new Set(prev);
          const step = idx1 <= idx2 ? 1 : -1;
          for (let i = idx1; ; i += step) {
            next.add(currentDisplayFiles[i].id);
            if (i === idx2) break;
          }
          return next;
        }

        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
          cleanupUnselectedDanglingFiles([id]);
          if (currentAnchor === id) {
            const remaining = Array.from(next);
            setLastSelectedId(remaining.length > 0 ? remaining[remaining.length - 1] : null);
          }
        } else {
          next.add(id);
          setLastSelectedId(id);
        }
        return next;
      });
    },
    [cleanupUnselectedDanglingFiles, setLastSelectedId, setSelectedIds]
  );

  const visibleSelectedCount = useMemo(() => {
    let count = 0;
    for (const f of displayFiles) {
      if (selectedIds.has(f.id)) count++;
    }
    return count;
  }, [displayFiles, selectedIds]);

  const isAllSelected = displayFiles.length > 0 && visibleSelectedCount === displayFiles.length;

  const handleSelectAll = useCallback(() => {
    const currentDisplayFiles = displayFilesRef.current;
    if (currentDisplayFiles.length === 0) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const f of currentDisplayFiles) {
        next.add(f.id);
      }
      return next;
    });
    setSelectionMode(true);
  }, [setSelectedIds, setSelectionMode]);

  const handleClearSelection = useCallback(() => {
    const prevIds = Array.from(selectedIdsRef.current);
    setSelectedIds(new Set());
    setLastSelectedId(null);
    setSelectionMode(false);
    if (prevIds.length > 0) {
      cleanupUnselectedDanglingFiles(prevIds);
    }
  }, [cleanupUnselectedDanglingFiles, setLastSelectedId, setSelectedIds, setSelectionMode]);

  const handleSetSelectedIds = useCallback(
    (next: Set<number>, anchorId?: number | null) => {
      const deselected: number[] = [];
      for (const id of selectedIdsRef.current) {
        if (!next.has(id)) {
          deselected.push(id);
        }
      }
      setSelectedIds(next);
      if (next.size === 0) {
        setLastSelectedId(null);
      } else if (anchorId !== undefined) {
        setLastSelectedId(anchorId);
      } else if (next.size === 1) {
        setLastSelectedId(Array.from(next)[0]);
      }
      if (deselected.length > 0) {
        cleanupUnselectedDanglingFiles(deselected);
      }
    },
    [cleanupUnselectedDanglingFiles, setLastSelectedId, setSelectedIds]
  );

  const handleToggleSelectAll = useCallback(() => {
    if (isAllSelected) {
      handleClearSelection();
    } else {
      handleSelectAll();
    }
  }, [isAllSelected, handleClearSelection, handleSelectAll]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      const isInput =
        activeEl instanceof HTMLInputElement ||
        activeEl instanceof HTMLTextAreaElement ||
        (activeEl instanceof HTMLElement && activeEl.isContentEditable);
      if (isInput) return;

      if (e.key === 'Escape') {
        if (
          selectedIds.size > 0 &&
          !previewFile &&
          !isUploadOpen &&
          !isSaveSmartOpen &&
          !isFolderModalOpen &&
          !isMergeModalOpen &&
          !isBookMetaModalOpen
        ) {
          handleClearSelection();
        }
      } else if (e.key === 'f' || e.key === 'F') {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (
          !isUploadOpen &&
          !isSaveSmartOpen &&
          !isFolderModalOpen &&
          !isMergeModalOpen &&
          !isBookMetaModalOpen
        ) {
          if (previewFile) {
            void handleToggleFavorite(previewFile.id);
          } else if (selectedIds.size > 0) {
            const firstId = selectedIds.values().next().value;
            if (firstId !== undefined) {
              void handleToggleFavorite(firstId);
            }
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    selectedIds,
    previewFile,
    isUploadOpen,
    isSaveSmartOpen,
    isFolderModalOpen,
    isMergeModalOpen,
    isBookMetaModalOpen,
    handleClearSelection,
    handleToggleFavorite,
  ]);

  return {
    selectedFilesCache,
    isAllSelected,
    handleToggleSelectFile,
    handleSelectAll,
    handleClearSelection,
    handleSetSelectedIds,
    handleToggleSelectAll,
  };
}
