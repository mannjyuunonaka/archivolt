import React, { useMemo, useRef, useState, useLayoutEffect } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Plus,
  Search,
  Tag as TagIcon,
  X,
} from 'lucide-react';
import type { TagItem, TagTreeNode } from '../types.ts';
import { buildTagTree } from './Sidebar.tsx';
import { PRESET_TAG_COLORS } from '../constants/tagColors.ts';

export interface LightboxSyncTagTreeProps {
  tags: TagItem[];
  assignedTagIds: Set<number>;
  expandedIds: Set<number>;
  onToggleExpand: (tagId: number) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onToggleTag: (tagId: number, currentlyAssigned: boolean) => void;
  onTagContextMenu?: (e: React.MouseEvent, tag: TagItem) => void;
  onCreateTag?: (
    name: string,
    parentId: number | null,
    color: string,
    isPinned: boolean,
    isCategory?: boolean
  ) => Promise<void>;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  fileId: number;
}

export const LightboxSyncTagTree: React.FC<LightboxSyncTagTreeProps> = ({
  tags,
  assignedTagIds,
  expandedIds,
  onToggleExpand,
  onExpandAll,
  onCollapseAll,
  onToggleTag,
  onTagContextMenu,
  onCreateTag,
  searchInputRef,
  fileId,
}) => {
  const [search, setSearch] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagParentId, setNewTagParentId] = useState<number | ''>('');
  const [newTagColor, setNewTagColor] = useState<string>('#3b82f6');
  const [isCreating, setIsCreating] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const savedScrollTopRef = useRef<number>(0);

  // 画像移動後もタグツリーのスクロール位置を厳密に維持する
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (el && el.scrollTop !== savedScrollTopRef.current) {
      el.scrollTop = savedScrollTopRef.current;
    }
  }, [fileId]);

  const tagTree = useMemo(() => buildTagTree(tags), [tags]);

  const { matchedTagIds, ancestorTagIds, isSearching } = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) {
      return {
        matchedTagIds: new Set<number>(),
        ancestorTagIds: new Set<number>(),
        isSearching: false,
      };
    }

    const matched = new Set<number>();
    const ancestors = new Set<number>();
    const parentMap = new Map<number, number | null>();
    tags.forEach((t) => parentMap.set(t.id, t.parent_id));

    tags.forEach((t) => {
      if (t.name.toLowerCase().includes(q)) {
        matched.add(t.id);
        let curr = t.parent_id;
        while (curr !== null && parentMap.has(curr)) {
          ancestors.add(curr);
          curr = parentMap.get(curr) ?? null;
        }
      }
    });

    return { matchedTagIds: matched, ancestorTagIds: ancestors, isSearching: true };
  }, [tags, search]);

  const effectiveExpandedIds = useMemo(() => {
    if (!isSearching) return expandedIds;
    const combined = new Set(expandedIds);
    ancestorTagIds.forEach((id) => combined.add(id));
    return combined;
  }, [isSearching, expandedIds, ancestorTagIds]);

  const renderNode = (node: TagTreeNode): React.ReactNode => {
    if (isSearching && !matchedTagIds.has(node.id) && !ancestorTagIds.has(node.id)) {
      return null;
    }

    const hasChildren = node.children && node.children.length > 0;
    const isExpanded = effectiveExpandedIds.has(node.id);
    const isCategoryFolder = Boolean(node.is_category);
    const isAssigned = assignedTagIds.has(node.id);
    const isMatch = isSearching && matchedTagIds.has(node.id);
    const displayCount = node.recursive_count ?? node.direct_count ?? node.count;

    return (
      <div key={node.id} className="select-none">
        <div
          style={{ paddingLeft: `${6 + Math.min(node.depth, 6) * 14}px` }}
          onContextMenu={(e) => {
            if (!onTagContextMenu) return;
            e.preventDefault();
            e.stopPropagation();
            onTagContextMenu(e, node);
          }}
          className={`group flex items-center justify-between gap-1 pr-2 py-1 rounded-lg text-xs transition-colors ${
            isCategoryFolder
              ? 'text-zinc-200 hover:text-white hover:bg-[#28282e]'
              : isAssigned
              ? 'bg-blue-600/25 border border-blue-500/45 text-blue-100 font-semibold shadow-xs'
              : isMatch
              ? 'bg-amber-500/15 border border-amber-500/30 text-amber-200'
              : 'text-zinc-300 hover:text-white hover:bg-[#28282e] border border-transparent'
          }`}
        >
          {isCategoryFolder ? (
            <button
              type="button"
              onClick={() => onToggleExpand(node.id)}
              title={`分類見出し: #${node.name}（クリックで開閉）`}
              className="flex items-center gap-1.5 min-w-0 flex-1 text-left py-0.5 cursor-pointer"
            >
              <span className="p-0.5 rounded shrink-0">
                {isExpanded ? (
                  <ChevronDown
                    className="w-3.5 h-3.5"
                    style={{ color: node.color || '#3b82f6' }}
                  />
                ) : (
                  <ChevronRight
                    className="w-3.5 h-3.5"
                    style={{ color: node.color || '#3b82f6' }}
                  />
                )}
              </span>
              <span className="font-bold text-zinc-100 truncate tracking-wide text-xs">
                {node.name}
              </span>
              {node.pin_position === 'top' && (
                <span title="最上部に固定中" className="text-[10px] text-amber-400 shrink-0">
                  📌
                </span>
              )}
              {node.pin_position === 'bottom' && (
                <span title="最下部に固定中" className="text-[10px] text-purple-400 shrink-0">
                  ⚓
                </span>
              )}
              {hasChildren && (
                <span className="text-[10px] text-zinc-400 font-mono px-1.5 rounded-full bg-zinc-800/90 border border-zinc-700/60 ml-auto shrink-0">
                  {node.children.length}
                </span>
              )}
            </button>
          ) : (
            <>
              <div className="flex items-center gap-1 min-w-0 flex-1">
                {hasChildren ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleExpand(node.id);
                    }}
                    className="p-0.5 rounded hover:bg-white/10 shrink-0 cursor-pointer"
                    title={isExpanded ? '折りたたむ' : '展開する'}
                  >
                    {isExpanded ? (
                      <ChevronDown
                        className="w-3.5 h-3.5"
                        style={{ color: node.color || '#3b82f6' }}
                      />
                    ) : (
                      <ChevronRight
                        className="w-3.5 h-3.5"
                        style={{ color: node.color || '#3b82f6' }}
                      />
                    )}
                  </button>
                ) : (
                  <span className="w-4.5 shrink-0" />
                )}

                <button
                  type="button"
                  onClick={() => onToggleTag(node.id, isAssigned)}
                  title={
                    isAssigned
                      ? `#${node.name}（付与済み — クリックで解除）`
                      : `#${node.name}（未付与 — クリックで付与）`
                  }
                  className="flex items-center gap-2 min-w-0 flex-1 text-left py-0.5 cursor-pointer"
                >
                  {node.thumbnail_url ? (
                    <span
                      className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center p-[1.5px] shadow-xs"
                      style={{ backgroundColor: node.color }}
                    >
                      <img
                        src={node.thumbnail_url}
                        alt={node.name}
                        className="w-full h-full rounded-full object-cover bg-zinc-900"
                        loading="lazy"
                      />
                    </span>
                  ) : (
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: node.color }}
                    />
                  )}
                  <span className="truncate">#{node.name}</span>
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {typeof displayCount === 'number' && (
                  <span className="text-[10px] font-mono text-zinc-500">
                    {displayCount}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onToggleTag(node.id, isAssigned)}
                  className={`w-4 h-4 rounded flex items-center justify-center transition-colors cursor-pointer ${
                    isAssigned
                      ? 'bg-blue-500 text-white'
                      : 'border border-zinc-600/80 text-transparent group-hover:border-zinc-400'
                  }`}
                  aria-label={isAssigned ? `${node.name} を外す` : `${node.name} を付与`}
                >
                  <Check className="w-3 h-3 stroke-[3]" />
                </button>
              </div>
            </>
          )}
        </div>

        {hasChildren && isExpanded && (
          <div className="space-y-0.5">{node.children.map((child) => renderNode(child))}</div>
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 rounded-xl bg-[#16161b] border border-[#2a2a32] overflow-hidden">
      {/* 固定ヘッダー（検索・全開/全閉） */}
      <div className="px-2.5 py-2 border-b border-[#26262e] space-y-1.5 shrink-0 bg-[#19191f]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-zinc-300 flex items-center gap-1.5">
            <TagIcon className="w-3.5 h-3.5 text-blue-400" />
            <span>タグ一覧 (サイドバー同期)</span>
          </span>
          <div className="flex items-center gap-1">
            {onCreateTag && (
              <button
                type="button"
                onClick={() => setShowCreateForm((v) => !v)}
                title="拡大ビュワーを閉じずに新しいタグを作成"
                className={`px-1.5 py-0.5 rounded text-[10px] flex items-center gap-0.5 transition-colors border cursor-pointer ${
                  showCreateForm
                    ? 'bg-blue-600/30 border-blue-500/60 text-blue-200'
                    : 'text-blue-400 hover:text-blue-300 hover:bg-[#28282e] border-zinc-700/60'
                }`}
              >
                <Plus className="w-3 h-3" />
                <span>新規</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (expandedIds.size > 0) {
                  onCollapseAll();
                } else {
                  onExpandAll();
                }
              }}
              title={
                expandedIds.size > 0
                  ? 'すべての階層を折りたたむ (ルートのみ)'
                  : 'すべての階層を展開する'
              }
              className="px-1.5 py-0.5 rounded text-[10px] text-zinc-400 hover:text-zinc-100 hover:bg-[#28282e] transition-colors border border-zinc-700/60 cursor-pointer"
            >
              {expandedIds.size > 0 ? '全閉' : '全開'}
            </button>
          </div>
        </div>

        {showCreateForm && onCreateTag && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const trimmed = newTagName.trim();
              if (!trimmed || isCreating) return;
              setIsCreating(true);
              try {
                const parentId = newTagParentId === '' ? null : Number(newTagParentId);
                await onCreateTag(trimmed, parentId, newTagColor, false, false);
                if (parentId !== null && !expandedIds.has(parentId)) {
                  onToggleExpand(parentId);
                }
                setNewTagName('');
                setShowCreateForm(false);
              } finally {
                setIsCreating(false);
              }
            }}
            className="p-2 rounded-lg bg-[#141418] border border-blue-500/30 space-y-1.5"
          >
            <input
              type="text"
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder="新しいタグ名…"
              autoFocus
              className="w-full px-2 py-1 text-xs rounded bg-[#222229] border border-[#32323c] text-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
            />
            <select
              value={newTagParentId}
              onChange={(e) => setNewTagParentId(e.target.value ? Number(e.target.value) : '')}
              className="w-full px-2 py-1 text-[11px] rounded bg-[#222229] border border-[#32323c] text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
            >
              <option value="">親なし（ルート）</option>
              {tags.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.is_category ? '📁 ' : ''}#{t.name}
                </option>
              ))}
            </select>
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1 flex-wrap">
                {PRESET_TAG_COLORS.slice(6, 18).map((c) => (
                  <button
                    key={c.hex}
                    type="button"
                    onClick={() => setNewTagColor(c.hex)}
                    className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                      newTagColor === c.hex ? 'ring-2 ring-white scale-110' : 'opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c.hex }}
                    title={c.name}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="px-2 py-0.5 rounded text-[10px] bg-zinc-800 text-zinc-300 hover:bg-zinc-700 cursor-pointer"
                >
                  中止
                </button>
                <button
                  type="submit"
                  disabled={isCreating || !newTagName.trim()}
                  className="px-2 py-0.5 rounded text-[10px] bg-blue-600 hover:bg-blue-500 text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  作成
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                if (search) setSearch('');
                else e.currentTarget.blur();
              }
            }}
            placeholder="タグを絞り込み… (/)"
            className="w-full pl-7 pr-6 py-1 text-xs rounded-md bg-[#222229] border border-[#32323c] text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="p-0.5 text-zinc-400 hover:text-white absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
              title="検索をクリア"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* スクロール位置固定の階層タグリスト */}
      <div
        ref={scrollContainerRef}
        onScroll={(e) => {
          savedScrollTopRef.current = e.currentTarget.scrollTop;
        }}
        className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain p-1.5 space-y-0.5"
      >
        {tagTree.length > 0 ? (
          tagTree.map((node) => renderNode(node))
        ) : (
          <div className="text-xs text-zinc-500 text-center py-4">
            タグがまだありません
          </div>
        )}
      </div>
    </div>
  );
};
