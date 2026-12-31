import React, { useState, useEffect, useMemo, useRef, useId } from 'react';
import {
  X,
  Upload,
  HardDrive,
  AlertTriangle,
  GitBranch,
  ChevronRight,
  ArrowUpDown,
} from 'lucide-react';
import type {
  TagItem,
  WatchedFolderItem,
  UploadDefaultFolders,
  BookMetaSuggestions,
  MediaFileItem,
} from '../../types.ts';
import { HierarchicalTagPicker } from '../HierarchicalTagPicker.tsx';
import { useTagTreeExpandedState } from '../../hooks/useTagTreeExpandedState.ts';
import type { UseUploadQueueReturn } from '../../hooks/useUploadQueue.ts';
import { UploadQueueListView } from '../UploadProgressPanel.tsx';
import { useI18n } from '../../i18n/index.ts';
import {
  sortUploadFiles,
  readStoredUploadOrderPrefs,
  writeStoredUploadOrderPrefs,
  type UploadSortMode,
  type UploadTimestampDirection,
} from '../../utils/uploadOrder.ts';

export interface UploadModalProps {
  isOpen: boolean;
  tags: TagItem[];
  folders?: WatchedFolderItem[];
  uploadDefaults?: UploadDefaultFolders | null;
  bookMetaSuggestions?: BookMetaSuggestions;
  initialFiles?: File[];
  initialTagIds?: number[];
  ambiguityReasons?: string[];
  uploadQueue: UseUploadQueueReturn;
  onClose: () => void;
  onUploaded?: (
    uploadedCount?: number,
    appliedTagIds?: number[],
    newFiles?: MediaFileItem[]
  ) => Promise<void>;
}

