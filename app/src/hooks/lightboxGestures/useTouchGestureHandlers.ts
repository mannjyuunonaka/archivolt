import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import type { MediaFileItem } from '../../types.ts';
import type { ViewerPreferences } from '../useViewerPreferences.ts';
import {
  computeCarouselRubberBandOffset,
  computePinchScale,
  getSensitivityMultiplier,
  isInteractiveGestureTarget,
  isViewportPinchZoomed,
  isZoomPanGestureTap,
  resolveLightboxSwipePlan,
  resolveVideoDoubleTapSeekDelta,
  shouldKeepStackExpandedOnNavigate,
} from './gestureMath.ts';
import {
  ZOOM_ACTIVE_THRESHOLD,
  type PinchGestureState,
  type SwipeAxis,
  type TapRecord,
  type TouchTrackingState,
  type VideoTapState,
  type ZoomPosition,
} from './types.ts';

export interface UseTouchGestureHandlersOptions {
  fileId: number | undefined;
  prefs: ViewerPreferences;
  isImageZoomable: boolean;
  isVideoPlayback: boolean;
  isStackExpanded: boolean;
  setIsStackExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  isVerticalScrollMode: boolean;
  prevFile: MediaFileItem | null;
  nextFile: MediaFileItem | null;
  targetPrev: MediaFileItem | null;
  targetNext: MediaFileItem | null;
  isBottomSheetOpen: boolean;
  mediaStageRef: React.RefObject<HTMLDivElement | null>;
  imageStageRef: React.RefObject<HTMLDivElement | null>;
  carouselTrackRef: React.RefObject<HTMLDivElement | null>;
  liveScaleRef: React.MutableRefObject<number>;
  livePosRef: React.MutableRefObject<ZoomPosition>;
  touchRef: React.MutableRefObject<TouchTrackingState>;
  lastTouchEndTimeRef: React.MutableRefObject<number>;
  isSwipeTrackActiveRef: React.MutableRefObject<boolean>;
  activeSwipeAxisRef: React.MutableRefObject<SwipeAxis>;
  currentSwipeOffsetRef: React.MutableRefObject<number>;
  isSwipeNavigatingRef: React.MutableRefObject<boolean>;
  setScale: React.Dispatch<React.SetStateAction<number>>;
  setPosition: React.Dispatch<React.SetStateAction<ZoomPosition>>;
  clampZoomPosition: (x: number, y: number, targetScale: number) => ZoomPosition;
  applyZoomDomStyle: (withTransition: boolean) => void;
  scheduleZoomTransform: () => void;
  scheduleCarouselTransform: () => void;
  cancelPendingRafs: () => void;
  snapBackCarousel: () => void;
  finishCarouselSwipe: (durationMs: number) => void;
  toggleDoubleTapZoom: (clientX: number, clientY: number) => void;
  handleNavigateWithClear: (targetFile: MediaFileItem) => void;
  handleTogglePlay: () => void;
  onSkipVideoBySeconds?: (deltaSeconds: number) => void;
}

