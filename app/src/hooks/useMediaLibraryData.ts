import React, { useState, useEffect, useCallback, useRef } from 'react';
import type {
  MediaFileItem,
  RawMediaFileItem,
  FilesQueryResponse,
  TagItem,
  FileTagBadge,
  SmartListItem,
  TagPresetItem,
  WatchedFolderItem,
  UploadDefaultFolders,
  BookMetaSuggestions,
  SearchQueryState,
  SystemStats,
  AiStatusResponse,
} from '../types.ts';
import { rehydrateMediaFile } from '../utils/appQueryState.ts';
import { fetchWithRetry } from '../utils/resilientFetch.ts';
import { t } from '../i18n/index.ts';

interface UseMediaLibraryDataOptions {
  authChecked: boolean;
  authenticated: boolean;
  authEnabled: boolean;
  setAuthenticated: React.Dispatch<React.SetStateAction<boolean>>;
  checkAuthStatus: () => Promise<void>;
  query: SearchQueryState;
  shuffleSeed: number;
  isBookshelfMode: boolean;
  setPreviewFile: React.Dispatch<React.SetStateAction<MediaFileItem | null>>;
  handleAiStatusSync: (status: AiStatusResponse) => void;
  setActionToast: React.Dispatch<
    React.SetStateAction<{ message: string; undo?: () => Promise<void> } | null>
  >;
}

const FILES_PAGE_SIZE = 500;
const BOOKSHELF_PAGE_SIZE = 1000;

/**
 * メディア一覧・タグ/スマートリスト/フォルダ/統計メタデータ取得・カーソルページネーション・復帰時自動同期フック
 */
