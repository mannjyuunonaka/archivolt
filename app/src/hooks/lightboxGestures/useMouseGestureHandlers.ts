import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';
import type { MediaFileItem } from '../../types.ts';
import type { ViewerPreferences } from '../useViewerPreferences.ts';
import {
  computeCarouselRubberBandOffset,
  isInteractiveGestureTarget,
  resolveLightboxSwipePlan,
  resolveNextDoubleClickSuppression,
} from './gestureMath.ts';
import {
  ZOOM_ACTIVE_THRESHOLD,
  type MouseDragState,
  type SwipeAxis,
  type TouchTrackingState,
  type ZoomPosition,
} from './types.ts';

export interface UseMouseGestureHandlersOptions {
  prefs: ViewerPreferences;
  isImageZoomable: boolean;
  isStackExpanded: boolean;
  isVerticalScrollMode: boolean;
  prevFile: MediaFileItem | null;
  nextFile: MediaFileItem | null;
  targetPrev: MediaFileItem | null;
  targetNext: MediaFileItem | null;
  carouselTrackRef: React.RefObject<HTMLDivElement | null>;
  liveScaleRef: React.MutableRefObject<number>;
  livePosRef: React.MutableRefObject<ZoomPosition>;
  touchRef: React.RefObject<TouchTrackingState>;
  lastTouchEndTimeRef: React.RefObject<number>;
  activeSwipeAxisRef: React.MutableRefObject<SwipeAxis>;
  currentSwipeOffsetRef: React.MutableRefObject<number>;
  isSwipeNavigatingRef: React.RefObject<boolean>;
  setPosition: React.Dispatch<React.SetStateAction<ZoomPosition>>;
  setIsZoomPanning: React.Dispatch<React.SetStateAction<boolean>>;
  clampZoomPosition: (x: number, y: number, targetScale: number) => ZoomPosition;
  applyZoomDomStyle: (withTransition: boolean) => void;
  scheduleZoomTransform: () => void;
  scheduleCarouselTransform: () => void;
  cancelPendingRafs: () => void;
  finishCarouselSwipe: (durationMs: number) => void;
  toggleDoubleTapZoom: (clientX: number, clientY: number) => void;
  handleTogglePlay: () => void;
}

