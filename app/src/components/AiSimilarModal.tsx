import React, { useEffect, useId, useRef, useState, useCallback } from 'react';
import {
  X,
  Sparkles,
  RefreshCw,
  Cpu,
  Zap,
  Star,
  ArrowLeft,
  Search,
  Pause,
  Play,
  ExternalLink,
} from 'lucide-react';
import type {
  MediaFileItem,
  AiStatusResponse,
  AiSimilarMatchItem,
  AiSimilarSearchResponse,
  FileTagBadge,
} from '../types.ts';
import { getClientErrorMessage } from '../types.ts';
import { isLightColor } from '../constants/tagColors.ts';
import { formatNumber, useI18n } from '../i18n/index.ts';

export interface AiSimilarModalProps {
  isOpen: boolean;
  targetFile: MediaFileItem | null;
  onClose: () => void;
  onSelectFile: (file: MediaFileItem) => void;
  onAiStatusChange?: (status: AiStatusResponse) => void;
}

function getThumbUrl(file: {
  id: number;
  thumbnail_path?: string | null;
  content_hash?: string | null;
  file_hash?: string;
  thumb_version?: number;
}): string {
  const ver = file.thumb_version ? `?v=${file.thumb_version}` : '';
  if (file.thumbnail_path) {
    const clean = file.thumbnail_path.replace(/^\/+/, '');
    return `/thumbnails/${clean}${ver}`;
  }
  const hash = file.content_hash || file.file_hash;
  if (hash) {
    return `/thumbnails/${hash}.webp${ver}`;
  }
  return `/api/media/${file.id}/thumbnail${ver}`;
}

