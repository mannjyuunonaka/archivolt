import type React from 'react';
import type { MediaFileItem } from '../../types.ts';
import type { ViewerPreferences } from '../useViewerPreferences.ts';

export const ZOOM_TRANSITION = 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)';
export const CAROUSEL_SNAP_BACK_TRANSITION = 'transform 0.25s cubic-bezier(0.25, 1, 0.5, 1)';
export const CAROUSEL_COMMIT_TRANSITION = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
export const CAROUSEL_COMMIT_DURATION_MS = 220;
export const CAROUSEL_TRACK_GUTTER_PX = 32;
export const CAROUSEL_RUBBER_BAND_RESISTANCE = 0.32;
export const ZOOM_ACTIVE_THRESHOLD = 1.05;
export const MIN_PINCH_SCALE = 1.0;
export const MAX_PINCH_SCALE = 5.0;
export const INTERACTIVE_GESTURE_SELECTOR =
  'button, input, textarea, select, a, [data-no-swipe]';

export type SwipeAxis = 'x' | 'y';

export interface ZoomPosition {
  x: number;
  y: number;
}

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

export interface LightboxSwipePlan {
  allowX: boolean;
  allowY: boolean;
  prev: MediaFileItem | null;
  next: MediaFileItem | null;
  exitStack: boolean;
}

export interface CarouselSwipeOutcome {
  direction: 'next' | 'prev' | 'snap-back';
  commitDistance: number;
  threshold: number;
  isFlick: boolean;
}

export interface UseLightboxGesturesOptions {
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

export interface LightboxGestureDomRefs {
  mediaStageRef: React.RefObject<HTMLDivElement | null>;
  imageStageRef: React.RefObject<HTMLDivElement | null>;
  carouselTrackRef: React.RefObject<HTMLDivElement | null>;
  zoomImgRef: React.RefObject<HTMLImageElement | null>;
}

export interface PinchGestureState {
  initialDistance: number;
  initialScale: number;
  startX: number;
  startY: number;
  initialPos: ZoomPosition;
  midX: number;
  midY: number;
}

export interface TapRecord {
  time: number;
  x: number;
  y: number;
}

export interface VideoTapState {
  time: number;
  zoneDelta: number;
  x: number;
  y: number;
  activeSeekChain: boolean;
}

export interface MouseDragState {
  isDown: boolean;
  mode: 'carousel' | 'pan';
  startX: number;
  startY: number;
  startTime: number;
  initialPos: ZoomPosition;
  hasMoved: boolean;
  lockedAxis: SwipeAxis | null;
}

export interface TouchTrackingState {
  startX: number;
  startY: number;
  diffX: number;
  diffY: number;
  startTime: number;
  isMultiTouch: boolean;
  isTracking: boolean;
}

export interface VerticalTouchState {
  startX: number;
  startY: number;
  startTime: number;
  startScrollTop: number;
  isMultiTouch: boolean;
}
