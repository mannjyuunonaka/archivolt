import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_UPLOAD_ORDER_PREFS,
  UPLOAD_ORDER_PREFS_STORAGE_KEY,
  compareFilenamesNatural,
  getValidFileLastModifiedMs,
  normalizeUploadOrderPrefs,
  prepareUploadBatch,
  readStoredUploadOrderPrefs,
  sortUploadFiles,
  writeStoredUploadOrderPrefs,
  type UploadOrderFileLike,
  type UploadSortMode,
} from '../utils/uploadOrder.ts';
import {
  DEFAULT_VIEWER_PREFERENCES,
  SHORTCUT_ACTION_META,
  VIEWER_PREFS_CHANGED_EVENT,
  VIEWER_PREFS_STORAGE_KEY,
  findShortcutConflicts,
  formatShortcutLabel,
  getShortcutActionMeta,
  matchesShortcutKey,
  normalizeViewerPreferences,
  readStoredViewerPreferences,
  writeStoredViewerPreferences,
} from '../hooks/useViewerPreferences.ts';
import {
  assignUploadVolumeNumbers,
  buildRetryQueueItems,
  computeUploadProgress,
  computeUploadQueueSummary,
  filterActiveUploadItems,
  parseXhrErrorMessage,
  type UploadQueueItem,
} from '../hooks/useUploadQueue.ts';
import {
  MAX_NAV_HISTORY_LENGTH,
  clampNavHistoryIndex,
  classifyNavSnapshotTransition,
  pushNavHistorySnapshot,
  resolvePopStateTargetIndex,
  stepNavHistoryBack,
  stepNavHistoryForward,
  type NavHistoryState,
} from '../hooks/useNavigationHistory.ts';
import {
  DEFAULT_AI_SEARCH_LIMIT,
  DEFAULT_AI_SEARCH_THRESHOLD,
  buildAiSearchFilterKey,
  buildAiSearchMetaState,
  buildAiTextSearchParams,
  normalizeAiBatchStatus,
  shouldClearAiSearchForQuery,
} from '../hooks/useAiSearch.ts';
import { DEFAULT_QUERY, type NavStateSnapshot } from '../utils/appQueryState.ts';
import { t } from '../i18n/index.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function makeQueueItem(overrides: Partial<UploadQueueItem> & { id: string }): UploadQueueItem {
  return {
    file: { name: overrides.filename ?? 'sample.jpg', size: overrides.size ?? 1000 } as File,
    filename: overrides.filename ?? 'sample.jpg',
    size: overrides.size ?? 1000,
    loaded: 0,
    progress: 0,
    status: 'queued',
    options: { tagIds: [] },
    volumeNumber: null,
    ...overrides,
  };
}

function makeNavSnap(overrides: Partial<NavStateSnapshot> = {}): NavStateSnapshot {
  return {
    activePage: 'gallery',
    query: { ...DEFAULT_QUERY },
    activeSmartListId: null,
    previewFileId: null,
    isFolderModalOpen: false,
    ...overrides,
  };
}

