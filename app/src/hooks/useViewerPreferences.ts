import { useState, useEffect, useCallback } from 'react';
import { getCurrentLocale, t, type AppLocale, type TranslationKey } from '../i18n/index.ts';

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
  labelKey: TranslationKey;
  descriptionKey: TranslationKey;
  label: string;
  description: string;
}> = [
  { action: 'prevMedia', labelKey: 'shortcut.prevMedia.label', descriptionKey: 'shortcut.prevMedia.desc', label: 'Previous Media', description: 'Go to previous image or video' },
  { action: 'nextMedia', labelKey: 'shortcut.nextMedia.label', descriptionKey: 'shortcut.nextMedia.desc', label: 'Next Media', description: 'Go to next image or video' },
  { action: 'toggleFavorite', labelKey: 'shortcut.toggleFavorite.label', descriptionKey: 'shortcut.toggleFavorite.desc', label: 'Toggle Favorite', description: 'Star or unstar current item' },
  { action: 'rotate', labelKey: 'shortcut.rotate.label', descriptionKey: 'shortcut.rotate.desc', label: 'Rotate 90° CW', description: 'Rotate image 90° clockwise' },
  { action: 'togglePlay', labelKey: 'shortcut.togglePlay.label', descriptionKey: 'shortcut.togglePlay.desc', label: 'Play / Pause', description: 'Toggle video or animation playback' },
  { action: 'toggleMute', labelKey: 'shortcut.toggleMute.label', descriptionKey: 'shortcut.toggleMute.desc', label: 'Toggle Mute', description: 'Mute or unmute video audio' },
  { action: 'videoSeekBack', labelKey: 'shortcut.videoSeekBack.label', descriptionKey: 'shortcut.videoSeekBack.desc', label: 'Seek Backward', description: 'Jump backward by configured seconds' },
  { action: 'videoSeekForward', labelKey: 'shortcut.videoSeekForward.label', descriptionKey: 'shortcut.videoSeekForward.desc', label: 'Seek Forward', description: 'Jump forward by configured seconds' },
  { action: 'toggleInspector', labelKey: 'shortcut.toggleInspector.label', descriptionKey: 'shortcut.toggleInspector.desc', label: 'Toggle Inspector', description: 'Open or close the inspector panel' },
  { action: 'focusTagSearch', labelKey: 'shortcut.focusTagSearch.label', descriptionKey: 'shortcut.focusTagSearch.desc', label: 'Focus Tag Search', description: 'Open inspector and focus tag search input' },
];

export function getShortcutActionMeta(locale?: AppLocale) {
  const loc = locale ?? getCurrentLocale();
  return SHORTCUT_ACTION_META.map((item) => ({
    action: item.action,
    label: t(item.labelKey, undefined, loc),
    description: t(item.descriptionKey, undefined, loc),
  }));
}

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
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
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
    obj.shortcuts && typeof obj.shortcuts === 'object' && !Array.isArray(obj.shortcuts)
      ? (obj.shortcuts as Record<string, unknown>)
      : {};

  const shortcuts: ViewerShortcuts = { ...defaults.shortcuts };
  for (const key of SHORTCUT_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(rawShortcuts, key)) continue;
    const val = rawShortcuts[key];
    if (typeof val === 'string' && val.length > 0 && val.length <= 20) {
      if (val === ' ' || val.toLowerCase() === 'space') {
        shortcuts[key] = ' ';
      } else if (val.trim().length > 0) {
        shortcuts[key] = val;
      }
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
  const normalized = normalizeViewerPreferences(prefs);
  try {
    window.localStorage.setItem(VIEWER_PREFS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // ignore storage quota errors
  }
  try {
    window.dispatchEvent(new CustomEvent(VIEWER_PREFS_CHANGED_EVENT, { detail: normalized }));
  } catch {
    // ignore event dispatch errors in restricted environments
  }
}

export function matchesShortcutKey(
  e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey'> & {
    isComposing?: boolean;
    keyCode?: number;
  },
  binding: string
): boolean {
  if (!binding) return false;
  if (binding !== ' ' && !binding.trim()) return false;
  if (e.isComposing || e.key === 'Process' || e.keyCode === 229) return false;
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (typeof e.key !== 'string') return false;

  if (binding === ' ' || binding.toLowerCase() === 'space') {
    return e.key === ' ' || e.code === 'Space';
  }
  if (binding.length === 1) {
    return e.key.toLowerCase() === binding.toLowerCase();
  }
  return e.key.toLowerCase() === binding.toLowerCase();
}

export function formatShortcutLabel(binding: string, locale?: AppLocale): string {
  if (!binding || (binding !== ' ' && !binding.trim())) {
    return t('common.unset', undefined, locale);
  }
  if (binding === ' ' || binding.toLowerCase() === 'space') return 'Space';
  switch (binding.toLowerCase()) {
    case 'arrowleft':
      return '←';
    case 'arrowright':
      return '→';
    case 'arrowup':
      return '↑';
    case 'arrowdown':
      return '↓';
    case 'enter':
      return 'Enter';
    default:
      return binding.length === 1 ? binding.toUpperCase() : binding;
  }
}

export function findShortcutConflicts(shortcuts: ViewerShortcuts): Set<ViewerShortcutAction> {
  const counts = new Map<string, ViewerShortcutAction[]>();
  for (const action of SHORTCUT_KEYS) {
    const raw = shortcuts[action];
    if (typeof raw !== 'string' || !raw) continue;
    const norm = raw === ' ' ? 'space' : raw.trim().toLowerCase();
    if (!norm) continue;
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
