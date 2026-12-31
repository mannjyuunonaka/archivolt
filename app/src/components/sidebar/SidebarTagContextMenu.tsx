import React, { useState, useEffect } from 'react';
import {
  Pin,
  Ban,
  Plus,
  Filter,
  Eye,
  EyeOff,
  Sparkles,
  Edit3,
  ChevronRight,
  Check,
  Anchor,
  ArrowUpDown,
  Merge,
  Trash2,
} from 'lucide-react';
import type { TagItem, SearchQueryState } from '../../types.ts';
import { getColorVisibilityClass } from '../../constants/tagColors.ts';
import type { UpdateTagPayload } from './SidebarTagModals.tsx';
import { useI18n } from '../../i18n/index.ts';

export interface SidebarTagContextMenuState {
  mouseX: number;
  mouseY: number;
  tag: TagItem;
}

interface SidebarTagContextMenuProps {
  contextMenu: SidebarTagContextMenuState | null;
  tags: TagItem[];
  query: SearchQueryState;
  isAiSearchActive?: boolean;
  onClose: () => void;
  onUpdateTag: (id: number, payload: UpdateTagPayload) => Promise<void>;
  onToggleExcludeTag: (tagId: number) => void;
  onToggleIncludeTag: (tagId: number, append?: boolean) => void;
  onSelectParentUnclassified?: (tagId: number) => void;
  onAiSearchWithTag?: (tag: TagItem) => void;
  onStartCreateChildTag: (parentId: number) => void;
  onStartEditTag: (tag: TagItem) => void;
  onOpenMergeModal?: (tagId: number) => void;
  onRequestDeleteTag: (tag: TagItem) => void;
}

