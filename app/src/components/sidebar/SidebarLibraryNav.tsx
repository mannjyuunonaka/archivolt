import React, { useState } from 'react';
import {
  Layers,
  Star,
  Image as ImageIcon,
  Film,
  Sparkles,
  FileText,
  HelpCircle,
  Trash2,
  Tag as TagIcon,
  ChevronRight,
  ChevronDown,
  Bookmark,
  Settings,
  X,
  Clock,
  FolderTree,
  Flame,
  FolderCog,
} from 'lucide-react';
import type { SystemStats, SmartListItem, SearchQueryState } from '../../types.ts';
import { useI18n } from '../../i18n/index.ts';

interface SidebarLibraryNavProps {
  stats: SystemStats | null;
  tagsCount: number;
  smartLists: SmartListItem[];
  query: SearchQueryState;
  activeSmartListId: number | null;
  activePage: 'gallery' | 'tag-manager' | 'smart-list-manager' | 'sandbox';
  isAllView: boolean;
  favoriteCount?: number;
  draggingFileIds: number[];
  dragOverTarget: string | null;
  setDragOverTarget: React.Dispatch<React.SetStateAction<string | null>>;
  extractDroppedIds: (e: React.DragEvent) => number[] | undefined;
  handleSidebarDropOrEnd: () => void;
  aiBatchStatus?: {
    isRunning: boolean;
    progressPercent: number;
    unembeddedCount: number;
    autoEnabled?: boolean;
    jobMode?: 'manual' | 'auto' | null;
  } | null;
  onResetLibraryView: (overrides?: Partial<SearchQueryState>) => void;
  onToggleFavoriteOnly?: () => void;
  onDropFilesToFavorite?: (fileIds?: number[]) => Promise<void>;
  onDropFilesToUntagged: (fileIds?: number[]) => Promise<void>;
  onDropFilesToTrash: (fileIds?: number[]) => Promise<void>;
  onSelectSmartList: (list: SmartListItem) => void;
  onDeleteSmartList: (id: number) => void;
  onOpenTagManager: () => void;
  onOpenDuplicateModal?: () => void;
  onOpenAiSettings?: () => void;
  onOpenFolderModal?: () => void;
  onOpenSmartListManager?: () => void;
  onCloseMobile: () => void;
}

const renderSmartListIcon = (iconName?: string, color?: string) => {
  const iconClass = 'w-3.5 h-3.5 shrink-0';
  const style = color ? { color } : undefined;
  switch (iconName) {
    case 'Star':
      return <Star className={iconClass} style={style} />;
    case 'Film':
      return <Film className={iconClass} style={style} />;
    case 'Clock':
      return <Clock className={iconClass} style={style} />;
    case 'FolderTree':
      return <FolderTree className={iconClass} style={style} />;
    case 'Flame':
      return <Flame className={iconClass} style={style} />;
    case 'Bookmark':
      return <Bookmark className={iconClass} style={style} />;
    case 'Sparkles':
    default:
      return <Sparkles className={iconClass} style={style} />;
  }
};

