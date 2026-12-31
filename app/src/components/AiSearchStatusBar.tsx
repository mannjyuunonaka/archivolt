import React from 'react';
import { Sparkles, X, Ban, Plus, Star } from 'lucide-react';
import type { AiBatchStatusState, AiSearchMetaState } from '../hooks/useAiSearch.ts';
import type { TagItem } from '../types.ts';
import { formatNumber, useI18n } from '../i18n/index.ts';

interface AiSearchStatusBarProps {
  meta: AiSearchMetaState;
  hitCount: number;
  includeAlreadyTagged: boolean;
  untaggedOnly: boolean;
  threshold: number;
  aiBatchStatus: AiBatchStatusState | null;
  includeTagIds: number[];
  excludeTagIds: number[];
  includeMode: 'AND' | 'OR';
  favoriteOnly: boolean;
  tagMap: Map<number, TagItem>;
  onRemoveIncludeTag: (tagId: number) => void;
  onRemoveExcludeTag: (tagId: number) => void;
  onToggleIncludeMode: () => void;
  onClearSmartFilters: () => void;
  onChangeIncludeAlreadyTagged: (checked: boolean) => void;
  onChangeUntaggedOnly: (checked: boolean) => void;
  onChangeThreshold: (nextThreshold: number) => void;
  onToggleAutoAiEnabled: (enabled: boolean) => void;
  onStartManualGpuIndex: () => void;
  onClear: () => void;
}

