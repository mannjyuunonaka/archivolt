import { useState, useEffect, useCallback } from 'react';

export type SwipeAxis = 'vertical' | 'horizontal' | 'both';
export type SwipeSensitivity = 'sensitive' | 'normal' | 'firm';
export type DoubleTapZoomScale = 2 | 2.5 | 3;
export type WheelDirection = 'normal' | 'inverted';
export type LongPressMs = 350 | 450 | 600;
export type VideoSkipSeconds = 5 | 10 | 15;
export type PdfDefaultViewMode = 'scroll' | 'single';
export type GridHoverPreviewMode = 'selection-only' | 'always' | 'off';
export type GridHoverPreviewDelayMs = 300 | 500 | 800;

export type ViewerShortcutAction =
  | 'nextMedia'
  | 'prevMedia'
  | 'toggleFavorite'
  | 'rotate'
  | 'togglePlay'
  | 'toggleMute'
  | 'toggleInspector'
  | 'focusTagSearch'
  | 'videoSeekBack'
  | 'videoSeekForward';

export type ViewerShortcuts = Record<ViewerShortcutAction, string>;

export interface ViewerPreferences {
  swipeAxis: SwipeAxis;
  swipeSensitivity: SwipeSensitivity;
  doubleTapZoomScale: DoubleTapZoomScale;
  wheelDirection: WheelDirection;
  longPressMs: LongPressMs;
  videoSkipSeconds: VideoSkipSeconds;
  pdfDefaultViewMode: PdfDefaultViewMode;
  gridHoverPreviewMode: GridHoverPreviewMode;
  gridHoverPreviewDelayMs: GridHoverPreviewDelayMs;
  shortcuts: ViewerShortcuts;
}

export const VIEWER_PREFS_STORAGE_KEY = 'archivolt_viewer_prefs_v1';
export const VIEWER_PREFS_CHANGED_EVENT = 'archivolt:viewer-prefs-changed';

export const DEFAULT_VIEWER_PREFERENCES: ViewerPreferences = {
  swipeAxis: 'vertical',
  swipeSensitivity: 'normal',
  doubleTapZoomScale: 2.5,
  wheelDirection: 'normal',
  longPressMs: 450,
  videoSkipSeconds: 5,
  pdfDefaultViewMode: 'scroll',
  gridHoverPreviewMode: 'selection-only',
  gridHoverPreviewDelayMs: 500,
  shortcuts: {
    nextMedia: 'ArrowRight',
    prevMedia: 'ArrowLeft',
    toggleFavorite: 'f',
    rotate: 'r',
    togglePlay: ' ',
    toggleMute: 'm',
    toggleInspector: 'i',
    focusTagSearch: '/',
    videoSeekBack: 'a',
    videoSeekForward: 'd',
  },
};

export const SHORTCUT_ACTION_META: ReadonlyArray<{
  action: ViewerShortcutAction;
  label: string;
  description: string;
}> = [
  { action: 'prevMedia', label: '前のメディア', description: '画像・動画の前の項目へ移動' },
  { action: 'nextMedia', label: '次のメディア', description: '画像・動画の次の項目へ移動' },
  { action: 'toggleFavorite', label: 'お気に入り切替', description: '表示中アイテムのお気に入り登録/解除' },
  { action: 'rotate', label: '90°右回転', description: '画像を時計回りに90°回転' },
  { action: 'togglePlay', label: '再生 / 一時停止', description: '動画・アニメ再生中の再生トグル' },
  { action: 'toggleMute', label: 'ミュート切替', description: '動画音声の消音オン/オフ' },
  { action: 'videoSeekBack', label: '動画を巻き戻し', description: '指定秒数ぶん戻る（動画再生時）' },
  { action: 'videoSeekForward', label: '動画を早送り', description: '指定秒数ぶん進む（動画再生時）' },
  { action: 'toggleInspector', label: '詳細パネル切替', description: '右サイド/下シートの開閉' },
  { action: 'focusTagSearch', label: 'タグ検索にフォーカス', description: 'タグインスペクタを開いて検索入力へ移動' },
];

