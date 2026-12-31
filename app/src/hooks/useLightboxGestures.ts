import { useCallback, useLayoutEffect, useRef } from 'react';
import type {
  TouchTrackingState,
  UseLightboxGesturesOptions,
  ZoomPanBounds,
  ZoomPanRect,
} from './lightboxGestures/types.ts';
import {
  clampImageZoomPosition,
  computeDoubleTapZoomPosition,
  computeImageZoomPanBounds,
  isZoomPanGestureTap,
  resolveLightboxGalleryIndex,
  resolveLightboxSwipePlan,
  resolveNextDoubleClickSuppression,
  resolveVideoDoubleTapSeekDelta,
  shouldKeepStackExpandedOnNavigate,
} from './lightboxGestures/gestureMath.ts';
import { useImageZoomPan } from './lightboxGestures/useImageZoomPan.ts';
import { useSwipeNavigation } from './lightboxGestures/useSwipeNavigation.ts';
import { useTouchGestureHandlers } from './lightboxGestures/useTouchGestureHandlers.ts';
import { useMouseGestureHandlers } from './lightboxGestures/useMouseGestureHandlers.ts';

export type { ZoomPanRect, ZoomPanBounds };
export {
  resolveLightboxGalleryIndex,
  resolveLightboxSwipePlan,
  shouldKeepStackExpandedOnNavigate,
  resolveVideoDoubleTapSeekDelta,
  computeImageZoomPanBounds,
  clampImageZoomPosition,
  computeDoubleTapZoomPosition,
  isZoomPanGestureTap,
  resolveNextDoubleClickSuppression,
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
  handleTogglePlay,
  onSkipVideoBySeconds,
}: UseLightboxGesturesOptions) {
  const isImageZoomable = Boolean(
    file?.media_type === 'image' &&
      !isVideoPlayback &&
      !(isStackExpanded && isVerticalScrollMode)
  );

  const mediaStageRef = useRef<HTMLDivElement | null>(null);
  const imageStageRef = useRef<HTMLDivElement | null>(null);
  const carouselTrackRef = useRef<HTMLDivElement | null>(null);
  const zoomImgRef = useRef<HTMLImageElement | null>(null);

  const touchRef = useRef<TouchTrackingState>({
    startX: 0,
    startY: 0,
    diffX: 0,
    diffY: 0,
    startTime: 0,
    isMultiTouch: false,
    isTracking: false,
  });
  const lastTouchEndTimeRef = useRef<number>(0);

  const cancelExternalRafsRef = useRef<() => void>(() => {});
  const interruptResetRef = useRef<() => void>(() => {});

  const zoomPan = useImageZoomPan({
    fileId: file?.id,
    localRotation,
    isImageZoomable,
    isVideoPlayback,
    doubleTapZoomScale: prefs.doubleTapZoomScale,
    carouselTrackRef,
    imageStageRef,
    zoomImgRef,
    onCancelExternalRafsRef: cancelExternalRafsRef,
    onInterruptResetRef: interruptResetRef,
  });

  const swipe = useSwipeNavigation({
    fileId: file?.id,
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
    liveScaleRef: zoomPan.liveScaleRef,
    handleNavigateWithClear,
  });

  const cancelPendingRafs = useCallback(() => {
    zoomPan.cancelZoomRaf();
    swipe.cancelSwipeRaf();
  }, [zoomPan.cancelZoomRaf, swipe.cancelSwipeRaf]);

  const touch = useTouchGestureHandlers({
    fileId: file?.id,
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
    liveScaleRef: zoomPan.liveScaleRef,
    livePosRef: zoomPan.livePosRef,
    touchRef,
    lastTouchEndTimeRef,
    isSwipeTrackActiveRef: swipe.isSwipeTrackActiveRef,
    activeSwipeAxisRef: swipe.activeSwipeAxisRef,
    currentSwipeOffsetRef: swipe.currentSwipeOffsetRef,
    isSwipeNavigatingRef: swipe.isSwipeNavigatingRef,
    setScale: zoomPan.setScale,
    setPosition: zoomPan.setPosition,
    clampZoomPosition: zoomPan.clampZoomPosition,
    applyZoomDomStyle: zoomPan.applyZoomDomStyle,
    scheduleZoomTransform: zoomPan.scheduleZoomTransform,
    scheduleCarouselTransform: swipe.scheduleCarouselTransform,
    cancelPendingRafs,
    snapBackCarousel: swipe.snapBackCarousel,
    finishCarouselSwipe: swipe.finishCarouselSwipe,
    toggleDoubleTapZoom: zoomPan.toggleDoubleTapZoom,
    handleNavigateWithClear,
    handleTogglePlay,
    onSkipVideoBySeconds,
  });

  const mouse = useMouseGestureHandlers({
    prefs,
    isImageZoomable,
    isStackExpanded,
    isVerticalScrollMode,
    prevFile,
    nextFile,
    targetPrev,
    targetNext,
    carouselTrackRef,
    liveScaleRef: zoomPan.liveScaleRef,
    livePosRef: zoomPan.livePosRef,
    touchRef,
    lastTouchEndTimeRef,
    activeSwipeAxisRef: swipe.activeSwipeAxisRef,
    currentSwipeOffsetRef: swipe.currentSwipeOffsetRef,
    isSwipeNavigatingRef: swipe.isSwipeNavigatingRef,
    setPosition: zoomPan.setPosition,
    setIsZoomPanning: zoomPan.setIsZoomPanning,
    clampZoomPosition: zoomPan.clampZoomPosition,
    applyZoomDomStyle: zoomPan.applyZoomDomStyle,
    scheduleZoomTransform: zoomPan.scheduleZoomTransform,
    scheduleCarouselTransform: swipe.scheduleCarouselTransform,
    cancelPendingRafs,
    finishCarouselSwipe: swipe.finishCarouselSwipe,
    toggleDoubleTapZoom: zoomPan.toggleDoubleTapZoom,
    handleTogglePlay,
  });

  cancelExternalRafsRef.current = swipe.cancelSwipeRaf;
  interruptResetRef.current = mouse.cancelMouseDrag;

  useLayoutEffect(() => {
    swipe.resetCarouselForFileChange();
    mouse.resetMouseForFileChange();
    zoomPan.resetZoomForFileChange();
    touch.resetTouchForFileChange();
  }, [
    file?.id,
    mouse.resetMouseForFileChange,
    swipe.resetCarouselForFileChange,
    touch.resetTouchForFileChange,
    zoomPan.resetZoomForFileChange,
  ]);

  return {
    scale: zoomPan.scale,
    setScale: zoomPan.setScale,
    position: zoomPan.position,
    setPosition: zoomPan.setPosition,
    isTouching: touch.isTouching,
    isZoomPanning: zoomPan.isZoomPanning,
    resetZoom: zoomPan.resetZoom,
    mediaStageRef,
    imageStageRef,
    carouselTrackRef,
    zoomImgRef,
    handleVerticalTouchStart: swipe.handleVerticalTouchStart,
    handleVerticalTouchEnd: swipe.handleVerticalTouchEnd,
    handleVerticalScrollWheel: swipe.handleVerticalScrollWheel,
    handleTouchStart: touch.handleTouchStart,
    handleTouchMove: touch.handleTouchMove,
    handleTouchEnd: touch.handleTouchEnd,
    handleTouchCancel: touch.handleTouchCancel,
    handleMouseDownCarousel: mouse.handleMouseDownCarousel,
    handleDoubleClick: mouse.handleDoubleClick,
    handleVideoAreaClick: mouse.handleVideoAreaClick,
    handleWheelNavigation: swipe.handleWheelNavigation,
    stopTouchPropagation: mouse.stopTouchPropagation,
  };
}
