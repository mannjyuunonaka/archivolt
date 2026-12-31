import React, { useState, useMemo, useCallback, useEffect, useRef, Suspense } from 'react';
import { Tag as TagIcon } from 'lucide-react';
import type { TagItem, TagUpdatePayload } from '../types.ts';
import { buildTagTree } from '../utils/tagTree.ts';
import { buildClientTagTaxonomy } from '../utils/tagTaxonomy.ts';
import { useTagTreeExpandedState } from '../hooks/useTagTreeExpandedState.ts';
import {
  useTagManagerDragScroll,
  type DropPosition,
} from '../hooks/useTagManagerDragScroll.ts';
import { lazyWithRetry } from '../utils/lazyWithRetry.ts';
import {
  TagPreviewDrawer,
  type TagManagerUpdatePayload,
} from './tag-manager/TagPreviewDrawer.tsx';
import {
  TagManagerDeleteModal,
  type ConfirmDeleteInfo,
} from './tag-manager/TagManagerDeleteModal.tsx';
import {
  TagManagerHeaderAndControls,
  type TagFilterMode,
} from './tag-manager/TagManagerHeaderAndControls.tsx';
import { TagManagerNodeRow } from './tag-manager/TagManagerNodeRow.tsx';
import { getIntlLocale, useI18n, type AppLocale } from '../i18n/index.ts';

export type { DropPosition };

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
  onMoveTagOptimistic?: (
    tagId: number,
    newParentId: number | null,
    newSortOrder?: number
  ) => Promise<void>;
  onReorderTagsOptimistic?: (
    updates: Array<{ id: number; parent_id?: number | null; sort_order: number }>,
    msg?: string
  ) => Promise<void>;
  onRenameTagOptimistic?: (tagId: number, newName: string) => Promise<void>;
  onDeleteTagOptimistic?: (tag: TagItem, keepChildren?: boolean) => Promise<void>;
  onBatchColorTagsOptimistic?: (
    tagIds: number[],
    color: string,
    includeDescendants?: boolean
  ) => Promise<void>;
  onUndo?: () => Promise<void>;
  onUpdateTag?: (id: number, payload: TagUpdatePayload) => Promise<void>;
}

export type SortPreset = 'alphabetical' | 'count-desc' | 'count-asc' | 'pinned-first';