export function useMouseGestureHandlers({
  prefs,
  isImageZoomable,
  isStackExpanded,
  isVerticalScrollMode,
  prevFile,
  nextFile,
  targetPrev,
  targetNext,
  carouselTrackRef,
  liveScaleRef,
  livePosRef,
  touchRef,
  lastTouchEndTimeRef,
  activeSwipeAxisRef,
  currentSwipeOffsetRef,
  isSwipeNavigatingRef,
  setPosition,
  setIsZoomPanning,
  clampZoomPosition,
  applyZoomDomStyle,
  scheduleZoomTransform,
  scheduleCarouselTransform,
  cancelPendingRafs,
  finishCarouselSwipe,
  toggleDoubleTapZoom,
  handleTogglePlay,
}: UseMouseGestureHandlersOptions) {
  const mouseDragRef = useRef<MouseDragState>({
    isDown: false,
    mode: 'carousel',
    startX: 0,
    startY: 0,
    startTime: 0,
    initialPos: { x: 0, y: 0 },
    hasMoved: false,
    lockedAxis: null,
  });

  const prevClickWasDragRef = useRef<boolean>(false);
  const lastDragEndTimeRef = useRef<number>(0);
  const suppressNextDblClickRef = useRef<boolean>(false);
  const windowMouseCleanupRef = useRef<(() => void) | null>(null);
  const processMouseMoveRef = useRef<(e: MouseEvent) => void>(() => {});
  const finishMouseDragRef = useRef<() => void>(() => {});

  const detachWindowMouseListeners = useCallback(() => {
    if (windowMouseCleanupRef.current) {
      windowMouseCleanupRef.current();
      windowMouseCleanupRef.current = null;
    }
  }, []);

  const attachWindowMouseListeners = useCallback(() => {
    detachWindowMouseListeners();
    const handleMove = (ev: MouseEvent) => processMouseMoveRef.current(ev);
    const handleEnd = () => finishMouseDragRef.current();
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleEnd);
    window.addEventListener('blur', handleEnd);
    windowMouseCleanupRef.current = () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleEnd);
      window.removeEventListener('blur', handleEnd);
    };
  }, [detachWindowMouseListeners]);

  const cancelMouseDrag = useCallback(() => {
    detachWindowMouseListeners();
    mouseDragRef.current.isDown = false;
    mouseDragRef.current.hasMoved = false;
  }, [detachWindowMouseListeners]);

  const resetMouseForFileChange = useCallback(() => {
    cancelMouseDrag();
    prevClickWasDragRef.current = false;
    suppressNextDblClickRef.current = false;
  }, [cancelMouseDrag]);

  useEffect(() => {
    return () => {
      detachWindowMouseListeners();
    };
  }, [detachWindowMouseListeners]);

  const processMouseMove = useCallback(
    (e: MouseEvent) => {
      if (!mouseDragRef.current.isDown) return;
      const deltaX = e.clientX - mouseDragRef.current.startX;
      const deltaY = e.clientY - mouseDragRef.current.startY;

      if (mouseDragRef.current.mode === 'pan') {
        if (!mouseDragRef.current.hasMoved && Math.hypot(deltaX, deltaY) <= 3) {
          return;
        }
        if (!mouseDragRef.current.hasMoved) {
          mouseDragRef.current.hasMoved = true;
          setIsZoomPanning(true);
        }
        livePosRef.current = clampZoomPosition(
          mouseDragRef.current.initialPos.x + deltaX,
          mouseDragRef.current.initialPos.y + deltaY,
          liveScaleRef.current
        );
        scheduleZoomTransform();
        return;
      }

      if (!mouseDragRef.current.hasMoved && Math.hypot(deltaX, deltaY) > 6) {
        mouseDragRef.current.hasMoved = true;
        if (!mouseDragRef.current.lockedAxis) {
          mouseDragRef.current.lockedAxis = Math.abs(deltaX) > Math.abs(deltaY) ? 'x' : 'y';
        }
        activeSwipeAxisRef.current = mouseDragRef.current.lockedAxis;
      }
      if (!mouseDragRef.current.hasMoved) return;

      const axisPlan = resolveLightboxSwipePlan({
        axis: activeSwipeAxisRef.current,
        swipeAxis: prefs.swipeAxis,
        isStackExpanded,
        isVerticalScrollMode,
        prevFile,
        nextFile,
        targetPrev,
        targetNext,
      });
      const rawOffset = activeSwipeAxisRef.current === 'x' ? deltaX : deltaY;
      currentSwipeOffsetRef.current = computeCarouselRubberBandOffset(
        rawOffset,
        Boolean(axisPlan.prev),
        Boolean(axisPlan.next)
      );
      scheduleCarouselTransform();
    },
    [
      activeSwipeAxisRef,
      clampZoomPosition,
      currentSwipeOffsetRef,
      isStackExpanded,
      isVerticalScrollMode,
      livePosRef,
      liveScaleRef,
      nextFile,
      prefs.swipeAxis,
      prevFile,
      scheduleCarouselTransform,
      scheduleZoomTransform,
      setIsZoomPanning,
      targetNext,
      targetPrev,
    ]
  );

  const finishMouseDrag = useCallback(() => {
    detachWindowMouseListeners();
    if (!mouseDragRef.current.isDown) return;
    mouseDragRef.current.isDown = false;
    const now = Date.now();
    const { mode, hasMoved: wasDrag, startTime } = mouseDragRef.current;
    mouseDragRef.current.hasMoved = false;

    const { suppressDoubleClick, nextPrevClickWasDrag } = resolveNextDoubleClickSuppression({
      prevClickWasDrag: prevClickWasDragRef.current,
      currentWasDrag: wasDrag,
      elapsedSinceLastDragMs:
        lastDragEndTimeRef.current > 0 ? now - lastDragEndTimeRef.current : Infinity,
    });
    suppressNextDblClickRef.current = suppressDoubleClick;
    prevClickWasDragRef.current = nextPrevClickWasDrag;
    if (wasDrag) {
      lastDragEndTimeRef.current = now;
    }

    if (mode === 'pan') {
      if (wasDrag) {
        cancelPendingRafs();
        applyZoomDomStyle(false);
        setPosition({ ...livePosRef.current });
      }
      setIsZoomPanning(false);
      return;
    }

    if (!wasDrag) return;
    finishCarouselSwipe(now - startTime);
  }, [
    applyZoomDomStyle,
    cancelPendingRafs,
    detachWindowMouseListeners,
    finishCarouselSwipe,
    livePosRef,
    setIsZoomPanning,
    setPosition,
  ]);

  processMouseMoveRef.current = processMouseMove;
  finishMouseDragRef.current = finishMouseDrag;

  const handleMouseDownCarousel = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      if (Date.now() - lastTouchEndTimeRef.current < 500) return;
      if (!isImageZoomable || isSwipeNavigatingRef.current) return;
      if (isInteractiveGestureTarget(e.target)) return;

      if (liveScaleRef.current > ZOOM_ACTIVE_THRESHOLD) {
        e.preventDefault();
        mouseDragRef.current = {
          isDown: true,
          mode: 'pan',
          startX: e.clientX,
          startY: e.clientY,
          startTime: Date.now(),
          initialPos: { ...livePosRef.current },
          hasMoved: false,
          lockedAxis: null,
        };
        attachWindowMouseListeners();
        return;
      }

      mouseDragRef.current = {
        isDown: true,
        mode: 'carousel',
        startX: e.clientX,
        startY: e.clientY,
        startTime: Date.now(),
        initialPos: { x: 0, y: 0 },
        hasMoved: false,
        lockedAxis:
          isStackExpanded && !isVerticalScrollMode
            ? null
            : prefs.swipeAxis === 'horizontal'
            ? 'x'
            : prefs.swipeAxis === 'vertical'
            ? 'y'
            : null,
      };
      activeSwipeAxisRef.current = prefs.swipeAxis === 'horizontal' ? 'x' : 'y';
      if (carouselTrackRef.current) {
        carouselTrackRef.current.style.transition = 'none';
      }
      attachWindowMouseListeners();
    },
    [
      activeSwipeAxisRef,
      attachWindowMouseListeners,
      carouselTrackRef,
      isImageZoomable,
      isStackExpanded,
      isSwipeNavigatingRef,
      isVerticalScrollMode,
      lastTouchEndTimeRef,
      livePosRef,
      liveScaleRef,
      prefs.swipeAxis,
    ]
  );

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      if (Date.now() - lastTouchEndTimeRef.current < 450) return;
      if (!isImageZoomable) return;
      if (suppressNextDblClickRef.current || mouseDragRef.current.hasMoved) {
        suppressNextDblClickRef.current = false;
        return;
      }
      if (isInteractiveGestureTarget(e.target)) {
        return;
      }
      toggleDoubleTapZoom(e.clientX, e.clientY);
    },
    [isImageZoomable, lastTouchEndTimeRef, toggleDoubleTapZoom]
  );

  const handleVideoAreaClick = useCallback(() => {
    if (Date.now() - lastTouchEndTimeRef.current < 450) return;
    if (Math.abs(touchRef.current.diffX) >= 10 || Math.abs(touchRef.current.diffY) >= 10) {
      return;
    }
    handleTogglePlay();
  }, [handleTogglePlay, lastTouchEndTimeRef, touchRef]);

  const stopTouchPropagation = useCallback((e: React.TouchEvent | React.MouseEvent) => {
    e.stopPropagation();
  }, []);

  return {
    cancelMouseDrag,
    resetMouseForFileChange,
    handleMouseDownCarousel,
    handleDoubleClick,
    handleVideoAreaClick,
    stopTouchPropagation,
  };
}
