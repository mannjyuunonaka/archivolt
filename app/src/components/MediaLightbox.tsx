import React, { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  X,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Star,
  Trash2,
  Pin,
  Info,
  Fingerprint,
  Folder,
  Maximize2,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Search,
  Tag as TagIcon,
  Plus,
  RotateCw,
  RefreshCw,
  Ban,
  Edit3,
  Crop,
  Check,
  Sparkles,
  Layers,
  Crown,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  ChevronsUpDown,
  ChevronUp,
  PanelLeft,
  PanelLeftClose,
  GripVertical,
  Unlink,
  Download,
} from 'lucide-react';
import type {
  MediaFileItem,
  TagItem,
  TagTreeNode,
  FileTagBadge,
  TagPresetItem,
} from '../types.ts';
import { formatBytes, formatDuration } from './VirtualMediaGrid.tsx';
import { buildTagTree } from './Sidebar.tsx';
import { HierarchicalTagPicker } from './HierarchicalTagPicker.tsx';
import { LightboxSyncTagTree } from './LightboxSyncTagTree.tsx';
import { isLightColor } from '../constants/tagColors.ts';
import { useDragAutoScroll } from '../hooks/useDragAutoScroll.ts';
import { useTagTreeExpandedState } from '../hooks/useTagTreeExpandedState.ts';
import {
  getStackCache,
  setStackCache,
  invalidateStackCache,
  saveStackReorderDebounced,
  flushStackReorder,
} from '../utils/stackCache.ts';
import {
  readSavedMuteState,
  saveMuteState,
  releaseVideoElement,
  prefetchStackFiles,
} from '../utils/lightboxMedia.ts';
import { LightboxTagContextMenu } from './LightboxTagContextMenu.tsx';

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
  onToggleFileTag: (fileId: number, tagId: number, hasTag: boolean) => Promise<void>;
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
  onOpenStackManager?: (file: MediaFileItem) => void;
  onStackUpdated?: (stackId: number, updatedFiles: MediaFileItem[]) => void;
  onStackDissolved?: (stackId: number) => void;
  onStackItemRemoved?: (stackId: number, removedFileId: number, remainingFiles: MediaFileItem[]) => void;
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
}

import { lazyWithRetry } from '../utils/lazyWithRetry.ts';

const PdfLightboxStage = lazyWithRetry(() =>
  import('./PdfLightboxStage.tsx').then((m) => ({ default: m.PdfLightboxStage }))
);

