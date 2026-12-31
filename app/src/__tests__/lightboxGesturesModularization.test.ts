import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import * as useLightboxGesturesModule from '../hooks/useLightboxGestures.ts';
import {
  resolveLightboxGalleryIndex,
  resolveLightboxSwipePlan,
  shouldKeepStackExpandedOnNavigate,
  resolveVideoDoubleTapSeekDelta,
  computeImageZoomPanBounds,
  clampImageZoomPosition,
  computeDoubleTapZoomPosition,
  isZoomPanGestureTap,
  resolveNextDoubleClickSuppression,
  useLightboxGestures,
  type ZoomPanRect,
  type ZoomPanBounds,
} from '../hooks/useLightboxGestures.ts';
import * as gestureMath from '../hooks/lightboxGestures/gestureMath.ts';
import {
  computePinchScale,
  computeCarouselRubberBandOffset,
  getSensitivityMultiplier,
  isViewportPinchZoomed,
  resolveCarouselSwipeOutcome,
  resolveEffectiveWheelDirection,
} from '../hooks/lightboxGestures/gestureMath.ts';
import type { MediaFileItem } from '../types.ts';

function makeMediaFile(
  overrides: Partial<MediaFileItem> & { id: number; filename: string }
): MediaFileItem {
  return {
    folder_id: 1,
    relative_path: overrides.filename,
    ext: '.jpg',
    media_type: 'image',
    file_size: 1024,
    file_hash: `hash_${overrides.id}`,
    width: 1200,
    height: 800,
    aspect_ratio: 1.5,
    duration: 0,
    thumbnail_path: null,
    preview_path: null,
    taken_at: '2026-01-01T00:00:00Z',
    mtime: 1700000000000,
    rating: 0,
    is_favorite: 0,
    notes: '',
    is_deleted: 0,
    deleted_at: null,
    created_at: '2026-01-01T00:00:00Z',
    tags: [],
    ...overrides,
  };
}

describe('Lightbox Gestures Modularization — Zoom/Pan Bounds & Clamping', () => {
  it('returns zero bounds when scale <= 1 or viewport dimensions are non-positive', () => {
    expect(
      computeImageZoomPanBounds({ viewportWidth: 1000, viewportHeight: 800, scale: 1 })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 0 });
    expect(
      computeImageZoomPanBounds({ viewportWidth: 1000, viewportHeight: 800, scale: 0.5 })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 0 });
    expect(
      computeImageZoomPanBounds({ viewportWidth: 1000, viewportHeight: 800, scale: -2 })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 0 });
    expect(
      computeImageZoomPanBounds({ viewportWidth: 0, viewportHeight: 800, scale: 2.5 })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 0 });
    expect(
      computeImageZoomPanBounds({ viewportWidth: 1000, viewportHeight: 0, scale: 2.5 })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 0 });
    expect(
      computeImageZoomPanBounds({ viewportWidth: -400, viewportHeight: -300, scale: 2 })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 0 });
  });

  it('computes accurate pan bounds for wide, tall, fallback, and rotated images', () => {
    // Wide panoramic image inside 1000x800 viewport at 2x
    expect(
      computeImageZoomPanBounds({
        viewportWidth: 1000,
        viewportHeight: 800,
        imageWidth: 1000,
        imageHeight: 300,
        scale: 2,
      })
    ).toEqual({ maxOffsetX: 500, maxOffsetY: 0 });

    // Tall portrait image inside 1000x800 viewport at 2x
    expect(
      computeImageZoomPanBounds({
        viewportWidth: 1000,
        viewportHeight: 800,
        imageWidth: 350,
        imageHeight: 800,
        scale: 2,
      })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 400 });

    // Quarter-turn rotations (90 / -90 / 270) swap imageWidth & imageHeight
    const rot90 = computeImageZoomPanBounds({
      viewportWidth: 1000,
      viewportHeight: 800,
      imageWidth: 350,
      imageHeight: 800,
      scale: 2,
      rotation: 90,
    });
    expect(rot90).toEqual({ maxOffsetX: 300, maxOffsetY: 0 });

    const rotNeg90 = computeImageZoomPanBounds({
      viewportWidth: 1000,
      viewportHeight: 800,
      imageWidth: 350,
      imageHeight: 800,
      scale: 2,
      rotation: -90,
    });
    expect(rotNeg90).toEqual(rot90);

    // Half-turn (180) keeps orientation
    expect(
      computeImageZoomPanBounds({
        viewportWidth: 1000,
        viewportHeight: 800,
        imageWidth: 350,
        imageHeight: 800,
        scale: 2,
        rotation: 180,
      })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 400 });

    // Missing or zero image dimensions fall back to viewport size
    expect(
      computeImageZoomPanBounds({
        viewportWidth: 1000,
        viewportHeight: 600,
        imageWidth: 0,
        imageHeight: 400,
        scale: 2,
      })
    ).toEqual({ maxOffsetX: 500, maxOffsetY: 300 });
  });

  it('guards against NaN and Infinity in bounds and position clamping', () => {
    expect(
      computeImageZoomPanBounds({
        viewportWidth: Number.NaN,
        viewportHeight: 800,
        scale: 2,
      })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 0 });

    expect(
      computeImageZoomPanBounds({
        viewportWidth: 1000,
        viewportHeight: 800,
        scale: Number.NaN,
      })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 0 });

    expect(
      computeImageZoomPanBounds({
        viewportWidth: 1000,
        viewportHeight: 800,
        imageWidth: Number.NaN,
        imageHeight: 600,
        scale: 2,
        rotation: Number.NaN,
      })
    ).toEqual({ maxOffsetX: 500, maxOffsetY: 400 });

    expect(
      computeImageZoomPanBounds({
        viewportWidth: Number.POSITIVE_INFINITY,
        viewportHeight: 800,
        scale: 2,
      })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 0 });

    // Clamping NaN/Infinity coordinates and invalid bounds
    expect(clampImageZoomPosition(Number.NaN, Number.POSITIVE_INFINITY, { maxOffsetX: 200, maxOffsetY: 150 })).toEqual({
      x: 0,
      y: 0,
    });
    expect(clampImageZoomPosition(50, -50, { maxOffsetX: Number.NaN, maxOffsetY: -10 })).toEqual({
      x: 0,
      y: 0,
    });

    // Normalizes -0 to +0
    const zeroed = clampImageZoomPosition(-0, -0, { maxOffsetX: 0, maxOffsetY: 0 });
    expect(Object.is(zeroed.x, 0)).toBe(true);
    expect(Object.is(zeroed.y, 0)).toBe(true);
  });
});

