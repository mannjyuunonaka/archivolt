import { useRef, useState, useEffect } from 'react';
import type React from 'react';

interface UseGridViewportGesturesOptions {
  parentRef: React.RefObject<HTMLDivElement | null>;
  columns: number;
  onColumnsChange: (cols: number) => void;
  filesLength: number;
  isLoadingFiles: boolean;
  marqueeActiveRef: React.MutableRefObject<boolean>;
  isDraggingMediaRef: React.MutableRefObject<boolean>;
}

export function useGridViewportGestures({
  parentRef,
  columns,
  onColumnsChange,
  filesLength,
  isLoadingFiles,
  marqueeActiveRef,
  isDraggingMediaRef,
}: UseGridViewportGesturesOptions) {
  const [containerWidth, setContainerWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024
  );
  const pinchDistanceRef = useRef<number | null>(null);
  const [pinchColumnHud, setPinchColumnHud] = useState<number | null>(null);
  const pinchHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hasFiles = filesLength > 0;

  useEffect(() => {
    return () => {
      if (pinchHudTimerRef.current) clearTimeout(pinchHudTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const el = parentRef.current;
    const updateWidth = () => {
      if (el && el.clientWidth > 0) {
        setContainerWidth(el.clientWidth);
      } else if (typeof window !== 'undefined') {
        setContainerWidth(window.innerWidth);
      }
    };
    updateWidth();
    const ro = el ? new ResizeObserver(updateWidth) : null;
    if (el && ro) {
      ro.observe(el);
    }
    window.addEventListener('resize', updateWidth);
    window.addEventListener('orientationchange', updateWidth);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', updateWidth);
      window.removeEventListener('orientationchange', updateWidth);
    };
  }, [parentRef, hasFiles]);

  // Smooth & Mild Mouse Wheel Scrolling for PC (Dampen aggressive wheel jump to ~0.55x)
  useEffect(() => {
    const el = parentRef.current;
    if (!el) return;

    const handleWheelScroll = (e: WheelEvent) => {
      if (marqueeActiveRef.current || isDraggingMediaRef.current) return;
      if (e.ctrlKey) return;
      if (e.deltaY === 0) return;

      const isMouseWheelStep = e.deltaMode !== 0 || Math.abs(e.deltaY) >= 30;
      if (isMouseWheelStep) {
        e.preventDefault();
        const factor = 0.55;
        const baseDelta = e.deltaMode === 1 ? e.deltaY * 36 : e.deltaY;
        el.scrollTop += baseDelta * factor;
      }
    };

    el.addEventListener('wheel', handleWheelScroll, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheelScroll);
    };
  }, [parentRef, hasFiles, marqueeActiveRef, isDraggingMediaRef]);

  // iPad 2-finger pinch gesture to zoom columns dynamically (non-passive 2-finger guard preserves 1-finger native inertia scroll)
  useEffect(() => {
    const el = parentRef.current;
    if (!el) return;

    const triggerPinchHud = (nextCols: number) => {
      setPinchColumnHud(nextCols);
      if (pinchHudTimerRef.current) clearTimeout(pinchHudTimerRef.current);
      pinchHudTimerRef.current = setTimeout(() => {
        setPinchColumnHud(null);
      }, 700);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchDistanceRef.current = Math.hypot(dx, dy);
      } else {
        pinchDistanceRef.current = null;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchDistanceRef.current !== null) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const delta = dist - pinchDistanceRef.current;
        if (Math.abs(delta) > 48) {
          if (delta > 0 && columns > 2) {
            const next = columns - 1;
            onColumnsChange(next);
            triggerPinchHud(next);
          } else if (delta < 0 && columns < 10) {
            const next = columns + 1;
            onColumnsChange(next);
            triggerPinchHud(next);
          }
          pinchDistanceRef.current = dist;
        }
      }
    };

    const onTouchEndOrCancel = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchDistanceRef.current = null;
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEndOrCancel, { passive: true });
    el.addEventListener('touchcancel', onTouchEndOrCancel, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEndOrCancel);
      el.removeEventListener('touchcancel', onTouchEndOrCancel);
    };
  }, [parentRef, columns, onColumnsChange, filesLength, isLoadingFiles]);

  return {
    containerWidth,
    pinchColumnHud,
  };
}