// =============================================================================
// 1. uploadOrder.ts
// =============================================================================
describe('uploadOrder utilities & edge cases', () => {
  it('normalizes corrupt, partial, primitive, array, and valid upload order prefs', () => {
    expect(normalizeUploadOrderPrefs(null)).toEqual(DEFAULT_UPLOAD_ORDER_PREFS);
    expect(normalizeUploadOrderPrefs(undefined)).toEqual(DEFAULT_UPLOAD_ORDER_PREFS);
    expect(normalizeUploadOrderPrefs('date-asc')).toEqual(DEFAULT_UPLOAD_ORDER_PREFS);
    expect(normalizeUploadOrderPrefs(42)).toEqual(DEFAULT_UPLOAD_ORDER_PREFS);
    expect(normalizeUploadOrderPrefs(['name-asc'])).toEqual(DEFAULT_UPLOAD_ORDER_PREFS);

    // Returns a fresh object (does not alias defaults)
    const fresh = normalizeUploadOrderPrefs(null);
    fresh.sortMode = 'original';
    expect(DEFAULT_UPLOAD_ORDER_PREFS.sortMode).toBe('date-asc');

    // Partial & mixed valid/invalid fields
    expect(
      normalizeUploadOrderPrefs({
        sortMode: 'name-desc',
        stabilizeTimestamps: 'true',
        timestampDirection: 'up',
      })
    ).toEqual({
      sortMode: 'name-desc',
      stabilizeTimestamps: DEFAULT_UPLOAD_ORDER_PREFS.stabilizeTimestamps,
      timestampDirection: DEFAULT_UPLOAD_ORDER_PREFS.timestampDirection,
    });

    expect(
      normalizeUploadOrderPrefs({
        sortMode: 'bogus',
        stabilizeTimestamps: false,
        timestampDirection: 'desc',
      })
    ).toEqual({
      sortMode: DEFAULT_UPLOAD_ORDER_PREFS.sortMode,
      stabilizeTimestamps: false,
      timestampDirection: 'desc',
    });
  });

  it('reads/writes stored upload order prefs and survives missing or throwing localStorage', () => {
    // Node default (no window)
    expect(readStoredUploadOrderPrefs()).toEqual(DEFAULT_UPLOAD_ORDER_PREFS);
    expect(() => writeStoredUploadOrderPrefs(DEFAULT_UPLOAD_ORDER_PREFS)).not.toThrow();

    // Round-trip with memory storage
    const storage = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: storage });

    writeStoredUploadOrderPrefs({
      sortMode: 'name-asc',
      stabilizeTimestamps: false,
      timestampDirection: 'desc',
    });
    expect(readStoredUploadOrderPrefs()).toEqual({
      sortMode: 'name-asc',
      stabilizeTimestamps: false,
      timestampDirection: 'desc',
    });

    // Normalizes dirty data on write
    writeStoredUploadOrderPrefs({
      sortMode: 'invalid' as UploadSortMode,
      stabilizeTimestamps: true,
      timestampDirection: 'desc',
    });
    expect(JSON.parse(storage.getItem(UPLOAD_ORDER_PREFS_STORAGE_KEY)!)).toEqual({
      sortMode: 'date-asc',
      stabilizeTimestamps: true,
      timestampDirection: 'desc',
    });

    // Corrupt JSON falls back cleanly
    storage.setItem(UPLOAD_ORDER_PREFS_STORAGE_KEY, '{broken-json');
    expect(readStoredUploadOrderPrefs()).toEqual(DEFAULT_UPLOAD_ORDER_PREFS);

    // Throwing localStorage getter / methods
    vi.stubGlobal('window', {
      localStorage: {
        getItem() {
          throw new Error('SecurityError');
        },
        setItem() {
          throw new Error('QuotaExceededError');
        },
      },
    });
    expect(readStoredUploadOrderPrefs()).toEqual(DEFAULT_UPLOAD_ORDER_PREFS);
    expect(() => writeStoredUploadOrderPrefs(DEFAULT_UPLOAD_ORDER_PREFS)).not.toThrow();
  });

  it('compares filenames naturally across numeric segments, case, ties, and invalid locales', () => {
    expect(compareFilenamesNatural('page_2.png', 'page_10.png', 'en')).toBeLessThan(0);
    expect(compareFilenamesNatural('page_10.png', 'page_2.png', 'en')).toBeGreaterThan(0);
    expect(compareFilenamesNatural('same.jpg', 'same.jpg', 'en')).toBe(0);
    expect(compareFilenamesNatural('ch01_p2.jpg', 'ch1_p10.jpg', 'en')).toBeLessThan(0);

    // Case-insensitive primary, deterministic secondary tie-break
    expect(compareFilenamesNatural('alpha.jpg', 'Beta.jpg', 'en')).toBeLessThan(0);
    const caseCmp = compareFilenamesNatural('a.jpg', 'A.jpg', 'en');
    expect(caseCmp).not.toBe(0);
    expect(Math.sign(compareFilenamesNatural('A.jpg', 'a.jpg', 'en'))).toBe(-Math.sign(caseCmp));

    // Invalid BCP-47 locale does not throw
    expect(() => compareFilenamesNatural('2.jpg', '10.jpg', 'not_a_valid_locale!!!')).not.toThrow();
    expect(compareFilenamesNatural('2.jpg', '10.jpg', 'not_a_valid_locale!!!')).toBeLessThan(0);
  });

  it('validates file lastModified timestamps against epoch floor and non-finite numbers', () => {
    const minValid = Date.UTC(1975, 0, 1);
    expect(getValidFileLastModifiedMs({ name: 'a.jpg' })).toBeNull();
    expect(getValidFileLastModifiedMs({ name: 'a.jpg', lastModified: 0 })).toBeNull();
    expect(getValidFileLastModifiedMs({ name: 'a.jpg', lastModified: -1000 })).toBeNull();
    expect(getValidFileLastModifiedMs({ name: 'a.jpg', lastModified: Number.NaN })).toBeNull();
    expect(getValidFileLastModifiedMs({ name: 'a.jpg', lastModified: Number.POSITIVE_INFINITY })).toBeNull();
    expect(getValidFileLastModifiedMs({ name: 'a.jpg', lastModified: Number.NEGATIVE_INFINITY })).toBeNull();
    expect(getValidFileLastModifiedMs({ name: 'a.jpg', lastModified: minValid - 1 })).toBeNull();

    expect(getValidFileLastModifiedMs({ name: 'a.jpg', lastModified: minValid })).toBe(minValid);
    expect(getValidFileLastModifiedMs({ name: 'a.jpg', lastModified: minValid + 123.9 })).toBe(
      minValid + 123
    );
  });

  it('sorts upload files across all 5 UploadSortModes with null-last and stable tie-breaking', () => {
    const t1 = Date.UTC(2025, 4, 1, 10, 0, 0);
    const t2 = Date.UTC(2025, 4, 1, 12, 0, 0);
    const input: Array<UploadOrderFileLike & { tag: string }> = [
      { name: 'img_10.jpg', lastModified: t1, tag: 't1-10' },
      { name: 'img_2.jpg', lastModified: t1, tag: 't1-2' },
      { name: 'img_1.jpg', lastModified: 0, tag: 'invalid-ts' },
      { name: 'img_3.jpg', lastModified: t2, tag: 't2-3' },
      { name: 'img_2.jpg', lastModified: t1, tag: 't1-2-dup' },
    ];
    const snapshotBefore = input.map((f) => f.tag);

    expect(sortUploadFiles(input, 'original', 'en').map((f) => f.tag)).toEqual(snapshotBefore);
    expect(sortUploadFiles(input, 'date-asc', 'en').map((f) => f.tag)).toEqual([
      't1-2',
      't1-2-dup',
      't1-10',
      't2-3',
      'invalid-ts',
    ]);
    expect(sortUploadFiles(input, 'date-desc', 'en').map((f) => f.tag)).toEqual([
      't2-3',
      't1-10',
      't1-2',
      't1-2-dup',
      'invalid-ts',
    ]);
    expect(sortUploadFiles(input, 'name-asc', 'en').map((f) => f.tag)).toEqual([
      'invalid-ts',
      't1-2',
      't1-2-dup',
      't2-3',
      't1-10',
    ]);
    expect(sortUploadFiles(input, 'name-desc', 'en').map((f) => f.tag)).toEqual([
      't1-10',
      't2-3',
      't1-2',
      't1-2-dup',
      'invalid-ts',
    ]);

    // Name tie-breaker uses mtime (with null last)
    const sameName: Array<UploadOrderFileLike & { id: string }> = [
      { name: 'dup.jpg', lastModified: undefined, id: 'null' },
      { name: 'dup.jpg', lastModified: t2, id: 'newer' },
      { name: 'dup.jpg', lastModified: t1, id: 'older' },
    ];
    expect(sortUploadFiles(sameName, 'name-asc', 'en').map((f) => f.id)).toEqual([
      'older',
      'newer',
      'null',
    ]);
    expect(sortUploadFiles(sameName, 'name-desc', 'en').map((f) => f.id)).toEqual([
      'newer',
      'older',
      'null',
    ]);

    // Does not mutate caller array
    expect(input.map((f) => f.tag)).toEqual(snapshotBefore);
    expect(sortUploadFiles([], 'date-asc')).toEqual([]);
  });

  it('prepares upload batches with synthetic asc/desc timestamps, missing mtimes, and non-finite nowMs', () => {
    const base = Date.UTC(2025, 6, 1, 0, 0, 0);

    // Empty & single
    expect(prepareUploadBatch([])).toEqual([]);
    expect(prepareUploadBatch([{ name: 'no_ts.jpg', lastModified: 0 }])).toEqual([
      {
        file: { name: 'no_ts.jpg', lastModified: 0 },
        effectiveLastModifiedMs: null,
        preferClientLastModified: false,
      },
    ]);

    // All missing timestamps in asc & desc
    const missingFiles = [{ name: 'b.jpg' }, { name: 'a.jpg' }, { name: 'c.jpg' }];
    const ascMissing = prepareUploadBatch(missingFiles, {
      sortMode: 'name-asc',
      stabilizeTimestamps: true,
      timestampDirection: 'asc',
      nowMs: base,
    });
    expect(ascMissing.map((p) => p.file.name)).toEqual(['a.jpg', 'b.jpg', 'c.jpg']);
    expect(ascMissing.map((p) => p.effectiveLastModifiedMs)).toEqual([base - 2, base - 1, base]);

    const descMissing = prepareUploadBatch(missingFiles, {
      sortMode: 'name-asc',
      stabilizeTimestamps: true,
      timestampDirection: 'desc',
      nowMs: base,
    });
    expect(descMissing.map((p) => p.effectiveLastModifiedMs)).toEqual([base, base - 1, base - 2]);

    // Mixed valid + missing timestamps in asc
    const mixedAsc = prepareUploadBatch(
      [
        { name: '1.jpg', lastModified: undefined },
        { name: '2.jpg', lastModified: base },
        { name: '3.jpg', lastModified: base },
      ],
      {
        sortMode: 'name-asc',
        stabilizeTimestamps: true,
        timestampDirection: 'asc',
        nowMs: base,
      }
    );
    expect(mixedAsc.map((p) => p.effectiveLastModifiedMs)).toEqual([base - 2, base - 1, base]);

    // Already non-increasing valid timestamps with ties in desc preserve non-tied spacing
    const nonIncDesc = prepareUploadBatch(
      [
        { name: '1.jpg', lastModified: base + 5000 },
        { name: '2.jpg', lastModified: base + 5000 },
        { name: '3.jpg', lastModified: base + 1000 },
      ],
      {
        sortMode: 'original',
        stabilizeTimestamps: true,
        timestampDirection: 'desc',
        nowMs: base + 9000,
      }
    );
    expect(nonIncDesc.map((p) => p.effectiveLastModifiedMs)).toEqual([
      base + 5000,
      base + 4999,
      base + 1000,
    ]);

    // Non-finite nowMs falls back safely instead of yielding NaN
    const nanNowBatch = prepareUploadBatch([{ name: '1.jpg' }, { name: '2.jpg' }], {
      sortMode: 'name-asc',
      stabilizeTimestamps: true,
      timestampDirection: 'asc',
      nowMs: Number.NaN,
    });
    expect(Number.isFinite(nanNowBatch[0].effectiveLastModifiedMs)).toBe(true);
    expect(nanNowBatch[1].effectiveLastModifiedMs).toBe(
      nanNowBatch[0].effectiveLastModifiedMs! + 1
    );

    // Large batch preserves strict monotonicity without call-stack overflow
    const large = Array.from({ length: 5000 }, (_, i) => ({
      name: `frame_${i}.png`,
      lastModified: base,
    }));
    const preparedLarge = prepareUploadBatch(large, {
      sortMode: 'name-asc',
      stabilizeTimestamps: true,
      timestampDirection: 'asc',
      nowMs: base + 10000,
    });
    expect(preparedLarge).toHaveLength(5000);
    for (let i = 1; i < preparedLarge.length; i++) {
      expect(preparedLarge[i].effectiveLastModifiedMs!).toBeGreaterThan(
        preparedLarge[i - 1].effectiveLastModifiedMs!
      );
    }
  });
});

