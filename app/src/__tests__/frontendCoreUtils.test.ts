import { describe, it, expect } from 'vitest';
import {
  DEFAULT_QUERY,
  collectTagBranchIds,
  isSameQueryExceptSearch,
  buildCurrentUrl,
  rehydrateMediaFile,
} from '../utils/appQueryState.ts';
import { buildBookshelfSections, getAxisTopCounts } from '../utils/bookshelf.ts';
import { shouldShowUnclassifiedBadge } from '../utils/tagTree.ts';
import { syncVideoMuteState } from '../utils/lightboxMedia.ts';
import { formatDownloadBytes } from '../utils/downloadHelper.ts';
import { computeHoverPreviewPosition } from '../components/gallery/GridHoverPreviewCard.tsx';
import {
  resolveLightboxGalleryIndex,
  resolveLightboxSwipePlan,
  shouldKeepStackExpandedOnNavigate,
  resolveVideoDoubleTapSeekDelta,
} from '../hooks/useLightboxGestures.ts';
import { shouldShowVideoLoadingForEvent } from '../hooks/useLightboxVideoPlayback.ts';
import { shouldTreatContextMenuAsTouchLongPress } from '../components/VirtualMediaGrid.tsx';
import {
  DEFAULT_VIEWER_PREFERENCES,
  normalizeViewerPreferences,
  matchesShortcutKey,
  formatShortcutLabel,
  findShortcutConflicts,
} from '../hooks/useViewerPreferences.ts';
import type { MediaFileItem, TagItem, FileTagBadge } from '../types.ts';

function makeTag(id: number, name: string, parent_id: number | null = null): TagItem {
  return {
    id,
    name,
    parent_id,
    color: '#3b82f6',
    is_pinned: 0,
    sort_order: 0,
    created_at: '2026-01-01T00:00:00Z',
  };
}

