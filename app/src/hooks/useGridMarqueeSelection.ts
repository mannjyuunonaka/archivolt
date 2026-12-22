import { useRef, useState, useEffect, useCallback } from 'react';
import type React from 'react';

export interface MarqueeBox {
  startX: number;
  startY: number;
  currentX: number;
  currentY: number;
}

interface UseGridMarqueeSelectionOptions {
  parentRef: React.RefObject<HTMLDivElement | null>;
  selectionMode: boolean;
  selectedIds: Set<number>;
  onSetSelectedIds: (next: Set<number>, anchorId?: number | null) => void;
  onClearSelection?: () => void;
  onSetLastSelectedId?: (id: number | null) => void;
  suppressNextClickRef: React.MutableRefObject<boolean>;
  scheduleResetSuppressClick: (delayMs: number) => void;
}

/**
 * ギャラリー上のラバーバンド矩形選択・クリック押下中スクロール誤解除防止・
 * 背景/隙間クリック制御を一括で管理するフック
 */
export function useGridMarqueeSelection({
  parentRef,
  selectionMode,
  selectedIds,
  onSetSelectedIds,
  onClearSelection,
  onSetLastSelectedId,
  suppressNextClickRef,
  scheduleResetSuppressClick,
}: UseGridMarqueeSelectionOptions) {
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null);
  const marqueeActiveRef = useRef<boolean>(false);
  const isMouseDownRef = useRef<boolean>(false);
  const startPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const initialSelectedBeforeMarqueeRef = useRef<Set<number>>(new Set());
  const marqueeCleanupRef = useRef<(() => void) | null>(null);
  const lastMarqueeAnchorRef = useRef<number | null>(null);
  const pointerDownScrollTopRef = useRef<number>(0);
  const didScrollDuringPointerRef = useRef<boolean>(false);
  const isPointerDownInGridRef = useRef<boolean>(false);
  const marqueeSeenRectsRef = useRef<
    Map<number, { left: number; right: number; contentTop: number; contentBottom: number }>
  >(new Map());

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

  // アンマウント時にドラッグ選択リスナーを確実に破棄
  useEffect(() => {
    return () => {
      if (marqueeCleanupRef.current) {
        marqueeCleanupRef.current();
        marqueeCleanupRef.current = null;
      }
    };
  }, []);

  const notifyGridScroll = useCallback(
    (currentScrollTop: number) => {
      if (
        isPointerDownInGridRef.current &&
        Math.abs(currentScrollTop - pointerDownScrollTopRef.current) > 2
      ) {
        didScrollDuringPointerRef.current = true;
        scheduleResetSuppressClick(150);
      }
    },
    [scheduleResetSuppressClick]
  );

  const consumeDidScrollDuringPointer = useCallback((): boolean => {
    if (didScrollDuringPointerRef.current) {
      didScrollDuringPointerRef.current = false;
      return true;
    }
    return false;
  }, []);

  // Compute intersecting cards for the rubber-band marquee box
  const updateMarqueeSelection = useCallback(
    (box: MarqueeBox, additive: boolean) => {
      const container = parentRef.current;
      if (!container) return;

      const cRect = container.getBoundingClientRect();
      const scrollTop = container.scrollTop;
      const left = Math.min(box.startX, box.currentX);
      const right = Math.max(box.startX, box.currentX);
      const contentTop = Math.min(box.startY, box.currentY) - cRect.top + scrollTop;
      const contentBottom = Math.max(box.startY, box.currentY) - cRect.top + scrollTop;

      const nextSelected = new Set<number>(
        additive ? initialSelectedBeforeMarqueeRef.current : []
      );
      let lastIntersectedId: number | null = null;

      // 現在マウント中のカード位置をスクロールコンテンツ座標系で記録（仮想スクロールでアンマウントされても保持）
      const cardElements = container.querySelectorAll<HTMLElement>('[data-file-id]');
      cardElements.forEach((cardEl) => {
        const fid = Number(cardEl.getAttribute('data-file-id'));
        if (!fid) return;
        const rect = cardEl.getBoundingClientRect();
        marqueeSeenRectsRef.current.set(fid, {
          left: rect.left,
          right: rect.right,
          contentTop: rect.top - cRect.top + scrollTop,
          contentBottom: rect.bottom - cRect.top + scrollTop,
        });
      });

      marqueeSeenRectsRef.current.forEach((rect, fid) => {
        const intersects =
          rect.left <= right &&
          rect.right >= left &&
          rect.contentTop <= contentBottom &&
          rect.contentBottom >= contentTop;
        if (intersects) {
          nextSelected.add(fid);
          lastIntersectedId = fid;
        }
      });

      lastMarqueeAnchorRef.current = lastIntersectedId;
      onSetSelectedIds(nextSelected, lastIntersectedId);
    },
    [parentRef, onSetSelectedIds]
  );

  // Start rubber-band selection when dragging on grid background (gaps between cards)
  const handleGridMouseDown = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      // 左クリック以外は無視
      if (e.button !== 0) return;

      // クリック押下中のスクロール検知（カード上・隙間・スクロールバーいずれの押下でも記録）
      pointerDownScrollTopRef.current = parentRef.current?.scrollTop ?? 0;
      didScrollDuringPointerRef.current = false;
      isPointerDownInGridRef.current = true;
      const clearPointerDownFlag = () => {
        isPointerDownInGridRef.current = false;
        window.removeEventListener('mouseup', clearPointerDownFlag);
        window.removeEventListener('blur', clearPointerDownFlag);
      };
      window.addEventListener('mouseup', clearPointerDownFlag, { once: true });
      window.addEventListener('blur', clearPointerDownFlag, { once: true });

      // スクロールバー上のドラッグは矩形選択を開始しない
      if (parentRef.current) {
        const cRect = parentRef.current.getBoundingClientRect();
        if (
          e.clientX >= cRect.left + parentRef.current.clientWidth ||
          e.clientY >= cRect.top + parentRef.current.clientHeight
        ) {
          return;
        }
      }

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
      marqueeSeenRectsRef.current.clear();
      const startX = e.clientX;
      const startY = e.clientY;
      startPosRef.current = { x: startX, y: startY };
      isMouseDownRef.current = true;
      marqueeActiveRef.current = false;

      let currentStartY = startY;
      let latestClientX = startX;
      let latestClientY = startY;

      // 複数選択モード中・既存選択がある状態ではクリック中スクロールや矩形選択で既存選択を消さない
      const additive = e.shiftKey || e.ctrlKey || e.metaKey || selectionMode || selectedIds.size > 0;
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
              currentStartY += prevScroll - container.scrollTop;
            } else if (latestClientY > cRect.bottom - edgeThreshold) {
              const prevScroll = container.scrollTop;
              container.scrollTop += 18;
              currentStartY -= container.scrollTop - prevScroll;
            }
          }
        }
      };

      const handleWheel = (wheelEvent: WheelEvent) => {
        if (!isMouseDownRef.current) return;
        const container = parentRef.current;
        if (!container) return;

        didScrollDuringPointerRef.current = true;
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
        marqueeSeenRectsRef.current.clear();

        if (marqueeActiveRef.current) {
          setMarquee(null);
          marqueeActiveRef.current = false;
          scheduleResetSuppressClick(150);

          // ラバーバンド（矩形ドラッグ選択）完了時の起点アンカー同期
          if (lastMarqueeAnchorRef.current !== null) {
            onSetLastSelectedId?.(lastMarqueeAnchorRef.current);
          } else if (!additive) {
            onSetLastSelectedId?.(null);
          }
        } else {
          setMarquee(null);
          if (didScrollDuringPointerRef.current) {
            scheduleResetSuppressClick(150);
          }
        }
      };

      if (marqueeCleanupRef.current) {
        marqueeCleanupRef.current();
      }
      marqueeCleanupRef.current = removeMarqueeListeners;

      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
      window.addEventListener('wheel', handleWheel, { passive: true });
    },
    [
      parentRef,
      selectionMode,
      selectedIds,
      suppressNextClickRef,
      scheduleResetSuppressClick,
      updateMarqueeSelection,
      onSetLastSelectedId,
    ]
  );

  // Clear selection only on explicit empty background clicks outside selection mode & item gaps
  const handleBackgroundClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (suppressNextClickRef.current || didScrollDuringPointerRef.current) {
        didScrollDuringPointerRef.current = false;
        return;
      }

      // 複数選択モード中は背景クリックによる誤解除を抑止
      if (selectionMode) {
        return;
      }

      // スクロールバー操作後のクリックは無視
      const container = parentRef.current;
      if (container) {
        const cRect = container.getBoundingClientRect();
        if (
          e.clientX >= cRect.left + container.clientWidth ||
          e.clientY >= cRect.top + container.clientHeight
        ) {
          return;
        }
      }

      // アイテム本体・アイテム間の隙間（グリッド行内）・操作ボタン上のクリックでは選択解除しない
      const target = e.target as HTMLElement;
      if (
        target.closest('[data-grid-row]') ||
        target.closest('[data-media-card]') ||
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
    },
    [
      parentRef,
      selectionMode,
      selectedIds.size,
      suppressNextClickRef,
      onClearSelection,
      onSetSelectedIds,
      onSetLastSelectedId,
    ]
  );

  return {
    marquee,
    marqueeActiveRef,
    handleGridMouseDown,
    handleBackgroundClick,
    notifyGridScroll,
    consumeDidScrollDuringPointer,
  };
}