// =============================================================================
// 2. useViewerPreferences.ts
// =============================================================================
describe('useViewerPreferences utilities & edge cases', () => {
  it('normalizes corrupt, array, unknown, whitespace, and case-variant viewer preferences', () => {
    expect(normalizeViewerPreferences(undefined)).toEqual(DEFAULT_VIEWER_PREFERENCES);
    expect(normalizeViewerPreferences([])).toEqual(DEFAULT_VIEWER_PREFERENCES);
    expect(normalizeViewerPreferences('corrupt')).toEqual(DEFAULT_VIEWER_PREFERENCES);

    const normalized = normalizeViewerPreferences({
      swipeAxis: 'both',
      swipeSensitivity: 'firm',
      doubleTapZoomScale: 2,
      wheelDirection: 'inverted',
      longPressMs: 350,
      videoSkipSeconds: 10,
      pdfDefaultViewMode: 'single',
      gridHoverPreviewMode: 'off',
      gridHoverPreviewDelayMs: 300,
      unknownExtraField: 'should-be-dropped',
      shortcuts: {
        togglePlay: 'SPACE',
        nextMedia: '   ', // whitespace-only > 1 char -> invalid, fallback to default
        prevMedia: '\t', // tab -> invalid, fallback to default
        rotate: 'x'.repeat(21), // > 20 chars -> invalid, fallback to default
        toggleMute: 123, // non-string -> invalid
        toggleFavorite: 'k',
      },
    });

    expect(normalized.swipeAxis).toBe('both');
    expect(normalized.swipeSensitivity).toBe('firm');
    expect(normalized.doubleTapZoomScale).toBe(2);
    expect(normalized.wheelDirection).toBe('inverted');
    expect(normalized.longPressMs).toBe(350);
    expect(normalized.videoSkipSeconds).toBe(10);
    expect(normalized.pdfDefaultViewMode).toBe('single');
    expect(normalized.gridHoverPreviewMode).toBe('off');
    expect(normalized.gridHoverPreviewDelayMs).toBe(300);
    expect((normalized as unknown as Record<string, unknown>).unknownExtraField).toBeUndefined();

    expect(normalized.shortcuts.togglePlay).toBe(' ');
    expect(normalized.shortcuts.nextMedia).toBe(DEFAULT_VIEWER_PREFERENCES.shortcuts.nextMedia);
    expect(normalized.shortcuts.prevMedia).toBe(DEFAULT_VIEWER_PREFERENCES.shortcuts.prevMedia);
    expect(normalized.shortcuts.rotate).toBe(DEFAULT_VIEWER_PREFERENCES.shortcuts.rotate);
    expect(normalized.shortcuts.toggleMute).toBe(DEFAULT_VIEWER_PREFERENCES.shortcuts.toggleMute);
    expect(normalized.shortcuts.toggleFavorite).toBe('k');

    // Array shortcuts ignored safely
    expect(normalizeViewerPreferences({ shortcuts: ['a', 'b'] }).shortcuts).toEqual(
      DEFAULT_VIEWER_PREFERENCES.shortcuts
    );
  });

  it('handles storage read/write, throwing localStorage, and in-tab CustomEvent sync', () => {
    // No window in Node
    expect(readStoredViewerPreferences()).toEqual(DEFAULT_VIEWER_PREFERENCES);
    expect(() => writeStoredViewerPreferences(DEFAULT_VIEWER_PREFERENCES)).not.toThrow();

    const storage = createMemoryStorage();
    const dispatched: Array<{ type: string; detail: unknown }> = [];
    vi.stubGlobal(
      'CustomEvent',
      class MockCustomEvent {
        type: string;
        detail: unknown;
        constructor(type: string, init?: { detail?: unknown }) {
          this.type = type;
          this.detail = init?.detail;
        }
      }
    );
    vi.stubGlobal('window', {
      localStorage: storage,
      dispatchEvent(ev: { type: string; detail: unknown }) {
        dispatched.push(ev);
        return true;
      },
    });

    writeStoredViewerPreferences({
      ...DEFAULT_VIEWER_PREFERENCES,
      wheelDirection: 'inverted',
      videoSkipSeconds: 15,
    });
    expect(readStoredViewerPreferences().wheelDirection).toBe('inverted');
    expect(readStoredViewerPreferences().videoSkipSeconds).toBe(15);
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0].type).toBe(VIEWER_PREFS_CHANGED_EVENT);

    // Corrupt JSON in localStorage falls back cleanly
    storage.setItem(VIEWER_PREFS_STORAGE_KEY, 'not valid json');
    expect(readStoredViewerPreferences()).toEqual(DEFAULT_VIEWER_PREFERENCES);

    // Throwing localStorage.setItem STILL dispatches in-tab sync event
    const eventsAfterQuotaErr: Array<{ type: string; detail: unknown }> = [];
    vi.stubGlobal('window', {
      localStorage: {
        getItem() {
          throw new Error('blocked');
        },
        setItem() {
          throw new Error('QuotaExceededError');
        },
      },
      dispatchEvent(ev: { type: string; detail: unknown }) {
        eventsAfterQuotaErr.push(ev);
        return true;
      },
    });

    expect(readStoredViewerPreferences()).toEqual(DEFAULT_VIEWER_PREFERENCES);
    expect(() =>
      writeStoredViewerPreferences({ ...DEFAULT_VIEWER_PREFERENCES, swipeAxis: 'horizontal' })
    ).not.toThrow();
    expect(eventsAfterQuotaErr).toHaveLength(1);
    expect((eventsAfterQuotaErr[0].detail as { swipeAxis: string }).swipeAxis).toBe('horizontal');
  });

  it('matches shortcut keys across modifiers, IME isComposing, case, and special keys', () => {
    const baseEv = {
      key: 'f',
      code: 'KeyF',
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      isComposing: false,
    };

    // Case-insensitive single char
    expect(matchesShortcutKey(baseEv, 'f')).toBe(true);
    expect(matchesShortcutKey({ ...baseEv, key: 'F' }, 'f')).toBe(true);
    expect(matchesShortcutKey(baseEv, 'F')).toBe(true);

    // Modifiers always reject
    expect(matchesShortcutKey({ ...baseEv, ctrlKey: true }, 'f')).toBe(false);
    expect(matchesShortcutKey({ ...baseEv, metaKey: true }, 'f')).toBe(false);
    expect(matchesShortcutKey({ ...baseEv, altKey: true }, 'f')).toBe(false);

    // IME composition guards: isComposing, Process key, keyCode 229
    expect(
      matchesShortcutKey(
        { key: ' ', code: 'Space', ctrlKey: false, metaKey: false, altKey: false, isComposing: true },
        ' '
      )
    ).toBe(false);
    expect(
      matchesShortcutKey(
        { key: 'Process', code: 'Space', ctrlKey: false, metaKey: false, altKey: false },
        ' '
      )
    ).toBe(false);
    expect(
      matchesShortcutKey(
        { key: 'Enter', code: 'Enter', ctrlKey: false, metaKey: false, altKey: false, keyCode: 229 },
        'Enter'
      )
    ).toBe(false);

    // Space and special keys
    expect(
      matchesShortcutKey(
        { key: ' ', code: 'Space', ctrlKey: false, metaKey: false, altKey: false },
        'Space'
      )
    ).toBe(true);
    expect(
      matchesShortcutKey(
        { key: 'Spacebar', code: 'Space', ctrlKey: false, metaKey: false, altKey: false },
        ' '
      )
    ).toBe(true);
    expect(
      matchesShortcutKey(
        { key: 'ArrowRight', code: 'ArrowRight', ctrlKey: false, metaKey: false, altKey: false },
        'arrowright'
      )
    ).toBe(true);
    expect(
      matchesShortcutKey(
        { key: '/', code: 'Slash', ctrlKey: false, metaKey: false, altKey: false },
        '/'
      )
    ).toBe(true);

    // Empty / whitespace-only bindings reject
    expect(matchesShortcutKey(baseEv, '')).toBe(false);
    expect(matchesShortcutKey({ ...baseEv, key: '   ' }, '   ')).toBe(false);
  });

  it('formats shortcut labels in EN/JA and returns localized shortcut action metadata', () => {
    expect(formatShortcutLabel('ArrowLeft')).toBe('←');
    expect(formatShortcutLabel('arrowright')).toBe('→');
    expect(formatShortcutLabel('ArrowUp')).toBe('↑');
    expect(formatShortcutLabel('ArrowDown')).toBe('↓');
    expect(formatShortcutLabel('Enter')).toBe('Enter');
    expect(formatShortcutLabel(' ')).toBe('Space');
    expect(formatShortcutLabel('space')).toBe('Space');
    expect(formatShortcutLabel('m')).toBe('M');
    expect(formatShortcutLabel('Backspace')).toBe('Backspace');

    const unsetEn = formatShortcutLabel('', 'en');
    const unsetJa = formatShortcutLabel('', 'ja');
    expect(unsetEn).toBe(t('common.unset', undefined, 'en'));
    expect(unsetJa).toBe(t('common.unset', undefined, 'ja'));
    expect(unsetEn).not.toBe(unsetJa);
    expect(formatShortcutLabel('   ', 'en')).toBe(unsetEn);

    const metaEn = getShortcutActionMeta('en');
    const metaJa = getShortcutActionMeta('ja');
    expect(metaEn).toHaveLength(SHORTCUT_ACTION_META.length);
    expect(metaJa).toHaveLength(SHORTCUT_ACTION_META.length);
    expect(metaEn.map((m) => m.action)).toEqual(SHORTCUT_ACTION_META.map((m) => m.action));
    for (let i = 0; i < metaEn.length; i++) {
      expect(metaEn[i].label.length).toBeGreaterThan(0);
      expect(metaEn[i].description.length).toBeGreaterThan(0);
      expect(metaJa[i].label.length).toBeGreaterThan(0);
      expect(metaJa[i].description.length).toBeGreaterThan(0);
      expect(metaEn[i].label).not.toBe(metaJa[i].label);
    }
  });

  it('detects shortcut conflicts across case/Space variants while ignoring empty bindings', () => {
    expect(findShortcutConflicts(DEFAULT_VIEWER_PREFERENCES.shortcuts).size).toBe(0);

    // Multiple empty/whitespace bindings should NOT conflict with each other
    const withEmpties = findShortcutConflicts({
      ...DEFAULT_VIEWER_PREFERENCES.shortcuts,
      rotate: '',
      toggleMute: '   ',
      toggleInspector: '',
    });
    expect(withEmpties.size).toBe(0);

    // Space vs 'Space' + case-variant multi-char + 3-way conflict
    const conflicts = findShortcutConflicts({
      ...DEFAULT_VIEWER_PREFERENCES.shortcuts,
      togglePlay: ' ',
      toggleMute: 'Space',
      nextMedia: 'ArrowRight',
      prevMedia: 'arrowright',
      rotate: 'F',
      videoSeekBack: 'f',
      toggleFavorite: 'f',
    });
    expect(conflicts).toEqual(
      new Set([
        'togglePlay',
        'toggleMute',
        'nextMedia',
        'prevMedia',
        'rotate',
        'videoSeekBack',
        'toggleFavorite',
      ])
    );
  });
});