describe('Lightbox Gestures Modularization — Double-Tap Zoom, Tap Thresholds & Double-Click Suppression', () => {
  it('anchors double-tap zoom around tapped point and clamps within bounds', () => {
    const anchorRect: ZoomPanRect = { left: 100, top: 50, width: 800, height: 600 };
    const bounds: ZoomPanBounds = { maxOffsetX: 400, maxOffsetY: 300 };

    // Center tap stays centered
    expect(
      computeDoubleTapZoomPosition({
        clientX: 500,
        clientY: 350,
        anchorRect,
        targetScale: 2.5,
        bounds,
      })
    ).toEqual({ x: 0, y: 0 });

    // Off-center tap shifts opposite direction by (targetScale - 1)
    expect(
      computeDoubleTapZoomPosition({
        clientX: 600, // dx = +100
        clientY: 250, // dy = -100
        anchorRect,
        targetScale: 2,
        bounds,
      })
    ).toEqual({ x: -100, y: 100 });

    // Extreme corner tap gets clamped to bounds
    expect(
      computeDoubleTapZoomPosition({
        clientX: 900, // dx = +400 -> -800 unclamped at 3x
        clientY: 50, // dy = -300 -> +600 unclamped at 3x
        anchorRect,
        targetScale: 3,
        bounds,
      })
    ).toEqual({ x: -400, y: 300 });

    // Scale <= 1 or NaN resets to origin
    expect(
      computeDoubleTapZoomPosition({
        clientX: 700,
        clientY: 400,
        anchorRect,
        targetScale: 1,
        bounds,
      })
    ).toEqual({ x: 0, y: 0 });
    expect(
      computeDoubleTapZoomPosition({
        clientX: Number.NaN,
        clientY: 400,
        anchorRect,
        targetScale: 2,
        bounds,
      })
    ).toEqual({ x: 0, y: 0 });
  });

  it('enforces exact tap-vs-drag thresholds in isZoomPanGestureTap', () => {
    // Just inside all thresholds
    expect(
      isZoomPanGestureTap({
        isControlTap: false,
        hadMultiTouch: false,
        maxTravel: 9.99,
        absDeltaX: 11.99,
        absDeltaY: 11.99,
        durationMs: 319,
      })
    ).toBe(true);

    // Exact boundary values fail (strict `<`)
    expect(
      isZoomPanGestureTap({
        isControlTap: false,
        hadMultiTouch: false,
        maxTravel: 10,
        absDeltaX: 0,
        absDeltaY: 0,
        durationMs: 100,
      })
    ).toBe(false);
    expect(
      isZoomPanGestureTap({
        isControlTap: false,
        hadMultiTouch: false,
        maxTravel: 5,
        absDeltaX: 12,
        absDeltaY: 0,
        durationMs: 100,
      })
    ).toBe(false);
    expect(
      isZoomPanGestureTap({
        isControlTap: false,
        hadMultiTouch: false,
        maxTravel: 5,
        absDeltaX: 0,
        absDeltaY: 12,
        durationMs: 100,
      })
    ).toBe(false);
    expect(
      isZoomPanGestureTap({
        isControlTap: false,
        hadMultiTouch: false,
        maxTravel: 5,
        absDeltaX: 2,
        absDeltaY: 2,
        durationMs: 320,
      })
    ).toBe(false);
    expect(
      isZoomPanGestureTap({
        isControlTap: true,
        hadMultiTouch: false,
        maxTravel: 0,
        absDeltaX: 0,
        absDeltaY: 0,
        durationMs: 50,
      })
    ).toBe(false);
    expect(
      isZoomPanGestureTap({
        isControlTap: false,
        hadMultiTouch: true,
        maxTravel: 0,
        absDeltaX: 0,
        absDeltaY: 0,
        durationMs: 50,
      })
    ).toBe(false);
  });

  it('handles double-click suppression timing windows accurately', () => {
    expect(
      resolveNextDoubleClickSuppression({
        prevClickWasDrag: false,
        currentWasDrag: true,
        elapsedSinceLastDragMs: Number.POSITIVE_INFINITY,
      })
    ).toEqual({ suppressDoubleClick: true, nextPrevClickWasDrag: true });

    // 599ms after drag: suppressed and resets flag
    expect(
      resolveNextDoubleClickSuppression({
        prevClickWasDrag: true,
        currentWasDrag: false,
        elapsedSinceLastDragMs: 599,
      })
    ).toEqual({ suppressDoubleClick: true, nextPrevClickWasDrag: false });

    // 600ms after drag: NOT suppressed
    expect(
      resolveNextDoubleClickSuppression({
        prevClickWasDrag: true,
        currentWasDrag: false,
        elapsedSinceLastDragMs: 600,
      })
    ).toEqual({ suppressDoubleClick: false, nextPrevClickWasDrag: false });

    // Clean click with no prior drag
    expect(
      resolveNextDoubleClickSuppression({
        prevClickWasDrag: false,
        currentWasDrag: false,
        elapsedSinceLastDragMs: 100,
      })
    ).toEqual({ suppressDoubleClick: false, nextPrevClickWasDrag: false });
  });
});

