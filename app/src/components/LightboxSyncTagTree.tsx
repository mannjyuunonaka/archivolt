import React, { useMemo, useRef, useState, useLayoutEffect, useEffect } from 'react';
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  Plus,
  Search,
  Tag as TagIcon,
  X,
} from 'lucide-react';
import type { TagItem, TagTreeNode } from '../types.ts';
import { buildTagTree } from '../utils/tagTree.ts';
import { buildClientTagTaxonomy } from '../utils/tagTaxonomy.ts';
import { PRESET_TAG_COLORS, getTagColorName } from '../constants/tagColors.ts';
import { useI18n } from '../i18n/index.ts';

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
  focusTagRequest?: { id: number; nonce: number } | null;
  sortCountOverrides?: ReadonlyMap<number, number>;
  hasPendingSortOrderChange?: boolean;
  onRefreshSortOrder?: () => void;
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
  focusTagRequest,
  sortCountOverrides,
  hasPendingSortOrderChange = false,
  onRefreshSortOrder,
}) => {
  const { t, locale } = useI18n();
  const [search, setSearch] = useState('');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagParentId, setNewTagParentId] = useState<number | ''>('');
  const [newTagColor, setNewTagColor] = useState<string>('#3b82f6');
  const [isCreating, setIsCreating] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const savedScrollTopRef = useRef<number>(0);

  const tagTree = useMemo(
    () => buildTagTree(tags, { sortCountOverrides, locale }),
    [tags, sortCountOverrides, locale]
  );

  // 画像移動・タグ更新・再描画後もタグツリーのスクロール位置を厳密に維持する
  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (el && el.scrollTop !== savedScrollTopRef.current) {
      el.scrollTop = savedScrollTopRef.current;
    }
  }, [fileId, tagTree, assignedTagIds]);

  const handlePreventMouseFocusScroll = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement && activeEl !== e.currentTarget) {
      activeEl.blur();
    }
  };

  const clientTaxonomy = useMemo(() => buildClientTagTaxonomy(tags), [tags]);

  // Jump/expand target facet root cleanly with proper rAF cleanup (container-local scroll only)
  useEffect(() => {
    if (!focusTagRequest) return;
    const targetId = focusTagRequest.id;
    const parentMap = new Map<number, number | null>(tags.map((t) => [t.id, t.parent_id]));
    const toExpand: number[] = [targetId];
    const seen = new Set<number>([targetId]);
    let cur = parentMap.get(targetId) ?? null;
    while (cur !== null && !seen.has(cur)) {
      seen.add(cur);
      toExpand.push(cur);
      cur = parentMap.get(cur) ?? null;
    }
    for (const id of toExpand) {
      if (!expandedIds.has(id)) {
        onToggleExpand(id);
      }
    }
    const rafId = window.requestAnimationFrame(() => {
      const container = scrollContainerRef.current;
      if (!container) return;
      const el = container.querySelector<HTMLElement>(`[data-sync-tag-id="${targetId}"]`);
      if (el) {
        const containerRect = container.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const rawTop =
          container.scrollTop +
          (elRect.top - containerRect.top) -
          (container.clientHeight - elRect.height) / 2;
        const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
        const targetTop = Math.max(0, Math.min(maxScrollTop, rawTop));
        savedScrollTopRef.current = targetTop;
        container.scrollTo({ top: targetTop, behavior: 'smooth' });
      }
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
    // Intentionally trigger only when focusTagRequest nonce changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTagRequest?.nonce]);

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
      const taxMeta = clientTaxonomy.byId.get(t.id);
      const haystack = `${t.name}\n${t.aliases || ''}\n${taxMeta?.parentPath || ''}`.toLowerCase();
      if (haystack.includes(q)) {
        matched.add(t.id);
        let curr = t.parent_id;
        while (curr !== null && parentMap.has(curr)) {
          ancestors.add(curr);
          curr = parentMap.get(curr) ?? null;
        }
      }
    });

    return { matchedTagIds: matched, ancestorTagIds: ancestors, isSearching: true };
  }, [tags, search, clientTaxonomy]);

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
    const taxMeta = clientTaxonomy.byId.get(node.id);
    const showParentHint = Boolean(taxMeta?.immediateParentName && (taxMeta.isDuplicateName || isMatch));

    return (
      <div key={node.id} data-sync-tag-id={node.id} className="select-none">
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
              ? 'text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover'
              : isAssigned
              ? 'bg-blue-600/25 border border-blue-500/45 text-blue-100 font-semibold shadow-xs'
              : isMatch
              ? 'bg-amber-500/15 border border-amber-500/30 text-amber-200'
              : 'text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover border border-transparent'
          }`}
        >
          {isCategoryFolder ? (
            <button
              type="button"
              aria-expanded={isExpanded}
              onMouseDown={handlePreventMouseFocusScroll}
              onClick={() => onToggleExpand(node.id)}
              title={t('syncTree.categoryTitle', { name: node.name })}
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
              <span className="font-bold text-text-primary truncate tracking-wide text-xs">
                {node.name}
              </span>
              {node.pin_position === 'top' && (
                <span title={t('syncTree.pinnedTop')} className="text-[10px] text-amber-400 shrink-0">
                  📌
                </span>
              )}
              {node.pin_position === 'bottom' && (
                <span title={t('syncTree.pinnedBottom')} className="text-[10px] text-purple-400 shrink-0">
                  ⚓
                </span>
              )}
              {hasChildren && (
                <span className="text-[10px] text-text-muted font-mono tabular-nums-ui px-1.5 rounded-full bg-bg-raised border border-border-default/80 ml-auto shrink-0">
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
                    aria-expanded={isExpanded}
                    aria-label={isExpanded ? t('syncTree.collapse') : t('syncTree.expand')}
                    onMouseDown={handlePreventMouseFocusScroll}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleExpand(node.id);
                    }}
                    className="p-0.5 rounded hover:bg-white/10 shrink-0 cursor-pointer"
                    title={isExpanded ? t('syncTree.collapse') : t('syncTree.expand')}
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
                  onMouseDown={handlePreventMouseFocusScroll}
                  onClick={() => onToggleTag(node.id, isAssigned)}
                  title={
                    isAssigned
                      ? t('syncTree.assignedTitle', { name: node.name })
                      : t('syncTree.unassignedTitle', { name: node.name })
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
                        className="w-full h-full rounded-full object-cover bg-bg-sunken"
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
                  {showParentHint && (
                    <span className="text-[10px] text-text-muted truncate max-w-[80px] shrink-0">
                      ({taxMeta?.immediateParentName})
                    </span>
                  )}
                </button>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {typeof displayCount === 'number' && (
                  <span className="text-[10px] font-mono tabular-nums-ui text-text-muted">
                    {displayCount}
                  </span>
                )}
                <button
                  type="button"
                  aria-pressed={isAssigned}
                  onMouseDown={handlePreventMouseFocusScroll}
                  onClick={() => onToggleTag(node.id, isAssigned)}
                  className={`w-4 h-4 rounded flex items-center justify-center transition-colors cursor-pointer ${
                    isAssigned
                      ? 'bg-accent-solid-hover text-white'
                      : 'border border-border-strong text-transparent group-hover:border-text-muted'
                  }`}
                  aria-label={
                    isAssigned
                      ? t('syncTree.removeAria', { name: node.name })
                      : t('syncTree.assignAria', { name: node.name })
                  }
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
    <div className="flex flex-col flex-1 min-h-0 rounded-xl bg-bg-sunken border border-border-default overflow-hidden">
      {/* 固定ヘッダー（検索・全開/全閉） */}
      <div className="px-2.5 py-2 border-b border-border-subtle space-y-1.5 shrink-0 bg-bg-surface">
        <div className="flex items-center justify-between gap-1.5 min-w-0">
          <span className="text-[11px] font-semibold text-text-secondary flex items-center gap-1.5 min-w-0">
            <TagIcon className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span className="truncate">{t('syncTree.heading')}</span>
          </span>
          <div className="flex items-center gap-1 shrink-0 whitespace-nowrap">
            {hasPendingSortOrderChange && onRefreshSortOrder && (
              <button
                type="button"
                onClick={onRefreshSortOrder}
                title={t('syncTree.refreshSortTitle')}
                className="px-1.5 py-0.5 rounded text-[10px] flex items-center gap-0.5 transition-colors border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 cursor-pointer"
              >
                <ArrowUpDown className="w-2.5 h-2.5 shrink-0" />
                <span>{t('syncTree.refreshSort')}</span>
              </button>
            )}
            {onCreateTag && (
              <button
                type="button"
                aria-expanded={showCreateForm}
                onClick={() => setShowCreateForm((v) => !v)}
                title={t('syncTree.newTagTitle')}
                className={`px-1.5 py-0.5 rounded text-[10px] flex items-center gap-0.5 transition-colors border cursor-pointer ${
                  showCreateForm
                    ? 'bg-blue-600/30 border-blue-500/60 text-blue-200'
                    : 'text-blue-400 hover:text-blue-300 hover:bg-bg-surface-hover border-border-default/80'
                }`}
              >
                <Plus className="w-3 h-3" />
                <span>{t('syncTree.newTag')}</span>
              </button>
            )}
            <button
              type="button"
              aria-expanded={expandedIds.size > 0}
              onClick={() => {
                if (expandedIds.size > 0) {
                  onCollapseAll();
                } else {
                  onExpandAll();
                }
              }}
              title={
                expandedIds.size > 0
                  ? t('syncTree.collapseAllTitle')
                  : t('syncTree.expandAllTitle')
              }
              className="px-1.5 py-0.5 rounded text-[10px] text-text-muted hover:text-text-primary hover:bg-bg-surface-hover transition-colors border border-border-default/80 cursor-pointer"
            >
              {expandedIds.size > 0 ? t('syncTree.collapseAll') : t('syncTree.expandAll')}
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
            className="p-2 rounded-lg bg-bg-canvas border border-blue-500/30 space-y-1.5"
          >
            <input
              type="text"
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder={t('syncTree.newTagPlaceholder')}
              aria-label={t('syncTree.newTagPlaceholder')}
              autoFocus
              className="w-full px-2 py-1 text-xs rounded bg-bg-raised border border-border-input text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid-hover"
            />
            <select
              value={newTagParentId}
              aria-label={t('syncTree.noParentRoot')}
              onChange={(e) => setNewTagParentId(e.target.value ? Number(e.target.value) : '')}
              className="w-full px-2 py-1 text-[11px] rounded bg-bg-raised border border-border-input text-text-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid-hover"
            >
              <option value="">{t('syncTree.noParentRoot')}</option>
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
                    aria-label={getTagColorName(c, locale)}
                    aria-pressed={newTagColor === c.hex}
                    onClick={() => setNewTagColor(c.hex)}
                    className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                      newTagColor === c.hex ? 'ring-2 ring-white scale-110' : 'opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c.hex }}
                    title={getTagColorName(c, locale)}
                  />
                ))}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="px-2 py-0.5 rounded text-[10px] bg-bg-raised text-text-secondary hover:bg-bg-raised-hover cursor-pointer"
                >
                  {t('syncTree.cancel')}
                </button>
                <button
                  type="submit"
                  disabled={isCreating || !newTagName.trim()}
                  className="px-2 py-0.5 rounded text-[10px] bg-accent-solid hover:bg-accent-solid-hover text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {t('syncTree.create')}
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-text-muted absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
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
            placeholder={t('syncTree.searchPlaceholder')}
            aria-label={t('syncTree.searchPlaceholder')}
            className="w-full pl-7 pr-6 py-1 text-xs rounded-md bg-bg-raised border border-border-input text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid-hover"
          />
          {search && (
            <button
              type="button"
              aria-label={t('syncTree.clearSearch')}
              onClick={() => setSearch('')}
              className="p-0.5 text-text-muted hover:text-text-primary absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
              title={t('syncTree.clearSearch')}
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
        style={{ overflowAnchor: 'none' }}
        className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain p-1.5 space-y-0.5"
      >
        {tagTree.length > 0 ? (
          tagTree.map((node) => renderNode(node))
        ) : (
          <div className="text-xs text-text-muted text-center py-4">
            {t('syncTree.empty')}
          </div>
        )}
      </div>
    </div>
  );
};
