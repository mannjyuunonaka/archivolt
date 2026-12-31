import React, { useState, useEffect, useCallback, useRef, useId, Suspense } from 'react';
import type {
  MediaFileItem,
  TagItem,
  SmartListItem,
  BookshelfAxis,
  BookshelfGroupSort,
  SearchQueryState,
} from './types.ts';
import { Sidebar } from './components/Sidebar.tsx';
import { VirtualMediaGrid } from './components/VirtualMediaGrid.tsx';
import { BatchActionDock } from './components/BatchActionDock.tsx';
import { ActionToast } from './components/ActionToast.tsx';
import { AiSearchStatusBar } from './components/AiSearchStatusBar.tsx';
import { AuthGateScreen } from './components/AuthGateScreen.tsx';
import { FloatingUploadWidget } from './components/UploadProgressPanel.tsx';
import { GalleryTopHeader } from './components/gallery/GalleryTopHeader.tsx';
import {
  GalleryFilterSubBar,
  type SubBarTagContextMenuState,
} from './components/gallery/GalleryFilterSubBar.tsx';
import {
  ExternalDropOverlay,
  SubBarTagContextMenuOverlay,
} from './components/gallery/GalleryOverlays.tsx';
import { AppModalsLayer, type TagCropModalState } from './components/AppModalsLayer.tsx';
import { useAuthSession } from './hooks/useAuthSession.ts';
import { useMediaLibraryData } from './hooks/useMediaLibraryData.ts';
import { useDerivedGalleryView } from './hooks/useDerivedGalleryView.ts';
import { useAppUploadWorkflow } from './hooks/useAppUploadWorkflow.ts';
import { useGridSelectionAndShortcuts } from './hooks/useGridSelectionAndShortcuts.ts';
import { useNavigationHistory, type AppActivePage } from './hooks/useNavigationHistory.ts';
import { useStackOperations } from './hooks/useStackOperations.ts';
import { useFileTagBatchActions } from './hooks/useFileTagBatchActions.ts';
import { useLibraryAdminActions } from './hooks/useLibraryAdminActions.ts';
import type { BookshelfSection } from './utils/bookshelf.ts';
import {
  DEFAULT_QUERY,
  parseUrlState,
  getInitialQuery,
  getInitialGridSettings,
  buildCurrentUrl,
} from './utils/appQueryState.ts';
import { useTagManager } from './hooks/useTagManager.ts';
import { useAiSearch } from './hooks/useAiSearch.ts';
import { lazyWithRetry } from './utils/lazyWithRetry.ts';

const TagManagerView = lazyWithRetry(() =>
  import('./components/TagManagerView.tsx').then((m) => ({ default: m.TagManagerView }))
);
const SmartListManagerView = lazyWithRetry(() =>
  import('./components/SmartListManagerView.tsx').then((m) => ({ default: m.SmartListManagerView }))
);
const UiSandbox = lazyWithRetry(() =>
  import('./pages/UiSandbox.tsx').then((m) => ({ default: m.UiSandbox }))
);

const computeDefaultColumns = (w: number, h: number): number => {
  const isPortrait = h > w;
  if (w < 480) return 2;
  if (w < 768) return 3;
  if (isPortrait) return w < 960 ? 3 : 4;
  if (w < 1280) return 4;
  return 5;
};

