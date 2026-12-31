import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type {
  MediaFileItem,
  TagItem,
  TagTreeNode,
  TagUpdatePayload,
  FileTagBadge,
  TagPresetItem,
  BookMetaSuggestions,
} from '../types.ts';
import {
  buildTagTree,
  getTagSortCount,
  syncFrozenTagSortCounts,
  hasPendingCountSortDifference,
} from '../utils/tagTree.ts';
import type { PdfSavedPayload } from './PdfLightboxStage.tsx';
import { useTagTreeExpandedState } from '../hooks/useTagTreeExpandedState.ts';
import { flushStackReorder } from '../utils/stackCache.ts';
import {
  releaseVideoElement,
  isRecentTagToggleAutoAdvance,
} from '../utils/lightboxMedia.ts';
import { useLightboxVideoPlayback } from '../hooks/useLightboxVideoPlayback.ts';
import { useLightboxStack } from '../hooks/useLightboxStack.ts';
import {
  useLightboxGestures,
  resolveLightboxGalleryIndex,
} from '../hooks/useLightboxGestures.ts';
import { LightboxTagContextMenu } from './LightboxTagContextMenu.tsx';
import { LightboxTopBar } from './lightbox/LightboxTopBar.tsx';
import { LightboxStackSidebar } from './lightbox/LightboxStackSidebar.tsx';
import { LightboxVideoPlayer } from './lightbox/LightboxVideoPlayer.tsx';
import {
  LightboxImageStage,
  LightboxFavoriteFab,
} from './lightbox/LightboxImageStage.tsx';
import {
  LightboxMobileBottomSheet,
  LightboxDesktopInspector,
} from './lightbox/LightboxInspectorPanel.tsx';
import { lazyWithRetry } from '../utils/lazyWithRetry.ts';
import { useViewerPreferences, matchesShortcutKey } from '../hooks/useViewerPreferences.ts';
import { useI18n } from '../i18n/index.ts';

const PdfLightboxStage = lazyWithRetry(() =>
  import('./PdfLightboxStage.tsx').then((m) => ({ default: m.PdfLightboxStage }))
);
const ViewerSettingsModal = lazyWithRetry(() =>
  import('./modals/ViewerSettingsModal.tsx').then((m) => ({ default: m.ViewerSettingsModal }))
);

interface MediaLightboxProps {
  file: MediaFileItem | null;
  files: MediaFileItem[];
  tags: TagItem[];
  tagPresets?: TagPresetItem[];
  activePresetId?: number | null;
  onApplyTagPreset?: (presetId: number) => Promise<void>;
  activeFilterTagIds?: number[];
  onClose: () => void;
  onNavigate: (nextFile: MediaFileItem) => void;
  onToggleFileTag: (
    fileId: number,
    tagId: number,
    hasTag: boolean,
    options?: { expandStacks?: boolean }
  ) => Promise<unknown>;
  onDismissMedia?: (mediaId: number) => void;
  onShowToast?: (message: string) => void;
  onTrashSingle: (fileId: number) => Promise<void>;
  onRotateFile?: (fileId: number, nextRotation: number) => Promise<void> | void;
  onThumbnailUpdated?: (fileId: number, timestamp?: number) => void;
  onToggleFavorite?: (fileId: number, isFavorite?: boolean) => void | Promise<void>;
  onJumpToTag?: (tagId: number, append?: boolean) => void;
  onToggleExcludeTag?: (tagId: number) => void;
  onOpenTagEditModal?: (tag: TagItem) => void;
  onOpenTagCropModal?: (tag: TagItem, imageUrl: string, fileId?: number) => void;
  onUpdateTag?: (id: number, payload: TagUpdatePayload) => Promise<void>;
  onRefreshTags?: () => Promise<void> | void;
  onOpenStackManager?: (file: MediaFileItem) => void;
  onStackUpdated?: (stackId: number, updatedFiles: MediaFileItem[]) => void;
  onStackDissolved?: (stackId: number) => void;
  onStackItemRemoved?: (
    stackId: number,
    removedFileId: number,
    remainingFiles: MediaFileItem[]
  ) => void;
  totalCount?: number;
  hasMore?: boolean;
  onLoadMore?: () => void;
  expandedIds?: Set<number>;
  onToggleExpandTag?: (tagId: number) => void;
  onCollapseAllTags?: () => void;
  onExpandAllTags?: () => void;
  onCreateTag?: (
    name: string,
    parentId: number | null,
    color: string,
    isPinned: boolean,
    isCategory?: boolean
  ) => Promise<void>;
  onPdfPagesUpdated?: (payload: PdfSavedPayload) => void;
  bookMetaSuggestions?: BookMetaSuggestions;
  onBookMetaUpdated?: (updatedFile: MediaFileItem) => void;
  onOpenAiSimilar?: (file: MediaFileItem) => void;
}

