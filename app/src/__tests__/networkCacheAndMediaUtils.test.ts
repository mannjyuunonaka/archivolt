import { describe, it, expect, vi, afterEach } from 'vitest';
import { fetchWithRetry } from '../utils/resilientFetch.ts';
import { isChunkLoadError, lazyWithRetry } from '../utils/lazyWithRetry.ts';
import {
  subscribeStackCache,
  getStackCache,
  setStackCache,
  invalidateStackCache,
  saveStackReorderDebounced,
  flushStackReorder,
} from '../utils/stackCache.ts';
import {
  formatDownloadBytes,
  triggerBrowserDownload,
  downloadSingleMedia,
  prepareAndDownloadBatchMedia,
  type BatchDownloadPrepareResult,
} from '../utils/downloadHelper.ts';
import {
  readSavedMuteState,
  saveMuteState,
  syncVideoMuteState,
  releaseVideoElement,
  isRecentTagToggleAutoAdvance,
  prefetchStackFiles,
} from '../utils/lightboxMedia.ts';
import { t } from '../i18n/index.ts';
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
    width: 800,
    height: 600,
    aspect_ratio: 800 / 600,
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

function makeResponse(
  status: number,
  body?: unknown,
  options?: { jsonThrows?: boolean }
): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (options?.jsonThrows) {
        throw new SyntaxError('Unexpected token in JSON');
      }
      return body;
    },
  } as unknown as Response;
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(ticks: number = 10): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await Promise.resolve();
  }
}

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

interface MockAnchorElement {
  href: string;
  download: string;
  rel: string;
  style: { display: string };
  parentNode: { removeChild: (el: MockAnchorElement) => void } | null;
  click: ReturnType<typeof vi.fn>;
}

function setupMockDocument() {
  const appended: MockAnchorElement[] = [];
  const removed: MockAnchorElement[] = [];

  const body = {
    appendChild: vi.fn((el: MockAnchorElement) => {
      el.parentNode = body;
      appended.push(el);
      return el;
    }),
    removeChild: vi.fn((el: MockAnchorElement) => {
      el.parentNode = null;
      removed.push(el);
      return el;
    }),
  };

  const createdLinks: MockAnchorElement[] = [];
  const doc = {
    body,
    createElement: vi.fn((tag: string) => {
      expect(tag).toBe('a');
      const link: MockAnchorElement = {
        href: '',
        download: '',
        rel: '',
        style: { display: '' },
        parentNode: null,
        click: vi.fn(),
      };
      createdLinks.push(link);
      return link;
    }),
  };

  vi.stubGlobal('document', doc);
  return { doc, body, createdLinks, appended, removed };
}

function invokeLazyFactory<T extends React.ComponentType<any>>(
  lazyComp: React.LazyExoticComponent<T>
): Promise<{ default: T }> {
  const payload = (
    lazyComp as unknown as {
      _payload?: { _result?: () => Promise<{ default: T }> };
    }
  )._payload;
  if (!payload || typeof payload._result !== 'function') {
    throw new Error('Unexpected React.lazy payload structure');
  }
  return payload._result();
}

