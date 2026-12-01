import React, { useState, useMemo, useRef, useCallback, useEffect, Suspense } from 'react';
import {
  Tag as TagIcon,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  ChevronDown,
  Pin,
  Edit3,
  Check,
  X,
  Search,
  GripVertical,
  FolderTree,
  Folder,
  Merge,
  ExternalLink,
  Sparkles,
  CheckSquare,
  Square,
  CornerLeftUp,
  RotateCcw,
  Eye,
  Film,
  Loader2,
  RefreshCw,
  Image as ImageIcon,
  ArrowDownUp,
  AlertTriangle,
  Palette,
  Crop,
  Anchor,
  ArrowUpDown,
} from 'lucide-react';
import type { TagItem, TagTreeNode, MediaFileItem, TagSortRule, TagPinPosition } from '../types.ts';
import { buildTagTree } from './Sidebar.tsx';
import { useTagTreeExpandedState } from '../hooks/useTagTreeExpandedState.ts';
import {
  PRESET_COLOR_HEXES,
  PRESET_TAG_COLORS,
  getColorVisibilityClass,
  getTagBadgeStyle,
} from '../constants/tagColors.ts';
import { TagColorPicker } from './TagColorPicker.tsx';
import { lazyWithRetry } from '../utils/lazyWithRetry.ts';

const TagDuplicateMergeModal = lazyWithRetry(() =>
  import('./TagDuplicateMergeModal.tsx').then((m) => ({ default: m.TagDuplicateMergeModal }))
);
const GhostRecordResolverModal = lazyWithRetry(() =>
  import('./GhostRecordResolverModal.tsx').then((m) => ({ default: m.GhostRecordResolverModal }))
);

