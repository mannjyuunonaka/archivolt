import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MediaFileItem } from '../types.ts';
import { getIntlLocale, t } from '../i18n/index.ts';
import {
  prepareUploadBatch,
  readStoredUploadOrderPrefs,
  type UploadSortMode,
  type UploadTimestampDirection,
} from '../utils/uploadOrder.ts';

export type UploadQueueItemStatus =
  | 'queued'
  | 'uploading'
  | 'processing'
  | 'done'
  | 'error'
  | 'canceled';

export interface UploadJobOptions {
  tagIds: number[];
  targetFolderId?: number | 'auto';
  author?: string;
  sourceWork?: string;
  seriesName?: string;
  volumeStart?: number | null;
  sortMode?: UploadSortMode;
  stabilizeTimestamps?: boolean;
  timestampDirection?: UploadTimestampDirection;
}

export interface UploadQueueItem {
  id: string;
  file: File;
  filename: string;
  size: number;
  loaded: number;
  progress: number; // 0..100
  status: UploadQueueItemStatus;
  errorMessage?: string;
  options: UploadJobOptions;
  volumeNumber: number | null;
  effectiveLastModifiedMs?: number | null;
  preferClientLastModified?: boolean;
  uploadedMedia?: MediaFileItem;
  startedAt?: number;
  completedAt?: number;
}

export interface UploadQueueSummary {
  totalCount: number;
  doneCount: number;
  activeCount: number;
  queuedCount: number;
  failedCount: number;
  canceledCount: number;
  totalBytes: number;
  loadedBytes: number;
  overallPercent: number;
  isUploading: boolean;
  currentItem: UploadQueueItem | null;
  speedBytesPerSec: number;
  etaSeconds: number | null;
}

export interface UploadBatchSettledInfo {
  doneCount: number;
  failedCount: number;
  canceledCount: number;
  uploadedItems: MediaFileItem[];
  lastTagIds: number[];
}

export interface UseUploadQueueParams {
  onItemUploaded?: (item: UploadQueueItem, createdFiles: MediaFileItem[]) => void;
  onBatchSettled?: (info: UploadBatchSettledInfo) => void;
}

export interface UseUploadQueueReturn {
  items: UploadQueueItem[];
  summary: UploadQueueSummary;
  enqueueFiles: (files: File[], options: UploadJobOptions) => void;
  cancelItem: (id: string) => void;
  cancelAll: () => void;
  retryItem: (id: string) => void;
  retryFailed: () => void;
  clearFinished: () => void;
  clearAll: () => void;
}

let uploadItemSeq = 1;

function makeUploadItemId(): string {
  uploadItemSeq += 1;
  return `up-${Date.now()}-${uploadItemSeq}`;
}

export function parseXhrErrorMessage(
  xhr: Pick<XMLHttpRequest, 'status' | 'responseText'>
): string {
  try {
    if (xhr.responseText) {
      const parsed = JSON.parse(xhr.responseText) as { error?: unknown };
      if (typeof parsed?.error === 'string' && parsed.error.trim().length > 0) {
        return parsed.error;
      }
    }
  } catch {
    // ignore JSON parse failure
  }
  if (xhr.status === 401) return t('hook.uploadAuthExpired');
  if (xhr.status === 413) return t('hook.uploadSizeExceeded');
  if (xhr.status > 0) return t('hook.uploadHttpFailed', { status: xhr.status });
  return t('hook.uploadNetworkLost');
}

export function computeUploadProgress(
  loaded: number,
  total: number,
  itemSize: number,
  lengthComputable: boolean
): { loaded: number; progress: number } {
  const safeSize = Number.isFinite(itemSize) && itemSize > 0 ? itemSize : 0;
  const safeRawLoaded = Number.isFinite(loaded) && loaded > 0 ? loaded : 0;
  const denom =
    lengthComputable && Number.isFinite(total) && total > 0 ? total : Math.max(1, safeSize);
  const clampedLoaded = Math.min(safeSize, safeRawLoaded);
  const progress = Math.min(99, Math.max(0, Math.round((safeRawLoaded / denom) * 100)));
  return { loaded: clampedLoaded, progress };
}

