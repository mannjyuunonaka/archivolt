import React from 'react';
import {
  CheckCircle2,
  Star,
  AlertTriangle,
  RefreshCw,
  RotateCcw,
  Plus,
} from 'lucide-react';
import type { MediaFileItem, TagTreeNode } from '../../../types.ts';
import { formatNumber, useI18n } from '../../../i18n/index.ts';
import type {
  AiHubReviewTagTarget,
  AiReviewItem,
  AiReviewLevel,
  ReviewQueueMode,
} from './types.ts';
import {
  formatConflictPairText,
  getReviewBadgeState,
  getReviewEmptyStateKey,
  getReviewThumbUrl,
} from './aiHubHelpers.ts';
import { AiHubReviewDetailView } from './AiHubReviewDetailView.tsx';

export interface AiHubReviewTabProps {
  reviewMode: ReviewQueueMode;
  onChangeReviewMode: (mode: ReviewQueueMode) => void;
  goldOnly: boolean;
  onToggleGoldOnly: () => void;
  reviewItems: AiReviewItem[];
  reviewTotalMatched: number;
  reviewLoading: boolean;
  reviewError: string | null;
  onReloadQueue: () => void;
  selectedReviewIndex: number;
  selectedReviewItem: AiReviewItem | null;
  onSelectReviewFileId: (fileId: number | null) => void;
  fullTree: TagTreeNode[];
  parentIds: ReadonlySet<number>;
  detailTagSearch: string;
  onDetailTagSearchChange: (value: string) => void;
  detailExpandedIds: ReadonlySet<number>;
  onToggleDetailExpand: (id: number) => void;
  onExpandAllDetail: () => void;
  onCollapseAllDetail: () => void;
  markingFileId: number | null;
  taggingBusyKey: string | null;
  onMarkReview: (fileId: number, level: AiReviewLevel, advanceNext?: boolean) => Promise<void>;
  onToggleTagOnReviewItem: (
    fileId: number,
    tag: AiHubReviewTagTarget,
    hasTag: boolean
  ) => Promise<void>;
  onOpenFileInLightbox?: (file: MediaFileItem) => void;
}

