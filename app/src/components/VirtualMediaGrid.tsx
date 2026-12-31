import React, { useRef, useEffect, useMemo, useCallback } from 'react';
import type { MediaFileItem, TagItem } from '../types.ts';
import type { BookshelfSection } from '../utils/bookshelf.ts';
import { buildTagTree } from '../utils/tagTree.ts';
import { useViewerPreferences } from '../hooks/useViewerPreferences.ts';
import { TimelineScrubber } from './gallery/TimelineScrubber.tsx';
import { GridHoverPreviewCard } from './gallery/GridHoverPreviewCard.tsx';
import { GridContextMenus } from './gallery/GridContextMenus.tsx';
import { useGridHoverAndScrub } from '../hooks/useGridHoverAndScrub.ts';
import { useGridMarqueeSelection } from '../hooks/useGridMarqueeSelection.ts';
import { useI18n } from '../i18n/index.ts';
import {
  shouldTreatContextMenuAsTouchLongPress,
  findVirtualRowIndexForMedia,
  isVirtualRowVisibleInViewport,
  formatDuration,
  formatBytes,
  buildTagWeightMap,
  type VirtualRowSearchEntry,
} from './gallery/virtualGrid/gridUtils.ts';
import { MediaGridCard } from './gallery/virtualGrid/MediaGridCard.tsx';
import { BookshelfSectionHeader } from './gallery/virtualGrid/BookshelfSectionHeader.tsx';
import {
  GridLoadingSkeleton,
  GridEmptyState,
  GridRowSkeleton,
  GridPinchHud,
  GridMarqueeOverlay,
} from './gallery/virtualGrid/GridEmptyState.tsx';
import { useGridDragAndReorder } from './gallery/virtualGrid/useGridDragAndReorder.ts';
import { useGridTouchMenu } from './gallery/virtualGrid/useGridTouchMenu.ts';
import { useGridViewportGestures } from './gallery/virtualGrid/useGridViewportGestures.ts';
import { useGridVirtualSync } from './gallery/virtualGrid/useGridVirtualSync.ts';

export {
  shouldTreatContextMenuAsTouchLongPress,
  findVirtualRowIndexForMedia,
  isVirtualRowVisibleInViewport,
  formatDuration,
  formatBytes,
  type VirtualRowSearchEntry,
};

interface VirtualMediaGridProps {
  files: MediaFileItem[];
  gridMode: 'square' | 'aspect';
  columns: number;
  onColumnsChange: (cols: number) => void;
  selectionMode: boolean;
  onSetSelectionMode?: (mode: boolean) => void;
  selectedIds: Set<number>;
  onToggleSelect: (id: number, shiftKey?: boolean) => void;
  onSetSelectedIds: (next: Set<number>, anchorId?: number | null) => void;
  onClearSelection?: () => void;
  onSetLastSelectedId?: (id: number | null) => void;
  onOpenPreview: (file: MediaFileItem) => void;
  onDragMediaChange?: (fileIds: number[]) => void;
  isCustomOrder?: boolean;
  onReorderMedia?: (
    movedIds: number[],
    targetId: number,
    dropPos: 'before' | 'after'
  ) => Promise<void> | void;
  tags?: TagItem[];
  onAssignTagToMedia?: (fileIds: number[], tagId: number) => Promise<void> | void;
  onUpdateTag?: (
    id: number,
    payload: {
      name?: string;
      parent_id?: number | null;
      color?: string;
      is_pinned?: boolean;
      thumbnail_file_id?: number | null;
    }
  ) => Promise<void>;
  onOpenTagCropModal?: (tag: TagItem, imageUrl: string, fileId?: number) => void;
  onToggleIncludeTag?: (tagId: number, append?: boolean) => void;
  onToggleExcludeTag?: (tagId: number) => void;
  onToggleFileTag?: (fileId: number, tagId: number, hasTag: boolean) => Promise<unknown>;
  onOpenTagEditModal?: (tag: TagItem) => void;
  onToggleFavorite?: (fileId: number, isFavorite: boolean) => void;
  onOpenStackManager?: (file: MediaFileItem) => void;
  onRegenerateThumbnail?: (fileId: number) => Promise<void> | void;
  totalCount?: number;
  hasMore?: boolean;
  isLoadingFiles?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  queryKey?: string;
  onVisibleRangeChange?: (start: number, end: number) => void;
  bookshelfSections?: BookshelfSection[] | null;
  onClickBookshelfHeader?: (section: BookshelfSection) => void;
  sortBy?: string;
  onLoadAllForScrub?: () => Promise<void> | void;
  collapseStacks?: boolean;
  activePreviewFileId?: number | null;
  activePreviewStackId?: number | null;
}

