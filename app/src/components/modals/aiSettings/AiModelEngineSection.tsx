import React from 'react';
import {
  Play,
  Square,
  RefreshCw,
  CheckCircle2,
  Globe,
  Cpu,
} from 'lucide-react';
import { formatNumber, useI18n } from '../../../i18n/index.ts';
import {
  SIGLIP2_MODEL_ID,
  type AiModelEntry,
  type AiModelsResponse,
} from './types.ts';
import { clampProgressPercent, formatSpeedImgPerSec } from './aiSettingsHelpers.ts';

export interface AiModelEngineSectionProps {
  modelsData: AiModelsResponse | null;
  isLoadingStatus: boolean;
  actionBusy: string | null;
  onRefresh: () => void;
  onSwitchModel: (model: AiModelEntry) => void;
  onToggleSiglipBackfill: (shouldStart: boolean) => void;
}

export const AiModelEngineSection: React.FC<AiModelEngineSectionProps> = React.memo(({
  modelsData,
  isLoadingStatus,
  actionBusy,
  onRefresh,
  onSwitchModel,
  onToggleSiglipBackfill,
}) => {
  const { t, locale } = useI18n();

  return (
    <section className="space-y-2.5 p-3.5 rounded-xl bg-bg-sunken border border-border-default">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-accent-text" />
          <h3 className="text-xs font-bold text-text-primary">
            {t('aiPanel.modelsHeading')}
          </h3>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={isLoadingStatus}
          className="px-2 py-1 rounded-md text-[11px] text-text-secondary hover:text-text-primary bg-bg-surface hover:bg-bg-raised border border-border-default flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${isLoadingStatus ? 'animate-spin' : ''}`} />
          <span>{t('common.refresh')}</span>
        </button>
      </div>

      <p className="text-[11px] text-text-muted leading-relaxed">
        <strong className="text-text-secondary">{t('aiPanel.modelsDescStrong')}</strong>
        {t('aiPanel.modelsDescRest')}
      </p>

      <div className="space-y-2.5">
        {modelsData?.models.map((model) => {
          const isSiglip = model.id === SIGLIP2_MODEL_ID;
          const speedLabel = formatSpeedImgPerSec(model.speedImgPerSec);
          const progressWidth = clampProgressPercent(model.progressPercent);

          return (
            <div
              key={model.id}
              className={`p-3 rounded-lg border space-y-2 ${
                model.isActive
                  ? 'bg-accent-subtle border-accent-border'
                  : 'bg-bg-surface border-border-default'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  <span className="text-xs font-bold text-text-primary">{model.displayName}</span>
                  {model.multilingual && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-400/40">
                      {t('aiPanel.multilingualBadge')}
                    </span>
                  )}
                  {model.isActive && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-accent-solid text-white flex items-center gap-0.5">
                      <CheckCircle2 className="w-3 h-3" />
                      {t('aiPanel.activeBadge')}
                    </span>
                  )}
                  {!model.modelReady && (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/20 text-rose-200 border border-rose-400/40">
                      {t('aiPanel.missingBadge')}
                    </span>
                  )}
                </div>
                <div className="text-[10px] font-mono text-text-muted tabular-nums-ui flex items-center gap-1.5">
                  <Cpu className="w-3 h-3" />
                  <span>{model.inputSize}px / {model.dim}d</span>
                  {model.provider && <span>· {model.provider}</span>}
                </div>
              </div>

              {/* Progress bar */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums-ui">
                  <span className="text-text-secondary">
                    {t('aiPanel.precomputeProgress', {
                      done: formatNumber(model.embeddedCount, locale),
                      total: formatNumber(model.totalImages, locale),
                      percent: model.progressPercent,
                    })}
                  </span>
                  {model.isBackfilling && speedLabel !== null && (
                    <span className="text-accent-text">
                      {t('aiPanel.speedImgPerSec', { speed: speedLabel })}
                    </span>
                  )}
                </div>
                <div className="w-full h-1.5 rounded-full bg-bg-sunken overflow-hidden border border-border-subtle">
                  <div
                    className={`h-full transition-[width] duration-300 ${
                      model.multilingual
                        ? 'bg-gradient-to-r from-emerald-500 to-cyan-400'
                        : 'bg-accent-solid'
                    }`}
                    style={{ width: `${progressWidth}%` }}
                  />
                </div>
              </div>

              {model.lastError && (
                <div className="text-[11px] text-rose-300">{model.lastError}</div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {isSiglip && model.modelReady && model.unembeddedCount > 0 && (
                  <button
                    type="button"
                    disabled={actionBusy === 'siglip-job'}
                    onClick={() => onToggleSiglipBackfill(!model.isBackfilling)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                      model.isBackfilling
                        ? 'bg-rose-600 hover:bg-rose-500 text-white'
                        : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                    }`}
                  >
                    {model.isBackfilling ? (
                      <>
                        <Square className="w-3 h-3 fill-current" />
                        <span>{model.isStopping ? t('aiPanel.stopping') : t('aiPanel.stopPrecompute')}</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3 fill-current" />
                        <span>
                          {t('aiPanel.startPrecomputeCount', {
                            count: formatNumber(model.unembeddedCount, locale),
                          })}
                        </span>
                      </>
                    )}
                  </button>
                )}

                {!model.isActive && model.modelReady && (
                  <button
                    type="button"
                    disabled={actionBusy === `switch-${model.id}`}
                    onClick={() => onSwitchModel(model)}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-bg-raised hover:bg-bg-raised-hover text-text-primary border border-border-default transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {t('aiPanel.switchToModel')}
                  </button>
                )}

                {!model.isActive && model.embeddedCount === 0 && (
                  <span className="text-[10px] text-amber-300">
                    {t('aiPanel.precomputeRecommendNote')}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
});
