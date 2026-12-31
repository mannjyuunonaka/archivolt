import { t } from '../i18n/index.ts';

export interface BatchDownloadPrepareResult {
  mode: 'single' | 'zip';
  fileId?: number;
  ticket?: string;
  filename: string;
  fileCount: number;
  missingCount: number;
  totalBytes: number;
  downloadUrl: string;
}

export function formatDownloadBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx++;
  }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[unitIdx]}`;
}

/**
 * Triggers a native browser streaming download without buffering file bytes in JS memory.
 * Works cleanly on PC browsers and iPad Safari without leaving the current page.
 */
export function triggerBrowserDownload(url: string, filename?: string): void {
  if (!url || typeof document === 'undefined' || !document.body) return;
  const link = document.createElement('a');
  link.href = url;
  if (filename) {
    link.download = filename;
  }
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  globalThis.setTimeout(() => {
    if (link.parentNode) {
      link.parentNode.removeChild(link);
    }
  }, 1000);
}

/**
 * Directly downloads a single original media file (image / video / PDF).
 */
export function downloadSingleMedia(file: { id: number; filename?: string }): void {
  const url = `/api/media/${file.id}/download`;
  triggerBrowserDownload(url, file.filename);
}

/**
 * Prepares and starts downloading 1 or more selected files.
 * - 1 file: direct original file download
 * - 2+ files: server prepares a streaming ZIP/ZIP64 ticket and starts native download
 */
export async function prepareAndDownloadBatchMedia(
  fileIds: number[],
  archiveName?: string
): Promise<BatchDownloadPrepareResult> {
  const normalizedIds = Array.from(
    new Set(fileIds.filter((id) => Number.isInteger(id) && id > 0))
  );
  if (normalizedIds.length === 0) {
    throw new Error(t('download.noFilesSelected'));
  }

  const trimmedArchiveName = archiveName?.trim();
  const res = await fetch('/api/media/batch-download/prepare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileIds: normalizedIds,
      ...(trimmedArchiveName ? { archiveName: trimmedArchiveName } : {}),
    }),
  });

  if (!res.ok) {
    let message = t('download.prepareFailed', { status: res.status });
    try {
      const errData = (await res.json()) as { error?: string };
      if (errData?.error) message = errData.error;
    } catch {
      // ignore json parse error
    }
    throw new Error(message);
  }

  const data = (await res.json()) as BatchDownloadPrepareResult;
  if (!data || typeof data.downloadUrl !== 'string' || !data.downloadUrl.trim()) {
    throw new Error(t('download.prepareFailed', { status: res.status }));
  }
  triggerBrowserDownload(data.downloadUrl, data.filename);
  return data;
}
