import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';
import type { MediaFileItem } from '../../types.ts';
import type { ViewerPreferences } from '../useViewerPreferences.ts';
import {
  getSensitivityMultiplier,
  isViewportPinchZoomed,
  resolveCarouselSwipeOutcome,
  resolveEffectiveWheelDirection,
  resolveLightboxSwipePlan,
  shouldKeepStackExpandedOnNavigate,
} from './gestureMath.ts';
import {
  CAROUSEL_COMMIT_DURATION_MS,
  CAROUSEL_COMMIT_TRANSITION,
  CAROUSEL_SNAP_BACK_TRANSITION,
  ZOOM_ACTIVE_THRESHOLD,
  type SwipeAxis,
  type VerticalTouchState,
} from './types.ts';

export interface UseSwipeNavigationOptions {
  fileId: number | undefined;
  prefs: ViewerPreferences;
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
  carouselTrackRef: React.RefObject<HTMLDivElement | null>;
  liveScaleRef: React.RefObject<number>;
  handleNavigateWithClear: (targetFile: MediaFileItem) => void;
}

export function useSwipeNavigation({
  fileId,
  prefs,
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
  carouselTrackRef,
  liveScaleRef,
  handleNavigateWithClear,
}: UseSwipeNavigationOptions) {
  const swipeRafRef = useRef<number | null>(null);
  const isSwipeTrackActiveRef = useRef<boolean>(false);
  const activeSwipeAxisRef = useRef<SwipeAxis>(
    prefs.swipeAxis === 'horizontal' ? 'x' : 'y'
  );
  const currentSwipeOffsetRef = useRef<number>(0);
  const isSwipeNavigatingRef = useRef<boolean>(false);
  const swipeNavTimerRef = useRef<number | null>(null);
  const lastWheelTimeRef = useRef<number>(0);

  const verticalTouchRef = useRef<VerticalTouchState>({
    startX: 0,
    startY: 0,
    startTime: 0,
    startScrollTop: 0,
    isMultiTouch: false,
  });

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
  }, [carouselTrackRef]);

  const cancelSwipeRaf = useCallback(() => {
    if (swipeRafRef.current !== null) {
      cancelAnimationFrame(swipeRafRef.current);
      swipeRafRef.current = null;
    }
  }, []);

  const resetCarouselForFileChange = useCallback(() => {
    if (swipeNavTimerRef.current !== null) {
      window.clearTimeout(swipeNavTimerRef.current);
      swipeNavTimerRef.current = null;
    }
    cancelSwipeRaf();
    if (carouselTrackRef.current) {
      carouselTrackRef.current.style.transition = 'none';
      carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
    }
    currentSwipeOffsetRef.current = 0;
    isSwipeTrackActiveRef.current = false;
    isSwipeNavigatingRef.current = false;
  }, [cancelSwipeRaf, carouselTrackRef]);

  const snapBackCarousel = useCallback(() => {
    if (carouselTrackRef.current && currentSwipeOffsetRef.current !== 0) {
      carouselTrackRef.current.style.transition = CAROUSEL_SNAP_BACK_TRANSITION;
      carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
    }
    currentSwipeOffsetRef.current = 0;
    isSwipeTrackActiveRef.current = false;
  }, [carouselTrackRef]);

  useEffect(() => {
    return () => {
      if (swipeNavTimerRef.current !== null) {
        window.clearTimeout(swipeNavTimerRef.current);
      }
      cancelSwipeRaf();
    };
  }, [cancelSwipeRaf]);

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

      const currentIdx = stackSiblings.findIndex((s) => s.id === fileId);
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
      fileId,
      prefs.swipeSensitivity,
      nextFile,
      prevFile,
      navigateAcrossListFromStack,
    ]
  );

  const finishCarouselSwipe = useCallback(
    (durationMs: number) => {
      cancelSwipeRaf();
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
          carouselTrackRef.current.style.transition = CAROUSEL_COMMIT_TRANSITION;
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
          if (target.id === fileId) {
            currentSwipeOffsetRef.current = 0;
            if (carouselTrackRef.current) {
              carouselTrackRef.current.style.transition = 'none';
              carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
            }
            isSwipeNavigatingRef.current = false;
          }
        }, CAROUSEL_COMMIT_DURATION_MS);
      };

      const outcome = resolveCarouselSwipeOutcome({
        currentOffset,
        trackSize,
        durationMs,
        sensitivity: prefs.swipeSensitivity,
        hasPrev: Boolean(swipePlan.prev),
        hasNext: Boolean(swipePlan.next),
      });

      if (outcome.direction === 'next' && swipePlan.next) {
        commitSlide(swipePlan.next, outcome.commitDistance);
        return;
      }
      if (outcome.direction === 'prev' && swipePlan.prev) {
        commitSlide(swipePlan.prev, outcome.commitDistance);
        return;
      }

      if (carouselTrackRef.current) {
        carouselTrackRef.current.style.transition = CAROUSEL_SNAP_BACK_TRANSITION;
        carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
      }
      currentSwipeOffsetRef.current = 0;
    },
    [
      cancelSwipeRaf,
      carouselTrackRef,
      fileId,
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

  const handleWheelNavigation = useCallback(
    (e: React.WheelEvent) => {
      if (
        (isStackExpanded && isVerticalScrollMode) ||
        isBottomSheetOpen ||
        isViewportPinchZoomed() ||
        liveScaleRef.current > ZOOM_ACTIVE_THRESHOLD
      ) {
        return;
      }

      const now = Date.now();
      if (now - lastWheelTimeRef.current < 350) return;

      const direction = resolveEffectiveWheelDirection(e.deltaY, prefs.wheelDirection);
      if (direction === 'next' && targetNext) {
        lastWheelTimeRef.current = now;
        handleNavigateWithClear(targetNext);
      } else if (direction === 'prev' && targetPrev) {
        lastWheelTimeRef.current = now;
        handleNavigateWithClear(targetPrev);
      }
    },
    [
      handleNavigateWithClear,
      isBottomSheetOpen,
      isStackExpanded,
      isVerticalScrollMode,
      liveScaleRef,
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

  return {
    isSwipeTrackActiveRef,
    activeSwipeAxisRef,
    currentSwipeOffsetRef,
    isSwipeNavigatingRef,
    scheduleCarouselTransform,
    cancelSwipeRaf,
    resetCarouselForFileChange,
    snapBackCarousel,
    finishCarouselSwipe,
    handleVerticalTouchStart,
    handleVerticalTouchEnd,
    handleWheelNavigation,
    handleVerticalScrollWheel,
  };
}
