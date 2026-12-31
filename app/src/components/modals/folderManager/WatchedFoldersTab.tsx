import React, { useState, useEffect, useMemo } from 'react';
import {
  Upload,
  FolderPlus,
  RefreshCw,
  Trash2,
  Smartphone,
} from 'lucide-react';
import type {
  TagItem,
  WatchedFolderItem,
  UploadDefaultFolders,
  SystemStats,
} from '../../../types.ts';
import { useI18n } from '../../../i18n/index.ts';

interface HierarchyConversionPreview {
  dryRun: boolean;
  scannedFilesCount: number;
  filesWithSubfoldersCount: number;
  createdTagsCount: number;
  taggedFilesCount: number;
  tagLinksCreated: number;
  hierarchyPaths: Array<{
    pathString: string;
    fileCount: number;
    newTagsInPath: string[];
  }>;
}

interface WatchedFoldersTabProps {
  folders: WatchedFolderItem[];
  uploadDefaults?: UploadDefaultFolders | null;
  tags: TagItem[];
  stats: SystemStats | null;
  onAddFolder: (name: string, path: string) => Promise<void>;
  onRemoveFolder: (id: number) => Promise<void>;
  onSaveUploadDefaults?: (next: UploadDefaultFolders) => Promise<void>;
  onTriggerScan: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
}

