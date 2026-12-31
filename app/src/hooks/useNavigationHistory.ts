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

export const MAX_NAV_HISTORY_LENGTH = 60;

export interface NavHistoryState {
  stack: NavStateSnapshot[];
  index: number;
}

export type NavSnapshotTransition = 'noop' | 'replace' | 'push';

export function clampNavHistoryIndex(index: number, length: number): number {
  if (length <= 0 || !Number.isFinite(index)) return 0;
  return Math.min(length - 1, Math.max(0, Math.trunc(index)));
}

export function classifyNavSnapshotTransition(
  currentSnap: NavStateSnapshot,
  nextSnap: NavStateSnapshot
): NavSnapshotTransition {
  const samePage = currentSnap.activePage === nextSnap.activePage;
  const sameSmartList = currentSnap.activeSmartListId === nextSnap.activeSmartListId;
  const sameModal = currentSnap.isFolderModalOpen === nextSnap.isFolderModalOpen;
  const samePreview = currentSnap.previewFileId === nextSnap.previewFileId;
  const sameQueryCore = isSameQueryExceptSearch(currentSnap.query, nextSnap.query);
  const sameSearch = currentSnap.query.searchText === nextSnap.query.searchText;

  if (samePage && sameSmartList && sameModal && samePreview && sameQueryCore && sameSearch) {
    return 'noop';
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
    return 'replace';
  }

  return 'push';
}

export function pushNavHistorySnapshot(
  state: NavHistoryState,
  nextSnap: NavStateSnapshot,
  maxLength: number = MAX_NAV_HISTORY_LENGTH
): { state: NavHistoryState; action: NavSnapshotTransition } {
  const safeMax = Number.isFinite(maxLength) && maxLength >= 1 ? Math.floor(maxLength) : MAX_NAV_HISTORY_LENGTH;

  if (state.stack.length === 0) {
    return {
      state: { stack: [nextSnap], index: 0 },
      action: 'push',
    };
  }

  const clampedIdx = clampNavHistoryIndex(state.index, state.stack.length);
  const currentSnap = state.stack[clampedIdx];
  const action = classifyNavSnapshotTransition(currentSnap, nextSnap);

  if (action === 'noop') {
    return {
      state: clampedIdx === state.index ? state : { stack: state.stack, index: clampedIdx },
      action: 'noop',
    };
  }

  if (action === 'replace') {
    const nextStack = state.stack.slice();
    nextStack[clampedIdx] = nextSnap;
    return {
      state: { stack: nextStack, index: clampedIdx },
      action: 'replace',
    };
  }

  const truncated = state.stack.slice(0, clampedIdx + 1);
  truncated.push(nextSnap);
  const bounded = truncated.length > safeMax ? truncated.slice(truncated.length - safeMax) : truncated;
  return {
    state: { stack: bounded, index: bounded.length - 1 },
    action: 'push',
  };
}

export function stepNavHistoryBack(state: NavHistoryState): {
  state: NavHistoryState;
  snapshot: NavStateSnapshot | null;
  moved: boolean;
} {
  if (state.stack.length === 0) {
    return { state: { stack: [], index: 0 }, snapshot: null, moved: false };
  }
  const clampedIdx = clampNavHistoryIndex(state.index, state.stack.length);
  if (clampedIdx <= 0) {
    return {
      state: clampedIdx === state.index ? state : { stack: state.stack, index: clampedIdx },
      snapshot: null,
      moved: false,
    };
  }
  const nextIdx = clampedIdx - 1;
  return {
    state: { stack: state.stack, index: nextIdx },
    snapshot: state.stack[nextIdx],
    moved: true,
  };
}

export function stepNavHistoryForward(state: NavHistoryState): {
  state: NavHistoryState;
  snapshot: NavStateSnapshot | null;
  moved: boolean;
} {
  if (state.stack.length === 0) {
    return { state: { stack: [], index: 0 }, snapshot: null, moved: false };
  }
  const clampedIdx = clampNavHistoryIndex(state.index, state.stack.length);
  if (clampedIdx >= state.stack.length - 1) {
    return {
      state: clampedIdx === state.index ? state : { stack: state.stack, index: clampedIdx },
      snapshot: null,
      moved: false,
    };
  }
  const nextIdx = clampedIdx + 1;
  return {
    state: { stack: state.stack, index: nextIdx },
    snapshot: state.stack[nextIdx],
    moved: true,
  };
}

