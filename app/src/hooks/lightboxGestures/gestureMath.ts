import type { MediaFileItem } from '../../types.ts';
import type { ViewerPreferences } from '../useViewerPreferences.ts';
import {
  CAROUSEL_RUBBER_BAND_RESISTANCE,
  CAROUSEL_TRACK_GUTTER_PX,
  INTERACTIVE_GESTURE_SELECTOR,
  MAX_PINCH_SCALE,
  MIN_PINCH_SCALE,
  type CarouselSwipeOutcome,
  type LightboxSwipePlan,
  type SwipeAxis,
  type ZoomPanBounds,
  type ZoomPanRect,
  type ZoomPosition,
} from './types.ts';

export const isViewportPinchZoomed = (
  viewport?: Pick<VisualViewport, 'scale'> | null
): boolean => {
  const vp =
    viewport !== undefined
      ? viewport
      : typeof window !== 'undefined'
      ? window.visualViewport
      : null;
  return vp != null && Number.isFinite(vp.scale) && vp.scale > 1.05;
};

export const getSensitivityMultiplier = (
  sensitivity: ViewerPreferences['swipeSensitivity']
): number => {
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

export const isInteractiveGestureTarget = (target: EventTarget | null): boolean =>
  Boolean((target as HTMLElement | null)?.closest?.(INTERACTIVE_GESTURE_SELECTOR));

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
  axis: SwipeAxis;
  swipeAxis: ViewerPreferences['swipeAxis'];
  isStackExpanded: boolean;
  isVerticalScrollMode: boolean;
  prevFile: MediaFileItem | null;
  nextFile: MediaFileItem | null;
  targetPrev: MediaFileItem | null;
  targetNext: MediaFileItem | null;
}): LightboxSwipePlan => {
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
  if (
    !rect ||
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height) ||
    !Number.isFinite(clientX) ||
    !Number.isFinite(clientY) ||
    !Number.isFinite(skipSeconds) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    return null;
  }
  const relX = (clientX - rect.left) / rect.width;
  const relY = (clientY - rect.top) / rect.height;
  if (relX < 0 || relX > 1 || relY < 0 || relY > 1) return null;
  if (relX < 0.5) {
    return relY < 0.5 ? -skipSeconds : skipSeconds;
  }
  return null;
};

