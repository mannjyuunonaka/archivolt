import React from 'react';
import {
  X,
  Sparkles,
  Layers,
  CheckCircle2,
  Target,
  Cpu,
} from 'lucide-react';
import { formatNumber, useI18n } from '../../../i18n/index.ts';
import type { AiHubTab, AiReviewSummary, ReviewQueueMode } from './types.ts';
import { computeReviewSummaryStats } from './aiHubHelpers.ts';

export interface AiHubHeaderAndTabsProps {
  activeTab: AiHubTab;
  onSelectTab: (tab: AiHubTab) => void;
  summary: AiReviewSummary | null;
  onQuickOpenReview: (mode: ReviewQueueMode, goldOnly?: boolean) => void;
  onOpenDuplicateModal?: () => void;
  onClose: () => void;
}

export const AiHubHeaderAndTabs: React.FC<AiHubHeaderAndTabsProps> = React.memo(({
  activeTab,
  onSelectTab,
  summary,
  onQuickOpenReview,
  onOpenDuplicateModal,
  onClose,
}) => {
  const { t, locale } = useI18n();
  const summaryStats = summary ? computeReviewSummaryStats(summary) : null;

  return (
    <>
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-border-default bg-bg-canvas">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-violet-500/20 border border-violet-400/40 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-violet-300" />
          </span>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-text-primary truncate">
              {t('aiHub.dialogTitle')}
            </h2>
            <p className="text-[11px] text-text-muted truncate">
              {t('aiHub.dialogSubtitle')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenDuplicateModal && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenDuplicateModal();
              }}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-bg-sunken text-emerald-300 hover:bg-emerald-500/15 border border-emerald-500/35 flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>{t('aiHub.duplicatesBtn')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-raised transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Summary strip + Tab navigation */}
      <div className="px-4 py-2 border-b border-border-default bg-bg-sunken/70 space-y-2">
        {summary && summaryStats && (
          <div className="flex items-center gap-2 overflow-x-auto flex-nowrap scrollbar-none text-[11px] font-mono tabular-nums-ui">
            <button
              type="button"
              onClick={() => onQuickOpenReview('review')}
              className="px-2 py-1 rounded-md bg-bg-surface border border-border-default text-text-secondary hover:text-text-primary shrink-0 cursor-pointer"
            >
              {t('aiHub.summaryUnreviewed')}{' '}
              <strong className="text-text-primary">
                {formatNumber(summary.unreviewedCount, locale)}
              </strong>
            </button>
            <button
              type="button"
              onClick={() => onQuickOpenReview('reviewed', false)}
              className="px-2 py-1 rounded-md bg-bg-surface border border-border-default text-text-secondary hover:text-text-primary shrink-0 cursor-pointer"
            >
              {t('aiHub.summaryReviewed')}{' '}
              <strong className="text-emerald-300">
                {formatNumber(summary.reviewedCount, locale)}
              </strong>
            </button>
            <button
              type="button"
              onClick={() => onQuickOpenReview('reviewed', true)}
              className="px-2 py-1 rounded-md bg-bg-surface border border-amber-500/35 text-amber-200 hover:bg-amber-500/10 shrink-0 cursor-pointer"
            >
              {t('aiHub.summaryGold')} <strong>{formatNumber(summary.goldCount, locale)}</strong>
            </button>
            <button
              type="button"
              onClick={() => onQuickOpenReview('stale', false)}
              className={`px-2 py-1 rounded-md border shrink-0 cursor-pointer ${
                summaryStats.hasStale
                  ? 'bg-violet-500/15 border-violet-400/45 text-violet-200'
                  : 'bg-bg-surface border-border-default text-text-muted'
              }`}
            >
              {t('aiHub.summaryStale')}{' '}
              <strong>{formatNumber(summary.staleForNewTagsCount, locale)}</strong>
            </button>
          </div>
        )}

        <div
          role="tablist"
          aria-label={t('aiHub.dialogTitle')}
          className="flex items-center gap-1.5 overflow-x-auto flex-nowrap scrollbar-none"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'models'}
            onClick={() => onSelectTab('models')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
              activeTab === 'models'
                ? 'bg-accent-solid text-white shadow-xs'
                : 'bg-bg-surface text-text-secondary hover:text-text-primary border border-border-default'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>{t('aiHub.tabModels')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'missing'}
            onClick={() => onSelectTab('missing')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
              activeTab === 'missing'
                ? 'bg-accent-solid text-white shadow-xs'
                : 'bg-bg-surface text-text-secondary hover:text-text-primary border border-border-default'
            }`}
          >
            <Target className="w-3.5 h-3.5" />
            <span>{t('aiHub.tabMissing')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'review'}
            onClick={() => onSelectTab('review')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
              activeTab === 'review'
                ? 'bg-accent-solid text-white shadow-xs'
                : 'bg-bg-surface text-text-secondary hover:text-text-primary border border-border-default'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{t('aiHub.tabReview')}</span>
            {summary && summaryStats?.hasStale && (
              <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] bg-violet-500/30 text-violet-100 font-mono tabular-nums-ui">
                {formatNumber(summary.staleForNewTagsCount, locale)}
              </span>
            )}
          </button>
        </div>
      </div>
    </>
  );
});
