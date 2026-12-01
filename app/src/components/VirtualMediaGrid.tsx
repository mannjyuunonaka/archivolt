import React, { useRef, useState, useEffect, useMemo, useCallback } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Play,
  Check,
  Star,
  Film,
  Image as ImageIcon,
  GripHorizontal,
  Eye,
  Tag as TagIcon,
  X,
  Search,
  RefreshCw,
  Crop,
  Plus,
  Ban,
  Edit3,
  Layers,
  Sparkles,
  FileText,
} from 'lucide-react';
import type { MediaFileItem, TagItem, TagTreeNode } from '../types.ts';
import { buildTagTree } from './Sidebar.tsx';
import { isLightColor, getColorVisibilityClass } from '../constants/tagColors.ts';
import { getStackCache, setStackCache, subscribeStackCache } from '../utils/stackCache.ts';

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
  onToggleFileTag?: (fileId: number, tagId: number, hasTag: boolean) => Promise<void>;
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
}

interface MarqueeBox {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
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
    : `/api/files/${file.id}/thumbnail${queryStr}`;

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
}) => {
  const parentRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024
  );
  const pinchDistanceRef = useRef<number | null>(null);

  // スクロール速度判定（ハイブリッド・プリロード: 高速ジャンプ時のみ保留、通常〜中速は先行ロード）
  const [isFastScrolling, setIsFastScrolling] = useState<boolean>(false);
  const lastScrollTimeRef = useRef<number>(Date.now());
  const lastScrollTopRef = useRef<number>(0);
  const scrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 動画ホバー時のアニメーションWebPプレビュー制御（150ms滞留で発火）
  const [hoveredVideoId, setHoveredVideoId] = useState<number | null>(null);
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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

  // スタック内メディア一覧のメモリキャッシュ＆スクラブ（パラパラめくり）プレビュー制御
  const stackFilesCacheRef = useRef<Map<number, MediaFileItem[]>>(new Map());

  // グローバルキャッシュと同期（スタック解散時・更新時に古いキャッシュを完全破棄）
  useEffect(() => {
    return subscribeStackCache((stackId) => {
      if (typeof stackId === 'number') {
        stackFilesCacheRef.current.delete(stackId);
      } else {
        stackFilesCacheRef.current.clear();
      }
    });
  }, []);
  const [stackScrubState, setStackScrubState] = useState<{
    fileId: number;
    stackId: number;
    activeIndex: number;
    totalCount: number;
    activeFile?: MediaFileItem;
  } | null>(null);

  const fetchStackFiles = useCallback(async (stackId: number) => {
    const cached = getStackCache(stackId) || stackFilesCacheRef.current.get(stackId);
    if (cached) {
      return cached;
    }
    try {
      const res = await fetch(`/api/stacks/${stackId}/files`);
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.files)) {
          setStackCache(stackId, data.files);
          stackFilesCacheRef.current.set(stackId, data.files);
          return data.files as MediaFileItem[];
        }
      }
    } catch {
      // ignore
    }
    return null;
  }, []);

  const stackFetchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleCardMouseEnter = useCallback((file: MediaFileItem) => {
    const isVideo =
      file.media_type === 'video' || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(file.filename || '');
    if (isVideo) {
      if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = setTimeout(() => {
        setHoveredVideoId(file.id);
      }, 150);
    }
    // スタック画像の場合、素早い通過での過剰リクエストを防ぐため120ms滞留後にバックグラウンドフェッチ
    if (file.stack_id && (file.stack_count || 1) > 1) {
      if (stackFetchTimeoutRef.current) clearTimeout(stackFetchTimeoutRef.current);
      stackFetchTimeoutRef.current = setTimeout(() => {
        void fetchStackFiles(file.stack_id!);
      }, 120);
    }
  }, [fetchStackFiles]);

  const handleStackCardMouseMove = useCallback((file: MediaFileItem, e: React.MouseEvent<HTMLDivElement>) => {
    if (!file.stack_id || (file.stack_count || 1) <= 1) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(0.999, (e.clientX - rect.left) / rect.width));
    const cached = stackFilesCacheRef.current.get(file.stack_id);
    const total = cached ? cached.length : (file.stack_count || 1);
    const targetIdx = Math.floor(ratio * total);
    const activeFile = cached && cached[targetIdx] ? cached[targetIdx] : undefined;

    setStackScrubState({
      fileId: file.id,
      stackId: file.stack_id,
      activeIndex: targetIdx,
      totalCount: total,
      activeFile,
    });
  }, []);

  const handleCardMouseLeave = useCallback((fileId: number) => {
    if (hoverTimeoutRef.current) {
      clearTimeout(hoverTimeoutRef.current);
      hoverTimeoutRef.current = null;
    }
    if (stackFetchTimeoutRef.current) {
      clearTimeout(stackFetchTimeoutRef.current);
      stackFetchTimeoutRef.current = null;
    }
    setHoveredVideoId((prev) => (prev === fileId ? null : prev));
    setStackScrubState((prev) => (prev?.fileId === fileId ? null : prev));
  }, []);

  // iPadタッチ用：スタックカード上の左右フリックによるパラパラめくり
  const stackTouchStartRef = useRef<{ x: number; y: number; time: number }>({ x: 0, y: 0, time: 0 });

  const handleStackTouchStart = useCallback((file: MediaFileItem, e: React.TouchEvent) => {
    if (!file.stack_id || (file.stack_count || 1) <= 1 || e.touches.length !== 1) return;
    stackTouchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      time: Date.now(),
    };
    void fetchStackFiles(file.stack_id);
  }, [fetchStackFiles]);

  const handleStackTouchEnd = useCallback((file: MediaFileItem, e: React.TouchEvent) => {
    if (!file.stack_id || (file.stack_count || 1) <= 1 || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - stackTouchStartRef.current.x;
    const dy = e.changedTouches[0].clientY - stackTouchStartRef.current.y;
    const duration = Date.now() - stackTouchStartRef.current.time;

    // 水平方向のスワイプ判定（横方向35px以上 ＆ 横が優位 ＆ 600ms以内）
    if (Math.abs(dx) > 35 && Math.abs(dx) >= Math.abs(dy) * 1.2 && duration < 600) {
      const cached = stackFilesCacheRef.current.get(file.stack_id);
      const total = cached ? cached.length : (file.stack_count || 1);
      const currentIdx = stackScrubState?.fileId === file.id ? stackScrubState.activeIndex : 0;
      let nextIdx = currentIdx;

      if (dx < 0) {
        // 右から左へフリック -> 次の画像へ
        nextIdx = (currentIdx + 1) % total;
      } else {
        // 左から右へフリック -> 前の画像へ
        nextIdx = (currentIdx - 1 + total) % total;
      }

      const activeFile = cached && cached[nextIdx] ? cached[nextIdx] : undefined;
      setStackScrubState({
        fileId: file.id,
        stackId: file.stack_id,
        activeIndex: nextIdx,
        totalCount: total,
        activeFile,
      });
      scheduleResetSuppressClick(250);
    }
  }, [stackScrubState, scheduleResetSuppressClick]);

  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const currentScrollTop = e.currentTarget.scrollTop;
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

    // スクロール停止検知（150ms 停止で通常状態に戻す）
    if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
    scrollTimeoutRef.current = setTimeout(() => {
      setIsFastScrolling(false);
    }, 150);
  };

  useEffect(() => {
    return () => {
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
      if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
      if (stackFetchTimeoutRef.current) clearTimeout(stackFetchTimeoutRef.current);
      if (suppressClickTimerRef.current) clearTimeout(suppressClickTimerRef.current);
      if (dragBadgeTimerRef.current) clearTimeout(dragBadgeTimerRef.current);
      if (dragBadgeElRef.current?.parentNode) {
        dragBadgeElRef.current.parentNode.removeChild(dragBadgeElRef.current);
        dragBadgeElRef.current = null;
      }
    };
  }, []);

  // タグ階層ツリーと重みマップの作成（ピン留め最優先 -> ルート親タグ -> 子 -> 孫、同一階層はsort_order順）
  const tagTree = useMemo(() => buildTagTree(tags || []), [tags]);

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

  // Reorder Drag & Drop indicator state
  const [reorderDropTarget, setReorderDropTarget] = useState<{
    id: number;
    pos: 'before' | 'after';
  } | null>(null);

  // Rubber-band (Marquee) drag-selection state
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null);
  const marqueeActiveRef = useRef<boolean>(false);
  const isMouseDownRef = useRef<boolean>(false);
  const startPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const initialSelectedBeforeMarqueeRef = useRef<Set<number>>(new Set());
  const isDraggingMediaRef = useRef<boolean>(false);
  const marqueeCleanupRef = useRef<(() => void) | null>(null);

  // グローバルリスナーによる四角枠（セレクションボックス）の確実な消去（マウス放し漏れ・DnD競合防止）
  useEffect(() => {
    const handleGlobalCancel = () => {
      isMouseDownRef.current = false;
      if (marqueeCleanupRef.current) {
        marqueeCleanupRef.current();
        marqueeCleanupRef.current = null;
      }
      if (marqueeActiveRef.current || marquee) {
        marqueeActiveRef.current = false;
        setMarquee(null);
        scheduleResetSuppressClick(50);
      }
    };

    window.addEventListener('mouseup', handleGlobalCancel);
    window.addEventListener('pointerup', handleGlobalCancel);
    window.addEventListener('blur', handleGlobalCancel);
    window.addEventListener('dragend', handleGlobalCancel);

    return () => {
      window.removeEventListener('mouseup', handleGlobalCancel);
      window.removeEventListener('pointerup', handleGlobalCancel);
      window.removeEventListener('blur', handleGlobalCancel);
      window.removeEventListener('dragend', handleGlobalCancel);
    };
  }, [marquee, scheduleResetSuppressClick]);

  // Media Context Menu & Tag Picker Popover State
  interface MediaContextMenuState {
    mouseX: number;
    mouseY: number;
    media: MediaFileItem;
  }
  interface TagPickerPopoverState {
    mouseX: number;
    mouseY: number;
    targetMediaIds: number[];
  }

  const [mediaContextMenu, setMediaContextMenu] = useState<MediaContextMenuState | null>(null);
  const [tagPickerPopover, setTagPickerPopover] = useState<TagPickerPopoverState | null>(null);
  const [tagSearchText, setTagSearchText] = useState<string>('');
  const [tagIconSubmenuOpen, setTagIconSubmenuOpen] = useState<boolean>(false);
  const cardLongPressTimerRef = useRef<number | null>(null);

  // Tag Badge Context Menu (Right Click / Long Press on Tag Badge)
  interface TagContextMenuState {
    mouseX: number;
    mouseY: number;
    tag: { id: number; name: string; color: string; parent_id?: number | null };
    file: MediaFileItem;
  }
  const [tagContextMenu, setTagContextMenu] = useState<TagContextMenuState | null>(null);
  const tagLongPressTimerRef = useRef<number | null>(null);

  // アンマウント時にすべてのタイマーおよびドラッグ選択リスナーを100%破棄
  useEffect(() => {
    return () => {
      if (cardLongPressTimerRef.current) window.clearTimeout(cardLongPressTimerRef.current);
      if (tagLongPressTimerRef.current) window.clearTimeout(tagLongPressTimerRef.current);
      if (marqueeCleanupRef.current) {
        marqueeCleanupRef.current();
        marqueeCleanupRef.current = null;
      }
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
    }, 450);
  };

  const handleTouchEndTagBadge = () => {
    if (tagLongPressTimerRef.current) {
      window.clearTimeout(tagLongPressTimerRef.current);
      tagLongPressTimerRef.current = null;
    }
  };

  // Close menus on outside click, window scroll, or Escape key
  useEffect(() => {
    if (!mediaContextMenu && !tagPickerPopover && !tagContextMenu) return;

    const handleOutsideClick = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('[data-context-menu="true"]') ||
        target?.closest('[data-tag-picker="true"]') ||
        target?.closest('[data-tag-context-menu="true"]')
      ) {
        return;
      }
      setMediaContextMenu(null);
      setTagPickerPopover(null);
      setTagIconSubmenuOpen(false);
      setTagContextMenu(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMediaContextMenu(null);
        setTagPickerPopover(null);
        setTagIconSubmenuOpen(false);
        setTagContextMenu(null);
      }
    };

    window.addEventListener('click', handleOutsideClick);
    window.addEventListener('scroll', handleOutsideClick, true);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('click', handleOutsideClick);
      window.removeEventListener('scroll', handleOutsideClick, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [mediaContextMenu, tagPickerPopover, tagContextMenu]);

  // iPad / タッチ長押し操作：Google Photos / Apple Photosスタイル
  // 長押し（350ms）でそのアイテムを選択し、直感的に「複数選択モード」を開始する！
  // 以後は他のカードを指先でポンポンと単押し（タップ）するだけで次々と複数選択・解除ができる。
  const cardTouchStartPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const handleTouchStartCard = (file: MediaFileItem, e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const clientX = touch.clientX;
    const clientY = touch.clientY;
    cardTouchStartPosRef.current = { x: clientX, y: clientY };

    if (cardLongPressTimerRef.current) {
      window.clearTimeout(cardLongPressTimerRef.current);
    }

    // 350ms の心地よい長押し判定（スクロール誤爆を防ぎつつ即座に反応）
    cardLongPressTimerRef.current = window.setTimeout(() => {
      // 触覚フィードバック (対応デバイス)
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(35);
        } catch {
          // ignore
        }
      }

      // 指を離した瞬間のクリック（拡大ビュワー起動）を確実に抑止
      suppressNextClickRef.current = true;
      scheduleResetSuppressClick(400);

      // 1. そのカードを選択状態にする
      if (!selectedIds.has(file.id)) {
        const next = new Set(selectedIds);
        next.add(file.id);
        onSetSelectedIds(next, file.id);
        onSetLastSelectedId?.(file.id);
      }

      // 2. 複数選択モード（単押し選択モード）を即座にONに昇格！
      onSetSelectionMode?.(true);

      // 3. コンテキストメニューは画面を塞いで選択作業を阻害するため開かない
      setMediaContextMenu(null);
      setTagPickerPopover(null);
    }, 350);
  };

  const handleTouchMoveCard = (e: React.TouchEvent) => {
    if (e.touches.length === 1 && cardLongPressTimerRef.current) {
      const dx = Math.abs(e.touches[0].clientX - cardTouchStartPosRef.current.x);
      const dy = Math.abs(e.touches[0].clientY - cardTouchStartPosRef.current.y);
      // スクロールで指が10px以上動いた場合は長押しをキャンセル
      if (dx > 10 || dy > 10) {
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

  type VirtualGridRow = {
    type: 'items';
    items: MediaFileItem[];
    keyPrefix: string;
    itemStartIndex: number;
  };

  // Group files into virtual flat rows
  const rows = useMemo<VirtualGridRow[]>(() => {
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
  }, [files, columns]);

  // Total virtual rows
  const totalVirtualRows = rows.length;

  const gap = gridMode === 'square' ? (containerWidth < 640 ? 3 : 4) : containerWidth < 640 ? 8 : 12;
  const padding = gridMode === 'square' ? (containerWidth < 640 ? 4 : 8) : containerWidth < 640 ? 8 : 16;
  const usableWidth = Math.max(120, containerWidth - padding * 2 - gap * (columns - 1));
  const cellWidth = Math.max(40, Math.floor(usableWidth / columns));

  const estimateRowHeight = (rowIndex: number) => {
    const row = rows[rowIndex];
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
      if (row && row.items[0]) {
        return `${prefix}row-${row.keyPrefix}-${row.items[0].id}`;
      }
      return `${prefix}idx-${index}`;
    },
  });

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
  }, [columns, gridMode, containerWidth]);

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
          : `/api/files/${item.id}/thumbnail${queryStr}`;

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

  const lastMarqueeAnchorRef = useRef<number | null>(null);

  // Compute intersecting cards for the rubber-band marquee box
  const updateMarqueeSelection = useCallback(
    (box: MarqueeBox, additive: boolean) => {
      const container = parentRef.current;
      if (!container) return;

      const left = Math.min(box.startX, box.currentX);
      const right = Math.max(box.startX, box.currentX);
      const top = Math.min(box.startY, box.currentY);
      const bottom = Math.max(box.startY, box.currentY);

      const nextSelected = new Set<number>(
        additive ? initialSelectedBeforeMarqueeRef.current : []
      );
      let lastIntersectedId: number | null = null;

      const cardElements = container.querySelectorAll<HTMLElement>('[data-file-id]');
      cardElements.forEach((cardEl) => {
        const rect = cardEl.getBoundingClientRect();
        const intersects =
          rect.left <= right &&
          rect.right >= left &&
          rect.top <= bottom &&
          rect.bottom >= top;
        if (intersects) {
          const fid = Number(cardEl.getAttribute('data-file-id'));
          if (fid) {
            nextSelected.add(fid);
            lastIntersectedId = fid;
          }
        }
      });

      lastMarqueeAnchorRef.current = lastIntersectedId;
      onSetSelectedIds(nextSelected, lastIntersectedId);
    },
    [onSetSelectedIds]
  );

  // Start rubber-band selection when dragging on grid background (gaps between cards)
  const handleGridMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    // 左クリック以外は無視
    if (e.button !== 0) return;

    // メディアカード本体やUI要素上のドラッグは、タグDnDや個別選択を優先するため矩形選択を即座に除外
    const target = e.target as HTMLElement;
    if (
      target.closest('[data-media-card]') ||
      target.closest('[data-file-id]') ||
      target.closest('[data-drag-handle]') ||
      target.closest('[data-select-btn]') ||
      target.closest('button') ||
      target.closest('input') ||
      target.closest('select') ||
      target.closest('textarea')
    ) {
      return;
    }

    lastMarqueeAnchorRef.current = null;
    const startX = e.clientX;
    const startY = e.clientY;
    startPosRef.current = { x: startX, y: startY };
    isMouseDownRef.current = true;
    marqueeActiveRef.current = false;

    let currentStartY = startY;
    let latestClientX = startX;
    let latestClientY = startY;

    const additive = e.shiftKey || e.ctrlKey || e.metaKey || selectionMode;
    initialSelectedBeforeMarqueeRef.current = new Set(selectedIds);

    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (!isMouseDownRef.current) return;

      latestClientX = moveEvent.clientX;
      latestClientY = moveEvent.clientY;
      const dx = latestClientX - startPosRef.current.x;
      const dy = latestClientY - currentStartY;

      // 6px 以上動いて初めて矩形選択モードへ移行（デッドゾーン判定）
      if (!marqueeActiveRef.current && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
        marqueeActiveRef.current = true;
        suppressNextClickRef.current = true;
      }

      if (marqueeActiveRef.current) {
        const nextBox: MarqueeBox = {
          startX: startPosRef.current.x,
          startY: currentStartY,
          currentX: latestClientX,
          currentY: latestClientY,
        };
        setMarquee(nextBox);
        updateMarqueeSelection(nextBox, additive);

        // Auto-scroll when dragging near top/bottom edge of grid
        const container = parentRef.current;
        if (container) {
          const cRect = container.getBoundingClientRect();
          const edgeThreshold = 48;
          if (latestClientY < cRect.top + edgeThreshold) {
            const prevScroll = container.scrollTop;
            container.scrollTop -= 18;
            currentStartY += (prevScroll - container.scrollTop);
          } else if (latestClientY > cRect.bottom - edgeThreshold) {
            const prevScroll = container.scrollTop;
            container.scrollTop += 18;
            currentStartY -= (container.scrollTop - prevScroll);
          }
        }
      }
    };

    const handleWheel = (wheelEvent: WheelEvent) => {
      if (!isMouseDownRef.current) return;
      const container = parentRef.current;
      if (!container) return;

      const prevScroll = container.scrollTop;
      container.scrollTop += wheelEvent.deltaY;
      const actualDelta = container.scrollTop - prevScroll;

      // Adjust startY in opposite direction to follow scrolled content
      currentStartY -= actualDelta;

      if (!marqueeActiveRef.current) {
        marqueeActiveRef.current = true;
        suppressNextClickRef.current = true;
      }

      const nextBox: MarqueeBox = {
        startX: startPosRef.current.x,
        startY: currentStartY,
        currentX: latestClientX,
        currentY: latestClientY,
      };
      setMarquee(nextBox);
      updateMarqueeSelection(nextBox, additive);
    };

    const removeMarqueeListeners = () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('wheel', handleWheel);
    };

    const handleMouseUp = () => {
      isMouseDownRef.current = false;
      removeMarqueeListeners();
      marqueeCleanupRef.current = null;

      if (marqueeActiveRef.current) {
        setMarquee(null);
        marqueeActiveRef.current = false;
        scheduleResetSuppressClick(50);

        // ラバーバンド（矩形ドラッグ選択）完了時の起点アンカー同期
        if (lastMarqueeAnchorRef.current !== null) {
          onSetLastSelectedId?.(lastMarqueeAnchorRef.current);
        } else if (!additive) {
          onSetLastSelectedId?.(null);
        }
      } else {
        setMarquee(null);
      }
    };

    if (marqueeCleanupRef.current) {
      marqueeCleanupRef.current();
    }
    marqueeCleanupRef.current = removeMarqueeListeners;

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('wheel', handleWheel, { passive: true });
  };

  // Start HTML5 Drag of 1 or multiple selected media items to Sidebar Tags
  const handleCardDragStart = (e: React.DragEvent<HTMLElement>, file: MediaFileItem) => {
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
    e.dataTransfer.setData('text/plain', `${draggedIds.length}件のメディア`);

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
      ? `⇄ ${draggedIds.length}件のメディアを並び替え`
      : `📦 ${draggedIds.length}件のメディアをタグへ移動`;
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

  // iPad 2-finger pinch gesture to zoom columns dynamically
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchDistanceRef.current = Math.hypot(dx, dy);
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchDistanceRef.current !== null) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const delta = dist - pinchDistanceRef.current;
      if (Math.abs(delta) > 48) {
        if (delta > 0 && columns > 2) {
          onColumnsChange(columns - 1);
        } else if (delta < 0 && columns < 10) {
          onColumnsChange(columns + 1);
        }
        pinchDistanceRef.current = dist;
      }
    }
  };

  const handleTouchEnd = () => {
    pinchDistanceRef.current = null;
  };

  const handleCardContextMenu = useCallback(
    (e: React.MouseEvent<HTMLElement>, file: MediaFileItem) => {
      e.preventDefault();
      e.stopPropagation();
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
    [selectedIds, onSetSelectedIds, onSetLastSelectedId]
  );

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

  // Clear selection when clicking on empty background, margins or between cards
  const handleBackgroundClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressNextClickRef.current) return;

    // Do not clear selection if clicking on cards, drag handles or checkbox buttons
    const target = e.target as HTMLElement;
    if (
      target.closest('[data-file-id]') ||
      target.closest('[data-drag-handle]') ||
      target.closest('[data-select-btn]')
    ) {
      return;
    }

    if (selectedIds.size > 0) {
      if (onClearSelection) {
        onClearSelection();
      } else {
        onSetSelectedIds(new Set(), null);
        onSetLastSelectedId?.(null);
      }
    }
  };

  if (files.length === 0) {
    return (
      <div
        onClick={handleBackgroundClick}
        className="flex-1 flex flex-col items-center justify-center text-text-secondary p-8 text-center"
      >
        <div className="w-16 h-16 rounded-2xl bg-bg-surface border border-border-default flex items-center justify-center mb-4 shadow-sm">
          <ImageIcon className="w-8 h-8 text-text-secondary" />
        </div>
        <p className="text-base font-medium text-text-primary mb-1">条件に一致するメディアがありません</p>
        <p className="text-xs text-text-secondary max-w-md leading-relaxed">
          左サイドバーのタグ・スマートリストの選択を解除するか、右上の「追加 / アップロード」または「フォルダ管理」から写真・動画を取り込んでください。
        </p>
      </div>
    );
  }

  return (
    <div
      ref={parentRef}
      onScroll={handleScroll}
      onMouseDown={handleGridMouseDown}
      onClick={handleBackgroundClick}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="flex-1 overflow-y-auto overflow-x-hidden relative select-none custom-scrollbar overscroll-y-contain"
      style={{ padding: `${padding}px` }}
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
          const rowItems = row?.items || [];
          return (
            <div
              key={virtualRow.key}
              data-index={virtualRow.index}
              ref={gridMode === 'aspect' ? rowVirtualizer.measureElement : undefined}
              onClick={handleBackgroundClick}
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
                  const sortedFileTags = file.tags && file.tags.length > 0
                    ? [...file.tags].sort((a, b) => (tagWeightMap.get(a.id) ?? 999999) - (tagWeightMap.get(b.id) ?? 999999))
                    : [];

                  const isCardHovered = hoveredVideoId === file.id;
                  const isStack = Boolean(file.stack_id) && (file.stack_count || 1) > 1;
                  const isStackScrubbing = stackScrubState?.fileId === file.id;
                  const displayFile = isStackScrubbing && stackScrubState.activeFile ? stackScrubState.activeFile : file;

                  return (
                    <div
                      key={file.id}
                      data-file-id={file.id}
                      data-media-card="true"
                      draggable={!marquee && (isCustomOrder || isSelected)}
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
                        if (suppressNextClickRef.current) return;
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
                            title={`差分・シリーズ (${file.stack_count || 1}枚) - クリックでスタックを開く / 順序編集`}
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
                            title={file.ext === '.gif' ? 'GIFアニメーション' : 'WebPアニメーション'}
                          >
                            <Sparkles className="w-2.5 h-2.5 text-emerald-400" />
                            <span>{file.ext === '.gif' ? 'GIF' : 'ANIM'}</span>
                          </div>
                        )}

                        {/* PDF Badge */}
                        {file.media_type === 'pdf' && !file.stack_id && (
                          <div
                            className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-rose-950/90 text-rose-200 border border-rose-500/40 text-[9px] font-bold shadow-xs flex items-center gap-1 z-10 select-none pointer-events-none"
                            title={file.page_count ? `PDF (${file.page_count}ページ)` : 'PDFドキュメント'}
                          >
                            <FileText className="w-2.5 h-2.5 text-rose-400" />
                            <span>
                              {typeof file.volume_number === 'number' && Number.isFinite(file.volume_number)
                                ? `第${file.volume_number}巻${file.page_count && file.page_count > 0 ? ` · ${file.page_count}P` : ''}`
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
                              ? `選択中の ${selectedIds.size} 件を左のタグへドラッグ移動`
                              : '左のタグへドラッグして移動・タグ付け'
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
                            <span>{selectedIds.size}件移動</span>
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
                          aria-label={isSelected ? '選択を解除' : '選択'}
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
                          aria-label={file.is_favorite ? 'お気に入りから削除' : 'お気に入りに追加'}
                          title={file.is_favorite ? 'お気に入りから削除' : 'お気に入りに追加'}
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
                            {sortedFileTags.slice(0, 4).map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                title={`#${t.name}（クリックで一覧へジャンプ / Shift+クリックで条件追加 / 右クリックでメニュー）`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onToggleIncludeTag?.(t.id, e.shiftKey || e.ctrlKey || e.metaKey);
                                }}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleOpenTagContextMenu(e, t, file);
                                }}
                                onTouchStart={(e) => handleTouchStartTagBadge(e, t, file)}
                                onTouchEnd={handleTouchEndTagBadge}
                                onTouchMove={handleTouchEndTagBadge}
                                onTouchCancel={handleTouchEndTagBadge}
                                className={`px-1.5 py-0.2 rounded text-[10px] font-medium shadow-xs truncate max-w-[72px] cursor-pointer hover:brightness-125 hover:scale-105 active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${getColorVisibilityClass(
                                  t.color
                                )}`}
                                style={{
                                  backgroundColor: `${t.color}dd`,
                                  color: isLightColor(t.color) ? '#09090b' : '#ffffff',
                                }}
                              >
                                {t.name}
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
                              sortedFileTags.map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  title={`#${t.name}（クリックで一覧へジャンプ / Shift+クリックで条件追加 / 右クリックでメニュー）`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleIncludeTag?.(t.id, e.shiftKey || e.ctrlKey || e.metaKey);
                                  }}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    handleOpenTagContextMenu(e, t, file);
                                  }}
                                  onTouchStart={(e) => handleTouchStartTagBadge(e, t, file)}
                                  onTouchEnd={handleTouchEndTagBadge}
                                  onTouchMove={handleTouchEndTagBadge}
                                  onTouchCancel={handleTouchEndTagBadge}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 leading-none cursor-pointer hover:brightness-125 hover:scale-105 active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${getColorVisibilityClass(
                                    t.color
                                  )}`}
                                  style={{
                                    backgroundColor: `${t.color}cc`,
                                    color: isLightColor(t.color) ? '#09090b' : '#ffffff',
                                  }}
                                >
                                  #{t.name}
                                </button>
                              ))
                            ) : (
                              <span className="text-[10px] text-text-muted italic">未タグ</span>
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
            {selectedIds.size} 件を選択中
          </div>
        </div>
      )}

      {/* Media Context Menu (Right Click / Long Press) */}
      {mediaContextMenu && (
        <div
          data-context-menu="true"
          className="fixed z-50 bg-[#1e1e24] border border-zinc-700/80 rounded-xl shadow-2xl py-1 min-w-[220px] max-w-[320px] max-h-[calc(100vh-32px)] overflow-y-auto overscroll-y-contain scrollbar-thin scrollbar-thumb-zinc-700 text-xs text-zinc-200 animate-in fade-in zoom-in-95 duration-100 backdrop-blur-md select-none"
          style={{
            top: `${Math.max(
              12,
              Math.min(
                mediaContextMenu.mouseY,
                typeof window !== 'undefined' ? window.innerHeight - 380 : mediaContextMenu.mouseY
              )
            )}px`,
            left: `${Math.max(
              12,
              Math.min(
                mediaContextMenu.mouseX,
                typeof window !== 'undefined' ? window.innerWidth - 240 : mediaContextMenu.mouseX
              )
            )}px`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {/* ヘッダー */}
          <div className="px-3 py-1.5 text-[11px] font-semibold text-zinc-400 border-b border-zinc-800 flex items-center justify-between">
            <span className="truncate max-w-[130px] font-mono">
              {mediaContextMenu.media.original_name || mediaContextMenu.media.filename}
            </span>
            {selectedIds.has(mediaContextMenu.media.id) && selectedIds.size > 1 && (
              <span className="text-[10px] text-blue-400 font-semibold">
                {selectedIds.size}件選択中
              </span>
            )}
          </div>

          <div className="py-1">
            {/* プレビューを開く */}
            <button
              type="button"
              className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              onClick={() => {
                onOpenPreview(mediaContextMenu.media);
                setMediaContextMenu(null);
              }}
            >
              <Eye className="w-3.5 h-3.5 text-blue-400" />
              <span>プレビューを開く</span>
            </button>

            {/* お気に入り切り替え */}
            <button
              type="button"
              className="w-full px-3 py-1.5 text-left hover:bg-amber-600/30 hover:text-amber-300 flex items-center gap-2 cursor-pointer transition-colors"
              onClick={() => {
                const isFav = Boolean(mediaContextMenu.media.is_favorite);
                onToggleFavorite?.(mediaContextMenu.media.id, !isFav);
                setMediaContextMenu(null);
              }}
            >
              <Star
                className={`w-3.5 h-3.5 ${
                  mediaContextMenu.media.is_favorite
                    ? 'text-amber-400 fill-amber-400'
                    : 'text-zinc-400'
                }`}
              />
              <span>
                {mediaContextMenu.media.is_favorite
                  ? 'お気に入りから解除'
                  : 'お気に入りに追加'}
              </span>
            </button>

            {/* サムネイルを再生成 */}
            <button
              type="button"
              className="w-full px-3 py-1.5 text-left hover:bg-zinc-700 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              onClick={async () => {
                const targetId = mediaContextMenu.media.id;
                setMediaContextMenu(null);
                await onRegenerateThumbnail?.(targetId);
              }}
            >
              <RefreshCw className="w-3.5 h-3.5 text-blue-400" />
              <span>サムネイルを再生成</span>
            </button>

            {/* タグを付与 / 変更… */}
            <button
              type="button"
              className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              onClick={() => {
                const targetIds = selectedIds.has(mediaContextMenu.media.id)
                  ? Array.from(selectedIds)
                  : [mediaContextMenu.media.id];

                setTagPickerPopover({
                  mouseX: mediaContextMenu.mouseX,
                  mouseY: mediaContextMenu.mouseY,
                  targetMediaIds: targetIds,
                });
                setMediaContextMenu(null);
                setTagSearchText('');
              }}
            >
              <TagIcon className="w-3.5 h-3.5 text-amber-400" />
              <span>
                タグを付与 / 変更…
                {selectedIds.has(mediaContextMenu.media.id) && selectedIds.size > 1
                  ? ` (${selectedIds.size}件)`
                  : ''}
              </span>
            </button>

            {/* この画像をタグのアイコンに設定 */}
            {onUpdateTag && (
              <div className="relative">
                {mediaContextMenu.media.tags && mediaContextMenu.media.tags.length > 0 ? (
                  (() => {
                    const media = mediaContextMenu.media;
                    const hash = media.content_hash || media.file_hash;
                    const mediaPreviewUrl = media.preview_path
                      ? `/previews/${media.preview_path}`
                      : media.thumbnail_path
                      ? `/thumbnails/${media.thumbnail_path}`
                      : hash
                      ? `/previews/${hash}_preview.webp`
                      : `/api/media/${media.id}/preview`;

                    if (media.tags.length === 1) {
                      const targetTag = media.tags[0];
                      return (
                        <div className="py-0.5">
                          {/* トリミング切り抜き設定 (推奨) */}
                          <button
                            type="button"
                            className="w-full px-3 py-1.5 text-left hover:bg-purple-600 hover:text-white flex items-center justify-between cursor-pointer transition-colors"
                            onClick={() => {
                              const tagItem = tags.find((t) => t.id === targetTag.id) || {
                                id: targetTag.id,
                                name: targetTag.name,
                                color: targetTag.color,
                                parent_id: targetTag.parent_id,
                                is_pinned: 0,
                                sort_order: 0,
                              };
                              setMediaContextMenu(null);
                              if (onOpenTagCropModal) {
                                onOpenTagCropModal(tagItem, mediaPreviewUrl, media.id);
                              } else {
                                void onUpdateTag(targetTag.id, { thumbnail_file_id: media.id });
                              }
                            }}
                            title={`顔や範囲を四角くトリミングして「#${targetTag.name}」のアイコンに設定`}
                          >
                            <div className="flex items-center gap-2 truncate">
                              <Crop className="w-3.5 h-3.5 text-purple-400" />
                              <span className="truncate">「#{targetTag.name}」のアイコン範囲設定…</span>
                            </div>
                            <span className="text-[10px] bg-purple-500/20 text-purple-300 px-1 py-0.5 rounded">
                              トリミング
                            </span>
                          </button>
                        </div>
                      );
                    }

                    // 複数タグが付いている場合はサブメニュー展開
                    return (
                      <div>
                        <button
                          type="button"
                          className="w-full px-3 py-1.5 text-left hover:bg-purple-600 hover:text-white flex items-center justify-between cursor-pointer transition-colors"
                          onClick={() => setTagIconSubmenuOpen((v) => !v)}
                        >
                          <div className="flex items-center gap-2 truncate">
                            <Crop className="w-3.5 h-3.5 text-purple-400" />
                            <span>タグアイコンの範囲切り抜き…</span>
                          </div>
                          <span className="text-[10px] text-zinc-400 font-mono">
                            {media.tags.length}個
                          </span>
                        </button>

                        {tagIconSubmenuOpen && (
                          <div className="my-1 mx-2 p-1.5 bg-[#141416] border border-zinc-700/80 rounded-lg space-y-1 max-h-48 overflow-y-auto overscroll-y-contain scrollbar-thin">
                            <div className="text-[10px] text-zinc-500 px-1.5 py-0.5">
                              切り抜くタグを選択:
                            </div>
                            {media.tags.map((t) => (
                              <div
                                key={t.id}
                                className="flex items-center gap-1 group/item hover:bg-purple-600/30 rounded p-1 transition-colors"
                              >
                                <button
                                  type="button"
                                  className="flex-1 text-left rounded text-[11px] flex items-center gap-1.5 transition-colors cursor-pointer truncate"
                                  onClick={() => {
                                    const tagItem = tags.find((tg) => tg.id === t.id) || {
                                      id: t.id,
                                      name: t.name,
                                      color: t.color,
                                      parent_id: t.parent_id,
                                      is_pinned: 0,
                                      sort_order: 0,
                                    };
                                    setMediaContextMenu(null);
                                    setTagIconSubmenuOpen(false);
                                    if (onOpenTagCropModal) {
                                      onOpenTagCropModal(tagItem, mediaPreviewUrl, media.id);
                                    } else {
                                      void onUpdateTag(t.id, { thumbnail_file_id: media.id });
                                    }
                                  }}
                                  title="顔などの範囲を四角くトリミングしてアイコン設定"
                                >
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: t.color }}
                                  />
                                  <span className="truncate group-hover/item:text-white">#{t.name}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={async (e) => {
                                    e.stopPropagation();
                                    setMediaContextMenu(null);
                                    setTagIconSubmenuOpen(false);
                                    await onUpdateTag(t.id, { thumbnail_file_id: media.id });
                                  }}
                                  className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 hover:text-white hover:bg-zinc-700 shrink-0 cursor-pointer"
                                  title="全体をそのままアイコンに設定"
                                >
                                  全体
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })()
                ) : (
                  <div
                    className="w-full px-3 py-1.5 text-left text-zinc-500 flex items-center gap-2 cursor-not-allowed text-[11px]"
                    title="この画像にタグが付与されていません（先にタグを付与してください）"
                  >
                    <Crop className="w-3.5 h-3.5 text-zinc-600" />
                    <span>タグアイコン切り抜き (タグなし)</span>
                  </div>
                )}
              </div>
            )}

            {/* 選択切り替え */}
            <button
              type="button"
              className="w-full px-3 py-1.5 text-left hover:bg-zinc-700 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              onClick={() => {
                onToggleSelect(mediaContextMenu.media.id);
                setMediaContextMenu(null);
              }}
            >
              <Check className="w-3.5 h-3.5 text-zinc-400" />
              <span>
                {selectedIds.has(mediaContextMenu.media.id)
                  ? '選択を解除'
                  : 'このメディアを選択'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Quick Tag Picker Popover */}
      {tagPickerPopover && (
        <div
          data-tag-picker="true"
          className="fixed z-50 bg-[#1e1e24] border border-zinc-700 rounded-xl shadow-2xl p-2.5 w-68 max-h-[calc(100vh-32px)] overflow-y-auto overscroll-y-contain scrollbar-thin scrollbar-thumb-zinc-700 text-xs text-zinc-200 animate-in fade-in zoom-in-95 duration-100 select-none flex flex-col gap-2 backdrop-blur-md"
          style={{
            top: `${Math.max(
              12,
              Math.min(
                tagPickerPopover.mouseY,
                typeof window !== 'undefined' ? window.innerHeight - 340 : tagPickerPopover.mouseY
              )
            )}px`,
            left: `${Math.max(
              12,
              Math.min(
                tagPickerPopover.mouseX,
                typeof window !== 'undefined' ? window.innerWidth - 290 : tagPickerPopover.mouseX
              )
            )}px`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {/* ヘッダー＆閉じる */}
          <div className="flex items-center justify-between pb-1 border-b border-zinc-800 text-[11px] font-semibold text-zinc-400">
            <span>タグを付与 ({tagPickerPopover.targetMediaIds.length}件のメディア)</span>
            <button
              type="button"
              onClick={() => setTagPickerPopover(null)}
              className="p-0.5 rounded hover:bg-zinc-700 text-zinc-400 hover:text-white cursor-pointer"
              title="閉じる (Esc)"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* インクリメンタル検索インプット（自動フォーカス） */}
          <div className="relative">
            <Search className="w-3 h-3 text-zinc-400 absolute left-2.5 top-2" />
            <input
              type="text"
              value={tagSearchText}
              onChange={(e) => setTagSearchText(e.target.value)}
              placeholder="タグ名で絞り込み…"
              autoFocus
              className="w-full pl-7 pr-2 py-1 rounded-lg bg-[#121214] border border-zinc-700 text-xs text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500 placeholder-zinc-500"
            />
          </div>

          {/* ピン留めタグ（クイック付与用） */}
          {!tagSearchText && (
            <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto overscroll-y-contain py-0.5 border-b border-zinc-800 custom-scrollbar">
              {tags
                .filter((t) => t.is_pinned === 1 && !t.is_category)
                .map((pt) => (
                  <button
                    key={pt.id}
                    type="button"
                    onClick={() => {
                      onAssignTagToMedia?.(tagPickerPopover.targetMediaIds, pt.id);
                      setTagPickerPopover(null);
                    }}
                    className="px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${getColorVisibilityClass(
                        pt.color || '#f59e0b'
                      )}`}
                      style={{ backgroundColor: pt.color || '#f59e0b' }}
                    />
                    #{pt.name}
                  </button>
                ))}
            </div>
          )}

          {/* 検索結果・タグ一覧（最大高さ200pxスクロール） */}
          <div className="max-h-48 overflow-y-auto overscroll-y-contain space-y-0.5 pr-1 custom-scrollbar">
            {tags
              .filter((t) =>
                !t.is_category && t.name.toLowerCase().includes(tagSearchText.trim().toLowerCase())
              )
              .slice(0, 30)
              .map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => {
                    onAssignTagToMedia?.(tagPickerPopover.targetMediaIds, tag.id);
                    setTagPickerPopover(null);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-blue-600 hover:text-white flex items-center justify-between text-xs transition-colors group cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 truncate">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${getColorVisibilityClass(
                        tag.color || '#3b82f6'
                      )}`}
                      style={{ backgroundColor: tag.color || '#3b82f6' }}
                    />
                    <span className="truncate">#{tag.name}</span>
                  </div>
                  <span className="text-[10px] text-zinc-500 group-hover:text-blue-200 font-mono">
                    {tag.recursive_count ?? 0}件
                  </span>
                </button>
              ))}
            {tags.filter((t) =>
              !t.is_category && t.name.toLowerCase().includes(tagSearchText.trim().toLowerCase())
            ).length === 0 && (
              <div className="text-center py-4 text-xs text-zinc-500">
                一致するタグがありません
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tag Badge Context Menu (Right-Click / Long-Press on Tag Badge) */}
      {tagContextMenu && (
        <div
          data-tag-context-menu="true"
          className="fixed z-50 bg-[#1e1e24] border border-zinc-700/80 rounded-xl shadow-2xl py-1 min-w-[210px] max-w-[280px] text-xs text-zinc-200 animate-in fade-in zoom-in-95 duration-100 backdrop-blur-md select-none"
          style={{
            top: `${Math.max(
              12,
              Math.min(
                tagContextMenu.mouseY,
                typeof window !== 'undefined' ? window.innerHeight - 260 : tagContextMenu.mouseY
              )
            )}px`,
            left: `${Math.max(
              12,
              Math.min(
                tagContextMenu.mouseX,
                typeof window !== 'undefined' ? window.innerWidth - 230 : tagContextMenu.mouseX
              )
            )}px`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {/* Tag Header */}
          <div className="px-3 py-1.5 text-[11px] font-semibold text-zinc-300 border-b border-zinc-800 flex items-center gap-1.5">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: tagContextMenu.tag.color }}
            />
            <span className="truncate font-bold">#{tagContextMenu.tag.name}</span>
          </div>

          <div className="py-1">
            {/* 1. Filter by this tag */}
            <button
              type="button"
              className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              onClick={() => {
                onToggleIncludeTag?.(tagContextMenu.tag.id, false);
                setTagContextMenu(null);
              }}
            >
              <Search className="w-3.5 h-3.5 text-blue-400" />
              <span>このタグで絞り込み (一覧へ)</span>
            </button>

            {/* 2. Add to current filter (AND) */}
            <button
              type="button"
              className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              onClick={() => {
                onToggleIncludeTag?.(tagContextMenu.tag.id, true);
                setTagContextMenu(null);
              }}
            >
              <Plus className="w-3.5 h-3.5 text-emerald-400" />
              <span>絞り込みに追加 [AND]</span>
            </button>

            {/* 3. Exclude filter (NOT) */}
            {onToggleExcludeTag && (
              <button
                type="button"
                className="w-full px-3 py-1.5 text-left hover:bg-rose-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
                onClick={() => {
                  onToggleExcludeTag(tagContextMenu.tag.id);
                  setTagContextMenu(null);
                }}
              >
                <Ban className="w-3.5 h-3.5 text-rose-400" />
                <span>このタグを除外 [NOT]</span>
              </button>
            )}

            <div className="border-t border-zinc-800 my-1" />

            {/* 4. Remove tag from this media */}
            {onToggleFileTag && (
              <button
                type="button"
                className="w-full px-3 py-1.5 text-left hover:bg-rose-600/30 hover:text-rose-200 text-rose-400 flex items-center gap-2 cursor-pointer transition-colors"
                onClick={async () => {
                  const { file, tag } = tagContextMenu;
                  setTagContextMenu(null);
                  await onToggleFileTag(file.id, tag.id, true);
                }}
              >
                <X className="w-3.5 h-3.5 text-rose-400" />
                <span>この画像からタグを外す</span>
              </button>
            )}

            {/* 5. Set as tag avatar */}
            {onOpenTagCropModal && (
              <button
                type="button"
                className="w-full px-3 py-1.5 text-left hover:bg-purple-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
                onClick={() => {
                  const { file, tag } = tagContextMenu;
                  const tagItem = tags.find((tg) => tg.id === tag.id) || {
                    id: tag.id,
                    name: tag.name,
                    color: tag.color,
                    parent_id: tag.parent_id ?? null,
                    is_pinned: 0,
                    sort_order: 0,
                  };
                  const hash = file.content_hash || file.file_hash;
                  const mediaPreviewUrl = file.preview_path
                    ? `/previews/${file.preview_path}`
                    : file.thumbnail_path
                    ? `/thumbnails/${file.thumbnail_path}`
                    : hash
                    ? `/previews/${hash}_preview.webp`
                    : `/api/media/${file.id}/preview`;

                  setTagContextMenu(null);
                  onOpenTagCropModal(tagItem, mediaPreviewUrl, file.id);
                }}
              >
                <Crop className="w-3.5 h-3.5 text-purple-400" />
                <span>この画像をタグアイコンに設定…</span>
              </button>
            )}

            {/* 6. Edit tag */}
            {onOpenTagEditModal && (
              <button
                type="button"
                className="w-full px-3 py-1.5 text-left hover:bg-zinc-700 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
                onClick={() => {
                  const { tag } = tagContextMenu;
                  const tagItem = tags.find((tg) => tg.id === tag.id) || {
                    id: tag.id,
                    name: tag.name,
                    color: tag.color,
                    parent_id: tag.parent_id ?? null,
                    is_pinned: 0,
                    sort_order: 0,
                  };
                  setTagContextMenu(null);
                  onOpenTagEditModal(tagItem);
                }}
              >
                <Edit3 className="w-3.5 h-3.5 text-zinc-400" />
                <span>タグを編集…</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
