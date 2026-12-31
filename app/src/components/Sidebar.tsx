import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  Tag as TagIcon,
  Pin,
  Plus,
  ChevronRight,
  ChevronDown,
  FolderOpen,
  Ban,
  X,
  FolderInput,
  GripVertical,
  PanelLeftClose,
} from 'lucide-react';
import type {
  TagItem,
  TagTreeNode,
  TagUpdatePayload,
  SmartListItem,
  TagPresetItem,
  WatchedFolderItem,
  SearchQueryState,
  SystemStats,
} from '../types.ts';
import { useTagTreeExpandedState } from '../hooks/useTagTreeExpandedState.ts';
import { useSidebarResizeAndAutoScroll } from '../hooks/useSidebarResizeAndAutoScroll.ts';
import { buildTagTree, sortTagNodes, shouldShowUnclassifiedBadge } from '../utils/tagTree.ts';
import {
  PRESET_COLOR_HEXES,
  getColorVisibilityClass,
} from '../constants/tagColors.ts';
import { TagColorPicker } from './TagColorPicker.tsx';
import { useI18n } from '../i18n/index.ts';
import { SidebarLibraryNav } from './sidebar/SidebarLibraryNav.tsx';
import { SidebarPinnedSection } from './sidebar/SidebarPinnedSection.tsx';
import {
  SidebarTagContextMenu,
  type SidebarTagContextMenuState,
} from './sidebar/SidebarTagContextMenu.tsx';
import { SidebarTagModals } from './sidebar/SidebarTagModals.tsx';

export { buildTagTree, sortTagNodes };

interface SidebarProps {
  stats: SystemStats | null;
  tags: TagItem[];
  smartLists: SmartListItem[];
  folders: WatchedFolderItem[];
  query: SearchQueryState;
  activeSmartListId: number | null;
  favoriteOnly?: boolean;
  favoriteCount?: number;
  onToggleFavoriteOnly?: () => void;
  onDropFilesToFavorite?: (fileIds?: number[]) => Promise<void>;
  selectedCount: number;
  draggingFileIds: number[];
  dropBehavior?: 'move' | 'add';
  onChangeDropBehavior?: (mode: 'move' | 'add') => void;
  onDropFilesToTag: (tagId: number, fileIds?: number[], forceAdd?: boolean) => Promise<void>;
  onDropFilesToUntagged: (fileIds?: number[]) => Promise<void>;
  onDropFilesToTrash: (fileIds?: number[]) => Promise<void>;
  onDropExternalFilesToTag?: (tagId: number, files: File[]) => void;
  onRefreshAll?: () => Promise<void>;
  onResetLibraryView: (overrides?: Partial<SearchQueryState>) => void;
  onSelectSmartList: (list: SmartListItem) => void;
  onDeleteSmartList: (id: number) => void;
  onToggleIncludeTag: (tagId: number, append?: boolean) => void;
  onToggleExcludeTag: (tagId: number) => void;
  onSelectParentUnclassified?: (tagId: number) => void;
  onAiSearchWithTag?: (tag: TagItem) => void;
  isAiSearchActive?: boolean;
  onCreateTag: (name: string, parentId: number | null, color: string, isPinned: boolean, isCategory?: boolean) => Promise<void>;
  onUpdateTag: (id: number, payload: TagUpdatePayload) => Promise<void>;
  onOpenTagCropModal?: (tag: TagItem, imageUrl: string, fileId?: number) => void;
  onDeleteTag: (id: number, keepChildren?: boolean) => Promise<void>;
  onDeleteTagOptimistic?: (tag: TagItem, keepChildren?: boolean) => Promise<void>;
  onOpenFolderModal: () => void;
  onOpenDuplicateModal?: () => void;
  onOpenAiSettings?: () => void;
  aiBatchStatus?: {
    isRunning: boolean;
    progressPercent: number;
    unembeddedCount: number;
    autoEnabled?: boolean;
    jobMode?: 'manual' | 'auto' | null;
  } | null;
  onOpenMergeModal?: (tagId: number) => void;
  activePage: 'gallery' | 'tag-manager' | 'smart-list-manager' | 'sandbox';
  onOpenTagManager: () => void;
  onOpenSmartListManager?: () => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
  isCollapsedDesktop?: boolean;
  onToggleCollapseDesktop?: () => void;
  isCompactViewport?: boolean;
  relatedTagCounts?: Map<number, number>;
  hasActiveFilters?: boolean;
  expandedIds?: Set<number>;
  onToggleExpandTag?: (id: number) => void;
  onCollapseAllTags?: () => void;
  onExpandAllTags?: () => void;
  onMoveTagOptimistic?: (tagId: number, targetParentId: number | null) => Promise<void>;
  onReorderTagsOptimistic?: (
    updates: Array<{ id: number; parent_id?: number | null; sort_order: number }>,
    msg?: string
  ) => Promise<void>;
  tagPresets?: TagPresetItem[];
  activePresetId?: number | null;
  onApplyTagPreset?: (presetId: number) => Promise<void>;
  onCreateTagPreset?: (name: string, tagIds?: number[]) => Promise<void>;
  onUpdateTagPreset?: (presetId: number, name?: string, tagIds?: number[]) => Promise<void>;
  onDeleteTagPreset?: (presetId: number) => Promise<void>;
  onClearAllPins?: () => Promise<void>;
  externalEditingTag?: TagItem | null;
  onCloseExternalEditingTag?: () => void;
}

