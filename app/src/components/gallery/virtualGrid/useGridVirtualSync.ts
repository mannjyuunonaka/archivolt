import { useRef, useState, useEffect, useMemo, useCallback } from 'react';
import type React from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { MediaFileItem } from '../../../types.ts';
import type { BookshelfSection } from '../../../utils/bookshelf.ts';
import {
  buildVirtualGridRows,
  computeGridMetrics,
  estimateVirtualRowHeight,
  findVirtualRowIndexForMedia,
  isVirtualRowVisibleInViewport,
  computeVisibleItemRange,
  collectPreloadThumbUrls,
} from './gridUtils.ts';

interface UseGridVirtualSyncOptions {
  parentRef: React.RefObject<HTMLDivElement | null>;
  files: MediaFileItem[];
  gridMode: 'square' | 'aspect';
  columns: number;
  containerWidth: number;
  bookshelfSections: BookshelfSection[] | null;
  queryKey?: string;
  hasMore: boolean;
  isLoadingFiles: boolean;
  isLoadingMore: boolean;
  onLoadMore?: () => void;
  onVisibleRangeChange?: (start: number, end: number) => void;
  activePreviewFileId: number | null;
  activePreviewStackId: number | null;
  clearHoverPreview: () => void;
  notifyGridScroll: (scrollTop: number) => void;
}

export function useGridVirtualSync({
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
}: UseGridVirtualSyncOptions) {
  // スクロール速度判定（ハイブリッド・プリロード: 高速ジャンプ時のみ保留、通常〜中速は先行ロード）
  const [isFastScrolling, setIsFastScrolling] = useState<boolean>(false);
  const [isAnyScrolling, setIsAnyScrolling] = useState<boolean>(false);
  const lastScrollTimeRef = useRef<number>(Date.now());
  const lastScrollTopRef = useRef<number>(0);
  const scrollTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
    };
  }, []);

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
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
          setIsFastScrolling((prev) => (prev ? prev : true));
        }
      }

      lastScrollTimeRef.current = currentTime;
      lastScrollTopRef.current = currentScrollTop;
      setIsAnyScrolling((prev) => (prev ? prev : true));

      // スクロール停止検知（150ms 停止で通常状態に戻す）
      if (scrollTimeoutRef.current) clearTimeout(scrollTimeoutRef.current);
      scrollTimeoutRef.current = setTimeout(() => {
        setIsFastScrolling(false);
        setIsAnyScrolling(false);
      }, 150);
    },
    [clearHoverPreview, notifyGridScroll]
  );

  // Group files into virtual rows (either smart bookshelf section headers + rows, or flat rows)
  const rows = useMemo(
    () => buildVirtualGridRows(files, columns, bookshelfSections),
    [bookshelfSections, files, columns]
  );

  const { gap, padding, cellWidth } = useMemo(
    () => computeGridMetrics(gridMode, containerWidth, columns),
    [gridMode, containerWidth, columns]
  );

  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: (rowIndex) =>
      estimateVirtualRowHeight(rows[rowIndex], rowIndex, gridMode, cellWidth, gap),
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
  }, [queryKey, files, parentRef, rowVirtualizer]);

  useEffect(() => {
    rowVirtualizer.measure();
  }, [columns, gridMode, containerWidth, bookshelfSections, rowVirtualizer]);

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
  }, [files.length, parentRef, rowVirtualizer]);

  // ライトボックス閲覧中のグリッド追従スクロール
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
    [parentRef, rows.length, rowVirtualizer, padding]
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
    const { start: nextStart, end: nextEnd } = computeVisibleItemRange(
      firstRenderedIndex,
      lastRenderedIndex,
      rows,
      columns,
      files.length
    );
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
    const urlsToPreload = collectPreloadThumbUrls(firstRenderedIndex, lastRenderedIndex, rows, 30);
    if (urlsToPreload.length === 0) return;

    const timer = setTimeout(() => {
      for (const url of urlsToPreload) {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
      }
    }, 40);

    return () => clearTimeout(timer);
  }, [firstRenderedIndex, lastRenderedIndex, rows]);

  return {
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
  };
}