export function assignUploadVolumeNumbers(
  files: readonly { name: string }[],
  volumeStart?: number | null
): Array<number | null> {
  const volumeBase =
    volumeStart !== undefined && volumeStart !== null && Number.isFinite(volumeStart)
      ? volumeStart
      : null;

  let pdfIndex = 0;
  return files.map((file) => {
    if (volumeBase === null) return null;
    const isPdf = file.name.toLowerCase().endsWith('.pdf');
    if (isPdf) {
      const vol = volumeBase + pdfIndex;
      pdfIndex += 1;
      return vol;
    }
    return volumeBase;
  });
}

export function buildRetryQueueItems(
  items: readonly UploadQueueItem[],
  targetId?: string
): { nextItems: UploadQueueItem[]; retriedIds: string[] } {
  const retriedIds: string[] = [];
  const nextItems = items.map((item) => {
    if (targetId !== undefined && item.id !== targetId) return item;
    if (item.status !== 'error' && item.status !== 'canceled') return item;
    retriedIds.push(item.id);
    return {
      ...item,
      status: 'queued' as const,
      loaded: 0,
      progress: 0,
      errorMessage: undefined,
      completedAt: undefined,
    };
  });
  return { nextItems, retriedIds };
}

export function filterActiveUploadItems(
  items: readonly UploadQueueItem[]
): UploadQueueItem[] {
  return items.filter(
    (item) =>
      item.status === 'queued' || item.status === 'uploading' || item.status === 'processing'
  );
}

export function computeUploadQueueSummary(
  items: readonly UploadQueueItem[],
  speedBytesPerSec: number
): UploadQueueSummary {
  let doneCount = 0;
  let activeCount = 0;
  let queuedCount = 0;
  let failedCount = 0;
  let canceledCount = 0;
  let totalBytes = 0;
  let loadedBytes = 0;
  let pendingBytes = 0;
  let currentItem: UploadQueueItem | null = null;

  for (const item of items) {
    const safeSize = Number.isFinite(item.size) && item.size > 0 ? item.size : 0;
    const safeLoaded = Number.isFinite(item.loaded)
      ? Math.min(safeSize, Math.max(0, item.loaded))
      : 0;

    if (item.status === 'done') {
      doneCount += 1;
      totalBytes += safeSize;
      loadedBytes += safeSize;
    } else if (item.status === 'uploading' || item.status === 'processing') {
      activeCount += 1;
      totalBytes += safeSize;
      const itemLoaded = item.status === 'processing' ? safeSize : safeLoaded;
      loadedBytes += itemLoaded;
      if (item.status === 'uploading') {
        pendingBytes += Math.max(0, safeSize - itemLoaded);
      }
      if (!currentItem) currentItem = item;
    } else if (item.status === 'queued') {
      queuedCount += 1;
      totalBytes += safeSize;
      pendingBytes += safeSize;
    } else if (item.status === 'error') {
      failedCount += 1;
      totalBytes += safeSize;
    } else if (item.status === 'canceled') {
      canceledCount += 1;
    }
  }

  const activeTotal = items.length - canceledCount;
  const overallPercent =
    totalBytes > 0
      ? Math.max(0, Math.min(100, Math.round((loadedBytes / totalBytes) * 100)))
      : activeTotal > 0
      ? Math.max(0, Math.min(100, Math.round((doneCount / activeTotal) * 100)))
      : 0;

  const isUploading = activeCount > 0 || queuedCount > 0;
  const safeSpeed =
    Number.isFinite(speedBytesPerSec) && speedBytesPerSec > 0 ? speedBytesPerSec : 0;
  const etaSeconds =
    isUploading && safeSpeed > 1024 && pendingBytes > 0
      ? Math.max(1, Math.round(pendingBytes / safeSpeed))
      : null;

  return {
    totalCount: items.length,
    doneCount,
    activeCount,
    queuedCount,
    failedCount,
    canceledCount,
    totalBytes,
    loadedBytes,
    overallPercent,
    isUploading,
    currentItem,
    speedBytesPerSec: safeSpeed,
    etaSeconds,
  };
}

