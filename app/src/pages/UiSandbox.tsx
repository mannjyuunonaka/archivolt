import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckSquare,
  Columns,
  Film,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  Palette,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { VirtualMediaGrid } from '../components/VirtualMediaGrid.tsx';
import { useI18n } from '../i18n/index.ts';
import type { BookshelfAxis, MediaFileItem } from '../types.ts';
import { buildBookshelfSections } from '../utils/bookshelf.ts';
import { SandboxAiFeaturesPanel } from './sandbox/SandboxAiFeaturesPanel.tsx';
import { SandboxTokensAndA11yPanel } from './sandbox/SandboxTokensAndA11yPanel.tsx';
import { sandboxText } from './sandbox/sandboxCopy.ts';
import { generateDummyItems } from './sandbox/sandboxMockData.ts';

type SandboxTabId = 'grid' | 'ai' | 'tokens';

const SANDBOX_TABS: readonly SandboxTabId[] = ['grid', 'ai', 'tokens'] as const;

export const UiSandbox: React.FC<{ onBackToApp?: () => void }> = ({ onBackToApp }) => {
  const { locale, setLocale, t } = useI18n();
  const [activeTab, setActiveTab] = useState<SandboxTabId>('grid');

  // Tab 1: VirtualMediaGrid & Bookshelf playground state
  const [items, setItems] = useState<MediaFileItem[]>(() => generateDummyItems(40));
  const [gridMode, setGridMode] = useState<'square' | 'aspect'>('aspect');
  const [columns, setColumns] = useState<number>(4);
  const [selectionMode, setSelectionMode] = useState<boolean>(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [isCustomOrder, setIsCustomOrder] = useState<boolean>(false);
  const [bookshelfEnabled, setBookshelfEnabled] = useState<boolean>(false);
  const [bookshelfAxis, setBookshelfAxis] = useState<BookshelfAxis>('series');
  const [previewItem, setPreviewItem] = useState<MediaFileItem | null>(null);

  const previewTitleId = useId();

  // Close mock preview modal with Escape key
  useEffect(() => {
    if (!previewItem) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPreviewItem(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [previewItem]);

  const handleToggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleReorder = (movedIds: number[], targetId: number, dropPos: 'before' | 'after') => {
    setItems((prev) => {
      const moving = prev.filter((item) => movedIds.includes(item.id));
      const remaining = prev.filter((item) => !movedIds.includes(item.id));
      const targetIdx = remaining.findIndex((item) => item.id === targetId);
      if (targetIdx === -1) return prev;
      const insertIdx = dropPos === 'before' ? targetIdx : targetIdx + 1;
      const result = [...remaining];
      result.splice(insertIdx, 0, ...moving);
      return result;
    });
  };

  const displayItems = useMemo(() => {
    return items.map((item) => ({
      ...item,
      thumbnail_path: item._mockThumbUrl || item.thumbnail_path,
    }));
  }, [items]);

  const bookshelfResult = useMemo(() => {
    if (!bookshelfEnabled) return null;
    return buildBookshelfSections(displayItems, bookshelfAxis, 'count_desc', false, locale);
  }, [bookshelfEnabled, displayItems, bookshelfAxis, locale]);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setActiveTab(SANDBOX_TABS[(idx + 1) % SANDBOX_TABS.length]);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setActiveTab(SANDBOX_TABS[(idx - 1 + SANDBOX_TABS.length) % SANDBOX_TABS.length]);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveTab(SANDBOX_TABS[0]);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveTab(SANDBOX_TABS[SANDBOX_TABS.length - 1]);
    }
  };

  const tabMeta: Array<{ id: SandboxTabId; label: string; icon: React.ReactNode }> = [
    {
      id: 'grid',
      label: sandboxText('tabGrid', locale),
      icon: <LayoutGrid className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'ai',
      label: sandboxText('tabAi', locale),
      icon: <Sparkles className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'tokens',
      label: sandboxText('tabTokens', locale),
      icon: <Palette className="w-3.5 h-3.5 shrink-0" />,
    },
  ];

  return (
    <div className="flex flex-col h-dvh w-screen max-w-full bg-bg-canvas text-text-primary select-none overflow-hidden font-sans">
      {/* Sandbox Header (60-30-10 Surface + Responsive Scroll Strip + Live EN/JA Switcher) */}
      <header className="min-h-14 bg-bg-surface border-b border-border-default px-3 sm:px-4 py-2 flex items-center justify-between gap-2 shrink-0 z-20 w-full max-w-full overflow-hidden">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink-0">
          {onBackToApp && (
            <button
              type="button"
              onClick={onBackToApp}
              className="px-2.5 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-xs font-semibold text-text-primary flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">{t('sandbox.backToApp')}</span>
            </button>
          )}
          <div className="flex items-center gap-2 min-w-0">
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold flex items-center gap-1 shrink-0">
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              {t('sandbox.badge')}
            </span>
            <span className="text-xs text-text-muted hidden xl:inline truncate">
              {t('sandbox.subtitle')}
            </span>
          </div>
        </div>

        {/* Showcase Tablist + Live Locale Switcher */}
        <div className="flex items-center gap-2 overflow-x-auto whitespace-nowrap scrollbar-none min-w-0 shrink">
          <div
            role="tablist"
            aria-label={sandboxText('tabsAria', locale)}
            className="flex items-center bg-bg-sunken p-0.5 rounded-lg border border-border-default shrink-0"
          >
            {tabMeta.map((tab, idx) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`sandbox-tab-${tab.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`sandbox-panel-${tab.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
                    selected
                      ? 'bg-accent-solid text-text-primary shadow-xs'
                      : 'text-text-muted hover:text-text-primary hover:bg-bg-surface-hover'
                  }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Instant EN / 日本語 live locale toggle */}
          <div
            role="group"
            aria-label={sandboxText('localeSwitcherAria', locale)}
            className="flex items-center bg-bg-sunken p-0.5 rounded-lg border border-border-default shrink-0"
          >
            <span className="px-1.5 text-text-muted flex items-center" aria-hidden="true">
              <Globe className="w-3.5 h-3.5" />
            </span>
            <button
              type="button"
              aria-pressed={locale === 'en'}
              onClick={() => setLocale('en')}
              className={`px-2 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                locale === 'en'
                  ? 'bg-accent-solid text-text-primary'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              EN
            </button>
            <button
              type="button"
              aria-pressed={locale === 'ja'}
              onClick={() => setLocale('ja')}
              className={`px-2 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer shrink-0 ${
                locale === 'ja'
                  ? 'bg-accent-solid text-text-primary'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              {t('common.languageShortJa')}
            </button>
          </div>
        </div>
      </header>

      {/* Tab 1: VirtualMediaGrid & Bookshelf Playground */}
      {activeTab === 'grid' && (
        <section
          id="sandbox-panel-grid"
          role="tabpanel"
          aria-labelledby="sandbox-tab-grid"
          className="flex-1 flex flex-col overflow-hidden relative"
        >
          {/* Grid Controls Sub-Toolbar */}
          <div
            role="toolbar"
            aria-label={sandboxText('gridToolbarAria', locale)}
            className="bg-bg-surface/90 border-b border-border-subtle px-3 sm:px-4 py-2 flex items-center justify-between gap-2 shrink-0 w-full max-w-full overflow-hidden"
          >
            <div className="flex items-center gap-2 overflow-x-auto whitespace-nowrap scrollbar-none min-w-0 shrink">
              {/* Grid Aspect / Square Switch */}
              <div className="flex items-center bg-bg-sunken p-0.5 rounded-lg border border-border-default shrink-0">
                <button
                  type="button"
                  aria-pressed={gridMode === 'aspect'}
                  onClick={() => setGridMode('aspect')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                    gridMode === 'aspect'
                      ? 'bg-accent-solid text-text-primary'
                      : 'text-text-muted hover:text-text-primary'
                  }`}
                >
                  {t('sandbox.aspect')}
                </button>
                <button
                  type="button"
                  aria-pressed={gridMode === 'square'}
                  onClick={() => setGridMode('square')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                    gridMode === 'square'
                      ? 'bg-accent-solid text-text-primary'
                      : 'text-text-muted hover:text-text-primary'
                  }`}
                >
                  {t('sandbox.square')}
                </button>
              </div>

              {/* Column Count Select */}
              <div className="flex items-center gap-1.5 bg-bg-sunken px-2 py-1 rounded-lg border border-border-default text-xs shrink-0">
                <Columns className="w-3.5 h-3.5 text-text-muted shrink-0" />
                <select
                  aria-label={sandboxText('columnsSelectAria', locale)}
                  value={columns}
                  onChange={(e) => setColumns(Number(e.target.value))}
                  className="bg-transparent text-text-primary border-none cursor-pointer text-xs tabular-nums-ui"
                >
                  {[2, 3, 4, 5, 6, 8].map((c) => (
                    <option key={c} value={c} className="bg-bg-surface text-text-primary">
                      {t('sandbox.colsOption', { count: c })}
                    </option>
                  ))}
                </select>
              </div>

              {/* Bookshelf Preview Toggle */}
              <button
                type="button"
                aria-pressed={bookshelfEnabled}
                onClick={() => {
                  const next = !bookshelfEnabled;
                  setBookshelfEnabled(next);
                  if (next) setIsCustomOrder(false);
                }}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 cursor-pointer shrink-0 border ${
                  bookshelfEnabled
                    ? 'bg-purple-600 border-purple-400/50 text-text-primary shadow-xs'
                    : 'bg-bg-raised border-border-default text-text-secondary hover:bg-bg-raised-hover hover:text-text-primary'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                {bookshelfEnabled
                  ? sandboxText('bookshelfOn', locale)
                  : sandboxText('bookshelfOff', locale)}
              </button>

              {bookshelfEnabled && (
                <select
                  aria-label={sandboxText('bookshelfAxisAria', locale)}
                  value={bookshelfAxis}
                  onChange={(e) => setBookshelfAxis(e.target.value as BookshelfAxis)}
                  className="px-2 py-1.5 rounded-lg bg-bg-sunken border border-border-input text-xs text-text-primary cursor-pointer shrink-0"
                >
                  <option value="series" className="bg-bg-surface text-text-primary">
                    {sandboxText('axisSeries', locale)}
                  </option>
                  <option value="author" className="bg-bg-surface text-text-primary">
                    {sandboxText('axisAuthor', locale)}
                  </option>
                  <option value="source_work" className="bg-bg-surface text-text-primary">
                    {sandboxText('axisSourceWork', locale)}
                  </option>
                </select>
              )}

              {/* Custom DnD Reorder Toggle */}
              <button
                type="button"
                aria-pressed={isCustomOrder}
                onClick={() => {
                  const next = !isCustomOrder;
                  setIsCustomOrder(next);
                  if (next) setBookshelfEnabled(false);
                }}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer shrink-0 border ${
                  isCustomOrder
                    ? 'bg-amber-600 border-amber-400/50 text-text-primary shadow-xs'
                    : 'bg-bg-raised border-border-default text-text-secondary hover:bg-bg-raised-hover hover:text-text-primary'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
                {isCustomOrder ? t('sandbox.reordering') : t('sandbox.reorder')}
              </button>

              {/* Selection Mode Toggle */}
              <button
                type="button"
                aria-pressed={selectionMode}
                onClick={() => {
                  setSelectionMode(!selectionMode);
                  if (selectionMode) setSelectedIds(new Set());
                }}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer shrink-0 tabular-nums-ui border ${
                  selectionMode
                    ? 'bg-accent-solid border-accent-border text-text-primary shadow-xs'
                    : 'bg-bg-raised border-border-default text-text-secondary hover:bg-bg-raised-hover hover:text-text-primary'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5 shrink-0" />
                {t('sandbox.selectCount', { count: selectedIds.size })}
              </button>

              {/* Reset / Regenerate Mock Items */}
              <button
                type="button"
                onClick={() => {
                  setItems(generateDummyItems(40));
                  setSelectedIds(new Set());
                }}
                title={t('sandbox.regenerateTitle')}
                aria-label={t('sandbox.regenerateTitle')}
                className="p-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-text-muted hover:text-text-primary transition-colors cursor-pointer shrink-0"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>

            {/* Live Tabular-Nums Counter Strip */}
            <div className="hidden md:flex items-center gap-2 text-[11px] text-text-muted tabular-nums-ui shrink-0">
              <span className="px-2 py-0.5 rounded-full bg-bg-sunken border border-border-subtle text-text-secondary">
                {sandboxText('gridStatsItems', locale, { count: displayItems.length })}
              </span>
              {bookshelfResult && (
                <span className="px-2 py-0.5 rounded-full bg-purple-500/15 border border-purple-500/35 text-purple-300">
                  {sandboxText('gridStatsShelves', locale, {
                    count: bookshelfResult.sections.length,
                  })}
                </span>
              )}
              {selectedIds.size > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-accent-subtle border border-accent-border text-accent-text">
                  {sandboxText('gridStatsSelected', locale, { count: selectedIds.size })}
                </span>
              )}
            </div>
          </div>

          {/* VirtualMediaGrid Container */}
          <main className="flex-1 flex overflow-hidden relative">
            <VirtualMediaGrid
              files={bookshelfResult ? bookshelfResult.orderedFiles : displayItems}
              bookshelfSections={bookshelfResult ? bookshelfResult.sections : null}
              gridMode={gridMode}
              columns={columns}
              onColumnsChange={setColumns}
              selectionMode={selectionMode}
              selectedIds={selectedIds}
              onToggleSelect={handleToggleSelect}
              onSetSelectedIds={setSelectedIds}
              onOpenPreview={(file) => setPreviewItem(file)}
              isCustomOrder={isCustomOrder && !bookshelfEnabled}
              onReorderMedia={handleReorder}
              totalCount={displayItems.length}
            />

            {/* Accessible Mock Preview Dialog (role="dialog", aria-modal="true", Escape close) */}
            {previewItem && (
              <div
                className="absolute inset-0 z-50 bg-black/85 backdrop-blur-xs flex flex-col justify-between"
                role="dialog"
                aria-modal="true"
                aria-labelledby={previewTitleId}
                onClick={(e) => {
                  if (e.target === e.currentTarget) setPreviewItem(null);
                }}
              >
                <div className="p-3 flex items-center justify-between gap-2 border-b border-border-default bg-bg-surface/95">
                  <h2
                    id={previewTitleId}
                    className="text-xs sm:text-sm font-semibold text-text-primary truncate"
                  >
                    {previewItem.original_name || previewItem.filename}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setPreviewItem(null)}
                    className="px-3 py-1 bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-xs rounded-lg text-text-primary font-medium cursor-pointer shrink-0"
                  >
                    {t('sandbox.closeEsc')}
                  </button>
                </div>

                <div className="flex-1 flex items-center justify-center p-4 overflow-hidden">
                  <img
                    src={previewItem._mockThumbUrl || previewItem.thumbnail_path || ''}
                    alt={previewItem.original_name || sandboxText('previewDialogAria', locale)}
                    className="max-h-full max-w-full object-contain rounded-xl shadow-2xl border border-border-default"
                  />
                </div>

                <div className="p-4 bg-bg-surface border-t border-border-default flex items-center justify-between gap-3 flex-wrap text-xs text-text-muted">
                  <div className="flex items-center gap-2 tabular-nums-ui flex-wrap">
                    {previewItem.media_type === 'video' ? (
                      <Film className="w-4 h-4 text-purple-400 shrink-0" />
                    ) : (
                      <ImageIcon className="w-4 h-4 text-accent-text shrink-0" />
                    )}
                    <span className="text-text-secondary font-medium">
                      {previewItem.width} × {previewItem.height}
                    </span>
                    <span aria-hidden="true">•</span>
                    <span>{previewItem.media_type.toUpperCase()}</span>
                    {previewItem.duration > 0 && (
                      <>
                        <span aria-hidden="true">•</span>
                        <span>{Math.round(previewItem.duration)}s</span>
                      </>
                    )}
                    {previewItem.series_name && (
                      <>
                        <span aria-hidden="true">•</span>
                        <span className="text-text-secondary">
                          {previewItem.series_name}
                          {previewItem.volume_number !== null &&
                          previewItem.volume_number !== undefined
                            ? ` (${sandboxText('previewVolumeMeta', locale, {
                                volume: previewItem.volume_number,
                              })})`
                            : ''}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex gap-1.5 flex-wrap">
                    {previewItem.tags.map((tag) => (
                      <span
                        key={tag.id}
                        className="px-2 py-0.5 rounded-full text-[11px] text-text-primary font-medium"
                        style={{ backgroundColor: tag.color }}
                      >
                        #{tag.name}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </main>
        </section>
      )}

      {/* Tab 2: Safe 100%-Mock AI UX Showcase */}
      {activeTab === 'ai' && (
        <section
          id="sandbox-panel-ai"
          role="tabpanel"
          aria-labelledby="sandbox-tab-ai"
          className="flex-1 flex flex-col overflow-hidden"
        >
          <SandboxAiFeaturesPanel />
        </section>
      )}

      {/* Tab 3: Interactive Design System & WCAG 2.2 A11y Matrix */}
      {activeTab === 'tokens' && (
        <section
          id="sandbox-panel-tokens"
          role="tabpanel"
          aria-labelledby="sandbox-tab-tokens"
          className="flex-1 flex flex-col overflow-hidden"
        >
          <SandboxTokensAndA11yPanel />
        </section>
      )}
    </div>
  );
};