afterEach(() => {
  invalidateStackCache();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('resilientFetch (fetchWithRetry)', () => {
  it('returns immediately on 200 OK without retrying', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(makeResponse(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchWithRetry('/api/ping');
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/ping', undefined);
  });

  it('does not retry 4xx client errors or non-retryable 500 by default', async () => {
    for (const status of [400, 401, 403, 404, 422, 429, 500]) {
      const fetchMock = vi.fn().mockResolvedValueOnce(makeResponse(status));
      vi.stubGlobal('fetch', fetchMock);

      const res = await fetchWithRetry('/api/resource', undefined, { retries: 3, baseDelayMs: 100 });
      expect(res.status).toBe(status);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it('retries 502/503/504 with exponential backoff and resolves when a retry succeeds', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(502))
      .mockResolvedValueOnce(makeResponse(504))
      .mockResolvedValueOnce(makeResponse(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    const promise = fetchWithRetry('/api/media', undefined, { retries: 2, baseDelayMs: 400 });

    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Attempt 1 backoff: 400ms
    await vi.advanceTimersByTimeAsync(399);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Attempt 2 backoff: 800ms
    await vi.advanceTimersByTimeAsync(799);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const res = await promise;
    expect(res.status).toBe(200);
  });

  it('returns the final retryable response after exhausting max retries', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(503))
      .mockResolvedValueOnce(makeResponse(503))
      .mockResolvedValueOnce(makeResponse(504));
    vi.stubGlobal('fetch', fetchMock);

    const promise = fetchWithRetry('/api/status', undefined, { retries: 2, baseDelayMs: 100 });
    await vi.advanceTimersByTimeAsync(100 + 200);

    const res = await promise;
    expect(res.status).toBe(504);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('retries network errors with exponential backoff and succeeds or throws after max retries', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('socket hang up'))
      .mockResolvedValueOnce(makeResponse(200));
    vi.stubGlobal('fetch', fetchMock);

    const okPromise = fetchWithRetry('/api/net', undefined, { retries: 2, baseDelayMs: 200 });
    await vi.advanceTimersByTimeAsync(200);
    const okRes = await okPromise;
    expect(okRes.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Exhausted retries rethrows last network error
    const netErr = new TypeError('Failed to fetch');
    const failingFetch = vi.fn().mockRejectedValue(netErr);
    vi.stubGlobal('fetch', failingFetch);

    const failPromise = fetchWithRetry('/api/net-down', undefined, {
      retries: 2,
      baseDelayMs: 100,
    });
    const handled = failPromise.catch((e) => e);
    await vi.advanceTimersByTimeAsync(100 + 200);
    expect(await handled).toBe(netErr);
    expect(failingFetch).toHaveBeenCalledTimes(3);
  });

  it('respects retries: 0 and negative retries without sleeping or retrying', async () => {
    const fetch503 = vi.fn().mockResolvedValueOnce(makeResponse(503));
    vi.stubGlobal('fetch', fetch503);
    const res = await fetchWithRetry('/api/once', undefined, { retries: 0, baseDelayMs: 500 });
    expect(res.status).toBe(503);
    expect(fetch503).toHaveBeenCalledTimes(1);

    const err = new TypeError('offline');
    const fetchErr = vi.fn().mockRejectedValueOnce(err);
    vi.stubGlobal('fetch', fetchErr);
    await expect(fetchWithRetry('/api/once-err', undefined, { retries: -2 })).rejects.toBe(err);
    expect(fetchErr).toHaveBeenCalledTimes(1);
  });

  it('supports custom retryableStatuses', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(429))
      .mockResolvedValueOnce(makeResponse(200));
    vi.stubGlobal('fetch', fetchMock);

    const promise = fetchWithRetry('/api/rate-limited', undefined, {
      retries: 1,
      baseDelayMs: 50,
      retryableStatuses: [429],
    });
    await vi.advanceTimersByTimeAsync(50);
    expect((await promise).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects immediately on a pre-aborted AbortSignal without calling fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const controller = new AbortController();
    controller.abort();

    await expect(
      fetchWithRetry('/api/pre-aborted', { signal: controller.signal }, { retries: 2 })
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not retry when fetch rejects with AbortError', async () => {
    const abortErr = new DOMException('The operation was aborted', 'AbortError');
    const fetchMock = vi.fn().mockRejectedValueOnce(abortErr);
    vi.stubGlobal('fetch', fetchMock);

    const controller = new AbortController();
    await expect(
      fetchWithRetry('/api/aborted-in-flight', { signal: controller.signal }, { retries: 3 })
    ).rejects.toBe(abortErr);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('cancels backoff sleep and rejects immediately when aborted during retry wait', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(makeResponse(503));
    vi.stubGlobal('fetch', fetchMock);

    const controller = new AbortController();
    const promise = fetchWithRetry(
      '/api/abort-during-backoff',
      { signal: controller.signal },
      { retries: 3, baseDelayMs: 1000 }
    );
    const caught = promise.catch((e) => e);

    await vi.advanceTimersByTimeAsync(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    controller.abort();
    const err = await caught;
    expect(err).toMatchObject({ name: 'AbortError' });

    // Advancing past original backoff timer must NOT trigger another fetch
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('works cleanly in Node/Worker environments without global window', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', undefined);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(502))
      .mockResolvedValueOnce(makeResponse(200));
    vi.stubGlobal('fetch', fetchMock);

    const promise = fetchWithRetry('/api/no-window', undefined, { retries: 1, baseDelayMs: 50 });
    await vi.advanceTimersByTimeAsync(50);
    expect((await promise).status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('lazyWithRetry & isChunkLoadError', () => {
  it('detects Vite, Chromium, Safari, Firefox, CSS preload, and Webpack chunk load errors', () => {
    expect(
      isChunkLoadError(
        new TypeError('Failed to fetch dynamically imported module: http://localhost/assets/App-123.js')
      )
    ).toBe(true);
    expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkLoadError(new TypeError('Failed to load module script: expected JS MIME'))).toBe(
      true
    );
    expect(
      isChunkLoadError(
        new TypeError('error loading dynamically imported module: http://localhost/assets/Modal.js')
      )
    ).toBe(true);
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/style-abc.css'))).toBe(
      true
    );
    expect(isChunkLoadError(new Error('Loading chunk 42 failed.'))).toBe(true);
    expect(isChunkLoadError(new Error('Loading CSS chunk main-9f3a failed.'))).toBe(true);
    const namedErr = new Error('stale chunk');
    namedErr.name = 'ChunkLoadError';
    expect(isChunkLoadError(namedErr)).toBe(true);
    expect(isChunkLoadError({ name: 'ChunkLoadError', message: 'missing asset' })).toBe(true);
    expect(isChunkLoadError('Failed to fetch dynamically imported module')).toBe(true);

    // Non-chunk errors must return false
    expect(isChunkLoadError(new Error('Network timeout'))).toBe(false);
    expect(isChunkLoadError(new SyntaxError('Unexpected token'))).toBe(false);
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
    expect(isChunkLoadError({})).toBe(false);
  });

  it('resolves directly when the lazy factory succeeds', async () => {
    const FakeComp = () => null;
    const LazyComp = lazyWithRetry(async () => ({ default: FakeComp }));
    const loaded = await invokeLazyFactory(LazyComp);
    expect(loaded.default).toBe(FakeComp);
  });

  it('triggers a single guarded reload on chunk error and blocks reload loops within cooldown', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));

    const storage = createMemoryStorage();
    const reload = vi.fn();
    vi.stubGlobal('window', {
      sessionStorage: storage,
      location: { reload },
    });

    const chunkErr = new TypeError('Failed to fetch dynamically imported module: /assets/x.js');

    // First failure: writes timestamp and reloads once, returning an intentionally unresolved promise
    const LazyFirst = lazyWithRetry(async () => {
      throw chunkErr;
    });
    let firstSettled = false;
    void invokeLazyFactory(LazyFirst).then(
      () => {
        firstSettled = true;
      },
      () => {
        firstSettled = true;
      }
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem('archivolt_chunk_reload_at')).toBe(String(Date.now()));
    expect(firstSettled).toBe(false);

    // Second failure inside 15s cooldown (exact boundary 15_000ms): must NOT reload, must throw
    vi.advanceTimersByTime(15_000);
    const LazyWithinCooldown = lazyWithRetry(async () => {
      throw chunkErr;
    });
    await expect(invokeLazyFactory(LazyWithinCooldown)).rejects.toBe(chunkErr);
    expect(reload).toHaveBeenCalledTimes(1);

    // Failure after cooldown (15_001ms): allowed to reload once more
    vi.advanceTimersByTime(1);
    const LazyAfterCooldown = lazyWithRetry(async () => {
      throw chunkErr;
    });
    void invokeLazyFactory(LazyAfterCooldown);
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledTimes(2);
    expect(storage.getItem('archivolt_chunk_reload_at')).toBe(String(Date.now()));
  });

  it('recovers from corrupted sessionStorage value and never reloads on non-chunk errors', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-01T12:00:00Z'));

    const storage = createMemoryStorage();
    storage.setItem('archivolt_chunk_reload_at', 'corrupted-not-a-number');
    const reload = vi.fn();
    vi.stubGlobal('window', {
      sessionStorage: storage,
      location: { reload },
    });

    // Non-chunk error never reloads and leaves storage untouched
    const regularErr = new Error('Runtime boom');
    const LazyRegular = lazyWithRetry(async () => {
      throw regularErr;
    });
    await expect(invokeLazyFactory(LazyRegular)).rejects.toBe(regularErr);
    expect(reload).not.toHaveBeenCalled();

    // Chunk error recovers from corrupted NaN timestamp
    const LazyChunk = lazyWithRetry(async () => {
      throw new TypeError('Importing a module script failed.');
    });
    void invokeLazyFactory(LazyChunk);
    await vi.advanceTimersByTimeAsync(0);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem('archivolt_chunk_reload_at')).toBe(String(Date.now()));
  });

  it('falls through and rethrows without reloading when sessionStorage throws or window is missing', async () => {
    const chunkErr = new TypeError('Failed to fetch dynamically imported module: /a.js');
    const reload = vi.fn();

    // Case 1: sessionStorage.getItem throws SecurityError
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem() {
          throw new Error('SecurityError');
        },
        setItem: vi.fn(),
      },
      location: { reload },
    });
    const LazyGetThrows = lazyWithRetry(async () => {
      throw chunkErr;
    });
    await expect(invokeLazyFactory(LazyGetThrows)).rejects.toBe(chunkErr);
    expect(reload).not.toHaveBeenCalled();

    // Case 2: sessionStorage.setItem throws QuotaExceededError (must NOT reload if timestamp can't be saved)
    vi.stubGlobal('window', {
      sessionStorage: {
        getItem: () => null,
        setItem() {
          throw new Error('QuotaExceededError');
        },
      },
      location: { reload },
    });
    const LazySetThrows = lazyWithRetry(async () => {
      throw chunkErr;
    });
    await expect(invokeLazyFactory(LazySetThrows)).rejects.toBe(chunkErr);
    expect(reload).not.toHaveBeenCalled();

    // Case 3: window is undefined (SSR/Node)
    vi.stubGlobal('window', undefined);
    const LazyNoWindow = lazyWithRetry(async () => {
      throw chunkErr;
    });
    await expect(invokeLazyFactory(LazyNoWindow)).rejects.toBe(chunkErr);
  });
});

describe('stackCache', () => {
  it('manages subscriptions, single/global invalidation, and isolates listener exceptions', () => {
    const receivedA: Array<number | undefined> = [];
    const receivedB: Array<number | undefined> = [];
    const f1 = makeMediaFile({ id: 1, filename: 'a.jpg', stack_id: 10 });
    const f2 = makeMediaFile({ id: 2, filename: 'b.jpg', stack_id: 20 });

    const unsubA = subscribeStackCache((id) => {
      receivedA.push(id);
    });
    const unsubThrowing = subscribeStackCache(() => {
      throw new Error('boom inside listener');
    });
    const unsubB = subscribeStackCache((id) => {
      receivedB.push(id);
    });

    setStackCache(10, [f1]);
    setStackCache(20, [f2]);
    expect(getStackCache(10)).toEqual([f1]);
    expect(getStackCache(20)).toEqual([f2]);
    expect(receivedA).toEqual([10, 20]);
    expect(receivedB).toEqual([10, 20]);

    // Single invalidation removes only stack 10
    invalidateStackCache(10);
    expect(getStackCache(10)).toBeUndefined();
    expect(getStackCache(20)).toEqual([f2]);
    expect(receivedA).toEqual([10, 20, 10]);
    expect(receivedB).toEqual([10, 20, 10]);

    // Unsubscribe stops notifications for listener A
    unsubA();
    invalidateStackCache();
    expect(getStackCache(20)).toBeUndefined();
    expect(receivedA).toEqual([10, 20, 10]);
    expect(receivedB).toEqual([10, 20, 10, undefined]);

    unsubThrowing();
    unsubB();
  });

  it('snapshots listeners during notification so dynamically added listeners wait for next event', () => {
    const events: string[] = [];
    const dynamicUnsubs: Array<() => void> = [];
    const unsubFirst = subscribeStackCache(() => {
      events.push('first');
      if (dynamicUnsubs.length === 0) {
        dynamicUnsubs.push(
          subscribeStackCache(() => {
            events.push('dynamic');
          })
        );
      }
    });

    setStackCache(101, [makeMediaFile({ id: 1, filename: '1.jpg', stack_id: 101 })]);
    expect(events).toEqual(['first']);

    invalidateStackCache(101);
    expect(events).toEqual(['first', 'first', 'dynamic']);

    unsubFirst();
    for (const unsub of dynamicUnsubs) unsub();
  });

  it('coalesces rapid saveStackReorderDebounced calls, copies input ids, and isolates callback errors', async () => {
    vi.useFakeTimers();
    const serverFiles = [
      makeMediaFile({ id: 3, filename: '3.jpg', stack_id: 50 }),
      makeMediaFile({ id: 1, filename: '1.jpg', stack_id: 50 }),
      makeMediaFile({ id: 2, filename: '2.jpg', stack_id: 50 }),
    ];

    const fetchMock = vi.fn().mockResolvedValueOnce(makeResponse(200, { files: serverFiles }));
    vi.stubGlobal('fetch', fetchMock);

    const cb1 = vi.fn(() => {
      throw new Error('cb1 boom');
    });
    const cb2 = vi.fn();
    const mutableIds = [3, 1, 2];

    saveStackReorderDebounced(50, [2, 1, 3], cb1);
    await vi.advanceTimersByTimeAsync(150);
    saveStackReorderDebounced(50, mutableIds, cb2);
    // Mutating caller array afterwards must not alter queued order
    mutableIds.reverse();

    // Still within 250ms from second call
    await vi.advanceTimersByTimeAsync(249);
    expect(fetchMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/stacks/50/reorder', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderedFileIds: [3, 1, 2] }),
    });
    expect(getStackCache(50)).toEqual(serverFiles);
    expect(cb1).toHaveBeenCalledWith(serverFiles);
    expect(cb2).toHaveBeenCalledWith(serverFiles);
  });

  it('flushStackReorder immediately flushes pending reorder and awaits concurrent/in-flight saves', async () => {
    vi.useFakeTimers();
    const deferred = createDeferred<Response>();
    const fetchMock = vi.fn().mockReturnValueOnce(deferred.promise);
    vi.stubGlobal('fetch', fetchMock);

    const finalFiles = [makeMediaFile({ id: 9, filename: '9.jpg', stack_id: 60 })];
    saveStackReorderDebounced(60, [9, 8]);

    // Call flushStackReorder twice concurrently before timer fires
    let flush1Done = false;
    let flush2Done = false;
    const p1 = flushStackReorder(60).then(() => {
      flush1Done = true;
    });
    const p2 = flushStackReorder(60).then(() => {
      flush2Done = true;
    });

    // Only one PUT is issued and neither flush resolves until fetch finishes
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(flush1Done).toBe(false);
    expect(flush2Done).toBe(false);

    deferred.resolve(makeResponse(200, { files: finalFiles }));
    await Promise.all([p1, p2]);
    expect(flush1Done).toBe(true);
    expect(flush2Done).toBe(true);
    expect(getStackCache(60)).toEqual(finalFiles);

    // Calling flushStackReorder when nothing is pending/in-flight resolves immediately
    await flushStackReorder(60);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('serializes overlapping reorders for the same stack and ignores stale server responses', async () => {
    vi.useFakeTimers();
    const req1 = createDeferred<Response>();
    const req2 = createDeferred<Response>();
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(req1.promise)
      .mockReturnValueOnce(req2.promise);
    vi.stubGlobal('fetch', fetchMock);

    const staleFiles = [makeMediaFile({ id: 1, filename: 'old.jpg', stack_id: 70 })];
    const latestFiles = [makeMediaFile({ id: 2, filename: 'new.jpg', stack_id: 70 })];
    const cb1 = vi.fn();
    const cb2 = vi.fn();

    // Reorder #1 starts in-flight after 250ms debounce
    saveStackReorderDebounced(70, [1, 2], cb1);
    await vi.advanceTimersByTimeAsync(250);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Reorder #2 arrives while #1 is still in-flight and is flushed immediately
    saveStackReorderDebounced(70, [2, 1], cb2);
    const flushPromise = flushStackReorder(70);

    // Reorder #2 must wait for #1 to settle before sending PUT #2 (prevents out-of-order DB writes)
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Resolve #1: because version 1 < latestVer 2, stale response must NOT overwrite cache or call cb1
    req1.resolve(makeResponse(200, { files: staleFiles }));
    await vi.advanceTimersByTimeAsync(0);
    expect(getStackCache(70)).toBeUndefined();
    expect(cb1).not.toHaveBeenCalled();

    // Now PUT #2 is sent in strict order
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/stacks/70/reorder', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderedFileIds: [2, 1] }),
    });

    req2.resolve(makeResponse(200, { files: latestFiles }));
    await flushPromise;
    expect(getStackCache(70)).toEqual(latestFiles);
    expect(cb2).toHaveBeenCalledWith(latestFiles);
  });

  it('merges callbacks and skips redundant PUT when a newer reorder arrives while queued behind in-flight', async () => {
    vi.useFakeTimers();
    const req1 = createDeferred<Response>();
    const req3 = createDeferred<Response>();
    const fetchMock = vi
      .fn()
      .mockReturnValueOnce(req1.promise)
      .mockReturnValueOnce(req3.promise);
    vi.stubGlobal('fetch', fetchMock);

    const cb2 = vi.fn();
    const cb3 = vi.fn();
    const finalFiles = [makeMediaFile({ id: 3, filename: '3.jpg', stack_id: 71 })];

    saveStackReorderDebounced(71, [1, 2, 3]);
    await vi.advanceTimersByTimeAsync(250);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Flush v2 while v1 is in-flight
    saveStackReorderDebounced(71, [2, 1, 3], cb2);
    const flush2 = flushStackReorder(71);

    // Before v1 completes, v3 supersedes v2
    saveStackReorderDebounced(71, [3, 2, 1], cb3);

    // Finish v1 -> v2 detects newer pending v3, merges cb2 into v3, and skips sending stale PUT for v2
    req1.resolve(makeResponse(200, { files: [] }));
    await flush2;
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Advance debounce for v3 -> sends single PUT with [3, 2, 1] and invokes both cb2 and cb3
    await vi.advanceTimersByTimeAsync(250);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/stacks/71/reorder', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderedFileIds: [3, 2, 1] }),
    });

    req3.resolve(makeResponse(200, { files: finalFiles }));
    await vi.advanceTimersByTimeAsync(0);
    expect(cb2).toHaveBeenCalledWith(finalFiles);
    expect(cb3).toHaveBeenCalledWith(finalFiles);
  });

  it('handles HTTP errors and network failures gracefully without rejecting flushStackReorder', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const existing = [makeMediaFile({ id: 1, filename: 'keep.jpg', stack_id: 80 })];
    setStackCache(80, existing);

    // HTTP 500 leaves cache untouched and does not call onSuccess
    const onSuccess = vi.fn();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(makeResponse(500)));
    saveStackReorderDebounced(80, [1], onSuccess);
    await expect(flushStackReorder(80)).resolves.toBeUndefined();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(getStackCache(80)).toEqual(existing);

    // Network rejection logs error and resolves cleanly
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('offline')));
    saveStackReorderDebounced(80, [1], onSuccess);
    await expect(flushStackReorder(80)).resolves.toBeUndefined();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(getStackCache(80)).toEqual(existing);
  });
});

