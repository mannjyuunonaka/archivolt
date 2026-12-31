import React from 'react';
import {
  Search,
  CheckSquare,
  Square,
  BookmarkPlus,
  X,
  GitBranch,
  Trash2,
  RotateCcw,
  Layers,
  ChevronDown,
  Plus,
  Sparkles,
  Star,
  FileText,
  BookOpen,
} from 'lucide-react';
import type {
  BookshelfAxis,
  BookshelfGroupSort,
  MediaFileItem,
  SearchQueryState,
  TagItem,
} from '../../types.ts';
import type { AppActivePage } from '../../hooks/useNavigationHistory.ts';
import { isLightColor, getColorVisibilityClass } from '../../constants/tagColors.ts';
import { useI18n } from '../../i18n/index.ts';

export interface SubBarTagContextMenuState {
  mouseX: number;
  mouseY: number;
  tag: TagItem;
  mode: 'include' | 'exclude';
}

export interface GalleryFilterSubBarProps {
  activePage: AppActivePage;
  setActivePage: React.Dispatch<React.SetStateAction<AppActivePage>>;
  query: SearchQueryState;
  setQuery: React.Dispatch<React.SetStateAction<SearchQueryState>>;
  isSearchMode: boolean;
  setIsSearchModeExplicit: React.Dispatch<React.SetStateAction<boolean>>;
  isGlobalTagPickerOpen: boolean;
  setIsGlobalTagPickerOpen: React.Dispatch<React.SetStateAction<boolean>>;
  globalTagPickerSearch: string;
  setGlobalTagPickerSearch: React.Dispatch<React.SetStateAction<string>>;
  filteredTagsForPicker: TagItem[];
  relatedTagCounts: Map<number, number>;
  tags: TagItem[];
  tagMap: Map<number, TagItem>;
  activeAddTagMenuId: number | null;
  setActiveAddTagMenuId: React.Dispatch<React.SetStateAction<number | null>>;
  onToggleIncludeTag: (tagId: number, append?: boolean) => void;
  onToggleExcludeTag: (tagId: number) => void;
  setSubBarTagContextMenu: React.Dispatch<React.SetStateAction<SubBarTagContextMenuState | null>>;
  isBookshelfMode: boolean;
  setIsBookshelfMode: React.Dispatch<React.SetStateAction<boolean>>;
  bookshelfAxis: BookshelfAxis;
  setBookshelfAxis: React.Dispatch<React.SetStateAction<BookshelfAxis>>;
  bookshelfGroupSort: BookshelfGroupSort;
  setBookshelfGroupSort: React.Dispatch<React.SetStateAction<BookshelfGroupSort>>;
  bookshelfAxisTopItems: Array<{ name: string; count: number }>;
  hasActiveTagFilters: boolean;
  onResetLibraryView: () => void;
  onOpenSaveSmartModal: () => void;
  files: MediaFileItem[];
  selectedCount: number;
  selectionMode: boolean;
  setSelectionMode: React.Dispatch<React.SetStateAction<boolean>>;
  isAllSelected: boolean;
  onClearSelection: () => void;
  onToggleSelectAll: () => void;
  visibleRange: { start: number; end: number };
  showRelatedTagsBar: boolean;
  relatedTags: Array<{ tag: TagItem; count: number }>;
  onRestoreAllTrash: () => Promise<void>;
  onEmptyTrashAll: () => Promise<void>;
}

