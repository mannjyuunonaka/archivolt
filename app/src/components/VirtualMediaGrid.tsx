import React, { useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Check,
  Star,
  Film,
  Image as ImageIcon,
  GripHorizontal,
  Layers,
  Sparkles,
  FileText,
  BookOpen,
} from 'lucide-react';
import type { MediaFileItem, TagItem, TagTreeNode } from '../types.ts';
import type { BookshelfSection } from '../utils/bookshelf.ts';
import { buildTagTree } from '../utils/tagTree.ts';
import { useViewerPreferences } from '../hooks/useViewerPreferences.ts';
import { isLightColor, getColorVisibilityClass } from '../constants/tagColors.ts';
import { TimelineScrubber } from './gallery/TimelineScrubber.tsx';
import { GridHoverPreviewCard } from './gallery/GridHoverPreviewCard.tsx';
import {
  GridContextMenus,
  type MediaContextMenuState,
  type TagPickerPopoverState,
  type TagContextMenuState,
} from './gallery/GridContextMenus.tsx';
import { useGridHoverAndScrub } from '../hooks/useGridHoverAndScrub.ts';
import { useGridMarqueeSelection } from '../hooks/useGridMarqueeSelection.ts';
import { useI18n } from '../i18n/index.ts';

export function shouldTreatContextMenuAsTouchLongPress(params: {
  fileId: number;
  lastPointerType: string | null;
  activeTouchFileId: number | null;
  lastTouchFileId: number | null;
  lastTouchStartAt: number;
  now: number;
}): boolean {
  if (params.lastPointerType === 'touch' || params.lastPointerType === 'pen') {
    return true;
  }
  if (params.activeTouchFileId !== null && params.activeTouchFileId === params.fileId) {
    return true;
  }
  if (
    params.lastTouchFileId !== null &&
    params.lastTouchFileId === params.fileId &&
    params.now - params.lastTouchStartAt < 1500
  ) {
    return true;
  }
  return false;
}

export type VirtualRowSearchEntry =
  | { type: 'header' }
  | { type: 'items'; items: ReadonlyArray<Pick<MediaFileItem, 'id' | 'stack_id'>> };

export function findVirtualRowIndexForMedia(
  rows: ReadonlyArray<VirtualRowSearchEntry>,
  target: { id: number; stackId?: number | null } | null | undefined
): number {
  if (!target || rows.length === 0) return -1;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (row.type === 'items' && row.items.some((item) => item.id === target.id)) {
      return r;
    }
  }
  if (target.stackId != null) {
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      if (row.type === 'items' && row.items.some((item) => item.stack_id === target.stackId)) {
        return r;
      }
    }
  }
  return -1;
}

export function isVirtualRowVisibleInViewport(options: {
  rowStart: number;
  rowEnd: number;
  scrollTop: number;
  viewportHeight: number;
  paddingPx?: number;
}): boolean {
  const { rowStart, rowEnd, scrollTop, viewportHeight, paddingPx = 0 } = options;
  if (viewportHeight <= 0) return false;
  const viewTop = scrollTop + paddingPx;
  const viewBottom = scrollTop + viewportHeight - paddingPx;
  const rowHeight = rowEnd - rowStart;
  if (rowHeight >= viewBottom - viewTop) {
    const viewCenter = scrollTop + viewportHeight / 2;
    return rowStart <= viewCenter && rowEnd >= viewCenter;
  }
  return rowStart >= viewTop && rowEnd <= viewBottom;
}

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
  onReorderMedia?: (movedIds: number[], targetId: number, dropPos: 'before' | 'after') => Promise<void> | void;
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

export function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return '0:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}

interface GridThumbnailImageProps {
  file: MediaFileItem;
  isFastScrolling: boolean;
  aspectRatio: string;
  className?: string;
  isSelected?: boolean;
  isHovered?: boolean;
}

