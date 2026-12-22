import { useRef, useState, useCallback, useEffect, useMemo } from 'react';
import type { MediaFileItem } from '../types.ts';
import {
  getStackCache,
  setStackCache,
  invalidateStackCache,
  saveStackReorderDebounced,
} from '../utils/stackCache.ts';
import { prefetchStackFiles } from '../utils/lightboxMedia.ts';
import { shouldKeepStackExpandedOnNavigate } from './useLightboxGestures.ts';

interface UseLightboxStackOptions {
  file: MediaFileItem | null;
  prevFile: MediaFileItem | null;
  nextFile: MediaFileItem | null;
  onNavigate: (nextFile: MediaFileItem) => void;
  onNavigateWithClear: (targetFile: MediaFileItem) => void;
  onStackUpdated?: (stackId: number, updatedFiles: MediaFileItem[]) => void;
  onStackDissolved?: (stackId: number) => void;
  onStackItemRemoved?: (
    stackId: number,
    removedFileId: number,
    remainingFiles: MediaFileItem[]
  ) => void;
  onShowToast?: (message: string) => void;
}

/**
 * MediaLightbox 用のスタック取得・キャッシュ・並替・代表カバー設定・除外・展開制御フック
 */
export function useLightboxStack({
  file,
  prevFile,
  nextFile,
  onNavigate,
  onNavigateWithClear,
  onStackUpdated,
  onStackDissolved,
  onStackItemRemoved,
  onShowToast,
}: UseLightboxStackOptions) {
  const [stackSiblings, setStackSiblings] = useState<MediaFileItem[]>([]);
  const stackSiblingsRef = useRef<MediaFileItem[]>([]);
  useEffect(() => {
    stackSiblingsRef.current = stackSiblings;
  }, [stackSiblings]);

  const [isStackExpanded, setIsStackExpanded] = useState<boolean>(false);
  const isStackExpandedRef = useRef<boolean>(false);
  isStackExpandedRef.current = isStackExpanded;
  const [isVerticalScrollMode, setIsVerticalScrollMode] = useState<boolean>(false);
  const verticalScrollContainerRef = useRef<HTMLDivElement>(null);
  const [isStackSidebarOpen, setIsStackSidebarOpen] = useState(true);

  useEffect(() => {
    if (!file?.stack_id) {
      setIsStackExpanded(false);
      setStackSiblings([]);
      stackSiblingsRef.current = [];
      return;
    }

    const currentStackId = file.stack_id;
    const keepExpanded = shouldKeepStackExpandedOnNavigate(isStackExpandedRef.current, file);
    const cached = getStackCache(currentStackId);
    if (cached) {
      stackSiblingsRef.current = cached;
      setStackSiblings(cached);
      setIsStackExpanded(keepExpanded && cached.length > 1);
      return;
    }

    stackSiblingsRef.current = [];
    setStackSiblings([]);
    setIsStackExpanded(keepExpanded);

    const abortController = new AbortController();
    fetch(`/api/stacks/${currentStackId}/files`, { signal: abortController.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.files)) {
          setStackCache(currentStackId, data.files);
          stackSiblingsRef.current = data.files;
          setStackSiblings(data.files);
          if (data.files.length <= 1) {
            setIsStackExpanded(false);
          }
        }
      })
      .catch(() => {});

    return () => {
      abortController.abort();
    };
  }, [file?.stack_id]);

  const hasInitialScrolledRef = useRef(false);
  useEffect(() => {
    hasInitialScrolledRef.current = false;
  }, [file?.stack_id, isStackExpanded]);

  useEffect(() => {
    if (isStackExpanded && isVerticalScrollMode && file?.id && stackSiblings.length > 0) {
      if (!hasInitialScrolledRef.current) {
        hasInitialScrolledRef.current = true;
        const el = document.getElementById(`stack-item-${file.id}`);
        if (el) {
          el.scrollIntoView({ behavior: 'auto', block: 'start' });
        }
      }
    }
  }, [file?.id, isStackExpanded, isVerticalScrollMode, stackSiblings]);

  const handleVerticalScroll = useCallback(() => {
    const container = verticalScrollContainerRef.current;
    if (!container || stackSiblings.length === 0) return;
    const containerHeight = container.clientHeight;
    if (containerHeight <= 0) return;
    const scrollTop = container.scrollTop;
    const targetIdx = Math.round(scrollTop / containerHeight);
    if (targetIdx >= 0 && targetIdx < stackSiblings.length) {
      const activeSibling = stackSiblings[targetIdx];
      if (activeSibling && activeSibling.id !== file?.id) {
        onNavigate(activeSibling);
      }
    }
  }, [stackSiblings, file?.id, onNavigate]);

  const handleMoveStackItem = useCallback(
    (
      fileId: number,
      direction: 'up' | 'down',
      sidebarContainer: HTMLDivElement | null = null
    ) => {
      if (!file?.stack_id) return;
      const currentList = [...stackSiblingsRef.current];
      const fromIdx = currentList.findIndex((f) => f.id === fileId);
      if (fromIdx === -1) return;
      const toIdx = direction === 'up' ? fromIdx - 1 : fromIdx + 1;
      if (toIdx < 0 || toIdx >= currentList.length) return;

      const [moved] = currentList.splice(fromIdx, 1);
      currentList.splice(toIdx, 0, moved);

      stackSiblingsRef.current = currentList;
      setStackCache(file.stack_id, currentList);
      setStackSiblings(currentList);

      requestAnimationFrame(() => {
        const container =
          sidebarContainer ??
          (document.querySelector('.stack-sidebar-scroll') as HTMLDivElement | null);
        const targetEl = document.getElementById(`sidebar-stack-item-${moved.id}`);
        if (!container || !targetEl) return;

        const cRect = container.getBoundingClientRect();
        const tRect = targetEl.getBoundingClientRect();
        const itemHeight = tRect.height || 100;

        if (direction === 'up') {
          if (tRect.top < cRect.top + itemHeight) {
            if (toIdx > 0) {
              const prevSibling = currentList[toIdx - 1];
              const prevEl = prevSibling
                ? document.getElementById(`sidebar-stack-item-${prevSibling.id}`)
                : null;
              if (prevEl) {
                prevEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
              } else {
                targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }
            } else {
              container.scrollTo({ top: 0, behavior: 'smooth' });
            }
          }
        } else {
          if (tRect.bottom > cRect.bottom - itemHeight) {
            if (toIdx < currentList.length - 1) {
              const nextSibling = currentList[toIdx + 1];
              const nextEl = nextSibling
                ? document.getElementById(`sidebar-stack-item-${nextSibling.id}`)
                : null;
              if (nextEl) {
                nextEl.scrollIntoView({ behavior: 'smooth', block: 'end' });
              } else {
                targetEl.scrollIntoView({ behavior: 'smooth', block: 'end' });
              }
            } else {
              container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
            }
          }
        }
      });

      saveStackReorderDebounced(
        file.stack_id,
        currentList.map((f) => f.id),
        (savedFiles) => {
          onStackUpdated?.(file.stack_id!, savedFiles);
        }
      );
      onShowToast?.(`⇄ #${fromIdx + 1} と #${toIdx + 1} の順番を入れ替えました`);
    },
    [file?.stack_id, onStackUpdated, onShowToast]
  );

  const handleMoveStackOrderById = useCallback(
    (fromId: number, toId: number) => {
      if (!file?.stack_id || fromId === toId) return;
      const currentList = [...stackSiblingsRef.current];
      const fromIdx = currentList.findIndex((f) => f.id === fromId);
      const toIdx = currentList.findIndex((f) => f.id === toId);
      if (fromIdx === -1 || toIdx === -1) return;

      const [moved] = currentList.splice(fromIdx, 1);
      currentList.splice(toIdx, 0, moved);

      stackSiblingsRef.current = currentList;
      setStackCache(file.stack_id, currentList);
      setStackSiblings(currentList);

      saveStackReorderDebounced(
        file.stack_id,
        currentList.map((f) => f.id),
        (savedFiles) => {
          onStackUpdated?.(file.stack_id!, savedFiles);
        }
      );
      onShowToast?.(`⇄ #${fromIdx + 1} と #${toIdx + 1} の順番を入れ替えました`);
    },
    [file?.stack_id, onStackUpdated, onShowToast]
  );

  const handleReverseStackOrderInLightbox = useCallback(() => {
    if (!file?.stack_id || stackSiblingsRef.current.length <= 1) return;
    const newItems = [...stackSiblingsRef.current].reverse();
    stackSiblingsRef.current = newItems;
    setStackCache(file.stack_id, newItems);
    setStackSiblings(newItems);

    saveStackReorderDebounced(
      file.stack_id,
      newItems.map((f) => f.id),
      (savedFiles) => {
        onStackUpdated?.(file.stack_id!, savedFiles);
      }
    );
    onShowToast?.('⇅ スタックの並び順を反転しました');
  }, [file?.stack_id, onStackUpdated, onShowToast]);

  const handleSetCoverInLightbox = useCallback(
    async (fileId: number) => {
      if (!file?.stack_id) return;
      const newItems = stackSiblingsRef.current.map((f) => ({
        ...f,
        is_stack_cover: f.id === fileId ? 1 : 0,
      }));
      stackSiblingsRef.current = newItems;
      setStackCache(file.stack_id, newItems);
      setStackSiblings(newItems);

      try {
        const res = await fetch(`/api/stacks/${file.stack_id}/cover`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ coverFileId: fileId }),
        });
        if (!res.ok) throw new Error('代表カバーの設定に失敗しました');
        onShowToast?.('👑 代表カバー画像を設定しました');
        onStackUpdated?.(file.stack_id, newItems);
      } catch (err) {
        console.error('[Lightbox] set cover error:', err);
        onShowToast?.('代表カバーの設定に失敗しました');
      }
    },
    [file?.stack_id, onStackUpdated, onShowToast]
  );

  const handleRemoveFromStackInLightbox = useCallback(
    async (fileIdToRemove: number) => {
      if (!file?.stack_id) return;
      const stackId = file.stack_id;
      const siblings = stackSiblingsRef.current;
      const isTargetActive = file.id === fileIdToRemove;

      if (siblings.length <= 2) {
        if (
          !confirm(
            'この画像をスタックから外すと残り1枚になるため、スタックは自動解散されます。よろしいですか？'
          )
        ) {
          return;
        }
      } else {
        if (!confirm('この画像をスタックから外して、単独のメディアに戻しますか？')) {
          return;
        }
      }

      try {
        const res = await fetch(`/api/stacks/${stackId}/files/${fileIdToRemove}`, {
          method: 'DELETE',
        });
        if (!res.ok) throw new Error('スタックからの除外に失敗しました');
        const data = await res.json();
        const remaining: MediaFileItem[] = data.files || [];

        if (remaining.length <= 1) {
          invalidateStackCache(stackId);
          setStackSiblings([]);
          stackSiblingsRef.current = [];
          onStackDissolved?.(stackId);

          const updatedActive = {
            ...file,
            stack_id: null,
            stack_order: 0,
            is_stack_cover: 0,
            stack_count: undefined,
          };
          onNavigate(updatedActive);
          onShowToast?.('⧉ 残り1枚になったため、スタックを解散しました');
        } else {
          setStackCache(stackId, remaining);
          setStackSiblings(remaining);
          stackSiblingsRef.current = remaining;
          if (onStackItemRemoved) {
            onStackItemRemoved(stackId, fileIdToRemove, remaining);
          } else {
            onStackUpdated?.(stackId, remaining);
          }

          if (isTargetActive) {
            const nextActive = remaining.find((f) => Boolean(f.is_stack_cover)) || remaining[0];
            onNavigate(nextActive);
          }
          onShowToast?.('⧉ 画像をスタックから外しました');
        }
      } catch (err) {
        console.error('[Lightbox] removeFromStack error:', err);
        onShowToast?.('⚠️ スタックからの除外に失敗しました');
      }
    },
    [file, onNavigate, onStackUpdated, onStackDissolved, onStackItemRemoved, onShowToast]
  );

  const handleSelectStackSibling = useCallback(
    (sibling: MediaFileItem) => {
      setIsStackExpanded(true);
      if (isVerticalScrollMode) {
        const el = document.getElementById(`stack-item-${sibling.id}`);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        if (sibling.id !== file?.id) {
          onNavigate(sibling);
        }
      } else {
        onNavigateWithClear(sibling);
      }
    },
    [isVerticalScrollMode, file?.id, onNavigate, onNavigateWithClear]
  );

  useEffect(() => {
    if (nextFile?.stack_id) prefetchStackFiles(nextFile.stack_id);
    if (prevFile?.stack_id) prefetchStackFiles(prevFile.stack_id);
  }, [nextFile?.stack_id, prevFile?.stack_id]);

  const stackCurrentIndex = useMemo(() => {
    if (!file || stackSiblings.length === 0) return -1;
    return stackSiblings.findIndex((s) => s.id === file.id);
  }, [file, stackSiblings]);

  const effectiveNextFile = useMemo(() => {
    if (stackSiblings.length > 1 && stackCurrentIndex >= 0) {
      if (stackCurrentIndex < stackSiblings.length - 1) {
        return stackSiblings[stackCurrentIndex + 1];
      }
    }
    return nextFile;
  }, [stackSiblings, stackCurrentIndex, nextFile]);

  const effectivePrevFile = useMemo(() => {
    if (stackSiblings.length > 1 && stackCurrentIndex >= 0) {
      if (stackCurrentIndex > 0) {
        return stackSiblings[stackCurrentIndex - 1];
      }
    }
    return prevFile;
  }, [stackSiblings, stackCurrentIndex, prevFile]);

  const targetNext = isStackExpanded ? effectiveNextFile : nextFile;
  const targetPrev = isStackExpanded ? effectivePrevFile : prevFile;

  return {
    stackSiblings,
    stackSiblingsRef,
    isStackExpanded,
    setIsStackExpanded,
    isVerticalScrollMode,
    setIsVerticalScrollMode,
    verticalScrollContainerRef,
    isStackSidebarOpen,
    setIsStackSidebarOpen,
    stackCurrentIndex,
    effectiveNextFile,
    effectivePrevFile,
    targetNext,
    targetPrev,
    handleVerticalScroll,
    handleMoveStackItem,
    handleMoveStackOrderById,
    handleReverseStackOrderInLightbox,
    handleSetCoverInLightbox,
    handleRemoveFromStackInLightbox,
    handleSelectStackSibling,
  };
}
