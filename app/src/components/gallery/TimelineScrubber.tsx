import React, { useMemo, useRef, useState, useEffect, useCallback } from 'react';
import { Loader2, ChevronsLeft } from 'lucide-react';
import type { MediaFileItem } from '../../types.ts';
import { useI18n } from '../../i18n/index.ts';

export interface TimelineRowLike {
  type: 'header' | 'items';
  items?: MediaFileItem[];
}

interface TimelineScrubberProps {
  rows: TimelineRowLike[];
  sortBy?: string;
  scrollElementRef: React.RefObject<HTMLDivElement | null>;
  onScrollToRow: (rowIndex: number) => void;
  firstVisibleRowIndex: number;
  isScrolling: boolean;
  totalCount?: number;
  loadedCount?: number;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadAllForScrub?: () => Promise<void> | void;
}

interface YearMonth {
  year: number;
  month: number; // 1..12
}

interface YearMarker {
  year: number;
  rowIndex: number;
  ratio: number; // 0..1
}

function parseItemYearMonth(item: MediaFileItem | undefined, sortBy: string): YearMonth | null {
  if (!item) return null;

  const parseDateStr = (raw: string | null | undefined): Date | null => {
    if (!raw) return null;
    const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T');
    const d = new Date(normalized);
    if (!Number.isNaN(d.getTime()) && d.getFullYear() >= 1970 && d.getFullYear() <= 2100) {
      return d;
    }
    const m = /^(\d{4})[-/](\d{1,2})/.exec(raw.trim());
    if (m) {
      const y = Number(m[1]);
      const mo = Number(m[2]);
      if (y >= 1970 && y <= 2100 && mo >= 1 && mo <= 12) {
        return new Date(y, mo - 1, 1);
      }
    }
    return null;
  };

  const parseMtime = (mtime: number | undefined): Date | null => {
    if (!mtime || !Number.isFinite(mtime) || mtime <= 0) return null;
    const ms = mtime > 1e12 ? mtime : mtime * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime()) && d.getFullYear() >= 1970 && d.getFullYear() <= 2100) {
      return d;
    }
    return null;
  };

  let d: Date | null = null;
  if (sortBy === 'mtime') {
    d = parseMtime(item.mtime) || parseDateStr(item.taken_at) || parseDateStr(item.created_at);
  } else if (sortBy === 'created_at') {
    d = parseDateStr(item.created_at) || parseDateStr(item.taken_at) || parseMtime(item.mtime);
  } else {
    d = parseDateStr(item.taken_at) || parseMtime(item.mtime) || parseDateStr(item.created_at);
  }

  if (!d) return null;
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}