// =============================================================================
// 3. useUploadQueue.ts
// =============================================================================
describe('useUploadQueue pure calculations & helpers', () => {
  it('parses XHR error responses safely across JSON, malformed bodies, and HTTP statuses', () => {
    expect(
      parseXhrErrorMessage({
        status: 400,
        responseText: JSON.stringify({ error: 'Duplicate file detected' }),
      })
    ).toBe('Duplicate file detected');

    // Non-string or blank JSON error falls back to HTTP status text
    expect(
      parseXhrErrorMessage({
        status: 413,
        responseText: JSON.stringify({ error: '   ' }),
      })
    ).toBe(t('hook.uploadSizeExceeded'));
    expect(
      parseXhrErrorMessage({
        status: 401,
        responseText: JSON.stringify({ error: 500 }),
      })
    ).toBe(t('hook.uploadAuthExpired'));

    // Non-JSON HTML error page
    expect(
      parseXhrErrorMessage({
        status: 502,
        responseText: '<html>502 Bad Gateway</html>',
      })
    ).toBe(t('hook.uploadHttpFailed', { status: 502 }));

    // Network loss (status 0)
    expect(parseXhrErrorMessage({ status: 0, responseText: '' })).toBe(
      t('hook.uploadNetworkLost')
    );
  });

  it('computes clamped upload progress and assigns PDF-incremental volume numbers', () => {
    expect(computeUploadProgress(500, 1000, 1000, true)).toEqual({ loaded: 500, progress: 50 });
    // Caps at 99% until onload finishes server-side transition
    expect(computeUploadProgress(1000, 1000, 1000, true)).toEqual({ loaded: 1000, progress: 99 });
    // Non-computable falls back to itemSize
    expect(computeUploadProgress(250, 0, 1000, false)).toEqual({ loaded: 250, progress: 25 });
    // Sanitizes negative / NaN / oversized values
    expect(computeUploadProgress(-50, 1000, 1000, true)).toEqual({ loaded: 0, progress: 0 });
    expect(computeUploadProgress(Number.NaN, Number.NaN, 1000, true)).toEqual({
      loaded: 0,
      progress: 0,
    });
    expect(computeUploadProgress(2000, 2000, 1000, true)).toEqual({ loaded: 1000, progress: 99 });

    // Volume numbering increments only for PDFs
    expect(
      assignUploadVolumeNumbers(
        [{ name: 'cover.jpg' }, { name: 'vol1.pdf' }, { name: 'VOL2.PDF' }, { name: 'extra.png' }],
        5
      )
    ).toEqual([5, 5, 6, 5]);
    expect(assignUploadVolumeNumbers([{ name: 'a.pdf' }], null)).toEqual([null]);
    expect(assignUploadVolumeNumbers([{ name: 'a.pdf' }], Number.NaN)).toEqual([null]);
  });

  it('computes upload queue summary accurately and excludes failed/canceled bytes from ETA', () => {
    // Empty queue
    expect(computeUploadQueueSummary([], 0)).toEqual({
      totalCount: 0,
      doneCount: 0,
      activeCount: 0,
      queuedCount: 0,
      failedCount: 0,
      canceledCount: 0,
      totalBytes: 0,
      loadedBytes: 0,
      overallPercent: 0,
      isUploading: false,
      currentItem: null,
      speedBytesPerSec: 0,
      etaSeconds: null,
    });

    const uploadingItem = makeQueueItem({
      id: 'u2',
      size: 10_000,
      loaded: 5_000,
      status: 'uploading',
    });
    const items: UploadQueueItem[] = [
      makeQueueItem({ id: 'u1', size: 10_000, loaded: 10_000, status: 'done' }),
      uploadingItem,
      makeQueueItem({ id: 'u3', size: 10_000, loaded: 0, status: 'processing' }),
      makeQueueItem({ id: 'u4', size: 10_000, loaded: 0, status: 'queued' }),
      makeQueueItem({ id: 'u5', size: 100_000, loaded: 0, status: 'error' }),
      makeQueueItem({ id: 'u6', size: 50_000, loaded: 0, status: 'canceled' }),
    ];

    // Pending bytes for ETA = uploading remaining (5,000) + queued (10,000) = 15,000
    // Does NOT include failed (100,000), canceled (50,000), or processing (already uploaded)
    const summary = computeUploadQueueSummary(items, 5_000);
    expect(summary.totalCount).toBe(6);
    expect(summary.doneCount).toBe(1);
    expect(summary.activeCount).toBe(2);
    expect(summary.queuedCount).toBe(1);
    expect(summary.failedCount).toBe(1);
    expect(summary.canceledCount).toBe(1);
    expect(summary.totalBytes).toBe(140_000);
    expect(summary.loadedBytes).toBe(25_000); // done(10k) + uploading(5k) + processing(10k)
    expect(summary.overallPercent).toBe(Math.round((25_000 / 140_000) * 100));
    expect(summary.isUploading).toBe(true);
    expect(summary.currentItem).toBe(uploadingItem);
    expect(summary.etaSeconds).toBe(3); // 15,000 / 5,000 = 3s

    // Low speed (<= 1024 B/s) or non-finite speed suppresses ETA
    expect(computeUploadQueueSummary(items, 1024).etaSeconds).toBeNull();
    expect(computeUploadQueueSummary(items, Number.POSITIVE_INFINITY).etaSeconds).toBeNull();
    expect(computeUploadQueueSummary(items, Number.NaN).speedBytesPerSec).toBe(0);

    // Zero-byte files fall back to doneCount / activeTotal percentage
    const zeroByteSummary = computeUploadQueueSummary(
      [
        makeQueueItem({ id: 'z1', size: 0, status: 'done' }),
        makeQueueItem({ id: 'z2', size: 0, status: 'queued' }),
        makeQueueItem({ id: 'z3', size: 0, status: 'canceled' }),
      ],
      0
    );
    expect(zeroByteSummary.overallPercent).toBe(50);

    // Sanitizes corrupt negative/NaN loaded & size values
    const corruptSummary = computeUploadQueueSummary(
      [makeQueueItem({ id: 'c1', size: 1000, loaded: -500, status: 'uploading' })],
      2000
    );
    expect(corruptSummary.loadedBytes).toBe(0);
    expect(corruptSummary.overallPercent).toBe(0);
  });

  it('retries only error/canceled items and filters active items cleanly', () => {
    const items: UploadQueueItem[] = [
      makeQueueItem({ id: 'done', status: 'done', progress: 100, loaded: 1000 }),
      makeQueueItem({ id: 'err', status: 'error', progress: 40, loaded: 400, errorMessage: 'boom', completedAt: 123 }),
      makeQueueItem({ id: 'can', status: 'canceled', progress: 10, loaded: 100, errorMessage: 'stop', completedAt: 456 }),
      makeQueueItem({ id: 'up', status: 'uploading', progress: 50, loaded: 500 }),
      makeQueueItem({ id: 'proc', status: 'processing', progress: 100, loaded: 1000 }),
      makeQueueItem({ id: 'q', status: 'queued' }),
    ];

    // Retrying a 'done' or unknown item is a no-op
    expect(buildRetryQueueItems(items, 'done').retriedIds).toEqual([]);
    expect(buildRetryQueueItems(items, 'missing').retriedIds).toEqual([]);

    // Retrying single failed item resets only that item
    const single = buildRetryQueueItems(items, 'err');
    expect(single.retriedIds).toEqual(['err']);
    const retriedErr = single.nextItems.find((i) => i.id === 'err')!;
    expect(retriedErr.status).toBe('queued');
    expect(retriedErr.loaded).toBe(0);
    expect(retriedErr.progress).toBe(0);
    expect(retriedErr.errorMessage).toBeUndefined();
    expect(retriedErr.completedAt).toBeUndefined();
    expect(single.nextItems.find((i) => i.id === 'can')!.status).toBe('canceled');

    // Bulk retry resets both error and canceled
    const bulk = buildRetryQueueItems(items);
    expect(bulk.retriedIds).toEqual(['err', 'can']);

    // clearFinished keeps only queued/uploading/processing
    expect(filterActiveUploadItems(items).map((i) => i.id)).toEqual(['up', 'proc', 'q']);
  });
});