export function useMediaLibraryData({
  authChecked,
  authenticated,
  authEnabled,
  setAuthenticated,
  checkAuthStatus,
  query,
  shuffleSeed,
  isBookshelfMode,
  setPreviewFile,
  handleAiStatusSync,
  setActionToast,
}: UseMediaLibraryDataOptions) {
  const [stats, setStats] = useState<SystemStats | null>(null);
  const [tags, setTags] = useState<TagItem[]>([]);
  const tagsRef = useRef(tags);
  useEffect(() => {
    tagsRef.current = tags;
  }, [tags]);
  const [smartLists, setSmartLists] = useState<SmartListItem[]>([]);
  const [tagPresets, setTagPresets] = useState<TagPresetItem[]>([]);
  const [activePresetId, setActivePresetId] = useState<number | null>(() => {
    if (typeof window === 'undefined') return null;
    const saved = localStorage.getItem('activeTagPresetId');
    return saved ? Number(saved) : null;
  });
  const [folders, setFolders] = useState<WatchedFolderItem[]>([]);
  const [uploadDefaults, setUploadDefaults] = useState<UploadDefaultFolders | null>(null);
  const [bookMetaSuggestions, setBookMetaSuggestions] = useState<BookMetaSuggestions>({
    authors: [],
    sourceWorks: [],
    seriesNames: [],
  });

  const [files, setFiles] = useState<MediaFileItem[]>([]);
  const [totalFilesCount, setTotalFilesCount] = useState<number>(0);
  const [hasMoreFiles, setHasMoreFiles] = useState<boolean>(false);
  const [isLoadingFiles, setIsLoadingFiles] = useState<boolean>(false);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [visibleRange, setVisibleRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });

  const handleVisibleRangeChange = useCallback((start: number, end: number) => {
    setVisibleRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  const fetchTags = useCallback(async () => {
    if (!authenticated && authEnabled) return;
    try {
      const res = await fetch('/api/tags');
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      if (res.ok) {
        const d = await res.json();
        setTags(d.tags || []);
      }
    } catch (err) {
      console.error('Failed to fetch tags:', err);
    }
  }, [authenticated, authEnabled, setAuthenticated]);

  const fetchOtherMetadata = useCallback(async () => {
    if (!authenticated && authEnabled) return;
    void fetch('/api/smart-lists')
      .then(async (res) => {
        if (res.status === 401) setAuthenticated(false);
        else if (res.ok) {
          const d = await res.json();
          setSmartLists(d.smartLists || []);
        }
      })
      .catch((err) => console.error('Failed to fetch smart lists:', err));

    void fetch('/api/folders')
      .then(async (res) => {
        if (res.ok) {
          const d = await res.json();
          setFolders(d.folders || []);
          if (d.uploadDefaults) {
            setUploadDefaults(d.uploadDefaults);
          }
        }
      })
      .catch((err) => console.error('Failed to fetch folders:', err));

    void fetch('/api/tag-presets')
      .then(async (res) => {
        if (res.ok) {
          const d = await res.json();
          setTagPresets(d.presets || []);
        }
      })
      .catch((err) => console.error('Failed to fetch tag presets:', err));

    void fetch('/api/stats')
      .then(async (res) => {
        if (res.ok) {
          const d = await res.json();
          setStats(d);
        }
      })
      .catch((err) => console.error('Failed to fetch stats:', err));

    void fetch('/api/media/book-meta-suggestions')
      .then(async (res) => {
        if (res.ok) {
          const d = await res.json();
          setBookMetaSuggestions({
            authors: d.authors || [],
            sourceWorks: d.sourceWorks || [],
            seriesNames: d.seriesNames || [],
          });
        }
      })
      .catch((err) => console.error('Failed to fetch book meta suggestions:', err));
  }, [authenticated, authEnabled, setAuthenticated]);

  const queryAbortControllerRef = useRef<AbortController | null>(null);
  const fetchEpochRef = useRef<number>(0);
  const isFetchingMoreRef = useRef<boolean>(false);
  const nextCursorRef = useRef<string | null>(null);
  const filesRef = useRef<MediaFileItem[]>(files);
  filesRef.current = files;
  const queryRef = useRef<SearchQueryState>(query);
  queryRef.current = query;
  const shuffleSeedRef = useRef<number>(shuffleSeed);
  shuffleSeedRef.current = shuffleSeed;

  const buildTagDictFromResponse = (rawTagMap: FilesQueryResponse['tagMap']) => {
    const tagDict = new Map<number, FileTagBadge>();
    if (rawTagMap) {
      for (const key of Object.keys(rawTagMap)) {
        const t = rawTagMap[key];
        tagDict.set(t.id, {
          id: t.id,
          name: t.name,
          color: t.color,
          parent_id: t.parent_id ?? null,
        });
      }
    }
    if (tagsRef.current && tagsRef.current.length > 0) {
      for (const t of tagsRef.current) {
        if (!tagDict.has(t.id)) {
          tagDict.set(t.id, { id: t.id, name: t.name, color: t.color, parent_id: t.parent_id });
        }
      }
    }
    return tagDict;
  };

  const fetchFiles = useCallback(
    async (q: SearchQueryState, seed = shuffleSeedRef.current) => {
      if (!authenticated && authEnabled) return;

      if (queryAbortControllerRef.current) {
        queryAbortControllerRef.current.abort();
      }
      const controller = new AbortController();
      queryAbortControllerRef.current = controller;
      const myEpoch = ++fetchEpochRef.current;
      isFetchingMoreRef.current = false;
      nextCursorRef.current = null;
      setIsLoadingMore(false);
      setIsLoadingFiles(true);

      try {
        const pageSize = isBookshelfMode ? BOOKSHELF_PAGE_SIZE : FILES_PAGE_SIZE;
        const queryPayload = {
          ...q,
          all: false,
          limit: pageSize,
          offset: 0,
          ...(q.sortBy === 'random' ? { randomSeed: seed + 1 } : {}),
        };
        const res = await fetchWithRetry(
          '/api/media/query',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(queryPayload),
            signal: controller.signal,
          },
          { retries: 2, baseDelayMs: 400 }
        );
        if (res.status === 401) {
          setAuthenticated(false);
          return;
        }
        if (res.ok && myEpoch === fetchEpochRef.current) {
          const data = (await res.json()) as FilesQueryResponse;
          if (myEpoch !== fetchEpochRef.current) return;
          const rawFiles: RawMediaFileItem[] = data.items || data.files || [];
          const total =
            typeof data.total === 'number' && data.total >= 0 ? data.total : rawFiles.length;
          const tagDict = buildTagDictFromResponse(data.tagMap);
          const nextFiles: MediaFileItem[] = rawFiles.map((f) => rehydrateMediaFile(f, tagDict));

          nextCursorRef.current = data.nextCursor ?? null;
          setFiles(nextFiles);
          setTotalFilesCount(total);
          setHasMoreFiles(
            Boolean(data.hasMore) && rawFiles.length > 0 && nextFiles.length < total
          );
          setPreviewFile((prev) =>
            prev ? nextFiles.find((f) => f.id === prev.id) || prev : null
          );
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        console.error('Failed to query files:', err);
      } finally {
        if (myEpoch === fetchEpochRef.current && !controller.signal.aborted) {
          setIsLoadingFiles(false);
        }
      }
    },
    [authenticated, authEnabled, isBookshelfMode, setAuthenticated, setPreviewFile]
  );

  const handleLoadMore = useCallback(async () => {
    if (!authenticated && authEnabled) return;
    if (isFetchingMoreRef.current || isLoadingFiles || !hasMoreFiles) return;

    const myEpoch = fetchEpochRef.current;
    const currentOffset = filesRef.current.length;
    if (currentOffset === 0) return;

    isFetchingMoreRef.current = true;
    setIsLoadingMore(true);

    try {
      const q = queryRef.current;
      const cursor = nextCursorRef.current;
      const pageSize = isBookshelfMode ? BOOKSHELF_PAGE_SIZE : FILES_PAGE_SIZE;
      const queryPayload = {
        ...q,
        all: false,
        limit: pageSize,
        offset: currentOffset,
        ...(cursor ? { cursor } : {}),
        ...(q.sortBy === 'random' ? { randomSeed: shuffleSeedRef.current + 1 } : {}),
      };
      const res = await fetchWithRetry(
        '/api/media/query',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(queryPayload),
        },
        { retries: 2, baseDelayMs: 400 }
      );
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      if (res.ok && myEpoch === fetchEpochRef.current) {
        const data = (await res.json()) as FilesQueryResponse;
        if (myEpoch !== fetchEpochRef.current) return;
        const rawFiles: RawMediaFileItem[] = data.items || data.files || [];
        const tagDict = buildTagDictFromResponse(data.tagMap);
        const appended: MediaFileItem[] = rawFiles.map((f) => rehydrateMediaFile(f, tagDict));

        nextCursorRef.current = data.nextCursor ?? null;
        setFiles((prev) => {
          if (appended.length === 0) return prev;
          const existingIds = new Set(prev.map((p) => p.id));
          const uniqueNew = appended.filter((nf) => !existingIds.has(nf.id));
          return uniqueNew.length > 0 ? [...prev, ...uniqueNew] : prev;
        });
        if (typeof data.total === 'number' && data.total >= 0) {
          setTotalFilesCount(data.total);
        }
        setHasMoreFiles(Boolean(data.hasMore) && rawFiles.length > 0);
      }
    } catch (err) {
      console.error('Failed to load more files:', err);
    } finally {
      if (myEpoch === fetchEpochRef.current) {
        isFetchingMoreRef.current = false;
        setIsLoadingMore(false);
      }
    }
  }, [authenticated, authEnabled, isLoadingFiles, hasMoreFiles, isBookshelfMode, setAuthenticated]);

  // タイムラインバーを左へ引き出した際、一番下まで一気にジャンプできるよう全件を一括取得
  const handleLoadAllForScrub = useCallback(async () => {
    if (!authenticated && authEnabled) return;
    if (isFetchingMoreRef.current || isLoadingFiles || !hasMoreFiles) return;

    const myEpoch = fetchEpochRef.current;
    isFetchingMoreRef.current = true;
    setIsLoadingMore(true);

    try {
      const q = queryRef.current;
      const queryPayload = {
        ...q,
        all: true,
        offset: 0,
        ...(q.sortBy === 'random' ? { randomSeed: shuffleSeedRef.current + 1 } : {}),
      };
      const res = await fetchWithRetry(
        '/api/media/query',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(queryPayload),
        },
        { retries: 2, baseDelayMs: 400 }
      );
      if (res.status === 401) {
        setAuthenticated(false);
        return;
      }
      if (res.ok && myEpoch === fetchEpochRef.current) {
        const data = (await res.json()) as FilesQueryResponse;
        if (myEpoch !== fetchEpochRef.current) return;
        const rawFiles: RawMediaFileItem[] = data.items || data.files || [];
        const total =
          typeof data.total === 'number' && data.total >= 0 ? data.total : rawFiles.length;
        const tagDict = buildTagDictFromResponse(data.tagMap);
        const nextFiles: MediaFileItem[] = rawFiles.map((f) => rehydrateMediaFile(f, tagDict));

        nextCursorRef.current = null;
        setFiles(nextFiles);
        setTotalFilesCount(total);
        setHasMoreFiles(false);
      }
    } catch (err) {
      console.error('Failed to load all files for timeline scrub:', err);
    } finally {
      if (myEpoch === fetchEpochRef.current) {
        isFetchingMoreRef.current = false;
        setIsLoadingMore(false);
      }
    }
  }, [authenticated, authEnabled, isLoadingFiles, hasMoreFiles, setAuthenticated]);

  useEffect(() => {
    if (authChecked && (authenticated || !authEnabled)) {
      void fetchTags();
      void fetchOtherMetadata();

      const idleCb = (
        window as unknown as { requestIdleCallback?: (cb: () => void) => number }
      ).requestIdleCallback;
      if (typeof idleCb === 'function') {
        const id = idleCb(() => {
          void import('../components/MediaLightbox.tsx');
        });
        return () => {
          const cancelIdle = (
            window as unknown as { cancelIdleCallback?: (id: number) => void }
          ).cancelIdleCallback;
          cancelIdle?.(id);
        };
      }
      const timer = window.setTimeout(() => {
        void import('../components/MediaLightbox.tsx');
      }, 1500);
      return () => window.clearTimeout(timer);
    }
  }, [authChecked, authenticated, authEnabled, fetchTags, fetchOtherMetadata]);

  const effectiveRandomSeed = query.sortBy === 'random' ? shuffleSeed : 0;
  useEffect(() => {
    if (authChecked && (authenticated || !authEnabled)) {
      void fetchFiles(query, effectiveRandomSeed);
    }
  }, [authChecked, authenticated, authEnabled, query, effectiveRandomSeed, fetchFiles]);

  const refreshAll = useCallback(async () => {
    await checkAuthStatus();
    await Promise.all([
      fetchTags(),
      fetchOtherMetadata(),
      fetchFiles(queryRef.current, shuffleSeedRef.current),
    ]);
  }, [checkAuthStatus, fetchTags, fetchOtherMetadata, fetchFiles]);

  const lastHiddenAtRef = useRef<number | null>(null);
  useEffect(() => {
    if (!authChecked) return;

    const syncLightweightOnResume = async () => {
      try {
        await checkAuthStatus();
        if (!authenticated && authEnabled) return;
        await Promise.all([fetchTags(), fetchOtherMetadata()]);
        const aiRes = await fetchWithRetry('/api/ai/status', undefined, {
          retries: 1,
          baseDelayMs: 400,
        });
        if (aiRes.ok) {
          const aiData = (await aiRes.json()) as AiStatusResponse;
          handleAiStatusSync(aiData);
        }
      } catch {}
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        lastHiddenAtRef.current = Date.now();
      } else if (document.visibilityState === 'visible') {
        const hiddenAt = lastHiddenAtRef.current;
        lastHiddenAtRef.current = null;
        if (hiddenAt !== null && Date.now() - hiddenAt >= 20_000) {
          void syncLightweightOnResume();
        }
      }
    };

    const handleOffline = () => {
      setActionToast({ message: t('hook.offlineBanner') });
    };

    const handleOnline = () => {
      setActionToast({ message: t('hook.onlineBanner') });
      void syncLightweightOnResume();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [
    authChecked,
    authenticated,
    authEnabled,
    checkAuthStatus,
    fetchTags,
    fetchOtherMetadata,
    handleAiStatusSync,
    setActionToast,
  ]);

  return {
    stats,
    setStats,
    tags,
    setTags,
    smartLists,
    tagPresets,
    setTagPresets,
    activePresetId,
    setActivePresetId,
    folders,
    uploadDefaults,
    setUploadDefaults,
    bookMetaSuggestions,
    setBookMetaSuggestions,
    files,
    setFiles,
    totalFilesCount,
    setTotalFilesCount,
    hasMoreFiles,
    isLoadingFiles,
    isLoadingMore,
    visibleRange,
    handleVisibleRangeChange,
    fetchTags,
    fetchOtherMetadata,
    fetchFiles,
    handleLoadMore,
    handleLoadAllForScrub,
    refreshAll,
  };
}
