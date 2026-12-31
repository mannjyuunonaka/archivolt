import { describe, it, expect } from 'vitest';
import {
  DEFAULT_QUERY,
  collectTagBranchIds,
  isSameQueryExceptSearch,
  buildCurrentUrl,
  rehydrateMediaFile,
} from '../utils/appQueryState.ts';
import { buildBookshelfSections, getAxisTopCounts } from '../utils/bookshelf.ts';
import {
  buildTagTree,
  syncFrozenTagSortCounts,
  hasPendingCountSortDifference,
  shouldShowUnclassifiedBadge,
} from '../utils/tagTree.ts';
import {
  buildClientTagTaxonomy,
  formatDisambiguatedTagLabel,
} from '../utils/tagTaxonomy.ts';
import {
  syncVideoMuteState,
  isRecentTagToggleAutoAdvance,
} from '../utils/lightboxMedia.ts';
import {
  buildGalleryFilterMatcher,
  matchesGalleryFilter,
  filterGalleryItemsWithSelectionPin,
  cleanupDeselectedItems,
  computeOptimisticNextTags,
} from '../utils/galleryFilterMatch.ts';
import { formatDownloadBytes } from '../utils/downloadHelper.ts';
import { computeHoverPreviewPosition } from '../components/gallery/GridHoverPreviewCard.tsx';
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
} from '../hooks/useLightboxGestures.ts';
import { shouldShowVideoLoadingForEvent } from '../hooks/useLightboxVideoPlayback.ts';
import {
  shouldTreatContextMenuAsTouchLongPress,
  findVirtualRowIndexForMedia,
  isVirtualRowVisibleInViewport,
  type VirtualRowSearchEntry,
} from '../components/VirtualMediaGrid.tsx';
import {
  compareFilenamesNatural,
  sortUploadFiles,
  prepareUploadBatch,
  DEFAULT_UPLOAD_ORDER_PREFS,
  normalizeUploadOrderPrefs,
} from '../utils/uploadOrder.ts';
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

  it('builds client tag taxonomy inheritance and disambiguates duplicate tag labels', () => {
    const tags: TagItem[] = [
      { ...makeTag(1, '被写体大中小', null), is_category: 1, facet_role: 'subject_scale', media_scope: 'all' },
      makeTag(2, '大', 1),
      { ...makeTag(3, '作品一覧', null), is_category: 1, facet_role: 'work_character', media_scope: 'illust,3d' },
      { ...makeTag(4, '作品A', 3), is_category: 1 },
      { ...makeTag(5, '大', 4), is_category: 1 },
      makeTag(6, 'キャラX', 5),
      { ...makeTag(7, '媒体区分', null), is_category: 1, facet_role: 'medium' },
      { ...makeTag(8, '人物写真', 7), media_domain: 'photo' },
      makeTag(9, 'ポートレート', 8),
    ];

    const tax = buildClientTagTaxonomy(tags);
    expect(tax.hasConfiguredFacets).toBe(true);
    expect(tax.byId.get(2)?.effectiveFacetRole).toBe('subject_scale');
    expect(tax.byId.get(2)?.facetInherited).toBe(true);
    expect(tax.byId.get(6)?.effectiveMediaScope).toBe('illust,3d');
    expect(tax.byId.get(6)?.scopeInherited).toBe(true);
    expect(tax.byId.get(9)?.effectiveMediaDomain).toBe('photo');
    expect(tax.byId.get(9)?.domainInherited).toBe(true);

    // Duplicate tag "大" gets parent prefix; unique tag stays clean
    expect(formatDisambiguatedTagLabel({ id: 2, name: '大' }, tax)).toBe('被写体大中小 / 大');
    expect(formatDisambiguatedTagLabel({ id: 5, name: '大' }, tax)).toBe('作品A / 大');
    expect(formatDisambiguatedTagLabel({ id: 6, name: 'キャラX' }, tax)).toBe('キャラX');
  });

  it('freezes count-desc and count-asc ordering with sortCountOverrides while preserving live display counts', () => {
    const initialTags: TagItem[] = [
      { ...makeTag(1, 'CountDescParent', null), sort_rule: 'count-desc' },
      { ...makeTag(2, 'Alpha', 1), direct_count: 10, recursive_count: 10 },
      { ...makeTag(3, 'Beta', 1), direct_count: 8, recursive_count: 8 },
      { ...makeTag(4, 'CountAscParent', null), sort_rule: 'count-asc' },
      { ...makeTag(5, 'Gamma', 4), direct_count: 1, recursive_count: 1 },
      { ...makeTag(6, 'Delta', 4), direct_count: 3, recursive_count: 3 },
    ];

    const snapshot = syncFrozenTagSortCounts(new Map(), initialTags);
    const updatedTags: TagItem[] = initialTags.map((t) => {
      if (t.id === 3) return { ...t, direct_count: 12, recursive_count: 12 };
      if (t.id === 5) return { ...t, direct_count: 5, recursive_count: 5 };
      return t;
    });

    const frozenTree = buildTagTree(updatedTags, { sortCountOverrides: snapshot });
    const descParent = frozenTree.find((n) => n.id === 1)!;
    const ascParent = frozenTree.find((n) => n.id === 4)!;

    // Order stays frozen to initial counts
    expect(descParent.children.map((c) => c.id)).toEqual([2, 3]);
    expect(ascParent.children.map((c) => c.id)).toEqual([5, 6]);
    // Live display counts are still exposed on nodes
    expect(descParent.children.find((c) => c.id === 3)?.recursive_count).toBe(12);
    expect(ascParent.children.find((c) => c.id === 5)?.recursive_count).toBe(5);
  });

  it('syncs frozen tag sort counts immutably and appends only newly added tags', () => {
    const original = new Map<number, number>([[1, 10]]);
    const nextTags: TagItem[] = [
      { ...makeTag(1, 'Existing', null), direct_count: 25, recursive_count: 25 },
      { ...makeTag(2, 'NewTag', null), direct_count: 4, recursive_count: 4 },
    ];

    const synced = syncFrozenTagSortCounts(original, nextTags);
    expect(original.size).toBe(1);
    expect(original.get(1)).toBe(10);
    expect(synced.get(1)).toBe(10);
    expect(synced.get(2)).toBe(4);
    expect(syncFrozenTagSortCounts(synced, nextTags)).toBe(synced);
  });

  it('detects pending count sort differences only when sibling ordering actually diverges', () => {
    const manualOnly: TagItem[] = [
      { ...makeTag(1, 'ManualParent', null), sort_rule: 'manual' },
      { ...makeTag(2, 'A', 1), direct_count: 1, recursive_count: 1 },
      { ...makeTag(3, 'B', 1), direct_count: 2, recursive_count: 2 },
    ];
    const manualSnap = syncFrozenTagSortCounts(new Map(), manualOnly);
    expect(
      hasPendingCountSortDifference(
        manualOnly.map((t) => (t.id === 2 ? { ...t, direct_count: 99, recursive_count: 99 } : t)),
        manualSnap
      )
    ).toBe(false);

    const countTags: TagItem[] = [
      { ...makeTag(10, 'CountParent', null), sort_rule: 'count-desc' },
      { ...makeTag(11, 'Top', 10), direct_count: 10, recursive_count: 10 },
      { ...makeTag(12, 'Second', 10), direct_count: 5, recursive_count: 5 },
    ];
    const countSnap = syncFrozenTagSortCounts(new Map(), countTags);

    // Count changed without overtaking sibling -> false
    const noOvertake = countTags.map((t) =>
      t.id === 12 ? { ...t, direct_count: 7, recursive_count: 7 } : t
    );
    expect(hasPendingCountSortDifference(noOvertake, countSnap)).toBe(false);

    // Overtaking sibling -> true
    const overtaken = countTags.map((t) =>
      t.id === 12 ? { ...t, direct_count: 15, recursive_count: 15 } : t
    );
    expect(hasPendingCountSortDifference(overtaken, countSnap)).toBe(true);
  });

  it('identifies recent tag-toggle auto-advance transitions accurately', () => {
    expect(isRecentTagToggleAutoAdvance(0, 5000)).toBe(false);
    expect(isRecentTagToggleAutoAdvance(5000, 4999)).toBe(false);
    expect(isRecentTagToggleAutoAdvance(5000, 5000)).toBe(true);
    expect(isRecentTagToggleAutoAdvance(5000, 6000)).toBe(true);
    expect(isRecentTagToggleAutoAdvance(5000, 6001)).toBe(false);
    expect(isRecentTagToggleAutoAdvance(5000, 5400, 300)).toBe(false);
  });

  it('matches normal tag search filters across include AND/OR, exclude, recursive, untagged, favorite, and folder', () => {
    const tags: TagItem[] = [
      makeTag(1, 'Parent'),
      makeTag(2, 'Child', 1),
      makeTag(3, 'Other'),
      makeTag(4, 'ExcludedParent'),
      makeTag(5, 'ExcludedChild', 4),
    ];
    const badge = (id: number, parent_id: number | null = null): FileTagBadge => ({
      id,
      name: `t${id}`,
      color: '#3b82f6',
      parent_id,
    });

    const fChild = makeMediaFile({ id: 1, filename: 'a.jpg', folder_id: 1, is_favorite: 1, tags: [badge(2, 1)] });
    const fParentOnly = makeMediaFile({ id: 2, filename: 'b.jpg', folder_id: 1, tags: [badge(1)] });
    const fOther = makeMediaFile({ id: 3, filename: 'c.jpg', folder_id: 2, tags: [badge(3)] });
    const fExcluded = makeMediaFile({ id: 4, filename: 'd.jpg', folder_id: 1, tags: [badge(2, 1), badge(5, 4)] });
    const fUntagged = makeMediaFile({ id: 5, filename: 'e.jpg', folder_id: 1, tags: [] });

    const recAndMatcher = buildGalleryFilterMatcher(
      { ...DEFAULT_QUERY, includeTagIds: [1], excludeTagIds: [4], recursive: true, favoriteOnly: true, folderId: 1 },
      tags
    );
    expect(matchesGalleryFilter(fChild, recAndMatcher)).toBe(true);
    expect(matchesGalleryFilter(fParentOnly, recAndMatcher)).toBe(false); // not favorite
    expect(matchesGalleryFilter(fExcluded, recAndMatcher)).toBe(false); // excluded descendant

    const nonRecMatcher = buildGalleryFilterMatcher(
      { ...DEFAULT_QUERY, includeTagIds: [1], recursive: false },
      tags
    );
    expect(matchesGalleryFilter(fChild, nonRecMatcher)).toBe(false);
    expect(matchesGalleryFilter(fParentOnly, nonRecMatcher)).toBe(true);

    const orMatcher = buildGalleryFilterMatcher(
      { ...DEFAULT_QUERY, includeTagIds: [1, 3], includeMode: 'OR', recursive: true },
      tags
    );
    expect(matchesGalleryFilter(fChild, orMatcher)).toBe(true);
    expect(matchesGalleryFilter(fOther, orMatcher)).toBe(true);
    expect(matchesGalleryFilter(fUntagged, orMatcher)).toBe(false);

    const untaggedMatcher = buildGalleryFilterMatcher({ ...DEFAULT_QUERY, untaggedOnly: true }, tags);
    expect(matchesGalleryFilter(fUntagged, untaggedMatcher)).toBe(true);
    expect(matchesGalleryFilter(fParentOnly, untaggedMatcher)).toBe(false);
  });

  it('matches AI predictive search exclusions including untagged, includeAlreadyTagged=false, explicit -tag, and deep exclusive siblings', () => {
    const tags: TagItem[] = [
      { ...makeTag(1, 'MediaType', null), is_category: 1, is_exclusive: 1 },
      { ...makeTag(2, 'PhotoGroup', 1), is_category: 1 },
      makeTag(3, 'Portrait', 2),
      { ...makeTag(4, 'IllustGroup', 1), is_category: 1 },
      makeTag(5, 'AnimeStyle', 4),
      makeTag(6, 'ExcludedRoot', null),
      makeTag(7, 'ExcludedLeaf', 6),
    ];
    const badge = (id: number, parent_id: number | null = null): FileTagBadge => ({
      id,
      name: `t${id}`,
      color: '#3b82f6',
      parent_id,
    });

    const fUntagged = makeMediaFile({ id: 1, filename: 'u.jpg', tags: [] });
    const fPortrait = makeMediaFile({ id: 2, filename: 'p.jpg', tags: [badge(3, 2)] });
    const fAnime = makeMediaFile({ id: 3, filename: 'a.jpg', tags: [badge(5, 4)] });
    const fBoth = makeMediaFile({ id: 4, filename: 'both.jpg', tags: [badge(3, 2), badge(5, 4)] });
    const fNeg = makeMediaFile({ id: 5, filename: 'neg.jpg', tags: [badge(7, 6)] });

    const aiMatcher = buildGalleryFilterMatcher(DEFAULT_QUERY, tags, {
      active: true,
      untaggedOnly: false,
      includeAlreadyTagged: false,
      matchedTagIds: [3],
      explicitNegativeTagIds: [6],
    });
    expect(matchesGalleryFilter(fUntagged, aiMatcher)).toBe(true);
    expect(matchesGalleryFilter(fPortrait, aiMatcher)).toBe(false); // already matched tag excluded
    expect(matchesGalleryFilter(fAnime, aiMatcher)).toBe(false); // deep exclusive sibling excluded
    expect(matchesGalleryFilter(fNeg, aiMatcher)).toBe(false); // explicit -tag excluded

    // When includeAlreadyTagged=true, matched positive tag overrides exclusive sibling exclusion
    const aiIncludeMatcher = buildGalleryFilterMatcher(DEFAULT_QUERY, tags, {
      active: true,
      untaggedOnly: false,
      includeAlreadyTagged: true,
      matchedTagIds: [3],
      explicitNegativeTagIds: [6],
    });
    expect(matchesGalleryFilter(fPortrait, aiIncludeMatcher)).toBe(true);
    expect(matchesGalleryFilter(fAnime, aiIncludeMatcher)).toBe(false);
    expect(matchesGalleryFilter(fBoth, aiIncludeMatcher)).toBe(true);
    expect(matchesGalleryFilter(fNeg, aiIncludeMatcher)).toBe(false);

    const aiUntaggedMatcher = buildGalleryFilterMatcher(DEFAULT_QUERY, tags, {
      active: true,
      untaggedOnly: true,
      includeAlreadyTagged: true,
      matchedTagIds: [3],
      explicitNegativeTagIds: [],
    });
    expect(matchesGalleryFilter(fUntagged, aiUntaggedMatcher)).toBe(true);
    expect(matchesGalleryFilter(fPortrait, aiUntaggedMatcher)).toBe(false);
  });

  it('pins selected items while filtering and cleans up only non-matching deselected items', () => {
    const tags: TagItem[] = [
      { ...makeTag(1, 'ExclusiveRoot', null), is_category: 1, is_exclusive: 1 },
      makeTag(2, 'Matched', 1),
      makeTag(3, 'Sibling', 1),
    ];
    const badge = (id: number, parent_id: number | null = null): FileTagBadge => ({
      id,
      name: `t${id}`,
      color: '#3b82f6',
      parent_id,
    });

    const matcher = buildGalleryFilterMatcher(DEFAULT_QUERY, tags, {
      active: true,
      untaggedOnly: false,
      includeAlreadyTagged: false,
      matchedTagIds: [2],
      explicitNegativeTagIds: [],
    });

    const fKeep = makeMediaFile({ id: 1, filename: 'keep.jpg', tags: [] });
    const fSelectedSibling = makeMediaFile({ id: 2, filename: 'sel_sib.jpg', tags: [badge(3, 1)] });
    const fUnselectedSibling = makeMediaFile({ id: 3, filename: 'unsel_sib.jpg', tags: [badge(3, 1)] });
    const fSelectedMatched = makeMediaFile({ id: 4, filename: 'sel_match.jpg', tags: [badge(2, 1)] });
    const items = [fKeep, fSelectedSibling, fUnselectedSibling, fSelectedMatched];

    const pinned = filterGalleryItemsWithSelectionPin(items, matcher, new Set([2, 4]));
    expect(pinned.map((f) => f.id)).toEqual([1, 2, 4]);

    // Nothing removed when deselecting a matching item -> preserves exact array reference
    const noop = cleanupDeselectedItems(pinned, new Set([1]), matcher);
    expect(noop.removedCount).toBe(0);
    expect(noop.items).toBe(pinned);

    // Removing the exclusive tag before deselecting keeps the item in the list
    const fixedItems = pinned.map((f) => (f.id === 2 ? { ...f, tags: [] } : f));
    const cleaned = cleanupDeselectedItems(fixedItems, new Set([2, 4]), matcher);
    expect(cleaned.removedCount).toBe(1);
    expect(cleaned.items.map((f) => f.id)).toEqual([1, 2]);
  });

  it('computes optimistic hierarchical tag updates with ancestor removal, descendant skip, and duplicate guard', () => {
    const tags: TagItem[] = [
      makeTag(1, 'Root'),
      makeTag(2, 'Mid', 1),
      makeTag(3, 'Leaf', 2),
    ];
    const tagById = new Map(tags.map((t) => [t.id, t]));
    const badge = (t: TagItem): FileTagBadge => ({
      id: t.id,
      name: t.name,
      color: t.color,
      parent_id: t.parent_id,
    });

    // Adding Mid removes ancestor Root
    const addMid = computeOptimisticNextTags({
      currentTags: [badge(tags[0])],
      tagId: 2,
      tagObj: tagById.get(2),
      action: 'add',
      ancestorSet: new Set([1]),
      descendantSet: new Set([3]),
    });
    expect(addMid.added).toBe(true);
    expect(addMid.skipped).toBe(false);
    expect(addMid.removedAncestorIds).toEqual([1]);
    expect(addMid.nextTags.map((t) => t.id)).toEqual([2]);

    // Adding Mid when Leaf exists skips cleanly
    const skipMid = computeOptimisticNextTags({
      currentTags: [badge(tags[2])],
      tagId: 2,
      tagObj: tagById.get(2),
      action: 'add',
      ancestorSet: new Set([1]),
      descendantSet: new Set([3]),
    });
    expect(skipMid.added).toBe(false);
    expect(skipMid.skipped).toBe(true);
    expect(skipMid.nextTags.map((t) => t.id)).toEqual([3]);

    // Adding already-attached tag is a no-op
    const dupAdd = computeOptimisticNextTags({
      currentTags: [badge(tags[1])],
      tagId: 2,
      tagObj: tagById.get(2),
      action: 'add',
      ancestorSet: new Set([1]),
      descendantSet: new Set([3]),
    });
    expect(dupAdd.added).toBe(false);
    expect(dupAdd.skipped).toBe(false);
    expect(dupAdd.nextTags.map((t) => t.id)).toEqual([2]);

    // Removing Mid strips it
    const removed = computeOptimisticNextTags({
      currentTags: [badge(tags[1])],
      tagId: 2,
      tagObj: tagById.get(2),
      action: 'remove',
      ancestorSet: new Set(),
      descendantSet: new Set(),
    });
    expect(removed.nextTags).toEqual([]);
  });

  it('computes rotation-aware zoom pan bounds and clamps positions without -0', () => {
    // 1000x667 in 1000x800 at 2.5x -> (2500-1000)/2 = 750, (1667.5-800)/2 = 433.75
    const landscapeBounds = computeImageZoomPanBounds({
      viewportWidth: 1000,
      viewportHeight: 800,
      imageWidth: 1000,
      imageHeight: 667,
      scale: 2.5,
      rotation: 0,
    });
    expect(landscapeBounds).toEqual({ maxOffsetX: 750, maxOffsetY: 433.75 });
    expect(clampImageZoomPosition(900, -500, landscapeBounds)).toEqual({
      x: 750,
      y: -433.75,
    });

    // Portrait on wide viewport: only vertical pan allowed
    const portraitOnWide = computeImageZoomPanBounds({
      viewportWidth: 1200,
      viewportHeight: 800,
      imageWidth: 300,
      imageHeight: 800,
      scale: 2,
    });
    expect(portraitOnWide).toEqual({ maxOffsetX: 0, maxOffsetY: 400 });
    const clampedPortrait = clampImageZoomPosition(-120, 250, portraitOnWide);
    expect(clampedPortrait).toEqual({ x: 0, y: 250 });
    expect(Object.is(clampedPortrait.x, 0)).toBe(true);

    // Landscape on narrow viewport: only horizontal pan allowed
    const landscapeOnNarrow = computeImageZoomPanBounds({
      viewportWidth: 400,
      viewportHeight: 800,
      imageWidth: 400,
      imageHeight: 100,
      scale: 2.5,
    });
    expect(landscapeOnNarrow).toEqual({ maxOffsetX: 300, maxOffsetY: 0 });
    const clampedLandscape = clampImageZoomPosition(-500, -80, landscapeOnNarrow);
    expect(clampedLandscape).toEqual({ x: -300, y: 0 });
    expect(Object.is(clampedLandscape.y, 0)).toBe(true);

    // 90° and 270° rotations swap rendered image width and height
    expect(
      computeImageZoomPanBounds({
        viewportWidth: 1200,
        viewportHeight: 800,
        imageWidth: 800,
        imageHeight: 300,
        scale: 2,
        rotation: 90,
      })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 400 });
    expect(
      computeImageZoomPanBounds({
        viewportWidth: 1200,
        viewportHeight: 800,
        imageWidth: 800,
        imageHeight: 300,
        scale: 2,
        rotation: 270,
      })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 400 });

    // Small image still fitting inside viewport after zoom
    expect(
      computeImageZoomPanBounds({
        viewportWidth: 1000,
        viewportHeight: 800,
        imageWidth: 300,
        imageHeight: 200,
        scale: 2,
      })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 0 });

    // scale <= 1 returns zero bounds; missing image size falls back to viewport size
    expect(
      computeImageZoomPanBounds({
        viewportWidth: 1000,
        viewportHeight: 800,
        imageWidth: 1000,
        imageHeight: 800,
        scale: 1,
      })
    ).toEqual({ maxOffsetX: 0, maxOffsetY: 0 });
    expect(
      computeImageZoomPanBounds({
        viewportWidth: 1000,
        viewportHeight: 800,
        scale: 2,
      })
    ).toEqual({ maxOffsetX: 500, maxOffsetY: 400 });
  });

  it('computes clamped double-tap zoom focus positions accurately', () => {
    const anchorRect = { left: 100, top: 50, width: 1000, height: 800 };
    const bounds = { maxOffsetX: 750, maxOffsetY: 433.75 };

    // Center tap stays centered without -0
    const center = computeDoubleTapZoomPosition({
      clientX: 600,
      clientY: 450,
      anchorRect,
      targetScale: 2.5,
      bounds,
    });
    expect(center).toEqual({ x: 0, y: 0 });
    expect(Object.is(center.x, 0)).toBe(true);
    expect(Object.is(center.y, 0)).toBe(true);

    // Slight upper-left tap shifts image down-right
    expect(
      computeDoubleTapZoomPosition({
        clientX: 500,
        clientY: 350,
        anchorRect,
        targetScale: 2.5,
        bounds,
      })
    ).toEqual({ x: 150, y: 150 });

    // Far bottom-right tap clamps cleanly to image bounds
    expect(
      computeDoubleTapZoomPosition({
        clientX: 1100,
        clientY: 850,
        anchorRect,
        targetScale: 2.5,
        bounds,
      })
    ).toEqual({ x: -750, y: -433.75 });

    // Scale <= 1 resets to origin
    expect(
      computeDoubleTapZoomPosition({
        clientX: 200,
        clientY: 100,
        anchorRect,
        targetScale: 1,
        bounds,
      })
    ).toEqual({ x: 0, y: 0 });
  });

  it('distinguishes pure taps from pan/round-trip gestures and controls', () => {
    expect(
      isZoomPanGestureTap({
        isControlTap: false,
        hadMultiTouch: false,
        maxTravel: 3,
        absDeltaX: 2,
        absDeltaY: 2,
        durationMs: 120,
      })
    ).toBe(true);

    // Back-and-forth drag with small net delta still fails tap check via maxTravel
    expect(
      isZoomPanGestureTap({
        isControlTap: false,
        hadMultiTouch: false,
        maxTravel: 18,
        absDeltaX: 1,
        absDeltaY: 1,
        durationMs: 180,
      })
    ).toBe(false);

    expect(
      isZoomPanGestureTap({
        isControlTap: false,
        hadMultiTouch: true,
        maxTravel: 2,
        absDeltaX: 1,
        absDeltaY: 1,
        durationMs: 100,
      })
    ).toBe(false);

    expect(
      isZoomPanGestureTap({
        isControlTap: true,
        hadMultiTouch: false,
        maxTravel: 0,
        absDeltaX: 0,
        absDeltaY: 0,
        durationMs: 80,
      })
    ).toBe(false);

    expect(
      isZoomPanGestureTap({
        isControlTap: false,
        hadMultiTouch: false,
        maxTravel: 2,
        absDeltaX: 1,
        absDeltaY: 1,
        durationMs: 320,
      })
    ).toBe(false);
  });

  it('suppresses only synthetic dblclick immediately following a drag', () => {
    expect(
      resolveNextDoubleClickSuppression({
        prevClickWasDrag: false,
        currentWasDrag: true,
        elapsedSinceLastDragMs: Infinity,
      })
    ).toEqual({ suppressDoubleClick: true, nextPrevClickWasDrag: true });

    expect(
      resolveNextDoubleClickSuppression({
        prevClickWasDrag: true,
        currentWasDrag: false,
        elapsedSinceLastDragMs: 220,
      })
    ).toEqual({ suppressDoubleClick: true, nextPrevClickWasDrag: false });

    expect(
      resolveNextDoubleClickSuppression({
        prevClickWasDrag: false,
        currentWasDrag: false,
        elapsedSinceLastDragMs: 280,
      })
    ).toEqual({ suppressDoubleClick: false, nextPrevClickWasDrag: false });

    expect(
      resolveNextDoubleClickSuppression({
        prevClickWasDrag: true,
        currentWasDrag: false,
        elapsedSinceLastDragMs: 650,
      })
    ).toEqual({ suppressDoubleClick: false, nextPrevClickWasDrag: false });
  });

  it('finds virtual row indices across flat rows, bookshelf headers, and collapsed stacks', () => {
    const flatRows: VirtualRowSearchEntry[] = [
      { type: 'items', items: [{ id: 1, stack_id: null }, { id: 2, stack_id: null }] },
      { type: 'items', items: [{ id: 3, stack_id: 100 }, { id: 4, stack_id: null }] },
    ];
    expect(findVirtualRowIndexForMedia(flatRows, { id: 4 })).toBe(1);
    // Non-cover stack sibling falls back to matching stack_id row
    expect(findVirtualRowIndexForMedia(flatRows, { id: 99, stackId: 100 })).toBe(1);
    expect(findVirtualRowIndexForMedia(flatRows, { id: 999, stackId: 200 })).toBe(-1);
    expect(findVirtualRowIndexForMedia(flatRows, null)).toBe(-1);

    const bookshelfRows: VirtualRowSearchEntry[] = [
      { type: 'header' },
      { type: 'items', items: [{ id: 10, stack_id: null }] },
      { type: 'header' },
      { type: 'items', items: [{ id: 20, stack_id: null }, { id: 21, stack_id: 50 }] },
    ];
    expect(findVirtualRowIndexForMedia(bookshelfRows, { id: 10 })).toBe(1);
    expect(findVirtualRowIndexForMedia(bookshelfRows, { id: 21 })).toBe(3);
    expect(findVirtualRowIndexForMedia(bookshelfRows, { id: 22, stackId: 50 })).toBe(3);
  });

  it('checks whether a virtual row is fully visible in the viewport', () => {
    // Fully visible
    expect(
      isVirtualRowVisibleInViewport({
        rowStart: 200,
        rowEnd: 400,
        scrollTop: 100,
        viewportHeight: 600,
      })
    ).toBe(true);

    // Clipped at top or bottom, or completely offscreen
    expect(
      isVirtualRowVisibleInViewport({
        rowStart: 80,
        rowEnd: 280,
        scrollTop: 100,
        viewportHeight: 600,
      })
    ).toBe(false);
    expect(
      isVirtualRowVisibleInViewport({
        rowStart: 550,
        rowEnd: 750,
        scrollTop: 100,
        viewportHeight: 600,
      })
    ).toBe(false);
    expect(
      isVirtualRowVisibleInViewport({
        rowStart: 1200,
        rowEnd: 1400,
        scrollTop: 100,
        viewportHeight: 600,
      })
    ).toBe(false);

    // Row taller than viewport is visible when it covers viewport center
    expect(
      isVirtualRowVisibleInViewport({
        rowStart: 50,
        rowEnd: 950,
        scrollTop: 100,
        viewportHeight: 600,
      })
    ).toBe(true);
    expect(
      isVirtualRowVisibleInViewport({
        rowStart: 450,
        rowEnd: 1200,
        scrollTop: 100,
        viewportHeight: 600,
      })
    ).toBe(false);

    // Invalid viewport height returns false
    expect(
      isVirtualRowVisibleInViewport({
        rowStart: 0,
        rowEnd: 100,
        scrollTop: 0,
        viewportHeight: 0,
      })
    ).toBe(false);
  });

  it('sorts upload files naturally and stabilizes timestamps to preserve sequence order', () => {
    expect(compareFilenamesNatural('1.png', '2.png', 'en')).toBeLessThan(0);
    expect(compareFilenamesNatural('2.png', '10.png', 'en')).toBeLessThan(0);
    expect(compareFilenamesNatural('img_02.jpg', 'img_10.jpg', 'en')).toBeLessThan(0);

    // Simulated Windows Explorer drag-and-drop starting from #8 with identical timestamps
    const sameTs = Date.UTC(2025, 0, 10, 12, 0, 0);
    const dndSameTs = [8, 9, 10, 1, 2, 3, 4, 5, 6, 7].map((n) => ({
      name: `page_${n}.jpg`,
      lastModified: sameTs,
    }));
    expect(sortUploadFiles(dndSameTs, 'date-asc', 'en').map((f) => f.name)).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `page_${n}.jpg`)
    );
    expect(sortUploadFiles(dndSameTs, 'name-desc', 'en').map((f) => f.name)[0]).toBe('page_10.jpg');
    expect(sortUploadFiles(dndSameTs, 'original', 'en').map((f) => f.name)[0]).toBe('page_8.jpg');

    // Mixed timestamps: date takes priority, ties broken naturally by filename
    const mixed = [
      { name: '10.jpg', lastModified: sameTs },
      { name: '2.jpg', lastModified: sameTs },
      { name: 'early.jpg', lastModified: sameTs - 5000 },
      { name: 'late.jpg', lastModified: sameTs + 5000 },
    ];
    expect(sortUploadFiles(mixed, 'date-asc', 'en').map((f) => f.name)).toEqual([
      'early.jpg',
      '2.jpg',
      '10.jpg',
      'late.jpg',
    ]);
    expect(sortUploadFiles(mixed, 'date-desc', 'en').map((f) => f.name)).toEqual([
      'late.jpg',
      '10.jpg',
      '2.jpg',
      'early.jpg',
    ]);
    expect(sortUploadFiles(mixed, 'name-asc', 'en').map((f) => f.name)).toEqual([
      '2.jpg',
      '10.jpg',
      'early.jpg',
      'late.jpg',
    ]);

    // Single file keeps EXIF priority (preferClientLastModified=false)
    const single = prepareUploadBatch([{ name: 'only.jpg', lastModified: sameTs }]);
    expect(single).toEqual([
      {
        file: { name: 'only.jpg', lastModified: sameTs },
        effectiveLastModifiedMs: sameTs,
        preferClientLastModified: false,
      },
    ]);

    // Multi-file ascending with identical timestamps near nowMs -> strictly increasing without overflowing nowMs
    const nowMs = sameTs + 1;
    const ascNearNow = prepareUploadBatch(
      [
        { name: '3.jpg', lastModified: sameTs },
        { name: '1.jpg', lastModified: sameTs },
        { name: '2.jpg', lastModified: sameTs },
      ],
      { sortMode: 'date-asc', stabilizeTimestamps: true, timestampDirection: 'asc', locale: 'en', nowMs }
    );
    expect(ascNearNow.map((p) => p.file.name)).toEqual(['1.jpg', '2.jpg', '3.jpg']);
    expect(ascNearNow.every((p) => p.preferClientLastModified)).toBe(true);
    expect(ascNearNow[0].effectiveLastModifiedMs!).toBeLessThan(ascNearNow[1].effectiveLastModifiedMs!);
    expect(ascNearNow[1].effectiveLastModifiedMs!).toBeLessThan(ascNearNow[2].effectiveLastModifiedMs!);
    expect(ascNearNow[2].effectiveLastModifiedMs!).toBeLessThanOrEqual(nowMs);

    // Already strictly ascending timestamps remain unchanged
    const alreadyAsc = prepareUploadBatch(
      [
        { name: 'b.jpg', lastModified: sameTs + 1000 },
        { name: 'a.jpg', lastModified: sameTs },
      ],
      { sortMode: 'date-asc', stabilizeTimestamps: true, timestampDirection: 'asc', nowMs: sameTs + 5000 }
    );
    expect(alreadyAsc.map((p) => p.effectiveLastModifiedMs)).toEqual([sameTs, sameTs + 1000]);

    // Multi-file descending direction makes 1->2->3 appear first in newest-first (DESC) sort
    const descSeq = prepareUploadBatch(
      [
        { name: '1.jpg', lastModified: sameTs },
        { name: '2.jpg', lastModified: sameTs + 1000 },
        { name: '3.jpg', lastModified: sameTs + 2000 },
      ],
      { sortMode: 'name-asc', stabilizeTimestamps: true, timestampDirection: 'desc', locale: 'en', nowMs: sameTs + 5000 }
    );
    expect(descSeq.map((p) => p.file.name)).toEqual(['1.jpg', '2.jpg', '3.jpg']);
    expect(descSeq.map((p) => p.effectiveLastModifiedMs)).toEqual([
      sameTs + 2000,
      sameTs + 1999,
      sameTs + 1998,
    ]);
    expect(descSeq.every((p) => p.preferClientLastModified)).toBe(true);

    // Disabled stabilization preserves original timestamps and EXIF priority
    const unstabilized = prepareUploadBatch(
      [
        { name: '2.jpg', lastModified: sameTs },
        { name: '1.jpg', lastModified: sameTs },
      ],
      { sortMode: 'date-asc', stabilizeTimestamps: false, locale: 'en' }
    );
    expect(unstabilized.map((p) => p.file.name)).toEqual(['1.jpg', '2.jpg']);
    expect(unstabilized.every((p) => !p.preferClientLastModified)).toBe(true);
    expect(unstabilized.map((p) => p.effectiveLastModifiedMs)).toEqual([sameTs, sameTs]);

    // Upload order preferences normalization
    expect(normalizeUploadOrderPrefs(null)).toEqual(DEFAULT_UPLOAD_ORDER_PREFS);
    expect(
      normalizeUploadOrderPrefs({
        sortMode: 'name-asc',
        stabilizeTimestamps: false,
        timestampDirection: 'desc',
      })
    ).toEqual({
      sortMode: 'name-asc',
      stabilizeTimestamps: false,
      timestampDirection: 'desc',
    });
    expect(
      normalizeUploadOrderPrefs({
        sortMode: 'invalid-mode',
        stabilizeTimestamps: 'yes',
        timestampDirection: 'sideways',
      })
    ).toEqual(DEFAULT_UPLOAD_ORDER_PREFS);
  });
});