export const sortChildTags = (
  children: TagItem[],
  preset: SortPreset,
  locale?: AppLocale
): TagItem[] => {
  const intlLocale = getIntlLocale(locale);
  const sorted = [...children];
  switch (preset) {
    case 'alphabetical':
      sorted.sort((a, b) => (a.name || '').localeCompare(b.name || '', intlLocale, { numeric: true }));
      break;
    case 'count-desc':
      sorted.sort((a, b) => {
        const countA = a.recursive_count ?? a.count ?? a.media_count ?? 0;
        const countB = b.recursive_count ?? b.count ?? b.media_count ?? 0;
        return countB - countA || (a.name || '').localeCompare(b.name || '', intlLocale, { numeric: true });
      });
      break;
    case 'count-asc':
      sorted.sort((a, b) => {
        const countA = a.recursive_count ?? a.count ?? a.media_count ?? 0;
        const countB = b.recursive_count ?? b.count ?? b.media_count ?? 0;
        return countA - countB || (a.name || '').localeCompare(b.name || '', intlLocale, { numeric: true });
      });
      break;
    case 'pinned-first':
      sorted.sort((a, b) => {
        const pinA = a.is_pinned ? 1 : 0;
        const pinB = b.is_pinned ? 1 : 0;
        if (pinA !== pinB) return pinB - pinA;
        return (a.name || '').localeCompare(b.name || '', intlLocale, { numeric: true });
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
  onBatchColorTagsOptimistic,
  onUndo,
  onUpdateTag,
}) => {
  const { t, locale, intlLocale } = useI18n();
  const [searchText, setSearchText] = useState('');
  const [filterMode, setFilterMode] = useState<TagFilterMode>('all');
  const [previewTag, setPreviewTag] = useState<TagItem | null>(null);

  // 展開状態の共通永続化（localStorage: allusion_vault_expanded_tags）
  const internalExpanded = useTagTreeExpandedState();
  const expandedIds = propsExpandedIds ?? internalExpanded.expandedIds;
  const toggleExpand = propsToggleExpand ?? internalExpanded.toggleExpand;
  const collapseAll = propsCollapseAll ?? internalExpanded.collapseAll;
  const expandAll = propsExpandAll ?? (() => internalExpanded.expandAll(tags.map((t) => t.id)));
  const expandTag = internalExpanded.expandTag;

  // 一括操作用
  const [selectedTagIds, setSelectedTagIds] = useState<Set<number>>(new Set());
  const lastSelectedTagIdRef = useRef<number | null>(null);
  const [keepChildrenOnDelete, setKeepChildrenOnDelete] = useState<boolean>(true);
  const [confirmDeleteInfo, setConfirmDeleteInfo] = useState<ConfirmDeleteInfo | null>(null);

  // モーダル状態
  const [isDuplicateMergeOpen, setIsDuplicateMergeOpen] = useState(false);
  const [isGhostResolverOpen, setIsGhostResolverOpen] = useState(false);

  // インライン編集・子タグ作成・親タグ変更・並び替えメニュー状態
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const [colorPickerId, setColorPickerId] = useState<number | null>(null);
  const [creatingChildForId, setCreatingChildForId] = useState<number | null>(null);
  const [childTagName, setChildTagName] = useState('');
  const [reparentingTagId, setReparentingTagId] = useState<number | null>(null);
  const [reparentSearchText, setReparentSearchText] = useState('');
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

  const {
    draggingTagIdRef,
    draggingTagId,
    setDraggingTagId,
    dropTarget,
    setDropTarget,
    isOverRootZone,
    setIsOverRootZone,
    containerRef,
    dragScrollRef,
    checkAutoScroll,
    stopAutoScroll,
    handleDropOrEnd,
    computeDropPosFromEvent,
    resolveDraggedTagId,
  } = useTagManagerDragScroll();

  // Status feedback
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const showFeedback = useCallback((type: 'ok' | 'err', text: string) => {
    setFeedback({ type, text });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 4000);
  }, []);

  // Sort tags by sort_order then name
  const sortedTags = useMemo(() => {
    return [...tags].sort((a, b) => {
      if ((a.sort_order ?? 0) !== (b.sort_order ?? 0)) {
        return (a.sort_order ?? 0) - (b.sort_order ?? 0);
      }
      return (a.name || '').localeCompare(b.name || '', intlLocale);
    });
  }, [tags, intlLocale]);

  const tagMap = useMemo(() => new Map(sortedTags.map((t) => [t.id, t])), [sortedTags]);
  const tagTree = useMemo(() => buildTagTree(sortedTags, { locale }), [sortedTags, locale]);
  const clientTaxonomy = useMemo(() => buildClientTagTaxonomy(sortedTags), [sortedTags]);

  // Compute full breadcrumb path (e.g. "親タグ > 子タグ > 孫タグ")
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
  const applyReorderUpdates = useCallback(
    async (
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
        showFeedback('err', data.error || t('tagMgr.reorderFailed'));
        return;
      }
      showFeedback('ok', msg);
      await onRefreshAll();
    },
    [onReorderTagsOptimistic, onRefreshAll, showFeedback, t]
  );

  // 子タグ自動整列アシスト（五十音順・件数順・ピン優先）
  const handleApplySort = useCallback(
    async (parentId: number, preset: SortPreset) => {
      setOpenSortMenuTagId(null);

      const directChildren = getSiblings(parentId);
      if (directChildren.length <= 1) return;

      const parentTag = tagMap.get(parentId);
      const parentName = parentTag ? parentTag.name : '';
      const sorted = sortChildTags(directChildren, preset, locale);
      const updates = sorted.map((child, index) => ({
        id: child.id,
        parent_id: parentId,
        sort_order: (index + 1) * 10,
      }));

      const presetLabels: Record<SortPreset, string> = {
        alphabetical: t('tagMgr.sortPresetAlpha'),
        'count-desc': t('tagMgr.sortPresetCountDesc'),
        'count-asc': t('tagMgr.sortPresetCountAsc'),
        'pinned-first': t('tagMgr.sortPresetPinned'),
      };
      await applyReorderUpdates(
        updates,
        t('tagMgr.sortedChildrenFeedback', { name: parentName, preset: presetLabels[preset] })
      );
    },
    [applyReorderUpdates, getSiblings, tagMap, locale, t]
  );

  // Move Up / Down
  const handleMoveUpDown = useCallback(
    async (tag: TagItem, direction: 'up' | 'down') => {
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
        t('tagMgr.movedUpDown', {
          name: tag.name,
          dir: direction === 'up' ? t('tagMgr.dirUp') : t('tagMgr.dirDown'),
        })
      );
    },
    [applyReorderUpdates, getSiblings, t]
  );

  // Outdent (Promote 1 level up)
  const handleOutdentTag = useCallback(
    async (tag: TagItem) => {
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
        t('tagMgr.outdented', {
          name: tag.name,
          parent: nextParentId ? `#${tagMap.get(nextParentId)?.name}` : t('tagMgr.rootHierarchy'),
        })
      );
    },
    [applyReorderUpdates, getSiblings, tagMap, t]
  );

  // Indent (Make tag child of previous sibling)
  const handleIndentTag = useCallback(
    async (tag: TagItem) => {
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
        t('tagMgr.indented', { name: tag.name, parent: prevSibling.name })
      );
    },
    [applyReorderUpdates, expandTag, getSiblings, t]
  );

  // Drag & Drop
  const handleDropOnTag = useCallback(
    async (draggedId: number, targetId: number, position: DropPosition) => {
      if (!draggedId || !targetId || draggedId === targetId) return;
      const draggedTag = tagMap.get(draggedId);
      const targetTag = tagMap.get(targetId);
      if (!draggedTag || !targetTag) return;

      if (position === 'inside') {
        if (isDescendant(draggedId, targetId)) {
          showFeedback('err', t('tagMgr.cannotMoveIntoDescendant'));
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
          t('tagMgr.droppedInside', { dragged: draggedTag.name, target: targetTag.name })
        );
        return;
      }

      const nextParentId = targetTag.parent_id;
      if (isDescendant(draggedId, nextParentId)) {
        showFeedback('err', t('tagMgr.cannotMoveUnderDescendant'));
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
        t('tagMgr.droppedBeforeAfter', {
          dragged: draggedTag.name,
          target: targetTag.name,
          dir: position === 'before' ? t('tagMgr.posAbove') : t('tagMgr.posBelow'),
        })
      );
    },
    [applyReorderUpdates, expandTag, getSiblings, isDescendant, showFeedback, tagMap, t]
  );

  // Create tag from header form
  const handleCreateTagFromForm = useCallback(
    async (payload: { name: string; parentId: number | null; color: string; isPinned: boolean }) => {
      await fetch('/api/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: payload.name,
          parent_id: payload.parentId,
          color: payload.color,
          is_pinned: payload.isPinned,
        }),
      });
      if (payload.parentId !== null) {
        expandTag(payload.parentId);
      }
      showFeedback('ok', t('tagMgr.createdTag', { name: payload.name }));
      await onRefreshAll();
    },
    [expandTag, onRefreshAll, showFeedback, t]
  );

  // Create child tag inline
  const handleCreateChildTag = useCallback(
    async (e: React.FormEvent, parentId: number) => {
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
      showFeedback('ok', t('tagMgr.createdChildTag', { name: childTagName.trim() }));
      await onRefreshAll();
    },
    [childTagName, expandTag, onRefreshAll, showFeedback, tagMap, t]
  );

  // Update tag (Optimistic UI when available)
  const handleUpdateTag = useCallback(
    async (id: number, payload: TagManagerUpdatePayload) => {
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
        showFeedback('err', err.error || t('tagMgr.updateFailed'));
        return;
      }
      await onRefreshAll();
    },
    [onMoveTagOptimistic, onRefreshAll, onRenameTagOptimistic, onUpdateTag, showFeedback, t]
  );

  // Delete single (Optimistic UI when available)
  const handleDeleteSingle = useCallback(
    async (tag: TagItem) => {
      if (onDeleteTagOptimistic) {
        await onDeleteTagOptimistic(tag, keepChildrenOnDelete);
        setSelectedTagIds((prev) => {
          const next = new Set(prev);
          next.delete(tag.id);
          return next;
        });
        showFeedback('ok', t('tagMgr.deletedTag', { name: tag.name }));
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
      showFeedback('ok', t('tagMgr.deletedTag', { name: tag.name }));
      await onRefreshAll();
    },
    [keepChildrenOnDelete, onDeleteTagOptimistic, onRefreshAll, showFeedback, t]
  );

  // Bulk delete
  const handleBulkDelete = useCallback(
    async (idsToDelete?: number[]) => {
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
      showFeedback('ok', t('tagMgr.bulkDeleted', { count: tagIds.length }));
      await onRefreshAll();
    },
    [keepChildrenOnDelete, onRefreshAll, selectedTagIds, showFeedback, t]
  );

  // Bulk move parent
  const handleBulkMoveParent = useCallback(
    async (targetParent: string): Promise<boolean> => {
      const tagIds = Array.from(selectedTagIds);
      if (tagIds.length === 0 || targetParent === '') return false;
      const nextParentId = targetParent === 'root' ? null : Number(targetParent);

      const updates = tagIds
        .filter((id) => !isDescendant(id, nextParentId))
        .map((id, idx) => ({
          id,
          parent_id: nextParentId,
          sort_order: (idx + 1) * 10,
        }));

      if (updates.length === 0) {
        showFeedback('err', t('tagMgr.noMovableTags'));
        return false;
      }

      await applyReorderUpdates(updates, t('tagMgr.bulkMoved', { count: updates.length }));
      setSelectedTagIds(new Set());
      return true;
    },
    [applyReorderUpdates, isDescendant, selectedTagIds, showFeedback, t]
  );

  // Bulk change color
  const handleBulkChangeColor = useCallback(
    async (color: string, includeDescendants: boolean): Promise<boolean> => {
      const tagIds = Array.from(selectedTagIds);
      if (tagIds.length === 0) return false;

      if (onBatchColorTagsOptimistic) {
        await onBatchColorTagsOptimistic(tagIds, color, includeDescendants);
        showFeedback(
          'ok',
          t('tagMgr.bulkColorChangedUndo', {
            count: tagIds.length,
            extra: includeDescendants ? t('tagMgr.withDescendants') : '',
          })
        );
        return true;
      }

      const res = await fetch('/api/tags/batch-color', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tagIds, color, includeDescendants }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        showFeedback('err', data.error || t('tagMgr.bulkColorFailed'));
        return false;
      }
      showFeedback('ok', t('tagMgr.bulkColorChanged', { count: data.updatedCount ?? tagIds.length }));
      await onRefreshAll();
      return true;
    },
    [onBatchColorTagsOptimistic, onRefreshAll, selectedTagIds, showFeedback, t]
  );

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

  const visibleTagIds = useMemo<number[]>(() => {
    if (isFilteredView) {
      return filteredFlatTags.map((t) => t.id);
    }
    const ordered: number[] = [];
    const walk = (nodes: typeof tagTree) => {
      for (const n of nodes) {
        ordered.push(n.id);
        if (n.children.length > 0 && expandedIds.has(n.id)) {
          walk(n.children);
        }
      }
    };
    walk(tagTree);
    return ordered;
  }, [isFilteredView, filteredFlatTags, tagTree, expandedIds]);

  const toggleSelectTag = useCallback(
    (id: number, shiftKey = false) => {
      setSelectedTagIds((prev) => {
        const next = new Set(prev);
        if (shiftKey && lastSelectedTagIdRef.current !== null) {
          const anchorIdx = visibleTagIds.indexOf(lastSelectedTagIdRef.current);
          const targetIdx = visibleTagIds.indexOf(id);
          if (anchorIdx !== -1 && targetIdx !== -1) {
            const start = Math.min(anchorIdx, targetIdx);
            const end = Math.max(anchorIdx, targetIdx);
            for (let i = start; i <= end; i++) {
              next.add(visibleTagIds[i]);
            }
            lastSelectedTagIdRef.current = id;
            return next;
          }
        }
        if (next.has(id)) next.delete(id);
        else next.add(id);
        lastSelectedTagIdRef.current = id;
        return next;
      });
    },
    [visibleTagIds]
  );

  const handleSelectAllVisible = useCallback(() => {
    setSelectedTagIds(new Set(visibleTagIds));
  }, [visibleTagIds]);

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

  const handleClearSelection = useCallback(() => {
    setSelectedTagIds(new Set());
  }, []);

  const handleExpandAllTags = useCallback(() => {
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
  }, [expandAll, internalExpanded, propsExpandAll, tags]);

  const handleCollapseAllTags = useCallback(() => {
    if (propsCollapseAll) {
      propsCollapseAll();
    } else {
      collapseAll();
    }
    internalExpanded.collapseAll();
  }, [collapseAll, internalExpanded, propsCollapseAll]);

  const handleOpenDuplicateMerge = useCallback(() => setIsDuplicateMergeOpen(true), []);
  const handleOpenGhostResolver = useCallback(() => setIsGhostResolverOpen(true), []);

  const handleDropOnRootZone = useCallback(
    (e: React.DragEvent) => {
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
          t('tagMgr.movedToRoot', { name: dragged?.name || '' })
        );
      }
    },
    [
      applyReorderUpdates,
      getSiblings,
      handleDropOrEnd,
      resolveDraggedTagId,
      setDraggingTagId,
      setDropTarget,
      setIsOverRootZone,
      tagMap,
      t,
    ]
  );

  const handleStartEditName = useCallback((tag: TagItem) => {
    setEditingId(tag.id);
    setEditingName(tag.name);
  }, []);

  const handleCancelEditName = useCallback(() => {
    setEditingId(null);
  }, []);

  const handleRequestDeleteTag = useCallback((tag: TagItem) => {
    setConfirmDeleteInfo({ type: 'single', tag, count: 1 });
  }, []);

  const handleClosePreview = useCallback(() => {
    setPreviewTag(null);
  }, []);

  const handleCloseDeleteModal = useCallback(() => {
    setConfirmDeleteInfo(null);
  }, []);

  const sharedRowProps = {
    getSiblings,
    expandedIds,
    selectedTagIds,
    draggingTagId,
    draggingTagIdRef,
    dragScrollRef,
    dropTarget,
    editingId,
    editingName,
    colorPickerId,
    creatingChildForId,
    childTagName,
    reparentingTagId,
    reparentSearchText,
    reparentCandidates,
    openSortMenuTagId,
    previewTagId: previewTag?.id ?? null,
    tagPathMap,
    clientTaxonomy,
    onToggleSelectTag: toggleSelectTag,
    onToggleExpand: toggleExpand,
    onExpandTag: expandTag,
    onSetColorPickerId: setColorPickerId,
    onStartEditName: handleStartEditName,
    onChangeEditingName: setEditingName,
    onCancelEditName: handleCancelEditName,
    onUpdateTag: handleUpdateTag,
    onSelectPreviewTag: setPreviewTag,
    onOpenTagInGallery,
    onSetOpenSortMenuTagId: setOpenSortMenuTagId,
    onApplySort: handleApplySort,
    onMoveUpDown: handleMoveUpDown,
    onOutdentTag: handleOutdentTag,
    onIndentTag: handleIndentTag,
    onSetReparentingTagId: setReparentingTagId,
    onChangeReparentSearchText: setReparentSearchText,
    onSetCreatingChildForId: setCreatingChildForId,
    onChangeChildTagName: setChildTagName,
    onCreateChildTag: handleCreateChildTag,
    onOpenMergeModal,
    onRequestDeleteTag: handleRequestDeleteTag,
    onSetDraggingTagId: setDraggingTagId,
    onSetDropTarget: setDropTarget,
    onSetIsOverRootZone: setIsOverRootZone,
    onCheckAutoScroll: checkAutoScroll,
    onHandleDropOrEnd: handleDropOrEnd,
    onComputeDropPos: computeDropPosFromEvent,
    onResolveDraggedTagId: resolveDraggedTagId,
    onDropOnTag: handleDropOnTag,
  };

  return (
    <div className="flex-1 flex w-full min-w-0 h-full overflow-hidden bg-bg-canvas">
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
        className="flex-1 min-w-0 h-full overflow-y-auto overscroll-y-contain overflow-x-hidden p-3 sm:p-6 space-y-4 bg-bg-canvas custom-scrollbar"
      >
        <TagManagerHeaderAndControls
          tags={tags}
          sortedTags={sortedTags}
          unusedTags={unusedTags}
          tagPathMap={tagPathMap}
          selectedTagIds={selectedTagIds}
          searchText={searchText}
          filterMode={filterMode}
          keepChildrenOnDelete={keepChildrenOnDelete}
          feedback={feedback}
          draggingTagId={draggingTagId}
          isOverRootZone={isOverRootZone}
          onUndo={onUndo}
          onBackToGallery={onBackToGallery}
          onSearchTextChange={setSearchText}
          onFilterModeChange={setFilterMode}
          onKeepChildrenOnDeleteChange={setKeepChildrenOnDelete}
          onClearSelection={handleClearSelection}
          onSelectAllVisible={handleSelectAllVisible}
          onBulkMoveParent={handleBulkMoveParent}
          onBulkChangeColor={handleBulkChangeColor}
          onOpenMergeModal={onOpenMergeModal}
          onRequestConfirmDelete={setConfirmDeleteInfo}
          onExpandAll={handleExpandAllTags}
          onCollapseAll={handleCollapseAllTags}
          onOpenDuplicateMerge={handleOpenDuplicateMerge}
          onOpenGhostResolver={handleOpenGhostResolver}
          onCreateTag={handleCreateTagFromForm}
          onSetIsOverRootZone={setIsOverRootZone}
          onDropOnRootZone={handleDropOnRootZone}
        />

        {/* メインタグ階層ツリー / 検索結果一覧 */}
        <div className="space-y-1">
          {tags.length === 0 ? (
            <div className="p-12 rounded-2xl bg-bg-surface border border-border-default text-center text-text-muted space-y-2">
              <TagIcon className="w-8 h-8 mx-auto text-text-muted" />
              <div className="text-sm font-medium text-text-secondary">
                {t('tagMgr.noTagsYet')}
              </div>
              <div className="text-xs">
                {t('tagMgr.createFromFormHint')}
              </div>
            </div>
          ) : isFilteredView ? (
            filteredFlatTags.length === 0 ? (
              <div className="p-8 rounded-xl bg-bg-surface border border-border-default text-center text-text-muted text-xs">
                {t('tagMgr.noMatchingTags')}
              </div>
            ) : (
              filteredFlatTags.map((item) => {
                const actualDepth = Math.max(
                  0,
                  (tagPathMap.get(item.id)?.split(' > ').length ?? 1) - 1
                );
                return (
                  <TagManagerNodeRow
                    key={item.id}
                    {...sharedRowProps}
                    node={{
                      ...item,
                      children: [],
                      depth: actualDepth,
                    }}
                  />
                );
              })
            )
          ) : (
            tagTree.map((rootNode) => (
              <TagManagerNodeRow key={rootNode.id} {...sharedRowProps} node={rootNode} />
            ))
          )}
        </div>
      </div>

      {/* 右サイドスライド・タグメディアプレビューパネル & 拡大モーダル */}
      <TagPreviewDrawer
        previewTag={previewTag}
        onClose={handleClosePreview}
        onUpdatePreviewTag={setPreviewTag}
        onOpenTagInGallery={onOpenTagInGallery}
        onOpenTagCropModal={onOpenTagCropModal}
        onUpdateTag={handleUpdateTag}
      />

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
      <TagManagerDeleteModal
        confirmDeleteInfo={confirmDeleteInfo}
        onClose={handleCloseDeleteModal}
        onConfirmDeleteSingle={handleDeleteSingle}
        onConfirmBulkDelete={handleBulkDelete}
      />
    </div>
  );
};
