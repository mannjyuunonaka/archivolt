import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  Layers,
  Image as ImageIcon,
  Film,
  Tag as TagIcon,
  Trash2,
  Bookmark,
  Pin,
  Plus,
  ChevronRight,
  ChevronDown,
  FolderOpen,
  FolderClosed,
  Ban,
  Edit3,
  HelpCircle,
  X,
  Check,
  FolderInput,
  GripVertical,
  PanelLeftClose,
  Merge,
  Star,
  Sparkles,
  Clock,
  FolderTree,
  Flame,
  Settings,
  Crop,
  AlertTriangle,
  Anchor,
  ArrowUpDown,
  FileText,
} from 'lucide-react';
import type {
  TagItem,
  TagTreeNode,
  TagSortRule,
  TagPinPosition,
  MediaFileItem,
  SmartListItem,
  TagPresetItem,
  WatchedFolderItem,
  SearchQueryState,
  SystemStats,
} from '../types.ts';
import { useTagTreeExpandedState } from '../hooks/useTagTreeExpandedState.ts';
import {
  PRESET_COLOR_HEXES,
  getColorVisibilityClass,
} from '../constants/tagColors.ts';
import { TagColorPicker } from './TagColorPicker.tsx';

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
  onCreateTag: (name: string, parentId: number | null, color: string, isPinned: boolean, isCategory?: boolean) => Promise<void>;
  onUpdateTag: (
    id: number,
    payload: {
      name?: string;
      parent_id?: number | null;
      color?: string;
      is_pinned?: boolean;
      is_category?: boolean;
      sort_order?: number;
      sort_rule?: TagSortRule;
      pin_position?: TagPinPosition;
      thumbnail_file_id?: number | null;
    }
  ) => Promise<void>;
  onOpenTagCropModal?: (tag: TagItem, imageUrl: string, fileId?: number) => void;
  onDeleteTag: (id: number, keepChildren?: boolean) => Promise<void>;
  onDeleteTagOptimistic?: (tag: TagItem, keepChildren?: boolean) => Promise<void>;
  onOpenFolderModal: () => void;
  onOpenMergeModal?: (tagId: number) => void;
  activePage: 'gallery' | 'tag-manager' | 'smart-list-manager';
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

export function sortTagNodes(nodes: TagTreeNode[], rule: TagSortRule = 'manual'): TagTreeNode[] {
  const topNodes: TagTreeNode[] = [];
  const normalNodes: TagTreeNode[] = [];
  const bottomNodes: TagTreeNode[] = [];

  for (const n of nodes) {
    if (n.pin_position === 'top') {
      topNodes.push(n);
    } else if (n.pin_position === 'bottom') {
      bottomNodes.push(n);
    } else {
      normalNodes.push(n);
    }
  }

  const compareFn = (a: TagTreeNode, b: TagTreeNode) => {
    switch (rule) {
      case 'name-asc':
        return a.name.localeCompare(b.name, 'ja', { numeric: true });
      case 'name-desc':
        return b.name.localeCompare(a.name, 'ja', { numeric: true });
      case 'count-desc': {
        const countA = a.recursive_count ?? a.direct_count ?? a.media_count ?? a.count ?? 0;
        const countB = b.recursive_count ?? b.direct_count ?? b.media_count ?? b.count ?? 0;
        if (countB !== countA) return countB - countA;
        return a.name.localeCompare(b.name, 'ja', { numeric: true });
      }
      case 'count-asc': {
        const countA = a.recursive_count ?? a.direct_count ?? a.media_count ?? a.count ?? 0;
        const countB = b.recursive_count ?? b.direct_count ?? b.media_count ?? b.count ?? 0;
        if (countA !== countB) return countA - countB;
        return a.name.localeCompare(b.name, 'ja', { numeric: true });
      }
      case 'manual':
      default: {
        const diff = (a.sort_order ?? 0) - (b.sort_order ?? 0);
        if (diff !== 0) return diff;
        return a.name.localeCompare(b.name, 'ja', { numeric: true });
      }
    }
  };

  topNodes.sort(compareFn);
  normalNodes.sort(compareFn);
  bottomNodes.sort(compareFn);

  return [...topNodes, ...normalNodes, ...bottomNodes];
}