describe('downloadHelper', () => {
  it('formats byte sizes across invalid inputs, zero, and unit boundaries', () => {
    expect(formatDownloadBytes(0)).toBe('0 B');
    expect(formatDownloadBytes(-1)).toBe('0 B');
    expect(formatDownloadBytes(-1024 * 1024)).toBe('0 B');
    expect(formatDownloadBytes(Number.NaN)).toBe('0 B');
    expect(formatDownloadBytes(Number.POSITIVE_INFINITY)).toBe('0 B');
    expect(formatDownloadBytes(Number.NEGATIVE_INFINITY)).toBe('0 B');

    expect(formatDownloadBytes(1)).toBe('1 B');
    expect(formatDownloadBytes(1023)).toBe('1023 B');
    expect(formatDownloadBytes(1024)).toBe('1.00 KB');
    expect(formatDownloadBytes(10 * 1024)).toBe('10.0 KB');
    expect(formatDownloadBytes(100 * 1024)).toBe('100 KB');
    expect(formatDownloadBytes(1024 * 1024)).toBe('1.00 MB');
    expect(formatDownloadBytes(1024 ** 3)).toBe('1.00 GB');
    expect(formatDownloadBytes(1024 ** 4)).toBe('1.00 TB');
    expect(formatDownloadBytes(2048 * 1024 ** 4)).toBe('2048 TB');
  });

  it('triggerBrowserDownload creates, clicks, and cleans up anchor element after 1000ms', () => {
    vi.useFakeTimers();
    const { body, createdLinks } = setupMockDocument();

    triggerBrowserDownload('/api/media/7/download', 'photo.jpg');
    expect(createdLinks).toHaveLength(1);
    const link = createdLinks[0];
    expect(link.href).toBe('/api/media/7/download');
    expect(link.download).toBe('photo.jpg');
    expect(link.rel).toBe('noopener');
    expect(link.style.display).toBe('none');
    expect(body.appendChild).toHaveBeenCalledWith(link);
    expect(link.click).toHaveBeenCalledTimes(1);
    expect(body.removeChild).not.toHaveBeenCalled();

    vi.advanceTimersByTime(999);
    expect(body.removeChild).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(body.removeChild).toHaveBeenCalledWith(link);

    // Without filename and safe when already detached before cleanup
    triggerBrowserDownload('/api/media/8/download');
    const second = createdLinks[1];
    expect(second.download).toBe('');
    second.parentNode = null;
    vi.advanceTimersByTime(1000);
    expect(body.removeChild).toHaveBeenCalledTimes(1);

    // Empty URL is a safe no-op
    triggerBrowserDownload('');
    expect(createdLinks).toHaveLength(2);
  });

  it('triggerBrowserDownload safely no-ops when document is unavailable', () => {
    vi.stubGlobal('document', undefined);
    expect(() => triggerBrowserDownload('/api/media/1/download', 'a.jpg')).not.toThrow();
  });

  it('downloadSingleMedia builds the single media download URL', () => {
    vi.useFakeTimers();
    const { createdLinks } = setupMockDocument();

    downloadSingleMedia({ id: 42, filename: 'clip.mp4' });
    expect(createdLinks[0].href).toBe('/api/media/42/download');
    expect(createdLinks[0].download).toBe('clip.mp4');
    expect(createdLinks[0].click).toHaveBeenCalledTimes(1);
  });

  it('prepareAndDownloadBatchMedia rejects empty or invalid fileIds without calling fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const expectedMsg = t('download.noFilesSelected');
    await expect(prepareAndDownloadBatchMedia([])).rejects.toThrow(expectedMsg);
    await expect(
      prepareAndDownloadBatchMedia([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])
    ).rejects.toThrow(expectedMsg);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('prepareAndDownloadBatchMedia deduplicates IDs, trims archiveName, triggers download, and returns metadata', async () => {
    vi.useFakeTimers();
    const { createdLinks } = setupMockDocument();

    const payload: BatchDownloadPrepareResult = {
      mode: 'zip',
      ticket: 'tk_123',
      filename: 'selection.zip',
      fileCount: 2,
      missingCount: 0,
      totalBytes: 4096,
      downloadUrl: '/api/media/batch-download/tk_123',
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(makeResponse(200, payload))
      .mockResolvedValueOnce(makeResponse(200, payload));
    vi.stubGlobal('fetch', fetchMock);

    const result = await prepareAndDownloadBatchMedia(
      [5, 2, 5, -3, 0, 2.5, Number.NaN],
      '  my-pack  '
    );
    expect(result).toEqual(payload);
    expect(fetchMock).toHaveBeenNthCalledWith(1, '/api/media/batch-download/prepare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [5, 2], archiveName: 'my-pack' }),
    });
    expect(createdLinks[0].href).toBe('/api/media/batch-download/tk_123');
    expect(createdLinks[0].download).toBe('selection.zip');

    // Whitespace-only archiveName is omitted from request body
    await prepareAndDownloadBatchMedia([10], '   ');
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/media/batch-download/prepare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [10] }),
    });
  });

  it('prepareAndDownloadBatchMedia handles server error JSON, non-JSON error responses, and malformed success payloads', async () => {
    const { createdLinks } = setupMockDocument();

    // Case 1: server returns JSON error message
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(makeResponse(404, { error: 'Files missing on disk' }))
    );
    await expect(prepareAndDownloadBatchMedia([1])).rejects.toThrow('Files missing on disk');
    expect(createdLinks).toHaveLength(0);

    // Case 2: server returns 502 with non-JSON body -> fallback localized status message
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(makeResponse(502, undefined, { jsonThrows: true }))
    );
    await expect(prepareAndDownloadBatchMedia([1])).rejects.toThrow(
      t('download.prepareFailed', { status: 502 })
    );

    // Case 3: 200 OK but missing downloadUrl -> throws without triggering broken download
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(makeResponse(200, { mode: 'zip', filename: 'x.zip' }))
    );
    await expect(prepareAndDownloadBatchMedia([1])).rejects.toThrow(
      t('download.prepareFailed', { status: 200 })
    );
    expect(createdLinks).toHaveLength(0);
  });
});