const PRESET_COLORS = PRESET_COLOR_HEXES;

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  stats,
  tags,
  smartLists,
  folders,
  query,
  activeSmartListId,
  favoriteOnly,
  favoriteCount,
  onToggleFavoriteOnly,
  onDropFilesToFavorite,
  selectedCount,
  draggingFileIds,
  dropBehavior = 'add',
  onChangeDropBehavior,
  onDropFilesToTag,
  onDropFilesToUntagged,
  onDropFilesToTrash,
  onDropExternalFilesToTag,
  onRefreshAll,
  onResetLibraryView,
  onSelectSmartList,
  onDeleteSmartList,
  onToggleIncludeTag,
  onToggleExcludeTag,
  onSelectParentUnclassified,
  onAiSearchWithTag,
  isAiSearchActive = false,
  onCreateTag,
  onUpdateTag,
  onOpenTagCropModal,
  onDeleteTag,
  onDeleteTagOptimistic,
  onOpenFolderModal,
  onOpenDuplicateModal,
  onOpenAiSettings,
  aiBatchStatus,
  onOpenMergeModal,
  activePage,
  onOpenTagManager,
  onOpenSmartListManager,
  isOpenMobile,
  onCloseMobile,
  isCollapsedDesktop = false,
  onToggleCollapseDesktop,
  isCompactViewport = false,
  relatedTagCounts,
  hasActiveFilters = false,
  expandedIds: propsExpandedIds,
  onToggleExpandTag: propsToggleExpand,
  onCollapseAllTags: propsCollapseAll,
  onExpandAllTags: propsExpandAll,
  onReorderTagsOptimistic,
  tagPresets = [],
  activePresetId = null,
  onApplyTagPreset,
  onCreateTagPreset,
  onUpdateTagPreset,
  onDeleteTagPreset,
  onClearAllPins,
  externalEditingTag,
  onCloseExternalEditingTag,
}) => {
  const { locale, setLocale, t } = useI18n();
  // 展開状態の共通永続化（localStorage: allusion_vault_expanded_tags）
  const internalExpanded = useTagTreeExpandedState();
  const expandedIds = propsExpandedIds ?? internalExpanded.expandedIds;
  const toggleExpand = propsToggleExpand ?? internalExpanded.toggleExpand;
  const collapseAllTags = propsCollapseAll ?? internalExpanded.collapseAll;
  const expandAllTags = propsExpandAll ?? (() => internalExpanded.expandAll(tags.map((t) => t.id)));
  const setExpandedIds = internalExpanded.setExpandedIds;
  const [creatingParentId, setCreatingParentId] = useState<number | null | false>(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState('#3b82f6');
  const [newTagPinned, setNewTagPinned] = useState(false);
  const [newTagIsCategory, setNewTagIsCategory] = useState(false);

  const [editingTag, setEditingTag] = useState<TagItem | null>(null);
  const [confirmDeleteTag, setConfirmDeleteTag] = useState<TagItem | null>(null);

  // Drag-over highlight state
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [draggingTagId, setDraggingTagId] = useState<number | null>(null);
  const draggingTagIdRef = useRef<number | null>(null);
  const [tagDropIndicator, setTagDropIndicator] = useState<{
    targetId: number | 'root';
    pos: 'before' | 'inside' | 'after';
  } | null>(null);
  const autoExpandTimerRef = useRef<number | null>(null);

  // Context Menu State (PC: Right Click / Touch: Long Press)
  const [contextMenu, setContextMenu] = useState<SidebarTagContextMenuState | null>(null);
  const longPressTimerRef = useRef<number | null>(null);

  const {
    sidebarWidth,
    isResizingSidebar,
    handleStartResize,
    handleDoubleClickResize,
    scrollContainerRef,
    dragScrollRef,
    checkSidebarAutoScroll,
    stopSidebarAutoScroll,
    handleSidebarDropOrEnd,
  } = useSidebarResizeAndAutoScroll({
    draggingFileIdsLength: draggingFileIds.length,
    draggingTagIdRef,
  });

  const handleTouchStartTag = useCallback((node: TagItem, e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const touch = e.touches[0];
    const clientX = touch.clientX;
    const clientY = touch.clientY;

    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
    }

    longPressTimerRef.current = window.setTimeout(() => {
      setContextMenu({
        mouseX: clientX,
        mouseY: clientY,
        tag: node,
      });
    }, 500);
  }, []);

  const handleTouchEndOrMoveTag = useCallback(() => {
    if (longPressTimerRef.current) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const tagTree = useMemo(() => buildTagTree(tags, { locale }), [tags, locale]);
  const tagByIdMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);
  const pinnedTags = useMemo(() => tags.filter((t) => t.is_pinned === 1 && !t.is_category), [tags]);
  const isDraggingMedia = draggingFileIds.length > 0;
  // Facet highlighting/dimming is active ONLY when combining 2 or more tags
  const isMultiTagFiltering = (query.includeTagIds.length + query.excludeTagIds.length) >= 2;

  const isDescendant = (sourceId: number, targetId: number): boolean => {
    let curr: number | null = targetId;
    const visited = new Set<number>();
    while (curr !== null) {
      if (curr === sourceId) return true;
      if (visited.has(curr)) break;
      visited.add(curr);
      curr = tagByIdMap.get(curr)?.parent_id ?? null;
    }
    return false;
  };

  const handleReorderSidebarTag = async (
    draggedId: number,
    targetId: number | 'root',
    pos: 'before' | 'inside' | 'after'
  ) => {
    const draggedTag = tagByIdMap.get(draggedId);
    if (!draggedTag) return;

    let newParentId: number | null = null;
    if (targetId === 'root') {
      newParentId = null;
    } else {
      if (draggedId === targetId || isDescendant(draggedId, targetId)) return;
      const targetTag = tagByIdMap.get(targetId);
      if (!targetTag) return;
      newParentId = pos === 'inside' ? targetTag.id : targetTag.parent_id;
    }

    const siblings = tags
      .filter((t) => t.parent_id === newParentId && t.id !== draggedId)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

    let insertIndex = siblings.length;
    if (targetId !== 'root' && pos !== 'inside') {
      const idx = siblings.findIndex((t) => t.id === targetId);
      if (idx !== -1) {
        insertIndex = pos === 'before' ? idx : idx + 1;
      }
    }

    siblings.splice(insertIndex, 0, { ...draggedTag, parent_id: newParentId });
    const updates = siblings.map((t, index) => ({
      id: t.id,
      parent_id: newParentId,
      sort_order: (index + 1) * 10,
    }));

    if (onReorderTagsOptimistic) {
      await onReorderTagsOptimistic(
        updates,
        t('sidebar.tagMoved', { name: draggedTag.name })
      );
      if (newParentId !== null) {
        internalExpanded.expandTag(newParentId);
      }
      return;
    }

    await fetch('/api/tags/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates }),
    });
    if (newParentId !== null) {
      internalExpanded.expandTag(newParentId);
    }
    if (onRefreshAll) {
      await onRefreshAll();
    }
  };

  const extractDroppedIds = useCallback((e: React.DragEvent): number[] | undefined => {
    try {
      const raw = e.dataTransfer.getData('application/x-allusion-media');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map(Number);
        }
      }
    } catch {
      // fallback to draggingFileIds state
    }
    return draggingFileIds.length > 0 ? draggingFileIds : undefined;
  }, [draggingFileIds]);

  const handleStartCreateTag = useCallback((parentId: number | null) => {
    setCreatingParentId(parentId);
    setNewTagName('');
    setNewTagColor(PRESET_COLORS[Math.floor(Math.random() * PRESET_COLORS.length)]);
    setNewTagPinned(false);
    if (parentId !== null) {
      internalExpanded.expandTag(parentId);
    }
  }, [internalExpanded]);

  const handleStartCreateChildTag = useCallback((parentId: number) => {
    handleStartCreateTag(parentId);
    setNewTagIsCategory(false);
  }, [handleStartCreateTag]);

  const handleSubmitCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim() || creatingParentId === false) return;
    await onCreateTag(newTagName.trim(), creatingParentId, newTagColor, newTagPinned, newTagIsCategory);
    setCreatingParentId(false);
    setNewTagName('');
    setNewTagIsCategory(false);
  };

  const handleStartEdit = useCallback((tag: TagItem) => {
    setEditingTag(tag);
  }, []);

  useEffect(() => {
    if (externalEditingTag) {
      setEditingTag(externalEditingTag);
    }
  }, [externalEditingTag]);

  const handleCloseContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  const handleCloseEditModal = useCallback(() => {
    setEditingTag(null);
    onCloseExternalEditingTag?.();
  }, [onCloseExternalEditingTag]);

  const handleClearEditingTagOnly = useCallback(() => {
    setEditingTag(null);
  }, []);

  const handleRequestDeleteFromEdit = useCallback((tag: TagItem) => {
    setEditingTag(null);
    setConfirmDeleteTag(tag);
  }, []);

  const handleCloseDeleteModal = useCallback(() => {
    setConfirmDeleteTag(null);
  }, []);

  const renderTagNode = (node: TagTreeNode): React.ReactNode => {
    const isIncluded = query.includeTagIds.includes(node.id);
    const isExcluded = query.excludeTagIds.includes(node.id);
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedIds.has(node.id);
    const isCategoryFolder = Boolean(node.is_category);
    const targetKey = `tag-${node.id}`;
    const isDragOver = dragOverTarget === targetKey;
    const isTagDropHere = tagDropIndicator?.targetId === node.id ? tagDropIndicator.pos : null;

    // Related Facet stats based on current visible media (Active ONLY when combining 2+ tags)
    // 案A + 案D-1: 検索でヒットしないタグも文字濃度（opacity）は常時100%維持し、バッジ色と微細な背景トーンで差別化
    const isClassifying = selectedCount > 0;
    const facetCount = (isMultiTagFiltering && relatedTagCounts) ? (relatedTagCounts.get(node.id) ?? 0) : null;
    const isFacetMatch = isMultiTagFiltering && facetCount !== null && facetCount > 0;

    return (
      <div key={node.id} className="select-none relative">
        {isTagDropHere === 'before' && (
          <div className="h-0.5 bg-blue-400 rounded-full mx-2 shadow-[0_0_6px_var(--color-focus-ring)]" />
        )}
        <div
          draggable
          onDragStart={(e) => {
            e.stopPropagation();
            draggingTagIdRef.current = node.id;
            dragScrollRef.current.isDragging = true;
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('application/x-allusion-tag', String(node.id));
            e.dataTransfer.setData('text/plain', String(node.id));
            window.setTimeout(() => {
              setDraggingTagId(node.id);
            }, 0);
          }}
          onDragEnd={() => {
            handleSidebarDropOrEnd();
            setDraggingTagId(null);
            setTagDropIndicator(null);
            setDragOverTarget(null);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const types = Array.from(e.dataTransfer.types);
            const isTagDrag =
              draggingTagIdRef.current !== null || types.includes('application/x-allusion-tag');

            if (isTagDrag) {
              const srcId = draggingTagIdRef.current;
              if (srcId === node.id || (srcId !== null && isDescendant(srcId, node.id))) {
                e.dataTransfer.dropEffect = 'none';
                return;
              }
              e.dataTransfer.dropEffect = 'move';
              const rect = e.currentTarget.getBoundingClientRect();
              const relY = e.clientY - rect.top;
              const ratio = rect.height > 0 ? relY / rect.height : 0.5;
              const pos: 'before' | 'inside' | 'after' =
                ratio < 0.28 ? 'before' : ratio > 0.72 ? 'after' : 'inside';
              if (
                tagDropIndicator?.targetId !== node.id ||
                tagDropIndicator?.pos !== pos
              ) {
                setTagDropIndicator({ targetId: node.id, pos });
              }
              return;
            }

            e.dataTransfer.dropEffect = 'copy';
            if (dragOverTarget !== targetKey) {
              setDragOverTarget(targetKey);
              if (hasChildren && !isExpanded) {
                if (autoExpandTimerRef.current) window.clearTimeout(autoExpandTimerRef.current);
                autoExpandTimerRef.current = window.setTimeout(() => {
                  setExpandedIds((prev) => new Set(prev).add(node.id));
                }, 400);
              }
            }
          }}
          onDragLeave={(e) => {
            e.stopPropagation();
            if (e.currentTarget.contains(e.relatedTarget as Node)) {
              return;
            }
            if (dragOverTarget === targetKey) {
              setDragOverTarget(null);
            }
            if (tagDropIndicator?.targetId === node.id) {
              setTagDropIndicator(null);
            }
            if (autoExpandTimerRef.current) {
              window.clearTimeout(autoExpandTimerRef.current);
              autoExpandTimerRef.current = null;
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setDragOverTarget(null);
            if (autoExpandTimerRef.current) {
              window.clearTimeout(autoExpandTimerRef.current);
              autoExpandTimerRef.current = null;
            }

            // 1. Check if this is a Tag Reorder / Reparent drag
            const rawTagId = e.dataTransfer.getData('application/x-allusion-tag');
            const draggedTagId =
              draggingTagIdRef.current ?? (rawTagId ? Number(rawTagId) : null);
            if (draggedTagId !== null && !Number.isNaN(draggedTagId)) {
              const rect = e.currentTarget.getBoundingClientRect();
              const relY = e.clientY - rect.top;
              const ratio = rect.height > 0 ? relY / rect.height : 0.5;
              const pos: 'before' | 'inside' | 'after' =
                tagDropIndicator?.targetId === node.id
                  ? tagDropIndicator.pos
                  : ratio < 0.28
                  ? 'before'
                  : ratio > 0.72
                  ? 'after'
                  : 'inside';
              setTagDropIndicator(null);
              draggingTagIdRef.current = null;
              setDraggingTagId(null);
              void handleReorderSidebarTag(draggedTagId, node.id, pos);
              return;
            }

            // 2. Check if external OS files were dropped onto this tag
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0 && onDropExternalFilesToTag) {
              onDropExternalFilesToTag(node.id, Array.from(e.dataTransfer.files));
              return;
            }

            // 3. Otherwise, internal media drag-and-drop to tag
            if (isCategoryFolder) {
              return;
            }
            const ids = extractDroppedIds(e);
            const forceAdd = e.ctrlKey || e.altKey || e.metaKey;
            void onDropFilesToTag(node.id, ids, forceAdd);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({
              mouseX: e.clientX,
              mouseY: e.clientY,
              tag: node,
            });
          }}
          onTouchStart={(e) => handleTouchStartTag(node, e)}
          onTouchMove={handleTouchEndOrMoveTag}
          onTouchEnd={handleTouchEndOrMoveTag}
          onTouchCancel={handleTouchEndOrMoveTag}
          className={`group flex items-center justify-between py-1.5 px-2 rounded-lg text-xs transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
            draggingTagId === node.id
              ? 'opacity-40 border border-dashed border-blue-400'
              : isTagDropHere === 'inside'
              ? 'bg-purple-600/30 text-white ring-2 ring-purple-400'
              : isDragOver
              ? 'bg-blue-600/35 text-white ring-2 ring-blue-400 scale-[1.02] shadow-lg'
              : isIncluded
              ? 'bg-blue-500/20 text-blue-200 border border-blue-500/40'
              : isExcluded
              ? 'bg-rose-500/20 text-rose-200 border border-rose-500/40'
              : isCategoryFolder
              ? 'bg-bg-raised hover:bg-bg-raised-hover text-text-primary border border-border-default/80 shadow-xs my-0.5'
              : isDraggingMedia
              ? 'text-text-secondary border border-dashed border-border-default hover:border-blue-400'
              : isFacetMatch
              ? 'bg-blue-950/25 text-white font-semibold border border-blue-500/30 hover:bg-blue-900/35 shadow-xs'
              : 'text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover'
          }`}
          style={{ paddingLeft: `${6 + Math.min(node.depth, 6) * 16}px` }}
        >
          <div className="flex items-center gap-1 min-w-0 flex-1">
            <GripVertical className="w-3 h-3 text-text-muted/60 group-hover:text-text-muted shrink-0 cursor-grab active:cursor-grabbing" />

            {isCategoryFolder ? (
              <button
                type="button"
                aria-expanded={isExpanded}
                onClick={(e) => {
                  e.stopPropagation();
                  if (e.shiftKey || e.ctrlKey || e.metaKey) {
                    onToggleIncludeTag(node.id, true);
                  } else {
                    toggleExpand(node.id);
                  }
                }}
                title={t('sidebar.categoryTitle', { name: node.name })}
                className="flex items-center gap-1.5 min-w-0 flex-1 text-left py-0.5 cursor-pointer select-none"
              >
                <span className="p-0.5 rounded transition-colors shrink-0">
                  {isExpanded ? (
                    <ChevronDown
                      className="w-3.5 h-3.5 transition-transform"
                      style={{ color: node.color || '#3b82f6' }}
                    />
                  ) : (
                    <ChevronRight
                      className="w-3.5 h-3.5 transition-transform"
                      style={{ color: node.color || '#3b82f6' }}
                    />
                  )}
                </span>
                <span className="font-bold text-text-primary truncate tracking-wide text-xs">
                  {node.name}
                </span>
                {node.pin_position === 'top' && (
                  <span title={t('sidebar.pinTop')} className="text-[10px] text-amber-400 shrink-0">📌</span>
                )}
                {node.pin_position === 'bottom' && (
                  <span title={t('sidebar.pinBottom')} className="text-[10px] text-purple-400 shrink-0">⚓</span>
                )}
                {hasChildren && node.sort_rule && node.sort_rule !== 'manual' && (
                  <span
                    title={t('sidebar.autoSortTooltip', {
                      rule:
                        node.sort_rule === 'name-asc'
                          ? t('sidebar.sortRule.nameAsc')
                          : node.sort_rule === 'name-desc'
                          ? t('sidebar.sortRule.nameDesc')
                          : node.sort_rule === 'count-desc'
                          ? t('sidebar.sortRule.countDesc')
                          : t('sidebar.sortRule.countAsc'),
                    })}
                    className="text-[9px] px-1 py-0.2 rounded bg-blue-500/20 text-blue-300 font-mono shrink-0"
                  >
                    {node.sort_rule === 'name-asc' || node.sort_rule === 'name-desc' ? '🔤' : '📊'}
                  </span>
                )}
                {hasChildren && (
                  <span className="text-[10px] text-text-muted font-mono tabular-nums-ui px-1.5 py-0.2 rounded-full bg-bg-raised border border-border-default/80 ml-0.5">
                    {node.children.length}
                  </span>
                )}
              </button>
            ) : (
              <>
                {hasChildren ? (
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-label={node.name}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleExpand(node.id);
                    }}
                    className="p-0.5 rounded hover:bg-white/10"
                  >
                    {isExpanded ? (
                      <ChevronDown
                        className="w-3.5 h-3.5 transition-transform"
                        style={{ color: node.color || '#3b82f6' }}
                      />
                    ) : (
                      <ChevronRight
                        className="w-3.5 h-3.5 transition-transform"
                        style={{ color: node.color || '#3b82f6' }}
                      />
                    )}
                  </button>
                ) : (
                  <span className="w-3.5 shrink-0" />
                )}

                <button
                  type="button"
                  onClick={(e) =>
                    onToggleIncludeTag(node.id, e.shiftKey || e.metaKey || e.ctrlKey)
                  }
                  title={t('sidebar.tagItemTitle', { name: node.name })}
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
                  ) : hasChildren ? null : (
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 shadow-xs ${getColorVisibilityClass(
                        node.color
                      )}`}
                      style={{ backgroundColor: node.color }}
                    />
                  )}
                  <span
                    className={`truncate ${
                      isFacetMatch
                        ? 'font-bold text-white'
                        : hasChildren
                        ? 'font-semibold text-text-primary'
                        : 'font-medium text-text-secondary'
                    } group-hover:text-text-primary`}
                    title={node.name}
                  >
                    {node.name}
                  </span>
                  {node.pin_position === 'top' && (
                    <span title={t('sidebar.pinTop')} className="text-[10px] text-amber-400 shrink-0">📌</span>
                  )}
                  {node.pin_position === 'bottom' && (
                    <span title={t('sidebar.pinBottom')} className="text-[10px] text-purple-400 shrink-0">⚓</span>
                  )}
                  {hasChildren && node.sort_rule && node.sort_rule !== 'manual' && (
                    <span
                      title={t('sidebar.autoSortTooltip', {
                        rule:
                          node.sort_rule === 'name-asc'
                            ? t('sidebar.sortRule.nameAsc')
                            : node.sort_rule === 'name-desc'
                            ? t('sidebar.sortRule.nameDesc')
                            : node.sort_rule === 'count-desc'
                            ? t('sidebar.sortRule.countDesc')
                            : t('sidebar.sortRule.countAsc'),
                      })}
                      className="text-[9px] px-1 py-0.2 rounded bg-blue-500/20 text-blue-300 font-mono shrink-0"
                    >
                      {node.sort_rule === 'name-asc' || node.sort_rule === 'name-desc' ? '🔤' : '📊'}
                    </span>
                  )}
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0 ml-1">
            {isTagDropHere === 'inside' ? (
              <span className="px-1.5 py-0.5 rounded bg-purple-600 text-white text-[10px] font-bold">
                {t('sidebar.dropMakeChild')}
              </span>
            ) : isDragOver ? (
              <span className="px-1.5 py-0.5 rounded bg-blue-500 text-white text-[10px] font-bold animate-pulse">
                {t('sidebar.dropAdd')}
              </span>
            ) : (
              <>
                {/* 1-Click Add Tag Button when media items are selected */}
                {selectedCount > 0 && !isIncluded && !isCategoryFolder && (
                  <button
                    type="button"
                    title={t('sidebar.assignSelectedTitle', { count: selectedCount, name: node.name })}
                    onClick={(e) => {
                      e.stopPropagation();
                      void onDropFilesToTag(
                        node.id,
                        undefined,
                        e.ctrlKey || e.altKey || e.metaKey
                      );
                    }}
                    className="px-1.5 py-0.5 rounded bg-blue-600/80 hover:bg-blue-500 text-white text-[10px] font-semibold flex items-center gap-0.5 shadow-xs transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow]"
                  >
                    <FolderInput className="w-3 h-3" />
                    <span>{t('sidebar.assignSelectedLabel')}</span>
                  </button>
                )}

                {/* Status indicators: only show if already active */}
                <div className="flex items-center gap-1 shrink-0">
                  {isExcluded && (
                    <span title={t('sidebar.excludedTitle')} className="flex items-center">
                      <Ban className="w-3 h-3 text-rose-400 shrink-0" />
                    </span>
                  )}
                  {Boolean(node.is_pinned) && (
                    <span title={t('sidebar.pinnedTitle')} className="flex items-center">
                      <Pin className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                    </span>
                  )}
                </div>

                {/* 親タグ直下のみ（子タグ未設定）ワンクリック絞り込みボタン */}
                {(() => {
                  const isActiveParentUnclassified =
                    !query.recursive &&
                    query.includeTagIds.length === 1 &&
                    query.includeTagIds[0] === node.id;
                  if (
                    !onSelectParentUnclassified ||
                    !shouldShowUnclassifiedBadge({
                      hasChildren,
                      isCategoryFolder,
                      hideUnclassifiedBadge: node.hide_unclassified_badge,
                      directCount: node.direct_count,
                      isActiveParentUnclassified,
                    })
                  ) {
                    return null;
                  }
                  return (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectParentUnclassified(node.id);
                      }}
                      title={t('sidebar.unclassifiedTitle', { name: node.name, count: node.direct_count ?? 0 })}
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold font-mono shrink-0 border transition-colors cursor-pointer tabular-nums-ui ${
                        isActiveParentUnclassified
                          ? 'bg-amber-500 text-slate-975 border-amber-300 shadow-xs'
                          : 'bg-amber-500/15 hover:bg-amber-500/30 text-amber-300 border-amber-500/35'
                      }`}
                    >
                      {t('sidebar.unclassifiedLabel', { count: node.direct_count ?? 0 })}
                    </button>
                  );
                })()}

                {/* Facet count in active search vs overall total recursive count (Active only for 2+ tags) */}
                {isMultiTagFiltering && facetCount !== null ? (
                  facetCount > 0 ? (
                    <span
                      className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-600/30 text-blue-200 border border-blue-500/40 font-mono tabular-nums-ui font-bold shrink-0 shadow-xs"
                      title={t('sidebar.facetCountTitle', { facet: facetCount, total: node.recursive_count ?? 0 })}
                    >
                      {facetCount}
                    </span>
                  ) : (
                    <span
                      className="text-[10px] px-1.5 py-0.5 rounded-full bg-bg-sunken text-text-muted border border-border-subtle font-mono tabular-nums-ui shrink-0"
                      title={t('sidebar.facetCountTitle', { facet: 0, total: node.recursive_count ?? 0 })}
                    >
                      {node.recursive_count ?? 0}
                    </span>
                  )
                ) : (
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded-full bg-bg-sunken text-text-muted border border-border-subtle font-mono tabular-nums-ui shrink-0"
                    title={t('sidebar.treeCountTitle')}
                  >
                    {node.recursive_count ?? 0}
                  </span>
                )}
              </>
            )}
          </div>
        </div>
        {isTagDropHere === 'after' && (
          <div className="h-0.5 bg-blue-400 rounded-full mx-2 shadow-[0_0_6px_var(--color-focus-ring)]" />
        )}

        {/* Inline child creation form */}
        {creatingParentId === node.id && (
          <form
            onSubmit={handleSubmitCreateTag}
            style={{ marginLeft: `${Math.min(node.depth + 1, 6) * 16}px` }}
            className="my-1 p-2 rounded-lg bg-bg-sunken border border-border-default flex flex-col gap-2"
          >
            <div className="text-[11px] text-text-muted">
              {t('sidebar.createChildHeading')}<span className="text-text-primary font-semibold">{node.name}</span>{t('sidebar.createChildHeadingEnd')}
            </div>
            <input
              type="text"
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder={t('sidebar.childTagPlaceholder')}
              aria-label={t('sidebar.childTagPlaceholder')}
              autoFocus
              className="w-full px-2 py-1 text-xs rounded bg-bg-surface border border-border-input text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid-hover"
            />
            <TagColorPicker
              value={newTagColor}
              onChange={setNewTagColor}
              size="sm"
            />
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-text-secondary select-none py-0.5">
              <input
                type="checkbox"
                checked={newTagIsCategory}
                onChange={(e) => setNewTagIsCategory(e.target.checked)}
                className="rounded border-border-input text-accent-solid focus:ring-accent-solid bg-bg-sunken w-3.5 h-3.5 cursor-pointer"
              />
              <span className="flex items-center gap-1 font-medium">
                <ChevronRight className="w-3.5 h-3.5 text-blue-400" />
                {t('sidebar.makeCategory')}
              </span>
            </label>
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setCreatingParentId(false)}
                className="px-2 py-1 text-[11px] rounded bg-bg-raised hover:bg-bg-raised-hover text-text-secondary transition-colors"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                className="px-2.5 py-1 text-[11px] rounded bg-accent-solid hover:bg-accent-solid-hover text-white font-medium transition-colors"
              >
                {t('common.add')}
              </button>
            </div>
          </form>
        )}

        {hasChildren && isExpanded && (
          <div className="mt-0.5 space-y-0.5">
            {node.children.map((child) => renderTagNode(child))}
          </div>
        )}
      </div>
    );
  };

  const isAllView =
    !query.isDeleted &&
    !query.untaggedOnly &&
    !query.favoriteOnly &&
    query.mediaType === 'all' &&
    query.folderId === null &&
    query.includeTagIds.length === 0 &&
    query.excludeTagIds.length === 0 &&
    activeSmartListId === null;

  return (
    <>
      {/* Mobile / iPad / Portrait Drawer Backdrop */}
      {isCompactViewport && isOpenMobile && (
        <div
          className="fixed inset-0 bg-black/60 z-30 backdrop-blur-[1px]"
          onClick={onCloseMobile}
        />
      )}

      <aside
        style={{ width: `${sidebarWidth}px` }}
        className={
          isCompactViewport
            ? `fixed inset-y-0 left-0 z-40 max-w-[85vw] bg-bg-surface border-e border-border-subtle flex flex-col ${
                isResizingSidebar ? '' : 'transition-transform duration-200 ease-out'
              } ${
                isOpenMobile
                  ? 'translate-x-0 shadow-2xl pointer-events-auto'
                  : '-translate-x-full pointer-events-none'
              }`
            : `relative shrink-0 max-w-[36vw] bg-bg-surface border-e border-border-subtle flex flex-col ${
                isCollapsedDesktop ? 'hidden' : ''
              }`
        }
      >
        {/* App Header */}
        <div className="h-14 px-4 border-b border-border-subtle flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/icon.svg"
              alt="Archivolt"
              className="w-8 h-8 rounded-lg shadow-sm shrink-0"
            />
            <div className="min-w-0">
              <h1 className="text-sm font-bold tracking-tight text-text-primary leading-none truncate">
                Archivolt
              </h1>
              <p className="text-[10px] text-text-secondary mt-0.5 truncate">{t('sidebar.tagline')}</p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <div
              className="flex items-center p-0.5 rounded-md bg-bg-sunken border border-border-default"
              role="group"
              aria-label={t('common.switchLanguage')}
            >
              <button
                type="button"
                aria-pressed={locale === 'en'}
                onClick={() => setLocale('en')}
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer ${
                  locale === 'en'
                    ? 'bg-accent-solid text-white'
                    : 'text-text-muted hover:text-text-primary'
                }`}
              >
                {t('common.languageShortEn')}
              </button>
              <button
                type="button"
                aria-pressed={locale === 'ja'}
                onClick={() => setLocale('ja')}
                className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors cursor-pointer ${
                  locale === 'ja'
                    ? 'bg-accent-solid text-white'
                    : 'text-text-muted hover:text-text-primary'
                }`}
              >
                JA
              </button>
            </div>
            {!isCompactViewport && onToggleCollapseDesktop && (
              <button
                type="button"
                onClick={onToggleCollapseDesktop}
                aria-label={t('sidebar.collapseAria')}
                title={t('sidebar.collapseTitle')}
                className="flex p-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-raised-hover transition-colors cursor-pointer"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            )}
            {isCompactViewport && (
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label={t('sidebar.closeAria')}
                title={t('sidebar.closeAria')}
                className="flex p-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-raised-hover transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        <div
          ref={scrollContainerRef}
          onDragOver={(e) => {
            checkSidebarAutoScroll(e.clientY);
          }}
          onDragLeave={() => {
            stopSidebarAutoScroll();
          }}
          onDrop={() => {
            handleSidebarDropOrEnd();
          }}
          className="flex-1 overflow-y-auto overscroll-y-contain pl-3 py-2.5 pr-2 mr-2 space-y-3.5 custom-scrollbar"
          style={{ overscrollBehaviorY: 'contain' }}
        >
          {/* 1. Library Navigation & 2. Smart Lists */}
          <SidebarLibraryNav
            stats={stats}
            tagsCount={tags.length}
            smartLists={smartLists}
            query={query}
            activeSmartListId={activeSmartListId}
            activePage={activePage}
            isAllView={isAllView}
            favoriteCount={favoriteCount}
            draggingFileIds={draggingFileIds}
            dragOverTarget={dragOverTarget}
            setDragOverTarget={setDragOverTarget}
            extractDroppedIds={extractDroppedIds}
            handleSidebarDropOrEnd={handleSidebarDropOrEnd}
            aiBatchStatus={aiBatchStatus}
            onResetLibraryView={onResetLibraryView}
            onToggleFavoriteOnly={onToggleFavoriteOnly}
            onDropFilesToFavorite={onDropFilesToFavorite}
            onDropFilesToUntagged={onDropFilesToUntagged}
            onDropFilesToTrash={onDropFilesToTrash}
            onSelectSmartList={onSelectSmartList}
            onDeleteSmartList={onDeleteSmartList}
            onOpenTagManager={onOpenTagManager}
            onOpenDuplicateModal={onOpenDuplicateModal}
            onOpenAiSettings={onOpenAiSettings}
            onOpenFolderModal={onOpenFolderModal}
            onOpenSmartListManager={onOpenSmartListManager}
            onCloseMobile={onCloseMobile}
          />

          {/* 3. Pinned Favorite Tags (1-Click Preset Pill Bar + Drop Targets) */}
          <SidebarPinnedSection
            pinnedTags={pinnedTags}
            tagPresets={tagPresets}
            activePresetId={activePresetId}
            query={query}
            isMultiTagFiltering={isMultiTagFiltering}
            relatedTagCounts={relatedTagCounts}
            dragOverTarget={dragOverTarget}
            setDragOverTarget={setDragOverTarget}
            extractDroppedIds={extractDroppedIds}
            onApplyTagPreset={onApplyTagPreset}
            onCreateTagPreset={onCreateTagPreset}
            onUpdateTagPreset={onUpdateTagPreset}
            onDeleteTagPreset={onDeleteTagPreset}
            onClearAllPins={onClearAllPins}
            onToggleIncludeTag={onToggleIncludeTag}
            onDropFilesToTag={onDropFilesToTag}
            onOpenContextMenu={setContextMenu}
            onTouchStartTag={handleTouchStartTag}
            onTouchEndOrMoveTag={handleTouchEndOrMoveTag}
          />

          {/* 4. Hierarchical Tag Tree */}
          <div className="space-y-1.5">
            <div
              onDragOver={(e) => {
                const types = Array.from(e.dataTransfer.types);
                if (
                  draggingTagIdRef.current !== null ||
                  types.includes('application/x-allusion-tag')
                ) {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'move';
                  if (tagDropIndicator?.targetId !== 'root') {
                    setTagDropIndicator({ targetId: 'root', pos: 'inside' });
                  }
                }
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                if (tagDropIndicator?.targetId === 'root') {
                  setTagDropIndicator(null);
                }
              }}
              onDrop={(e) => {
                const rawTagId = e.dataTransfer.getData('application/x-allusion-tag');
                const draggedTagId =
                  draggingTagIdRef.current ?? (rawTagId ? Number(rawTagId) : null);
                if (draggedTagId !== null && !Number.isNaN(draggedTagId)) {
                  e.preventDefault();
                  e.stopPropagation();
                  setTagDropIndicator(null);
                  draggingTagIdRef.current = null;
                  setDraggingTagId(null);
                  void handleReorderSidebarTag(draggedTagId, 'root', 'inside');
                }
              }}
              className={`px-2 py-1 rounded-lg flex items-center justify-between transition-colors ${
                tagDropIndicator?.targetId === 'root'
                  ? 'bg-emerald-600/30 ring-2 ring-emerald-400 text-emerald-200'
                  : ''
              }`}
            >
              <span className="text-[10px] font-semibold uppercase tracking-wider text-text-muted flex items-center gap-1">
                <TagIcon className="w-3 h-3 text-blue-400" />
                {tagDropIndicator?.targetId === 'root'
                  ? t('sidebar.rootDropPrompt')
                  : t('sidebar.treeHeader')}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-expanded={expandedIds.size > 0}
                  title={expandedIds.size > 0 ? t('sidebar.collapseAllTitle') : t('sidebar.expandAllTitle')}
                  onClick={() => {
                    if (expandedIds.size > 0) {
                      collapseAllTags();
                    } else {
                      expandAllTags();
                    }
                  }}
                  className="px-1.5 py-0.5 rounded text-[10px] text-text-muted hover:text-text-primary hover:bg-bg-surface-hover transition-colors border border-border-default/80"
                >
                  {expandedIds.size > 0 ? t('sidebar.collapseAll') : t('sidebar.expandAll')}
                </button>
                <button
                  type="button"
                  onClick={onOpenTagManager}
                  className="text-[11px] text-purple-400 hover:text-purple-300 font-medium underline"
                >
                  {t('sidebar.managePage')}
                </button>
                <button
                  type="button"
                  onClick={() => handleStartCreateTag(null)}
                  className="flex items-center gap-0.5 text-[11px] text-blue-400 hover:text-blue-300 font-medium"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {t('sidebar.addRootTag')}
                </button>
              </div>
            </div>

            {creatingParentId === null && (
              <form
                onSubmit={handleSubmitCreateTag}
                className="p-2.5 rounded-lg bg-bg-sunken border border-border-default space-y-2"
              >
                <div className="text-[11px] font-medium text-text-secondary">{t('sidebar.newRootTitle')}</div>
                <input
                  type="text"
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                  placeholder={t('sidebar.newRootPlaceholder')}
                  aria-label={t('sidebar.newRootPlaceholder')}
                  autoFocus
                  className="w-full px-2.5 py-1.5 text-xs rounded bg-bg-surface border border-border-input text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid-hover"
                />
                <TagColorPicker
                  value={newTagColor}
                  onChange={setNewTagColor}
                  size="sm"
                />
                <label className="flex items-center gap-1.5 text-[11px] text-text-secondary cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newTagPinned}
                    onChange={(e) => setNewTagPinned(e.target.checked)}
                    className="rounded border-border-input"
                  />
                  {t('sidebar.pinToQuickBar')}
                </label>
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCreatingParentId(false)}
                    className="px-2.5 py-1 text-xs rounded bg-bg-raised hover:bg-bg-raised-hover text-text-secondary transition-colors"
                  >
                    {t('common.cancel')}
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1 text-xs rounded bg-accent-solid hover:bg-accent-solid-hover text-white font-medium transition-colors"
                  >
                    {t('common.create')}
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-0.5">{tagTree.map((node) => renderTagNode(node))}</div>
          </div>

          {/* 5. Watched Folders */}
          <div className="space-y-1.5 pt-2 border-t border-border-subtle">
            <div className="px-2 flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-text-muted flex items-center gap-1">
                <FolderOpen className="w-3 h-3 text-emerald-400" />
                {t('sidebar.watchedFolders')}
              </span>
              <button
                type="button"
                onClick={onOpenFolderModal}
                className="text-[11px] text-emerald-400 hover:text-emerald-300 font-medium"
              >
                {t('sidebar.manageFolders')}
              </button>
            </div>
            <div className="space-y-0.5">
              {folders.map((f) => {
                const isSelected = query.folderId === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() =>
                      onResetLibraryView({ folderId: isSelected ? null : f.id })
                    }
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                      isSelected
                        ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40 font-medium'
                        : 'text-text-secondary hover:bg-bg-surface-hover hover:text-text-primary'
                    }`}
                  >
                    <span className="truncate">{f.name}</span>
                    <span className="text-[10px] font-mono tabular-nums-ui text-text-muted">{f.file_count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Border Drag-to-Resize Handle (Desktop & iPad Landscape) - Offset outside to avoid scrollbar conflict */}
        <div
          onPointerDown={handleStartResize}
          onDoubleClick={handleDoubleClickResize}
          title={t('sidebar.resizeTitle')}
          className={`group/resizer absolute top-0 -right-1 bottom-0 w-2.5 z-40 cursor-col-resize flex items-center justify-center select-none touch-none`}
        >
          <div
            className={`w-0.5 h-full transition-colors ${
              isResizingSidebar
                ? 'bg-accent-solid-hover shadow-[0_0_8px_var(--color-accent-solid-hover)]'
                : 'bg-transparent group-hover/resizer:bg-accent-solid-hover/70'
            }`}
          />
          {isResizingSidebar && (
            <div className="fixed left-4 bottom-4 px-2.5 py-1 rounded-lg bg-accent-solid text-white text-[11px] font-mono tabular-nums-ui font-bold shadow-lg pointer-events-none">
              {t('sidebar.resizeWidth', { width: sidebarWidth })}
            </div>
          )}
        </div>

        {/* Tag Context Menu (PC Right Click / Mobile Long Press) */}
        <SidebarTagContextMenu
          contextMenu={contextMenu}
          tags={tags}
          query={query}
          isAiSearchActive={isAiSearchActive}
          onClose={handleCloseContextMenu}
          onUpdateTag={onUpdateTag}
          onToggleExcludeTag={onToggleExcludeTag}
          onToggleIncludeTag={onToggleIncludeTag}
          onSelectParentUnclassified={onSelectParentUnclassified}
          onAiSearchWithTag={onAiSearchWithTag}
          onStartCreateChildTag={handleStartCreateChildTag}
          onStartEditTag={handleStartEdit}
          onOpenMergeModal={onOpenMergeModal}
          onRequestDeleteTag={setConfirmDeleteTag}
        />
      </aside>

      {/* タグ編集・移動モーダル ＆ 削除確認モーダル */}
      <SidebarTagModals
        editingTag={editingTag}
        confirmDeleteTag={confirmDeleteTag}
        tags={tags}
        onCloseEdit={handleCloseEditModal}
        onClearEditingTagOnly={handleClearEditingTagOnly}
        onRequestDeleteFromEdit={handleRequestDeleteFromEdit}
        onCloseDelete={handleCloseDeleteModal}
        onUpdateTag={onUpdateTag}
        onOpenTagCropModal={onOpenTagCropModal}
        onDeleteTag={onDeleteTag}
        onDeleteTagOptimistic={onDeleteTagOptimistic}
      />
    </>
  );
});