export const VirtualMediaGrid: React.FC<VirtualMediaGridProps> = React.memo(({
  files,
  gridMode,
  columns,
  onColumnsChange,
  selectionMode,
  onSetSelectionMode,
  selectedIds,
  onToggleSelect,
  onSetSelectedIds,
  onClearSelection,
  onSetLastSelectedId,
  onOpenPreview,
  onDragMediaChange,
  isCustomOrder = false,
  onReorderMedia,
  tags = [],
  onAssignTagToMedia,
  onUpdateTag,
  onOpenTagCropModal,
  onToggleIncludeTag,
  onToggleExcludeTag,
  onToggleFileTag,
  onOpenTagEditModal,
  onToggleFavorite,
  onOpenStackManager,
  onRegenerateThumbnail,
  totalCount,
  hasMore = false,
  isLoadingFiles = false,
  isLoadingMore = false,
  onLoadMore,
  queryKey,
  onVisibleRangeChange,
  bookshelfSections = null,
  onClickBookshelfHeader,
  sortBy = 'taken_at',
  onLoadAllForScrub,
  collapseStacks = true,
  activePreviewFileId = null,
  activePreviewStackId = null,
}) => {
  const { locale } = useI18n();
  const parentRef = useRef<HTMLDivElement>(null);
  const { prefs } = useViewerPreferences();

  const suppressNextClickRef = useRef<boolean>(false);
  const suppressClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const selectionModeRef = useRef(selectionMode);
  selectionModeRef.current = selectionMode;

  useEffect(() => {
    return () => {
      if (suppressClickTimerRef.current) clearTimeout(suppressClickTimerRef.current);
    };
  }, []);

  const scheduleResetSuppressClick = useCallback((delayMs: number) => {
    suppressNextClickRef.current = true;
    if (suppressClickTimerRef.current) {
      clearTimeout(suppressClickTimerRef.current);
    }
    suppressClickTimerRef.current = setTimeout(() => {
      suppressNextClickRef.current = false;
      suppressClickTimerRef.current = null;
    }, delayMs);
  }, []);

  const isMultiSelectActive = selectionMode || selectedIds.size > 0;
  const isHoverPreviewEnabled =
    prefs.gridHoverPreviewMode === 'always' ||
    (prefs.gridHoverPreviewMode === 'selection-only' && isMultiSelectActive);

  const {
    hoveredVideoId,
    hoverPreview,
    clearHoverPreview,
    stackScrubState,
    setStackScrubState,
    handleCardMouseEnter,
    handleCardPointerEnter,
    handleCardPointerLeave,
    handleStackCardMouseMove,
    handleCardMouseLeave,
    handleStackTouchStart,
    handleStackTouchEnd,
  } = useGridHoverAndScrub({
    scheduleResetSuppressClick,
    isHoverPreviewEnabled,
    hoverPreviewDelayMs: prefs.gridHoverPreviewDelayMs,
    isStackScrubEnabled: collapseStacks,
  });

  const {
    marquee,
    marqueeActiveRef,
    handleGridMouseDown,
    handleBackgroundClick,
    notifyGridScroll,
    consumeDidScrollDuringPointer,
  } = useGridMarqueeSelection({
    parentRef,
    selectionMode,
    selectedIds,
    onSetSelectedIds,
    onClearSelection,
    onSetLastSelectedId,
    suppressNextClickRef,
    scheduleResetSuppressClick,
  });

  const {
    reorderDropTarget,
    isDraggingMediaRef,
    handleCardDragStart,
    handleCardDragEnd,
    handleCardDragOver,
    handleCardDragLeave,
    handleCardDrop,
  } = useGridDragAndReorder({
    parentRef,
    selectedIdsRef,
    marqueeActiveRef,
    isMarqueeVisible: Boolean(marquee),
    isCustomOrder,
    clearHoverPreview,
    onSetSelectedIds,
    onSetLastSelectedId,
    onDragMediaChange,
    onReorderMedia,
  });

  const {
    mediaContextMenu,
    setMediaContextMenu,
    tagPickerPopover,
    setTagPickerPopover,
    tagContextMenu,
    setTagContextMenu,
    handleCardPointerDown,
    handleTouchStartCard,
    handleTouchMoveCard,
    handleTouchEndOrMoveCard,
    handleCardContextMenu,
    handleOpenTagContextMenu,
    handleTouchStartTagBadge,
    handleTouchEndTagBadge,
  } = useGridTouchMenu({
    selectedIdsRef,
    suppressNextClickRef,
    longPressMs: prefs.longPressMs,
    scheduleResetSuppressClick,
    clearHoverPreview,
    onSetSelectedIds,
    onSetLastSelectedId,
    onSetSelectionMode,
  });

  const { containerWidth, pinchColumnHud } = useGridViewportGestures({
    parentRef,
    columns,
    onColumnsChange,
    filesLength: files.length,
    isLoadingFiles,
    marqueeActiveRef,
    isDraggingMediaRef,
  });

  const {
    rows,
    gap,
    padding,
    cellWidth,
    rowVirtualizer,
    virtualItems,
    firstRenderedIndex,
    isFastScrolling,
    isAnyScrolling,
    handleScroll,
    handleTimelineScrollToRow,
  } = useGridVirtualSync({
    parentRef,
    files,
    gridMode,
    columns,
    containerWidth,
    bookshelfSections,
    queryKey,
    hasMore,
    isLoadingFiles,
    isLoadingMore,
    onLoadMore,
    onVisibleRangeChange,
    activePreviewFileId,
    activePreviewStackId,
    clearHoverPreview,
    notifyGridScroll,
  });

  const hoverPreviewBlockedRef = useRef<boolean>(false);
  hoverPreviewBlockedRef.current = Boolean(
    marquee || mediaContextMenu || tagPickerPopover || tagContextMenu
  );

  const handleGuardedCardPointerEnter = useCallback(
    (file: MediaFileItem, e: React.PointerEvent<HTMLDivElement>) => {
      if (!hoverPreviewBlockedRef.current) {
        handleCardPointerEnter(file, e);
      }
    },
    [handleCardPointerEnter]
  );

  const handleCombinedTouchStart = useCallback(
    (file: MediaFileItem, e: React.TouchEvent<HTMLDivElement>) => {
      handleTouchStartCard(file, e);
      handleStackTouchStart(file, e);
    },
    [handleTouchStartCard, handleStackTouchStart]
  );

  const handleCombinedTouchEnd = useCallback(
    (file: MediaFileItem, e: React.TouchEvent<HTMLDivElement>) => {
      handleTouchEndOrMoveCard();
      handleStackTouchEnd(file, e);
    },
    [handleTouchEndOrMoveCard, handleStackTouchEnd]
  );

  const handleCardClick = useCallback(
    (file: MediaFileItem, e: React.MouseEvent<HTMLDivElement>) => {
      e.stopPropagation();
      if (suppressNextClickRef.current || consumeDidScrollDuringPointer()) {
        return;
      }
      if (e.shiftKey) e.preventDefault();
      if (
        selectionModeRef.current ||
        selectedIdsRef.current.size > 0 ||
        e.shiftKey ||
        e.metaKey ||
        e.ctrlKey
      ) {
        onToggleSelect(file.id, e.shiftKey);
      } else {
        // リストからクリック/タップした際は、パラパラめくり中の途中画像ではなく、常に1枚目（代表カバー）を開く
        setStackScrubState(null);
        onOpenPreview(file);
      }
    },
    [consumeDidScrollDuringPointer, onToggleSelect, setStackScrubState, onOpenPreview]
  );

  // タグ階層ツリーと重みマップの作成（ピン留め最優先 -> ルート親タグ -> 子 -> 孫、同一階層はsort_order順）
  const tagTree = useMemo(() => buildTagTree(tags || [], { locale }), [tags, locale]);
  const tagWeightMap = useMemo(() => buildTagWeightMap(tagTree), [tagTree]);

  const sortedTagsCache = useMemo(
    () => new WeakMap<NonNullable<MediaFileItem['tags']>, NonNullable<MediaFileItem['tags']>>(),
    [tagWeightMap]
  );

  const getSortedCardTags = useCallback(
    (fileTags: MediaFileItem['tags']) => {
      if (!fileTags || fileTags.length === 0) return [];
      if (fileTags.length === 1) return fileTags;
      const cached = sortedTagsCache.get(fileTags);
      if (cached) return cached;
      const sorted = [...fileTags].sort(
        (a, b) => (tagWeightMap.get(a.id) ?? 999999) - (tagWeightMap.get(b.id) ?? 999999)
      );
      sortedTagsCache.set(fileTags, sorted);
      return sorted;
    },
    [sortedTagsCache, tagWeightMap]
  );

  useEffect(() => {
    if (marquee || mediaContextMenu || tagPickerPopover || tagContextMenu) {
      clearHoverPreview();
    }
  }, [marquee, mediaContextMenu, tagPickerPopover, tagContextMenu, clearHoverPreview]);

  useEffect(() => {
    clearHoverPreview();
  }, [
    queryKey,
    gridMode,
    columns,
    sortBy,
    collapseStacks,
    bookshelfSections,
    isLoadingFiles,
    clearHoverPreview,
  ]);

  useEffect(() => {
    if (files.length === 0) {
      clearHoverPreview();
      return;
    }
    if (hoverPreview && !files.some((f) => f.id === hoverPreview.file.id)) {
      clearHoverPreview();
    }
  }, [files, hoverPreview, clearHoverPreview]);

  const resolvedHoverPreview = useMemo(() => {
    if (!hoverPreview) return null;
    const liveFile = files.find((f) => f.id === hoverPreview.file.id);
    if (!liveFile) return null;
    return {
      file: liveFile,
      anchorRect: hoverPreview.anchorRect,
    };
  }, [hoverPreview, files]);

  if (isLoadingFiles && files.length === 0) {
    return <GridLoadingSkeleton columns={columns} gridMode={gridMode} />;
  }

  if (files.length === 0) {
    return <GridEmptyState onBackgroundClick={handleBackgroundClick} />;
  }

  return (
    <div className="flex-1 relative min-h-0 flex overflow-hidden">
      <GridPinchHud columns={pinchColumnHud} />
      <div
        ref={parentRef}
        onScroll={handleScroll}
        onMouseDown={handleGridMouseDown}
        onClick={handleBackgroundClick}
        onPointerLeave={clearHoverPreview}
        className="flex-1 overflow-y-auto overflow-x-hidden relative select-none custom-scrollbar overscroll-y-contain"
        style={{
          padding: `${padding}px`,
          paddingBottom: 'calc(56px + env(safe-area-inset-bottom, 0px))',
        }}
      >
        <div
          onClick={handleBackgroundClick}
          style={{
            height: `${rowVirtualizer.getTotalSize()}px`,
            width: '100%',
            position: 'relative',
          }}
        >
          {virtualItems.map((virtualRow) => {
            const row = rows[virtualRow.index];
            if (row?.type === 'header') {
              const sec = row.section;
              const subtitleText = sec.subtitle
                ? locale === 'ja' ? `（${sec.subtitle}）` : `(${sec.subtitle})`
                : null;
              return (
                <BookshelfSectionHeader
                  key={virtualRow.key}
                  virtualIndex={virtualRow.index}
                  size={virtualRow.size}
                  start={virtualRow.start}
                  section={sec}
                  subtitleText={subtitleText}
                  onClickBookshelfHeader={onClickBookshelfHeader}
                />
              );
            }

            const rowItems = row?.items || [];
            return (
              <div
                key={virtualRow.key}
                data-index={virtualRow.index}
                data-grid-row="true"
                ref={gridMode === 'aspect' ? rowVirtualizer.measureElement : undefined}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${virtualRow.start}px)`,
                  display: 'grid',
                  gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                  gap: `${gap}px`,
                  paddingBottom: `${gap}px`,
                }}
              >
                {rowItems.length === 0 ? (
                  <GridRowSkeleton
                    rowIndex={virtualRow.index}
                    columns={columns}
                    gridMode={gridMode}
                  />
                ) : (
                  rowItems.map((file) => {
                    const isSelected = selectedIds.has(file.id);
                    const isStack =
                      collapseStacks && Boolean(file.stack_id) && (file.stack_count || 1) > 1;
                    const activeStackScrub =
                      isStack && stackScrubState?.fileId === file.id ? stackScrubState : null;
                    const reorderDropPos =
                      isCustomOrder && reorderDropTarget?.id === file.id
                        ? reorderDropTarget.pos
                        : null;

                    return (
                      <MediaGridCard
                        key={file.id}
                        file={file}
                        gridMode={gridMode}
                        cellWidth={cellWidth}
                        isFastScrolling={isFastScrolling}
                        isSelected={isSelected}
                        selectedCountForDragBadge={isSelected ? selectedIds.size : 0}
                        selectionMode={selectionMode}
                        isCustomOrder={isCustomOrder}
                        isMarqueeActive={Boolean(marquee)}
                        collapseStacks={collapseStacks}
                        isCardHovered={hoveredVideoId === file.id}
                        activeStackScrub={activeStackScrub}
                        reorderDropPos={reorderDropPos}
                        sortedFileTags={getSortedCardTags(file.tags)}
                        onPointerDown={handleCardPointerDown}
                        onPointerEnter={handleGuardedCardPointerEnter}
                        onPointerLeave={handleCardPointerLeave}
                        onMouseEnter={handleCardMouseEnter}
                        onMouseMove={handleStackCardMouseMove}
                        onMouseLeave={handleCardMouseLeave}
                        onDragStart={handleCardDragStart}
                        onDragEnd={handleCardDragEnd}
                        onDragOver={handleCardDragOver}
                        onDragLeave={handleCardDragLeave}
                        onDrop={handleCardDrop}
                        onContextMenu={handleCardContextMenu}
                        onTouchStart={handleCombinedTouchStart}
                        onTouchMove={handleTouchMoveCard}
                        onTouchEnd={handleCombinedTouchEnd}
                        onTouchCancel={handleTouchEndOrMoveCard}
                        onCardClick={handleCardClick}
                        onToggleSelect={onToggleSelect}
                        onToggleFavorite={onToggleFavorite}
                        onOpenStackManager={onOpenStackManager}
                        onToggleIncludeTag={onToggleIncludeTag}
                        onOpenTagContextMenu={handleOpenTagContextMenu}
                        onTouchStartTagBadge={handleTouchStartTagBadge}
                        onTouchEndTagBadge={handleTouchEndTagBadge}
                      />
                    );
                  })
                )}
              </div>
            );
          })}
        </div>

        <GridMarqueeOverlay marquee={marquee} selectedCount={selectedIds.size} />

        <GridContextMenus
          mediaContextMenu={mediaContextMenu}
          setMediaContextMenu={setMediaContextMenu}
          tagPickerPopover={tagPickerPopover}
          setTagPickerPopover={setTagPickerPopover}
          tagContextMenu={tagContextMenu}
          setTagContextMenu={setTagContextMenu}
          selectedIds={selectedIds}
          tags={tags}
          onOpenPreview={onOpenPreview}
          onToggleFavorite={onToggleFavorite}
          onRegenerateThumbnail={onRegenerateThumbnail}
          onAssignTagToMedia={onAssignTagToMedia}
          onUpdateTag={onUpdateTag}
          onOpenTagCropModal={onOpenTagCropModal}
          onToggleSelect={onToggleSelect}
          onToggleIncludeTag={onToggleIncludeTag}
          onToggleExcludeTag={onToggleExcludeTag}
          onToggleFileTag={onToggleFileTag}
          onOpenTagEditModal={onOpenTagEditModal}
        />

        <GridHoverPreviewCard
          preview={resolvedHoverPreview}
          activeFile={
            collapseStacks &&
            resolvedHoverPreview &&
            stackScrubState?.fileId === resolvedHoverPreview.file.id
              ? stackScrubState.activeFile
              : undefined
          }
          stackBadge={
            collapseStacks &&
            resolvedHoverPreview &&
            stackScrubState?.fileId === resolvedHoverPreview.file.id
              ? {
                  activeIndex: stackScrubState.activeIndex,
                  totalCount: stackScrubState.totalCount,
                }
              : null
          }
          isSelected={
            resolvedHoverPreview ? selectedIds.has(resolvedHoverPreview.file.id) : false
          }
          hasBottomDock={selectedIds.size > 0}
        />
      </div>
      {!bookshelfSections && (
        <TimelineScrubber
          rows={rows}
          sortBy={sortBy}
          scrollElementRef={parentRef}
          onScrollToRow={handleTimelineScrollToRow}
          firstVisibleRowIndex={firstRenderedIndex}
          isScrolling={isAnyScrolling}
          totalCount={totalCount}
          loadedCount={files.length}
          hasMore={hasMore}
          isLoadingMore={isLoadingMore}
          onLoadAllForScrub={onLoadAllForScrub}
        />
      )}
    </div>
  );
});
