import { useRef, useState, useEffect, useCallback } from 'react';
import type React from 'react';
import type { MediaFileItem } from '../../../types.ts';
import { useI18n } from '../../../i18n/index.ts';
import { computeReorderDropPosition } from './gridUtils.ts';

export interface ReorderDropTarget {
  id: number;
  pos: 'before' | 'after';
}

interface UseGridDragAndReorderOptions {
  parentRef: React.RefObject<HTMLDivElement | null>;
  selectedIdsRef: React.MutableRefObject<Set<number>>;
  marqueeActiveRef: React.MutableRefObject<boolean>;
  isMarqueeVisible: boolean;
  isCustomOrder: boolean;
  clearHoverPreview: () => void;
  onSetSelectedIds: (next: Set<number>, anchorId?: number | null) => void;
  onSetLastSelectedId?: (id: number | null) => void;
  onDragMediaChange?: (fileIds: number[]) => void;
  onReorderMedia?: (
    movedIds: number[],
    targetId: number,
    dropPos: 'before' | 'after'
  ) => Promise<void> | void;
}

export function useGridDragAndReorder({
  parentRef,
  selectedIdsRef,
  marqueeActiveRef,
  isMarqueeVisible,
  isCustomOrder,
  clearHoverPreview,
  onSetSelectedIds,
  onSetLastSelectedId,
  onDragMediaChange,
  onReorderMedia,
}: UseGridDragAndReorderOptions) {
  const { t } = useI18n();
  const [reorderDropTarget, setReorderDropTarget] = useState<ReorderDropTarget | null>(null);
  const reorderDropTargetRef = useRef<ReorderDropTarget | null>(null);
  reorderDropTargetRef.current = reorderDropTarget;

  const isDraggingMediaRef = useRef<boolean>(false);
  const dragBadgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragBadgeElRef = useRef<HTMLDivElement | null>(null);

  const isMarqueeVisibleRef = useRef<boolean>(isMarqueeVisible);
  isMarqueeVisibleRef.current = isMarqueeVisible;

  const isCustomOrderRef = useRef<boolean>(isCustomOrder);
  isCustomOrderRef.current = isCustomOrder;

  useEffect(() => {
    return () => {
      if (dragBadgeTimerRef.current) clearTimeout(dragBadgeTimerRef.current);
      if (dragBadgeElRef.current?.parentNode) {
        dragBadgeElRef.current.parentNode.removeChild(dragBadgeElRef.current);
        dragBadgeElRef.current = null;
      }
    };
  }, []);

  const handleCardDragStart = useCallback(
    (e: React.DragEvent<HTMLElement>, file: MediaFileItem) => {
      clearHoverPreview();
      // 矩形選択中・選択枠表示中はタグDnDを抑制
      if (marqueeActiveRef.current || isMarqueeVisibleRef.current) {
        e.preventDefault();
        return;
      }

      isDraggingMediaRef.current = true;
      const currentSelected = selectedIdsRef.current;
      let draggedIds: number[];
      if (currentSelected.has(file.id) && currentSelected.size > 0) {
        draggedIds = Array.from(currentSelected);
      } else {
        draggedIds = [file.id];
        const next = new Set(currentSelected);
        next.add(file.id);
        onSetSelectedIds(next, file.id);
        onSetLastSelectedId?.(file.id);
      }

      e.dataTransfer.effectAllowed = 'copyMove';
      e.dataTransfer.setData('application/x-allusion-media', JSON.stringify(draggedIds));
      e.dataTransfer.setData('text/plain', t('grid.dragCount', { count: draggedIds.length }));

      // Create custom floating drag preview badge
      const badge = document.createElement('div');
      badge.style.position = 'fixed';
      badge.style.top = '-1000px';
      badge.style.left = '-1000px';
      badge.style.padding = '8px 14px';
      badge.style.borderRadius = '12px';
      badge.style.background = 'linear-gradient(135deg, #2563eb, #7c3aed)';
      badge.style.color = '#ffffff';
      badge.style.fontWeight = '700';
      badge.style.fontSize = '13px';
      badge.style.boxShadow = '0 10px 25px rgba(0,0,0,0.5)';
      badge.style.border = '1px solid rgba(255,255,255,0.25)';
      badge.style.zIndex = '9999';
      badge.innerText = isCustomOrderRef.current
        ? t('grid.dragReorder', { count: draggedIds.length })
        : t('grid.dragMoveToTag', { count: draggedIds.length });
      if (dragBadgeTimerRef.current) {
        clearTimeout(dragBadgeTimerRef.current);
        dragBadgeTimerRef.current = null;
      }
      if (dragBadgeElRef.current?.parentNode) {
        dragBadgeElRef.current.parentNode.removeChild(dragBadgeElRef.current);
        dragBadgeElRef.current = null;
      }
      document.body.appendChild(badge);
      dragBadgeElRef.current = badge;
      e.dataTransfer.setDragImage(badge, 20, 20);
      dragBadgeTimerRef.current = setTimeout(() => {
        if (badge.parentNode) badge.parentNode.removeChild(badge);
        if (dragBadgeElRef.current === badge) dragBadgeElRef.current = null;
        dragBadgeTimerRef.current = null;
      }, 0);

      onDragMediaChange?.(draggedIds);
    },
    [
      clearHoverPreview,
      marqueeActiveRef,
      selectedIdsRef,
      onSetSelectedIds,
      onSetLastSelectedId,
      onDragMediaChange,
      t,
    ]
  );

  const handleCardDragEnd = useCallback(() => {
    isDraggingMediaRef.current = false;
    setReorderDropTarget(null);
    onDragMediaChange?.([]);
  }, [onDragMediaChange]);

  const handleCardDragOver = useCallback((e: React.DragEvent<HTMLElement>, file: MediaFileItem) => {
    if (!isCustomOrderRef.current) return;
    const types = Array.from(e.dataTransfer.types);
    if (!types.includes('application/x-allusion-media')) return;

    e.preventDefault();
    e.stopPropagation();

    const rect = e.currentTarget.getBoundingClientRect();
    const pos = computeReorderDropPosition(e.clientX, rect.left, rect.width);

    setReorderDropTarget((prev) =>
      prev && prev.id === file.id && prev.pos === pos ? prev : { id: file.id, pos }
    );
  }, []);

  const handleCardDragLeave = useCallback((e: React.DragEvent<HTMLElement>, file: MediaFileItem) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    setReorderDropTarget((prev) => (prev?.id === file.id ? null : prev));
  }, []);

  const handleCardDrop = useCallback(
    (e: React.DragEvent<HTMLElement>, file: MediaFileItem) => {
      if (!isCustomOrderRef.current) return;
      const raw = e.dataTransfer.getData('application/x-allusion-media');
      if (!raw) return;

      e.preventDefault();
      e.stopPropagation();
      const currentTarget = reorderDropTargetRef.current;
      setReorderDropTarget(null);
      handleCardDragEnd();

      try {
        const movedIds: number[] = JSON.parse(raw);
        if (Array.isArray(movedIds) && movedIds.length > 0) {
          const rect = e.currentTarget.getBoundingClientRect();
          const pos =
            currentTarget?.id === file.id
              ? currentTarget.pos
              : computeReorderDropPosition(e.clientX, rect.left, rect.width);
          onReorderMedia?.(movedIds, file.id, pos);
        }
      } catch (err) {
        console.warn('[DnD] Drop parse error:', err);
      }
    },
    [handleCardDragEnd, onReorderMedia]
  );

  // Window listeners for wheel scrolling while dragging media items (HTML5 DnD blocks native wheel)
  useEffect(() => {
    const handleMediaDragWheel = (e: WheelEvent) => {
      if (!isDraggingMediaRef.current) return;
      const container = parentRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        container.scrollTop += e.deltaY;
      }
    };

    const handleMediaDragCleanup = () => {
      isDraggingMediaRef.current = false;
    };

    window.addEventListener('wheel', handleMediaDragWheel, { passive: true });
    window.addEventListener('dragend', handleMediaDragCleanup);
    window.addEventListener('drop', handleMediaDragCleanup);

    return () => {
      window.removeEventListener('wheel', handleMediaDragWheel);
      window.removeEventListener('dragend', handleMediaDragCleanup);
      window.removeEventListener('drop', handleMediaDragCleanup);
    };
  }, [parentRef]);

  return {
    reorderDropTarget,
    isDraggingMediaRef,
    handleCardDragStart,
    handleCardDragEnd,
    handleCardDragOver,
    handleCardDragLeave,
    handleCardDrop,
  };
}
