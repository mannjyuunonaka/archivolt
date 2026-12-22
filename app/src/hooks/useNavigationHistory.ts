import { useState, useEffect, useCallback, useRef } from 'react';
import type React from 'react';
import type { MediaFileItem, SearchQueryState } from '../types.ts';
import {
  isSameQueryExceptSearch,
  parseUrlState,
  getInitialQuery,
  buildCurrentUrl,
  type NavStateSnapshot,
} from '../utils/appQueryState.ts';

export type AppActivePage = 'gallery' | 'tag-manager' | 'smart-list-manager' | 'sandbox';

interface UseNavigationHistoryOptions {
  authChecked: boolean;
  authEnabled: boolean;
  authenticated: boolean;
  activePage: AppActivePage;
  setActivePage: React.Dispatch<React.SetStateAction<AppActivePage>>;
  query: SearchQueryState;
  setQuery: React.Dispatch<React.SetStateAction<SearchQueryState>>;
  setIsBookshelfMode: React.Dispatch<React.SetStateAction<boolean>>;
  activeSmartListId: number | null;
  setActiveSmartListId: React.Dispatch<React.SetStateAction<number | null>>;
  previewFile: MediaFileItem | null;
  setPreviewFile: React.Dispatch<React.SetStateAction<MediaFileItem | null>>;
  setPendingPreviewFileId: React.Dispatch<React.SetStateAction<number | null>>;
  isFolderModalOpen: boolean;
  setIsFolderModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isUploadOpen: boolean;
  setIsUploadOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isSaveSmartOpen: boolean;
  setIsSaveSmartOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setIsMobileSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

export function useNavigationHistory({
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
}: UseNavigationHistoryOptions) {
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

  const applyNavSnapshot = useCallback(
    (snap: NavStateSnapshot) => {
      isApplyingHistoryRef.current = true;
      setActivePage(snap.activePage);
      setQuery(snap.query);
      setIsBookshelfMode(snap.query.mediaType === 'pdf');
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
    [
      setActivePage,
      setQuery,
      setIsBookshelfMode,
      setActiveSmartListId,
      setIsFolderModalOpen,
      setIsMobileSidebarOpen,
      setPreviewFile,
      setPendingPreviewFileId,
    ]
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
    setIsUploadOpen,
    isSaveSmartOpen,
    setIsSaveSmartOpen,
    previewFile,
    setPreviewFile,
    isFolderModalOpen,
    setIsFolderModalOpen,
    activePage,
    setActivePage,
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

      if (historyIdxRef.current > 0) {
        const nextIdx = historyIdxRef.current - 1;
        historyIdxRef.current = nextIdx;
        setNavHistoryMeta({ index: nextIdx, length: historyStackRef.current.length });
        applyNavSnapshot(historyStackRef.current[nextIdx]);
      } else {
        const parsed = parseUrlState();
        isApplyingHistoryRef.current = true;
        setPreviewFile(null);
        setIsFolderModalOpen(false);
        setActivePage(parsed.initialView);
        setIsBookshelfMode(parsed.initialMediaType === 'pdf');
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
        e.preventDefault();
        e.stopPropagation();
        handleNavigateBack();
      } else if (e.button === 4) {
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
  }, [
    activePage,
    query,
    applyNavSnapshot,
    handleNavigateBack,
    handleNavigateForward,
    setActivePage,
    setIsBookshelfMode,
    setIsFolderModalOpen,
    setPreviewFile,
    setQuery,
  ]);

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

    const truncated = historyStackRef.current.slice(0, historyIdxRef.current + 1);
    truncated.push(nextSnap);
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

  return {
    navHistoryMeta,
    handleNavigateBack,
    handleNavigateForward,
  };
}
