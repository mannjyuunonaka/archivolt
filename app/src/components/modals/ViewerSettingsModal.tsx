import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Sliders,
  Keyboard,
  RotateCcw,
  AlertTriangle,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import type { TagItem } from '../../types.ts';
import { AiAnalysisSettingsPanel } from './AiAnalysisSettingsPanel.tsx';
import {
  useViewerPreferences,
  SHORTCUT_ACTION_META,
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
  onUpdateTag?: (
    id: number,
    payload: { is_exclusive?: boolean; is_category?: boolean }
  ) => Promise<void>;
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
  onNotify,
  initialTab = 'gestures',
}) => {
  const { prefs, updatePrefs, updateShortcut, resetPrefs } = useViewerPreferences();
  const [activeTab, setActiveTab] = useState<'gestures' | 'shortcuts' | 'ai'>(initialTab);
  const [capturingAction, setCapturingAction] = useState<ViewerShortcutAction | null>(null);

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
              設定（操作・ショートカット・AI分析）
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-raised transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-4 pt-3 flex items-center gap-2 border-b border-border-subtle bg-bg-surface shrink-0">
          <button
            type="button"
            onClick={() => {
              setCapturingAction(null);
              setActiveTab('gestures');
            }}
            className={`px-3 py-2 text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
              activeTab === 'gestures'
                ? 'border-accent-solid text-text-primary'
                : 'border-transparent text-text-muted hover:text-text-secondary'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>ジェスチャー・iPad操作</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('shortcuts')}
            className={`px-3 py-2 text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
              activeTab === 'shortcuts'
                ? 'border-accent-solid text-text-primary'
                : 'border-transparent text-text-muted hover:text-text-secondary'
            }`}
          >
            <Keyboard className="w-3.5 h-3.5" />
            <span>キーボードショートカット</span>
            {conflicts.size > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-amber-500/20 text-amber-300 text-[10px]">
                重複あり
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setCapturingAction(null);
              setActiveTab('ai');
            }}
            className={`px-3 py-2 text-xs font-semibold flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'ai'
                ? 'border-accent-solid text-text-primary'
                : 'border-transparent text-text-muted hover:text-text-secondary'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-violet-300" />
            <span>AI分析・モデル</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-y-contain p-4 space-y-4 custom-scrollbar">
          {activeTab === 'ai' ? (
            <AiAnalysisSettingsPanel
              tags={tags}
              onUpdateTag={onUpdateTag}
              onNotify={onNotify}
            />
          ) : activeTab === 'gestures' ? (
            <>
              {/* スワイプ切替方向 */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-text-primary">ライトボックス スワイプ切替方向</div>
                <p className="text-[11px] text-text-muted">
                  画像ビューアで前後のメディアに切り替えるスワイプ方向を選択します。
                </p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['vertical', '縦スワイプ (上下)'],
                      ['horizontal', '横スワイプ (左右)'],
                      ['both', '縦・横 どちらも'],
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

              {/* スワイプ感度 */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-text-primary">スワイプ切替感度</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['sensitive', '敏感 (軽い操作)'],
                      ['normal', '標準'],
                      ['firm', 'しっかり (誤操作防止)'],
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

              {/* ダブルタップ拡大倍率 */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-text-primary">ダブルタップ / ダブルクリック拡大倍率</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {([2, 2.5, 3] as ReadonlyArray<DoubleTapZoomScale>).map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => updatePrefs({ doubleTapZoomScale: val })}
                      className={`px-2.5 py-2 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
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

              {/* 長押し反応時間 */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-text-primary">iPad 長押しメニュー反応時間</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      [350, '速め (350ms)'],
                      [450, '標準 (450ms)'],
                      [600, '長め (600ms)'],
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

              {/* 動画スキップ秒数 */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-text-primary">動画 早送り / 巻き戻し秒数</div>
                <div className="grid grid-cols-3 gap-1.5">
                  {([5, 10, 15] as ReadonlyArray<VideoSkipSeconds>).map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => updatePrefs({ videoSkipSeconds: val })}
                      className={`px-2.5 py-2 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                        prefs.videoSkipSeconds === val
                          ? 'bg-accent-subtle border-accent-border text-accent-text'
                          : 'bg-bg-sunken border-border-default text-text-secondary hover:text-text-primary'
                      }`}
                    >
                      ±{val}秒
                    </button>
                  ))}
                </div>
              </div>

              {/* PDF 初期表示モード & ホイール方向 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-text-primary">PDF 初期ページ表示</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ['scroll', '連続スクロール'],
                        ['single', '単ページ送り'],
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
                  <div className="text-xs font-semibold text-text-primary">ホイール送りの向き</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ['normal', '標準 (下=次)'],
                        ['inverted', '反転 (上=次)'],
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

              {/* リスト上のホバー拡大プレビュー設定 */}
              <div className="pt-2 border-t border-border-subtle space-y-3">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-text-primary">
                    リスト上のホバー拡大プレビュー
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ['selection-only', '複数選択時のみ'],
                        ['always', '常時 ON'],
                        ['off', 'OFF'],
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
                    複数選択モード中でもアイテムに一定時間カーソルを合わせると、選択を切り替えずに拡大プレビューとタグを確認できます。
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-text-primary">
                    プレビュー表示までの待ち時間
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        [300, '速め (300ms)'],
                        [500, '標準 (500ms)'],
                        [800, '長め (800ms)'],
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
                「変更」を押して新しいキーを1つ入力すると即座に反映されます（入力中の <kbd className="px-1 py-0.2 rounded bg-bg-sunken border border-border-default">Esc</kbd> でキャンセル）。固定キー：<kbd className="px-1 py-0.2 rounded bg-bg-sunken border border-border-default">1</kbd>〜<kbd className="px-1 py-0.2 rounded bg-bg-sunken border border-border-default">9</kbd>（ピンタグ付与）、<kbd className="px-1 py-0.2 rounded bg-bg-sunken border border-border-default">Esc</kbd>（閉じる/解除）。
              </p>

              {conflicts.size > 0 && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-amber-300 text-xs flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>同じキーが複数の操作に割り当てられています。意図しない動作を防ぐため別キーへの変更をおすすめします。</span>
                </div>
              )}

              <div className="divide-y divide-border-subtle rounded-xl border border-border-default bg-bg-sunken overflow-hidden">
                {SHORTCUT_ACTION_META.map((item) => {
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
                              重複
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
                          {isCapturing ? '入力待ち…' : formatShortcutLabel(prefs.shortcuts[item.action])}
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
                          {isCapturing ? '中止' : '変更'}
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
              <span>初期設定に戻す</span>
            </button>
          ) : (
            <span className="text-[11px] text-text-muted">
              変更は自動で保存されます
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            完了
          </button>
        </div>
      </div>
    </div>
  );
});