describe('Lightbox Gestures Modularization — Swipe Navigation, Stack Expansion & Pinch/Wheel Math', () => {
  const prevGallery = makeMediaFile({ id: 1, filename: 'prev.jpg' });
  const nextGallery = makeMediaFile({ id: 2, filename: 'next.jpg' });
  const prevSibling = makeMediaFile({ id: 10, filename: 's1.jpg', stack_id: 50, stack_count: 3 });
  const nextSibling = makeMediaFile({ id: 11, filename: 's2.jpg', stack_id: 50, stack_count: 3 });

  it('resolves gallery index directly, by stack_id fallback, or returns -1', () => {
    const gallery = [
      makeMediaFile({ id: 1, filename: 'a.jpg' }),
      makeMediaFile({ id: 2, filename: 'cover.jpg', stack_id: 77, stack_count: 4 }),
    ];
    expect(resolveLightboxGalleryIndex(gallery, gallery[0])).toBe(0);
    expect(
      resolveLightboxGalleryIndex(
        gallery,
        makeMediaFile({ id: 999, filename: 'inner.jpg', stack_id: 77, stack_count: 4 })
      )
    ).toBe(1);
    expect(resolveLightboxGalleryIndex(gallery, null)).toBe(-1);
    expect(resolveLightboxGalleryIndex([], gallery[0])).toBe(-1);
    expect(
      resolveLightboxGalleryIndex(gallery, makeMediaFile({ id: 555, filename: 'orphan.jpg' }))
    ).toBe(-1);
  });

  it('plans swipe navigation across horizontal, vertical, both, stack-expanded, and vertical-scroll modes', () => {
    // Stack expanded (non-vertical scroll): X exits stack to gallery prev/next; Y moves within stack siblings
    expect(
      resolveLightboxSwipePlan({
        axis: 'x',
        swipeAxis: 'vertical',
        isStackExpanded: true,
        isVerticalScrollMode: false,
        prevFile: prevGallery,
        nextFile: nextGallery,
        targetPrev: prevSibling,
        targetNext: nextSibling,
      })
    ).toEqual({
      allowX: true,
      allowY: true,
      prev: prevGallery,
      next: nextGallery,
      exitStack: true,
    });

    expect(
      resolveLightboxSwipePlan({
        axis: 'y',
        swipeAxis: 'horizontal',
        isStackExpanded: true,
        isVerticalScrollMode: false,
        prevFile: prevGallery,
        nextFile: nextGallery,
        targetPrev: prevSibling,
        targetNext: nextSibling,
      })
    ).toEqual({
      allowX: true,
      allowY: true,
      prev: prevSibling,
      next: nextSibling,
      exitStack: false,
    });

    // Stack expanded IN vertical scroll mode falls back to standard swipeAxis rules
    expect(
      resolveLightboxSwipePlan({
        axis: 'x',
        swipeAxis: 'horizontal',
        isStackExpanded: true,
        isVerticalScrollMode: true,
        prevFile: prevGallery,
        nextFile: nextGallery,
        targetPrev: prevSibling,
        targetNext: nextSibling,
      })
    ).toEqual({
      allowX: true,
      allowY: false,
      prev: prevSibling,
      next: nextSibling,
      exitStack: false,
    });

    // Collapsed + swipeAxis='both'
    expect(
      resolveLightboxSwipePlan({
        axis: 'y',
        swipeAxis: 'both',
        isStackExpanded: false,
        isVerticalScrollMode: false,
        prevFile: prevGallery,
        nextFile: nextGallery,
        targetPrev: prevGallery,
        targetNext: nextGallery,
      })
    ).toEqual({
      allowX: true,
      allowY: true,
      prev: prevGallery,
      next: nextGallery,
      exitStack: false,
    });
  });

  it('decides stack expansion persistence on navigation for all edge cases', () => {
    expect(
      shouldKeepStackExpandedOnNavigate(
        true,
        makeMediaFile({ id: 20, filename: 'multi.jpg', stack_id: 9, stack_count: 2 })
      )
    ).toBe(true);
    expect(
      shouldKeepStackExpandedOnNavigate(
        true,
        makeMediaFile({ id: 21, filename: 'unknown.jpg', stack_id: 9 })
      )
    ).toBe(true);
    expect(
      shouldKeepStackExpandedOnNavigate(
        true,
        makeMediaFile({ id: 22, filename: 'single.jpg', stack_id: 9, stack_count: 1 })
      )
    ).toBe(false);
    expect(
      shouldKeepStackExpandedOnNavigate(
        true,
        makeMediaFile({ id: 23, filename: 'zero.jpg', stack_id: 9, stack_count: 0 })
      )
    ).toBe(false);
    expect(
      shouldKeepStackExpandedOnNavigate(true, makeMediaFile({ id: 24, filename: 'plain.jpg' }))
    ).toBe(false);
    expect(
      shouldKeepStackExpandedOnNavigate(
        false,
        makeMediaFile({ id: 25, filename: 'multi.jpg', stack_id: 9, stack_count: 5 })
      )
    ).toBe(false);
    expect(shouldKeepStackExpandedOnNavigate(true, null)).toBe(false);
  });

  it('computes pinch zoom scale, carousel rubber-band, swipe outcome, wheel direction, and viewport pinch state', () => {
    // Pinch zoom clamping [1, 5] + invalid guards
    expect(computePinchScale(1, 100, 250)).toBe(2.5);
    expect(computePinchScale(2, 100, 500)).toBe(5);
    expect(computePinchScale(1.5, 100, 10)).toBe(1);
    expect(computePinchScale(2, 0, 200)).toBe(2);
    expect(computePinchScale(Number.NaN, 100, 200)).toBe(1);

    // Rubber-band resistance when hitting ends
    expect(computeCarouselRubberBandOffset(100, true, true)).toBe(100);
    expect(computeCarouselRubberBandOffset(100, false, true)).toBeCloseTo(32);
    expect(computeCarouselRubberBandOffset(-100, true, false)).toBeCloseTo(-32);
    expect(computeCarouselRubberBandOffset(Number.NaN, true, true)).toBe(0);

    // Sensitivity multipliers
    expect(getSensitivityMultiplier('sensitive')).toBe(0.72);
    expect(getSensitivityMultiplier('normal')).toBe(1.0);
    expect(getSensitivityMultiplier('firm')).toBe(1.35);

    // Carousel swipe outcomes: threshold commit, flick commit, snap-back, missing target
    const slowNext = resolveCarouselSwipeOutcome({
      currentOffset: -180,
      trackSize: 1000,
      durationMs: 600,
      sensitivity: 'normal',
      hasPrev: true,
      hasNext: true,
    });
    expect(slowNext.direction).toBe('next');
    expect(slowNext.commitDistance).toBe(-1032);
    expect(slowNext.isFlick).toBe(false);

    const fastFlickPrev = resolveCarouselSwipeOutcome({
      currentOffset: 35,
      trackSize: 1000,
      durationMs: 120,
      sensitivity: 'normal',
      hasPrev: true,
      hasNext: true,
    });
    expect(fastFlickPrev.direction).toBe('prev');
    expect(fastFlickPrev.commitDistance).toBe(1032);
    expect(fastFlickPrev.isFlick).toBe(true);

    const missingPrevSnapBack = resolveCarouselSwipeOutcome({
      currentOffset: 250,
      trackSize: 1000,
      durationMs: 100,
      sensitivity: 'sensitive',
      hasPrev: false,
      hasNext: true,
    });
    expect(missingPrevSnapBack.direction).toBe('snap-back');
    expect(missingPrevSnapBack.commitDistance).toBe(0);

    // Wheel direction
    expect(resolveEffectiveWheelDirection(60, 'normal')).toBe('next');
    expect(resolveEffectiveWheelDirection(-60, 'normal')).toBe('prev');
    expect(resolveEffectiveWheelDirection(55, 'normal')).toBeNull();
    expect(resolveEffectiveWheelDirection(60, 'inverted')).toBe('prev');
    expect(resolveEffectiveWheelDirection(-60, 'inverted')).toBe('next');
    expect(resolveEffectiveWheelDirection(Number.NaN, 'normal')).toBeNull();

    // VisualViewport pinch check
    expect(isViewportPinchZoomed(null)).toBe(false);
    expect(isViewportPinchZoomed({ scale: 1.05 })).toBe(false);
    expect(isViewportPinchZoomed({ scale: 1.06 })).toBe(true);
    expect(isViewportPinchZoomed({ scale: Number.NaN })).toBe(false);
  });
});

