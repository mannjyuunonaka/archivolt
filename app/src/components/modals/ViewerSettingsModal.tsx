import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Sliders,
  Keyboard,
  RotateCcw,
  AlertTriangle,
  Smartphone,
  Sparkles,
  Globe,
} from 'lucide-react';
import { useI18n } from '../../i18n/index.ts';
import type { TagItem, TagUpdatePayload } from '../../types.ts';
import { AiAnalysisSettingsPanel } from './AiAnalysisSettingsPanel.tsx';
import {
  useViewerPreferences,
  getShortcutActionMeta,
  formatShortcutLabel,
  findShortcutConflicts,
  type ViewerShortcutAction,
  type SwipeAxis,
  type SwipeSensitivity,
  type DoubleTapZoomScale,
  type WheelDirection,
  type LongPressMs,
  type VideoSkipSeconds,
  type PdfDefaultViewMode,
  type GridHoverPreviewMode,
  type GridHoverPreviewDelayMs,
} from '../../hooks/useViewerPreferences.ts';

interface ViewerSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  tags?: TagItem[];
  onUpdateTag?: (id: number, payload: TagUpdatePayload) => Promise<void>;
  onRefreshTags?: () => Promise<void> | void;
  onNotify?: (message: string) => void;
  initialTab?: 'gestures' | 'shortcuts' | 'ai';
}

const IGNORED_CAPTURE_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'Tab',
  'NumLock',
  'ScrollLock',
]);

