import React, { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'react';
import type { MediaFileItem } from '../types.ts';
import type { ViewerPreferences } from './useViewerPreferences.ts';

interface UseLightboxGesturesOptions {
  file: MediaFileItem | null;
  localRotation: number;
  prefs: ViewerPreferences;
  isVideoPlayback: boolean;
  isStackExpanded: boolean;
  setIsStackExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  isVerticalScrollMode: boolean;
  verticalScrollContainerRef: React.RefObject<HTMLDivElement | null>;
  stackSiblings: MediaFileItem[];
  prevFile: MediaFileItem | null;
  nextFile: MediaFileItem | null;
  targetPrev: MediaFileItem | null;
  targetNext: MediaFileItem | null;
  isBottomSheetOpen: boolean;
  handleNavigateWithClear: (targetFile: MediaFileItem) => void;
  handleSelectStackSibling: (sibling: MediaFileItem) => void;
  handleTogglePlay: () => void;
  onSkipVideoBySeconds?: (deltaSeconds: number) => void;
}

const isViewportPinchZoomed = () =>
  typeof window !== 'undefined' &&
  window.visualViewport != null &&
  window.visualViewport.scale > 1.05;

const getSensitivityMultiplier = (sensitivity: ViewerPreferences['swipeSensitivity']): number => {
  switch (sensitivity) {
    case 'sensitive':
      return 0.72;
    case 'firm':
      return 1.35;
    case 'normal':
    default:
      return 1.0;
  }
};

export const resolveLightboxGalleryIndex = (
  files: MediaFileItem[],
  file: MediaFileItem | null
): number => {
  if (!file) return -1;
  const directIndex = files.findIndex((f) => f.id === file.id);
  if (directIndex >= 0) return directIndex;
  if (file.stack_id) {
    return files.findIndex((f) => f.stack_id === file.stack_id);
  }
  return -1;
};

export const resolveLightboxSwipePlan = (options: {
  axis: 'x' | 'y';
  swipeAxis: ViewerPreferences['swipeAxis'];
  isStackExpanded: boolean;
  isVerticalScrollMode: boolean;
  prevFile: MediaFileItem | null;
  nextFile: MediaFileItem | null;
  targetPrev: MediaFileItem | null;
  targetNext: MediaFileItem | null;
}): {
  allowX: boolean;
  allowY: boolean;
  prev: MediaFileItem | null;
  next: MediaFileItem | null;
  exitStack: boolean;
} => {
  const {
    axis,
    swipeAxis,
    isStackExpanded,
    isVerticalScrollMode,
    prevFile,
    nextFile,
    targetPrev,
    targetNext,
  } = options;

  if (isStackExpanded && !isVerticalScrollMode) {
    return {
      allowX: true,
      allowY: true,
      prev: axis === 'x' ? prevFile : targetPrev,
      next: axis === 'x' ? nextFile : targetNext,
      exitStack: axis === 'x',
    };
  }

  return {
    allowX: swipeAxis === 'horizontal' || swipeAxis === 'both',
    allowY: swipeAxis === 'vertical' || swipeAxis === 'both',
    prev: targetPrev,
    next: targetNext,
    exitStack: false,
  };
};

export const shouldKeepStackExpandedOnNavigate = (
  wasStackExpanded: boolean,
  targetFile: MediaFileItem | null
): boolean => {
  if (!wasStackExpanded || !targetFile?.stack_id) return false;
  if (typeof targetFile.stack_count === 'number' && targetFile.stack_count <= 1) {
    return false;
  }
  return true;
};

/**
 * 画面（再生エリア）を4分割したときの左上・左下タップ判定。
 * 左上 (`relX < 0.5 && relY < 0.5`) で `-skipSeconds`、左下 (`relX < 0.5 && relY >= 0.5`) で `+skipSeconds` を返す。
 */
export const resolveVideoDoubleTapSeekDelta = (options: {
  clientX: number;
  clientY: number;
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'> | null | undefined;
  skipSeconds?: number;
}): number | null => {
  const { clientX, clientY, rect, skipSeconds = 10 } = options;
  if (!rect || rect.width <= 0 || rect.height <= 0) return null;
  const relX = (clientX - rect.left) / rect.width;
  const relY = (clientY - rect.top) / rect.height;
  if (relX < 0 || relX > 1 || relY < 0 || relY > 1) return null;
  if (relX < 0.5) {
    return relY < 0.5 ? -skipSeconds : skipSeconds;
  }
  return null;
};

export interface ZoomPanRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ZoomPanBounds {
  maxOffsetX: number;
  maxOffsetY: number;
}

export function computeImageZoomPanBounds(options: {
  viewportWidth: number;
  viewportHeight: number;
  imageWidth?: number;
  imageHeight?: number;
  scale: number;
  rotation?: number;
}): ZoomPanBounds {
  const { viewportWidth, viewportHeight, imageWidth, imageHeight, scale, rotation = 0 } = options;
  if (scale <= 1.0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return { maxOffsetX: 0, maxOffsetY: 0 };
  }
  const isQuarterTurn = Math.abs(rotation) % 180 !== 0;
  const hasImageSize =
    typeof imageWidth === 'number' &&
    imageWidth > 0 &&
    typeof imageHeight === 'number' &&
    imageHeight > 0;
  const baseWidth = hasImageSize ? (isQuarterTurn ? imageHeight! : imageWidth!) : viewportWidth;
  const baseHeight = hasImageSize ? (isQuarterTurn ? imageWidth! : imageHeight!) : viewportHeight;
  const maxOffsetX = Math.max(0, (baseWidth * scale - viewportWidth) / 2);
  const maxOffsetY = Math.max(0, (baseHeight * scale - viewportHeight) / 2);
  return {
    maxOffsetX: maxOffsetX === 0 ? 0 : maxOffsetX,
    maxOffsetY: maxOffsetY === 0 ? 0 : maxOffsetY,
  };
}

export function clampImageZoomPosition(
  x: number,
  y: number,
  bounds: ZoomPanBounds
): { x: number; y: number } {
  const clampedX = Math.max(-bounds.maxOffsetX, Math.min(bounds.maxOffsetX, x));
  const clampedY = Math.max(-bounds.maxOffsetY, Math.min(bounds.maxOffsetY, y));
  return {
    x: clampedX === 0 ? 0 : clampedX,
    y: clampedY === 0 ? 0 : clampedY,
  };
}

export function computeDoubleTapZoomPosition(options: {
  clientX: number;
  clientY: number;
  anchorRect: ZoomPanRect;
  targetScale: number;
  bounds: ZoomPanBounds;
}): { x: number; y: number } {
  const { clientX, clientY, anchorRect, targetScale, bounds } = options;
  if (targetScale <= 1.0) {
    return { x: 0, y: 0 };
  }
  const cx = anchorRect.left + anchorRect.width / 2;
  const cy = anchorRect.top + anchorRect.height / 2;
  const dx = clientX - cx;
  const dy = clientY - cy;
  return clampImageZoomPosition(-dx * (targetScale - 1), -dy * (targetScale - 1), bounds);
}

export function isZoomPanGestureTap(options: {
  isControlTap: boolean;
  hadMultiTouch: boolean;
  maxTravel: number;
  absDeltaX: number;
  absDeltaY: number;
  durationMs: number;
}): boolean {
  const { isControlTap, hadMultiTouch, maxTravel, absDeltaX, absDeltaY, durationMs } = options;
  if (isControlTap || hadMultiTouch) return false;
  return maxTravel < 10 && absDeltaX < 12 && absDeltaY < 12 && durationMs < 320;
}

export function resolveNextDoubleClickSuppression(options: {
  prevClickWasDrag: boolean;
  currentWasDrag: boolean;
  elapsedSinceLastDragMs: number;
}): { suppressDoubleClick: boolean; nextPrevClickWasDrag: boolean } {
  const { prevClickWasDrag, currentWasDrag, elapsedSinceLastDragMs } = options;
  if (currentWasDrag) {
    return { suppressDoubleClick: true, nextPrevClickWasDrag: true };
  }
  if (prevClickWasDrag && elapsedSinceLastDragMs < 600) {
    return { suppressDoubleClick: true, nextPrevClickWasDrag: false };
  }
  return { suppressDoubleClick: false, nextPrevClickWasDrag: false };
}

const ZOOM_TRANSITION = 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)';

