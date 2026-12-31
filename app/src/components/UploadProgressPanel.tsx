import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  RotateCcw,
  Ban,
  ChevronDown,
  ChevronUp,
  Upload,
  Film,
  FileText,
  Image as ImageIcon,
  Maximize2,
  Trash2,
} from 'lucide-react';
import type { UploadQueueItem, UseUploadQueueReturn } from '../hooks/useUploadQueue.ts';
import { formatDownloadBytes } from '../utils/downloadHelper.ts';
import { useI18n, t as translate } from '../i18n/index.ts';

function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 60) return translate('upload.etaSec', { s: seconds });
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins < 60) {
    return secs > 0
      ? translate('upload.etaMinSec', { m: mins, s: secs })
      : translate('upload.etaMin', { m: mins });
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return translate('upload.etaHourMin', { h: hours, m: remMins });
}

function getFileTypeIcon(filename: string) {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.pdf')) {
    return <FileText className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
  }
  if (/\.(mp4|mov|m4v|mkv|webm|avi|wmv|flv|ts)$/.test(lower)) {
    return <Film className="w-3.5 h-3.5 text-violet-400 shrink-0" />;
  }
  return <ImageIcon className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
}

interface UploadQueueListViewProps {
  queue: UseUploadQueueReturn;
  compact?: boolean;
}

export const UploadQueueListView: React.FC<UploadQueueListViewProps> = ({
  queue,
  compact = false,
}) => {
  const { t } = useI18n();
  const { items, summary, cancelItem, cancelAll, retryItem, retryFailed, clearFinished } = queue;
  const hasRetryable = summary.failedCount > 0 || summary.canceledCount > 0;
  const hasFinished = summary.doneCount > 0 || hasRetryable;
  const speedText =
    summary.speedBytesPerSec > 1024 ? `${formatDownloadBytes(summary.speedBytesPerSec)}/s` : '';
  const etaText = formatEta(summary.etaSeconds);

  return (
    <div className="flex flex-col gap-3 min-h-0 flex-1">
      {/* Overall Summary Progress Card */}
      <div className="p-3 sm:p-3.5 rounded-xl bg-bg-sunken border border-border-default space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            {summary.isUploading ? (
              <Loader2 className="w-4 h-4 text-accent-text animate-spin shrink-0" />
            ) : summary.failedCount > 0 ? (
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span className="text-xs sm:text-sm font-bold text-text-primary truncate tabular-nums-ui">
              {summary.isUploading
                ? summary.currentItem?.status === 'processing'
                  ? t('upload.serverProcessing', { done: summary.doneCount, total: summary.totalCount })
                  : t('upload.uploadingSummary', { done: summary.doneCount, total: summary.totalCount })
                : summary.failedCount > 0
                ? t('upload.doneWithFailed', { done: summary.doneCount, total: summary.totalCount, failed: summary.failedCount })
                : summary.canceledCount > 0
                ? t('upload.doneWithCanceled', { done: summary.doneCount, total: summary.totalCount, canceled: summary.canceledCount })
                : t('upload.allDone', { done: summary.doneCount })}
            </span>
          </div>
          <span className="text-xs font-mono font-bold text-accent-text tabular-nums-ui shrink-0">
            {summary.overallPercent}%
          </span>
        </div>

        {/* Overall Progress Bar */}
        <div className="w-full h-2 rounded-full bg-bg-raised overflow-hidden">
          <div
            className={`h-full rounded-full transition-[width] duration-150 ${
              summary.failedCount > 0 && !summary.isUploading
                ? 'bg-amber-500'
                : summary.isUploading
                ? 'bg-accent-solid'
                : 'bg-emerald-500'
            }`}
            style={{ width: `${summary.overallPercent}%` }}
          />
        </div>

        {/* Size / Speed / ETA & Batch Controls */}
        <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] text-text-muted">
          <div className="flex items-center gap-2 flex-wrap tabular-nums-ui">
            <span>
              {formatDownloadBytes(summary.loadedBytes)} / {formatDownloadBytes(summary.totalBytes)}
            </span>
            {speedText && <span className="text-text-secondary font-medium">{speedText}</span>}
            {etaText && <span className="text-accent-text">{etaText}</span>}
          </div>

          <div className="flex items-center gap-1.5">
            {hasRetryable && (
              <button
                type="button"
                onClick={retryFailed}
                className="px-2 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/35 border border-amber-500/40 text-amber-200 text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                {t('upload.retryFailed')}
              </button>
            )}
            {summary.isUploading && (
              <button
                type="button"
                onClick={cancelAll}
                className="px-2 py-1 rounded-md bg-rose-500/20 hover:bg-rose-500/35 border border-rose-500/40 text-rose-200 text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Ban className="w-3 h-3" />
                {t('upload.cancelAll')}
              </button>
            )}
            {!summary.isUploading && hasFinished && (
              <button
                type="button"
                onClick={clearFinished}
                className="px-2 py-1 rounded-md bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-text-secondary hover:text-text-primary text-[11px] flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                {t('upload.clearHistory')}
              </button>
            )}
          </div>
        </div>

        {summary.isUploading && (
          <p className="text-[10px] text-text-muted leading-relaxed">
            {t('upload.backgroundHint')}
          </p>
        )}
      </div>

      {/* Per-File Progress List */}
      <div
        className={`flex-1 min-h-0 overflow-y-auto custom-scrollbar space-y-1.5 pr-0.5 ${
          compact ? 'max-h-[42dvh]' : 'max-h-[46dvh]'
        }`}
      >
        {items.map((item) => (
          <UploadQueueRow
            key={item.id}
            item={item}
            onCancel={() => cancelItem(item.id)}
            onRetry={() => retryItem(item.id)}
          />
        ))}
      </div>
    </div>
  );
};

