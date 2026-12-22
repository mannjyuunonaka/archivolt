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
    startX: number;
    startY: number;
    startTime: number;
    hasMoved: boolean;
    lockedAxis: 'x' | 'y' | null;
  }>({
    isDown: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    hasMoved: false,
    lockedAxis: null,
  });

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

  const clampZoomPosition = useCallback((x: number, y: number, targetScale: number) => {
    const rect = imageStageRef.current?.getBoundingClientRect();
    if (!rect || targetScale <= 1.0) {
      return { x: 0, y: 0 };
    }
    const maxOffsetX = (rect.width * (targetScale - 1)) / 2 + 48;
    const maxOffsetY = (rect.height * (targetScale - 1)) / 2 + 48;
    return {
      x: Math.max(-maxOffsetX, Math.min(maxOffsetX, x)),
      y: Math.max(-maxOffsetY, Math.min(maxOffsetY, y)),
    };
  }, []);

  const scheduleZoomTransform = useCallback(() => {
    if (zoomRafRef.current !== null) return;
    zoomRafRef.current = requestAnimationFrame(() => {
      zoomRafRef.current = null;
      const img = zoomImgRef.current;
      if (!img) return;
      img.style.transition = 'none';
      img.style.transform = `translate3d(${livePosRef.current.x}px, ${livePosRef.current.y}px, 0) scale(${liveScaleRef.current}) rotate(${localRotationRef.current}deg)`;
    });
  }, []);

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
    liveScaleRef.current = 1;
    livePosRef.current = { x: 0, y: 0 };
    setScale(1);
    setPosition({ x: 0, y: 0 });
  }, [cancelPendingRafs]);

  useEffect(() => {
    return () => {
      if (swipeNavTimerRef.current !== null) {
        window.clearTimeout(swipeNavTimerRef.current);
      }
      clearVideoTapTimer();
      cancelPendingRafs();
    };
  }, [cancelPendingRafs, clearVideoTapTimer]);

  useLayoutEffect(() => {
    if (swipeNavTimerRef.current !== null) {
      window.clearTimeout(swipeNavTimerRef.current);
      swipeNavTimerRef.current = null;
    }
    cancelPendingRafs();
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
  }, [file?.id, cancelPendingRafs]);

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
        target &&
        (target.closest('.stack-sidebar-scroll') || target.closest('[data-stack-sidebar]'))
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

      if (file?.media_type === 'image' && e.touches.length === 2) {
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
        isSwipingCancelledRef.current = true;
        isTouchMoved.current = true;
        return;
      }

      if (file?.media_type === 'image' && e.touches.length === 1 && liveScaleRef.current > 1.05) {
        const startX = e.touches[0].clientX;
        const startY = e.touches[0].clientY;
        const now = Date.now();
        touchStartPos.current = { x: startX, y: startY, time: now };
        lastTouchMovePos.current = { x: startX, y: startY };
        pinchRef.current.startX = startX;
        pinchRef.current.startY = startY;
        pinchRef.current.initialPos = { ...livePosRef.current };
        setIsTouching(true);
        touchRef.current.isMultiTouch = false;
        touchRef.current.isTracking = false;
        isSwipingCancelledRef.current = true;
        isTouchMoved.current = true;
        return;
      }

      if (e.touches.length !== 1) {
        touchRef.current.isMultiTouch = true;
        touchRef.current.isTracking = false;
        isSwipingCancelledRef.current = true;
        isTouchMoved.current = true;
        return;
      }

      const startX = e.touches[0].clientX;
      const startY = e.touches[0].clientY;
      const now = Date.now();

      touchStartPos.current = { x: startX, y: startY, time: now };
      lastTouchMovePos.current = { x: startX, y: startY };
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
    [file?.media_type, isBottomSheetOpen, prefs.swipeAxis]
  );

  const handleTouchMove = useCallback(
    (e: React.TouchEvent) => {
      if (isBottomSheetOpen) {
        isSwipingCancelledRef.current = true;
        isTouchMoved.current = true;
        return;
      }

      // 60/120fps Pinch Zoom via direct rAF GPU transform
      if (file?.media_type === 'image' && e.touches.length === 2) {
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
      if (file?.media_type === 'image' && e.touches.length === 1 && liveScaleRef.current > 1.05) {
        isSwipingCancelledRef.current = true;
        isTouchMoved.current = true;
        if (touchRef.current.isMultiTouch) {
          touchRef.current.isMultiTouch = false;
          pinchRef.current.startX = e.touches[0].clientX;
          pinchRef.current.startY = e.touches[0].clientY;
          pinchRef.current.initialPos = { ...livePosRef.current };
        }
        const dx = e.touches[0].clientX - pinchRef.current.startX;
        const dy = e.touches[0].clientY - pinchRef.current.startY;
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

      touchRef.current.diffX = deltaX;
      touchRef.current.diffY = deltaY;

      if (absDeltaX > 12 || absDeltaY > 12) {
        isTouchMoved.current = true;
      }

      if (
        file?.media_type === 'image' &&
        !(isStackExpanded && isVerticalScrollMode) &&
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
      file?.media_type,
      isBottomSheetOpen,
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
    if (liveScaleRef.current < 1.05) {
      liveScaleRef.current = 1;
      livePosRef.current = { x: 0, y: 0 };
      setScale(1);
      setPosition({ x: 0, y: 0 });
    } else {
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
  }, [cancelPendingRafs, clearVideoTapTimer]);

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
      if (file?.media_type !== 'image') return;
      cancelPendingRafs();
      if (liveScaleRef.current > 1.05 || scale > 1.05) {
        liveScaleRef.current = 1;
        livePosRef.current = { x: 0, y: 0 };
        setScale(1);
        setPosition({ x: 0, y: 0 });
        return;
      }
      const targetScale = prefs.doubleTapZoomScale;
      const rect = imageStageRef.current?.getBoundingClientRect();
      if (rect) {
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const dx = clientX - cx;
        const dy = clientY - cy;
        const maxOffsetX = (rect.width * (targetScale - 1)) / 2;
        const maxOffsetY = (rect.height * (targetScale - 1)) / 2;
        const nextPos = {
          x: Math.max(-maxOffsetX, Math.min(maxOffsetX, -dx * (targetScale - 1))),
          y: Math.max(-maxOffsetY, Math.min(maxOffsetY, -dy * (targetScale - 1))),
        };
        liveScaleRef.current = targetScale;
        livePosRef.current = nextPos;
        setScale(targetScale);
        setPosition(nextPos);
      } else {
        liveScaleRef.current = targetScale;
        livePosRef.current = { x: 0, y: 0 };
        setScale(targetScale);
        setPosition({ x: 0, y: 0 });
      }
    },
    [cancelPendingRafs, file?.media_type, prefs.doubleTapZoomScale, scale]
  );

  const handleTouchEnd = useCallback(
    (e: React.TouchEvent) => {
      cancelPendingRafs();
      setIsTouching(false);
      lastTouchEndTimeRef.current = Date.now();

      if (isBottomSheetOpen) {
        isSwipingCancelledRef.current = true;
        return;
      }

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

      if (file?.media_type === 'image' && e.changedTouches.length === 1) {
        const target = e.target as HTMLElement | null;
        const isControlTap = Boolean(
          target?.closest('button') || target?.closest('input') || target?.closest('[data-no-swipe]')
        );
        const isTap = !isControlTap && absDeltaX < 20 && absDeltaY < 20 && touchDuration < 320;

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
        }

        if (liveScaleRef.current < 1.05) {
          liveScaleRef.current = 1;
          livePosRef.current = { x: 0, y: 0 };
          setScale(1);
          setPosition({ x: 0, y: 0 });
        } else {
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
        file?.media_type === 'image' &&
        !(isStackExpanded && isVerticalScrollMode) &&
        liveScaleRef.current <= 1.05 &&
        isSwipeTrackActiveRef.current
      ) {
        isSwipeTrackActiveRef.current = false;
        finishCarouselSwipe(touchDuration);
        return;
      }

      if (touchDuration > 900) return;

      if (file?.media_type === 'image') {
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
      cancelPendingRafs,
      clearVideoTapTimer,
      file?.media_type,
      finishCarouselSwipe,
      handleNavigateWithClear,
      handleTogglePlay,
      onSkipVideoBySeconds,
      isBottomSheetOpen,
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

  const handleMouseDownCarousel = useCallback(
    (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      if (
        file?.media_type !== 'image' ||
        (isStackExpanded && isVerticalScrollMode) ||
        liveScaleRef.current > 1.05 ||
        isSwipeNavigatingRef.current
      )
        return;
      const target = e.target as HTMLElement;
      if (
        target.closest('button') ||
        target.closest('input') ||
        target.closest('[data-no-swipe]')
      )
        return;

      mouseDragRef.current = {
        isDown: true,
        startX: e.clientX,
        startY: e.clientY,
        startTime: Date.now(),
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
    },
    [file?.media_type, isStackExpanded, isVerticalScrollMode, prefs.swipeAxis]
  );

  const handleMouseMoveCarousel = useCallback(
    (e: React.MouseEvent) => {
      if (!mouseDragRef.current.isDown) return;
      const deltaX = e.clientX - mouseDragRef.current.startX;
      const deltaY = e.clientY - mouseDragRef.current.startY;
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
      isStackExpanded,
      isVerticalScrollMode,
      nextFile,
      prefs.swipeAxis,
      prevFile,
      scheduleCarouselTransform,
      targetNext,
      targetPrev,
    ]
  );

  const handleMouseUpCarousel = useCallback(() => {
    if (!mouseDragRef.current.isDown) return;
    mouseDragRef.current.isDown = false;
    if (!mouseDragRef.current.hasMoved) return;
    finishCarouselSwipe(Date.now() - mouseDragRef.current.startTime);
  }, [finishCarouselSwipe]);

  const handleDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      if (Date.now() - lastTouchEndTimeRef.current < 450) return;
      if (file?.media_type !== 'image' || mouseDragRef.current.hasMoved) return;
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('button') ||
        target?.closest('input') ||
        target?.closest('[data-no-swipe]')
      ) {
        return;
      }
      toggleDoubleTapZoom(e.clientX, e.clientY);
    },
    [file?.media_type, toggleDoubleTapZoom]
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
    handleMouseMoveCarousel,
    handleMouseUpCarousel,
    handleDoubleClick,
    handleVideoAreaClick,
    handleWheelNavigation,
    stopTouchPropagation,
  };
}
