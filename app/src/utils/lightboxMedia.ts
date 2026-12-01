import { getStackCache, setStackCache } from './stackCache.ts';

const VIDEO_MUTED_STORAGE_KEY = 'archivolt_video_muted';

export function readSavedMuteState(): boolean {
  try {
    return window.localStorage.getItem(VIDEO_MUTED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveMuteState(muted: boolean): void {
  try {
    window.localStorage.setItem(VIDEO_MUTED_STORAGE_KEY, muted ? '1' : '0');
  } catch {
    // プライベートブラウズ等で localStorage が利用不可の場合はメモリ状態のみ維持
  }
}

/**
 * 切り替え時・クローズ時に <video> のデコーダおよび VRAM リソースを確実に解放する
 */
export function releaseVideoElement(video: HTMLVideoElement | null): void {
  if (!video) return;
  try {
    video.pause();
    video.removeAttribute('src');
    if ('srcObject' in video) {
      video.srcObject = null;
    }
    video.load();
  } catch {
    // detached DOM cleanup safety
  }
}

export function prefetchStackFiles(stackId: number): void {
  if (getStackCache(stackId)) return;
  fetch(`/api/stacks/${stackId}/files`)
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (data && Array.isArray(data.files)) {
        setStackCache(stackId, data.files);
      }
    })
    .catch(() => {});
}
