import React, { useState, useEffect, useCallback, useMemo, useRef, useId, Suspense } from 'react';
import {
  Menu,
  Search,
  Grid,
  LayoutGrid,
  CheckSquare,
  MinusSquare,
  Square,
  Upload,
  FolderCog,
  BookmarkPlus,
  X,
  GitBranch,
  Trash2,
  RotateCcw,
  SlidersHorizontal,
  Lock,
  Layers,
  Tag as TagIcon,
  ArrowLeft,
  ArrowRight,
  PanelLeftOpen,
  Ban,
  Pin,
  Merge,
  Check,
  ChevronDown,
  Plus,
  Sparkles,
  ArrowDownUp,
  Clock,
  ShieldCheck,
  Star,
  Shuffle,
  RefreshCw,
  Edit3,
  FileText,
} from 'lucide-react';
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
  SearchQueryState,
  SystemStats,
  TagSortRule,
  TagPinPosition,
} from './types.ts';
import { getClientErrorMessage } from './types.ts';
import { Sidebar } from './components/Sidebar.tsx';
import { VirtualMediaGrid } from './components/VirtualMediaGrid.tsx';
import { BatchActionDock } from './components/BatchActionDock.tsx';
import { ActionToast } from './components/ActionToast.tsx';
import { AuthGateScreen } from './components/AuthGateScreen.tsx';
import { flushStackReorder, setStackCache, invalidateStackCache } from './utils/stackCache.ts';
import {
  DEFAULT_QUERY,
  isSameQueryExceptSearch,
  parseUrlState,
  getInitialQuery,
  getInitialGridSettings,
  buildCurrentUrl,
  type ActivePageView,
  rehydrateMediaFile,
  type NavStateSnapshot,
} from './utils/appQueryState.ts';
import { useTagManager } from './hooks/useTagManager.ts';
import { fetchWithRetry } from './utils/resilientFetch.ts';
import { isLightColor, getColorVisibilityClass } from './constants/tagColors.ts';
import { lazyWithRetry } from './utils/lazyWithRetry.ts';

const MediaLightbox = lazyWithRetry(() =>
  import('./components/MediaLightbox.tsx').then((m) => ({ default: m.MediaLightbox }))
);
const UploadModal = lazyWithRetry(() =>
  import('./components/Modals.tsx').then((m) => ({ default: m.UploadModal }))
);
const SaveSmartListModal = lazyWithRetry(() =>
  import('./components/Modals.tsx').then((m) => ({ default: m.SaveSmartListModal }))
);
const FolderManagerModal = lazyWithRetry(() =>
  import('./components/Modals.tsx').then((m) => ({ default: m.FolderManagerModal }))
);
const TagAvatarCropModal = lazyWithRetry(() =>
  import('./components/TagAvatarCropModal.tsx').then((m) => ({ default: m.TagAvatarCropModal }))
);
const TagManagerView = lazyWithRetry(() =>
  import('./components/TagManagerView.tsx').then((m) => ({ default: m.TagManagerView }))
);
const SmartListManagerView = lazyWithRetry(() =>
  import('./components/SmartListManagerView.tsx').then((m) => ({ default: m.SmartListManagerView }))
);
const TagMergeModal = lazyWithRetry(() =>
  import('./components/TagMergeModal.tsx').then((m) => ({ default: m.TagMergeModal }))
);
const StackManagerModal = lazyWithRetry(() =>
  import('./components/StackManagerModal.tsx').then((m) => ({ default: m.StackManagerModal }))
);