export function useUploadQueue({
  onItemUploaded,
  onBatchSettled,
}: UseUploadQueueParams): UseUploadQueueReturn {
  const [items, setItems] = useState<UploadQueueItem[]>([]);
  const [speedBytesPerSec, setSpeedBytesPerSec] = useState<number>(0);

  const itemsRef = useRef<UploadQueueItem[]>(items);
  itemsRef.current = items;

  const onItemUploadedRef = useRef(onItemUploaded);
  onItemUploadedRef.current = onItemUploaded;

  const onBatchSettledRef = useRef(onBatchSettled);
  onBatchSettledRef.current = onBatchSettled;

  const isWorkerRunningRef = useRef<boolean>(false);
  const activeXhrRef = useRef<{ id: string; xhr: XMLHttpRequest } | null>(null);
  const canceledIdsRef = useRef<Set<string>>(new Set());

  // Track batch results accumulated since the worker started a run
  const runStatsRef = useRef<{
    doneCount: number;
    failedCount: number;
    canceledCount: number;
    uploadedItems: MediaFileItem[];
    lastTagIds: number[];
  }>({
    doneCount: 0,
    failedCount: 0,
    canceledCount: 0,
    uploadedItems: [],
    lastTagIds: [],
  });

  const patchItem = useCallback(
    (id: string, updater: (prev: UploadQueueItem) => UploadQueueItem) => {
      setItems((prev) => {
        const next = prev.map((item) => (item.id === id ? updater(item) : item));
        itemsRef.current = next;
        return next;
      });
    },
    []
  );

  const uploadSingleItem = useCallback(
    (item: UploadQueueItem): Promise<{ status: 'done' | 'error' | 'canceled'; created: MediaFileItem[] }> => {
      return new Promise((resolve) => {
        const formData = new FormData();
        formData.append('files', item.file);
        const effectiveMs =
          item.effectiveLastModifiedMs ??
          (Number.isFinite(item.file.lastModified) && item.file.lastModified > 0
            ? Math.floor(item.file.lastModified)
            : null);
        if (effectiveMs !== null) {
          formData.append('lastModified', String(Math.floor(effectiveMs)));
        }
        if (item.preferClientLastModified) {
          formData.append('preferClientLastModified', '1');
        }
        formData.append('tags', item.options.tagIds.join(','));
        formData.append('tagIds', JSON.stringify(item.options.tagIds));
        if (item.options.targetFolderId && item.options.targetFolderId !== 'auto') {
          formData.append('targetFolderId', String(item.options.targetFolderId));
        }
        if (item.options.author?.trim()) {
          formData.append('author', item.options.author.trim());
        }
        if (item.options.sourceWork?.trim()) {
          formData.append('source_work', item.options.sourceWork.trim());
        }
        if (item.options.seriesName?.trim()) {
          formData.append('series_name', item.options.seriesName.trim());
        }
        if (item.volumeNumber !== null && Number.isFinite(item.volumeNumber)) {
          formData.append('volume_start', String(item.volumeNumber));
        }

        const xhr = new XMLHttpRequest();
        activeXhrRef.current = { id: item.id, xhr };

        let lastProgressUiAt = 0;
        let lastSpeedAt = performance.now();
        let lastSpeedLoaded = 0;
        let smoothedSpeed = 0;

        patchItem(item.id, (prev) => ({
          ...prev,
          status: 'uploading',
          loaded: 0,
          progress: 0,
          errorMessage: undefined,
          startedAt: Date.now(),
        }));

        xhr.upload.onprogress = (ev) => {
          const now = performance.now();
          const { loaded, progress: pct } = computeUploadProgress(
            ev.loaded,
            ev.total,
            item.size,
            ev.lengthComputable
          );

          const dtSec = (now - lastSpeedAt) / 1000;
          if (dtSec >= 0.35) {
            const deltaBytes = Math.max(0, ev.loaded - lastSpeedLoaded);
            const instant = deltaBytes / dtSec;
            smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.65 + instant * 0.35 : instant;
            lastSpeedAt = now;
            lastSpeedLoaded = ev.loaded;
            setSpeedBytesPerSec(smoothedSpeed);
          }

          if (now - lastProgressUiAt >= 110 || pct >= 99) {
            lastProgressUiAt = now;
            patchItem(item.id, (prev) => {
              if (prev.status !== 'uploading') return prev;
              return {
                ...prev,
                loaded,
                progress: pct,
              };
            });
          }
        };

        xhr.upload.onload = () => {
          patchItem(item.id, (prev) => {
            if (prev.status !== 'uploading') return prev;
            return {
              ...prev,
              loaded: prev.size,
              progress: 100,
              status: 'processing',
            };
          });
        };

        xhr.onload = () => {
          if (activeXhrRef.current?.id === item.id) {
            activeXhrRef.current = null;
          }
          if (xhr.status >= 200 && xhr.status < 300) {
            let created: MediaFileItem[] = [];
            try {
              const data = JSON.parse(xhr.responseText || '{}') as {
                files?: MediaFileItem[];
                file?: MediaFileItem;
              };
              if (Array.isArray(data.files) && data.files.length > 0) {
                created = data.files;
              } else if (data.file) {
                created = [data.file];
              }
            } catch {
              created = [];
            }

            const completedItem: UploadQueueItem = {
              ...item,
              loaded: item.size,
              progress: 100,
              status: 'done',
              uploadedMedia: created[0],
              completedAt: Date.now(),
            };
            patchItem(item.id, () => completedItem);
            onItemUploadedRef.current?.(completedItem, created);
            resolve({ status: 'done', created });
          } else {
            const errMsg = parseXhrErrorMessage(xhr);
            patchItem(item.id, (prev) => ({
              ...prev,
              status: 'error',
              errorMessage: errMsg,
              completedAt: Date.now(),
            }));
            resolve({ status: 'error', created: [] });
          }
        };

        xhr.onerror = () => {
          if (activeXhrRef.current?.id === item.id) {
            activeXhrRef.current = null;
          }
          patchItem(item.id, (prev) => ({
            ...prev,
            status: 'error',
            errorMessage: t('hook.uploadNetworkError'),
            completedAt: Date.now(),
          }));
          resolve({ status: 'error', created: [] });
        };

        xhr.onabort = () => {
          if (activeXhrRef.current?.id === item.id) {
            activeXhrRef.current = null;
          }
          patchItem(item.id, (prev) => ({
            ...prev,
            status: 'canceled',
            errorMessage: t('hook.uploadCanceledMsg'),
            completedAt: Date.now(),
          }));
          resolve({ status: 'canceled', created: [] });
        };

        xhr.open('POST', '/api/upload', true);
        xhr.withCredentials = true;
        xhr.send(formData);
      });
    },
    [patchItem]
  );

  const processQueue = useCallback(async () => {
    if (isWorkerRunningRef.current) return;
    isWorkerRunningRef.current = true;
    runStatsRef.current = {
      doneCount: 0,
      failedCount: 0,
      canceledCount: 0,
      uploadedItems: [],
      lastTagIds: [],
    };

    try {
      while (true) {
        const nextItem = itemsRef.current.find((it) => it.status === 'queued');
        if (!nextItem) break;

        if (canceledIdsRef.current.has(nextItem.id)) {
          canceledIdsRef.current.delete(nextItem.id);
          patchItem(nextItem.id, (prev) => ({
            ...prev,
            status: 'canceled',
            errorMessage: t('hook.uploadCanceledMsg'),
            completedAt: Date.now(),
          }));
          runStatsRef.current.canceledCount += 1;
          continue;
        }

        const result = await uploadSingleItem(nextItem);
        if (result.status === 'done') {
          runStatsRef.current.doneCount += 1;
          if (result.created.length > 0) {
            runStatsRef.current.uploadedItems.push(...result.created);
          }
          runStatsRef.current.lastTagIds = nextItem.options.tagIds;
        } else if (result.status === 'error') {
          runStatsRef.current.failedCount += 1;
        } else {
          runStatsRef.current.canceledCount += 1;
        }
      }
    } finally {
      isWorkerRunningRef.current = false;
      setSpeedBytesPerSec(0);
      const stats = runStatsRef.current;
      if (stats.doneCount > 0 || stats.failedCount > 0 || stats.canceledCount > 0) {
        onBatchSettledRef.current?.({ ...stats });
      }
    }
  }, [patchItem, uploadSingleItem]);

  const enqueueFiles = useCallback(
    (files: File[], options: UploadJobOptions) => {
      if (!files || files.length === 0) return;

      const storedOrderPrefs = readStoredUploadOrderPrefs();
      const prepared = prepareUploadBatch(files, {
        sortMode: options.sortMode ?? storedOrderPrefs.sortMode,
        stabilizeTimestamps:
          options.stabilizeTimestamps ?? storedOrderPrefs.stabilizeTimestamps,
        timestampDirection:
          options.timestampDirection ?? storedOrderPrefs.timestampDirection,
        locale: getIntlLocale(),
      });

      const volumeNumbers = assignUploadVolumeNumbers(
        prepared.map((p) => p.file),
        options.volumeStart
      );
      const newItems: UploadQueueItem[] = prepared.map(
        ({ file, effectiveLastModifiedMs, preferClientLastModified }, index) => ({
          id: makeUploadItemId(),
          file,
          filename: file.name || 'upload',
          size: Math.max(0, file.size || 0),
          loaded: 0,
          progress: 0,
          status: 'queued',
          options: {
            ...options,
            tagIds: [...options.tagIds],
          },
          volumeNumber: volumeNumbers[index],
          effectiveLastModifiedMs,
          preferClientLastModified,
        })
      );

      setItems((prev) => {
        const next = [...prev, ...newItems];
        itemsRef.current = next;
        return next;
      });

      void Promise.resolve().then(() => processQueue());
    },
    [processQueue]
  );

  const cancelItem = useCallback(
    (id: string) => {
      if (activeXhrRef.current?.id === id) {
        activeXhrRef.current.xhr.abort();
        return;
      }
      canceledIdsRef.current.add(id);
      patchItem(id, (prev) => {
        if (prev.status !== 'queued') return prev;
        return {
          ...prev,
          status: 'canceled',
          errorMessage: t('hook.uploadCanceledMsg'),
          completedAt: Date.now(),
        };
      });
    },
    [patchItem]
  );

  const cancelAll = useCallback(() => {
    setItems((prev) => {
      const next = prev.map((item) => {
        if (item.status === 'queued') {
          canceledIdsRef.current.add(item.id);
          return {
            ...item,
            status: 'canceled' as const,
            errorMessage: t('hook.uploadCanceledMsg'),
            completedAt: Date.now(),
          };
        }
        return item;
      });
      itemsRef.current = next;
      return next;
    });
    if (activeXhrRef.current) {
      activeXhrRef.current.xhr.abort();
    }
  }, []);

  const retryItem = useCallback(
    (id: string) => {
      let retried = false;
      setItems((prev) => {
        const { nextItems, retriedIds } = buildRetryQueueItems(prev, id);
        if (retriedIds.length === 0) return prev;
        retried = true;
        canceledIdsRef.current.delete(id);
        itemsRef.current = nextItems;
        return nextItems;
      });
      if (retried) {
        void Promise.resolve().then(() => processQueue());
      }
    },
    [processQueue]
  );

  const retryFailed = useCallback(() => {
    let hasRetryTarget = false;
    setItems((prev) => {
      const { nextItems, retriedIds } = buildRetryQueueItems(prev);
      if (retriedIds.length === 0) return prev;
      for (const id of retriedIds) {
        canceledIdsRef.current.delete(id);
      }
      hasRetryTarget = true;
      itemsRef.current = nextItems;
      return nextItems;
    });
    if (hasRetryTarget) {
      void Promise.resolve().then(() => processQueue());
    }
  }, [processQueue]);

  const clearFinished = useCallback(() => {
    setItems((prev) => {
      const next = filterActiveUploadItems(prev);
      itemsRef.current = next;
      return next;
    });
  }, []);

  const clearAll = useCallback(() => {
    if (activeXhrRef.current) {
      activeXhrRef.current.xhr.abort();
    }
    canceledIdsRef.current.clear();
    itemsRef.current = [];
    setItems([]);
  }, []);

  const summary = useMemo<UploadQueueSummary>(
    () => computeUploadQueueSummary(items, speedBytesPerSec),
    [items, speedBytesPerSec]
  );

  // Warn user before accidentally closing or reloading tab while upload is active
  useEffect(() => {
    if (!summary.isUploading) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [summary.isUploading]);

  return {
    items,
    summary,
    enqueueFiles,
    cancelItem,
    cancelAll,
    retryItem,
    retryFailed,
    clearFinished,
    clearAll,
  };
}
