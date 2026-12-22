import React from 'react';
import {
  Menu,
  Search,
  Grid,
  LayoutGrid,
  Upload,
  FolderCog,
  X,
  SlidersHorizontal,
  Lock,
  Layers,
  Tag as TagIcon,
  ArrowLeft,
  ArrowRight,
  PanelLeftOpen,
  Sparkles,
  ArrowDownUp,
  Clock,
  Shuffle,
  RefreshCw,
  BookOpen,
  Settings,
} from 'lucide-react';
import type { SearchQueryState, TagItem } from '../../types.ts';
import type { AppActivePage } from '../../hooks/useNavigationHistory.ts';
import { AiSearchInputBox } from '../AiSearchInputBox.tsx';

export interface GalleryTopHeaderProps {
  isCompactViewport: boolean;
  isSidebarCollapsedDesktop: boolean;
  onOpenMobileSidebar: () => void;
  onExpandDesktopSidebar: () => void;
  navHistoryMeta: { index: number; length: number };
  activePage: AppActivePage;
  hasPreviewOpen: boolean;
  isFolderModalOpen: boolean;
  onNavigateBack: () => void;
  onNavigateForward: () => void;
  isAiTextSearchMode: boolean;
  onToggleAiTextSearchMode: () => void;
  aiSearchInputId: string;
  normalSearchInputId: string;
  aiSearchInput: string;
  onChangeAiSearchInput: (next: string) => void;
  onRunAiNaturalLanguageSearch: (q: string) => void;
  onClearAiSearchInput: () => void;
  isAiTextSearching: boolean;
  tags: TagItem[];
  lastAiCompositionEndAtRef: React.MutableRefObject<number | null>;
  query: SearchQueryState;
  setQuery: React.Dispatch<React.SetStateAction<SearchQueryState>>;
  setActivePage: React.Dispatch<React.SetStateAction<AppActivePage>>;
  onOpenDuplicateModal: () => void;
  gridMode: 'square' | 'aspect';
  onGridModeChange: (mode: 'square' | 'aspect') => void;
  columns: number;
  onColumnsChange: (cols: number) => void;
  onReshuffle: () => void;
  isBookshelfMode: boolean;
  setIsBookshelfMode: React.Dispatch<React.SetStateAction<boolean>>;
  onOpenUploadModal: () => void;
  onOpenFolderModal: () => void;
  onOpenViewerSettings?: (tab?: 'gestures' | 'shortcuts' | 'ai') => void;
  authEnabled: boolean;
  onLogout: () => void;
}

