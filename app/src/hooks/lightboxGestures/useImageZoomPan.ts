import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import {
  clampImageZoomPosition,
  computeDoubleTapZoomPosition,
  computeImageZoomPanBounds,
} from './gestureMath.ts';
import {
  ZOOM_ACTIVE_THRESHOLD,
  ZOOM_TRANSITION,
  type ZoomPanBounds,
  type ZoomPosition,
} from './types.ts';

export interface UseImageZoomPanOptions {
  fileId: number | undefined;
  localRotation: number;
  isImageZoomable: boolean;
  isVideoPlayback: boolean;
  doubleTapZoomScale: number;
  carouselTrackRef: React.RefObject<HTMLDivElement | null>;
  imageStageRef: React.RefObject<HTMLDivElement | null>;
  zoomImgRef: React.RefObject<HTMLImageElement | null>;
  onCancelExternalRafsRef: React.RefObject<() => void>;
  onInterruptResetRef: React.RefObject<() => void>;
}

export function useImageZoomPan({
  fileId,
  localRotation,
  isImageZoomable,
  isVideoPlayback,
  doubleTapZoomScale,
  carouselTrackRef,
  imageStageRef,
  zoomImgRef,
  onCancelExternalRafsRef,
  onInterruptResetRef,
}: UseImageZoomPanOptions) {
  const [scale, setScale] = useState<number>(1);
  const [position, setPosition] = useState<ZoomPosition>({ x: 0, y: 0 });
  const [isZoomPanning, setIsZoomPanning] = useState<boolean>(false);

  const liveScaleRef = useRef<number>(1);
  const livePosRef = useRef<ZoomPosition>({ x: 0, y: 0 });
  const zoomRafRef = useRef<number | null>(null);
  const localRotationRef = useRef<number>(localRotation);
  localRotationRef.current = localRotation;

  const getZoomViewportRect = useCallback(
    () =>
      carouselTrackRef.current?.getBoundingClientRect() ??
      imageStageRef.current?.getBoundingClientRect() ??
      null,
    [carouselTrackRef, imageStageRef]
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
    [getZoomViewportRect, zoomImgRef]
  );

  const clampZoomPosition = useCallback(
    (x: number, y: number, targetScale: number) =>
      clampImageZoomPosition(x, y, getZoomPanBounds(targetScale)),
    [getZoomPanBounds]
  );

  const applyZoomDomStyle = useCallback(
    (withTransition: boolean) => {
      const img = zoomImgRef.current;
      if (!img) return;
      img.style.transition = withTransition ? ZOOM_TRANSITION : 'none';
      img.style.transform = `translate3d(${livePosRef.current.x}px, ${livePosRef.current.y}px, 0) scale(${liveScaleRef.current}) rotate(${localRotationRef.current}deg)`;
    },
    [zoomImgRef]
  );

  const scheduleZoomTransform = useCallback(() => {
    if (zoomRafRef.current !== null) return;
    zoomRafRef.current = requestAnimationFrame(() => {
      zoomRafRef.current = null;
      applyZoomDomStyle(false);
    });
  }, [applyZoomDomStyle]);

  const cancelZoomRaf = useCallback(() => {
    if (zoomRafRef.current !== null) {
      cancelAnimationFrame(zoomRafRef.current);
      zoomRafRef.current = null;
    }
  }, []);

  const resetZoom = useCallback(() => {
    cancelZoomRaf();
    onCancelExternalRafsRef.current();
    onInterruptResetRef.current();
    setIsZoomPanning(false);
    liveScaleRef.current = 1;
    livePosRef.current = { x: 0, y: 0 };
    applyZoomDomStyle(true);
    setScale(1);
    setPosition({ x: 0, y: 0 });
  }, [applyZoomDomStyle, cancelZoomRaf, onCancelExternalRafsRef, onInterruptResetRef]);

  const resetZoomForFileChange = useCallback(() => {
    cancelZoomRaf();
    setIsZoomPanning(false);
    liveScaleRef.current = 1;
    livePosRef.current = { x: 0, y: 0 };
    setScale(1);
    setPosition({ x: 0, y: 0 });
  }, [cancelZoomRaf]);

  const toggleDoubleTapZoom = useCallback(
    (clientX: number, clientY: number) => {
      if (!isImageZoomable) return;
      cancelZoomRaf();
      onCancelExternalRafsRef.current();
      if (liveScaleRef.current > ZOOM_ACTIVE_THRESHOLD || scale > ZOOM_ACTIVE_THRESHOLD) {
        liveScaleRef.current = 1;
        livePosRef.current = { x: 0, y: 0 };
        applyZoomDomStyle(true);
        setScale(1);
        setPosition({ x: 0, y: 0 });
        return;
      }
      const targetScale = doubleTapZoomScale;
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
      cancelZoomRaf,
      doubleTapZoomScale,
      getZoomPanBounds,
      getZoomViewportRect,
      isImageZoomable,
      onCancelExternalRafsRef,
      scale,
    ]
  );

  useEffect(() => {
    return () => {
      cancelZoomRaf();
    };
  }, [cancelZoomRaf]);

  useEffect(() => {
    if (
      !isImageZoomable &&
      (liveScaleRef.current > ZOOM_ACTIVE_THRESHOLD || scale > ZOOM_ACTIVE_THRESHOLD)
    ) {
      resetZoom();
    }
  }, [isImageZoomable, resetZoom, scale]);

  useEffect(() => {
    const reclampIfZoomed = () => {
      if (liveScaleRef.current <= ZOOM_ACTIVE_THRESHOLD) return;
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
  }, [applyZoomDomStyle, clampZoomPosition, fileId, imageStageRef, isVideoPlayback]);

  return {
    scale,
    setScale,
    position,
    setPosition,
    isZoomPanning,
    setIsZoomPanning,
    liveScaleRef,
    livePosRef,
    getZoomViewportRect,
    getZoomPanBounds,
    clampZoomPosition,
    applyZoomDomStyle,
    scheduleZoomTransform,
    cancelZoomRaf,
    resetZoom,
    resetZoomForFileChange,
    toggleDoubleTapZoom,
  };
}