export function buildTagTree(tags: TagItem[]): TagTreeNode[] {
  const map = new Map<number, TagTreeNode>();
  const roots: TagTreeNode[] = [];

  for (const t of tags) {
    map.set(t.id, { ...t, children: [], depth: 0 });
  }

  // 1. 親子関係のツリー構造（children配列）を構築（自己参照を除外）
  for (const t of tags) {
    const node = map.get(t.id)!;
    if (t.parent_id !== null && t.parent_id !== t.id && map.has(t.parent_id)) {
      const parent = map.get(t.parent_id)!;
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  // 循環参照で roots から到達不能になったノードが残らないよう保護
  const reachable = new Set<number>();
  const markReachable = (nodes: TagTreeNode[]) => {
    for (const n of nodes) {
      if (reachable.has(n.id)) continue;
      reachable.add(n.id);
      if (n.children.length > 0) {
        markReachable(n.children);
      }
    }
  };
  markReachable(roots);
  for (const t of tags) {
    if (!reachable.has(t.id)) {
      const node = map.get(t.id)!;
      node.children = node.children.filter((c) => !reachable.has(c.id));
      roots.push(node);
      markReachable([node]);
    }
  }

  // 2. 各親ノードの children を親の sort_rule に基づいて整列（循環ガード付き再帰）
  const sortVisited = new Set<number>();
  const sortSubTree = (node: TagTreeNode) => {
    if (sortVisited.has(node.id)) return;
    sortVisited.add(node.id);
    node.children = node.children.filter((c) => !sortVisited.has(c.id));
    if (node.children.length > 1) {
      node.children = sortTagNodes(node.children, node.sort_rule || 'manual');
    }
    for (const child of node.children) {
      sortSubTree(child);
    }
  };

  // 3. ルート階層の整列 & 子階層の整列
  const sortedRoots = sortTagNodes(roots, 'manual');
  for (const root of sortedRoots) {
    sortSubTree(root);
  }

  // 4. 深さ（depth）を計算
  const assignDepth = (nodes: TagTreeNode[], depth: number, visited: Set<number>) => {
    for (const n of nodes) {
      if (visited.has(n.id)) continue;
      visited.add(n.id);
      n.depth = depth;
      if (n.children.length > 0) {
        assignDepth(n.children, depth + 1, visited);
      }
    }
  };

  assignDepth(sortedRoots, 0, new Set());

  return sortedRoots;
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
  onCreateTag,
  onUpdateTag,
  onOpenTagCropModal,
  onDeleteTag,
  onDeleteTagOptimistic,
  onOpenFolderModal,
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
  const DEFAULT_SIDEBAR_WIDTH = 288;
  const MIN_SIDEBAR_WIDTH = 200;
  const MAX_SIDEBAR_WIDTH = 600;

  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = window.localStorage.getItem('allusion_sidebar_width');
      if (saved) {
        const parsed = Number(saved);
        if (!Number.isNaN(parsed)) {
          return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, parsed));
        }
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_SIDEBAR_WIDTH;
  });
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);

  const handleStartResize = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizingSidebar(true);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const nextWidth = Math.min(
        MAX_SIDEBAR_WIDTH,
        Math.max(MIN_SIDEBAR_WIDTH, Math.round(moveEvent.clientX))
      );
      setSidebarWidth(nextWidth);
      try {
        window.localStorage.setItem('allusion_sidebar_width', String(nextWidth));
      } catch {
        // ignore
      }
    };

    const handlePointerUp = () => {
      setIsResizingSidebar(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };

    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
  }, []);

  const handleDoubleClickResize = useCallback(() => {
    const nextWidth =
      Math.abs(sidebarWidth - DEFAULT_SIDEBAR_WIDTH) < 10 ? 400 : DEFAULT_SIDEBAR_WIDTH;
    setSidebarWidth(nextWidth);
    try {
      window.localStorage.setItem('allusion_sidebar_width', String(nextWidth));
    } catch {
      // ignore
    }
  }, [sidebarWidth]);

  useEffect(() => {
    return () => {
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, []);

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
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState('#3b82f6');
  const [editParentId, setEditParentId] = useState<number | null>(null);
  const [editIsCategory, setEditIsCategory] = useState(false);
  const [editSortRule, setEditSortRule] = useState<TagSortRule>('manual');
  const [editPinPosition, setEditPinPosition] = useState<TagPinPosition>('none');
  const [editThumbnailFileId, setEditThumbnailFileId] = useState<number | null>(null);
  const [tagCandidates, setTagCandidates] = useState<Array<{ id: number; thumbnail_url: string; filename: string }>>([]);
  const [isLoadingCandidates, setIsLoadingCandidates] = useState<boolean>(false);

  // Drag-over highlight state
  const [dragOverTarget, setDragOverTarget] = useState<string | null>(null);
  const [isFavoriteDragOver, setIsFavoriteDragOver] = useState(false);
  const [draggingTagId, setDraggingTagId] = useState<number | null>(null);
  const draggingTagIdRef = useRef<number | null>(null);
  const [tagDropIndicator, setTagDropIndicator] = useState<{
    targetId: number | 'root';
    pos: 'before' | 'inside' | 'after';
  } | null>(null);
  const autoExpandTimerRef = useRef<number | null>(null);

  // Context Menu State (PC: Right Click / Touch: Long Press)
  interface ContextMenuState {
    mouseX: number;
    mouseY: number;
    tag: TagItem;
  }
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [activeSubMenu, setActiveSubMenu] = useState<'none' | 'pin_position' | 'sort_rule'>('none');
  const longPressTimerRef = useRef<number | null>(null);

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
      setContextMenu(null);
      setActiveSubMenu('none');
    };
    window.addEventListener('click', handleClickOutside);
    window.addEventListener('scroll', handleClickOutside, true);
    return () => {
      window.removeEventListener('click', handleClickOutside);
      window.removeEventListener('scroll', handleClickOutside, true);
    };
  }, [contextMenu]);

  // Tag Preset dropdown & save state
  const [isPresetMenuOpen, setIsPresetMenuOpen] = useState(false);
  const [isSavingNewPreset, setIsSavingNewPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const presetMenuRef = useRef<HTMLDivElement>(null);
  const [isSmartListsCollapsed, setIsSmartListsCollapsed] = useState<boolean>(false);

  const activePreset = useMemo(() => {
    if (!tagPresets || !activePresetId) return null;
    return tagPresets.find((p) => p.id === activePresetId) || null;
  }, [tagPresets, activePresetId]);

  useEffect(() => {
    if (!isPresetMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (presetMenuRef.current && !presetMenuRef.current.contains(e.target as Node)) {
        setIsPresetMenuOpen(false);
        setIsSavingNewPreset(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [isPresetMenuOpen]);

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

  // Edge auto-scrolling & wheel scrolling while dragging in Sidebar
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const dragScrollRef = useRef<{
    rafId: number | null;
    speed: number;
    isDragging: boolean;
  }>({
    rafId: null,
    speed: 0,
    isDragging: false,
  });

  const stepSidebarScroll = useCallback(() => {
    const container = scrollContainerRef.current;
    const state = dragScrollRef.current;

    if (container && state.speed !== 0) {
      container.scrollTop += state.speed;
      state.rafId = requestAnimationFrame(stepSidebarScroll);
    } else {
      state.rafId = null;
    }
  }, []);

  const startSidebarAutoScroll = useCallback((speed: number) => {
    dragScrollRef.current.speed = speed;
    if (dragScrollRef.current.rafId === null) {
      dragScrollRef.current.rafId = requestAnimationFrame(stepSidebarScroll);
    }
  }, [stepSidebarScroll]);

  const stopSidebarAutoScroll = useCallback(() => {
    dragScrollRef.current.speed = 0;
    if (dragScrollRef.current.rafId !== null) {
      cancelAnimationFrame(dragScrollRef.current.rafId);
      dragScrollRef.current.rafId = null;
    }
  }, []);

  const handleSidebarDropOrEnd = useCallback(() => {
    dragScrollRef.current.isDragging = false;
    draggingTagIdRef.current = null;
    stopSidebarAutoScroll();
  }, [stopSidebarAutoScroll]);

  const checkSidebarAutoScroll = useCallback((mouseY: number) => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const isDragging = dragScrollRef.current.isDragging || draggingTagIdRef.current !== null || draggingFileIds.length > 0;
    if (!isDragging) return;

    const rect = container.getBoundingClientRect();
    const threshold = 50;
    const maxSpeed = 15;

    if (mouseY <= rect.top + threshold && mouseY >= rect.top - 60) {
      const dist = Math.max(0, mouseY - rect.top);
      const intensity = (threshold - dist) / threshold;
      startSidebarAutoScroll(-Math.max(2, intensity * maxSpeed));
    } else if (mouseY >= rect.bottom - threshold && mouseY <= rect.bottom + 60) {
      const dist = Math.max(0, rect.bottom - mouseY);
      const intensity = (threshold - dist) / threshold;
      startSidebarAutoScroll(Math.max(2, intensity * maxSpeed));
    } else {
      stopSidebarAutoScroll();
    }
  }, [draggingFileIds.length, startSidebarAutoScroll, stopSidebarAutoScroll]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      // 1. ドラッグ＆ドロップ中のオートスクロール処理（既存ロジックを優先）
      const isDragging = dragScrollRef.current.isDragging || draggingTagIdRef.current !== null || draggingFileIds.length > 0;
      if (isDragging) {
        container.scrollTop += e.deltaY;
        return;
      }

      // 2. 通常の閲覧スクロール時：過剰な吹き飛びを防止して 1行〜数行分にクランプ
      // デフォルトの激しいスクロール動作を抑制
      e.preventDefault();

      if (e.deltaY === 0) return;
      const direction = Math.sign(e.deltaY);
      const absDelta = Math.abs(e.deltaY);
      const scrollAmount = absDelta > 100
        ? direction * Math.min(absDelta * 0.4, 90) // 急な回転時は最大90pxに抑制
        : direction * Math.max(absDelta, 30);      // 弱い微動でも最低30px（1行分）移動

      container.scrollBy({
        top: scrollAmount,
        behavior: 'auto',
      });
    };

    const handleWindowWheel = (e: WheelEvent) => {
      const isDragging = dragScrollRef.current.isDragging || draggingTagIdRef.current !== null || draggingFileIds.length > 0;
      if (!isDragging) return;
      if (container.contains(e.target as Node)) return;

      const rect = container.getBoundingClientRect();
      if (
        e.clientX >= rect.left &&
        e.clientX <= rect.right &&
        e.clientY >= rect.top &&
        e.clientY <= rect.bottom
      ) {
        container.scrollTop += e.deltaY;
      }
    };

    const handleWindowDragOver = (e: DragEvent) => {
      const isDragging = dragScrollRef.current.isDragging || draggingTagIdRef.current !== null || draggingFileIds.length > 0;
      if (isDragging) {
        checkSidebarAutoScroll(e.clientY);
      }
    };

    const handleWindowDragEnd = () => {
      handleSidebarDropOrEnd();
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('wheel', handleWindowWheel, { passive: true });
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('dragend', handleWindowDragEnd);
    window.addEventListener('drop', handleWindowDragEnd);

    return () => {
      container.removeEventListener('wheel', handleWheel);
      window.removeEventListener('wheel', handleWindowWheel);
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragend', handleWindowDragEnd);
      window.removeEventListener('drop', handleWindowDragEnd);
      if (dragScrollRef.current.rafId !== null) {
        cancelAnimationFrame(dragScrollRef.current.rafId);
      }
    };
  }, [checkSidebarAutoScroll, draggingFileIds.length, handleSidebarDropOrEnd]);

  const tagTree = useMemo(() => buildTagTree(tags), [tags]);
  const pinnedTags = useMemo(() => tags.filter((t) => t.is_pinned === 1 && !t.is_category), [tags]);
  const isDraggingMedia = draggingFileIds.length > 0;
  // Facet highlighting/dimming is active ONLY when combining 2 or more tags
  const isMultiTagFiltering = (query.includeTagIds.length + query.excludeTagIds.length) >= 2;

  const isDescendant = (sourceId: number, targetId: number): boolean => {
    let curr: number | null = targetId;
    const map = new Map(tags.map((t) => [t.id, t]));
    const visited = new Set<number>();
    while (curr !== null) {
      if (curr === sourceId) return true;
      if (visited.has(curr)) break;
      visited.add(curr);
      curr = map.get(curr)?.parent_id ?? null;
    }
    return false;
  };

  const handleReorderSidebarTag = async (
    draggedId: number,
    targetId: number | 'root',
    pos: 'before' | 'inside' | 'after'
  ) => {
    const draggedTag = tags.find((t) => t.id === draggedId);
    if (!draggedTag) return;

    let newParentId: number | null = null;
    if (targetId === 'root') {
      newParentId = null;
    } else {
      if (draggedId === targetId || isDescendant(draggedId, targetId)) return;
      const targetTag = tags.find((t) => t.id === targetId);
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
        `タグ「#${draggedTag.name}」を移動しました`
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

  const extractDroppedIds = (e: React.DragEvent): number[] | undefined => {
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
  };

  const handleStartCreateTag = (parentId: number | null) => {
    setCreatingParentId(parentId);
    setNewTagName('');
    setNewTagColor(PRESET_COLORS[Math.floor(Math.random() * PRESET_COLORS.length)]);
    setNewTagPinned(false);
    if (parentId !== null) {
      internalExpanded.expandTag(parentId);
    }
  };

  const handleSubmitCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim() || creatingParentId === false) return;
    await onCreateTag(newTagName.trim(), creatingParentId, newTagColor, newTagPinned, newTagIsCategory);
    setCreatingParentId(false);
    setNewTagName('');
    setNewTagIsCategory(false);
  };

  const handleStartEdit = (tag: TagItem) => {
    setEditingTag(tag);
    setEditName(tag.name);
    setEditColor(tag.color);
    setEditParentId(tag.parent_id);
    setEditIsCategory(Boolean(tag.is_category));
    setEditSortRule(tag.sort_rule || 'manual');
    setEditPinPosition(tag.pin_position || 'none');
    setEditThumbnailFileId(tag.thumbnail_file_id ?? null);
    setTagCandidates([]);

    // このタグが割り当てられている画像一覧を取得（アイコン選択候補）
    setIsLoadingCandidates(true);
    fetch('/api/files/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        includeTagIds: [tag.id],
        limit: 30,
        sortBy: 'created_at',
        sortOrder: 'desc',
      }),
    })
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((data) => {
        const items: MediaFileItem[] = data.items || data.files || [];
        const mapped = items.map((f) => {
          const hash = f.content_hash || f.file_hash;
          const url = f.thumbnail_path
            ? `/thumbnails/${f.thumbnail_path}`
            : hash
            ? `/thumbnails/${hash}.webp`
            : `/api/media/${f.id}/thumbnail`;
          return { id: f.id, thumbnail_url: url, filename: f.filename };
        });
        setTagCandidates(mapped);
      })
      .catch((err) => console.warn('Failed to load candidate media for tag:', err))
      .finally(() => setIsLoadingCandidates(false));
  };

  useEffect(() => {
    if (externalEditingTag) {
      handleStartEdit(externalEditingTag);
    }
  }, [externalEditingTag]);

  const handleSubmitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTag || !editName.trim()) return;
    await onUpdateTag(editingTag.id, {
      name: editName.trim(),
      color: editColor,
      parent_id: editParentId,
      thumbnail_file_id: editThumbnailFileId,
      is_category: editIsCategory,
      sort_rule: editSortRule,
      pin_position: editPinPosition,
    });
    setEditingTag(null);
    onCloseExternalEditingTag?.();
  };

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
          <div className="h-0.5 bg-blue-400 rounded-full mx-2 shadow-[0_0_6px_#60a5fa]" />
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
              ? 'bg-[#1e1e24] hover:bg-[#282832] text-zinc-100 border border-zinc-700/60 shadow-xs my-0.5'
              : isDraggingMedia
              ? 'text-zinc-200 border border-dashed border-zinc-700/80 hover:border-blue-400'
              : isFacetMatch
              ? 'bg-blue-950/25 text-white font-semibold border border-blue-500/30 hover:bg-blue-900/35 shadow-xs'
              : 'text-zinc-200 hover:text-white hover:bg-[#28282e]'
          }`}
          style={{ paddingLeft: `${6 + Math.min(node.depth, 6) * 16}px` }}
        >
          <div className="flex items-center gap-1 min-w-0 flex-1">
            <GripVertical className="w-3 h-3 text-zinc-600 group-hover:text-zinc-400 shrink-0 cursor-grab active:cursor-grabbing" />

            {isCategoryFolder ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (e.shiftKey || e.ctrlKey || e.metaKey) {
                    onToggleIncludeTag(node.id, true);
                  } else {
                    toggleExpand(node.id);
                  }
                }}
                title={`目次・分類見出し: #${node.name}（クリックで開閉 / Shift+クリックで全キャラ絞り込み / 右クリックでメニュー）`}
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
                <span className="font-bold text-zinc-100 truncate tracking-wide text-xs">
                  {node.name}
                </span>
                {node.pin_position === 'top' && (
                  <span title="最上部に固定中" className="text-[10px] text-amber-400 shrink-0">📌</span>
                )}
                {node.pin_position === 'bottom' && (
                  <span title="最下部に固定中" className="text-[10px] text-purple-400 shrink-0">⚓</span>
                )}
                {hasChildren && node.sort_rule && node.sort_rule !== 'manual' && (
                  <span
                    title={`配下の自動整列: ${
                      node.sort_rule === 'name-asc'
                        ? '五十音順 (あ→ん)'
                        : node.sort_rule === 'name-desc'
                        ? '五十音順 (ん→あ)'
                        : node.sort_rule === 'count-desc'
                        ? '登録件数順 (多い順)'
                        : '登録件数順 (少ない順)'
                    }`}
                    className="text-[9px] px-1 py-0.2 rounded bg-blue-500/20 text-blue-300 font-mono shrink-0"
                  >
                    {node.sort_rule === 'name-asc' || node.sort_rule === 'name-desc' ? '🔤' : '📊'}
                  </span>
                )}
                {hasChildren && (
                  <span className="text-[10px] text-zinc-400 font-mono px-1.5 py-0.2 rounded-full bg-zinc-800/90 border border-zinc-700/60 ml-0.5">
                    {node.children.length}
                  </span>
                )}
              </button>
            ) : (
              <>
                {hasChildren ? (
                  <button
                    type="button"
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
                  title={`#${node.name}（クリックで選択切替 / 右クリック・長押しで操作メニュー）`}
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
                        ? 'font-semibold text-zinc-100'
                        : 'font-medium text-zinc-200'
                    } group-hover:text-white`}
                    title={node.name}
                  >
                    {node.name}
                  </span>
                  {node.pin_position === 'top' && (
                    <span title="最上部に固定中" className="text-[10px] text-amber-400 shrink-0">📌</span>
                  )}
                  {node.pin_position === 'bottom' && (
                    <span title="最下部に固定中" className="text-[10px] text-purple-400 shrink-0">⚓</span>
                  )}
                  {hasChildren && node.sort_rule && node.sort_rule !== 'manual' && (
                    <span
                      title={`配下の自動整列: ${
                        node.sort_rule === 'name-asc'
                          ? '五十音順 (あ→ん)'
                          : node.sort_rule === 'name-desc'
                          ? '五十音順 (ん→あ)'
                          : node.sort_rule === 'count-desc'
                          ? '登録件数順 (多い順)'
                          : '登録件数順 (少ない順)'
                      }`}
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
                子タグにする
              </span>
            ) : isDragOver ? (
              <span className="px-1.5 py-0.5 rounded bg-blue-500 text-white text-[10px] font-bold animate-pulse">
                +追加
              </span>
            ) : (
              <>
                {/* 1-Click Add Tag Button when media items are selected */}
                {selectedCount > 0 && !isIncluded && !isCategoryFolder && (
                  <button
                    type="button"
                    title={`選択中の ${selectedCount} 件を「#${node.name}」へ付与`}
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
                    <span>付与</span>
                  </button>
                )}

                {/* Status indicators: only show if already active */}
                <div className="flex items-center gap-1 shrink-0">
                  {isExcluded && (
                    <span title="除外中 (NOT)" className="flex items-center">
                      <Ban className="w-3 h-3 text-rose-400 shrink-0" />
                    </span>
                  )}
                  {Boolean(node.is_pinned) && (
                    <span title="ピン留め中" className="flex items-center">
                      <Pin className="w-2.5 h-2.5 text-amber-400 shrink-0" />
                    </span>
                  )}
                </div>

                {/* Facet count in active search vs overall total recursive count (Active only for 2+ tags) */}
                {isMultiTagFiltering && facetCount !== null ? (
                  facetCount > 0 ? (
                    <span
                      className="text-[10px] px-1.5 py-0.5 rounded-full bg-blue-600/30 text-blue-200 border border-blue-500/40 font-mono font-bold shrink-0 shadow-xs"
                      title={`現在の絞り込み結果内: ${facetCount}件 (全体: ${node.recursive_count ?? 0}件)`}
                    >
                      {facetCount}
                    </span>
                  ) : (
                    <span
                      className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#18181b] text-zinc-400 border border-zinc-800/80 font-mono shrink-0"
                      title={`現在の絞り込み結果内: 0件 (全体: ${node.recursive_count ?? 0}件)`}
                    >
                      {node.recursive_count ?? 0}
                    </span>
                  )
                ) : (
                  <span
                    className="text-[10px] px-1.5 py-0.5 rounded-full bg-[#18181b] text-zinc-400 border border-zinc-800/80 font-mono shrink-0"
                    title="階層内のメディア数"
                  >
                    {node.recursive_count ?? 0}
                  </span>
                )}
              </>
            )}
          </div>
        </div>
        {isTagDropHere === 'after' && (
          <div className="h-0.5 bg-blue-400 rounded-full mx-2 shadow-[0_0_6px_#60a5fa]" />
        )}

        {/* Inline child creation form */}
        {creatingParentId === node.id && (
          <form
            onSubmit={handleSubmitCreateTag}
            style={{ marginLeft: `${Math.min(node.depth + 1, 6) * 16}px` }}
            className="my-1 p-2 rounded-lg bg-[#18181b] border border-[#2e2e34] flex flex-col gap-2"
          >
            <div className="text-[11px] text-zinc-400">
              「<span className="text-zinc-200 font-semibold">{node.name}</span>」の子タグを作成
            </div>
            <input
              type="text"
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder="子タグ名…"
              autoFocus
              className="w-full px-2 py-1 text-xs rounded bg-[#202024] border border-[#2e2e34] text-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
            />
            <TagColorPicker
              value={newTagColor}
              onChange={setNewTagColor}
              size="sm"
            />
            <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-zinc-300 select-none py-0.5">
              <input
                type="checkbox"
                checked={newTagIsCategory}
                onChange={(e) => setNewTagIsCategory(e.target.checked)}
                className="rounded border-zinc-700 text-blue-600 focus:ring-blue-500 bg-zinc-900 w-3.5 h-3.5 cursor-pointer"
              />
              <span className="flex items-center gap-1 font-medium">
                <ChevronRight className="w-3.5 h-3.5 text-blue-400" />
                目次・分類見出しにする
              </span>
            </label>
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setCreatingParentId(false)}
                className="px-2 py-1 text-[11px] rounded bg-zinc-800 text-zinc-300"
              >
                キャンセル
              </button>
              <button
                type="submit"
                className="px-2.5 py-1 text-[11px] rounded bg-blue-600 text-white font-medium"
              >
                追加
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
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center shadow-sm shrink-0">
              <Layers className="w-4 h-4 text-white" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold tracking-tight text-text-primary leading-none truncate">
                Archivolt
              </h1>
              <p className="text-[10px] text-text-secondary mt-0.5 truncate">ローカル完結アーカイブ</p>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {!isCompactViewport && onToggleCollapseDesktop && (
              <button
                type="button"
                onClick={onToggleCollapseDesktop}
                aria-label="サイドバーを折りたたむ"
                title="サイドバーを折りたたむ (右端境界線のドラッグで横幅変更・ダブルクリックで幅リセット)"
                className="flex p-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-raised-hover transition-colors cursor-pointer"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            )}
            {isCompactViewport && (
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="サイドバーを閉じる"
                title="サイドバーを閉じる"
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
                title="すべての写真・動画を表示（PDFは「PDF」で確認）"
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

              {/* PDF */}
              <button
                type="button"
                onClick={() => onResetLibraryView({ mediaType: 'pdf' })}
                className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                  !query.isDeleted && query.mediaType === 'pdf' && activeSmartListId === null
                    ? 'bg-rose-500/20 text-rose-200 border border-rose-500/40 font-semibold'
                    : 'bg-bg-sunken text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover border border-border-default'
                }`}
                title="PDFファイルのみ表示"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <FileText className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span className="truncate">PDF</span>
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
                <span className="text-[10px] font-mono tabular-nums-ui opacity-85 ml-1 shrink-0">{tags.length}</span>
              </button>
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

          {/* 3. Pinned Favorite Tags (1-Click Preset Pill Bar + Drop Targets) */}
          <div className="space-y-1.5 p-2 rounded-xl bg-bg-sunken border border-border-default">
            <div className="flex items-center justify-between gap-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-400/90 flex items-center gap-1">
                <Pin className="w-3 h-3 text-amber-400" />
                <span>ピン留め分類</span>
                {pinnedTags.length > 0 && (
                  <span className="text-text-muted font-mono tabular-nums-ui">({pinnedTags.length})</span>
                )}
              </div>

              {/* Preset Save / Manage Menu Button */}
              <div className="relative" ref={presetMenuRef}>
                <button
                  type="button"
                  onClick={() => {
                    setIsPresetMenuOpen((v) => !v);
                    setIsSavingNewPreset(false);
                  }}
                  className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-[#22222a] hover:bg-[#2c2c36] text-zinc-300 hover:text-amber-300 border border-zinc-700/80 transition-colors cursor-pointer"
                  title="プリセットの新規保存・上書き・管理"
                >
                  <Sparkles className="w-2.5 h-2.5 text-amber-400" />
                  <span>プリセット管理</span>
                  <ChevronDown className="w-2.5 h-2.5 opacity-70" />
                </button>

                {isPresetMenuOpen && (
                  <div className="absolute right-0 top-full mt-1 w-56 rounded-xl bg-[#1e1e24] border border-zinc-700 shadow-2xl py-1 z-50 text-xs">
                    <div className="px-2.5 py-1 text-[10px] font-semibold text-zinc-400 uppercase tracking-wider flex items-center justify-between">
                      <span>プリセット管理</span>
                      <span className="text-zinc-500 font-normal">{tagPresets.length}件</span>
                    </div>
                    {tagPresets.length > 0 && (
                      <div className="max-h-44 overflow-y-auto overscroll-y-contain border-b border-zinc-700/70 pb-1 mb-1">
                        {tagPresets.map((p) => {
                          const isActive = p.id === activePresetId;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                void onApplyTagPreset?.(p.id);
                                setIsPresetMenuOpen(false);
                              }}
                              className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between hover:bg-zinc-700/60 transition-colors cursor-pointer ${
                                isActive ? 'text-amber-300 font-semibold bg-amber-500/10' : 'text-zinc-200'
                              }`}
                            >
                              <span className="truncate flex items-center gap-1.5">
                                {isActive ? <Check className="w-3 h-3 text-amber-400 shrink-0" /> : <span className="w-3 shrink-0" />}
                                <span className="truncate">{p.name}</span>
                              </span>
                              <span className="text-[10px] text-zinc-400 shrink-0 ml-1">({p.tag_ids.length})</span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {isSavingNewPreset ? (
                      <div className="p-2 space-y-1.5">
                        <input
                          type="text"
                          value={newPresetName}
                          onChange={(e) => setNewPresetName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              if (newPresetName.trim()) {
                                const currentPinnedIds = pinnedTags.map((t) => t.id);
                                void onCreateTagPreset?.(newPresetName.trim(), currentPinnedIds);
                                setIsSavingNewPreset(false);
                                setIsPresetMenuOpen(false);
                                setNewPresetName('');
                              }
                            } else if (e.key === 'Escape') {
                              setIsSavingNewPreset(false);
                            }
                          }}
                          placeholder="プリセット名 (例: 大中小分類)…"
                          autoFocus
                          className="w-full px-2 py-1 text-xs rounded bg-zinc-900 border border-zinc-700 text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-amber-400"
                        />
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setIsSavingNewPreset(false)}
                            className="px-2 py-0.5 text-[10px] rounded text-zinc-400 hover:text-white"
                          >
                            キャンセル
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (newPresetName.trim()) {
                                const currentPinnedIds = pinnedTags.map((t) => t.id);
                                void onCreateTagPreset?.(newPresetName.trim(), currentPinnedIds);
                                setIsSavingNewPreset(false);
                                setIsPresetMenuOpen(false);
                                setNewPresetName('');
                              }
                            }}
                            disabled={!newPresetName.trim()}
                            className="px-2 py-0.5 text-[10px] rounded bg-amber-500 text-black font-semibold hover:bg-amber-400 disabled:opacity-50"
                          >
                            保存
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setIsSavingNewPreset(true);
                            setNewPresetName('');
                          }}
                          className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-zinc-700/60 text-zinc-200 transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5 text-amber-400" />
                          <span>現在のピン構成を新規保存…</span>
                        </button>

                        {activePreset && (
                          <button
                            type="button"
                            onClick={() => {
                              const currentPinnedIds = pinnedTags.map((t) => t.id);
                              void onUpdateTagPreset?.(activePreset.id, undefined, currentPinnedIds);
                              setIsPresetMenuOpen(false);
                            }}
                            className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-zinc-700/60 text-zinc-200 transition-colors cursor-pointer"
                          >
                            <Bookmark className="w-3.5 h-3.5 text-blue-400" />
                            <span className="truncate">「{activePreset.name}」を現在のピンで上書き</span>
                          </button>
                        )}

                        {activePreset && (
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`プリセット「${activePreset.name}」を削除しますか？`)) {
                                void onDeleteTagPreset?.(activePreset.id);
                                setIsPresetMenuOpen(false);
                              }
                            }}
                            className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-rose-500/20 text-rose-300 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                            <span className="truncate">「{activePreset.name}」を削除</span>
                          </button>
                        )}

                        {pinnedTags.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              void onClearAllPins?.();
                              setIsPresetMenuOpen(false);
                            }}
                            className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-zinc-700/60 text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5 text-zinc-400" />
                            <span>ピン留めを全解除</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* 1-Click Preset Switching Pill Bar */}
            {tagPresets.length > 0 && (
              <div className="flex items-center gap-1 overflow-x-auto pb-1 scrollbar-none">
                {tagPresets.map((p) => {
                  const isActive = p.id === activePresetId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => void onApplyTagPreset?.(p.id)}
                      title={`プリセット「${p.name}」(${p.tag_ids.length}個のタグ) にワンクリック切替`}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold flex items-center gap-1 shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                        isActive
                          ? 'bg-amber-500 text-zinc-950 shadow-xs'
                          : 'bg-[#22222a] text-zinc-300 hover:bg-[#2c2c36] hover:text-white border border-zinc-700/60'
                      }`}
                    >
                      <Sparkles className={`w-2.5 h-2.5 ${isActive ? 'text-zinc-950' : 'text-amber-400'}`} />
                      <span className="truncate max-w-[110px]">{p.name}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {pinnedTags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {pinnedTags.map((tag) => {
                  const isIncluded = query.includeTagIds.includes(tag.id);
                  const pinTargetKey = `pin-${tag.id}`;
                  const isPinDragOver = dragOverTarget === pinTargetKey;
                  const facetCount = (isMultiTagFiltering && relatedTagCounts) ? (relatedTagCounts.get(tag.id) ?? 0) : null;
                  const isFacetMatch = isMultiTagFiltering && facetCount !== null && facetCount > 0;

                  return (
                    <button
                      key={tag.id}
                      type="button"
                      title={`#${tag.name}（クリックで絞り込み / 画像をドロップでタグ付与 / 右クリックでメニュー）`}
                      onClick={(e) =>
                        onToggleIncludeTag(tag.id, e.shiftKey || e.metaKey || e.ctrlKey)
                      }
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setContextMenu({
                          mouseX: e.clientX,
                          mouseY: e.clientY,
                          tag,
                        });
                      }}
                      onTouchStart={(e) => handleTouchStartTag(tag, e)}
                      onTouchMove={handleTouchEndOrMoveTag}
                      onTouchEnd={handleTouchEndOrMoveTag}
                      onTouchCancel={handleTouchEndOrMoveTag}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setDragOverTarget(pinTargetKey);
                      }}
                      onDragLeave={() => {
                        if (dragOverTarget === pinTargetKey) setDragOverTarget(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        setDragOverTarget(null);
                        const ids = extractDroppedIds(e);
                        const forceAdd = e.ctrlKey || e.altKey || e.metaKey;
                        void onDropFilesToTag(tag.id, ids, forceAdd);
                      }}
                      className={`px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                        isPinDragOver
                          ? 'ring-2 ring-blue-400 bg-blue-600 text-white scale-105 shadow-lg'
                          : isIncluded
                          ? 'ring-2 ring-white text-white shadow font-bold'
                          : isFacetMatch
                          ? 'bg-[#1e1e28] text-white font-semibold border border-blue-500/50 shadow-xs ring-1 ring-blue-500/20'
                          : 'bg-[#1f1f26] text-zinc-200 hover:text-white hover:bg-[#2a2a34] border border-[#32323c]'
                      }`}
                      style={isIncluded && !isPinDragOver ? { backgroundColor: tag.color } : undefined}
                    >
                      {tag.thumbnail_url ? (
                        <span
                          className="w-4 h-4 rounded-full shrink-0 flex items-center justify-center p-[1px]"
                          style={{ backgroundColor: isIncluded ? '#fff' : tag.color }}
                        >
                          <img
                            src={tag.thumbnail_url}
                            alt={tag.name}
                            className="w-full h-full rounded-full object-cover bg-zinc-900"
                            loading="lazy"
                          />
                        </span>
                      ) : (
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 shadow-xs ${
                            !isIncluded ? getColorVisibilityClass(tag.color) : ''
                          }`}
                          style={{ backgroundColor: isIncluded ? '#fff' : tag.color }}
                        />
                      )}
                      <span>#{tag.name}</span>
                      {isMultiTagFiltering && facetCount !== null && facetCount > 0 && !isIncluded && (
                        <span
                          className="text-[10px] font-mono px-1 py-0 rounded bg-blue-500/25 text-blue-200 font-bold border border-blue-500/40"
                          title={`現在の絞り込み結果内: ${facetCount}件`}
                        >
                          {facetCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="px-1 py-1 text-[11px] text-zinc-500 italic">
                ピン留めタグなし（タグ右クリックまたは上のプリセットから選択）
              </div>
            )}
          </div>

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
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                <TagIcon className="w-3 h-3 text-blue-400" />
                {tagDropIndicator?.targetId === 'root'
                  ? 'ここにドロップしてルート(親なし)タグにする'
                  : '階層タグツリー (ドロップ移動先)'}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  title={expandedIds.size > 0 ? 'すべての階層を折りたたむ (ルートのみ)' : 'すべての階層を展開する'}
                  onClick={() => {
                    if (expandedIds.size > 0) {
                      collapseAllTags();
                    } else {
                      expandAllTags();
                    }
                  }}
                  className="px-1.5 py-0.5 rounded text-[10px] text-zinc-400 hover:text-zinc-200 hover:bg-[#28282e] transition-colors border border-zinc-700/60"
                >
                  {expandedIds.size > 0 ? '全閉' : '全開'}
                </button>
                <button
                  type="button"
                  onClick={onOpenTagManager}
                  className="text-[11px] text-purple-400 hover:text-purple-300 font-medium underline"
                >
                  管理ページ
                </button>
                <button
                  type="button"
                  onClick={() => handleStartCreateTag(null)}
                  className="flex items-center gap-0.5 text-[11px] text-blue-400 hover:text-blue-300 font-medium"
                >
                  <Plus className="w-3.5 h-3.5" />
                  親タグ追加
                </button>
              </div>
            </div>

            {creatingParentId === null && (
              <form
                onSubmit={handleSubmitCreateTag}
                className="p-2.5 rounded-lg bg-[#18181b] border border-[#2e2e34] space-y-2"
              >
                <div className="text-[11px] font-medium text-zinc-300">新規ルートタグを作成</div>
                <input
                  type="text"
                  value={newTagName}
                  onChange={(e) => setNewTagName(e.target.value)}
                  placeholder="タグ名 (例: 背景, 旅行...)"
                  autoFocus
                  className="w-full px-2.5 py-1.5 text-xs rounded bg-[#202024] border border-[#2e2e34] text-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
                />
                <TagColorPicker
                  value={newTagColor}
                  onChange={setNewTagColor}
                  size="sm"
                />
                <label className="flex items-center gap-1.5 text-[11px] text-zinc-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newTagPinned}
                    onChange={(e) => setNewTagPinned(e.target.checked)}
                    className="rounded border-zinc-600"
                  />
                  クイックタグバーにピン留めする
                </label>
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setCreatingParentId(false)}
                    className="px-2.5 py-1 text-xs rounded bg-zinc-800 text-zinc-300"
                  >
                    キャンセル
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1 text-xs rounded bg-blue-600 text-white font-medium"
                  >
                    作成
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-0.5">{tagTree.map((node) => renderTagNode(node))}</div>
          </div>

          {/* 5. Watched Folders */}
          <div className="space-y-1.5 pt-2 border-t border-[#2e2e34]">
            <div className="px-2 flex items-center justify-between">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1">
                <FolderOpen className="w-3 h-3 text-emerald-400" />
                監視フォルダ
              </span>
              <button
                type="button"
                onClick={onOpenFolderModal}
                className="text-[11px] text-emerald-400 hover:text-emerald-300 font-medium"
              >
                管理・追加
              </button>
            </div>
            <div className="space-y-0.5">
              {folders.map((f) => {
                const isSelected = query.folderId === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() =>
                      onResetLibraryView({ folderId: isSelected ? null : f.id })
                    }
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                      isSelected
                        ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40 font-medium'
                        : 'text-zinc-400 hover:bg-[#28282e] hover:text-zinc-200'
                    }`}
                  >
                    <span className="truncate">{f.name}</span>
                    <span className="text-[10px] font-mono opacity-75">{f.file_count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Edit / Reparent Tag Modal */}
        {editingTag && (
          <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4">
            <form
              onSubmit={handleSubmitEdit}
              className="w-full max-w-sm rounded-xl bg-[#202024] border border-[#2e2e34] p-4 space-y-3 shadow-2xl"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-zinc-100">タグ編集・階層移動</h3>
                <button
                  type="button"
                  onClick={() => {
                    setEditingTag(null);
                    onCloseExternalEditingTag?.();
                  }}
                  className="text-zinc-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-1">
                <label className="text-xs text-zinc-400">タグ名</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg bg-[#18181b] border border-[#2e2e34] text-white"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs text-zinc-400">親タグ (階層移動)</label>
                <select
                  value={editParentId ?? ''}
                  onChange={(e) =>
                    setEditParentId(e.target.value === '' ? null : Number(e.target.value))
                  }
                  className="w-full px-3 py-1.5 text-xs rounded-lg bg-[#18181b] border border-[#2e2e34] text-white"
                >
                  <option value="">(ルート / 親タグなし)</option>
                  {tags
                    .filter((t) => t.id !== editingTag.id)
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        #{t.name}
                      </option>
                    ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs text-zinc-400">アイコン表示 (ドット / サムネイル)</label>
                  {editThumbnailFileId !== null && (
                    <button
                      type="button"
                      onClick={() => setEditThumbnailFileId(null)}
                      className="text-[11px] text-rose-400 hover:text-rose-300 hover:underline cursor-pointer"
                    >
                      ドット表示に戻す
                    </button>
                  )}
                </div>

                {isLoadingCandidates ? (
                  <div className="p-3 text-center text-xs text-zinc-500 bg-[#18181b] rounded-lg border border-[#2e2e34]">
                    割り当て画像を取得中…
                  </div>
                ) : tagCandidates.length > 0 ? (
                  <div className="space-y-1">
                    <div className="text-[10px] text-zinc-500">
                      割り当て画像からアイコンを選択（現在: {editThumbnailFileId ? `#${editThumbnailFileId}` : 'カラードット'}）:
                    </div>
                    <div className="flex items-center gap-1.5 overflow-x-auto py-1 px-1 bg-[#18181b] rounded-lg border border-[#2e2e34] max-h-20 scrollbar-thin">
                      {tagCandidates.map((c) => {
                        const isSelected = editThumbnailFileId === c.id;
                        return (
                          <div
                            key={c.id}
                            onClick={() => setEditThumbnailFileId(isSelected ? null : c.id)}
                            className={`relative shrink-0 w-12 h-12 rounded-lg overflow-hidden border cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                              isSelected
                                ? 'ring-2 ring-blue-400 border-white scale-105 shadow-md'
                                : 'border-zinc-700/80 opacity-70 hover:opacity-100 hover:border-zinc-500'
                            }`}
                            title={isSelected ? 'クリックで解除（ドットに戻す）' : `この画像をタグアイコンに設定 (#${c.id})`}
                          >
                            <img
                              src={c.thumbnail_url}
                              alt={c.filename}
                              className="w-full h-full object-cover"
                              loading="lazy"
                            />
                            {isSelected && (
                              <div className="absolute inset-0 bg-blue-600/30 flex items-center justify-center">
                                <Check className="w-4 h-4 text-white drop-shadow" />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    {/* クロップトリミングボタン */}
                    {onOpenTagCropModal && (editThumbnailFileId !== null || editingTag.thumbnail_url) && (
                      <div className="pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            const selectedCandidate = tagCandidates.find((c) => c.id === editThumbnailFileId);
                            const cropUrl = selectedCandidate
                              ? selectedCandidate.thumbnail_url
                              : editingTag.thumbnail_url || '';
                            if (cropUrl) {
                              setEditingTag(null);
                              onOpenTagCropModal(editingTag, cropUrl, editThumbnailFileId ?? undefined);
                            }
                          }}
                          className="w-full py-1.5 px-3 bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 border border-purple-500/40 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Crop className="w-3.5 h-3.5 text-purple-400" />
                          <span>顔・範囲を四角くトリミングして設定…</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-2 text-center text-[11px] text-zinc-500 bg-[#18181b] rounded-lg border border-[#2e2e34]">
                    このタグが付与されている画像がまだありません
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-xs text-zinc-400">バッジカラー（20色 ＆ 自由色）</label>
                <div className="pt-1">
                  <TagColorPicker
                    value={editColor}
                    onChange={setEditColor}
                    size="md"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-[#2e2e34]">
                <label className="flex items-start gap-2.5 p-2 rounded-lg bg-zinc-900/60 border border-zinc-800/80 hover:border-zinc-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={editIsCategory}
                    onChange={(e) => setEditIsCategory(e.target.checked)}
                    className="mt-0.5 rounded border-zinc-700 text-blue-600 focus:ring-blue-500 bg-zinc-900 w-4 h-4 cursor-pointer"
                  />
                  <div className="text-xs">
                    <span className="font-semibold text-zinc-100 flex items-center gap-1.5">
                      <ChevronRight className="w-3.5 h-3.5 text-blue-400" />
                      目次・分類見出しにする
                    </span>
                    <p className="text-[10px] text-zinc-400 mt-0.5 leading-snug">
                      アコーディオン見出しとして子タグを整理します。画像一覧やタグ候補からは自動除外され、検索を汚しません。
                    </p>
                  </div>
                </label>
              </div>

              <div className="pt-2 border-t border-[#2e2e34] space-y-3">
                {/* 子タグの自動ソートルール */}
                <div className="space-y-1">
                  <label className="text-xs text-zinc-300 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-medium">
                      <ArrowUpDown className="w-3.5 h-3.5 text-blue-400" />
                      配下（子タグ）の自動整列ルール
                    </span>
                    <span className="text-[10px] text-zinc-500">件数変動時も自動維持</span>
                  </label>
                  <select
                    value={editSortRule}
                    onChange={(e) => setEditSortRule(e.target.value as TagSortRule)}
                    className="w-full bg-[#18181b] border border-[#2e2e34] rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
                  >
                    <option value="manual">🖐️ 手動（ドラッグ配置順）</option>
                    <option value="name-asc">🔤 五十音順（昇順: あ→ん / A→Z）</option>
                    <option value="name-desc">🔤 五十音順（降順: ん→あ / Z→A）</option>
                    <option value="count-desc">📊 登録件数順（多い順）</option>
                    <option value="count-asc">📉 登録件数順（少ない順 / 整理用）</option>
                  </select>
                </div>

                {/* 例外的な位置固定 */}
                <div className="space-y-1">
                  <label className="text-xs text-zinc-300 flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-medium">
                      <Pin className="w-3.5 h-3.5 text-amber-400" />
                      このタグの階層内固定（例外指定）
                    </span>
                    <span className="text-[10px] text-zinc-500">自動ソートより優先</span>
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditPinPosition('none')}
                      className={`px-2 py-1.5 text-xs rounded-lg border font-medium transition-colors ${
                        editPinPosition === 'none'
                          ? 'bg-blue-600/20 border-blue-500 text-blue-300'
                          : 'bg-[#18181b] border-[#2e2e34] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      通常
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditPinPosition('top')}
                      className={`px-2 py-1.5 text-xs rounded-lg border font-medium flex items-center justify-center gap-1 transition-colors ${
                        editPinPosition === 'top'
                          ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                          : 'bg-[#18181b] border-[#2e2e34] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <Pin className="w-3 h-3 text-amber-400" />
                      最上部固定
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditPinPosition('bottom')}
                      className={`px-2 py-1.5 text-xs rounded-lg border font-medium flex items-center justify-center gap-1 transition-colors ${
                        editPinPosition === 'bottom'
                          ? 'bg-purple-500/20 border-purple-500 text-purple-300'
                          : 'bg-[#18181b] border-[#2e2e34] text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <Anchor className="w-3 h-3 text-purple-400" />
                      最下部固定
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-[#2e2e34]">
                <button
                  type="button"
                  onClick={() => {
                    const tag = editingTag;
                    setEditingTag(null);
                    setConfirmDeleteTag(tag);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 text-xs font-medium cursor-pointer"
                >
                  タグを削除
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTag(null);
                      onCloseExternalEditingTag?.();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-zinc-800 text-zinc-300 text-xs"
                  >
                    キャンセル
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                  >
                    保存
                  </button>
                </div>
              </div>
            </form>
          </div>
        )}

        {/* Right Border Drag-to-Resize Handle (Desktop & iPad Landscape) - Offset outside to avoid scrollbar conflict */}
        <div
          onPointerDown={handleStartResize}
          onDoubleClick={handleDoubleClickResize}
          title="左右にドラッグしてサイドバーの横幅を調整（ダブルクリックで標準幅/ワイド幅を切替）"
          className={`group/resizer absolute top-0 -right-1 bottom-0 w-2.5 z-40 cursor-col-resize flex items-center justify-center select-none touch-none`}
        >
          <div
            className={`w-0.5 h-full transition-colors ${
              isResizingSidebar
                ? 'bg-blue-500 shadow-[0_0_8px_#3b82f6]'
                : 'bg-transparent group-hover/resizer:bg-blue-500/70'
            }`}
          />
          {isResizingSidebar && (
            <div className="fixed left-4 bottom-4 px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-mono font-bold shadow-lg pointer-events-none">
              幅: {sidebarWidth}px
            </div>
          )}
        </div>

        {/* Tag Context Menu (PC Right Click / Mobile Long Press) */}
        {contextMenu && (() => {
          const hasChildTags = tags.some((t) => t.parent_id === contextMenu.tag.id);
          const isNearRightEdge = typeof window !== 'undefined' ? contextMenu.mouseX + 230 + 190 > window.innerWidth : false;
          const isNearBottomEdge = typeof window !== 'undefined' ? contextMenu.mouseY > window.innerHeight - 240 : false;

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
                    setContextMenu(null);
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
                    setContextMenu(null);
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

                {/* 3. 検索条件に追加 (+AND / +OR) */}
                {query.includeTagIds.length > 0 &&
                  !query.includeTagIds.includes(contextMenu.tag.id) && (
                    <button
                      type="button"
                      className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
                      onMouseEnter={() => setActiveSubMenu('none')}
                      onClick={() => {
                        onToggleIncludeTag(contextMenu.tag.id, true);
                        setContextMenu(null);
                      }}
                    >
                      <Plus className="w-3.5 h-3.5 text-emerald-400" />
                      <span>条件に追加 (+{query.includeMode})</span>
                    </button>
                  )}

                <div className="my-1 border-t border-zinc-800" />

                {/* 4. 子タグを作成（一本化） */}
                <button
                  type="button"
                  className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
                  onMouseEnter={() => setActiveSubMenu('none')}
                  onClick={() => {
                    handleStartCreateTag(contextMenu.tag.id);
                    setNewTagIsCategory(false);
                    setContextMenu(null);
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
                    handleStartEdit(contextMenu.tag);
                    setContextMenu(null);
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
                          setContextMenu(null);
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
                          setContextMenu(null);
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
                          setContextMenu(null);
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
                              setContextMenu(null);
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
                      setContextMenu(null);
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
                    setContextMenu(null);
                    setConfirmDeleteTag(tag);
                  }}
                >
                  <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                  <span>タグを削除…</span>
                </button>
              </div>
            </div>
          );
        })()}
      </aside>

      {/* タグ削除確認モーダル（誤削除防止ガード） */}
      {confirmDeleteTag && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-sm bg-bg-raised border border-border-strong rounded-2xl shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/15 text-rose-400 shrink-0 border border-rose-500/30">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-text-primary">タグを削除しますか？</h3>
                <div className="flex items-center gap-1.5 mt-1 truncate">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: confirmDeleteTag.color }}
                  />
                  <span className="text-xs font-semibold text-text-primary truncate">
                    #{confirmDeleteTag.name}
                  </span>
                  {confirmDeleteTag.direct_count !== undefined && (
                    <span className="text-[11px] text-text-secondary font-mono tabular-nums-ui">
                      ({confirmDeleteTag.direct_count}件)
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="p-3 bg-bg-sunken rounded-xl border border-border-default space-y-1.5 text-xs text-text-secondary leading-relaxed">
              <p>このタグの割り当て情報が解除されます。</p>
              <p className="text-[11px] text-amber-400/90 flex items-center gap-1">
                <span>※ メディア画像ファイル自体は削除されません。</span>
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border-subtle">
              <button
                type="button"
                onClick={() => setConfirmDeleteTag(null)}
                className="px-4 py-2 text-xs font-medium text-text-secondary hover:text-text-primary rounded-lg hover:bg-bg-raised-hover transition-colors cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={async () => {
                  const tag = confirmDeleteTag;
                  setConfirmDeleteTag(null);
                  if (onDeleteTagOptimistic) {
                    await onDeleteTagOptimistic(tag, true);
                  } else {
                    await onDeleteTag(tag.id, true);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg shadow-md transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>削除する</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
});