export const TimelineScrubber: React.FC<TimelineScrubberProps> = React.memo(
  function TimelineScrubber({
    rows,
    sortBy = 'taken_at',
    scrollElementRef,
    onScrollToRow,
    firstVisibleRowIndex,
    isScrolling,
    totalCount,
    loadedCount,
    hasMore = false,
    isLoadingMore = false,
    onLoadAllForScrub,
  }) {
    const { t, intlLocale } = useI18n();
    const railRef = useRef<HTMLDivElement | null>(null);
    const [railHeight, setRailHeight] = useState<number>(400);
    const [hoverRatio, setHoverRatio] = useState<number | null>(null);
    const [isDragging, setIsDragging] = useState<boolean>(false);
    const [isFullRangePulled, setIsFullRangePulled] = useState<boolean>(false);
    const [showScrollBadge, setShowScrollBadge] = useState<boolean>(false);
    const scrollBadgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const dragStartXRef = useRef<number>(0);
    const requestedFullLoadRef = useRef<boolean>(false);
    const pendingRatioAfterLoadRef = useRef<number | null>(null);
    const rafRef = useRef<number | null>(null);
    const pendingRowRef = useRef<number | null>(null);

    const isDateSort =
      sortBy === 'taken_at' || sortBy === 'mtime' || sortBy === 'created_at' || !sortBy;

    // 各行の年月インデックスと年境界マーカーを O(rows) で構築
    const { rowDates, yearMarkers } = useMemo(() => {
      if (!isDateSort || rows.length < 8) {
        return { rowDates: [] as Array<YearMonth | null>, yearMarkers: [] as YearMarker[] };
      }

      const dates: Array<YearMonth | null> = new Array(rows.length);
      const seenYears = new Set<number>();
      const markers: YearMarker[] = [];
      const denom = Math.max(1, rows.length - 1);
      let lastKnown: YearMonth | null = null;

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const firstItem =
          row?.type === 'items' && row.items && row.items.length > 0 ? row.items[0] : undefined;
        const ym: YearMonth | null = parseItemYearMonth(firstItem, sortBy) || lastKnown;
        dates[i] = ym;
        if (ym) {
          lastKnown = ym;
          if (!seenYears.has(ym.year)) {
            seenYears.add(ym.year);
            markers.push({
              year: ym.year,
              rowIndex: i,
              ratio: i / denom,
            });
          }
        }
      }

      return { rowDates: dates, yearMarkers: markers };
    }, [rows, sortBy, isDateSort]);

    // レール高さを監視してラベルの重なりを自動間引き
    useEffect(() => {
      const el = railRef.current;
      if (!el) return;
      const update = () => setRailHeight(el.clientHeight || 400);
      update();
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }, [yearMarkers.length, isFullRangePulled]);

    // 通常スクロール時に現在位置の「YYYY年M月」を一時表示（Google フォト風）
    useEffect(() => {
      if (isScrolling) {
        setShowScrollBadge(true);
        if (scrollBadgeTimerRef.current) clearTimeout(scrollBadgeTimerRef.current);
        scrollBadgeTimerRef.current = setTimeout(() => {
          setShowScrollBadge(false);
        }, 1200);
      }
    }, [isScrolling, firstVisibleRowIndex]);

    // クエリが切り替わって再び hasMore が true になったらロード要求フラグをリセット
    useEffect(() => {
      if (hasMore) {
        requestedFullLoadRef.current = false;
      }
    }, [hasMore]);

    const scheduleScrollToRow = useCallback(
      (rowIndex: number) => {
        pendingRowRef.current = rowIndex;
        if (rafRef.current === null) {
          rafRef.current = requestAnimationFrame(() => {
            rafRef.current = null;
            if (pendingRowRef.current !== null) {
              onScrollToRow(pendingRowRef.current);
              pendingRowRef.current = null;
            }
          });
        }
      },
      [onScrollToRow]
    );

    // 左引き出し中に全件ロードが完了したら、操作していた位置（例: 最下部 100%）へ即座にジャンプ
    useEffect(() => {
      if (!hasMore && pendingRatioAfterLoadRef.current !== null && rows.length > 0) {
        const targetRatio = pendingRatioAfterLoadRef.current;
        pendingRatioAfterLoadRef.current = null;
        const targetIdx = Math.max(
          0,
          Math.min(rows.length - 1, Math.round(targetRatio * (rows.length - 1)))
        );
        scheduleScrollToRow(targetIdx);
      }
    }, [hasMore, rows.length, scheduleScrollToRow]);

    useEffect(() => {
      return () => {
        if (scrollBadgeTimerRef.current) clearTimeout(scrollBadgeTimerRef.current);
        if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      };
    }, []);

    // 重なり防止付き表示マーカー（近接する年はドット表示、先頭・末尾・十分間隔がある年はラベル表示）
    const renderedMarkers = useMemo(() => {
      if (yearMarkers.length === 0) return [];
      const minSpacingPx = 22;
      const usableH = Math.max(120, railHeight - 36);
      const items: Array<YearMarker & { showLabel: boolean }> = [];
      let lastLabelY = -Infinity;

      for (let i = 0; i < yearMarkers.length; i++) {
        const m = yearMarkers[i];
        const y = m.ratio * usableH;
        const isFirst = i === 0;
        const isLast = i === yearMarkers.length - 1;
        let showLabel = isFirst || y - lastLabelY >= minSpacingPx;

        if (isLast && !showLabel && items.length > 1) {
          const prevLabeledIdx = items.map((it) => it.showLabel).lastIndexOf(true);
          if (prevLabeledIdx > 0 && y - items[prevLabeledIdx].ratio * usableH < minSpacingPx) {
            items[prevLabeledIdx].showLabel = false;
          }
          showLabel = true;
        }

        if (showLabel) lastLabelY = y;
        items.push({ ...m, showLabel });
      }
      return items;
    }, [yearMarkers, railHeight]);

    const ratioFromClientY = useCallback((clientY: number): number => {
      const el = railRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      const pad = 18;
      const usable = Math.max(1, rect.height - pad * 2);
      return Math.max(0, Math.min(1, (clientY - rect.top - pad) / usable));
    }, []);

    const jumpToRatio = useCallback(
      (ratio: number) => {
        if (rows.length === 0) return;
        const targetIdx = Math.max(
          0,
          Math.min(rows.length - 1, Math.round(ratio * (rows.length - 1)))
        );
        scheduleScrollToRow(targetIdx);
      },
      [rows.length, scheduleScrollToRow]
    );

    if (rows.length < 8) {
      return null;
    }

    // 現在のスクロール進捗（0..1）
    const activeScrollRatio = (() => {
      const scroller = scrollElementRef.current;
      if (scroller && scroller.scrollHeight > scroller.clientHeight + 4) {
        return Math.max(
          0,
          Math.min(1, scroller.scrollTop / (scroller.scrollHeight - scroller.clientHeight))
        );
      }
      return rows.length > 1
        ? Math.max(0, Math.min(1, Math.max(0, firstVisibleRowIndex) / (rows.length - 1)))
        : 0;
    })();

    const indicatorRatio = hoverRatio !== null ? hoverRatio : activeScrollRatio;
    const indicatorRowIdx = Math.max(
      0,
      Math.min(rows.length - 1, Math.round(indicatorRatio * (rows.length - 1)))
    );
    const indicatorDate = isDateSort ? rowDates[indicatorRowIdx] || null : null;
    const effectiveTotal = Math.max(totalCount ?? 0, loadedCount ?? 0);
    const approxItemNo =
      effectiveTotal > 0 ? Math.max(1, Math.round(indicatorRatio * effectiveTotal)) : 0;

    const indicatorLabel = indicatorDate
      ? t('timeline.yearMonth', { year: indicatorDate.year, month: indicatorDate.month })
      : isDateSort && yearMarkers[0]
      ? t('timeline.yearOnly', { year: yearMarkers[0].year })
      : `${Math.round(indicatorRatio * 100)}%`;

    const showPill = isDragging || isFullRangePulled || hoverRatio !== null || showScrollBadge;

    const triggerFullRangeLoad = (currentRatio: number) => {
      setIsFullRangePulled(true);
      if (hasMore && onLoadAllForScrub) {
        pendingRatioAfterLoadRef.current = currentRatio;
        if (!requestedFullLoadRef.current) {
          requestedFullLoadRef.current = true;
          void onLoadAllForScrub();
        }
      }
    };

    const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {}
      dragStartXRef.current = e.clientX;
      const r = ratioFromClientY(e.clientY);
      setIsDragging(true);
      setHoverRatio(r);
      if (isFullRangePulled && hasMore) {
        pendingRatioAfterLoadRef.current = r;
      }
      jumpToRatio(r);
    };

    const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      const r = ratioFromClientY(e.clientY);
      setHoverRatio(r);
      if (isDragging) {
        // クリック押下しながら左へ 28px 以上引き出すと「一番下まで含む全件フルスクラブバー」へ拡張
        const dx = e.clientX - dragStartXRef.current;
        if (!isFullRangePulled && dx <= -28) {
          triggerFullRangeLoad(r);
        } else if (isFullRangePulled && hasMore) {
          pendingRatioAfterLoadRef.current = r;
        }
        jumpToRatio(r);
      }
    };

    const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {}
      setIsDragging(false);
      setIsFullRangePulled(false);
    };

    const handlePointerLeave = () => {
      if (!isDragging) {
        setHoverRatio(null);
        setIsFullRangePulled(false);
      }
    };

    return (
      <div
        ref={railRef}
        role="slider"
        aria-label={t('timeline.aria')}
        aria-valuemin={0}
        aria-valuemax={rows.length - 1}
        aria-valuenow={indicatorRowIdx}
        aria-valuetext={indicatorLabel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        style={{ touchAction: 'none' }}
        className={`absolute top-2 bottom-2 right-3.5 z-20 select-none cursor-ns-resize flex flex-col items-end transition-[width,background-color,border-color] duration-150 ${
          isFullRangePulled
            ? 'w-20 rounded-l-xl bg-bg-surface/90 backdrop-blur-md border-y border-l border-accent-border shadow-2xl pr-1.5'
            : 'w-11'
        }`}
      >
        {/* 全件バー展開時のヘッダー表示 */}
        {isFullRangePulled && (
          <div className="absolute top-1 left-1.5 right-1.5 flex items-center justify-center gap-1 pointer-events-none z-10">
            {isLoadingMore || hasMore ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-accent-solid/90 text-white text-[9px] font-bold shadow-xs">
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                {t('timeline.loadingAll')}
              </span>
            ) : (
              <span className="px-1.5 py-0.5 rounded bg-emerald-600/85 text-white text-[9px] font-bold shadow-xs tabular-nums-ui">
                {t('timeline.totalCount', { count: effectiveTotal.toLocaleString(intlLocale) })}
              </span>
            )}
          </div>
        )}

        {/* 年マーカー・ドット（または非日付ソート時の位置目盛り） */}
        <div className="relative w-full h-full pointer-events-none">
          {isDateSort && renderedMarkers.length > 0 ? (
            renderedMarkers.map((m) => (
              <div
                key={`yr-${m.year}`}
                style={{
                  top: `calc(18px + ${m.ratio} * (100% - 36px))`,
                }}
                className="absolute right-0 -translate-y-1/2 flex items-center justify-end"
              >
                {m.showLabel ? (
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold tabular-nums-ui leading-none shadow-xs border ${
                      isFullRangePulled
                        ? 'bg-bg-raised text-text-primary border-border-strong'
                        : 'bg-bg-canvas/80 text-text-secondary/90 border-white/5'
                    }`}
                  >
                    {m.year}
                  </span>
                ) : (
                  <span className="w-1.5 h-1.5 mr-2 rounded-full bg-text-muted/60" />
                )}
              </div>
            ))
          ) : (
            [
              { label: t('timeline.top'), ratio: 0 },
              { label: '50%', ratio: 0.5 },
              { label: t('timeline.bottom'), ratio: 1 },
            ].map((mk) => (
              <div
                key={mk.label}
                style={{ top: `calc(18px + ${mk.ratio} * (100% - 36px))` }}
                className="absolute right-0 -translate-y-1/2 flex items-center justify-end"
              >
                <span className="px-1.5 py-0.5 rounded bg-bg-canvas/80 text-[9px] font-semibold text-text-secondary/90 leading-none border border-white/5">
                  {mk.label}
                </span>
              </div>
            ))
          )}

          {/* 現在位置 / ホバー位置の年月ピル ＆ 水平ライン（Google フォト風） */}
          {showPill && indicatorLabel && (
            <div
              style={{
                top: `calc(18px + ${indicatorRatio} * (100% - 36px))`,
              }}
              className="absolute right-0 -translate-y-1/2 flex items-center gap-1.5 pointer-events-none"
            >
              <div
                className={`px-2.5 py-1 rounded-md text-xs font-bold whitespace-nowrap tabular-nums-ui shadow-xl border backdrop-blur-md transition-colors flex flex-col items-end ${
                  isFullRangePulled
                    ? 'bg-accent-solid text-white border-blue-200/80'
                    : isDragging
                    ? 'bg-accent-solid text-white border-blue-300/70'
                    : 'bg-bg-raised/95 text-text-primary border-border-strong'
                }`}
              >
                <span>{indicatorLabel}</span>
                {isFullRangePulled && effectiveTotal > 0 ? (
                  <span className="text-[10px] font-medium text-blue-100/90 leading-tight">
                    {isLoadingMore || hasMore
                      ? t('timeline.loadingAllDetail', { count: effectiveTotal.toLocaleString(intlLocale) })
                      : `#${approxItemNo.toLocaleString(intlLocale)} / ${effectiveTotal.toLocaleString(intlLocale)}`}
                  </span>
                ) : hasMore && (hoverRatio !== null || isDragging) ? (
                  <span className="text-[9px] font-medium text-text-muted flex items-center gap-0.5 leading-tight">
                    <ChevronsLeft className="w-2.5 h-2.5" />
                    {t('timeline.dragLeftHint')}
                  </span>
                ) : null}
              </div>
              <div
                className={`h-[2px] rounded-full ${
                  isFullRangePulled
                    ? 'w-6 bg-blue-300'
                    : isDragging
                    ? 'w-4 bg-blue-400'
                    : 'w-4 bg-accent-text'
                }`}
              />
            </div>
          )}
        </div>
      </div>
    );
  }
);