interface UploadQueueRowProps {
  item: UploadQueueItem;
  onCancel: () => void;
  onRetry: () => void;
}

const UploadQueueRow: React.FC<UploadQueueRowProps> = React.memo(({ item, onCancel, onRetry }) => {
  const { t } = useI18n();
  const canCancel = item.status === 'queued' || item.status === 'uploading';
  const canRetry = item.status === 'error' || item.status === 'canceled';

  const statusBadge = (() => {
    switch (item.status) {
      case 'queued':
        return (
          <span className="px-1.5 py-0.5 rounded bg-bg-raised text-text-muted text-[10px] font-medium shrink-0">
            {t('upload.status.queued')}
          </span>
        );
      case 'uploading':
        return (
          <span className="px-1.5 py-0.5 rounded bg-accent-subtle text-accent-text text-[10px] font-mono font-bold tabular-nums-ui shrink-0">
            {t('upload.status.uploading', { pct: item.progress })}
          </span>
        );
      case 'processing':
        return (
          <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-200 text-[10px] font-semibold flex items-center gap-1 shrink-0">
            <Loader2 className="w-2.5 h-2.5 animate-spin" />
            {t('upload.status.processing')}
          </span>
        );
      case 'done':
        return (
          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-semibold flex items-center gap-1 shrink-0">
            <CheckCircle2 className="w-2.5 h-2.5" />
            {t('upload.status.done')}
          </span>
        );
      case 'error':
        return (
          <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] font-semibold flex items-center gap-1 shrink-0">
            <AlertCircle className="w-2.5 h-2.5" />
            {t('upload.status.error')}
          </span>
        );
      case 'canceled':
        return (
          <span className="px-1.5 py-0.5 rounded bg-bg-raised text-text-secondary text-[10px] font-medium shrink-0">
            {t('upload.status.canceled')}
          </span>
        );
    }
  })();

  return (
    <div
      className={`p-2.5 rounded-lg border transition-colors ${
        item.status === 'uploading' || item.status === 'processing'
          ? 'bg-accent-subtle border-accent-border'
          : item.status === 'error'
          ? 'bg-rose-950/20 border-rose-500/35'
          : 'bg-bg-sunken border-border-subtle'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {getFileTypeIcon(item.filename)}
          <span className="text-xs text-text-primary truncate font-medium" title={item.filename}>
            {item.filename}
          </span>
          <span className="text-[10px] text-text-muted font-mono tabular-nums-ui shrink-0">
            {formatDownloadBytes(item.size)}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {statusBadge}
          {canCancel && (
            <button
              type="button"
              onClick={onCancel}
              title={t('upload.cancelFileTitle')}
              aria-label={t('upload.cancelFileAria', { name: item.filename })}
              className="p-1 rounded bg-bg-raised hover:bg-rose-500/30 text-text-muted hover:text-rose-200 transition-colors cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
          {canRetry && (
            <button
              type="button"
              onClick={onRetry}
              title={t('upload.retryFileTitle')}
              aria-label={t('upload.retryFileAria', { name: item.filename })}
              className="px-1.5 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 text-[10px] font-semibold flex items-center gap-0.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              {t('common.retry')}
            </button>
          )}
        </div>
      </div>

      {/* Per-file bar for uploading / processing */}
      {(item.status === 'uploading' || item.status === 'processing') && (
        <div className="mt-1.5 space-y-1">
          <div className="w-full h-1.5 rounded-full bg-bg-raised overflow-hidden">
            <div
              className={`h-full rounded-full transition-[width] duration-150 ${
                item.status === 'processing'
                  ? 'bg-violet-400 animate-pulse'
                  : 'bg-accent-solid'
              }`}
              style={{ width: `${item.status === 'processing' ? 100 : item.progress}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-text-muted tabular-nums-ui">
            <span>
              {item.status === 'processing'
                ? t('upload.processingDetail')
                : `${formatDownloadBytes(item.loaded)} / ${formatDownloadBytes(item.size)}`}
            </span>
          </div>
        </div>
      )}

      {item.errorMessage && item.status === 'error' && (
        <p className="mt-1 text-[10px] text-rose-300 truncate" title={item.errorMessage}>
          {item.errorMessage}
        </p>
      )}
    </div>
  );
});