export const UploadModal: React.FC<UploadModalProps> = ({
  isOpen,
  tags,
  folders = [],
  uploadDefaults,
  bookMetaSuggestions,
  initialFiles,
  initialTagIds,
  ambiguityReasons = [],
  uploadQueue,
  onClose,
}) => {
  const { t, intlLocale } = useI18n();
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<Set<number>>(new Set());
  const [targetFolderId, setTargetFolderId] = useState<number | 'auto'>('auto');
  const [uploadAuthor, setUploadAuthor] = useState('');
  const [uploadSourceWork, setUploadSourceWork] = useState('');
  const [uploadSeriesName, setUploadSeriesName] = useState('');
  const [uploadVolumeStart, setUploadVolumeStart] = useState('');
  const [uploadSortMode, setUploadSortMode] = useState<UploadSortMode>(
    () => readStoredUploadOrderPrefs().sortMode
  );
  const [stabilizeTimestamps, setStabilizeTimestamps] = useState<boolean>(
    () => readStoredUploadOrderPrefs().stabilizeTimestamps
  );
  const [timestampDirection, setTimestampDirection] = useState<UploadTimestampDirection>(
    () => readStoredUploadOrderPrefs().timestampDirection
  );
  const [errorMsg, setErrorMsg] = useState('');

  const persistOrderPrefs = (patch: {
    sortMode?: UploadSortMode;
    stabilizeTimestamps?: boolean;
    timestampDirection?: UploadTimestampDirection;
  }) => {
    const next = {
      sortMode: patch.sortMode ?? uploadSortMode,
      stabilizeTimestamps: patch.stabilizeTimestamps ?? stabilizeTimestamps,
      timestampDirection: patch.timestampDirection ?? timestampDirection,
    };
    setUploadSortMode(next.sortMode);
    setStabilizeTimestamps(next.stabilizeTimestamps);
    setTimestampDirection(next.timestampDirection);
    writeStoredUploadOrderPrefs(next);
  };
  const [isDragOverDropzone, setIsDragOverDropzone] = useState(false);
  const [viewTab, setViewTab] = useState<'form' | 'progress'>('form');

  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { expandedIds, toggleExpand, expandAll, collapseAll } = useTagTreeExpandedState();

  const enabledFolders = useMemo(() => folders.filter((f) => Boolean(f.enabled)), [folders]);
  const folderMap = useMemo(() => new Map(enabledFolders.map((f) => [f.id, f])), [enabledFolders]);
  const resolvedDefaultFolder = useMemo(
    () =>
      (uploadDefaults?.defaultFolderId
        ? folderMap.get(uploadDefaults.defaultFolderId)
        : undefined) ??
      enabledFolders.find((f) => Boolean(f.is_default_inbox)) ??
      enabledFolders[0],
    [uploadDefaults, folderMap, enabledFolders]
  );
  const resolvedPdfFolder = useMemo(
    () =>
      (uploadDefaults?.pdfFolderId ? folderMap.get(uploadDefaults.pdfFolderId) : undefined) ??
      resolvedDefaultFolder,
    [uploadDefaults, folderMap, resolvedDefaultFolder]
  );

  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);
  const allParentTagIds = useMemo(() => {
    const parentIds = new Set<number>();
    for (const t of tags) {
      if (t.parent_id !== null) parentIds.add(t.parent_id);
    }
    return Array.from(parentIds);
  }, [tags]);

  useEffect(() => {
    if (isOpen) {
      const filesList = initialFiles && initialFiles.length > 0 ? initialFiles : [];
      setSelectedFiles(filesList);
      setSelectedTagIds(new Set(initialTagIds || []));
      setErrorMsg('');
      setTargetFolderId('auto');
      setUploadAuthor('');
      setUploadSourceWork('');
      setUploadSeriesName('');
      setUploadVolumeStart('');
      const storedOrder = readStoredUploadOrderPrefs();
      setUploadSortMode(storedOrder.sortMode);
      setStabilizeTimestamps(storedOrder.stabilizeTimestamps);
      setTimestampDirection(storedOrder.timestampDirection);
      if (filesList.length > 0) {
        setViewTab('form');
      } else if (uploadQueue.items.length > 0) {
        setViewTab('progress');
      } else {
        setViewTab('form');
      }
    }
  }, [isOpen, initialFiles, initialTagIds]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  // Fallback light-dismiss for browsers without native <dialog closedby="any">
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !isOpen || 'closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return (
        e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
      );
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [isOpen]);

  const getTagAncestors = (tagId: number): TagItem[] => {
    const chain: TagItem[] = [];
    let curr: TagItem | undefined = tagMap.get(tagId);
    const visited = new Set<number>();
    while (curr && !visited.has(curr.id)) {
      visited.add(curr.id);
      chain.unshift(curr);
      curr = curr.parent_id !== null ? tagMap.get(curr.parent_id) : undefined;
    }
    return chain;
  };

  const unselectedAncestorIds = useMemo(() => {
    const ancestors = new Set<number>();
    for (const tid of selectedTagIds) {
      const chain = getTagAncestors(tid);
      for (const item of chain) {
        if (item.id !== tid && !selectedTagIds.has(item.id)) {
          ancestors.add(item.id);
        }
      }
    }
    return Array.from(ancestors);
  }, [selectedTagIds, tagMap]);

  const orderedSelectedFiles = useMemo(
    () => sortUploadFiles(selectedFiles, uploadSortMode, intlLocale),
    [selectedFiles, uploadSortMode, intlLocale]
  );

  if (!isOpen) return null;

  const toggleTag = (id: number) => {
    setSelectedTagIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAddAllAncestors = () => {
    setSelectedTagIds((prev) => {
      const next = new Set(prev);
      for (const aid of unselectedAncestorIds) {
        next.add(aid);
      }
      return next;
    });
  };

  const handleDialogClose = () => {
    if (dialogRef.current) {
      dialogRef.current.returnValue = '';
    }
    onClose();
  };

  const handleUpload = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedFiles.length === 0) return;
    setErrorMsg('');

    const appliedIds = Array.from(selectedTagIds);
    const parsedVol =
      uploadVolumeStart.trim() !== '' && Number.isFinite(Number(uploadVolumeStart.trim()))
        ? Number(uploadVolumeStart.trim())
        : null;

    uploadQueue.enqueueFiles(orderedSelectedFiles, {
      tagIds: appliedIds,
      targetFolderId,
      author: uploadAuthor.trim() || undefined,
      sourceWork: uploadSourceWork.trim() || undefined,
      seriesName: uploadSeriesName.trim() || undefined,
      volumeStart: parsedVol,
      sortMode: 'original',
      stabilizeTimestamps,
      timestampDirection,
    });

    setSelectedFiles([]);
    setViewTab('progress');
  };

  const hasPdf = selectedFiles.some((f) => f.name.toLowerCase().endsWith('.pdf'));
  const hasQueueItems = uploadQueue.items.length > 0;
  const activeViewTab: 'form' | 'progress' = hasQueueItems ? viewTab : 'form';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleDialogClose}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="archivolt-dialog w-[calc(100vw-1.5rem)] max-w-5xl rounded-2xl shadow-2xl"
    >
      <form
        onSubmit={handleUpload}
        className="flex flex-col max-h-[88dvh] rounded-2xl bg-bg-surface border border-border-default overflow-hidden text-text-primary"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-border-subtle bg-bg-sunken flex items-center justify-between gap-2 shrink-0 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <Upload className="w-4 h-4 text-accent-text shrink-0" />
            <h1 id={titleId} className="text-sm sm:text-base font-bold text-text-primary truncate">
              {activeViewTab === 'progress'
                ? t('upload.titleProgress')
                : initialFiles && initialFiles.length > 0
                ? t('upload.titleDropped')
                : t('upload.titleAdd')}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {hasQueueItems && (
              <div
                role="tablist"
                aria-label={t('upload.titleAdd')}
                className="inline-flex items-center p-0.5 rounded-lg bg-bg-canvas border border-border-default text-[11px]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeViewTab === 'form'}
                  onClick={() => setViewTab('form')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                    activeViewTab === 'form'
                      ? 'bg-accent-solid text-white'
                      : 'text-text-muted hover:text-text-primary'
                  }`}
                >
                  {t('upload.tabAdd')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeViewTab === 'progress'}
                  onClick={() => setViewTab('progress')}
                  className={`px-2.5 py-1 rounded-md font-semibold flex items-center gap-1 transition-colors cursor-pointer tabular-nums-ui ${
                    activeViewTab === 'progress'
                      ? 'bg-accent-solid text-white'
                      : 'text-text-muted hover:text-text-primary'
                  }`}
                >
                  <span>
                    {t('upload.tabProgress', {
                      done: uploadQueue.summary.doneCount,
                      total: uploadQueue.summary.totalCount,
                    })}
                  </span>
                  {uploadQueue.summary.isUploading && (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  )}
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label={t('tagPreview.close')}
              title={
                uploadQueue.summary.isUploading
                  ? t('upload.closeBgTitle')
                  : t('tagPreview.close')
              }
              className="text-text-muted hover:text-text-primary p-1.5 rounded-lg hover:bg-bg-raised transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {activeViewTab === 'progress' ? (
          <div className="flex-1 min-h-0 p-4 sm:p-5 flex flex-col overflow-hidden">
            <UploadQueueListView queue={uploadQueue} />
          </div>
        ) : (
          <div className="flex-1 min-h-0 p-4 sm:p-5 grid grid-cols-1 md:grid-cols-12 gap-4 overflow-y-auto md:overflow-hidden">
            {/* Left Column */}
            <div className="md:col-span-5 flex flex-col gap-3 min-h-0 md:overflow-y-auto md:pr-1 custom-scrollbar">
              {ambiguityReasons.length > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>{t('upload.checkTagsHeading')}</span>
                  </div>
                  <ul className="text-[11px] text-amber-100/90 space-y-0.5 list-disc list-inside">
                    {ambiguityReasons.map((reason, idx) => (
                      <li key={idx}>{reason}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* File Dropzone */}
              <label
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDragOverDropzone(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDragOverDropzone(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDragOverDropzone(false);
                  if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                    const dropped = Array.from(e.dataTransfer.files);
                    setSelectedFiles((prev) => [...prev, ...dropped]);
                  }
                }}
                className={`block border-2 border-dashed rounded-xl p-3.5 cursor-pointer transition-colors ${
                  isDragOverDropzone
                    ? 'border-accent-solid-hover bg-accent-subtle'
                    : selectedFiles.length > 0
                    ? 'border-emerald-500/40 bg-emerald-500/10 hover:border-emerald-400/70'
                    : 'border-border-input hover:border-accent-solid bg-bg-sunken text-center'
                }`}
              >
                <input
                  type="file"
                  multiple
                  accept="image/*,video/*,application/pdf,.heic,.heif,.mkv,.mov,.pdf"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      const picked = Array.from(e.target.files);
                      setSelectedFiles((prev) => (prev.length > 0 ? [...prev, ...picked] : picked));
                      e.target.value = '';
                    }
                  }}
                  className="hidden"
                />
                {selectedFiles.length === 0 ? (
                  <div className="py-2">
                    <Upload className="w-6 h-6 text-accent-text mx-auto mb-1.5" />
                    <div className="text-xs font-medium text-text-primary">
                      {t('upload.dropPrompt')}
                    </div>
                    <div className="text-[11px] text-text-muted mt-0.5">
                      {t('upload.dropHint')}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-emerald-300 tabular-nums-ui">
                        {t('upload.selectedFilesCount', { count: selectedFiles.length })}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          setSelectedFiles([]);
                        }}
                        className="text-[11px] text-text-muted hover:text-rose-300 underline shrink-0 cursor-pointer"
                      >
                        {t('upload.clear')}
                      </button>
                    </div>
                    <div className="max-h-24 overflow-y-auto overscroll-y-contain flex flex-wrap gap-1">
                      {orderedSelectedFiles.slice(0, 12).map((f, i) => (
                        <span
                          key={`${f.name}-${i}`}
                          className="px-2 py-0.5 rounded bg-bg-canvas border border-border-subtle text-[10px] text-text-secondary font-mono truncate max-w-[190px] inline-flex items-center gap-1"
                        >
                          <span className="text-text-muted tabular-nums-ui">#{i + 1}</span>
                          <span className="truncate">{f.name}</span>
                        </span>
                      ))}
                      {orderedSelectedFiles.length > 12 && (
                        <span className="px-2 py-0.5 rounded bg-bg-canvas border border-border-subtle text-[10px] text-text-muted tabular-nums-ui">
                          {t('upload.moreFiles', { count: orderedSelectedFiles.length - 12 })}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </label>

              {/* Upload Order & Timestamp Stabilization (Always visible for one-click selection) */}
              <div className="p-2.5 rounded-xl bg-bg-sunken border border-border-default space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-text-primary shrink-0">
                    <ArrowUpDown className="w-3.5 h-3.5 text-accent-text shrink-0" />
                    <span>{t('upload.orderHeading')}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => persistOrderPrefs({ sortMode: 'original' })}
                    aria-pressed={uploadSortMode === 'original'}
                    className={`px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors cursor-pointer shrink-0 ${
                      uploadSortMode === 'original'
                        ? 'bg-accent-subtle border-accent-border text-accent-text font-semibold'
                        : 'bg-bg-canvas border-border-default text-text-muted hover:text-text-primary'
                    }`}
                  >
                    {t('upload.orderOriginal')}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['date-asc', t('upload.orderDateAsc')],
                      ['name-asc', t('upload.orderNameAsc')],
                      ['date-desc', t('upload.orderDateDesc')],
                      ['name-desc', t('upload.orderNameDesc')],
                    ] as ReadonlyArray<[UploadSortMode, string]>
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => persistOrderPrefs({ sortMode: mode })}
                      aria-pressed={uploadSortMode === mode}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer truncate ${
                        uploadSortMode === mode
                          ? 'bg-accent-subtle border-accent-border text-accent-text font-semibold'
                          : 'bg-bg-canvas border-border-default text-text-muted hover:text-text-primary'
                      }`}
                      title={label}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <label className="flex items-start gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={stabilizeTimestamps}
                    onChange={(e) => persistOrderPrefs({ stabilizeTimestamps: e.target.checked })}
                    className="mt-0.5 accent-blue-500 shrink-0 cursor-pointer"
                  />
                  <span className="text-[11px] text-text-secondary leading-snug">
                    {t('upload.stabilizeTsLabel')}
                  </span>
                </label>

                {stabilizeTimestamps && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => persistOrderPrefs({ timestampDirection: 'asc' })}
                      aria-pressed={timestampDirection === 'asc'}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                        timestampDirection === 'asc'
                          ? 'bg-accent-subtle border-accent-border text-accent-text font-semibold'
                          : 'bg-bg-canvas border-border-default text-text-muted hover:text-text-primary'
                      }`}
                    >
                      {t('upload.tsDirAsc')}
                    </button>
                    <button
                      type="button"
                      onClick={() => persistOrderPrefs({ timestampDirection: 'desc' })}
                      aria-pressed={timestampDirection === 'desc'}
                      className={`px-2 py-1.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                        timestampDirection === 'desc'
                          ? 'bg-accent-subtle border-accent-border text-accent-text font-semibold'
                          : 'bg-bg-canvas border-border-default text-text-muted hover:text-text-primary'
                      }`}
                    >
                      {t('upload.tsDirDesc')}
                    </button>
                  </div>
                )}
              </div>

              {/* Destination Folder */}
              {enabledFolders.length > 0 && (
                <div className="p-2.5 rounded-xl bg-bg-sunken border border-border-default space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-text-primary shrink-0">
                      <HardDrive className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span>{t('upload.destinationLabel')}</span>
                    </div>
                    <select
                      value={targetFolderId}
                      onChange={(e) => {
                        const val = e.target.value;
                        setTargetFolderId(val === 'auto' ? 'auto' : Number(val));
                      }}
                      className="bg-bg-canvas border border-border-input rounded-lg px-2 py-1 text-xs text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid min-w-0 flex-1"
                    >
                      <option value="auto">
                        {t('upload.autoDestOption', { name: resolvedDefaultFolder?.name ?? 'inbox' })}
                      </option>
                      {enabledFolders.map((folder) => (
                        <option key={folder.id} value={folder.id}>
                          {folder.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  {targetFolderId === 'auto' &&
                    resolvedPdfFolder &&
                    resolvedPdfFolder.id !== resolvedDefaultFolder?.id && (
                      <div className="text-[11px] text-text-muted">
                        {t('upload.pdfRouteHintPre')}
                        <code className="text-rose-300">{resolvedPdfFolder.name}</code>
                        {t('upload.pdfRouteHintPost')}
                      </div>
                    )}
                </div>
              )}

              {/* PDF Bookshelf Metadata */}
              {hasPdf && (
                <div className="p-2.5 rounded-xl bg-bg-sunken border border-rose-500/30 space-y-2">
                  <div className="text-xs font-semibold text-rose-200 flex items-center justify-between gap-2">
                    <span>{t('upload.pdfMetaHeading')}</span>
                    {selectedFiles.length > 1 && (
                      <span className="text-[10px] text-text-muted font-normal">{t('upload.pdfMetaSeqHint')}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      list="upload-meta-authors"
                      value={uploadAuthor}
                      onChange={(e) => setUploadAuthor(e.target.value)}
                      placeholder={t('upload.author')}
                      className="px-2 py-1.5 rounded-lg bg-bg-canvas border border-border-input text-xs text-text-primary placeholder:text-text-muted"
                    />
                    <input
                      type="text"
                      list="upload-meta-sources"
                      value={uploadSourceWork}
                      onChange={(e) => setUploadSourceWork(e.target.value)}
                      placeholder={t('upload.sourceWork')}
                      className="px-2 py-1.5 rounded-lg bg-bg-canvas border border-border-input text-xs text-text-primary placeholder:text-text-muted"
                    />
                    <input
                      type="text"
                      list="upload-meta-series"
                      value={uploadSeriesName}
                      onChange={(e) => setUploadSeriesName(e.target.value)}
                      placeholder={t('upload.series')}
                      className="px-2 py-1.5 rounded-lg bg-bg-canvas border border-border-input text-xs text-text-primary placeholder:text-text-muted"
                    />
                    <input
                      type="number"
                      step="any"
                      value={uploadVolumeStart}
                      onChange={(e) => setUploadVolumeStart(e.target.value)}
                      placeholder={t('upload.volumePlaceholder')}
                      className="px-2 py-1.5 rounded-lg bg-bg-canvas border border-border-input text-xs text-text-primary placeholder:text-text-muted font-mono tabular-nums-ui"
                    />
                  </div>
                  {bookMetaSuggestions && (
                    <>
                      <datalist id="upload-meta-authors">
                        {bookMetaSuggestions.authors.map((s) => (
                          <option key={s.name} value={s.name} />
                        ))}
                      </datalist>
                      <datalist id="upload-meta-sources">
                        {bookMetaSuggestions.sourceWorks.map((s) => (
                          <option key={s.name} value={s.name} />
                        ))}
                      </datalist>
                      <datalist id="upload-meta-series">
                        {bookMetaSuggestions.seriesNames.map((s) => (
                          <option key={s.name} value={s.name} />
                        ))}
                      </datalist>
                    </>
                  )}
                </div>
              )}

              {/* Selected Tags Summary */}
              <div className="p-2.5 rounded-xl bg-bg-sunken border border-border-default space-y-2 flex-1 min-h-0 flex flex-col">
                <div className="flex items-center justify-between gap-2 shrink-0">
                  <span className="text-xs font-semibold text-text-primary flex items-center gap-1.5 tabular-nums-ui">
                    <GitBranch className="w-3.5 h-3.5 text-accent-text" />
                    <span>{t('upload.tagsToAssign', { count: selectedTagIds.size })}</span>
                  </span>
                  <div className="flex items-center gap-2">
                    {unselectedAncestorIds.length > 0 && (
                      <button
                        type="button"
                        onClick={handleAddAllAncestors}
                        title={t('upload.addParentsTitle')}
                        className="text-[11px] px-1.5 py-0.5 rounded bg-accent-subtle hover:bg-accent-solid hover:text-white border border-accent-border text-accent-text font-medium transition-colors cursor-pointer"
                      >
                        {t('upload.addParentsBtn')}
                      </button>
                    )}
                    {selectedTagIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedTagIds(new Set())}
                        className="text-[11px] text-text-muted hover:text-text-primary underline cursor-pointer"
                      >
                        {t('upload.clear')}
                      </button>
                    )}
                  </div>
                </div>

                {selectedTagIds.size === 0 ? (
                  <div className="text-xs text-text-muted py-1">
                    {t('upload.noTagsSelected')}
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5 overflow-y-auto overscroll-y-contain pr-0.5">
                    {Array.from(selectedTagIds).map((tid) => {
                      const tag = tagMap.get(tid);
                      if (!tag) return null;
                      const ancestors = getTagAncestors(tid);
                      return (
                        <div
                          key={tid}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold text-white shadow-xs border border-white/15"
                          style={{ backgroundColor: tag.color }}
                        >
                          <span className="flex items-center gap-0.5">
                            {ancestors.map((anc, idx) => (
                              <React.Fragment key={anc.id}>
                                {idx > 0 && <ChevronRight className="w-3 h-3 opacity-75" />}
                                <span
                                  className={
                                    idx < ancestors.length - 1
                                      ? 'opacity-85 font-normal'
                                      : 'font-bold'
                                  }
                                >
                                  {anc.name}
                                </span>
                              </React.Fragment>
                            ))}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleTag(tid)}
                            className="ml-0.5 hover:bg-black/20 rounded p-0.5 cursor-pointer"
                            title={t('upload.removeTagTitle')}
                            aria-label={t('upload.removeTagAria', { name: tag.name })}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Unified Hierarchical Tag Tree Picker */}
            <div className="md:col-span-7 flex flex-col min-h-[300px] md:min-h-0">
              <HierarchicalTagPicker
                tags={tags}
                assignedTagIds={selectedTagIds}
                onToggleTag={toggleTag}
                title={t('upload.pickerTitle')}
                className="h-full min-h-0 w-full shadow-none border-border-default"
                listClassName="flex-1 min-h-0"
                autoFocusSearch={false}
                disableEscapeHandler={true}
                expandedIds={expandedIds}
                onToggleExpand={toggleExpand}
                onExpandAll={() => expandAll(allParentTagIds)}
                onCollapseAll={collapseAll}
              />
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="px-5 py-3 border-t border-border-subtle bg-bg-sunken flex items-center justify-between gap-3 shrink-0 flex-wrap">
          <div className="text-xs text-rose-400 truncate">{errorMsg}</div>
          <div className="flex items-center gap-2 shrink-0 ml-auto">
            {activeViewTab === 'progress' ? (
              <>
                <button
                  type="button"
                  onClick={() => setViewTab('form')}
                  className="px-4 py-2 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-text-primary text-xs font-medium transition-colors cursor-pointer"
                >
                  {t('upload.addMoreFiles')}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-bold flex items-center gap-1.5 shadow-lg transition-colors cursor-pointer"
                >
                  {uploadQueue.summary.isUploading ? t('upload.closeAndContinueBg') : t('tagPreview.close')}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-text-secondary hover:text-text-primary text-xs font-medium transition-colors cursor-pointer"
                >
                  {uploadQueue.summary.isUploading ? t('upload.closeShortBg') : t('tagMgr.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={selectedFiles.length === 0}
                  className="px-5 py-2 rounded-lg bg-accent-solid hover:bg-accent-solid-hover disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg transition-colors cursor-pointer tabular-nums-ui"
                >
                  <Upload className="w-4 h-4" />
                  {t('upload.submitBtn', { count: selectedFiles.length })}
                </button>
              </>
            )}
          </div>
        </div>
      </form>
    </dialog>
  );
};
