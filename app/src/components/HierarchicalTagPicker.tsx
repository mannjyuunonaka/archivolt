import React, { useState, useMemo, useEffect, useLayoutEffect, useRef } from 'react';
import {
  ArrowUpDown,
  Search,
  ChevronRight,
  ChevronDown,
  Check,
  X,
  Pin,
  Folder,
  FolderOpen,
  Tag as TagIcon,
  ChevronsUpDown,
  RotateCcw,
} from 'lucide-react';
import type { TagItem, TagTreeNode } from '../types.ts';
import { buildTagTree } from '../utils/tagTree.ts';
import { buildClientTagTaxonomy } from '../utils/tagTaxonomy.ts';
import { getColorVisibilityClass } from '../constants/tagColors.ts';
import { useI18n } from '../i18n/index.ts';

export interface HierarchicalTagPickerProps {
  tags: TagItem[];
  assignedTagIds: Set<number>;
  onToggleTag: (tagId: number) => void;
  onClose?: () => void;
  title?: string;
  className?: string;
  listClassName?: string;
  asModal?: boolean;
  autoFocusSearch?: boolean;
  disableEscapeHandler?: boolean;
  expandedIds?: Set<number>;
  onToggleExpand?: (tagId: number) => void;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  fileId?: number;
  sortCountOverrides?: ReadonlyMap<number, number>;
  hasPendingSortOrderChange?: boolean;
  onRefreshSortOrder?: () => void;
}