interface TagManagerViewProps {
  tags: TagItem[];
  onRefreshAll: () => Promise<void>;
  onOpenTagInGallery: (tagId: number) => void;
  onBackToGallery: () => void;
  onOpenTagCropModal?: (tag: TagItem, imageUrl: string, fileId?: number) => void;
  onOpenMergeModal?: (sourceTagIds: number[], targetTagId?: number | null) => void;
  expandedIds?: Set<number>;
  onToggleExpand?: (id: number) => void;
  onCollapseAll?: () => void;
  onExpandAll?: () => void;
  onMoveTagOptimistic?: (tagId: number, newParentId: number | null, newSortOrder?: number) => Promise<void>;
  onReorderTagsOptimistic?: (
    updates: Array<{ id: number; parent_id?: number | null; sort_order: number }>,
    msg?: string
  ) => Promise<void>;
  onRenameTagOptimistic?: (tagId: number, newName: string) => Promise<void>;
  onDeleteTagOptimistic?: (tag: TagItem, keepChildren?: boolean) => Promise<void>;
  onUndo?: () => Promise<void>;
  onUpdateTag?: (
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
}

const PRESET_COLORS = PRESET_COLOR_HEXES;

export type DropPosition = 'before' | 'inside' | 'after';

export type SortPreset = 'alphabetical' | 'count-desc' | 'count-asc' | 'pinned-first';

export const sortChildTags = (children: TagItem[], preset: SortPreset): TagItem[] => {
  const sorted = [...children];
  switch (preset) {
    case 'alphabetical':
      sorted.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ja', { numeric: true }));
      break;
    case 'count-desc':
      sorted.sort((a, b) => {
        const countA = a.recursive_count ?? a.count ?? a.media_count ?? 0;
        const countB = b.recursive_count ?? b.count ?? b.media_count ?? 0;
        return countB - countA || (a.name || '').localeCompare(b.name || '', 'ja', { numeric: true });
      });
      break;
    case 'count-asc':
      sorted.sort((a, b) => {
        const countA = a.recursive_count ?? a.count ?? a.media_count ?? 0;
        const countB = b.recursive_count ?? b.count ?? b.media_count ?? 0;
        return countA - countB || (a.name || '').localeCompare(b.name || '', 'ja', { numeric: true });
      });
      break;
    case 'pinned-first':
      sorted.sort((a, b) => {
        const pinA = a.is_pinned ? 1 : 0;
        const pinB = b.is_pinned ? 1 : 0;
        if (pinA !== pinB) return pinB - pinA;
        return (a.name || '').localeCompare(b.name || '', 'ja', { numeric: true });
      });
      break;
  }
  return sorted;
};

export const TagManagerView: React.FC<TagManagerViewProps> = ({
  tags,
  onRefreshAll,
  onOpenTagInGallery,
  onBackToGallery,
  onOpenTagCropModal,
  onOpenMergeModal,
  expandedIds: propsExpandedIds,
  onToggleExpand: propsToggleExpand,
  onCollapseAll: propsCollapseAll,
  onExpandAll: propsExpandAll,
  onMoveTagOptimistic,
  onReorderTagsOptimistic,
  onRenameTagOptimistic,
  onDeleteTagOptimistic,
  onUndo,
  onUpdateTag,
}) => {
  const [searchText, setSearchText] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'root' | 'pinned' | 'unused' | 'category'>('all');

  // プレビュー状態用ステート (クイックサイドプレビュー & 拡大モーダル)
  const [previewTag, setPreviewTag] = useState<TagItem | null>(null);
  const [previewFiles, setPreviewFiles] = useState<MediaFileItem[]>([]);
  const [isLoadingPreview, setIsLoadingPreview] = useState<boolean>(false);
  const [previewZoomMedia, setPreviewZoomMedia] = useState<MediaFileItem | null>(null);

  // プレビュー用メディア取得（上位60件の軽量フェッチ）
  useEffect(() => {
    if (!previewTag) {
      setPreviewFiles([]);
      return;
    }
    let isMounted = true;
    setIsLoadingPreview(true);

    fetch('/api/files/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        includeTagIds: [previewTag.id],
        limit: 60,
        recursive: true,
        sortBy: 'taken_at',
        sortOrder: 'desc',
      }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (isMounted) {
          setPreviewFiles(data.items || data.files || []);
        }
      })
      .catch((err) => console.error('Failed to fetch preview files:', err))
      .finally(() => {
        if (isMounted) setIsLoadingPreview(false);
      });

    return () => {
      isMounted = false;
    };
  }, [previewTag]);

  // プレビューパネル内動画カードのホバーアニメーションWebP制御（150ms滞留で発火）
  const [hoveredPreviewVideoId, setHoveredPreviewVideoId] = useState<number | null>(null);
  const previewHoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (previewHoverTimeoutRef.current) clearTimeout(previewHoverTimeoutRef.current);
    };
  }, []);

  // 展開状態の共通永続化（localStorage: allusion_vault_expanded_tags）
  // デフォルト: 空のSet（全折りたたみ・ルートのみ）
  const internalExpanded = useTagTreeExpandedState();
  const expandedIds = propsExpandedIds ?? internalExpanded.expandedIds;
  const toggleExpand = propsToggleExpand ?? internalExpanded.toggleExpand;
  const collapseAll = propsCollapseAll ?? internalExpanded.collapseAll;
  const expandAll = propsExpandAll ?? (() => internalExpanded.expandAll(tags.map((t) => t.id)));
  const expandTag = internalExpanded.expandTag;

  // 一括操作用
  const [selectedTagIds, setSelectedTagIds] = useState<Set<number>>(new Set());
  const [keepChildrenOnDelete, setKeepChildrenOnDelete] = useState<boolean>(true);
  const [bulkParentTarget, setBulkParentTarget] = useState<string>('');
  const [mergeTargetId, setMergeTargetId] = useState<string>('');
  const [confirmDeleteInfo, setConfirmDeleteInfo] = useState<{
    type: 'single' | 'bulk';
    tag?: TagItem;
    tagIds?: number[];
    count: number;
  } | null>(null);

  // 新規タグ作成用
  const [newTagName, setNewTagName] = useState('');
  const [newTagParentId, setNewTagParentId] = useState<number | null>(null);
  const [newTagColor, setNewTagColor] = useState('#3b82f6');
  const [newTagPinned, setNewTagPinned] = useState(false);
  const [newTagParentSearch, setNewTagParentSearch] = useState('');

  // 同名タグ一括整理モーダル
  const [isDuplicateMergeOpen, setIsDuplicateMergeOpen] = useState(false);

  // 実体不在ゴースト修復・タグ統合モーダル
  const [isGhostResolverOpen, setIsGhostResolverOpen] = useState(false);

  // インライン編集用
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const [colorPickerId, setColorPickerId] = useState<number | null>(null);
  const [creatingChildForId, setCreatingChildForId] = useState<number | null>(null);
  const [childTagName, setChildTagName] = useState('');

  // 親タグ変更ポップオーバー用（※行ごとの<select>爆発を解消する設計）
  const [reparentingTagId, setReparentingTagId] = useState<number | null>(null);
  const [reparentSearchText, setReparentSearchText] = useState('');

  // 子タグ並び順アシストポップオーバー用
  const [openSortMenuTagId, setOpenSortMenuTagId] = useState<number | null>(null);

  // ポップオーバー外クリックまたはEscキーでメニューを閉じる
  useEffect(() => {
    if (openSortMenuTagId === null && reparentingTagId === null) return;
    const handleOutsideClick = (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (!target?.closest('[data-sort-menu="true"]')) {
        setOpenSortMenuTagId(null);
      }
      if (!target?.closest('[data-reparent-popover="true"]')) {
        setReparentingTagId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenSortMenuTagId(null);
        setReparentingTagId(null);
      }
    };
    window.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [openSortMenuTagId, reparentingTagId]);

  // Drag & Drop
  const draggingTagIdRef = useRef<number | null>(null);
  const [draggingTagId, setDraggingTagId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    tagId: number;
    position: DropPosition;
  } | null>(null);
  const [isOverRootZone, setIsOverRootZone] = useState(false);

  // Auto-scrolling
  const containerRef = useRef<HTMLDivElement>(null);
  const dragScrollRef = useRef<{
    rafId: number | null;
    speed: number;
    isDragging: boolean;
  }>({
    rafId: null,
    speed: 0,
    isDragging: false,
  });

  const stepScroll = useCallback(() => {
    const container = containerRef.current;
    const state = dragScrollRef.current;
    if (!container || !state.isDragging || state.speed === 0) {
      state.rafId = null;
      return;
    }
    container.scrollTop += state.speed;
    state.rafId = requestAnimationFrame(stepScroll);
  }, []);

  const checkAutoScroll = useCallback(
    (clientY: number) => {
      const container = containerRef.current;
      const state = dragScrollRef.current;
      if (!container || !state.isDragging) return;

      const rect = container.getBoundingClientRect();
      const edgeThreshold = 60;
      const maxSpeed = 16;

      let speed = 0;
      if (clientY < rect.top + edgeThreshold) {
        const factor = Math.max(0, 1 - (clientY - rect.top) / edgeThreshold);
        speed = -Math.round(factor * maxSpeed);
      } else if (clientY > rect.bottom - edgeThreshold) {
        const factor = Math.max(0, 1 - (rect.bottom - clientY) / edgeThreshold);
        speed = Math.round(factor * maxSpeed);
      }

      state.speed = speed;
      if (speed !== 0 && state.rafId === null) {
        state.rafId = requestAnimationFrame(stepScroll);
      }
    },
    [stepScroll]
  );

  const stopAutoScroll = useCallback(() => {
    const state = dragScrollRef.current;
    state.speed = 0;
    state.isDragging = false;
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }, []);

  const handleDropOrEnd = useCallback(() => {
    draggingTagIdRef.current = null;
    stopAutoScroll();
  }, [stopAutoScroll]);

  // Window drag events for safe dragend & scroll cleanup
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (e: WheelEvent) => {
      if (dragScrollRef.current.isDragging) {
        const rect = container.getBoundingClientRect();
        if (
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        ) {
          container.scrollTop += e.deltaY;
        }
      }
    };

    const handleWindowDragOver = (e: DragEvent) => {
      if (dragScrollRef.current.isDragging) {
        checkAutoScroll(e.clientY);
      }
    };

    const handleWindowDragEnd = () => {
      handleDropOrEnd();
      setDraggingTagId(null);
      setDropTarget(null);
      setIsOverRootZone(false);
    };

    container.addEventListener('wheel', handleWheel, { passive: true });
    window.addEventListener('wheel', handleWheel, { passive: true });
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('dragend', handleWindowDragEnd);
    window.addEventListener('drop', handleWindowDragEnd);

    return () => {
      container.removeEventListener('wheel', handleWheel);
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('dragend', handleWindowDragEnd);
      window.removeEventListener('drop', handleWindowDragEnd);
      if (dragScrollRef.current.rafId !== null) {
        cancelAnimationFrame(dragScrollRef.current.rafId);
      }
    };
  }, [checkAutoScroll, handleDropOrEnd]);

  // Status feedback
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const showFeedback = (type: 'ok' | 'err', text: string) => {
    setFeedback({ type, text });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  };

  // Sort tags by sort_order then name
  const sortedTags = useMemo(() => {
    return [...tags].sort((a, b) => {
      if ((a.sort_order ?? 0) !== (b.sort_order ?? 0)) {
        return (a.sort_order ?? 0) - (b.sort_order ?? 0);
      }
      return (a.name || '').localeCompare(b.name || '', 'ja');
    });
  }, [tags]);

  const tagMap = useMemo(() => new Map(sortedTags.map((t) => [t.id, t])), [sortedTags]);
  const tagTree = useMemo(() => buildTagTree(sortedTags), [sortedTags]);

  // Compute full breadcrumb path (e.g. "親タグ > 子タグ > 孫タグ") - 1度のみ効率計算
  const tagPathMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const t of sortedTags) {
      const parts: string[] = [t.name];
      const seen = new Set<number>([t.id]);
      let currParent = t.parent_id;
      while (currParent !== null && tagMap.has(currParent) && !seen.has(currParent)) {
        seen.add(currParent);
        const p = tagMap.get(currParent)!;
        parts.unshift(p.name);
        currParent = p.parent_id;
      }
      map.set(t.id, parts.join(' > '));
    }
    return map;
  }, [sortedTags, tagMap]);

  // Check circular reference
  const isDescendant = useCallback(
    (tagId: number, candidateParentId: number | null): boolean => {
      if (candidateParentId === null) return false;
      if (candidateParentId === tagId) return true;
      const seen = new Set<number>();
      let curr: number | null = candidateParentId;
      while (curr !== null && tagMap.has(curr) && !seen.has(curr)) {
        if (curr === tagId) return true;
        seen.add(curr);
        curr = tagMap.get(curr)!.parent_id;
      }
      return false;
    },
    [tagMap]
  );

  const unusedTags = useMemo(
    () => sortedTags.filter((t) => (t.recursive_count ?? 0) === 0 && (t.direct_count ?? 0) === 0),
    [sortedTags]
  );

  const getSiblings = useCallback(
    (parentId: number | null): TagItem[] => {
      return sortedTags.filter((t) => t.parent_id === parentId);
    },
    [sortedTags]
  );

  // API Helpers (Optimistic UI when available)
  const applyReorderUpdates = async (
    updates: Array<{ id: number; parent_id?: number | null; sort_order: number }>,
    msg: string
  ) => {
    if (onReorderTagsOptimistic) {
      await onReorderTagsOptimistic(updates, msg);
      showFeedback('ok', msg);
      return;
    }
    const res = await fetch('/api/tags/reorder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ updates }),
    });
    const data = await res.json();
    if (!res.ok) {
      showFeedback('err', data.error || '並び替え・階層移動に失敗しました');
      return;
    }
    showFeedback('ok', msg);
    await onRefreshAll();
  };

  // 子タグ自動整列アシスト（五十音順・件数順・ピン優先）
  const handleApplySort = async (parentId: number, preset: SortPreset) => {
    setOpenSortMenuTagId(null);

    // 1. 直下の子タグを取得
    const directChildren = getSiblings(parentId);
    if (directChildren.length <= 1) return;

    const parentTag = tagMap.get(parentId);
    const parentName = parentTag ? parentTag.name : '';

    // 2. ソート実行
    const sorted = sortChildTags(directChildren, preset);

    // 3. sort_order の再採番（10刻み）
    const updates = sorted.map((child, index) => ({
      id: child.id,
      parent_id: parentId,
      sort_order: (index + 1) * 10,
    }));

    // 4. 既存の楽観的UI更新 ＆ API送信（Undo履歴保存込み）
    const presetLabels: Record<SortPreset, string> = {
      'alphabetical': '五十音順',
      'count-desc': '登録件数（多い順）',
      'count-asc': '登録件数（少ない順）',
      'pinned-first': 'ピン優先＋五十音順',
    };
    const label = presetLabels[preset];
    await applyReorderUpdates(
      updates,
      `「#${parentName}」配下の子タグを${label}に整列しました（Ctrl+Zで元に戻せます）`
    );
  };

  // Move Up / Down
  const handleMoveUpDown = async (tag: TagItem, direction: 'up' | 'down') => {
    const siblings = getSiblings(tag.parent_id);
    const idx = siblings.findIndex((s) => s.id === tag.id);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= siblings.length) return;

    const reordered = [...siblings];
    const [moved] = reordered.splice(idx, 1);
    reordered.splice(targetIdx, 0, moved);

    const updates = reordered.map((item, i) => ({
      id: item.id,
      sort_order: (i + 1) * 10,
    }));

    await applyReorderUpdates(
      updates,
      `「#${tag.name}」の位置を${direction === 'up' ? '上' : '下'}へ移動しました`
    );
  };

  // Outdent (Promote 1 level up)
  const handleOutdentTag = async (tag: TagItem) => {
    if (tag.parent_id === null) return;
    const currentParent = tagMap.get(tag.parent_id);
    const nextParentId = currentParent ? currentParent.parent_id : null;
    const targetSiblings = getSiblings(nextParentId);

    const updates = [
      {
        id: tag.id,
        parent_id: nextParentId,
        sort_order: (targetSiblings.length + 1) * 10,
      },
    ];
    await applyReorderUpdates(
      updates,
      `「#${tag.name}」を1階層上（${
        nextParentId ? `#${tagMap.get(nextParentId)?.name}` : 'ルート階層'
      }）へ移動しました`
    );
  };

  // Indent (Make tag child of previous sibling)
  const handleIndentTag = async (tag: TagItem) => {
    const siblings = getSiblings(tag.parent_id);
    const idx = siblings.findIndex((s) => s.id === tag.id);
    if (idx <= 0) return;
    const prevSibling = siblings[idx - 1];
    const existingChildren = getSiblings(prevSibling.id);

    expandTag(prevSibling.id);
    await applyReorderUpdates(
      [
        {
          id: tag.id,
          parent_id: prevSibling.id,
          sort_order: (existingChildren.length + 1) * 10,
        },
      ],
      `「#${tag.name}」を「#${prevSibling.name}」の子タグへ移動しました`
    );
  };

  // Drag & Drop
  const handleDropOnTag = async (
    draggedId: number,
    targetId: number,
    position: DropPosition
  ) => {
    if (!draggedId || !targetId || draggedId === targetId) return;
    const draggedTag = tagMap.get(draggedId);
    const targetTag = tagMap.get(targetId);
    if (!draggedTag || !targetTag) return;

    if (position === 'inside') {
      if (isDescendant(draggedId, targetId)) {
        showFeedback('err', '自身の子孫タグの中には移動できません');
        return;
      }
      expandTag(targetId);
      const children = getSiblings(targetId).filter((t) => t.id !== draggedId);
      await applyReorderUpdates(
        [
          ...children.map((c, i) => ({ id: c.id, sort_order: (i + 1) * 10 })),
          {
            id: draggedId,
            parent_id: targetId,
            sort_order: (children.length + 1) * 10,
          },
        ],
        `「#${draggedTag.name}」を「#${targetTag.name}」の子タグへ階層移動しました`
      );
      return;
    }

    const nextParentId = targetTag.parent_id;
    if (isDescendant(draggedId, nextParentId)) {
      showFeedback('err', '自身の子孫タグの配下には移動できません');
      return;
    }

    const siblings = getSiblings(nextParentId).filter((t) => t.id !== draggedId);
    const targetIdx = siblings.findIndex((t) => t.id === targetId);
    const insertIdx = position === 'before' ? targetIdx : targetIdx + 1;
    siblings.splice(Math.max(0, insertIdx), 0, draggedTag);

    const updates = siblings.map((item, i) => ({
      id: item.id,
      parent_id: item.id === draggedId ? nextParentId : item.parent_id,
      sort_order: (i + 1) * 10,
    }));

    await applyReorderUpdates(
      updates,
      `「#${draggedTag.name}」を「#${targetTag.name}」の${
        position === 'before' ? '上' : '下'
      }へ移動しました`
    );
  };

  // Create tag
  const handleCreateTag = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTagName.trim()) return;
    await fetch('/api/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newTagName.trim(),
        parent_id: newTagParentId,
        color: newTagColor,
        is_pinned: newTagPinned,
      }),
    });
    if (newTagParentId !== null) {
      expandTag(newTagParentId);
    }
    setNewTagName('');
    showFeedback('ok', `タグ「#${newTagName.trim()}」を作成しました`);
    await onRefreshAll();
  };

  // Create child tag
  const handleCreateChildTag = async (e: React.FormEvent, parentId: number) => {
    e.preventDefault();
    if (!childTagName.trim()) return;
    const parent = tagMap.get(parentId);
    await fetch('/api/tags', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: childTagName.trim(),
        parent_id: parentId,
        color: parent?.color || '#3b82f6',
        is_pinned: false,
      }),
    });
    expandTag(parentId);
    setCreatingChildForId(null);
    setChildTagName('');
    showFeedback('ok', `子タグ「#${childTagName.trim()}」を追加しました`);
    await onRefreshAll();
  };

  // Update tag (Optimistic UI when available)
  const handleUpdateTag = async (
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
  ) => {
    if (onUpdateTag) {
      await onUpdateTag(id, payload);
      return;
    }
    if (payload.name !== undefined && onRenameTagOptimistic) {
      await onRenameTagOptimistic(id, payload.name);
      return;
    }
    if (payload.parent_id !== undefined && onMoveTagOptimistic) {
      await onMoveTagOptimistic(id, payload.parent_id);
      return;
    }
    const res = await fetch(`/api/tags/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json();
      showFeedback('err', err.error || '更新に失敗しました');
      return;
    }
    await onRefreshAll();
  };

  // Delete single (Optimistic UI when available)
  const handleDeleteSingle = async (tag: TagItem) => {
    if (onDeleteTagOptimistic) {
      await onDeleteTagOptimistic(tag, keepChildrenOnDelete);
      setSelectedTagIds((prev) => {
        const next = new Set(prev);
        next.delete(tag.id);
        return next;
      });
      showFeedback('ok', `タグ「#${tag.name}」を削除しました`);
      return;
    }
    await fetch(`/api/tags/${tag.id}?keepChildren=${keepChildrenOnDelete}`, {
      method: 'DELETE',
    });
    setSelectedTagIds((prev) => {
      const next = new Set(prev);
      next.delete(tag.id);
      return next;
    });
    showFeedback('ok', `タグ「#${tag.name}」を削除しました`);
    await onRefreshAll();
  };

  // Bulk delete
  const handleBulkDelete = async (idsToDelete?: number[]) => {
    const tagIds = idsToDelete ?? Array.from(selectedTagIds);
    if (tagIds.length === 0) return;

    await fetch('/api/tags/batch-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tagIds,
        keepChildren: keepChildrenOnDelete,
      }),
    });
    setSelectedTagIds(new Set());
    showFeedback('ok', `${tagIds.length}件のタグを一括削除しました`);
    await onRefreshAll();
  };

  // Bulk move parent
  const handleBulkMoveParent = async () => {
    const tagIds = Array.from(selectedTagIds);
    if (tagIds.length === 0 || bulkParentTarget === '') return;
    const nextParentId = bulkParentTarget === 'root' ? null : Number(bulkParentTarget);

    const updates = tagIds
      .filter((id) => !isDescendant(id, nextParentId))
      .map((id, idx) => ({
        id,
        parent_id: nextParentId,
        sort_order: (idx + 1) * 10,
      }));

    if (updates.length === 0) {
      showFeedback('err', '移動可能なタグがありません（循環参照防止）');
      return;
    }

    await applyReorderUpdates(
      updates,
      `${updates.length}件のタグの階層を一括移動しました`
    );
    setSelectedTagIds(new Set());
    setBulkParentTarget('');
  };

  const toggleSelectTag = (id: number) => {
    setSelectedTagIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const computeDropPosFromEvent = (e: React.DragEvent): DropPosition => {
    const rect = e.currentTarget.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;
    const h = rect.height;
    if (offsetY < h * 0.25) return 'before';
    if (offsetY > h * 0.75) return 'after';
    return 'inside';
  };

  const resolveDraggedTagId = (e: React.DragEvent): number | null => {
    if (draggingTagIdRef.current !== null) {
      return draggingTagIdRef.current;
    }
    if (draggingTagId !== null) {
      return draggingTagId;
    }
    const raw =
      e.dataTransfer.getData('application/x-allusion-tag') ||
      e.dataTransfer.getData('text/plain');
    const parsed = Number(raw);
    return parsed > 0 ? parsed : null;
  };

  // Filter logic
  const matchesFilter = useCallback(
    (tag: TagItem): boolean => {
      if (filterMode === 'root' && tag.parent_id !== null) return false;
      if (filterMode === 'pinned' && tag.is_pinned !== 1) return false;
      if (filterMode === 'category' && !tag.is_category) return false;
      if (
        filterMode === 'unused' &&
        ((tag.recursive_count ?? 0) > 0 || (tag.direct_count ?? 0) > 0)
      ) {
        return false;
      }
      if (searchText.trim() !== '') {
        const query = searchText.trim().toLowerCase();
        const path = (tagPathMap.get(tag.id) || tag.name).toLowerCase();
        return path.includes(query);
      }
      return true;
    },
    [filterMode, searchText, tagPathMap]
  );

  const isFilteredView = searchText.trim() !== '' || filterMode !== 'all';
  const filteredFlatTags = useMemo(() => {
    if (!isFilteredView) return [];
    return sortedTags.filter(matchesFilter);
  }, [isFilteredView, sortedTags, matchesFilter]);

  // 新規タグ作成時の親タグ選択肢（検索絞り込み対応で軽快に）
  const candidateParentsForNewTag = useMemo(() => {
    if (!newTagParentSearch.trim()) {
      // 検索なしの時はルートタグまたは上位タグを表示
      return sortedTags.slice(0, 50);
    }
    const q = newTagParentSearch.trim().toLowerCase();
    return sortedTags
      .filter((t) => (tagPathMap.get(t.id) || t.name).toLowerCase().includes(q))
      .slice(0, 50);
  }, [sortedTags, newTagParentSearch, tagPathMap]);

  // 単一タグの親変更ポップアップ用候補（開いている時だけ計算）
  const reparentCandidates = useMemo(() => {
    if (reparentingTagId === null) return [];
    const targetTag = tagMap.get(reparentingTagId);
    if (!targetTag) return [];

    const q = reparentSearchText.trim().toLowerCase();
    return sortedTags
      .filter((cand) => {
        if (cand.id === reparentingTagId) return false;
        if (isDescendant(reparentingTagId, cand.id)) return false;
        if (q) {
          const path = (tagPathMap.get(cand.id) || cand.name).toLowerCase();
          return path.includes(q);
        }
        return true;
      })
      .slice(0, 40);
  }, [reparentingTagId, reparentSearchText, sortedTags, tagMap, isDescendant, tagPathMap]);

  // 各タグ行の軽量レンダリング（176万個のoptionを排除し爆速描画）
  const renderManagerNode = (node: TagTreeNode): React.ReactNode => {
    const siblings = getSiblings(node.parent_id);
    const siblingIdx = siblings.findIndex((s) => s.id === node.id);
    const isFirstSibling = siblingIdx <= 0;
    const isLastSibling = siblingIdx === siblings.length - 1;
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedIds.has(node.id);
    const isSelected = selectedTagIds.has(node.id);
    const isDraggingThis = draggingTagId === node.id;
    const activeDropPos =
      dropTarget?.tagId === node.id ? dropTarget.position : null;
    const isReparenting = reparentingTagId === node.id;
    const directChildren = getSiblings(node.id);
    const hasMultipleChildren = directChildren.length >= 2;
    const isSortingChildren = openSortMenuTagId === node.id;

    // 階層深さに応じたインデント（最大5〜6段対応・画面幅を突き破らない安全値）
    const indentPx = Math.min(node.depth, 6) * 22;

    return (
      <div key={node.id} className="select-none">
        <div
          draggable={editingId !== node.id}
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
          onDragEnd={(e) => {
            e.stopPropagation();
            handleDropOrEnd();
            setDraggingTagId(null);
            setDropTarget(null);
            setIsOverRootZone(false);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
            checkAutoScroll(e.clientY);
            const srcId = draggingTagIdRef.current ?? draggingTagId;
            if (srcId === node.id) return;
            e.dataTransfer.dropEffect = 'move';
            const pos = computeDropPosFromEvent(e);
            if (dropTarget?.tagId !== node.id || dropTarget?.position !== pos) {
              setDropTarget({ tagId: node.id, position: pos });
            }
          }}
          onDragLeave={(e) => {
            e.stopPropagation();
            if (e.currentTarget.contains(e.relatedTarget as Node)) return;
            if (dropTarget?.tagId === node.id) {
              setDropTarget(null);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const pos =
              dropTarget?.tagId === node.id
                ? dropTarget.position
                : computeDropPosFromEvent(e);
            handleDropOrEnd();
            const srcId = resolveDraggedTagId(e);
            setDraggingTagId(null);
            setDropTarget(null);
            setIsOverRootZone(false);
            if (srcId && srcId !== node.id) {
              void handleDropOnTag(srcId, node.id, pos);
            }
          }}
          className={`relative group flex items-center justify-between gap-2 px-3 py-2 rounded-xl border transition-colors ${
            isDraggingThis
              ? 'opacity-40 border-dashed border-blue-400 bg-blue-950/20'
              : activeDropPos === 'inside'
              ? 'bg-blue-600/30 border-blue-400 ring-2 ring-blue-400'
              : isSelected
              ? 'bg-blue-500/15 border-blue-500/40'
              : 'bg-[#1b1b1f] hover:bg-[#222228] border-[#2e2e34]'
          }`}
          style={{ marginLeft: `${indentPx}px` }}
        >
          {/* Top / Bottom / Inside Drop Indicators */}
          {activeDropPos === 'before' && (
            <div className="pointer-events-none absolute -top-1.5 inset-x-2 h-1 rounded-full bg-blue-400 shadow-[0_0_8px_#60a5fa] flex items-center z-20">
              <span className="ml-4 -mt-4 px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-bold shadow">
                ↑「#{node.name}」のすぐ上へ移動
              </span>
            </div>
          )}
          {activeDropPos === 'after' && (
            <div className="pointer-events-none absolute -bottom-1.5 inset-x-2 h-1 rounded-full bg-blue-400 shadow-[0_0_8px_#60a5fa] flex items-center z-20">
              <span className="ml-4 mt-4 px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-bold shadow">
                ↓「#{node.name}」のすぐ下へ移動
              </span>
            </div>
          )}
          {activeDropPos === 'inside' && (
            <div className="pointer-events-none absolute right-4 -top-2.5 px-2 py-0.5 rounded bg-purple-600 text-white text-[10px] font-bold shadow z-20">
              📂「#{node.name}」の子タグへ入れる
            </div>
          )}

          {/* Left: Drag Grip, Checkbox, Expand Toggle, Color, Name */}
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {/* 階層深さバッジ (L1〜L5) */}
            <span
              className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border shrink-0 ${
                node.depth === 0
                  ? 'bg-zinc-800 text-zinc-300 border-zinc-700'
                  : node.depth === 1
                  ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                  : node.depth === 2
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : node.depth === 3
                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                  : 'bg-purple-500/15 text-purple-300 border-purple-500/30'
              }`}
              title={`第${node.depth + 1}階層タグ`}
            >
              L{node.depth + 1}
            </span>

            {/* ドラッグハンドル */}
            <div
              className="cursor-grab active:cursor-grabbing text-zinc-500 hover:text-white p-0.5"
              title="ここを掴んでドラッグして階層・並び順を変更"
            >
              <GripVertical className="w-3.5 h-3.5" />
            </div>

            {/* 選択チェックボックス */}
            <button
              type="button"
              onClick={() => toggleSelectTag(node.id)}
              className="text-zinc-500 hover:text-blue-400 p-0.5"
              title="一括操作用に選択"
            >
              {isSelected ? (
                <CheckSquare className="w-4 h-4 text-blue-400" />
              ) : (
                <Square className="w-4 h-4" />
              )}
            </button>

            {/* 展開トグル */}
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleExpand(node.id)}
                className="p-1 rounded-md hover:bg-white/10 text-zinc-300 flex items-center gap-1"
                title={isExpanded ? '子タグを折りたたむ' : '子タグを展開'}
              >
                {isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" style={{ color: node.color || '#3b82f6' }} />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" style={{ color: node.color || '#3b82f6' }} />
                )}
                <Folder className="w-3.5 h-3.5 text-blue-400/80" />
              </button>
            ) : (
              <span className="w-6 shrink-0 flex items-center justify-center">
                <TagIcon className="w-3 h-3 text-zinc-600" />
              </span>
            )}

            {/* アイコン（サムネイル画像 または カラードット） */}
            <div className="relative">
              {node.thumbnail_url ? (
                <button
                  type="button"
                  onClick={() =>
                    setColorPickerId(colorPickerId === node.id ? null : node.id)
                  }
                  title="カラー / アイコンを変更"
                  className="w-5 h-5 rounded-full ring-2 ring-white/20 hover:ring-white transition-transform hover:scale-110 shrink-0 shadow-xs cursor-pointer flex items-center justify-center p-[1px]"
                  style={{ backgroundColor: node.color }}
                >
                  <img
                    src={node.thumbnail_url}
                    alt={node.name}
                    className="w-full h-full rounded-full object-cover bg-zinc-900"
                    loading="lazy"
                  />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    setColorPickerId(colorPickerId === node.id ? null : node.id)
                  }
                  title="カラーを変更"
                  className={`w-3.5 h-3.5 rounded-full ring-2 ring-white/20 hover:ring-white transition-transform hover:scale-110 shrink-0 ${getColorVisibilityClass(
                    node.color
                  )}`}
                  style={{ backgroundColor: node.color }}
                />
              )}
              {colorPickerId === node.id && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setColorPickerId(null)}
                  />
                  <div className="absolute left-0 top-5 z-40">
                    <TagColorPicker
                      value={node.color}
                      onChange={async (newColor) => {
                        setColorPickerId(null);
                        await handleUpdateTag(node.id, { color: newColor });
                      }}
                      title="タグカラーを選択"
                      onClose={() => setColorPickerId(null)}
                    />
                  </div>
                </>
              )}
            </div>

            {/* タグ名（インライン編集対応） */}
            {editingId === node.id ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (editingName.trim()) {
                    await handleUpdateTag(node.id, { name: editingName.trim() });
                  }
                  setEditingId(null);
                }}
                className="flex items-center gap-1 flex-1 max-w-xs"
              >
                <input
                  type="text"
                  value={editingName}
                  onChange={(e) => setEditingName(e.target.value)}
                  autoFocus
                  className="px-2 py-0.5 rounded-lg bg-[#121214] border border-blue-500 text-xs text-white w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                />
                <button
                  type="submit"
                  className="p-1 rounded bg-blue-600 text-white hover:bg-blue-500"
                >
                  <Check className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={() => setEditingId(null)}
                  className="p-1 rounded bg-zinc-800 text-zinc-300"
                >
                  <X className="w-3 h-3" />
                </button>
              </form>
            ) : (
              <div className="flex items-center gap-2 min-w-0 flex-wrap">
                <span
                  onDoubleClick={() => {
                    setEditingId(node.id);
                    setEditingName(node.name);
                  }}
                  className="text-xs sm:text-sm font-bold text-zinc-100 truncate cursor-pointer hover:text-blue-300"
                  title="ダブルクリックでタグ名を編集"
                >
                  #{node.name}
                </span>

                {hasChildren && (
                  <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded-full bg-zinc-800 text-zinc-400 border border-zinc-700/60">
                    子 {node.children.length}
                  </span>
                )}

                {node.is_pinned === 1 && (
                  <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[9px] font-semibold flex items-center gap-0.5">
                    <Pin className="w-2.5 h-2.5" />
                    ピン
                  </span>
                )}

                {node.pin_position === 'top' && (
                  <span className="px-1.5 py-0.2 rounded bg-amber-500/25 text-amber-300 border border-amber-500/40 text-[9px] font-bold flex items-center gap-0.5">
                    <Pin className="w-2.5 h-2.5" />
                    最上部固定
                  </span>
                )}

                {node.pin_position === 'bottom' && (
                  <span className="px-1.5 py-0.2 rounded bg-purple-500/25 text-purple-300 border border-purple-500/40 text-[9px] font-bold flex items-center gap-0.5">
                    <Anchor className="w-2.5 h-2.5" />
                    最下部固定
                  </span>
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
                    className="px-1.5 py-0.2 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[9px] font-semibold flex items-center gap-0.5 font-mono"
                  >
                    <ArrowUpDown className="w-2.5 h-2.5" />
                    {node.sort_rule === 'name-asc' || node.sort_rule === 'name-desc' ? '五十音自動' : '件数自動'}
                  </span>
                )}

                {Boolean(node.is_category) && (
                  <span className="px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[9px] font-semibold flex items-center gap-0.5">
                    <ChevronRight className="w-2.5 h-2.5" />
                    見出し
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Right Section: Gallery Link, Reorder Buttons, Reparent Popover, Add Child, Delete */}
          <div className="flex items-center gap-1 shrink-0">
            {/* 右サイドパネルでクイックプレビュー */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setPreviewTag(node);
              }}
              title={`「#${node.name}」の画像を右サイドパネルでクイックプレビュー`}
              className={`px-2 py-0.5 rounded-lg border text-[11px] font-mono font-semibold flex items-center gap-1 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                previewTag?.id === node.id
                  ? 'bg-blue-600 text-white border-blue-500 shadow-sm'
                  : 'bg-[#141417] hover:bg-blue-600/25 border-[#2e2e34] hover:border-blue-500/40 text-zinc-300 hover:text-blue-200'
              }`}
            >
              <Eye className="w-3 h-3" />
              <span>{node.recursive_count ?? node.count ?? 0}件</span>
            </button>

            {/* ギャラリー画面へ移動して全件表示 */}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenTagInGallery(node.id);
              }}
              title="ギャラリー画面へ移動して全件表示"
              className="p-1 rounded hover:bg-white/10 text-zinc-500 hover:text-zinc-200 cursor-pointer mr-1"
            >
              <ExternalLink className="w-3 h-3" />
            </button>

            {/* 子タグ並び順アシスト（2件以上の子タグを持つ親タグのみ表示） */}
            {hasMultipleChildren && (
              <div
                className="relative inline-block text-left"
                data-sort-menu="true"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  title={`「#${node.name}」配下の子タグ(${directChildren.length}件)を自動整列`}
                  onClick={() =>
                    setOpenSortMenuTagId(
                      isSortingChildren ? null : node.id
                    )
                  }
                  className={`p-1.5 rounded-lg border text-xs transition-colors flex items-center gap-1 cursor-pointer mr-0.5 ${
                    isSortingChildren
                      ? 'bg-blue-600 text-white border-blue-500 shadow-sm'
                      : 'bg-[#141417] hover:bg-blue-600/20 border-[#2e2e34] text-zinc-400 hover:text-blue-300'
                  }`}
                >
                  <ArrowDownUp className="w-3 h-3" />
                  <span className="hidden xl:inline text-[10px]">整列</span>
                </button>

                {isSortingChildren && (
                  <div className="absolute right-0 top-8 w-60 bg-[#1a1a1e] border border-zinc-700/80 rounded-xl shadow-2xl py-1 z-50 text-xs text-zinc-200 backdrop-blur-md animate-in fade-in zoom-in-95 duration-100 divide-y divide-zinc-800">
                    <div>
                      <div className="px-3 py-1.5 text-[10px] text-zinc-400 font-semibold flex items-center justify-between">
                        <span className="flex items-center gap-1 text-blue-400 font-bold">
                          <ArrowUpDown className="w-3 h-3" />
                          配下の自動整列ルール（動的）
                        </span>
                        <button
                          type="button"
                          onClick={() => setOpenSortMenuTagId(null)}
                          className="text-zinc-500 hover:text-white"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                      <p className="px-3 pb-1 text-[9px] text-zinc-500">
                        件数変動や新規タグ追加時も常に自動で再ソートされます
                      </p>
                      {(
                        [
                          { rule: 'manual', label: '🖐️ 手動（ドラッグ配置順）' },
                          { rule: 'name-asc', label: '🔤 五十音順（あ→ん / A→Z）' },
                          { rule: 'name-desc', label: '🔤 五十音順（ん→あ / Z→A）' },
                          { rule: 'count-desc', label: '📊 登録件数順（多い順）' },
                          { rule: 'count-asc', label: '📉 登録件数順（少ない順）' },
                        ] as const
                      ).map((item) => (
                        <button
                          key={item.rule}
                          type="button"
                          className={`w-full text-left px-3 py-1.5 hover:bg-blue-600/20 hover:text-blue-300 flex items-center justify-between cursor-pointer transition-colors ${
                            (node.sort_rule || 'manual') === item.rule
                              ? 'text-blue-400 font-semibold bg-blue-600/10'
                              : 'text-zinc-300'
                          }`}
                          onClick={async () => {
                            setOpenSortMenuTagId(null);
                            await handleUpdateTag(node.id, { sort_rule: item.rule });
                          }}
                        >
                          <span>{item.label}</span>
                          {(node.sort_rule || 'manual') === item.rule && (
                            <Check className="w-3.5 h-3.5 text-blue-400" />
                          )}
                        </button>
                      ))}
                    </div>

                    <div className="pt-1">
                      <div className="px-3 py-1 text-[10px] text-zinc-400 font-semibold">
                        手動ワンタイム整列（固定採番）
                      </div>
                      <button
                        type="button"
                        className="w-full text-left px-3 py-1.5 hover:bg-blue-600/20 hover:text-blue-300 flex items-center gap-2 cursor-pointer transition-colors text-zinc-400"
                        onClick={() => void handleApplySort(node.id, 'alphabetical')}
                      >
                        <span>🔤</span> 五十音順で1回並び替え
                      </button>
                      <button
                        type="button"
                        className="w-full text-left px-3 py-1.5 hover:bg-blue-600/20 hover:text-blue-300 flex items-center gap-2 cursor-pointer transition-colors text-zinc-400"
                        onClick={() => void handleApplySort(node.id, 'count-desc')}
                      >
                        <span>📊</span> 件数順（多い順）で1回並び替え
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 同階層内の並び替え (↑ / ↓) */}
            <div className="flex items-center rounded-lg bg-[#141417] border border-[#2e2e34] p-0.5">
              <button
                type="button"
                disabled={isFirstSibling}
                onClick={() => void handleMoveUpDown(node, 'up')}
                title="同じ階層内で位置を1つ上へ移動"
                className="p-1 rounded hover:bg-[#28282e] text-zinc-400 hover:text-zinc-200 disabled:opacity-20 disabled:pointer-events-none"
              >
                <ArrowUp className="w-3 h-3" />
              </button>
              <button
                type="button"
                disabled={isLastSibling}
                onClick={() => void handleMoveUpDown(node, 'down')}
                title="同じ階層内で位置を1つ下へ移動"
                className="p-1 rounded hover:bg-[#28282e] text-zinc-400 hover:text-zinc-200 disabled:opacity-20 disabled:pointer-events-none"
              >
                <ArrowDown className="w-3 h-3" />
              </button>
            </div>

            {/* 階層移動 (← アウトデント / → インデント) */}
            <div className="flex items-center rounded-lg bg-[#141417] border border-[#2e2e34] p-0.5">
              <button
                type="button"
                disabled={node.parent_id === null}
                onClick={() => void handleOutdentTag(node)}
                title="階層を1つ上げる（親タグと同じ階層へ出す）"
                className="p-1 rounded hover:bg-[#28282e] text-zinc-400 hover:text-zinc-200 disabled:opacity-20 disabled:pointer-events-none"
              >
                <ArrowLeft className="w-3 h-3" />
              </button>
              <button
                type="button"
                disabled={isFirstSibling}
                onClick={() => void handleIndentTag(node)}
                title="階層を1つ下げる（すぐ上のタグの子タグにする）"
                className="p-1 rounded hover:bg-[#28282e] text-zinc-400 hover:text-zinc-200 disabled:opacity-20 disabled:pointer-events-none"
              >
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {/* 親タグ直接変更ボタン（軽量ポップオーバー開閉） */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setReparentingTagId(isReparenting ? null : node.id);
                  setReparentSearchText('');
                }}
                title="親タグ（所属階層）を検索して変更"
                className={`p-1.5 rounded-lg border text-xs transition-colors flex items-center gap-1 ${
                  isReparenting
                    ? 'bg-blue-600 text-white border-blue-500'
                    : 'bg-[#141417] hover:bg-[#222228] border-[#2e2e34] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <FolderTree className="w-3 h-3" />
                <span className="hidden xl:inline text-[10px]">
                  {node.parent_id ? '親変更' : 'ルート'}
                </span>
              </button>

              {/* 親タグ検索付きポップオーバー（対象ノードのみレンダリング） */}
              {isReparenting && (
                <div
                  data-reparent-popover="true"
                  className="absolute right-0 top-8 z-40 w-72 p-2.5 rounded-xl bg-[#202024] border border-[#2e2e34] shadow-2xl space-y-2"
                >
                  <div className="flex items-center justify-between text-xs font-bold text-zinc-200 pb-1 border-b border-[#2e2e34]">
                    <span>親タグを選択</span>
                    <button
                      type="button"
                      onClick={() => setReparentingTagId(null)}
                      className="text-zinc-400 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="relative">
                    <Search className="w-3 h-3 text-zinc-400 absolute left-2 top-2" />
                    <input
                      type="text"
                      value={reparentSearchText}
                      onChange={(e) => setReparentSearchText(e.target.value)}
                      placeholder="親タグを検索…"
                      autoFocus
                      className="w-full pl-6 pr-2 py-1 rounded-lg bg-[#141417] border border-[#2e2e34] text-xs text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
                    />
                  </div>

                  <div className="max-h-48 overflow-y-auto overscroll-y-contain space-y-1 pr-1 text-xs">
                    <button
                      type="button"
                      onClick={async () => {
                        setReparentingTagId(null);
                        await handleUpdateTag(node.id, { parent_id: null });
                      }}
                      className={`w-full text-left px-2 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 ${
                        node.parent_id === null
                          ? 'bg-blue-600/30 text-blue-300 font-bold'
                          : 'hover:bg-white/10 text-zinc-300'
                      }`}
                    >
                      <CornerLeftUp className="w-3 h-3 text-blue-400" />
                      <span>ルート最上位（親なし）にする</span>
                    </button>

                    {reparentCandidates.map((cand) => (
                      <button
                        key={cand.id}
                        type="button"
                        onClick={async () => {
                          setReparentingTagId(null);
                          await handleUpdateTag(node.id, { parent_id: cand.id });
                          expandTag(cand.id);
                        }}
                        className={`w-full text-left px-2 py-1 rounded-lg transition-colors truncate ${
                          node.parent_id === cand.id
                            ? 'bg-blue-600/30 text-blue-300 font-bold'
                            : 'hover:bg-white/10 text-zinc-300'
                        }`}
                        title={tagPathMap.get(cand.id)}
                      >
                        📁 {tagPathMap.get(cand.id)}
                      </button>
                    ))}
                    {reparentCandidates.length === 0 && (
                      <div className="text-[11px] text-zinc-500 py-2 text-center">
                        該当する親タグがありません
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* 子タグ追加ボタン */}
            <button
              type="button"
              onClick={() => {
                setCreatingChildForId(
                  creatingChildForId === node.id ? null : node.id
                );
                setChildTagName('');
              }}
              title="このタグの下に子タグを追加"
              className="p-1.5 rounded-lg bg-[#141417] hover:bg-blue-600/20 border border-[#2e2e34] text-zinc-400 hover:text-blue-300"
            >
              <Plus className="w-3 h-3" />
            </button>

            {/* 名前変更ボタン */}
            <button
              type="button"
              onClick={() => {
                setEditingId(node.id);
                setEditingName(node.name);
              }}
              title="タグ名を変更"
              className="p-1.5 rounded-lg bg-[#141417] hover:bg-[#28282e] border border-[#2e2e34] text-zinc-400 hover:text-zinc-200"
            >
              <Edit3 className="w-3 h-3" />
            </button>

            {/* ピン留めトグル */}
            <button
              type="button"
              onClick={() =>
                void handleUpdateTag(node.id, { is_pinned: !node.is_pinned })
              }
              title={node.is_pinned ? 'ピン留め解除' : 'サイドバー上部にピン留め'}
              className={`p-1.5 rounded-lg border transition-colors ${
                node.is_pinned
                  ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                  : 'bg-[#141417] border-[#2e2e34] text-zinc-500 hover:text-amber-300'
              }`}
            >
              <Pin className="w-3 h-3" />
            </button>

            {/* 階層内位置固定（最上部 / 最下部トグル） */}
            <div className="flex items-center rounded-lg bg-[#141417] border border-[#2e2e34] p-0.5">
              <button
                type="button"
                onClick={() => {
                  const next = node.pin_position === 'top' ? 'none' : 'top';
                  void handleUpdateTag(node.id, { pin_position: next });
                }}
                title={node.pin_position === 'top' ? '最上部固定を解除' : 'このタグを階層の最上部に固定（自動ソートより優先）'}
                className={`p-1 rounded transition-colors ${
                  node.pin_position === 'top'
                    ? 'bg-amber-500/30 text-amber-300 font-bold'
                    : 'text-zinc-500 hover:text-amber-400'
                }`}
              >
                <Pin className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = node.pin_position === 'bottom' ? 'none' : 'bottom';
                  void handleUpdateTag(node.id, { pin_position: next });
                }}
                title={node.pin_position === 'bottom' ? '最下部固定を解除' : 'このタグを階層の最下部に固定（自動ソートより優先）'}
                className={`p-1 rounded transition-colors ${
                  node.pin_position === 'bottom'
                    ? 'bg-purple-500/30 text-purple-300 font-bold'
                    : 'text-zinc-500 hover:text-purple-400'
                }`}
              >
                <Anchor className="w-3 h-3" />
              </button>
            </div>

            {/* 分類見出しトグル */}
            <button
              type="button"
              onClick={() =>
                void handleUpdateTag(node.id, { is_category: !node.is_category })
              }
              title={node.is_category ? '見出し解除（通常タグに戻す）' : '目次・分類見出しに設定'}
              className={`p-1.5 rounded-lg border transition-colors ${
                node.is_category
                  ? 'bg-purple-500/20 border-purple-500/40 text-purple-300'
                  : 'bg-[#141417] border-[#2e2e34] text-zinc-500 hover:text-purple-300'
              }`}
            >
              <ChevronRight className="w-3 h-3" />
            </button>

            {/* 統合モーダル */}
            {onOpenMergeModal && (
              <button
                type="button"
                onClick={() => onOpenMergeModal([node.id])}
                title="他のタグと統合…"
                className="p-1.5 rounded-lg bg-[#141417] hover:bg-purple-600/25 border border-[#2e2e34] text-zinc-500 hover:text-purple-300"
              >
                <Merge className="w-3 h-3" />
              </button>
            )}

            {/* 削除 */}
            <button
              type="button"
              onClick={() => setConfirmDeleteInfo({ type: 'single', tag: node, count: 1 })}
              title="このタグを削除…"
              className="p-1.5 rounded-lg bg-[#141417] hover:bg-rose-500/25 border border-[#2e2e34] text-zinc-500 hover:text-rose-300"
            >
              <Trash2 className="w-3 h-3" />
            </button>
          </div>
        </div>

        {/* 子タグ作成インラインフォーム */}
        {creatingChildForId === node.id && (
          <form
            onSubmit={(e) => void handleCreateChildTag(e, node.id)}
            className="mt-1 mb-2 p-2.5 rounded-xl bg-[#18181c] border border-blue-500/40 flex items-center gap-2"
            style={{ marginLeft: `${indentPx + 20}px` }}
          >
            <span className="text-xs text-blue-300 font-semibold shrink-0">
              「#{node.name}」の子タグ追加:
            </span>
            <input
              type="text"
              value={childTagName}
              onChange={(e) => setChildTagName(e.target.value)}
              placeholder="新しい子タグ名…"
              autoFocus
              className="flex-1 px-3 py-1 rounded-lg bg-[#121214] border border-[#2e2e34] text-xs text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
            />
            <button
              type="submit"
              className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
            >
              追加
            </button>
            <button
              type="button"
              onClick={() => setCreatingChildForId(null)}
              className="px-2.5 py-1 rounded-lg bg-zinc-800 text-zinc-300 text-xs"
            >
              キャンセル
            </button>
          </form>
        )}

        {/* 子ノード再帰レンダリング（展開されている場合のみ） */}
        {hasChildren && isExpanded && (
          <div className="mt-1 space-y-1">
            {node.children.map((child) => renderManagerNode(child))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex-1 flex w-full min-w-0 h-full overflow-hidden bg-[#121214]">
      {/* メインタグ管理領域（左側：スクロール可能） */}
      <div
        ref={containerRef}
        onDragOver={(e) => {
          e.preventDefault();
          checkAutoScroll(e.clientY);
        }}
        onDragLeave={() => {
          stopAutoScroll();
        }}
        onDrop={() => {
          handleDropOrEnd();
        }}
        className="flex-1 min-w-0 h-full overflow-y-auto overscroll-y-contain overflow-x-hidden p-3 sm:p-6 space-y-4 bg-[#121214] custom-scrollbar"
      >
      {/* ページタイトル ＆ メディア一覧へ戻る */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-[#242429]">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30">
            <FolderTree className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              タグ管理リスト ＆ 階層エディタ
            </h2>
            <p className="text-xs text-zinc-400">
              タグ行をドラッグして他のタグへドロップ（同階層並び替えや子タグ化）、または矢印ボタンで直感的に整理できます
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onUndo && (
            <button
              type="button"
              onClick={() => void onUndo()}
              className="px-3 py-1.5 rounded-xl bg-[#202024] hover:bg-[#28282e] border border-[#2e2e34] text-xs font-semibold text-zinc-300 hover:text-white flex items-center gap-1.5 transition-colors"
              title="直前のタグ操作を元に戻す (Ctrl + Z)"
            >
              <RotateCcw className="w-3.5 h-3.5 text-blue-400" />
              <span>元に戻す</span>
              <kbd className="hidden sm:inline px-1 py-0.2 rounded bg-black/40 text-[10px] text-zinc-400 border border-zinc-700">
                Ctrl+Z
              </kbd>
            </button>
          )}
          {feedback && (
            <div
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                feedback.type === 'ok'
                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'
                  : 'bg-rose-500/20 text-rose-200 border-rose-500/40'
              }`}
            >
              {feedback.text}
            </div>
          )}
          <button
            type="button"
            onClick={onBackToGallery}
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow flex items-center gap-1.5"
          >
            <span>メディア一覧へ戻る</span>
          </button>
        </div>
      </div>

      {/* サマリーカード ＆ 新規タグ作成 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* サマリー */}
        <div className="lg:col-span-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
          <div className="p-3 rounded-xl bg-[#18181b] border border-[#2e2e34]">
            <div className="text-[11px] text-zinc-400">総タグ数</div>
            <div className="text-xl font-bold text-white font-mono mt-0.5">
              {tags.length}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[#18181b] border border-[#2e2e34]">
            <div className="text-[11px] text-zinc-400">ルート(親)タグ</div>
            <div className="text-xl font-bold text-blue-400 font-mono mt-0.5">
              {tags.filter((t) => t.parent_id === null).length}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[#18181b] border border-[#2e2e34]">
            <div className="text-[11px] text-zinc-400">ピン留めタグ</div>
            <div className="text-xl font-bold text-amber-400 font-mono mt-0.5">
              {tags.filter((t) => t.is_pinned === 1).length}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[#18181b] border border-[#2e2e34] flex flex-col justify-between">
            <div className="text-[11px] text-zinc-400">未使用タグ (0件)</div>
            <div className="flex items-center justify-between mt-0.5">
              <span className="text-xl font-bold text-zinc-300 font-mono">
                {unusedTags.length}
              </span>
              {unusedTags.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setConfirmDeleteInfo({
                      type: 'bulk',
                      tagIds: unusedTags.map((u) => u.id),
                      count: unusedTags.length,
                    })
                  }
                  className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 text-[10px] font-semibold cursor-pointer"
                >
                  一括整理
                </button>
              )}
            </div>
          </div>
        </div>

        {/* クイック作成カード（検索付き親選択で1300個のタグでも超高速） */}
        <form
          onSubmit={handleCreateTag}
          className="lg:col-span-7 p-3.5 rounded-xl bg-[#18181b] border border-[#2e2e34] flex flex-col justify-between gap-2.5"
        >
          <div className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-blue-400" />
            新規タグを作成（ルートまたは指定親タグの配下に追加）
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder="新しいタグ名を入力…"
              className="sm:col-span-5 px-3 py-1.5 rounded-lg bg-[#121214] border border-[#2e2e34] text-xs text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
            />
            <div className="sm:col-span-4 relative">
              <select
                value={newTagParentId ?? ''}
                onChange={(e) =>
                  setNewTagParentId(
                    e.target.value === '' ? null : Number(e.target.value)
                  )
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#121214] border border-[#2e2e34] text-xs text-zinc-200"
              >
                <option value="">親タグなし (ルート最上位)</option>
                {candidateParentsForNewTag.map((t) => (
                  <option key={t.id} value={t.id}>
                    親: {tagPathMap.get(t.id)}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="sm:col-span-3 py-1.5 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow"
            >
              ＋ タグ追加
            </button>
          </div>
          <div className="flex items-center justify-between flex-wrap gap-2 pt-0.5">
            <div className="flex items-center gap-2 pt-1">
              <span className="text-[11px] text-zinc-400 shrink-0">色:</span>
              <div className="flex flex-wrap items-center gap-1.5 max-w-md">
                {PRESET_TAG_COLORS.map((c) => {
                  const isSelected = newTagColor.toLowerCase() === c.hex.toLowerCase();
                  return (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() => setNewTagColor(c.hex)}
                      title={`${c.name} (${c.hex})`}
                      className={`w-4 h-4 rounded-full transition-transform cursor-pointer ${getColorVisibilityClass(
                        c.hex
                      )} ${
                        isSelected
                          ? 'ring-2 ring-blue-400 scale-125 z-10'
                          : 'hover:scale-110 opacity-90 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  );
                })}
                <label
                  title="自由なカラーを選択 (RGB/HEX)"
                  className={`relative w-4 h-4 rounded-full border border-dashed border-zinc-500 flex items-center justify-center cursor-pointer bg-[#242429] hover:border-zinc-300 transition-transform hover:scale-110 shrink-0 ${
                    !PRESET_TAG_COLORS.some(
                      (c) => c.hex.toLowerCase() === newTagColor.toLowerCase()
                    )
                      ? 'ring-2 ring-purple-400 border-purple-400'
                      : ''
                  }`}
                >
                  <Palette className="w-2.5 h-2.5 text-zinc-400" />
                  <input
                    type="color"
                    value={newTagColor}
                    onChange={(e) => setNewTagColor(e.target.value)}
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </label>
              </div>
            </div>
            <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={newTagPinned}
                onChange={(e) => setNewTagPinned(e.target.checked)}
                className="rounded border-zinc-600 accent-blue-500"
              />
              ピン留めタグに登録
            </label>
          </div>
        </form>
      </div>

      {/* 一括操作ツールバー */}
      {selectedTagIds.size > 0 && (
        <div className="p-3 rounded-xl bg-gradient-to-r from-blue-950/60 to-purple-950/60 border border-blue-500/40 flex flex-wrap items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-2 text-xs font-bold text-blue-200">
            <Sparkles className="w-4 h-4 text-blue-400" />
            <span>{selectedTagIds.size} 件のタグを選択中</span>
            <button
              type="button"
              onClick={() => setSelectedTagIds(new Set())}
              className="text-[11px] text-zinc-400 hover:text-white underline ml-1"
            >
              選択解除
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* 一括階層移動 */}
            <div className="flex items-center gap-1.5 bg-[#141417] px-2.5 py-1 rounded-lg border border-[#2e2e34]">
              <span className="text-[11px] text-zinc-300">一括移動:</span>
              <select
                value={bulkParentTarget}
                onChange={(e) => setBulkParentTarget(e.target.value)}
                className="px-2 py-1 rounded bg-[#202024] border border-[#2e2e34] text-xs text-white max-w-[180px]"
              >
                <option value="">移動先の親を選択…</option>
                <option value="root">⬆️ ルート（最上位）へ移動</option>
                {sortedTags
                  .filter((t) => !selectedTagIds.has(t.id))
                  .slice(0, 100)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      📂 {tagPathMap.get(t.id)} の下へ
                    </option>
                  ))}
              </select>
              <button
                type="button"
                disabled={!bulkParentTarget}
                onClick={() => void handleBulkMoveParent()}
                className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-bold"
              >
                実行
              </button>
            </div>

            {/* 一括統合 */}
            {onOpenMergeModal && (
              <button
                type="button"
                onClick={() => onOpenMergeModal(Array.from(selectedTagIds))}
                className="px-3 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex items-center gap-1"
              >
                <Merge className="w-3.5 h-3.5" />
                <span>選択タグを統合</span>
              </button>
            )}

            {/* 一括削除 */}
            <button
              type="button"
              onClick={() =>
                setConfirmDeleteInfo({
                  type: 'bulk',
                  tagIds: Array.from(selectedTagIds),
                  count: selectedTagIds.size,
                })
              }
              className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>一括削除</span>
            </button>
          </div>
        </div>
      )}

      {/* 検索・フィルターバー ＆ 全開閉ボタン */}
      <div className="p-3 rounded-xl bg-[#18181b] border border-[#2e2e34] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="タグ名や階層パスでインクリメンタル検索…"
              className="w-full pl-8 pr-8 py-1.5 rounded-lg bg-[#121214] border border-[#2e2e34] text-xs text-white placeholder-zinc-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => setSearchText('')}
                className="absolute right-2.5 top-2 text-zinc-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 bg-[#121214] p-0.5 rounded-lg border border-[#2e2e34] text-xs">
            {(
              [
                ['all', 'すべて'],
                ['root', 'ルートのみ'],
                ['pinned', 'ピン留め'],
                ['category', '分類フォルダ'],
                ['unused', `未使用 (${unusedTags.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterMode(key)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  filterMode === key
                    ? 'bg-blue-600 text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap text-xs">
          <label
            className="flex items-center gap-1.5 text-zinc-300 cursor-pointer"
            title="ONの場合、親タグを削除しても子タグは消さずに上の階層へ自動で引き上げます"
          >
            <input
              type="checkbox"
              checked={keepChildrenOnDelete}
              onChange={(e) => setKeepChildrenOnDelete(e.target.checked)}
              className="rounded border-zinc-600 accent-blue-500"
            />
            <span>親削除時に子を残す</span>
          </label>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                const parentIds = tags
                  .filter((t) => tags.some((c) => c.parent_id === t.id))
                  .map((t) => t.id);
                const allTargetIds = parentIds.length > 0 ? parentIds : tags.map((t) => t.id);
                if (propsExpandAll) {
                  propsExpandAll();
                } else {
                  expandAll();
                }
                internalExpanded.expandAll(allTargetIds);
              }}
              className="px-2.5 py-1 rounded-lg bg-[#202024] hover:bg-[#28282e] text-zinc-300 border border-[#2e2e34] cursor-pointer"
            >
              すべて展開
            </button>
            <button
              type="button"
              onClick={() => {
                if (propsCollapseAll) {
                  propsCollapseAll();
                } else {
                  collapseAll();
                }
                internalExpanded.collapseAll();
              }}
              className="px-2.5 py-1 rounded-lg bg-[#202024] hover:bg-[#28282e] text-zinc-300 border border-[#2e2e34] cursor-pointer"
            >
              すべて折りたたむ
            </button>

            <button
              type="button"
              onClick={() => setIsDuplicateMergeOpen(true)}
              title="散在している同名タグを自動検出し、一括でマスタータグへ合流マージします"
              className="px-3 py-1 rounded-lg bg-gradient-to-r from-purple-600/30 to-blue-600/30 hover:from-purple-600/50 hover:to-blue-600/50 text-purple-200 hover:text-white border border-purple-500/40 flex items-center gap-1.5 font-semibold text-xs shadow-xs cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ml-1"
            >
              <Merge className="w-3.5 h-3.5 text-purple-400" />
              <span>同名タグ一括整理 / マージ</span>
            </button>

            <button
              type="button"
              onClick={() => setIsGhostResolverOpen(true)}
              title="実体ファイルが存在しないゴーストレコードを検出し、実体ファイルへタグを引き継いで統合・削除します"
              className="px-3 py-1 rounded-lg bg-gradient-to-r from-amber-600/30 to-rose-600/30 hover:from-amber-600/50 hover:to-rose-600/50 text-amber-200 hover:text-white border border-amber-500/40 flex items-center gap-1.5 font-semibold text-xs shadow-xs cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ml-1"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              <span>ゴースト修復 / タグ統合</span>
            </button>
          </div>
        </div>
      </div>

      {/* ルート階層ドロップゾーン */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (!isOverRootZone) setIsOverRootZone(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          setIsOverRootZone(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setIsOverRootZone(false);
          const srcId = resolveDraggedTagId(e);
          handleDropOrEnd();
          setDraggingTagId(null);
          setDropTarget(null);
          if (srcId !== null) {
            const rootSiblings = getSiblings(null).filter((t) => t.id !== srcId);
            const dragged = tagMap.get(srcId);
            void applyReorderUpdates(
              [
                {
                  id: srcId,
                  parent_id: null,
                  sort_order: (rootSiblings.length + 1) * 10,
                },
              ],
              `「#${dragged?.name || ''}」をルート（最上位）階層へ移動しました`
            );
          }
        }}
        className={`px-4 py-2 rounded-xl border-2 border-dashed flex items-center justify-center gap-2 text-xs font-semibold transition-colors ${
          isOverRootZone
            ? 'border-blue-400 bg-blue-600/30 text-white shadow-lg'
            : draggingTagId !== null
            ? 'border-blue-500/50 bg-blue-950/20 text-blue-200'
            : 'border-[#2e2e34] bg-[#16161a] text-zinc-500'
        }`}
      >
        <CornerLeftUp className="w-4 h-4 text-blue-400 shrink-0" />
        <span>
          子タグをここにドラッグ＆ドロップすると「ルート階層（親なし・最上位）」へ引き上げます
        </span>
      </div>

      {/* メインタグ階層ツリー / 検索結果一覧 */}
      <div className="space-y-1">
        {tags.length === 0 ? (
          <div className="p-12 rounded-2xl bg-[#18181b] border border-[#2e2e34] text-center text-zinc-500 space-y-2">
            <TagIcon className="w-8 h-8 mx-auto text-zinc-600" />
            <div className="text-sm font-medium text-zinc-300">
              まだタグが登録されていません
            </div>
            <div className="text-xs">
              上の「新規タグを作成」フォームから作成してください。
            </div>
          </div>
        ) : isFilteredView ? (
          filteredFlatTags.length === 0 ? (
            <div className="p-8 rounded-xl bg-[#18181b] border border-[#2e2e34] text-center text-zinc-500 text-xs">
              該当するタグが見つかりませんでした
            </div>
          ) : (
            filteredFlatTags.map((item) => {
              const actualDepth = Math.max(
                0,
                (tagPathMap.get(item.id)?.split(' > ').length ?? 1) - 1
              );
              return renderManagerNode({
                ...item,
                children: [],
                depth: actualDepth,
              });
            })
          )
        ) : (
          tagTree.map((rootNode) => renderManagerNode(rootNode))
        )}
      </div>
      </div>

      {/* 右サイドスライド・タグメディアプレビューパネル */}
      {previewTag && (
        <aside className="fixed inset-y-0 right-0 z-40 w-80 sm:w-96 bg-[#18181b]/95 border-l border-[#2e2e34] shadow-2xl backdrop-blur-md flex flex-col animate-in slide-in-from-right duration-200">
          <div className="h-14 px-4 border-b border-[#2e2e34] flex items-center justify-between shrink-0 bg-[#141417]">
            <div className="flex items-center gap-2 min-w-0">
              {previewTag.thumbnail_url ? (
                <span
                  className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center p-[1.5px] shadow-xs"
                  style={{ backgroundColor: previewTag.color || '#3b82f6' }}
                >
                  <img
                    src={previewTag.thumbnail_url}
                    alt={previewTag.name}
                    className="w-full h-full rounded-full object-cover bg-zinc-900"
                    loading="lazy"
                  />
                </span>
              ) : (
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 shadow-xs ${getColorVisibilityClass(
                    previewTag.color || '#3b82f6'
                  )}`}
                  style={{ backgroundColor: previewTag.color || '#3b82f6' }}
                />
              )}
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">
                  #{previewTag.name}
                </div>
                <div className="text-[10px] text-zinc-400 font-mono">
                  {isLoadingPreview
                    ? '読込中…'
                    : `${previewTag.recursive_count ?? previewFiles.length} 件のメディア`}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenTagCropModal && (previewTag.thumbnail_url || previewTag.thumbnail_file_id) && (
                <button
                  type="button"
                  onClick={() => {
                    const cropUrl = previewTag.thumbnail_url || (previewTag.thumbnail_file_id ? `/api/media/${previewTag.thumbnail_file_id}/preview` : '');
                    if (cropUrl) {
                      onOpenTagCropModal(previewTag, cropUrl, previewTag.thumbnail_file_id ?? undefined);
                    }
                  }}
                  className="px-2 py-1 rounded-lg bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 border border-purple-500/30 text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer"
                  title="顔・範囲をトリミング調整"
                >
                  <Crop className="w-3 h-3 text-purple-400" />
                  <span>トリミング</span>
                </button>
              )}
              {previewTag.thumbnail_file_id && (
                <button
                  type="button"
                  onClick={async () => {
                    await handleUpdateTag(previewTag.id, { thumbnail_file_id: null });
                    setPreviewTag((prev) => (prev ? { ...prev, thumbnail_file_id: null, thumbnail_url: null } : null));
                  }}
                  className="px-2 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-rose-300 text-[11px] font-medium transition-colors cursor-pointer"
                  title="サムネイルアイコンを解除してカラードットに戻す"
                >
                  アイコン解除
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenTagInGallery(previewTag.id)}
                className="px-2.5 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 text-blue-300 border border-blue-500/30 text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                title="ギャラリー画面で開く"
              >
                <span>ギャラリー</span>
                <ExternalLink className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setPreviewTag(null)}
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
                title="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto overscroll-y-contain p-3 custom-scrollbar">
            {isLoadingPreview ? (
              <div className="h-40 flex flex-col items-center justify-center text-zinc-500 gap-2">
                <RefreshCw className="w-5 h-5 animate-spin text-blue-400" />
                <span className="text-xs">サムネイル取得中…</span>
              </div>
            ) : previewFiles.length === 0 ? (
              <div className="h-40 flex flex-col items-center justify-center text-zinc-500 gap-1.5 text-xs text-center">
                <ImageIcon className="w-6 h-6 text-zinc-600" />
                <span>メディアが見つかりませんでした</span>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                {previewFiles.map((f) => {
                  const version = f.thumb_version || 0;
                  const rot = f.rotation || 0;
                  const isVideo =
                    f.media_type === 'video' ||
                    /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(f.filename || '');
                  const isHovered = isVideo && hoveredPreviewVideoId === f.id;
                  const thumbUrl = f.thumbnail_path
                    ? `/thumbnails/${f.thumbnail_path}?v=${version}&r=${rot}`
                    : f.content_hash
                    ? `/thumbnails/${f.content_hash}.webp?v=${version}&r=${rot}`
                    : `/api/media/${f.id}/thumbnail?v=${version}&r=${rot}`;
                  const animUrl = `/api/media/${f.id}/animated-preview`;

                  return (
                    <div
                      key={f.id}
                      onClick={() => setPreviewZoomMedia(f)}
                      onMouseEnter={() => {
                        if (!isVideo) return;
                        if (previewHoverTimeoutRef.current) {
                          clearTimeout(previewHoverTimeoutRef.current);
                        }
                        previewHoverTimeoutRef.current = setTimeout(() => {
                          setHoveredPreviewVideoId(f.id);
                        }, 150);
                      }}
                      onMouseLeave={() => {
                        if (previewHoverTimeoutRef.current) {
                          clearTimeout(previewHoverTimeoutRef.current);
                          previewHoverTimeoutRef.current = null;
                        }
                        setHoveredPreviewVideoId((prev) => (prev === f.id ? null : prev));
                      }}
                      className="aspect-square rounded-md overflow-hidden bg-[#121214] border border-[#28282e] relative group cursor-pointer hover:border-blue-500 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] hover:scale-[1.03]"
                    >
                      <img
                        src={isHovered ? animUrl : thumbUrl}
                        alt={f.original_name || f.filename}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        onError={(e) => {
                          const target = e.currentTarget;
                          if (!target.dataset.triedFallback) {
                            target.dataset.triedFallback = '1';
                            target.src = thumbUrl;
                          }
                        }}
                      />
                      {isVideo && (
                        <div className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/75 text-[9px] text-zinc-200 flex items-center gap-0.5 font-mono">
                          <span>🎬</span>
                          {f.duration ? `${Math.round(f.duration)}s` : ''}
                          {isHovered && (
                            <span className="text-amber-400 font-bold ml-0.5">PREVIEW</span>
                          )}
                        </div>
                      )}

                      {/* この画像をタグのアイコンに設定するワンクリックボタン */}
                      {onOpenTagCropModal && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenTagCropModal(previewTag, thumbUrl, f.id);
                          }}
                          title="顔などの範囲を四角くトリミングしてアイコンに設定"
                          className="absolute top-1 right-8 p-1 rounded-md bg-black/70 hover:bg-purple-600 text-zinc-300 hover:text-white opacity-0 group-hover:opacity-100 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-md cursor-pointer"
                        >
                          <Crop className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const isCurrent = previewTag.thumbnail_file_id === f.id;
                          const newFileId = isCurrent ? null : f.id;
                          await handleUpdateTag(previewTag.id, { thumbnail_file_id: newFileId });
                          setPreviewTag((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  thumbnail_file_id: newFileId,
                                  thumbnail_url: newFileId ? thumbUrl : null,
                                }
                              : null
                          );
                        }}
                        title={
                          previewTag.thumbnail_file_id === f.id
                            ? '現在アイコンに設定中（クリックで解除）'
                            : 'この画像をタグアイコンに設定'
                        }
                        className={`absolute top-1 right-1 p-1 rounded-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                          previewTag.thumbnail_file_id === f.id
                            ? 'bg-blue-600 text-white shadow-md'
                            : 'bg-black/70 hover:bg-blue-600 text-zinc-300 hover:text-white opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        <TagIcon className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      )}

      {/* 画像クリック時の拡大小窓モーダル */}
      {previewZoomMedia && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewZoomMedia(null)}
        >
          <div
            className="max-w-3xl max-h-[85vh] bg-[#18181b] border border-zinc-800 rounded-xl overflow-hidden flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-2.5 border-b border-zinc-800 flex items-center justify-between text-xs text-zinc-300">
              <span className="truncate max-w-md font-semibold">
                {previewZoomMedia.original_name || previewZoomMedia.filename}
              </span>
              <button
                type="button"
                onClick={() => setPreviewZoomMedia(null)}
                className="p-1 hover:bg-zinc-800 rounded text-zinc-400 hover:text-white cursor-pointer"
                title="閉じる"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-2 flex items-center justify-center bg-black overflow-hidden flex-1">
              {previewZoomMedia.media_type === 'video' ? (
                <video
                  src={`/stream/${previewZoomMedia.id}`}
                  controls
                  autoPlay
                  className="max-h-[70vh] max-w-full object-contain"
                />
              ) : (
                <img
                  src={`/stream/${previewZoomMedia.id}`}
                  alt="zoom"
                  className="max-h-[70vh] max-w-full object-contain"
                  onError={(e) => {
                    const target = e.currentTarget;
                    if (!target.dataset.triedStreamFallback) {
                      target.dataset.triedStreamFallback = '1';
                      target.src = `/api/media/${previewZoomMedia.id}/preview`;
                    }
                  }}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* 同名タグ一括集約・マージ専用モーダル */}
      {isDuplicateMergeOpen && (
        <Suspense fallback={null}>
          <TagDuplicateMergeModal
            isOpen={isDuplicateMergeOpen}
            tags={tags}
            onClose={() => setIsDuplicateMergeOpen(false)}
            onRefreshAll={onRefreshAll}
            onSuccessToast={(msg) => showFeedback('ok', msg)}
          />
        </Suspense>
      )}

      {/* 実体不在ゴースト修復・タグ統合モーダル */}
      {isGhostResolverOpen && (
        <Suspense fallback={null}>
          <GhostRecordResolverModal
            isOpen={isGhostResolverOpen}
            onClose={() => setIsGhostResolverOpen(false)}
            onResolved={onRefreshAll}
          />
        </Suspense>
      )}

      {/* タグ削除確認モーダル（誤削除防止ガード） */}
      {confirmDeleteInfo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-sm bg-[#16161a] border border-zinc-800 rounded-2xl shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/15 text-rose-400 shrink-0 border border-rose-500/30">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-zinc-100">
                  {confirmDeleteInfo.type === 'single'
                    ? 'タグを削除しますか？'
                    : `${confirmDeleteInfo.count}件のタグを一括削除しますか？`}
                </h3>
                {confirmDeleteInfo.type === 'single' && confirmDeleteInfo.tag && (
                  <div className="flex items-center gap-1.5 mt-1 truncate">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: confirmDeleteInfo.tag.color }}
                    />
                    <span className="text-xs font-semibold text-zinc-200 truncate">
                      #{confirmDeleteInfo.tag.name}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="p-3 bg-zinc-950/60 rounded-xl border border-zinc-800/80 space-y-1.5 text-xs text-zinc-400 leading-relaxed">
              <p>
                {confirmDeleteInfo.type === 'single'
                  ? 'このタグの割り当て情報がメディアから解除されます。'
                  : '選択されたタグの割り当て情報がメディアから解除されます。'}
              </p>
              <p className="text-[11px] text-amber-400/90 flex items-center gap-1">
                <span>※ メディア画像ファイル自体は削除されません。</span>
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-zinc-800/80">
              <button
                type="button"
                onClick={() => setConfirmDeleteInfo(null)}
                className="px-4 py-2 text-xs font-medium text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={async () => {
                  const info = confirmDeleteInfo;
                  setConfirmDeleteInfo(null);
                  if (info.type === 'single' && info.tag) {
                    await handleDeleteSingle(info.tag);
                  } else if (info.type === 'bulk') {
                    await handleBulkDelete(info.tagIds);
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
    </div>
  );
};