export const MediaLightbox: React.FC<MediaLightboxProps> = ({
  file,
  files,
  tags,
  tagPresets = [],
  activePresetId = null,
  onApplyTagPreset,
  activeFilterTagIds,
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
}) => {
  const [showInspector, setShowInspector] = useState(true);
  const [showDesktopFileDetails, setShowDesktopFileDetails] = useState(false);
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
  const [tagSearchQuery, setTagSearchQuery] = useState('');
  const [optimisticRotation, setOptimisticRotation] = useState<{
    fileId: number;
    rotation: number;
  } | null>(null);
  const localRotation =
    file && optimisticRotation?.fileId === file.id
      ? optimisticRotation.rotation
      : file?.rotation || 0;

  // スタック内メディア兄弟リスト（差分・シリーズの即時切り替え用）
  const [stackSiblings, setStackSiblings] = useState<MediaFileItem[]>([]);
  const stackSiblingsRef = useRef<MediaFileItem[]>([]);
  useEffect(() => {
    stackSiblingsRef.current = stackSiblings;
  }, [stackSiblings]);

  // スタック展開モード (Pixivスタイル: 未展開時はカバー1枚表示＆上下スワイプで大リスト移動、展開時はスタック内全画像を連続カルーセルで閲覧＆並び替え)
  const [isStackExpanded, setIsStackExpanded] = useState<boolean>(false);
  // スタック表示時のWebtoon縦スクロール列挙モード（デフォルトは3スライド連続縦スワイプカルーセル）
  const [isVerticalScrollMode, setIsVerticalScrollMode] = useState<boolean>(false);
  const verticalScrollContainerRef = useRef<HTMLDivElement>(null);

  // iPad PDF風 左サムネイルサイドバーの開閉＆ドラッグ並べ替え
  const [isStackSidebarOpen, setIsStackSidebarOpen] = useState(true);
  const [draggedStackId, setDraggedStackId] = useState<number | null>(null);
  const [dragOverStackId, setDragOverStackId] = useState<number | null>(null);

  // ドラッグ操作時の上下端オートスクロール ＆ マウスホイールスクロール
  const isDraggingStack = draggedStackId !== null;
  const { containerRef: stackSidebarScrollRef, checkAutoScroll: checkStackSidebarAutoScroll } =
    useDragAutoScroll<HTMLDivElement>(isDraggingStack, { edgeThreshold: 60, maxSpeed: 16 });

  useEffect(() => {
    setIsStackExpanded(false); // 新しいスタックに遭遇したときはカバー未展開モードで開始
    if (!file?.stack_id) {
      setStackSiblings([]);
      stackSiblingsRef.current = [];
      return;
    }

    const currentStackId = file.stack_id;

    // 1. キャッシュヒット時は通信ゼロで即時反映 (0ms表示)
    const cached = getStackCache(currentStackId);
    if (cached) {
      stackSiblingsRef.current = cached;
      setStackSiblings(cached);
      return;
    }

    // 2. キャッシュ未存在時は AbortController でフェッチ（次のスタックへ移動時に前の不要な通信を即破棄）
    const abortController = new AbortController();
    fetch(`/api/stacks/${currentStackId}/files`, { signal: abortController.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.files)) {
          setStackCache(currentStackId, data.files);
          stackSiblingsRef.current = data.files;
          setStackSiblings(data.files);
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          // ignore
        }
      });

    return () => {
      abortController.abort(); // 連続移動時に古い通信を即座にキャンセル！
    };
  }, [file?.stack_id]);

  // 初回開いた画像の位置へ自動スクロール
  const hasInitialScrolledRef = useRef(false);
  useEffect(() => {
    hasInitialScrolledRef.current = false;
  }, [file?.stack_id, isStackExpanded]);

  useEffect(() => {
    if (isStackExpanded && isVerticalScrollMode && file?.id && stackSiblings.length > 0) {
      if (!hasInitialScrolledRef.current) {
        hasInitialScrolledRef.current = true;
        const el = document.getElementById(`stack-item-${file.id}`);
        if (el) {
          el.scrollIntoView({ behavior: 'auto', block: 'start' });
        }
      }
    }
  }, [file?.id, isStackExpanded, isVerticalScrollMode, stackSiblings]);

  // 縦スワイプ時のカレントアイテム同期
  const handleVerticalScroll = useCallback(() => {
    const container = verticalScrollContainerRef.current;
    if (!container || stackSiblings.length === 0) return;
    const containerHeight = container.clientHeight;
    if (containerHeight <= 0) return;
    const scrollTop = container.scrollTop;
    const targetIdx = Math.round(scrollTop / containerHeight);
    if (targetIdx >= 0 && targetIdx < stackSiblings.length) {
      const activeSibling = stackSiblings[targetIdx];
      if (activeSibling && activeSibling.id !== file?.id) {
        onNavigate(activeSibling);
      }
    }
  }, [stackSiblings, file?.id, onNavigate]);

  // スタック内の個別画像の前後移動ハンドラー（ID基準・Ref参照で連打時のズレやクロージャ古化を完全解消）
  const handleMoveStackItem = useCallback(
    (fileId: number, direction: 'up' | 'down') => {
      if (!file?.stack_id) return;
      const currentList = [...stackSiblingsRef.current];
      const fromIdx = currentList.findIndex((f) => f.id === fileId);
      if (fromIdx === -1) return;
      const toIdx = direction === 'up' ? fromIdx - 1 : fromIdx + 1;
      if (toIdx < 0 || toIdx >= currentList.length) return;

      const [moved] = currentList.splice(fromIdx, 1);
      currentList.splice(toIdx, 0, moved);

      // 1. 同期更新 (Ref + Cache + State: 0ms即時反映)
      stackSiblingsRef.current = currentList;
      setStackCache(file.stack_id, currentList);
      setStackSiblings(currentList);

      // 2. サイドバー追従スクロール
      requestAnimationFrame(() => {
        const container = stackSidebarScrollRef.current;
        const targetEl = document.getElementById(`sidebar-stack-item-${moved.id}`);
        if (!container || !targetEl) return;

        const cRect = container.getBoundingClientRect();
        const tRect = targetEl.getBoundingClientRect();
        const itemHeight = tRect.height || 100;

        if (direction === 'up') {
          if (tRect.top < cRect.top + itemHeight) {
            if (toIdx > 0) {
              const prevSibling = currentList[toIdx - 1];
              const prevEl = prevSibling ? document.getElementById(`sidebar-stack-item-${prevSibling.id}`) : null;
              if (prevEl) {
                prevEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
              } else {
                targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }
            } else {
              container.scrollTo({ top: 0, behavior: 'smooth' });
            }
          }
        } else {
          if (tRect.bottom > cRect.bottom - itemHeight) {
            if (toIdx < currentList.length - 1) {
              const nextSibling = currentList[toIdx + 1];
              const nextEl = nextSibling ? document.getElementById(`sidebar-stack-item-${nextSibling.id}`) : null;
              if (nextEl) {
                nextEl.scrollIntoView({ behavior: 'smooth', block: 'end' });
              } else {
                targetEl.scrollIntoView({ behavior: 'smooth', block: 'end' });
              }
            } else {
              container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
            }
          }
        }
      });

      // 3. デバウンス保存 (連打時は0msで連続描画し、停止後250msで最新順序を1回のみ保存)
      saveStackReorderDebounced(
        file.stack_id,
        currentList.map((f) => f.id),
        (savedFiles) => {
          onStackUpdated?.(file.stack_id!, savedFiles);
        }
      );
      onShowToast?.(`⇄ #${fromIdx + 1} と #${toIdx + 1} の順番を入れ替えました`);
    },
    [file?.stack_id, onStackUpdated, onShowToast]
  );

  // ドラッグ＆ドロップによる任意位置への移動ハンドラー（ID基準）
  const handleMoveStackOrderById = useCallback(
    (fromId: number, toId: number) => {
      if (!file?.stack_id || fromId === toId) return;
      const currentList = [...stackSiblingsRef.current];
      const fromIdx = currentList.findIndex((f) => f.id === fromId);
      const toIdx = currentList.findIndex((f) => f.id === toId);
      if (fromIdx === -1 || toIdx === -1) return;

      const [moved] = currentList.splice(fromIdx, 1);
      currentList.splice(toIdx, 0, moved);

      stackSiblingsRef.current = currentList;
      setStackCache(file.stack_id, currentList);
      setStackSiblings(currentList);

      saveStackReorderDebounced(
        file.stack_id,
        currentList.map((f) => f.id),
        (savedFiles) => {
          onStackUpdated?.(file.stack_id!, savedFiles);
        }
      );
      onShowToast?.(`⇄ #${fromIdx + 1} と #${toIdx + 1} の順番を入れ替えました`);
    },
    [file?.stack_id, onStackUpdated, onShowToast]
  );

  // スタック全画像の順序を一括反転ハンドラー (1→N を N→1 に)
  const handleReverseStackOrderInLightbox = useCallback(() => {
    if (!file?.stack_id || stackSiblingsRef.current.length <= 1) return;
    const newItems = [...stackSiblingsRef.current].reverse();
    stackSiblingsRef.current = newItems;
    setStackCache(file.stack_id, newItems);
    setStackSiblings(newItems);

    saveStackReorderDebounced(
      file.stack_id,
      newItems.map((f) => f.id),
      (savedFiles) => {
        onStackUpdated?.(file.stack_id!, savedFiles);
      }
    );
    onShowToast?.('⇅ スタックの並び順を反転しました');
  }, [file?.stack_id, onStackUpdated, onShowToast]);

  // スタック代表カバーの即時設定ハンドラー
  const handleSetCoverInLightbox = useCallback(
    async (fileId: number) => {
      if (!file?.stack_id) return;
      const newItems = stackSiblingsRef.current.map((f) => ({
        ...f,
        is_stack_cover: f.id === fileId ? 1 : 0,
      }));
      stackSiblingsRef.current = newItems;
      setStackCache(file.stack_id, newItems);
      setStackSiblings(newItems);

      try {
        const res = await fetch(`/api/stacks/${file.stack_id}/cover`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ coverFileId: fileId }),
        });
        if (!res.ok) throw new Error('代表カバーの設定に失敗しました');
        onShowToast?.('👑 代表カバー画像を設定しました');
        onStackUpdated?.(file.stack_id, newItems);
      } catch (err) {
        console.error('[Lightbox] set cover error:', err);
        onShowToast?.('代表カバーの設定に失敗しました');
      }
    },
    [file?.stack_id, onStackUpdated, onShowToast]
  );

  // スタック表示中に指定の画像をスタックから外す（単独メディアへ戻す）
  const handleRemoveFromStackInLightbox = useCallback(
    async (fileIdToRemove: number) => {
      if (!file?.stack_id) return;
      const stackId = file.stack_id;
      const siblings = stackSiblingsRef.current;
      const isTargetActive = file.id === fileIdToRemove;

      if (siblings.length <= 2) {
        if (!confirm('この画像をスタックから外すと残り1枚になるため、スタックは自動解散されます。よろしいですか？')) {
          return;
        }
      } else {
        if (!confirm('この画像をスタックから外して、単独のメディアに戻しますか？')) {
          return;
        }
      }

      try {
        const res = await fetch(`/api/stacks/${stackId}/files/${fileIdToRemove}`, {
          method: 'DELETE',
        });
        if (!res.ok) throw new Error('スタックからの除外に失敗しました');
        const data = await res.json();
        const remaining: MediaFileItem[] = data.files || [];

        if (remaining.length <= 1) {
          // 残り1枚以下でスタック全解散
          invalidateStackCache(stackId);
          setStackSiblings([]);
          stackSiblingsRef.current = [];
          onStackDissolved?.(stackId);

          // 現在開いている画像のスタックIDもクリアして単独表示に更新
          const updatedActive = {
            ...file,
            stack_id: null,
            stack_order: 0,
            is_stack_cover: 0,
            stack_count: undefined,
          };
          onNavigate(updatedActive);
          onShowToast?.('⧉ 残り1枚になったため、スタックを解散しました');
        } else {
          // スタック維持（2枚以上残存）
          setStackCache(stackId, remaining);
          setStackSiblings(remaining);
          stackSiblingsRef.current = remaining;
          if (onStackItemRemoved) {
            onStackItemRemoved(stackId, fileIdToRemove, remaining);
          } else {
            onStackUpdated?.(stackId, remaining);
          }

          if (isTargetActive) {
            // 外した画像を表示中だった場合は、残ったスタックの代表または先頭画像へ切り替え
            const nextActive = remaining.find((f) => Boolean(f.is_stack_cover)) || remaining[0];
            onNavigate(nextActive);
          }
          onShowToast?.('⧉ 画像をスタックから外しました');
        }
      } catch (err) {
        console.error('[Lightbox] removeFromStack error:', err);
        onShowToast?.('⚠️ スタックからの除外に失敗しました');
      }
    },
    [file, onNavigate, onStackUpdated, onStackDissolved, onStackItemRemoved, onShowToast]
  );

  // 左サイドバーのサムネイルタップ時のジャンプハンドラー (未展開時でもタップで即座に展開モード突入＆対象画像へ直行)
  const handleSelectStackSibling = (sibling: MediaFileItem) => {
    setIsStackExpanded(true);
    if (isVerticalScrollMode) {
      const el = document.getElementById(`stack-item-${sibling.id}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
      if (sibling.id !== file?.id) {
        onNavigate(sibling);
      }
    } else {
      handleNavigateWithClear(sibling);
    }
  };

  // 縦スクロールモード用：境界スワイプ／横フリック補助判定（スタック内の通常縦移動はネイティブScrollSnapに委ねて二重ジャンプを防ぐ）
  const verticalTouchRef = useRef<{
    startX: number;
    startY: number;
    startTime: number;
    startScrollTop: number;
  }>({
    startX: 0,
    startY: 0,
    startTime: 0,
    startScrollTop: 0,
  });

  const handleVerticalTouchStart = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (e.touches.length === 1) {
      verticalTouchRef.current = {
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        startTime: Date.now(),
        startScrollTop: verticalScrollContainerRef.current?.scrollTop ?? 0,
      };
    }
  };

  const handleVerticalTouchEnd = (e: React.TouchEvent) => {
    e.stopPropagation();
    const container = verticalScrollContainerRef.current;
    if (e.changedTouches.length !== 1 || !container) return;
    const endX = e.changedTouches[0].clientX;
    const endY = e.changedTouches[0].clientY;
    const deltaX = endX - verticalTouchRef.current.startX;
    const deltaY = endY - verticalTouchRef.current.startY;
    const absDeltaX = Math.abs(deltaX);
    const absDeltaY = Math.abs(deltaY);
    const duration = Date.now() - verticalTouchRef.current.startTime;

    if (duration > 800) return;

    const currentIdx = stackSiblings.findIndex((s) => s.id === file?.id);
    if (currentIdx < 0) return;

    // 1. 横スワイプ判定
    if (absDeltaX > 45 && absDeltaX >= absDeltaY * 1.2) {
      if (deltaX < 0) {
        if (currentIdx < stackSiblings.length - 1) {
          const nextSibling = stackSiblings[currentIdx + 1];
          if (nextSibling) handleSelectStackSibling(nextSibling);
        } else if (nextFile) {
          handleNavigateWithClear(nextFile);
          setIsStackExpanded(false);
        }
      } else if (deltaX > 0) {
        if (currentIdx > 0) {
          const prevSibling = stackSiblings[currentIdx - 1];
          if (prevSibling) handleSelectStackSibling(prevSibling);
        } else if (prevFile) {
          handleNavigateWithClear(prevFile);
          setIsStackExpanded(false);
        }
      }
      return;
    }

    // 2. 縦境界スワイプ判定：先頭／末尾の端からさらにスワイプした時だけ大メディアリストへ遷移
    // （スタック内のページ移動はネイティブスクロール＆ScrollSnapに任せることで戻り→移動の視線ブレを防ぐ）
    if (absDeltaY > 55 && absDeltaY >= absDeltaX * 1.2) {
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
      const startedAtTop = verticalTouchRef.current.startScrollTop <= 15;
      const startedAtBottom = verticalTouchRef.current.startScrollTop >= maxScroll - 15;
      if (deltaY < 0 && startedAtBottom && currentIdx === stackSiblings.length - 1 && nextFile) {
        handleNavigateWithClear(nextFile);
        setIsStackExpanded(false);
      } else if (deltaY > 0 && startedAtTop && currentIdx === 0 && prevFile) {
        handleNavigateWithClear(prevFile);
        setIsStackExpanded(false);
      }
    }
  };

  // iPad / タブレット用 サイドバー内スクロール判定（メディアリストと同等のネイティブスクロール感に統一＆親の画像スワイプ判定を完全遮断）
  const sidebarTouchStartPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const isSidebarScrollMovedRef = useRef<boolean>(false);

  const handleSidebarTouchStart = (e: React.TouchEvent) => {
    e.stopPropagation();
    setIsStackExpanded(true);
    if (e.touches.length !== 1) return;
    sidebarTouchStartPosRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
    isSidebarScrollMovedRef.current = false;
  };

  const handleSidebarTouchMove = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (e.touches.length !== 1) return;
    const dy = Math.abs(e.touches[0].clientY - sidebarTouchStartPosRef.current.y);
    const dx = Math.abs(e.touches[0].clientX - sidebarTouchStartPosRef.current.x);
    if (dy > 8 || dx > 8) {
      isSidebarScrollMovedRef.current = true;
    }
  };

  const sidebarTouchResetTimerRef = useRef<number | null>(null);

  const handleSidebarTouchEnd = (e: React.TouchEvent) => {
    e.stopPropagation();
    if (isSidebarScrollMovedRef.current) {
      if (sidebarTouchResetTimerRef.current !== null) {
        window.clearTimeout(sidebarTouchResetTimerRef.current);
      }
      sidebarTouchResetTimerRef.current = window.setTimeout(() => {
        isSidebarScrollMovedRef.current = false;
        sidebarTouchResetTimerRef.current = null;
      }, 100);
    }
  };
  const [isRotating, setIsRotating] = useState(false);

  // Tag Badge Context Menu (Right Click / Long Press on Tag Badge)
  interface TagContextMenuState {
    mouseX: number;
    mouseY: number;
    tag: { id: number; name: string; color: string; parent_id?: number | null };
  }
  const [tagContextMenu, setTagContextMenu] = useState<TagContextMenuState | null>(null);
  const tagLongPressTimerRef = useRef<number | null>(null);

  const handleOpenTagContextMenu = (
    e: React.MouseEvent | { clientX: number; clientY: number },
    tag: { id: number; name: string; color: string; parent_id?: number | null }
  ) => {
    setTagContextMenu({
      mouseX: e.clientX,
      mouseY: e.clientY,
      tag,
    });
  };

  const handleTouchStartTagBadge = (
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
    }, 450);
  };

  const handleTouchEndTagBadge = () => {
    if (tagLongPressTimerRef.current) {
      window.clearTimeout(tagLongPressTimerRef.current);
      tagLongPressTimerRef.current = null;
    }
  };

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

  // タグ階層ツリーと重みマップの作成（ピン留め最優先 -> ルート親タグ -> 子 -> 孫）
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

  // ファイルに付与されているタグを階層重み順（親タグ優先）にソート
  const sortedFileTags = useMemo<FileTagBadge[]>(() => {
    if (!file?.tags) return [];
    return [...file.tags].sort((a, b) => {
      const wA = tagWeightMap.get(a.id) ?? 999999;
      const wB = tagWeightMap.get(b.id) ?? 999999;
      return wA - wB;
    });
  }, [file?.tags, tagWeightMap]);

  useEffect(() => {
    setOptimisticRotation((prev) => {
      if (!prev || !file || prev.fileId !== file.id || prev.rotation === (file.rotation || 0)) {
        return null;
      }
      return prev;
    });
  }, [file?.id, file?.rotation]);

  const [scale, setScale] = useState<number>(1);
  const [position, setPosition] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isTouching, setIsTouching] = useState<boolean>(false);
  const imageStageRef = useRef<HTMLDivElement | null>(null);

  const pinchRef = useRef<{
    initialDistance: number;
    initialScale: number;
    startX: number;
    startY: number;
    initialPos: { x: number; y: number };
    midX: number;
    midY: number;
  }>({
    initialDistance: 0,
    initialScale: 1,
    startX: 0,
    startY: 0,
    initialPos: { x: 0, y: 0 },
    midX: 0,
    midY: 0,
  });

  const lastTapRef = useRef<{ time: number; x: number; y: number }>({
    time: 0,
    x: 0,
    y: 0,
  });

  // 3スライド連続カルーセル（縦スワイプ送り）用Ref
  const carouselTrackRef = useRef<HTMLDivElement | null>(null);
  const isSwipeTrackActiveRef = useRef<boolean>(false);
  const currentSwipeOffsetRef = useRef<number>(0);
  const isSwipeNavigatingRef = useRef<boolean>(false);
  const swipeNavTimerRef = useRef<number | null>(null);

  const mouseDragRef = useRef<{
    isDown: boolean;
    startX: number;
    startY: number;
    startTime: number;
    hasMoved: boolean;
  }>({
    isDown: false,
    startX: 0,
    startY: 0,
    startTime: 0,
    hasMoved: false,
  });

  useEffect(() => {
    return () => {
      if (swipeNavTimerRef.current !== null) {
        window.clearTimeout(swipeNavTimerRef.current);
      }
    };
  }, []);

  // 画像が変わったらズーム・位置・カルーセルをペイント前に即時リセット（1フレームちらつき防止）
  useLayoutEffect(() => {
    if (swipeNavTimerRef.current !== null) {
      window.clearTimeout(swipeNavTimerRef.current);
      swipeNavTimerRef.current = null;
    }
    setScale(1);
    setPosition({ x: 0, y: 0 });
    setIsTouching(false);
    if (carouselTrackRef.current) {
      carouselTrackRef.current.style.transition = 'none';
      carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
    }
    currentSwipeOffsetRef.current = 0;
    isSwipeTrackActiveRef.current = false;
    isSwipeNavigatingRef.current = false;
  }, [file?.id]);

  const handleRotate = async () => {
    if (!file || isRotating) return;
    setScale(1);
    setPosition({ x: 0, y: 0 });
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
  };

  const [isRegeneratingThumb, setIsRegeneratingThumb] = useState(false);

  const handleRegenerateThumbnail = async () => {
    if (!file || isRegeneratingThumb) return;
    setIsRegeneratingThumb(true);
    try {
      const res = await fetch(`/api/files/${file.id}/regenerate-thumbnail`, {
        method: 'POST',
      });
      const data = await res.json();
      if (data.success) {
        onThumbnailUpdated?.(file.id, data.timestamp);
      } else {
        console.error('Failed to regenerate thumbnail:', data.error);
      }
    } catch (err) {
      console.error('Failed to regenerate thumbnail:', err);
    } finally {
      setIsRegeneratingThumb(false);
    }
  };

  const touchRef = useRef({
    startX: 0,
    startY: 0,
    diffX: 0,
    diffY: 0,
    startTime: 0,
    isMultiTouch: false,
    isTracking: false,
  });

  const touchStartXRef = useRef<number>(0);
  const touchStartYRef = useRef<number>(0);
  const isSwipingCancelledRef = useRef<boolean>(false);
  const touchStartPos = useRef<{ x: number; y: number; time: number }>({ x: 0, y: 0, time: 0 });
  const lastTouchMovePos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const isTouchMoved = useRef<boolean>(false);
  const lastTouchEndTimeRef = useRef<number>(0);

  const lastWheelTimeRef = useRef<number>(0);

  const mediaStageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const seekBarRef = useRef<HTMLDivElement | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [playFeedback, setPlayFeedback] = useState<'play' | 'pause' | null>(null);
  const [isMuted, setIsMuted] = useState<boolean>(() => readSavedMuteState());
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [isScrubbing, setIsScrubbing] = useState<boolean>(false);
  const [transcodeFallbackFileId, setTranscodeFallbackFileId] = useState<number | null>(null);

  const autoAdvanceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const playFeedbackTimerRef = useRef<NodeJS.Timeout | null>(null);
  const pendingDismissTargetIdRef = useRef<number | null>(null);

  // 中央タップによる Shorts 風再生トグル ＆ アニメーション表示
  const handleTogglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (playFeedbackTimerRef.current) {
      clearTimeout(playFeedbackTimerRef.current);
    }
    if (v.paused) {
      void v.play();
      setIsPlaying(true);
      setPlayFeedback('play');
    } else {
      v.pause();
      setIsPlaying(false);
      setPlayFeedback('pause');
    }
    // 350ms 後にアニメーションアイコンを消去
    playFeedbackTimerRef.current = setTimeout(() => {
      setPlayFeedback(null);
      playFeedbackTimerRef.current = null;
    }, 350);
  }, []);

  // 動画の進捗更新（シークドラッグ中は競合しないようスキップ）
  const handleTimeUpdate = useCallback(() => {
    if (videoRef.current && !isScrubbing) {
      setCurrentTime(videoRef.current.currentTime);
    }
  }, [isScrubbing]);

  const handleLoadedMetadata = useCallback(() => {
    if (videoRef.current && videoRef.current.duration && Number.isFinite(videoRef.current.duration)) {
      setDuration(videoRef.current.duration);
    }
  }, []);

  // Shorts風極薄シークバーのX座標から再生位置を算出・反映
  const seekToClientX = useCallback(
    (clientX: number) => {
      const bar = seekBarRef.current;
      if (!bar) return;
      const rect = bar.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const effectiveDur = duration || file?.duration || 0;
      if (effectiveDur > 0) {
        const nextTime = ratio * effectiveDur;
        setCurrentTime(nextTime);
        if (videoRef.current) {
          videoRef.current.currentTime = nextTime;
        }
      }
    },
    [duration, file?.duration]
  );

  // マウスによるシークバーのドラッグ終了を画面全体で安全に補足
  useEffect(() => {
    if (!isScrubbing) return;
    const handleGlobalMouseUp = () => setIsScrubbing(false);
    window.addEventListener('mouseup', handleGlobalMouseUp);
    return () => window.removeEventListener('mouseup', handleGlobalMouseUp);
  }, [isScrubbing]);

  // 前後の画像をブラウザメモリへ先行プリロード＆事前デコード（キャッシュは上限管理＆クローズ時に即解放）
  const preloadCacheRef = useRef<Map<number, HTMLImageElement>>(new Map());

  const clearPreloadCache = useCallback(() => {
    if (preloadCacheRef.current.size === 0) return;
    for (const img of preloadCacheRef.current.values()) {
      img.src = '';
    }
    preloadCacheRef.current.clear();
  }, []);

  // コンポーネント破棄時に全タイマー・動画デコーダ・画像キャッシュを確実に解放
  useEffect(() => {
    return () => {
      if (autoAdvanceTimerRef.current) {
        clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
      if (playFeedbackTimerRef.current) {
        clearTimeout(playFeedbackTimerRef.current);
        playFeedbackTimerRef.current = null;
      }
      if (tagLongPressTimerRef.current !== null) {
        window.clearTimeout(tagLongPressTimerRef.current);
        tagLongPressTimerRef.current = null;
      }
      if (sidebarTouchResetTimerRef.current !== null) {
        window.clearTimeout(sidebarTouchResetTimerRef.current);
        sidebarTouchResetTimerRef.current = null;
      }
      if (swipeNavTimerRef.current !== null) {
        window.clearTimeout(swipeNavTimerRef.current);
        swipeNavTimerRef.current = null;
      }
      releaseVideoElement(videoRef.current);
      clearPreloadCache();
    };
  }, [clearPreloadCache]);

  // モーダルが閉じられた時（file === null）も常駐動画デコーダとプリロード画像を即時解放
  useEffect(() => {
    if (!file) {
      releaseVideoElement(videoRef.current);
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
  }, [file?.stack_id, onClose, onDismissMedia, clearPreloadCache]);

  const lastValidIndexRef = useRef<number>(0);
  const wasInFilesRef = useRef<boolean>(false);
  const lastFileIdRef = useRef<number | null>(null);

  const currentIndex = file ? files.findIndex((f) => f.id === file.id) : -1;

  // 開いているファイルが変わった時、またはインデックスが更新された時の追跡
  useEffect(() => {
    if (!file) {
      lastFileIdRef.current = null;
      wasInFilesRef.current = false;
      return;
    }

    if (lastFileIdRef.current !== file.id) {
      // 別のファイルが開かれた（選択トレイからのクリックや直接オープンなど）
      lastFileIdRef.current = file.id;
      const inList = files.some((f) => f.id === file.id);
      wasInFilesRef.current = inList;
      if (inList && currentIndex >= 0) {
        lastValidIndexRef.current = currentIndex;
      }
    } else {
      // 同じファイルを開いている最中
      if (currentIndex >= 0) {
        lastValidIndexRef.current = currentIndex;
        wasInFilesRef.current = true;
      }
    }
  }, [file, files, currentIndex]);

  // タグ解除などにより「閲覧中に」現在のメディアが親の files から除外された場合の自動次送り制御（孤立防止）
  useEffect(() => {
    if (!file) return;

    // 開いた時点でリスト外だったファイル（選択トレイ等から開いた場合）は自動次送りの対象外とする
    if (!wasInFilesRef.current) {
      return;
    }

    // 全メディアを仕分け終わってリストが0件になった場合、自動的に閉じる
    if (files.length === 0) {
      onShowToast?.('✨ 仕分けが完了しました');
      handleCloseWithClear();
      return;
    }

    // 現在のファイルがリストに存在するか確認
    const stillExists = files.some((f) => f.id === file.id);
    if (!stillExists) {
      // 直前までリストに存在していたが、タグ操作等でリストから外れた場合：
      // 直前のインデックス位置にある「次の画像」（末尾だった場合は直前の画像）へ移行
      const nextIndex = Math.min(lastValidIndexRef.current, files.length - 1);
      const nextMedia = files[nextIndex];
      if (nextMedia) {
        handleNavigateWithClear(nextMedia);
      } else {
        onShowToast?.('✨ 仕分けが完了しました');
        handleCloseWithClear();
      }
    }
  }, [files, file, handleCloseWithClear, handleNavigateWithClear, onShowToast]);

  const prevFile = currentIndex > 0 ? files[currentIndex - 1] : null;
  const nextFile =
    currentIndex >= 0 && currentIndex < files.length - 1 ? files[currentIndex + 1] : null;

  // 前後のスタックアイテムを先行事前フェッチ（次へ送った瞬間にすでに中身が揃っている状態を作る）
  useEffect(() => {
    if (nextFile?.stack_id) prefetchStackFiles(nextFile.stack_id);
    if (prevFile?.stack_id) prefetchStackFiles(prevFile.stack_id);
  }, [nextFile?.stack_id, prevFile?.stack_id]);

  // スタック画像表示中におけるスタック内カレント位置（#1, #2…）
  const stackCurrentIndex = useMemo(() => {
    if (!file || stackSiblings.length === 0) return -1;
    return stackSiblings.findIndex((s) => s.id === file.id);
  }, [file, stackSiblings]);

  // スタック表示時の有効な「次へ」「前へ」ターゲット
  // スタック画像閲覧時はスタック内の次画像（2枚目・3枚目）を最優先し、末尾に達したら次のファイルへ進む
  const effectiveNextFile = useMemo(() => {
    if (stackSiblings.length > 1 && stackCurrentIndex >= 0) {
      if (stackCurrentIndex < stackSiblings.length - 1) {
        return stackSiblings[stackCurrentIndex + 1];
      }
    }
    return nextFile;
  }, [stackSiblings, stackCurrentIndex, nextFile]);

  const effectivePrevFile = useMemo(() => {
    if (stackSiblings.length > 1 && stackCurrentIndex >= 0) {
      if (stackCurrentIndex > 0) {
        return stackSiblings[stackCurrentIndex - 1];
      }
    }
    return prevFile;
  }, [stackSiblings, stackCurrentIndex, prevFile]);

  // 拡大ビュワー＆スタックビュワーの「次へ」「前へ」ターゲット分離
  // 通常拡大ビュワー時はスタックトップ表示のまま全体リスト（nextFile / prevFile）へ進み、
  // ビュワーモードボタンまたはスタックサイドバー操作でスタックビュワーモードに入った時のみスタック内を巡回する
  const targetNext = isStackExpanded ? effectiveNextFile : nextFile;
  const targetPrev = isStackExpanded ? effectivePrevFile : prevFile;

  // カルーセルスライド用メディアURL取得
  const getSlideMediaSrc = useCallback((target: MediaFileItem) => {
    if (target.media_type === 'image') {
      return `/stream/${target.id}`;
    }
    if (target.thumbnail_path) {
      return `/thumbnails/${target.thumbnail_path.replace(/\\/g, '/')}`;
    }
    if (target.file_hash) {
      return `/thumbnails/${target.file_hash}.webp`;
    }
    return `/api/files/${target.id}/thumbnail`;
  }, []);

  // 前後の画像をブラウザメモリへ先行プリロード＆事前デコード（次送り時の暗転・読み込みラグを解消、連打時はデバウンスで通信抑制）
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
          if (target && target.media_type === 'image') {
            activeTargetIds.add(target.id);
            if (!preloadCacheRef.current.has(target.id)) {
              const img = new Image();
              img.src = `/stream/${target.id}`;
              if (typeof img.decode === 'function') {
                img.decode().catch(() => {
                  // ignore decode errors
                });
              }
              preloadCacheRef.current.set(target.id, img);
            }
          }
        }
      }

      // スタック画像閲覧時：現在位置の前後1枚をスマートプリロード（全件一括原本ロードを完全排除）
      if (stackSiblings.length > 1 && stackCurrentIndex >= 0) {
        const neighborIndices = [stackCurrentIndex - 1, stackCurrentIndex + 1];
        for (const nIdx of neighborIndices) {
          if (nIdx >= 0 && nIdx < stackSiblings.length) {
            const sibling = stackSiblings[nIdx];
            if (sibling && sibling.media_type === 'image') {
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

      // 3スライドカルーセル用の直近前後ターゲット（通常画像・スタック画像問わず）を即時デコード
      for (const immediateTarget of [targetNext, targetPrev]) {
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

      // メモリ肥大化防止のため範囲外のキャッシュを解放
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
  }, [currentIndex, files, file?.id, isStackExpanded, stackCurrentIndex, targetNext, targetPrev]);

  // タグ付与・解除時の即時反映（検索・除外・未タグ等の条件外れ判定と次画像への0ms遷移はApp側のapplyOptimisticTagChangesで一括同期実行）
  const handleToggleTagWithAutoAdvance = useCallback(
    (tagId: number, isCurrentlyActive: boolean) => {
      if (!file) return;
      void onToggleFileTag(file.id, tagId, isCurrentlyActive);
    },
    [file, onToggleFileTag]
  );

  // Auto pre-load next chunk if nearing end of loaded files
  useEffect(() => {
    if (currentIndex >= 0 && currentIndex >= files.length - 3 && hasMore && onLoadMore) {
      onLoadMore();
    }
  }, [currentIndex, files.length, hasMore, onLoadMore]);

  // Video and Navigation state lifecycle with leak prevention
  useEffect(() => {
    const v = videoRef.current;
    setCurrentTime(0);
    setDuration(file?.duration || 0);
    setIsPlaying(true);
    setPlayFeedback(null);
    setIsScrubbing(false);
    setIsBottomSheetOpen(false);
    setTagSearchQuery('');
    touchRef.current.isMultiTouch = false;
    touchRef.current.isTracking = false;
    touchStartXRef.current = 0;
    touchStartYRef.current = 0;
    isSwipingCancelledRef.current = false;
    isTouchMoved.current = false;

    return () => {
      // 画面から消える動画要素を即座に停止＆ソース解放して多重再生・メモリリークを完全防止
      releaseVideoElement(v);
    };
  }, [file?.id]);

  // 別の動画へ切り替わった直後もミュート状態を DOM 側へ確実に同期する
  useEffect(() => {
    if (file?.media_type !== 'video') return;
    if (videoRef.current && videoRef.current.muted !== isMuted) {
      videoRef.current.muted = isMuted;
    }
  }, [file?.id, file?.media_type, isMuted]);

  useEffect(() => {
    if (!file) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      // Do not intercept keys while a native modal <dialog> (e.g. AiSimilarModal) is open
      if (document.querySelector('dialog[open]')) {
        return;
      }
      // If typing in input/textarea/select, don't trigger navigation/tagging shortcuts
      const targetEl = e.target as HTMLElement | null;
      const tagName = targetEl?.tagName;
      if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT' || targetEl?.isContentEditable) {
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
          setScale(1);
          setPosition({ x: 0, y: 0 });
        } else {
          handleCloseWithClear();
        }
      } else if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setShowInspector(true);
        requestAnimationFrame(() => {
          tagTreeSearchInputRef.current?.focus();
        });
      } else if (e.key >= '1' && e.key <= '9' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const idx = Number(e.key) - 1;
        const quickPinned = tags.filter((t) => t.is_pinned === 1 && !t.is_category);
        const targetTag = quickPinned[idx];
        if (targetTag) {
          e.preventDefault();
          const isActive = file.tags.some((t) => t.id === targetTag.id);
          void handleToggleTagWithAutoAdvance(targetTag.id, isActive);
        }
      } else if (e.key === ' ' || e.code === 'Space') {
        if (file?.media_type === 'video' && !isBottomSheetOpen) {
          e.preventDefault();
          handleTogglePlay();
        }
      } else if (e.key === 'f' || e.key === 'F') {
        if (!e.ctrlKey && !e.metaKey && !e.altKey) {
          onToggleFavorite?.(file.id, !Boolean(file.is_favorite));
        }
      } else if (e.key === 'ArrowDown' || e.key === 'j') {
        if (targetNext) handleNavigateWithClear(targetNext);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        if (targetPrev) handleNavigateWithClear(targetPrev);
      } else if (e.key === 'ArrowLeft' && targetPrev) {
        handleNavigateWithClear(targetPrev);
      } else if (e.key === 'ArrowRight' && targetNext) {
        handleNavigateWithClear(targetNext);
      } else if (e.key === 'r' || e.key === 'R') {
        if (!isBottomSheetOpen) {
          void handleRotate();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    file,
    targetPrev,
    targetNext,
    handleCloseWithClear,
    handleNavigateWithClear,
    handleTogglePlay,
    isBottomSheetOpen,
    showTagPicker,
    localRotation,
    isRotating,
    scale,
    isStackExpanded,
  ]);

  // Android / iOS Chrome の Pull-to-Refresh やアドレスバー伸縮による touchcancel 割り込みを物理的に抑止
  // ※ただしサイドバーや縦スクロールコンテナ等の内部スクロール領域は絶対に阻害しない
  useEffect(() => {
    const el = mediaStageRef.current;
    if (!el) return;
    const preventNativeScrollOnSwipe = (e: TouchEvent) => {
      if (isBottomSheetOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.closest('.stack-sidebar-scroll') ||
          target.closest('.vertical-scroll-container') ||
          target.closest('.overflow-y-auto'))
      ) {
        return;
      }
      if (e.touches.length === 1 && e.cancelable) {
        e.preventDefault();
      }
    };
    el.addEventListener('touchmove', preventNativeScrollOnSwipe, { passive: false });
    return () => {
      el.removeEventListener('touchmove', preventNativeScrollOnSwipe);
    };
  }, [isBottomSheetOpen, file?.id]);

  const applyMuteState = useCallback((nextMuted: boolean) => {
    setIsMuted(nextMuted);
    saveMuteState(nextMuted);
    if (videoRef.current && videoRef.current.muted !== nextMuted) {
      videoRef.current.muted = nextMuted;
    }
  }, []);

  if (!file) return null;

  const isViewportPinchZoomed = () =>
    typeof window !== 'undefined' &&
    window.visualViewport != null &&
    window.visualViewport.scale > 1.05;

  const handleTouchStart = (e: React.TouchEvent) => {
    // サイドバー内部の操作時は親のスワイプ送りトラッキングを完全に除外（サイドバー独自のスクロールを保護）
    const target = e.target as HTMLElement | null;
    if (target && (target.closest('.stack-sidebar-scroll') || target.closest('[data-stack-sidebar]'))) {
      isSwipingCancelledRef.current = true;
      touchRef.current.isTracking = false;
      return;
    }

    // ボトムシートが開いているときはスワイプ送り・ズームを無効化
    if (isBottomSheetOpen) {
      isSwipingCancelledRef.current = true;
      isTouchMoved.current = true;
      return;
    }

    if (file?.media_type === 'image' && e.touches.length === 2) {
      // 2本指ピンチズーム開始
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      pinchRef.current.initialDistance = dist;
      pinchRef.current.initialScale = scale;
      pinchRef.current.initialPos = { ...position };
      pinchRef.current.midX = (t1.clientX + t2.clientX) / 2;
      pinchRef.current.midY = (t1.clientY + t2.clientY) / 2;
      setIsTouching(true);
      touchRef.current.isMultiTouch = true;
      touchRef.current.isTracking = false;
      isSwipingCancelledRef.current = true;
      isTouchMoved.current = true;
      return;
    }

    if (file?.media_type === 'image' && e.touches.length === 1 && scale > 1.05) {
      // 拡大中の1本指パン移動開始（ダブルタップ縮小判定のため開始座標・時刻も記録する）
      const startX = e.touches[0].clientX;
      const startY = e.touches[0].clientY;
      const now = Date.now();
      touchStartPos.current = { x: startX, y: startY, time: now };
      lastTouchMovePos.current = { x: startX, y: startY };
      pinchRef.current.startX = startX;
      pinchRef.current.startY = startY;
      pinchRef.current.initialPos = { ...position };
      setIsTouching(true);
      touchRef.current.isMultiTouch = false;
      touchRef.current.isTracking = false; // 拡大中はスワイプ送りを無効化
      isSwipingCancelledRef.current = true;
      isTouchMoved.current = true;
      return;
    }

    if (e.touches.length !== 1) {
      touchRef.current.isMultiTouch = true;
      touchRef.current.isTracking = false;
      isSwipingCancelledRef.current = true;
      isTouchMoved.current = true;
      return;
    }

    const startX = e.touches[0].clientX;
    const startY = e.touches[0].clientY;
    const now = Date.now();

    touchStartPos.current = { x: startX, y: startY, time: now };
    lastTouchMovePos.current = { x: startX, y: startY };
    isTouchMoved.current = false;

    touchStartXRef.current = startX;
    touchStartYRef.current = startY;
    isSwipingCancelledRef.current = false;

    touchRef.current.isMultiTouch = false;
    touchRef.current.isTracking = true;
    touchRef.current.startX = startX;
    touchRef.current.startY = startY;
    touchRef.current.diffX = 0;
    touchRef.current.diffY = 0;
    touchRef.current.startTime = now;

    // 3スライドカルーセル状態初期化
    if (!isSwipeNavigatingRef.current) {
      isSwipeTrackActiveRef.current = false;
      currentSwipeOffsetRef.current = 0;
      if (carouselTrackRef.current) {
        carouselTrackRef.current.style.transition = 'none';
        carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (isBottomSheetOpen) {
      isSwipingCancelledRef.current = true;
      isTouchMoved.current = true;
      return;
    }

    if (file?.media_type === 'image' && e.touches.length === 2) {
      isSwipingCancelledRef.current = true;
      isTouchMoved.current = true;
      // 2本指ピンチズーム中
      const t1 = e.touches[0];
      const t2 = e.touches[1];
      const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
      if (pinchRef.current.initialDistance > 0) {
        const factor = dist / pinchRef.current.initialDistance;
        const nextScale = Math.min(Math.max(pinchRef.current.initialScale * factor, 1.0), 5.0);
        setScale(nextScale);

        // 重心移動（ピンチ中の同時パン）
        const currentMidX = (t1.clientX + t2.clientX) / 2;
        const currentMidY = (t1.clientY + t2.clientY) / 2;
        const dx = currentMidX - pinchRef.current.midX;
        const dy = currentMidY - pinchRef.current.midY;
        setPosition({
          x: pinchRef.current.initialPos.x + dx,
          y: pinchRef.current.initialPos.y + dy,
        });
      }
      return;
    }

    if (file?.media_type === 'image' && e.touches.length === 1 && scale > 1.05) {
      isSwipingCancelledRef.current = true;
      isTouchMoved.current = true;
      // 2本指から1本指に切り替わった直後の飛び跳ね防止
      if (touchRef.current.isMultiTouch) {
        touchRef.current.isMultiTouch = false;
        pinchRef.current.startX = e.touches[0].clientX;
        pinchRef.current.startY = e.touches[0].clientY;
        pinchRef.current.initialPos = { ...position };
      }
      // 拡大中の1本指パン移動
      const dx = e.touches[0].clientX - pinchRef.current.startX;
      const dy = e.touches[0].clientY - pinchRef.current.startY;
      setPosition({
        x: pinchRef.current.initialPos.x + dx,
        y: pinchRef.current.initialPos.y + dy,
      });
      return;
    }

    if (e.touches.length !== 1) {
      touchRef.current.isMultiTouch = true;
      touchRef.current.isTracking = false;
      isSwipingCancelledRef.current = true;
      isTouchMoved.current = true;
      return;
    }

    const currentX = e.touches[0].clientX;
    const currentY = e.touches[0].clientY;
    lastTouchMovePos.current = { x: currentX, y: currentY };

    const deltaX = currentX - touchStartPos.current.x;
    const deltaY = currentY - touchStartPos.current.y;
    const absDeltaX = Math.abs(deltaX);
    const absDeltaY = Math.abs(deltaY);

    touchRef.current.diffX = deltaX;
    touchRef.current.diffY = deltaY;

    // 12px以上動いた場合は「タップではない（移動あり）」とマークして誤再生トグルを防止
    if (absDeltaX > 12 || absDeltaY > 12) {
      isTouchMoved.current = true;
    }

    // 画像モード：1:1指追従 縦スワイプ3スライドカルーセル
    if (
      file?.media_type === 'image' &&
      !(isStackExpanded && isVerticalScrollMode) &&
      scale <= 1.05 &&
      !isSwipingCancelledRef.current &&
      !isSwipeNavigatingRef.current
    ) {
      if (isSwipeTrackActiveRef.current || (absDeltaY > 8 && absDeltaY >= absDeltaX * 1.05)) {
        isSwipeTrackActiveRef.current = true;
        let offset = deltaY;
        // 端でのラバーバンド抵抗（前後の画像が存在しない場合）
        if (deltaY > 0 && !targetPrev) {
          offset = deltaY * 0.32;
        } else if (deltaY < 0 && !targetNext) {
          offset = deltaY * 0.32;
        }
        currentSwipeOffsetRef.current = offset;
        if (carouselTrackRef.current) {
          carouselTrackRef.current.style.transition = 'none';
          carouselTrackRef.current.style.transform = `translate3d(0, ${offset}px, 0)`;
        }
      } else if (absDeltaX > 15 && absDeltaX > absDeltaY * 1.2 && !isSwipeTrackActiveRef.current) {
        // 明確な横スワイプ意図の場合は縦カルーセルをキャンセル
        isSwipingCancelledRef.current = true;
      }
    }

    // 動画モード時のみ明確な横スワイプをキャンセル（Shorts誤爆防止）
    if (file?.media_type === 'video' && absDeltaX > 80 && absDeltaX > absDeltaY * 1.5) {
      isSwipingCancelledRef.current = true;
    }
  };

  const handleTouchCancel = () => {
    setIsTouching(false);
    if (carouselTrackRef.current && currentSwipeOffsetRef.current !== 0) {
      carouselTrackRef.current.style.transition = 'transform 0.25s cubic-bezier(0.25, 1, 0.5, 1)';
      carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
    }
    currentSwipeOffsetRef.current = 0;
    isSwipeTrackActiveRef.current = false;
    touchRef.current.isMultiTouch = false;
    touchRef.current.isTracking = false;
    isSwipingCancelledRef.current = true;
    isTouchMoved.current = true;
  };

  // 縦3スライドカルーセルの完了／スプリングバック共通処理（タッチ・マウス兼用）
  const finishVerticalCarouselSwipe = (durationMs: number) => {
    const currentOffset = currentSwipeOffsetRef.current;
    const slideHeight =
      carouselTrackRef.current?.clientHeight ||
      carouselTrackRef.current?.parentElement?.clientHeight ||
      window.innerHeight;
    const gutter = 32;
    const threshold = Math.min(Math.max(slideHeight * 0.18, 50), 160);
    const isFlick = durationMs < 320 && Math.abs(currentOffset) > 30;

    const commitSlide = (target: MediaFileItem, translateY: number) => {
      isSwipeNavigatingRef.current = true;
      if (carouselTrackRef.current) {
        carouselTrackRef.current.style.transition =
          'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1)';
        carouselTrackRef.current.style.transform = `translate3d(0, ${translateY}px, 0)`;
      }
      if (swipeNavTimerRef.current !== null) {
        window.clearTimeout(swipeNavTimerRef.current);
      }
      swipeNavTimerRef.current = window.setTimeout(() => {
        swipeNavTimerRef.current = null;
        handleNavigateWithClear(target);
        // 対象IDが変わらなかった場合のフォールバックリセット（通常はuseLayoutEffectでペイント前リセット）
        if (target.id === file?.id) {
          currentSwipeOffsetRef.current = 0;
          if (carouselTrackRef.current) {
            carouselTrackRef.current.style.transition = 'none';
            carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
          }
          isSwipeNavigatingRef.current = false;
        }
      }, 220);
    };

    if ((currentOffset < -threshold || (isFlick && currentOffset < 0)) && targetNext) {
      commitSlide(targetNext, -(slideHeight + gutter));
      return;
    }
    if ((currentOffset > threshold || (isFlick && currentOffset > 0)) && targetPrev) {
      commitSlide(targetPrev, slideHeight + gutter);
      return;
    }

    if (carouselTrackRef.current) {
      carouselTrackRef.current.style.transition =
        'transform 0.25s cubic-bezier(0.25, 1, 0.5, 1)';
      carouselTrackRef.current.style.transform = 'translate3d(0, 0, 0)';
    }
    currentSwipeOffsetRef.current = 0;
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    setIsTouching(false);
    lastTouchEndTimeRef.current = Date.now();

    if (isBottomSheetOpen) {
      isSwipingCancelledRef.current = true;
      return;
    }

    if (e.changedTouches.length === 0) {
      touchRef.current.isTracking = false;
      return;
    }

    const touchEndX = e.changedTouches[0].clientX;
    const touchEndY = e.changedTouches[0].clientY;
    const deltaX = touchEndX - touchStartPos.current.x;
    const deltaY = touchEndY - touchStartPos.current.y;
    const absDeltaX = Math.abs(deltaX);
    const absDeltaY = Math.abs(deltaY);
    const touchDuration = Date.now() - touchStartPos.current.time;

    touchRef.current.diffX = deltaX;
    touchRef.current.diffY = deltaY;

    // --- 動画モード：Shorts風のタップ再生トグル ＆ 縦スナップ送り ---
    if (file?.media_type === 'video') {
      if (touchRef.current.isMultiTouch) {
        if (e.touches.length === 0) touchRef.current.isMultiTouch = false;
        touchRef.current.isTracking = false;
        return;
      }

      // 1. 純粋な短タップ（移動量12px未満 ＆ 280ms以内）のみ 再生/一時停止をトグル
      if (
        !isTouchMoved.current &&
        absDeltaX < 12 &&
        absDeltaY < 12 &&
        touchDuration < 280
      ) {
        touchRef.current.isTracking = false;
        handleTogglePlay();
        return;
      }

      // 2. 縦フリック（Shorts送り）判定:
      if (
        !isSwipingCancelledRef.current &&
        absDeltaY > 45 &&
        absDeltaY >= absDeltaX * 1.25 &&
        touchDuration < 900
      ) {
        touchRef.current.isTracking = false;
        if (deltaY < 0 && nextFile) {
          handleNavigateWithClear(nextFile); // 上スワイプ -> 次のメディア
        } else if (deltaY > 0 && prevFile) {
          handleNavigateWithClear(prevFile); // 下スワイプ -> 前のメディア
        }
        return;
      }

      touchRef.current.isTracking = false;
      return;
    }

    // --- 画像モード：ダブルタップ拡大 ＆ ズーム・パン制御 ---
    if (file?.media_type === 'image' && e.changedTouches.length === 1) {
      const target = e.target as HTMLElement | null;
      const isControlTap = Boolean(
        target?.closest('button') || target?.closest('input') || target?.closest('[data-no-swipe]')
      );
      const isTap = !isControlTap && absDeltaX < 20 && absDeltaY < 20 && touchDuration < 320;

      if (isTap) {
        const now = Date.now();
        const timeSinceLastTap = now - lastTapRef.current.time;
        const distFromLastTap = Math.hypot(
          touchEndX - lastTapRef.current.x,
          touchEndY - lastTapRef.current.y
        );

        if (timeSinceLastTap < 350 && distFromLastTap < 48) {
          // ダブルタップ成立（iCloud写真 / Googleフォト風のタップ位置基準ズーム）
          lastTapRef.current = { time: 0, x: 0, y: 0 };
          toggleDoubleTapZoom(touchEndX, touchEndY);
          isSwipingCancelledRef.current = true;
          touchRef.current.isTracking = false;
          touchRef.current.isMultiTouch = false;
          return;
        } else {
          lastTapRef.current = { time: now, x: touchEndX, y: touchEndY };
        }
      }

      // 1.05未満に縮小された場合は等倍・原点へバウンドリセット
      if (scale < 1.05) {
        setScale(1);
        setPosition({ x: 0, y: 0 });
      } else {
        // 拡大中 (scale > 1.05) はスワイプ送りを完全ロック（バイパス）して終了
        isSwipingCancelledRef.current = true;
        touchRef.current.isTracking = false;
        touchRef.current.isMultiTouch = false;
        return;
      }
    }

    if (touchRef.current.isMultiTouch || isViewportPinchZoomed() || isSwipingCancelledRef.current) {
      if (e.touches.length === 0) {
        touchRef.current.isMultiTouch = false;
      }
      touchRef.current.isTracking = false;
      return;
    }

    if (!touchRef.current.isTracking) {
      return;
    }

    touchRef.current.isTracking = false;

    // 画像モード：縦スワイプ3スライドカルーセルの送り判定
    if (
      file?.media_type === 'image' &&
      !(isStackExpanded && isVerticalScrollMode) &&
      scale <= 1.05 &&
      isSwipeTrackActiveRef.current
    ) {
      isSwipeTrackActiveRef.current = false;
      finishVerticalCarouselSwipe(touchDuration);
      return;
    }

    // 長押しドラッグやゆっくりしたスクロールは除外（900ms以内）
    if (touchDuration > 900) return;

    // 画像モードフォールバック（高速縦フリックなど touchmove 開始前に離された場合）
    if (file?.media_type === 'image') {
      const isVerticalSwipe = absDeltaY > 40 && absDeltaY >= absDeltaX * 1.15;
      if (isVerticalSwipe) {
        if (deltaY < 0 && targetNext) {
          handleNavigateWithClear(targetNext);
        } else if (deltaY > 0 && targetPrev) {
          handleNavigateWithClear(targetPrev);
        }
      }
    }
  };

  // PC向け：マウスドラッグによる縦スワイプ送り
  const handleMouseDownCarousel = (e: React.MouseEvent) => {
    if (e.button !== 0) return; // 左クリックのみ
    if (
      file?.media_type !== 'image' ||
      (isStackExpanded && isVerticalScrollMode) ||
      scale > 1.05 ||
      isSwipeNavigatingRef.current
    )
      return;
    const target = e.target as HTMLElement;
    if (
      target.closest('button') ||
      target.closest('input') ||
      target.closest('[data-no-swipe]')
    )
      return;

    mouseDragRef.current = {
      isDown: true,
      startX: e.clientX,
      startY: e.clientY,
      startTime: Date.now(),
      hasMoved: false,
    };
    if (carouselTrackRef.current) {
      carouselTrackRef.current.style.transition = 'none';
    }
  };

  const handleMouseMoveCarousel = (e: React.MouseEvent) => {
    if (!mouseDragRef.current.isDown) return;
    const deltaX = e.clientX - mouseDragRef.current.startX;
    const deltaY = e.clientY - mouseDragRef.current.startY;
    if (!mouseDragRef.current.hasMoved && Math.hypot(deltaX, deltaY) > 6) {
      mouseDragRef.current.hasMoved = true;
    }
    if (!mouseDragRef.current.hasMoved) return;

    let offset = deltaY;
    if (deltaY > 0 && !targetPrev) {
      offset = deltaY * 0.32;
    } else if (deltaY < 0 && !targetNext) {
      offset = deltaY * 0.32;
    }
    currentSwipeOffsetRef.current = offset;
    if (carouselTrackRef.current) {
      carouselTrackRef.current.style.transition = 'none';
      carouselTrackRef.current.style.transform = `translate3d(0, ${offset}px, 0)`;
    }
  };

  const handleMouseUpCarousel = () => {
    if (!mouseDragRef.current.isDown) return;
    mouseDragRef.current.isDown = false;
    if (!mouseDragRef.current.hasMoved) return;

    finishVerticalCarouselSwipe(Date.now() - mouseDragRef.current.startTime);
  };

  // iCloud写真 / Googleフォト風のタップ位置基準ダブルタップ（ダブルクリック）ズーム切替
  const toggleDoubleTapZoom = (clientX: number, clientY: number) => {
    if (file?.media_type !== 'image') return;
    if (scale > 1.05) {
      setScale(1);
      setPosition({ x: 0, y: 0 });
      return;
    }
    const targetScale = 2.5;
    const rect = imageStageRef.current?.getBoundingClientRect();
    if (rect) {
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = clientX - cx;
      const dy = clientY - cy;
      const maxOffsetX = (rect.width * (targetScale - 1)) / 2;
      const maxOffsetY = (rect.height * (targetScale - 1)) / 2;
      const nextX = Math.max(-maxOffsetX, Math.min(maxOffsetX, -dx * (targetScale - 1)));
      const nextY = Math.max(-maxOffsetY, Math.min(maxOffsetY, -dy * (targetScale - 1)));
      setScale(targetScale);
      setPosition({ x: nextX, y: nextY });
    } else {
      setScale(targetScale);
      setPosition({ x: 0, y: 0 });
    }
  };

  // PC向けダブルクリックでの瞬時ズーム切替
  const handleDoubleClick = (e: React.MouseEvent) => {
    if (Date.now() - lastTouchEndTimeRef.current < 450) return;
    if (file?.media_type !== 'image' || mouseDragRef.current.hasMoved) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button') || target?.closest('input') || target?.closest('[data-no-swipe]')) {
      return;
    }
    toggleDoubleTapZoom(e.clientX, e.clientY);
  };

  // PCマウスクリック時：タッチ直後の合成clickイベントを除外した上で再生/一時停止をトグル
  const handleVideoAreaClick = () => {
    if (Date.now() - lastTouchEndTimeRef.current < 450) return;
    if (
      Math.abs(touchRef.current.diffX) >= 10 ||
      Math.abs(touchRef.current.diffY) >= 10
    ) {
      return;
    }
    handleTogglePlay();
  };

  // Shorts右サイドアクション：タグ管理パネル展開
  const handleOpenTagManager = () => {
    setShowTagPicker(true);
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setIsBottomSheetOpen(true);
    } else {
      setShowInspector(true);
    }
  };

  // Shorts右サイドアクション：詳細インスペクター開閉
  const handleToggleInspector = () => {
    if (typeof window !== 'undefined' && window.innerWidth < 1024) {
      setIsBottomSheetOpen((prev) => !prev);
    } else {
      setShowInspector((prev) => !prev);
    }
  };

  // PC向け：一定以上のマウスホイール回転でサクサク送り（拡大中は誤送り防止のためロック）
  const handleWheelNavigation = (e: React.WheelEvent) => {
    // 展開中の縦スクロールモード中は親のメディアめくりをブロックし、スタック縦スクロールに任せる
    if ((isStackExpanded && isVerticalScrollMode) || isBottomSheetOpen || isViewportPinchZoomed() || scale > 1.05) return;

    const now = Date.now();
    if (now - lastWheelTimeRef.current < 350) return; // 350ms クールダウン

    if (e.deltaY > 55 && targetNext) {
      lastWheelTimeRef.current = now;
      handleNavigateWithClear(targetNext);
    } else if (e.deltaY < -55 && targetPrev) {
      lastWheelTimeRef.current = now;
      handleNavigateWithClear(targetPrev);
    }
  };

  // 縦スクロールモード用：マウスホイールで1ノッチごとに次のスライドへスムーズ遷移（末尾・先頭では大メディアリストへ進む）
  const handleVerticalScrollWheel = (e: React.WheelEvent) => {
    e.stopPropagation();
    const container = verticalScrollContainerRef.current;
    if (!container || stackSiblings.length === 0) return;
    const now = Date.now();
    if (now - lastWheelTimeRef.current < 260) return; // 260ms クールダウンでサクサク1枚送り

    const containerHeight = container.clientHeight;
    const maxScroll = container.scrollHeight - containerHeight;
    const isAtBottom = container.scrollTop >= maxScroll - 15;
    const isAtTop = container.scrollTop <= 15;

    if (e.deltaY > 25) {
      if (isAtBottom && nextFile) {
        lastWheelTimeRef.current = now;
        handleNavigateWithClear(nextFile);
        setIsStackExpanded(false);
        return;
      }
      lastWheelTimeRef.current = now;
      container.scrollBy({ top: containerHeight, behavior: 'smooth' });
    } else if (e.deltaY < -25) {
      if (isAtTop && prevFile) {
        lastWheelTimeRef.current = now;
        handleNavigateWithClear(prevFile);
        setIsStackExpanded(false);
        return;
      }
      lastWheelTimeRef.current = now;
      container.scrollBy({ top: -containerHeight, behavior: 'smooth' });
    }
  };

  const stopTouchPropagation = (e: React.TouchEvent | React.MouseEvent) => {
    e.stopPropagation();
  };

  const toggleMute = () => {
    applyMuteState(!isMuted);
  };

  const attachedTagIds = new Set(file.tags.map((t) => t.id));
  const pinnedTags = tags.filter((t) => t.is_pinned === 1 && !t.is_category);

  const assignableTags = tags.filter((t) => !t.is_category);
  const filteredTags = tagSearchQuery.trim()
    ? assignableTags.filter((t) =>
        t.name.toLowerCase().includes(tagSearchQuery.trim().toLowerCase())
      )
    : assignableTags;

  // 共通インスペクターコンテンツ（PCサイドバー ＆ iPadボトムシート兼用）
  const renderInspectorContent = () => (
    <div className="space-y-5">
      {/* Pinned Tags (One-Tap Quick Toggle + 1-Click Preset Bar) */}
      {(pinnedTags.length > 0 || tagPresets.length > 0) && (
        <div className="space-y-2 p-2.5 rounded-xl bg-[#16161b] border border-[#2a2a32]">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-amber-400 flex items-center gap-1.5">
              <Pin className="w-3.5 h-3.5" />
              <span>ピン留め分類 (ワンタップON/OFF)</span>
            </div>
            <span className="text-[10px] text-zinc-500 font-mono">
              {pinnedTags.filter((t) => attachedTagIds.has(t.id)).length}/{pinnedTags.length} 付与中
            </span>
          </div>

          {/* 1-Click Preset Switching Pill Bar inside Lightbox */}
          {tagPresets.length > 0 && (
            <div className="flex items-center gap-1 overflow-x-auto pb-1 scrollbar-none border-b border-[#25252d]">
              {tagPresets.map((p) => {
                const isActive = p.id === activePresetId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => void onApplyTagPreset?.(p.id)}
                    title={`プリセット「${p.name}」に切替`}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold flex items-center gap-1 shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                      isActive
                        ? 'bg-amber-500 text-zinc-950 shadow-xs'
                        : 'bg-[#22222a] text-zinc-300 hover:bg-[#2c2c36] hover:text-white border border-zinc-700/60'
                    }`}
                  >
                    <Sparkles className={`w-2.5 h-2.5 ${isActive ? 'text-zinc-950' : 'text-amber-400'}`} />
                    <span className="truncate max-w-[110px]">{p.name}</span>
                  </button>
                );
              })}
            </div>
          )}

          {pinnedTags.length > 0 ? (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {pinnedTags.map((tag) => {
                const active = attachedTagIds.has(tag.id);
                const lightBg = active && isLightColor(tag.color);
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => void handleToggleTagWithAutoAdvance(tag.id, active)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      handleOpenTagContextMenu(e, tag);
                    }}
                    title={
                      active
                        ? `✓ #${tag.name} (付与済み — クリックで解除 / 右クリックでメニュー)`
                        : `+#${tag.name} (未付与 — クリックで付与 / 右クリックでメニュー)`
                    }
                    className={`px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer ${
                      active
                        ? 'font-bold ring-2 ring-white shadow-md scale-[1.02]'
                        : 'font-medium bg-[#1f1f26] text-zinc-400 hover:text-zinc-100 hover:bg-[#282832] border border-dashed border-zinc-700 hover:border-zinc-500'
                    }`}
                    style={
                      active
                        ? {
                            backgroundColor: tag.color,
                            color: lightBg ? '#09090b' : '#ffffff',
                          }
                        : undefined
                    }
                  >
                    {active ? (
                      <Check
                        className="w-3.5 h-3.5 stroke-[3] shrink-0"
                        style={{ color: lightBg ? '#09090b' : '#ffffff' }}
                      />
                    ) : (
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: tag.color }}
                      />
                    )}
                    <span>#{tag.name}</span>
                    {!active && <Plus className="w-3 h-3 opacity-50 shrink-0" />}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="text-[11px] text-zinc-500 italic py-1">
              上のプリセットを選択するとピン留めタグが表示されます
            </div>
          )}
        </div>
      )}

      {/* Attached Tags Summary */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
            <TagIcon className="w-3.5 h-3.5 text-blue-400" />
            <span>付与中タグ一覧 ({file.tags.length})</span>
          </div>
          <button
            type="button"
            onClick={() => setShowTagPicker((prev) => !prev)}
            className="px-2.5 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-blue-300 text-xs font-semibold flex items-center gap-1 transition-colors shadow-xs cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{showTagPicker ? 'ピッカーを閉じる' : 'タグを追加'}</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 min-h-[34px] p-2 rounded-xl bg-[#16161a] border border-[#2e2e34]">
          {sortedFileTags.length > 0 ? (
            sortedFileTags.map((tag) => (
              <div
                key={tag.id}
                className="pl-2 pr-1 py-1 rounded-lg text-xs font-medium flex items-center gap-1 bg-[#22222a] text-zinc-100 border border-[#363642] hover:border-blue-400/60 transition-colors group select-none"
                style={{ borderLeftWidth: '3px', borderLeftColor: tag.color }}
              >
                <button
                  type="button"
                  onClick={(e) => onJumpToTag?.(tag.id, e.shiftKey || e.ctrlKey || e.metaKey)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleOpenTagContextMenu(e, tag);
                  }}
                  onTouchStart={(e) => handleTouchStartTagBadge(e, tag)}
                  onTouchEnd={handleTouchEndTagBadge}
                  onTouchMove={handleTouchEndTagBadge}
                  onTouchCancel={handleTouchEndTagBadge}
                  title={`#${tag.name} の画像一覧へジャンプ（Shift+クリックでAND追加 / 右クリックでメニュー）`}
                  className="flex items-center gap-1.5 hover:text-blue-300 hover:underline cursor-pointer"
                >
                  <span>#{tag.name}</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleToggleTagWithAutoAdvance(tag.id, true);
                  }}
                  title="この画像からタグを外す"
                  className="p-0.5 rounded hover:bg-rose-500/40 hover:text-rose-200 text-zinc-400 opacity-70 group-hover:opacity-100 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))
          ) : (
            <span className="text-xs text-zinc-500 italic py-1 px-1">
              タグ未設定（「タグを追加」から選択）
            </span>
          )}
        </div>
      </div>

      {/* Hierarchical Tag Picker Component */}
      {showTagPicker && (
        <div className="space-y-1.5 animate-in fade-in duration-150">
          <HierarchicalTagPicker
            tags={tags}
            assignedTagIds={attachedTagIds}
            onToggleTag={(tagId) => {
              const active = attachedTagIds.has(tagId);
              void handleToggleTagWithAutoAdvance(tagId, active);
            }}
            onClose={() => setShowTagPicker(false)}
            title="階層タグ選択・追加"
            className="w-full shadow-lg border border-[#3f3f46]"
            expandedIds={effectiveExpandedIds}
            onToggleExpand={handleToggleExpandTag}
            onExpandAll={handleExpandAllTags}
            onCollapseAll={handleCollapseAllTags}
          />
        </div>
      )}

      {/* File Metadata & Portable Fingerprint (PC横画面での詳細処理向け・縦画面/モバイルでは非表示) */}
      <div className="pt-3 border-t border-[#2e2e34] space-y-2 text-xs text-zinc-400 max-lg:hidden portrait:hidden">
        <div className="font-semibold text-zinc-300">ファイル情報 (非破壊・相対パス管理)</div>
        <div className="flex items-center gap-2">
          <Folder className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          <span className="truncate" title={file.relative_path}>
            {file.folder_name} / {file.relative_path}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Maximize2 className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          <span>
            {file.width} × {file.height} px (比率 {file.aspect_ratio})
            {file.media_type === 'video' ? ` • ${formatDuration(file.duration)}` : ''}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Fingerprint className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          <span className="font-mono text-[11px] text-zinc-500 truncate">
            Hash: {file.file_hash}
          </span>
        </div>
      </div>

      {/* Thumbnail Maintenance Action */}
      <div className="pt-2 border-t border-[#2e2e34] max-lg:hidden portrait:hidden">
        <button
          type="button"
          disabled={isRegeneratingThumb}
          onClick={handleRegenerateThumbnail}
          onTouchStart={stopTouchPropagation}
          className="w-full py-1.5 px-3 rounded-lg border border-zinc-700 bg-zinc-800/60 hover:bg-zinc-700 text-zinc-300 text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
          title="白抜け・黒抜けなどの破損サムネイルを再生成します"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${
              isRegeneratingThumb ? 'animate-spin text-blue-400' : 'text-zinc-400'
            }`}
          />
          <span>{isRegeneratingThumb ? 'サムネイル再生成中…' : 'サムネイルを再生成'}</span>
        </button>
      </div>
    </div>
  );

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
        {/* Top Floating Bar */}
        <div
          className="h-14 px-2.5 sm:px-4 flex items-center justify-between gap-2 bg-gradient-to-b from-black/85 via-black/40 to-transparent z-20 shrink-0"
          onTouchStart={stopTouchPropagation}
          onTouchMove={stopTouchPropagation}
          onTouchEnd={stopTouchPropagation}
          onClick={stopTouchPropagation}
        >
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 overflow-hidden">
            <button
              type="button"
              onClick={handleCloseWithClear}
              className="p-2 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow shrink-0"
              title="ビューアを閉じる (Esc)"
            >
              <X className="w-5 h-5" />
            </button>

            {/* iPad PDF風 左サイドバー開閉トグルボタン */}
            {(stackSiblings.length > 1 || file.media_type === 'pdf') && (
              <button
                type="button"
                onClick={() => setIsStackSidebarOpen((v) => !v)}
                className={`p-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer shadow shrink-0 ${
                  isStackSidebarOpen
                    ? 'bg-indigo-600 text-white font-bold ring-1 ring-indigo-400'
                    : 'bg-white/10 hover:bg-white/20 text-zinc-300'
                }`}
                title={isStackSidebarOpen ? 'ページ一覧サイドバーを閉じる' : 'ページ一覧サイドバーを開く (iPad風)'}
              >
                <PanelLeft className="w-4 h-4" />
                <span className="max-lg:hidden portrait:hidden">
                  {file.media_type === 'pdf'
                    ? `ページ (${pdfPageInfo?.total || file.page_count || '?'})`
                    : `一覧 (${stackSiblings.length})`}
                </span>
              </button>
            )}
            <div className="min-w-0 flex-1 overflow-hidden">
              <div className="text-xs sm:text-sm font-semibold text-white truncate">
                {file.original_name || file.filename}
              </div>
              <div className="text-[11px] text-zinc-400 flex items-center gap-1.5 whitespace-nowrap overflow-hidden">
                <span className="truncate">
                  {file.media_type === 'pdf' && pdfPageInfo ? (
                    <>
                      <span className="font-bold text-indigo-300">P.{pdfPageInfo.current}</span> / {pdfPageInfo.total}
                      <span className="max-lg:hidden portrait:hidden">
                        <span className="text-zinc-500 mx-1">•</span>
                        全体: {currentIndex >= 0 ? `${currentIndex + 1} / ${totalCount || files.length}` : ''}
                      </span>
                    </>
                  ) : isStackExpanded && stackSiblings.length > 1 && stackCurrentIndex >= 0 ? (
                    <>
                      <span className="font-bold text-indigo-300">#{stackCurrentIndex + 1}</span> / {stackSiblings.length}
                      <span className="max-lg:hidden portrait:hidden">
                        <span className="text-zinc-500 mx-1">•</span>
                        全体: {currentIndex >= 0 ? `${currentIndex + 1} / ${totalCount || files.length}` : ''}
                      </span>
                    </>
                  ) : (
                    currentIndex >= 0 ? `${currentIndex + 1} / ${totalCount || files.length}` : '選択項目'
                  )}
                  <span className="max-lg:hidden portrait:hidden">
                    {' '}• {file.width}×{file.height} • {formatBytes(file.file_size)}
                  </span>
                </span>
                {Boolean(file.stack_id) && (
                  <button
                    type="button"
                    onClick={() => onOpenStackManager?.(file)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/25 hover:bg-indigo-500/40 text-indigo-300 hover:text-white border border-indigo-500/40 text-[10px] font-bold cursor-pointer transition-colors shrink-0 max-lg:hidden portrait:hidden"
                    title="このメディアのスタック順序・差分管理を開く"
                  >
                    <Layers className="w-3 h-3 text-indigo-400" />
                    <span>差分スタック ({file.stack_count || stackSiblings.length || '複数'})</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* スタック画像表示時の縦スクロール・管理ボタン（PC横画面向け） */}
            {stackSiblings.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    setIsVerticalScrollMode((v) => {
                      const next = !v;
                      if (next) setIsStackExpanded(true);
                      return next;
                    })
                  }
                  className={`p-2 sm:px-3 sm:py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow max-lg:hidden portrait:hidden ${
                    isVerticalScrollMode
                      ? 'bg-indigo-600 text-white font-bold ring-1 ring-indigo-400'
                      : 'bg-white/10 hover:bg-white/20 text-indigo-300'
                  }`}
                  title="スタック全画像を上から下へスクロール表示 (Webtoon/縦読みモード)"
                >
                  <ChevronsUpDown className="w-4 h-4" />
                  <span>
                    {isVerticalScrollMode ? '縦スクロール中' : '縦スクロール'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleReverseStackOrderInLightbox}
                  className="p-2 sm:px-2.5 sm:py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white max-lg:hidden portrait:hidden"
                  title="スタック全画像の順番を反転 (1→N を N→1 に)"
                >
                  <ArrowUpDown className="w-3.5 h-3.5 text-emerald-400" />
                  <span>反転</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleRemoveFromStackInLightbox(file.id)}
                  className="p-2 sm:px-2.5 sm:py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow bg-white/10 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 border border-transparent hover:border-rose-500/30 max-lg:hidden portrait:hidden"
                  title="表示中の画像をスタックから外す（単独メディアに戻す）"
                >
                  <Unlink className="w-3.5 h-3.5 text-rose-400" />
                  <span>スタックから外す</span>
                </button>
              </>
            )}

            {/* Zoom reset button (when zoomed in) */}
            {file.media_type === 'image' && scale > 1.05 && (
              <button
                type="button"
                onClick={() => {
                  setScale(1);
                  setPosition({ x: 0, y: 0 });
                }}
                className="px-2.5 py-1 rounded-lg bg-blue-600/80 hover:bg-blue-600 active:scale-95 text-white text-xs font-semibold flex items-center gap-1 shadow transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow]"
                title="ズームをリセット (100%)"
              >
                <span>{Math.round(scale * 100)}%</span>
                <X className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Rotate 90 degrees button (for images) */}
            {file.media_type === 'image' && (
              <button
                type="button"
                onClick={handleRotate}
                disabled={isRotating}
                className="p-2 lg:px-3 lg:py-1.5 rounded-lg bg-white/10 hover:bg-white/20 active:scale-95 text-white transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] flex items-center gap-1.5 shadow"
                title="右に90°回転 (R)"
              >
                <RotateCw className={`w-4 h-4 ${isRotating ? 'animate-spin' : ''}`} />
                <span className="max-lg:hidden portrait:hidden text-xs font-medium">90°回転</span>
              </button>
            )}

            {/* Desktop toggle button for inspector panel */}
            <button
              type="button"
              onClick={() => setShowInspector((v) => !v)}
              className={`hidden lg:flex px-3 py-1.5 rounded-lg text-xs font-medium items-center gap-1.5 transition-colors ${
                showInspector
                  ? 'bg-blue-600 text-white shadow'
                  : 'bg-white/10 hover:bg-white/20 text-zinc-200'
              }`}
            >
              <Info className="w-4 h-4" />
              <span>タグ・詳細パネル</span>
            </button>

            {/* Download original file button */}
            <a
              href={`/api/files/${file.id}/download`}
              download={file.filename}
              className="p-2 lg:px-3 lg:py-1.5 rounded-lg bg-white/10 hover:bg-white/20 active:scale-95 text-white transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] flex items-center gap-1.5 shadow"
              title="オリジナルファイルをダウンロード"
              data-testid="lightbox-download-btn"
            >
              <Download className="w-4 h-4" />
              <span className="max-lg:hidden portrait:hidden text-xs font-medium">保存</span>
            </a>

            {/* Trash button */}
            <button
              type="button"
              onClick={async () => {
                await onTrashSingle(file.id);
                if (nextFile) handleNavigateWithClear(nextFile);
                else if (prevFile) handleNavigateWithClear(prevFile);
                else handleCloseWithClear();
              }}
              className="p-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 active:scale-95 text-rose-300 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow]"
              title="ゴミ箱へ移動"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Main Content Area: Left Stack Sidebar (iPad PDF Style) + Center Media Display */}
        <div className="flex-1 w-full h-full min-h-0 flex overflow-hidden relative">
          {file.media_type === 'pdf' ? (
            <>
              <React.Suspense
                fallback={
                  <div className="flex-1 flex items-center justify-center text-xs text-zinc-400">
                    PDF ビューアを読み込み中…
                  </div>
                }
              >
                <PdfLightboxStage
                  file={file}
                  isSidebarOpen={isStackSidebarOpen}
                  onOpenSidebar={() => setIsStackSidebarOpen(true)}
                  onActivePageChange={(current, total) => setPdfPageInfo({ current, total })}
                />
              </React.Suspense>

              {/* PDF右端：ワンタップお気に入り（★）ボタン */}
              {onToggleFavorite && (
                <div
                  className="absolute right-3 sm:right-4 bottom-16 lg:bottom-6 z-20"
                  onTouchStart={stopTouchPropagation}
                  onTouchMove={stopTouchPropagation}
                  onTouchEnd={stopTouchPropagation}
                  onMouseDown={stopTouchPropagation}
                  onClick={stopTouchPropagation}
                >
                  <button
                    type="button"
                    onClick={() => void onToggleFavorite(file.id, !Boolean(file.is_favorite))}
                    className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
                    title="お気に入り (F)"
                    aria-label="お気に入り"
                    aria-pressed={Boolean(file.is_favorite)}
                  >
                    <div
                      className={`w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-lg ${
                        file.is_favorite
                          ? 'bg-amber-500/25 text-amber-400 border border-amber-400/50'
                          : 'bg-black/45 text-white/90 border border-white/15 hover:bg-black/65'
                      }`}
                    >
                      <Star
                        className={`w-5 h-5 ${
                          file.is_favorite ? 'fill-amber-400 text-amber-400' : ''
                        }`}
                      />
                    </div>
                    <span className="text-[10px] text-white/85 font-medium drop-shadow">
                      お気に入り
                    </span>
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
          {/* iPad PDF風 左サムネイルサイドバー (単体画像からスタックに移った際も左からスッと滑らかにスライドイン) */}
          <div
            data-stack-sidebar="true"
            className={`h-full flex flex-col bg-zinc-950/90 backdrop-blur-md border-r border-white/10 z-30 shrink-0 transition-[width,opacity,transform] duration-300 ease-out select-none ${
              stackSiblings.length > 1 && isStackSidebarOpen
                ? 'w-28 sm:w-32 md:w-36 opacity-100 translate-x-0'
                : 'w-0 overflow-hidden border-r-0 opacity-0 -translate-x-full pointer-events-none'
            }`}
            onClick={stopTouchPropagation}
            onTouchStart={stopTouchPropagation}
            onTouchMove={stopTouchPropagation}
            onTouchEnd={stopTouchPropagation}
            onWheel={(e) => e.stopPropagation()}
          >
            {/* サイドバーヘッダー */}
            <div className="h-10 px-2 flex items-center justify-between border-b border-white/10 shrink-0">
              <span className="text-[11px] font-bold text-zinc-300 flex items-center gap-1 truncate">
                <Layers className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                <span>{stackSiblings.length}枚</span>
              </span>
              <button
                type="button"
                onClick={() => setIsStackSidebarOpen(false)}
                className="p-1 rounded hover:bg-white/15 text-zinc-400 hover:text-white transition-colors cursor-pointer"
                title="サイドバーを閉じる"
              >
                <PanelLeftClose className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* サムネイル一覧 (メディアリストと同一のネイティブ慣性スクロール感) */}
            <div
              ref={stackSidebarScrollRef}
              onPointerDown={() => setIsStackExpanded(true)}
              onDragOver={(e) => {
                checkStackSidebarAutoScroll(e.clientX, e.clientY);
              }}
              onTouchStart={handleSidebarTouchStart}
              onTouchMove={handleSidebarTouchMove}
              onTouchEnd={handleSidebarTouchEnd}
              onTouchCancel={handleSidebarTouchEnd}
              onWheel={(e) => e.stopPropagation()}
              style={{
                touchAction: 'pan-y',
                WebkitOverflowScrolling: 'touch',
              }}
              className="stack-sidebar-scroll flex-1 overflow-y-auto overscroll-y-contain touch-pan-y custom-scrollbar p-2 pb-16 space-y-3"
            >
                {stackSiblings.map((sibling, sIdx) => {
                  const isCurrent = sibling.id === file.id;
                  const isCover = Boolean(sibling.is_stack_cover);
                  const isDragging = draggedStackId === sibling.id;
                  const isDragOver = dragOverStackId === sibling.id;
                  const thumb = sibling.thumbnail_path
                    ? `/thumbnails/${sibling.thumbnail_path.replace(/\\/g, '/')}`
                    : sibling.file_hash
                    ? `/thumbnails/${sibling.file_hash}.webp`
                    : `/api/files/${sibling.id}/thumbnail`;

                  return (
                    <div
                      key={sibling.id}
                      id={`sidebar-stack-item-${sibling.id}`}
                      draggable
                      style={{ touchAction: 'pan-y' }}
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', String(sibling.id));
                        setDraggedStackId(sibling.id);
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        checkStackSidebarAutoScroll(e.clientX, e.clientY);
                        if (dragOverStackId !== sibling.id) setDragOverStackId(sibling.id);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (draggedStackId !== null && draggedStackId !== sibling.id) {
                          handleMoveStackOrderById(draggedStackId, sibling.id);
                        }
                        setDraggedStackId(null);
                        setDragOverStackId(null);
                      }}
                      onDragEnd={() => {
                        setDraggedStackId(null);
                        setDragOverStackId(null);
                      }}
                      className={`group relative flex flex-col items-center rounded-xl p-1 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                        isDragging ? 'opacity-30 scale-95' : 'opacity-100'
                      } ${
                        isDragOver
                          ? 'ring-2 ring-indigo-400 bg-indigo-500/20 shadow-lg'
                          : isCurrent
                          ? 'bg-white/10 ring-1.5 ring-indigo-500/70 shadow-md'
                          : 'hover:bg-white/5'
                      }`}
                    >
                      {/* サムネイルカード */}
                      <div
                        onClick={() => {
                          if (!isSidebarScrollMovedRef.current) {
                            handleSelectStackSibling(sibling);
                          }
                        }}
                        className={`relative w-full aspect-[3/4] rounded-lg overflow-hidden bg-black/60 border cursor-pointer shadow transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                          isCurrent
                            ? 'border-indigo-400 ring-2 ring-indigo-500 shadow-indigo-500/30 scale-[1.02]'
                            : 'border-zinc-700/60 hover:border-zinc-400'
                        }`}
                        title={`#${sIdx + 1} ${sibling.filename}${isCover ? ' (👑代表カバー)' : ''}`}
                      >
                        <img
                          src={thumb}
                          alt=""
                          className="w-full h-full object-cover pointer-events-none select-none"
                          loading="lazy"
                        />

                        {/* ページ番号バッジ (左上) */}
                        <div className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-sm text-[10px] font-mono font-bold text-white border border-white/10 shadow">
                          {sIdx + 1}
                        </div>

                        {/* 代表カバーバッジ (右上) */}
                        {isCover && (
                          <div
                            className="absolute top-1 right-1 p-1 rounded-full bg-amber-500 text-amber-950 shadow-md"
                            title="代表カバー画像"
                          >
                            <Crown className="w-2.5 h-2.5 fill-amber-950" />
                          </div>
                        )}

                        {/* ドラッグハンドルアイコン (右下ホバー時) */}
                        <div className="absolute bottom-1 right-1 p-0.5 rounded bg-black/60 text-white/70 opacity-0 group-hover:opacity-100 transition-opacity">
                          <GripVertical className="w-3 h-3 cursor-grab" />
                        </div>
                      </div>

                      {/* 指先操作用ツールバー (iPadタッチ対応: 押しやすい大きめサイズ・明確な境界線で誤操作防止) */}
                      <div className="w-full mt-1.5 flex items-center justify-between px-0.5">
                        <div className="flex items-center rounded-lg bg-black/70 border border-white/20 backdrop-blur-md overflow-hidden shadow">
                          <button
                            type="button"
                            disabled={sIdx === 0}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMoveStackItem(sibling.id, 'up');
                            }}
                            className={`w-7 h-7 sm:w-8 sm:h-7 flex items-center justify-center transition-colors active:scale-95 border-r border-white/15 ${
                              sIdx === 0
                                ? 'opacity-20 cursor-not-allowed text-zinc-600'
                                : 'text-zinc-200 hover:text-white hover:bg-white/20 active:bg-indigo-600 cursor-pointer'
                            }`}
                            title="1つ上へ移動"
                          >
                            <ChevronUp className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            disabled={sIdx === stackSiblings.length - 1}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMoveStackItem(sibling.id, 'down');
                            }}
                            className={`w-7 h-7 sm:w-8 sm:h-7 flex items-center justify-center transition-colors active:scale-95 ${
                              sIdx === stackSiblings.length - 1
                                ? 'opacity-20 cursor-not-allowed text-zinc-600'
                                : 'text-zinc-200 hover:text-white hover:bg-white/20 active:bg-indigo-600 cursor-pointer'
                            }`}
                            title="1つ下へ移動"
                          >
                            <ChevronDown className="w-4 h-4" />
                          </button>
                        </div>

                        <div className="flex items-center gap-1">
                          {!isCover ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleSetCoverInLightbox(sibling.id);
                              }}
                              className="w-7 h-7 flex items-center justify-center rounded-lg bg-black/70 hover:bg-amber-500/25 text-zinc-400 hover:text-amber-400 border border-white/20 hover:border-amber-400/40 shadow cursor-pointer transition-colors active:scale-95"
                              title="この画像を代表カバーに設定"
                            >
                              <Crown className="w-3.5 h-3.5" />
                            </button>
                          ) : (
                            <div className="w-7 h-7 flex items-center justify-center">
                              <Crown className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                            </div>
                          )}

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleRemoveFromStackInLightbox(sibling.id);
                            }}
                            className="w-7 h-7 flex items-center justify-center rounded-lg bg-black/70 hover:bg-rose-500/30 text-zinc-400 hover:text-rose-300 border border-white/20 hover:border-rose-400/40 shadow cursor-pointer transition-colors active:scale-95"
                            title="この画像をスタックから外す（単独メディアに戻す）"
                          >
                            <Unlink className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

          {/* サイドバー折りたたみ時の再展開フロートボタン */}
          {stackSiblings.length > 1 && !isStackSidebarOpen && (
            <button
              type="button"
              onClick={() => setIsStackSidebarOpen(true)}
              className="absolute left-2 top-3 z-30 p-2 rounded-xl bg-black/75 hover:bg-black/90 backdrop-blur-md text-white border border-white/20 shadow-xl transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer active:scale-95 flex items-center gap-1.5 text-xs font-semibold"
              title="ページ一覧サイドバーを開く"
            >
              <PanelLeft className="w-4 h-4 text-indigo-400" />
              <span className="hidden sm:inline">一覧 ({stackSiblings.length})</span>
            </button>
          )}

          {/* Center Image / Video Stream Player (Full Screen Maximization & Shorts-like vertical navigation) */}
          <div
            ref={imageStageRef}
            onWheel={handleWheelNavigation}
            onDoubleClick={handleDoubleClick}
            onMouseDown={handleMouseDownCarousel}
            onMouseMove={handleMouseMoveCarousel}
            onMouseUp={handleMouseUpCarousel}
            onMouseLeave={handleMouseUpCarousel}
            className={`flex-1 w-full h-full relative flex items-center justify-center ${
              file.media_type === 'video' ? 'p-0' : 'p-2 sm:p-4 pb-16 lg:pb-4'
            } overflow-hidden select-none ${
              isStackExpanded && isVerticalScrollMode ? '' : 'touch-none'
            } ${
              file.media_type === 'image' && !(isStackExpanded && isVerticalScrollMode) && scale <= 1.05
                ? 'cursor-grab active:cursor-grabbing'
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
              className={`${
                file.media_type === 'video' ? 'hidden lg:flex' : 'flex'
              } absolute left-1 sm:left-2 z-20 p-1.5 text-white/30 hover:text-white/80 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer`}
              title="前のメディア (←)"
            >
              <ChevronLeft className="w-7 h-7 sm:w-8 sm:h-8" strokeWidth={1.25} />
            </button>
          )}

          {file.media_type === 'video' ? (
            <div
              className="relative w-full h-full flex items-center justify-center bg-black select-none overflow-hidden"
              onClick={handleVideoAreaClick}
            >
              {/* 動画本体（iPad WebKit の強制一時停止を排除するため native controls 完全撤廃） */}
              <video
                ref={videoRef}
                key={`${file.id}-${transcodeFallbackFileId === file.id ? 'tc' : 'orig'}`}
                src={transcodeFallbackFileId === file.id ? `/stream/${file.id}?transcode=1` : `/stream/${file.id}`}
                autoPlay
                loop
                muted={isMuted}
                playsInline
                onError={() => {
                  if (transcodeFallbackFileId !== file.id) {
                    setTranscodeFallbackFileId(file.id);
                  }
                }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onVolumeChange={(e) => {
                  if (e.currentTarget !== videoRef.current) return;
                  applyMuteState(e.currentTarget.muted);
                }}
                onLoadedMetadata={handleLoadedMetadata}
                onTimeUpdate={handleTimeUpdate}
                style={{
                  transform: `rotate(${localRotation}deg)`,
                  maxHeight: localRotation % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
                  maxWidth: localRotation % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
                }}
                className="max-w-full max-h-full object-contain pointer-events-none select-none transition-transform duration-150"
              />

              {/* 中央タップ時のフェードイン・アウトフィードバック（Shorts演出） */}
              {playFeedback && (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-30">
                  <div className="w-16 h-16 rounded-full bg-black/60 backdrop-blur-md border border-white/15 flex items-center justify-center text-white shadow-2xl animate-scale-fade">
                    {playFeedback === 'play' ? (
                      <Play className="w-8 h-8 fill-white ml-1" />
                    ) : (
                      <Pause className="w-8 h-8 fill-white" />
                    )}
                  </div>
                </div>
              )}

              {/* 右サイド：親指ファーストの縦並びアクションアイコン群 */}
              <div
                className="absolute right-4 bottom-16 flex flex-col items-center gap-4 z-20"
                onTouchStart={stopTouchPropagation}
                onTouchMove={stopTouchPropagation}
                onTouchEnd={stopTouchPropagation}
                onClick={stopTouchPropagation}
              >
                {/* お気に入り */}
                <button
                  type="button"
                  onClick={() => onToggleFavorite?.(file.id, !Boolean(file.is_favorite))}
                  className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
                  title="お気に入り (F)"
                >
                  <div
                    className={`w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-lg ${
                      file.is_favorite
                        ? 'bg-amber-500/25 text-amber-400 border border-amber-400/50'
                        : 'bg-black/45 text-white/90 border border-white/15 hover:bg-black/65'
                    }`}
                  >
                    <Star
                      className={`w-5 h-5 ${
                        file.is_favorite ? 'fill-amber-400 text-amber-400' : ''
                      }`}
                    />
                  </div>
                  <span className="text-[10px] text-white/85 font-medium drop-shadow">
                    お気に入り
                  </span>
                </button>

                {/* タグ管理 */}
                <button
                  type="button"
                  onClick={handleOpenTagManager}
                  className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
                  title="タグ管理を開く"
                >
                  <div className="w-11 h-11 rounded-full bg-black/45 backdrop-blur-md border border-white/15 text-white/90 flex items-center justify-center hover:bg-black/65 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-lg relative">
                    <TagIcon className="w-5 h-5" />
                    {sortedFileTags.length > 0 && (
                      <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-blue-600 text-[10px] font-bold text-white flex items-center justify-center shadow">
                        {sortedFileTags.length}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] text-white/85 font-medium drop-shadow">タグ</span>
                </button>

                {/* 90度回転 */}
                <button
                  type="button"
                  onClick={() => void handleRotate()}
                  className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
                  title="90°回転 (R)"
                >
                  <div className="w-11 h-11 rounded-full bg-black/45 backdrop-blur-md border border-white/15 text-white/90 flex items-center justify-center hover:bg-black/65 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-lg">
                    <RotateCw className="w-5 h-5" />
                  </div>
                  <span className="text-[10px] text-white/85 font-medium drop-shadow">回転</span>
                </button>

                {/* 詳細インスペクター */}
                <button
                  type="button"
                  onClick={handleToggleInspector}
                  className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
                  title="詳細メタデータ"
                >
                  <div
                    className={`w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-lg ${
                      isBottomSheetOpen || showInspector
                        ? 'bg-blue-600/40 border-blue-400/50 text-blue-200'
                        : 'bg-black/45 border-white/15 text-white/90 hover:bg-black/65'
                    }`}
                  >
                    <Info className="w-5 h-5" />
                  </div>
                  <span className="text-[10px] text-white/85 font-medium drop-shadow">詳細</span>
                </button>

                {/* 音声ミュート切替 */}
                <button
                  type="button"
                  onClick={toggleMute}
                  className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
                  title={isMuted ? 'ミュート解除' : 'ミュート'}
                >
                  <div
                    className={`w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-lg ${
                      isMuted
                        ? 'bg-rose-500/25 border-rose-400/50 text-rose-300'
                        : 'bg-black/45 border-white/15 text-white/90 hover:bg-black/65'
                    }`}
                  >
                    {isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
                  </div>
                  <span className="text-[10px] text-white/85 font-medium drop-shadow">
                    {isMuted ? '消音中' : '音声'}
                  </span>
                </button>
              </div>

              {/* 左下：親ディレクトリ・ファイル名 ＆ タグ情報オーバーレイ */}
              <div className="absolute left-0 bottom-3 right-20 px-4 pb-2 pt-8 bg-gradient-to-t from-black/80 via-black/40 to-transparent z-10 pointer-events-none">
                <div className="flex items-center gap-1.5 text-[11px] text-zinc-300/90 drop-shadow mb-0.5 truncate max-w-md max-lg:hidden portrait:hidden">
                  <Folder className="w-3 h-3 text-zinc-400 shrink-0" />
                  <span className="truncate">
                    {file.folder_name} / {file.relative_path}
                  </span>
                </div>
                <div className="text-sm font-semibold text-white drop-shadow truncate max-w-md">
                  {file.original_name || file.filename}
                </div>
                {sortedFileTags.length > 0 && (
                  <div
                    className="flex flex-wrap gap-1.5 mt-2 max-w-lg pointer-events-auto"
                    onTouchStart={stopTouchPropagation}
                    onTouchEnd={stopTouchPropagation}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {sortedFileTags.slice(0, 5).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onJumpToTag?.(t.id, e.shiftKey || e.ctrlKey || e.metaKey);
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          handleOpenTagContextMenu(e, t);
                        }}
                        onTouchStart={(e) => handleTouchStartTagBadge(e, t)}
                        onTouchEnd={handleTouchEndTagBadge}
                        onTouchMove={handleTouchEndTagBadge}
                        onTouchCancel={handleTouchEndTagBadge}
                        title={`#${t.name} の画像一覧へジャンプ（右クリックでメニュー）`}
                        className="text-xs px-2.5 py-0.5 rounded-full bg-white/20 hover:bg-white/35 backdrop-blur-md text-white border border-white/20 drop-shadow flex items-center gap-1 cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95"
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: t.color }}
                        />
                        <span>#{t.name}</span>
                      </button>
                    ))}
                    {sortedFileTags.length > 5 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setIsBottomSheetOpen(true);
                        }}
                        className="text-xs px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-white/80 border border-white/10 cursor-pointer"
                        title="すべてのタグを表示"
                      >
                        +{sortedFileTags.length - 5}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* 最下部：Shorts風 極薄シークバー（通常2.5px -> タッチ・ホバー時6pxに拡大） */}
              <div
                ref={seekBarRef}
                className="absolute bottom-0 left-0 right-0 h-6 flex items-end z-20 cursor-pointer group"
                style={{ touchAction: 'none' }}
                onTouchStart={(e) => {
                  e.stopPropagation();
                  setIsScrubbing(true);
                  if (e.touches[0]) seekToClientX(e.touches[0].clientX);
                }}
                onTouchMove={(e) => {
                  e.stopPropagation();
                  if (e.touches[0]) seekToClientX(e.touches[0].clientX);
                }}
                onTouchEnd={(e) => {
                  e.stopPropagation();
                  setIsScrubbing(false);
                }}
                onTouchCancel={(e) => {
                  e.stopPropagation();
                  setIsScrubbing(false);
                }}
                onMouseDown={(e) => {
                  e.stopPropagation();
                  setIsScrubbing(true);
                  seekToClientX(e.clientX);
                }}
                onMouseMove={(e) => {
                  if (!isScrubbing) return;
                  e.stopPropagation();
                  seekToClientX(e.clientX);
                }}
                onMouseUp={(e) => {
                  e.stopPropagation();
                  setIsScrubbing(false);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  seekToClientX(e.clientX);
                }}
              >
                {/* シーク操作中またはホバー時に表示するタイムコードバッジ */}
                <div
                  className={`absolute bottom-3 left-4 px-2 py-0.5 rounded bg-black/75 backdrop-blur-md text-[11px] font-mono text-white border border-white/10 pointer-events-none transition-opacity ${
                    isScrubbing ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  {formatDuration(currentTime)} / {formatDuration(duration || file.duration)}
                </div>

                <div
                  className={`w-full bg-white/25 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] relative ${
                    isScrubbing ? 'h-[6px]' : 'h-[2.5px] group-hover:h-[6px]'
                  }`}
                >
                  <div
                    className="bg-red-600 h-full relative"
                    style={{
                      width: `${
                        (duration || file.duration) > 0
                          ? Math.min(
                              100,
                              Math.max(0, (currentTime / (duration || file.duration)) * 100)
                            )
                          : 0
                      }%`,
                    }}
                  >
                    {/* シーク中のつまみ */}
                    <div
                      className={`absolute right-0 top-1/2 -translate-y-1/2 w-3 h-3 bg-red-600 rounded-full transition-transform shadow-md ${
                        isScrubbing ? 'scale-125' : 'scale-0 group-hover:scale-100'
                      }`}
                    />
                  </div>
                </div>
              </div>
            </div>
          ) : isStackExpanded && isVerticalScrollMode && stackSiblings.length > 1 ? (
            /* 縦スワイプ・フル表示モード（スタック展開モード: 全画像閲覧 ＆ 並び替え ＆ 端から大リスト遷移） */
            <div
              ref={verticalScrollContainerRef}
              onScroll={handleVerticalScroll}
              onWheel={handleVerticalScrollWheel}
              className="absolute inset-0 w-full h-full overflow-y-auto overscroll-y-contain snap-y snap-mandatory custom-scrollbar z-10"
              style={{ touchAction: 'pan-y' }}
              onTouchStart={handleVerticalTouchStart}
              onTouchMove={stopTouchPropagation}
              onTouchEnd={handleVerticalTouchEnd}
              onTouchCancel={stopTouchPropagation}
              onClick={stopTouchPropagation}
            >
              {/* 左上: スタック終了ボタン (Pixiv風: 押すとカバー表示に戻る) */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsStackExpanded(false);
                }}
                className="absolute top-3 left-3 sm:top-4 sm:left-4 z-30 px-3.5 py-1.5 rounded-full bg-black/85 hover:bg-black text-white border border-white/25 backdrop-blur-md shadow-2xl flex items-center gap-1.5 text-xs font-semibold active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer"
                title="スタックを終了してカバー表示に戻る (ESC)"
              >
                <X className="w-4 h-4 text-zinc-300" />
                <span>スタック終了</span>
              </button>

              {stackSiblings.map((sibling, sIdx) => {
                const isCurrent = sibling.id === file.id;
                const isCover = Boolean(sibling.is_stack_cover);
                return (
                  <div
                    key={sibling.id}
                    id={`stack-item-${sibling.id}`}
                    className="w-full h-full min-h-full snap-start snap-always relative flex items-center justify-center p-2 sm:p-4 pb-20 lg:pb-4 select-none shrink-0"
                    onClick={() => {
                      if (!isCurrent) handleNavigateWithClear(sibling);
                    }}
                  >
                    {/* 画像本体: 表示中および直近1枚のみ高解像度原本、遠い画像は軽量サムネイルを低解像度プレビュー表示 */}
                    {(() => {
                      const isNear = Math.abs(sIdx - (stackCurrentIndex >= 0 ? stackCurrentIndex : 0)) <= 1;
                      const thumbSrc = sibling.thumbnail_path
                        ? `/thumbnails/${sibling.thumbnail_path.replace(/\\/g, '/')}`
                        : sibling.file_hash
                        ? `/thumbnails/${sibling.file_hash}.webp`
                        : `/api/files/${sibling.id}/thumbnail`;
                      const imgSrc = isNear ? `/stream/${sibling.id}` : thumbSrc;

                      return (
                        <img
                          src={imgSrc}
                          alt={sibling.filename}
                          loading="lazy"
                          decoding="async"
                          style={{
                            maxHeight: '100%',
                            maxWidth: '100%',
                            touchAction: 'none',
                          }}
                          className={`object-contain rounded-md shadow-2xl select-none pointer-events-none will-change-transform transition-opacity duration-200 ${
                            isNear ? 'opacity-100' : 'opacity-70 blur-[0.5px]'
                          }`}
                          draggable={false}
                        />
                      );
                    })()}

                    {/* Top-Left: ページ番号ピル (スタック終了ボタンの右隣に配置) */}
                    <div className="absolute top-3 left-32 sm:top-4 sm:left-36 z-20 flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/75 backdrop-blur-md border border-white/20 text-white shadow-xl text-xs font-mono font-bold select-none pointer-events-auto">
                      <span className="text-indigo-400">#{sIdx + 1}</span>
                      <span className="text-[11px] text-zinc-400">
                        ({sIdx + 1}/{stackSiblings.length})
                      </span>
                    </div>

                    {/* Top-Right: 代表カバーバッジ */}
                    {isCover && (
                      <div className="absolute top-3 right-3 sm:top-4 sm:right-4 z-20 px-3 py-1 rounded-full bg-amber-500/90 text-amber-950 font-bold text-xs flex items-center gap-1 shadow-xl backdrop-blur-xs select-none pointer-events-auto">
                        <Crown className="w-3.5 h-3.5 fill-amber-950" />
                        <span>代表カバー</span>
                      </div>
                    )}

                    {/* ★ 左下: 画像自体の移動ボタン [◀ 前へ] [次へ ▶] ★
                        iPad / モバイルの下部付与タグバー(h-14)と絶対に被らないよう bottom-16 sm:bottom-6 に配置 */}
                    <div
                      className="absolute bottom-16 sm:bottom-6 left-4 sm:left-6 z-20 flex items-center gap-2 pointer-events-auto"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={sIdx === 0}
                        onClick={() => handleMoveStackItem(sibling.id, 'up')}
                        className={`px-3 py-2 rounded-xl flex items-center gap-1.5 text-xs font-bold border backdrop-blur-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-2xl cursor-pointer ${
                          sIdx === 0
                            ? 'bg-black/40 text-zinc-600 border-white/5 cursor-not-allowed opacity-30'
                            : 'bg-black/85 hover:bg-indigo-600 text-white border-white/25 hover:border-indigo-400 active:scale-95'
                        }`}
                        title="前に移動 (上へ)"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        <span className="text-xs">前へ</span>
                      </button>

                      <button
                        type="button"
                        disabled={sIdx === stackSiblings.length - 1}
                        onClick={() => handleMoveStackItem(sibling.id, 'down')}
                        className={`px-3 py-2 rounded-xl flex items-center gap-1.5 text-xs font-bold border backdrop-blur-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-2xl cursor-pointer ${
                          sIdx === stackSiblings.length - 1
                            ? 'bg-black/40 text-zinc-600 border-white/5 cursor-not-allowed opacity-30'
                            : 'bg-black/85 hover:bg-indigo-600 text-white border-white/25 hover:border-indigo-400 active:scale-95'
                        }`}
                        title="次に移動 (下へ)"
                      >
                        <span className="text-xs">次へ</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div
              ref={carouselTrackRef}
              className="relative w-full h-full flex items-center justify-center will-change-transform"
              style={{ transform: 'translate3d(0, 0, 0)' }}
            >
              {/* Previous image slide (Top: calc(-100% - 32px)) */}
              {targetPrev && (
                <div
                  className="absolute inset-0 w-full h-full flex items-center justify-center pointer-events-none select-none"
                  style={{
                    transform: 'translate3d(0, calc(-100% - 32px), 0)',
                  }}
                  aria-hidden="true"
                >
                  <img
                    src={getSlideMediaSrc(targetPrev)}
                    alt={targetPrev.original_name || targetPrev.filename}
                    decoding="async"
                    loading="eager"
                    style={{
                      maxHeight: (targetPrev.rotation || 0) % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
                      maxWidth: (targetPrev.rotation || 0) % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
                      transform: (targetPrev.rotation || 0) !== 0 ? `rotate(${targetPrev.rotation}deg)` : undefined,
                    }}
                    className="object-contain rounded-md shadow-2xl select-none"
                    draggable={false}
                  />
                  {targetPrev.media_type === 'video' && (
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <div className="w-14 h-14 rounded-full bg-black/60 backdrop-blur-sm border border-white/20 flex items-center justify-center text-white shadow-xl">
                        <Play className="w-6 h-6 fill-white ml-0.5" />
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Current active image slide (Center) */}
              <div className="relative w-full h-full flex items-center justify-center">
                <img
                  key={file.id}
                  src={`/stream/${file.id}`}
                  alt={file.original_name || file.filename}
                  decoding="sync"
                  style={{
                    transform: `translate3d(${position.x}px, ${position.y}px, 0) scale(${scale}) rotate(${localRotation}deg)`,
                    transformOrigin: 'center center',
                    transition: isTouching ? 'none' : 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
                    maxHeight: localRotation % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
                    maxWidth: localRotation % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
                    touchAction: 'none',
                  }}
                  className="object-contain rounded-md shadow-2xl select-none pointer-events-none will-change-transform"
                  draggable={false}
                />

                {/* スタック水平閲覧時の補助オーバーレイ (終了ボタン・ページ番号・代表カバー) */}
                {isStackExpanded && !isVerticalScrollMode && stackSiblings.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setIsStackExpanded(false);
                    }}
                    className="absolute top-3 left-3 sm:top-4 sm:left-4 z-30 px-3.5 py-1.5 rounded-full bg-black/85 hover:bg-black text-white border border-white/25 backdrop-blur-md shadow-2xl flex items-center gap-1.5 text-xs font-semibold active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer"
                    title="スタックを終了してカバー表示に戻る (ESC)"
                  >
                    <X className="w-4 h-4 text-zinc-300" />
                    <span>スタック終了</span>
                  </button>
                )}

                {isStackExpanded && !isVerticalScrollMode && stackSiblings.length > 1 && stackCurrentIndex >= 0 && (
                  <div className="absolute top-3 left-32 sm:top-4 sm:left-36 z-20 flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/75 backdrop-blur-md border border-white/20 text-white shadow-xl text-xs font-mono font-bold select-none pointer-events-auto">
                    <span className="text-indigo-400">#{stackCurrentIndex + 1}</span>
                    <span className="text-[11px] text-zinc-400">
                      ({stackCurrentIndex + 1}/{stackSiblings.length})
                    </span>
                  </div>
                )}

                {isStackExpanded && !isVerticalScrollMode && Boolean(file.is_stack_cover) && (
                  <div className="absolute top-3 right-3 sm:top-4 sm:right-4 z-20 px-3 py-1 rounded-full bg-amber-500/90 text-amber-950 font-bold text-xs flex items-center gap-1 shadow-xl backdrop-blur-xs select-none pointer-events-auto">
                    <Crown className="w-3.5 h-3.5 fill-amber-950" />
                    <span>代表カバー</span>
                  </div>
                )}

                {/* スタック未展開時のPixiv風「全N枚を見る」ピルボタン */}
                {stackSiblings.length > 1 && !isStackExpanded && (
                  <div
                    className="absolute bottom-16 sm:bottom-10 left-1/2 -translate-x-1/2 z-20 pointer-events-auto"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (stackSiblings.length > 0) {
                          const firstItem = stackSiblings[0];
                          if (firstItem && firstItem.id !== file.id) {
                            onNavigate(firstItem);
                          }
                        }
                        setIsStackExpanded(true);
                      }}
                      className="px-4 py-2 rounded-full bg-black/85 hover:bg-indigo-600/90 text-white border border-white/25 hover:border-indigo-400 backdrop-blur-md shadow-2xl flex items-center gap-2 text-xs sm:text-sm font-semibold active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer group"
                      title="タップしてスタックの全画像を展開・閲覧"
                    >
                      <Layers className="w-4 h-4 text-indigo-400 group-hover:scale-110 transition-transform" />
                      <span>スタック全 {stackSiblings.length} 枚を見る</span>
                      <ChevronRight className="w-4 h-4 text-zinc-400 group-hover:text-white group-hover:translate-x-0.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow]" />
                    </button>
                  </div>
                )}
              </div>

              {/* Next image slide (Bottom: calc(100% + 32px)) */}
              {targetNext && (
                <div
                  className="absolute inset-0 w-full h-full flex items-center justify-center pointer-events-none select-none"
                  style={{
                    transform: 'translate3d(0, calc(100% + 32px), 0)',
                  }}
                  aria-hidden="true"
                >
                  <img
                    src={getSlideMediaSrc(targetNext)}
                    alt={targetNext.original_name || targetNext.filename}
                    decoding="async"
                    loading="eager"
                    style={{
                      maxHeight: (targetNext.rotation || 0) % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
                      maxWidth: (targetNext.rotation || 0) % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
                      transform: (targetNext.rotation || 0) !== 0 ? `rotate(${targetNext.rotation}deg)` : undefined,
                    }}
                    className="object-contain rounded-md shadow-2xl select-none"
                    draggable={false}
                  />
                  {targetNext.media_type === 'video' && (
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <div className="w-14 h-14 rounded-full bg-black/60 backdrop-blur-sm border border-white/20 flex items-center justify-center text-white shadow-xl">
                        <Play className="w-6 h-6 fill-white ml-0.5" />
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {!(isStackExpanded && isVerticalScrollMode) && targetNext && (
            <button
              type="button"
              onClick={() => handleNavigateWithClear(targetNext)}
              onTouchStart={stopTouchPropagation}
              onTouchMove={stopTouchPropagation}
              onTouchEnd={stopTouchPropagation}
              className={`${
                file.media_type === 'video' ? 'hidden lg:flex' : 'flex'
              } absolute right-1 sm:right-2 z-20 p-1.5 text-white/30 hover:text-white/80 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer`}
              title="次のメディア (→)"
            >
              <ChevronRight className="w-7 h-7 sm:w-8 sm:h-8" strokeWidth={1.25} />
            </button>
          )}

          {/* 画像右端：ワンタップお気に入り（★）ボタン */}
          {file.media_type !== 'video' && onToggleFavorite && (
            <div
              className="absolute right-3 sm:right-4 bottom-16 lg:bottom-6 z-20"
              onTouchStart={stopTouchPropagation}
              onTouchMove={stopTouchPropagation}
              onTouchEnd={stopTouchPropagation}
              onMouseDown={stopTouchPropagation}
              onClick={stopTouchPropagation}
            >
              <button
                type="button"
                onClick={() => void onToggleFavorite(file.id, !Boolean(file.is_favorite))}
                className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
                title="お気に入り (F)"
                aria-label="お気に入り"
                aria-pressed={Boolean(file.is_favorite)}
              >
                <div
                  className={`w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-lg ${
                    file.is_favorite
                      ? 'bg-amber-500/25 text-amber-400 border border-amber-400/50'
                      : 'bg-black/45 text-white/90 border border-white/15 hover:bg-black/65'
                  }`}
                >
                  <Star
                    className={`w-5 h-5 ${
                      file.is_favorite ? 'fill-amber-400 text-amber-400' : ''
                    }`}
                  />
                </div>
                <span className="text-[10px] text-white/85 font-medium drop-shadow">
                  お気に入り
                </span>
              </button>
            </div>
          )}
        </div>
            </>
          )}
      </div>

        {/* Mobile / iPad Bottom Sheet Trigger: 最下部中央の最小フロートピルボタン (画面全幅の帯を廃止し、サイドバー最下部や画像の視界・操作を100%解放) */}
        {!isBottomSheetOpen && file.media_type !== 'video' && (
          <div
            className="lg:hidden absolute bottom-2.5 left-1/2 -translate-x-1/2 z-30 pointer-events-auto"
            onTouchStart={stopTouchPropagation}
            onTouchEnd={stopTouchPropagation}
            onClick={stopTouchPropagation}
          >
            <button
              type="button"
              onClick={() => setIsBottomSheetOpen(true)}
              className="px-3.5 py-1.5 rounded-full bg-black/85 hover:bg-black text-zinc-200 hover:text-white border border-white/25 backdrop-blur-md shadow-2xl flex items-center gap-1.5 text-xs font-semibold active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer"
              title="タグ・詳細パネルを開く"
            >
              <ChevronUp className="w-3.5 h-3.5 text-indigo-400" />
              <span>タグ {sortedFileTags.length > 0 ? `(${sortedFileTags.length})` : ''}</span>
            </button>
          </div>
        )}

        {/* Mobile / iPad Bottom Sheet (開いた状態のオーバーレイ ＆ 引き出しパネル) */}
        {isBottomSheetOpen && (
          <>
            {/* 半透明背景オーバーレイ（タップで閉じる） */}
            <div
              onClick={() => setIsBottomSheetOpen(false)}
              onTouchStart={stopTouchPropagation}
              className="lg:hidden fixed inset-0 bg-black/60 z-30 transition-opacity animate-in fade-in"
            />

            {/* ボトムシート本体 */}
            <div
              onTouchStart={stopTouchPropagation}
              onTouchMove={stopTouchPropagation}
              onTouchEnd={stopTouchPropagation}
              onClick={stopTouchPropagation}
              onWheel={stopTouchPropagation}
              className="lg:hidden fixed bottom-0 inset-x-0 z-40 max-h-[75vh] bg-[#1c1c20] border-t border-white/20 rounded-t-2xl shadow-2xl flex flex-col transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] duration-300 ease-out animate-in slide-in-from-bottom"
            >
              {/* シートヘッダー */}
              <div
                onClick={() => setIsBottomSheetOpen(false)}
                className="w-full pt-2 pb-2 px-4 flex items-center justify-between border-b border-[#2e2e34] cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <TagIcon className="w-4 h-4 text-blue-400" />
                  <span className="text-xs font-bold text-white">タグ付与・詳細情報</span>
                </div>
                <div className="w-10 h-1 bg-zinc-600 rounded-full" />
                <button
                  type="button"
                  onClick={() => setIsBottomSheetOpen(false)}
                  className="p-1 rounded-full bg-white/10 hover:bg-white/20 text-zinc-300 hover:text-white"
                  title="シートを閉じる"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
              </div>

              {/* シートスクロール領域 */}
              <div className="overflow-y-auto overscroll-y-contain p-4 pb-8 flex-1">
                {renderInspectorContent()}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Desktop Right Side Inspector & Instant Tagging Panel */}
      {showInspector && (
        <div
          onWheel={stopTouchPropagation}
          className="hidden lg:flex w-88 bg-[#202024] border-l border-[#2e2e34] flex-col overflow-hidden p-3.5 gap-2.5 shrink-0 z-20"
        >
          <div className="flex items-center justify-between pb-2 border-b border-[#2e2e34] shrink-0">
            <span className="text-xs font-bold text-zinc-300 flex items-center gap-1.5">
              <TagIcon className="w-3.5 h-3.5 text-blue-400" />
              タグ・詳細パネル
            </span>
            <button
              type="button"
              onClick={() => setShowInspector(false)}
              className="p-1 rounded hover:bg-white/10 text-zinc-400 hover:text-white cursor-pointer"
              title="パネルを折りたたむ"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* 付与中タグ（高さ上限を固定し、下部の同期タグツリー表示位置を動かさない） */}
          <div className="shrink-0 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-300">
              <span className="flex items-center gap-1">
                <TagIcon className="w-3 h-3 text-blue-400" />
                付与中タグ ({file.tags.length})
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto overscroll-y-contain p-2 rounded-xl bg-[#16161a] border border-[#2e2e34]">
              {sortedFileTags.length > 0 ? (
                sortedFileTags.map((tag) => (
                  <div
                    key={tag.id}
                    className="pl-2 pr-1 py-0.5 rounded-md text-[11px] font-medium flex items-center gap-1 bg-[#22222a] text-zinc-100 border border-[#363642] hover:border-blue-400/60 transition-colors group select-none"
                    style={{ borderLeftWidth: '3px', borderLeftColor: tag.color }}
                  >
                    <button
                      type="button"
                      onClick={(e) => onJumpToTag?.(tag.id, e.shiftKey || e.ctrlKey || e.metaKey)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        handleOpenTagContextMenu(e, tag);
                      }}
                      title={`#${tag.name} の画像一覧へジャンプ（Shift+クリックでAND追加 / 右クリックでメニュー）`}
                      className="flex items-center gap-1 hover:text-blue-300 hover:underline cursor-pointer"
                    >
                      <span>#{tag.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleToggleTagWithAutoAdvance(tag.id, true);
                      }}
                      title="この画像からタグを外す"
                      className="p-0.5 rounded hover:bg-rose-500/40 hover:text-rose-200 text-zinc-400 opacity-70 group-hover:opacity-100 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))
              ) : (
                <span className="text-[11px] text-zinc-500 italic py-0.5">
                  下のタグ一覧からクリックして付与できます
                </span>
              )}
            </div>
          </div>

          {/* ピン留め分類（プリセット切替＆ワンタップON/OFF） */}
          {(pinnedTags.length > 0 || tagPresets.length > 0) && (
            <div className="shrink-0 space-y-1.5 p-2 rounded-xl bg-[#16161b] border border-[#2a2a32]">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-semibold text-amber-400 flex items-center gap-1">
                  <Pin className="w-3 h-3" />
                  <span>ピン留め分類</span>
                </div>
                <span className="text-[10px] text-zinc-500 font-mono">
                  {pinnedTags.filter((t) => attachedTagIds.has(t.id)).length}/{pinnedTags.length}
                </span>
              </div>
              {tagPresets.length > 0 && (
                <div className="flex items-center gap-1 overflow-x-auto pb-1 scrollbar-none border-b border-[#25252d]">
                  {tagPresets.map((p) => {
                    const isActive = p.id === activePresetId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => void onApplyTagPreset?.(p.id)}
                        title={`プリセット「${p.name}」に切替`}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold flex items-center gap-1 shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                          isActive
                            ? 'bg-amber-500 text-zinc-950 shadow-xs'
                            : 'bg-[#22222a] text-zinc-300 hover:bg-[#2c2c36] hover:text-white border border-zinc-700/60'
                        }`}
                      >
                        <Sparkles className={`w-2.5 h-2.5 ${isActive ? 'text-zinc-950' : 'text-amber-400'}`} />
                        <span className="truncate max-w-[96px]">{p.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
              {pinnedTags.length > 0 && (
                <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto overscroll-y-contain pt-0.5">
                  {pinnedTags.map((tag, idx) => {
                    const active = attachedTagIds.has(tag.id);
                    const lightBg = active && isLightColor(tag.color);
                    return (
                      <button
                        key={tag.id}
                        type="button"
                        onClick={() => void handleToggleTagWithAutoAdvance(tag.id, active)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          handleOpenTagContextMenu(e, tag);
                        }}
                        title={
                          idx < 9
                            ? `#${tag.name} (ショートカットキー: ${idx + 1})`
                            : `#${tag.name}`
                        }
                        className={`px-2 py-1 rounded-md text-[11px] flex items-center gap-1 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer ${
                          active
                            ? 'font-bold ring-1 ring-white shadow-sm'
                            : 'font-medium bg-[#1f1f26] text-zinc-400 hover:text-zinc-100 hover:bg-[#282832] border border-dashed border-zinc-700 hover:border-zinc-500'
                        }`}
                        style={
                          active
                            ? {
                                backgroundColor: tag.color,
                                color: lightBg ? '#09090b' : '#ffffff',
                              }
                            : undefined
                        }
                      >
                        {idx < 9 && (
                          <span
                            className={`text-[9px] font-mono px-1 rounded ${
                              active
                                ? lightBg
                                  ? 'bg-black/15 text-zinc-900'
                                  : 'bg-white/20 text-white'
                                : 'bg-zinc-800 text-zinc-400'
                            }`}
                          >
                            {idx + 1}
                          </span>
                        )}
                        {active ? (
                          <Check
                            className="w-3 h-3 stroke-[3] shrink-0"
                            style={{ color: lightBg ? '#09090b' : '#ffffff' }}
                          />
                        ) : (
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: tag.color }}
                          />
                        )}
                        <span>#{tag.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* サイドバー同期 階層タグツリー（画像移動しても展開状態・スクロール位置を保持） */}
          <LightboxSyncTagTree
            tags={tags}
            assignedTagIds={attachedTagIds}
            expandedIds={effectiveExpandedIds}
            onToggleExpand={handleToggleExpandTag}
            onExpandAll={handleExpandAllTags}
            onCollapseAll={handleCollapseAllTags}
            onToggleTag={(tagId, active) => void handleToggleTagWithAutoAdvance(tagId, active)}
            onTagContextMenu={handleOpenTagContextMenu}
            onCreateTag={onCreateTag}
            searchInputRef={tagTreeSearchInputRef}
            fileId={file.id}
          />

          {/* 折りたたみ可能なファイル情報・サムネイル再生成セクション */}
          <div className="shrink-0 pt-2 border-t border-[#2e2e34]">
            <button
              type="button"
              onClick={() => setShowDesktopFileDetails((v) => !v)}
              className="w-full flex items-center justify-between text-[11px] font-semibold text-zinc-400 hover:text-zinc-200 py-1 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 text-zinc-500" />
                <span>ファイル情報・サムネイル再生成</span>
              </span>
              {showDesktopFileDetails ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
            {showDesktopFileDetails && (
              <div className="mt-2 space-y-2 text-xs text-zinc-400">
                <div className="flex items-center gap-2">
                  <Folder className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  <span className="truncate" title={file.relative_path}>
                    {file.folder_name} / {file.relative_path}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Maximize2 className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  <span>
                    {file.width} × {file.height} px (比率 {file.aspect_ratio})
                    {file.media_type === 'video' ? ` • ${formatDuration(file.duration)}` : ''}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Fingerprint className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                  <span className="font-mono text-[11px] text-zinc-500 truncate">
                    Hash: {file.file_hash}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={isRegeneratingThumb}
                  onClick={handleRegenerateThumbnail}
                  onTouchStart={stopTouchPropagation}
                  className="w-full py-1.5 px-3 rounded-lg border border-zinc-700 bg-zinc-800/60 hover:bg-zinc-700 text-zinc-300 text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
                  title="白抜け・黒抜けなどの破損サムネイルを再生成します"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      isRegeneratingThumb ? 'animate-spin text-blue-400' : 'text-zinc-400'
                    }`}
                  />
                  <span>{isRegeneratingThumb ? 'サムネイル再生成中…' : 'サムネイルを再生成'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Lightbox Tag Context Menu (Right Click / Long Press) */}
      {tagContextMenu && (
        <LightboxTagContextMenu
          menu={tagContextMenu}
          file={file}
          tags={tags}
          onClose={() => setTagContextMenu(null)}
          onJumpToTag={onJumpToTag}
          onToggleExcludeTag={onToggleExcludeTag}
          onRemoveTag={async (tagId) => {
            await handleToggleTagWithAutoAdvance(tagId, true);
          }}
          onOpenTagCropModal={onOpenTagCropModal}
          onOpenTagEditModal={onOpenTagEditModal}
        />
      )}
    </div>
  );
};