describe('Lightbox Gestures Modularization — Video 4-Zone Double-Tap +/-10s Seek', () => {
  const rect = { left: 100, top: 200, width: 400, height: 600 };

  it('maps left-top to -10s, left-bottom to +10s, and right half / out-of-bounds to null', () => {
    // Exact corners inside rect
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 100, clientY: 200, rect })).toBe(-10);
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 299.9, clientY: 499.9, rect })).toBe(-10);
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 100, clientY: 500, rect })).toBe(10);
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 299.9, clientY: 800, rect })).toBe(10);

    // Midline relX === 0.5 belongs to right half -> null
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 300, clientY: 250, rect })).toBeNull();
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 300, clientY: 750, rect })).toBeNull();
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 500, clientY: 500, rect })).toBeNull();

    // Outside rect boundaries
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 99.9, clientY: 300, rect })).toBeNull();
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 500.1, clientY: 300, rect })).toBeNull();
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 200, clientY: 199.9, rect })).toBeNull();
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 200, clientY: 800.1, rect })).toBeNull();

    // Custom skipSeconds
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 150, clientY: 250, rect, skipSeconds: 15 })).toBe(-15);
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 150, clientY: 650, rect, skipSeconds: 15 })).toBe(15);

    // Null, zero-size, negative-size, and NaN guards
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 150, clientY: 250, rect: null })).toBeNull();
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 150, clientY: 250, rect: undefined })).toBeNull();
    expect(
      resolveVideoDoubleTapSeekDelta({
        clientX: 0,
        clientY: 0,
        rect: { left: 0, top: 0, width: 0, height: 600 },
      })
    ).toBeNull();
    expect(
      resolveVideoDoubleTapSeekDelta({
        clientX: Number.NaN,
        clientY: 250,
        rect,
      })
    ).toBeNull();
  });
});