export const SidebarLibraryNav: React.FC<SidebarLibraryNavProps> = React.memo(({
  stats,
  tagsCount,
  smartLists,
  query,
  activeSmartListId,
  activePage,
  isAllView,
  favoriteCount,
  draggingFileIds,
  dragOverTarget,
  setDragOverTarget,
  extractDroppedIds,
  handleSidebarDropOrEnd,
  aiBatchStatus,
  onResetLibraryView,
  onToggleFavoriteOnly,
  onDropFilesToFavorite,
  onDropFilesToUntagged,
  onDropFilesToTrash,
  onSelectSmartList,
  onDeleteSmartList,
  onOpenTagManager,
  onOpenDuplicateModal,
  onOpenAiSettings,
  onOpenFolderModal,
  onOpenSmartListManager,
  onCloseMobile,
}) => {
  const { t, intlLocale } = useI18n();
  const [isFavoriteDragOver, setIsFavoriteDragOver] = useState(false);
  const [isSmartListsCollapsed, setIsSmartListsCollapsed] = useState<boolean>(false);

  return (
    <>
      {/* 1. Library Navigation (Compact 2-Column Grid to maximize Tag Tree vertical space) */}
      <div className="space-y-1.5">
        <div className="px-1.5 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">
            {t('nav.sectionTitle')}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {/* すべてのメディア */}
          <button
            type="button"
            onClick={() => onResetLibraryView()}
            className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              isAllView
                ? 'bg-accent-solid text-white shadow-xs'
                : 'bg-bg-sunken text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover border border-border-default'
            }`}
            title={t('nav.allTitle')}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t('nav.all')}</span>
            </span>
            <span className="text-[10px] opacity-90 font-mono tabular-nums-ui ml-1 shrink-0">
              {stats?.totalActive ?? 0}
            </span>
          </button>

          {/* ★ お気に入り (ドロップでお気に入り登録) */}
          <button
            type="button"
            onClick={() => onToggleFavoriteOnly?.()}
            onDragOver={(e) => {
              if (draggingFileIds.length > 0) {
                e.preventDefault();
                e.stopPropagation();
                setIsFavoriteDragOver(true);
              }
            }}
            onDragLeave={() => setIsFavoriteDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setIsFavoriteDragOver(false);
              handleSidebarDropOrEnd();
              if (onDropFilesToFavorite) {
                void onDropFilesToFavorite(draggingFileIds);
              }
            }}
            className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
              isFavoriteDragOver
                ? 'bg-amber-600/40 text-amber-200 border border-amber-500 scale-[1.02]'
                : query.favoriteOnly
                ? 'bg-amber-500/20 text-amber-200 font-bold border border-amber-500/40'
                : 'bg-bg-sunken text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover border border-border-default'
            }`}
            title={t('nav.favTitle')}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Star
                className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                  query.favoriteOnly
                    ? 'text-amber-400 fill-amber-400 scale-105'
                    : 'text-amber-400'
                }`}
              />
              <span className="truncate">{t('nav.favorites')}</span>
            </span>
            <span className="text-[10px] text-text-muted font-mono tabular-nums-ui ml-1 shrink-0">
              {favoriteCount ?? stats?.totalFavorites ?? 0}
            </span>
          </button>

          {/* 写真・画像 */}
          <button
            type="button"
            onClick={() => onResetLibraryView({ mediaType: 'image' })}
            className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
              !query.isDeleted && query.mediaType === 'image' && activeSmartListId === null
                ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40 font-semibold'
                : 'bg-bg-sunken text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover border border-border-default'
            }`}
            title={t('nav.imagesTitle')}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <ImageIcon className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span className="truncate">{t('nav.images')}</span>
            </span>
            <span className="text-[10px] text-text-muted font-mono tabular-nums-ui ml-1 shrink-0">
              {stats?.totalImages ?? 0}
            </span>
          </button>

          {/* 動画 */}
          <button
            type="button"
            onClick={() => onResetLibraryView({ mediaType: 'video' })}
            className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
              !query.isDeleted && query.mediaType === 'video' && activeSmartListId === null
                ? 'bg-purple-500/20 text-purple-200 border border-purple-500/40 font-semibold'
                : 'bg-bg-sunken text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover border border-border-default'
            }`}
            title={t('nav.videosTitle')}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Film className="w-3.5 h-3.5 text-purple-400 shrink-0" />
              <span className="truncate">{t('nav.videos')}</span>
            </span>
            <span className="text-[10px] text-text-muted font-mono tabular-nums-ui ml-1 shrink-0">
              {stats?.totalVideos ?? 0}
            </span>
          </button>

          {/* GIF・WebPアニメ */}
          <button
            type="button"
            onClick={() => onResetLibraryView({ mediaType: 'animation' })}
            className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
              !query.isDeleted && query.mediaType === 'animation' && activeSmartListId === null
                ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40 font-semibold'
                : 'bg-bg-sunken text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover border border-border-default'
            }`}
            title={t('nav.animTitle')}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">{t('nav.anim')}</span>
            </span>
            <span className="text-[10px] text-text-muted font-mono tabular-nums-ui ml-1 shrink-0">
              {stats?.totalAnimations ?? 0}
            </span>
          </button>

          {/* PDF本棚 */}
          <button
            type="button"
            onClick={() => onResetLibraryView({ mediaType: 'pdf' })}
            className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
              !query.isDeleted && query.mediaType === 'pdf' && activeSmartListId === null
                ? 'bg-rose-500/20 text-rose-200 border border-rose-500/40 font-semibold'
                : 'bg-bg-sunken text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover border border-border-default'
            }`}
            title={t('nav.pdfTitle')}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <FileText className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span className="truncate">{t('nav.pdf')}</span>
            </span>
            <span className="text-[10px] text-text-muted font-mono tabular-nums-ui ml-1 shrink-0">
              {stats?.totalPdfs ?? 0}
            </span>
          </button>

          {/* 未タグ付け (Drop Target to clear all tags) */}
          <button
            type="button"
            onClick={() => onResetLibraryView({ untaggedOnly: true })}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverTarget('untagged');
            }}
            onDragLeave={() => {
              if (dragOverTarget === 'untagged') setDragOverTarget(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverTarget(null);
              const ids = extractDroppedIds(e);
              void onDropFilesToUntagged(ids);
            }}
            className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
              dragOverTarget === 'untagged'
                ? 'bg-amber-500/35 text-white ring-2 ring-amber-400 scale-[1.02]'
                : !query.isDeleted && query.untaggedOnly
                ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40 font-semibold'
                : 'bg-bg-sunken text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover border border-border-default'
            }`}
            title={t('nav.untaggedTitle')}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <HelpCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate">
                {dragOverTarget === 'untagged' ? t('nav.untaggedDrop') : t('nav.untagged')}
              </span>
            </span>
            <span className="text-[10px] text-text-muted font-mono tabular-nums-ui ml-1 shrink-0">
              {stats?.totalUntagged ?? 0}
            </span>
          </button>

          {/* ゴミ箱 (Drop Target to move files to Trash) */}
          <button
            type="button"
            onClick={() => onResetLibraryView({ isDeleted: true })}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverTarget('trash');
            }}
            onDragLeave={() => {
              if (dragOverTarget === 'trash') setDragOverTarget(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverTarget(null);
              const ids = extractDroppedIds(e);
              void onDropFilesToTrash(ids);
            }}
            className={`col-span-2 flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
              dragOverTarget === 'trash'
                ? 'bg-rose-500/35 text-white ring-2 ring-rose-400 scale-[1.02]'
                : query.isDeleted
                ? 'bg-rose-500/20 text-rose-200 border border-rose-500/40 font-semibold'
                : 'bg-bg-sunken text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover border border-border-default'
            }`}
            title={t('nav.trashTitle')}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Trash2 className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span className="truncate">
                {dragOverTarget === 'trash' ? t('nav.trashDrop') : t('nav.trash')}
              </span>
            </span>
            <span className="text-[10px] text-text-muted font-mono tabular-nums-ui ml-1 shrink-0">
              {stats?.totalTrash ?? 0}
            </span>
          </button>

          {/* タグ管理画面 */}
          <button
            type="button"
            onClick={() => {
              onOpenTagManager();
              onCloseMobile();
            }}
            className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
              activePage === 'tag-manager'
                ? 'bg-gradient-to-r from-blue-600 to-purple-600 text-white shadow-sm'
                : 'bg-bg-sunken text-accent-text hover:text-white hover:bg-bg-surface-hover border border-accent-border'
            }`}
            title={t('nav.tagManagerTitle')}
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <TagIcon className="w-3.5 h-3.5 text-accent-text shrink-0" />
              <span className="truncate">{t('nav.tagManager')}</span>
            </span>
            <span className="text-[10px] font-mono tabular-nums-ui opacity-85 ml-1 shrink-0">
              {tagsCount}
            </span>
          </button>

          {/* 重複・類似の整理 */}
          {onOpenDuplicateModal && (
            <button
              type="button"
              onClick={() => {
                onOpenDuplicateModal();
                onCloseMobile();
              }}
              className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                aiBatchStatus?.isRunning
                  ? 'bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 border border-amber-400/50'
                  : 'bg-bg-sunken text-emerald-300 hover:text-white hover:bg-emerald-600/20 border border-emerald-500/30'
              }`}
              title={
                aiBatchStatus?.isRunning
                  ? t('nav.dupRunningTitle', {
                      mode: aiBatchStatus.jobMode === 'auto' ? t('nav.dupAutoMode') : '',
                      pct: aiBatchStatus.progressPercent,
                      remaining: aiBatchStatus.unembeddedCount.toLocaleString(intlLocale),
                    })
                  : t('nav.dupTitle')
              }
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <Layers
                  className={`w-3.5 h-3.5 shrink-0 ${
                    aiBatchStatus?.isRunning ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                />
                <span className="truncate">{t('nav.dup')}</span>
              </span>
              {aiBatchStatus?.isRunning && (
                <span className="inline-flex items-center gap-1 text-[10px] font-mono tabular-nums-ui font-bold text-amber-300 shrink-0 ml-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                  <span>{aiBatchStatus.progressPercent}%</span>
                </span>
              )}
            </button>
          )}

          {/* AI分析・モデル設定（排他カテゴリ・SigLIP 2・WD-EVA02事前計算） */}
          {onOpenAiSettings && (
            <button
              type="button"
              onClick={() => {
                onOpenAiSettings();
                onCloseMobile();
              }}
              className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium bg-bg-sunken text-violet-300 hover:text-white hover:bg-violet-600/20 border border-violet-500/35 transition-colors cursor-pointer"
              title={t('nav.aiTitle')}
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                <span className="truncate">{t('nav.ai')}</span>
              </span>
            </button>
          )}

          {/* 監視フォルダ・保守管理 */}
          {onOpenFolderModal && (
            <button
              type="button"
              onClick={() => {
                onOpenFolderModal();
                onCloseMobile();
              }}
              className="flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-medium bg-bg-sunken text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover border border-border-default transition-colors cursor-pointer"
              title={t('nav.foldersTitle')}
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <FolderCog className="w-3.5 h-3.5 text-text-muted shrink-0" />
                <span className="truncate">{t('nav.folders')}</span>
              </span>
            </button>
          )}
        </div>
      </div>

      {/* 2. Smart Lists (Collapsible Saved AND / OR / NOT Searches) */}
      <div className="space-y-1">
        <div className="px-1.5 flex items-center justify-between">
          <button
            type="button"
            aria-expanded={!isSmartListsCollapsed}
            onClick={() => setIsSmartListsCollapsed((v) => !v)}
            className="text-[10px] font-semibold uppercase tracking-wider text-text-secondary hover:text-text-primary flex items-center gap-1 cursor-pointer"
            title={isSmartListsCollapsed ? t('nav.smartListsExpand') : t('nav.smartListsCollapse')}
          >
            {isSmartListsCollapsed ? (
              <ChevronRight className="w-3 h-3 text-text-muted" />
            ) : (
              <ChevronDown className="w-3 h-3 text-text-muted" />
            )}
            <Bookmark className="w-3 h-3 text-purple-400" />
            <span>{t('nav.smartLists', { count: smartLists.length })}</span>
          </button>
          {onOpenSmartListManager && (
            <button
              type="button"
              onClick={() => {
                onOpenSmartListManager();
                onCloseMobile();
              }}
              title={t('nav.smartListsManageTitle')}
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                activePage === 'smart-list-manager'
                  ? 'bg-purple-600 text-white'
                  : 'text-text-secondary hover:text-purple-300 hover:bg-bg-surface-hover'
              }`}
            >
              <Settings className="w-3 h-3" />
              <span>{t('nav.manageShort')}</span>
            </button>
          )}
        </div>

        {!isSmartListsCollapsed && (
          <div className="space-y-0.5">
            {smartLists.map((list) => {
              const isActive = activeSmartListId === list.id;
              return (
                <div
                  key={list.id}
                  className={`group flex items-center justify-between px-1.5 py-0.5 rounded-lg text-xs transition-colors ${
                    isActive
                      ? 'bg-purple-500/20 text-purple-200 border border-purple-500/40 font-medium'
                      : 'text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectSmartList(list)}
                    className="flex-1 flex items-center gap-2 min-w-0 px-1 py-0.5 text-left cursor-pointer"
                  >
                    {renderSmartListIcon(list.icon, list.color)}
                    <span className="truncate">{list.name}</span>
                  </button>
                  <div className="flex items-center gap-1 shrink-0 pr-1">
                    <button
                      type="button"
                      aria-label={t('nav.smartListDeleteAria', { name: list.name })}
                      title={t('nav.smartListDeleteTitle')}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteSmartList(list.id);
                      }}
                      className="hidden group-hover:block group-focus-within:block p-0.5 text-text-muted hover:text-rose-400 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                    <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-bg-sunken text-text-muted font-mono tabular-nums-ui">
                      {list.matchingCount ?? 0}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
});