const GridThumbnailImage: React.FC<GridThumbnailImageProps> = React.memo(({
  file,
  isFastScrolling,
  aspectRatio,
  className,
  isSelected,
  isHovered = false,
}) => {
  // 高速ジャンプ中以外は、画面内およびバッファ（overscan）に入った時点で先行ロードを実行
  const [shouldLoad, setShouldLoad] = useState<boolean>(!isFastScrolling);
  const [animError, setAnimError] = useState<boolean>(false);

  useEffect(() => {
    if (!isFastScrolling && !shouldLoad) {
      setShouldLoad(true);
    }
  }, [isFastScrolling, shouldLoad]);

  useEffect(() => {
    if (!isHovered) {
      setAnimError(false);
    }
  }, [isHovered]);

  const isVideo =
    file.media_type === 'video' || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(file.filename || '');

  const version = file.thumb_version || file._thumbTimestamp || 0;
  const rot = file.rotation || 0;
  const queryStr = version || rot ? `?v=${version}&r=${rot}` : '';
  const thumbUrl = file._mockThumbUrl
    ? file._mockThumbUrl
    : file.thumbnail_path
    ? `/thumbnails/${file.thumbnail_path}${queryStr}`
    : file.content_hash
    ? `/thumbnails/${file.content_hash}.webp${queryStr}`
    : `/api/media/${file.id}/thumbnail${queryStr}`;

  const animUrl = `/api/media/${file.id}/animated-preview`;
  const activeSrc = isVideo && isHovered && !animError ? animUrl : thumbUrl;

  if (!shouldLoad) {
    // 高速ジャンプ中のみ通信ゼロ・最軽量スケルトンを表示
    return (
      <div
        className="w-full h-full bg-bg-sunken flex items-center justify-center animate-pulse"
        style={{ aspectRatio }}
      >
        <div className="w-6 h-6 rounded-full bg-bg-raised/60" />
      </div>
    );
  }

  return (
    <img
      src={activeSrc}
      alt={file.original_name || file.filename}
      width={file.width > 0 ? file.width : 360}
      height={file.height > 0 ? file.height : 360}
      loading="lazy"
      decoding="async" // メインスレッドをブロックせず非同期でビットマップ展開
      className={
        className ||
        `w-full h-full object-cover transition-opacity duration-150 ${
          isSelected ? 'scale-95 opacity-85' : ''
        }`
      }
      onLoad={(e) => {
        (e.currentTarget as HTMLElement).style.opacity = '1';
      }}
      onError={() => {
        if (isHovered && !animError) {
          setAnimError(true);
        }
      }}
      ref={(img) => {
        if (img && img.complete) {
          img.style.opacity = '1';
        }
      }}
      style={{ opacity: 0, aspectRatio }}
    />
  );
});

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
  const { t, locale } = useI18n();
  const parentRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024
  );
  const pinchDistanceRef = useRef<number | null>(null);
  const { prefs } = useViewerPreferences();
  const [pinchColumnHud, setPinchColumnHud] = useState<number | null>(null);
  const pinchHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (pinchHudTimerRef.current) clearTimeout(pinchHudTimerRef.current);
    };
  }, []);

  // スクロール速度判定（ハイブリッド・プリロード: 高速ジャンプ時のみ保留、通常〜中速は先行ロード）
  const [isFastScrolling, setIsFastScrolling] = useState<boolean>(false);
  const [isAnyScrolling, setIsAnyScrolling] = useState<boolean>(false);
  const lastScrollTimeRef = useRef<number>(Date.now());
  const lastScrollTopRef = useRef<number>(0);
  const scrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const suppressNextClickRef = useRef<boolean>(false);
  const suppressClickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragBadgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragBadgeElRef = useRef<HTMLDivElement | null>(null);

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

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    clearHoverPreview();
    const currentScrollTop = e.currentTarget.scrollTop;
    notifyGridScroll(currentScrollTop);
    const currentTime = Date.now();
    const timeDelta = currentTime - lastScrollTimeRef.current;
    const distance = Math.abs(currentScrollTop - lastScrollTopRef.current);

    // 3500px/sec 以上の急激なスクロールを「高速ジャンプ」と判定
    if (timeDelta > 0) {
      const velocity = (distance / timeDelta) * 1000;
      if (velocity > 3500) {
        if (!isFastScrolling) setIsFastScrolling(true);
      }
    }

    lastScrollTimeRef.current = currentTime;
    lastScrollTopRef.current = currentScrollTop;
    if (!isAnyScrolling) setIsAnyScrolling(true);

    // スクロール停止検知（150ms 停止で通常状態に戻す）
    if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
    scrollTimeoutRef.current = setTimeout(() => {
      setIsFastScrolling(false);
      setIsAnyScrolling(false);
    }, 150);
  };

  useEffect(() => {
    return () => {
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
      if (suppressClickTimerRef.current) clearTimeout(suppressClickTimerRef.current);
      if (dragBadgeTimerRef.current) clearTimeout(dragBadgeTimerRef.current);
      if (dragBadgeElRef.current?.parentNode) {
        dragBadgeElRef.current.parentNode.removeChild(dragBadgeElRef.current);
        dragBadgeElRef.current = null;
      }
    };
  }, []);

  // タグ階層ツリーと重みマップの作成（ピン留め最優先 -> ルート親タグ -> 子 -> 孫、同一階層はsort_order順）
  const tagTree = useMemo(() => buildTagTree(tags || [], { locale }), [tags, locale]);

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

  // Reorder Drag & Drop indicator state
  const [reorderDropTarget, setReorderDropTarget] = useState<{
    id: number;
    pos: 'before' | 'after';
  } | null>(null);
  const isDraggingMediaRef = useRef<boolean>(false);

  const [mediaContextMenu, setMediaContextMenu] = useState<MediaContextMenuState | null>(null);
  const [tagPickerPopover, setTagPickerPopover] = useState<TagPickerPopoverState | null>(null);
  const cardLongPressTimerRef = useRef<number | null>(null);
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const lastPointerTypeRef = useRef<string | null>(null);
  const activeTouchCardIdRef = useRef<number | null>(null);
  const lastTouchCardIdRef = useRef<number | null>(null);
  const lastTouchStartAtRef = useRef<number>(0);
  const longPressTriggeredRef = useRef<boolean>(false);
  const [tagContextMenu, setTagContextMenu] = useState<TagContextMenuState | null>(null);
  const tagLongPressTimerRef = useRef<number | null>(null);

  // アンマウント時に長押しタイマーを破棄
  useEffect(() => {
    return () => {
      if (cardLongPressTimerRef.current) window.clearTimeout(cardLongPressTimerRef.current);
      if (tagLongPressTimerRef.current) window.clearTimeout(tagLongPressTimerRef.current);
    };
  }, []);

  const handleOpenTagContextMenu = (
    e: React.MouseEvent | { clientX: number; clientY: number },
    tag: { id: number; name: string; color: string; parent_id?: number | null },
    file: MediaFileItem
  ) => {
    setMediaContextMenu(null);
    setTagPickerPopover(null);
    setTagContextMenu({
      mouseX: e.clientX,
      mouseY: e.clientY,
      tag,
      file,
    });
  };

  const handleTouchStartTagBadge = (
    e: React.TouchEvent,
    tag: { id: number; name: string; color: string; parent_id?: number | null },
    file: MediaFileItem
  ) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const clientX = touch.clientX;
    const clientY = touch.clientY;
    if (tagLongPressTimerRef.current) window.clearTimeout(tagLongPressTimerRef.current);
    tagLongPressTimerRef.current = window.setTimeout(() => {
      handleOpenTagContextMenu({ clientX, clientY }, tag, file);
    }, prefs.longPressMs);
  };

  const handleTouchEndTagBadge = () => {
    if (tagLongPressTimerRef.current) {
      window.clearTimeout(tagLongPressTimerRef.current);
      tagLongPressTimerRef.current = null;
    }
  };

  // iPad / タッチ長押し操作：Google Photos / Apple Photosスタイル
  // 長押し（350ms）でそのアイテムを選択し、直感的に「複数選択モード」を開始する！
  // 以後は他のカードを指先でポンポンと単押し（タップ）するだけで次々と複数選択・解除ができる。
  const cardTouchStartPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const enterSelectionModeFromLongPress = useCallback(
    (file: MediaFileItem) => {
      if (cardLongPressTimerRef.current) {
        window.clearTimeout(cardLongPressTimerRef.current);
        cardLongPressTimerRef.current = null;
      }

      // 指を離した瞬間のクリック（拡大ビュワー起動／即時解除）を確実に抑止
      suppressNextClickRef.current = true;
      setMediaContextMenu(null);
      setTagPickerPopover(null);

      if (longPressTriggeredRef.current) {
        return;
      }
      longPressTriggeredRef.current = true;

      // 触覚フィードバック (対応デバイス)
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(35);
        } catch {
          // ignore
        }
      }

      // 1. そのカードを選択状態にする
      const currentSelected = selectedIdsRef.current;
      if (!currentSelected.has(file.id)) {
        const next = new Set(currentSelected);
        next.add(file.id);
        onSetSelectedIds(next, file.id);
        onSetLastSelectedId?.(file.id);
      }

      // 2. 複数選択モード（単押し選択モード）を即座にONに昇格！
      onSetSelectionMode?.(true);
    },
    [onSetSelectedIds, onSetLastSelectedId, onSetSelectionMode]
  );

  const handleTouchStartCard = (file: MediaFileItem, e: React.TouchEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-select-btn], [data-fav-btn], [data-stack-btn]')) {
      return;
    }

    lastPointerTypeRef.current = 'touch';
    activeTouchCardIdRef.current = file.id;
    lastTouchCardIdRef.current = file.id;
    lastTouchStartAtRef.current = Date.now();
    longPressTriggeredRef.current = false;

    if (e.touches.length !== 1) {
      if (cardLongPressTimerRef.current) {
        window.clearTimeout(cardLongPressTimerRef.current);
        cardLongPressTimerRef.current = null;
      }
      return;
    }
    const touch = e.touches[0];
    const clientX = touch.clientX;
    const clientY = touch.clientY;
    cardTouchStartPosRef.current = { x: clientX, y: clientY };

    if (cardLongPressTimerRef.current) {
      window.clearTimeout(cardLongPressTimerRef.current);
    }

    cardLongPressTimerRef.current = window.setTimeout(() => {
      cardLongPressTimerRef.current = null;
      enterSelectionModeFromLongPress(file);
    }, prefs.longPressMs);
  };

  const handleTouchMoveCard = (e: React.TouchEvent) => {
    if (e.touches.length === 1 && cardLongPressTimerRef.current) {
      const dx = Math.abs(e.touches[0].clientX - cardTouchStartPosRef.current.x);
      const dy = Math.abs(e.touches[0].clientY - cardTouchStartPosRef.current.y);
      // スクロールで指が14px以上動いた場合は長押しをキャンセル
      if (dx > 14 || dy > 14) {
        window.clearTimeout(cardLongPressTimerRef.current);
        cardLongPressTimerRef.current = null;
      }
    }
  };

  const handleTouchEndOrMoveCard = () => {
    if (cardLongPressTimerRef.current) {
      window.clearTimeout(cardLongPressTimerRef.current);
      cardLongPressTimerRef.current = null;
    }
    activeTouchCardIdRef.current = null;
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      scheduleResetSuppressClick(400);
    }
  };

  const hasFiles = files.length > 0;

  useEffect(() => {
    const el = parentRef.current;
    const updateWidth = () => {
      if (el && el.clientWidth > 0) {
        setContainerWidth(el.clientWidth);
      } else if (typeof window !== 'undefined') {
        setContainerWidth(window.innerWidth);
      }
    };
    updateWidth();
    const ro = el ? new ResizeObserver(updateWidth) : null;
    if (el && ro) {
      ro.observe(el);
    }
    window.addEventListener('resize', updateWidth);
    window.addEventListener('orientationchange', updateWidth);
    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener('resize', updateWidth);
      window.removeEventListener('orientationchange', updateWidth);
    };
  }, [hasFiles]);

  type VirtualGridRow =
    | { type: 'header'; section: BookshelfSection }
    | { type: 'items'; items: MediaFileItem[]; keyPrefix: string; itemStartIndex: number };

  // Group files into virtual rows (either smart bookshelf section headers + rows, or flat rows)
  const rows = useMemo<VirtualGridRow[]>(() => {
    if (bookshelfSections && bookshelfSections.length > 0) {
      const result: VirtualGridRow[] = [];
      let itemOffset = 0;
      for (const sec of bookshelfSections) {
        result.push({ type: 'header', section: sec });
        for (let i = 0; i < sec.items.length; i += columns) {
          const slice = sec.items.slice(i, i + columns);
          result.push({
            type: 'items',
            items: slice,
            keyPrefix: `${sec.key}-r${i}`,
            itemStartIndex: itemOffset,
          });
          itemOffset += slice.length;
        }
      }
      return result;
    }

    const result: VirtualGridRow[] = [];
    for (let i = 0; i < files.length; i += columns) {
      const slice = files.slice(i, i + columns);
      result.push({
        type: 'items',
        items: slice,
        keyPrefix: `flat-${i}`,
        itemStartIndex: i,
      });
    }
    return result;
  }, [bookshelfSections, files, columns]);

  // Total virtual rows
  const totalVirtualRows = rows.length;

  const gap = gridMode === 'square' ? (containerWidth < 640 ? 3 : 4) : containerWidth < 640 ? 8 : 12;
  const padding = gridMode === 'square' ? (containerWidth < 640 ? 4 : 8) : containerWidth < 640 ? 8 : 16;
  const usableWidth = Math.max(120, containerWidth - padding * 2 - gap * (columns - 1));
  const cellWidth = Math.max(40, Math.floor(usableWidth / columns));

  const estimateRowHeight = (rowIndex: number) => {
    const row = rows[rowIndex];
    if (row?.type === 'header') {
      return rowIndex === 0 ? 44 : 52;
    }
    if (gridMode === 'square') {
      return cellWidth + gap;
    }
    const rowItems = row?.items || [];
    if (rowItems.length === 0) return Math.round(cellWidth * 0.75) + 52 + gap;
    let maxItemHeight = Math.round(cellWidth * 0.75);
    for (const item of rowItems) {
      const ratio = item.aspect_ratio > 0 ? item.aspect_ratio : 1;
      const clampedRatio = Math.max(0.55, Math.min(2.0, ratio));
      const itemImgHeight = Math.round(cellWidth / clampedRatio);
      if (itemImgHeight > maxItemHeight) {
        maxItemHeight = itemImgHeight;
      }
    }
    return maxItemHeight + 52 + gap;
  };

  const rowVirtualizer = useVirtualizer({
    count: totalVirtualRows,
    getScrollElement: () => parentRef.current,
    estimateSize: estimateRowHeight,
    overscan: 5, // 画面外の上下5行を常に先読みレンダリング
    getItemKey: (index) => {
      const row = rows[index];
      const prefix = queryKey ? `${queryKey}-` : '';
      if (row?.type === 'header') {
        return `${prefix}hdr-${row.section.key}`;
      }
      if (row && row.items[0]) {
        return `${prefix}row-${row.keyPrefix}-${row.items[0].id}`;
      }
      return `${prefix}idx-${index}`;
    },
  });

  const handleTimelineScrollToRow = useCallback(
    (rowIndex: number) => {
      rowVirtualizer.scrollToIndex(rowIndex, { align: 'start' });
    },
    [rowVirtualizer]
  );

  // 検索条件変更やメディア一覧リセット時の仮想スクロールキャッシュ完全破棄＆最上部スクロール同期
  const prevQueryKeyRef = useRef<string | undefined>(queryKey);
  const prevFirstIdRef = useRef<number | null>(files[0]?.id ?? null);

  useEffect(() => {
    const isQueryChanged = queryKey !== undefined && queryKey !== prevQueryKeyRef.current;
    const currentFirstId = files[0]?.id ?? null;
    const isFirstItemChanged =
      prevFirstIdRef.current !== null &&
      currentFirstId !== null &&
      prevFirstIdRef.current !== currentFirstId;

    if (isQueryChanged || isFirstItemChanged) {
      if (parentRef.current) {
        parentRef.current.scrollTop = 0;
      }
      rowVirtualizer.scrollToOffset(0);
      rowVirtualizer.measure();
    }

    prevQueryKeyRef.current = queryKey;
    prevFirstIdRef.current = currentFirstId;
  }, [queryKey, files, rowVirtualizer]);

  useEffect(() => {
    rowVirtualizer.measure();
  }, [columns, gridMode, containerWidth, bookshelfSections]);

  // リスト件数が減少した際にスクロール位置が仮想高さ外へ孤立して描画が途切れるのを防止
  useEffect(() => {
    if (parentRef.current) {
      const totalSize = rowVirtualizer.getTotalSize();
      if (parentRef.current.scrollTop > totalSize && totalSize > 0) {
        parentRef.current.scrollTop = 0;
        rowVirtualizer.scrollToOffset(0);
        rowVirtualizer.measure();
      }
    }
  }, [files.length]);

  const lastActivePreviewRef = useRef<{ id: number; stackId: number | null } | null>(null);
  const lastSyncedRowIndexRef = useRef<number>(-1);
  const lightboxFollowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lightboxFollowRafRef = useRef<number | null>(null);

  const cancelPendingLightboxFollow = useCallback(() => {
    if (lightboxFollowTimerRef.current !== null) {
      clearTimeout(lightboxFollowTimerRef.current);
      lightboxFollowTimerRef.current = null;
    }
    if (lightboxFollowRafRef.current !== null) {
      cancelAnimationFrame(lightboxFollowRafRef.current);
      lightboxFollowRafRef.current = null;
    }
  }, []);

  const syncGridToVirtualRow = useCallback(
    (targetRowIndex: number) => {
      const scrollEl = parentRef.current;
      if (!scrollEl || targetRowIndex < 0 || targetRowIndex >= rows.length) return;

      const isTargetVisible = () => {
        const vItem = rowVirtualizer.getVirtualItems().find((v) => v.index === targetRowIndex);
        if (!vItem) return false;
        return isVirtualRowVisibleInViewport({
          rowStart: vItem.start + padding,
          rowEnd: vItem.end + padding,
          scrollTop: scrollEl.scrollTop,
          viewportHeight: scrollEl.clientHeight,
        });
      };

      if (isTargetVisible()) return;
      rowVirtualizer.scrollToIndex(targetRowIndex, { align: 'center', behavior: 'auto' });

      if (lightboxFollowRafRef.current !== null) {
        cancelAnimationFrame(lightboxFollowRafRef.current);
      }
      lightboxFollowRafRef.current = requestAnimationFrame(() => {
        lightboxFollowRafRef.current = null;
        if (!parentRef.current) return;
        if (!isTargetVisible()) {
          rowVirtualizer.scrollToIndex(targetRowIndex, { align: 'center', behavior: 'auto' });
        }
      });
    },
    [rows.length, rowVirtualizer, padding]
  );

  useEffect(() => {
    if (activePreviewFileId != null) {
      const target = { id: activePreviewFileId, stackId: activePreviewStackId ?? null };
      lastActivePreviewRef.current = target;
      const targetRowIndex = findVirtualRowIndexForMedia(rows, target);
      if (targetRowIndex < 0) return;
      lastSyncedRowIndexRef.current = targetRowIndex;
      cancelPendingLightboxFollow();
      lightboxFollowTimerRef.current = setTimeout(() => {
        lightboxFollowTimerRef.current = null;
        syncGridToVirtualRow(targetRowIndex);
      }, 180);
      return;
    }

    if (lastActivePreviewRef.current !== null) {
      cancelPendingLightboxFollow();
      const lastTarget = lastActivePreviewRef.current;
      lastActivePreviewRef.current = null;
      let targetRowIndex = findVirtualRowIndexForMedia(rows, lastTarget);
      if (targetRowIndex < 0 && lastSyncedRowIndexRef.current >= 0 && rows.length > 0) {
        targetRowIndex = Math.min(lastSyncedRowIndexRef.current, rows.length - 1);
      }
      lastSyncedRowIndexRef.current = -1;
      if (targetRowIndex >= 0) {
        syncGridToVirtualRow(targetRowIndex);
      }
    }
  }, [
    activePreviewFileId,
    activePreviewStackId,
    rows,
    syncGridToVirtualRow,
    cancelPendingLightboxFollow,
  ]);

  useEffect(() => {
    return () => cancelPendingLightboxFollow();
  }, [cancelPendingLightboxFollow]);

  // 画面内に現在見えているアイテムのインデックス範囲（開始〜終了）を通知
  const virtualItems = rowVirtualizer.getVirtualItems();
  const firstRenderedIndex = virtualItems.length > 0 ? virtualItems[0].index : -1;
  const lastRenderedIndex = virtualItems.length > 0 ? virtualItems[virtualItems.length - 1].index : -1;
  const lastReportedRangeRef = useRef<{ start: number; end: number }>({ start: -1, end: -1 });

  // プログレッシブ・ページネーション追加読み込み（プリミティブ値依存でループを完全防止）
  useEffect(() => {
    if (!onLoadMore || !hasMore || isLoadingMore || isLoadingFiles) return;
    if (lastRenderedIndex < 0 || rows.length === 0) return;
    if (lastRenderedIndex >= rows.length - 5) {
      onLoadMore();
    }
  }, [lastRenderedIndex, rows.length, hasMore, isLoadingMore, isLoadingFiles, onLoadMore]);

  useEffect(() => {
    if (!onVisibleRangeChange) return;
    let nextStart = 0;
    let nextEnd = 0;
    if (files.length > 0 && firstRenderedIndex >= 0 && lastRenderedIndex >= firstRenderedIndex) {
      let minIdx = Infinity;
      let maxIdx = 0;
      for (let idx = firstRenderedIndex; idx <= lastRenderedIndex; idx++) {
        const r = rows[idx];
        if (r?.type === 'items' && r.items.length > 0) {
          if (r.itemStartIndex + 1 < minIdx) minIdx = r.itemStartIndex + 1;
          if (r.itemStartIndex + r.items.length > maxIdx) maxIdx = r.itemStartIndex + r.items.length;
        }
      }
      if (minIdx === Infinity) {
        nextStart = 1;
        nextEnd = Math.min(files.length, columns);
      } else {
        nextStart = minIdx;
        nextEnd = Math.min(files.length, maxIdx);
      }
    }
    if (
      lastReportedRangeRef.current.start !== nextStart ||
      lastReportedRangeRef.current.end !== nextEnd
    ) {
      lastReportedRangeRef.current = { start: nextStart, end: nextEnd };
      onVisibleRangeChange(nextStart, nextEnd);
    }
  }, [firstRenderedIndex, lastRenderedIndex, rows, columns, files.length, onVisibleRangeChange]);

  // 表示領域の前後のサムネイルURLをバックグラウンドプリロード
  useEffect(() => {
    if (firstRenderedIndex < 0 || lastRenderedIndex < firstRenderedIndex || rows.length === 0) return;

    // 現在表示されている行の前後2〜3行（約30〜40個のアイテム）を抽出
    const preloadStartRow = Math.max(0, firstRenderedIndex - 3);
    const preloadEndRow = Math.min(rows.length - 1, lastRenderedIndex + 4);

    const urlsToPreload: string[] = [];

    for (let r = preloadStartRow; r <= preloadEndRow; r++) {
      // 画面内（すでにレンダリング中）の行はスキップ
      if (r >= firstRenderedIndex && r <= lastRenderedIndex) continue;

      const row = rows[r];
      if (!row || row.type !== 'items') continue;

      for (const item of row.items) {
        const version = item.thumb_version || item._thumbTimestamp || 0;
        const rot = item.rotation || 0;
        const queryStr = version || rot ? `?v=${version}&r=${rot}` : '';
        const thumbUrl = item._mockThumbUrl
          ? item._mockThumbUrl
          : item.thumbnail_path
          ? `/thumbnails/${item.thumbnail_path}${queryStr}`
          : item.content_hash
          ? `/thumbnails/${item.content_hash}.webp${queryStr}`
          : `/api/media/${item.id}/thumbnail${queryStr}`;

        urlsToPreload.push(thumbUrl);
      }
    }

    if (urlsToPreload.length === 0) return;

    // アイドル時または少し間引いて画像オブジェクトを生成（ディスクI/Oのスパイクを防止）
    const timer = setTimeout(() => {
      const maxPreload = 30; // 1度にプリロードする上限数
      for (let i = 0; i < Math.min(urlsToPreload.length, maxPreload); i++) {
        const img = new Image();
        img.decoding = 'async';
        img.src = urlsToPreload[i];
      }
    }, 40);

    return () => clearTimeout(timer);
  }, [firstRenderedIndex, lastRenderedIndex, rows]);

  // Start HTML5 Drag of 1 or multiple selected media items to Sidebar Tags
  const handleCardDragStart = (e: React.DragEvent<HTMLElement>, file: MediaFileItem) => {
    clearHoverPreview();
    // 矩形選択中・選択枠表示中はタグDnDを抑制
    if (marqueeActiveRef.current || marquee) {
      e.preventDefault();
      return;
    }

    isDraggingMediaRef.current = true;
    let draggedIds: number[];
    if (selectedIds.has(file.id) && selectedIds.size > 0) {
      draggedIds = Array.from(selectedIds);
    } else {
      draggedIds = [file.id];
      const next = new Set(selectedIds);
      next.add(file.id);
      onSetSelectedIds(next, file.id);
      onSetLastSelectedId?.(file.id);
    }

    e.dataTransfer.effectAllowed = 'copyMove';
    e.dataTransfer.setData('application/x-allusion-media', JSON.stringify(draggedIds));
    e.dataTransfer.setData('text/plain', t('grid.dragCount', { count: draggedIds.length }));

    // Create custom floating drag preview badge
    const badge = document.createElement('div');
    badge.style.position = 'fixed';
    badge.style.top = '-1000px';
    badge.style.left = '-1000px';
    badge.style.padding = '8px 14px';
    badge.style.borderRadius = '12px';
    badge.style.background = 'linear-gradient(135deg, #2563eb, #7c3aed)';
    badge.style.color = '#ffffff';
    badge.style.fontWeight = '700';
    badge.style.fontSize = '13px';
    badge.style.boxShadow = '0 10px 25px rgba(0,0,0,0.5)';
    badge.style.border = '1px solid rgba(255,255,255,0.25)';
    badge.style.zIndex = '9999';
    badge.innerText = isCustomOrder
      ? t('grid.dragReorder', { count: draggedIds.length })
      : t('grid.dragMoveToTag', { count: draggedIds.length });
    if (dragBadgeTimerRef.current) {
      clearTimeout(dragBadgeTimerRef.current);
      dragBadgeTimerRef.current = null;
    }
    if (dragBadgeElRef.current?.parentNode) {
      dragBadgeElRef.current.parentNode.removeChild(dragBadgeElRef.current);
      dragBadgeElRef.current = null;
    }
    document.body.appendChild(badge);
    dragBadgeElRef.current = badge;
    e.dataTransfer.setDragImage(badge, 20, 20);
    dragBadgeTimerRef.current = setTimeout(() => {
      if (badge.parentNode) badge.parentNode.removeChild(badge);
      if (dragBadgeElRef.current === badge) dragBadgeElRef.current = null;
      dragBadgeTimerRef.current = null;
    }, 0);

    onDragMediaChange?.(draggedIds);
  };

  const handleCardDragEnd = () => {
    isDraggingMediaRef.current = false;
    setReorderDropTarget(null);
    onDragMediaChange?.([]);
  };

  const handleCardDragOver = (e: React.DragEvent<HTMLElement>, file: MediaFileItem) => {
    if (!isCustomOrder) return;
    const types = Array.from(e.dataTransfer.types);
    if (!types.includes('application/x-allusion-media')) return;

    e.preventDefault();
    e.stopPropagation();

    const rect = e.currentTarget.getBoundingClientRect();
    const isLeftHalf = e.clientX - rect.left < rect.width / 2;
    const pos: 'before' | 'after' = isLeftHalf ? 'before' : 'after';

    if (!reorderDropTarget || reorderDropTarget.id !== file.id || reorderDropTarget.pos !== pos) {
      setReorderDropTarget({ id: file.id, pos });
    }
  };

  const handleCardDragLeave = (e: React.DragEvent<HTMLElement>, file: MediaFileItem) => {
    if (e.currentTarget.contains(e.relatedTarget as Node)) return;
    if (reorderDropTarget?.id === file.id) {
      setReorderDropTarget(null);
    }
  };

  const handleCardDrop = (e: React.DragEvent<HTMLElement>, file: MediaFileItem) => {
    if (!isCustomOrder) return;
    const raw = e.dataTransfer.getData('application/x-allusion-media');
    if (!raw) return;

    e.preventDefault();
    e.stopPropagation();
    const currentTarget = reorderDropTarget;
    setReorderDropTarget(null);
    handleCardDragEnd();

    try {
      const movedIds: number[] = JSON.parse(raw);
      if (Array.isArray(movedIds) && movedIds.length > 0) {
        const rect = e.currentTarget.getBoundingClientRect();
        const pos =
          currentTarget?.id === file.id
            ? currentTarget.pos
            : e.clientX - rect.left < rect.width / 2
              ? 'before'
              : 'after';
        onReorderMedia?.(movedIds, file.id, pos);
      }
    } catch (err) {
      console.warn('[DnD] Drop parse error:', err);
    }
  };

  // Window listeners for wheel scrolling while dragging media items (HTML5 DnD blocks native wheel)
  useEffect(() => {
    const handleMediaDragWheel = (e: WheelEvent) => {
      if (!isDraggingMediaRef.current) return;
      const container = parentRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        container.scrollTop += e.deltaY;
      }
    };

    const handleMediaDragCleanup = () => {
      isDraggingMediaRef.current = false;
    };

    window.addEventListener('wheel', handleMediaDragWheel, { passive: true });
    window.addEventListener('dragend', handleMediaDragCleanup);
    window.addEventListener('drop', handleMediaDragCleanup);

    return () => {
      window.removeEventListener('wheel', handleMediaDragWheel);
      window.removeEventListener('dragend', handleMediaDragCleanup);
      window.removeEventListener('drop', handleMediaDragCleanup);
    };
  }, []);

  // Smooth & Mild Mouse Wheel Scrolling for PC (Dampen aggressive wheel jump to ~0.55x)
  useEffect(() => {
    const el = parentRef.current;
    if (!el) return;

    const handleWheelScroll = (e: WheelEvent) => {
      // Leave to special drag handlers when dragging or marquee selection
      if (marqueeActiveRef.current || isDraggingMediaRef.current) return;
      if (e.ctrlKey) return;
      if (e.deltaY === 0) return;

      // Detect mouse wheel notched jump (deltaMode != 0 or step >= 30px)
      // Preserves smooth high-precision trackpad & touch gestures
      const isMouseWheelStep = e.deltaMode !== 0 || Math.abs(e.deltaY) >= 30;
      if (isMouseWheelStep) {
        e.preventDefault();
        const factor = 0.55;
        const baseDelta = e.deltaMode === 1 ? e.deltaY * 36 : e.deltaY;
        el.scrollTop += baseDelta * factor;
      }
    };

    el.addEventListener('wheel', handleWheelScroll, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheelScroll);
    };
  }, []);

  // iPad 2-finger pinch gesture to zoom columns dynamically (non-passive 2-finger guard preserves 1-finger native inertia scroll)
  useEffect(() => {
    const el = parentRef.current;
    if (!el) return;

    const triggerPinchHud = (nextCols: number) => {
      setPinchColumnHud(nextCols);
      if (pinchHudTimerRef.current) clearTimeout(pinchHudTimerRef.current);
      pinchHudTimerRef.current = setTimeout(() => {
        setPinchColumnHud(null);
      }, 700);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        pinchDistanceRef.current = Math.hypot(dx, dy);
      } else {
        pinchDistanceRef.current = null;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && pinchDistanceRef.current !== null) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        const delta = dist - pinchDistanceRef.current;
        if (Math.abs(delta) > 48) {
          if (delta > 0 && columns > 2) {
            const next = columns - 1;
            onColumnsChange(next);
            triggerPinchHud(next);
          } else if (delta < 0 && columns < 10) {
            const next = columns + 1;
            onColumnsChange(next);
            triggerPinchHud(next);
          }
          pinchDistanceRef.current = dist;
        }
      }
    };

    const onTouchEndOrCancel = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        pinchDistanceRef.current = null;
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEndOrCancel, { passive: true });
    el.addEventListener('touchcancel', onTouchEndOrCancel, { passive: true });

    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEndOrCancel);
      el.removeEventListener('touchcancel', onTouchEndOrCancel);
    };
  }, [columns, onColumnsChange, files.length, isLoadingFiles]);

  const handleCardContextMenu = useCallback(
    (e: React.MouseEvent<HTMLElement>, file: MediaFileItem) => {
      e.preventDefault();
      e.stopPropagation();
      clearHoverPreview();
      if (
        shouldTreatContextMenuAsTouchLongPress({
          fileId: file.id,
          lastPointerType: lastPointerTypeRef.current,
          activeTouchFileId: activeTouchCardIdRef.current,
          lastTouchFileId: lastTouchCardIdRef.current,
          lastTouchStartAt: lastTouchStartAtRef.current,
          now: Date.now(),
        })
      ) {
        enterSelectionModeFromLongPress(file);
        scheduleResetSuppressClick(450);
        return;
      }
      if (!selectedIds.has(file.id) && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        onSetSelectedIds(new Set([file.id]), file.id);
        onSetLastSelectedId?.(file.id);
      }
      setMediaContextMenu({
        mouseX: e.clientX,
        mouseY: e.clientY,
        media: file,
      });
      setTagPickerPopover(null);
    },
    [
      selectedIds,
      onSetSelectedIds,
      onSetLastSelectedId,
      clearHoverPreview,
      enterSelectionModeFromLongPress,
      scheduleResetSuppressClick,
    ]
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
    return (
      <div className="flex-1 overflow-hidden p-4">
        <div
          className="grid gap-3"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: Math.min(24, columns * 4) }).map((_, i) => (
            <div key={i} className="animate-pulse flex flex-col gap-2">
              <div
                className="w-full rounded-xl bg-bg-surface border border-border-default"
                style={{ aspectRatio: gridMode === 'square' ? '1 / 1' : '4 / 3' }}
              />
              {gridMode === 'aspect' && <div className="h-3.5 bg-bg-surface/70 rounded w-2/3 mx-1" />}
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (files.length === 0) {
    return (
      <div
        onClick={handleBackgroundClick}
        className="flex-1 flex flex-col items-center justify-center text-text-secondary p-8 text-center"
      >
        <div className="w-16 h-16 rounded-2xl bg-bg-surface border border-border-default flex items-center justify-center mb-4 shadow-sm">
          <ImageIcon className="w-8 h-8 text-text-secondary" />
        </div>
        <p className="text-base font-medium text-text-primary mb-1">{t('grid.emptyTitle')}</p>
        <p className="text-xs text-text-secondary max-w-md leading-relaxed">
          {t('grid.emptyDesc')}
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 relative min-h-0 flex overflow-hidden">
      {pinchColumnHud !== null && (
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-full bg-black/80 backdrop-blur-md border border-white/15 text-xs font-bold text-white shadow-xl">
          {t('grid.pinchColumnsHud', { count: pinchColumnHud })}
        </div>
      )}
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
        {rowVirtualizer.getVirtualItems().map((virtualRow) => {
          const row = rows[virtualRow.index];
          if (row?.type === 'header') {
            const sec = row.section;
            return (
              <div
                key={virtualRow.key}
                data-index={virtualRow.index}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: `${virtualRow.size}px`,
                  transform: `translateY(${virtualRow.start}px)`,
                  paddingTop: virtualRow.index === 0 ? '2px' : '10px',
                  paddingBottom: '4px',
                }}
                className="flex items-center"
              >
                <div className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-bg-surface border border-border-default shadow-xs">
                  <button
                    type="button"
                    disabled={sec.isUnassigned || !onClickBookshelfHeader}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!sec.isUnassigned) onClickBookshelfHeader?.(sec);
                    }}
                    title={
                      sec.isUnassigned
                        ? sec.title
                        : t('grid.filterSectionTitle', { title: sec.title })
                    }
                    className={`flex items-center gap-2 min-w-0 text-left ${
                      sec.isUnassigned || !onClickBookshelfHeader
                        ? 'cursor-default'
                        : 'hover:text-rose-200 cursor-pointer'
                    }`}
                  >
                    <BookOpen
                      className={`w-4 h-4 shrink-0 ${
                        sec.isUnassigned ? 'text-text-muted' : 'text-rose-400'
                      }`}
                    />
                    <span className="text-xs sm:text-sm font-bold text-text-primary truncate">
                      {sec.title}
                    </span>
                    {sec.subtitle && (
                      <span className="text-[11px] text-text-secondary truncate hidden sm:inline">
                        {locale === 'ja' ? `（${sec.subtitle}）` : `(${sec.subtitle})`}
                      </span>
                    )}
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {sec.favoriteCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/35 text-[10px] font-bold flex items-center gap-0.5 tabular-nums-ui">
                        <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                        <span>{sec.favoriteCount}</span>
                      </span>
                    )}
                    <span className="px-2 py-0.5 rounded-full bg-bg-raised text-text-primary border border-border-subtle text-[11px] font-mono font-bold tabular-nums-ui">
                      {t('grid.booksCount', { count: sec.count })}
                    </span>
                  </div>
                </div>
              </div>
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
                Array.from({ length: columns }).map((_, cIdx) => (
                  <div
                    key={`skeleton-${virtualRow.index}-${cIdx}`}
                    className="animate-pulse flex flex-col gap-2 rounded-lg overflow-hidden"
                  >
                    <div
                      className="w-full rounded-lg bg-zinc-800/40 border border-zinc-800"
                      style={{
                        aspectRatio: gridMode === 'square' ? '1 / 1' : '4 / 3',
                      }}
                    />
                    {gridMode === 'aspect' && (
                      <div className="h-3.5 bg-zinc-800/30 rounded w-2/3 mx-1" />
                    )}
                  </div>
                ))
              ) : (
                rowItems.map((file) => {
                  const isSelected = selectedIds.has(file.id);
                  const displayName = file.original_name || file.filename;
                  const itemAspectRatio =
                    gridMode === 'square'
                      ? '1 / 1'
                      : `${file.aspect_ratio || (file.width && file.height ? file.width / file.height : 1)}`;
                  // カード下部のタグ並び順を階層ツリー重み順（親タグ優先）にソート
                  const sortedFileTags = getSortedCardTags(file.tags);

                  const isCardHovered = hoveredVideoId === file.id;
                  const isStack = collapseStacks && Boolean(file.stack_id) && (file.stack_count || 1) > 1;
                  const isStackScrubbing = isStack && stackScrubState?.fileId === file.id;
                  const displayFile = isStackScrubbing && stackScrubState.activeFile ? stackScrubState.activeFile : file;

                  return (
                    <div
                      key={file.id}
                      data-file-id={file.id}
                      data-media-card="true"
                      draggable={!marquee && (isCustomOrder || isSelected)}
                      onPointerDown={(e) => {
                        lastPointerTypeRef.current = e.pointerType || null;
                      }}
                      onPointerEnter={(e) => {
                        if (!marquee && !mediaContextMenu && !tagPickerPopover && !tagContextMenu) {
                          handleCardPointerEnter(file, e);
                        }
                      }}
                      onPointerLeave={() => {
                        handleCardPointerLeave(file.id);
                      }}
                      onMouseEnter={() => {
                        handleCardMouseEnter(file);
                      }}
                      onMouseMove={(e) => {
                        handleStackCardMouseMove(file, e);
                      }}
                      onMouseLeave={() => {
                        handleCardMouseLeave(file.id);
                      }}
                      onDragStart={(e) => handleCardDragStart(e, file)}
                      onDragEnd={handleCardDragEnd}
                      onDragOver={(e) => handleCardDragOver(e, file)}
                      onDragLeave={(e) => handleCardDragLeave(e, file)}
                      onDrop={(e) => handleCardDrop(e, file)}
                      onContextMenu={(e) => handleCardContextMenu(e, file)}
                      onTouchStart={(e) => {
                        handleTouchStartCard(file, e);
                        handleStackTouchStart(file, e);
                      }}
                      onTouchMove={handleTouchMoveCard}
                      onTouchEnd={(e) => {
                        handleTouchEndOrMoveCard();
                        handleStackTouchEnd(file, e);
                      }}
                      onTouchCancel={handleTouchEndOrMoveCard}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (suppressNextClickRef.current || consumeDidScrollDuringPointer()) {
                          return;
                        }
                        if (e.shiftKey) e.preventDefault();
                        if (selectionMode || selectedIds.size > 0 || e.shiftKey || e.metaKey || e.ctrlKey) {
                          onToggleSelect(file.id, e.shiftKey);
                        } else {
                          // リストからクリック/タップした際は、パラパラめくり中の途中画像ではなく、常に1枚目（代表カバー）を開く
                          setStackScrubState(null);
                          onOpenPreview(file);
                        }
                      }}
                      style={{
                        WebkitTouchCallout: 'none',
                        WebkitUserSelect: 'none',
                        userSelect: 'none',
                      }}
                      className={`group relative transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] duration-150 ${
                        isCustomOrder || isSelected ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                      } ${
                        gridMode === 'square'
                          ? 'rounded-md bg-bg-sunken'
                          : 'rounded-xl bg-bg-surface border border-border-default flex flex-col justify-between p-1.5'
                      } ${
                        isSelected
                          ? 'ring-2 ring-accent-solid ring-offset-1 ring-offset-bg-canvas'
                          : isStack
                          ? 'shadow-[3px_-3px_0_0_#18181c,3px_-3px_0_1px_rgba(99,102,241,0.5)] ring-1 ring-indigo-500/60 hover:ring-indigo-400'
                          : file.stack_id
                          ? 'ring-1 ring-indigo-500/40 hover:ring-indigo-400'
                          : 'hover:border-border-strong'
                      }`}
                    >
                      {/* Visual Drop Reorder Insertion Indicator */}
                      {isCustomOrder && reorderDropTarget?.id === file.id && (
                        <div
                          className={`absolute top-0 bottom-0 z-30 pointer-events-none transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                            reorderDropTarget.pos === 'before'
                              ? '-left-1 w-1.5 bg-accent-solid shadow-[0_0_12px_rgba(59,130,246,0.9)] rounded-full'
                              : '-right-1 w-1.5 bg-accent-solid shadow-[0_0_12px_rgba(59,130,246,0.9)] rounded-full'
                          }`}
                        />
                      )}

                      {/* Thumbnail Container */}
                      <div
                        className={`relative w-full overflow-hidden outline outline-1 -outline-offset-1 outline-white/10 ${
                          gridMode === 'square'
                            ? 'aspect-square rounded-md'
                            : 'flex items-center justify-center bg-bg-sunken rounded-md'
                        }`}
                        style={
                          gridMode === 'aspect'
                            ? {
                                height: `${Math.round(
                                  cellWidth / Math.max(0.55, Math.min(2.0, file.aspect_ratio || 1))
                                )}px`,
                              }
                            : undefined
                        }
                      >
                        <GridThumbnailImage
                          file={displayFile}
                          isFastScrolling={isFastScrolling}
                          aspectRatio={itemAspectRatio}
                          className={`w-full h-full transition-opacity duration-150 ${
                            gridMode === 'square'
                              ? 'object-cover group-hover:scale-[1.03]'
                              : 'object-contain'
                          } ${isSelected ? 'scale-95 opacity-85' : ''}`}
                          isSelected={isSelected}
                          isHovered={isCardHovered}
                        />

                        {/* Subtle top/bottom gradient overlay */}
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />

                        {/* Stack (Series / Variations) Badge (パラパラめくり中はリアルタイムで 1/5, 2/5 表示) */}
                        {Boolean(file.stack_id) && (
                          <button
                            type="button"
                            data-stack-btn="true"
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenStackManager?.(file);
                            }}
                            title={t('grid.stackBadgeTitle', { count: file.stack_count || 1 })}
                            className={`absolute top-1.5 left-1.5 px-2 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-1 shadow-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] z-10 cursor-pointer ${
                              isStackScrubbing
                                ? 'bg-indigo-600 text-white ring-1 ring-indigo-400 scale-105 shadow-indigo-500/40'
                                : 'bg-indigo-950/90 hover:bg-indigo-600 text-indigo-200 hover:text-white border border-indigo-400/50'
                            }`}
                          >
                            <Layers className="w-3.5 h-3.5 text-indigo-300" />
                            <span>
                              {isStackScrubbing
                                ? `${stackScrubState.activeIndex + 1}/${stackScrubState.totalCount}`
                                : file.stack_count || 1}
                            </span>
                          </button>
                        )}

                        {/* Animation Badge (GIF / Animated WebP) */}
                        {(Boolean(file.is_animated) || file.ext === '.gif') && !file.stack_id && (
                          <div
                            className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-emerald-950/90 text-emerald-300 border border-emerald-500/40 text-[9px] font-bold shadow-xs flex items-center gap-1 z-10 select-none pointer-events-none"
                            title={file.ext === '.gif' ? t('grid.gifAnim') : t('grid.webpAnim')}
                          >
                            <Sparkles className="w-2.5 h-2.5 text-emerald-400" />
                            <span>{file.ext === '.gif' ? 'GIF' : 'ANIM'}</span>
                          </div>
                        )}

                        {/* PDF Badge */}
                        {file.media_type === 'pdf' && !file.stack_id && (
                          <div
                            className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-rose-950/90 text-rose-200 border border-rose-500/40 text-[9px] font-bold shadow-xs flex items-center gap-1 z-10 select-none pointer-events-none"
                            title={file.page_count ? t('grid.pdfPagesTitle', { count: file.page_count }) : t('grid.pdfDocTitle')}
                          >
                            <FileText className="w-2.5 h-2.5 text-rose-400" />
                            <span>
                              {typeof file.volume_number === 'number' && Number.isFinite(file.volume_number)
                                ? t('grid.volumeLabel', {
                                    vol: file.volume_number,
                                    pages: file.page_count && file.page_count > 0 ? ` · ${file.page_count}P` : '',
                                  })
                                : file.page_count && file.page_count > 0
                                ? `PDF · ${file.page_count}P`
                                : 'PDF'}
                            </span>
                          </div>
                        )}

                        {/* Stack Scrubbing Progress Bar (パラパラめくり中の進行度バー) */}
                        {isStack && isStackScrubbing && (
                          <div className="absolute bottom-0 inset-x-0 h-1 bg-black/70 z-20 overflow-hidden flex pointer-events-none">
                            {Array.from({ length: stackScrubState.totalCount }).map((_, idx) => (
                              <div
                                key={idx}
                                className={`flex-1 h-full border-r border-black/30 transition-colors ${
                                  idx === stackScrubState.activeIndex
                                    ? 'bg-indigo-400'
                                    : idx < stackScrubState.activeIndex
                                    ? 'bg-indigo-600/70'
                                    : 'bg-white/20'
                                }`}
                              />
                            ))}
                          </div>
                        )}

                        {/* Direct Drag Handle */}
                        <div
                          data-drag-handle="true"
                          draggable={true}
                          onDragStart={(e) => {
                            e.stopPropagation();
                            handleCardDragStart(e, file);
                          }}
                          onDragEnd={(e) => {
                            e.stopPropagation();
                            handleCardDragEnd();
                          }}
                          onClick={(e) => e.stopPropagation()}
                          title={
                            isSelected
                              ? t('grid.dragSelectedTitle', { count: selectedIds.size })
                              : t('grid.dragSingleTitle')
                          }
                          className={`absolute top-1.5 ${
                            file.stack_id ? 'left-14' : 'left-1.5'
                          } px-1.5 py-1 rounded-md bg-black/75 hover:bg-blue-600 text-white text-[10px] font-semibold flex items-center gap-1 cursor-grab active:cursor-grabbing transition-opacity z-10 ${
                            isSelected
                              ? 'opacity-100 bg-blue-600/90 shadow-md'
                              : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          <GripHorizontal className="w-3.5 h-3.5" />
                          {isSelected && selectedIds.size > 1 && (
                            <span>{t('grid.moveCountLabel', { count: selectedIds.size })}</span>
                          )}
                        </div>

                        {/* Selection Checkbox Button */}
                        <button
                          type="button"
                          data-select-btn="true"
                          aria-pressed={isSelected}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (e.shiftKey) e.preventDefault();
                            onToggleSelect(file.id, e.shiftKey);
                          }}
                          aria-label={isSelected ? t('grid.deselectAria') : t('grid.selectAria')}
                          className={`absolute top-1.5 right-1.5 w-7 h-7 rounded-full flex items-center justify-center transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] z-10 cursor-pointer ${
                            isSelected
                              ? 'bg-accent-solid text-white shadow-md scale-105'
                              : selectionMode
                              ? 'bg-black/70 text-white/90 border border-white/50'
                              : 'bg-black/55 text-white/85 border border-white/30 opacity-85 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100'
                          }`}
                        >
                          <Check className="w-4 h-4 stroke-[2.5]" />
                        </button>

                        {/* Favorite Star Button (0ms Optimistic toggle) */}
                        <button
                          type="button"
                          data-fav-btn="true"
                          aria-pressed={Boolean(file.is_favorite)}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavorite?.(file.id, !Boolean(file.is_favorite));
                          }}
                          aria-label={file.is_favorite ? t('grid.unfavAria') : t('grid.favAria')}
                          title={file.is_favorite ? t('grid.unfavAria') : t('grid.favAria')}
                          className={`absolute top-1.5 right-9.5 w-7 h-7 rounded-full flex items-center justify-center transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] z-10 cursor-pointer ${
                            file.is_favorite
                              ? 'bg-black/70 text-amber-400 shadow-md scale-105'
                              : 'bg-black/55 text-white/75 hover:text-amber-300 border border-white/25 opacity-85 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100'
                          }`}
                        >
                          <Star
                            className={`w-3.5 h-3.5 transition-transform active:scale-125 ${
                              file.is_favorite
                                ? 'text-amber-400 fill-amber-400 scale-110'
                                : 'text-text-secondary hover:text-amber-300'
                            }`}
                          />
                        </button>

                        {/* Rating Star Badge */}
                        {file.rating > 0 && (
                          <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-amber-400 flex items-center gap-0.5 tabular-nums-ui">
                            <Star className="w-2.5 h-2.5 fill-amber-400" />
                            <span>{file.rating}</span>
                          </div>
                        )}

                        {/* Tag Color Badges in Square Mode */}
                        {gridMode === 'square' && sortedFileTags.length > 0 && (
                          <div
                            className="absolute bottom-1.5 left-1.5 flex items-center gap-1 max-w-[75%] overflow-hidden z-10"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {sortedFileTags.slice(0, 4).map((tagItem) => (
                              <button
                                key={tagItem.id}
                                type="button"
                                title={t('grid.tagChipTitle', { name: tagItem.name })}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleIncludeTag?.(tagItem.id, e.shiftKey || e.ctrlKey || e.metaKey);
                                }}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleOpenTagContextMenu(e, tagItem, file);
                                }}
                                onTouchStart={(e) => handleTouchStartTagBadge(e, tagItem, file)}
                                onTouchEnd={handleTouchEndTagBadge}
                                onTouchMove={handleTouchEndTagBadge}
                                onTouchCancel={handleTouchEndTagBadge}
                                className={`px-1.5 py-0.2 rounded text-[10px] font-medium shadow-xs truncate max-w-[72px] cursor-pointer hover:brightness-125 hover:scale-105 active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${getColorVisibilityClass(
                                  tagItem.color
                                )}`}
                                style={{
                                  backgroundColor: `${tagItem.color}dd`,
                                  color: isLightColor(tagItem.color) ? '#09090b' : '#ffffff',
                                }}
                              >
                                {tagItem.name}
                              </button>
                            ))}
                            {sortedFileTags.length > 4 && (
                              <span className="px-1 rounded bg-black/80 text-[10px] text-text-secondary tabular-nums-ui">
                                +{sortedFileTags.length - 4}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Allusion Aspect Mode Footer (Filename + Tag Badges) */}
                      {gridMode === 'aspect' && (
                        <div className="pt-1.5 px-1 flex flex-col gap-1 min-w-0">
                          <div className="flex items-center justify-between gap-1 text-[11px] text-text-primary min-w-0">
                            <span className="truncate font-medium min-w-0" title={displayName}>
                              {displayName}
                            </span>
                            {file.media_type === 'video' ? (
                              <span className="text-[10px] text-text-muted shrink-0">
                                <Film className="w-3 h-3 inline text-purple-400" />
                              </span>
                            ) : (
                              <span className="text-[10px] text-text-muted font-mono tabular-nums-ui shrink-0 max-lg:hidden portrait:hidden">
                                {file.width}×{file.height}
                              </span>
                            )}
                          </div>
                          <div
                            className="flex items-center gap-1 overflow-x-auto no-scrollbar min-h-[18px]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {sortedFileTags.length > 0 ? (
                              sortedFileTags.map((tagItem) => (
                                <button
                                  key={tagItem.id}
                                  type="button"
                                  title={t('grid.tagChipTitle', { name: tagItem.name })}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleIncludeTag?.(tagItem.id, e.shiftKey || e.ctrlKey || e.metaKey);
                                  }}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    handleOpenTagContextMenu(e, tagItem, file);
                                  }}
                                  onTouchStart={(e) => handleTouchStartTagBadge(e, tagItem, file)}
                                  onTouchEnd={handleTouchEndTagBadge}
                                  onTouchMove={handleTouchEndTagBadge}
                                  onTouchCancel={handleTouchEndTagBadge}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 leading-none cursor-pointer hover:brightness-125 hover:scale-105 active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${getColorVisibilityClass(
                                    tagItem.color
                                  )}`}
                                  style={{
                                    backgroundColor: `${tagItem.color}cc`,
                                    color: isLightColor(tagItem.color) ? '#09090b' : '#ffffff',
                                  }}
                                >
                                  #{tagItem.name}
                                </button>
                              ))
                            ) : (
                              <span className="text-[10px] text-text-muted italic">{t('grid.untagged')}</span>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          );
        })}
      </div>



      {/* Rubber-band Marquee Selection Box Overlay */}
      {marquee && (
        <div
          className="fixed pointer-events-none z-50 bg-blue-500/20 border-2 border-blue-400 rounded-sm shadow-lg"
          style={{
            left: `${Math.min(marquee.startX, marquee.currentX)}px`,
            top: `${Math.min(marquee.startY, marquee.currentY)}px`,
            width: `${Math.abs(marquee.currentX - marquee.startX)}px`,
            height: `${Math.abs(marquee.currentY - marquee.startY)}px`,
          }}
        >
          <div className="absolute -top-6 left-0 px-2 py-0.5 rounded bg-blue-600 text-white text-[11px] font-bold shadow whitespace-nowrap">
            {t('grid.selectedCountBadge', { count: selectedIds.size })}
          </div>
        </div>
      )}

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
          collapseStacks && resolvedHoverPreview && stackScrubState?.fileId === resolvedHoverPreview.file.id
            ? stackScrubState.activeFile
            : undefined
        }
        stackBadge={
          collapseStacks && resolvedHoverPreview && stackScrubState?.fileId === resolvedHoverPreview.file.id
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