const isInteractiveGestureTarget = (target: EventTarget | null): boolean =>
  Boolean(
    (target as HTMLElement | null)?.closest?.(
      'button, input, textarea, select, a, [data-no-swipe]'
    )
  );

/**
 * MediaLightbox 用の 60/120fps GPU直接更新型タッチ/ピンチズーム/スワイプ/ホイール操作フック
 */
export function useLightboxGestures({
  file,
  localRotation,
  prefs,
  isVideoPlayback,
  isStackExpanded,
  setIsStackExpanded,
  isVerticalScrollMode,
  verticalScrollContainerRef,
  stackSiblings,
  prevFile,
  nextFile,
  targetPrev,
  targetNext,
  isBottomSheetOpen,
  handleNavigateWithClear,
  handleSelectStackSibling,
  handleTogglePlay,
  onSkipVideoBySeconds,
}: UseLightboxGesturesOptions) {
  const [scale, setScale] = useState<number>(1);
  const [position, setPosition] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isTouching, setIsTouching] = useState<boolean>(false);
  const [isZoomPanning, setIsZoomPanning] = useState<boolean>(false);

  const isImageZoomable = Boolean(
    file?.media_type === 'image' &&
      !isVideoPlayback &&
      !(isStackExpanded && isVerticalScrollMode)
  );

  const mediaStageRef = useRef<HTMLDivElement | null>(null);
  const imageStageRef = useRef<HTMLDivElement | null>(null);
  const carouselTrackRef = useRef<HTMLDivElement | null>(null);
  const zoomImgRef = useRef<HTMLImageElement | null>(null);

  const liveScaleRef = useRef<number>(1);
  const livePosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const zoomRafRef = useRef<number | null>(null);
  const swipeRafRef = useRef<number | null>(null);
  const localRotationRef = useRef<number>(localRotation);
  localRotationRef.current = localRotation;

  const pinchRef = useRef<{
    initialDistance: number;
    initialScale: number;
    startX: number;
    startY: number;
    initialPos: { x: number; y: number };
    midX: number;
    midY: number;
  }>({
    initialDistance: 0,
    initialScale: 1,
    startX: 0,
    startY: 0,
    initialPos: { x: 0, y: 0 },
    midX: 0,
    midY: 0,
  });

  const lastTapRef = useRef<{ time: number; x: number; y: number }>({
    time: 0,
    x: 0,
    y: 0,
  });
  const lastVideoTapRef = useRef<{
    time: number;
    zoneDelta: number;
    x: number;
    y: number;
    activeSeekChain: boolean;
  }>({
    time: 0,
    zoneDelta: 0,
    x: 0,
    y: 0,
    activeSeekChain: false,
  });
  const videoSingleTapTimerRef = useRef<number | null>(null);

  const isSwipeTrackActiveRef = useRef<boolean>(false);
  const activeSwipeAxisRef = useRef<'x' | 'y'>(
    prefs.swipeAxis === 'horizontal' ? 'x' : 'y'
  );
  const currentSwipeOffsetRef = useRef<number>(0);
  const isSwipeNavigatingRef = useRef<boolean>(false);
  const swipeNavTimerRef = useRef<number | null>(null);

  const mouseDragRef = useRef<{
    isDown: boolean;
    mode: 'carousel' | 'pan';
    startX: number;
    startY: number;
    startTime: number;
    initialPos: { x: number; y: number };
    hasMoved: boolean;
    lockedAxis: 'x' | 'y' | null;
  }>({
    isDown: false,
    mode: 'carousel',
    startX: 0,
    startY: 0,
    startTime: 0,
    initialPos: { x: 0, y: 0 },
    hasMoved: false,
    lockedAxis: null,
  });

  const touchMaxTravelRef = useRef<number>(0);
  const touchHadMultiTouchRef = useRef<boolean>(false);
  const isZoomTouchPanActiveRef = useRef<boolean>(false);
  const prevClickWasDragRef = useRef<boolean>(false);
  const lastDragEndTimeRef = useRef<number>(0);
  const suppressNextDblClickRef = useRef<boolean>(false);
  const windowMouseCleanupRef = useRef<(() => void) | null>(null);
  const processMouseMoveRef = useRef<(e: MouseEvent) => void>(() => {});
  const finishMouseDragRef = useRef<() => void>(() => {});

  const touchRef = useRef({
    startX: 0,
    startY: 0,
    diffX: 0,
    diffY: 0,
    startTime: 0,
    isMultiTouch: false,
    isTracking: false,
  });

  const touchStartXRef = useRef<number>(0);
  const touchStartYRef = useRef<number>(0);
  const isSwipingCancelledRef = useRef<boolean>(false);
  const touchStartPos = useRef<{ x: number; y: number; time: number }>({ x: 0, y: 0, time: 0 });
  const lastTouchMovePos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const isTouchMoved = useRef<boolean>(false);
  const lastTouchEndTimeRef = useRef<number>(0);
  const lastWheelTimeRef = useRef<number>(0);

  const verticalTouchRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    startScrollTop: number;
    isMultiTouch: boolean;
  }>({
    startX: 0,
    startY: 0,
    startTime: 0,
    startScrollTop: 0,
    isMultiTouch: false,
  });

  const getZoomViewportRect = useCallback(
    () =>
      carouselTrackRef.current?.getBoundingClientRect() ??
      imageStageRef.current?.getBoundingClientRect() ??
      null,
    []
  );

  const getZoomPanBounds = useCallback(
    (targetScale: number): ZoomPanBounds => {
      const rect = getZoomViewportRect();
      if (!rect || targetScale <= 1.0) {
        return { maxOffsetX: 0, maxOffsetY: 0 };
      }
      const img = zoomImgRef.current;
      return computeImageZoomPanBounds({
        viewportWidth: rect.width,
        viewportHeight: rect.height,
        imageWidth: img?.offsetWidth,
        imageHeight: img?.offsetHeight,
        scale: targetScale,
        rotation: localRotationRef.current,
      });
    },
    [getZoomViewportRect]
  );

  const clampZoomPosition = useCallback(
    (x: number, y: number, targetScale: number) =>
      clampImageZoomPosition(x, y, getZoomPanBounds(targetScale)),
    [getZoomPanBounds]
  );

  const applyZoomDomStyle = useCallback((withTransition: boolean) => {
    const img = zoomImgRef.current;
    if (!img) return;
    img.style.transition = withTransition ? ZOOM_TRANSITION : 'none';
    img.style.transform = `translate3d(${livePosRef.current.x}px, ${livePosRef.current.y}px, 0) scale(${liveScaleRef.current}) rotate(${localRotationRef.current}deg)`;
  }, []);

  const scheduleZoomTransform = useCallback(() => {
    if (zoomRafRef.current !== null) return;
    zoomRafRef.current = requestAnimationFrame(() => {
      zoomRafRef.current = null;
      applyZoomDomStyle(false);
    });
  }, [applyZoomDomStyle]);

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

  const scheduleCarouselTransform = useCallback(() => {
    if (swipeRafRef.current !== null) return;
    swipeRafRef.current = requestAnimationFrame(() => {
      swipeRafRef.current = null;
      const track = carouselTrackRef.current;
      if (!track) return;
      const offset = currentSwipeOffsetRef.current;
      track.style.transition = 'none';
      track.style.transform =
        activeSwipeAxisRef.current === 'x'
          ? `translate3d(${offset}px, 0, 0)`
          : `translate3d(0, ${offset}px, 0)`;
    });
  }, []);

  const cancelPendingRafs = useCallback(() => {
    if (zoomRafRef.current !== null) {
      cancelAnimationFrame(zoomRafRef.current);
      zoomRafRef.current = null;
    }
    if (swipeRafRef.current !== null) {
      cancelAnimationFrame(swipeRafRef.current);
      swipeRafRef.current = null;
    }
  }, []);

  const clearVideoTapTimer = useCallback(() => {
    if (videoSingleTapTimerRef.current !== null) {
      window.clearTimeout(videoSingleTapTimerRef.current);
      videoSingleTapTimerRef.current = null;
    }
  }, []);

  const resetZoom = useCallback(() => {
    cancelPendingRafs();
    detachWindowMouseListeners();
    mouseDragRef.current.isDown = false;
    mouseDragRef.current.hasMoved = false;
    setIsZoomPanning(false);
    liveScaleRef.current = 1;
    livePosRef.current = { x: 0, y: 0 };
    applyZoomDomStyle(true);
    setScale(1);
    setPosition({ x: 0, y: 0 });
  }, [applyZoomDomStyle, cancelPendingRafs, detachWindowMouseListeners]);

  useEffect(() => {
    return () => {
      if (swipeNavTimerRef.current !== null) {
        window.clearTimeout(swipeNavTimerRef.current);
      }
      detachWindowMouseListeners();
      clearVideoTapTimer();
      cancelPendingRafs();
    };
  }, [cancelPendingRafs, clearVideoTapTimer, detachWindowMouseListeners]);

  useLayoutEffect(() => {
    if (swipeNavTimerRef.current !== null) {
      window.clearTimeout(swipeNavTimerRef.current);
      swipeNavTimerRef.current = null;
    }
    detachWindowMouseListeners();
    cancelPendingRafs();
    mouseDragRef.current.isDown = false;
    mouseDragRef.current.hasMoved = false;
    setIsZoomPanning(false);
    isZoomTouchPanActiveRef.current = false;
    touchMaxTravelRef.current = 0;
    touchHadMultiTouchRef.current = false;
    prevClickWasDragRef.current = false;
    suppressNextDblClickRef.current = false;
    liveScaleRef.current = 1;
    livePosRef.current = { x: 0, y: 0 };
    setScale(1);
    setPosition({ x: 0, y: 0 });
    setIsTouching(false);
    if (carouselTrackRef.current) {
      carouselTrackRef.current.style.transition = 'none';
      carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
    }
    currentSwipeOffsetRef.current = 0;
    isSwipeTrackActiveRef.current = false;
    isSwipeNavigatingRef.current = false;
  }, [file?.id, cancelPendingRafs, detachWindowMouseListeners]);

  useEffect(() => {
    if (!isImageZoomable && (liveScaleRef.current > 1.05 || scale > 1.05)) {
      resetZoom();
    }
  }, [isImageZoomable, resetZoom, scale]);

  useEffect(() => {
    const reclampIfZoomed = () => {
      if (liveScaleRef.current <= 1.05) return;
      const clamped = clampZoomPosition(
        livePosRef.current.x,
        livePosRef.current.y,
        liveScaleRef.current
      );
      if (clamped.x !== livePosRef.current.x || clamped.y !== livePosRef.current.y) {
        livePosRef.current = clamped;
        applyZoomDomStyle(false);
        setPosition(clamped);
      }
    };

    window.addEventListener('resize', reclampIfZoomed);
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && imageStageRef.current) {
      observer = new ResizeObserver(reclampIfZoomed);
      observer.observe(imageStageRef.current);
    }
    return () => {
      window.removeEventListener('resize', reclampIfZoomed);
      observer?.disconnect();
    };
  }, [applyZoomDomStyle, clampZoomPosition, file?.id, isVideoPlayback]);

  useEffect(() => {
    clearVideoTapTimer();
    lastVideoTapRef.current = { time: 0, zoneDelta: 0, x: 0, y: 0, activeSeekChain: false };
    touchRef.current.isMultiTouch = false;
    touchRef.current.isTracking = false;
    touchStartXRef.current = 0;
    touchStartYRef.current = 0;
    isSwipingCancelledRef.current = false;
    isTouchMoved.current = false;
  }, [file?.id, clearVideoTapTimer]);

  useEffect(() => {
    const el = mediaStageRef.current;
    if (!el) return;
    const preventNativeScrollOnSwipe = (e: TouchEvent) => {
      if (isBottomSheetOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.closest('.stack-sidebar-scroll') ||
          target.closest('.vertical-scroll-container') ||
          target.closest('.overflow-y-auto'))
      ) {
        return;
      }
      if ((e.touches.length === 1 || e.touches.length === 2) && e.cancelable) {
        e.preventDefault();
      }
    };
    el.addEventListener('touchmove', preventNativeScrollOnSwipe, { passive: false });
    return () => {
      el.removeEventListener('touchmove', preventNativeScrollOnSwipe);
    };
  }, [isBottomSheetOpen, file?.id]);

  const navigateAcrossListFromStack = useCallback(
    (target: MediaFileItem) => {
      handleNavigateWithClear(target);
      setIsStackExpanded(shouldKeepStackExpandedOnNavigate(isStackExpanded, target));
    },
    [handleNavigateWithClear, isStackExpanded, setIsStackExpanded]
  );

  const handleVerticalTouchStart = useCallback(
    (e: React.TouchEvent) => {
      e.stopPropagation();
      if (e.touches.length === 1) {
        verticalTouchRef.current = {
          startX: e.touches[0].clientX,
          startY: e.touches[0].clientY,
          startTime: Date.now(),
          startScrollTop: verticalScrollContainerRef.current?.scrollTop ?? 0,
          isMultiTouch: false,
        };
      } else {
        verticalTouchRef.current.isMultiTouch = true;
      }
    },
    [verticalScrollContainerRef]
  );

  const handleVerticalTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      e.stopPropagation();
      const container = verticalScrollContainerRef.current;
      if (verticalTouchRef.current.isMultiTouch) {
        if (e.touches.length === 0) {
          verticalTouchRef.current.isMultiTouch = false;
        }
        return;
      }
      if (e.changedTouches.length !== 1 || !container) return;
      const endX = e.changedTouches[0].clientX;
      const endY = e.changedTouches[0].clientY;
      const deltaX = endX - verticalTouchRef.current.startX;
      const deltaY = endY - verticalTouchRef.current.startY;
      const absDeltaX = Math.abs(deltaX);
      const absDeltaY = Math.abs(deltaY);
      const touchElapsed = Date.now() - verticalTouchRef.current.startTime;

      if (touchElapsed > 800) return;

      const sens = getSensitivityMultiplier(prefs.swipeSensitivity);
      if (absDeltaX > 45 * sens && absDeltaX >= absDeltaY * 1.2) {
        if (deltaX < 0 && nextFile) {
          navigateAcrossListFromStack(nextFile);
        } else if (deltaX > 0 && prevFile) {
          navigateAcrossListFromStack(prevFile);
        }
        return;
      }

      const currentIdx = stackSiblings.findIndex((s) => s.id === file?.id);
      if (currentIdx < 0) return;

      if (absDeltaY > 55 * sens && absDeltaY >= absDeltaX * 1.2) {
        const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
        const startedAtTop = verticalTouchRef.current.startScrollTop <= 15;
        const startedAtBottom = verticalTouchRef.current.startScrollTop >= maxScroll - 15;
        if (deltaY < 0 && startedAtBottom && currentIdx === stackSiblings.length - 1 && nextFile) {
          navigateAcrossListFromStack(nextFile);
        } else if (deltaY > 0 && startedAtTop && currentIdx === 0 && prevFile) {
          navigateAcrossListFromStack(prevFile);
        }
      }
    },
    [
      verticalScrollContainerRef,
      stackSiblings,
      file?.id,
      prefs.swipeSensitivity,
      nextFile,
      prevFile,
      navigateAcrossListFromStack,
    ]
  );

  const handleTouchStart = useCallback(
    (e: React.TouchEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        (target &&
          (target.closest('.stack-sidebar-scroll') || target.closest('[data-stack-sidebar]'))) ||
        isInteractiveGestureTarget(e.target)
      ) {
        isSwipingCancelledRef.current = true;
        touchRef.current.isTracking = false;
        return;
      }

      if (isBottomSheetOpen) {
        isSwipingCancelledRef.current = true;
        isTouchMoved.current = true;
        return;
      }

      if (isImageZoomable && e.touches.length === 2) {
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        pinchRef.current.initialDistance = dist;
        pinchRef.current.initialScale = liveScaleRef.current;
        pinchRef.current.initialPos = { ...livePosRef.current };
        pinchRef.current.midX = (t1.clientX + t2.clientX) / 2;
        pinchRef.current.midY = (t1.clientY + t2.clientY) / 2;
        setIsTouching(true);
        touchRef.current.isMultiTouch = true;
        touchRef.current.isTracking = false;
        touchHadMultiTouchRef.current = true;
        touchMaxTravelRef.current = Infinity;
        isZoomTouchPanActiveRef.current = false;
        isSwipingCancelledRef.current = true;
        isTouchMoved.current = true;
        return;
      }

      if (isImageZoomable && e.touches.length === 1 && liveScaleRef.current > 1.05) {
        const startX = e.touches[0].clientX;
        const startY = e.touches[0].clientY;
        const now = Date.now();
        touchStartPos.current = { x: startX, y: startY, time: now };
        lastTouchMovePos.current = { x: startX, y: startY };
        pinchRef.current.startX = startX;
        pinchRef.current.startY = startY;
        pinchRef.current.initialPos = { ...livePosRef.current };
        touchMaxTravelRef.current = 0;
        touchHadMultiTouchRef.current = false;
        isZoomTouchPanActiveRef.current = false;
        isTouchMoved.current = false;
        touchRef.current.isMultiTouch = false;
        touchRef.current.isTracking = false;
        isSwipingCancelledRef.current = true;
        return;
      }

      if (e.touches.length !== 1) {
        touchRef.current.isMultiTouch = true;
        touchRef.current.isTracking = false;
        touchHadMultiTouchRef.current = true;
        touchMaxTravelRef.current = Infinity;
        isZoomTouchPanActiveRef.current = false;
        isSwipingCancelledRef.current = true;
        isTouchMoved.current = true;
        return;
      }

      const startX = e.touches[0].clientX;
      const startY = e.touches[0].clientY;
      const now = Date.now();

      touchStartPos.current = { x: startX, y: startY, time: now };
      lastTouchMovePos.current = { x: startX, y: startY };
      touchMaxTravelRef.current = 0;
      touchHadMultiTouchRef.current = false;
      isZoomTouchPanActiveRef.current = false;
      isTouchMoved.current = false;

      touchStartXRef.current = startX;
      touchStartYRef.current = startY;
      isSwipingCancelledRef.current = false;

      touchRef.current.isMultiTouch = false;
      touchRef.current.isTracking = true;
      touchRef.current.startX = startX;
      touchRef.current.startY = startY;
      touchRef.current.diffX = 0;
      touchRef.current.diffY = 0;
      touchRef.current.startTime = now;

      if (!isSwipeNavigatingRef.current) {
        isSwipeTrackActiveRef.current = false;
        activeSwipeAxisRef.current = prefs.swipeAxis === 'horizontal' ? 'x' : 'y';
        currentSwipeOffsetRef.current = 0;
        if (carouselTrackRef.current) {
          carouselTrackRef.current.style.transition = 'none';
          carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
        }
      }
    },
    [isBottomSheetOpen, isImageZoomable, prefs.swipeAxis]
  );

  const handleTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (isBottomSheetOpen) {
        isSwipingCancelledRef.current = true;
        isTouchMoved.current = true;
        return;
      }

      // 60/120fps Pinch Zoom via direct rAF GPU transform
      if (isImageZoomable && e.touches.length === 2) {
        touchHadMultiTouchRef.current = true;
        touchMaxTravelRef.current = Infinity;
        isSwipingCancelledRef.current = true;
        isTouchMoved.current = true;
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
        if (pinchRef.current.initialDistance > 0) {
          const factor = dist / pinchRef.current.initialDistance;
          const nextScale = Math.min(Math.max(pinchRef.current.initialScale * factor, 1.0), 5.0);
          liveScaleRef.current = nextScale;

          const currentMidX = (t1.clientX + t2.clientX) / 2;
          const currentMidY = (t1.clientY + t2.clientY) / 2;
          const dx = currentMidX - pinchRef.current.midX;
          const dy = currentMidY - pinchRef.current.midY;
          livePosRef.current = clampZoomPosition(
            pinchRef.current.initialPos.x + dx,
            pinchRef.current.initialPos.y + dy,
            nextScale
          );
          scheduleZoomTransform();
        }
        return;
      }

      // 60/120fps Pan while zoomed via direct rAF GPU transform
      if (isImageZoomable && e.touches.length === 1 && liveScaleRef.current > 1.05) {
        isSwipingCancelledRef.current = true;
        if (touchRef.current.isMultiTouch) {
          touchRef.current.isMultiTouch = false;
          pinchRef.current.startX = e.touches[0].clientX;
          pinchRef.current.startY = e.touches[0].clientY;
          pinchRef.current.initialPos = { ...livePosRef.current };
          isZoomTouchPanActiveRef.current = true;
        }
        const dx = e.touches[0].clientX - pinchRef.current.startX;
        const dy = e.touches[0].clientY - pinchRef.current.startY;
        const travel = Math.hypot(dx, dy);
        touchMaxTravelRef.current = Math.max(touchMaxTravelRef.current, travel);
        if (!isZoomTouchPanActiveRef.current) {
          if (travel <= 4) {
            return;
          }
          isZoomTouchPanActiveRef.current = true;
          isTouchMoved.current = true;
          setIsTouching(true);
        }
        livePosRef.current = clampZoomPosition(
          pinchRef.current.initialPos.x + dx,
          pinchRef.current.initialPos.y + dy,
          liveScaleRef.current
        );
        scheduleZoomTransform();
        return;
      }

      if (e.touches.length !== 1) {
        touchRef.current.isMultiTouch = true;
        touchRef.current.isTracking = false;
        touchHadMultiTouchRef.current = true;
        touchMaxTravelRef.current = Infinity;
        isSwipingCancelledRef.current = true;
        isTouchMoved.current = true;
        return;
      }

      const currentX = e.touches[0].clientX;
      const currentY = e.touches[0].clientY;
      lastTouchMovePos.current = { x: currentX, y: currentY };

      const deltaX = currentX - touchStartPos.current.x;
      const deltaY = currentY - touchStartPos.current.y;
      const absDeltaX = Math.abs(deltaX);
      const absDeltaY = Math.abs(deltaY);
      touchMaxTravelRef.current = Math.max(
        touchMaxTravelRef.current,
        Math.hypot(deltaX, deltaY)
      );

      touchRef.current.diffX = deltaX;
      touchRef.current.diffY = deltaY;

      if (absDeltaX > 12 || absDeltaY > 12) {
        isTouchMoved.current = true;
      }

      if (
        isImageZoomable &&
        liveScaleRef.current <= 1.05 &&
        !isSwipingCancelledRef.current &&
        !isSwipeNavigatingRef.current
      ) {
        const probePlan = resolveLightboxSwipePlan({
          axis: 'x',
          swipeAxis: prefs.swipeAxis,
          isStackExpanded,
          isVerticalScrollMode,
          prevFile,
          nextFile,
          targetPrev,
          targetNext,
        });
        const allowV = probePlan.allowY;
        const allowH = probePlan.allowX;

        if (!isSwipeTrackActiveRef.current) {
          if (allowV && absDeltaY > 8 && absDeltaY >= absDeltaX * 1.05) {
            isSwipeTrackActiveRef.current = true;
            activeSwipeAxisRef.current = 'y';
          } else if (allowH && absDeltaX > 8 && absDeltaX >= absDeltaY * 1.05) {
            isSwipeTrackActiveRef.current = true;
            activeSwipeAxisRef.current = 'x';
          } else if (!allowH && absDeltaX > 15 && absDeltaX > absDeltaY * 1.2) {
            isSwipingCancelledRef.current = true;
          } else if (!allowV && absDeltaY > 15 && absDeltaY > absDeltaX * 1.2) {
            isSwipingCancelledRef.current = true;
          }
        }

        if (isSwipeTrackActiveRef.current) {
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
          let offset = rawOffset;
          if (rawOffset > 0 && !axisPlan.prev) {
            offset = rawOffset * 0.32;
          } else if (rawOffset < 0 && !axisPlan.next) {
            offset = rawOffset * 0.32;
          }
          currentSwipeOffsetRef.current = offset;
          scheduleCarouselTransform();
        }
      }

      if (
        isVideoPlayback &&
        !isStackExpanded &&
        prefs.swipeAxis === 'vertical' &&
        absDeltaX > 80 &&
        absDeltaX > absDeltaY * 1.5
      ) {
        isSwipingCancelledRef.current = true;
      }
    },
    [
      clampZoomPosition,
      isBottomSheetOpen,
      isImageZoomable,
      isStackExpanded,
      isVerticalScrollMode,
      isVideoPlayback,
      nextFile,
      prefs.swipeAxis,
      prevFile,
      scheduleCarouselTransform,
      scheduleZoomTransform,
      targetNext,
      targetPrev,
    ]
  );

  const handleTouchCancel = useCallback(() => {
    cancelPendingRafs();
    clearVideoTapTimer();
    lastVideoTapRef.current.time = 0;
    lastVideoTapRef.current.activeSeekChain = false;
    setIsTouching(false);
    isZoomTouchPanActiveRef.current = false;
    touchMaxTravelRef.current = 0;
    touchHadMultiTouchRef.current = false;
    if (liveScaleRef.current < 1.05) {
      liveScaleRef.current = 1;
      livePosRef.current = { x: 0, y: 0 };
      applyZoomDomStyle(false);
      setScale(1);
      setPosition({ x: 0, y: 0 });
    } else {
      livePosRef.current = clampZoomPosition(
        livePosRef.current.x,
        livePosRef.current.y,
        liveScaleRef.current
      );
      applyZoomDomStyle(false);
      setScale(liveScaleRef.current);
      setPosition({ ...livePosRef.current });
    }
    if (carouselTrackRef.current && currentSwipeOffsetRef.current !== 0) {
      carouselTrackRef.current.style.transition =
        'transform 0.25s cubic-bezier(0.25, 1, 0.5, 1)';
      carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
    }
    currentSwipeOffsetRef.current = 0;
    isSwipeTrackActiveRef.current = false;
    touchRef.current.isMultiTouch = false;
    touchRef.current.isTracking = false;
    isSwipingCancelledRef.current = true;
    isTouchMoved.current = true;
  }, [applyZoomDomStyle, cancelPendingRafs, clampZoomPosition, clearVideoTapTimer]);

  const finishCarouselSwipe = useCallback(
    (durationMs: number) => {
      if (swipeRafRef.current !== null) {
        cancelAnimationFrame(swipeRafRef.current);
        swipeRafRef.current = null;
      }
      const axis = activeSwipeAxisRef.current;
      const currentOffset = currentSwipeOffsetRef.current;
      const trackSize =
        axis === 'x'
          ? carouselTrackRef.current?.clientWidth ||
            carouselTrackRef.current?.parentElement?.clientWidth ||
            window.innerWidth
          : carouselTrackRef.current?.clientHeight ||
            carouselTrackRef.current?.parentElement?.clientHeight ||
            window.innerHeight;
      const gutter = 32;
      const sens = getSensitivityMultiplier(prefs.swipeSensitivity);
      const threshold = Math.min(Math.max(trackSize * 0.18, 50), 160) * sens;
      const isFlick = durationMs < 320 && Math.abs(currentOffset) > 30 * sens;

      const swipePlan = resolveLightboxSwipePlan({
        axis,
        swipeAxis: prefs.swipeAxis,
        isStackExpanded,
        isVerticalScrollMode,
        prevFile,
        nextFile,
        targetPrev,
        targetNext,
      });

      const commitSlide = (target: MediaFileItem, distance: number) => {
        isSwipeNavigatingRef.current = true;
        if (carouselTrackRef.current) {
          carouselTrackRef.current.style.transition =
            'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
          carouselTrackRef.current.style.transform =
            axis === 'x'
              ? `translate3d(${distance}px, 0, 0)`
              : `translate3d(0, ${distance}px, 0)`;
        }
        if (swipeNavTimerRef.current !== null) {
          window.clearTimeout(swipeNavTimerRef.current);
        }
        swipeNavTimerRef.current = window.setTimeout(() => {
          swipeNavTimerRef.current = null;
          handleNavigateWithClear(target);
          if (swipePlan.exitStack) {
            setIsStackExpanded(shouldKeepStackExpandedOnNavigate(isStackExpanded, target));
          }
          if (target.id === file?.id) {
            currentSwipeOffsetRef.current = 0;
            if (carouselTrackRef.current) {
              carouselTrackRef.current.style.transition = 'none';
              carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
            }
            isSwipeNavigatingRef.current = false;
          }
        }, 220);
      };

      if ((currentOffset < -threshold || (isFlick && currentOffset < 0)) && swipePlan.next) {
        commitSlide(swipePlan.next, -(trackSize + gutter));
        return;
      }
      if ((currentOffset > threshold || (isFlick && currentOffset > 0)) && swipePlan.prev) {
        commitSlide(swipePlan.prev, trackSize + gutter);
        return;
      }

      if (carouselTrackRef.current) {
        carouselTrackRef.current.style.transition =
          'transform 0.25s cubic-bezier(0.25, 1, 0.5, 1)';
        carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
      }
      currentSwipeOffsetRef.current = 0;
    },
    [
      file?.id,
      handleNavigateWithClear,
      isStackExpanded,
      isVerticalScrollMode,
      nextFile,
      prefs.swipeAxis,
      prefs.swipeSensitivity,
      prevFile,
      setIsStackExpanded,
      targetNext,
      targetPrev,
    ]
  );

  const toggleDoubleTapZoom = useCallback(
    (clientX: number, clientY: number) => {
      if (!isImageZoomable) return;
      cancelPendingRafs();
      if (liveScaleRef.current > 1.05 || scale > 1.05) {
        liveScaleRef.current = 1;
        livePosRef.current = { x: 0, y: 0 };
        applyZoomDomStyle(true);
        setScale(1);
        setPosition({ x: 0, y: 0 });
        return;
      }
      const targetScale = prefs.doubleTapZoomScale;
      const rect = getZoomViewportRect();
      const bounds = getZoomPanBounds(targetScale);
      const nextPos = rect
        ? computeDoubleTapZoomPosition({
            clientX,
            clientY,
            anchorRect: rect,
            targetScale,
            bounds,
          })
        : { x: 0, y: 0 };
      liveScaleRef.current = targetScale;
      livePosRef.current = nextPos;
      applyZoomDomStyle(true);
      setScale(targetScale);
      setPosition(nextPos);
    },
    [
      applyZoomDomStyle,
      cancelPendingRafs,
      getZoomPanBounds,
      getZoomViewportRect,
      isImageZoomable,
      prefs.doubleTapZoomScale,
      scale,
    ]
  );

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      if (isBottomSheetOpen) {
        cancelPendingRafs();
        setIsTouching(false);
        isZoomTouchPanActiveRef.current = false;
        isSwipingCancelledRef.current = true;
        return;
      }

      if (e.touches.length > 0) {
        if (isImageZoomable && e.touches.length === 1 && liveScaleRef.current > 1.05) {
          const remaining = e.touches[0];
          pinchRef.current.startX = remaining.clientX;
          pinchRef.current.startY = remaining.clientY;
          pinchRef.current.initialPos = { ...livePosRef.current };
          touchStartPos.current = {
            x: remaining.clientX,
            y: remaining.clientY,
            time: Date.now(),
          };
          lastTouchMovePos.current = { x: remaining.clientX, y: remaining.clientY };
          touchRef.current.isMultiTouch = false;
          touchRef.current.isTracking = false;
          isZoomTouchPanActiveRef.current = true;
          touchHadMultiTouchRef.current = true;
          touchMaxTravelRef.current = Infinity;
          isSwipingCancelledRef.current = true;
          isTouchMoved.current = true;
        }
        return;
      }

      cancelPendingRafs();
      setIsTouching(false);
      isZoomTouchPanActiveRef.current = false;
      lastTouchEndTimeRef.current = Date.now();

      if (e.changedTouches.length === 0) {
        touchRef.current.isTracking = false;
        return;
      }

      const touchEndX = e.changedTouches[0].clientX;
      const touchEndY = e.changedTouches[0].clientY;
      const deltaX = touchEndX - touchStartPos.current.x;
      const deltaY = touchEndY - touchStartPos.current.y;
      const absDeltaX = Math.abs(deltaX);
      const absDeltaY = Math.abs(deltaY);
      const touchDuration = Date.now() - touchStartPos.current.time;
      const sens = getSensitivityMultiplier(prefs.swipeSensitivity);

      touchRef.current.diffX = deltaX;
      touchRef.current.diffY = deltaY;

      if (isVideoPlayback) {
        if (touchRef.current.isMultiTouch) {
          clearVideoTapTimer();
          lastVideoTapRef.current.time = 0;
          lastVideoTapRef.current.activeSeekChain = false;
          if (e.touches.length === 0) touchRef.current.isMultiTouch = false;
          touchRef.current.isTracking = false;
          return;
        }

        if (!isTouchMoved.current && absDeltaX < 12 && absDeltaY < 12 && touchDuration < 280) {
          touchRef.current.isTracking = false;
          const target = e.target as HTMLElement | null;
          const isControlTap = Boolean(
            target?.closest('button') || target?.closest('input') || target?.closest('[data-no-swipe]')
          );
          if (isControlTap) {
            clearVideoTapTimer();
            lastVideoTapRef.current.time = 0;
            lastVideoTapRef.current.activeSeekChain = false;
            return;
          }

          const stageRect =
            imageStageRef.current?.getBoundingClientRect() ??
            (typeof window !== 'undefined'
              ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight }
              : null);
          const zoneDelta = resolveVideoDoubleTapSeekDelta({
            clientX: touchEndX,
            clientY: touchEndY,
            rect: stageRect,
            skipSeconds: 10,
          });

          if (zoneDelta === null || !onSkipVideoBySeconds) {
            clearVideoTapTimer();
            lastVideoTapRef.current.time = 0;
            lastVideoTapRef.current.activeSeekChain = false;
            handleTogglePlay();
            return;
          }

          const now = Date.now();
          const prevTap = lastVideoTapRef.current;
          const isSameZoneDoubleTap =
            prevTap.time > 0 &&
            now - prevTap.time < 320 &&
            prevTap.zoneDelta === zoneDelta &&
            Math.hypot(touchEndX - prevTap.x, touchEndY - prevTap.y) < 96;

          if (isSameZoneDoubleTap) {
            clearVideoTapTimer();
            lastVideoTapRef.current = {
              time: now,
              zoneDelta,
              x: touchEndX,
              y: touchEndY,
              activeSeekChain: true,
            };
            onSkipVideoBySeconds(zoneDelta);
            return;
          }

          clearVideoTapTimer();
          lastVideoTapRef.current = {
            time: now,
            zoneDelta,
            x: touchEndX,
            y: touchEndY,
            activeSeekChain: false,
          };
          videoSingleTapTimerRef.current = window.setTimeout(() => {
            videoSingleTapTimerRef.current = null;
            lastVideoTapRef.current.time = 0;
            lastVideoTapRef.current.activeSeekChain = false;
            handleTogglePlay();
          }, 260);
          return;
        }

        clearVideoTapTimer();
        lastVideoTapRef.current.time = 0;
        lastVideoTapRef.current.activeSeekChain = false;

        const allowV = isStackExpanded || prefs.swipeAxis === 'vertical' || prefs.swipeAxis === 'both';
        const allowH = isStackExpanded || prefs.swipeAxis === 'horizontal' || prefs.swipeAxis === 'both';

        if (!isSwipingCancelledRef.current && touchDuration < 900) {
          if (allowV && absDeltaY > 45 * sens && absDeltaY >= absDeltaX * 1.25) {
            touchRef.current.isTracking = false;
            const vNext = isStackExpanded ? targetNext : nextFile;
            const vPrev = isStackExpanded ? targetPrev : prevFile;
            if (deltaY < 0 && vNext) handleNavigateWithClear(vNext);
            else if (deltaY > 0 && vPrev) handleNavigateWithClear(vPrev);
            return;
          }
          if (allowH && absDeltaX > 45 * sens && absDeltaX >= absDeltaY * 1.25) {
            touchRef.current.isTracking = false;
            if (deltaX < 0 && nextFile) {
              handleNavigateWithClear(nextFile);
              if (isStackExpanded) {
                setIsStackExpanded(shouldKeepStackExpandedOnNavigate(true, nextFile));
              }
            } else if (deltaX > 0 && prevFile) {
              handleNavigateWithClear(prevFile);
              if (isStackExpanded) {
                setIsStackExpanded(shouldKeepStackExpandedOnNavigate(true, prevFile));
              }
            }
            return;
          }
        }

        touchRef.current.isTracking = false;
        return;
      }

      if (isImageZoomable && e.changedTouches.length === 1) {
        const isTap = isZoomPanGestureTap({
          isControlTap: isInteractiveGestureTarget(e.target),
          hadMultiTouch: touchHadMultiTouchRef.current,
          maxTravel: touchMaxTravelRef.current,
          absDeltaX,
          absDeltaY,
          durationMs: touchDuration,
        });

        if (isTap) {
          const now = Date.now();
          const timeSinceLastTap = now - lastTapRef.current.time;
          const distFromLastTap = Math.hypot(
            touchEndX - lastTapRef.current.x,
            touchEndY - lastTapRef.current.y
          );

          if (timeSinceLastTap < 350 && distFromLastTap < 48) {
            lastTapRef.current = { time: 0, x: 0, y: 0 };
            toggleDoubleTapZoom(touchEndX, touchEndY);
            isSwipingCancelledRef.current = true;
            touchRef.current.isTracking = false;
            touchRef.current.isMultiTouch = false;
            return;
          } else {
            lastTapRef.current = { time: now, x: touchEndX, y: touchEndY };
          }
        } else {
          lastTapRef.current = { time: 0, x: 0, y: 0 };
        }

        if (liveScaleRef.current < 1.05) {
          liveScaleRef.current = 1;
          livePosRef.current = { x: 0, y: 0 };
          applyZoomDomStyle(false);
          setScale(1);
          setPosition({ x: 0, y: 0 });
        } else {
          livePosRef.current = clampZoomPosition(
            livePosRef.current.x,
            livePosRef.current.y,
            liveScaleRef.current
          );
          applyZoomDomStyle(false);
          setScale(liveScaleRef.current);
          setPosition({ ...livePosRef.current });
          isSwipingCancelledRef.current = true;
          touchRef.current.isTracking = false;
          touchRef.current.isMultiTouch = false;
          return;
        }
      }

      if (
        touchRef.current.isMultiTouch ||
        isViewportPinchZoomed() ||
        isSwipingCancelledRef.current
      ) {
        if (e.touches.length === 0) {
          touchRef.current.isMultiTouch = false;
        }
        touchRef.current.isTracking = false;
        return;
      }

      if (!touchRef.current.isTracking) {
        return;
      }

      touchRef.current.isTracking = false;

      if (
        isImageZoomable &&
        liveScaleRef.current <= 1.05 &&
        isSwipeTrackActiveRef.current
      ) {
        isSwipeTrackActiveRef.current = false;
        finishCarouselSwipe(touchDuration);
        return;
      }

      if (touchDuration > 900) return;

      if (isImageZoomable) {
        const yPlan = resolveLightboxSwipePlan({
          axis: 'y',
          swipeAxis: prefs.swipeAxis,
          isStackExpanded,
          isVerticalScrollMode,
          prevFile,
          nextFile,
          targetPrev,
          targetNext,
        });
        const xPlan = resolveLightboxSwipePlan({
          axis: 'x',
          swipeAxis: prefs.swipeAxis,
          isStackExpanded,
          isVerticalScrollMode,
          prevFile,
          nextFile,
          targetPrev,
          targetNext,
        });
        if (yPlan.allowY && absDeltaY > 40 * sens && absDeltaY >= absDeltaX * 1.15) {
          if (deltaY < 0 && yPlan.next) handleNavigateWithClear(yPlan.next);
          else if (deltaY > 0 && yPlan.prev) handleNavigateWithClear(yPlan.prev);
        } else if (xPlan.allowX && absDeltaX > 40 * sens && absDeltaX >= absDeltaY * 1.15) {
          if (deltaX < 0 && xPlan.next) {
            handleNavigateWithClear(xPlan.next);
            if (xPlan.exitStack) {
              setIsStackExpanded(shouldKeepStackExpandedOnNavigate(isStackExpanded, xPlan.next));
            }
          } else if (deltaX > 0 && xPlan.prev) {
            handleNavigateWithClear(xPlan.prev);
            if (xPlan.exitStack) {
              setIsStackExpanded(shouldKeepStackExpandedOnNavigate(isStackExpanded, xPlan.prev));
            }
          }
        }
      }
    },
    [
      applyZoomDomStyle,
      cancelPendingRafs,
      clampZoomPosition,
      clearVideoTapTimer,
      finishCarouselSwipe,
      handleNavigateWithClear,
      handleTogglePlay,
      onSkipVideoBySeconds,
      isBottomSheetOpen,
      isImageZoomable,
      isStackExpanded,
      isVerticalScrollMode,
      isVideoPlayback,
      nextFile,
      prefs.swipeAxis,
      prefs.swipeSensitivity,
      prevFile,
      setIsStackExpanded,
      targetNext,
      targetPrev,
      toggleDoubleTapZoom,
    ]
  );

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
      let offset = rawOffset;
      if (rawOffset > 0 && !axisPlan.prev) {
        offset = rawOffset * 0.32;
      } else if (rawOffset < 0 && !axisPlan.next) {
        offset = rawOffset * 0.32;
      }
      currentSwipeOffsetRef.current = offset;
      scheduleCarouselTransform();
    },
    [
      clampZoomPosition,
      isStackExpanded,
      isVerticalScrollMode,
      nextFile,
      prefs.swipeAxis,
      prevFile,
      scheduleCarouselTransform,
      scheduleZoomTransform,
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
  }, [applyZoomDomStyle, cancelPendingRafs, detachWindowMouseListeners, finishCarouselSwipe]);

  processMouseMoveRef.current = processMouseMove;
  finishMouseDragRef.current = finishMouseDrag;

  const handleMouseDownCarousel = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      if (Date.now() - lastTouchEndTimeRef.current < 500) return;
      if (!isImageZoomable || isSwipeNavigatingRef.current) return;
      if (isInteractiveGestureTarget(e.target)) return;

      if (liveScaleRef.current > 1.05) {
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
    [attachWindowMouseListeners, isImageZoomable, isStackExpanded, isVerticalScrollMode, prefs.swipeAxis]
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
    [isImageZoomable, toggleDoubleTapZoom]
  );

  const handleVideoAreaClick = useCallback(() => {
    if (Date.now() - lastTouchEndTimeRef.current < 450) return;
    if (Math.abs(touchRef.current.diffX) >= 10 || Math.abs(touchRef.current.diffY) >= 10) {
      return;
    }
    handleTogglePlay();
  }, [handleTogglePlay]);

  const handleWheelNavigation = useCallback(
    (e: React.WheelEvent) => {
      if (
        (isStackExpanded && isVerticalScrollMode) ||
        isBottomSheetOpen ||
        isViewportPinchZoomed() ||
        liveScaleRef.current > 1.05
      )
        return;

      const now = Date.now();
      if (now - lastWheelTimeRef.current < 350) return;

      const effectiveDeltaY = prefs.wheelDirection === 'inverted' ? -e.deltaY : e.deltaY;

      if (effectiveDeltaY > 55 && targetNext) {
        lastWheelTimeRef.current = now;
        handleNavigateWithClear(targetNext);
      } else if (effectiveDeltaY < -55 && targetPrev) {
        lastWheelTimeRef.current = now;
        handleNavigateWithClear(targetPrev);
      }
    },
    [
      handleNavigateWithClear,
      isBottomSheetOpen,
      isStackExpanded,
      isVerticalScrollMode,
      prefs.wheelDirection,
      targetNext,
      targetPrev,
    ]
  );

  const handleVerticalScrollWheel = useCallback(
    (e: React.WheelEvent) => {
      e.stopPropagation();
      const container = verticalScrollContainerRef.current;
      if (!container || stackSiblings.length === 0) return;
      const now = Date.now();
      if (now - lastWheelTimeRef.current < 260) return;

      const containerHeight = container.clientHeight;
      const maxScroll = container.scrollHeight - containerHeight;
      const isAtBottom = container.scrollTop >= maxScroll - 15;
      const isAtTop = container.scrollTop <= 15;

      if (e.deltaY > 25) {
        if (isAtBottom && nextFile) {
          lastWheelTimeRef.current = now;
          navigateAcrossListFromStack(nextFile);
          return;
        }
        lastWheelTimeRef.current = now;
        container.scrollBy({ top: containerHeight, behavior: 'smooth' });
      } else if (e.deltaY < -25) {
        if (isAtTop && prevFile) {
          lastWheelTimeRef.current = now;
          navigateAcrossListFromStack(prevFile);
          return;
        }
        lastWheelTimeRef.current = now;
        container.scrollBy({ top: -containerHeight, behavior: 'smooth' });
      }
    },
    [
      navigateAcrossListFromStack,
      nextFile,
      prevFile,
      stackSiblings.length,
      verticalScrollContainerRef,
    ]
  );

  const stopTouchPropagation = useCallback((e: React.TouchEvent | React.MouseEvent) => {
    e.stopPropagation();
  }, []);

  return {
    scale,
    setScale,
    position,
    setPosition,
    isTouching,
    isZoomPanning,
    resetZoom,
    mediaStageRef,
    imageStageRef,
    carouselTrackRef,
    zoomImgRef,
    handleVerticalTouchStart,
    handleVerticalTouchEnd,
    handleVerticalScrollWheel,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
    handleTouchCancel,
    handleMouseDownCarousel,
    handleDoubleClick,
    handleVideoAreaClick,
    handleWheelNavigation,
    stopTouchPropagation,
  };
}