export function useTouchGestureHandlers({
  fileId,
  prefs,
  isImageZoomable,
  isVideoPlayback,
  isStackExpanded,
  setIsStackExpanded,
  isVerticalScrollMode,
  prevFile,
  nextFile,
  targetPrev,
  targetNext,
  isBottomSheetOpen,
  mediaStageRef,
  imageStageRef,
  carouselTrackRef,
  liveScaleRef,
  livePosRef,
  touchRef,
  lastTouchEndTimeRef,
  isSwipeTrackActiveRef,
  activeSwipeAxisRef,
  currentSwipeOffsetRef,
  isSwipeNavigatingRef,
  setScale,
  setPosition,
  clampZoomPosition,
  applyZoomDomStyle,
  scheduleZoomTransform,
  scheduleCarouselTransform,
  cancelPendingRafs,
  snapBackCarousel,
  finishCarouselSwipe,
  toggleDoubleTapZoom,
  handleNavigateWithClear,
  handleTogglePlay,
  onSkipVideoBySeconds,
}: UseTouchGestureHandlersOptions) {
  const [isTouching, setIsTouching] = useState<boolean>(false);

  const pinchRef = useRef<PinchGestureState>({
    initialDistance: 0,
    initialScale: 1,
    startX: 0,
    startY: 0,
    initialPos: { x: 0, y: 0 },
    midX: 0,
    midY: 0,
  });

  const lastTapRef = useRef<TapRecord>({ time: 0, x: 0, y: 0 });
  const lastVideoTapRef = useRef<VideoTapState>({
    time: 0,
    zoneDelta: 0,
    x: 0,
    y: 0,
    activeSeekChain: false,
  });
  const videoSingleTapTimerRef = useRef<number | null>(null);

  const touchMaxTravelRef = useRef<number>(0);
  const touchHadMultiTouchRef = useRef<boolean>(false);
  const isZoomTouchPanActiveRef = useRef<boolean>(false);
  const touchStartXRef = useRef<number>(0);
  const touchStartYRef = useRef<number>(0);
  const isSwipingCancelledRef = useRef<boolean>(false);
  const touchStartPos = useRef<{ x: number; y: number; time: number }>({ x: 0, y: 0, time: 0 });
  const lastTouchMovePos = useRef<ZoomPosition>({ x: 0, y: 0 });
  const isTouchMoved = useRef<boolean>(false);

  const clearVideoTapTimer = useCallback(() => {
    if (videoSingleTapTimerRef.current !== null) {
      window.clearTimeout(videoSingleTapTimerRef.current);
      videoSingleTapTimerRef.current = null;
    }
  }, []);

  const resetTouchForFileChange = useCallback(() => {
    isZoomTouchPanActiveRef.current = false;
    touchMaxTravelRef.current = 0;
    touchHadMultiTouchRef.current = false;
    setIsTouching(false);
  }, []);

  useEffect(() => {
    return () => {
      clearVideoTapTimer();
    };
  }, [clearVideoTapTimer]);

  useEffect(() => {
    clearVideoTapTimer();
    lastVideoTapRef.current = { time: 0, zoneDelta: 0, x: 0, y: 0, activeSeekChain: false };
    touchRef.current.isMultiTouch = false;
    touchRef.current.isTracking = false;
    touchStartXRef.current = 0;
    touchStartYRef.current = 0;
    isSwipingCancelledRef.current = false;
    isTouchMoved.current = false;
  }, [fileId, clearVideoTapTimer, touchRef]);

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
  }, [isBottomSheetOpen, fileId, mediaStageRef]);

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

      if (isImageZoomable && e.touches.length === 1 && liveScaleRef.current > ZOOM_ACTIVE_THRESHOLD) {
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
    [
      activeSwipeAxisRef,
      carouselTrackRef,
      currentSwipeOffsetRef,
      isBottomSheetOpen,
      isImageZoomable,
      isSwipeNavigatingRef,
      isSwipeTrackActiveRef,
      livePosRef,
      liveScaleRef,
      prefs.swipeAxis,
      touchRef,
    ]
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
          const nextScale = computePinchScale(
            pinchRef.current.initialScale,
            pinchRef.current.initialDistance,
            dist
          );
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
      if (isImageZoomable && e.touches.length === 1 && liveScaleRef.current > ZOOM_ACTIVE_THRESHOLD) {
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
        liveScaleRef.current <= ZOOM_ACTIVE_THRESHOLD &&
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
          currentSwipeOffsetRef.current = computeCarouselRubberBandOffset(
            rawOffset,
            Boolean(axisPlan.prev),
            Boolean(axisPlan.next)
          );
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
      activeSwipeAxisRef,
      clampZoomPosition,
      currentSwipeOffsetRef,
      isBottomSheetOpen,
      isImageZoomable,
      isStackExpanded,
      isSwipeNavigatingRef,
      isSwipeTrackActiveRef,
      isVerticalScrollMode,
      isVideoPlayback,
      livePosRef,
      liveScaleRef,
      nextFile,
      prefs.swipeAxis,
      prevFile,
      scheduleCarouselTransform,
      scheduleZoomTransform,
      targetNext,
      targetPrev,
      touchRef,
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
    if (liveScaleRef.current < ZOOM_ACTIVE_THRESHOLD) {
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
    snapBackCarousel();
    touchRef.current.isMultiTouch = false;
    touchRef.current.isTracking = false;
    isSwipingCancelledRef.current = true;
    isTouchMoved.current = true;
  }, [
    applyZoomDomStyle,
    cancelPendingRafs,
    clampZoomPosition,
    clearVideoTapTimer,
    livePosRef,
    liveScaleRef,
    setPosition,
    setScale,
    snapBackCarousel,
    touchRef,
  ]);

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
        if (isImageZoomable && e.touches.length === 1 && liveScaleRef.current > ZOOM_ACTIVE_THRESHOLD) {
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

        if (liveScaleRef.current < ZOOM_ACTIVE_THRESHOLD) {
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
        liveScaleRef.current <= ZOOM_ACTIVE_THRESHOLD &&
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
      imageStageRef,
      isBottomSheetOpen,
      isImageZoomable,
      isStackExpanded,
      isSwipeTrackActiveRef,
      isVerticalScrollMode,
      isVideoPlayback,
      lastTouchEndTimeRef,
      livePosRef,
      liveScaleRef,
      nextFile,
      onSkipVideoBySeconds,
      prefs.swipeAxis,
      prefs.swipeSensitivity,
      prevFile,
      setIsStackExpanded,
      setPosition,
      setScale,
      targetNext,
      targetPrev,
      toggleDoubleTapZoom,
      touchRef,
    ]
  );

  return {
    isTouching,
    resetTouchForFileChange,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
    handleTouchCancel,
  };
}