export const GalleryTopHeader = React.memo<GalleryTopHeaderProps>(function GalleryTopHeader({
  isCompactViewport,
  isSidebarCollapsedDesktop,
  onOpenMobileSidebar,
  onExpandDesktopSidebar,
  navHistoryMeta,
  activePage,
  hasPreviewOpen,
  isFolderModalOpen,
  onNavigateBack,
  onNavigateForward,
  isAiTextSearchMode,
  onToggleAiTextSearchMode,
  aiSearchInputId,
  normalSearchInputId,
  aiSearchInput,
  onChangeAiSearchInput,
  onRunAiNaturalLanguageSearch,
  onClearAiSearchInput,
  isAiTextSearching,
  tags,
  lastAiCompositionEndAtRef,
  query,
  setQuery,
  setActivePage,
  onOpenDuplicateModal,
  gridMode,
  onGridModeChange,
  columns,
  onColumnsChange,
  onReshuffle,
  isBookshelfMode,
  setIsBookshelfMode,
  onOpenUploadModal,
  onOpenFolderModal,
  onOpenViewerSettings,
  authEnabled,
  onLogout,
}) {
  return (
    <header className="w-full max-w-full min-h-14 py-2 px-3 sm:px-4 pt-safe bg-bg-surface border-b border-border-subtle flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2 shrink-0">
      {/* Left: Hamburger / Sidebar Expand + History Back/Forward + Search Input */}
      <div className="flex items-center gap-2 w-full lg:w-auto lg:flex-1 lg:max-w-lg min-w-0">
        {isCompactViewport && (
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            aria-label="メニューとタグツリーを開く"
            title="メニュー・タグツリーを開く"
            className="p-2 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-primary border border-border-default transition-colors shrink-0 cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>
        )}

        {!isCompactViewport && isSidebarCollapsedDesktop && (
          <button
            type="button"
            onClick={onExpandDesktopSidebar}
            aria-label="左サイドバーを展開する"
            title="左サイドバーを展開する"
            className="flex p-2 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-primary border border-border-default transition-colors shrink-0 cursor-pointer"
          >
            <PanelLeftOpen className="w-4 h-4 text-accent-text" />
          </button>
        )}

        {/* In-App History Back / Forward Buttons (Synced with Mouse Side Buttons) */}
        <div className="flex items-center rounded-lg bg-bg-sunken border border-border-default p-0.5 shrink-0">
          <button
            type="button"
            onClick={onNavigateBack}
            disabled={
              navHistoryMeta.index <= 0 &&
              activePage === 'gallery' &&
              !hasPreviewOpen &&
              !isFolderModalOpen
            }
            aria-label="前の画面・検索条件に戻る"
            title="前の画面・検索条件に戻る（マウスのサイドボタン「戻る」でも操作可能）"
            className="p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-bg-raised-hover disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onNavigateForward}
            disabled={navHistoryMeta.index >= navHistoryMeta.length - 1}
            aria-label="次の画面・検索条件に進む"
            title="次の画面・検索条件に進む（マウスのサイドボタン「進む」でも操作可能）"
            className="p-1.5 rounded-md text-text-secondary hover:text-text-primary hover:bg-bg-raised-hover disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <search className="flex-1 min-w-0 flex items-center gap-1.5">
          <button
            type="button"
            aria-pressed={isAiTextSearchMode}
            onClick={onToggleAiTextSearchMode}
            title={
              isAiTextSearchMode
                ? 'AI概念検索モード ON（クリックで通常のファイル名検索に戻す）'
                : 'CLIP AI概念・自然言語検索に切り替え（タグ未設定の画像も特徴・構図で検索可能）'
            }
            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 shrink-0 transition-colors cursor-pointer border ${
              isAiTextSearchMode
                ? 'bg-violet-600 hover:bg-violet-500 text-white border-violet-400/60 shadow-sm'
                : 'bg-bg-raised hover:bg-bg-raised-hover text-violet-300 border-border-default'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">AI検索</span>
          </button>

          {isAiTextSearchMode ? (
            <AiSearchInputBox
              inputId={aiSearchInputId}
              value={aiSearchInput}
              onChange={onChangeAiSearchInput}
              onSearch={onRunAiNaturalLanguageSearch}
              onClear={onClearAiSearchInput}
              isSearching={isAiTextSearching}
              tags={tags}
              compositionEndAtRef={lastAiCompositionEndAtRef}
            />
          ) : (
            <div className="relative flex-1 min-w-0">
              <label htmlFor={normalSearchInputId} className="sr-only">
                ファイル名・パス・メモで検索
              </label>
              <Search className="w-4 h-4 text-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id={normalSearchInputId}
                name="search"
                type="search"
                value={query.searchText}
                onChange={(e) => {
                  setActivePage('gallery');
                  setQuery((prev) => ({ ...prev, searchText: e.target.value }));
                }}
                enterKeyHint="search"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="ファイル名・パス・メモで検索…"
                className="w-full pl-9 pr-7 py-1.5 rounded-lg bg-bg-sunken border border-border-input text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid transition-colors"
              />
              {query.searchText && (
                <button
                  type="button"
                  aria-label="検索文字をクリア"
                  onClick={() => setQuery((prev) => ({ ...prev, searchText: '' }))}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </search>
      </div>

      {/* Right: Grouped Actions & View Tools */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap lg:flex-nowrap items-stretch sm:items-center gap-2 w-full lg:w-auto lg:justify-end min-w-0">
        {/* Scrollable View & Sort Toolbar (keeps mobile/iPad header to 1 compact scrollable row) */}
        <div className="flex items-center gap-1.5 overflow-x-auto flex-nowrap scrollbar-none min-w-0 pb-0.5 sm:pb-0">
          {activePage !== 'gallery' ? (
            <button
              type="button"
              onClick={() => setActivePage('gallery')}
              className="px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 bg-purple-600 hover:bg-purple-500 text-white shadow-sm transition-colors shrink-0 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>ギャラリーへ戻る</span>
            </button>
          ) : (
            (isCompactViewport || isSidebarCollapsedDesktop) && (
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setActivePage('tag-manager')}
                  title="タグ管理画面"
                  aria-label="タグ管理画面"
                  className="px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary border border-border-default transition-colors shrink-0 cursor-pointer"
                >
                  <TagIcon className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                  <span className="hidden sm:inline">タグ管理</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenDuplicateModal}
                  title="重複・類似整理"
                  aria-label="重複・類似整理"
                  className="px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary border border-border-default transition-colors shrink-0 cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="hidden sm:inline">重複整理</span>
                </button>
                {onOpenViewerSettings && (
                  <button
                    type="button"
                    onClick={() => onOpenViewerSettings('ai')}
                    title="AI分析・モデル設定（排他カテゴリ・SigLIP 2・WD-EVA02事前計算）"
                    aria-label="AI分析・モデル設定を開く"
                    className="px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 bg-bg-raised hover:bg-violet-600/25 text-violet-300 hover:text-white border border-violet-500/35 transition-colors shrink-0 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                    <span className="hidden sm:inline">AI分析</span>
                  </button>
                )}
              </div>
            )
          )}

        {/* 1-Tap Grid Mode Toggle */}
        <div className="flex items-center rounded-lg bg-bg-sunken border border-border-default p-0.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActivePage('gallery');
              onGridModeChange('square');
            }}
            aria-pressed={gridMode === 'square'}
            title="正方形モード (グリッド統一)"
            className={`px-2 sm:px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors shrink-0 cursor-pointer ${
              gridMode === 'square'
                ? 'bg-accent-solid text-white shadow-xs'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            <Grid className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">正方形</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActivePage('gallery');
              onGridModeChange('aspect');
            }}
            aria-pressed={gridMode === 'aspect'}
            title="元比率維持モード (オリジナル比率)"
            className={`px-2 sm:px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors shrink-0 cursor-pointer ${
              gridMode === 'aspect'
                ? 'bg-accent-solid text-white shadow-xs'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">元比率</span>
          </button>
        </div>

        {/* Thumbnail Size / Column Count Slider */}
        <div
          className="flex items-center gap-1.5 sm:gap-2 px-2 sm:px-2.5 py-1 rounded-lg bg-bg-sunken border border-border-default shrink-0"
          title="1列あたりの表示枚数 (iPadでは2本指ピンチでも変更可能)"
        >
          <SlidersHorizontal className="w-3.5 h-3.5 text-text-muted hidden sm:inline shrink-0" />
          <input
            type="range"
            min={2}
            max={10}
            value={columns}
            aria-label="1列あたりの表示枚数"
            onChange={(e) => {
              onColumnsChange(Number(e.target.value));
            }}
            className="w-14 sm:w-20 accent-blue-500 cursor-pointer"
          />
          <span className="text-[11px] font-mono tabular-nums-ui text-text-secondary w-7 text-right shrink-0">
            {columns}列
          </span>
        </div>

        {/* Unified Sort & View Toggle Bar */}
        <div className="flex flex-nowrap items-center rounded-lg bg-bg-sunken border border-border-default p-0.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setActivePage('gallery');
              setQuery((prev) => ({ ...prev, sortBy: 'custom', sortOrder: 'asc' }));
            }}
            aria-pressed={query.sortBy === 'custom'}
            title="カスタム手動順（ドラッグで自由に並び替え可能）"
            className={`px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
              query.sortBy === 'custom'
                ? 'bg-accent-solid text-white shadow-xs'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            <ArrowDownUp className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">手動</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActivePage('gallery');
              setQuery((prev) => ({
                ...prev,
                sortBy: 'taken_at',
                sortOrder:
                  prev.sortBy === 'taken_at' && prev.sortOrder === 'desc' ? 'asc' : 'desc',
              }));
            }}
            aria-pressed={query.sortBy === 'taken_at'}
            title="日時順（クリックで新しい順⇔古い順を切替）"
            className={`px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
              query.sortBy === 'taken_at'
                ? 'bg-accent-solid text-white shadow-xs'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">
              {query.sortBy === 'taken_at' && query.sortOrder === 'asc' ? '古い順' : '日時'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActivePage('gallery');
              if (query.sortBy === 'random') {
                onReshuffle();
              } else {
                setQuery((prev) => ({ ...prev, sortBy: 'random', sortOrder: 'desc' }));
              }
            }}
            aria-pressed={query.sortBy === 'random'}
            title={query.sortBy === 'random' ? 'クリックで再シャッフル' : 'ランダム順（シャッフル）で表示'}
            className={`px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer shrink-0 ${
              query.sortBy === 'random'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            {query.sortBy === 'random' ? (
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Shuffle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="hidden sm:inline">
              {query.sortBy === 'random' ? 'シャッフル' : 'ランダム'}
            </span>
          </button>

          {/* Compact Detail Sort Selector */}
          <select
            value={`${query.sortBy}:${query.sortOrder}`}
            aria-label="その他の並び替え基準"
            onChange={(e) => {
              const [sortBy, sortOrder] = e.target.value.split(':') as [
                SearchQueryState['sortBy'],
                SearchQueryState['sortOrder']
              ];
              setActivePage('gallery');
              setQuery((prev) => ({ ...prev, sortBy, sortOrder }));
              if (sortBy === 'random') {
                onReshuffle();
              }
            }}
            title="その他の並び替え基準（評価・サイズ・ファイル名など）"
            className={`ml-0.5 pl-1.5 pr-1 py-1 rounded-md text-[11px] border-s border-border-default bg-transparent focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 cursor-pointer shrink-0 ${
              query.sortBy !== 'custom' &&
              query.sortBy !== 'taken_at' &&
              query.sortBy !== 'random'
                ? 'text-accent-text font-bold'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            <option value="taken_at:desc" className="bg-bg-raised text-text-primary">
              📅 新しい順
            </option>
            <option value="taken_at:asc" className="bg-bg-raised text-text-primary">
              📅 古い順
            </option>
            <option value="random:desc" className="bg-bg-raised text-text-primary">
              🔀 ランダム
            </option>
            <option value="custom:asc" className="bg-bg-raised text-text-primary">
              ↕ 手動順
            </option>
            <option value="file_size:desc" className="bg-bg-raised text-text-primary">
              💾 サイズ順
            </option>
            <option value="filename:asc" className="bg-bg-raised text-text-primary">
              🔤 名前順
            </option>
          </select>

          {/* 差分・シリーズスタック束ねトグル */}
          <button
            type="button"
            onClick={() => {
              setActivePage('gallery');
              setQuery((prev) => ({
                ...prev,
                collapseStacks: prev.collapseStacks === false ? true : false,
              }));
            }}
            aria-pressed={query.collapseStacks !== false}
            title={
              query.collapseStacks !== false
                ? '⧉ 差分を束ねる: ON（代表カバー1枚のみ表示・クリックで全展開）'
                : '⧉ 差分を束ねる: OFF（全メディアをフラットに全展開中・クリックで束ねる）'
            }
            className={`ml-0.5 px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer shrink-0 border-s border-border-default ${
              query.collapseStacks !== false
                ? 'bg-indigo-500/25 text-indigo-200 font-bold shadow-xs'
                : 'text-text-secondary hover:text-indigo-300'
            }`}
          >
            <Layers
              className={`w-3.5 h-3.5 shrink-0 ${
                query.collapseStacks !== false ? 'text-indigo-300' : 'text-text-muted'
              }`}
            />
            <span className="hidden sm:inline">
              {query.collapseStacks !== false ? '⧉束ねる' : '⧉全展開'}
            </span>
          </button>

          {/* スマート本棚モードトグル */}
          <button
            type="button"
            onClick={() => {
              setActivePage('gallery');
              setIsBookshelfMode((v) => !v);
            }}
            aria-pressed={isBookshelfMode}
            title={
              isBookshelfMode
                ? '📚 スマート本棚表示: ON（作者/原作/シリーズ見出し＋巻数順で整理中・クリックで解除）'
                : '📚 スマート本棚表示に切り替え（作者/原作/シリーズ＋巻数順＋見出し区切り）'
            }
            className={`ml-0.5 px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1 transition-colors cursor-pointer shrink-0 border-s border-border-default ${
              isBookshelfMode
                ? 'bg-rose-500/25 text-rose-200 font-bold shadow-xs'
                : 'text-text-secondary hover:text-rose-300'
            }`}
          >
            <BookOpen
              className={`w-3.5 h-3.5 shrink-0 ${
                isBookshelfMode ? 'text-rose-400' : 'text-text-muted'
              }`}
            />
            <span className="hidden sm:inline">本棚</span>
          </button>
        </div>
        </div>

        {/* Primary & Utility Action Cluster */}
        <div className="flex items-center justify-end gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onOpenUploadModal}
            aria-label="メディアを追加"
            className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs shrink-0 transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span>追加</span>
          </button>

          {onOpenViewerSettings && (
            <button
              type="button"
              onClick={() => onOpenViewerSettings('gestures')}
              aria-label="設定（操作・ショートカット・AI分析）"
              title="設定（操作・ショートカット・AI分析モデル・排他カテゴリ）"
              className="p-2 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary border border-border-default transition-colors shrink-0 cursor-pointer"
            >
              <Settings className="w-4 h-4 shrink-0" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenFolderModal}
            aria-label="監視フォルダ・保守診断・バックアップを開く"
            title="監視フォルダ・保守診断・バックアップ管理"
            className="p-2 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary border border-border-default transition-colors shrink-0 cursor-pointer"
          >
            <FolderCog className="w-4 h-4 shrink-0" />
          </button>

          {authEnabled && (
            <button
              type="button"
              onClick={onLogout}
              aria-label="画面をロックしてログアウト"
              title="画面をロック (ログアウト)"
              className="p-2 rounded-lg bg-bg-raised hover:bg-rose-500/20 text-text-secondary hover:text-rose-300 border border-border-default transition-colors shrink-0 cursor-pointer"
            >
              <Lock className="w-4 h-4 shrink-0" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
});