const SHORTCUT_KEYS: ViewerShortcutAction[] = [
  'nextMedia',
  'prevMedia',
  'toggleFavorite',
  'rotate',
  'togglePlay',
  'toggleMute',
  'toggleInspector',
  'focusTagSearch',
  'videoSeekBack',
  'videoSeekForward',
];

export function normalizeViewerPreferences(raw: unknown): ViewerPreferences {
  const defaults = DEFAULT_VIEWER_PREFERENCES;
  if (!raw || typeof raw !== 'object') {
    return {
      ...defaults,
      shortcuts: { ...defaults.shortcuts },
    };
  }

  const obj = raw as Record<string, unknown>;

  const swipeAxis: SwipeAxis =
    obj.swipeAxis === 'horizontal' || obj.swipeAxis === 'both' || obj.swipeAxis === 'vertical'
      ? obj.swipeAxis
      : defaults.swipeAxis;

  const swipeSensitivity: SwipeSensitivity =
    obj.swipeSensitivity === 'sensitive' ||
    obj.swipeSensitivity === 'normal' ||
    obj.swipeSensitivity === 'firm'
      ? obj.swipeSensitivity
      : defaults.swipeSensitivity;

  const doubleTapZoomScale: DoubleTapZoomScale =
    obj.doubleTapZoomScale === 2 ||
    obj.doubleTapZoomScale === 2.5 ||
    obj.doubleTapZoomScale === 3
      ? obj.doubleTapZoomScale
      : defaults.doubleTapZoomScale;

  const wheelDirection: WheelDirection =
    obj.wheelDirection === 'inverted' || obj.wheelDirection === 'normal'
      ? obj.wheelDirection
      : defaults.wheelDirection;

  const longPressMs: LongPressMs =
    obj.longPressMs === 350 || obj.longPressMs === 450 || obj.longPressMs === 600
      ? obj.longPressMs
      : defaults.longPressMs;

  const videoSkipSeconds: VideoSkipSeconds =
    obj.videoSkipSeconds === 5 || obj.videoSkipSeconds === 10 || obj.videoSkipSeconds === 15
      ? obj.videoSkipSeconds
      : defaults.videoSkipSeconds;

  const pdfDefaultViewMode: PdfDefaultViewMode =
    obj.pdfDefaultViewMode === 'single' || obj.pdfDefaultViewMode === 'scroll'
      ? obj.pdfDefaultViewMode
      : defaults.pdfDefaultViewMode;

  const gridHoverPreviewMode: GridHoverPreviewMode =
    obj.gridHoverPreviewMode === 'always' ||
    obj.gridHoverPreviewMode === 'off' ||
    obj.gridHoverPreviewMode === 'selection-only'
      ? obj.gridHoverPreviewMode
      : defaults.gridHoverPreviewMode;

  const gridHoverPreviewDelayMs: GridHoverPreviewDelayMs =
    obj.gridHoverPreviewDelayMs === 300 ||
    obj.gridHoverPreviewDelayMs === 500 ||
    obj.gridHoverPreviewDelayMs === 800
      ? obj.gridHoverPreviewDelayMs
      : defaults.gridHoverPreviewDelayMs;

  const rawShortcuts =
    obj.shortcuts && typeof obj.shortcuts === 'object'
      ? (obj.shortcuts as Record<string, unknown>)
      : {};

  const shortcuts: ViewerShortcuts = { ...defaults.shortcuts };
  for (const key of SHORTCUT_KEYS) {
    const val = rawShortcuts[key];
    if (typeof val === 'string' && val.length > 0 && val.length <= 20) {
      shortcuts[key] = val === 'Space' ? ' ' : val;
    }
  }

  return {
    swipeAxis,
    swipeSensitivity,
    doubleTapZoomScale,
    wheelDirection,
    longPressMs,
    videoSkipSeconds,
    pdfDefaultViewMode,
    gridHoverPreviewMode,
    gridHoverPreviewDelayMs,
    shortcuts,
  };
}