describe('Lightbox Gestures Modularization — Public Export Contract & Acyclic DAG', () => {
  it('re-exports all 12 public symbols verbatim from useLightboxGestures.ts', () => {
    // 10 runtime exports (plus 2 compile-time type exports ZoomPanRect & ZoomPanBounds verified above)
    expect(Object.keys(useLightboxGesturesModule).sort()).toEqual([
      'clampImageZoomPosition',
      'computeDoubleTapZoomPosition',
      'computeImageZoomPanBounds',
      'isZoomPanGestureTap',
      'resolveLightboxGalleryIndex',
      'resolveLightboxSwipePlan',
      'resolveNextDoubleClickSuppression',
      'resolveVideoDoubleTapSeekDelta',
      'shouldKeepStackExpandedOnNavigate',
      'useLightboxGestures',
    ]);

    expect(resolveLightboxGalleryIndex).toBe(gestureMath.resolveLightboxGalleryIndex);
    expect(resolveLightboxSwipePlan).toBe(gestureMath.resolveLightboxSwipePlan);
    expect(shouldKeepStackExpandedOnNavigate).toBe(gestureMath.shouldKeepStackExpandedOnNavigate);
    expect(resolveVideoDoubleTapSeekDelta).toBe(gestureMath.resolveVideoDoubleTapSeekDelta);
    expect(computeImageZoomPanBounds).toBe(gestureMath.computeImageZoomPanBounds);
    expect(clampImageZoomPosition).toBe(gestureMath.clampImageZoomPosition);
    expect(computeDoubleTapZoomPosition).toBe(gestureMath.computeDoubleTapZoomPosition);
    expect(isZoomPanGestureTap).toBe(gestureMath.isZoomPanGestureTap);
    expect(resolveNextDoubleClickSuppression).toBe(gestureMath.resolveNextDoubleClickSuppression);
    expect(typeof useLightboxGestures).toBe('function');
  });

  it('maintains a strict 0-cycle import DAG across useLightboxGestures.ts and hooks/lightboxGestures/*.ts', () => {
    const hooksDir = path.resolve(import.meta.dirname, '../hooks');
    const subDir = path.join(hooksDir, 'lightboxGestures');
    const subFiles = fs
      .readdirSync(subDir)
      .filter((f) => f.endsWith('.ts'))
      .map((f) => path.join(subDir, f));
    const allFiles = [path.join(hooksDir, 'useLightboxGestures.ts'), ...subFiles];
    const trackedSet = new Set(allFiles.map((f) => path.normalize(f)));

    const adjacency = new Map<string, string[]>();
    const importRegex = /(?:import|export)\s+(?:type\s+)?[\s\S]*?\sfrom\s+['"]([^'"]+)['"]/g;

    for (const filePath of allFiles) {
      const normalized = path.normalize(filePath);
      const source = fs.readFileSync(filePath, 'utf8');
      const deps: string[] = [];
      let match: RegExpExecArray | null;
      while ((match = importRegex.exec(source)) !== null) {
        const spec = match[1];
        if (!spec.startsWith('.')) continue;
        const resolved = path.normalize(path.resolve(path.dirname(filePath), spec));
        if (trackedSet.has(resolved)) {
          deps.push(resolved);
        }
      }
      adjacency.set(normalized, deps);
    }

    // DFS 3-color cycle detection (0 = unvisited, 1 = visiting, 2 = visited)
    const state = new Map<string, number>();
    const cycles: string[] = [];

    const visit = (node: string, stack: string[]) => {
      state.set(node, 1);
      for (const dep of adjacency.get(node) ?? []) {
        const depState = state.get(dep) ?? 0;
        if (depState === 1) {
          cycles.push([...stack, dep].map((p) => path.basename(p)).join(' -> '));
        } else if (depState === 0) {
          visit(dep, [...stack, dep]);
        }
      }
      state.set(node, 2);
    };

    for (const node of adjacency.keys()) {
      if ((state.get(node) ?? 0) === 0) {
        visit(node, [node]);
      }
    }

    expect(cycles).toEqual([]);
    // Coordinator must stay lean (<= 450 lines)
    const coordinatorLines = fs
      .readFileSync(path.join(hooksDir, 'useLightboxGestures.ts'), 'utf8')
      .split(/\r?\n/).length;
    expect(coordinatorLines).toBeLessThanOrEqual(450);
  });
});