export const App: React.FC = () => {
  // Authentication state
  const [authChecked, setAuthChecked] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [needsInitialSetup, setNeedsInitialSetup] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [authHint, setAuthHint] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState('');

  // Active Page: 'gallery' (Media Grid), 'tag-manager' (Tag Management), or 'smart-list-manager'
  const [activePage, setActivePage] = useState<ActivePageView>(() => {
    return parseUrlState().initialView;
  });

  // URL hash/popstate view sync
  useEffect(() => {
    const handleUrlChange = () => {
      const parsed = parseUrlState();
      setActivePage(parsed.initialView);
    };
    window.addEventListener('hashchange', handleUrlChange);
    return () => {
      window.removeEventListener('hashchange', handleUrlChange);
    };
  }, []);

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
  const [files, setFiles] = useState<MediaFileItem[]>([]);
  const [totalFilesCount, setTotalFilesCount] = useState<number>(0);
  const [hasMoreFiles, setHasMoreFiles] = useState<boolean>(false);
  const [isLoadingFiles, setIsLoadingFiles] = useState<boolean>(false);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [visibleRange, setVisibleRange] = useState<{ start: number; end: number }>({ start: 0, end: 0 });

  const [query, setQuery] = useState<SearchQueryState>(() => getInitialQuery());
  const [activeSmartListId, setActiveSmartListId] = useState<number | null>(null);
  const [shuffleSeed, setShuffleSeed] = useState<number>(0);
  const [stackManagerTargetFile, setStackManagerTargetFile] = useState<MediaFileItem | null>(null);
  const normalSearchInputId = useId();

  const handleReshuffle = useCallback(() => {
    setShuffleSeed((prev) => prev + 1);
  }, []);

  // サーバー側でランダム(randomSeed)・お気に入り優先(favoriteFirst)済み。
  // favoriteFirstのみお気に入りトグル時の楽観的UI反映のため軽量パーティションを維持。
  const favoritePartitionedFiles = useMemo(() => {
    if (query.favoriteFirst) {
      const favs: MediaFileItem[] = [];
      const normals: MediaFileItem[] = [];
      for (const f of files) {
        if (f.is_favorite === 1 || f.rating === 1) {
          favs.push(f);
        } else {
          normals.push(f);
        }
      }
      return [...favs, ...normals];
    }

    return files;
  }, [files, query.favoriteFirst]);

  const displayFiles = favoritePartitionedFiles;

  // View settings: 'square' (iCloud Photos style) or 'aspect' (Allusion style)
  const [gridMode, setGridMode] = useState<'square' | 'aspect'>(() => {
    const stored = getInitialGridSettings();
    const mode = stored?.gridMode || stored?.layoutMode;
    return mode === 'aspect' ? 'aspect' : 'square';
  });
  const userChangedColumnsRef = useRef<boolean>(
    Boolean(
      (() => {
        const stored = getInitialGridSettings();
        const cols = stored?.columns ?? stored?.gridColumns;
        return typeof cols === 'number' && cols >= 2 && cols <= 12;
      })()
    )
  );
  const computeDefaultColumns = (w: number, h: number): number => {
    const isPortrait = h > w;
    if (w < 480) return 2;
    if (w < 768) return 3;
    if (isPortrait) return w < 960 ? 3 : 4;
    if (w < 1280) return 4;
    return 5;
  };
  const [columns, setColumns] = useState<number>(() => {
    const stored = getInitialGridSettings();
    const cols = stored?.columns ?? stored?.gridColumns;
    if (typeof cols === 'number' && cols >= 2 && cols <= 12) {
      return cols;
    }
    return typeof window !== 'undefined'
      ? computeDefaultColumns(window.innerWidth, window.innerHeight)
      : 4;
  });
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.innerWidth < 1024 || window.innerHeight > window.innerWidth
      : false
  );

  const handleColumnsChange = useCallback((cols: number) => {
    userChangedColumnsRef.current = true;
    setColumns(cols);
  }, []);

  const handleGridModeChange = useCallback((mode: 'square' | 'aspect') => {
    setGridMode(mode);
  }, []);

  // Persist grid settings (columns, gridMode) to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('mm_grid_settings', JSON.stringify({ columns, gridMode }));
    } catch {
      // ignore
    }
  }, [columns, gridMode]);

  // Sync active view, search tags, mode, fav, and search text to URL query parameters
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const nextUrl = buildCurrentUrl(activePage, query);
    const currentFullUrl = window.location.pathname + window.location.search;
    if (currentFullUrl !== nextUrl) {
      try {
        window.history.replaceState(window.history.state, '', nextUrl);
      } catch {
        // ignore
      }
    }
  }, [
    activePage,
    query.includeTagIds,
    query.excludeTagIds,
    query.includeMode,
    query.mediaType,
    query.favoriteOnly,
    query.searchText,
  ]);

  // Multi-selection & Drag-and-Drop state
  const [selectionMode, setSelectionMode] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [selectedFilesCache, setSelectedFilesCache] = useState<Map<number, MediaFileItem>>(new Map());
  const [lastSelectedId, setLastSelectedId] = useState<number | null>(null);
  const [draggingFileIds, setDraggingFileIds] = useState<number[]>([]);
  const [dropBehavior, setDropBehavior] = useState<'move' | 'add'>('add');
  const [actionToast, setActionToast] = useState<{
    message: string;
    undo?: () => Promise<void>;
  } | null>(null);

  const showToastWithUndo = useCallback(
    (message: string, undoFn: () => Promise<void>) => {
      setActionToast({ message, undo: undoFn });
    },
    []
  );

  const showToast = useCallback((message: string) => {
    setActionToast({ message });
  }, []);

  // タグツリー展開状態の永続化・楽観的UI更新・Undo機能の一元管理
  const tagManager = useTagManager({
    tags,
    setTags,
    showToastWithUndo,
    showToast,
  });

  // Lightbox & Modals
  const [previewFile, setPreviewFile] = useState<MediaFileItem | null>(null);
  const [pendingPreviewFileId, setPendingPreviewFileId] = useState<number | null>(null);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [uploadInitialFiles, setUploadInitialFiles] = useState<File[]>([]);
  const [uploadInitialTagIds, setUploadInitialTagIds] = useState<number[]>([]);
  const [uploadAmbiguityReasons, setUploadAmbiguityReasons] = useState<string[]>([]);
  const [isExternalFileDragging, setIsExternalFileDragging] = useState(false);
  const [isDirectUploading, setIsDirectUploading] = useState(false);
  const [isSaveSmartOpen, setIsSaveSmartOpen] = useState(false);
  const [isFolderModalOpen, setIsFolderModalOpen] = useState(false);
  const [isMergeModalOpen, setIsMergeModalOpen] = useState(false);
  const [mergeInitialSourceIds, setMergeInitialSourceIds] = useState<number[]>([]);
  const [mergeInitialTargetId, setMergeInitialTargetId] = useState<number | null>(null);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isSidebarCollapsedDesktop, setIsSidebarCollapsedDesktop] = useState(false);
  const [activeAddTagMenuId, setActiveAddTagMenuId] = useState<number | null>(null);
  const [externalEditingTag, setExternalEditingTag] = useState<TagItem | null>(null);
  const [isGlobalTagPickerOpen, setIsGlobalTagPickerOpen] = useState(false);
  const [globalTagPickerSearch, setGlobalTagPickerSearch] = useState('');
  const [subBarTagContextMenu, setSubBarTagContextMenu] = useState<{
    mouseX: number;
    mouseY: number;
    tag: TagItem;
    mode: 'include' | 'exclude';
  } | null>(null);

  // Close child tag popover or sub-bar context menu when clicking outside
  useEffect(() => {
    if (activeAddTagMenuId === null && !isGlobalTagPickerOpen && !subBarTagContextMenu) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-subbar-tag-context="true"]')) return;
      setActiveAddTagMenuId(null);
      setIsGlobalTagPickerOpen(false);
      setSubBarTagContextMenu(null);
    };
    window.addEventListener('click', handleOutsideClick);
    return () => window.removeEventListener('click', handleOutsideClick);
  }, [activeAddTagMenuId, isGlobalTagPickerOpen, subBarTagContextMenu]);

  // Adapt layout and column count on window resize / iPad orientation change (portrait <-> landscape)
  useEffect(() => {
    const handleViewportResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const nextCompact = w < 1024 || h > w;
      setIsCompactViewport((prev) => {
        if (prev !== nextCompact && !nextCompact) {
          setIsMobileSidebarOpen(false);
        }
        return nextCompact;
      });
      if (!userChangedColumnsRef.current) {
        setColumns(computeDefaultColumns(w, h));
      }
    };
    window.addEventListener('resize', handleViewportResize);
    window.addEventListener('orientationchange', handleViewportResize);
    return () => {
      window.removeEventListener('resize', handleViewportResize);
      window.removeEventListener('orientationchange', handleViewportResize);
    };
  }, []);

  // In-App & Browser History Navigation Stack (Mouse Side Buttons Back/Forward Support)
  const historyStackRef = useRef<NavStateSnapshot[]>([
    {
      activePage: parseUrlState().initialView,
      query: getInitialQuery(),
      activeSmartListId: null,
      previewFileId: null,
      isFolderModalOpen: false,
    },
  ]);
  const historyIdxRef = useRef<number>(0);
  const isApplyingHistoryRef = useRef<boolean>(false);
  const [navHistoryMeta, setNavHistoryMeta] = useState<{ index: number; length: number }>({
    index: 0,
    length: 1,
  });

  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

  // Search Mode state:
  // When only 1 tag is selected normally, it operates in "Single Tag View" mode (not search mode, facet list hidden).
  // When user clicks AND/OR or combines 2+ tags, it enters "Search Mode" (facet list visible, sidebars highlighted).
  const [isSearchModeExplicit, setIsSearchModeExplicit] = useState(false);
  const isMultiTag = (query.includeTagIds.length + query.excludeTagIds.length) >= 2;
  const isSearchMode = isMultiTag || isSearchModeExplicit;
  const showRelatedTagsBar = isSearchMode || Boolean(query.favoriteOnly);

  // 1. In-memory sub-millisecond calculation of attached tags in currently visible media (computed on demand when Search Mode, Favorites, or Tag Picker is active)
  const relatedTagCounts = useMemo(() => {
    const counts = new Map<number, number>();
    if (!showRelatedTagsBar && !isGlobalTagPickerOpen) {
      return counts;
    }
    for (const item of files) {
      if (item.tags && Array.isArray(item.tags)) {
        for (const t of item.tags) {
          counts.set(t.id, (counts.get(t.id) || 0) + 1);
        }
      }
    }
    return counts;
  }, [files, showRelatedTagsBar, isGlobalTagPickerOpen]);

  // 2. Extract top facet tags excluding currently active include/exclude tags
  const relatedTags = useMemo(() => {
    if (!showRelatedTagsBar) return [];
    const activeIds = new Set([...query.includeTagIds, ...query.excludeTagIds]);
    const list: Array<{ tag: TagItem; count: number }> = [];

    for (const [tagId, count] of relatedTagCounts.entries()) {
      if (activeIds.has(tagId)) continue;
      const t = tagMap.get(tagId);
      if (t) {
        list.push({ tag: t, count });
      }
    }

    list.sort((a, b) => b.count - a.count);
    return list.slice(0, 14);
  }, [showRelatedTagsBar, relatedTagCounts, query.includeTagIds, query.excludeTagIds, tagMap]);

  // 3. Filtered tags for the global quick tag picker
  const filteredTagsForPicker = useMemo(() => {
    if (!isGlobalTagPickerOpen) return [];
    const q = globalTagPickerSearch.trim().toLowerCase();
    const activeIds = new Set([...query.includeTagIds, ...query.excludeTagIds]);
    return tags
      .filter((t) => !activeIds.has(t.id))
      .filter((t) => !q || t.name.toLowerCase().includes(q))
      .sort((a, b) => {
        const countA = relatedTagCounts.get(a.id) ?? 0;
        const countB = relatedTagCounts.get(b.id) ?? 0;
        if (countA !== countB) return countB - countA;
        return a.name.localeCompare(b.name, 'ja');
      })
      .slice(0, 40);
  }, [isGlobalTagPickerOpen, tags, globalTagPickerSearch, query.includeTagIds, query.excludeTagIds, relatedTagCounts]);

  const gridQueryKey = useMemo(() => {
    return `grid-${query.includeMode}-${query.includeTagIds.join('_')}-${query.excludeTagIds.join(
      '_'
    )}-${query.favoriteOnly ? 1 : 0}-${query.favoriteFirst ? 1 : 0}-${query.collapseStacks !== false ? 1 : 0}-${query.untaggedOnly ? 1 : 0}-${query.mediaType}-${
      query.folderId ?? 'all'
    }-${query.isDeleted ? 1 : 0}-${query.searchText}-${query.sortBy}-${query.sortOrder}-${
      query.sortBy === 'random' ? shuffleSeed : 0
    }`;
  }, [
    query.includeMode,
    query.includeTagIds,
    query.excludeTagIds,
    query.favoriteOnly,
    query.favoriteFirst,
    query.collapseStacks,
    query.untaggedOnly,
    query.mediaType,
    query.folderId,
    query.isDeleted,
    query.searchText,
    query.sortBy,
    query.sortOrder,
    shuffleSeed,
  ]);

  const checkAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/status');
      if (res.ok) {
        const data = await res.json();
        setAuthEnabled(Boolean(data.authEnabled));
        setNeedsInitialSetup(Boolean(data.needsInitialSetup));
        setAuthenticated(Boolean(data.authenticated));
        setAuthHint(String(data.hint || ''));
      }
    } catch (err) {
      console.error('Failed to check auth status:', err);
    } finally {
      setAuthChecked(true);
    }
  }, []);

  useEffect(() => {
    void checkAuthStatus();
  }, [checkAuthStatus]);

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
  }, [authenticated, authEnabled]);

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
  }, [authenticated, authEnabled]);

  const fetchMetadata = useCallback(async () => {
    await Promise.all([fetchTags(), fetchOtherMetadata()]);
  }, [fetchTags, fetchOtherMetadata]);

  const FILES_PAGE_SIZE = 500;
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
        tagDict.set(t.id, { id: t.id, name: t.name, color: t.color, parent_id: t.parent_id ?? null });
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

  // プログレッシブ・キーセットページネーション取得（iPad等のメモリ上限超過・OFFSET走査劣化を解消）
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
        const pageSize = FILES_PAGE_SIZE;
        const queryPayload = {
          ...q,
          all: false,
          limit: pageSize,
          offset: 0,
          ...(q.sortBy === 'random' ? { randomSeed: seed + 1 } : {}),
        };
        const res = await fetchWithRetry(
          '/api/files/query',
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
          const total = typeof data.total === 'number' && data.total >= 0 ? data.total : rawFiles.length;
          const tagDict = buildTagDictFromResponse(data.tagMap);
          const nextFiles: MediaFileItem[] = rawFiles.map((f) => rehydrateMediaFile(f, tagDict));

          nextCursorRef.current = data.nextCursor ?? null;
          setFiles(nextFiles);
          setTotalFilesCount(total);
          setHasMoreFiles(Boolean(data.hasMore) && rawFiles.length > 0 && nextFiles.length < total);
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
    [authenticated, authEnabled]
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
      const pageSize = FILES_PAGE_SIZE;
      const queryPayload = {
        ...q,
        all: false,
        limit: pageSize,
        offset: currentOffset,
        ...(cursor ? { cursor } : {}),
        ...(q.sortBy === 'random' ? { randomSeed: shuffleSeedRef.current + 1 } : {}),
      };
      const res = await fetchWithRetry(
        '/api/files/query',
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
  }, [authenticated, authEnabled, isLoadingFiles, hasMoreFiles]);

  useEffect(() => {
    if (authChecked && (authenticated || !authEnabled)) {
      void fetchTags();
      void fetchOtherMetadata();

      // アイドル時にライトボックスチャンクを先読みして初回クリック時の遅延を排除 (bundle-preload)
      const idleCb = (window as unknown as { requestIdleCallback?: (cb: () => void) => number }).requestIdleCallback;
      if (typeof idleCb === 'function') {
        const id = idleCb(() => {
          void import('./components/MediaLightbox.tsx');
        });
        return () => {
          const cancelIdle = (window as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback;
          cancelIdle?.(id);
        };
      }
      const timer = window.setTimeout(() => {
        void import('./components/MediaLightbox.tsx');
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
    await Promise.all([fetchTags(), fetchOtherMetadata(), fetchFiles(queryRef.current, shuffleSeedRef.current)]);
  }, [checkAuthStatus, fetchTags, fetchOtherMetadata, fetchFiles]);

  // iPad Safari スリープ復帰・Tailscale 回線瞬断からの自動再同期（スクロール位置を壊さず軽量メタ情報と認証状態のみ更新）
  const lastHiddenAtRef = useRef<number | null>(null);
  useEffect(() => {
    if (!authChecked) return;

    const syncLightweightOnResume = async () => {
      try {
        await checkAuthStatus();
        if (!authenticated && authEnabled) return;
        await Promise.all([fetchTags(), fetchOtherMetadata()]);
      } catch {
        // 次回の操作・復帰時に再試行
      }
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
      setActionToast({ message: '📡 オフラインになりました — 通信復帰後に自動同期します' });
    };

    const handleOnline = () => {
      setActionToast({ message: '✅ 通信が復帰しました' });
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
  }, [authChecked, authenticated, authEnabled, checkAuthStatus, fetchTags, fetchOtherMetadata]);

  // Resolve pending preview file when files finish loading after history navigation
  useEffect(() => {
    if (pendingPreviewFileId !== null && files.length > 0) {
      const found = files.find((f) => f.id === pendingPreviewFileId);
      if (found) {
        setPreviewFile(found);
        setPendingPreviewFileId(null);
      }
    }
  }, [pendingPreviewFileId, files]);

  const applyNavSnapshot = useCallback(
    (snap: NavStateSnapshot) => {
      isApplyingHistoryRef.current = true;
      setActivePage(snap.activePage);
      setQuery(snap.query);
      setActiveSmartListId(snap.activeSmartListId);
      setIsFolderModalOpen(snap.isFolderModalOpen);
      setIsMobileSidebarOpen(false);

      if (snap.previewFileId === null) {
        setPreviewFile(null);
        setPendingPreviewFileId(null);
      } else {
        setPendingPreviewFileId(snap.previewFileId);
      }
    },
    []
  );

  const lastNavActionTimeRef = useRef<number>(0);

  const handleNavigateBack = useCallback(() => {
    const now = Date.now();
    if (now - lastNavActionTimeRef.current < 120) return;
    lastNavActionTimeRef.current = now;

    // 1. If Upload or Save SmartList modal is open, close it first
    if (isUploadOpen) {
      setIsUploadOpen(false);
      return;
    }
    if (isSaveSmartOpen) {
      setIsSaveSmartOpen(false);
      return;
    }

    // 2. Step back in our navigation stack if possible
    if (historyIdxRef.current > 0) {
      const nextIdx = historyIdxRef.current - 1;
      historyIdxRef.current = nextIdx;
      const targetSnap = historyStackRef.current[nextIdx];
      setNavHistoryMeta({ index: nextIdx, length: historyStackRef.current.length });
      applyNavSnapshot(targetSnap);
      try {
        const nextUrl = buildCurrentUrl(targetSnap.activePage, targetSnap.query);
        window.history.replaceState({ allusionNav: true, idx: nextIdx }, '', nextUrl);
      } catch {
        // ignore
      }
      return;
    }

    // 3. Fallback when at index 0: if Lightbox, Folder modal, or Tag Manager is open, return to Gallery
    if (previewFile !== null) {
      setPreviewFile(null);
      return;
    }
    if (isFolderModalOpen) {
      setIsFolderModalOpen(false);
      return;
    }
    if (activePage !== 'gallery') {
      setActivePage('gallery');
      return;
    }
  }, [
    isUploadOpen,
    isSaveSmartOpen,
    previewFile,
    isFolderModalOpen,
    activePage,
    applyNavSnapshot,
  ]);

  const handleNavigateForward = useCallback(() => {
    const now = Date.now();
    if (now - lastNavActionTimeRef.current < 120) return;
    lastNavActionTimeRef.current = now;

    if (historyIdxRef.current < historyStackRef.current.length - 1) {
      const nextIdx = historyIdxRef.current + 1;
      historyIdxRef.current = nextIdx;
      const targetSnap = historyStackRef.current[nextIdx];
      setNavHistoryMeta({ index: nextIdx, length: historyStackRef.current.length });
      applyNavSnapshot(targetSnap);
      try {
        const nextUrl = buildCurrentUrl(targetSnap.activePage, targetSnap.query);
        window.history.replaceState({ allusionNav: true, idx: nextIdx }, '', nextUrl);
      } catch {
        // ignore
      }
    }
  }, [applyNavSnapshot]);

  // Initialize sentinel history state & listen for Browser Back/Forward (popstate) and Mouse Side Buttons (button 3 & 4)
  const hasInitializedHistoryRef = useRef(false);
  useEffect(() => {
    if (!hasInitializedHistoryRef.current) {
      hasInitializedHistoryRef.current = true;
      try {
        const curUrl = buildCurrentUrl(activePage, query);
        window.history.replaceState({ allusionSentinel: true, idx: -1 }, '', curUrl);
        window.history.pushState({ allusionNav: true, idx: 0 }, '', curUrl);
      } catch {
        // ignore
      }
    }

    const handlePopState = (e: PopStateEvent) => {
      const now = Date.now();
      if (now - lastNavActionTimeRef.current < 120) {
        // Re-arm browser state so user never leaves the SPA
        try {
          const snap = historyStackRef.current[historyIdxRef.current];
          const curUrl = snap
            ? buildCurrentUrl(snap.activePage, snap.query)
            : window.location.pathname + window.location.search;
          window.history.pushState({ allusionNav: true, idx: historyIdxRef.current }, '', curUrl);
        } catch {
          // ignore
        }
        return;
      }
      lastNavActionTimeRef.current = now;

      const state = e.state;
      if (state && typeof state.idx === 'number' && state.idx >= 0) {
        if (state.idx < historyStackRef.current.length) {
          historyIdxRef.current = state.idx;
          setNavHistoryMeta({ index: state.idx, length: historyStackRef.current.length });
          applyNavSnapshot(historyStackRef.current[state.idx]);
        }
        return;
      }

      // Sentinel (-1) or null reached (user pressed Back button at history root or via mouse side button)
      if (historyIdxRef.current > 0) {
        const nextIdx = historyIdxRef.current - 1;
        historyIdxRef.current = nextIdx;
        setNavHistoryMeta({ index: nextIdx, length: historyStackRef.current.length });
        applyNavSnapshot(historyStackRef.current[nextIdx]);
      } else {
        // Ensure we return to gallery if on tag-manager or modal, or sync from URL
        const parsed = parseUrlState();
        isApplyingHistoryRef.current = true;
        setPreviewFile(null);
        setIsFolderModalOpen(false);
        setActivePage(parsed.initialView);
        setQuery((prev) => ({
          ...prev,
          includeTagIds: parsed.initialIncludeTags,
          excludeTagIds: parsed.initialExcludeTags,
          includeMode: parsed.initialTagMode,
          mediaType: parsed.initialMediaType,
          favoriteOnly: parsed.initialFav,
          searchText: parsed.initialSearchText,
        }));
      }

      // Always re-push active state so the browser never navigates away from Allusion Vault
      try {
        const snap = historyStackRef.current[historyIdxRef.current];
        const curUrl = snap
          ? buildCurrentUrl(snap.activePage, snap.query)
          : window.location.pathname + window.location.search;
        window.history.pushState({ allusionNav: true, idx: historyIdxRef.current }, '', curUrl);
      } catch {
        // ignore
      }
    };

    const handleMouseSideButtons = (e: MouseEvent) => {
      if (e.button === 3) {
        // Mouse Back Button (XButton1)
        e.preventDefault();
        e.stopPropagation();
        handleNavigateBack();
      } else if (e.button === 4) {
        // Mouse Forward Button (XButton2)
        e.preventDefault();
        e.stopPropagation();
        handleNavigateForward();
      }
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener('mouseup', handleMouseSideButtons, true);
    window.addEventListener('auxclick', handleMouseSideButtons, true);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('mouseup', handleMouseSideButtons, true);
      window.removeEventListener('auxclick', handleMouseSideButtons, true);
    };
  }, [applyNavSnapshot, handleNavigateBack, handleNavigateForward]);

  // Record navigation changes into historyStackRef & browser history
  useEffect(() => {
    if (!authChecked || (authEnabled && !authenticated)) return;

    if (isApplyingHistoryRef.current) {
      isApplyingHistoryRef.current = false;
      return;
    }

    const currentSnap = historyStackRef.current[historyIdxRef.current];
    const nextSnap: NavStateSnapshot = {
      activePage,
      query,
      activeSmartListId,
      previewFileId: previewFile ? previewFile.id : null,
      isFolderModalOpen,
    };

    if (!currentSnap) return;

    const samePage = currentSnap.activePage === nextSnap.activePage;
    const sameSmartList = currentSnap.activeSmartListId === nextSnap.activeSmartListId;
    const sameModal = currentSnap.isFolderModalOpen === nextSnap.isFolderModalOpen;
    const samePreview = currentSnap.previewFileId === nextSnap.previewFileId;
    const sameQueryCore = isSameQueryExceptSearch(currentSnap.query, nextSnap.query);
    const sameSearch = currentSnap.query.searchText === nextSnap.query.searchText;

    if (samePage && sameSmartList && sameModal && samePreview && sameQueryCore && sameSearch) {
      return;
    }

    // If only searchText changed OR user is just flipping between photos inside an already-open Lightbox, replace current snapshot
    const isLightboxFlipping =
      samePage &&
      sameSmartList &&
      sameModal &&
      sameQueryCore &&
      currentSnap.previewFileId !== null &&
      nextSnap.previewFileId !== null;
    const isOnlySearchTyping =
      samePage && sameSmartList && sameModal && samePreview && sameQueryCore && !sameSearch;

    if (isLightboxFlipping || isOnlySearchTyping) {
      historyStackRef.current[historyIdxRef.current] = nextSnap;
      try {
        const nextUrl = buildCurrentUrl(nextSnap.activePage, nextSnap.query);
        window.history.replaceState({ allusionNav: true, idx: historyIdxRef.current }, '', nextUrl);
      } catch {
        // ignore
      }
      return;
    }

    // Push a new history entry
    const truncated = historyStackRef.current.slice(0, historyIdxRef.current + 1);
    truncated.push(nextSnap);
    // Keep max 60 steps
    if (truncated.length > 60) {
      truncated.shift();
    }
    const nextIdx = truncated.length - 1;
    historyStackRef.current = truncated;
    historyIdxRef.current = nextIdx;
    setNavHistoryMeta({ index: nextIdx, length: truncated.length });

    try {
      const nextUrl = buildCurrentUrl(nextSnap.activePage, nextSnap.query);
      window.history.pushState({ allusionNav: true, idx: nextIdx }, '', nextUrl);
    } catch {
      // ignore
    }
  }, [
    authChecked,
    authEnabled,
    authenticated,
    activePage,
    query,
    activeSmartListId,
    previewFile,
    isFolderModalOpen,
  ]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: passwordInput }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !data?.ok) {
        setLoginError(data?.error || 'パスワードが正しくありません');
        return;
      }
      setPasswordInput('');
      setAuthenticated(true);
    } catch (err: unknown) {
      setLoginError(getClientErrorMessage(err, 'ログイン処理中にエラーが発生しました'));
    }
  };

  const handleLogout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    setAuthenticated(false);
  };

  const handleSetupSubmit = async (payload: {
    authEnabled: boolean;
    newPassword: string;
    hint: string;
  }) => {
    setLoginError('');
    try {
      const res = await fetch('/api/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        authEnabled?: boolean;
        hint?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        setLoginError(data?.error || '初期セットアップに失敗しました');
        return;
      }
      setNeedsInitialSetup(false);
      setAuthEnabled(Boolean(data.authEnabled));
      setAuthHint(String(data.hint || ''));
      setAuthenticated(true);
    } catch (err: unknown) {
      setLoginError(getClientErrorMessage(err, '初期セットアップ中にエラーが発生しました'));
    }
  };

  const handleResetLibraryView = (overrides?: Partial<SearchQueryState>) => {
    setActivePage('gallery');
    setActiveSmartListId(null);
    setSelectedIds(new Set());
    setLastSelectedId(null);
    setIsSearchModeExplicit(false);
    setQuery({
      ...DEFAULT_QUERY,
      ...overrides,
    });
    setIsMobileSidebarOpen(false);
  };

  const handleToggleFavoriteOnly = () => {
    setActivePage('gallery');
    setActiveSmartListId(null);
    setSelectedIds(new Set());
    setLastSelectedId(null);
    setQuery((prev) => ({
      ...prev,
      favoriteOnly: !prev.favoriteOnly,
    }));
    setIsMobileSidebarOpen(false);
  };

  const handleToggleFavorite = useCallback(
    async (fileId: number, isFavoriteOverride?: boolean) => {
      // 複数選択中かつ対象が選択セットに含まれている場合 -> 一括トグル
      if (selectedIds.has(fileId) && selectedIds.size > 1) {
        const selectedFiles = files.filter((f) => selectedIds.has(f.id));
        const hasUnfavorite = selectedFiles.some((f) => !f.is_favorite);
        const newFavoriteState = hasUnfavorite ? 1 : 0;
        const newRatingVal = hasUnfavorite ? 5 : 0;

        // 1. Optimistic UI 即時一括更新
        const targetIdSet = new Set(selectedIds);
        setFiles((prev) =>
          prev.map((f) =>
            targetIdSet.has(f.id)
              ? { ...f, is_favorite: newFavoriteState, rating: newRatingVal }
              : f
          )
        );
        if (previewFile && targetIdSet.has(previewFile.id)) {
          setPreviewFile((prev) =>
            prev
              ? { ...prev, is_favorite: newFavoriteState, rating: newRatingVal }
              : null
          );
        }

        // Stats update
        const countDiff = hasUnfavorite
          ? selectedFiles.filter((f) => !f.is_favorite).length
          : -selectedFiles.filter((f) => f.is_favorite).length;
        setStats((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            totalFavorites: Math.max(0, (prev.totalFavorites ?? 0) + countDiff),
          };
        });

        // 2. API 非同期一括送信
        try {
          await fetch('/api/media/batch-favorite', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ids: Array.from(selectedIds),
              fileIds: Array.from(selectedIds),
              is_favorite: newFavoriteState,
              isFavorite: Boolean(newFavoriteState),
            }),
          });
        } catch (e) {
          console.error('Failed to batch toggle favorite:', e);
        }
        return;
      }

      // 単体選択または非選択アイテムクリック時の個別トグル処理
      const currentFile = files.find((f) => f.id === fileId);
      const isFavorite = isFavoriteOverride !== undefined
        ? isFavoriteOverride
        : !(currentFile?.is_favorite);
      const favVal = isFavorite ? 1 : 0;
      const ratingVal = isFavorite ? 5 : 0;

      if (query.favoriteOnly && !isFavorite) {
        // お気に入り限定表示中にお気に入り解除された場合は即座に一覧から除外し、Lightbox表示中なら次の画像へ自動遷移
        setFiles((prev) => prev.filter((f) => f.id !== fileId));
        setTotalFilesCount((prev) => Math.max(0, prev - 1));
        if (previewFile?.id === fileId) {
          const currentIdx = displayFiles.findIndex((df) => df.id === fileId);
          if (currentIdx !== -1) {
            const nextTarget =
              displayFiles[currentIdx + 1] ?? displayFiles[currentIdx - 1] ?? null;
            setPreviewFile(nextTarget);
            if (!nextTarget) {
              showToast('✨ 仕分けが完了しました');
            }
          }
        }
      } else {
        setFiles((prev) =>
          prev.map((f) =>
            f.id === fileId
              ? { ...f, is_favorite: favVal, rating: ratingVal }
              : f
          )
        );
        if (previewFile?.id === fileId) {
          setPreviewFile((prev) =>
            prev ? { ...prev, is_favorite: favVal, rating: ratingVal } : null
          );
        }
      }
      setStats((prev) =>
        prev
          ? {
              ...prev,
              totalFavorites: Math.max(
                0,
                (prev.totalFavorites ?? 0) + (isFavorite ? 1 : -1)
              ),
            }
          : null
      );

      try {
        const res = await fetch(`/api/media/${fileId}/favorite`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isFavorite, is_favorite: favVal }),
        });
        if (!res.ok) {
          console.error('Failed to toggle favorite on server');
        }
      } catch (err) {
        console.error('Error toggling favorite:', err);
      }
    },
    [selectedIds, files, displayFiles, previewFile, query.favoriteOnly, showToast]
  );

  const handleDropFilesToFavorite = async (fileIds?: number[]) => {
    const targetIds =
      fileIds && fileIds.length > 0
        ? fileIds
        : selectedIds.size > 0
        ? Array.from(selectedIds)
        : [];
    if (targetIds.length === 0) return;

    const targetSet = new Set(targetIds);

    // Optimistic UI update
    setFiles((prev) =>
      prev.map((f) =>
        targetSet.has(f.id)
          ? { ...f, is_favorite: 1, rating: 5 }
          : f
      )
    );
    if (previewFile && targetSet.has(previewFile.id)) {
      setPreviewFile((prev) => (prev ? { ...prev, is_favorite: 1, rating: 5 } : null));
    }

    try {
      const res = await fetch('/api/media/batch-favorite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIds: targetIds, isFavorite: true }),
      });
      if (res.ok) {
        setActionToast({
          message: `⭐ ${targetIds.length}件のメディアをお気に入りに登録しました`,
        });
        void fetchOtherMetadata();
      }
    } catch (err) {
      console.error('Failed to batch favorite files:', err);
    }
  };

  const handleApplyTagPreset = useCallback(
    async (presetId: number) => {
      try {
        const res = await fetch(`/api/tag-presets/${presetId}/apply`, {
          method: 'POST',
        });
        if (res.ok) {
          setActivePresetId(presetId);
          localStorage.setItem('activeTagPresetId', String(presetId));
          await fetchTags();
          const p = tagPresets.find((tp) => tp.id === presetId);
          showToast(`⚡ プリセット「${p?.name || '指定プリセット'}」を適用しました`);
        } else {
          showToast('プリセットの適用に失敗しました');
        }
      } catch (e) {
        console.error(e);
        showToast('プリセット適用中にエラーが発生しました');
      }
    },
    [tagPresets, fetchTags, showToast]
  );

  const handleCreateTagPreset = useCallback(
    async (name: string, tagIds?: number[]) => {
      try {
        const res = await fetch('/api/tag-presets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, tag_ids: tagIds }),
        });
        if (res.ok) {
          const data = await res.json();
          const newPreset: TagPresetItem = data.preset;
          setTagPresets((prev) => [...prev, newPreset]);
          setActivePresetId(newPreset.id);
          localStorage.setItem('activeTagPresetId', String(newPreset.id));
          showToast(`⚡ プリセット「${newPreset.name}」を保存しました`);
        } else {
          showToast('プリセットの保存に失敗しました');
        }
      } catch (e) {
        console.error(e);
        showToast('プリセット保存中にエラーが発生しました');
      }
    },
    [showToast]
  );

  const handleUpdateTagPreset = useCallback(
    async (presetId: number, name?: string, tagIds?: number[]) => {
      try {
        const res = await fetch(`/api/tag-presets/${presetId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, tag_ids: tagIds }),
        });
        if (res.ok) {
          const data = await res.json();
          setTagPresets((prev) =>
            prev.map((p) => (p.id === presetId ? data.preset : p))
          );
          showToast(`⚡ プリセット「${data.preset.name}」を上書き保存しました`);
        } else {
          showToast('プリセットの更新に失敗しました');
        }
      } catch (e) {
        console.error(e);
        showToast('プリセット更新中にエラーが発生しました');
      }
    },
    [showToast]
  );

  const handleDeleteTagPreset = useCallback(
    async (presetId: number) => {
      try {
        const res = await fetch(`/api/tag-presets/${presetId}`, {
          method: 'DELETE',
        });
        if (res.ok) {
          setTagPresets((prev) => prev.filter((p) => p.id !== presetId));
          if (activePresetId === presetId) {
            setActivePresetId(null);
            localStorage.removeItem('activeTagPresetId');
          }
          showToast('プリセットを削除しました');
        } else {
          showToast('プリセットの削除に失敗しました');
        }
      } catch (e) {
        console.error(e);
        showToast('プリセット削除中にエラーが発生しました');
      }
    },
    [activePresetId, showToast]
  );

  const handleClearAllPins = useCallback(async () => {
    try {
      const res = await fetch('/api/tag-presets/clear-pins', {
        method: 'POST',
      });
      if (res.ok) {
        setActivePresetId(null);
        localStorage.removeItem('activeTagPresetId');
        await fetchTags();
        showToast('ピン留めをすべて解除しました');
      } else {
        showToast('ピン留め解除に失敗しました');
      }
    } catch (e) {
      console.error(e);
      showToast('ピン留め解除中にエラーが発生しました');
    }
  }, [fetchTags, showToast]);

  const handleSelectSmartList = (list: SmartListItem) => {
    setActivePage('gallery');
    setActiveSmartListId(list.id);
    setSelectedIds(new Set());
    setLastSelectedId(null);
    setIsSearchModeExplicit(false);
    setQuery({
      ...DEFAULT_QUERY,
      ...list.query,
      isDeleted: false,
    });
    if (list.query?.sortBy === 'random') {
      setShuffleSeed((prev) => prev + 1);
    }
    setIsMobileSidebarOpen(false);
  };

  const handleToggleIncludeTag = (tagId: number, append = true) => {
    setActivePage('gallery');
    setActiveSmartListId(null);
    if (!append) {
      setIsSearchModeExplicit(false);
    } else {
      setIsSearchModeExplicit(true);
    }
    setQuery((prev) => {
      const exists = prev.includeTagIds.includes(tagId);
      let nextInclude: number[];
      if (exists) {
        nextInclude = prev.includeTagIds.filter((id) => id !== tagId);
      } else {
        nextInclude = append ? [...prev.includeTagIds, tagId] : [tagId];
      }
      return {
        ...prev,
        isDeleted: false,
        untaggedOnly: false,
        includeTagIds: nextInclude,
        excludeTagIds: prev.excludeTagIds.filter((id) => id !== tagId),
      };
    });
  };

  const handleToggleExcludeTag = (tagId: number) => {
    setActivePage('gallery');
    setActiveSmartListId(null);
    setQuery((prev) => {
      const exists = prev.excludeTagIds.includes(tagId);
      const nextExclude = exists
        ? prev.excludeTagIds.filter((id) => id !== tagId)
        : [...prev.excludeTagIds, tagId];
      return {
        ...prev,
        isDeleted: false,
        excludeTagIds: nextExclude,
        includeTagIds: prev.includeTagIds.filter((id) => id !== tagId),
      };
    });
  };

  const handleJumpToTag = useCallback(
    (tagId: number, append = false) => {
      setPreviewFile(null);
      handleToggleIncludeTag(tagId, append);
    },
    []
  );

  // 選択IDと表示ファイル群から選択中ファイルキャッシュを同期（画面外に移動してもメタデータ・サムネイルを保持）
  useEffect(() => {
    if (selectedIds.size === 0) {
      setSelectedFilesCache(new Map());
      return;
    }
    setSelectedFilesCache((prev) => {
      const next = new Map(prev);
      // 今回の表示ファイルの中に選択中のものがあれば最新情報で更新
      for (const f of displayFiles) {
        if (selectedIds.has(f.id)) {
          next.set(f.id, f);
        }
      }
      // 選択解除されたものはキャッシュからも削除
      for (const id of next.keys()) {
        if (!selectedIds.has(id)) {
          next.delete(id);
        }
      }
      return next;
    });
  }, [selectedIds, displayFiles]);

  const pendingRemovalIdsRef = useRef<Set<number>>(new Set());

  // あるタグIDまたはその子孫タグが fileTagIds に含まれているか判定
  const hasTagOrDescendantCheck = useCallback(
    (fileTagIds: Set<number>, targetTagId: number): boolean => {
      const targetIdNum = Number(targetTagId);
      if (fileTagIds.has(targetIdNum)) return true;
      if (!query.recursive) return false;
      for (const tid of fileTagIds) {
        let p = tagMap.get(Number(tid))?.parent_id ?? null;
        const visited = new Set<number>();
        while (p !== null && !visited.has(p)) {
          visited.add(p);
          if (Number(p) === targetIdNum) return true;
          p = tagMap.get(Number(p))?.parent_id ?? null;
        }
      }
      return false;
    },
    [query.recursive, tagMap]
  );

  // メディアアイテムが現在の検索・絞り込み条件（AND/OR/お気に入り/未タグ/除外タグ）を満たしているか判定
  const checkFileMatchesCurrentQuery = useCallback(
    (file: MediaFileItem, updatedTags?: TagItem[]): boolean => {
      // 1. お気に入り限定表示中の場合
      if (query.favoriteOnly && !file.is_favorite && file.rating !== 1) {
        return false;
      }

      // 2. 未タグのみ検索中の場合
      const currentTags = updatedTags ?? file.tags ?? [];
      if (query.untaggedOnly) {
        return currentTags.length === 0;
      }

      const currentTagIds = new Set(currentTags.map((t) => Number(t.id)));

      // 3. NOT検索（excludeTagIds）の判定: 除外タグまたはその子孫が含まれていれば不一致
      if (query.excludeTagIds && query.excludeTagIds.length > 0) {
        for (const excId of query.excludeTagIds) {
          if (hasTagOrDescendantCheck(currentTagIds, Number(excId))) {
            return false;
          }
        }
      }

      // 4. タグ絞り込み条件（includeTagIds）が存在しない場合は常に維持
      if (!query.includeTagIds || query.includeTagIds.length === 0) {
        return true;
      }

      // 5. AND検索モードの判定: 指定タグの「すべて」が含まれているか？
      if (query.includeMode === 'AND') {
        const satisfiesAll = query.includeTagIds.every((id) =>
          hasTagOrDescendantCheck(currentTagIds, Number(id))
        );
        return satisfiesAll;
      }

      // 6. OR検索モードの判定: 指定タグの「1つ以上」が含まれているか？
      if (query.includeMode === 'OR') {
        const satisfiesAny = query.includeTagIds.some((id) =>
          hasTagOrDescendantCheck(currentTagIds, Number(id))
        );
        return satisfiesAny;
      }

      return true;
    },
    [
      query.favoriteOnly,
      query.untaggedOnly,
      query.excludeTagIds,
      query.includeTagIds,
      query.includeMode,
      hasTagOrDescendantCheck,
    ]
  );

  // 選択が解除されたメディアのうち、タグ操作の結果として現在の絞り込み条件を満たさなくなったものを安全に除外する
  const cleanupUnselectedDanglingFiles = useCallback(
    (deselectedFileIds: number[]) => {
      if (deselectedFileIds.length === 0) return;
      const deselectedSet = new Set(deselectedFileIds);

      setFiles((prevFiles) => {
        let hasRemoval = false;
        const remaining: MediaFileItem[] = [];
        for (const f of prevFiles) {
          if (deselectedSet.has(f.id)) {
            const matches = checkFileMatchesCurrentQuery(f);
            if (!matches) {
              hasRemoval = true;
              continue; // 条件外となったため、選択解除と同時にリストから除外
            }
          }
          remaining.push(f);
        }
        if (!hasRemoval) return prevFiles;
        setTotalFilesCount((prevTotal) =>
          Math.max(0, prevTotal - (prevFiles.length - remaining.length))
        );
        return remaining;
      });
    },
    [checkFileMatchesCurrentQuery]
  );

  const displayFilesRef = useRef<MediaFileItem[]>(displayFiles);
  displayFilesRef.current = displayFiles;
  const selectedIdsRef = useRef<Set<number>>(selectedIds);
  selectedIdsRef.current = selectedIds;
  const lastSelectedIdRef = useRef<number | null>(lastSelectedId);
  lastSelectedIdRef.current = lastSelectedId;

  const handleVisibleRangeChange = useCallback((start: number, end: number) => {
    setVisibleRange((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  const handleOpenPreview = useCallback((file: MediaFileItem) => {
    setPreviewFile(file);
  }, []);

  const handleOpenTagEditModal = useCallback((tag: TagItem) => {
    setExternalEditingTag(tag);
  }, []);

  const handleToggleSelectFile = useCallback(
    (id: number, shiftKey?: boolean) => {
      setSelectedIds((prev) => {
        const currentAnchor = lastSelectedIdRef.current;
        const currentDisplayFiles = displayFilesRef.current;
        if (shiftKey) {
          // 起点アンカーが存在しない、または現在の選択が空の場合の安全ガードフォールバック
          if (currentAnchor === null || prev.size === 0) {
            setLastSelectedId(id);
            return new Set([id]);
          }

          const idx1 = currentDisplayFiles.findIndex((f) => f.id === currentAnchor);
          const idx2 = currentDisplayFiles.findIndex((f) => f.id === id);

          // 起点アンカーが表示中リストに見つからない場合の安全ガードフォールバック
          if (idx1 === -1 || idx2 === -1) {
            setLastSelectedId(id);
            return new Set([id]);
          }

          // 既存の起点アンカー（始点）から今回クリック位置（終点）にかけて順番に選択を追加
          const next = new Set(prev);
          const step = idx1 <= idx2 ? 1 : -1;
          for (let i = idx1; ; i += step) {
            next.add(currentDisplayFiles[i].id);
            if (i === idx2) break;
          }
          // 起点アンカーは維持（連続したShift選択の起点を保つ）
          return next;
        }

        // 通常クリック / Ctrl(Cmd)クリック
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
          cleanupUnselectedDanglingFiles([id]);
          if (currentAnchor === id) {
            const remaining = Array.from(next);
            setLastSelectedId(remaining.length > 0 ? remaining[remaining.length - 1] : null);
          }
        } else {
          next.add(id);
          setLastSelectedId(id);
        }
        return next;
      });
    },
    [cleanupUnselectedDanglingFiles]
  );

  // Selection statistics and batch selection controls
  const visibleSelectedCount = useMemo(() => {
    let count = 0;
    for (const f of displayFiles) {
      if (selectedIds.has(f.id)) count++;
    }
    return count;
  }, [displayFiles, selectedIds]);

  const isAllSelected = displayFiles.length > 0 && visibleSelectedCount === displayFiles.length;
  const isPartiallySelected = visibleSelectedCount > 0 && !isAllSelected;

  const handleSelectAll = useCallback(() => {
    const currentDisplayFiles = displayFilesRef.current;
    if (currentDisplayFiles.length === 0) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const f of currentDisplayFiles) {
        next.add(f.id);
      }
      return next;
    });
    setSelectionMode(true);
  }, []);

  const handleClearSelection = useCallback(() => {
    const prevIds = Array.from(selectedIdsRef.current);
    setSelectedIds(new Set());
    setLastSelectedId(null);
    setSelectionMode(false);
    if (prevIds.length > 0) {
      cleanupUnselectedDanglingFiles(prevIds);
    }
  }, [cleanupUnselectedDanglingFiles]);

  const handleSetSelectedIds = useCallback(
    (next: Set<number>, anchorId?: number | null) => {
      const deselected: number[] = [];
      for (const id of selectedIdsRef.current) {
        if (!next.has(id)) {
          deselected.push(id);
        }
      }
      setSelectedIds(next);
      if (next.size === 0) {
        setLastSelectedId(null);
      } else if (anchorId !== undefined) {
        setLastSelectedId(anchorId);
      } else if (next.size === 1) {
        setLastSelectedId(Array.from(next)[0]);
      }
      if (deselected.length > 0) {
        cleanupUnselectedDanglingFiles(deselected);
      }
    },
    [cleanupUnselectedDanglingFiles]
  );

  // ESCキーによる選択クリア ＆ Fキーによるお気に入り一括トグル（★ボタン連動）
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement;
      const isInput =
        activeEl instanceof HTMLInputElement ||
        activeEl instanceof HTMLTextAreaElement ||
        (activeEl instanceof HTMLElement && activeEl.isContentEditable);
      if (isInput) return;

      if (e.key === 'Escape') {
        if (
          selectedIds.size > 0 &&
          !previewFile &&
          !isUploadOpen &&
          !isSaveSmartOpen &&
          !isFolderModalOpen &&
          !isMergeModalOpen
        ) {
          handleClearSelection();
        }
      } else if (e.key === 'f' || e.key === 'F') {
        // Ctrl+F / Cmd+Fなどのブラウザ標準検索は阻害しない
        if (e.ctrlKey || e.metaKey || e.altKey) return;

        if (
          !isUploadOpen &&
          !isSaveSmartOpen &&
          !isFolderModalOpen &&
          !isMergeModalOpen
        ) {
          if (previewFile) {
            void handleToggleFavorite(previewFile.id);
          } else if (selectedIds.size > 0) {
            const firstId = selectedIds.values().next().value;
            if (firstId !== undefined) {
              void handleToggleFavorite(firstId);
            }
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    selectedIds,
    previewFile,
    isUploadOpen,
    isSaveSmartOpen,
    isFolderModalOpen,
    isMergeModalOpen,
    handleClearSelection,
    handleToggleFavorite,
  ]);

  // Media Reorder (Fractional Indexing & 0ms Optimistic UI)
  const handleReorderMedia = useCallback(
    async (movedIds: number[], targetId: number, dropPos: 'before' | 'after') => {
      const movedSet = new Set(movedIds);
      if (movedSet.has(targetId) && movedIds.length === 1) return;

      // 1. Separate moved items and remaining items while preserving original order
      const movedItems: MediaFileItem[] = [];
      const remainingItems: MediaFileItem[] = [];

      for (const f of files) {
        if (movedSet.has(f.id)) {
          movedItems.push({ ...f });
        } else {
          remainingItems.push(f);
        }
      }

      if (movedItems.length === 0) return;

      // 2. Find target position in remaining items
      let targetIndex = remainingItems.findIndex((f) => f.id === targetId);
      if (targetIndex === -1) {
        targetIndex = remainingItems.length;
      }

      const insertIndex = dropPos === 'before' ? targetIndex : targetIndex + 1;

      // 3. Construct new array
      const newFiles = [...remainingItems];
      newFiles.splice(insertIndex, 0, ...movedItems);

      // 4. Determine prevOrder and nextOrder for Fractional Indexing
      const prevItem = insertIndex > 0 ? newFiles[insertIndex - 1] : null;
      const nextItem =
        insertIndex + movedItems.length < newFiles.length
          ? newFiles[insertIndex + movedItems.length]
          : null;

      const prevOrder = prevItem ? (prevItem.custom_order ?? prevItem.id * 1000.0) : null;
      const nextOrder = nextItem ? (nextItem.custom_order ?? nextItem.id * 1000.0) : null;

      let startBase = 0;
      let step = 1000.0;
      if (prevOrder !== null && nextOrder !== null) {
        step = (nextOrder - prevOrder) / (movedItems.length + 1);
        startBase = prevOrder;
      } else if (prevOrder !== null) {
        step = 1000.0;
        startBase = prevOrder;
      } else if (nextOrder !== null) {
        step = 1000.0;
        startBase = nextOrder - step * (movedItems.length + 1);
      } else {
        startBase = 0;
        step = 1000.0;
      }

      movedItems.forEach((item, idx) => {
        item.custom_order = startBase + step * (idx + 1);
      });

      // 5. 0ms Optimistic UI update
      const previousFiles = files;
      setFiles(newFiles);

      setActionToast({
        message: `⇄ ${movedItems.length}件のメディアの並び順を更新しました`,
        undo: async () => {
          setFiles(previousFiles);
          for (const item of previousFiles.filter((f) => movedSet.has(f.id))) {
            const ord = item.custom_order ?? item.id * 1000.0;
            await fetch('/api/media/reorder', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                movedIds: [item.id],
                prevOrder: ord - 1,
                nextOrder: ord + 1,
              }),
            });
          }
          setActionToast(null);
        },
      });

      // 6. Background asynchronous update to backend (no refetching / scroll preserved)
      try {
        const res = await fetch('/api/media/reorder', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            movedIds,
            prevOrder,
            nextOrder,
          }),
        });
        if (!res.ok) {
          throw new Error('Failed to save media order');
        }
      } catch (err) {
        console.error('[Reorder] Error saving media reorder:', err);
        setFiles(previousFiles);
        setActionToast({
          message: '⚠️ 並び順の保存に失敗しました。元の位置に戻しました。',
        });
      }
    },
    [files]
  );

  const handleToggleSelectAll = useCallback(() => {
    if (isAllSelected) {
      handleClearSelection();
    } else {
      handleSelectAll();
    }
  }, [isAllSelected, handleClearSelection, handleSelectAll]);

  // --- Stack (Series / Variations) Handlers ---
  const handleOpenStackManager = useCallback((file: MediaFileItem) => {
    setStackManagerTargetFile(file);
  }, []);

  const handleCreateStack = useCallback(
    async (fileIds: number[]) => {
      // 選択した順番（Shift範囲選択の場合は始点→終点の順番）をそのまま維持して上から並べる
      const orderedIds = Array.from(new Set(fileIds));
      if (orderedIds.length < 2) return;

      const idsSet = new Set(orderedIds);
      const coverId = orderedIds[0]; // 最初に選択したアイテム（始点）を代表カバー（#1）にする

      try {
        const res = await fetch('/api/stacks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileIds: orderedIds, coverFileId: coverId }),
        });
        if (!res.ok) throw new Error('スタックの作成に失敗しました');
        const data = await res.json();
        const stackId = data.stackId;
        const stackFiles: MediaFileItem[] = data.files || [];

        // 新規作成スタックのキャッシュを即時登録（古いキャッシュや混入を完全遮断）
        setStackCache(stackId, stackFiles);

        // Optimistic UI 更新: files 配列内の各アイテムに stack_id / is_stack_cover / stack_count を適用
        setFiles((prev) => {
          const map = new Map<number, MediaFileItem>();
          for (const sf of stackFiles) {
            map.set(sf.id, sf);
          }
          if (query.collapseStacks !== false) {
            // 束ね表示時は、カバー画像以外を一覧から隠し、カバー画像に stack_count を付与
            return prev
              .map((f) => {
                if (map.has(f.id)) {
                  const sf = map.get(f.id)!;
                  return { ...f, ...sf, stack_count: stackFiles.length };
                }
                return f;
              })
              .filter((f) => !idsSet.has(f.id) || f.id === coverId);
          } else {
            return prev.map((f) => {
              if (map.has(f.id)) {
                const sf = map.get(f.id)!;
                return { ...f, ...sf, stack_count: stackFiles.length };
              }
              return f;
            });
          }
        });

        // 選択解除
        setSelectedIds(new Set());
        setLastSelectedId(null);

        setActionToast({
          message: `⧉ ${orderedIds.length}件のメディアを差分スタックに束ねました`,
        });
      } catch (err) {
        console.error('[Create Stack] Error:', err);
        setActionToast({
          message: '⚠️ スタックの作成に失敗しました',
        });
      }
    },
    [query.collapseStacks]
  );

  const handleDissolveSelectedStacks = useCallback(
    async (fileIds: number[]) => {
      const idsSet = new Set(fileIds);
      const targetStackIds = new Set<number>();
      for (const f of files) {
        if (idsSet.has(f.id) && f.stack_id) {
          targetStackIds.add(f.stack_id);
        }
      }
      if (targetStackIds.size === 0) return;

      try {
        for (const sId of targetStackIds) {
          invalidateStackCache(sId);
          await fetch(`/api/stacks/${sId}`, { method: 'DELETE' });
        }
        // 解散対象スタックのファイルを Optimistic に単独メディア化
        setFiles((prev) =>
          prev.map((f) =>
            f.stack_id && targetStackIds.has(f.stack_id)
              ? { ...f, stack_id: null, stack_order: 0, is_stack_cover: 0, stack_count: undefined }
              : f
          )
        );
        setSelectedIds(new Set());
        setLastSelectedId(null);
        void fetchFiles(query);
        setActionToast({
          message: `⧉ ${targetStackIds.size}件のスタックを解散しました`,
        });
      } catch (err) {
        console.error('[Dissolve Stacks] Error:', err);
        setActionToast({
          message: '⚠️ スタックの解散に失敗しました',
        });
      }
    },
    [files, query, fetchFiles]
  );

  const handleStackUpdated = useCallback(
    (_stackId: number, updatedFiles: MediaFileItem[]) => {
      // 順序や代表カバー画像が変更されたときの Optimistic UI 更新
      setFiles((prev) => {
        const updatedMap = new Map<number, MediaFileItem>();
        for (const uf of updatedFiles) {
          updatedMap.set(uf.id, uf);
        }
        const newCover = updatedFiles.find((f) => Boolean(f.is_stack_cover)) || updatedFiles[0];

        if (query.collapseStacks !== false) {
          // 束ね表示時: 一覧上にあるスタックアイテムを新代表カバー画像に置き換える
          return prev.map((f) => {
            if (f.stack_id === _stackId || updatedMap.has(f.id)) {
              return {
                ...newCover,
                stack_count: updatedFiles.length,
              };
            }
            return f;
          });
        } else {
          return prev.map((f) => {
            if (updatedMap.has(f.id)) {
              return { ...f, ...updatedMap.get(f.id)!, stack_count: updatedFiles.length };
            }
            return f;
          });
        }
      });
    },
    [query.collapseStacks]
  );

  const handleStackDissolved = useCallback(
    (stackId: number) => {
      // スタック解散時: キャッシュ破棄・選択クリア・即時 Optimistic UI 解除
      invalidateStackCache(stackId);
      setSelectedIds(new Set());
      setLastSelectedId(null);
      setFiles((prev) =>
        prev.map((f) =>
          f.stack_id === stackId
            ? { ...f, stack_id: null, stack_order: 0, is_stack_cover: 0, stack_count: undefined }
            : f
        )
      );
      void fetchFiles(query);
    },
    [fetchFiles, query]
  );

  const handleStackItemRemoved = useCallback(
    (stackId: number, removedFileId: number, remainingFiles: MediaFileItem[]) => {
      handleStackUpdated(stackId, remainingFiles);
      // 外れたメディアのスタックIDをクリアして即座に単独メディア化
      setFiles((prev) =>
        prev.map((f) =>
          f.id === removedFileId
            ? { ...f, stack_id: null, stack_order: 0, is_stack_cover: 0, stack_count: undefined }
            : f
        )
      );
      void fetchFiles(query);
    },
    [handleStackUpdated, fetchFiles, query]
  );

  // タグ階層の親子インデックスマップをキャッシュ (O(tags) 再構築を回避)
  const childrenByParentMap = useMemo(() => {
    const map = new Map<number, number[]>();
    for (const t of tags) {
      if (t.parent_id !== null && t.parent_id !== undefined) {
        const pid = Number(t.parent_id);
        const list = map.get(pid) ?? [];
        list.push(Number(t.id));
        map.set(pid, list);
      }
    }
    return map;
  }, [tags]);

  // タグ階層の先祖・子孫ID集合を取得するヘルパー（横並び・他分岐は含まない）
  const getStrictAncestorTagIds = useCallback(
    (targetTagId: number): Set<number> => {
      const ancestors = new Set<number>();
      const visited = new Set<number>([Number(targetTagId)]);
      let curr = tagMap.get(Number(targetTagId))?.parent_id ?? null;
      while (curr !== null && curr !== undefined && !visited.has(Number(curr))) {
        const numCurr = Number(curr);
        visited.add(numCurr);
        ancestors.add(numCurr);
        curr = tagMap.get(numCurr)?.parent_id ?? null;
      }
      return ancestors;
    },
    [tagMap]
  );

  const getStrictDescendantTagIds = useCallback(
    (targetTagId: number): Set<number> => {
      const descendants = new Set<number>();
      const stack = [...(childrenByParentMap.get(Number(targetTagId)) ?? [])];
      while (stack.length > 0) {
        const curr = stack.pop()!;
        if (curr === Number(targetTagId) || descendants.has(curr)) continue;
        descendants.add(curr);
        const kids = childrenByParentMap.get(curr);
        if (kids) {
          for (const k of kids) {
            if (!descendants.has(k)) stack.push(k);
          }
        }
      }
      return descendants;
    },
    [childrenByParentMap]
  );

  // 楽観的にメディアアイテム群からタグを付与または除外するヘルパー (スクロール位置を1ミリも動かさず、Lightbox閲覧中の条件外れ時は0msで次の画像へスムーズ遷移)
  const applyOptimisticTagChanges = useCallback(
    (
      fileIds: number[],
      tagId: number,
      action: 'add' | 'remove'
    ): { addedCount: number; skippedCount: number; removedAncestorIds: Set<number> } => {
      const fileIdSet = new Set(fileIds);
      const tagObj = tagMap.get(Number(tagId));
      const activeLightboxFileId = previewFile?.id ?? null;

      const ancestorSet = action === 'add' ? getStrictAncestorTagIds(tagId) : new Set<number>();
      const descendantSet = action === 'add' ? getStrictDescendantTagIds(tagId) : new Set<number>();
      let addedCount = 0;
      let skippedCount = 0;
      const removedAncestorIds = new Set<number>();

      let removedFromListCount = 0;
      const removedIdSet = new Set<number>();
      let updatedActiveLightboxFile: MediaFileItem | null = null;
      let activeLightboxExcluded = false;

      const nextFilesList: MediaFileItem[] = [];
      for (const f of files) {
        if (!fileIdSet.has(f.id)) {
          nextFilesList.push(f);
          continue;
        }

        const currentTags = f.tags || [];
        let nextTags: (FileTagBadge | TagItem)[];

        if (action === 'add') {
          const hasDescendant = currentTags.some((t) => descendantSet.has(Number(t.id)));
          if (hasDescendant) {
            skippedCount++;
            nextTags = currentTags;
          } else {
            const filtered = currentTags.filter((t) => {
              const tid = Number(t.id);
              if (ancestorSet.has(tid)) {
                removedAncestorIds.add(tid);
                return false;
              }
              return true;
            });
            if (filtered.some((t) => Number(t.id) === Number(tagId))) {
              nextTags = filtered;
            } else if (tagObj) {
              nextTags = [...filtered, tagObj];
              addedCount++;
            } else {
              nextTags = filtered;
            }
          }
        } else {
          nextTags = currentTags.filter((t) => Number(t.id) !== Number(tagId));
        }

        const updatedFile: MediaFileItem = { ...f, tags: nextTags as FileTagBadge[] };
        const stillMatches = checkFileMatchesCurrentQuery(updatedFile, nextTags as TagItem[]);
        const isSelected = selectedIds.has(f.id);

        if (activeLightboxFileId !== null && f.id === activeLightboxFileId) {
          updatedActiveLightboxFile = updatedFile;
          // 選択中ではない場合のみ Lightbox の自動次送りをトリガー
          if (!stillMatches && !isSelected) {
            activeLightboxExcluded = true;
          }
        }

        // 選択中のメディアは、タグ操作で条件外になっても選択解除されるまで表示・選択をキープ
        if (!stillMatches && !isSelected) {
          removedFromListCount++;
          removedIdSet.add(f.id);
          pendingRemovalIdsRef.current.delete(f.id);
          continue; // 検索条件から外れた非選択メディアをリストから除外
        }

        pendingRemovalIdsRef.current.delete(f.id);
        nextFilesList.push(updatedFile);
      }

      setFiles(nextFilesList);

      // Lightboxで現在開いているメディアに対する即時更新・自動次送り制御
      if (activeLightboxFileId !== null && fileIdSet.has(activeLightboxFileId)) {
        if (activeLightboxExcluded) {
          // 現在の表示順序 (displayFiles) における位置から、スムーズに次の画像（末尾なら前の画像）を特定して同一フレームで遷移
          const currentIdx = displayFiles.findIndex((df) => df.id === activeLightboxFileId);
          if (currentIdx !== -1) {
            let nextTarget: MediaFileItem | null = null;
            for (let i = currentIdx + 1; i < displayFiles.length; i++) {
              const cand = displayFiles[i];
              if (!removedIdSet.has(cand.id)) {
                nextTarget = cand;
                break;
              }
            }
            if (!nextTarget) {
              for (let i = currentIdx - 1; i >= 0; i--) {
                const cand = displayFiles[i];
                if (!removedIdSet.has(cand.id)) {
                  nextTarget = cand;
                  break;
                }
              }
            }
            setPreviewFile(nextTarget);
            if (!nextTarget) {
              showToast('✨ 仕分けが完了しました');
            }
          }
        } else if (updatedActiveLightboxFile) {
          setPreviewFile(updatedActiveLightboxFile);
        } else {
          // 選択トレイなどリスト外のファイルを開いていた場合のフォールバック更新
          setPreviewFile((prev) => {
            if (!prev || prev.id !== activeLightboxFileId) return prev;
            const currentTags = prev.tags || [];
            if (action === 'add') {
              return tagObj && !currentTags.some((t) => Number(t.id) === Number(tagId))
                ? { ...prev, tags: [...currentTags, tagObj] }
                : prev;
            }
            return { ...prev, tags: currentTags.filter((t) => Number(t.id) !== Number(tagId)) };
          });
        }
      }

      if (removedFromListCount > 0) {
        setTotalFilesCount((prev) => Math.max(0, prev - removedFromListCount));
        setSelectedIds((prev) => {
          const next = new Set(prev);
          removedIdSet.forEach((id) => next.delete(id));
          if (next.size === 0) {
            setLastSelectedId(null);
          } else if (lastSelectedId !== null && removedIdSet.has(lastSelectedId)) {
            const remaining = Array.from(next);
            setLastSelectedId(remaining.length > 0 ? remaining[remaining.length - 1] : null);
          }
          return next;
        });
      }

      return { addedCount, skippedCount, removedAncestorIds };
    },
    [
      files,
      displayFiles,
      tagMap,
      previewFile?.id,
      checkFileMatchesCurrentQuery,
      selectedIds,
      lastSelectedId,
      showToast,
      getStrictAncestorTagIds,
      getStrictDescendantTagIds,
    ]
  );

  // Batch Tag Toggle (Optimistic UI - No refetch of file list to preserve scroll anchor)
  const handleBatchTagToggle = async (tagId: number, action: 'add' | 'remove') => {
    const fileIds = Array.from(selectedIds);
    if (fileIds.length === 0) return;

    // 1. 楽観的UI更新（画面から即消去またはタグ即時反映）
    const optResult = applyOptimisticTagChanges(fileIds, tagId, action);
    const targetTag = tagMap.get(tagId);
    const label = targetTag ? `#${targetTag.name}` : '指定タグ';

    if (action === 'add' && optResult.skippedCount > 0) {
      if (optResult.addedCount > 0) {
        setActionToast({
          message: `✨ ${optResult.addedCount}件に「${label}」を追加しました（${optResult.skippedCount}件は既に配下の子タグが付与済みのためスキップ）`,
        });
      } else {
        setActionToast({
          message: `ℹ️ ${optResult.skippedCount}件の「${label}」付与をスキップしました（既に配下の子タグが付与済み）`,
        });
      }
    }

    // 2. 非同期でバックエンドへ保存 (リストの再フェッチは呼ばない)
    try {
      const res = await fetch('/api/files/batch-tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileIds,
          addTagIds: action === 'add' ? [tagId] : [],
          removeTagIds: action === 'remove' ? [tagId] : [],
        }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (action === 'add' && data && typeof data.skippedCount === 'number' && data.skippedCount > 0 && optResult.skippedCount === 0) {
          if (data.addedCount > 0) {
            setActionToast({
              message: `✨ ${data.addedCount}件に「${label}」を追加しました（${data.skippedCount}件は既に配下の子タグが付与済みのためスキップ）`,
            });
          } else {
            setActionToast({
              message: `ℹ️ ${data.skippedCount}件の「${label}」付与をスキップしました（既に配下の子タグが付与済み）`,
            });
          }
        }
        void fetchTags();
        void fetchOtherMetadata();
      }
    } catch (err) {
      console.error('Batch tag toggle error:', err);
      setActionToast({ message: '⚠️ タグの更新に失敗しました' });
    }
  };

  // Drag & Drop or 1-Click Add Files to a Sidebar Tag (Optimistic UI - Zero lag & scroll anchor preserved)
  const handleDropFilesToTag = async (
    targetTagId: number,
    explicitFileIds?: number[],
    _forceAdd?: boolean
  ) => {
    const fileIds =
      explicitFileIds && explicitFileIds.length > 0
        ? explicitFileIds
        : Array.from(selectedIds);
    if (fileIds.length === 0) return;

    const targetTag = tagMap.get(targetTagId);

    // 1. 楽観的UI更新: NOT検索中や未タグなら即座にリストから除外して消去
    const optResult = applyOptimisticTagChanges(fileIds, targetTagId, 'add');
    setDraggingFileIds([]);

    const label = targetTag ? `#${targetTag.name}` : '指定タグ';
    const buildDropToast = (added: number, skipped: number, undoIds: number[]) => {
      if (added === 0 && skipped > 0) {
        return {
          message: `ℹ️ ${skipped}件の「${label}」付与をスキップしました（既に配下の子タグが付与済み）`,
        };
      }
      const msg =
        skipped > 0
          ? `✨ ${added}件に「${label}」を追加しました（${skipped}件は既に配下の子タグが付与済みのためスキップ）`
          : `✨ ${added > 0 ? added : fileIds.length}件のメディアに「${label}」を追加しました`;
      return {
        message: msg,
        undo: async () => {
          await fetch('/api/files/batch-tags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fileIds: undoIds.length > 0 ? undoIds : fileIds,
              addTagIds: [],
              removeTagIds: [targetTagId],
            }),
          });
          setActionToast(null);
          await refreshAll();
        },
      };
    };

    setActionToast(buildDropToast(optResult.addedCount, optResult.skippedCount, fileIds));

    // 2. バックエンドへ非同期送信（全件再フェッチは呼ばず、スクロール位置を完全維持）
    try {
      const res = await fetch('/api/media/attach-tag', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mediaIds: fileIds,
          tagId: targetTagId,
        }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && typeof data.skippedCount === 'number') {
          if (data.skippedCount !== optResult.skippedCount || data.addedCount !== optResult.addedCount) {
            setActionToast(
              buildDropToast(
                data.addedCount ?? optResult.addedCount,
                data.skippedCount ?? optResult.skippedCount,
                Array.isArray(data.addedFileIds) ? data.addedFileIds : fileIds
              )
            );
          }
        }
        void fetchTags();
        void fetchOtherMetadata();
      }
    } catch (err) {
      console.error('Attach tag error:', err);
      setActionToast({ message: '⚠️ タグの追加に失敗しました' });
    }
  };

  // Drag & Drop Files to "Untagged" (Clear all tags - Optimistic UI)
  const handleDropFilesToUntagged = async (explicitFileIds?: number[]) => {
    const fileIds =
      explicitFileIds && explicitFileIds.length > 0
        ? explicitFileIds
        : Array.from(selectedIds);
    if (fileIds.length === 0) return;

    // もしタグ指定検索中なら、全タグ解除されたアイテムは即座に一覧から除外
    if (query.includeTagIds.length > 0) {
      setFiles((prev) => prev.filter((f) => !fileIds.includes(f.id)));
      setTotalFilesCount((prev) => Math.max(0, prev - fileIds.length));
    } else {
      setFiles((prev) =>
        prev.map((f) => (fileIds.includes(f.id) ? { ...f, tags: [] } : f))
      );
    }

    setDraggingFileIds([]);
    setSelectedIds(new Set());
    setLastSelectedId(null);
    setActionToast({
      message: `${fileIds.length}件のメディアのタグをすべて解除し「未タグ付け」へ移動しました`,
    });

    try {
      const res = await fetch('/api/files/batch-tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileIds,
          clearAllTags: true,
        }),
      });
      if (res.ok) {
        void fetchTags();
        void fetchOtherMetadata();
      }
    } catch (err) {
      console.error('Clear tags error:', err);
    }
  };

  // Drag & Drop Files to "Trash" (Optimistic UI - Instant removal without jump)
  const handleDropFilesToTrash = async (explicitFileIds?: number[]) => {
    const fileIds =
      explicitFileIds && explicitFileIds.length > 0
        ? explicitFileIds
        : Array.from(selectedIds);
    if (fileIds.length === 0) return;

    if (!query.isDeleted) {
      setFiles((prev) => prev.filter((f) => !fileIds.includes(f.id)));
      setTotalFilesCount((prev) => Math.max(0, prev - fileIds.length));
    }

    setDraggingFileIds([]);
    setSelectedIds(new Set());
    setLastSelectedId(null);
    setActionToast({
      message: `${fileIds.length}件のメディアを「ゴミ箱」へ移動しました`,
      undo: async () => {
        await fetch('/api/files/batch-trash', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileIds, restore: true }),
        });
        setActionToast(null);
        await refreshAll();
      },
    });

    try {
      const res = await fetch('/api/files/batch-trash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIds, restore: false }),
      });
      if (res.ok) {
        void fetchOtherMetadata();
      }
    } catch (err) {
      console.error('Trash error:', err);
    }
  };

  const [hasLightboxTagChanges, setHasLightboxTagChanges] = useState(false);

  // Single File Tag Toggle (from Lightbox or Grid Context Menu - 0ms Optimistic UI)
  const handleSingleFileTagToggle = async (
    fileId: number,
    tagId: number,
    hasTag: boolean
  ) => {
    const action = hasTag ? 'remove' : 'add';
    const optResult = applyOptimisticTagChanges([fileId], tagId, action);
    const targetTag = tagMap.get(tagId);
    const label = targetTag ? `#${targetTag.name}` : '指定タグ';

    if (action === 'add' && optResult.skippedCount > 0) {
      setActionToast({
        message: `ℹ️ 「${label}」の付与をスキップしました（既に配下の子タグが付与済み）`,
      });
      return;
    }

    setHasLightboxTagChanges(true);

    // タグ件数もメモリ上で即座に楽観更新（Lightbox連続操作時の不要な全件再フェッチ負荷を防止）
    const delta = action === 'add' ? 1 : -1;
    setTags((prev) =>
      prev.map((t) => {
        if (t.id === tagId) {
          return {
            ...t,
            direct_count: Math.max(0, (t.direct_count ?? 0) + delta),
            recursive_count: Math.max(0, (t.recursive_count ?? t.direct_count ?? 0) + delta),
          };
        }
        if (action === 'add' && optResult.removedAncestorIds.has(t.id)) {
          return {
            ...t,
            direct_count: Math.max(0, (t.direct_count ?? 0) - 1),
          };
        }
        return t;
      })
    );

    try {
      const res = await fetch('/api/files/batch-tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileIds: [fileId],
          addTagIds: action === 'add' ? [tagId] : [],
          removeTagIds: action === 'remove' ? [tagId] : [],
        }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (action === 'add' && data && typeof data.skippedCount === 'number' && data.skippedCount > 0) {
          setActionToast({
            message: `ℹ️ 「${label}」の付与をスキップしました（既に配下の子タグが付与済み）`,
          });
        }
        if (!previewFile) {
          void fetchTags();
          void fetchOtherMetadata();
        }
      }
    } catch (err) {
      console.error('Single tag toggle error:', err);
    }
  };

  const handleNavigateLightbox = useCallback(
    (nextFile: MediaFileItem) => {
      // 保留中の除外メディアがあれば、画面遷移のタイミングで安全に除外
      if (pendingRemovalIdsRef.current.size > 0) {
        const removeIds = new Set(pendingRemovalIdsRef.current);
        removeIds.delete(nextFile.id);
        if (removeIds.size > 0) {
          setFiles((prev) => prev.filter((f) => !removeIds.has(f.id)));
          setTotalFilesCount((prev) => Math.max(0, prev - removeIds.size));
          setSelectedIds((prev) => {
            const next = new Set(prev);
            removeIds.forEach((id) => next.delete(id));
            if (next.size === 0) {
              setLastSelectedId(null);
            } else if (lastSelectedId !== null && removeIds.has(lastSelectedId)) {
              const remaining = Array.from(next);
              setLastSelectedId(remaining.length > 0 ? remaining[remaining.length - 1] : null);
            }
            return next;
          });
          for (const rid of removeIds) {
            pendingRemovalIdsRef.current.delete(rid);
          }
        }
      }
      setPreviewFile(nextFile);
    },
    [lastSelectedId]
  );

  const handleCloseLightbox = useCallback(() => {
    if (previewFile?.stack_id) {
      void flushStackReorder(previewFile.stack_id);
    }
    setPreviewFile(null);
    if (pendingRemovalIdsRef.current.size > 0) {
      const removeIds = new Set(pendingRemovalIdsRef.current);
      setFiles((prev) => prev.filter((f) => !removeIds.has(f.id)));
      setTotalFilesCount((prev) => Math.max(0, prev - removeIds.size));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        removeIds.forEach((id) => next.delete(id));
        if (next.size === 0) {
          setLastSelectedId(null);
        } else if (lastSelectedId !== null && removeIds.has(lastSelectedId)) {
          const remaining = Array.from(next);
          setLastSelectedId(remaining.length > 0 ? remaining[remaining.length - 1] : null);
        }
        return next;
      });
      pendingRemovalIdsRef.current.clear();
    }
    if (hasLightboxTagChanges) {
      setHasLightboxTagChanges(false);
      void fetchTags();
      void fetchOtherMetadata();
    }
  }, [hasLightboxTagChanges, fetchTags, fetchOtherMetadata, lastSelectedId]);

  // 仕分け完了したアイテムをリストから除外
  const handleDismissMediaFromList = useCallback(
    (mediaId: number) => {
      setFiles((prev) => prev.filter((f) => f.id !== mediaId));
      setTotalFilesCount((prev) => Math.max(0, prev - 1));
      setSelectedIds((prev) => {
        if (!prev.has(mediaId)) return prev;
        const next = new Set(prev);
        next.delete(mediaId);
        if (next.size === 0) {
          setLastSelectedId(null);
        } else if (lastSelectedId === mediaId) {
          const remaining = Array.from(next);
          setLastSelectedId(remaining.length > 0 ? remaining[remaining.length - 1] : null);
        }
        return next;
      });
      pendingRemovalIdsRef.current.delete(mediaId);
    },
    [lastSelectedId]
  );

  const handleRegenerateThumbnail = async (fileId: number, timestamp?: number) => {
    try {
      let ts = timestamp;
      let newVersion: number | undefined;

      const res = await fetch(`/api/files/${fileId}/regenerate-thumbnail`, {
        method: 'POST',
      });
      const data = await res.json();
      if (data.success) {
        ts = data.timestamp || Date.now();
        newVersion = data.thumb_version;
      } else {
        setActionToast({ message: `❌ サムネイル再生成に失敗しました: ${data.error || ''}` });
        return;
      }

      setFiles((prev) =>
        prev.map((f) =>
          f.id === fileId
            ? {
                ...f,
                thumb_version: newVersion ?? ((f.thumb_version || 0) + 1),
                _thumbTimestamp: ts,
              }
            : f
        )
      );
      if (previewFile?.id === fileId) {
        setPreviewFile((prev) =>
          prev
            ? {
                ...prev,
                thumb_version: newVersion ?? ((prev.thumb_version || 0) + 1),
                _thumbTimestamp: ts,
              }
            : null
        );
      }
      setActionToast({ message: '🔄 サムネイルを再生成しました' });
    } catch (err) {
      console.error('Failed to regenerate thumbnail:', err);
      setActionToast({ message: '❌ サムネイル再生成中にエラーが発生しました' });
    }
  };

  const handleBatchTrash = async (restore: boolean) => {
    const fileIds = Array.from(selectedIds);
    if (fileIds.length === 0) return;

    // 楽観的UI更新
    setFiles((prev) => prev.filter((f) => !fileIds.includes(f.id)));
    setTotalFilesCount((prev) => Math.max(0, prev - fileIds.length));
    setSelectedIds(new Set());
    setLastSelectedId(null);

    try {
      await fetch('/api/files/batch-trash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIds, restore }),
      });
      void fetchOtherMetadata();
    } catch (err) {
      console.error('Batch trash error:', err);
      await refreshAll();
    }
  };

  const handleTrashSingle = async (fileId: number) => {
    // 楽観的UI更新
    setFiles((prev) => prev.filter((f) => f.id !== fileId));
    setTotalFilesCount((prev) => Math.max(0, prev - 1));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.delete(fileId);
      if (next.size === 0) {
        setLastSelectedId(null);
      } else if (lastSelectedId === fileId) {
        const remaining = Array.from(next);
        setLastSelectedId(remaining.length > 0 ? remaining[remaining.length - 1] : null);
      }
      return next;
    });

    try {
      await fetch('/api/files/batch-trash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIds: [fileId], restore: false }),
      });
      void fetchOtherMetadata();
    } catch (err) {
      console.error('Single trash error:', err);
      await refreshAll();
    }
  };

  const handleRotateFile = async (fileId: number, nextRotation: number) => {
    // 楽観的UI更新: files 一覧およびプレビューの rotation を即時反映
    setFiles((prev) =>
      prev.map((f) => (f.id === fileId ? { ...f, rotation: nextRotation } : f))
    );
    if (previewFile && previewFile.id === fileId) {
      setPreviewFile((prev) => (prev ? { ...prev, rotation: nextRotation } : null));
    }

    try {
      const res = await fetch(`/api/media/${fileId}/rotate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ direction: 'cw' }),
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.rotation === 'number') {
          setFiles((prev) =>
            prev.map((f) => (f.id === fileId ? { ...f, rotation: data.rotation } : f))
          );
          if (previewFile && previewFile.id === fileId) {
            setPreviewFile((prev) => (prev ? { ...prev, rotation: data.rotation } : null));
          }
        }
      }
    } catch (err) {
      console.error('Rotate file error:', err);
    }
  };

  const handleEmptyTrash = async (onlySelected = false) => {
    const fileIds = onlySelected ? Array.from(selectedIds) : undefined;
    const count = fileIds ? fileIds.length : (stats?.totalTrash ?? 0);
    if (
      !window.confirm(
        `ゴミ箱内の ${count} 件のメディアを完全に削除しますか？\n（実ファイルおよびサムネイルキャッシュがディスクから物理削除されます）`
      )
    ) {
      return;
    }
    await fetch('/api/files/empty-trash', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ permanent: true, fileIds }),
    });
    setSelectedIds(new Set());
    setLastSelectedId(null);
    await refreshAll();
  };

  // Tag CRUD
  const handleCreateTag = async (
    name: string,
    parentId: number | null,
    color: string,
    isPinned: boolean,
    isCategory: boolean = false
  ) => {
    await fetch('/api/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        parent_id: parentId,
        color,
        is_pinned: isPinned,
        is_category: isCategory,
      }),
    });
    await refreshAll();
  };

  // Tag Avatar Crop Modal State
  const [tagCropModal, setTagCropModal] = useState<{
    isOpen: boolean;
    tag: TagItem | null;
    imageUrl: string;
    fileId?: number;
  }>({
    isOpen: false,
    tag: null,
    imageUrl: '',
    fileId: undefined,
  });

  const handleOpenTagCropModal = useCallback((tag: TagItem, imageUrl: string, fileId?: number) => {
    setTagCropModal({
      isOpen: true,
      tag,
      imageUrl,
      fileId,
    });
  }, []);

  const handleUpdateTag = async (
    id: number,
    payload: {
      name?: string;
      parent_id?: number | null;
      color?: string;
      is_pinned?: boolean;
      is_category?: boolean;
      sort_order?: number;
      sort_rule?: TagSortRule;
      pin_position?: TagPinPosition;
      thumbnail_file_id?: number | null;
    }
  ) => {
    // 0ms Optimistic UI update
    setTags((prev) =>
      prev.map((t) =>
        t.id === id
          ? {
              ...t,
              ...(payload.name !== undefined ? { name: payload.name } : {}),
              ...(payload.parent_id !== undefined ? { parent_id: payload.parent_id } : {}),
              ...(payload.color !== undefined ? { color: payload.color } : {}),
              ...(payload.is_pinned !== undefined ? { is_pinned: payload.is_pinned ? 1 : 0 } : {}),
              ...(payload.is_category !== undefined ? { is_category: payload.is_category ? 1 : 0 } : {}),
              ...(payload.sort_order !== undefined ? { sort_order: payload.sort_order } : {}),
              ...(payload.sort_rule !== undefined ? { sort_rule: payload.sort_rule } : {}),
              ...(payload.pin_position !== undefined ? { pin_position: payload.pin_position } : {}),
              ...(payload.thumbnail_file_id !== undefined ? { thumbnail_file_id: payload.thumbnail_file_id } : {}),
            }
          : t
      )
    );

    try {
      const res = await fetch(`/api/tags/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.tag) {
        setTags((prev) => prev.map((t) => (t.id === id ? { ...t, ...data.tag } : t)));
      }
    } catch (e) {
      console.error('[App] handleUpdateTag error:', e);
      await refreshAll();
    }
  };

  const handleDeleteTag = async (id: number, keepChildren: boolean = true) => {
    await fetch(`/api/tags/${id}?keepChildren=${keepChildren !== false}`, { method: 'DELETE' });
    setQuery((prev) => ({
      ...prev,
      includeTagIds: prev.includeTagIds.filter((tid) => tid !== id),
      excludeTagIds: prev.excludeTagIds.filter((tid) => tid !== id),
    }));
    await refreshAll();
  };

  const handleOpenMergeModal = useCallback(
    (sourceTagIds?: number[], targetTagId?: number | null) => {
      setMergeInitialSourceIds(sourceTagIds || []);
      setMergeInitialTargetId(targetTagId ?? null);
      setIsMergeModalOpen(true);
    },
    []
  );

  // SmartList CRUD
  const handleSaveSmartList = async (name: string, color: string, icon = 'Sparkles') => {
    await fetch('/api/smart-lists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, color, icon, query }),
    });
    await refreshAll();
  };

  const handleDeleteSmartList = async (id: number) => {
    await fetch(`/api/smart-lists/${id}`, { method: 'DELETE' });
    if (activeSmartListId === id) {
      setActiveSmartListId(null);
    }
    await refreshAll();
  };

  // Watched Folders CRUD
  const handleAddFolder = async (name: string, folderPath: string) => {
    const res = await fetch('/api/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, folderPath }),
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(errData?.error || 'Failed to add folder');
    }
    setTimeout(() => void refreshAll(), 600);
    await refreshAll();
  };

  const handleRemoveFolder = async (id: number) => {
    await fetch(`/api/folders/${id}`, { method: 'DELETE' });
    await refreshAll();
  };

  const handleSaveUploadDefaults = async (next: UploadDefaultFolders) => {
    const res = await fetch('/api/folders/upload-defaults', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || '保存先設定の保存に失敗しました');
    }
    if (data.uploadDefaults) {
      setUploadDefaults(data.uploadDefaults);
    }
    await refreshAll();
  };

  const handleTriggerScan = async () => {
    await fetch('/api/scan', { method: 'POST' });
    setTimeout(() => void refreshAll(), 800);
    await refreshAll();
  };

  // Format full hierarchy path (e.g., "#A > #B > #C")
  const getTagPathString = useCallback(
    (tagId: number): string => {
      const chain: string[] = [];
      let curr: TagItem | undefined = tagMap.get(tagId);
      const visited = new Set<number>();
      while (curr && !visited.has(curr.id)) {
        visited.add(curr.id);
        chain.unshift(`#${curr.name}`);
        curr = curr.parent_id !== null ? tagMap.get(curr.parent_id) : undefined;
      }
      return chain.join(' > ');
    },
    [tagMap]
  );

  // Determine if the target tag assignment has any ambiguity requiring user confirmation
  const computeUploadAmbiguity = useCallback(
    (targetTagIds: number[], fromCurrentQuery: boolean): string[] => {
      const reasons: string[] = [];
      if (targetTagIds.length === 0) {
        reasons.push(
          query.untaggedOnly
            ? '現在「未タグ付け (Untagged)」一覧を表示中です。タグなしで追加するか、初期タグを選択するか確認してください。'
            : '現在タグが選択されていない一覧（「すべてのメディア」等）を表示中です。未タグのまま追加するか、付与するタグを選択してください。'
        );
        return reasons;
      }

      if (fromCurrentQuery && query.includeMode === 'OR' && targetTagIds.length > 1) {
        const names = targetTagIds.map((id) => getTagPathString(id)).join(' / ');
        reasons.push(
          `現在「OR（いずれかを含む）」モードで複数のタグ（${names}）を表示中です。すべてのタグを付与するか、特定のタグのみを付与するか確認してください。`
        );
      }

      for (const tid of targetTagIds) {
        const children = tags.filter((t) => t.parent_id === tid);
        if (children.length > 0 && (!fromCurrentQuery || query.recursive)) {
          const parentName = getTagPathString(tid);
          const childNames = children
            .slice(0, 4)
            .map((c) => `#${c.name}`)
            .join(', ');
          reasons.push(
            `タグ「${parentName}」には子タグ（${childNames}${
              children.length > 4 ? ' ほか' : ''
            }）が存在します。親タグ自体に紐付けるか、特定の子タグに紐付けるか選択できます。`
          );
        }
      }

      return reasons;
    },
    [query.untaggedOnly, query.includeMode, query.recursive, tags, getTagPathString]
  );

  const executeDirectUploadWithTags = async (
    filesToUpload: File[],
    tagIdsToBind: number[]
  ) => {
    if (filesToUpload.length === 0) return;
    setIsDirectUploading(true);
    try {
      const formData = new FormData();
      for (const f of filesToUpload) {
        formData.append('files', f);
      }
      formData.append('tags', tagIdsToBind.join(','));
      formData.append('tagIds', JSON.stringify(tagIdsToBind));

      const res = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        throw new Error('アップロードに失敗しました');
      }
      const data = await res.json();
      const newItems: MediaFileItem[] =
        data.files && data.files.length > 0
          ? data.files
          : data.file
          ? [data.file]
          : [];

      const visibleNewItems = newItems.filter((f) =>
        query.mediaType === 'pdf'
          ? f.media_type === 'pdf'
          : query.mediaType === 'all'
          ? f.media_type !== 'pdf'
          : query.mediaType === 'animation'
          ? Boolean(f.is_animated)
          : f.media_type === query.mediaType
      );
      if (visibleNewItems.length > 0) {
        const newIdSet = new Set(visibleNewItems.map((f) => f.id));
        setFiles((prev) => [...visibleNewItems, ...prev.filter((f) => !newIdSet.has(f.id))]);
        setTotalFilesCount((prev) => prev + visibleNewItems.length);
      }

      await refreshAll();
      const label =
        tagIdsToBind.length > 0
          ? tagIdsToBind.map((id) => getTagPathString(id)).join(' + ')
          : '未タグ (Untagged)';
      const pdfCount = newItems.filter((f) => f.media_type === 'pdf').length;
      setActionToast({
        message:
          pdfCount > 0 && query.mediaType !== 'pdf'
            ? `✅ ${filesToUpload.length}件を「${label}」へ追加しました（PDF ${pdfCount}件はPDF本棚で確認できます）`
            : `✅ ${filesToUpload.length}件のファイルを「${label}」に自動紐付けしてアップロードしました`,
      });
    } catch (err) {
      setActionToast({
        message: `❌ アップロードエラー: ${String(err)}`,
      });
    } finally {
      setIsDirectUploading(false);
    }
  };

  const handleOpenUploadModal = (
    filesToPreload: File[] = [],
    explicitTagIds?: number[],
    forceConfirm = false
  ) => {
    const targetTagIds = explicitTagIds ?? query.includeTagIds;
    const fromQuery = explicitTagIds === undefined;
    const reasons = computeUploadAmbiguity(targetTagIds, fromQuery);

    // If files were dropped, and there is NO ambiguity and at least 1 tag is clearly targeted, auto-upload unless forceConfirm is true
    if (
      filesToPreload.length > 0 &&
      !forceConfirm &&
      reasons.length === 0 &&
      targetTagIds.length > 0
    ) {
      void executeDirectUploadWithTags(filesToPreload, targetTagIds);
      return;
    }

    setUploadInitialFiles(filesToPreload);
    setUploadInitialTagIds(targetTagIds);
    setUploadAmbiguityReasons(reasons);
    setIsUploadOpen(true);
  };

  const hasActiveTagFilters =
    query.includeTagIds.length > 0 ||
    query.excludeTagIds.length > 0 ||
    query.untaggedOnly ||
    Boolean(query.favoriteOnly) ||
    Boolean(query.favoriteFirst) ||
    query.mediaType === 'animation' ||
    query.mediaType === 'pdf' ||
    Boolean(query.author) ||
    Boolean(query.sourceWork) ||
    Boolean(query.seriesName) ||
    query.searchText.trim().length > 0;

  if (!authChecked || (authEnabled && !authenticated)) {
    return (
      <AuthGateScreen
        authChecked={authChecked}
        needsInitialSetup={needsInitialSetup}
        passwordInput={passwordInput}
        authHint={authHint}
        loginError={loginError}
        onPasswordChange={setPasswordInput}
        onSubmit={handleLoginSubmit}
        onSetupSubmit={handleSetupSubmit}
      />
    );
  }

  const currentAmbiguityReasons = computeUploadAmbiguity(query.includeTagIds, true);

  return (
    <div className="h-full w-full max-w-full overflow-hidden flex bg-bg-canvas text-text-primary relative">
      {/* Left Sidebar (Hierarchical Tags & SmartLists) */}
      <Sidebar
        stats={stats}
        tags={tags}
        smartLists={smartLists}
        folders={folders}
        query={query}
        activeSmartListId={activeSmartListId}
        selectedCount={selectedIds.size}
        draggingFileIds={draggingFileIds}
        dropBehavior={dropBehavior}
        onChangeDropBehavior={setDropBehavior}
        onDropFilesToTag={handleDropFilesToTag}
        onDropFilesToUntagged={handleDropFilesToUntagged}
        onDropFilesToTrash={handleDropFilesToTrash}
        onDropExternalFilesToTag={(tagId, droppedFiles) => {
          handleOpenUploadModal(droppedFiles, [tagId], false);
        }}
        onRefreshAll={refreshAll}
        onResetLibraryView={handleResetLibraryView}
        favoriteOnly={Boolean(query.favoriteOnly)}
        favoriteCount={stats?.totalFavorites ?? 0}
        onToggleFavoriteOnly={handleToggleFavoriteOnly}
        onDropFilesToFavorite={handleDropFilesToFavorite}
        onSelectSmartList={handleSelectSmartList}
        onDeleteSmartList={handleDeleteSmartList}
        onToggleIncludeTag={handleToggleIncludeTag}
        onToggleExcludeTag={handleToggleExcludeTag}
        onCreateTag={handleCreateTag}
        onUpdateTag={handleUpdateTag}
        onOpenTagCropModal={handleOpenTagCropModal}
        onDeleteTag={handleDeleteTag}
        onDeleteTagOptimistic={tagManager.deleteTagOptimistic}
        onOpenFolderModal={() => setIsFolderModalOpen(true)}
        onOpenMergeModal={(tagId) => handleOpenMergeModal([tagId])}
        activePage={activePage}
        onOpenTagManager={() =>
          setActivePage((p) => (p === 'tag-manager' ? 'gallery' : 'tag-manager'))
        }
        onOpenSmartListManager={() =>
          setActivePage((p) => (p === 'smart-list-manager' ? 'gallery' : 'smart-list-manager'))
        }
        isOpenMobile={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        isCollapsedDesktop={isSidebarCollapsedDesktop}
        onToggleCollapseDesktop={() => setIsSidebarCollapsedDesktop((v) => !v)}
        isCompactViewport={isCompactViewport}
        relatedTagCounts={relatedTagCounts}
        hasActiveFilters={hasActiveTagFilters}
        expandedIds={tagManager.expandedIds}
        onToggleExpandTag={tagManager.toggleExpand}
        onCollapseAllTags={tagManager.collapseAll}
        onExpandAllTags={() => tagManager.expandAll(tags.map((t) => t.id))}
        onMoveTagOptimistic={tagManager.moveTagOptimistic}
        onReorderTagsOptimistic={tagManager.reorderTagsOptimistic}
        tagPresets={tagPresets}
        activePresetId={activePresetId}
        onApplyTagPreset={handleApplyTagPreset}
        onCreateTagPreset={handleCreateTagPreset}
        onUpdateTagPreset={handleUpdateTagPreset}
        onDeleteTagPreset={handleDeleteTagPreset}
        onClearAllPins={handleClearAllPins}
        externalEditingTag={externalEditingTag}
        onCloseExternalEditingTag={() => setExternalEditingTag(null)}
      />

      {/* Main Content Area (Also accepts External File Drag & Drop to auto-bind displayed tags) */}
      <main
        onDragOver={(e) => {
          const types = Array.from(e.dataTransfer.types);
          if (
            types.includes('Files') &&
            !types.includes('application/x-allusion-media') &&
            !types.includes('application/x-allusion-tag') &&
            draggingFileIds.length === 0 &&
            !isUploadOpen
          ) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            if (!isExternalFileDragging) {
              setIsExternalFileDragging(true);
            }
          }
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          if (isExternalFileDragging) {
            setIsExternalFileDragging(false);
          }
        }}
        onDrop={(e) => {
          const types = Array.from(e.dataTransfer.types);
          if (
            types.includes('Files') &&
            !types.includes('application/x-allusion-media') &&
            !types.includes('application/x-allusion-tag')
          ) {
            e.preventDefault();
            setIsExternalFileDragging(false);
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
              handleOpenUploadModal(Array.from(e.dataTransfer.files), undefined, false);
            }
          }
        }}
        className="flex-1 flex flex-col w-full min-w-0 h-full overflow-hidden relative"
      >
        {/* Top Control Bar */}
        <header className="w-full max-w-full min-h-14 py-2 px-3 sm:px-4 bg-bg-surface border-b border-border-subtle flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 shrink-0">
          {/* Left: Hamburger / Sidebar Expand + History Back/Forward + Search Input */}
          <div className="flex items-center gap-2 w-full lg:w-auto lg:flex-1 lg:max-w-lg min-w-0">
            {isCompactViewport && (
              <button
                type="button"
                onClick={() => setIsMobileSidebarOpen(true)}
                aria-label="メニューとタグツリーを開く"
                title="メニュー・タグツリーを開く"
                className="p-2 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-primary border border-border-default transition-colors shrink-0 cursor-pointer"
              >
                <Menu className="w-4 h-4" />
              </button>
            )}

            {!isCompactViewport && isSidebarCollapsedDesktop && (
              <button
                type="button"
                onClick={() => setIsSidebarCollapsedDesktop(false)}
                aria-label="左サイドバーを展開する"
                title="左サイドバーを展開する"
                className="flex p-2 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-primary border border-border-default transition-colors shrink-0 cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4 text-accent-text" />
              </button>
            )}

            {/* In-App History Back / Forward Buttons (Synced with Mouse Side Buttons) */}
            <div className="flex items-center rounded-lg bg-bg-sunken border border-border-default p-0.5 shrink-0">
              <button
                type="button"
                onClick={handleNavigateBack}
                disabled={
                  navHistoryMeta.index <= 0 &&
                  activePage === 'gallery' &&
                  previewFile === null &&
                  !isFolderModalOpen
                }
                aria-label="前の画面・検索条件に戻る"
                title="前の画面・検索条件に戻る（マウスのサイドボタン「戻る」でも操作可能）"
                className="p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-bg-raised-hover disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleNavigateForward}
                disabled={navHistoryMeta.index >= navHistoryMeta.length - 1}
                aria-label="次の画面・検索条件に進む"
                title="次の画面・検索条件に進む（マウスのサイドボタン「進む」でも操作可能）"
                className="p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-bg-raised-hover disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <search className="flex-1 min-w-0 flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <label htmlFor={normalSearchInputId} className="sr-only">
                  ファイル名・パス・メモで検索
                </label>
                <Search className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id={normalSearchInputId}
                  name="search"
                  type="search"
                  value={query.searchText}
                  onChange={(e) => {
                    setActivePage('gallery');
                    setQuery((prev) => ({ ...prev, searchText: e.target.value }));
                  }}
                  enterKeyHint="search"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="ファイル名・パス・メモで検索…"
                    className="w-full pl-9 pr-7 py-1.5 rounded-lg bg-bg-sunken border border-border-input text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid transition-colors"
                  />
                  {query.searchText && (
                    <button
                      type="button"
                      aria-label="検索文字をクリア"
                      onClick={() => setQuery((prev) => ({ ...prev, searchText: '' }))}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
            </search>
          </div>

          {/* Right: Grouped Actions & View Tools (wraps cleanly on mobile instead of clipping) */}
          <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto lg:justify-end min-w-0">
            {/* Show 'Back to Gallery' button when on sub-pages, or compact shortcuts when sidebar is collapsed/mobile */}
            {activePage !== 'gallery' ? (
              <button
                type="button"
                onClick={() => setActivePage('gallery')}
                className="px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 bg-purple-600 hover:bg-purple-500 text-white shadow-sm transition-colors shrink-0 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                <span>ギャラリーへ戻る</span>
              </button>
            ) : (
              (isCompactViewport || isSidebarCollapsedDesktop) && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setActivePage('tag-manager')}
                    title="タグ管理画面"
                    className="px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary border border-border-default transition-colors shrink-0 cursor-pointer"
                  >
                    <TagIcon className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                    <span className="hidden sm:inline">タグ管理</span>
                  </button>
                </div>
              )
            )}

            {/* 1-Tap Grid Mode Toggle: Square (iCloud) vs Aspect (Allusion) */}
            <div className="flex items-center rounded-lg bg-bg-sunken border border-border-default p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setActivePage('gallery');
                  handleGridModeChange('square');
                }}
                aria-pressed={gridMode === 'square'}
                title="正方形モード (グリッド統一)"
                className={`px-2 sm:px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors shrink-0 cursor-pointer ${
                  gridMode === 'square'
                    ? 'bg-accent-solid text-white shadow-xs'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                <Grid className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">正方形</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActivePage('gallery');
                  handleGridModeChange('aspect');
                }}
                aria-pressed={gridMode === 'aspect'}
                title="元比率維持モード (オリジナル比率)"
                className={`px-2 sm:px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors shrink-0 cursor-pointer ${
                  gridMode === 'aspect'
                    ? 'bg-accent-solid text-white shadow-xs'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden md:inline">元比率</span>
              </button>
            </div>

            {/* Thumbnail Size / Column Count Slider */}
            <div
              className="flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1 rounded-lg bg-bg-sunken border border-border-default shrink-0"
              title="1列あたりの表示枚数 (iPadでは2本指ピンチでも変更可能)"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-text-muted hidden sm:inline shrink-0" />
              <input
                type="range"
                min={2}
                max={10}
                value={columns}
                aria-label="1列あたりの表示枚数"
                onChange={(e) => {
                  handleColumnsChange(Number(e.target.value));
                }}
                className="w-14 sm:w-20 accent-blue-500 cursor-pointer"
              />
              <span className="text-[11px] font-mono tabular-nums-ui text-text-secondary w-7 text-right shrink-0">
                {columns}列
              </span>
            </div>

            {/* Unified Sort & View Toggle Bar */}
            <div className="flex flex-wrap items-center rounded-lg bg-bg-sunken border border-border-default p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setActivePage('gallery');
                  setQuery((prev) => ({ ...prev, sortBy: 'custom', sortOrder: 'asc' }));
                }}
                aria-pressed={query.sortBy === 'custom'}
                title="カスタム手動順（ドラッグで自由に並び替え可能）"
                className={`px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
                  query.sortBy === 'custom'
                    ? 'bg-accent-solid text-white shadow-xs'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                <ArrowDownUp className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">手動</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActivePage('gallery');
                  setQuery((prev) => ({
                    ...prev,
                    sortBy: 'taken_at',
                    sortOrder:
                      prev.sortBy === 'taken_at' && prev.sortOrder === 'desc' ? 'asc' : 'desc',
                  }));
                }}
                aria-pressed={query.sortBy === 'taken_at'}
                title="日時順（クリックで新しい順⇔古い順を切替）"
                className={`px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
                  query.sortBy === 'taken_at'
                    ? 'bg-accent-solid text-white shadow-xs'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                <Clock className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">
                  {query.sortBy === 'taken_at' && query.sortOrder === 'asc' ? '古い順' : '日時'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActivePage('gallery');
                  if (query.sortBy === 'random') {
                    handleReshuffle();
                  } else {
                    setQuery((prev) => ({ ...prev, sortBy: 'random', sortOrder: 'desc' }));
                  }
                }}
                aria-pressed={query.sortBy === 'random'}
                title={query.sortBy === 'random' ? 'クリックで再シャッフル' : 'ランダム順（シャッフル）で表示'}
                className={`px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
                  query.sortBy === 'random'
                    ? 'bg-purple-600 text-white shadow-xs'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                {query.sortBy === 'random' ? (
                  <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <Shuffle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span className="hidden sm:inline">
                  {query.sortBy === 'random' ? 'シャッフル' : 'ランダム'}
                </span>
              </button>

              {/* Compact Detail Sort Selector */}
              <select
                value={`${query.sortBy}:${query.sortOrder}`}
                aria-label="その他の並び替え基準"
                onChange={(e) => {
                  const [sortBy, sortOrder] = e.target.value.split(':') as [
                    SearchQueryState['sortBy'],
                    SearchQueryState['sortOrder']
                  ];
                  setActivePage('gallery');
                  setQuery((prev) => ({ ...prev, sortBy, sortOrder }));
                  if (sortBy === 'random') {
                    handleReshuffle();
                  }
                }}
                title="その他の並び替え基準（評価・サイズ・ファイル名など）"
                className={`hidden xl:block ml-0.5 pl-1.5 pr-1 py-1 rounded-md text-[11px] border-s border-border-default bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 cursor-pointer shrink-0 ${
                  query.sortBy !== 'custom' &&
                  query.sortBy !== 'taken_at' &&
                  query.sortBy !== 'random'
                    ? 'text-accent-text font-bold'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                <option value="taken_at:desc" className="bg-bg-raised text-text-primary">
                  📅 新しい順
                </option>
                <option value="taken_at:asc" className="bg-bg-raised text-text-primary">
                  📅 古い順
                </option>
                <option value="random:desc" className="bg-bg-raised text-text-primary">
                  🔀 ランダム
                </option>
                <option value="custom:asc" className="bg-bg-raised text-text-primary">
                  ↕ 手動順
                </option>
                <option value="file_size:desc" className="bg-bg-raised text-text-primary">
                  💾 サイズ順
                </option>
                <option value="filename:asc" className="bg-bg-raised text-text-primary">
                  🔤 名前順
                </option>
              </select>

              {/* お気に入り最上位優先トグル（あらゆるソート・絞り込みで★を先頭配置） */}
              <button
                type="button"
                onClick={() => {
                  setActivePage('gallery');
                  setQuery((prev) => ({ ...prev, favoriteFirst: !prev.favoriteFirst }));
                }}
                aria-pressed={query.favoriteFirst}
                title={
                  query.favoriteFirst
                    ? '★ お気に入り最上位: ON（クリックで解除）'
                    : '★ お気に入りを常に最上位に表示（あらゆるソート順・絞り込みで有効）'
                }
                className={`ml-0.5 px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer shrink-0 border-s border-border-default ${
                  query.favoriteFirst
                    ? 'bg-amber-500/25 text-amber-200 font-bold shadow-xs'
                    : 'text-text-secondary hover:text-amber-300'
                }`}
              >
                <Star
                  className={`w-3.5 h-3.5 shrink-0 ${
                    query.favoriteFirst ? 'text-amber-400 fill-amber-400' : 'text-text-muted'
                  }`}
                />
                <span className="hidden sm:inline">
                  {query.favoriteFirst ? '★最上位' : '★優先'}
                </span>
              </button>

              {/* 差分・シリーズスタック束ねトグル（代表1枚に束ねる / 全開フラット展開） */}
              <button
                type="button"
                onClick={() => {
                  setActivePage('gallery');
                  setQuery((prev) => ({
                    ...prev,
                    collapseStacks: prev.collapseStacks === false ? true : false,
                  }));
                }}
                aria-pressed={query.collapseStacks !== false}
                title={
                  query.collapseStacks !== false
                    ? '⧉ 差分を束ねる: ON（代表カバー1枚のみ表示・クリックで全展開）'
                    : '⧉ 差分を束ねる: OFF（全メディアをフラットに全展開中・クリックで束ねる）'
                }
                className={`ml-0.5 px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer shrink-0 border-s border-border-default ${
                  query.collapseStacks !== false
                    ? 'bg-indigo-500/25 text-indigo-200 font-bold shadow-xs'
                    : 'text-text-secondary hover:text-indigo-300'
                }`}
              >
                <Layers
                  className={`w-3.5 h-3.5 shrink-0 ${
                    query.collapseStacks !== false ? 'text-indigo-300' : 'text-text-muted'
                  }`}
                />
                <span className="hidden sm:inline">
                  {query.collapseStacks !== false ? '⧉束ねる' : '⧉全展開'}
                </span>
              </button>
            </div>

            {/* Primary & Utility Action Cluster */}
            <div className="flex items-center gap-1.5 shrink-0 ml-auto sm:ml-0">
              {/* Upload Button (Primary Accent CTA) */}
              <button
                type="button"
                onClick={() => handleOpenUploadModal([], undefined, true)}
                className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs shrink-0 transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">追加</span>
              </button>

              {/* Folder & DB Manager Button */}
              <button
                type="button"
                onClick={() => setIsFolderModalOpen(true)}
                aria-label="設定・監視フォルダ・保守管理を開く"
                title="設定・監視フォルダ・保守診断・バックアップ管理"
                className="p-2 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary border border-border-default transition-colors shrink-0 cursor-pointer"
              >
                <FolderCog className="w-4 h-4 shrink-0" />
              </button>

              {/* Lock / Logout Button */}
              {authEnabled && (
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  aria-label="画面をロックしてログアウト"
                  title="画面をロック (ログアウト)"
                  className="p-2 rounded-lg bg-bg-raised hover:bg-rose-500/20 text-text-secondary hover:text-rose-300 border border-border-default transition-colors shrink-0 cursor-pointer"
                >
                  <Lock className="w-4 h-4 shrink-0" />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Sub-Bar: Active Query Builder + Bookshelf + Facet Suggestions */}
        <div className="bg-bg-sunken border-b border-border-subtle text-xs">
          <div className="px-3 sm:px-4 py-1.5 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              {/* AND / OR Mode Switch */}
              {!isSearchMode && query.includeTagIds.length === 1 && query.excludeTagIds.length === 0 ? (
                <div className="flex items-center rounded-md bg-bg-surface border border-border-default p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setQuery((p) => ({ ...p, includeMode: 'AND' }));
                      setIsSearchModeExplicit(true);
                    }}
                    title="検索モードに入り、AND（すべて含む）でさらにタグを絞り込む"
                    className="px-2 py-0.5 rounded text-[11px] font-bold text-blue-300 hover:text-white hover:bg-accent-solid transition-colors flex items-center gap-1 cursor-pointer"
                  >
                    <span>+AND</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery((p) => ({ ...p, includeMode: 'OR' }));
                      setIsSearchModeExplicit(true);
                    }}
                    title="検索モードに入り、OR（いずれか含む）でタグ条件を追加する"
                    className="px-2 py-0.5 rounded text-[11px] font-bold text-purple-300 hover:text-white hover:bg-purple-600 transition-colors flex items-center gap-1 cursor-pointer"
                  >
                    <span>+OR</span>
                  </button>
                </div>
              ) : (
                <div className="flex items-center rounded-md bg-bg-surface border border-border-default p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setQuery((p) => ({ ...p, includeMode: 'AND' }));
                      setIsSearchModeExplicit(true);
                    }}
                    aria-pressed={query.includeMode === 'AND'}
                    className={`px-2 py-0.5 rounded text-[11px] font-bold transition-colors cursor-pointer ${
                      query.includeMode === 'AND'
                        ? 'bg-accent-solid text-white'
                        : 'text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    AND
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuery((p) => ({ ...p, includeMode: 'OR' }));
                      setIsSearchModeExplicit(true);
                    }}
                    aria-pressed={query.includeMode === 'OR'}
                    className={`px-2 py-0.5 rounded text-[11px] font-bold transition-colors cursor-pointer ${
                      query.includeMode === 'OR'
                        ? 'bg-purple-600 text-white'
                        : 'text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    OR
                  </button>
                </div>
              )}

              {/* Recursive Tag Inheritance Toggle */}
              <button
                type="button"
                aria-pressed={query.recursive}
                onClick={() => setQuery((p) => ({ ...p, recursive: !p.recursive }))}
                title="親タグで検索した際、その子タグ・孫タグが付いた画像・動画も自動ヒットさせます"
                className={`px-2 py-1 rounded-md text-[11px] font-medium flex items-center gap-1 border transition-colors cursor-pointer ${
                  query.recursive
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : 'bg-bg-surface text-text-muted hover:text-text-secondary border-border-default'
                }`}
              >
                <GitBranch className="w-3 h-3" />
                <span>子階層含む: {query.recursive ? 'ON' : 'OFF'}</span>
              </button>

              {/* Global Tag Picker: Accessible from anywhere */}
              <div className="relative">
                <button
                  type="button"
                  aria-expanded={isGlobalTagPickerOpen}
                  onClick={(e) => {
                    e.stopPropagation();
                    setIsGlobalTagPickerOpen((v) => !v);
                  }}
                  title="タグ名を入力または一覧から選択して絞り込み条件に追加"
                  className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 border transition-colors cursor-pointer ${
                    isGlobalTagPickerOpen
                      ? 'bg-accent-solid text-white border-accent-solid shadow-xs'
                      : 'bg-bg-raised hover:bg-bg-raised-hover text-text-primary border-border-default'
                  }`}
                >
                  <Plus className="w-3 h-3 text-accent-text" />
                  <span>タグ追加</span>
                </button>

                {/* Incremental Search Tag Picker Dropdown */}
                {isGlobalTagPickerOpen && (
                  <div
                    className="absolute top-full left-0 mt-1.5 z-50 bg-bg-raised border border-border-strong rounded-xl shadow-2xl p-2.5 w-64 text-xs text-text-primary"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="relative mb-2">
                      <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        aria-label="絞り込み用タグ名を検索"
                        value={globalTagPickerSearch}
                        onChange={(e) => setGlobalTagPickerSearch(e.target.value)}
                        placeholder="タグ名を検索…"
                        autoFocus
                        className="w-full pl-8 pr-2 py-1 text-xs rounded-lg bg-bg-sunken border border-border-input text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid"
                      />
                    </div>
                    <div className="max-h-56 overflow-y-auto overscroll-y-contain space-y-0.5 pr-0.5 custom-scrollbar">
                      {filteredTagsForPicker.length === 0 ? (
                        <div className="text-[11px] text-text-muted py-2 text-center">
                          該当するタグがありません
                        </div>
                      ) : (
                        filteredTagsForPicker.map((t) => {
                          const count = relatedTagCounts.get(t.id);
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() => {
                                handleToggleIncludeTag(t.id, true);
                                setIsGlobalTagPickerOpen(false);
                                setGlobalTagPickerSearch('');
                              }}
                              className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-accent-subtle text-text-primary flex items-center justify-between text-xs transition-colors cursor-pointer"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 shadow-xs ${getColorVisibilityClass(
                                    t.color
                                  )}`}
                                  style={{ backgroundColor: t.color }}
                                />
                                <span className="truncate font-medium">#{t.name}</span>
                              </div>
                              {count !== undefined && count > 0 && (
                                <span className="text-[10px] text-accent-text font-mono tabular-nums-ui">
                                  {count}件
                                </span>
                              )}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Clean Included Tag Badges (Only Tag Name + Child Dropdown if applicable + Remove X; advanced actions in Right-Click menu) */}
              {query.includeTagIds.map((tid) => {
                const t = tagMap.get(tid);
                if (!t) return null;
                const childTags = tags.filter(
                  (child) => child.parent_id === t.id && !query.includeTagIds.includes(child.id)
                );
                const lightBg = isLightColor(t.color);

                return (
                  <div
                    key={`inc-${tid}`}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setSubBarTagContextMenu({
                        mouseX: e.clientX,
                        mouseY: e.clientY,
                        tag: t,
                        mode: 'include',
                      });
                    }}
                    title={`+#${t.name}（右クリックで除外切替・ピン留め・編集・統合メニュー）`}
                    className={`pl-2.5 pr-1 py-0.5 rounded-lg text-xs font-bold flex items-center gap-1 shadow-sm transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] relative select-none cursor-context-menu ${getColorVisibilityClass(
                      t.color
                    )}`}
                    style={{
                      backgroundColor: t.color,
                      color: lightBg ? '#09090b' : '#ffffff',
                    }}
                  >
                    <span>+#{t.name}</span>

                    {/* 子タグがある場合のみ展開ボタンを表示 */}
                    {childTags.length > 0 && (
                      <div className="relative">
                        <button
                          type="button"
                          aria-label={`${t.name}の子タグを追加`}
                          aria-expanded={activeAddTagMenuId === t.id}
                          title={`「#${t.name}」の子タグを条件に追加…`}
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveAddTagMenuId((prev) => (prev === t.id ? null : t.id));
                          }}
                          className={`p-0.5 rounded transition-colors cursor-pointer ${
                            activeAddTagMenuId === t.id
                              ? 'bg-black/40 text-white'
                              : 'hover:bg-black/25 opacity-80 hover:opacity-100'
                          }`}
                        >
                          <ChevronDown className="w-3 h-3" />
                        </button>

                        {activeAddTagMenuId === t.id && (
                          <div
                            className="absolute top-full left-0 mt-1.5 z-50 bg-bg-raised border border-border-strong rounded-xl shadow-2xl p-2 min-w-[190px] max-w-[270px] text-xs text-text-primary font-normal"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center justify-between pb-1 mb-1 border-b border-border-subtle">
                              <span className="text-[10px] font-semibold text-text-secondary">
                                子タグを追加 (+{query.includeMode})
                              </span>
                              <button
                                type="button"
                                aria-label="子タグ一覧を閉じる"
                                onClick={() => setActiveAddTagMenuId(null)}
                                className="p-0.5 text-text-muted hover:text-text-primary cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                            <div className="max-h-48 overflow-y-auto overscroll-y-contain space-y-0.5 pr-0.5 custom-scrollbar">
                              {childTags.map((child) => (
                                <button
                                  key={child.id}
                                  type="button"
                                  onClick={() => {
                                    handleToggleIncludeTag(child.id, true);
                                    setActiveAddTagMenuId(null);
                                  }}
                                  className="w-full text-left px-2 py-1 rounded-lg hover:bg-accent-subtle text-text-primary flex items-center gap-2 text-xs transition-colors cursor-pointer"
                                >
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0 shadow-xs"
                                    style={{ backgroundColor: child.color }}
                                  />
                                  <span className="truncate">#{child.name}</span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Remove from search */}
                    <button
                      type="button"
                      aria-label={`タグ条件「${t.name}」を解除`}
                      title="このタグ条件を解除（右クリックでその他の操作）"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleIncludeTag(tid);
                      }}
                      className="p-0.5 rounded hover:bg-black/25 opacity-75 hover:opacity-100 transition-opacity cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}

              {/* Clean Excluded (NOT) Tag Badges */}
              {query.excludeTagIds.map((tid) => {
                const t = tagMap.get(tid);
                if (!t) return null;
                return (
                  <div
                    key={`exc-${tid}`}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setSubBarTagContextMenu({
                        mouseX: e.clientX,
                        mouseY: e.clientY,
                        tag: t,
                        mode: 'exclude',
                      });
                    }}
                    title={`NOT #${t.name}（右クリックで通常検索に戻す・編集メニュー）`}
                    className="pl-2.5 pr-1 py-0.5 rounded-lg text-xs font-bold bg-rose-600 text-white flex items-center gap-1 shadow-sm select-none cursor-context-menu"
                  >
                    <span>NOT #{t.name}</span>
                    <button
                      type="button"
                      aria-label={`除外条件「${t.name}」を解除`}
                      title="除外条件を解除"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleExcludeTag(tid);
                      }}
                      className="p-0.5 rounded hover:bg-black/25 opacity-80 hover:opacity-100 transition-opacity cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}

              {query.untaggedOnly && (
                <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-amber-500/20 text-amber-300 border border-amber-500/40">
                  未タグのみ
                </span>
              )}

              {query.favoriteOnly && (
                <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1.5 shadow-xs">
                  <Star className="w-3 h-3 text-amber-400 fill-amber-400" />
                  <span>お気に入り</span>
                  <button
                    type="button"
                    aria-label="お気に入り絞り込みを解除"
                    onClick={() =>
                      setQuery((prev) => ({
                        ...prev,
                        favoriteOnly: false,
                      }))
                    }
                    className="p-0.5 rounded hover:bg-amber-500/40 text-amber-300 hover:text-white transition-colors cursor-pointer"
                    title="お気に入り絞り込みを解除"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {query.favoriteFirst && (
                <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1.5 shadow-xs">
                  <Star className="w-3 h-3 text-amber-400 fill-amber-400" />
                  <span>★最上位</span>
                  <button
                    type="button"
                    aria-label="お気に入り最上位表示を解除"
                    onClick={() =>
                      setQuery((prev) => ({
                        ...prev,
                        favoriteFirst: false,
                      }))
                    }
                    className="p-0.5 rounded hover:bg-amber-500/40 text-amber-300 hover:text-white transition-colors cursor-pointer"
                    title="★最上位表示を解除"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {query.collapseStacks === false && (
                <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-indigo-500/20 text-indigo-200 border border-indigo-500/40 flex items-center gap-1.5 shadow-xs">
                  <Layers className="w-3 h-3 text-indigo-300" />
                  <span>⧉ 全展開中</span>
                  <button
                    type="button"
                    aria-label="差分スタックを束ねる表示に戻す"
                    onClick={() =>
                      setQuery((prev) => ({
                        ...prev,
                        collapseStacks: true,
                      }))
                    }
                    className="p-0.5 rounded hover:bg-indigo-500/40 text-indigo-200 hover:text-white transition-colors cursor-pointer"
                    title="差分スタックを束ねる表示に戻す"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {query.mediaType === 'animation' && (
                <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 flex items-center gap-1.5 shadow-xs">
                  <Sparkles className="w-3 h-3 text-emerald-400" />
                  <span>GIF・アニメ</span>
                  <button
                    type="button"
                    aria-label="アニメーション絞り込みを解除"
                    onClick={() =>
                      setQuery((prev) => ({
                        ...prev,
                        mediaType: 'all',
                      }))
                    }
                    className="p-0.5 rounded hover:bg-emerald-500/40 text-emerald-300 hover:text-white transition-colors cursor-pointer"
                    title="アニメーション絞り込みを解除"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {query.mediaType === 'pdf' && (
                <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-rose-500/20 text-rose-200 border border-rose-500/40 flex items-center gap-1.5 shadow-xs">
                  <FileText className="w-3 h-3 text-rose-400" />
                  <span>PDF</span>
                  <button
                    type="button"
                    aria-label="PDFフィルターを解除して通常一覧へ戻る"
                    onClick={() => {
                      setQuery((prev) => ({
                        ...prev,
                        mediaType: 'all',
                      }));
                    }}
                    className="p-0.5 rounded hover:bg-rose-500/40 text-rose-200 hover:text-white transition-colors cursor-pointer"
                    title="PDFフィルターを解除して通常一覧へ戻る"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {query.author && (
                <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-sky-500/20 text-sky-200 border border-sky-500/40 flex items-center gap-1.5 shadow-xs">
                  <span>作者: {query.author}</span>
                  <button
                    type="button"
                    aria-label="作者絞り込みを解除"
                    onClick={() => setQuery((prev) => ({ ...prev, author: null }))}
                    className="p-0.5 rounded hover:bg-sky-500/40 text-sky-200 hover:text-white cursor-pointer"
                    title="作者絞り込みを解除"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {query.sourceWork && (
                <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-purple-500/20 text-purple-200 border border-purple-500/40 flex items-center gap-1.5 shadow-xs">
                  <span>原作: {query.sourceWork}</span>
                  <button
                    type="button"
                    aria-label="原作絞り込みを解除"
                    onClick={() => setQuery((prev) => ({ ...prev, sourceWork: null }))}
                    className="p-0.5 rounded hover:bg-purple-500/40 text-purple-200 hover:text-white cursor-pointer"
                    title="原作絞り込みを解除"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {query.seriesName && (
                <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-rose-500/20 text-rose-200 border border-rose-500/40 flex items-center gap-1.5 shadow-xs">
                  <span>シリーズ: {query.seriesName}</span>
                  <button
                    type="button"
                    aria-label="シリーズ絞り込みを解除"
                    onClick={() => setQuery((prev) => ({ ...prev, seriesName: null }))}
                    className="p-0.5 rounded hover:bg-rose-500/40 text-rose-200 hover:text-white cursor-pointer"
                    title="シリーズ絞り込みを解除"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              )}

              {hasActiveTagFilters && (
                <button
                  type="button"
                  onClick={() => handleResetLibraryView()}
                  className="text-[11px] text-text-secondary hover:text-text-primary underline ml-1 cursor-pointer"
                >
                  クリア
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 ml-auto shrink-0">
              {hasActiveTagFilters && !query.isDeleted && (
                <button
                  type="button"
                  onClick={() => setIsSaveSmartOpen(true)}
                  className="px-2 py-1 rounded-md bg-purple-600/25 hover:bg-purple-600/40 text-purple-200 border border-purple-500/40 text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">スマートリスト保存</span>
                </button>
              )}

              {/* Unified Selection Mode + Select All Group */}
              {activePage === 'gallery' && files.length > 0 && (
                <div className="flex items-center rounded-md bg-bg-surface border border-border-default p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedIds.size > 0) {
                        handleClearSelection();
                      } else {
                        setSelectionMode((v) => !v);
                      }
                    }}
                    title={selectedIds.size > 0 ? '選択を全解除' : 'タップ選択モード切替'}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                      selectionMode || selectedIds.size > 0
                        ? 'bg-accent-solid text-white'
                        : 'text-text-secondary hover:text-text-primary hover:bg-bg-raised-hover'
                    }`}
                  >
                    <Square className="w-3 h-3 shrink-0" />
                    <span className="tabular-nums-ui">
                      {selectedIds.size > 0 ? `${selectedIds.size}件選択中` : '選択'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleSelectAll}
                    title={isAllSelected ? 'すべての選択を解除' : '表示中のメディアをすべて選択'}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold flex items-center gap-1 border-s border-border-default transition-colors cursor-pointer ${
                      isAllSelected
                        ? 'text-accent-text font-bold'
                        : 'text-text-secondary hover:text-text-primary hover:bg-bg-raised-hover'
                    }`}
                  >
                    <CheckSquare className="w-3 h-3 shrink-0" />
                    <span>{isAllSelected ? '全解除' : '全選択'}</span>
                  </button>
                </div>
              )}

              <span className="text-[11px] text-text-muted font-mono tabular-nums-ui">
                <strong className="text-text-primary">
                  {files.length > 0 && visibleRange.end > 0
                    ? `${String(visibleRange.start).padStart(4, '0')}〜${String(visibleRange.end).padStart(4, '0')} / ${files.length.toLocaleString()}`
                    : `${files.length.toLocaleString()}`}
                </strong>{' '}
                件
              </span>
            </div>
          </div>

          {/* Bottom Facet Suggestion Bar: Shows related tags in Search Mode or Favorites view */}
          {showRelatedTagsBar && relatedTags.length > 0 && !query.isDeleted && (
            <div className="px-3 sm:px-4 py-1.5 bg-bg-canvas/60 border-t border-border-subtle flex items-center gap-2 overflow-x-auto no-scrollbar">
              <span className="text-[11px] font-semibold text-text-secondary shrink-0 flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                <span>関連タグ:</span>
              </span>
              <div className="flex items-center gap-1.5 flex-nowrap">
                {relatedTags.map(({ tag, count }) => (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => handleToggleIncludeTag(tag.id, true)}
                    title={`「#${tag.name}」を +${query.includeMode} 条件に追加 (${count}件)`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-bg-raised hover:bg-accent-subtle hover:border-accent-border text-text-primary border border-border-default transition-colors text-xs shrink-0 active:scale-95 shadow-2xs group/chip cursor-pointer"
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0 shadow-xs"
                      style={{ backgroundColor: tag.color }}
                    />
                    <span className="font-medium">#{tag.name}</span>
                    <span className="text-[10px] font-mono tabular-nums-ui px-1 py-0 rounded bg-black/40 text-accent-text group-hover/chip:text-white">
                      {count}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Trash View Banner */}
        {query.isDeleted && (
          <div className="px-3 sm:px-4 py-2.5 bg-rose-950/40 border-b border-rose-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-rose-200 min-w-0">
              <Trash2 className="w-4 h-4 text-rose-400 shrink-0" />
              <span>
                <strong>ゴミ箱（論理削除モード）</strong> —
                ここにあるファイルは通常一覧から隠されています。「ゴミ箱を空にする」を実行するまで物理ファイルは安全に保持されます。
              </span>
            </div>
            {files.length > 0 && (
              <div className="flex items-center gap-2 shrink-0 ml-auto">
                <button
                  type="button"
                  onClick={async () => {
                    await fetch('/api/files/batch-trash', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        fileIds: files.map((f) => f.id),
                        restore: true,
                      }),
                    });
                    await refreshAll();
                  }}
                  className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  すべて元に戻す
                </button>
                <button
                  type="button"
                  onClick={() => void handleEmptyTrash(false)}
                  className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  ゴミ箱を空にする
                </button>
              </div>
            )}
          </div>
        )}

        {activePage === 'tag-manager' ? (
          <Suspense fallback={null}>
            <TagManagerView
              tags={tags}
              onRefreshAll={refreshAll}
              onOpenTagCropModal={handleOpenTagCropModal}
              onOpenMergeModal={handleOpenMergeModal}
              onOpenTagInGallery={(tagId) => {
                setActivePage('gallery');
                setActiveSmartListId(null);
                setQuery((prev) => ({
                  ...prev,
                  isDeleted: false,
                  untaggedOnly: false,
                  includeTagIds: [tagId],
                  excludeTagIds: [],
                }));
              }}
              onBackToGallery={() => setActivePage('gallery')}
              expandedIds={tagManager.expandedIds}
              onToggleExpand={tagManager.toggleExpand}
              onCollapseAll={tagManager.collapseAll}
              onExpandAll={() => {
                const parentIds = tags
                  .filter((t) => tags.some((c) => c.parent_id === t.id))
                  .map((t) => t.id);
                tagManager.expandAll(parentIds.length > 0 ? parentIds : tags.map((t) => t.id));
              }}
              onMoveTagOptimistic={tagManager.moveTagOptimistic}
              onReorderTagsOptimistic={tagManager.reorderTagsOptimistic}
              onRenameTagOptimistic={tagManager.renameTagOptimistic}
              onDeleteTagOptimistic={tagManager.deleteTagOptimistic}
              onUndo={tagManager.handleUndo}
              onUpdateTag={handleUpdateTag}
            />
          </Suspense>
        ) : activePage === 'smart-list-manager' ? (
          <Suspense fallback={null}>
            <SmartListManagerView
              smartLists={smartLists}
              tags={tags}
              onRefreshAll={refreshAll}
              onOpenSmartListInGallery={handleSelectSmartList}
              onBackToGallery={() => setActivePage('gallery')}
            />
          </Suspense>
        ) : (
          <>
            {/* Virtualized 60fps Media Grid */}
            <VirtualMediaGrid
              key={gridQueryKey}
              queryKey={gridQueryKey}
              files={displayFiles}
              gridMode={gridMode}
              columns={columns}
              onColumnsChange={handleColumnsChange}
              selectionMode={selectionMode}
              onSetSelectionMode={setSelectionMode}
              selectedIds={selectedIds}
              onToggleSelect={handleToggleSelectFile}
              onSetSelectedIds={handleSetSelectedIds}
              onClearSelection={handleClearSelection}
              onSetLastSelectedId={setLastSelectedId}
              onOpenPreview={handleOpenPreview}
              onDragMediaChange={setDraggingFileIds}
              isCustomOrder={query.sortBy === 'custom'}
              onReorderMedia={handleReorderMedia}
              tags={tags}
              onAssignTagToMedia={(fileIds, tagId) => handleDropFilesToTag(tagId, fileIds)}
              onUpdateTag={handleUpdateTag}
              onOpenTagCropModal={handleOpenTagCropModal}
              onToggleIncludeTag={handleJumpToTag}
              onToggleExcludeTag={handleToggleExcludeTag}
              onToggleFileTag={handleSingleFileTagToggle}
              onOpenTagEditModal={handleOpenTagEditModal}
              onToggleFavorite={handleToggleFavorite}
              onOpenStackManager={handleOpenStackManager}
              onRegenerateThumbnail={handleRegenerateThumbnail}
              totalCount={totalFilesCount || displayFiles.length}
              hasMore={hasMoreFiles}
              isLoadingFiles={isLoadingFiles}
              isLoadingMore={isLoadingMore}
              onLoadMore={handleLoadMore}
              onVisibleRangeChange={handleVisibleRangeChange}
            />

            {/* iPad-Optimized Bottom Floating Batch Tagging Dock & Persistent Selection Tray */}
            <BatchActionDock
              selectedIds={selectedIds}
              files={displayFiles}
              selectedFilesMap={selectedFilesCache}
              tags={tags}
              tagPresets={tagPresets}
              activePresetId={activePresetId}
              onApplyTagPreset={handleApplyTagPreset}
              isTrashView={query.isDeleted}
              onSelectAll={handleSelectAll}
              onClearSelection={handleClearSelection}
              onRemoveSelection={handleToggleSelectFile}
              onOpenPreview={handleOpenPreview}
              onBatchTagToggle={handleBatchTagToggle}
              onCreateStack={handleCreateStack}
              onDissolveSelectedStacks={handleDissolveSelectedStacks}
              onBatchTrash={handleBatchTrash}
              onEmptyTrashSelected={() => handleEmptyTrash(true)}
            />
          </>
        )}

        {/* Full-Area External File Drag & Drop Overlay (Auto-bind active tags or Confirm when ambiguous) */}
        {isExternalFileDragging && (
          <div className="absolute inset-0 z-50 bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center p-6 pointer-events-auto">
            <div className="w-full max-w-xl rounded-2xl border-2 border-dashed border-blue-400 bg-[#18181b]/95 p-8 text-center space-y-4 shadow-2xl">
              <div className="w-14 h-14 rounded-2xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center mx-auto">
                <Upload className="w-7 h-7 text-blue-400 animate-bounce" />
              </div>

              {currentAmbiguityReasons.length === 0 && query.includeTagIds.length > 0 ? (
                <>
                  <div className="space-y-1.5">
                    <h3 className="text-base font-bold text-white">
                      ここにドロップして表示中のタグに自動紐付け＆即座にアップロード
                    </h3>
                    <p className="text-xs text-zinc-400">
                      現在表示している以下のタグ（階層・AND検索すべて含む）が自動的に付与されます：
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2 py-1">
                    {query.includeTagIds.map((tid) => {
                      const t = tagMap.get(tid);
                      if (!t) return null;
                      return (
                        <span
                          key={tid}
                          className={`px-3 py-1 rounded-lg text-xs font-bold shadow-md ${getColorVisibilityClass(
                            t.color
                          )}`}
                          style={{
                            backgroundColor: t.color,
                            color: isLightColor(t.color) ? '#09090b' : '#ffffff',
                          }}
                        >
                          {getTagPathString(tid)}
                        </span>
                      );
                    })}
                  </div>
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      e.dataTransfer.dropEffect = 'copy';
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsExternalFileDragging(false);
                      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                        handleOpenUploadModal(Array.from(e.dataTransfer.files), undefined, true);
                      }
                    }}
                    className="mt-3 p-3 rounded-xl bg-[#202024] hover:bg-purple-600/20 border border-[#3f3f46] hover:border-purple-400 text-xs text-zinc-300 transition-colors"
                  >
                    🔍 タグ構成や親階層オプションを確認・変更してからアップロードする場合は<strong>この枠内</strong>にドロップ
                  </div>
                </>
              ) : (
                <div className="space-y-2.5">
                  <h3 className="text-base font-bold text-amber-300">
                    ここにドロップして確認画面を開く（タグ紐付けの確認後にアップロード）
                  </h3>
                  <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-left text-xs text-amber-100 space-y-1">
                    {currentAmbiguityReasons.map((r, i) => (
                      <div key={i}>• {r}</div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Direct Uploading Progress Toast */}
        {isDirectUploading && (
          <div className="fixed top-16 right-4 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl bg-blue-600 text-xs font-bold text-white shadow-2xl">
            <RotateCcw className="w-4 h-4 animate-spin" />
            <span>表示中のタグに自動紐付けしてアップロード＆WebPサムネイル生成中…</span>
          </div>
        )}

        {/* Action Toast with Auto-Dismiss & 1-Click Undo */}
        {actionToast && (
          <ActionToast
            message={actionToast.message}
            undo={actionToast.undo}
            onClose={() => setActionToast(null)}
            duration={3000}
          />
        )}

        {/* Sub-Bar Active Tag Chip Right-Click Context Menu */}
        {subBarTagContextMenu && (
          <div
            data-subbar-tag-context="true"
            className="fixed z-50 bg-[#1e1e24] border border-zinc-700/80 rounded-xl shadow-2xl py-1 min-w-[210px] max-w-[260px] text-xs text-zinc-200 animate-in fade-in zoom-in-95 duration-100 backdrop-blur-md select-none"
            style={{
              top: `${Math.max(
                12,
                Math.min(
                  subBarTagContextMenu.mouseY,
                  typeof window !== 'undefined' ? window.innerHeight - 240 : subBarTagContextMenu.mouseY
                )
              )}px`,
              left: `${Math.max(
                12,
                Math.min(
                  subBarTagContextMenu.mouseX,
                  typeof window !== 'undefined' ? window.innerWidth - 230 : subBarTagContextMenu.mouseX
                )
              )}px`,
            }}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <div className="px-3 py-1.5 text-[11px] font-semibold text-zinc-300 border-b border-zinc-800 flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: subBarTagContextMenu.tag.color }}
              />
              <span className="truncate font-bold">#{subBarTagContextMenu.tag.name}</span>
            </div>

            <div className="py-1">
              {subBarTagContextMenu.mode === 'include' ? (
                <button
                  type="button"
                  onClick={() => {
                    const tid = subBarTagContextMenu.tag.id;
                    setSubBarTagContextMenu(null);
                    handleToggleIncludeTag(tid);
                    handleToggleExcludeTag(tid);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-rose-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <Ban className="w-3.5 h-3.5 text-rose-400" />
                  <span>除外条件 [NOT] に切り替える</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    const tid = subBarTagContextMenu.tag.id;
                    setSubBarTagContextMenu(null);
                    handleToggleExcludeTag(tid);
                    handleToggleIncludeTag(tid, true);
                  }}
                  className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
                >
                  <Check className="w-3.5 h-3.5 text-blue-400" />
                  <span>通常検索 [含む] に戻す</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const t = subBarTagContextMenu.tag;
                  setSubBarTagContextMenu(null);
                  void handleUpdateTag(t.id, { is_pinned: !t.is_pinned });
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-zinc-700 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              >
                <Pin className="w-3.5 h-3.5 text-amber-400" />
                <span>
                  {subBarTagContextMenu.tag.is_pinned ? 'ピン留めを解除' : 'ピン留めに追加'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const t = subBarTagContextMenu.tag;
                  setSubBarTagContextMenu(null);
                  setExternalEditingTag(t);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-zinc-700 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              >
                <Edit3 className="w-3.5 h-3.5 text-zinc-400" />
                <span>タグを編集…</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const tid = subBarTagContextMenu.tag.id;
                  setSubBarTagContextMenu(null);
                  handleOpenMergeModal([tid]);
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-purple-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              >
                <Merge className="w-3.5 h-3.5 text-purple-400" />
                <span>他のタグと統合…</span>
              </button>

              <div className="border-t border-zinc-800 my-1" />

              <button
                type="button"
                onClick={() => {
                  const tid = subBarTagContextMenu.tag.id;
                  const mode = subBarTagContextMenu.mode;
                  setSubBarTagContextMenu(null);
                  if (mode === 'include') {
                    handleToggleIncludeTag(tid);
                  } else {
                    handleToggleExcludeTag(tid);
                  }
                }}
                className="w-full px-3 py-1.5 text-left hover:bg-rose-600/30 text-rose-400 hover:text-rose-200 flex items-center gap-2 cursor-pointer transition-colors"
              >
                <X className="w-3.5 h-3.5 text-rose-400" />
                <span>このタグ条件を解除</span>
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Lightbox & HTTP Range Video Player (Lazy-loaded on open) */}
      {previewFile !== null && (
        <Suspense fallback={null}>
          <MediaLightbox
            file={previewFile}
            files={displayFiles}
            tags={tags}
            tagPresets={tagPresets}
            activePresetId={activePresetId}
            onApplyTagPreset={handleApplyTagPreset}
            activeFilterTagIds={query.includeTagIds}
            onClose={handleCloseLightbox}
            onNavigate={handleNavigateLightbox}
            onToggleFileTag={handleSingleFileTagToggle}
            onDismissMedia={handleDismissMediaFromList}
            onShowToast={showToast}
            onTrashSingle={handleTrashSingle}
            onRotateFile={handleRotateFile}
            onThumbnailUpdated={(id, ts) => handleRegenerateThumbnail(id, ts)}
            onToggleFavorite={handleToggleFavorite}
            onJumpToTag={handleJumpToTag}
            onToggleExcludeTag={handleToggleExcludeTag}
            onOpenTagEditModal={(tag) => setExternalEditingTag(tag)}
            onOpenTagCropModal={handleOpenTagCropModal}
            onOpenStackManager={handleOpenStackManager}
            onStackUpdated={handleStackUpdated}
            onStackDissolved={handleStackDissolved}
            onStackItemRemoved={handleStackItemRemoved}
            totalCount={totalFilesCount || displayFiles.length}
            hasMore={hasMoreFiles}
            onLoadMore={handleLoadMore}
            expandedIds={tagManager.expandedIds}
            onToggleExpandTag={tagManager.toggleExpand}
            onCollapseAllTags={tagManager.collapseAll}
            onExpandAllTags={() => tagManager.expandAll(tags.map((t) => t.id))}
            onCreateTag={handleCreateTag}
          />
        </Suspense>
      )}

      {/* Modals (Lazy-loaded & conditionally mounted) */}
      {isUploadOpen && (
        <Suspense fallback={null}>
          <UploadModal
            isOpen={isUploadOpen}
            tags={tags}
            folders={folders}
            uploadDefaults={uploadDefaults}
            initialFiles={uploadInitialFiles}
            initialTagIds={uploadInitialTagIds}
            ambiguityReasons={uploadAmbiguityReasons}
            onClose={() => {
              setIsUploadOpen(false);
              setUploadInitialFiles([]);
            }}
            onUploaded={async (uploadedCount, appliedTagIds, newFiles) => {
              if (newFiles && newFiles.length > 0) {
                const visibleNewFiles = newFiles.filter((f: MediaFileItem) =>
                  query.mediaType === 'pdf'
                    ? f.media_type === 'pdf'
                    : query.mediaType === 'all'
                    ? f.media_type !== 'pdf'
                    : query.mediaType === 'animation'
                    ? Boolean(f.is_animated)
                    : f.media_type === query.mediaType
                );
                if (visibleNewFiles.length > 0) {
                  const newIdSet = new Set(visibleNewFiles.map((f: MediaFileItem) => f.id));
                  setFiles((prev) => [...visibleNewFiles, ...prev.filter((f) => !newIdSet.has(f.id))]);
                  setTotalFilesCount((prev) => prev + visibleNewFiles.length);
                }
              }
              await refreshAll();
              if (uploadedCount && uploadedCount > 0) {
                const label =
                  appliedTagIds && appliedTagIds.length > 0
                    ? appliedTagIds.map((id) => getTagPathString(id)).join(' + ')
                    : '未タグ (Untagged)';
                const uploadedPdfCount = (newFiles || []).filter((f: MediaFileItem) => f.media_type === 'pdf').length;
                setActionToast({
                  message:
                    uploadedPdfCount > 0 && query.mediaType !== 'pdf'
                      ? `✅ ${uploadedCount}件を「${label}」で追加しました（PDF ${uploadedPdfCount}件はPDFタブで確認できます）`
                      : `✅ ${uploadedCount}件のファイルを「${label}」でアップロードしました`,
                });
              }
            }}
          />
        </Suspense>
      )}

      {isSaveSmartOpen && (
        <Suspense fallback={null}>
          <SaveSmartListModal
            isOpen={isSaveSmartOpen}
            query={query}
            onClose={() => setIsSaveSmartOpen(false)}
            onSave={handleSaveSmartList}
          />
        </Suspense>
      )}

      {isFolderModalOpen && (
        <Suspense fallback={null}>
          <FolderManagerModal
            isOpen={isFolderModalOpen}
            folders={folders}
            uploadDefaults={uploadDefaults}
            tags={tags}
            stats={stats}
            onClose={() => setIsFolderModalOpen(false)}
            onAddFolder={handleAddFolder}
            onRemoveFolder={handleRemoveFolder}
            onSaveUploadDefaults={handleSaveUploadDefaults}
            onTriggerScan={handleTriggerScan}
            onRefreshAll={refreshAll}
          />
        </Suspense>
      )}

      {/* Tag Merge Modal */}
      {isMergeModalOpen && (
        <Suspense fallback={null}>
          <TagMergeModal
            isOpen={isMergeModalOpen}
            tags={tags}
            initialSourceTagIds={mergeInitialSourceIds}
            initialTargetTagId={mergeInitialTargetId}
            onClose={() => setIsMergeModalOpen(false)}
            onMerged={(res) => {
              setActionToast({
                message: `✨ ${res.mergedCount}件のタグを「#${res.targetTagName}」へ統合しました (${res.affectedMediaCount}件のメディアに反映)`,
              });
            }}
            onRefreshAll={refreshAll}
          />
        </Suspense>
      )}

      {/* Stack (Series / Variations) Manager Modal */}
      {Boolean(stackManagerTargetFile) && (
        <Suspense fallback={null}>
          <StackManagerModal
            isOpen={Boolean(stackManagerTargetFile)}
            onClose={() => setStackManagerTargetFile(null)}
            targetFile={stackManagerTargetFile}
            onStackUpdated={handleStackUpdated}
            onStackDissolved={handleStackDissolved}
            onSelectFile={(file) => setPreviewFile(file)}
          />
        </Suspense>
      )}

      {/* Tag Avatar Crop Modal */}
      {tagCropModal.isOpen && tagCropModal.tag && (
        <Suspense fallback={null}>
          <TagAvatarCropModal
            isOpen={tagCropModal.isOpen}
            tag={tagCropModal.tag}
            imageUrl={tagCropModal.imageUrl}
            fileId={tagCropModal.fileId}
            onClose={() => setTagCropModal((prev) => ({ ...prev, isOpen: false }))}
            onSuccess={(updatedTag) => {
              setTags((prev) => prev.map((t) => (t.id === updatedTag.id ? { ...t, ...updatedTag } : t)));
              setActionToast({
                message: `✂️ タグ「#${updatedTag.name}」のアイコン範囲を設定しました！`,
              });
              void refreshAll();
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
