import React, { useState, useEffect, useCallback } from 'react';
import {
  RefreshCw,
  HardDrive,
  Database,
  Activity,
  Clock,
  Cpu,
} from 'lucide-react';
import type { SystemStatusResponse } from '../../../types.ts';
import { formatNumber, useI18n } from '../../../i18n/index.ts';

export const SystemStatusTab: React.FC = () => {
  const { t, locale } = useI18n();
  const [systemStatus, setSystemStatus] = useState<SystemStatusResponse | null>(null);
  const [isLoadingSystem, setIsLoadingSystem] = useState<boolean>(false);
  const [autoRefreshSystem, setAutoRefreshSystem] = useState<boolean>(true);

  const fetchSystemStatus = useCallback(async () => {
    setIsLoadingSystem(true);
    try {
      const res = await fetch('/api/system/status');
      if (res.ok) {
        const data = await res.json();
        setSystemStatus(data);
      }
    } catch (err) {
      console.error('Failed to fetch system status:', err);
    } finally {
      setIsLoadingSystem(false);
    }
  }, []);

  useEffect(() => {
    void fetchSystemStatus();
    if (!autoRefreshSystem) return;
    const timer = setInterval(() => {
      void fetchSystemStatus();
    }, 3000);
    return () => clearInterval(timer);
  }, [autoRefreshSystem, fetchSystemStatus]);

  return (
    <div className="space-y-4">
      <div className="p-3.5 rounded-xl bg-bg-sunken border border-border-default flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-1.5 text-text-secondary">
            <Clock className="w-4 h-4 text-purple-400" />
            <span className="text-text-muted">{t('sys.uptime')}</span>
            <span className="font-bold text-text-primary font-mono tabular-nums-ui">
              {systemStatus?.system?.uptimeText || t('sys.loadingValue')}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-text-muted font-mono text-[11px] bg-bg-canvas border border-border-subtle px-2.5 py-1 rounded-lg">
            <span className="text-text-muted">Node:</span>
            <span className="text-text-secondary">{systemStatus?.system?.nodeVersion || '-'}</span>
            <span className="text-border-strong">|</span>
            <span className="text-text-secondary">
              {systemStatus?.system?.platform} ({systemStatus?.system?.arch})
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11px] text-text-muted cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoRefreshSystem}
              onChange={(e) => setAutoRefreshSystem(e.target.checked)}
              className="rounded accent-purple-500"
            />
            <span>{t('sys.autoRefresh3s')}</span>
          </label>
          <button
            type="button"
            onClick={() => void fetchSystemStatus()}
            disabled={isLoadingSystem}
            className="px-2.5 py-1 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-text-secondary hover:text-text-primary text-xs flex items-center gap-1 font-medium transition-colors cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isLoadingSystem ? 'animate-spin text-purple-400' : ''}`}
            />
            <span>{t('sys.refresh')}</span>
          </button>
        </div>
      </div>

      {systemStatus ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {/* CPU Card */}
          <div className="p-4 rounded-xl bg-bg-sunken border border-border-default space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-text-primary text-xs">
                <Cpu className="w-4 h-4 text-accent-text" />
                <span>{t('sys.cpuUsage')}</span>
              </div>
              <span className="text-base font-extrabold text-accent-text font-mono tabular-nums-ui">
                {systemStatus.hardware.cpu.usagePercent}%
              </span>
            </div>

            <div className="w-full h-2 rounded-full bg-bg-raised overflow-hidden">
              <div
                className={`h-full transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] duration-300 ${
                  systemStatus.hardware.cpu.usagePercent >= 85
                    ? 'bg-rose-500'
                    : systemStatus.hardware.cpu.usagePercent >= 60
                    ? 'bg-amber-400'
                    : 'bg-accent-solid'
                }`}
                style={{
                  width: `${Math.min(100, systemStatus.hardware.cpu.usagePercent)}%`,
                }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-text-muted">
              <span className="truncate max-w-[200px]" title={systemStatus.hardware.cpu.model}>
                {systemStatus.hardware.cpu.model}
              </span>
              <span className="font-mono tabular-nums-ui font-medium text-text-secondary shrink-0">
                {t('sys.logicalCores', { count: systemStatus.hardware.cpu.cores })}
              </span>
            </div>
          </div>

          {/* Memory (RAM) Card */}
          <div className="p-4 rounded-xl bg-bg-sunken border border-border-default space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-text-primary text-xs">
                <Activity className="w-4 h-4 text-emerald-400" />
                <span>{t('sys.ramMemory')}</span>
              </div>
              <span className="text-base font-extrabold text-emerald-400 font-mono tabular-nums-ui">
                {systemStatus.hardware.memory.usagePercent}%
              </span>
            </div>

            <div className="w-full h-2 rounded-full bg-bg-raised overflow-hidden">
              <div
                className={`h-full transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] duration-300 ${
                  systemStatus.hardware.memory.usagePercent >= 85
                    ? 'bg-rose-500'
                    : systemStatus.hardware.memory.usagePercent >= 65
                    ? 'bg-amber-400'
                    : 'bg-emerald-500'
                }`}
                style={{
                  width: `${Math.min(100, systemStatus.hardware.memory.usagePercent)}%`,
                }}
              />
            </div>

            <div className="flex items-center justify-between text-[11px] text-text-muted font-mono tabular-nums-ui">
              <span>
                {t('sys.used')}{' '}
                <strong className="text-text-primary">{systemStatus.hardware.memory.usedGB} GB</strong>{' '}
                / {systemStatus.hardware.memory.totalGB} GB
              </span>
              <span className="text-emerald-400">{t('sys.free', { gb: systemStatus.hardware.memory.freeGB })}</span>
            </div>
          </div>

          {/* Storage Drives Card */}
          <div className="p-4 rounded-xl bg-bg-sunken border border-border-default space-y-3 md:col-span-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-text-primary text-xs">
                <HardDrive className="w-4 h-4 text-purple-400" />
                <span>{t('sys.storageHeading')}</span>
              </div>
              <span className="text-[11px] text-text-muted font-mono">{t('sys.storageSub')}</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {systemStatus.hardware.storage.drives.map((d) => (
                <div
                  key={d.drive}
                  className="p-3 rounded-lg bg-bg-surface border border-border-subtle space-y-2"
                >
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-bold text-text-primary font-mono flex items-center gap-1.5 min-w-0">
                      <span className="w-2 h-2 rounded-full bg-purple-400 shrink-0" />
                      <span className="truncate">{d.drive}</span>
                      {d.label && (
                        <span className="text-[10px] font-normal text-text-muted truncate">
                          ({d.label})
                        </span>
                      )}
                    </span>
                    <span className="font-mono tabular-nums-ui font-bold text-text-secondary">
                      {d.usagePercent}%
                    </span>
                  </div>

                  <div className="w-full h-1.5 rounded-full bg-bg-raised overflow-hidden">
                    <div
                      className={`h-full transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] duration-300 ${
                        d.usagePercent >= 90
                          ? 'bg-rose-500'
                          : d.usagePercent >= 75
                          ? 'bg-amber-400'
                          : 'bg-purple-500'
                      }`}
                      style={{ width: `${Math.min(100, d.usagePercent)}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-text-muted font-mono tabular-nums-ui">
                    <span>{t('sys.driveUsed', { gb: d.usedGB })}</span>
                    <span className="text-emerald-400 font-semibold">{t('sys.driveFree', { gb: d.freeGB })}</span>
                    <span>{t('sys.driveTotal', { gb: d.totalGB })}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Processing Queue & Task State */}
          <div className="p-4 rounded-xl bg-bg-sunken border border-border-default space-y-3 md:col-span-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-text-primary text-xs">
                <Database className="w-4 h-4 text-amber-400" />
                <span>{t('sys.queueHeading')}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-3 rounded-lg bg-bg-surface border border-border-subtle space-y-1">
                <div className="text-[11px] text-text-muted">{t('sys.totalMedia')}</div>
                <div className="text-lg font-bold text-text-primary font-mono tabular-nums-ui">
                  {formatNumber(systemStatus.tasks.totalMedia, locale)}{' '}
                  <span className="text-xs font-normal text-text-muted">{t('sys.itemsUnit')}</span>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-bg-surface border border-border-subtle space-y-1">
                <div className="text-[11px] text-text-muted">{t('sys.pendingThumbs')}</div>
                <div className="flex items-center gap-2">
                  <span
                    className={`text-lg font-bold font-mono tabular-nums-ui ${
                      systemStatus.tasks.pendingThumbnails > 0
                        ? 'text-amber-400'
                        : 'text-emerald-400'
                    }`}
                  >
                    {systemStatus.tasks.pendingThumbnails}
                  </span>
                  <span className="text-xs text-text-muted">{t('sys.itemsUnit')}</span>
                  {systemStatus.tasks.pendingThumbnails === 0 && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 font-medium border border-emerald-500/20">
                      {t('sys.allGenerated')}
                    </span>
                  )}
                </div>
              </div>

              <div className="p-3 rounded-lg bg-bg-surface border border-border-subtle space-y-1">
                <div className="text-[11px] text-text-muted">{t('sys.scannerStatus')}</div>
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      systemStatus.tasks.isScannerActive
                        ? 'bg-accent-solid animate-ping'
                        : 'bg-emerald-400'
                    }`}
                  />
                  <span className="text-sm font-bold text-text-primary">
                    {systemStatus.tasks.isScannerActive ? t('sys.scannerActive') : t('sys.scannerIdle')}
                  </span>
                </div>
                {systemStatus.tasks.scanProgress?.currentFile && (
                  <div className="text-[10px] text-text-muted truncate max-w-full font-mono">
                    {systemStatus.tasks.scanProgress.currentFile}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="py-12 flex flex-col items-center justify-center text-text-muted gap-2">
          <RefreshCw className="w-6 h-6 animate-spin text-purple-400" />
          <span className="text-xs">{t('sys.loadingStatus')}</span>
        </div>
      )}
    </div>
  );
};