interface FloatingUploadWidgetProps {
  queue: UseUploadQueueReturn;
  isModalOpen: boolean;
  onOpenModal: () => void;
}

export const FloatingUploadWidget: React.FC<FloatingUploadWidgetProps> = ({
  queue,
  isModalOpen,
  onOpenModal,
}) => {
  const { t } = useI18n();
  const { items, summary, clearFinished, retryFailed } = queue;
  const [isExpanded, setIsExpanded] = useState(false);

  // Auto-dismiss completed queue pill after 6s if everything succeeded cleanly and collapsed
  useEffect(() => {
    if (
      items.length === 0 ||
      summary.isUploading ||
      summary.failedCount > 0 ||
      summary.canceledCount > 0 ||
      isExpanded ||
      isModalOpen
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      clearFinished();
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [
    items.length,
    summary.isUploading,
    summary.failedCount,
    summary.canceledCount,
    isExpanded,
    isModalOpen,
    clearFinished,
  ]);

  if (isModalOpen || items.length === 0) return null;

  const hasIssues = summary.failedCount > 0 || summary.canceledCount > 0;

  return (
    <div
      className={`fixed top-[calc(3.6rem+env(safe-area-inset-top))] right-3 sm:right-4 z-40 transition-all duration-150 ${
        isExpanded ? 'w-[calc(100vw-1.5rem)] max-w-md' : 'max-w-[calc(100vw-1.5rem)]'
      }`}
    >
      {!isExpanded ? (
        /* Compact Pill (PC & iPad friendly, non-blocking) */
        <div
          className={`rounded-xl border shadow-2xl backdrop-blur-xl overflow-hidden bg-bg-surface/95 ${
            summary.isUploading
              ? 'border-accent-border'
              : hasIssues
              ? 'border-rose-500/50'
              : 'border-emerald-500/50'
          }`}
        >
          <div className="flex items-center gap-2 px-3 py-2">
            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
              title={t('upload.pillTitle')}
            >
              {summary.isUploading ? (
                <Loader2 className="w-4 h-4 text-accent-text animate-spin shrink-0" />
              ) : hasIssues ? (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              )}

              <div className="min-w-0">
                <div className="text-xs font-bold text-text-primary truncate tabular-nums-ui">
                  {summary.isUploading
                    ? t('upload.pillUploading', { done: summary.doneCount, total: summary.totalCount, pct: summary.overallPercent })
                    : summary.failedCount > 0
                    ? t('upload.pillFailed', { done: summary.doneCount, total: summary.totalCount, failed: summary.failedCount })
                    : summary.canceledCount > 0
                    ? t('upload.pillCanceled', { done: summary.doneCount, total: summary.totalCount })
                    : t('upload.pillDone', { done: summary.doneCount })}
                </div>
                {summary.isUploading && summary.currentItem && (
                  <div className="text-[10px] text-text-muted truncate max-w-[190px] sm:max-w-[240px]">
                    {summary.currentItem.filename}
                  </div>
                )}
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-text-muted shrink-0" />
            </button>

            {!summary.isUploading && hasIssues && (
              <button
                type="button"
                onClick={retryFailed}
                className="px-2 py-1 rounded-md bg-amber-500/25 hover:bg-amber-500/40 text-amber-200 text-[10px] font-bold shrink-0 cursor-pointer"
              >
                {t('common.retry')}
              </button>
            )}

            {!summary.isUploading && (
              <button
                type="button"
                onClick={clearFinished}
                aria-label={t('upload.dismissNotification')}
                className="p-1 rounded-md text-text-muted hover:text-text-primary hover:bg-bg-raised shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {summary.isUploading && (
            <div className="h-1 w-full bg-bg-raised">
              <div
                className="h-full bg-accent-solid transition-[width] duration-150"
                style={{ width: `${summary.overallPercent}%` }}
              />
            </div>
          )}
        </div>
      ) : (
        /* Expanded Floating Card */
        <div className="rounded-2xl bg-bg-surface/95 backdrop-blur-2xl border border-border-default shadow-2xl p-3.5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2 pb-1 border-b border-border-subtle">
            <div className="flex items-center gap-1.5 text-xs font-bold text-text-primary">
              <Upload className="w-3.5 h-3.5 text-accent-text" />
              <span>{t('upload.bgPanelTitle')}</span>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setIsExpanded(false);
                  onOpenModal();
                }}
                title={t('upload.openWindowTitle')}
                className="px-2 py-1 rounded-md bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-text-secondary hover:text-text-primary text-[11px] flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" />
                <span>{t('upload.openWindowLabel')}</span>
              </button>
              <button
                type="button"
                onClick={() => setIsExpanded(false)}
                aria-label={t('upload.collapseAria')}
                title={t('upload.collapseTitle')}
                className="p-1 rounded-md text-text-muted hover:text-text-primary hover:bg-bg-raised transition-colors cursor-pointer"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
            </div>
          </div>

          <UploadQueueListView queue={queue} compact={true} />
        </div>
      )}
    </div>
  );
};
