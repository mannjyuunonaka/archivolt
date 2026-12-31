import { useRef, useState, useEffect, useCallback } from 'react';
import type React from 'react';
import type { MediaFileItem } from '../../../types.ts';
import type {
  MediaContextMenuState,
  TagPickerPopoverState,
  TagContextMenuState,
} from '../GridContextMenus.tsx';
import { shouldTreatContextMenuAsTouchLongPress } from './gridUtils.ts';
import type { CardTagBadge } from './MediaGridCard.tsx';

interface UseGridTouchMenuOptions {
  selectedIdsRef: React.MutableRefObject<Set<number>>;
  suppressNextClickRef: React.MutableRefObject<boolean>;
  longPressMs: number;
  scheduleResetSuppressClick: (delayMs: number) => void;
  clearHoverPreview: () => void;
  onSetSelectedIds: (next: Set<number>, anchorId?: number | null) => void;
  onSetLastSelectedId?: (id: number | null) => void;
  onSetSelectionMode?: (mode: boolean) => void;
}

export function useGridTouchMenu({
  selectedIdsRef,
  suppressNextClickRef,
  longPressMs,
  scheduleResetSuppressClick,
  clearHoverPreview,
  onSetSelectedIds,
  onSetLastSelectedId,
  onSetSelectionMode,
}: UseGridTouchMenuOptions) {
  const [mediaContextMenu, setMediaContextMenu] = useState<MediaContextMenuState | null>(null);
  const [tagPickerPopover, setTagPickerPopover] = useState<TagPickerPopoverState | null>(null);
  const [tagContextMenu, setTagContextMenu] = useState<TagContextMenuState | null>(null);

  const cardLongPressTimerRef = useRef<number | null>(null);
  const tagLongPressTimerRef = useRef<number | null>(null);
  const lastPointerTypeRef = useRef<string | null>(null);
  const activeTouchCardIdRef = useRef<number | null>(null);
  const lastTouchCardIdRef = useRef<number | null>(null);
  const lastTouchStartAtRef = useRef<number>(0);
  const longPressTriggeredRef = useRef<boolean>(false);
  const cardTouchStartPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const longPressMsRef = useRef<number>(longPressMs);
  longPressMsRef.current = longPressMs;

  useEffect(() => {
    return () => {
      if (cardLongPressTimerRef.current) window.clearTimeout(cardLongPressTimerRef.current);
      if (tagLongPressTimerRef.current) window.clearTimeout(tagLongPressTimerRef.current);
    };
  }, []);

  const handleOpenTagContextMenu = useCallback(
    (
      e: React.MouseEvent | { clientX: number; clientY: number },
      tag: CardTagBadge,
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
    },
    []
  );

  const handleTouchStartTagBadge = useCallback(
    (e: React.TouchEvent, tag: CardTagBadge, file: MediaFileItem) => {
      if (e.touches.length !== 1) return;
      const touch = e.touches[0];
      const clientX = touch.clientX;
      const clientY = touch.clientY;
      if (tagLongPressTimerRef.current) window.clearTimeout(tagLongPressTimerRef.current);
      tagLongPressTimerRef.current = window.setTimeout(() => {
        handleOpenTagContextMenu({ clientX, clientY }, tag, file);
      }, longPressMsRef.current);
    },
    [handleOpenTagContextMenu]
  );

  const handleTouchEndTagBadge = useCallback(() => {
    if (tagLongPressTimerRef.current) {
      window.clearTimeout(tagLongPressTimerRef.current);
      tagLongPressTimerRef.current = null;
    }
  }, []);

  // iPad / タッチ長押し操作：長押しでそのアイテムを選択し複数選択モードを開始する
  const enterSelectionModeFromLongPress = useCallback(
    (file: MediaFileItem) => {
      if (cardLongPressTimerRef.current) {
        window.clearTimeout(cardLongPressTimerRef.current);
        cardLongPressTimerRef.current = null;
      }

      suppressNextClickRef.current = true;
      setMediaContextMenu(null);
      setTagPickerPopover(null);

      if (longPressTriggeredRef.current) {
        return;
      }
      longPressTriggeredRef.current = true;

      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(35);
        } catch {
          // ignore
        }
      }

      const currentSelected = selectedIdsRef.current;
      if (!currentSelected.has(file.id)) {
        const next = new Set(currentSelected);
        next.add(file.id);
        onSetSelectedIds(next, file.id);
        onSetLastSelectedId?.(file.id);
      }

      onSetSelectionMode?.(true);
    },
    [selectedIdsRef, suppressNextClickRef, onSetSelectedIds, onSetLastSelectedId, onSetSelectionMode]
  );

  const handleCardPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    lastPointerTypeRef.current = e.pointerType || null;
  }, []);

  const handleTouchStartCard = useCallback(
    (file: MediaFileItem, e: React.TouchEvent) => {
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
      cardTouchStartPosRef.current = { x: touch.clientX, y: touch.clientY };

      if (cardLongPressTimerRef.current) {
        window.clearTimeout(cardLongPressTimerRef.current);
      }

      cardLongPressTimerRef.current = window.setTimeout(() => {
        cardLongPressTimerRef.current = null;
        enterSelectionModeFromLongPress(file);
      }, longPressMsRef.current);
    },
    [enterSelectionModeFromLongPress]
  );

  const handleTouchMoveCard = useCallback((e: React.TouchEvent) => {
    if (e.touches.length === 1 && cardLongPressTimerRef.current) {
      const dx = Math.abs(e.touches[0].clientX - cardTouchStartPosRef.current.x);
      const dy = Math.abs(e.touches[0].clientY - cardTouchStartPosRef.current.y);
      // スクロールで指が14px以上動いた場合は長押しをキャンセル
      if (dx > 14 || dy > 14) {
        window.clearTimeout(cardLongPressTimerRef.current);
        cardLongPressTimerRef.current = null;
      }
    }
  }, []);

  const handleTouchEndOrMoveCard = useCallback(() => {
    if (cardLongPressTimerRef.current) {
      window.clearTimeout(cardLongPressTimerRef.current);
      cardLongPressTimerRef.current = null;
    }
    activeTouchCardIdRef.current = null;
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      scheduleResetSuppressClick(400);
    }
  }, [scheduleResetSuppressClick]);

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
      if (!selectedIdsRef.current.has(file.id) && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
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
      selectedIdsRef,
      onSetSelectedIds,
      onSetLastSelectedId,
      clearHoverPreview,
      enterSelectionModeFromLongPress,
      scheduleResetSuppressClick,
    ]
  );

  return {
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
  };
}
