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
  const [isFavoriteDragOver, setIsFavoriteDragOver] = useState(false);
  const [isSmartListsCollapsed, setIsSmartListsCollapsed] = useState<boolean>(false);

  return (
    <>
      {/* 1. Library Navigation (Compact 2-Column Grid to maximize Tag Tree vertical space) */}
      <div className="space-y-1.5">
        <div className="px-1.5 flex items-center justify-between">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-text-muted">
            ライブラリ ＆ 管理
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
            title="すべての写真・動画を表示（PDFは「PDF本棚」で確認）"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">すべて</span>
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
            title="お気に入りのメディアを絞り込み表示（画像をドラッグ＆ドロップするとお気に入り登録）"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Star
                className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                  query.favoriteOnly
                    ? 'text-amber-400 fill-amber-400 scale-105'
                    : 'text-amber-400'
                }`}
              />
              <span className="truncate">お気に入り</span>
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
            title="写真・画像のみ表示"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <ImageIcon className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span className="truncate">画像</span>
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
            title="動画のみ表示"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Film className="w-3.5 h-3.5 text-purple-400 shrink-0" />
              <span className="truncate">動画</span>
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
            title="GIFおよびWebPアニメーションのみ表示"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">GIF・アニメ</span>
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
            title="PDF本棚を開く（通常一覧から分離して本棚表示）"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <FileText className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span className="truncate">PDF本棚</span>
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
            title="未タグ付けメディアを表示（画像をドロップすると全タグ解除）"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <HelpCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="truncate">
                {dragOverTarget === 'untagged' ? '全タグ解除' : '未タグ'}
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
            title="ゴミ箱を表示（画像をドロップするとゴミ箱へ移動）"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <Trash2 className="w-3.5 h-3.5 text-rose-400 shrink-0" />
              <span className="truncate">
                {dragOverTarget === 'trash' ? 'ゴミ箱へ' : 'ゴミ箱'}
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
            title="タグ管理リスト（階層・位置・統合・一括削除）"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              <TagIcon className="w-3.5 h-3.5 text-accent-text shrink-0" />
              <span className="truncate">タグ管理</span>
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
                  ? `GPU AIベクトル解析が${aiBatchStatus.jobMode === 'auto' ? '自動省負荷で' : ''}バックグラウンド実行中 (${aiBatchStatus.progressPercent}% / 残り ${aiBatchStatus.unembeddedCount.toLocaleString()}件)`
                  : '重複・類似メディアの検出と整理'
              }
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <Layers
                  className={`w-3.5 h-3.5 shrink-0 ${
                    aiBatchStatus?.isRunning ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                />
                <span className="truncate">重複整理</span>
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
              title="AI分析・モデル設定（排他カテゴリ・多言語SigLIP 2・WD-EVA02事前計算）"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                <span className="truncate">AI分析</span>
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
              title="監視フォルダ・保守診断・バックアップ管理"
            >
              <span className="flex items-center gap-1.5 min-w-0">
                <FolderCog className="w-3.5 h-3.5 text-text-muted shrink-0" />
                <span className="truncate">保守・フォルダ</span>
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
            title={isSmartListsCollapsed ? 'スマートリストを展開' : 'スマートリストを折りたたむ'}
          >
            {isSmartListsCollapsed ? (
              <ChevronRight className="w-3 h-3 text-text-muted" />
            ) : (
              <ChevronDown className="w-3 h-3 text-text-muted" />
            )}
            <Bookmark className="w-3 h-3 text-purple-400" />
            <span>スマートリスト ({smartLists.length})</span>
          </button>
          {onOpenSmartListManager && (
            <button
              type="button"
              onClick={() => {
                onOpenSmartListManager();
                onCloseMobile();
              }}
              title="スマートリストの管理 ＆ ルール設定"
              className={`px-1.5 py-0.5 rounded text-[10px] font-medium flex items-center gap-1 transition-colors cursor-pointer ${
                activePage === 'smart-list-manager'
                  ? 'bg-purple-600 text-white'
                  : 'text-text-secondary hover:text-purple-300 hover:bg-bg-surface-hover'
              }`}
            >
              <Settings className="w-3 h-3" />
              <span>管理</span>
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
                      aria-label={`スマートリスト「${list.name}」を削除`}
                      title="スマートリストを削除"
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