export const HierarchicalTagPicker: React.FC<HierarchicalTagPickerProps> = ({
  tags,
  assignedTagIds,
  onToggleTag,
  onClose,
  title,
  className = '',
  listClassName = 'max-h-[360px]',
  asModal = false,
  autoFocusSearch = true,
  disableEscapeHandler = false,
  expandedIds: propsExpandedIds,
  onToggleExpand: propsToggleExpand,
  onExpandAll: propsExpandAll,
  onCollapseAll: propsCollapseAll,
  fileId,
  sortCountOverrides,
  hasPendingSortOrderChange = false,
  onRefreshSortOrder,
}) => {
  const { t, locale } = useI18n();
  const effectiveTitle = title ?? t('picker.defaultTitle');
  const [search, setSearch] = useState('');
  const [internalExpandedIds, setInternalExpandedIds] = useState<Set<number>>(() => {
    // デフォルトでルート階層または子を持つ親タグを展開
    return new Set<number>();
  });
  const expandedIds = propsExpandedIds ?? internalExpandedIds;
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const savedScrollTopRef = useRef<number>(0);

  // Focus search input on mount when standalone
  useEffect(() => {
    if (!autoFocusSearch) return;
    searchInputRef.current?.focus();
  }, [autoFocusSearch]);

  // Escape key to close
  useEffect(() => {
    if (disableEscapeHandler || !onClose) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose, disableEscapeHandler]);

  // タグ階層ツリーの構築
  const tagTree = useMemo(
    () => buildTagTree(tags, { sortCountOverrides, locale }),
    [tags, sortCountOverrides, locale]
  );

  useLayoutEffect(() => {
    const el = listScrollRef.current;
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

  // ピン留めタグ
  const pinnedTags = useMemo(() => tags.filter((t) => t.is_pinned === 1), [tags]);

  // 検索クエリに基づくマッチング判定と親階層の自動展開
  const { matchedTagIds, ancestorTagIds, isSearching } = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) {
      return { matchedTagIds: new Set<number>(), ancestorTagIds: new Set<number>(), isSearching: false };
    }

    const matched = new Set<number>();
    const ancestors = new Set<number>();

    // Map parent IDs
    const parentMap = new Map<number, number | null>();
    tags.forEach((t) => parentMap.set(t.id, t.parent_id));

    // Match tags (name, aliases, and parent breadcrumb path)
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

  // 検索中ならマッチした親ノードをすべて自動展開
  const effectiveExpandedIds = useMemo(() => {
    if (!isSearching) return expandedIds;
    const combined = new Set(expandedIds);
    ancestorTagIds.forEach((id) => combined.add(id));
    return combined;
  }, [isSearching, expandedIds, ancestorTagIds]);

  const toggleExpand = (tagId: number, e: React.MouseEvent) => {
    e.stopPropagation();
    if (propsToggleExpand) {
      propsToggleExpand(tagId);
      return;
    }
    setInternalExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(tagId)) {
        next.delete(tagId);
      } else {
        next.add(tagId);
      }
      return next;
    });
  };

  const expandAll = () => {
    if (propsExpandAll) {
      propsExpandAll();
      return;
    }
    const allParentIds = new Set<number>();
    const collect = (nodes: TagTreeNode[]) => {
      for (const n of nodes) {
        if (n.children && n.children.length > 0) {
          allParentIds.add(n.id);
          collect(n.children);
        }
      }
    };
    collect(tagTree);
    setInternalExpandedIds(allParentIds);
  };

  const collapseAll = () => {
    if (propsCollapseAll) {
      propsCollapseAll();
      return;
    }
    setInternalExpandedIds(new Set());
  };

  // タグ行の再帰レンダリング（サイドバーのタグリストと統一した見た目・操作感）
  const renderTagRow = (node: TagTreeNode): React.ReactNode => {
    const hasChildren = node.children && node.children.length > 0;
    const isCategoryFolder = Boolean(node.is_category) && hasChildren;
    const isExpanded = effectiveExpandedIds.has(node.id);
    const isAssigned = assignedTagIds.has(node.id);

    // 検索モード時はマッチしたタグか祖先タグのみを表示
    if (isSearching && !matchedTagIds.has(node.id) && !ancestorTagIds.has(node.id)) {
      return null;
    }

    const isMatch = isSearching && matchedTagIds.has(node.id);
    const indentPx = 6 + Math.min(node.depth, 6) * 16;
    const taxMeta = clientTaxonomy.byId.get(node.id);
    const showParentHint = Boolean(taxMeta?.immediateParentName && (taxMeta.isDuplicateName || isMatch));

    return (
      <div key={node.id} className="select-none">
        {isCategoryFolder ? (
          <button
            type="button"
            onMouseDown={handlePreventMouseFocusScroll}
            onClick={(e) => toggleExpand(node.id, e)}
            aria-expanded={isExpanded}
            style={{ paddingLeft: `${indentPx}px` }}
            title={t('picker.categoryTitle', { name: node.name })}
            className="w-full flex items-center justify-between py-1.5 px-2 rounded-lg text-xs cursor-pointer transition-colors bg-bg-raised hover:bg-bg-raised-hover text-text-primary border border-border-default shadow-xs my-0.5 text-left"
          >
            <span className="flex items-center gap-1.5 min-w-0 flex-1">
              <span className="p-0.5 rounded shrink-0">
                {isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" style={{ color: node.color || '#3b82f6' }} />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" style={{ color: node.color || '#3b82f6' }} />
                )}
              </span>
              <span className="font-bold text-text-primary truncate tracking-wide">{node.name}</span>
              {node.pin_position === 'top' && (
                <span title={t('syncTree.pinnedTop')} className="text-[10px] text-amber-400 shrink-0">📌</span>
              )}
              {node.pin_position === 'bottom' && (
                <span title={t('syncTree.pinnedBottom')} className="text-[10px] text-purple-400 shrink-0">⚓</span>
              )}
              <span className="text-[10px] text-text-muted font-mono tabular-nums-ui px-1.5 py-0.2 rounded-full bg-bg-sunken border border-border-default ml-0.5 shrink-0">
                {node.children.length}
              </span>
            </span>
          </button>
        ) : (
          <div
            onClick={() => onToggleTag(node.id)}
            style={{ paddingLeft: `${indentPx}px` }}
            className={`group flex items-center justify-between py-1.5 px-2 rounded-lg text-xs cursor-pointer transition-colors ${
              isAssigned
                ? 'bg-accent-subtle border border-accent-border text-text-primary font-semibold shadow-xs'
                : isMatch
                ? 'bg-amber-500/15 border border-amber-500/30 text-amber-200'
                : 'hover:bg-bg-surface-hover text-text-secondary hover:text-text-primary border border-transparent'
            }`}
            title={t('picker.tapToggleTitle', { name: node.name })}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              {/* フォルダ開閉ボタン（子タグが存在する場合） */}
              {hasChildren ? (
                <button
                  type="button"
                  onMouseDown={handlePreventMouseFocusScroll}
                  onClick={(e) => toggleExpand(node.id, e)}
                  aria-expanded={isExpanded}
                  aria-label={isExpanded ? t('syncTree.collapse') : t('syncTree.expand')}
                  className="p-0.5 -ml-0.5 rounded hover:bg-white/10 shrink-0 transition-colors cursor-pointer"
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
                <span className="w-3.5 shrink-0 inline-block" />
              )}

              {/* タグアバター（登録済みの場合）またはカラーインジケーター */}
              {node.thumbnail_url ? (
                <span
                  className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center p-[1.5px] shadow-xs"
                  style={{ backgroundColor: node.color }}
                >
                  <img
                    src={node.thumbnail_url}
                    alt={node.name}
                    className="w-full h-full rounded-full object-cover bg-bg-surface"
                    loading="lazy"
                  />
                </span>
              ) : (
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 shadow-xs ${getColorVisibilityClass(
                    node.color
                  )}`}
                  style={{ backgroundColor: node.color }}
                />
              )}

              {/* タグ名（サイドバーと同じ表記） */}
              <span
                className={`truncate ${
                  isAssigned
                    ? 'font-semibold text-text-primary'
                    : hasChildren
                    ? 'font-semibold text-text-primary'
                    : 'font-medium text-text-secondary'
                } group-hover:text-text-primary`}
              >
                {node.name}
              </span>
              {showParentHint && (
                <span className="text-[10px] text-text-muted truncate max-w-[90px] shrink-0">
                  ({taxMeta?.immediateParentName})
                </span>
              )}

              {node.pin_position === 'top' && (
                <span title={t('syncTree.pinnedTop')} className="text-[10px] text-amber-400 shrink-0">📌</span>
              )}
              {node.pin_position === 'bottom' && (
                <span title={t('syncTree.pinnedBottom')} className="text-[10px] text-purple-400 shrink-0">⚓</span>
              )}
            </div>

            {/* 付与状態チェックマーク */}
            <div className="flex items-center gap-1.5 shrink-0 ml-1.5">
              {isAssigned ? (
                <span className="w-5 h-5 rounded-md bg-accent-subtle border border-accent-border text-accent-text flex items-center justify-center">
                  <Check className="w-3.5 h-3.5 stroke-[3]" />
                </span>
              ) : (
                <span className="w-5 h-5 rounded-md border border-border-default opacity-0 group-hover:opacity-70 transition-opacity" />
              )}
            </div>
          </div>
        )}

        {/* 子階層のレンダリング */}
        {hasChildren && isExpanded && (
          <div className="mt-0.5 space-y-0.5">
            {node.children.map((child) => renderTagRow(child))}
          </div>
        )}
      </div>
    );
  };

  const content = (
    <div
      ref={containerRef}
      className={`bg-bg-surface border border-border-strong rounded-xl shadow-2xl flex flex-col overflow-hidden text-text-primary ${className}`}
    >
      {/* Header */}
      <div className="px-3.5 py-2.5 border-b border-border-default flex items-center justify-between bg-bg-raised/80 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <TagIcon className="w-4 h-4 text-accent-text shrink-0" />
          <span className="text-xs font-bold text-text-primary truncate">{effectiveTitle}</span>
          <span className="px-1.5 py-0.2 rounded-full bg-accent-subtle text-accent-text border border-accent-border text-[10px] font-medium tabular-nums-ui shrink-0">
            {t('picker.assignedBadge', { count: assignedTagIds.size })}
          </span>
        </div>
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
          <button
            type="button"
            onClick={expandedIds.size > 0 ? collapseAll : expandAll}
            aria-label={expandedIds.size > 0 ? t('tagMgr.collapseAll') : t('tagMgr.expandAll')}
            className="p-1 rounded hover:bg-bg-raised-hover text-text-muted hover:text-text-primary transition-colors cursor-pointer"
            title={expandedIds.size > 0 ? t('tagMgr.collapseAll') : t('tagMgr.expandAll')}
          >
            <ChevronsUpDown className="w-3.5 h-3.5" />
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('tagPreview.close')}
              className="p-1 rounded hover:bg-bg-raised-hover text-text-muted hover:text-text-primary transition-colors ml-1 cursor-pointer"
              title={`${t('tagPreview.close')} (Esc)`}
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Search Input Bar */}
      <div className="p-2.5 border-b border-border-default bg-bg-sunken shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('picker.searchPlaceholder')}
            aria-label={t('picker.searchPlaceholder')}
            className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-bg-raised border border-border-strong text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid transition-colors"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label={t('common.clear')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-primary p-0.5 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Pinned Quick Chips (検索窓下部) */}
      {pinnedTags.length > 0 && !isSearching && (
        <div className="px-3 py-1.5 bg-bg-sunken border-b border-border-default shrink-0">
          <div className="flex items-center gap-1 text-[10px] font-semibold text-amber-400 mb-1">
            <Pin className="w-3 h-3" />
            <span>{t('picker.pinnedQuick')}</span>
          </div>
          <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto overscroll-y-contain no-scrollbar">
            {pinnedTags.map((tag) => {
              const active = assignedTagIds.has(tag.id);
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => onToggleTag(tag.id)}
                  aria-pressed={active}
                  className={`px-2 py-0.5 rounded text-[11px] font-medium flex items-center gap-1 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer ${
                    active
                      ? 'bg-accent-solid text-white font-bold shadow-xs'
                      : 'bg-bg-surface hover:bg-bg-raised-hover text-text-secondary border border-border-default'
                  }`}
                >
                  {tag.thumbnail_url ? (
                    <img
                      src={tag.thumbnail_url}
                      alt={tag.name}
                      className="w-3.5 h-3.5 rounded-full object-cover shrink-0"
                    />
                  ) : (
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: active ? '#fff' : tag.color }}
                    />
                  )}
                  <span>{tag.name}</span>
                  {active && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Tree Content Area */}
      <div
        ref={listScrollRef}
        onScroll={(e) => {
          savedScrollTopRef.current = e.currentTarget.scrollTop;
        }}
        style={{ overflowAnchor: 'none' }}
        className={`flex-1 overflow-y-auto overscroll-y-contain p-2 space-y-0.5 custom-scrollbar ${listClassName}`}
      >
        {tagTree.length === 0 ? (
          <div className="py-8 text-center text-xs text-text-muted">
            {t('picker.noTags')}
          </div>
        ) : isSearching && matchedTagIds.size === 0 ? (
          <div className="py-8 text-center text-xs text-text-muted">
            {t('picker.noSearchMatch', { query: search })}
          </div>
        ) : (
          tagTree.map((node) => renderTagRow(node))
        )}
      </div>

      {/* Footer / Stats */}
      <div className="px-3 py-2 border-t border-border-default bg-bg-sunken text-[11px] text-text-muted flex items-center justify-between shrink-0">
        <span className="tabular-nums-ui">{t('picker.totalTags', { count: tags.length })}</span>
        {isSearching && (
          <span className="text-amber-400 font-medium tabular-nums-ui">
            {t('picker.matchCount', { count: matchedTagIds.size })}
          </span>
        )}
      </div>
    </div>
  );

  if (asModal) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={effectiveTitle}
          className="w-full max-w-md animate-in zoom-in-95 duration-150"
          onClick={(e) => e.stopPropagation()}
        >
          {content}
        </div>
      </div>
    );
  }

  return content;
};