export const GalleryFilterSubBar = React.memo<GalleryFilterSubBarProps>(function GalleryFilterSubBar({
  activePage,
  setActivePage,
  query,
  setQuery,
  isSearchMode,
  setIsSearchModeExplicit,
  isGlobalTagPickerOpen,
  setIsGlobalTagPickerOpen,
  globalTagPickerSearch,
  setGlobalTagPickerSearch,
  filteredTagsForPicker,
  relatedTagCounts,
  tags,
  tagMap,
  activeAddTagMenuId,
  setActiveAddTagMenuId,
  onToggleIncludeTag,
  onToggleExcludeTag,
  setSubBarTagContextMenu,
  isBookshelfMode,
  setIsBookshelfMode,
  bookshelfAxis,
  setBookshelfAxis,
  bookshelfGroupSort,
  setBookshelfGroupSort,
  bookshelfAxisTopItems,
  hasActiveTagFilters,
  onResetLibraryView,
  onOpenSaveSmartModal,
  files,
  selectedCount,
  selectionMode,
  setSelectionMode,
  isAllSelected,
  onClearSelection,
  onToggleSelectAll,
  visibleRange,
  showRelatedTagsBar,
  relatedTags,
  onRestoreAllTrash,
  onEmptyTrashAll,
}) {
  const { t, intlLocale } = useI18n();
  return (
    <>
      <div className="bg-bg-sunken border-b border-border-subtle text-xs">
        <div className="px-3 sm:px-4 py-1.5 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            {/* お気に入り最上位優先トグル（全デバイス常時表示・AND/ORの左隣） */}
            <button
              type="button"
              onClick={() => {
                setActivePage('gallery');
                setQuery((prev) => ({ ...prev, favoriteFirst: !prev.favoriteFirst }));
              }}
              aria-pressed={Boolean(query.favoriteFirst)}
              aria-label={
                query.favoriteFirst
                  ? t('subbar.favFirstOffAria')
                  : t('subbar.favFirstOnAria')
              }
              title={
                query.favoriteFirst
                  ? t('subbar.favFirstOnTitle')
                  : t('subbar.favFirstOffTitle')
              }
              className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center justify-center gap-1 border transition-colors cursor-pointer shrink-0 min-h-[26px] ${
                query.favoriteFirst
                  ? 'bg-amber-500/20 text-amber-200 border-amber-400/50 shadow-xs'
                  : 'bg-bg-surface hover:bg-bg-raised-hover text-text-secondary hover:text-amber-300 border-border-default'
              }`}
            >
              <Star
                className={`w-3.5 h-3.5 shrink-0 ${
                  query.favoriteFirst ? 'text-amber-400 fill-amber-400' : 'text-text-muted'
                }`}
              />
              <span className="hidden sm:inline">
                {query.favoriteFirst ? t('subbar.favFirstOn') : t('subbar.favFirstOff')}
              </span>
            </button>

            {/* AND / OR Mode Switch */}
            {!isSearchMode && query.includeTagIds.length === 1 && query.excludeTagIds.length === 0 ? (
              <div className="flex items-center rounded-md bg-bg-surface border border-border-default p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setQuery((p) => ({ ...p, includeMode: 'AND' }));
                    setIsSearchModeExplicit(true);
                  }}
                  title={t('subbar.addAndTitle')}
                  className="px-2 py-0.5 rounded text-[11px] font-bold text-blue-300 hover:text-white hover:bg-accent-solid transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <span>+AND</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuery((p) => ({ ...p, includeMode: 'OR' }));
                    setIsSearchModeExplicit(true);
                  }}
                  title={t('subbar.addOrTitle')}
                  className="px-2 py-0.5 rounded text-[11px] font-bold text-purple-300 hover:text-white hover:bg-purple-600 transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <span>+OR</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center rounded-md bg-bg-surface border border-border-default p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setQuery((p) => ({ ...p, includeMode: 'AND' }));
                    setIsSearchModeExplicit(true);
                  }}
                  aria-pressed={query.includeMode === 'AND'}
                  className={`px-2 py-0.5 rounded text-[11px] font-bold transition-colors cursor-pointer ${
                    query.includeMode === 'AND'
                      ? 'bg-accent-solid text-white'
                      : 'text-text-secondary hover:text-text-primary'
                  }`}
                >
                  AND
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setQuery((p) => ({ ...p, includeMode: 'OR' }));
                    setIsSearchModeExplicit(true);
                  }}
                  aria-pressed={query.includeMode === 'OR'}
                  className={`px-2 py-0.5 rounded text-[11px] font-bold transition-colors cursor-pointer ${
                    query.includeMode === 'OR'
                      ? 'bg-purple-600 text-white'
                      : 'text-text-secondary hover:text-text-primary'
                  }`}
                >
                  OR
                </button>
              </div>
            )}

            {/* Recursive Tag Inheritance / Direct Unclassified Toggle */}
            <button
              type="button"
              aria-pressed={!query.recursive}
              onClick={() => setQuery((p) => ({ ...p, recursive: !p.recursive }))}
              title={
                query.recursive
                  ? t('subbar.recursiveOnTitle')
                  : t('subbar.recursiveOffTitle')
              }
              className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 border transition-colors cursor-pointer ${
                query.recursive
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                  : 'bg-amber-500/20 text-amber-200 border-amber-400/50 shadow-xs'
              }`}
            >
              <GitBranch className="w-3 h-3" />
              <span>{query.recursive ? t('subbar.recursiveOn') : t('subbar.recursiveOff')}</span>
            </button>

            {/* Global Tag Picker */}
            <div className="relative">
              <button
                type="button"
                aria-expanded={isGlobalTagPickerOpen}
                onClick={(e) => {
                  e.stopPropagation();
                  setIsGlobalTagPickerOpen((v) => !v);
                }}
                title={t('subbar.addTagFilterTitle')}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 border transition-colors cursor-pointer ${
                  isGlobalTagPickerOpen
                    ? 'bg-accent-solid text-white border-accent-solid shadow-xs'
                    : 'bg-bg-raised hover:bg-bg-raised-hover text-text-primary border-border-default'
                }`}
              >
                <Plus className="w-3 h-3 text-accent-text" />
                <span>{t('subbar.addTagFilter')}</span>
              </button>

              {isGlobalTagPickerOpen && (
                <div
                  className="absolute top-full left-0 mt-1.5 z-50 bg-bg-raised border border-border-strong rounded-xl shadow-2xl p-2.5 w-64 text-xs text-text-primary"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="relative mb-2">
                    <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      aria-label={t('subbar.searchFilterTagAria')}
                      value={globalTagPickerSearch}
                      onChange={(e) => setGlobalTagPickerSearch(e.target.value)}
                      placeholder={t('subbar.searchFilterTagPlaceholder')}
                      autoFocus
                      className="w-full pl-8 pr-2 py-1 text-xs rounded-lg bg-bg-sunken border border-border-input text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid"
                    />
                  </div>
                  <div className="max-h-56 overflow-y-auto overscroll-y-contain space-y-0.5 pr-0.5 custom-scrollbar">
                    {filteredTagsForPicker.length === 0 ? (
                      <div className="text-[11px] text-text-muted py-2 text-center">
                        {t('subbar.noMatchingTags')}
                      </div>
                    ) : (
                      filteredTagsForPicker.map((tagItem) => {
                        const count = relatedTagCounts.get(tagItem.id);
                        return (
                          <button
                            key={tagItem.id}
                            type="button"
                            onClick={() => {
                              onToggleIncludeTag(tagItem.id, true);
                              setIsGlobalTagPickerOpen(false);
                              setGlobalTagPickerSearch('');
                            }}
                            className="w-full text-left px-2 py-1.5 rounded-lg hover:bg-accent-subtle text-text-primary flex items-center justify-between text-xs transition-colors cursor-pointer"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 shadow-xs ${getColorVisibilityClass(
                                  tagItem.color
                                )}`}
                                style={{ backgroundColor: tagItem.color }}
                              />
                              <span className="truncate font-medium">#{tagItem.name}</span>
                            </div>
                            {count !== undefined && count > 0 && (
                              <span className="text-[10px] text-accent-text font-mono tabular-nums-ui">
                                {t('tagMenu.count', { count })}
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Clean Included Tag Badges */}
            {query.includeTagIds.map((tid) => {
              const tagItem = tagMap.get(tid);
              if (!tagItem) return null;
              const childTags = tags.filter(
                (child) => child.parent_id === tagItem.id && !query.includeTagIds.includes(child.id)
              );
              const lightBg = isLightColor(tagItem.color);

              return (
                <div
                  key={`inc-${tid}`}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setSubBarTagContextMenu({
                      mouseX: e.clientX,
                      mouseY: e.clientY,
                      tag: tagItem,
                      mode: 'include',
                    });
                  }}
                  title={t('subbar.includeTagChipTitle', { name: tagItem.name })}
                  className={`pl-2.5 pr-1 py-0.5 rounded-lg text-xs font-bold flex items-center gap-1 shadow-sm transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] relative select-none cursor-context-menu ${getColorVisibilityClass(
                    tagItem.color
                  )}`}
                  style={{
                    backgroundColor: tagItem.color,
                    color: lightBg ? '#09090b' : '#ffffff',
                  }}
                >
                  <span>+#{tagItem.name}</span>

                  {childTags.length > 0 && (
                    <div className="relative">
                      <button
                        type="button"
                        aria-label={t('subbar.addChildTagAria', { name: tagItem.name })}
                        aria-expanded={activeAddTagMenuId === tagItem.id}
                        title={t('subbar.addChildTagTitle', { name: tagItem.name })}
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveAddTagMenuId((prev) => (prev === tagItem.id ? null : tagItem.id));
                        }}
                        className={`p-0.5 rounded transition-colors cursor-pointer ${
                          activeAddTagMenuId === tagItem.id
                            ? 'bg-black/40 text-white'
                            : 'hover:bg-black/25 opacity-80 hover:opacity-100'
                        }`}
                      >
                        <ChevronDown className="w-3 h-3" />
                      </button>

                      {activeAddTagMenuId === tagItem.id && (
                        <div
                          className="absolute top-full left-0 mt-1.5 z-50 bg-bg-raised border border-border-strong rounded-xl shadow-2xl p-2 min-w-[190px] max-w-[270px] text-xs text-text-primary font-normal"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center justify-between pb-1 mb-1 border-b border-border-subtle">
                            <span className="text-[10px] font-semibold text-text-secondary">
                              {t('subbar.addChildHeader', { mode: query.includeMode })}
                            </span>
                            <button
                              type="button"
                              aria-label={t('subbar.closeChildMenu')}
                              onClick={() => setActiveAddTagMenuId(null)}
                              className="p-0.5 text-text-muted hover:text-text-primary cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                          <div className="max-h-48 overflow-y-auto overscroll-y-contain space-y-0.5 pr-0.5 custom-scrollbar">
                            {childTags.map((child) => (
                              <button
                                key={child.id}
                                type="button"
                                onClick={() => {
                                  onToggleIncludeTag(child.id, true);
                                  setActiveAddTagMenuId(null);
                                }}
                                className="w-full text-left px-2 py-1 rounded-lg hover:bg-accent-subtle text-text-primary flex items-center gap-2 text-xs transition-colors cursor-pointer"
                              >
                                <span
                                  className="w-2 h-2 rounded-full shrink-0 shadow-xs"
                                  style={{ backgroundColor: child.color }}
                                />
                                <span className="truncate">#{child.name}</span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    aria-label={t('subbar.removeIncludeAria', { name: tagItem.name })}
                    title={t('subbar.removeIncludeTitle')}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleIncludeTag(tid);
                    }}
                    className="p-0.5 rounded hover:bg-black/25 opacity-75 hover:opacity-100 transition-opacity cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}

            {/* Clean Excluded (NOT) Tag Badges */}
            {query.excludeTagIds.map((tid) => {
              const tagItem = tagMap.get(tid);
              if (!tagItem) return null;
              return (
                <div
                  key={`exc-${tid}`}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setSubBarTagContextMenu({
                      mouseX: e.clientX,
                      mouseY: e.clientY,
                      tag: tagItem,
                      mode: 'exclude',
                    });
                  }}
                  title={t('subbar.excludeTagChipTitle', { name: tagItem.name })}
                  className="pl-2.5 pr-1 py-0.5 rounded-lg text-xs font-bold bg-rose-600 text-white flex items-center gap-1 shadow-sm select-none cursor-context-menu"
                >
                  <span>NOT #{tagItem.name}</span>
                  <button
                    type="button"
                    aria-label={t('subbar.removeExcludeAria', { name: tagItem.name })}
                    title={t('subbar.removeExcludeTitle')}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleExcludeTag(tid);
                    }}
                    className="p-0.5 rounded hover:bg-black/25 opacity-80 hover:opacity-100 transition-opacity cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}

            {query.untaggedOnly && (
              <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-amber-500/20 text-amber-300 border border-amber-500/40">
                {t('subbar.untaggedOnly')}
              </span>
            )}

            {query.favoriteOnly && (
              <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1.5 shadow-xs">
                <Star className="w-3 h-3 text-amber-400 fill-amber-400" />
                <span>{t('subbar.favorite')}</span>
                <button
                  type="button"
                  aria-label={t('subbar.clearFavFilter')}
                  onClick={() => setQuery((prev) => ({ ...prev, favoriteOnly: false }))}
                  className="p-0.5 rounded hover:bg-amber-500/40 text-amber-300 hover:text-white transition-colors cursor-pointer"
                  title={t('subbar.clearFavFilter')}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {query.collapseStacks === false && (
              <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-indigo-500/20 text-indigo-200 border border-indigo-500/40 flex items-center gap-1.5 shadow-xs">
                <Layers className="w-3 h-3 text-indigo-300" />
                <span>{t('subbar.stacksExpanded')}</span>
                <button
                  type="button"
                  aria-label={t('subbar.collapseStacksAria')}
                  onClick={() => setQuery((prev) => ({ ...prev, collapseStacks: true }))}
                  className="p-0.5 rounded hover:bg-indigo-500/40 text-indigo-200 hover:text-white transition-colors cursor-pointer"
                  title={t('subbar.collapseStacksAria')}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {query.mediaType === 'animation' && (
              <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 flex items-center gap-1.5 shadow-xs">
                <Sparkles className="w-3 h-3 text-emerald-400" />
                <span>{t('subbar.animated')}</span>
                <button
                  type="button"
                  aria-label={t('subbar.clearAnimFilter')}
                  onClick={() => setQuery((prev) => ({ ...prev, mediaType: 'all' }))}
                  className="p-0.5 rounded hover:bg-emerald-500/40 text-emerald-300 hover:text-white transition-colors cursor-pointer"
                  title={t('subbar.clearAnimFilter')}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {query.mediaType === 'pdf' && (
              <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-rose-500/20 text-rose-200 border border-rose-500/40 flex items-center gap-1.5 shadow-xs">
                <FileText className="w-3 h-3 text-rose-400" />
                <span>{t('subbar.pdfShelf')}</span>
                <button
                  type="button"
                  aria-label={t('subbar.closePdfShelf')}
                  onClick={() => {
                    setIsBookshelfMode(false);
                    setQuery((prev) => ({ ...prev, mediaType: 'all' }));
                  }}
                  className="p-0.5 rounded hover:bg-rose-500/40 text-rose-200 hover:text-white transition-colors cursor-pointer"
                  title={t('subbar.closePdfShelf')}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {query.author && (
              <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-sky-500/20 text-sky-200 border border-sky-500/40 flex items-center gap-1.5 shadow-xs">
                <span>{t('subbar.authorBadge', { name: query.author })}</span>
                <button
                  type="button"
                  aria-label={t('subbar.clearAuthor')}
                  onClick={() => setQuery((prev) => ({ ...prev, author: null }))}
                  className="p-0.5 rounded hover:bg-sky-500/40 text-sky-200 hover:text-white cursor-pointer"
                  title={t('subbar.clearAuthor')}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {query.sourceWork && (
              <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-purple-500/20 text-purple-200 border border-purple-500/40 flex items-center gap-1.5 shadow-xs">
                <span>{t('subbar.sourceBadge', { name: query.sourceWork })}</span>
                <button
                  type="button"
                  aria-label={t('subbar.clearSource')}
                  onClick={() => setQuery((prev) => ({ ...prev, sourceWork: null }))}
                  className="p-0.5 rounded hover:bg-purple-500/40 text-purple-200 hover:text-white cursor-pointer"
                  title={t('subbar.clearSource')}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {query.seriesName && (
              <span className="px-2.5 py-0.5 rounded-md text-[11px] font-bold bg-rose-500/20 text-rose-200 border border-rose-500/40 flex items-center gap-1.5 shadow-xs">
                <span>{t('subbar.seriesBadge', { name: query.seriesName })}</span>
                <button
                  type="button"
                  aria-label={t('subbar.clearSeries')}
                  onClick={() => setQuery((prev) => ({ ...prev, seriesName: null }))}
                  className="p-0.5 rounded hover:bg-rose-500/40 text-rose-200 hover:text-white cursor-pointer"
                  title={t('subbar.clearSeries')}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {hasActiveTagFilters && (
              <button
                type="button"
                onClick={onResetLibraryView}
                className="text-[11px] text-text-secondary hover:text-text-primary underline ml-1 cursor-pointer"
              >
                {t('common.clear')}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto shrink-0">
            {hasActiveTagFilters && !query.isDeleted && (
              <button
                type="button"
                onClick={onOpenSaveSmartModal}
                className="px-2 py-1 rounded-md bg-purple-600/25 hover:bg-purple-600/40 text-purple-200 border border-purple-500/40 text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('subbar.saveSmartList')}</span>
              </button>
            )}

            {activePage === 'gallery' && files.length > 0 && (
              <div className="flex items-center rounded-md bg-bg-surface border border-border-default p-0.5">
                <button
                  type="button"
                  aria-pressed={selectionMode || selectedCount > 0}
                  onClick={() => {
                    if (selectedCount > 0) {
                      onClearSelection();
                    } else {
                      setSelectionMode((v) => !v);
                    }
                  }}
                  title={selectedCount > 0 ? t('subbar.clearSelectionTitle') : t('subbar.toggleSelectModeTitle')}
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                    selectionMode || selectedCount > 0
                      ? 'bg-accent-solid text-white'
                      : 'text-text-secondary hover:text-text-primary hover:bg-bg-raised-hover'
                  }`}
                >
                  <Square className="w-3 h-3 shrink-0" />
                  <span className="tabular-nums-ui">
                    {selectedCount > 0 ? t('common.selectedCount', { count: selectedCount }) : t('subbar.selectLabel')}
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={isAllSelected}
                  onClick={onToggleSelectAll}
                  title={isAllSelected ? t('subbar.deselectAllTitle') : t('subbar.selectAllTitle')}
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold flex items-center gap-1 border-s border-border-default transition-colors cursor-pointer ${
                    isAllSelected
                      ? 'text-accent-text font-bold'
                      : 'text-text-secondary hover:text-text-primary hover:bg-bg-raised-hover'
                  }`}
                >
                  <CheckSquare className="w-3 h-3 shrink-0" />
                  <span>{isAllSelected ? t('subbar.deselectAll') : t('subbar.selectAll')}</span>
                </button>
              </div>
            )}

            <span className="text-[11px] text-text-muted font-mono tabular-nums-ui">
              <strong className="text-text-primary">
                {files.length > 0 && visibleRange.end > 0
                  ? `${String(visibleRange.start).padStart(4, '0')}–${String(visibleRange.end).padStart(4, '0')} / ${files.length.toLocaleString(intlLocale)}`
                  : `${files.length.toLocaleString(intlLocale)}`}
              </strong>{' '}
              {t('subbar.itemsSuffix')}
            </span>
          </div>
        </div>

        {/* Smart Bookshelf Control Bar */}
        {isBookshelfMode && !query.isDeleted && activePage === 'gallery' && (
          <div className="px-3 sm:px-4 py-1.5 bg-bg-surface/65 border-t border-border-subtle flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[11px] font-bold text-rose-300 shrink-0 flex items-center gap-1">
              <BookOpen className="w-3.5 h-3.5 text-rose-400" />
              <span>{t('subbar.bookshelfPrefix')}</span>
            </span>

            <div className="flex items-center rounded-lg bg-bg-raised border border-border-default p-0.5 shrink-0">
              {(
                [
                  { id: 'series', label: t('subbar.axis.series') },
                  { id: 'author', label: t('subbar.axis.author') },
                  { id: 'source_work', label: t('subbar.axis.source') },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={bookshelfAxis === opt.id}
                  onClick={() => setBookshelfAxis(opt.id)}
                  className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                    bookshelfAxis === opt.id
                      ? 'bg-rose-600 text-white shadow-xs'
                      : 'text-text-secondary hover:text-text-primary'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center rounded-lg bg-bg-raised border border-border-default p-0.5 shrink-0">
              <button
                type="button"
                aria-pressed={bookshelfGroupSort === 'count_desc'}
                onClick={() => setBookshelfGroupSort('count_desc')}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                  bookshelfGroupSort === 'count_desc'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                {t('subbar.shelfSortCount')}
              </button>
              <button
                type="button"
                aria-pressed={bookshelfGroupSort === 'name_asc'}
                onClick={() => setBookshelfGroupSort('name_asc')}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                  bookshelfGroupSort === 'name_asc'
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-text-secondary hover:text-text-primary'
                }`}
              >
                {t('subbar.shelfSortName')}
              </button>
            </div>

            <button
              type="button"
              aria-pressed={query.favoriteFirst}
              onClick={() => setQuery((prev) => ({ ...prev, favoriteFirst: !prev.favoriteFirst }))}
              className={`px-2 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 border transition-colors cursor-pointer shrink-0 ${
                query.favoriteFirst
                  ? 'bg-amber-500/25 text-amber-200 border-amber-500/40'
                  : 'bg-bg-raised text-text-secondary hover:text-amber-300 border-border-default'
              }`}
              title={t('subbar.shelfFavFirstTitle')}
            >
              <Star className={`w-3 h-3 ${query.favoriteFirst ? 'fill-amber-400 text-amber-400' : ''}`} />
              <span>{t('subbar.shelfFavFirst')}</span>
            </button>

            {bookshelfAxisTopItems.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 flex-1">
                {bookshelfAxisTopItems.map((item) => {
                  const isActive =
                    (bookshelfAxis === 'series' && query.seriesName === item.name) ||
                    (bookshelfAxis === 'author' && query.author === item.name) ||
                    (bookshelfAxis === 'source_work' && query.sourceWork === item.name);
                  return (
                    <button
                      key={item.name}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => {
                        setQuery((prev) => {
                          if (bookshelfAxis === 'series') {
                            return {
                              ...prev,
                              seriesName: prev.seriesName === item.name ? null : item.name,
                            };
                          }
                          if (bookshelfAxis === 'author') {
                            return {
                              ...prev,
                              author: prev.author === item.name ? null : item.name,
                            };
                          }
                          return {
                            ...prev,
                            sourceWork: prev.sourceWork === item.name ? null : item.name,
                          };
                        });
                      }}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] shrink-0 border transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-rose-600/35 text-white border-rose-400 font-bold'
                          : 'bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary border-border-default'
                      }`}
                    >
                      <span className="truncate max-w-[140px]">{item.name}</span>
                      <span className="text-[10px] font-mono tabular-nums-ui text-rose-300">
                        {item.count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Bottom Facet Suggestion Bar */}
        {showRelatedTagsBar && relatedTags.length > 0 && !query.isDeleted && (
          <div className="px-3 sm:px-4 py-1.5 bg-bg-canvas/60 border-t border-border-subtle flex items-center gap-2 overflow-x-auto no-scrollbar">
            <span className="text-[11px] font-semibold text-text-secondary shrink-0 flex items-center gap-1">
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>{t('subbar.relatedTags')}</span>
            </span>
            <div className="flex items-center gap-1.5 flex-nowrap">
              {relatedTags.map(({ tag, count }) => (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => onToggleIncludeTag(tag.id, true)}
                  title={t('subbar.relatedChipTitle', { name: tag.name, mode: query.includeMode, count })}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-lg bg-bg-raised hover:bg-accent-subtle hover:border-accent-border text-text-primary border border-border-default transition-colors text-xs shrink-0 active:scale-95 shadow-2xs group/chip cursor-pointer"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0 shadow-xs"
                    style={{ backgroundColor: tag.color }}
                  />
                  <span className="font-medium">#{tag.name}</span>
                  <span className="text-[10px] font-mono tabular-nums-ui px-1 py-0 rounded bg-black/40 text-accent-text group-hover/chip:text-white">
                    {count}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Trash View Banner */}
      {query.isDeleted && (
        <div className="px-3 sm:px-4 py-2.5 bg-rose-950/40 border-b border-rose-500/30 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-rose-200 min-w-0">
            <Trash2 className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              <strong>{t('subbar.trashBannerTitle')}</strong>
              {t('subbar.trashBannerDesc')}
            </span>
          </div>
          {files.length > 0 && (
            <div className="flex items-center gap-2 shrink-0 ml-auto">
              <button
                type="button"
                onClick={() => void onRestoreAllTrash()}
                className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t('subbar.restoreAll')}
              </button>
              <button
                type="button"
                onClick={() => void onEmptyTrashAll()}
                className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {t('subbar.emptyTrash')}
              </button>
            </div>
          )}
        </div>
      )}
    </>
  );
});