// =============================================================================
// 4. useNavigationHistory.ts
// =============================================================================
describe('useNavigationHistory stack transitions & pointer clamping', () => {
  it('clamps history pointers safely for empty, negative, overflow, float, and NaN indices', () => {
    expect(clampNavHistoryIndex(0, 0)).toBe(0);
    expect(clampNavHistoryIndex(-5, 3)).toBe(0);
    expect(clampNavHistoryIndex(99, 3)).toBe(2);
    expect(clampNavHistoryIndex(1.9, 3)).toBe(1);
    expect(clampNavHistoryIndex(Number.NaN, 3)).toBe(0);
    expect(clampNavHistoryIndex(Number.POSITIVE_INFINITY, 3)).toBe(0);
  });

  it('classifies noop, replace (lightbox flip & search typing), and push transitions', () => {
    const base = makeNavSnap();
    expect(classifyNavSnapshotTransition(base, makeNavSnap())).toBe('noop');

    // Typing in search box -> replace
    expect(
      classifyNavSnapshotTransition(
        base,
        makeNavSnap({ query: { ...DEFAULT_QUERY, searchText: 'cat' } })
      )
    ).toBe('replace');

    // Opening lightbox -> push; flipping between images -> replace; closing lightbox -> push
    const open10 = makeNavSnap({ previewFileId: 10 });
    const open11 = makeNavSnap({ previewFileId: 11 });
    expect(classifyNavSnapshotTransition(base, open10)).toBe('push');
    expect(classifyNavSnapshotTransition(open10, open11)).toBe('replace');
    expect(classifyNavSnapshotTransition(open11, base)).toBe('push');

    // Page, tag, smartList, folderModal changes -> push
    expect(classifyNavSnapshotTransition(base, makeNavSnap({ activePage: 'tag-manager' }))).toBe(
      'push'
    );
    expect(classifyNavSnapshotTransition(base, makeNavSnap({ activeSmartListId: 7 }))).toBe('push');
    expect(classifyNavSnapshotTransition(base, makeNavSnap({ isFolderModalOpen: true }))).toBe(
      'push'
    );
    expect(
      classifyNavSnapshotTransition(
        base,
        makeNavSnap({ query: { ...DEFAULT_QUERY, includeTagIds: [1] } })
      )
    ).toBe('push');
  });

  it('pushes, deduplicates, replaces without losing forward history, truncates, and bounds max length', () => {
    const s0 = makeNavSnap();
    const s1 = makeNavSnap({ activePage: 'tag-manager' });
    const s2 = makeNavSnap({ activePage: 'smart-list-manager' });

    // Empty stack push initializes cleanly
    const init = pushNavHistorySnapshot({ stack: [], index: 0 }, s0);
    expect(init.action).toBe('push');
    expect(init.state).toEqual({ stack: [s0], index: 0 });

    // Push s1, deduplicate s1, push s2
    const after1 = pushNavHistorySnapshot(init.state, s1);
    expect(after1.state.index).toBe(1);
    const dup1 = pushNavHistorySnapshot(after1.state, s1);
    expect(dup1.action).toBe('noop');
    expect(dup1.state).toBe(after1.state);

    const after2 = pushNavHistorySnapshot(after1.state, s2);
    expect(after2.state.stack).toHaveLength(3);
    expect(after2.state.index).toBe(2);

    // Step back to index 1, replace via search text -> preserves forward entry s2!
    const back1 = stepNavHistoryBack(after2.state);
    expect(back1.moved).toBe(true);
    expect(back1.snapshot).toBe(s1);
    expect(back1.state.index).toBe(1);

    const s1Typed = makeNavSnap({
      activePage: 'tag-manager',
      query: { ...DEFAULT_QUERY, searchText: 'abc' },
    });
    const replaced = pushNavHistorySnapshot(back1.state, s1Typed);
    expect(replaced.action).toBe('replace');
    expect(replaced.state.stack).toHaveLength(3);
    expect(replaced.state.index).toBe(1);
    expect(replaced.state.stack[2]).toBe(s2);

    // Pushing a new branch from index 1 truncates forward entry s2
    const sBranch = makeNavSnap({ isFolderModalOpen: true });
    const branched = pushNavHistorySnapshot(replaced.state, sBranch);
    expect(branched.action).toBe('push');
    expect(branched.state.stack).toHaveLength(3);
    expect(branched.state.index).toBe(2);
    expect(branched.state.stack[2]).toBe(sBranch);

    // Max length bounding (default 60)
    let state: NavHistoryState = { stack: [makeNavSnap()], index: 0 };
    for (let i = 1; i <= MAX_NAV_HISTORY_LENGTH + 15; i++) {
      state = pushNavHistorySnapshot(state, makeNavSnap({ activeSmartListId: i })).state;
    }
    expect(state.stack).toHaveLength(MAX_NAV_HISTORY_LENGTH);
    expect(state.index).toBe(MAX_NAV_HISTORY_LENGTH - 1);
    expect(state.stack[0].activeSmartListId).toBe(16);
    expect(state.stack[state.index].activeSmartListId).toBe(MAX_NAV_HISTORY_LENGTH + 15);
  });

  it('steps back/forward with clamping and validates popstate indices strictly', () => {
    const s0 = makeNavSnap({ activeSmartListId: 1 });
    const s1 = makeNavSnap({ activeSmartListId: 2 });

    // Empty stack
    expect(stepNavHistoryBack({ stack: [], index: 0 })).toEqual({
      state: { stack: [], index: 0 },
      snapshot: null,
      moved: false,
    });
    expect(stepNavHistoryForward({ stack: [], index: 0 })).toEqual({
      state: { stack: [], index: 0 },
      snapshot: null,
      moved: false,
    });

    // Boundary stops
    expect(stepNavHistoryBack({ stack: [s0, s1], index: 0 }).moved).toBe(false);
    expect(stepNavHistoryForward({ stack: [s0, s1], index: 1 }).moved).toBe(false);

    // Corrupted out-of-range pointer is clamped safely instead of returning undefined snapshot
    const clampedBack = stepNavHistoryBack({ stack: [s0, s1], index: 99 });
    expect(clampedBack.moved).toBe(true);
    expect(clampedBack.state.index).toBe(0);
    expect(clampedBack.snapshot).toBe(s0);

    const clampedFwd = stepNavHistoryForward({ stack: [s0, s1], index: -10 });
    expect(clampedFwd.moved).toBe(true);
    expect(clampedFwd.state.index).toBe(1);
    expect(clampedFwd.snapshot).toBe(s1);

    // popstate index validation rejects floats, NaN, Infinity, negatives, out-of-range
    expect(resolvePopStateTargetIndex({ allusionNav: true, idx: 0 }, 3)).toBe(0);
    expect(resolvePopStateTargetIndex({ allusionNav: true, idx: 2 }, 3)).toBe(2);
    expect(resolvePopStateTargetIndex({ allusionNav: true, idx: 3 }, 3)).toBeNull();
    expect(resolvePopStateTargetIndex({ allusionSentinel: true, idx: -1 }, 3)).toBeNull();
    expect(resolvePopStateTargetIndex({ idx: 1.5 }, 3)).toBeNull();
    expect(resolvePopStateTargetIndex({ idx: Number.NaN }, 3)).toBeNull();
    expect(resolvePopStateTargetIndex({ idx: Number.POSITIVE_INFINITY }, 3)).toBeNull();
    expect(resolvePopStateTargetIndex({ idx: '1' }, 3)).toBeNull();
    expect(resolvePopStateTargetIndex(null, 3)).toBeNull();
    expect(resolvePopStateTargetIndex({ idx: 0 }, 0)).toBeNull();
  });
});

