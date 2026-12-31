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
 * Chrome を含む全ブラウザで `<video>` のミュート状態を確実に同期する。
 * IDL プロパティ (`muted` / `defaultMuted` / `volume`) と HTML `muted` 属性を冪等に更新し、
 * `onVolumeChange` 再同期時の無限ループを防ぐ。
 */
export function syncVideoMuteState(video: HTMLVideoElement | null, muted: boolean): void {
  if (!video) return;
  try {
    if (video.defaultMuted !== muted) {
      video.defaultMuted = muted;
    }
    if (muted) {
      if (!video.hasAttribute('muted')) {
        video.setAttribute('muted', '');
      }
    } else if (video.hasAttribute('muted')) {
      video.removeAttribute('muted');
    }
    if (video.muted !== muted) {
      video.muted = muted;
    }
    const targetVolume = muted ? 0 : 1;
    if (video.volume !== targetVolume) {
      video.volume = targetVolume;
    }
  } catch {
    // detached or mock DOM safety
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

export function isRecentTagToggleAutoAdvance(
  lastTagToggleAt: number,
  now: number,
  windowMs: number = 1000
): boolean {
  if (!Number.isFinite(lastTagToggleAt) || !Number.isFinite(now) || !Number.isFinite(windowMs) || windowMs < 0) {
    return false;
  }
  return lastTagToggleAt > 0 && now >= lastTagToggleAt && now - lastTagToggleAt <= windowMs;
}

const inFlightStackPrefetches = new Set<number>();

export function prefetchStackFiles(stackId: number): void {
  if (!Number.isInteger(stackId) || stackId <= 0) return;
  if (getStackCache(stackId) || inFlightStackPrefetches.has(stackId)) return;

  inFlightStackPrefetches.add(stackId);
  try {
    void fetch(`/api/stacks/${stackId}/files`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.files) && !getStackCache(stackId)) {
          setStackCache(stackId, data.files);
        }
      })
      .catch(() => {})
      .finally(() => {
        inFlightStackPrefetches.delete(stackId);
      });
  } catch {
    inFlightStackPrefetches.delete(stackId);
  }
}
