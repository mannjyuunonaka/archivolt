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
      data-sidebar-context-menu="true"
      className="fixed z-50 bg-[#1e1e24] border border-zinc-700/80 rounded-xl shadow-2xl py-1 min-w-[210px] max-w-[260px] text-xs text-zinc-200 animate-in fade-in zoom-in-95 duration-100 backdrop-blur-md select-none"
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
      <div className="px-3 py-1.5 text-[11px] font-semibold text-zinc-400 border-b border-zinc-800 flex items-center gap-2">
        <span
          className={`w-2.5 h-2.5 rounded-full shrink-0 shadow-xs ${getColorVisibilityClass(
            contextMenu.tag.color || '#3b82f6'
          )}`}
          style={{ backgroundColor: contextMenu.tag.color || '#3b82f6' }}
        />
        <span className="truncate max-w-[140px]">#{contextMenu.tag.name}</span>
        <span className="text-[10px] text-zinc-500 font-mono ml-auto">
          {contextMenu.tag.recursive_count ?? 0}件
        </span>
      </div>

      <div className="py-1">
        {/* 1. 最頻出: サイドバー上部にピン留め */}
        <button
          type="button"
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
                contextMenu.tag.is_pinned === 1 ? 'text-amber-400 fill-amber-400' : 'text-zinc-400'
              }`}
            />
            <span>
              {contextMenu.tag.is_pinned === 1 ? 'ピン留めを解除' : 'サイドバー上部にピン留め'}
            </span>
          </div>
          {contextMenu.tag.is_pinned === 1 && (
            <span className="text-[10px] text-amber-300 font-mono font-bold">PIN</span>
          )}
        </button>

        {/* 2. 最頻出: 除外 (NOT) 切り替え */}
        <button
          type="button"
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
                ? '除外 (NOT) を解除'
                : 'このタグを除外 (NOT)'}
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
              className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              onMouseEnter={() => setActiveSubMenu('none')}
              onClick={() => {
                onToggleIncludeTag(contextMenu.tag.id, true);
                onClose();
              }}
            >
              <Plus className="w-3.5 h-3.5 text-emerald-400" />
              <span>条件に追加 (+{query.includeMode})</span>
            </button>
          )}

        {/* 3a. 親タグ直下（子タグ未設定）のみ表示 & バッジ表示切替 */}
        {onSelectParentUnclassified &&
          !contextMenu.tag.is_category &&
          hasChildTags && (
            <>
              <button
                type="button"
                className="w-full px-3 py-1.5 text-left hover:bg-amber-600 hover:text-white flex items-center justify-between gap-2 cursor-pointer transition-colors"
                onMouseEnter={() => setActiveSubMenu('none')}
                onClick={() => {
                  onSelectParentUnclassified(contextMenu.tag.id);
                  onClose();
                }}
              >
                <span className="flex items-center gap-2">
                  <Filter className="w-3.5 h-3.5 text-amber-400" />
                  <span>子タグ未設定のみ表示</span>
                </span>
                <span className="text-[10px] font-mono opacity-80 tabular-nums-ui">
                  {contextMenu.tag.direct_count ?? 0}件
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
                    className="w-full px-3 py-1.5 text-left hover:bg-zinc-700 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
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
                        <span>「未分類」バッジを表示</span>
                      </>
                    ) : (
                      <>
                        <EyeOff className="w-3.5 h-3.5 text-zinc-400" />
                        <span>「未分類」バッジを非表示</span>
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
            className="w-full px-3 py-1.5 text-left hover:bg-violet-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
            onMouseEnter={() => setActiveSubMenu('none')}
            onClick={() => {
              const targetTag = contextMenu.tag;
              onClose();
              onAiSearchWithTag(targetTag);
            }}
          >
            <Sparkles className="w-3.5 h-3.5 text-violet-400" />
            <span>このタグでAI検索</span>
          </button>
        )}

        <div className="my-1 border-t border-zinc-800" />

        {/* 4. 子タグを作成（一本化） */}
        <button
          type="button"
          className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
          onMouseEnter={() => setActiveSubMenu('none')}
          onClick={() => {
            onStartCreateChildTag(contextMenu.tag.id);
            onClose();
          }}
        >
          <Plus className="w-3.5 h-3.5 text-blue-400" />
          <span>子タグを作成…</span>
        </button>

        {/* 5. タグを編集 / 移動 */}
        <button
          type="button"
          className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
          onMouseEnter={() => setActiveSubMenu('none')}
          onClick={() => {
            onStartEditTag(contextMenu.tag);
            onClose();
          }}
        >
          <Edit3 className="w-3.5 h-3.5 text-zinc-300" />
          <span>タグを編集 / 階層移動…</span>
        </button>

        <div className="my-1 border-t border-zinc-800" />

        {/* 6. サブメニュー: 階層内の位置固定 (例外指定) */}
        <div
          className="relative"
          onMouseEnter={() => setActiveSubMenu('pin_position')}
        >
          <button
            type="button"
            className={`w-full px-3 py-1.5 text-left flex items-center justify-between cursor-pointer transition-colors ${
              activeSubMenu === 'pin_position'
                ? 'bg-blue-600 text-white font-medium'
                : 'hover:bg-zinc-800 text-zinc-300'
            }`}
            onClick={() =>
              setActiveSubMenu((prev) => (prev === 'pin_position' ? 'none' : 'pin_position'))
            }
          >
            <div className="flex items-center gap-2">
              <Pin className="w-3.5 h-3.5 text-amber-400" />
              <span>階層内の位置固定</span>
            </div>
            <div className="flex items-center gap-1 text-[10px] text-zinc-400">
              <span>
                {contextMenu.tag.pin_position === 'top'
                  ? '📌最上部'
                  : contextMenu.tag.pin_position === 'bottom'
                  ? '⚓最下部'
                  : '通常'}
              </span>
              <ChevronRight className="w-3 h-3" />
            </div>
          </button>

          {/* 位置固定サブメニュー（右または左にホバー展開） */}
          {activeSubMenu === 'pin_position' && (
            <div
              className={`absolute z-50 w-44 bg-[#1e1e24] border border-zinc-700/80 rounded-xl shadow-2xl py-1 text-xs text-zinc-200 backdrop-blur-md animate-in fade-in zoom-in-95 duration-100 ${
                isNearBottomEdge ? 'bottom-0' : 'top-0'
              } ${isNearRightEdge ? 'right-full mr-1' : 'left-full ml-1'}`}
            >
              <div className="px-3 py-1 text-[10px] text-zinc-500 font-semibold border-b border-zinc-800">
                親ブロック内での位置
              </div>
              <button
                type="button"
                onClick={async () => {
                  await onUpdateTag(contextMenu.tag.id, { pin_position: 'none' });
                  onClose();
                }}
                className={`w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-blue-600 hover:text-white transition-colors cursor-pointer ${
                  (contextMenu.tag.pin_position ?? 'none') === 'none'
                    ? 'text-blue-400 font-bold bg-blue-600/10'
                    : 'text-zinc-300'
                }`}
              >
                <span>通常（並び順通り）</span>
                {(contextMenu.tag.pin_position ?? 'none') === 'none' && (
                  <Check className="w-3 h-3" />
                )}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onUpdateTag(contextMenu.tag.id, { pin_position: 'top' });
                  onClose();
                }}
                className={`w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-blue-600 hover:text-white transition-colors cursor-pointer ${
                  contextMenu.tag.pin_position === 'top'
                    ? 'text-amber-400 font-bold bg-amber-500/10'
                    : 'text-zinc-300'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Pin className="w-3 h-3 text-amber-400" />
                  最上部に固定
                </span>
                {contextMenu.tag.pin_position === 'top' && (
                  <Check className="w-3 h-3 text-amber-400" />
                )}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onUpdateTag(contextMenu.tag.id, { pin_position: 'bottom' });
                  onClose();
                }}
                className={`w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-blue-600 hover:text-white transition-colors cursor-pointer ${
                  contextMenu.tag.pin_position === 'bottom'
                    ? 'text-purple-400 font-bold bg-purple-500/10'
                    : 'text-zinc-300'
                }`}
              >
                <span className="flex items-center gap-1.5">
                  <Anchor className="w-3 h-3 text-purple-400" />
                  最下部に固定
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
              className={`w-full px-3 py-1.5 text-left flex items-center justify-between cursor-pointer transition-colors ${
                activeSubMenu === 'sort_rule'
                  ? 'bg-blue-600 text-white font-medium'
                  : 'hover:bg-zinc-800 text-zinc-300'
              }`}
              onClick={() =>
                setActiveSubMenu((prev) => (prev === 'sort_rule' ? 'none' : 'sort_rule'))
              }
            >
              <div className="flex items-center gap-2">
                <ArrowUpDown className="w-3.5 h-3.5 text-blue-400" />
                <span>配下の自動整列</span>
              </div>
              <div className="flex items-center gap-1 text-[10px] text-zinc-400">
                <span>
                  {contextMenu.tag.sort_rule === 'name-asc'
                    ? '五十音'
                    : contextMenu.tag.sort_rule === 'count-desc'
                    ? '件数順'
                    : contextMenu.tag.sort_rule === 'count-asc'
                    ? '件数少'
                    : contextMenu.tag.sort_rule === 'name-desc'
                    ? '五十音逆'
                    : '手動'}
                </span>
                <ChevronRight className="w-3 h-3" />
              </div>
            </button>

            {/* 自動整列サブメニュー（右または左にホバー展開） */}
            {activeSubMenu === 'sort_rule' && (
              <div
                className={`absolute z-50 w-52 bg-[#1e1e24] border border-zinc-700/80 rounded-xl shadow-2xl py-1 text-xs text-zinc-200 backdrop-blur-md animate-in fade-in zoom-in-95 duration-100 ${
                  isNearBottomEdge ? 'bottom-0' : 'top-0'
                } ${isNearRightEdge ? 'right-full mr-1' : 'left-full ml-1'}`}
              >
                <div className="px-3 py-1 text-[10px] text-zinc-500 font-semibold border-b border-zinc-800 flex items-center justify-between">
                  <span>配下タグの動的整列</span>
                  <span className="text-[9px] text-zinc-500 font-normal">自動維持</span>
                </div>
                {(
                  [
                    { rule: 'manual', label: '🖐️ 手動順（自由ドラッグ）' },
                    { rule: 'name-asc', label: '🔤 五十音順 (あ→ん / A→Z)' },
                    { rule: 'name-desc', label: '🔤 五十音順 (ん→あ / Z→A)' },
                    { rule: 'count-desc', label: '📊 登録件数順 (多い順)' },
                    { rule: 'count-asc', label: '📉 登録件数順 (少ない順)' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.rule}
                    type="button"
                    className={`w-full px-3 py-1.5 text-left flex items-center justify-between hover:bg-blue-600 hover:text-white transition-colors cursor-pointer ${
                      (contextMenu.tag.sort_rule || 'manual') === item.rule
                        ? 'text-blue-400 font-bold bg-blue-600/10'
                        : 'text-zinc-300'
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
            className="w-full px-3 py-1.5 text-left hover:bg-purple-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
            onMouseEnter={() => setActiveSubMenu('none')}
            onClick={() => {
              onOpenMergeModal(contextMenu.tag.id);
              onClose();
            }}
          >
            <Merge className="w-3.5 h-3.5 text-purple-400" />
            <span>他のタグと統合 (マージ)…</span>
          </button>
        )}

        <div className="my-1 border-t border-zinc-800" />

        {/* 9. タグ削除 */}
        <button
          type="button"
          className="w-full px-3 py-1.5 text-left hover:bg-rose-600 hover:text-white text-rose-400 flex items-center gap-2 cursor-pointer transition-colors"
          onMouseEnter={() => setActiveSubMenu('none')}
          onClick={() => {
            const tag = contextMenu.tag;
            onClose();
            onRequestDeleteTag(tag);
          }}
        >
          <Trash2 className="w-3.5 h-3.5 text-rose-400" />
          <span>タグを削除…</span>
        </button>
      </div>
    </div>
  );
});