function makeMediaFile(overrides: Partial<MediaFileItem> & { id: number; filename: string }): MediaFileItem {
  return {
    folder_id: 1,
    relative_path: overrides.filename,
    ext: '.pdf',
    media_type: 'pdf',
    file_size: 1024,
    file_hash: `h_${overrides.id}`,
    width: 600,
    height: 800,
    aspect_ratio: 0.75,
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

describe('Frontend Core State, Bookshelf Grouping & Download Utilities', () => {
  it('collects cycle-safe descendant tag branches and compares queries accurately', () => {
    const tags: TagItem[] = [
      makeTag(1, 'Root'),
      makeTag(2, 'ChildA', 1),
      makeTag(3, 'GrandChildA1', 2),
      makeTag(4, 'OtherRoot'),
    ];

    const branch = collectTagBranchIds(tags, 1);
    expect(Array.from(branch).sort()).toEqual([1, 2, 3]);
    expect(Array.from(collectTagBranchIds(tags, 4))).toEqual([4]);

    const q1 = { ...DEFAULT_QUERY, includeTagIds: [1, 2], searchText: 'abc' };
    const q2 = { ...DEFAULT_QUERY, includeTagIds: [1, 2], searchText: 'xyz' };
    const q3 = { ...DEFAULT_QUERY, includeTagIds: [1, 3], searchText: 'abc' };
    expect(isSameQueryExceptSearch(q1, q2)).toBe(true);
    expect(isSameQueryExceptSearch(q1, q3)).toBe(false);
  });

  it('builds URL query parameters and rehydrates compact RawMediaFileItem tag IDs', () => {
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { location: { pathname: '/' } };
    try {
      const url = buildCurrentUrl('gallery', {
        ...DEFAULT_QUERY,
        includeTagIds: [10, 20],
        excludeTagIds: [99],
        includeMode: 'OR',
        favoriteOnly: true,
        mediaType: 'pdf',
        searchText: 'artbook',
      });
      expect(url).toContain('include=10%2C20');
      expect(url).toContain('exclude=99');
      expect(url).toContain('mode=OR');
      expect(url).toContain('fav=1');
      expect(url).toContain('type=pdf');
      expect(url).toContain('search=artbook');
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    }

    const dict = new Map<number, FileTagBadge>([
      [10, { id: 10, name: 'Illust', color: '#60a5fa', parent_id: null }],
    ]);
    const hydrated = rehydrateMediaFile(
      {
        id: 501,
        folder_id: 1,
        filename: 'sample.webp',
        relative_path: 'sample.webp',
        media_type: 'image',
        file_size: 2048,
        file_hash: 'hash501',
        width: 1000,
        height: 1000,
        aspect_ratio: 1,
        duration: 0,
        rating: 5,
        is_favorite: 1,
        notes: '',
        is_deleted: 0,
        created_at: '2026-01-01',
        tags: [10],
      },
      dict
    );
    expect(hydrated.tags).toHaveLength(1);
    expect(hydrated.tags[0].name).toBe('Illust');
  });

  it('groups PDFs into smart bookshelf sections sorted by volume number and favorite priority', () => {
    const items: MediaFileItem[] = [
      makeMediaFile({ id: 1, filename: 'b_vol2.pdf', series_name: 'Alpha Saga', volume_number: 2 }),
      makeMediaFile({ id: 2, filename: 'b_vol1.pdf', series_name: 'Alpha Saga', volume_number: 1 }),
      makeMediaFile({
        id: 3,
        filename: 'fav_special.pdf',
        series_name: 'Starlight',
        volume_number: 1,
        is_favorite: 1,
      }),
    ];

    const res = buildBookshelfSections(items, 'series', 'count_desc', true);
    // Favorite-first elevates 'Starlight' above 'Alpha Saga' even though Alpha Saga has 2 volumes!
    expect(res.sections[0].title).toBe('Starlight');
    expect(res.sections[1].title).toBe('Alpha Saga');
    // Inside 'Alpha Saga', volume 1 comes before volume 2
    expect(res.orderedFiles.map((f) => f.id)).toEqual([3, 2, 1]);

    const topAxes = getAxisTopCounts(items, 'series', 5);
    expect(topAxes[0]).toEqual({ name: 'Alpha Saga', count: 2, favoriteCount: 0 });
  });

  it('formats byte sizes cleanly for download toasts', () => {
    expect(formatDownloadBytes(512)).toBe('512 B');
    expect(formatDownloadBytes(1536)).toContain('KB');
    expect(formatDownloadBytes(5 * 1024 * 1024)).toBe('5.00 MB');
    expect(formatDownloadBytes(2.5 * 1024 * 1024 * 1024)).toBe('2.50 GB');
  });

  it('normalizes partial and invalid viewer preferences cleanly', () => {
    const fallback = normalizeViewerPreferences(null);
    expect(fallback).toEqual(DEFAULT_VIEWER_PREFERENCES);

    const custom = normalizeViewerPreferences({
      swipeAxis: 'horizontal',
      swipeSensitivity: 'invalid-value',
      doubleTapZoomScale: 3,
      longPressMs: 600,
      videoSkipSeconds: 15,
      pdfDefaultViewMode: 'single',
      gridHoverPreviewMode: 'always',
      gridHoverPreviewDelayMs: 800,
      shortcuts: {
        nextMedia: 'd',
        togglePlay: 'Space',
        rotate: '',
      },
    });
    expect(custom.swipeAxis).toBe('horizontal');
    expect(custom.swipeSensitivity).toBe(DEFAULT_VIEWER_PREFERENCES.swipeSensitivity);
    expect(custom.doubleTapZoomScale).toBe(3);
    expect(custom.longPressMs).toBe(600);
    expect(custom.videoSkipSeconds).toBe(15);
    expect(custom.pdfDefaultViewMode).toBe('single');
    expect(custom.gridHoverPreviewMode).toBe('always');
    expect(custom.gridHoverPreviewDelayMs).toBe(800);
    expect(custom.shortcuts.nextMedia).toBe('d');
    expect(custom.shortcuts.togglePlay).toBe(' ');
    expect(custom.shortcuts.rotate).toBe(DEFAULT_VIEWER_PREFERENCES.shortcuts.rotate);

    const invalidHover = normalizeViewerPreferences({
      gridHoverPreviewMode: 'bad',
      gridHoverPreviewDelayMs: 999,
    });
    expect(invalidHover.gridHoverPreviewMode).toBe('selection-only');
    expect(invalidHover.gridHoverPreviewDelayMs).toBe(500);
  });

  it('matches shortcut keys case-insensitively and detects shortcut conflicts', () => {
    expect(
      matchesShortcutKey(
        { key: 'F', code: 'KeyF', ctrlKey: false, metaKey: false, altKey: false },
        'f'
      )
    ).toBe(true);
    expect(
      matchesShortcutKey(
        { key: 'f', code: 'KeyF', ctrlKey: true, metaKey: false, altKey: false },
        'f'
      )
    ).toBe(false);
    expect(
      matchesShortcutKey(
        { key: ' ', code: 'Space', ctrlKey: false, metaKey: false, altKey: false },
        ' '
      )
    ).toBe(true);
    expect(formatShortcutLabel('ArrowRight')).toBe('→');
    expect(formatShortcutLabel(' ')).toBe('Space');
    expect(formatShortcutLabel('f')).toBe('F');

    const noConflicts = findShortcutConflicts(DEFAULT_VIEWER_PREFERENCES.shortcuts);
    expect(noConflicts.size).toBe(0);

    const withConflicts = findShortcutConflicts({
      ...DEFAULT_VIEWER_PREFERENCES.shortcuts,
      nextMedia: 'f',
      toggleFavorite: 'F',
    });
    expect(withConflicts.has('nextMedia')).toBe(true);
    expect(withConflicts.has('toggleFavorite')).toBe(true);
    expect(withConflicts.size).toBe(2);
  });

  it('positions grid hover preview overlay inside viewport and above bottom dock', () => {
    // Card on left -> opens to the right
    const rightPos = computeHoverPreviewPosition(
      { left: 100, right: 260, top: 200, bottom: 360, width: 160, height: 160 },
      1280,
      800,
      380,
      420,
      96
    );
    expect(rightPos.placement).toBe('right');
    expect(rightPos.left).toBe(274);

    // Card near right edge -> flips to the left
    const leftPos = computeHoverPreviewPosition(
      { left: 1050, right: 1210, top: 600, bottom: 760, width: 160, height: 160 },
      1280,
      800,
      380,
      420,
      96
    );
    expect(leftPos.placement).toBe('left');
    expect(leftPos.left).toBe(1050 - 14 - 380);
    // Clamped above bottom dock (800 - 96 - 420 = 284)
    expect(leftPos.top).toBe(284);

    // Narrow viewport -> falls back vertically
    const narrowPos = computeHoverPreviewPosition(
      { left: 160, right: 340, top: 80, bottom: 200, width: 180, height: 120 },
      460,
      800,
      320,
      360,
      96
    );
    expect(narrowPos.placement).toBe('bottom');
    expect(narrowPos.top).toBe(214);
  });

  it('resolves stacked gallery index and dual-axis swipe plans during stack expanded mode', () => {
    const prevItem = makeMediaFile({ id: 10, filename: 'prev.jpg' });
    const stackCover = makeMediaFile({ id: 20, filename: 'cover.jpg', stack_id: 500, is_stack_cover: 1 });
    const stackSibling = makeMediaFile({ id: 21, filename: 'page2.jpg', stack_id: 500, is_stack_cover: 0 });
    const stackNextSibling = makeMediaFile({ id: 22, filename: 'page3.jpg', stack_id: 500, is_stack_cover: 0 });
    const nextItem = makeMediaFile({ id: 30, filename: 'next.jpg' });

    const galleryFiles = [prevItem, stackCover, nextItem];

    // Even when viewing non-cover stackSibling inside stacked gallery, index resolves to stackCover (1)
    expect(resolveLightboxGalleryIndex(galleryFiles, stackSibling)).toBe(1);
    expect(resolveLightboxGalleryIndex(galleryFiles, makeMediaFile({ id: 99, filename: 'missing.jpg' }))).toBe(-1);

    // During stack expanded carousel mode: horizontal moves across gallery (and exits stack),
    // vertical moves inside stack regardless of user's swipeAxis preference
    const xPlan = resolveLightboxSwipePlan({
      axis: 'x',
      swipeAxis: 'vertical',
      isStackExpanded: true,
      isVerticalScrollMode: false,
      prevFile: prevItem,
      nextFile: nextItem,
      targetPrev: stackCover,
      targetNext: stackNextSibling,
    });
    expect(xPlan).toEqual({
      allowX: true,
      allowY: true,
      prev: prevItem,
      next: nextItem,
      exitStack: true,
    });

    const yPlan = resolveLightboxSwipePlan({
      axis: 'y',
      swipeAxis: 'vertical',
      isStackExpanded: true,
      isVerticalScrollMode: false,
      prevFile: prevItem,
      nextFile: nextItem,
      targetPrev: stackCover,
      targetNext: stackNextSibling,
    });
    expect(yPlan).toEqual({
      allowX: true,
      allowY: true,
      prev: stackCover,
      next: stackNextSibling,
      exitStack: false,
    });

    // When collapsed: swipeAxis restrictions are preserved
    const collapsedVertical = resolveLightboxSwipePlan({
      axis: 'x',
      swipeAxis: 'vertical',
      isStackExpanded: false,
      isVerticalScrollMode: false,
      prevFile: prevItem,
      nextFile: nextItem,
      targetPrev: prevItem,
      targetNext: nextItem,
    });
    expect(collapsedVertical.allowX).toBe(false);
    expect(collapsedVertical.allowY).toBe(true);
    expect(collapsedVertical.exitStack).toBe(false);

    // Keep stack expanded when navigating across list to another stack
    const nextStackMulti = makeMediaFile({ id: 40, filename: 'next_stack.jpg', stack_id: 600, stack_count: 3 });
    const nextStackUnknownCount = makeMediaFile({ id: 41, filename: 'next_stack2.jpg', stack_id: 601 });
    const nextStackSingle = makeMediaFile({ id: 42, filename: 'single_stack.jpg', stack_id: 602, stack_count: 1 });
    const nextPlain = makeMediaFile({ id: 43, filename: 'plain.jpg' });

    expect(shouldKeepStackExpandedOnNavigate(true, nextStackMulti)).toBe(true);
    expect(shouldKeepStackExpandedOnNavigate(true, nextStackUnknownCount)).toBe(true);
    expect(shouldKeepStackExpandedOnNavigate(true, nextStackSingle)).toBe(false);
    expect(shouldKeepStackExpandedOnNavigate(true, nextPlain)).toBe(false);
    expect(shouldKeepStackExpandedOnNavigate(false, nextStackMulti)).toBe(false);
    expect(shouldKeepStackExpandedOnNavigate(true, null)).toBe(false);
  });

  it('keeps unclassified badge hidden when hide_unclassified_badge is 1 or undefined even while viewing parent unclassified list', () => {
    // Default hidden (1) or undefined: stays hidden even when viewing parent unclassified list or after removing parent tag (directCount 3 -> 0)
    expect(
      shouldShowUnclassifiedBadge({
        hasChildren: true,
        isCategoryFolder: false,
        hideUnclassifiedBadge: 1,
        directCount: 3,
        isActiveParentUnclassified: true,
      })
    ).toBe(false);
    expect(
      shouldShowUnclassifiedBadge({
        hasChildren: true,
        isCategoryFolder: false,
        hideUnclassifiedBadge: 1,
        directCount: 0,
        isActiveParentUnclassified: true,
      })
    ).toBe(false);
    expect(
      shouldShowUnclassifiedBadge({
        hasChildren: true,
        isCategoryFolder: false,
        hideUnclassifiedBadge: undefined,
        directCount: 2,
        isActiveParentUnclassified: true,
      })
    ).toBe(false);

    // Explicitly enabled (0): shown when directCount > 0 or active parent unclassified view
    expect(
      shouldShowUnclassifiedBadge({
        hasChildren: true,
        isCategoryFolder: false,
        hideUnclassifiedBadge: 0,
        directCount: 2,
        isActiveParentUnclassified: false,
      })
    ).toBe(true);
    expect(
      shouldShowUnclassifiedBadge({
        hasChildren: true,
        isCategoryFolder: false,
        hideUnclassifiedBadge: 0,
        directCount: 0,
        isActiveParentUnclassified: false,
      })
    ).toBe(false);
    expect(
      shouldShowUnclassifiedBadge({
        hasChildren: true,
        isCategoryFolder: false,
        hideUnclassifiedBadge: 0,
        directCount: 0,
        isActiveParentUnclassified: true,
      })
    ).toBe(true);

    // Never shown for leaf tags or category folders
    expect(
      shouldShowUnclassifiedBadge({
        hasChildren: false,
        isCategoryFolder: false,
        hideUnclassifiedBadge: 0,
        directCount: 5,
        isActiveParentUnclassified: true,
      })
    ).toBe(false);
    expect(
      shouldShowUnclassifiedBadge({
        hasChildren: true,
        isCategoryFolder: true,
        hideUnclassifiedBadge: 0,
        directCount: 5,
        isActiveParentUnclassified: true,
      })
    ).toBe(false);
  });

  it('idempotently synchronizes video defaultMuted, attribute, muted property, and volume', () => {
    const attrs = new Set<string>();
    let mutedVal = false;
    let defaultMutedVal = false;
    let volumeVal = 1;
    let mutedWrites = 0;
    let defaultMutedWrites = 0;
    let volumeWrites = 0;
    let setAttrCalls = 0;
    let removeAttrCalls = 0;

    const fakeVideo = {
      get muted() {
        return mutedVal;
      },
      set muted(v: boolean) {
        mutedWrites++;
        mutedVal = v;
      },
      get defaultMuted() {
        return defaultMutedVal;
      },
      set defaultMuted(v: boolean) {
        defaultMutedWrites++;
        defaultMutedVal = v;
      },
      get volume() {
        return volumeVal;
      },
      set volume(v: number) {
        volumeWrites++;
        volumeVal = v;
      },
      hasAttribute(name: string) {
        return attrs.has(name);
      },
      setAttribute(name: string) {
        setAttrCalls++;
        attrs.add(name);
      },
      removeAttribute(name: string) {
        removeAttrCalls++;
        attrs.delete(name);
      },
    } as unknown as HTMLVideoElement;

    // 1. Mute -> sets defaultMuted, muted attr, muted prop, volume=0
    syncVideoMuteState(fakeVideo, true);
    expect(defaultMutedVal).toBe(true);
    expect(mutedVal).toBe(true);
    expect(volumeVal).toBe(0);
    expect(attrs.has('muted')).toBe(true);
    expect(mutedWrites).toBe(1);
    expect(defaultMutedWrites).toBe(1);
    expect(volumeWrites).toBe(1);
    expect(setAttrCalls).toBe(1);

    // 2. Re-sync when already muted -> zero redundant writes (no volumechange loop)
    syncVideoMuteState(fakeVideo, true);
    expect(mutedWrites).toBe(1);
    expect(defaultMutedWrites).toBe(1);
    expect(volumeWrites).toBe(1);
    expect(setAttrCalls).toBe(1);

    // 3. Unmute -> restores defaultMuted=false, removes attr, muted=false, volume=1
    syncVideoMuteState(fakeVideo, false);
    expect(defaultMutedVal).toBe(false);
    expect(mutedVal).toBe(false);
    expect(volumeVal).toBe(1);
    expect(attrs.has('muted')).toBe(false);
    expect(removeAttrCalls).toBe(1);
  });

  it('resolves 4-quadrant mobile double-tap seek deltas on the left half of video stage', () => {
    const rect = { left: 0, top: 0, width: 400, height: 800 };

    // Top-left quadrant -> -10s
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 100, clientY: 200, rect })).toBe(-10);
    // Bottom-left quadrant -> +10s
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 100, clientY: 600, rect })).toBe(10);
    // Right quadrants -> null (normal tap)
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 300, clientY: 200, rect })).toBeNull();
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 300, clientY: 600, rect })).toBeNull();

    // Quadrant boundaries
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 199, clientY: 399, rect })).toBe(-10);
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 199, clientY: 400, rect })).toBe(10);
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 200, clientY: 200, rect })).toBeNull();

    // Offset rect, out-of-bounds, and null/empty rect safety
    const offsetRect = { left: 50, top: 100, width: 300, height: 600 };
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 120, clientY: 250, rect: offsetRect })).toBe(-10);
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 120, clientY: 500, rect: offsetRect })).toBe(10);
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 10, clientY: 250, rect: offsetRect })).toBeNull();
    expect(resolveVideoDoubleTapSeekDelta({ clientX: 100, clientY: 200, rect: null })).toBeNull();
  });

  it('determines video loading spinner transitions accurately from media events and readyState', () => {
    expect(shouldShowVideoLoadingForEvent('loadstart', 0)).toBe(true);
    expect(shouldShowVideoLoadingForEvent('waiting', 2)).toBe(true);
    expect(shouldShowVideoLoadingForEvent('seeking', 1)).toBe(true);
    expect(shouldShowVideoLoadingForEvent('stalled', 2)).toBe(true);
    expect(shouldShowVideoLoadingForEvent('stalled', 3)).toBeNull();

    expect(shouldShowVideoLoadingForEvent('canplay', 3)).toBe(false);
    expect(shouldShowVideoLoadingForEvent('playing', 4)).toBe(false);
    expect(shouldShowVideoLoadingForEvent('error', 0)).toBe(false);

    expect(shouldShowVideoLoadingForEvent('seeked', 1)).toBeNull();
    expect(shouldShowVideoLoadingForEvent('seeked', 2)).toBe(false);
    expect(shouldShowVideoLoadingForEvent('pause', 1)).toBeNull();
    expect(shouldShowVideoLoadingForEvent('pause', 2)).toBe(false);
    expect(shouldShowVideoLoadingForEvent('timeupdate', 2)).toBeNull();
    expect(shouldShowVideoLoadingForEvent('timeupdate', 3)).toBe(false);
  });

  it('treats mobile touch/pen contextmenu as long-press selection while keeping desktop right-click', () => {
    const base = {
      fileId: 42,
      lastPointerType: 'mouse',
      activeTouchFileId: null,
      lastTouchFileId: null,
      lastTouchStartAt: 0,
      now: 2000,
    };

    // Desktop mouse right-click stays a context menu
    expect(shouldTreatContextMenuAsTouchLongPress(base)).toBe(false);

    // Touch / pen pointer triggers long-press selection mode
    expect(shouldTreatContextMenuAsTouchLongPress({ ...base, lastPointerType: 'touch' })).toBe(true);
    expect(shouldTreatContextMenuAsTouchLongPress({ ...base, lastPointerType: 'pen' })).toBe(true);

    // Active touch on the same card triggers selection mode
    expect(shouldTreatContextMenuAsTouchLongPress({ ...base, activeTouchFileId: 42 })).toBe(true);
    expect(shouldTreatContextMenuAsTouchLongPress({ ...base, activeTouchFileId: 99 })).toBe(false);

    // Recent touchstart on same card (e.g. Android touchcancel before contextmenu)
    expect(
      shouldTreatContextMenuAsTouchLongPress({
        ...base,
        lastTouchFileId: 42,
        lastTouchStartAt: 1000,
        now: 1800,
      })
    ).toBe(true);
    expect(
      shouldTreatContextMenuAsTouchLongPress({
        ...base,
        lastTouchFileId: 42,
        lastTouchStartAt: 100,
        now: 2000,
      })
    ).toBe(false);
  });
});