export const ViewerSettingsModal: React.FC<ViewerSettingsModalProps> = React.memo(({
  isOpen,
  onClose,
  tags = [],
  onUpdateTag,
  onRefreshTags,
  onNotify,
  initialTab = 'gestures',
}) => {
  const { locale, setLocale, t } = useI18n();
  const { prefs, updatePrefs, updateShortcut, resetPrefs } = useViewerPreferences();
  const [activeTab, setActiveTab] = useState<'gestures' | 'shortcuts' | 'ai'>(initialTab);
  const [capturingAction, setCapturingAction] = useState<ViewerShortcutAction | null>(null);
  const shortcutMeta = useMemo(() => getShortcutActionMeta(locale), [locale]);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  const conflicts = useMemo(() => findShortcutConflicts(prefs.shortcuts), [prefs.shortcuts]);

  useEffect(() => {
    if (!isOpen) {
      setCapturingAction(null);
      return;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (capturingAction) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Escape') {
          setCapturingAction(null);
          return;
        }
        if (IGNORED_CAPTURE_KEYS.has(e.key)) {
          return;
        }
        const captured = e.code === 'Space' ? ' ' : e.key;
        updateShortcut(capturingAction, captured);
        setCapturingAction(null);
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, capturingAction, onClose, updateShortcut]);

  if (!isOpen) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="viewer-settings-title"
        className={`w-full ${
          activeTab === 'ai' ? 'max-w-2xl' : 'max-w-lg'
        } max-h-[88dvh] bg-bg-surface border border-border-default rounded-2xl shadow-2xl flex flex-col overflow-hidden transition-[max-width] duration-150`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-border-subtle flex items-center justify-between bg-bg-sunken shrink-0">
          <div className="flex items-center gap-2">
            <Sliders className="w-4 h-4 text-accent-text" />
            <h2 id="viewer-settings-title" className="text-sm font-bold text-text-primary">
              {t('settings.title')}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-raised transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div
          role="tablist"
          aria-label={t('settings.title')}
          className="px-4 pt-3 flex items-center gap-2 border-b border-border-subtle bg-bg-surface shrink-0 overflow-x-auto scrollbar-none"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'gestures'}
            onClick={() => {
              setCapturingAction(null);
              setActiveTab('gestures');
            }}
            className={`px-3 py-2 text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'gestures'
                ? 'border-accent-solid text-text-primary'
                : 'border-transparent text-text-muted hover:text-text-secondary'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>{t('settings.tab.gestures')}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'shortcuts'}
            onClick={() => setActiveTab('shortcuts')}
            className={`px-3 py-2 text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'shortcuts'
                ? 'border-accent-solid text-text-primary'
                : 'border-transparent text-text-muted hover:text-text-secondary'
            }`}
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span>{t('settings.tab.shortcuts')}</span>
            {conflicts.size > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-300 text-[10px]">
                {t('settings.conflictBadge')}
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ai'}
            onClick={() => {
              setCapturingAction(null);
              setActiveTab('ai');
            }}
            className={`px-3 py-2 text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'ai'
                ? 'border-accent-solid text-text-primary'
                : 'border-transparent text-text-muted hover:text-text-secondary'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-violet-300" />
            <span>{t('settings.tab.ai')}</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-y-contain p-4 space-y-4 custom-scrollbar">
          {activeTab === 'ai' ? (
            <AiAnalysisSettingsPanel
              tags={tags}
              onUpdateTag={onUpdateTag}
              onRefreshTags={onRefreshTags}
              onNotify={onNotify}
            />
          ) : activeTab === 'gestures' ? (
            <>
              {/* Display Language */}
              <div className="space-y-1.5 pb-3 border-b border-border-subtle">
                <div className="text-xs font-semibold text-text-primary flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-accent-text" />
                  <span>{t('common.language')}</span>
                </div>
                <p className="text-[11px] text-text-muted">
                  {t('common.languageDescription')}
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLocale('en')}
                    className={`px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      locale === 'en'
                        ? 'bg-accent-subtle border-accent-border text-accent-text font-semibold'
                        : 'bg-bg-sunken border-border-default text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    {t('common.languageNativeEn')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setLocale('ja')}
                    className={`px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                      locale === 'ja'
                        ? 'bg-accent-subtle border-accent-border text-accent-text font-semibold'
                        : 'bg-bg-sunken border-border-default text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    {t('common.languageNativeJa')}
                  </button>
                </div>
              </div>

              {/* Swipe Axis */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-text-primary">{t('settings.swipeAxisTitle')}</div>
                <p className="text-[11px] text-text-muted">
                  {t('settings.swipeAxisDesc')}
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['vertical', t('settings.swipeAxis.vertical')],
                      ['horizontal', t('settings.swipeAxis.horizontal')],
                      ['both', t('settings.swipeAxis.both')],
                    ] as ReadonlyArray<[SwipeAxis, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => updatePrefs({ swipeAxis: val })}
                      className={`px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        prefs.swipeAxis === val
                          ? 'bg-accent-subtle border-accent-border text-accent-text font-semibold'
                          : 'bg-bg-sunken border-border-default text-text-secondary hover:text-text-primary'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Swipe Sensitivity */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-text-primary">{t('settings.swipeSensitivityTitle')}</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['sensitive', t('settings.swipeSensitivity.sensitive')],
                      ['normal', t('settings.swipeSensitivity.normal')],
                      ['firm', t('settings.swipeSensitivity.firm')],
                    ] as ReadonlyArray<[SwipeSensitivity, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => updatePrefs({ swipeSensitivity: val })}
                      className={`px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        prefs.swipeSensitivity === val
                          ? 'bg-accent-subtle border-accent-border text-accent-text font-semibold'
                          : 'bg-bg-sunken border-border-default text-text-secondary hover:text-text-primary'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Double-tap zoom */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-text-primary">{t('settings.doubleTapZoomTitle')}</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {([2, 2.5, 3] as ReadonlyArray<DoubleTapZoomScale>).map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => updatePrefs({ doubleTapZoomScale: val })}
                      className={`px-2.5 py-2 rounded-lg text-xs font-mono tabular-nums-ui font-semibold border transition-colors cursor-pointer ${
                        prefs.doubleTapZoomScale === val
                          ? 'bg-accent-subtle border-accent-border text-accent-text'
                          : 'bg-bg-sunken border-border-default text-text-secondary hover:text-text-primary'
                      }`}
                    >
                      {val.toFixed(1)}x
                    </button>
                  ))}
                </div>
              </div>

              {/* Long-press delay */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-text-primary">{t('settings.longPressTitle')}</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      [350, t('settings.longPress.fast')],
                      [450, t('settings.longPress.normal')],
                      [600, t('settings.longPress.slow')],
                    ] as ReadonlyArray<[LongPressMs, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => updatePrefs({ longPressMs: val })}
                      className={`px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        prefs.longPressMs === val
                          ? 'bg-accent-subtle border-accent-border text-accent-text font-semibold'
                          : 'bg-bg-sunken border-border-default text-text-secondary hover:text-text-primary'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Video skip seconds */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-text-primary">{t('settings.videoSkipTitle')}</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {([5, 10, 15] as ReadonlyArray<VideoSkipSeconds>).map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => updatePrefs({ videoSkipSeconds: val })}
                      className={`px-2.5 py-2 rounded-lg text-xs font-mono tabular-nums-ui font-semibold border transition-colors cursor-pointer ${
                        prefs.videoSkipSeconds === val
                          ? 'bg-accent-subtle border-accent-border text-accent-text'
                          : 'bg-bg-sunken border-border-default text-text-secondary hover:text-text-primary'
                      }`}
                    >
                      {t('settings.videoSkipUnit', { sec: val })}
                    </button>
                  ))}
                </div>
              </div>

              {/* PDF default mode & wheel direction */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-text-primary">{t('settings.pdfDefaultModeTitle')}</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ['scroll', t('settings.pdfDefaultMode.scroll')],
                        ['single', t('settings.pdfDefaultMode.single')],
                      ] as ReadonlyArray<[PdfDefaultViewMode, string]>
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => updatePrefs({ pdfDefaultViewMode: val })}
                        className={`px-2 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                          prefs.pdfDefaultViewMode === val
                            ? 'bg-accent-subtle border-accent-border text-accent-text font-semibold'
                            : 'bg-bg-sunken border-border-default text-text-secondary hover:text-text-primary'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-text-primary">{t('settings.wheelDirTitle')}</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ['normal', t('settings.wheelDir.normal')],
                        ['inverted', t('settings.wheelDir.inverted')],
                      ] as ReadonlyArray<[WheelDirection, string]>
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => updatePrefs({ wheelDirection: val })}
                        className={`px-2 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                          prefs.wheelDirection === val
                            ? 'bg-accent-subtle border-accent-border text-accent-text font-semibold'
                            : 'bg-bg-sunken border-border-default text-text-secondary hover:text-text-primary'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Hover preview */}
              <div className="pt-2 border-t border-border-subtle space-y-3">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-text-primary">
                    {t('settings.hoverPreviewTitle')}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ['selection-only', t('settings.hoverPreview.selectionOnly')],
                        ['always', t('settings.hoverPreview.always')],
                        ['off', t('settings.hoverPreview.off')],
                      ] as ReadonlyArray<[GridHoverPreviewMode, string]>
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => updatePrefs({ gridHoverPreviewMode: val })}
                        className={`px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                          prefs.gridHoverPreviewMode === val
                            ? 'bg-accent-subtle border-accent-border text-accent-text font-semibold'
                            : 'bg-bg-sunken border-border-default text-text-secondary hover:text-text-primary'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-text-muted">
                    {t('settings.hoverPreviewDesc')}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-text-primary">
                    {t('settings.hoverDelayTitle')}
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        [300, t('settings.hoverDelay.fast')],
                        [500, t('settings.hoverDelay.normal')],
                        [800, t('settings.hoverDelay.slow')],
                      ] as ReadonlyArray<[GridHoverPreviewDelayMs, string]>
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        disabled={prefs.gridHoverPreviewMode === 'off'}
                        onClick={() => updatePrefs({ gridHoverPreviewDelayMs: val })}
                        className={`px-2.5 py-2 rounded-lg text-xs font-medium border transition-colors ${
                          prefs.gridHoverPreviewMode === 'off'
                            ? 'opacity-45 cursor-not-allowed bg-bg-sunken border-border-default text-text-muted'
                            : prefs.gridHoverPreviewDelayMs === val
                            ? 'bg-accent-subtle border-accent-border text-accent-text font-semibold cursor-pointer'
                            : 'bg-bg-sunken border-border-default text-text-secondary hover:text-text-primary cursor-pointer'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-2">
              <p className="text-[11px] text-text-muted leading-relaxed">
                {t('settings.shortcutsHelpPrefix')}<kbd className="px-1 py-0.2 rounded bg-bg-sunken border border-border-default">Esc</kbd>{t('settings.shortcutsHelpMid')}<kbd className="px-1 py-0.2 rounded bg-bg-sunken border border-border-default">1</kbd>–<kbd className="px-1 py-0.2 rounded bg-bg-sunken border border-border-default">9</kbd>{t('settings.shortcutsHelpDigits')}<kbd className="px-1 py-0.2 rounded bg-bg-sunken border border-border-default">Esc</kbd>{t('settings.shortcutsHelpEsc')}
              </p>

              {conflicts.size > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-300 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{t('settings.shortcutsConflictWarning')}</span>
                </div>
              )}

              <div className="divide-y divide-border-subtle rounded-xl border border-border-default bg-bg-sunken overflow-hidden">
                {shortcutMeta.map((item) => {
                  const isCapturing = capturingAction === item.action;
                  const isConflict = conflicts.has(item.action);
                  return (
                    <div
                      key={item.action}
                      className="px-3 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-text-primary flex items-center gap-1.5">
                          <span>{item.label}</span>
                          {isConflict && (
                            <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-medium">
                              {t('settings.conflictBadgeShort')}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-text-muted truncate">{item.description}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <kbd
                          className={`min-w-[44px] px-2 py-1 rounded-lg border text-center text-xs font-mono font-bold ${
                            isCapturing
                              ? 'bg-accent-solid text-white border-accent-solid animate-pulse'
                              : isConflict
                              ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                              : 'bg-bg-raised text-text-primary border-border-default'
                          }`}
                        >
                          {isCapturing ? t('settings.shortcutsPressKey') : formatShortcutLabel(prefs.shortcuts[item.action], locale)}
                        </kbd>
                        <button
                          type="button"
                          onClick={() =>
                            setCapturingAction((prev) => (prev === item.action ? null : item.action))
                          }
                          className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                            isCapturing
                              ? 'bg-bg-raised border-border-strong text-text-secondary'
                              : 'bg-bg-surface hover:bg-bg-raised border-border-default text-text-secondary hover:text-text-primary'
                          }`}
                        >
                          {isCapturing ? t('settings.shortcutsCancel') : t('settings.shortcutsChange')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-border-subtle bg-bg-sunken flex items-center justify-between shrink-0">
          {activeTab !== 'ai' ? (
            <button
              type="button"
              onClick={() => {
                setCapturingAction(null);
                resetPrefs();
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-medium text-text-secondary hover:text-text-primary hover:bg-bg-raised border border-border-default flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t('settings.resetDefaults')}</span>
            </button>
          ) : (
            <span className="text-[11px] text-text-muted">
              {t('settings.autoSaved')}
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            {t('common.done')}
          </button>
        </div>
      </div>
    </div>
  );
});