export function readStoredViewerPreferences(): ViewerPreferences {
  if (typeof window === 'undefined') {
    return normalizeViewerPreferences(null);
  }
  try {
    const raw = window.localStorage.getItem(VIEWER_PREFS_STORAGE_KEY);
    if (!raw) return normalizeViewerPreferences(null);
    return normalizeViewerPreferences(JSON.parse(raw));
  } catch {
    return normalizeViewerPreferences(null);
  }
}

export function writeStoredViewerPreferences(prefs: ViewerPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VIEWER_PREFS_STORAGE_KEY, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent(VIEWER_PREFS_CHANGED_EVENT, { detail: prefs }));
  } catch {
    // ignore storage quota errors
  }
}

export function matchesShortcutKey(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey'>,
  binding: string
): boolean {
  if (!binding) return false;
  if (e.ctrlKey || e.metaKey || e.altKey) return false;

  if (binding === ' ' || binding.toLowerCase() === 'space') {
    return e.key === ' ' || e.code === 'Space';
  }
  if (binding.length === 1) {
    return e.key.toLowerCase() === binding.toLowerCase();
  }
  return e.key === binding;
}

export function formatShortcutLabel(binding: string): string {
  if (!binding) return '未設定';
  if (binding === ' ' || binding.toLowerCase() === 'space') return 'Space';
  switch (binding) {
    case 'ArrowLeft':
      return '←';
    case 'ArrowRight':
      return '→';
    case 'ArrowUp':
      return '↑';
    case 'ArrowDown':
      return '↓';
    case 'Enter':
      return 'Enter';
    default:
      return binding.length === 1 ? binding.toUpperCase() : binding;
  }
}

export function findShortcutConflicts(shortcuts: ViewerShortcuts): Set<ViewerShortcutAction> {
  const counts = new Map<string, ViewerShortcutAction[]>();
  for (const action of SHORTCUT_KEYS) {
    const raw = shortcuts[action];
    if (!raw) continue;
    const norm = raw === ' ' ? 'space' : raw.toLowerCase();
    const list = counts.get(norm);
    if (list) list.push(action);
    else counts.set(norm, [action]);
  }
  const conflicts = new Set<ViewerShortcutAction>();
  for (const list of counts.values()) {
    if (list.length > 1) {
      for (const action of list) {
        conflicts.add(action);
      }
    }
  }
  return conflicts;
}

/**
 * ビューア操作・iPadジェスチャー・カスタムショートカット設定フック（アプリ全体で即時同期）
 */
export function useViewerPreferences() {
  const [prefs, setPrefs] = useState<ViewerPreferences>(() => readStoredViewerPreferences());

  useEffect(() => {
    const handleLocalSync = (e: Event) => {
      const detail = (e as CustomEvent<ViewerPreferences>).detail;
      if (detail) {
        setPrefs(normalizeViewerPreferences(detail));
      } else {
        setPrefs(readStoredViewerPreferences());
      }
    };
    const handleStorage = (e: StorageEvent) => {
      if (e.key === VIEWER_PREFS_STORAGE_KEY) {
        setPrefs(readStoredViewerPreferences());
      }
    };

    window.addEventListener(VIEWER_PREFS_CHANGED_EVENT, handleLocalSync);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(VIEWER_PREFS_CHANGED_EVENT, handleLocalSync);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const updatePrefs = useCallback((patch: Partial<ViewerPreferences>) => {
    setPrefs((prev) => {
      const next = normalizeViewerPreferences({ ...prev, ...patch });
      writeStoredViewerPreferences(next);
      return next;
    });
  }, []);

  const updateShortcut = useCallback((action: ViewerShortcutAction, key: string) => {
    setPrefs((prev) => {
      const next = normalizeViewerPreferences({
        ...prev,
        shortcuts: {
          ...prev.shortcuts,
          [action]: key,
        },
      });
      writeStoredViewerPreferences(next);
      return next;
    });
  }, []);

  const resetPrefs = useCallback(() => {
    const next = normalizeViewerPreferences(null);
    setPrefs(next);
    writeStoredViewerPreferences(next);
  }, []);

  return {
    prefs,
    updatePrefs,
    updateShortcut,
    resetPrefs,
  };
}
