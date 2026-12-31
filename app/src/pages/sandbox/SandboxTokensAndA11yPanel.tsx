import React, { useEffect, useId, useState } from 'react';
import {
  CheckCircle2,
  Hash,
  Keyboard,
  Palette,
  ShieldCheck,
  Star,
} from 'lucide-react';
import { formatNumber, useI18n } from '../../i18n/index.ts';
import { sandboxText } from './sandboxCopy.ts';
import { SANDBOX_TOKEN_GROUPS, type SandboxTokenSwatch } from './sandboxMockData.ts';

type MiniMediaTab = 'all' | 'images' | 'videos';

export const SandboxTokensAndA11yPanel: React.FC = () => {
  const { locale } = useI18n();
  const [counter, setCounter] = useState<number>(10842);
  const [favoriteFilterOn, setFavoriteFilterOn] = useState<boolean>(false);
  const [miniTab, setMiniTab] = useState<MiniMediaTab>('all');
  const [sampleInput, setSampleInput] = useState<string>('');
  const [dialogOpen, setDialogOpen] = useState<boolean>(false);
  const [lastAction, setLastAction] = useState<string | null>(null);

  const sampleInputId = useId();
  const dialogTitleId = useId();

  useEffect(() => {
    if (!dialogOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setDialogOpen(false);
        setLastAction(sandboxText('a11yDialogClose', locale));
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [dialogOpen, locale]);

  const miniTabs: Array<{ id: MiniMediaTab; label: string }> = [
    { id: 'all', label: sandboxText('a11yMiniTabAll', locale) },
    { id: 'images', label: sandboxText('a11yMiniTabImages', locale) },
    { id: 'videos', label: sandboxText('a11yMiniTabVideos', locale) },
  ];

  const handleMiniTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const nextIdx =
      e.key === 'ArrowRight'
        ? (idx + 1) % miniTabs.length
        : (idx - 1 + miniTabs.length) % miniTabs.length;
    const nextTab = miniTabs[nextIdx];
    setMiniTab(nextTab.id);
    setLastAction(nextTab.label);
  };

  const renderSwatchPreview = (groupId: string, swatch: SandboxTokenSwatch) => {
    if (groupId === 'text') {
      return (
        <div className="h-10 rounded-lg bg-bg-sunken border border-border-subtle px-3 flex items-center justify-between">
          <span className="text-sm font-bold" style={{ color: `var(${swatch.cssVar})` }}>
            Aa あア 0123
          </span>
          <span className="text-[11px] font-mono text-text-muted">{swatch.hex}</span>
        </div>
      );
    }
    if (groupId === 'borders') {
      return (
        <div
          className="h-10 rounded-lg bg-bg-sunken px-3 flex items-center justify-between border-2"
          style={{ borderColor: `var(${swatch.cssVar})` }}
        >
          <span className="text-xs font-medium text-text-secondary">{swatch.name}</span>
          <span className="text-[11px] font-mono text-text-muted">{swatch.hex}</span>
        </div>
      );
    }
    if (swatch.name === 'focus-ring') {
      return (
        <div className="h-10 rounded-lg bg-bg-sunken border border-border-subtle px-3 flex items-center justify-between">
          <span
            className="px-2 py-0.5 rounded text-xs font-semibold text-text-primary bg-bg-raised"
            style={{ outline: `2px solid var(${swatch.cssVar})`, outlineOffset: '2px' }}
          >
            :focus-visible
          </span>
          <span className="text-[11px] font-mono text-text-muted">{swatch.hex}</span>
        </div>
      );
    }
    return (
      <div
        className="h-10 rounded-lg border border-border-default px-3 flex items-center justify-end"
        style={{ backgroundColor: `var(${swatch.cssVar})` }}
      >
        <span className="px-1.5 py-0.5 rounded bg-bg-canvas/75 text-[11px] font-mono text-text-primary">
          {swatch.hex}
        </span>
      </div>
    );
  };

  const durationSeconds = counter % 3600;
  const mins = String(Math.floor(durationSeconds / 60)).padStart(2, '0');
  const secs = String(durationSeconds % 60).padStart(2, '0');
  const percent = ((counter % 1000) / 10).toFixed(1);

  return (
    <div className="flex-1 overflow-y-auto bg-bg-canvas p-4 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Intro Banner */}
        <section className="rounded-xl bg-bg-surface border border-border-default p-4 space-y-1">
          <div className="flex items-center gap-2">
            <Palette className="w-4 h-4 text-accent-text shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-text-primary tracking-tight">
              {sandboxText('tokensHeaderTitle', locale)}
            </h2>
          </div>
          <p className="text-xs text-text-muted leading-relaxed">
            {sandboxText('tokensHeaderSubtitle', locale)}
          </p>
        </section>

        {/* 60-30-10 Semantic Color Swatch Groups */}
        <div className="space-y-4">
          {SANDBOX_TOKEN_GROUPS.map((group) => (
            <section
              key={group.id}
              className="rounded-xl bg-bg-surface border border-border-default p-4 space-y-3"
            >
              <h3 className="text-sm font-semibold text-text-primary">
                {sandboxText(group.titleKey, locale)}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {group.swatches.map((swatch) => (
                  <div
                    key={swatch.name}
                    className="rounded-lg bg-bg-raised/45 border border-border-subtle p-3 space-y-2"
                  >
                    {renderSwatchPreview(group.id, swatch)}
                    <div className="flex items-center justify-between gap-2">
                      <code className="text-xs font-mono font-semibold text-text-primary truncate">
                        {swatch.utilityClass}
                      </code>
                      {swatch.contrastNote && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[10px] font-semibold tabular-nums-ui shrink-0">
                          {swatch.contrastNote}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-text-muted flex items-center justify-between gap-2">
                      <span className="truncate">{swatch.role[locale]}</span>
                      <code className="text-[10px] font-mono text-text-secondary shrink-0">
                        {swatch.cssVar}
                      </code>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        {/* .tabular-nums-ui & Keyboard Focus-Visible Demos */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Tabular Nums Counter Demo */}
          <section className="rounded-xl bg-bg-surface border border-border-default p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Hash className="w-4 h-4 text-accent-text shrink-0" />
              <h3 className="text-sm font-semibold text-text-primary">
                {sandboxText('tabularDemoTitle', locale)}
              </h3>
            </div>
            <p className="text-xs text-text-muted">
              {sandboxText('tabularDemoDesc', locale)}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-bg-sunken border border-border-default space-y-1">
                <div className="text-[11px] font-semibold text-accent-text">
                  {sandboxText('tabularEnabledLabel', locale)}
                </div>
                <div className="text-lg font-bold text-text-primary tabular-nums-ui">
                  {formatNumber(counter, locale)}
                </div>
                <div className="text-xs text-text-secondary tabular-nums-ui">
                  {mins}:{secs} · {percent}%
                </div>
              </div>

              <div className="p-3 rounded-lg bg-bg-sunken border border-border-subtle space-y-1">
                <div className="text-[11px] font-semibold text-text-muted">
                  {sandboxText('tabularDisabledLabel', locale)}
                </div>
                <div className="text-lg font-bold text-text-secondary">
                  {formatNumber(counter, locale)}
                </div>
                <div className="text-xs text-text-muted">
                  {mins}:{secs} · {percent}%
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  setCounter((c) => c + 1);
                  setLastAction('+1');
                }}
                className="px-3 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-xs font-semibold text-text-primary tabular-nums-ui transition-colors cursor-pointer"
              >
                {sandboxText('tabularStepOne', locale)}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCounter((c) => c + 137);
                  setLastAction('+137');
                }}
                className="px-3 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-xs font-semibold text-text-primary tabular-nums-ui transition-colors cursor-pointer"
              >
                {sandboxText('tabularStepBurst', locale)}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCounter(10842);
                  setLastAction(sandboxText('tabularReset', locale));
                }}
                className="px-3 py-1.5 rounded-lg bg-bg-sunken hover:bg-bg-surface-hover border border-border-default text-xs font-semibold text-text-secondary transition-colors cursor-pointer"
              >
                {sandboxText('tabularReset', locale)}
              </button>
            </div>
          </section>

          {/* Keyboard Focus-Visible Ring Matrix */}
          <section className="rounded-xl bg-bg-surface border border-border-default p-4 space-y-3">
            <div className="flex items-center gap-2">
              <Keyboard className="w-4 h-4 text-accent-text shrink-0" />
              <h3 className="text-sm font-semibold text-text-primary">
                {sandboxText('focusDemoTitle', locale)}
              </h3>
            </div>
            <p className="text-xs text-text-muted">
              {sandboxText('focusDemoDesc', locale)}
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setLastAction(sandboxText('focusPrimaryBtn', locale))}
                className="px-3 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-xs font-semibold text-text-primary transition-colors cursor-pointer"
              >
                {sandboxText('focusPrimaryBtn', locale)}
              </button>
              <button
                type="button"
                onClick={() => setLastAction(sandboxText('focusSurfaceBtn', locale))}
                className="px-3 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-xs font-semibold text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
              >
                {sandboxText('focusSurfaceBtn', locale)}
              </button>
              <button
                type="button"
                onClick={() => setLastAction(sandboxText('focusSubtleChip', locale))}
                className="px-3 py-1 rounded-full bg-accent-subtle border border-accent-border text-xs font-semibold text-accent-text transition-colors cursor-pointer"
              >
                {sandboxText('focusSubtleChip', locale)}
              </button>
            </div>

            <div className="space-y-1">
              <label
                htmlFor={sampleInputId}
                className="block text-[11px] font-semibold text-text-secondary"
              >
                {sandboxText('focusInputLabel', locale)}
              </label>
              <input
                id={sampleInputId}
                type="text"
                value={sampleInput}
                onChange={(e) => setSampleInput(e.target.value)}
                placeholder={sandboxText('focusInputPlaceholder', locale)}
                className="w-full px-3 py-1.5 rounded-lg bg-bg-sunken border border-border-input text-xs text-text-primary placeholder:text-text-muted"
              />
            </div>
          </section>
        </div>

        {/* Accessible Widget Patterns (WCAG 2.2) */}
        <section className="rounded-xl bg-bg-surface border border-border-default p-4 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <h3 className="text-sm font-semibold text-text-primary">
              {sandboxText('a11yWidgetsTitle', locale)}
            </h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* aria-pressed Toggle */}
            <div className="p-3 rounded-lg bg-bg-sunken border border-border-subtle space-y-2">
              <div className="text-[11px] font-semibold text-text-muted">
                {sandboxText('a11yToggleLabel', locale)}
              </div>
              <button
                type="button"
                aria-pressed={favoriteFilterOn}
                onClick={() => {
                  const next = !favoriteFilterOn;
                  setFavoriteFilterOn(next);
                  setLastAction(
                    next
                      ? sandboxText('a11yToggleOn', locale)
                      : sandboxText('a11yToggleOff', locale)
                  );
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  favoriteFilterOn
                    ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                    : 'bg-bg-raised border-border-default text-text-secondary hover:text-text-primary'
                }`}
              >
                <Star className="w-3.5 h-3.5" />
                {favoriteFilterOn
                  ? sandboxText('a11yToggleOn', locale)
                  : sandboxText('a11yToggleOff', locale)}
              </button>
            </div>

            {/* Segmented Tablist Example */}
            <div className="p-3 rounded-lg bg-bg-sunken border border-border-subtle space-y-2">
              <div className="text-[11px] font-semibold text-text-muted">
                {sandboxText('a11yMiniTabsLabel', locale)}
              </div>
              <div
                role="tablist"
                aria-label={sandboxText('a11yMiniTabsLabel', locale)}
                className="inline-flex items-center p-0.5 rounded-lg bg-bg-canvas border border-border-default"
              >
                {miniTabs.map((item, idx) => {
                  const selected = miniTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => {
                        setMiniTab(item.id);
                        setLastAction(item.label);
                      }}
                      onKeyDown={(e) => handleMiniTabKeyDown(e, idx)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        selected
                          ? 'bg-accent-solid text-text-primary'
                          : 'text-text-muted hover:text-text-primary'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Accessible Modal Dialog Example */}
            <div className="p-3 rounded-lg bg-bg-sunken border border-border-subtle space-y-2">
              <div className="text-[11px] font-semibold text-text-muted">
                {sandboxText('a11yDialogLabel', locale)}
              </div>
              <button
                type="button"
                onClick={() => {
                  setDialogOpen(true);
                  setLastAction(sandboxText('a11yOpenDialogBtn', locale));
                }}
                className="px-3 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-strong text-xs font-semibold text-text-primary transition-colors cursor-pointer"
              >
                {sandboxText('a11yOpenDialogBtn', locale)}
              </button>
            </div>
          </div>

          {/* Live region announcing interactions */}
          <div
            role="status"
            aria-live="polite"
            className="px-3 py-2 rounded-lg bg-bg-sunken border border-border-subtle text-xs text-text-secondary flex items-center gap-2"
          >
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>
              {lastAction
                ? sandboxText('a11yLiveStatusUpdated', locale, { action: lastAction })
                : sandboxText('a11yLiveStatusIdle', locale)}
            </span>
          </div>
        </section>
      </div>

      {/* Accessible Sample Dialog */}
      {dialogOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setDialogOpen(false);
              setLastAction(sandboxText('a11yDialogClose', locale));
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby={dialogTitleId}
            className="w-full max-w-md rounded-2xl bg-bg-surface border border-border-strong p-5 space-y-4 shadow-2xl"
          >
            <div className="space-y-1.5">
              <h4 id={dialogTitleId} className="text-base font-bold text-text-primary">
                {sandboxText('a11yDialogTitle', locale)}
              </h4>
              <p className="text-xs text-text-secondary leading-relaxed">
                {sandboxText('a11yDialogBody', locale)}
              </p>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-border-subtle">
              <button
                type="button"
                onClick={() => {
                  setDialogOpen(false);
                  setLastAction(sandboxText('a11yDialogClose', locale));
                }}
                className="px-3 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-xs font-semibold text-text-secondary hover:text-text-primary cursor-pointer"
              >
                {sandboxText('a11yDialogClose', locale)}
              </button>
              <button
                type="button"
                onClick={() => {
                  setDialogOpen(false);
                  setLastAction(sandboxText('a11yDialogConfirm', locale));
                }}
                className="px-3 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-xs font-semibold text-text-primary cursor-pointer"
              >
                {sandboxText('a11yDialogConfirm', locale)}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