describe('lightboxMedia', () => {
  it('reads and saves mute state and gracefully degrades when storage throws or window is missing', () => {
    const storage = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: storage });

    expect(readSavedMuteState()).toBe(false);
    saveMuteState(true);
    expect(storage.getItem('archivolt_video_muted')).toBe('1');
    expect(readSavedMuteState()).toBe(true);

    saveMuteState(false);
    expect(storage.getItem('archivolt_video_muted')).toBe('0');
    expect(readSavedMuteState()).toBe(false);

    // Throwing localStorage (e.g. private browsing / restricted iframe)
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
    expect(readSavedMuteState()).toBe(false);
    expect(() => saveMuteState(true)).not.toThrow();

    // Missing window
    vi.stubGlobal('window', undefined);
    expect(readSavedMuteState()).toBe(false);
    expect(() => saveMuteState(false)).not.toThrow();
  });

  it('syncVideoMuteState handles null and throwing video elements safely', () => {
    expect(() => syncVideoMuteState(null, true)).not.toThrow();

    const brokenVideo = {
      get defaultMuted() {
        throw new Error('detached element');
      },
    } as unknown as HTMLVideoElement;
    expect(() => syncVideoMuteState(brokenVideo, true)).not.toThrow();
  });

  it('releaseVideoElement pauses, clears src/srcObject, loads, and tolerates null or throwing elements', () => {
    expect(() => releaseVideoElement(null)).not.toThrow();

    const calls: string[] = [];
    const video = {
      srcObject: { id: 'stream' } as unknown as MediaProvider | null,
      pause: vi.fn(() => calls.push('pause')),
      removeAttribute: vi.fn((attr: string) => calls.push(`remove:${attr}`)),
      load: vi.fn(() => calls.push('load')),
    } as unknown as HTMLVideoElement;

    releaseVideoElement(video);
    expect(calls).toEqual(['pause', 'remove:src', 'load']);
    expect(video.srcObject).toBeNull();

    // Video without srcObject property
    const minimalVideo = {
      pause: vi.fn(),
      removeAttribute: vi.fn(),
      load: vi.fn(),
    } as unknown as HTMLVideoElement;
    releaseVideoElement(minimalVideo);
    expect(minimalVideo.pause).toHaveBeenCalledTimes(1);
    expect(minimalVideo.removeAttribute).toHaveBeenCalledWith('src');
    expect(minimalVideo.load).toHaveBeenCalledTimes(1);

    // Throwing video element is caught safely
    const throwingVideo = {
      pause: vi.fn(() => {
        throw new Error('DOM detached');
      }),
    } as unknown as HTMLVideoElement;
    expect(() => releaseVideoElement(throwingVideo)).not.toThrow();
  });

  it('isRecentTagToggleAutoAdvance handles boundary, zero, negative, and non-finite timings', () => {
    expect(isRecentTagToggleAutoAdvance(1000, 1000)).toBe(true);
    expect(isRecentTagToggleAutoAdvance(1000, 2000)).toBe(true);
    expect(isRecentTagToggleAutoAdvance(1000, 2001)).toBe(false);
    expect(isRecentTagToggleAutoAdvance(1000, 999)).toBe(false);
    expect(isRecentTagToggleAutoAdvance(0, 500)).toBe(false);
    expect(isRecentTagToggleAutoAdvance(-10, 500)).toBe(false);

    // Custom windowMs including 0 and negative
    expect(isRecentTagToggleAutoAdvance(1000, 1000, 0)).toBe(true);
    expect(isRecentTagToggleAutoAdvance(1000, 1001, 0)).toBe(false);
    expect(isRecentTagToggleAutoAdvance(1000, 1000, -1)).toBe(false);

    // Non-finite inputs must always return false
    expect(isRecentTagToggleAutoAdvance(Number.NaN, 1000)).toBe(false);
    expect(isRecentTagToggleAutoAdvance(1000, Number.NaN)).toBe(false);
    expect(isRecentTagToggleAutoAdvance(1000, 1000, Number.NaN)).toBe(false);
    expect(isRecentTagToggleAutoAdvance(1000, 999999, Number.POSITIVE_INFINITY)).toBe(false);
    expect(isRecentTagToggleAutoAdvance(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(
      false
    );
  });

  it('prefetchStackFiles caches fetched files, deduplicates in-flight calls, and retries cleanly after failure', async () => {
    const stackFiles = [makeMediaFile({ id: 100, filename: 's1.jpg', stack_id: 300 })];
    const req1 = createDeferred<Response>();
    const fetchMock = vi.fn().mockReturnValueOnce(req1.promise);
    vi.stubGlobal('fetch', fetchMock);

    // Concurrent calls for the same stackId share a single in-flight fetch
    prefetchStackFiles(300);
    prefetchStackFiles(300);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/stacks/300/files');

    req1.resolve(makeResponse(200, { files: stackFiles }));
    await flushMicrotasks();
    expect(getStackCache(300)).toEqual(stackFiles);

    // Already cached -> does not fetch again
    prefetchStackFiles(300);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Invalid stackIds are ignored
    prefetchStackFiles(0);
    prefetchStackFiles(-5);
    prefetchStackFiles(1.5);
    prefetchStackFiles(Number.NaN);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('prefetchStackFiles cleans up in-flight lock on HTTP/network/sync failures and does not clobber fresher cache', async () => {
    const retryFiles = [makeMediaFile({ id: 201, filename: 'ok.jpg', stack_id: 301 })];
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce(makeResponse(500))
      .mockImplementationOnce(() => {
        throw new Error('sync fetch error');
      })
      .mockResolvedValueOnce(makeResponse(200, { files: retryFiles }));
    vi.stubGlobal('fetch', fetchMock);

    // 1. Network error -> cache remains empty, lock released
    prefetchStackFiles(301);
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getStackCache(301)).toBeUndefined();

    // 2. HTTP 500 -> cache remains empty, lock released
    prefetchStackFiles(301);
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getStackCache(301)).toBeUndefined();

    // 3. Synchronous throw -> lock released cleanly
    prefetchStackFiles(301);
    await flushMicrotasks();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(getStackCache(301)).toBeUndefined();

    // 4. Retry succeeds and populates cache
    prefetchStackFiles(301);
    await flushMicrotasks();
    expect(getStackCache(301)).toEqual(retryFiles);
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // 5. Does not overwrite fresher cache populated while prefetch was in-flight
    const stalePrefetch = createDeferred<Response>();
    const fresherFiles = [makeMediaFile({ id: 999, filename: 'fresh.jpg', stack_id: 302 })];
    const staleFiles = [makeMediaFile({ id: 111, filename: 'stale.jpg', stack_id: 302 })];
    const fetchMock2 = vi.fn().mockReturnValueOnce(stalePrefetch.promise);
    vi.stubGlobal('fetch', fetchMock2);

    prefetchStackFiles(302);
    setStackCache(302, fresherFiles);
    stalePrefetch.resolve(makeResponse(200, { files: staleFiles }));
    await flushMicrotasks();
    expect(getStackCache(302)).toEqual(fresherFiles);
  });
});
