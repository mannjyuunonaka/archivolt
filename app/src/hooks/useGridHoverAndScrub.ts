import { useRef, useState, useEffect, useCallback } from 'react';
import type React from 'react';
import type { MediaFileItem } from '../types.ts';
import type { GridHoverPreviewState } from '../components/gallery/GridHoverPreviewCard.tsx';
import { getStackCache, setStackCache, subscribeStackCache } from '../utils/stackCache.ts';

export interface StackScrubState {
  fileId: number;
  stackId: number;
  activeIndex: number;
  totalCount: number;
  activeFile?: MediaFileItem;
}

interface UseGridHoverAndScrubOptions {
  scheduleResetSuppressClick: (delayMs: number) => void;
  isHoverPreviewEnabled: boolean;
  hoverPreviewDelayMs: number;
  isStackScrubEnabled: boolean;
}

/**
 * ギャラリーカード上の動画ホバープレビュー（150ms滞留）、
 * リスト拡大プレビュー（設定待ち時間後にマウス滞留表示）、
 * およびスタックカード上のマウススクラブ／iPadタッチフリックめくり制御を担うフック
 */
export function useGridHoverAndScrub({
  scheduleResetSuppressClick,
  isHoverPreviewEnabled,
  hoverPreviewDelayMs,
  isStackScrubEnabled,
}: UseGridHoverAndScrubOptions) {
  const [hoveredVideoId, setHoveredVideoId] = useState<number | null>(null);
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [hoverPreview, setHoverPreview] = useState<GridHoverPreviewState | null>(null);
  const hoverPreviewRef = useRef<GridHoverPreviewState | null>(null);
  hoverPreviewRef.current = hoverPreview;
  const hoverPreviewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasPendingHoverTimerRef = useRef<boolean>(false);
  const lastMousePosRef = useRef<{ x: number; y: number } | null>(null);
  const stackFilesCacheRef = useRef<Map<number, MediaFileItem[]>>(new Map());
  const [stackScrubState, setStackScrubState] = useState<StackScrubState | null>(null);
  const stackFetchTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stackTouchStartRef = useRef<{ x: number; y: number; time: number }>({
    x: 0,
    y: 0,
    time: 0,
  });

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

  const clearHoverPreview = useCallback(() => {
    if (hoverPreviewTimerRef.current) {
      clearTimeout(hoverPreviewTimerRef.current);
      hoverPreviewTimerRef.current = null;
    }
    hasPendingHoverTimerRef.current = false;
    setHoverPreview(null);
  }, []);

  useEffect(() => {
    if (!isHoverPreviewEnabled) {
      clearHoverPreview();
    }
  }, [isHoverPreviewEnabled, clearHoverPreview]);

  useEffect(() => {
    if (!isStackScrubEnabled) {
      if (stackFetchTimeoutRef.current) {
        clearTimeout(stackFetchTimeoutRef.current);
        stackFetchTimeoutRef.current = null;
      }
      setStackScrubState(null);
    }
  }, [isStackScrubEnabled]);

  useEffect(() => {
    const handleDismiss = () => clearHoverPreview();
    const handleVisibilityChange = () => {
      if (document.hidden) clearHoverPreview();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearHoverPreview();
      }
    };
    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      lastMousePosRef.current = { x: e.clientX, y: e.clientY };
      const active = hoverPreviewRef.current;
      if (active && typeof document !== 'undefined') {
        const hitEl = document.elementFromPoint(e.clientX, e.clientY);
        const hitCard = hitEl?.closest('[data-media-card]') as HTMLElement | null;
        if (!hitCard || hitCard.dataset.fileId !== String(active.file.id)) {
          clearHoverPreview();
        }
      }
    };
    const handlePointerDownCapture = (e: PointerEvent) => {
      if (!hoverPreviewRef.current && !hasPendingHoverTimerRef.current) return;
      if (e.button !== 0) {
        clearHoverPreview();
        return;
      }
      const target = e.target as HTMLElement | null;
      if (
        !target?.closest('[data-media-card]') ||
        Boolean(target.closest('button, a, input, select, textarea, [data-stack-btn]'))
      ) {
        clearHoverPreview();
      }
    };

    window.addEventListener('blur', handleDismiss);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerdown', handlePointerDownCapture, { capture: true });
    window.addEventListener('contextmenu', handleDismiss, { capture: true });
    window.addEventListener('wheel', handleDismiss, { capture: true, passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('blur', handleDismiss);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerdown', handlePointerDownCapture, { capture: true });
      window.removeEventListener('contextmenu', handleDismiss, { capture: true });
      window.removeEventListener('wheel', handleDismiss, { capture: true });
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [clearHoverPreview]);

  useEffect(() => {
    return () => {
      if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
      if (hoverPreviewTimerRef.current) clearTimeout(hoverPreviewTimerRef.current);
      if (stackFetchTimeoutRef.current) clearTimeout(stackFetchTimeoutRef.current);
    };
  }, []);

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

  const handleCardMouseEnter = useCallback(
    (file: MediaFileItem) => {
      const isVideo =
        file.media_type === 'video' || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(file.filename || '');
      if (isVideo) {
        if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
        hoverTimeoutRef.current = setTimeout(() => {
          setHoveredVideoId(file.id);
        }, 150);
      }
      // スタック画像の場合、スタック束ね表示時のみ120ms滞留後にバックグラウンドフェッチ
      if (isStackScrubEnabled && file.stack_id && (file.stack_count || 1) > 1) {
        if (stackFetchTimeoutRef.current) clearTimeout(stackFetchTimeoutRef.current);
        stackFetchTimeoutRef.current = setTimeout(() => {
          void fetchStackFiles(file.stack_id!);
        }, 120);
      }
    },
    [fetchStackFiles, isStackScrubEnabled]
  );

  const handleStackCardMouseMove = useCallback(
    (file: MediaFileItem, e: React.MouseEvent<HTMLDivElement>) => {
      if (!isStackScrubEnabled || !file.stack_id || (file.stack_count || 1) <= 1) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(0.999, (e.clientX - rect.left) / rect.width));
      const cached = stackFilesCacheRef.current.get(file.stack_id);
      const total = cached ? cached.length : file.stack_count || 1;
      const targetIdx = Math.floor(ratio * total);
      const activeFile = cached && cached[targetIdx] ? cached[targetIdx] : undefined;

      setStackScrubState({
        fileId: file.id,
        stackId: file.stack_id,
        activeIndex: targetIdx,
        totalCount: total,
        activeFile,
      });
    },
    [isStackScrubEnabled]
  );

  const handleCardPointerEnter = useCallback(
    (file: MediaFileItem, e: React.PointerEvent<HTMLDivElement>) => {
      // タッチ操作によるタップ時の誤表示を防ぐためマウスホバーのみ対象
      if (e.pointerType !== 'mouse' || !isHoverPreviewEnabled) return;
      lastMousePosRef.current = { x: e.clientX, y: e.clientY };
      if (hoverPreviewTimerRef.current) {
        clearTimeout(hoverPreviewTimerRef.current);
      }
      const cardEl = e.currentTarget;
      hasPendingHoverTimerRef.current = true;
      hoverPreviewTimerRef.current = setTimeout(() => {
        hoverPreviewTimerRef.current = null;
        hasPendingHoverTimerRef.current = false;
        if (!cardEl.isConnected) return;
        const pos = lastMousePosRef.current;
        if (pos && typeof document !== 'undefined') {
          const hitEl = document.elementFromPoint(pos.x, pos.y);
          const hitCard = hitEl?.closest('[data-media-card]') as HTMLElement | null;
          if (!hitCard || hitCard !== cardEl || hitCard.dataset.fileId !== String(file.id)) {
            return;
          }
        }
        const rect = cardEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        setHoverPreview({
          file,
          anchorRect: {
            left: rect.left,
            right: rect.right,
            top: rect.top,
            bottom: rect.bottom,
            width: rect.width,
            height: rect.height,
          },
        });
      }, hoverPreviewDelayMs);
    },
    [isHoverPreviewEnabled, hoverPreviewDelayMs]
  );

  const handleCardPointerLeave = useCallback((fileId: number) => {
    if (hoverPreviewTimerRef.current) {
      clearTimeout(hoverPreviewTimerRef.current);
      hoverPreviewTimerRef.current = null;
    }
    setHoverPreview((prev) => (prev?.file.id === fileId ? null : prev));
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
  const handleStackTouchStart = useCallback(
    (file: MediaFileItem, e: React.TouchEvent) => {
      if (!isStackScrubEnabled || !file.stack_id || (file.stack_count || 1) <= 1 || e.touches.length !== 1) return;
      stackTouchStartRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
        time: Date.now(),
      };
      void fetchStackFiles(file.stack_id);
    },
    [fetchStackFiles, isStackScrubEnabled]
  );

  const handleStackTouchEnd = useCallback(
    (file: MediaFileItem, e: React.TouchEvent) => {
      if (!isStackScrubEnabled || !file.stack_id || (file.stack_count || 1) <= 1 || e.changedTouches.length !== 1) return;
      const dx = e.changedTouches[0].clientX - stackTouchStartRef.current.x;
      const dy = e.changedTouches[0].clientY - stackTouchStartRef.current.y;
      const duration = Date.now() - stackTouchStartRef.current.time;

      // 水平方向のスワイプ判定（横方向35px以上 ＆ 横が優位 ＆ 600ms以内）
      if (Math.abs(dx) > 35 && Math.abs(dx) >= Math.abs(dy) * 1.2 && duration < 600) {
        const cached = stackFilesCacheRef.current.get(file.stack_id);
        const total = cached ? cached.length : file.stack_count || 1;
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
    },
    [stackScrubState, scheduleResetSuppressClick, isStackScrubEnabled]
  );

  return {
    hoveredVideoId,
    hoverPreview,
    clearHoverPreview,
    stackScrubState,
    setStackScrubState,
    fetchStackFiles,
    handleCardMouseEnter,
    handleCardPointerEnter,
    handleCardPointerLeave,
    handleStackCardMouseMove,
    handleCardMouseLeave,
    handleStackTouchStart,
    handleStackTouchEnd,
  };
}