export const App: React.FC = () => {
  const {
    authChecked,
    authEnabled,
    needsInitialSetup,
    authenticated,
    setAuthenticated,
    authHint,
    passwordInput,
    setPasswordInput,
    loginError,
    checkAuthStatus,
    handleLoginSubmit,
    handleLogout,
    handleSetupSubmit,
  } = useAuthSession();

  const [activePage, setActivePage] = useState<AppActivePage>(() => parseUrlState().initialView);

  useEffect(() => {
    const handleUrlChange = () => {
      setActivePage(parseUrlState().initialView);
    };
    window.addEventListener('hashchange', handleUrlChange);
    return () => window.removeEventListener('hashchange', handleUrlChange);
  }, []);

  const [query, setQuery] = useState<SearchQueryState>(() => getInitialQuery());
  const [activeSmartListId, setActiveSmartListId] = useState<number | null>(null);
  const [shuffleSeed, setShuffleSeed] = useState<number>(0);

  const [actionToast, setActionToast] = useState<{
    message: string;
    undo?: () => Promise<void>;
  } | null>(null);

  const showToastWithUndo = useCallback((message: string, undoFn: () => Promise<void>) => {
    setActionToast({ message, undo: undoFn });
  }, []);

  const showToast = useCallback((message: string) => {
    setActionToast({ message });
  }, []);

  const {
    aiBatchStatus,
    isAiTextSearchMode,
    setIsAiTextSearchMode,
    aiSearchInput,
    setAiSearchInput,
    aiSearchThreshold,
    setAiSearchThreshold,
    aiSearchUntaggedOnly,
    setAiSearchUntaggedOnly,
    aiSearchIncludeAlreadyTagged,
    setAiSearchIncludeAlreadyTagged,
    isAiTextSearching,
    aiSearchRawMatches,
    setAiSearchRawMatches,
    aiSearchMeta,
    setAiSearchMeta,
    handleAiStatusSync,
    runAiNaturalLanguageSearch,
    clearAiNaturalLanguageSearch,
    handleToggleAutoAiEnabled,
    handleStartManualGpuIndex,
  } = useAiSearch({
    authenticated,
    authEnabled,
    query,
    activeSmartListId,
    setActivePage,
    onToast: showToast,
  });

  const aiSearchInputId = useId();
  const normalSearchInputId = useId();
  const lastAiCompositionEndAtRef = useRef<number | null>(null);

  const [isBookshelfMode, setIsBookshelfMode] = useState<boolean>(() => query.mediaType === 'pdf');
  const [bookshelfAxis, setBookshelfAxis] = useState<BookshelfAxis>(() => {
    if (typeof window === 'undefined') return 'series';
    const saved = localStorage.getItem('bookshelfAxis');
    return saved === 'author' || saved === 'source_work' ? saved : 'series';
  });
  const [bookshelfGroupSort, setBookshelfGroupSort] = useState<BookshelfGroupSort>(() => {
    if (typeof window === 'undefined') return 'count_desc';
    const saved = localStorage.getItem('bookshelfGroupSort');
    return saved === 'name_asc' ? 'name_asc' : 'count_desc';
  });

  useEffect(() => {
    try {
      localStorage.setItem('bookshelfAxis', bookshelfAxis);
    } catch {}
  }, [bookshelfAxis]);

  useEffect(() => {
    try {
      localStorage.setItem('bookshelfGroupSort', bookshelfGroupSort);
    } catch {}
  }, [bookshelfGroupSort]);

  const handleReshuffle = useCallback(() => {
    setShuffleSeed((prev) => prev + 1);
  }, []);

  // Lightbox & Modal States
  const [previewFile, setPreviewFile] = useState<MediaFileItem | null>(null);
  const [pendingPreviewFileId, setPendingPreviewFileId] = useState<number | null>(null);
  const [stackManagerTargetFile, setStackManagerTargetFile] = useState<MediaFileItem | null>(null);
  const [aiSimilarTargetFile, setAiSimilarTargetFile] = useState<MediaFileItem | null>(null);
  const [isBookMetaModalOpen, setIsBookMetaModalOpen] = useState<boolean>(false);
  const [isBatchDownloading, setIsBatchDownloading] = useState<boolean>(false);
  const [isSaveSmartOpen, setIsSaveSmartOpen] = useState(false);
  const [isFolderModalOpen, setIsFolderModalOpen] = useState(false);
  const [isDuplicateModalOpen, setIsDuplicateModalOpen] = useState(false);
  const [isViewerSettingsOpen, setIsViewerSettingsOpen] = useState(false);
  const [isAiHubOpen, setIsAiHubOpen] = useState(false);
  const [viewerSettingsInitialTab, setViewerSettingsInitialTab] = useState<
    'gestures' | 'shortcuts' | 'ai'
  >('gestures');
  const openViewerSettings = useCallback((tab: 'gestures' | 'shortcuts' | 'ai' = 'gestures') => {
    setViewerSettingsInitialTab(tab);
    setIsViewerSettingsOpen(true);
  }, []);
  const [isMergeModalOpen, setIsMergeModalOpen] = useState(false);
  const [mergeInitialSourceIds, setMergeInitialSourceIds] = useState<number[]>([]);
  const [mergeInitialTargetId, setMergeInitialTargetId] = useState<number | null>(null);
  const [tagCropModal, setTagCropModal] = useState<TagCropModalState>({
    isOpen: false,
    tag: null,
    imageUrl: '',
    fileId: undefined,
  });

  const {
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
  } = useMediaLibraryData({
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
  });

  useEffect(() => {
    if (pendingPreviewFileId !== null && files.length > 0) {
      const found = files.find((f) => f.id === pendingPreviewFileId);
      if (found) {
        setPreviewFile(found);
        setPendingPreviewFileId(null);
      }
    }
  }, [pendingPreviewFileId, files]);

  // Grid Layout & Responsive Viewport State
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

  useEffect(() => {
    try {
      localStorage.setItem('mm_grid_settings', JSON.stringify({ columns, gridMode }));
    } catch {}
  }, [columns, gridMode]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const nextUrl = buildCurrentUrl(activePage, query);
    const currentFullUrl = window.location.pathname + window.location.search;
    if (currentFullUrl !== nextUrl) {
      try {
        window.history.replaceState(window.history.state, '', nextUrl);
      } catch {}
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

  // Multi-selection, Sidebar & Sub-Bar UI State
  const [selectionMode, setSelectionMode] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [lastSelectedId, setLastSelectedId] = useState<number | null>(null);
  const [draggingFileIds, setDraggingFileIds] = useState<number[]>([]);
  const [dropBehavior, setDropBehavior] = useState<'move' | 'add'>('add');
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isSidebarCollapsedDesktop, setIsSidebarCollapsedDesktop] = useState(false);
  const [activeAddTagMenuId, setActiveAddTagMenuId] = useState<number | null>(null);
  const [externalEditingTag, setExternalEditingTag] = useState<TagItem | null>(null);
  const [isGlobalTagPickerOpen, setIsGlobalTagPickerOpen] = useState(false);
  const [globalTagPickerSearch, setGlobalTagPickerSearch] = useState('');
  const [subBarTagContextMenu, setSubBarTagContextMenu] =
    useState<SubBarTagContextMenuState | null>(null);
  const [isSearchModeExplicit, setIsSearchModeExplicit] = useState(false);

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

  const tagManager = useTagManager({
    tags,
    setTags,
    showToastWithUndo,
    showToast,
  });

  const {
    tagMap,
    baseQueryMatcher,
    activeGalleryFilterMatcher,
    bookshelfData,
    bookshelfAxisTopItems,
    displayFiles,
    isSearchMode,
    showRelatedTagsBar,
    relatedTagCounts,
    relatedTags,
    filteredTagsForPicker,
    gridQueryKey,
    hasActiveTagFilters,
  } = useDerivedGalleryView({
    files,
    tags,
    query,
    selectedIds,
    shuffleSeed,
    isBookshelfMode,
    bookshelfAxis,
    bookshelfGroupSort,
    aiSearchRawMatches,
    aiSearchMeta,
    aiSearchThreshold,
    aiSearchUntaggedOnly,
    aiSearchIncludeAlreadyTagged,
    isSearchModeExplicit,
    isGlobalTagPickerOpen,
    globalTagPickerSearch,
  });

  const {
    isUploadOpen,
    setIsUploadOpen,
    uploadInitialFiles,
    setUploadInitialFiles,
    uploadInitialTagIds,
    uploadAmbiguityReasons,
    isExternalFileDragging,
    setIsExternalFileDragging,
    getTagPathString,
    currentAmbiguityReasons,
    uploadQueue,
    handleOpenUploadModal,
    handleOpenUploadModalBtn,
    handleMainDragOver,
    handleMainDragLeave,
    handleMainDrop,
  } = useAppUploadWorkflow({
    tags,
    tagMap,
    query,
    draggingFileIds,
    setFiles,
    setTotalFilesCount,
    refreshAll,
    setActionToast,
  });

  const { navHistoryMeta, handleNavigateBack, handleNavigateForward } = useNavigationHistory({
    authChecked,
    authEnabled,
    authenticated,
    activePage,
    setActivePage,
    query,
    setQuery,
    setIsBookshelfMode,
    activeSmartListId,
    setActiveSmartListId,
    previewFile,
    setPreviewFile,
    setPendingPreviewFileId,
    isFolderModalOpen,
    setIsFolderModalOpen,
    isUploadOpen,
    setIsUploadOpen,
    isSaveSmartOpen,
    setIsSaveSmartOpen,
    setIsMobileSidebarOpen,
  });

  const {
    handleOpenStackManager,
    handleCreateStack,
    handleDissolveSelectedStacks,
    handleStackUpdated,
    handleStackDissolved,
    handleStackItemRemoved,
  } = useStackOperations({
    files,
    setFiles,
    query,
    fetchFiles,
    setSelectedIds,
    setLastSelectedId,
    setStackManagerTargetFile,
    setActionToast,
  });

  const {
    cleanupUnselectedDanglingFiles,
    handleBatchTagToggle,
    handleDropFilesToTag,
    handleDropFilesToUntagged,
    handleDropFilesToTrash,
    handleSingleFileTagToggle,
    handleNavigateLightbox,
    handleCloseLightbox,
    handleDismissMediaFromList,
  } = useFileTagBatchActions({
    files,
    setFiles,
    displayFiles,
    tags,
    setTags,
    tagMap,
    query,
    baseQueryMatcher,
    activeGalleryFilterMatcher,
    selectedIds,
    setSelectedIds,
    lastSelectedId,
    setLastSelectedId,
    setDraggingFileIds,
    setTotalFilesCount,
    previewFile,
    setPreviewFile,
    aiSearchRawMatches,
    setAiSearchRawMatches,
    fetchTags,
    fetchOtherMetadata,
    refreshAll,
    showToast,
    setActionToast,
  });

  const {
    handleToggleFavorite,
    handleDropFilesToFavorite,
    handleApplyTagPreset,
    handleCreateTagPreset,
    handleUpdateTagPreset,
    handleDeleteTagPreset,
    handleClearAllPins,
    handleReorderMedia,
    handleRegenerateThumbnail,
    handleBatchDownload,
    handleBatchTrash,
    handleTrashSingle,
    handleRotateFile,
    handleEmptyTrash,
    handleCreateTag,
    handleUpdateTag,
    handleDeleteTag,
    handleSaveSmartList,
    handleDeleteSmartList,
    handleAddFolder,
    handleRemoveFolder,
    handleSaveUploadDefaults,
    handleTriggerScan,
  } = useLibraryAdminActions({
    files,
    setFiles,
    displayFiles,
    stats,
    setStats,
    setTags,
    tagPresets,
    setTagPresets,
    activePresetId,
    setActivePresetId,
    activeSmartListId,
    setActiveSmartListId,
    setUploadDefaults,
    query,
    setQuery,
    selectedIds,
    setSelectedIds,
    lastSelectedId,
    setLastSelectedId,
    setTotalFilesCount,
    previewFile,
    setPreviewFile,
    isBatchDownloading,
    setIsBatchDownloading,
    fetchTags,
    fetchOtherMetadata,
    refreshAll,
    showToast,
    setActionToast,
  });

  const hasAnyModalOpen =
    isUploadOpen ||
    isSaveSmartOpen ||
    isFolderModalOpen ||
    isMergeModalOpen ||
    isBookMetaModalOpen ||
    isAiHubOpen ||
    isViewerSettingsOpen ||
    isDuplicateModalOpen ||
    Boolean(aiSimilarTargetFile) ||
    Boolean(stackManagerTargetFile) ||
    tagCropModal.isOpen ||
    Boolean(externalEditingTag);

  const {
    selectedFilesCache,
    isAllSelected,
    handleToggleSelectFile,
    handleSelectAll,
    handleClearSelection,
    handleSetSelectedIds,
    handleToggleSelectAll,
  } = useGridSelectionAndShortcuts({
    selectedIds,
    setSelectedIds,
    lastSelectedId,
    setLastSelectedId,
    setSelectionMode,
    displayFiles,
    cleanupUnselectedDanglingFiles,
    handleToggleFavorite,
    previewFile,
    hasAnyModalOpen,
  });

  // View Navigation & Filter Handlers
  const handleResetLibraryView = useCallback(
    (overrides?: Partial<SearchQueryState>) => {
      setActivePage('gallery');
      setActiveSmartListId(null);
      setSelectedIds(new Set());
      setLastSelectedId(null);
      setIsSearchModeExplicit(false);
      setAiSearchRawMatches(null);
      setAiSearchMeta(null);
      setIsBookshelfMode(overrides?.mediaType === 'pdf');
      setQuery({
        ...DEFAULT_QUERY,
        ...overrides,
      });
      setIsMobileSidebarOpen(false);
    },
    [setAiSearchRawMatches, setAiSearchMeta]
  );

  const handleToggleFavoriteOnly = useCallback(() => {
    setActivePage('gallery');
    setActiveSmartListId(null);
    setSelectedIds(new Set());
    setLastSelectedId(null);
    setQuery((prev) => ({
      ...prev,
      favoriteOnly: !prev.favoriteOnly,
    }));
    setIsMobileSidebarOpen(false);
  }, []);

  const handleSelectSmartList = useCallback((list: SmartListItem) => {
    setActivePage('gallery');
    setActiveSmartListId(list.id);
    setSelectedIds(new Set());
    setLastSelectedId(null);
    setIsSearchModeExplicit(false);
    setIsBookshelfMode(list.query?.mediaType === 'pdf');
    setQuery({
      ...DEFAULT_QUERY,
      ...list.query,
      isDeleted: false,
    });
    if (list.query?.sortBy === 'random') {
      setShuffleSeed((prev) => prev + 1);
    }
    setIsMobileSidebarOpen(false);
  }, []);

  const handleToggleIncludeTag = useCallback(
    (tagId: number, append = true) => {
      setActivePage('gallery');
      setActiveSmartListId(null);
      if (!append) {
        setIsSearchModeExplicit(false);
        setIsAiTextSearchMode(false);
        setAiSearchRawMatches(null);
        setAiSearchMeta(null);
      } else {
        setIsSearchModeExplicit(true);
      }
      setQuery((prev) => {
        const exists = prev.includeTagIds.includes(tagId);
        const nextInclude = exists
          ? prev.includeTagIds.filter((id) => id !== tagId)
          : append
          ? [...prev.includeTagIds, tagId]
          : [tagId];
        return {
          ...prev,
          isDeleted: false,
          untaggedOnly: false,
          includeTagIds: nextInclude,
          excludeTagIds: prev.excludeTagIds.filter((id) => id !== tagId),
          recursive: !append || nextInclude.length === 0 ? true : prev.recursive,
        };
      });
    },
    [setIsAiTextSearchMode, setAiSearchRawMatches, setAiSearchMeta]
  );

  const handleSelectParentUnclassified = useCallback(
    (tagId: number) => {
      setActivePage('gallery');
      setActiveSmartListId(null);
      setIsSearchModeExplicit(false);
      setIsAiTextSearchMode(false);
      setAiSearchRawMatches(null);
      setAiSearchMeta(null);
      setIsMobileSidebarOpen(false);
      setQuery((prev) => {
        const isAlreadyActive =
          prev.recursive === false &&
          prev.includeTagIds.length === 1 &&
          prev.includeTagIds[0] === tagId &&
          prev.excludeTagIds.length === 0 &&
          !prev.untaggedOnly &&
          !prev.isDeleted;
        if (isAlreadyActive) {
          return {
            ...prev,
            recursive: true,
          };
        }
        return {
          ...prev,
          isDeleted: false,
          untaggedOnly: false,
          includeTagIds: [tagId],
          excludeTagIds: [],
          recursive: false,
        };
      });
    },
    [setIsAiTextSearchMode, setAiSearchRawMatches, setAiSearchMeta]
  );

  const handleAiSearchWithTag = useCallback(
    (tag: TagItem) => {
      const nextQuery = `#${tag.name}`;
      setActivePage('gallery');
      setActiveSmartListId(null);
      setIsAiTextSearchMode(true);
      setAiSearchInput(nextQuery);
      void runAiNaturalLanguageSearch(nextQuery);
    },
    [setIsAiTextSearchMode, setAiSearchInput, runAiNaturalLanguageSearch]
  );

  const handleToggleExcludeTag = useCallback((tagId: number) => {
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
  }, []);

  const handleJumpToTag = useCallback(
    (tagId: number, append = false) => {
      setPreviewFile(null);
      handleToggleIncludeTag(tagId, append);
    },
    [handleToggleIncludeTag]
  );

  const handleOpenPreview = useCallback((file: MediaFileItem) => {
    setPreviewFile(file);
  }, []);

  const handleOpenTagEditModal = useCallback((tag: TagItem) => {
    setExternalEditingTag(tag);
  }, []);

  const handleOpenBookMetaModal = useCallback(() => {
    setIsBookMetaModalOpen(true);
  }, []);

  const handleOpenTagCropModal = useCallback((tag: TagItem, imageUrl: string, fileId?: number) => {
    setTagCropModal({
      isOpen: true,
      tag,
      imageUrl,
      fileId,
    });
  }, []);

  const handleOpenMergeModal = useCallback(
    (sourceTagIds?: number[], targetTagId?: number | null) => {
      setMergeInitialSourceIds(sourceTagIds || []);
      setMergeInitialTargetId(targetTagId ?? null);
      setIsMergeModalOpen(true);
    },
    []
  );

  const handleClickBookshelfHeader = useCallback((sec: BookshelfSection) => {
    if (!sec.filterValue) return;
    setQuery((prev) => {
      if (sec.axis === 'series') {
        return {
          ...prev,
          seriesName: prev.seriesName === sec.filterValue ? null : sec.filterValue,
        };
      }
      if (sec.axis === 'author') {
        return {
          ...prev,
          author: prev.author === sec.filterValue ? null : sec.filterValue,
        };
      }
      return {
        ...prev,
        sourceWork: prev.sourceWork === sec.filterValue ? null : sec.filterValue,
      };
    });
  }, []);

  const handleRestoreAllTrash = useCallback(async () => {
    await fetch('/api/media/batch-trash', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileIds: files.map((f) => f.id),
        restore: true,
      }),
    });
    await refreshAll();
  }, [files, refreshAll]);

  const handleEmptyTrashAll = useCallback(() => handleEmptyTrash(false), [handleEmptyTrash]);
  const handleExpandAllTagIds = useCallback(
    () => tagManager.expandAll(tags.map((t) => t.id)),
    [tagManager, tags]
  );
  const handleOpenMobileSidebar = useCallback(() => setIsMobileSidebarOpen(true), []);
  const handleExpandDesktopSidebar = useCallback(() => setIsSidebarCollapsedDesktop(false), []);
  const handleOpenDuplicateModal = useCallback(() => setIsDuplicateModalOpen(true), []);
  const handleOpenFolderModal = useCallback(() => setIsFolderModalOpen(true), []);
  const handleOpenSaveSmartModal = useCallback(() => setIsSaveSmartOpen(true), []);
  const handleToggleAiTextSearchMode = useCallback(() => {
    const next = !isAiTextSearchMode;
    setIsAiTextSearchMode(next);
    if (!next) {
      clearAiNaturalLanguageSearch();
    }
  }, [isAiTextSearchMode, setIsAiTextSearchMode, clearAiNaturalLanguageSearch]);
  const handleRunAiSearchFromHeader = useCallback(
    (q: string) => void runAiNaturalLanguageSearch(q),
    [runAiNaturalLanguageSearch]
  );
  const handleClearAiSearchFromHeader = useCallback(() => {
    setAiSearchInput('');
    clearAiNaturalLanguageSearch();
  }, [setAiSearchInput, clearAiNaturalLanguageSearch]);
  const handleResetViewNoArgs = useCallback(
    () => handleResetLibraryView(),
    [handleResetLibraryView]
  );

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

  return (
    <div className="h-full w-full max-w-full overflow-hidden flex bg-bg-canvas text-text-primary relative">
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
        onSelectParentUnclassified={handleSelectParentUnclassified}
        onAiSearchWithTag={handleAiSearchWithTag}
        isAiSearchActive={Boolean(aiSearchMeta)}
        onCreateTag={handleCreateTag}
        onUpdateTag={handleUpdateTag}
        onOpenTagCropModal={handleOpenTagCropModal}
        onDeleteTag={handleDeleteTag}
        onDeleteTagOptimistic={tagManager.deleteTagOptimistic}
        onOpenFolderModal={handleOpenFolderModal}
        onOpenDuplicateModal={handleOpenDuplicateModal}
        onOpenAiSettings={() => setIsAiHubOpen(true)}
        aiBatchStatus={aiBatchStatus}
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
        onExpandAllTags={handleExpandAllTagIds}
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

      <main
        onDragOver={handleMainDragOver}
        onDragLeave={handleMainDragLeave}
        onDrop={handleMainDrop}
        className="flex-1 flex flex-col w-full min-w-0 h-full overflow-hidden relative"
      >
        <GalleryTopHeader
          isCompactViewport={isCompactViewport}
          isSidebarCollapsedDesktop={isSidebarCollapsedDesktop}
          onOpenMobileSidebar={handleOpenMobileSidebar}
          onExpandDesktopSidebar={handleExpandDesktopSidebar}
          navHistoryMeta={navHistoryMeta}
          activePage={activePage}
          hasPreviewOpen={previewFile !== null}
          isFolderModalOpen={isFolderModalOpen}
          onNavigateBack={handleNavigateBack}
          onNavigateForward={handleNavigateForward}
          isAiTextSearchMode={isAiTextSearchMode}
          onToggleAiTextSearchMode={handleToggleAiTextSearchMode}
          aiSearchInputId={aiSearchInputId}
          normalSearchInputId={normalSearchInputId}
          aiSearchInput={aiSearchInput}
          onChangeAiSearchInput={setAiSearchInput}
          onRunAiNaturalLanguageSearch={handleRunAiSearchFromHeader}
          onClearAiSearchInput={handleClearAiSearchFromHeader}
          isAiTextSearching={isAiTextSearching}
          tags={tags}
          lastAiCompositionEndAtRef={lastAiCompositionEndAtRef}
          query={query}
          setQuery={setQuery}
          setActivePage={setActivePage}
          onOpenDuplicateModal={handleOpenDuplicateModal}
          gridMode={gridMode}
          onGridModeChange={handleGridModeChange}
          columns={columns}
          onColumnsChange={handleColumnsChange}
          onReshuffle={handleReshuffle}
          isBookshelfMode={isBookshelfMode}
          setIsBookshelfMode={setIsBookshelfMode}
          onOpenUploadModal={handleOpenUploadModalBtn}
          onOpenFolderModal={handleOpenFolderModal}
          onOpenAiHub={() => setIsAiHubOpen(true)}
          onOpenViewerSettings={openViewerSettings}
          authEnabled={authEnabled}
          onLogout={handleLogout}
        />

        <GalleryFilterSubBar
          activePage={activePage}
          setActivePage={setActivePage}
          query={query}
          setQuery={setQuery}
          isSearchMode={isSearchMode}
          setIsSearchModeExplicit={setIsSearchModeExplicit}
          isGlobalTagPickerOpen={isGlobalTagPickerOpen}
          setIsGlobalTagPickerOpen={setIsGlobalTagPickerOpen}
          globalTagPickerSearch={globalTagPickerSearch}
          setGlobalTagPickerSearch={setGlobalTagPickerSearch}
          filteredTagsForPicker={filteredTagsForPicker}
          relatedTagCounts={relatedTagCounts}
          tags={tags}
          tagMap={tagMap}
          activeAddTagMenuId={activeAddTagMenuId}
          setActiveAddTagMenuId={setActiveAddTagMenuId}
          onToggleIncludeTag={handleToggleIncludeTag}
          onToggleExcludeTag={handleToggleExcludeTag}
          setSubBarTagContextMenu={setSubBarTagContextMenu}
          isBookshelfMode={isBookshelfMode}
          setIsBookshelfMode={setIsBookshelfMode}
          bookshelfAxis={bookshelfAxis}
          setBookshelfAxis={setBookshelfAxis}
          bookshelfGroupSort={bookshelfGroupSort}
          setBookshelfGroupSort={setBookshelfGroupSort}
          bookshelfAxisTopItems={bookshelfAxisTopItems}
          hasActiveTagFilters={hasActiveTagFilters}
          onResetLibraryView={handleResetViewNoArgs}
          onOpenSaveSmartModal={handleOpenSaveSmartModal}
          files={files}
          selectedCount={selectedIds.size}
          selectionMode={selectionMode}
          setSelectionMode={setSelectionMode}
          isAllSelected={isAllSelected}
          onClearSelection={handleClearSelection}
          onToggleSelectAll={handleToggleSelectAll}
          visibleRange={visibleRange}
          showRelatedTagsBar={showRelatedTagsBar}
          relatedTags={relatedTags}
          onRestoreAllTrash={handleRestoreAllTrash}
          onEmptyTrashAll={handleEmptyTrashAll}
        />

        {import.meta.env.DEV && activePage === 'sandbox' ? (
          <Suspense fallback={null}>
            <UiSandbox onBackToApp={() => setActivePage('gallery')} />
          </Suspense>
        ) : activePage === 'tag-manager' ? (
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
                  recursive: true,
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
              onBatchColorTagsOptimistic={tagManager.batchColorTagsOptimistic}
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
            {aiSearchRawMatches !== null && aiSearchMeta && (
              <AiSearchStatusBar
                meta={aiSearchMeta}
                hitCount={displayFiles.length}
                includeAlreadyTagged={aiSearchIncludeAlreadyTagged}
                untaggedOnly={aiSearchUntaggedOnly}
                threshold={aiSearchThreshold}
                aiBatchStatus={aiBatchStatus}
                includeTagIds={query.includeTagIds}
                excludeTagIds={query.excludeTagIds}
                includeMode={query.includeMode}
                favoriteOnly={Boolean(query.favoriteOnly)}
                tagMap={tagMap}
                onRemoveIncludeTag={(tagId) => handleToggleIncludeTag(tagId, true)}
                onRemoveExcludeTag={handleToggleExcludeTag}
                onToggleIncludeMode={() =>
                  setQuery((prev) => ({
                    ...prev,
                    includeMode: prev.includeMode === 'AND' ? 'OR' : 'AND',
                  }))
                }
                onClearSmartFilters={() =>
                  setQuery((prev) => ({
                    ...prev,
                    includeTagIds: [],
                    excludeTagIds: [],
                    favoriteOnly: false,
                    recursive: true,
                  }))
                }
                onChangeIncludeAlreadyTagged={(checked) => {
                  setAiSearchIncludeAlreadyTagged(checked);
                  void runAiNaturalLanguageSearch(
                    aiSearchMeta.query,
                    aiSearchThreshold,
                    aiSearchUntaggedOnly,
                    checked
                  );
                }}
                onChangeUntaggedOnly={(checked) => {
                  setAiSearchUntaggedOnly(checked);
                  void runAiNaturalLanguageSearch(
                    aiSearchMeta.query,
                    aiSearchThreshold,
                    checked,
                    aiSearchIncludeAlreadyTagged
                  );
                }}
                onChangeThreshold={(nextTh) => {
                  setAiSearchThreshold(nextTh);
                  void runAiNaturalLanguageSearch(
                    aiSearchMeta.query,
                    nextTh,
                    aiSearchUntaggedOnly,
                    aiSearchIncludeAlreadyTagged
                  );
                }}
                onToggleAutoAiEnabled={(enabled) => {
                  void handleToggleAutoAiEnabled(enabled);
                }}
                onStartManualGpuIndex={() => {
                  void handleStartManualGpuIndex();
                }}
                onClear={clearAiNaturalLanguageSearch}
              />
            )}

            <VirtualMediaGrid
              key={gridQueryKey}
              queryKey={gridQueryKey}
              sortBy={query.sortBy}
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
              collapseStacks={query.collapseStacks !== false}
              isLoadingFiles={isLoadingFiles}
              isLoadingMore={isLoadingMore}
              onLoadMore={handleLoadMore}
              onLoadAllForScrub={handleLoadAllForScrub}
              onVisibleRangeChange={handleVisibleRangeChange}
              bookshelfSections={bookshelfData?.sections ?? null}
              onClickBookshelfHeader={handleClickBookshelfHeader}
              activePreviewFileId={previewFile?.id ?? null}
              activePreviewStackId={previewFile?.stack_id ?? null}
            />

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
              onOpenBookMetaModal={handleOpenBookMetaModal}
              onBatchDownload={handleBatchDownload}
              isDownloading={isBatchDownloading}
              onBatchTrash={handleBatchTrash}
              onEmptyTrashSelected={() => handleEmptyTrash(true)}
            />
          </>
        )}

        <ExternalDropOverlay
          isExternalFileDragging={isExternalFileDragging}
          currentAmbiguityReasons={currentAmbiguityReasons}
          includeTagIds={query.includeTagIds}
          tagMap={tagMap}
          getTagPathString={getTagPathString}
          onStopDragging={() => setIsExternalFileDragging(false)}
          onDropForceConfirm={(dropped) => handleOpenUploadModal(dropped, undefined, true)}
        />

        <FloatingUploadWidget
          queue={uploadQueue}
          isModalOpen={isUploadOpen}
          onOpenModal={() => setIsUploadOpen(true)}
        />

        <SubBarTagContextMenuOverlay
          menu={subBarTagContextMenu}
          onClose={() => setSubBarTagContextMenu(null)}
          onToggleIncludeTag={handleToggleIncludeTag}
          onToggleExcludeTag={handleToggleExcludeTag}
          onUpdateTag={handleUpdateTag}
          onEditTag={setExternalEditingTag}
          onOpenMergeModal={handleOpenMergeModal}
        />
      </main>

      <AppModalsLayer
        previewFile={previewFile}
        setPreviewFile={setPreviewFile}
        displayFiles={displayFiles}
        files={files}
        setFiles={setFiles}
        tags={tags}
        setTags={setTags}
        tagPresets={tagPresets}
        activePresetId={activePresetId}
        folders={folders}
        uploadDefaults={uploadDefaults}
        stats={stats}
        query={query}
        totalFilesCount={totalFilesCount}
        hasMoreFiles={hasMoreFiles}
        selectedIds={selectedIds}
        selectedFilesCache={selectedFilesCache}
        bookMetaSuggestions={bookMetaSuggestions}
        setBookMetaSuggestions={setBookMetaSuggestions}
        expandedIds={tagManager.expandedIds}
        onToggleExpandTag={tagManager.toggleExpand}
        onCollapseAllTags={tagManager.collapseAll}
        onExpandAllTags={handleExpandAllTagIds}
        isBookMetaModalOpen={isBookMetaModalOpen}
        setIsBookMetaModalOpen={setIsBookMetaModalOpen}
        isUploadOpen={isUploadOpen}
        setIsUploadOpen={setIsUploadOpen}
        uploadInitialFiles={uploadInitialFiles}
        setUploadInitialFiles={setUploadInitialFiles}
        uploadInitialTagIds={uploadInitialTagIds}
        uploadAmbiguityReasons={uploadAmbiguityReasons}
        uploadQueue={uploadQueue}
        isSaveSmartOpen={isSaveSmartOpen}
        setIsSaveSmartOpen={setIsSaveSmartOpen}
        isFolderModalOpen={isFolderModalOpen}
        setIsFolderModalOpen={setIsFolderModalOpen}
        isMergeModalOpen={isMergeModalOpen}
        setIsMergeModalOpen={setIsMergeModalOpen}
        mergeInitialSourceIds={mergeInitialSourceIds}
        mergeInitialTargetId={mergeInitialTargetId}
        stackManagerTargetFile={stackManagerTargetFile}
        setStackManagerTargetFile={setStackManagerTargetFile}
        isDuplicateModalOpen={isDuplicateModalOpen}
        setIsDuplicateModalOpen={setIsDuplicateModalOpen}
        isViewerSettingsOpen={isViewerSettingsOpen}
        setIsViewerSettingsOpen={setIsViewerSettingsOpen}
        viewerSettingsInitialTab={viewerSettingsInitialTab}
        isAiHubOpen={isAiHubOpen}
        setIsAiHubOpen={setIsAiHubOpen}
        onRunTagAiSearch={(tagName, includeAlreadyTagged) => {
          const formattedQuery = `#${tagName}`;
          setAiSearchInput(formattedQuery);
          setAiSearchIncludeAlreadyTagged(includeAlreadyTagged);
          void runAiNaturalLanguageSearch(
            formattedQuery,
            undefined,
            false,
            includeAlreadyTagged
          );
        }}
        aiSimilarTargetFile={aiSimilarTargetFile}
        setAiSimilarTargetFile={setAiSimilarTargetFile}
        tagCropModal={tagCropModal}
        setTagCropModal={setTagCropModal}
        setExternalEditingTag={setExternalEditingTag}
        setActionToast={setActionToast}
        showToast={showToast}
        fetchTags={fetchTags}
        refreshAll={refreshAll}
        handleUpdateTag={handleUpdateTag}
        handleLoadMore={handleLoadMore}
        handleApplyTagPreset={handleApplyTagPreset}
        handleCloseLightbox={handleCloseLightbox}
        handleNavigateLightbox={handleNavigateLightbox}
        handleSingleFileTagToggle={handleSingleFileTagToggle}
        handleDismissMediaFromList={handleDismissMediaFromList}
        handleTrashSingle={handleTrashSingle}
        handleRotateFile={handleRotateFile}
        handleRegenerateThumbnail={handleRegenerateThumbnail}
        handleToggleFavorite={handleToggleFavorite}
        handleJumpToTag={handleJumpToTag}
        handleToggleExcludeTag={handleToggleExcludeTag}
        handleOpenTagCropModal={handleOpenTagCropModal}
        handleOpenStackManager={handleOpenStackManager}
        handleStackUpdated={handleStackUpdated}
        handleStackDissolved={handleStackDissolved}
        handleStackItemRemoved={handleStackItemRemoved}
        handleCreateTag={handleCreateTag}
        handleSaveSmartList={handleSaveSmartList}
        handleAddFolder={handleAddFolder}
        handleRemoveFolder={handleRemoveFolder}
        handleSaveUploadDefaults={handleSaveUploadDefaults}
        handleTriggerScan={handleTriggerScan}
        handleAiStatusSync={handleAiStatusSync}
      />

      {actionToast && (
        <ActionToast
          message={actionToast.message}
          undo={actionToast.undo}
          onClose={() => setActionToast(null)}
          duration={3000}
        />
      )}
    </div>
  );
};