export function computeImageZoomPanBounds(options: {
  viewportWidth: number;
  viewportHeight: number;
  imageWidth?: number;
  imageHeight?: number;
  scale: number;
  rotation?: number;
}): ZoomPanBounds {
  const { viewportWidth, viewportHeight, imageWidth, imageHeight, scale, rotation = 0 } = options;
  if (
    !Number.isFinite(scale) ||
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    scale <= 1.0 ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return { maxOffsetX: 0, maxOffsetY: 0 };
  }
  const safeRotation = Number.isFinite(rotation) ? rotation : 0;
  const isQuarterTurn = Math.abs(safeRotation) % 180 !== 0;
  const hasImageSize =
    typeof imageWidth === 'number' &&
    Number.isFinite(imageWidth) &&
    imageWidth > 0 &&
    typeof imageHeight === 'number' &&
    Number.isFinite(imageHeight) &&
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
): ZoomPosition {
  const maxX =
    Number.isFinite(bounds.maxOffsetX) && bounds.maxOffsetX > 0 ? bounds.maxOffsetX : 0;
  const maxY =
    Number.isFinite(bounds.maxOffsetY) && bounds.maxOffsetY > 0 ? bounds.maxOffsetY : 0;
  const safeX = Number.isFinite(x) ? x : 0;
  const safeY = Number.isFinite(y) ? y : 0;
  const clampedX = Math.max(-maxX, Math.min(maxX, safeX));
  const clampedY = Math.max(-maxY, Math.min(maxY, safeY));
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
}): ZoomPosition {
  const { clientX, clientY, anchorRect, targetScale, bounds } = options;
  if (
    !Number.isFinite(targetScale) ||
    targetScale <= 1.0 ||
    !Number.isFinite(clientX) ||
    !Number.isFinite(clientY) ||
    !Number.isFinite(anchorRect.left) ||
    !Number.isFinite(anchorRect.top) ||
    !Number.isFinite(anchorRect.width) ||
    !Number.isFinite(anchorRect.height)
  ) {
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

export function computePinchScale(
  initialScale: number,
  initialDistance: number,
  currentDistance: number,
  minScale = MIN_PINCH_SCALE,
  maxScale = MAX_PINCH_SCALE
): number {
  const safeMin = Number.isFinite(minScale) ? minScale : MIN_PINCH_SCALE;
  const safeMax = Number.isFinite(maxScale) && maxScale >= safeMin ? maxScale : MAX_PINCH_SCALE;
  const fallbackScale = Number.isFinite(initialScale)
    ? Math.min(Math.max(initialScale, safeMin), safeMax)
    : safeMin;
  if (
    !Number.isFinite(initialScale) ||
    !Number.isFinite(initialDistance) ||
    !Number.isFinite(currentDistance) ||
    initialDistance <= 0
  ) {
    return fallbackScale;
  }
  const factor = currentDistance / initialDistance;
  return Math.min(Math.max(initialScale * factor, safeMin), safeMax);
}

export function computeCarouselRubberBandOffset(
  rawOffset: number,
  hasPrev: boolean,
  hasNext: boolean,
  resistance = CAROUSEL_RUBBER_BAND_RESISTANCE
): number {
  if (!Number.isFinite(rawOffset)) return 0;
  const safeResistance = Number.isFinite(resistance) ? resistance : CAROUSEL_RUBBER_BAND_RESISTANCE;
  if (rawOffset > 0 && !hasPrev) {
    return rawOffset * safeResistance;
  }
  if (rawOffset < 0 && !hasNext) {
    return rawOffset * safeResistance;
  }
  return rawOffset;
}

export function resolveCarouselSwipeOutcome(options: {
  currentOffset: number;
  trackSize: number;
  durationMs: number;
  sensitivity: ViewerPreferences['swipeSensitivity'];
  hasPrev: boolean;
  hasNext: boolean;
  gutter?: number;
}): CarouselSwipeOutcome {
  const {
    currentOffset,
    trackSize,
    durationMs,
    sensitivity,
    hasPrev,
    hasNext,
    gutter = CAROUSEL_TRACK_GUTTER_PX,
  } = options;
  const safeOffset = Number.isFinite(currentOffset) ? currentOffset : 0;
  const safeTrackSize = Number.isFinite(trackSize) && trackSize > 0 ? trackSize : 0;
  const safeDuration = Number.isFinite(durationMs) ? durationMs : Infinity;
  const safeGutter = Number.isFinite(gutter) ? gutter : CAROUSEL_TRACK_GUTTER_PX;
  const sens = getSensitivityMultiplier(sensitivity);
  const threshold = Math.min(Math.max(safeTrackSize * 0.18, 50), 160) * sens;
  const isFlick = safeDuration < 320 && Math.abs(safeOffset) > 30 * sens;

  if ((safeOffset < -threshold || (isFlick && safeOffset < 0)) && hasNext) {
    return {
      direction: 'next',
      commitDistance: -(safeTrackSize + safeGutter),
      threshold,
      isFlick,
    };
  }
  if ((safeOffset > threshold || (isFlick && safeOffset > 0)) && hasPrev) {
    return {
      direction: 'prev',
      commitDistance: safeTrackSize + safeGutter,
      threshold,
      isFlick,
    };
  }
  return {
    direction: 'snap-back',
    commitDistance: 0,
    threshold,
    isFlick,
  };
}

export function resolveEffectiveWheelDirection(
  deltaY: number,
  wheelDirection: ViewerPreferences['wheelDirection'],
  threshold = 55
): 'next' | 'prev' | null {
  if (!Number.isFinite(deltaY) || !Number.isFinite(threshold)) return null;
  const effectiveDeltaY = wheelDirection === 'inverted' ? -deltaY : deltaY;
  if (effectiveDeltaY > threshold) return 'next';
  if (effectiveDeltaY < -threshold) return 'prev';
  return null;
}