export const AiSimilarModal: React.FC<AiSimilarModalProps> = ({
  isOpen,
  targetFile,
  onClose,
  onSelectFile,
  onAiStatusChange,
}) => {
  const { t, locale } = useI18n();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  const [pivotHistory, setPivotHistory] = useState<MediaFileItem[]>([]);
  const [currentTarget, setCurrentTarget] = useState<MediaFileItem | null>(null);

  const [matches, setMatches] = useState<AiSimilarMatchItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchElapsedMs, setSearchElapsedMs] = useState<number | null>(null);

  const [threshold, setThreshold] = useState<number>(0.62);
  const [limit, setLimit] = useState<number>(40);

  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null);
  const [isAiActionPending, setIsAiActionPending] = useState(false);
  const wasRunningRef = useRef(false);

  // Sync incoming targetFile when modal opens
  useEffect(() => {
    if (isOpen && targetFile) {
      setCurrentTarget(targetFile);
      setPivotHistory([]);
      setSearchError(null);
    }
  }, [isOpen, targetFile]);

  // Manage native <dialog> showModal() / close() lifecycle & Safari light-dismiss fallback
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (isOpen && targetFile) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen, targetFile]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      );
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dialog.open) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  const fetchAiStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/status');
      if (!res.ok) return;
      const data = (await res.json()) as AiStatusResponse;
      setAiStatus(data);
      onAiStatusChange?.(data);
    } catch {
      // ignore transient status poll error
    }
  }, [onAiStatusChange]);

  const runSimilarSearch = useCallback(
    async (target: MediaFileItem, targetThreshold: number, targetLimit: number) => {
      setIsSearching(true);
      setSearchError(null);
      try {
        const res = await fetch(
          `/api/ai/similar/${target.id}?threshold=${targetThreshold}&limit=${targetLimit}`
        );
        const data = (await res.json()) as AiSimilarSearchResponse & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        setMatches(data.matches || []);
        setSearchElapsedMs(data.searchElapsedMs);
        if (data.target) {
          setCurrentTarget((prev) =>
            prev && prev.id === data.target!.id ? { ...prev, ...data.target } : prev
          );
        }
        setAiStatus((prev) =>
          prev
            ? {
                ...prev,
                provider: data.provider || prev.provider,
                isGpu: data.isGpu ?? prev.isGpu,
                totalImages: data.totalImages ?? prev.totalImages,
                unembeddedCount: data.unembeddedCount ?? prev.unembeddedCount,
                embeddedCount: Math.max(
                  0,
                  (data.totalImages ?? prev.totalImages) -
                    (data.unembeddedCount ?? prev.unembeddedCount)
                ),
                progressPercent:
                  (data.totalImages ?? prev.totalImages) > 0
                    ? +(
                        (((data.totalImages ?? prev.totalImages) -
                          (data.unembeddedCount ?? prev.unembeddedCount)) /
                          (data.totalImages ?? prev.totalImages)) *
                        100
                      ).toFixed(1)
                    : 100,
              }
            : null
        );
      } catch (err) {
        setSearchError(getClientErrorMessage(err, t('aiSimilar.searchError')));
        setMatches([]);
      } finally {
        setIsSearching(false);
      }
    },
    [t]
  );

  useEffect(() => {
    if (!isOpen || !currentTarget) return;
    void fetchAiStatus();
    void runSimilarSearch(currentTarget, threshold, limit);
  }, [isOpen, currentTarget?.id, threshold, limit, fetchAiStatus, runSimilarSearch]);

  // サーバー側でGPU解析が稼働中は1秒ごとに進捗同期し、完了したら自動で再検索
  useEffect(() => {
    if (!isOpen || !aiStatus?.isBatchRunning) return;
    const timer = window.setInterval(() => {
      void fetchAiStatus();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, aiStatus?.isBatchRunning, fetchAiStatus]);

  useEffect(() => {
    const runningNow = Boolean(aiStatus?.isBatchRunning);
    if (wasRunningRef.current && !runningNow && isOpen && currentTarget) {
      void runSimilarSearch(currentTarget, threshold, limit);
    }
    wasRunningRef.current = runningNow;
  }, [aiStatus?.isBatchRunning, isOpen, currentTarget, threshold, limit, runSimilarSearch]);

  const handleStartOrStopBatch = async () => {
    if (isAiActionPending) return;
    setIsAiActionPending(true);
    try {
      const endpoint = aiStatus?.isBatchRunning
        ? '/api/ai/embed-job/stop'
        : '/api/ai/embed-job/start';
      const res: Response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchSize: 100 }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.error || `HTTP ${res.status}`);
      }
      const data = (await res.json()) as AiStatusResponse;
      setAiStatus(data);
      onAiStatusChange?.(data);
    } catch (err) {
      setSearchError(getClientErrorMessage(err, t('aiSimilar.batchControlError')));
    } finally {
      setIsAiActionPending(false);
    }
  };

  const handleToggleAutoAi = async () => {
    if (isAiActionPending) return;
    setIsAiActionPending(true);
    const nextEnabled = !(aiStatus?.autoConfig?.enabled ?? true);
    try {
      const res: Response = await fetch('/api/ai/auto-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      if (res.ok) {
        const data = (await res.json()) as AiStatusResponse;
        setAiStatus(data);
        onAiStatusChange?.(data);
      }
    } catch (err) {
      setSearchError(getClientErrorMessage(err, t('aiSimilar.autoConfigError')));
    } finally {
      setIsAiActionPending(false);
    }
  };

  const handlePivotToMatch = (item: AiSimilarMatchItem) => {
    if (currentTarget) {
      setPivotHistory((prev) => [...prev, currentTarget]);
    }
    setCurrentTarget(item);
  };

  const handlePivotBack = () => {
    setPivotHistory((prev) => {
      if (prev.length === 0) return prev;
      const prevTarget = prev[prev.length - 1];
      setCurrentTarget(prevTarget);
      return prev.slice(0, -1);
    });
  };

  const handleDialogClose = () => {
    const dialog = dialogRef.current;
    if (dialog) {
      dialog.returnValue = '';
    }
    if (isOpen) {
      onClose();
    }
  };

  const embeddedCount = aiStatus?.embeddedCount ?? 0;
  const totalImages = aiStatus?.totalImages ?? 0;
  const unembeddedCount = aiStatus?.unembeddedCount ?? 0;
  const progressPercent = aiStatus?.progressPercent ?? 0;
  const isBatchComputing = Boolean(aiStatus?.isBatchRunning);
  const isBatchStopping = Boolean(aiStatus?.isStopping);
  const batchSpeedImgPerSec = aiStatus?.speedImgPerSec ?? null;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleDialogClose}
      {...({ closedby: 'any' } as Record<string, unknown>)}
      className="ai-similar-dialog m-auto w-[96vw] max-w-6xl h-[92dvh] max-h-[92dvh] bg-bg-surface text-text-primary border border-border-default rounded-2xl shadow-2xl overflow-hidden flex-col p-0"
    >
      {/* Top Header */}
      <div className="px-4 py-3 border-b border-border-subtle bg-bg-sunken flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-violet-500/20 border border-violet-500/40 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-violet-300" />
          </div>
          <div className="min-w-0">
            <h1 id={titleId} className="text-sm sm:text-base font-bold text-text-primary truncate">
              {t('aiSimilar.heading')}
            </h1>
            <div className="flex items-center gap-2 text-[11px] text-text-muted tabular-nums-ui">
              <span className="inline-flex items-center gap-1 text-violet-300 font-medium">
                {aiStatus?.isGpu ? (
                  <Zap className="w-3 h-3 text-amber-400" />
                ) : (
                  <Cpu className="w-3 h-3 text-text-muted" />
                )}
                {aiStatus?.provider || 'CLIP ViT-B/32'}
              </span>
              {searchElapsedMs !== null && (
                <>
                  <span>•</span>
                  <span className="font-mono text-emerald-400">
                    {t('aiSimilar.searchElapsed', { ms: searchElapsedMs })}
                  </span>
                </>
              )}
              <span>•</span>
              <span>{t('aiSimilar.detectedCount', { count: matches.length })}</span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pivotHistory.length > 0 && (
            <button
              type="button"
              onClick={handlePivotBack}
              className="px-2.5 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-text-primary text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer tabular-nums-ui"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{t('aiSimilar.pivotBack', { count: pivotHistory.length })}</span>
            </button>
          )}

          {/* Sensitivity Threshold Selector */}
          <label className="flex items-center gap-1.5 bg-bg-surface px-2.5 py-1.5 rounded-lg border border-border-default text-xs">
            <span className="text-text-muted">{t('aiSimilar.thresholdLabel')}</span>
            <select
              value={threshold}
              onChange={(e) => setThreshold(Number(e.target.value))}
              className="bg-transparent text-text-primary font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 cursor-pointer"
            >
              <option value={0.78} className="bg-bg-surface">
                {t('aiSimilar.thHigh')}
              </option>
              <option value={0.68} className="bg-bg-surface">
                {t('aiSimilar.thMedHigh')}
              </option>
              <option value={0.62} className="bg-bg-surface">
                {t('aiSimilar.thStandard')}
              </option>
              <option value={0.55} className="bg-bg-surface">
                {t('aiSimilar.thWide')}
              </option>
              <option value={0.45} className="bg-bg-surface">
                {t('aiSimilar.thBroad')}
              </option>
            </select>
          </label>

          {/* Max Count Selector */}
          <label className="flex items-center gap-1.5 bg-bg-surface px-2.5 py-1.5 rounded-lg border border-border-default text-xs">
            <span className="text-text-muted">{t('aiSimilar.limitLabel')}</span>
            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className="bg-transparent text-text-primary font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 cursor-pointer"
            >
              <option value={40} className="bg-bg-surface">
                {t('aiSimilar.topN', { n: 40 })}
              </option>
              <option value={80} className="bg-bg-surface">
                {t('aiSimilar.topN', { n: 80 })}
              </option>
              <option value={120} className="bg-bg-surface">
                {t('aiSimilar.topN', { n: 120 })}
              </option>
            </select>
          </label>

          <button
            type="button"
            onClick={() => currentTarget && void runSimilarSearch(currentTarget, threshold, limit)}
            disabled={isSearching}
            className="px-2.5 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-text-primary text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSearching ? 'animate-spin' : ''}`} />
            <span>{t('aiSimilar.reSearch')}</span>
          </button>

          <button
            type="button"
            autoFocus
            aria-label={t('aiSimilar.closeAria')}
            onClick={() => dialogRef.current?.close()}
            className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-raised transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Target Image & AI Index Backfill Progress Bar */}
      <div className="px-4 py-2.5 bg-bg-surface border-b border-border-subtle flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
        {/* Query Target Summary */}
        {currentTarget && (
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-14 h-14 rounded-xl bg-bg-canvas border border-violet-500/40 overflow-hidden shrink-0 flex items-center justify-center">
              <img
                src={getThumbUrl(currentTarget)}
                alt={currentTarget.filename}
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="px-1.5 py-0.5 rounded bg-violet-500/25 border border-violet-500/40 text-violet-200 text-[10px] font-bold shrink-0">
                  {t('aiSimilar.pivotBadge')}
                </span>
                <span className="text-xs font-bold text-text-primary truncate tabular-nums-ui">
                  #{currentTarget.id}: {currentTarget.filename}
                </span>
              </div>
              <div className="text-[11px] text-text-muted mt-0.5 flex flex-wrap items-center gap-1.5">
                <span className="tabular-nums-ui">
                  {currentTarget.width} × {currentTarget.height} px
                </span>
                {currentTarget.tags && currentTarget.tags.length > 0 && (
                  <>
                    <span>•</span>
                    <div className="inline-flex flex-wrap gap-1">
                      {currentTarget.tags.slice(0, 5).map((tag: FileTagBadge) => (
                        <span
                          key={tag.id}
                          className="px-1.5 py-0.2 rounded text-[10px] font-medium"
                          style={{
                            backgroundColor: tag.color,
                            color: isLightColor(tag.color) ? '#09090b' : '#ffffff',
                          }}
                        >
                          #{tag.name}
                        </span>
                      ))}
                      {currentTarget.tags.length > 5 && (
                        <span className="text-[10px] text-text-muted tabular-nums-ui">
                          +{currentTarget.tags.length - 5}
                        </span>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* AI Embedding Index Status & Backfill Control */}
        <div className="flex flex-wrap items-center gap-3 bg-bg-sunken border border-border-default rounded-xl px-3 py-2 shrink-0">
          <div className="space-y-1 min-w-[190px]">
            <div
              role="status"
              aria-live="polite"
              className="flex items-center justify-between gap-2 text-[11px] tabular-nums-ui"
            >
              <span className="text-text-secondary font-medium">
                {t('aiSimilar.indexLabel')}{' '}
                <strong className="text-violet-300 font-mono">
                  {formatNumber(embeddedCount, locale)}
                </strong>{' '}
                {t('aiSimilar.indexUnit', {
                  total: formatNumber(totalImages, locale),
                  percent: progressPercent,
                })}
              </span>
              {isBatchComputing && batchSpeedImgPerSec !== null && (
                <span className="text-amber-300 font-mono text-[10px]">
                  {t('aiSimilar.speedImgPerSec', { speed: batchSpeedImgPerSec })}
                </span>
              )}
            </div>
            <progress
              className="ai-progress w-full h-2 block"
              aria-label={t('aiSimilar.indexProgressAria')}
              max={Math.max(1, totalImages)}
              {...(aiStatus ? { value: embeddedCount } : {})}
            />
          </div>

          <label
            title={t('aiSimilar.autoMaintainTitle')}
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-bg-canvas border border-border-default text-[11px] text-text-secondary cursor-pointer shrink-0 hover:border-violet-500/50 transition-colors"
          >
            <input
              type="checkbox"
              checked={aiStatus?.autoConfig?.enabled ?? true}
              disabled={isAiActionPending}
              onChange={() => void handleToggleAutoAi()}
              className="accent-violet-500"
            />
            <span>{t('aiSimilar.autoMaintain')}</span>
          </label>

          {(unembeddedCount > 0 || isBatchComputing) && (
            <button
              type="button"
              disabled={isAiActionPending || isBatchStopping}
              onClick={() => void handleStartOrStopBatch()}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-60 tabular-nums-ui ${
                isBatchComputing
                  ? 'bg-amber-600 hover:bg-amber-500 text-white ring-1 ring-amber-400/50'
                  : 'bg-violet-600 hover:bg-violet-500 text-white shadow-sm'
              }`}
              title={
                isBatchComputing
                  ? t('aiSimilar.pauseTitle')
                  : t('aiSimilar.startTitle')
              }
            >
              {isBatchStopping ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>{t('aiSimilar.stopping')}</span>
                </>
              ) : isBatchComputing ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  <span>
                    {t('aiSimilar.pauseRemain', { count: formatNumber(unembeddedCount, locale) })}
                  </span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  <span>
                    {t('aiSimilar.computeRemain', { count: formatNumber(unembeddedCount, locale) })}
                  </span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Results Grid Area */}
      <div className="flex-1 overflow-y-auto overscroll-y-contain p-4 min-h-0 custom-scrollbar bg-bg-canvas">
        {searchError ? (
          <div className="h-56 flex flex-col items-center justify-center gap-2 text-rose-300 text-xs text-center px-4">
            <p className="font-semibold">{searchError}</p>
          </div>
        ) : isSearching ? (
          <div className="h-64 flex flex-col items-center justify-center gap-2.5 text-text-muted text-xs">
            <RefreshCw className="w-7 h-7 animate-spin text-violet-400" />
            <span>{t('aiSimilar.searching')}</span>
          </div>
        ) : matches.length === 0 ? (
          <div className="h-64 flex flex-col items-center justify-center gap-2.5 text-text-muted text-sm text-center px-4">
            <Sparkles className="w-8 h-8 text-violet-400/70" />
            <p className="font-semibold text-text-secondary">
              {t('aiSimilar.emptyHeading', { percent: Math.round(threshold * 100) })}
            </p>
            <p className="text-xs text-text-muted max-w-md">
              {unembeddedCount > 0
                ? t('aiSimilar.emptyHintUnembedded', {
                    count: formatNumber(unembeddedCount, locale),
                  })
                : t('aiSimilar.emptyHintThreshold')}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
            {matches.map((item) => {
              const simPercent = +(item.similarity * 100).toFixed(1);
              const badgeColor =
                simPercent >= 84
                  ? 'bg-emerald-500/90 text-slate-975 border-emerald-300/60'
                  : simPercent >= 72
                  ? 'bg-violet-500/90 text-white border-violet-300/50'
                  : 'bg-bg-surface/90 text-violet-200 border-violet-500/40';

              return (
                <div
                  key={item.id}
                  className="group bg-bg-surface border border-border-default hover:border-violet-500/60 rounded-xl overflow-hidden flex flex-col transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-sm hover:shadow-lg hover:shadow-violet-950/20"
                >
                  {/* Thumbnail Stage */}
                  <button
                    type="button"
                    onClick={() => {
                      onSelectFile(item);
                      dialogRef.current?.close();
                    }}
                    className="relative aspect-square w-full bg-black/75 overflow-hidden flex items-center justify-center cursor-pointer text-left"
                    title={t('aiSimilar.openLightboxTitle')}
                  >
                    <img
                      src={getThumbUrl(item)}
                      alt={item.filename}
                      loading="lazy"
                      decoding="async"
                      className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-105"
                    />

                    {/* Similarity Score Pill */}
                    <span
                      className={`absolute top-2 left-2 px-2 py-0.5 rounded-md text-[11px] font-mono tabular-nums-ui font-extrabold border shadow-sm ${badgeColor}`}
                    >
                      {simPercent.toFixed(1)}%
                    </span>

                    {/* Favorite Indicator */}
                    {Boolean(item.is_favorite) && (
                      <span className="absolute top-2 right-2 p-1 rounded-full bg-black/70 border border-amber-400/40">
                        <Star className="w-3 h-3 text-amber-400 fill-amber-400" />
                      </span>
                    )}

                    {/* Resolution Overlay */}
                    <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono tabular-nums-ui text-text-secondary border border-border-default/60">
                      {item.width}×{item.height}
                    </span>

                    <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-violet-600/90 text-white text-[10px] font-semibold opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1">
                      <ExternalLink className="w-2.5 h-2.5" />
                      {t('aiSimilar.openBadge')}
                    </span>
                  </button>

                  {/* Card Footer: Filename, Tags & Pivot Search Button */}
                  <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                    <div className="space-y-1.5 min-w-0">
                      <div className="text-[11px] font-medium text-text-primary truncate" title={item.filename}>
                        {item.filename}
                      </div>
                      {item.tags && item.tags.length > 0 ? (
                        <div className="flex flex-wrap gap-1 max-h-11 overflow-hidden">
                          {item.tags.slice(0, 4).map((tagItem: FileTagBadge) => (
                            <span
                              key={tagItem.id}
                              className="px-1.5 py-0.2 rounded text-[9px] font-medium truncate max-w-[110px]"
                              style={{
                                backgroundColor: tagItem.color,
                                color: isLightColor(tagItem.color) ? '#09090b' : '#ffffff',
                              }}
                            >
                              #{tagItem.name}
                            </span>
                          ))}
                          {item.tags.length > 4 && (
                            <span className="text-[9px] text-text-muted tabular-nums-ui">+{item.tags.length - 4}</span>
                          )}
                        </div>
                      ) : (
                        <div className="text-[10px] text-text-muted italic">{t('aiSimilar.noTags')}</div>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => handlePivotToMatch(item)}
                      className="w-full py-1 px-2 rounded-lg bg-bg-raised hover:bg-violet-600/30 border border-border-default hover:border-violet-500/50 text-text-secondary hover:text-violet-200 text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer"
                      title={t('aiSimilar.pivotBtnTitle')}
                    >
                      <Search className="w-3 h-3 text-violet-400" />
                      <span>{t('aiSimilar.pivotBtn')}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </dialog>
  );
};