export const WatchedFoldersTab: React.FC<WatchedFoldersTabProps> = ({
  folders,
  uploadDefaults,
  tags,
  stats,
  onAddFolder,
  onRemoveFolder,
  onSaveUploadDefaults,
  onTriggerScan,
  onRefreshAll,
}) => {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [folderPath, setFolderPath] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const enabledFoldersForUpload = useMemo(
    () => folders.filter((f) => Boolean(f.enabled)),
    [folders]
  );

  const [draftDefaults, setDraftDefaults] = useState<UploadDefaultFolders>({
    defaultFolderId: null,
    imageFolderId: null,
    videoFolderId: null,
    pdfFolderId: null,
  });
  const [isSavingDefaults, setIsSavingDefaults] = useState(false);
  const [defaultsStatusMsg, setDefaultsStatusMsg] = useState('');

  useEffect(() => {
    const fallbackId =
      folders.find((f) => Boolean(f.is_default_inbox))?.id ?? enabledFoldersForUpload[0]?.id ?? null;
    setDraftDefaults({
      defaultFolderId: uploadDefaults?.defaultFolderId ?? fallbackId,
      imageFolderId: uploadDefaults?.imageFolderId ?? null,
      videoFolderId: uploadDefaults?.videoFolderId ?? null,
      pdfFolderId: uploadDefaults?.pdfFolderId ?? null,
    });
    setDefaultsStatusMsg('');
  }, [uploadDefaults, folders, enabledFoldersForUpload]);

  const handleSaveDefaultsClick = async () => {
    if (!onSaveUploadDefaults) return;
    setIsSavingDefaults(true);
    setDefaultsStatusMsg('');
    try {
      await onSaveUploadDefaults(draftDefaults);
      setDefaultsStatusMsg(t('folders.defaultsSaved'));
    } catch (err) {
      setDefaultsStatusMsg(t('folders.saveError', { error: String(err) }));
    } finally {
      setIsSavingDefaults(false);
    }
  };

  const [targetFolderId, setTargetFolderId] = useState<string>('');
  const [rootParentTagId, setRootParentTagId] = useState<string>('');
  const [attachMode, setAttachMode] = useState<'leaf_only' | 'all_levels'>('leaf_only');
  const [includeRootFolderName, setIncludeRootFolderName] = useState<boolean>(false);
  const [isConverting, setIsConverting] = useState<boolean>(false);
  const [conversionResult, setConversionResult] = useState<HierarchyConversionPreview | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !folderPath.trim()) return;
    setErrorMsg('');
    try {
      await onAddFolder(name.trim(), folderPath.trim());
      setName('');
      setFolderPath('');
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleRunHierarchyConversion = async (dryRun: boolean) => {
    setIsConverting(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/folders/auto-tag-hierarchy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folderId: targetFolderId === '' ? null : Number(targetFolderId),
          rootParentTagId: rootParentTagId === '' ? null : Number(rootParentTagId),
          attachMode,
          includeRootFolderName,
          dryRun,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || t('folders.convertFailed'));
      }
      setConversionResult(data);
      if (!dryRun) {
        await onRefreshAll();
      }
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsConverting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* iPad / LAN Access Guide */}
      {stats && stats.localIps.length > 0 && (
        <div className="p-3.5 rounded-xl bg-accent-subtle border border-accent-border flex items-start gap-3">
          <Smartphone className="w-5 h-5 text-accent-text shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <div className="font-bold text-accent-text">
              {t('folders.lanTitle')}
            </div>
            <div className="text-text-secondary flex flex-wrap gap-3 font-mono">
              {stats.localIps.map((ip) => (
                <span key={ip} className="px-2 py-0.5 rounded bg-bg-canvas border border-border-subtle text-accent-text">
                  http://{ip}:{window.location.port || '3000'}
                </span>
              ))}
            </div>
            <div className="text-[11px] text-text-muted">
              {t('folders.lanDesc')}
            </div>
          </div>
        </div>
      )}

      {/* Folder Hierarchy -> Hierarchical Tag Tree Auto-Generator */}
      <div className="p-4 rounded-xl bg-gradient-to-br from-purple-500/10 to-blue-500/10 border border-purple-500/30 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-xs font-bold text-purple-200 flex items-center gap-1.5">
              <span>{t('folders.hierarchyHeading')}</span>
            </div>
            <p className="text-[11px] text-text-muted mt-0.5">
              {t('folders.hierarchyDescPrefix')}{' '}
              <code className="text-purple-300">{t('folders.hierarchyExample')}</code>
              {t('folders.hierarchyDescSuffix')}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
          <div className="space-y-1">
            <label className="text-[11px] text-text-muted">{t('folders.targetFolderLabel')}</label>
            <select
              value={targetFolderId}
              onChange={(e) => setTargetFolderId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-bg-sunken border border-border-input text-text-primary text-xs"
            >
              <option value="">{t('folders.allFolders')}</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} {t('folders.itemCountSuffix', { count: f.file_count })}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-text-muted">{t('folders.rootParentLabel')}</label>
            <select
              value={rootParentTagId}
              onChange={(e) => setRootParentTagId(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg bg-bg-sunken border border-border-input text-text-primary text-xs"
            >
              <option value="">{t('folders.rootParentNone')}</option>
              {tags.map((tagItem) => (
                <option key={tagItem.id} value={tagItem.id}>
                  {t('folders.underTagOption', { name: tagItem.name })}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 text-xs">
          <div className="space-y-1.5">
            <label className="flex items-center gap-2 text-[11px] text-text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={attachMode === 'all_levels'}
                onChange={(e) => setAttachMode(e.target.checked ? 'all_levels' : 'leaf_only')}
                className="rounded border-border-strong accent-purple-500"
              />
              <span>{t('folders.attachAllLevels')}</span>
            </label>

            <label className="flex items-center gap-2 text-[11px] text-text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={includeRootFolderName}
                onChange={(e) => setIncludeRootFolderName(e.target.checked)}
                className="rounded border-border-strong accent-purple-500"
              />
              <span>{t('folders.includeRootName')}</span>
            </label>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={isConverting}
            onClick={() => void handleRunHierarchyConversion(true)}
            className="px-3 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-primary text-xs font-medium border border-border-strong cursor-pointer"
          >
            {t('folders.previewBtn')}
          </button>
          <button
            type="button"
            disabled={isConverting}
            onClick={() => void handleRunHierarchyConversion(false)}
            className="px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow cursor-pointer"
          >
            {isConverting ? t('folders.processing') : t('folders.runConvertBtn')}
          </button>
        </div>

        {conversionResult && (
          <div className="p-3 rounded-xl bg-bg-sunken border border-border-default text-xs space-y-2">
            <div className="flex items-center justify-between font-semibold">
              <span className={conversionResult.dryRun ? 'text-amber-300' : 'text-emerald-400'}>
                {conversionResult.dryRun
                  ? t('folders.previewResult')
                  : t('folders.convertDone')}
              </span>
              <span className="text-[11px] text-text-muted font-mono tabular-nums-ui">
                {t('folders.targetFilesStat', {
                  matched: conversionResult.filesWithSubfoldersCount,
                  total: conversionResult.scannedFilesCount,
                })}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-2 rounded-lg bg-bg-surface border border-border-subtle">
                <div className="text-[10px] text-text-muted">{t('folders.newTagsStat')}</div>
                <div className="text-sm font-bold text-purple-300 font-mono tabular-nums-ui">
                  +{conversionResult.createdTagsCount}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-bg-surface border border-border-subtle">
                <div className="text-[10px] text-text-muted">{t('folders.taggedFilesStat')}</div>
                <div className="text-sm font-bold text-accent-text font-mono tabular-nums-ui">
                  {conversionResult.taggedFilesCount}
                </div>
              </div>
              <div className="p-2 rounded-lg bg-bg-surface border border-border-subtle">
                <div className="text-[10px] text-text-muted">{t('folders.newLinksStat')}</div>
                <div className="text-sm font-bold text-emerald-300 font-mono tabular-nums-ui">
                  +{conversionResult.tagLinksCreated}
                </div>
              </div>
            </div>

            {conversionResult.hierarchyPaths.length > 0 ? (
              <div className="max-h-36 overflow-y-auto overscroll-y-contain space-y-1 pt-1 custom-scrollbar">
                {conversionResult.hierarchyPaths.map((hp) => (
                  <div
                    key={hp.pathString}
                    className="flex items-center justify-between text-[11px] px-2 py-1 rounded bg-bg-surface text-text-secondary"
                  >
                    <span className="font-mono truncate">{hp.pathString}</span>
                    <span className="text-text-muted tabular-nums-ui shrink-0 ml-2">
                      {t('folders.fileCount', { count: hp.fileCount })}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[11px] text-text-muted">
                {t('folders.noSubfoldersNote')}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Upload Default Destination Settings */}
      {enabledFoldersForUpload.length > 0 && onSaveUploadDefaults && (
        <div className="p-4 rounded-xl bg-bg-sunken border border-sky-500/30 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-sky-200 flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5 text-sky-400" />
                <span>{t('folders.uploadDefaultsHeading')}</span>
              </div>
              <p className="text-[11px] text-text-muted mt-0.5">
                {t('folders.uploadDefaultsDesc')}
              </p>
            </div>
            <button
              type="button"
              disabled={isSavingDefaults}
              onClick={() => void handleSaveDefaultsClick()}
              className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold shrink-0 cursor-pointer"
            >
              {isSavingDefaults ? t('folders.saving') : t('folders.saveDefaultsBtn')}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-text-secondary">
                {t('folders.defaultCommonLabel')}
              </label>
              <select
                value={draftDefaults.defaultFolderId ?? ''}
                onChange={(e) =>
                  setDraftDefaults((prev) => ({
                    ...prev,
                    defaultFolderId: e.target.value ? Number(e.target.value) : null,
                  }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-bg-canvas border border-border-input text-text-primary text-xs"
              >
                {enabledFoldersForUpload.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.path})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-text-secondary">
                {t('folders.defaultPdfLabel')}
              </label>
              <select
                value={draftDefaults.pdfFolderId ?? ''}
                onChange={(e) =>
                  setDraftDefaults((prev) => ({
                    ...prev,
                    pdfFolderId: e.target.value ? Number(e.target.value) : null,
                  }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-bg-canvas border border-border-input text-text-primary text-xs"
              >
                <option value="">{t('folders.followCommonOption')}</option>
                {enabledFoldersForUpload.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.path})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-text-secondary">
                {t('folders.defaultImageLabel')}
              </label>
              <select
                value={draftDefaults.imageFolderId ?? ''}
                onChange={(e) =>
                  setDraftDefaults((prev) => ({
                    ...prev,
                    imageFolderId: e.target.value ? Number(e.target.value) : null,
                  }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-bg-canvas border border-border-input text-text-primary text-xs"
              >
                <option value="">{t('folders.followCommonOption')}</option>
                {enabledFoldersForUpload.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.path})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-semibold text-text-secondary">
                {t('folders.defaultVideoLabel')}
              </label>
              <select
                value={draftDefaults.videoFolderId ?? ''}
                onChange={(e) =>
                  setDraftDefaults((prev) => ({
                    ...prev,
                    videoFolderId: e.target.value ? Number(e.target.value) : null,
                  }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-bg-canvas border border-border-input text-text-primary text-xs"
              >
                <option value="">{t('folders.followCommonOption')}</option>
                {enabledFoldersForUpload.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name} ({f.path})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {defaultsStatusMsg && (
            <div className="text-[11px] text-emerald-300 font-medium">{defaultsStatusMsg}</div>
          )}
        </div>
      )}

      {/* Current Watched Folders */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-text-secondary">
            {t('folders.registeredHeading')}
          </span>
          <button
            type="button"
            onClick={() => void onTriggerScan()}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer tabular-nums-ui"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${stats?.scanState.isScanning ? 'animate-spin' : ''}`}
            />
            {stats?.scanState.isScanning
              ? t('folders.scanningProgress', {
                  done: stats.scanState.processedFiles,
                  total: stats.scanState.totalFiles,
                })
              : t('folders.rescanNow')}
          </button>
        </div>

        <div className="space-y-1.5">
          {folders.map((f) => (
            <div
              key={f.id}
              className="flex items-center justify-between p-2.5 rounded-xl bg-bg-sunken border border-border-default text-xs"
            >
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-text-primary flex items-center gap-2 flex-wrap">
                  <span>{f.name}</span>
                  <span className="px-2 py-0.5 rounded-full bg-bg-raised text-[10px] text-emerald-400 font-mono tabular-nums-ui">
                    {t('folders.fileCount', { count: f.file_count })}
                  </span>
                  {(uploadDefaults?.defaultFolderId === f.id ||
                    (!uploadDefaults && f.is_default_inbox === 1)) && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30 text-[10px] font-semibold">
                      {t('folders.badgeCommonDefault')}
                    </span>
                  )}
                  {uploadDefaults?.imageFolderId === f.id && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold">
                      {t('folders.badgeImageDefault')}
                    </span>
                  )}
                  {uploadDefaults?.videoFolderId === f.id && (
                    <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[10px] font-semibold">
                      {t('folders.badgeVideoDefault')}
                    </span>
                  )}
                  {uploadDefaults?.pdfFolderId === f.id && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-semibold">
                      {t('folders.badgePdfDefault')}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-text-muted font-mono truncate mt-0.5">
                  {t('folders.pathMapping', { rel: f.path, abs: f.absPath })}
                </div>
              </div>
              {f.is_default_inbox === 0 && (
                <button
                  type="button"
                  onClick={() => void onRemoveFolder(f.id)}
                  aria-label={t('folders.removeWatchTitle')}
                  className="p-1.5 text-text-muted hover:text-rose-400 rounded-lg hover:bg-rose-500/10 transition-colors cursor-pointer"
                  title={t('folders.removeWatchTitle')}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Add External or Relative Folder */}
      <form
        onSubmit={handleAdd}
        className="p-3.5 rounded-xl bg-bg-sunken border border-border-default space-y-3"
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-text-primary flex items-center gap-1.5">
            <FolderPlus className="w-4 h-4 text-emerald-400" />
            {t('folders.addHeading')}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('folders.displayNamePlaceholder')}
            className="px-3 py-1.5 text-xs rounded-lg bg-bg-surface border border-border-input text-text-primary placeholder:text-text-muted"
          />
          <input
            type="text"
            value={folderPath}
            onChange={(e) => setFolderPath(e.target.value)}
            placeholder={t('folders.pathPlaceholder')}
            className="px-3 py-1.5 text-xs rounded-lg bg-bg-surface border border-border-input text-text-primary placeholder:text-text-muted font-mono"
          />
        </div>

        {errorMsg && <div className="text-xs text-rose-400">{errorMsg}</div>}

        <div className="flex justify-end">
          <button
            type="submit"
            className="px-4 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-semibold cursor-pointer"
          >
            {t('folders.addAndScanBtn')}
          </button>
        </div>
      </form>
    </div>
  );
};
