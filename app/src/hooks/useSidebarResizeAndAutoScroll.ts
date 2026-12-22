import React, { useState, useRef, useEffect, useCallback } from 'react';

interface UseSidebarResizeAndAutoScrollOptions {
  draggingFileIdsLength: number;
  draggingTagIdRef: React.MutableRefObject<number | null>;
}

const DEFAULT_SIDEBAR_WIDTH = 288;
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 600;

/**
 * サイドバーの幅ドラッグリサイズ（localStorage 永続化）およびドラッグ中の端オートスクロール / ホイールクランプを制御するフック
 */
export function useSidebarResizeAndAutoScroll({
  draggingFileIdsLength,
  draggingTagIdRef,
}: UseSidebarResizeAndAutoScrollOptions) {
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = window.localStorage.getItem('allusion_sidebar_width');
      if (saved) {
        const parsed = Number(saved);
        if (!Number.isNaN(parsed)) {
          return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, parsed));
        }
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_SIDEBAR_WIDTH;
  });
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);

  const handleStartResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizingSidebar(true);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const nextWidth = Math.min(
        MAX_SIDEBAR_WIDTH,
        Math.max(MIN_SIDEBAR_WIDTH, Math.round(moveEvent.clientX))
      );
      setSidebarWidth(nextWidth);
      try {
        window.localStorage.setItem('allusion_sidebar_width', String(nextWidth));
      } catch {
        // ignore
      }
    };

    const handlePointerUp = () => {
      setIsResizingSidebar(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
  }, []);

  const handleDoubleClickResize = useCallback(() => {
    const nextWidth =
      Math.abs(sidebarWidth - DEFAULT_SIDEBAR_WIDTH) < 10 ? 400 : DEFAULT_SIDEBAR_WIDTH;
    setSidebarWidth(nextWidth);
    try {
      window.localStorage.setItem('allusion_sidebar_width', String(nextWidth));
    } catch {
      // ignore
    }
  }, [sidebarWidth]);

  useEffect(() => {
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, []);

  // Edge auto-scrolling & wheel scrolling while dragging in Sidebar
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const dragScrollRef = useRef<{
    rafId: number | null;
    speed: number;
    isDragging: boolean;
  }>({
    rafId: null,
    speed: 0,
    isDragging: false,
  });

  const stepSidebarScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    const state = dragScrollRef.current;

    if (container && state.speed !== 0) {
      container.scrollTop += state.speed;
      state.rafId = requestAnimationFrame(stepSidebarScroll);
    } else {
      state.rafId = null;
    }
  }, []);

  const startSidebarAutoScroll = useCallback(
    (speed: number) => {
      dragScrollRef.current.speed = speed;
      if (dragScrollRef.current.rafId === null) {
        dragScrollRef.current.rafId = requestAnimationFrame(stepSidebarScroll);
      }
    },
    [stepSidebarScroll]
  );

  const stopSidebarAutoScroll = useCallback(() => {
    dragScrollRef.current.speed = 0;
    if (dragScrollRef.current.rafId !== null) {
      cancelAnimationFrame(dragScrollRef.current.rafId);
      dragScrollRef.current.rafId = null;
    }
  }, []);

  const handleSidebarDropOrEnd = useCallback(() => {
    dragScrollRef.current.isDragging = false;
    draggingTagIdRef.current = null;
    stopSidebarAutoScroll();
  }, [draggingTagIdRef, stopSidebarAutoScroll]);

  const checkSidebarAutoScroll = useCallback(
    (mouseY: number) => {
      const container = scrollContainerRef.current;
      if (!container) return;
      const isDragging =
        dragScrollRef.current.isDragging ||
        draggingTagIdRef.current !== null ||
        draggingFileIdsLength > 0;
      if (!isDragging) return;

      const rect = container.getBoundingClientRect();
      const threshold = 50;
      const maxSpeed = 15;

      if (mouseY <= rect.top + threshold && mouseY >= rect.top - 60) {
        const dist = Math.max(0, mouseY - rect.top);
        const intensity = (threshold - dist) / threshold;
        startSidebarAutoScroll(-Math.max(2, intensity * maxSpeed));
      } else if (mouseY >= rect.bottom - threshold && mouseY <= rect.bottom + 60) {
        const dist = Math.max(0, rect.bottom - mouseY);
        const intensity = (threshold - dist) / threshold;
        startSidebarAutoScroll(Math.max(2, intensity * maxSpeed));
      } else {
        stopSidebarAutoScroll();
      }
    },
    [draggingFileIdsLength, draggingTagIdRef, startSidebarAutoScroll, stopSidebarAutoScroll]
  );

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      // 1. ドラッグ＆ドロップ中のオートスクロール処理（既存ロジックを優先）
      const isDragging =
        dragScrollRef.current.isDragging ||
        draggingTagIdRef.current !== null ||
        draggingFileIdsLength > 0;
      if (isDragging) {
        container.scrollTop += e.deltaY;
        return;
      }

      // 2. 通常の閲覧スクロール時：過剰な吹き飛びを防止して 1行〜数行分にクランプ
      e.preventDefault();

      if (e.deltaY === 0) return;
      const direction = Math.sign(e.deltaY);
      const absDelta = Math.abs(e.deltaY);
      const scrollAmount =
        absDelta > 100
          ? direction * Math.min(absDelta * 0.4, 90)
          : direction * Math.max(absDelta, 30);

      container.scrollBy({
        top: scrollAmount,
        behavior: 'auto',
      });
    };

    const handleWindowWheel = (e: WheelEvent) => {
      const isDragging =
        dragScrollRef.current.isDragging ||
        draggingTagIdRef.current !== null ||
        draggingFileIdsLength > 0;
      if (!isDragging) return;
      if (container.contains(e.target as Node)) return;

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

    const handleWindowDragOver = (e: DragEvent) => {
      const isDragging =
        dragScrollRef.current.isDragging ||
        draggingTagIdRef.current !== null ||
        draggingFileIdsLength > 0;
      if (isDragging) {
        checkSidebarAutoScroll(e.clientY);
      }
    };

    const handleWindowDragEnd = () => {
      handleSidebarDropOrEnd();
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('wheel', handleWindowWheel, { passive: true });
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('dragend', handleWindowDragEnd);
    window.addEventListener('drop', handleWindowDragEnd);

    return () => {
      container.removeEventListener('wheel', handleWheel);
      window.removeEventListener('wheel', handleWindowWheel);
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragend', handleWindowDragEnd);
      window.removeEventListener('drop', handleWindowDragEnd);
      if (dragScrollRef.current.rafId !== null) {
        cancelAnimationFrame(dragScrollRef.current.rafId);
      }
    };
  }, [checkSidebarAutoScroll, draggingFileIdsLength, draggingTagIdRef, handleSidebarDropOrEnd]);

  return {
    sidebarWidth,
    isResizingSidebar,
    handleStartResize,
    handleDoubleClickResize,
    scrollContainerRef,
    dragScrollRef,
    checkSidebarAutoScroll,
    stopSidebarAutoScroll,
    handleSidebarDropOrEnd,
  };
}
