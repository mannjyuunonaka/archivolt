import React from 'react';
import {
  Sparkles,
  Play,
  Square,
  RefreshCw,
  CheckCircle2,
} from 'lucide-react';
import { formatNumber, useI18n } from '../../../i18n/index.ts';
import type { WdCorrelationStatus, WdTaggerStatusResponse } from './types.ts';
import { clampProgressPercent, formatSpeedImgPerSec } from './aiSettingsHelpers.ts';

export interface WdTaggerAndCorrelationSectionProps {
  wdStatus: WdTaggerStatusResponse | null;
  wdCorrStatus: WdCorrelationStatus | null;
  actionBusy: string | null;
  isRebuildingCorr: boolean;
  onToggleWdJob: (shouldStart: boolean) => void;
  onRebuildWdCorrelations: () => void;
}

export const WdTaggerAndCorrelationSection: React.FC<WdTaggerAndCorrelationSectionProps> = React.memo(({
  wdStatus,
  wdCorrStatus,
  actionBusy,
  isRebuildingCorr,
  onToggleWdJob,
  onRebuildWdCorrelations,
}) => {
  const { t, locale } = useI18n();
  const speedLabel = wdStatus ? formatSpeedImgPerSec(wdStatus.speedImgPerSec) : null;
  const progressWidth = wdStatus ? clampProgressPercent(wdStatus.progressPercent) : 0;

  return (
    <section className="space-y-2.5 p-3.5 rounded-xl bg-bg-sunken border border-border-default">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-violet-300" />
          <h3 className="text-xs font-bold text-text-primary">
            {t('aiPanel.wdHeading')}
          </h3>
        </div>
        {wdStatus?.provider && (
          <span className="text-[10px] font-mono text-text-muted">{wdStatus.provider}</span>
        )}
      </div>

      <p className="text-[11px] text-text-muted leading-relaxed">
        {t('aiPanel.wdDesc')}
      </p>

      {wdStatus ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums-ui">
            <span className="text-text-secondary">
              {t('aiPanel.wdProgress', {
                done: formatNumber(wdStatus.taggedCount, locale),
                total: formatNumber(wdStatus.totalImages, locale),
                percent: wdStatus.progressPercent,
              })}
            </span>
            {wdStatus.isBatchRunning && speedLabel !== null && (
              <span className="text-violet-300">
                {t('aiPanel.speedImgPerSec', { speed: speedLabel })}
              </span>
            )}
          </div>
          <div className="w-full h-1.5 rounded-full bg-bg-surface overflow-hidden border border-border-subtle">
            <div
              className="h-full bg-gradient-to-r from-violet-500 to-fuchsia-400 transition-[width] duration-300"
              style={{ width: `${progressWidth}%` }}
            />
          </div>

          {wdStatus.lastError && (
            <div className="text-[11px] text-rose-300">{wdStatus.lastError}</div>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            {wdStatus.untaggedCount > 0 ? (
              <button
                type="button"
                disabled={actionBusy === 'wd-job' || wdStatus.modelReady === false}
                onClick={() => onToggleWdJob(!wdStatus.isBatchRunning)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                  wdStatus.isBatchRunning
                    ? 'bg-rose-600 hover:bg-rose-500 text-white'
                    : 'bg-violet-600 hover:bg-violet-500 text-white'
                }`}
              >
                {wdStatus.isBatchRunning ? (
                  <>
                    <Square className="w-3 h-3 fill-current" />
                    <span>{wdStatus.isStopping ? t('aiPanel.stopping') : t('aiPanel.stopPrecompute')}</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3 h-3 fill-current" />
                    <span>
                      {t('aiPanel.startPrecomputeCount', {
                        count: formatNumber(wdStatus.untaggedCount, locale),
                      })}
                    </span>
                  </>
                )}
              </button>
            ) : (
              <span className="text-xs text-emerald-300 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {t('aiPanel.wdAllDone')}
              </span>
            )}
          </div>

          <div className="mt-2 pt-2.5 border-t border-border-subtle flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] text-text-secondary font-mono tabular-nums-ui">
              {t('aiPanel.pmiLabel')}{' '}
              <strong className="text-violet-200">
                {wdCorrStatus ? formatNumber(wdCorrStatus.correlationCount, locale) : '—'}
              </strong>{' '}
              {t('aiPanel.pmiUnit', {
                tags: wdCorrStatus ? formatNumber(wdCorrStatus.tagCount, locale) : '—',
              })}
            </div>
            <button
              type="button"
              disabled={isRebuildingCorr || Boolean(wdCorrStatus?.isRebuilding)}
              onClick={onRebuildWdCorrelations}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-bg-surface hover:bg-bg-raised text-violet-200 border border-violet-500/40 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3 h-3 ${isRebuildingCorr ? 'animate-spin' : ''}`} />
              <span>{isRebuildingCorr ? t('aiPanel.pmiRebuilding') : t('aiPanel.pmiRebuild')}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="text-xs text-text-muted">{t('aiPanel.statusLoading')}</div>
      )}
    </section>
  );
});