// =============================================================================
// 5. useAiSearch.ts
// =============================================================================
describe('useAiSearch pure state & query helpers', () => {
  it('normalizes AI batch status with clamping and safe fallbacks', () => {
    expect(normalizeAiBatchStatus(null)).toEqual({
      isRunning: false,
      progressPercent: 0,
      unembeddedCount: 0,
      autoEnabled: true,
      jobMode: null,
    });

    expect(
      normalizeAiBatchStatus({
        isBatchRunning: true,
        progressPercent: 145,
        unembeddedCount: 12.8,
        jobMode: 'manual',
        autoConfig: {
          enabled: false,
          triggerOnIngest: true,
          periodicEnabled: false,
          intervalMinutes: 10,
          chunkDelayMs: 100,
          maxImagesPerAutoCycle: 50,
          debounceMs: 500,
        },
      })
    ).toEqual({
      isRunning: true,
      progressPercent: 100,
      unembeddedCount: 12,
      autoEnabled: false,
      jobMode: 'manual',
    });

    expect(
      normalizeAiBatchStatus({
        isBatchRunning: false,
        progressPercent: Number.NaN,
        unembeddedCount: -9,
        jobMode: 'unknown' as 'manual',
      })
    ).toEqual({
      isRunning: false,
      progressPercent: 0,
      unembeddedCount: 0,
      autoEnabled: true,
      jobMode: null,
    });
  });

  it('detects when AI search should be cleared (including PDF mode) and builds canonical filter keys', () => {
    expect(shouldClearAiSearchForQuery({ isDeleted: false, mediaType: 'all' }, null)).toBe(false);
    expect(shouldClearAiSearchForQuery({ isDeleted: false, mediaType: 'image' }, null)).toBe(false);
    expect(shouldClearAiSearchForQuery({ isDeleted: true, mediaType: 'all' }, null)).toBe(true);
    expect(shouldClearAiSearchForQuery({ isDeleted: false, mediaType: 'all' }, 42)).toBe(true);
    expect(shouldClearAiSearchForQuery({ isDeleted: false, mediaType: 'pdf' }, null)).toBe(true);

    const q1 = {
      ...DEFAULT_QUERY,
      includeMode: 'OR' as const,
      includeTagIds: [1, 2],
      excludeTagIds: [9],
      favoriteOnly: true,
      folderId: 3,
      recursive: false,
    };
    const q2 = {
      ...q1,
      searchText: 'ignored',
      sortBy: 'filename' as const,
    };
    const k1 = buildAiSearchFilterKey(q1);
    const k2 = buildAiSearchFilterKey(q2);
    expect(k1).toBe(k2);
    expect(k1).toBe('OR:1,2:9:1:3:0');
  });

  it('builds AI text search URLSearchParams and sanitizes empty queries, thresholds, and limits', () => {
    // Empty / whitespace queries return null
    expect(buildAiTextSearchParams({ rawText: '', query: DEFAULT_QUERY })).toBeNull();
    expect(buildAiTextSearchParams({ rawText: '   \t\n  ', query: DEFAULT_QUERY })).toBeNull();

    // Minimal trimmed query with defaults
    const basic = buildAiTextSearchParams({
      rawText: '  sunset beach  ',
      query: DEFAULT_QUERY,
    })!;
    expect(basic.queryText).toBe('sunset beach');
    expect(basic.params.get('q')).toBe('sunset beach');
    expect(basic.params.get('limit')).toBe(String(DEFAULT_AI_SEARCH_LIMIT));
    expect(basic.params.get('threshold')).toBe(String(DEFAULT_AI_SEARCH_THRESHOLD));
    expect(basic.params.get('includeAlreadyTagged')).toBe('1');
    expect(basic.params.has('untaggedOnly')).toBe(false);
    expect(basic.params.has('includeMode')).toBe(false);
    expect(basic.params.has('folderId')).toBe(false);
    expect(basic.params.has('recursive')).toBe(false);

    // Full filters + invalid/out-of-range threshold and limit clamping
    const full = buildAiTextSearchParams({
      rawText: '#portrait -sketch',
      threshold: 2.5,
      untaggedOnly: true,
      includeAlreadyTagged: false,
      limit: -10,
      query: {
        ...DEFAULT_QUERY,
        includeMode: 'OR',
        includeTagIds: [10, 20],
        excludeTagIds: [30],
        favoriteOnly: true,
        folderId: 7,
        recursive: false,
      },
    })!;
    expect(full.params.get('threshold')).toBe('1');
    expect(full.params.get('limit')).toBe(String(DEFAULT_AI_SEARCH_LIMIT));
    expect(full.params.get('includeAlreadyTagged')).toBe('0');
    expect(full.params.get('untaggedOnly')).toBe('1');
    expect(full.params.get('includeTagIds')).toBe('10,20');
    expect(full.params.get('excludeTagIds')).toBe('30');
    expect(full.params.get('includeMode')).toBe('OR');
    expect(full.params.get('favoriteOnly')).toBe('1');
    expect(full.params.get('folderId')).toBe('7');
    expect(full.params.get('recursive')).toBe('0');

    // NaN / negative thresholds clamped safely
    expect(
      buildAiTextSearchParams({ rawText: 'sky', threshold: Number.NaN, query: DEFAULT_QUERY })!
        .params.get('threshold')
    ).toBe(String(DEFAULT_AI_SEARCH_THRESHOLD));
    expect(
      buildAiTextSearchParams({ rawText: 'sky', threshold: -0.4, query: DEFAULT_QUERY })!
        .params.get('threshold')
    ).toBe('0');
  });

  it('builds normalized AiSearchMetaState with fallbacks for partial or corrupt responses', () => {
    const fullMeta = buildAiSearchMetaState(
      {
        query: '青い海',
        translatedPrompt: 'blue ocean',
        wasTranslated: true,
        totalElapsedMs: 142,
        searchElapsedMs: 80,
        indexedCount: 2500,
        matchedTags: [
          {
            id: 1,
            name: '海',
            color: '#3b82f6',
            parent_id: null,
            matchType: 'exact',
            taggedCount: 15,
            indexedSampleCount: 12,
          },
        ],
        negativeTags: [
          {
            id: 2,
            name: '山',
            color: '#22c55e',
            reason: 'explicit_query',
            indexedSampleCount: 8,
          },
        ],
        exclusiveSiblingExcludedCount: 4,
        usedNegativeLearning: true,
        includeAlreadyTagged: false,
        alreadyTaggedExcludedCount: 11,
        autoEmbeddedCount: 3,
        usedTagPrototypes: true,
      },
      'fallback',
      true
    );

    expect(fullMeta.query).toBe('青い海');
    expect(fullMeta.translatedPrompt).toBe('blue ocean');
    expect(fullMeta.wasTranslated).toBe(true);
    expect(fullMeta.elapsedMs).toBe(142);
    expect(fullMeta.indexedCount).toBe(2500);
    expect(fullMeta.matchedTags).toHaveLength(1);
    expect(fullMeta.negativeTags).toHaveLength(1);
    expect(fullMeta.exclusiveSiblingExcludedCount).toBe(4);
    expect(fullMeta.usedNegativeLearning).toBe(true);
    expect(fullMeta.includeAlreadyTagged).toBe(false);
    expect(fullMeta.alreadyTaggedExcludedCount).toBe(11);
    expect(fullMeta.autoEmbeddedCount).toBe(3);
    expect(fullMeta.usedTagPrototypes).toBe(true);

    // Partial/corrupt response falls back cleanly without NaN or undefined arrays
    const fallbackMeta = buildAiSearchMetaState(
      {
        query: '   ',
        searchElapsedMs: 55,
        indexedCount: -5,
        exclusiveSiblingExcludedCount: Number.NaN,
      },
      'ocean',
      false
    );
    expect(fallbackMeta).toEqual({
      query: 'ocean',
      translatedPrompt: 'ocean',
      wasTranslated: false,
      elapsedMs: 55,
      indexedCount: 0,
      matchedTags: [],
      negativeTags: [],
      exclusiveSiblingExcludedCount: 0,
      usedNegativeLearning: false,
      includeAlreadyTagged: false,
      alreadyTaggedExcludedCount: 0,
      autoEmbeddedCount: 0,
      usedTagPrototypes: false,
    });
  });
});
