import React, { useState, useRef, useCallback, useEffect } from 'react';

export type DropPosition = 'before' | 'inside' | 'after';

/**
 * TagManagerView 用のドラッグ＆ドロップ状態・座標計算および端オートスクロール / ホイールスクロール制御フック
 */
export function useTagManagerDragScroll() {
  const draggingTagIdRef = useRef<number | null>(null);
  const [draggingTagId, setDraggingTagId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    tagId: number;
    position: DropPosition;
  } | null>(null);
  const [isOverRootZone, setIsOverRootZone] = useState(false);

  const containerRef = useRef<HTMLDivElement>(null);
  const dragScrollRef = useRef<{
    rafId: number | null;
    speed: number;
    isDragging: boolean;
  }>({
    rafId: null,
    speed: 0,
    isDragging: false,
  });

  const stepScroll = useCallback(() => {
    const container = containerRef.current;
    const state = dragScrollRef.current;
    if (!container || !state.isDragging || state.speed === 0) {
      state.rafId = null;
      return;
    }
    container.scrollTop += state.speed;
    state.rafId = requestAnimationFrame(stepScroll);
  }, []);

  const checkAutoScroll = useCallback(
    (clientY: number) => {
      const container = containerRef.current;
      const state = dragScrollRef.current;
      if (!container || !state.isDragging) return;

      const rect = container.getBoundingClientRect();
      const edgeThreshold = 60;
      const maxSpeed = 16;

      let speed = 0;
      if (clientY < rect.top + edgeThreshold) {
        const factor = Math.max(0, 1 - (clientY - rect.top) / edgeThreshold);
        speed = -Math.round(factor * maxSpeed);
      } else if (clientY > rect.bottom - edgeThreshold) {
        const factor = Math.max(0, 1 - (rect.bottom - clientY) / edgeThreshold);
        speed = Math.round(factor * maxSpeed);
      }

      state.speed = speed;
      if (speed !== 0 && state.rafId === null) {
        state.rafId = requestAnimationFrame(stepScroll);
      }
    },
    [stepScroll]
  );

  const stopAutoScroll = useCallback(() => {
    const state = dragScrollRef.current;
    state.speed = 0;
    state.isDragging = false;
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }, []);

  const handleDropOrEnd = useCallback(() => {
    draggingTagIdRef.current = null;
    stopAutoScroll();
  }, [stopAutoScroll]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (dragScrollRef.current.isDragging) {
        const rect = container.getBoundingClientRect();
        if (
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        ) {
          container.scrollTop += e.deltaY;
        }
      }
    };

    const handleWindowDragOver = (e: DragEvent) => {
      if (dragScrollRef.current.isDragging) {
        checkAutoScroll(e.clientY);
      }
    };

    const handleWindowDragEnd = () => {
      handleDropOrEnd();
      setDraggingTagId(null);
      setDropTarget(null);
      setIsOverRootZone(false);
    };

    container.addEventListener('wheel', handleWheel, { passive: true });
    window.addEventListener('wheel', handleWheel, { passive: true });
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('dragend', handleWindowDragEnd);
    window.addEventListener('drop', handleWindowDragEnd);

    return () => {
      container.removeEventListener('wheel', handleWheel);
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragend', handleWindowDragEnd);
      window.removeEventListener('drop', handleWindowDragEnd);
      if (dragScrollRef.current.rafId !== null) {
        cancelAnimationFrame(dragScrollRef.current.rafId);
      }
    };
  }, [checkAutoScroll, handleDropOrEnd]);

  const computeDropPosFromEvent = useCallback((e: React.DragEvent): DropPosition => {
    const rect = e.currentTarget.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;
    const h = rect.height;
    if (offsetY < h * 0.25) return 'before';
    if (offsetY > h * 0.75) return 'after';
    return 'inside';
  }, []);

  const resolveDraggedTagId = useCallback(
    (e: React.DragEvent): number | null => {
      if (draggingTagIdRef.current !== null) {
        return draggingTagIdRef.current;
      }
      if (draggingTagId !== null) {
        return draggingTagId;
      }
      const raw =
        e.dataTransfer.getData('application/x-allusion-tag') ||
        e.dataTransfer.getData('text/plain');
      const parsed = Number(raw);
      return parsed > 0 ? parsed : null;
    },
    [draggingTagId]
  );

  return {
    draggingTagIdRef,
    draggingTagId,
    setDraggingTagId,
    dropTarget,
    setDropTarget,
    isOverRootZone,
    setIsOverRootZone,
    containerRef,
    dragScrollRef,
    checkAutoScroll,
    stopAutoScroll,
    handleDropOrEnd,
    computeDropPosFromEvent,
    resolveDraggedTagId,
  };
}