export const SidebarTagContextMenu: React.FC<SidebarTagContextMenuProps> = React.memo(({
  contextMenu,
  tags,
  query,
  isAiSearchActive = false,
  onClose,
  onUpdateTag,
  onToggleExcludeTag,
  onToggleIncludeTag,
  onSelectParentUnclassified,
  onAiSearchWithTag,
  onStartCreateChildTag,
  onStartEditTag,
  onOpenMergeModal,
  onRequestDeleteTag,
}) => {
  const { t } = useI18n();
  const [activeSubMenu, setActiveSubMenu] = useState<'none' | 'pin_position' | 'sort_rule'>('none');

  useEffect(() => {
    if (!contextMenu) {
      setActiveSubMenu('none');
      return;
    }
    const handleClickOutside = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-sidebar-context-menu="true"]')) {
        return;
      }
      onClose();
      setActiveSubMenu('none');
    };
    window.addEventListener('click', handleClickOutside);
    window.addEventListener('scroll', handleClickOutside, true);
    return () => {
      window.removeEventListener('click', handleClickOutside);
      window.removeEventListener('scroll', handleClickOutside, true);
    };
  }, [contextMenu, onClose]);

  if (!contextMenu) {
    return null;
  }

  const hasChildTags = tags.some((t) => t.parent_id === contextMenu.tag.id);
  const isNearRightEdge =
    typeof window !== 'undefined' ? contextMenu.mouseX + 230 + 190 > window.innerWidth : false;
  const isNearBottomEdge =
    typeof window !== 'undefined' ? contextMenu.mouseY > window.innerHeight - 240 : false;

  return (
    <div
      role="menu"
      aria-label={contextMenu.tag.name}
      data-sidebar-context-menu="true"
      className="fixed z-50 bg-bg-surface border border-border-default rounded-xl shadow-2xl py-1 min-w-[210px] max-w-[260px] text-xs text-text-secondary animate-in fade-in zoom-in-95 duration-100 backdrop-blur-md select-none"
      style={{
        top: `${Math.max(
          12,
          Math.min(
            contextMenu.mouseY,
            typeof window !== 'undefined' ? window.innerHeight - 280 : contextMenu.mouseY
          )
        )}px`,
        left: `${Math.max(
          12,
          Math.min(
            contextMenu.mouseX,
            typeof window !== 'undefined' ? window.innerWidth - 230 : contextMenu.mouseX
          )
        )}px`,
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Header: Tag info */}
      <div className="px-3 py-1.5 text-[11px] font-semibold text-text-muted border-b border-border-subtle flex items-center gap-2">
        <span
          className={`w-2.5 h-2.5 rounded-full shrink-0 shadow-xs ${getColorVisibilityClass(
            contextMenu.tag.color || '#3b82f6'
          )}`}
          style={{ backgroundColor: contextMenu.tag.color || '#3b82f6' }}
        />
        <span className="truncate max-w-[140px]">#{contextMenu.tag.name}</span>
        <span className="text-[10px] text-text-muted font-mono tabular-nums-ui ml-auto">
          {t('tagMenu.count', { count: contextMenu.tag.recursive_count ?? 0 })}
        </span>
      </div>

      <div className="py-1">
        {/* 1. 最頻出: サイドバー上部にピン留め */}
        <button
          type="button"
          role="menuitem"
          className="w-full px-3 py-1.5 text-left hover:bg-amber-600 hover:text-white flex items-center justify-between cursor-pointer transition-colors"
          onMouseEnter={() => setActiveSubMenu('none')}
          onClick={async () => {
            const newPinned = contextMenu.tag.is_pinned === 1 ? false : true;
            await onUpdateTag(contextMenu.tag.id, { is_pinned: newPinned });
            onClose();
          }}
        >
          <div className="flex items-center gap-2">
            <Pin
              className={`w-3.5 h-3.5 ${
                contextMenu.tag.is_pinned === 1 ? 'text-amber-400 fill-amber-400' : 'text-text-muted'
              }`}
            />
            <span>
              {contextMenu.tag.is_pinned === 1 ? t('tagMenu.unpin') : t('tagMenu.pin')}
            </span>
          </div>
          {contextMenu.tag.is_pinned === 1 && (
            <span className="text-[10px] text-amber-300 font-mono font-bold">PIN</span>
          )}
        </button>

        {/* 2. 最頻出: 除外 (NOT) 切り替え */}
        <button
          type="button"
          role="menuitem"
          className={`w-full px-3 py-1.5 text-left hover:bg-rose-600 hover:text-white flex items-center justify-between cursor-pointer transition-colors ${
            query.excludeTagIds.includes(contextMenu.tag.id)
              ? 'text-rose-300 font-semibold bg-rose-600/10'
              : ''
          }`}
          onMouseEnter={() => setActiveSubMenu('none')}
          onClick={() => {
            onToggleExcludeTag(contextMenu.tag.id);
            onClose();
          }}
        >
          <div className="flex items-center gap-2">
            <Ban className="w-3.5 h-3.5 text-rose-400" />
            <span>
              {query.excludeTagIds.includes(contextMenu.tag.id)
                ? t('tagMenu.removeExclude')
                : t('tagMenu.addExclude')}
            </span>
          </div>
          {query.excludeTagIds.includes(contextMenu.tag.id) && (
            <span className="text-[10px] text-rose-300 font-mono font-bold">NOT</span>
          )}
        </button>

        {/* 3. 検索条件に追加 (+AND / +OR) ※絞り込み中またはAI検索中 */}
        {(query.includeTagIds.length > 0 || isAiSearchActive) &&
          !query.includeTagIds.includes(contextMenu.tag.id) && (
            <button
              type="button"
              role="menuitem"
              className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              onMouseEnter={() => setActiveSubMenu('none')}
              onClick={() => {
                onToggleIncludeTag(contextMenu.tag.id, true);
                onClose();
              }}
            >
              <Plus className="w-3.5 h-3.5 text-emerald-400" />
              <span>{t('tagMenu.addToFilter', { mode: query.includeMode })}</span>
            </button>
          )}

        {/* 3a. 親タグ直下（子タグ未設定）のみ表示 & バッジ表示切替 */}
        {onSelectParentUnclassified &&
          !contextMenu.tag.is_category &&
          hasChildTags && (
            <>
              <button
                type="button"
                role="menuitem"
                className="w-full px-3 py-1.5 text-left hover:bg-amber-600 hover:text-white flex items-center justify-between gap-2 cursor-pointer transition-colors"
                onMouseEnter={() => setActiveSubMenu('none')}
                onClick={() => {
                  onSelectParentUnclassified(contextMenu.tag.id);
                  onClose();
                }}
              >
                <span className="flex items-center gap-2">
                  <Filter className="w-3.5 h-3.5 text-amber-400" />
                  <span>{t('tagMenu.directOnly')}</span>
                </span>
                <span className="text-[10px] font-mono opacity-80 tabular-nums-ui">
                  {t('tagMenu.count', { count: contextMenu.tag.direct_count ?? 0 })}
                </span>
              </button>
              {(() => {
                const isHidden =
                  contextMenu.tag.hide_unclassified_badge === undefined
                    ? true
                    : Boolean(contextMenu.tag.hide_unclassified_badge);
                return (
                  <button
                    type="button"
                    role="menuitem"
                    className="w-full px-3 py-1.5 text-left hover:bg-bg-raised-hover hover:text-text-primary flex items-center gap-2 cursor-pointer transition-colors"
                    onMouseEnter={() => setActiveSubMenu('none')}
                    onClick={() => {
                      void onUpdateTag(contextMenu.tag.id, {
                        hide_unclassified_badge: !isHidden,
                      });
                      onClose();
                    }}
                  >
                    {isHidden ? (
                      <>
                        <Eye className="w-3.5 h-3.5 text-amber-400" />
                        <span>{t('tagMenu.showUnclassifiedBadge')}</span>
                      </>
                    ) : (
                      <>
                        <EyeOff className="w-3.5 h-3.5 text-text-muted" />
                        <span>{t('tagMenu.hideUnclassifiedBadge')}</span>
                      </>
                    )}
                  </button>
                );
              })()}
            </>
          )}

        {/* 3b. このタグでAI検索 */}
        {onAiSearchWithTag && (
          <button
            type="button"
            role="menuitem"
            className="w-full px-3 py-1.5 text-left hover:bg-violet-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
            onMouseEnter={() => setActiveSubMenu('none')}
            onClick={() => {
              const targetTag = contextMenu.tag;
              onClose();
              onAiSearchWithTag(targetTag);
            }}
          >
            <Sparkles className="w-3.5 h-3.5 text-violet-400" />
            <span>{t('tagMenu.aiSearch')}</span>
          </button>
        )}

        <div className="my-1 border-t border-border-subtle" role="separator" />

        {/* 4. 子タグを作成（一本化） */}
        <button
          type="button"
          role="menuitem"
          className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
          onMouseEnter={() => setActiveSubMenu('none')}
          onClick={() => {
            onStartCreateChildTag(contextMenu.tag.id);
            onClose();
          }}
        >
          <Plus className="w-3.5 h-3.5 text-blue-400" />
          <span>{t('tagMenu.createChild')}</span>
        </button>

        {/* 5. タグを編集 / 移動 */}
        <button
          type="button"
          role="menuitem"
          className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
          onMouseEnter={() => setActiveSubMenu('none')}
          onClick={() => {
            onStartEditTag(contextMenu.tag);
            onClose();
          }}
        >
          <Edit3 className="w-3.5 h-3.5 text-text-secondary" />
          <span>{t('tagMenu.editMove')}</span>
        </button>

        <div className="my-1 border-t border-border-subtle" role="separator" />

        {/* 6. サブメニュー: 階層内の位置固定 (例外指定) */}
        <div
          className="relative"
          onMouseEnter={() => setActiveSubMenu('pin_position')}
        >
          <button
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={activeSubMenu === 'pin_position'}
            className={`w-full px-3 py-1.5 text-left flex items-center justify-between cursor-pointer transition-colors ${
              activeSubMenu === 'pin_position'
                ? 'bg-accent-solid text-white font-medium'
                : 'hover:bg-bg-surface-hover text-text-secondary'
            }`}
            onClick={() =>
              setActiveSubMenu((prev) => (prev === 'pin_position' ? 'none' : 'pin_position'))
            }
          >
            <div className="flex items-center gap-2">
              <Pin className="w-3.5 h-3.5 text-amber-400" />
              <span>{t('tagMenu.pinPosition')}</span>
            </div>
            <div className="flex items-center gap-1 text-[10px] text-text-muted">
              <span>
                {contextMenu.tag.pin_position === 'top'
                  ? t('tagMenu.posTopShort')
                  : contextMenu.tag.pin_position === 'bottom'
                  ? t('tagMenu.posBottomShort')
                  : t('tagMenu.posNormalShort')}
              </span>
              <ChevronRight className="w-3 h-3" />
            </div>
          </button>

          {/* 位置固定サブメニュー（右または左にホバー展開） */}
          {activeSubMenu === 'pin_position' && (
            <div
              role="menu"
              aria-label={t('tagMenu.pinPosition')}
              className={`absolute z-50 w-44 bg-bg-surface border border-border-default rounded-xl shadow-2xl py-1 text-xs text-text-secondary backdrop-blur-md animate-in fade-in zoom-in-95 duration-100 ${
                isNearBottomEdge ? 'bottom-0' : 'top-0'
              } ${isNearRightEdge ? 'right-full mr-1' : 'left-full ml-1'}`}
            >
              <div className="px-3 py-1 text-[10px] text-text-muted font-semibold border-b border-border-subtle">
                {t('tagMenu.posHeader')}
              </div>
              <button
                type="button"
                role="menuitem"
                onClick={async () => {
                  await onUpdateTag(contextMenu.tag.id, { pin_position: 'none' });
                  onClose();
                }}
                className={`w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-accent-solid hover:text-white transition-colors cursor-pointer ${
                  (contextMenu.tag.pin_position ?? 'none') === 'none'
                    ? 'text-blue-400 font-bold bg-blue-600/10'
                    : 'text-text-secondary'
                }`}
              >
                <span>{t('tagMenu.posNormal')}</span>
                {(contextMenu.tag.pin_position ?? 'none') === 'none' && (
                  <Check className="w-3 h-3" />
                )}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={async () => {
                  await onUpdateTag(contextMenu.tag.id, { pin_position: 'top' });
                  onClose();
                }}
                className={`w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-accent-solid hover:text-white transition-colors cursor-pointer ${
                  contextMenu.tag.pin_position === 'top'
                    ? 'text-amber-400 font-bold bg-amber-500/10'
                    : 'text-text-secondary'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Pin className="w-3 h-3 text-amber-400" />
                  {t('tagMenu.posTop')}
                </span>
                {contextMenu.tag.pin_position === 'top' && (
                  <Check className="w-3 h-3 text-amber-400" />
                )}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={async () => {
                  await onUpdateTag(contextMenu.tag.id, { pin_position: 'bottom' });
                  onClose();
                }}
                className={`w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-accent-solid hover:text-white transition-colors cursor-pointer ${
                  contextMenu.tag.pin_position === 'bottom'
                    ? 'text-purple-400 font-bold bg-purple-500/10'
                    : 'text-text-secondary'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Anchor className="w-3 h-3 text-purple-400" />
                  {t('tagMenu.posBottom')}
                </span>
                {contextMenu.tag.pin_position === 'bottom' && (
                  <Check className="w-3 h-3 text-purple-400" />
                )}
              </button>
            </div>
          )}
        </div>

        {/* 7. サブメニュー: 配下の自動整列（子タグが存在する親タグのみ） */}
        {hasChildTags && (
          <div
            className="relative"
            onMouseEnter={() => setActiveSubMenu('sort_rule')}
          >
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={activeSubMenu === 'sort_rule'}
              className={`w-full px-3 py-1.5 text-left flex items-center justify-between cursor-pointer transition-colors ${
                activeSubMenu === 'sort_rule'
                  ? 'bg-accent-solid text-white font-medium'
                  : 'hover:bg-bg-surface-hover text-text-secondary'
              }`}
              onClick={() =>
                setActiveSubMenu((prev) => (prev === 'sort_rule' ? 'none' : 'sort_rule'))
              }
            >
              <div className="flex items-center gap-2">
                <ArrowUpDown className="w-3.5 h-3.5 text-blue-400" />
                <span>{t('tagMenu.autoSort')}</span>
              </div>
              <div className="flex items-center gap-1 text-[10px] text-text-muted">
                <span>
                  {contextMenu.tag.sort_rule === 'name-asc'
                    ? t('tagMenu.sortShort.nameAsc')
                    : contextMenu.tag.sort_rule === 'count-desc'
                    ? t('tagMenu.sortShort.countDesc')
                    : contextMenu.tag.sort_rule === 'count-asc'
                    ? t('tagMenu.sortShort.countAsc')
                    : contextMenu.tag.sort_rule === 'name-desc'
                    ? t('tagMenu.sortShort.nameDesc')
                    : t('tagMenu.sortShort.manual')}
                </span>
                <ChevronRight className="w-3 h-3" />
              </div>
            </button>

            {/* 自動整列サブメニュー（右または左にホバー展開） */}
            {activeSubMenu === 'sort_rule' && (
              <div
                role="menu"
                aria-label={t('tagMenu.autoSort')}
                className={`absolute z-50 w-52 bg-bg-surface border border-border-default rounded-xl shadow-2xl py-1 text-xs text-text-secondary backdrop-blur-md animate-in fade-in zoom-in-95 duration-100 ${
                  isNearBottomEdge ? 'bottom-0' : 'top-0'
                } ${isNearRightEdge ? 'right-full mr-1' : 'left-full ml-1'}`}
              >
                <div className="px-3 py-1 text-[10px] text-text-muted font-semibold border-b border-border-subtle flex items-center justify-between">
                  <span>{t('tagMenu.sortHeader')}</span>
                  <span className="text-[9px] text-text-muted font-normal">{t('tagMenu.sortAutoKeep')}</span>
                </div>
                {(
                  [
                    { rule: 'manual', label: t('tagMenu.sort.manual') },
                    { rule: 'name-asc', label: t('tagMenu.sort.nameAsc') },
                    { rule: 'name-desc', label: t('tagMenu.sort.nameDesc') },
                    { rule: 'count-desc', label: t('tagMenu.sort.countDesc') },
                    { rule: 'count-asc', label: t('tagMenu.sort.countAsc') },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.rule}
                    type="button"
                    role="menuitem"
                    className={`w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-accent-solid hover:text-white transition-colors cursor-pointer ${
                      (contextMenu.tag.sort_rule || 'manual') === item.rule
                        ? 'text-blue-400 font-bold bg-blue-600/10'
                        : 'text-text-secondary'
                    }`}
                    onClick={async () => {
                      await onUpdateTag(contextMenu.tag.id, { sort_rule: item.rule });
                      onClose();
                    }}
                  >
                    <span>{item.label}</span>
                    {(contextMenu.tag.sort_rule || 'manual') === item.rule && (
                      <Check className="w-3 h-3 text-blue-400" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 8. 統合 (マージ) */}
        {onOpenMergeModal && (
          <button
            type="button"
            role="menuitem"
            className="w-full px-3 py-1.5 text-left hover:bg-purple-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
            onMouseEnter={() => setActiveSubMenu('none')}
            onClick={() => {
              onOpenMergeModal(contextMenu.tag.id);
              onClose();
            }}
          >
            <Merge className="w-3.5 h-3.5 text-purple-400" />
            <span>{t('tagMenu.merge')}</span>
          </button>
        )}

        <div className="my-1 border-t border-border-subtle" role="separator" />

        {/* 9. タグ削除 */}
        <button
          type="button"
          role="menuitem"
          className="w-full px-3 py-1.5 text-left hover:bg-rose-600 hover:text-white text-rose-400 flex items-center gap-2 cursor-pointer transition-colors"
          onMouseEnter={() => setActiveSubMenu('none')}
          onClick={() => {
            const tag = contextMenu.tag;
            onClose();
            onRequestDeleteTag(tag);
          }}
        >
          <Trash2 className="w-3.5 h-3.5 text-rose-400" />
          <span>{t('tagMenu.delete')}</span>
        </button>
      </div>
    </div>
  );
});