export const AiSearchStatusBar: React.FC<AiSearchStatusBarProps> = React.memo(
  ({
    meta,
    hitCount,
    includeAlreadyTagged,
    untaggedOnly,
    threshold,
    aiBatchStatus,
    includeTagIds,
    excludeTagIds,
    includeMode,
    favoriteOnly,
    tagMap,
    onRemoveIncludeTag,
    onRemoveExcludeTag,
    onToggleIncludeMode,
    onClearSmartFilters,
    onChangeIncludeAlreadyTagged,
    onChangeUntaggedOnly,
    onChangeThreshold,
    onToggleAutoAiEnabled,
    onStartManualGpuIndex,
    onClear,
  }) => {
    const { t, locale } = useI18n();
    const hasSmartFilters =
      includeTagIds.length > 0 || excludeTagIds.length > 0 || favoriteOnly;

    return (
      <div
        role="status"
        aria-live="polite"
        className="px-4 py-2 bg-bg-surface border-b border-violet-500/40 flex flex-col gap-1.5 text-xs shrink-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 font-bold text-violet-200">
              <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0" />
              <span>{t('aiBar.heading', { query: meta.query })}</span>
            </span>
            {meta.matchedTags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                {meta.matchedTags.map((mt) => (
                  <span
                    key={mt.id}
                    title={t('aiBar.matchedTagTitle', {
                      indexed: mt.indexedSampleCount,
                      total: mt.taggedCount,
                    })}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-bg-sunken/90 border text-[11px] font-semibold text-text-primary"
                    style={{ borderColor: mt.color || '#8b5cf6' }}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: mt.color || '#8b5cf6' }}
                    />
                    <span>#{mt.name}</span>
                    <span className="text-[10px] text-text-muted font-mono tabular-nums-ui">
                      ({mt.indexedSampleCount}/{mt.taggedCount})
                    </span>
                  </span>
                ))}
              </div>
            )}
            {meta.usedNegativeLearning && meta.negativeTags.length > 0 && (
              <div
                className="flex flex-wrap items-center gap-1"
                title={t('aiBar.notLearningTitle')}
              >
                <span className="text-[10px] font-semibold text-rose-300/90">
                  {t('aiBar.notLearningLabel')}
                </span>
                {meta.negativeTags.slice(0, 5).map((nt) => {
                  const reasonLabel =
                    nt.reason === 'explicit_query'
                      ? t('aiBar.negReasonExplicit')
                      : nt.reason === 'exclusive_sibling'
                      ? t('aiBar.negReasonExclusive')
                      : t('aiBar.negReasonLowCooc');
                  return (
                    <span
                      key={nt.id}
                      title={t('aiBar.negTagTitle', {
                        reason: reasonLabel,
                        count: nt.indexedSampleCount,
                      })}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-950/60 border border-rose-500/40 text-[10px] font-semibold text-rose-200"
                    >
                      <span>-{nt.name}</span>
                    </span>
                  );
                })}
                {meta.negativeTags.length > 5 && (
                  <span className="px-1.5 py-0.5 rounded bg-rose-950/50 border border-rose-500/30 text-[10px] text-rose-300 tabular-nums-ui">
                    +{meta.negativeTags.length - 5}
                  </span>
                )}
              </div>
            )}
            {meta.exclusiveSiblingExcludedCount > 0 && (
              <span
                title={t('aiBar.exclusiveExcludedTitle')}
                className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-400/35 text-rose-200 text-[11px] font-mono tabular-nums-ui"
              >
                {t('aiBar.exclusiveExcluded', { count: meta.exclusiveSiblingExcludedCount })}
              </span>
            )}
            {meta.autoEmbeddedCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-semibold tabular-nums-ui">
                {t('aiBar.autoEmbedded', { count: meta.autoEmbeddedCount })}
              </span>
            )}
            {meta.wasTranslated && (
              <span className="text-[11px] text-violet-300/80 font-mono truncate max-w-xs">
                {t('aiBar.clipInterpreted', { prompt: meta.translatedPrompt ?? '' })}
              </span>
            )}
            <span className="px-2 py-0.5 rounded bg-violet-500/25 border border-violet-400/40 text-violet-100 font-mono tabular-nums-ui font-bold">
              {t('aiBar.hitCount', { count: formatNumber(hitCount, locale) })}
            </span>
            {!includeAlreadyTagged && meta.alreadyTaggedExcludedCount > 0 && (
              <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[11px] font-mono tabular-nums-ui">
                {t('aiBar.alreadyTaggedExcluded', { count: meta.alreadyTaggedExcludedCount })}
              </span>
            )}
            <span className="text-[11px] text-emerald-400 font-mono tabular-nums-ui">({meta.elapsedMs} ms)</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label
              title={t('aiBar.includeTaggedTitle')}
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                includeAlreadyTagged
                  ? 'bg-bg-sunken/90 border-border-default text-text-secondary'
                  : 'bg-amber-500/15 border-amber-500/45 text-amber-100'
              }`}
            >
              <input
                type="checkbox"
                checked={includeAlreadyTagged}
                onChange={(e) => onChangeIncludeAlreadyTagged(e.target.checked)}
                className="accent-violet-500"
              />
              <span>{t('aiBar.includeTaggedLabel')}</span>
            </label>

            <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-bg-sunken/90 border border-border-default text-[11px] text-text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={untaggedOnly}
                onChange={(e) => onChangeUntaggedOnly(e.target.checked)}
                className="accent-violet-500"
              />
              <span>{t('aiBar.untaggedOnly')}</span>
            </label>

            <label className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-bg-sunken/90 border border-border-default text-[11px] text-text-secondary">
              <span>{t('aiBar.sensitivityLabel')}</span>
              <select
                value={threshold}
                onChange={(e) => onChangeThreshold(Number(e.target.value))}
                className="bg-transparent text-text-primary font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 cursor-pointer"
              >
                <option value={0.3} className="bg-bg-raised text-text-primary">
                  {t('aiBar.thresholdStrict')}
                </option>
                <option value={0.25} className="bg-bg-raised text-text-primary">
                  {t('aiBar.thresholdHigh')}
                </option>
                <option value={0.21} className="bg-bg-raised text-text-primary">
                  {t('aiBar.thresholdStandard')}
                </option>
                <option value={0.18} className="bg-bg-raised text-text-primary">
                  {t('aiBar.thresholdWide')}
                </option>
                <option value={0.12} className="bg-bg-raised text-text-primary">
                  {t('aiBar.thresholdTop120')}
                </option>
              </select>
            </label>

            {aiBatchStatus && (
              <label
                title={t('aiBar.autoAiTitle')}
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-bg-sunken/90 border border-border-default text-[11px] text-text-secondary cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={aiBatchStatus.autoEnabled}
                  onChange={(e) => onToggleAutoAiEnabled(e.target.checked)}
                  className="accent-violet-500"
                />
                <span>{t('aiBar.autoAiLabel')}</span>
              </label>
            )}

            {aiBatchStatus && aiBatchStatus.unembeddedCount > 0 && (
              <button
                type="button"
                disabled={aiBatchStatus.isRunning}
                onClick={onStartManualGpuIndex}
                className="px-2 py-1 rounded-lg bg-violet-600/30 hover:bg-violet-600/50 disabled:opacity-60 border border-violet-400/40 text-violet-100 text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer tabular-nums-ui"
                title={t('aiBar.gpuIndexTitle')}
              >
                <Sparkles className="w-3 h-3" />
                <span>
                  {aiBatchStatus.isRunning
                    ? aiBatchStatus.jobMode === 'auto'
                      ? t('aiBar.autoIndexing', { percent: aiBatchStatus.progressPercent })
                      : t('aiBar.gpuIndexing', { percent: aiBatchStatus.progressPercent })
                    : t('aiBar.gpuIndexRemain', {
                        count: formatNumber(aiBatchStatus.unembeddedCount, locale),
                      })}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onClear}
              className="px-2.5 py-1 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary font-semibold flex items-center gap-1 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>{t('aiBar.clearBtn')}</span>
            </button>
          </div>
        </div>

        {/* AI検索 × スマート絞り込み併用バー (サイドバーの +AND/+OR/NOT との統合状態を表示) */}
        {hasSmartFilters && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-violet-500/20 text-[11px]">
            <span className="text-violet-300/85 font-semibold shrink-0">
              {t('aiBar.smartFiltersLabel')}
            </span>
            {includeTagIds.length > 1 && (
              <button
                type="button"
                onClick={onToggleIncludeMode}
                className="px-1.5 py-0.5 rounded bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-400/40 text-emerald-200 font-mono font-bold cursor-pointer transition-colors"
                title={t('aiBar.toggleModeTitle')}
              >
                {includeMode}
              </button>
            )}
            {includeTagIds.map((tid) => {
              const tagItem = tagMap.get(tid);
              return (
                <span
                  key={`ai-inc-${tid}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-100"
                >
                  <Plus className="w-2.5 h-2.5 text-emerald-300" />
                  <span>#{tagItem?.name || tid}</span>
                  <button
                    type="button"
                    aria-label={t('aiBar.removeIncludeAria', { name: tagItem?.name || tid })}
                    onClick={() => onRemoveIncludeTag(tid)}
                    className="text-emerald-300 hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              );
            })}
            {excludeTagIds.map((tid) => {
              const tagItem = tagMap.get(tid);
              return (
                <span
                  key={`ai-exc-${tid}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/40 text-rose-100"
                >
                  <Ban className="w-2.5 h-2.5 text-rose-300" />
                  <span>NOT #{tagItem?.name || tid}</span>
                  <button
                    type="button"
                    aria-label={t('aiBar.removeExcludeAria', { name: tagItem?.name || tid })}
                    onClick={() => onRemoveExcludeTag(tid)}
                    className="text-rose-300 hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              );
            })}
            {favoriteOnly && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-200">
                <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                <span>{t('aiBar.favoriteOnly')}</span>
              </span>
            )}
            <button
              type="button"
              onClick={onClearSmartFilters}
              className="ml-auto px-2 py-0.5 rounded bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary text-[10px] cursor-pointer transition-colors"
            >
              {t('aiBar.clearSmartFiltersBtn')}
            </button>
          </div>
        )}
      </div>
    );
  }
);

AiSearchStatusBar.displayName = 'AiSearchStatusBar';