export const MediaLightbox: React.FC<MediaLightboxProps> = ({
  file,
  files,
  tags,
  tagPresets = [],
  activePresetId = null,
  onApplyTagPreset,
  onClose,
  onNavigate,
  onToggleFileTag,
  onDismissMedia,
  onShowToast,
  onTrashSingle,
  onRotateFile,
  onThumbnailUpdated,
  onToggleFavorite,
  onJumpToTag,
  onToggleExcludeTag,
  onOpenTagEditModal,
  onOpenTagCropModal,
  onUpdateTag,
  onRefreshTags,
  onOpenStackManager,
  onStackUpdated,
  onStackDissolved,
  onStackItemRemoved,
  totalCount,
  hasMore,
  onLoadMore,
  expandedIds: propsExpandedIds,
  onToggleExpandTag,
  onCollapseAllTags,
  onExpandAllTags,
  onCreateTag,
  onPdfPagesUpdated,
  bookMetaSuggestions,
  onBookMetaUpdated,
  onOpenAiSimilar,
}) => {
  const { t, locale } = useI18n();
  const { prefs } = useViewerPreferences();
  const [isViewerSettingsOpen, setIsViewerSettingsOpen] = useState(false);
  const [showInspector, setShowInspector] = useState(true);
  const [isDesktopViewport, setIsDesktopViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(min-width: 1024px)');
    const handleChange = (e: MediaQueryListEvent) => setIsDesktopViewport(e.matches);
    setIsDesktopViewport(mql.matches);
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handleChange);
      return () => mql.removeEventListener('change', handleChange);
    }
    mql.addListener(handleChange);
    return () => mql.removeListener(handleChange);
  }, []);
  const [pdfPageInfo, setPdfPageInfo] = useState<{ current: number; total: number } | null>(null);
  const tagTreeSearchInputRef = useRef<HTMLInputElement | null>(null);
  const fallbackExpanded = useTagTreeExpandedState();
  const effectiveExpandedIds = propsExpandedIds ?? fallbackExpanded.expandedIds;
  const handleToggleExpandTag = onToggleExpandTag ?? fallbackExpanded.toggleExpand;
  const handleCollapseAllTags = onCollapseAllTags ?? fallbackExpanded.collapseAll;
  const handleExpandAllTags =
    onExpandAllTags ?? (() => fallbackExpanded.expandAll(tags.map((t) => t.id)));
  const [isBottomSheetOpen, setIsBottomSheetOpen] = useState(false);
  const [showTagPicker, setShowTagPicker] = useState(false);
  const [optimisticRotation, setOptimisticRotation] = useState<{
    fileId: number;
    rotation: number;
  } | null>(null);
  const localRotation =
    file && optimisticRotation?.fileId === file.id
      ? optimisticRotation.rotation
      : file?.rotation || 0;
  const [isRotating, setIsRotating] = useState(false);
  const lastTagToggleAtRef = useRef<number>(0);
  const frozenSortCountsRef = useRef<Map<number, number>>(new Map());
  const [sortSnapshotVersion, setSortSnapshotVersion] = useState(0);

  const frozenTagSortCounts = useMemo<ReadonlyMap<number, number>>(() => {
    void sortSnapshotVersion;
    const synced = syncFrozenTagSortCounts(frozenSortCountsRef.current, tags || []);
    frozenSortCountsRef.current = synced;
    return synced;
  }, [tags, sortSnapshotVersion]);

  const handleRefreshTagSortOrder = useCallback(() => {
    const next = new Map<number, number>();
    for (const tag of tags || []) {
      next.set(tag.id, getTagSortCount(tag));
    }
    frozenSortCountsRef.current = next;
    setSortSnapshotVersion((v) => v + 1);
  }, [tags]);

  const hasPendingTagSortOrderChange = useMemo(
    () => hasPendingCountSortDifference(tags || [], frozenTagSortCounts),
    [tags, frozenTagSortCounts]
  );

  useEffect(() => {
    if (isRecentTagToggleAutoAdvance(lastTagToggleAtRef.current, Date.now())) {
      return;
    }
    setIsBottomSheetOpen(false);
  }, [file?.id]);

  interface TagContextMenuState {
    mouseX: number;
    mouseY: number;
    tag: { id: number; name: string; color: string; parent_id?: number | null };
  }
  const [tagContextMenu, setTagContextMenu] = useState<TagContextMenuState | null>(null);
  const tagLongPressTimerRef = useRef<number | null>(null);

  const handleOpenTagContextMenu = useCallback(
    (
      e: React.MouseEvent | { clientX: number; clientY: number },
      tag: { id: number; name: string; color: string; parent_id?: number | null }
    ) => {
      setTagContextMenu({
        mouseX: e.clientX,
        mouseY: e.clientY,
        tag,
      });
    },
    []
  );

  const handleTouchStartTagBadge = useCallback(
    (
      e: React.TouchEvent,
      tag: { id: number; name: string; color: string; parent_id?: number | null }
    ) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      const clientX = touch.clientX;
      const clientY = touch.clientY;
      if (tagLongPressTimerRef.current) window.clearTimeout(tagLongPressTimerRef.current);
      tagLongPressTimerRef.current = window.setTimeout(() => {
        handleOpenTagContextMenu({ clientX, clientY }, tag);
      }, prefs.longPressMs);
    },
    [handleOpenTagContextMenu, prefs.longPressMs]
  );

  const handleTouchEndTagBadge = useCallback(() => {
    if (tagLongPressTimerRef.current) {
      window.clearTimeout(tagLongPressTimerRef.current);
      tagLongPressTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!tagContextMenu) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-lightbox-tag-context="true"]')) return;
      setTagContextMenu(null);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setTagContextMenu(null);
    };
    window.addEventListener('click', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('click', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [tagContextMenu]);

  const tagTree = useMemo(
    () => buildTagTree(tags || [], { sortCountOverrides: frozenTagSortCounts, locale }),
    [tags, frozenTagSortCounts, locale]
  );

  const tagWeightMap = useMemo(() => {
    const map = new Map<number, number>();
    const assignWeight = (tagList: TagTreeNode[], depth: number = 0) => {
      tagList.forEach((tag, idx) => {
        const pinBonus = tag.is_pinned ? -1000000 : 0;
        const weight = pinBonus + depth * 10000 + (tag.sort_order ?? idx * 10);
        map.set(tag.id, weight);
        if (tag.children && tag.children.length > 0) {
          assignWeight(tag.children, depth + 1);
        }
      });
    };
    assignWeight(tagTree);
    return map;
  }, [tagTree]);

  const sortedFileTags = useMemo<FileTagBadge[]>(() => {
    if (!file?.tags) return [];
    return [...file.tags].sort((a, b) => {
      const wA = tagWeightMap.get(a.id) ?? 999999;
      const wB = tagWeightMap.get(b.id) ?? 999999;
      return wA - wB;
    });
  }, [file?.tags, tagWeightMap]);

  const attachedTagIds = useMemo(
    () => new Set((file?.tags ?? []).map((t) => t.id)),
    [file?.tags]
  );
  const pinnedTags = useMemo(
    () => tags.filter((t) => t.is_pinned === 1 && !t.is_category),
    [tags]
  );

  useEffect(() => {
    setOptimisticRotation((prev) => {
      if (!prev || !file || prev.fileId !== file.id || prev.rotation === (file.rotation || 0)) {
        return null;
      }
      return prev;
    });
  }, [file?.id, file?.rotation]);

  const autoAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDismissTargetIdRef = useRef<number | null>(null);
  const preloadCacheRef = useRef<Map<number, HTMLImageElement>>(new Map());

  const clearPreloadCache = useCallback(() => {
    if (preloadCacheRef.current.size === 0) return;
    for (const img of preloadCacheRef.current.values()) {
      img.src = '';
    }
    preloadCacheRef.current.clear();
  }, []);

  const {
    videoRef,
    seekBarRef,
    seekFillRef,
    seekTimeLabelRef,
    setIsPlaying,
    playFeedback,
    seekFeedback,
    isMuted,
    playbackRate,
    currentTime,
    duration,
    isScrubbing,
    setIsScrubbing,
    transcodeFallbackFileId,
    setTranscodeFallbackFileId,
    animatedWebpImageFallbackId,
    setAnimatedWebpImageFallbackId,
    isAnimatedWebpFile,
    isAnimatedWebpVideo,
    isVideoPlayback,
    isVideoLoading,
    handleVideoLoadingEvent,
    handleTogglePlay,
    handleTimeUpdate,
    handleLoadedMetadata,
    seekToClientX,
    skipBySeconds,
    cyclePlaybackRate,
    toggleMute,
    syncVideoMuteElement,
  } = useLightboxVideoPlayback({ file });

  useEffect(() => {
    return () => {
      if (autoAdvanceTimerRef.current) {
        clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
      if (tagLongPressTimerRef.current !== null) {
        window.clearTimeout(tagLongPressTimerRef.current);
        tagLongPressTimerRef.current = null;
      }
      clearPreloadCache();
    };
  }, [clearPreloadCache]);

  useEffect(() => {
    if (!file) {
      clearPreloadCache();
    }
  }, [file, clearPreloadCache]);

  const handleNavigateWithClear = useCallback(
    (targetFile: MediaFileItem) => {
      if (autoAdvanceTimerRef.current) {
        clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
      if (pendingDismissTargetIdRef.current !== null) {
        onDismissMedia?.(pendingDismissTargetIdRef.current);
        pendingDismissTargetIdRef.current = null;
      }
      onNavigate(targetFile);
    },
    [onNavigate, onDismissMedia]
  );

  const handleCloseWithClear = useCallback(() => {
    releaseVideoElement(videoRef.current);
    clearPreloadCache();
    if (file?.stack_id) {
      void flushStackReorder(file.stack_id);
    }
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    if (pendingDismissTargetIdRef.current !== null) {
      onDismissMedia?.(pendingDismissTargetIdRef.current);
      pendingDismissTargetIdRef.current = null;
    }
    onClose();
  }, [file?.stack_id, onClose, onDismissMedia, clearPreloadCache, videoRef]);

  const lastValidIndexRef = useRef<number>(0);
  const wasInFilesRef = useRef<boolean>(false);
  const lastFileIdRef = useRef<number | null>(null);

  const directIndex = file ? files.findIndex((f) => f.id === file.id) : -1;
  const currentIndex = useMemo(
    () => resolveLightboxGalleryIndex(files, file),
    [files, file]
  );
  const prevFile = currentIndex > 0 ? files[currentIndex - 1] : null;
  const nextFile =
    currentIndex >= 0 && currentIndex < files.length - 1 ? files[currentIndex + 1] : null;

  useEffect(() => {
    if (!file) {
      lastFileIdRef.current = null;
      wasInFilesRef.current = false;
      return;
    }

    if (lastFileIdRef.current !== file.id) {
      lastFileIdRef.current = file.id;
      const inList = directIndex >= 0;
      wasInFilesRef.current = inList;
      if (inList) {
        lastValidIndexRef.current = directIndex;
      }
    } else if (directIndex >= 0) {
      lastValidIndexRef.current = directIndex;
      wasInFilesRef.current = true;
    }
  }, [file, directIndex]);

  useEffect(() => {
    if (!file) return;
    if (!wasInFilesRef.current) return;

    if (files.length === 0) {
      onShowToast?.(t('lightbox.triageComplete'));
      handleCloseWithClear();
      return;
    }

    const stillExists = files.some((f) => f.id === file.id);
    if (!stillExists) {
      const nextIndex = Math.min(lastValidIndexRef.current, files.length - 1);
      const nextMedia = files[nextIndex];
      if (nextMedia) {
        handleNavigateWithClear(nextMedia);
      } else {
        onShowToast?.(t('lightbox.triageComplete'));
        handleCloseWithClear();
      }
    }
  }, [files, file, handleCloseWithClear, handleNavigateWithClear, onShowToast, t]);

  const {
    stackSiblings,
    isStackExpanded,
    setIsStackExpanded,
    isVerticalScrollMode,
    setIsVerticalScrollMode,
    verticalScrollContainerRef,
    isStackSidebarOpen,
    setIsStackSidebarOpen,
    stackCurrentIndex,
    targetNext,
    targetPrev,
    handleVerticalScroll,
    handleMoveStackItem,
    handleMoveStackOrderById,
    handleReverseStackOrderInLightbox,
    handleSetCoverInLightbox,
    handleRemoveFromStackInLightbox,
    handleSelectStackSibling,
  } = useLightboxStack({
    file,
    prevFile,
    nextFile,
    onNavigate,
    onNavigateWithClear: handleNavigateWithClear,
    onStackUpdated,
    onStackDissolved,
    onStackItemRemoved,
    onShowToast,
  });

  const {
    scale,
    position,
    isTouching,
    isZoomPanning,
    resetZoom,
    mediaStageRef,
    imageStageRef,
    zoomImgRef,
    carouselTrackRef,
    handleVerticalTouchStart,
    handleVerticalTouchEnd,
    handleVerticalScrollWheel,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
    handleTouchCancel,
    handleMouseDownCarousel,
    handleDoubleClick,
    handleVideoAreaClick,
    handleWheelNavigation,
    stopTouchPropagation,
  } = useLightboxGestures({
    file,
    isVideoPlayback,
    isStackExpanded,
    setIsStackExpanded,
    isVerticalScrollMode,
    verticalScrollContainerRef,
    stackSiblings,
    prevFile,
    nextFile,
    targetPrev,
    targetNext,
    isBottomSheetOpen,
    handleNavigateWithClear,
    handleSelectStackSibling,
    handleTogglePlay,
    onSkipVideoBySeconds: skipBySeconds,
    localRotation,
    prefs,
  });

  const handleRotate = useCallback(async () => {
    if (!file || isRotating) return;
    resetZoom();
    const nextRotation = ((localRotation % 360) + 90) % 360;
    setOptimisticRotation({ fileId: file.id, rotation: nextRotation });
    if (file.media_type !== 'image') return;
    setIsRotating(true);
    try {
      if (onRotateFile) {
        await onRotateFile(file.id, nextRotation);
      } else {
        await fetch(`/api/media/${file.id}/rotate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ direction: 'cw' }),
        });
      }
    } catch (err) {
      console.error('Rotate error:', err);
    } finally {
      setIsRotating(false);
    }
  }, [file, isRotating, localRotation, onRotateFile, resetZoom]);

  const getSlideMediaSrc = useCallback(
    (target: MediaFileItem) => {
      if (target.media_type === 'image' && !isAnimatedWebpFile(target)) {
        return `/stream/${target.id}`;
      }
      if (target.thumbnail_path) {
        return `/thumbnails/${target.thumbnail_path.replace(/\\/g, '/')}`;
      }
      if (target.file_hash) {
        return `/thumbnails/${target.file_hash}.webp`;
      }
      return `/api/media/${target.id}/thumbnail`;
    },
    [isAnimatedWebpFile]
  );

  useEffect(() => {
    if (currentIndex < 0 || files.length === 0) return;
    const preloadTimer = setTimeout(() => {
      const indicesToPreload = [
        currentIndex + 1,
        currentIndex + 2,
        currentIndex + 3,
        currentIndex + 4,
        currentIndex - 1,
      ];
      const activeTargetIds = new Set<number>();
      if (file) activeTargetIds.add(file.id);

      for (const idx of indicesToPreload) {
        if (idx >= 0 && idx < files.length) {
          const target = files[idx];
          if (target && target.media_type === 'image' && !isAnimatedWebpFile(target)) {
            activeTargetIds.add(target.id);
            if (!preloadCacheRef.current.has(target.id)) {
              const img = new Image();
              img.src = `/stream/${target.id}`;
              if (typeof img.decode === 'function') {
                img.decode().catch(() => {});
              }
              preloadCacheRef.current.set(target.id, img);
            }
          }
        }
      }

      if (stackSiblings.length > 1 && stackCurrentIndex >= 0) {
        const neighborIndices = [stackCurrentIndex - 1, stackCurrentIndex + 1];
        for (const nIdx of neighborIndices) {
          if (nIdx >= 0 && nIdx < stackSiblings.length) {
            const sibling = stackSiblings[nIdx];
            if (sibling && sibling.media_type === 'image' && !isAnimatedWebpFile(sibling)) {
              activeTargetIds.add(sibling.id);
              if (!preloadCacheRef.current.has(sibling.id)) {
                const img = new Image();
                img.src = `/stream/${sibling.id}`;
                if (typeof img.decode === 'function') {
                  img.decode().catch(() => {});
                }
                preloadCacheRef.current.set(sibling.id, img);
              }
            }
          }
        }
      }

      for (const immediateTarget of [targetNext, targetPrev, nextFile, prevFile]) {
        if (immediateTarget && immediateTarget.media_type === 'image') {
          activeTargetIds.add(immediateTarget.id);
          if (!preloadCacheRef.current.has(immediateTarget.id)) {
            const img = new Image();
            img.src = `/stream/${immediateTarget.id}`;
            if (typeof img.decode === 'function') {
              img.decode().catch(() => {});
            }
            preloadCacheRef.current.set(immediateTarget.id, img);
          }
        }
      }

      if (preloadCacheRef.current.size > 12) {
        for (const cachedId of preloadCacheRef.current.keys()) {
          if (!activeTargetIds.has(cachedId)) {
            const cachedImg = preloadCacheRef.current.get(cachedId);
            if (cachedImg) cachedImg.src = '';
            preloadCacheRef.current.delete(cachedId);
          }
        }
      }
    }, 120);

    return () => clearTimeout(preloadTimer);
  }, [
    currentIndex,
    files,
    file,
    stackSiblings,
    isStackExpanded,
    stackCurrentIndex,
    targetNext,
    targetPrev,
    nextFile,
    prevFile,
    isAnimatedWebpFile,
  ]);

  const handleToggleTagWithAutoAdvance = useCallback(
    (tagId: number, isCurrentlyActive: boolean) => {
      if (!file) return;
      lastTagToggleAtRef.current = Date.now();
      void onToggleFileTag(file.id, tagId, isCurrentlyActive, {
        expandStacks: isStackExpanded ? false : undefined,
      });
    },
    [file, onToggleFileTag, isStackExpanded]
  );

  useEffect(() => {
    if (currentIndex >= 0 && currentIndex >= files.length - 3 && hasMore && onLoadMore) {
      onLoadMore();
    }
  }, [currentIndex, files.length, hasMore, onLoadMore]);

  const handleOpenTagManager = useCallback(() => {
    setShowTagPicker(true);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setIsBottomSheetOpen(true);
    } else {
      setShowInspector(true);
    }
  }, []);

  const handleToggleInspector = useCallback(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setIsBottomSheetOpen((prev) => !prev);
    } else {
      setShowInspector((prev) => !prev);
    }
  }, []);

  useEffect(() => {
    if (!file || isViewerSettingsOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) {
        return;
      }
      const targetEl = e.target as HTMLElement | null;
      const tagName = targetEl?.tagName;
      if (
        tagName === 'INPUT' ||
        tagName === 'TEXTAREA' ||
        tagName === 'SELECT' ||
        targetEl?.isContentEditable
      ) {
        return;
      }

      if (e.key === 'Escape') {
        if (showTagPicker) {
          setShowTagPicker(false);
        } else if (isBottomSheetOpen) {
          setIsBottomSheetOpen(false);
        } else if (isStackExpanded) {
          setIsStackExpanded(false);
        } else if (scale > 1.05) {
          resetZoom();
        } else {
          handleCloseWithClear();
        }
        return;
      }

      if (e.key >= '1' && e.key <= '9' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const idx = Number(e.key) - 1;
        const quickPinned = tags.filter((t) => t.is_pinned === 1 && !t.is_category);
        const targetTag = quickPinned[idx];
        if (targetTag) {
          e.preventDefault();
          const isActive = file.tags.some((t) => t.id === targetTag.id);
          void handleToggleTagWithAutoAdvance(targetTag.id, isActive);
        }
        return;
      }

      // 動画 Shift+矢印スキップ
      if (
        isVideoPlayback &&
        !isBottomSheetOpen &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          skipBySeconds(-prefs.videoSkipSeconds);
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          skipBySeconds(prefs.videoSkipSeconds);
          return;
        }
      }

      if (matchesShortcutKey(e, prefs.shortcuts.focusTagSearch)) {
        e.preventDefault();
        setShowInspector(true);
        requestAnimationFrame(() => {
          tagTreeSearchInputRef.current?.focus();
        });
      } else if (
        isVideoPlayback &&
        !isBottomSheetOpen &&
        matchesShortcutKey(e, prefs.shortcuts.videoSeekBack)
      ) {
        e.preventDefault();
        skipBySeconds(-prefs.videoSkipSeconds);
      } else if (
        isVideoPlayback &&
        !isBottomSheetOpen &&
        matchesShortcutKey(e, prefs.shortcuts.videoSeekForward)
      ) {
        e.preventDefault();
        skipBySeconds(prefs.videoSkipSeconds);
      } else if (
        isVideoPlayback &&
        !isBottomSheetOpen &&
        matchesShortcutKey(e, prefs.shortcuts.togglePlay)
      ) {
        e.preventDefault();
        handleTogglePlay();
      } else if (
        isVideoPlayback &&
        !isBottomSheetOpen &&
        matchesShortcutKey(e, prefs.shortcuts.toggleMute)
      ) {
        e.preventDefault();
        toggleMute();
      } else if (matchesShortcutKey(e, prefs.shortcuts.toggleFavorite)) {
        e.preventDefault();
        onToggleFavorite?.(file.id, !Boolean(file.is_favorite));
      } else if (matchesShortcutKey(e, prefs.shortcuts.rotate)) {
        if (!isBottomSheetOpen) {
          e.preventDefault();
          void handleRotate();
        }
      } else if (matchesShortcutKey(e, prefs.shortcuts.toggleInspector)) {
        e.preventDefault();
        handleToggleInspector();
      } else if (matchesShortcutKey(e, prefs.shortcuts.nextMedia)) {
        if (targetNext) {
          e.preventDefault();
          handleNavigateWithClear(targetNext);
        }
      } else if (matchesShortcutKey(e, prefs.shortcuts.prevMedia)) {
        if (targetPrev) {
          e.preventDefault();
          handleNavigateWithClear(targetPrev);
        }
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if ((e.key === 'ArrowDown' || e.key === 'j') && targetNext) {
          handleNavigateWithClear(targetNext);
        } else if ((e.key === 'ArrowUp' || e.key === 'k') && targetPrev) {
          handleNavigateWithClear(targetPrev);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    file,
    tags,
    targetPrev,
    targetNext,
    handleCloseWithClear,
    handleNavigateWithClear,
    handleTogglePlay,
    handleToggleTagWithAutoAdvance,
    handleRotate,
    handleToggleInspector,
    onToggleFavorite,
    isBottomSheetOpen,
    showTagPicker,
    scale,
    resetZoom,
    isStackExpanded,
    setIsStackExpanded,
    isVideoPlayback,
    toggleMute,
    skipBySeconds,
    prefs.shortcuts,
    prefs.videoSkipSeconds,
    isViewerSettingsOpen,
  ]);

  if (!file) return null;

  return (
    <div
      className={`fixed inset-0 z-50 bg-black/95 backdrop-blur-md flex flex-col lg:flex-row overflow-hidden select-none ${
        isStackExpanded && isVerticalScrollMode ? '' : 'touch-none'
      }`}
      style={{ touchAction: isStackExpanded && isVerticalScrollMode ? 'pan-y' : 'none' }}
    >
      {/* Main Media Viewport */}
      <div
        ref={mediaStageRef}
        className={`relative flex-1 w-full h-full flex flex-col min-w-0 min-h-0 overflow-hidden ${
          isStackExpanded && isVerticalScrollMode ? '' : 'touch-none'
        }`}
        style={{ touchAction: isStackExpanded && isVerticalScrollMode ? 'pan-y' : 'none' }}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchCancel}
      >
        <LightboxTopBar
          file={file}
          filesLength={files.length}
          totalCount={totalCount}
          currentIndex={currentIndex}
          stackSiblingsLength={stackSiblings.length}
          stackCurrentIndex={stackCurrentIndex}
          isStackExpanded={isStackExpanded}
          isStackSidebarOpen={isStackSidebarOpen}
          onToggleStackSidebar={() => setIsStackSidebarOpen((v) => !v)}
          pdfPageInfo={pdfPageInfo}
          isVerticalScrollMode={isVerticalScrollMode}
          onToggleVerticalScrollMode={() =>
            setIsVerticalScrollMode((v) => {
              const next = !v;
              if (next) setIsStackExpanded(true);
              return next;
            })
          }
          onReverseStackOrder={handleReverseStackOrderInLightbox}
          onRemoveCurrentFromStack={() => void handleRemoveFromStackInLightbox(file.id)}
          scale={scale}
          onResetZoom={resetZoom}
          onOpenAiSimilar={onOpenAiSimilar}
          onRotate={() => void handleRotate()}
          isRotating={isRotating}
          onShowToast={onShowToast}
          showInspector={showInspector}
          onToggleDesktopInspector={() => setShowInspector((v) => !v)}
          onTrashCurrent={() => {
            void (async () => {
              await onTrashSingle(file.id);
              if (nextFile) handleNavigateWithClear(nextFile);
              else if (prevFile) handleNavigateWithClear(prevFile);
              else handleCloseWithClear();
            })();
          }}
          onClose={handleCloseWithClear}
          onOpenStackManager={onOpenStackManager}
          onOpenViewerSettings={() => setIsViewerSettingsOpen(true)}
        />

        {/* Main Content Area: Left Stack Sidebar + Center Media Display */}
        <div className="flex-1 w-full h-full min-h-0 flex overflow-hidden relative">
          {file.media_type === 'pdf' ? (
            <>
              <React.Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center text-xs text-zinc-400">
                    {t('lightbox.loadingPdfViewer')}
                  </div>
                }
              >
                <PdfLightboxStage
                  file={file}
                  isSidebarOpen={isStackSidebarOpen}
                  onOpenSidebar={() => setIsStackSidebarOpen(true)}
                  onActivePageChange={(current, total) => setPdfPageInfo({ current, total })}
                  onPdfSaved={onPdfPagesUpdated}
                  onShowToast={onShowToast}
                  defaultViewMode={prefs.pdfDefaultViewMode}
                  swipeSensitivity={prefs.swipeSensitivity}
                />
              </React.Suspense>

              {onToggleFavorite && (
                <LightboxFavoriteFab
                  file={file}
                  onToggleFavorite={onToggleFavorite}
                  stopTouchPropagation={stopTouchPropagation}
                />
              )}
            </>
          ) : (
            <>
              <LightboxStackSidebar
                fileId={file.id}
                stackSiblings={stackSiblings}
                isStackSidebarOpen={isStackSidebarOpen}
                onSetIsStackSidebarOpen={setIsStackSidebarOpen}
                onExpandStack={() => setIsStackExpanded(true)}
                onSelectStackSibling={handleSelectStackSibling}
                onMoveStackItem={handleMoveStackItem}
                onMoveStackOrderById={handleMoveStackOrderById}
                onSetCoverInLightbox={handleSetCoverInLightbox}
                onRemoveFromStackInLightbox={handleRemoveFromStackInLightbox}
              />

              {/* Center Image / Video Stream Player */}
              <div
                ref={imageStageRef}
                onWheel={handleWheelNavigation}
                onDoubleClick={handleDoubleClick}
                onMouseDown={handleMouseDownCarousel}
                className={`flex-1 w-full h-full relative flex items-center justify-center ${
                  isVideoPlayback ? 'p-0' : 'p-2 sm:p-4 pb-16 lg:pb-4'
                } overflow-hidden select-none ${
                  isStackExpanded && isVerticalScrollMode ? '' : 'touch-none'
                } ${
                  !isVideoPlayback &&
                  file.media_type === 'image' &&
                  !(isStackExpanded && isVerticalScrollMode)
                    ? isZoomPanning
                      ? 'cursor-grabbing'
                      : 'cursor-grab active:cursor-grabbing'
                    : ''
                }`}
                style={{ touchAction: isStackExpanded && isVerticalScrollMode ? 'pan-y' : 'none' }}
              >
                {!(isStackExpanded && isVerticalScrollMode) && targetPrev && (
                  <button
                    type="button"
                    onClick={() => handleNavigateWithClear(targetPrev)}
                    onTouchStart={stopTouchPropagation}
                    onTouchMove={stopTouchPropagation}
                    onTouchEnd={stopTouchPropagation}
                    onMouseDown={stopTouchPropagation}
                    onDoubleClick={stopTouchPropagation}
                    className={`${
                      isVideoPlayback ? 'hidden lg:flex' : 'flex'
                    } absolute left-1 sm:left-2 z-20 p-1.5 text-white/30 hover:text-white/80 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer`}
                    title={t('lightbox.prevMediaTitle')}
                  >
                    <ChevronLeft className="w-7 h-7 sm:w-8 sm:h-8" strokeWidth={1.25} />
                  </button>
                )}

                {isVideoPlayback ? (
                  <LightboxVideoPlayer
                    file={file}
                    videoRef={videoRef}
                    seekBarRef={seekBarRef}
                    seekFillRef={seekFillRef}
                    seekTimeLabelRef={seekTimeLabelRef}
                    transcodeFallbackFileId={transcodeFallbackFileId}
                    onSetTranscodeFallbackFileId={setTranscodeFallbackFileId}
                    forceTranscode={isAnimatedWebpVideo}
                    onFatalVideoError={
                      isAnimatedWebpVideo
                        ? (failedId) => setAnimatedWebpImageFallbackId(failedId)
                        : undefined
                    }
                    isMuted={isMuted}
                    isVideoLoading={isVideoLoading}
                    onSyncMuteElement={syncVideoMuteElement}
                    onToggleMute={toggleMute}
                    onSetIsPlaying={setIsPlaying}
                    onVideoLoadingEvent={handleVideoLoadingEvent}
                    playbackRate={playbackRate}
                    onCyclePlaybackRate={cyclePlaybackRate}
                    onLoadedMetadata={handleLoadedMetadata}
                    onTimeUpdate={handleTimeUpdate}
                    localRotation={localRotation}
                    playFeedback={playFeedback}
                    seekFeedback={seekFeedback}
                    onVideoAreaClick={handleVideoAreaClick}
                    onToggleFavorite={onToggleFavorite}
                    sortedFileTags={sortedFileTags}
                    onOpenTagManager={handleOpenTagManager}
                    onRotate={() => void handleRotate()}
                    isBottomSheetOpen={isBottomSheetOpen}
                    showInspector={showInspector}
                    onToggleInspector={handleToggleInspector}
                    onJumpToTag={onJumpToTag}
                    onOpenTagContextMenu={handleOpenTagContextMenu}
                    onTouchStartTagBadge={handleTouchStartTagBadge}
                    onTouchEndTagBadge={handleTouchEndTagBadge}
                    onOpenBottomSheet={() => setIsBottomSheetOpen(true)}
                    isScrubbing={isScrubbing}
                    onSetIsScrubbing={setIsScrubbing}
                    onSeekToClientX={seekToClientX}
                    currentTime={currentTime}
                    duration={duration}
                  />
                ) : (
                  <LightboxImageStage
                    file={file}
                    stackSiblings={stackSiblings}
                    stackCurrentIndex={stackCurrentIndex}
                    isStackExpanded={isStackExpanded}
                    isVerticalScrollMode={isVerticalScrollMode}
                    verticalScrollContainerRef={verticalScrollContainerRef}
                    carouselTrackRef={carouselTrackRef}
                    zoomImgRef={zoomImgRef}
                    swipeAxis={prefs.swipeAxis}
                    prevFile={prevFile}
                    nextFile={nextFile}
                    targetPrev={targetPrev}
                    targetNext={targetNext}
                    scale={scale}
                    position={position}
                    localRotation={localRotation}
                    isTouching={isTouching || isZoomPanning}
                    getSlideMediaSrc={getSlideMediaSrc}
                    onSetIsStackExpanded={setIsStackExpanded}
                    onNavigate={onNavigate}
                    onNavigateWithClear={handleNavigateWithClear}
                    onMoveStackItem={handleMoveStackItem}
                    onVerticalScroll={handleVerticalScroll}
                    onVerticalScrollWheel={handleVerticalScrollWheel}
                    onVerticalTouchStart={handleVerticalTouchStart}
                    onVerticalTouchEnd={handleVerticalTouchEnd}
                    stopTouchPropagation={stopTouchPropagation}
                  />
                )}

                {!(isStackExpanded && isVerticalScrollMode) && targetNext && (
                  <button
                    type="button"
                    onClick={() => handleNavigateWithClear(targetNext)}
                    onTouchStart={stopTouchPropagation}
                    onTouchMove={stopTouchPropagation}
                    onTouchEnd={stopTouchPropagation}
                    onMouseDown={stopTouchPropagation}
                    onDoubleClick={stopTouchPropagation}
                    className={`${
                      isVideoPlayback ? 'hidden lg:flex' : 'flex'
                    } absolute right-1 sm:right-2 z-20 p-1.5 text-white/30 hover:text-white/80 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer`}
                    title={t('lightbox.nextMediaTitle')}
                  >
                    <ChevronRight className="w-7 h-7 sm:w-8 sm:h-8" strokeWidth={1.25} />
                  </button>
                )}

                {!isVideoPlayback && onToggleFavorite && (
                  <LightboxFavoriteFab
                    file={file}
                    onToggleFavorite={onToggleFavorite}
                    stopTouchPropagation={stopTouchPropagation}
                  />
                )}
              </div>
            </>
          )}
        </div>

        {!isDesktopViewport && (
          <LightboxMobileBottomSheet
            file={file}
            tags={tags}
            sortedFileTags={sortedFileTags}
            pinnedTags={pinnedTags}
            attachedTagIds={attachedTagIds}
            tagPresets={tagPresets}
            activePresetId={activePresetId}
            onApplyTagPreset={onApplyTagPreset}
            onToggleTag={handleToggleTagWithAutoAdvance}
            onJumpToTag={onJumpToTag}
            onOpenTagContextMenu={handleOpenTagContextMenu}
            onTouchStartTagBadge={handleTouchStartTagBadge}
            onTouchEndTagBadge={handleTouchEndTagBadge}
            effectiveExpandedIds={effectiveExpandedIds}
            onToggleExpandTag={handleToggleExpandTag}
            onExpandAllTags={handleExpandAllTags}
            onCollapseAllTags={handleCollapseAllTags}
            onCreateTag={onCreateTag}
            bookMetaSuggestions={bookMetaSuggestions}
            onBookMetaUpdated={onBookMetaUpdated}
            onShowToast={onShowToast}
            onOpenAiSimilar={onOpenAiSimilar}
            onThumbnailUpdated={onThumbnailUpdated}
            sortCountOverrides={frozenTagSortCounts}
            hasPendingTagSortOrderChange={hasPendingTagSortOrderChange}
            onRefreshTagSortOrder={handleRefreshTagSortOrder}
            isBottomSheetOpen={isBottomSheetOpen}
            onSetIsBottomSheetOpen={setIsBottomSheetOpen}
            showTagPicker={showTagPicker}
            onSetShowTagPicker={setShowTagPicker}
          />
        )}
      </div>

      {isDesktopViewport && (
        <LightboxDesktopInspector
          file={file}
          tags={tags}
          sortedFileTags={sortedFileTags}
          pinnedTags={pinnedTags}
          attachedTagIds={attachedTagIds}
          tagPresets={tagPresets}
          activePresetId={activePresetId}
          onApplyTagPreset={onApplyTagPreset}
          onToggleTag={handleToggleTagWithAutoAdvance}
          onJumpToTag={onJumpToTag}
          onOpenTagContextMenu={handleOpenTagContextMenu}
          onTouchStartTagBadge={handleTouchStartTagBadge}
          onTouchEndTagBadge={handleTouchEndTagBadge}
          effectiveExpandedIds={effectiveExpandedIds}
          onToggleExpandTag={handleToggleExpandTag}
          onExpandAllTags={handleExpandAllTags}
          onCollapseAllTags={handleCollapseAllTags}
          onCreateTag={onCreateTag}
          bookMetaSuggestions={bookMetaSuggestions}
          onBookMetaUpdated={onBookMetaUpdated}
          onShowToast={onShowToast}
          onOpenAiSimilar={onOpenAiSimilar}
          onThumbnailUpdated={onThumbnailUpdated}
          sortCountOverrides={frozenTagSortCounts}
          hasPendingTagSortOrderChange={hasPendingTagSortOrderChange}
          onRefreshTagSortOrder={handleRefreshTagSortOrder}
          showInspector={showInspector}
          onCloseInspector={() => setShowInspector(false)}
          tagTreeSearchInputRef={tagTreeSearchInputRef}
        />
      )}

      {tagContextMenu && (
        <LightboxTagContextMenu
          menu={tagContextMenu}
          file={file}
          tags={tags}
          onClose={() => setTagContextMenu(null)}
          onJumpToTag={onJumpToTag}
          onToggleExcludeTag={onToggleExcludeTag}
          onRemoveTag={async (tagId) => {
            handleToggleTagWithAutoAdvance(tagId, true);
          }}
          onOpenTagCropModal={onOpenTagCropModal}
          onOpenTagEditModal={onOpenTagEditModal}
        />
      )}

      {isViewerSettingsOpen && (
        <React.Suspense fallback={null}>
          <ViewerSettingsModal
            isOpen={isViewerSettingsOpen}
            onClose={() => setIsViewerSettingsOpen(false)}
            tags={tags}
            onUpdateTag={onUpdateTag}
            onRefreshTags={onRefreshTags}
            onNotify={onShowToast}
          />
        </React.Suspense>
      )}
    </div>
  );
};
