import React, { useState, useEffect, useCallback } from 'react';
import {
  RefreshCw,
  HardDrive,
  Database,
  Trash2,
  Link2,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { formatDownloadBytes } from '../../../utils/downloadHelper.ts';
import { formatNumber, useI18n } from '../../../i18n/index.ts';

interface MissingFileItem {
  id: number;
  folder_id: number | null;
  folder_name: string | null;
  relative_path: string;
  absolute_path: string;
  filename: string;
  media_type: 'image' | 'video';
  file_size: number;
  file_hash: string;
  rating: number;
  notes: string;
  is_deleted: number;
  tags: Array<{ id: number; name: string; color: string }>;
}

interface StorageHealthReport {
  checkedAt: string;
  storage: {
    sqlite: {
      dbBytes: number;
      walBytes: number;
      shmBytes: number;
      totalBytes: number;
    };
    thumbnails: {
      thumbnailsCount: number;
      thumbnailsBytes: number;
      previewsCount: number;
      previewsBytes: number;
      totalCount: number;
      totalBytes: number;
    };
    media: {
      imageCount: number;
      imageBytes: number;
      videoCount: number;
      videoBytes: number;
      trashCount: number;
      trashBytes: number;
      totalCount: number;
      totalBytes: number;
    };
  };
  missingFiles: {
    count: number;
    totalBytes: number;
    items: MissingFileItem[];
  };
  orphanThumbnails: {
    count: number;
    totalBytes: number;
    thumbnailsCount?: number;
    thumbnailsBytes?: number;
    previewsCount?: number;
    previewsBytes?: number;
    sampleFiles: string[];
  };
  dbIntegrity?: {
    orphanFileTagsMissingFile: number;
    orphanFileTagsMissingTag: number;
    orphanFileTagsTotal: number;
    orphanIgnoredDuplicates: number;
    staleTagThumbnailRefs: number;
    orphanFileFolderRefs: number;
  };
}

interface MaintenanceHealthTabProps {
  onRefreshAll: () => Promise<void>;
}

export const MaintenanceHealthTab: React.FC<MaintenanceHealthTabProps> = ({ onRefreshAll }) => {
  const { t, locale } = useI18n();
  const [healthReport, setHealthReport] = useState<StorageHealthReport | null>(null);
  const [isCheckingHealth, setIsCheckingHealth] = useState<boolean>(false);
  const [isRelinking, setIsRelinking] = useState<boolean>(false);
  const [isCleaningMissing, setIsCleaningMissing] = useState<boolean>(false);
  const [isPurgingOrphans, setIsPurgingOrphans] = useState<boolean>(false);
  const [isCleaningDb, setIsCleaningDb] = useState<boolean>(false);
  const [selectedMissingIds, setSelectedMissingIds] = useState<Set<number>>(new Set());
  const [maintenanceBanner, setMaintenanceBanner] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
    details?: string[];
  } | null>(null);

  const fetchHealthReport = useCallback(async () => {
    setIsCheckingHealth(true);
    try {
      const res = await fetch('/api/maintenance/health');
      const data = await res.json();
      if (res.ok && data.report) {
        setHealthReport(data.report);
        setSelectedMissingIds(
          new Set((data.report.missingFiles?.items || []).map((i: MissingFileItem) => i.id))
        );
      }
    } catch (err) {
      setMaintenanceBanner({ type: 'error', text: t('maint.diagError', { error: String(err) }) });
    } finally {
      setIsCheckingHealth(false);
    }
  }, [t]);

  useEffect(() => {
    void fetchHealthReport();
  }, [fetchHealthReport]);

  const handleRelinkMissing = async () => {
    setIsRelinking(true);
    setMaintenanceBanner(null);
    try {
      const res = await fetch('/api/maintenance/relink', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('maint.relinkFailed'));
      if (data.report) {
        setHealthReport(data.report);
        setSelectedMissingIds(
          new Set((data.report.missingFiles?.items || []).map((i: MissingFileItem) => i.id))
        );
      }
      const details = (data.relinkedItems || []).map(
        (item: { filename: string; oldPath: string; newPath: string; folderName: string }) =>
          `[${item.folderName}] ${item.oldPath} → ${item.newPath}`
      );
      if (data.relinkedCount > 0) {
        setMaintenanceBanner({
          type: 'success',
          text: t('maint.relinkSuccess', { count: data.relinkedCount }),
          details,
        });
        await onRefreshAll();
      } else {
        setMaintenanceBanner({
          type: 'info',
          text: t('maint.relinkNone', { count: data.remainingMissingCount }),
        });
      }
    } catch (err) {
      setMaintenanceBanner({ type: 'error', text: t('maint.errorPrefix', { error: String(err) }) });
    } finally {
      setIsRelinking(false);
    }
  };

  const handleCleanupMissing = async (onlySelected: boolean) => {
    const targetIds = onlySelected
      ? Array.from(selectedMissingIds)
      : (healthReport?.missingFiles.items || []).map((i) => i.id);
    if (targetIds.length === 0) return;

    setIsCleaningMissing(true);
    setMaintenanceBanner(null);
    try {
      const res = await fetch('/api/maintenance/cleanup-missing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIds: targetIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('maint.cleanupFailed'));
      if (data.report) {
        setHealthReport(data.report);
        setSelectedMissingIds(
          new Set((data.report.missingFiles?.items || []).map((i: MissingFileItem) => i.id))
        );
      }
      setMaintenanceBanner({
        type: 'success',
        text: t('maint.cleanupDone', { count: data.deletedCount }),
      });
      await onRefreshAll();
    } catch (err) {
      setMaintenanceBanner({ type: 'error', text: t('maint.errorPrefix', { error: String(err) }) });
    } finally {
      setIsCleaningMissing(false);
    }
  };

  const handlePurgeOrphans = async () => {
    setIsPurgingOrphans(true);
    setMaintenanceBanner(null);
    try {
      const res = await fetch('/api/maintenance/purge-orphans', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('maint.purgeFailed'));
      if (data.report) {
        setHealthReport(data.report);
      }
      setMaintenanceBanner({
        type: 'success',
        text: t('maint.purgeDone', {
          count: data.deletedCount,
          bytes: formatDownloadBytes(data.freedBytes),
        }),
      });
    } catch (err) {
      setMaintenanceBanner({ type: 'error', text: t('maint.errorPrefix', { error: String(err) }) });
    } finally {
      setIsPurgingOrphans(false);
    }
  };

  const handleRunDbCleanup = async () => {
    setIsCleaningDb(true);
    setMaintenanceBanner(null);
    try {
      const res = await fetch('/api/maintenance/db-cleanup', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || t('maint.dbCleanupFailed'));
      await fetchHealthReport();
      setMaintenanceBanner({
        type: 'success',
        text: t('maint.dbCleanupDone'),
      });
    } catch (err) {
      setMaintenanceBanner({ type: 'error', text: t('maint.errorPrefix', { error: String(err) }) });
    } finally {
      setIsCleaningDb(false);
    }
  };

  const toggleSelectMissingId = (id: number) => {
    setSelectedMissingIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="text-xs text-text-secondary">
          {t('maint.intro')}
        </div>
        <button
          type="button"
          disabled={isCheckingHealth}
          onClick={() => void fetchHealthReport()}
          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isCheckingHealth ? 'animate-spin' : ''}`} />
          <span>{isCheckingHealth ? t('maint.checking') : t('maint.recheckBtn')}</span>
        </button>
      </div>

      {maintenanceBanner && (
        <div
          className={`p-3 rounded-xl border text-xs space-y-1.5 ${
            maintenanceBanner.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              : maintenanceBanner.type === 'error'
              ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
              : 'bg-blue-500/15 border-blue-500/40 text-blue-200'
          }`}
        >
          <div className="font-bold">{maintenanceBanner.text}</div>
          {maintenanceBanner.details && maintenanceBanner.details.length > 0 && (
            <div className="max-h-28 overflow-y-auto overscroll-y-contain space-y-0.5 font-mono text-[11px] bg-black/30 p-2 rounded-lg">
              {maintenanceBanner.details.map((line, i) => (
                <div key={i} className="truncate">
                  {line}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {healthReport && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* SQLite DB Card */}
          <div className="p-3.5 rounded-xl bg-bg-sunken border border-border-default space-y-1.5">
            <div className="flex items-center justify-between text-xs text-text-muted">
              <span className="font-semibold flex items-center gap-1.5 text-amber-300">
                <Database className="w-3.5 h-3.5" />
                {t('maint.sqliteDb')}
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-mono">
                WAL Mode
              </span>
            </div>
            <div className="text-lg font-bold text-text-primary font-mono tabular-nums-ui">
              {formatDownloadBytes(healthReport.storage.sqlite.totalBytes)}
            </div>
            <div className="text-[11px] text-text-muted font-mono tabular-nums-ui space-y-0.5">
              <div>{t('maint.dbBody', { bytes: formatDownloadBytes(healthReport.storage.sqlite.dbBytes) })}</div>
              <div>.sqlite-wal: {formatDownloadBytes(healthReport.storage.sqlite.walBytes)}</div>
              {healthReport.dbIntegrity && (
                <div>
                  {t('maint.orphanFileTags', {
                    count: formatNumber(healthReport.dbIntegrity.orphanFileTagsTotal, locale),
                  })}
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={isCleaningDb}
              onClick={() => void handleRunDbCleanup()}
              className="mt-1.5 w-full py-1 px-2 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-300 text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors disabled:opacity-50 cursor-pointer"
              title={t('maint.dbCleanTitle')}
            >
              <RefreshCw className={`w-3 h-3 ${isCleaningDb ? 'animate-spin' : ''}`} />
              <span>{isCleaningDb ? t('maint.dbCleaning') : t('maint.dbCleanBtn')}</span>
            </button>
          </div>

          {/* WebP Thumbnail Cache Card */}
          <div className="p-3.5 rounded-xl bg-bg-sunken border border-border-default space-y-1.5">
            <div className="flex items-center justify-between text-xs text-text-muted">
              <span className="font-semibold flex items-center gap-1.5 text-accent-text">
                <Sparkles className="w-3.5 h-3.5" />
                {t('maint.webpCache')}
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-accent-subtle text-accent-text font-mono tabular-nums-ui">
                {t('maint.sheetCount', { count: formatNumber(healthReport.storage.thumbnails.totalCount, locale) })}
              </span>
            </div>
            <div className="text-lg font-bold text-text-primary font-mono tabular-nums-ui">
              {formatDownloadBytes(healthReport.storage.thumbnails.totalBytes)}
            </div>
            <div className="text-[11px] text-text-muted font-mono tabular-nums-ui space-y-0.5">
              <div>
                {t('maint.thumbsLine', {
                  count: formatNumber(healthReport.storage.thumbnails.thumbnailsCount, locale),
                  bytes: formatDownloadBytes(healthReport.storage.thumbnails.thumbnailsBytes),
                })}
              </div>
              <div>
                {t('maint.previewsLine', {
                  count: formatNumber(healthReport.storage.thumbnails.previewsCount, locale),
                  bytes: formatDownloadBytes(healthReport.storage.thumbnails.previewsBytes),
                })}
              </div>
            </div>
          </div>

          {/* Managed Media Total Card */}
          <div className="p-3.5 rounded-xl bg-bg-sunken border border-border-default space-y-1.5">
            <div className="flex items-center justify-between text-xs text-text-muted">
              <span className="font-semibold flex items-center gap-1.5 text-emerald-300">
                <HardDrive className="w-3.5 h-3.5" />
                {t('maint.managedMedia')}
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono tabular-nums-ui">
                {t('folders.fileCount', { count: formatNumber(healthReport.storage.media.totalCount, locale) })}
              </span>
            </div>
            <div className="text-lg font-bold text-text-primary font-mono tabular-nums-ui">
              {formatDownloadBytes(healthReport.storage.media.totalBytes)}
            </div>
            <div className="text-[11px] text-text-muted font-mono tabular-nums-ui space-y-0.5">
              <div>
                {t('maint.imagesLine', {
                  count: formatNumber(healthReport.storage.media.imageCount, locale),
                  bytes: formatDownloadBytes(healthReport.storage.media.imageBytes),
                })}
              </div>
              <div>
                {t('maint.videosLine', {
                  count: formatNumber(healthReport.storage.media.videoCount, locale),
                  bytes: formatDownloadBytes(healthReport.storage.media.videoBytes),
                })}
              </div>
              <div>
                {t('maint.trashLine', {
                  count: formatNumber(healthReport.storage.media.trashCount, locale),
                  bytes: formatDownloadBytes(healthReport.storage.media.trashBytes),
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Missing Files */}
      {healthReport && (
        <div className="p-4 rounded-xl bg-bg-sunken border border-border-default space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-text-primary flex items-center gap-2">
                <Link2 className="w-4 h-4 text-amber-400" />
                <span>{t('maint.missingHeading')}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums-ui ${
                    healthReport.missingFiles.count === 0
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-amber-500/20 text-amber-300'
                  }`}
                >
                  {t('folders.fileCount', { count: healthReport.missingFiles.count })}
                </span>
              </div>
              <p className="text-[11px] text-text-muted mt-0.5">
                {t('maint.missingDesc')}
              </p>
            </div>

            {healthReport.missingFiles.count > 0 && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isRelinking || isCleaningMissing}
                  onClick={() => void handleRelinkMissing()}
                  className="px-3.5 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRelinking ? 'animate-spin' : ''}`} />
                  <span>{isRelinking ? t('maint.relinking') : t('maint.relinkBtn')}</span>
                </button>
                <button
                  type="button"
                  disabled={isCleaningMissing || isRelinking || selectedMissingIds.size === 0}
                  onClick={() => void handleCleanupMissing(true)}
                  className="px-3 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1 cursor-pointer tabular-nums-ui"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('maint.deleteSelectedMissing', { count: selectedMissingIds.size })}</span>
                </button>
              </div>
            )}
          </div>

          {healthReport.missingFiles.count === 0 ? (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-2 text-xs text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>
                {t('maint.missingZero', {
                  count: formatNumber(healthReport.storage.media.totalCount, locale),
                })}
              </span>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] text-text-muted px-1">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={
                      selectedMissingIds.size === healthReport.missingFiles.items.length &&
                      healthReport.missingFiles.items.length > 0
                    }
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedMissingIds(
                          new Set(healthReport.missingFiles.items.map((i) => i.id))
                        );
                      } else {
                        setSelectedMissingIds(new Set());
                      }
                    }}
                    className="rounded border-border-strong accent-blue-500"
                  />
                  <span>{t('maint.toggleAll')}</span>
                </label>
                <button
                  type="button"
                  disabled={isCleaningMissing}
                  onClick={() => void handleCleanupMissing(false)}
                  className="text-rose-400 hover:underline font-medium cursor-pointer tabular-nums-ui"
                >
                  {t('maint.deleteAllMissing', { count: healthReport.missingFiles.count })}
                </button>
              </div>

              <div className="max-h-52 overflow-y-auto overscroll-y-contain space-y-1.5 pr-1 custom-scrollbar">
                {healthReport.missingFiles.items.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-lg bg-bg-surface border border-border-default flex items-start gap-2.5 text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={selectedMissingIds.has(item.id)}
                      onChange={() => toggleSelectMissingId(item.id)}
                      className="mt-1 rounded border-border-strong accent-blue-500"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-text-primary truncate">{item.filename}</span>
                        <span className="text-[10px] font-mono tabular-nums-ui text-text-muted shrink-0">
                          {formatDownloadBytes(item.file_size)} • hash:{item.file_hash.slice(0, 10)}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-rose-300/90 truncate">
                        {t('maint.missingPathPrefix', { path: item.absolute_path })}
                      </div>
                      {(item.tags.length > 0 || item.rating > 0 || item.notes) && (
                        <div className="flex flex-wrap items-center gap-1 pt-0.5">
                          {item.rating > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px]">
                              {'★'.repeat(item.rating)}
                            </span>
                          )}
                          {item.tags.map((tagItem) => (
                            <span
                              key={tagItem.id}
                              className="px-1.5 py-0.5 rounded text-[10px] text-white"
                              style={{ backgroundColor: tagItem.color }}
                            >
                              #{tagItem.name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Orphan Thumbnails */}
      {healthReport && (
        <div className="p-4 rounded-xl bg-bg-sunken border border-border-default space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-text-primary flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-purple-400" />
                <span>{t('maint.orphanHeading')}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums-ui ${
                    healthReport.orphanThumbnails.count === 0
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-purple-500/20 text-purple-300'
                  }`}
                >
                  {t('folders.fileCount', { count: healthReport.orphanThumbnails.count })} (
                  {formatDownloadBytes(healthReport.orphanThumbnails.totalBytes)})
                </span>
              </div>
              <p className="text-[11px] text-text-muted mt-0.5">
                <code className="text-text-secondary">data/thumbnails/</code>{' '}
                {t('maint.orphanDescPrefix')}
                <code className="text-text-secondary">.webp</code>
                {t('maint.orphanDescSuffix')}
              </p>
            </div>

            {healthReport.orphanThumbnails.count > 0 && (
              <button
                type="button"
                disabled={isPurgingOrphans}
                onClick={() => void handlePurgeOrphans()}
                className="px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 shadow cursor-pointer tabular-nums-ui"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>
                  {isPurgingOrphans
                    ? t('maint.purging')
                    : t('maint.purgeBtn', {
                        bytes: formatDownloadBytes(healthReport.orphanThumbnails.totalBytes),
                      })}
                </span>
              </button>
            )}
          </div>

          {healthReport.orphanThumbnails.count === 0 ? (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-2 text-xs text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{t('maint.orphanZero')}</span>
            </div>
          ) : (
            <div className="text-[11px] text-text-muted font-mono tabular-nums-ui bg-bg-surface p-2.5 rounded-lg border border-border-default space-y-1">
              {typeof healthReport.orphanThumbnails.thumbnailsCount === 'number' && (
                <div className="text-text-secondary">
                  {t('maint.orphanBreakdown', {
                    thumbsCount: formatNumber(healthReport.orphanThumbnails.thumbnailsCount, locale),
                    thumbsBytes: formatDownloadBytes(healthReport.orphanThumbnails.thumbnailsBytes || 0),
                    previewsCount: formatNumber(healthReport.orphanThumbnails.previewsCount || 0, locale),
                    previewsBytes: formatDownloadBytes(healthReport.orphanThumbnails.previewsBytes || 0),
                  })}
                </div>
              )}
              <div>
                {t('maint.samplePrefix', {
                  list: healthReport.orphanThumbnails.sampleFiles.slice(0, 6).join(', '),
                })}
                {healthReport.orphanThumbnails.count > 6 &&
                  t('maint.sampleMore', { count: healthReport.orphanThumbnails.count - 6 })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