export const AiHubReviewTab: React.FC<AiHubReviewTabProps> = React.memo(({
  reviewMode,
  onChangeReviewMode,
  goldOnly,
  onToggleGoldOnly,
  reviewItems,
  reviewTotalMatched,
  reviewLoading,
  reviewError,
  onReloadQueue,
  selectedReviewIndex,
  selectedReviewItem,
  onSelectReviewFileId,
  fullTree,
  parentIds,
  detailTagSearch,
  onDetailTagSearchChange,
  detailExpandedIds,
  onToggleDetailExpand,
  onExpandAllDetail,
  onCollapseAllDetail,
  markingFileId,
  taggingBusyKey,
  onMarkReview,
  onToggleTagOnReviewItem,
  onOpenFileInLightbox,
}) => {
  const { t, locale } = useI18n();

  const prevItemId =
    selectedReviewIndex > 0 ? reviewItems[selectedReviewIndex - 1]?.id ?? null : null;
  const nextItemId =
    selectedReviewIndex >= 0 && selectedReviewIndex < reviewItems.length - 1
      ? reviewItems[selectedReviewIndex + 1]?.id ?? null
      : null;

  return (
    <div className="space-y-3">
      {/* Sub-mode controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-bg-sunken border border-border-default">
        <div
          role="tablist"
          aria-label={t('aiHub.tabReview')}
          className="flex items-center gap-1 overflow-x-auto flex-nowrap scrollbar-none"
        >
          <button
            type="button"
            role="tab"
            aria-selected={reviewMode === 'review'}
            onClick={() => onChangeReviewMode('review')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium shrink-0 cursor-pointer transition-colors ${
              reviewMode === 'review'
                ? 'bg-accent-solid text-white'
                : 'bg-bg-surface text-text-secondary hover:text-text-primary border border-border-default'
            }`}
          >
            {t('aiHub.reviewModeConflict')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reviewMode === 'stale'}
            onClick={() => onChangeReviewMode('stale')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium shrink-0 cursor-pointer transition-colors ${
              reviewMode === 'stale'
                ? 'bg-violet-600 text-white'
                : 'bg-bg-surface text-text-secondary hover:text-text-primary border border-border-default'
            }`}
          >
            {t('aiHub.reviewModeStale')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reviewMode === 'reviewed'}
            onClick={() => onChangeReviewMode('reviewed')}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium shrink-0 cursor-pointer transition-colors ${
              reviewMode === 'reviewed'
                ? 'bg-emerald-600 text-white'
                : 'bg-bg-surface text-text-secondary hover:text-text-primary border border-border-default'
            }`}
          >
            {t('aiHub.reviewModeReviewed')}
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {reviewMode !== 'review' && (
            <button
              type="button"
              aria-pressed={goldOnly}
              onClick={onToggleGoldOnly}
              className={`px-2 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 border cursor-pointer transition-colors ${
                goldOnly
                  ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                  : 'bg-bg-surface text-text-muted border-border-default hover:text-text-primary'
              }`}
            >
              <Star className={`w-3 h-3 ${goldOnly ? 'fill-amber-300 text-amber-300' : ''}`} />
              <span>{t('aiHub.goldOnly')}</span>
            </button>
          )}
          <span className="text-[11px] text-text-muted font-mono tabular-nums-ui">
            {t('aiHub.countItems', { count: formatNumber(reviewTotalMatched, locale) })}
          </span>
          <button
            type="button"
            onClick={onReloadQueue}
            disabled={reviewLoading}
            aria-label={t('aiHub.reloadTitle')}
            className="p-1.5 rounded-lg bg-bg-surface hover:bg-bg-raised border border-border-default text-text-secondary hover:text-text-primary cursor-pointer disabled:opacity-50"
            title={t('aiHub.reloadTitle')}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${reviewLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {reviewError && (
        <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{reviewError}</span>
        </div>
      )}

      {reviewLoading && reviewItems.length === 0 ? (
        <div className="py-12 text-center text-xs text-text-muted">{t('common.loading')}</div>
      ) : selectedReviewItem ? (
        <AiHubReviewDetailView
          item={selectedReviewItem}
          itemIndex={selectedReviewIndex}
          totalItems={reviewItems.length}
          prevItemId={prevItemId}
          nextItemId={nextItemId}
          fullTree={fullTree}
          parentIds={parentIds}
          detailTagSearch={detailTagSearch}
          onDetailTagSearchChange={onDetailTagSearchChange}
          detailExpandedIds={detailExpandedIds}
          onToggleDetailExpand={onToggleDetailExpand}
          onExpandAllDetail={onExpandAllDetail}
          onCollapseAllDetail={onCollapseAllDetail}
          markingFileId={markingFileId}
          taggingBusyKey={taggingBusyKey}
          onBackToList={() => onSelectReviewFileId(null)}
          onSelectReviewFileId={(id) => onSelectReviewFileId(id)}
          onMarkReview={onMarkReview}
          onToggleTagOnReviewItem={onToggleTagOnReviewItem}
          onOpenFileInLightbox={onOpenFileInLightbox}
        />
      ) : reviewItems.length === 0 ? (
        <div className="py-12 text-center text-xs text-text-muted space-y-1">
          <CheckCircle2 className="w-5 h-5 mx-auto text-emerald-400/70" />
          <div>{t(getReviewEmptyStateKey(reviewMode))}</div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {reviewItems.map((item) => {
            const isMarking = markingFileId === item.id;
            const badgeState = getReviewBadgeState(item.ai_review_level);
            return (
              <div
                key={item.id}
                className="flex gap-3 p-2.5 rounded-xl bg-bg-sunken border border-border-default hover:border-border-strong transition-colors"
              >
                {/* Thumbnail: opens in-modal review detail view */}
                <button
                  type="button"
                  onClick={() => onSelectReviewFileId(item.id)}
                  className="w-20 h-20 rounded-lg overflow-hidden bg-bg-canvas border border-border-subtle shrink-0 relative group cursor-pointer"
                  title={t('aiHub.openInModalTitle')}
                >
                  <img
                    src={getReviewThumbUrl(item)}
                    alt={item.filename}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                  {badgeState.isGold && (
                    <span className="absolute top-1 left-1 p-0.5 rounded bg-amber-500/90 text-slate-975">
                      <Star className="w-2.5 h-2.5 fill-current" />
                    </span>
                  )}
                  <span className="absolute inset-0 bg-black/0 group-hover:bg-black/35 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity text-[10px] font-bold text-white">
                    {t('aiHub.openBadge')}
                  </span>
                </button>

                {/* Details */}
                <div className="flex-1 min-w-0 flex flex-col justify-between gap-1.5">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectReviewFileId(item.id)}
                        className="text-xs font-medium text-text-primary hover:text-accent-text truncate text-left cursor-pointer"
                        title={item.filename}
                      >
                        {item.filename}
                      </button>
                      <span className="text-[10px] font-mono tabular-nums-ui text-text-muted shrink-0">
                        {item.reviewScore.toFixed(2)}
                      </span>
                    </div>

                    {/* Reasons */}
                    <div className="flex flex-wrap gap-1">
                      {item.reasons.map((reason, idx) => (
                        <span
                          key={idx}
                          className="px-1.5 py-0.5 rounded text-[10px] bg-violet-500/15 text-violet-200 border border-violet-400/30"
                        >
                          {reason}
                        </span>
                      ))}
                    </div>

                    {/* Exclusive Conflict Pairs */}
                    {item.conflictPairs.map((pair, idx) => (
                      <div
                        key={idx}
                        className="text-[10px] text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded px-1.5 py-0.5 font-mono tabular-nums-ui"
                      >
                        {formatConflictPairText(pair)}
                      </div>
                    ))}

                    {/* Suggested Tags (Quick Attach) */}
                    {item.suggestedTags.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {item.suggestedTags.slice(0, 4).map((st) => {
                          const busy = taggingBusyKey === `${item.id}-${st.id}`;
                          return (
                            <button
                              key={st.id}
                              type="button"
                              disabled={busy}
                              onClick={() => void onToggleTagOnReviewItem(item.id, st, false)}
                              className="px-1.5 py-0.5 rounded-full text-[10px] bg-bg-surface hover:bg-accent-subtle text-text-secondary hover:text-accent-text border border-border-default hover:border-accent-border flex items-center gap-0.5 transition-colors cursor-pointer disabled:opacity-50"
                              title={t('aiHub.tagQuickAddTitle', {
                                name: st.name,
                                score: st.score.toFixed(2),
                              })}
                            >
                              <Plus className="w-2.5 h-2.5" />
                              <span>{st.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Current Tags */}
                    {item.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {item.tags.slice(0, 5).map((tagItem) => (
                          <span
                            key={tagItem.id}
                            className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[10px] bg-bg-canvas border border-border-subtle text-text-secondary"
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full shrink-0"
                              style={{ backgroundColor: tagItem.color }}
                            />
                            <span className="truncate max-w-[90px]">{tagItem.name}</span>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => onSelectReviewFileId(item.id)}
                      className="px-2 py-1 rounded-md text-[10px] font-semibold bg-accent-subtle text-accent-text hover:bg-accent-solid hover:text-white border border-accent-border transition-colors cursor-pointer"
                    >
                      {t('aiHub.detailTagBtn')}
                    </button>
                    <button
                      type="button"
                      disabled={isMarking}
                      onClick={() => void onMarkReview(item.id, 1, false)}
                      className={`px-2 py-1 rounded-md text-[10px] font-semibold flex items-center gap-1 border transition-colors cursor-pointer disabled:opacity-50 ${
                        badgeState.isReviewed
                          ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50'
                          : 'bg-bg-surface text-text-secondary hover:text-emerald-200 border-border-default hover:border-emerald-400/40'
                      }`}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      <span>{t('aiHub.reviewedBtn')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isMarking}
                      onClick={() => void onMarkReview(item.id, 2, false)}
                      className={`px-2 py-1 rounded-md text-[10px] font-semibold flex items-center gap-1 border transition-colors cursor-pointer disabled:opacity-50 ${
                        badgeState.isGold
                          ? 'bg-amber-500/25 text-amber-200 border-amber-400/50'
                          : 'bg-bg-surface text-text-secondary hover:text-amber-200 border-border-default hover:border-amber-400/40'
                      }`}
                    >
                      <Star className={`w-3 h-3 ${badgeState.isGold ? 'fill-amber-300' : ''}`} />
                      <span>{t('aiHub.goldBtn')}</span>
                    </button>
                    {badgeState.hasReviewMark && (
                      <button
                        type="button"
                        disabled={isMarking}
                        onClick={() => void onMarkReview(item.id, 0, false)}
                        aria-label={t('aiHub.unmarkTitle')}
                        className="px-1.5 py-1 rounded-md text-[10px] text-text-muted hover:text-text-primary hover:bg-bg-raised cursor-pointer disabled:opacity-50"
                        title={t('aiHub.unmarkTitle')}
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