export function resolvePopStateTargetIndex(state: unknown, stackLength: number): number | null {
  if (stackLength <= 0 || !state || typeof state !== 'object') return null;
  const idx = (state as { idx?: unknown }).idx;
  if (typeof idx === 'number' && Number.isInteger(idx) && idx >= 0 && idx < stackLength) {
    return idx;
  }
  return null;
}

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
    const backStep = stepNavHistoryBack({
      stack: historyStackRef.current,
      index: historyIdxRef.current,
    });
    if (backStep.moved && backStep.snapshot) {
      historyIdxRef.current = backStep.state.index;
      setNavHistoryMeta({ index: backStep.state.index, length: historyStackRef.current.length });
      applyNavSnapshot(backStep.snapshot);
      try {
        const nextUrl = buildCurrentUrl(backStep.snapshot.activePage, backStep.snapshot.query);
        window.history.replaceState({ allusionNav: true, idx: backStep.state.index }, '', nextUrl);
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

    const forwardStep = stepNavHistoryForward({
      stack: historyStackRef.current,
      index: historyIdxRef.current,
    });
    if (forwardStep.moved && forwardStep.snapshot) {
      historyIdxRef.current = forwardStep.state.index;
      setNavHistoryMeta({ index: forwardStep.state.index, length: historyStackRef.current.length });
      applyNavSnapshot(forwardStep.snapshot);
      try {
        const nextUrl = buildCurrentUrl(forwardStep.snapshot.activePage, forwardStep.snapshot.query);
        window.history.replaceState({ allusionNav: true, idx: forwardStep.state.index }, '', nextUrl);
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
      const targetIdx = resolvePopStateTargetIndex(state, historyStackRef.current.length);
      if (targetIdx !== null) {
        historyIdxRef.current = targetIdx;
        setNavHistoryMeta({ index: targetIdx, length: historyStackRef.current.length });
        applyNavSnapshot(historyStackRef.current[targetIdx]);
        return;
      }
      if (state && typeof state === 'object' && typeof (state as { idx?: unknown }).idx === 'number' && (state as { idx: number }).idx >= 0) {
        return;
      }

      const backStep = stepNavHistoryBack({
        stack: historyStackRef.current,
        index: historyIdxRef.current,
      });
      if (backStep.moved && backStep.snapshot) {
        historyIdxRef.current = backStep.state.index;
        setNavHistoryMeta({ index: backStep.state.index, length: historyStackRef.current.length });
        applyNavSnapshot(backStep.snapshot);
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

    const nextSnap: NavStateSnapshot = {
      activePage,
      query,
      activeSmartListId,
      previewFileId: previewFile ? previewFile.id : null,
      isFolderModalOpen,
    };

    if (historyStackRef.current.length === 0) return;

    const transition = pushNavHistorySnapshot(
      { stack: historyStackRef.current, index: historyIdxRef.current },
      nextSnap,
      MAX_NAV_HISTORY_LENGTH
    );

    if (transition.action === 'noop') {
      historyIdxRef.current = transition.state.index;
      return;
    }

    historyStackRef.current = transition.state.stack;
    historyIdxRef.current = transition.state.index;

    if (transition.action === 'replace') {
      try {
        const nextUrl = buildCurrentUrl(nextSnap.activePage, nextSnap.query);
        window.history.replaceState({ allusionNav: true, idx: transition.state.index }, '', nextUrl);
      } catch {
        // ignore
      }
      return;
    }

    setNavHistoryMeta({
      index: transition.state.index,
      length: transition.state.stack.length,
    });

    try {
      const nextUrl = buildCurrentUrl(nextSnap.activePage, nextSnap.query);
      window.history.pushState({ allusionNav: true, idx: transition.state.index }, '', nextUrl);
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
