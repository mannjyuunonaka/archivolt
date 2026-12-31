import { useCallback, useEffect, useRef } from 'react';
import type { TagItem } from '../types.ts';
import { useTagTreeExpandedState } from './useTagTreeExpandedState.ts';
import { t } from '../i18n/index.ts';

export type TagAction =
  | {
      type: 'MOVE';
      tagId: number;
      oldParentId: number | null;
      newParentId: number | null;
      oldSortOrder?: number;
      newSortOrder?: number;
    }
  | {
      type: 'REORDER';
      updates: Array<{
        id: number;
        oldParentId: number | null;
        newParentId: number | null;
        oldSortOrder: number;
        newSortOrder: number;
      }>;
    }
  | {
      type: 'RENAME';
      tagId: number;
      oldName: string;
      newName: string;
    }
  | {
      type: 'DELETE';
      tag: TagItem;
      affectedChildren?: Array<{ id: number; oldParentId: number | null }>;
      deletedChildren?: TagItem[];
      fileIds?: number[];
    }
  | {
      type: 'BATCH_COLOR';
      updates: Array<{ id: number; oldColor: string; newColor: string }>;
    };

export const MAX_TAG_UNDO_HISTORY = 20;

const HEX_COLOR_REGEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export function pushTagHistory(
  history: readonly TagAction[],
  action: TagAction,
  maxLength: number = MAX_TAG_UNDO_HISTORY
): TagAction[] {
  const limit = Math.max(1, maxLength);
  const next = [...history, action];
  return next.length > limit ? next.slice(next.length - limit) : next;
}

export function popTopMatchingTagAction(
  history: readonly TagAction[],
  action: TagAction
): TagAction[] {
  if (history.length > 0 && history[history.length - 1] === action) {
    return history.slice(0, -1);
  }
  return [...history];
}

export function collectDescendantTagIds(
  tags: readonly TagItem[],
  rootIds: Iterable<number>
): Set<number> {
  const seedSet = new Set<number>();
  for (const id of rootIds) {
    seedSet.add(id);
  }
  if (seedSet.size === 0) return new Set<number>();

  const childrenMap = new Map<number, number[]>();
  for (const tag of tags) {
    if (tag.parent_id !== null && tag.parent_id !== undefined && tag.parent_id !== tag.id) {
      const list = childrenMap.get(tag.parent_id);
      if (list) list.push(tag.id);
      else childrenMap.set(tag.parent_id, [tag.id]);
    }
  }

  const descendants = new Set<number>();
  const stack = Array.from(seedSet);
  const visited = new Set<number>(seedSet);
  while (stack.length > 0) {
    const cur = stack.pop()!;
    const kids = childrenMap.get(cur);
    if (!kids) continue;
    for (const k of kids) {
      if (!visited.has(k)) {
        visited.add(k);
        descendants.add(k);
        stack.push(k);
      }
    }
  }
  return descendants;
}

export function wouldCreateTagCycle(
  tags: readonly TagItem[],
  tagId: number,
  newParentId: number | null
): boolean {
  if (newParentId === null) return false;
  if (newParentId === tagId) return true;

  const parentById = new Map<number, number | null>();
  for (const tag of tags) {
    parentById.set(tag.id, tag.parent_id ?? null);
  }
  if (!parentById.has(newParentId)) return false;

  const visited = new Set<number>([tagId]);
  let curr: number | null = newParentId;
  while (curr !== null && curr !== undefined) {
    if (visited.has(curr)) return true;
    visited.add(curr);
    curr = parentById.get(curr) ?? null;
  }
  return false;
}

export function wouldReorderCreateTagCycle(
  tags: readonly TagItem[],
  updates: ReadonlyArray<{ id: number; parent_id?: number | null }>
): boolean {
  const parentById = new Map<number, number | null>();
  for (const tag of tags) {
    parentById.set(tag.id, tag.parent_id ?? null);
  }
  const touchedIds = new Set<number>();
  for (const u of updates) {
    if (!parentById.has(u.id)) continue;
    if (u.parent_id !== undefined) {
      if (u.parent_id === u.id) return true;
      parentById.set(u.id, u.parent_id);
      touchedIds.add(u.id);
    }
  }

  for (const startId of touchedIds) {
    const visited = new Set<number>([startId]);
    let curr = parentById.get(startId) ?? null;
    while (curr !== null && curr !== undefined) {
      if (curr === startId) return true;
      if (visited.has(curr)) break;
      visited.add(curr);
      curr = parentById.get(curr) ?? null;
    }
  }
  return false;
}

export function orderTagsParentFirst(tags: readonly TagItem[]): TagItem[] {
  if (tags.length <= 1) return [...tags];
  const byId = new Map<number, TagItem>(tags.map((item) => [item.id, item]));
  const ordered: TagItem[] = [];
  const emitted = new Set<number>();
  const visiting = new Set<number>();

  const visit = (item: TagItem) => {
    if (emitted.has(item.id) || visiting.has(item.id)) return;
    visiting.add(item.id);
    if (item.parent_id !== null && item.parent_id !== undefined && item.parent_id !== item.id) {
      const parent = byId.get(item.parent_id);
      if (parent) visit(parent);
    }
    visiting.delete(item.id);
    emitted.add(item.id);
    ordered.push(item);
  };

  for (const item of tags) {
    visit(item);
  }
  return ordered;
}

export function planTagDelete(
  tags: readonly TagItem[],
  tag: TagItem,
  keepChildren: boolean = true
): {
  actionItem: Extract<TagAction, { type: 'DELETE' }>;
  deletedChildIds: Set<number> | null;
  nextTags: TagItem[];
} {
  const children = tags.filter((item) => item.parent_id === tag.id && item.id !== tag.id);

  const affectedChildren = keepChildren
    ? children.map((c) => ({ id: c.id, oldParentId: c.parent_id }))
    : undefined;

  const descendantIds = !keepChildren ? collectDescendantTagIds(tags, [tag.id]) : null;
  const deletedChildren =
    !keepChildren && descendantIds
      ? tags.filter((item) => descendantIds.has(item.id))
      : undefined;

  const actionItem: Extract<TagAction, { type: 'DELETE' }> = {
    type: 'DELETE',
    tag,
    affectedChildren,
    deletedChildren,
    fileIds: [],
  };

  const deletedChildIds = deletedChildren
    ? new Set(deletedChildren.map((c) => c.id))
    : null;

  const nextTags = keepChildren
    ? tags
        .filter((t) => t.id !== tag.id)
        .map((t) => (t.parent_id === tag.id ? { ...t, parent_id: tag.parent_id } : t))
    : tags.filter((t) => t.id !== tag.id && !deletedChildIds?.has(t.id));

  return { actionItem, deletedChildIds, nextTags };
}

export function applyTagUndoToState(
  prev: readonly TagItem[],
  action: TagAction
): TagItem[] {
  switch (action.type) {
    case 'MOVE': {
      const { tagId, oldParentId, oldSortOrder } = action;
      return prev.map((t) =>
        t.id === tagId
          ? {
              ...t,
              parent_id: oldParentId,
              ...(oldSortOrder !== undefined ? { sort_order: oldSortOrder } : {}),
            }
          : t
      );
    }
    case 'RENAME': {
      const { tagId, oldName } = action;
      return prev.map((t) => (t.id === tagId ? { ...t, name: oldName } : t));
    }
    case 'REORDER': {
      const rollbackMap = new Map(action.updates.map((u) => [u.id, u]));
      return prev.map((t) => {
        const item = rollbackMap.get(t.id);
        if (item) {
          return {
            ...t,
            parent_id: item.oldParentId,
            sort_order: item.oldSortOrder,
          };
        }
        return t;
      });
    }
    case 'DELETE': {
      const { tag, affectedChildren, deletedChildren } = action;
      const restoreIds = new Set<number>([
        tag.id,
        ...(deletedChildren?.map((c) => c.id) ?? []),
      ]);
      const withoutRestored = prev.filter((t) => !restoreIds.has(t.id));
      const restored = [...withoutRestored, tag, ...(deletedChildren ?? [])];
      if (affectedChildren && affectedChildren.length > 0) {
        const affMap = new Map(affectedChildren.map((a) => [a.id, a.oldParentId]));
        return restored.map((t) =>
          affMap.has(t.id) ? { ...t, parent_id: affMap.get(t.id) ?? tag.id } : t
        );
      }
      return restored;
    }
    case 'BATCH_COLOR': {
      const oldColorMap = new Map(action.updates.map((u) => [u.id, u.oldColor]));
      return prev.map((t) => {
        const oldColor = oldColorMap.get(t.id);
        return oldColor !== undefined ? { ...t, color: oldColor } : t;
      });
    }
  }
}

export function planBatchColorUpdate(
  tags: readonly TagItem[],
  tagIds: readonly number[],
  color: string,
  includeDescendants: boolean = false
): {
  cleanColor: string;
  seedIds: number[];
  targetIdSet: Set<number>;
  historyUpdates: Array<{ id: number; oldColor: string; newColor: string }>;
} | null {
  const cleanColor = color.trim();
  if (!HEX_COLOR_REGEX.test(cleanColor)) return null;
  const seedIds = Array.from(
    new Set(tagIds.filter((id) => Number.isInteger(id) && id > 0))
  );
  if (seedIds.length === 0) return null;

  const targetIdSet = new Set<number>(seedIds);
  if (includeDescendants) {
    for (const descId of collectDescendantTagIds(tags, seedIds)) {
      targetIdSet.add(descId);
    }
  }

  const historyUpdates: Array<{ id: number; oldColor: string; newColor: string }> = [];
  for (const tag of tags) {
    if (targetIdSet.has(tag.id)) {
      historyUpdates.push({
        id: tag.id,
        oldColor: tag.color || '#3b82f6',
        newColor: cleanColor,
      });
    }
  }
  if (historyUpdates.length === 0) return null;

  return { cleanColor, seedIds, targetIdSet, historyUpdates };
}

interface UseTagManagerOptions {
  tags: TagItem[];
  setTags: React.Dispatch<React.SetStateAction<TagItem[]>>;
  showToastWithUndo?: (message: string, undoFn: () => Promise<void>) => void;
  showToast?: (message: string) => void;
}

export function useTagManager({
  tags,
  setTags,
  showToastWithUndo,
  showToast,
}: UseTagManagerOptions) {
  // 1. ツリー展開状態の共有管理
  const {
    expandedIds,
    setExpandedIds,
    toggleExpand,
    expandTag,
    expandAll,
    collapseAll,
  } = useTagTreeExpandedState();

  // 2. Undo履歴スタック（直近最大20件）
  const historyRef = useRef<TagAction[]>([]);

  const pushHistory = useCallback((action: TagAction) => {
    historyRef.current = pushTagHistory(historyRef.current, action, MAX_TAG_UNDO_HISTORY);
  }, []);

  // 3. Undo実行処理
  const handleUndo = useCallback(async () => {
    const lastAction = historyRef.current.pop();
    if (!lastAction) return;

    if (lastAction.type === 'MOVE') {
      const { tagId, oldParentId, oldSortOrder } = lastAction;
      // 楽観的復元（0ミリ秒）
      setTags((prev) => applyTagUndoToState(prev, lastAction));
      if (oldParentId !== null) {
        expandTag(oldParentId);
      }
      try {
        const res = await fetch(`/api/tags/${tagId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parent_id: oldParentId,
            ...(oldSortOrder !== undefined ? { sort_order: oldSortOrder } : {}),
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        showToast?.(t('hook.tagUndoMove'));
      } catch (err) {
        console.error('[Undo] Move rollback error:', err);
      }
    } else if (lastAction.type === 'RENAME') {
      const { tagId, oldName } = lastAction;
      setTags((prev) => applyTagUndoToState(prev, lastAction));
      try {
        const res = await fetch(`/api/tags/${tagId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: oldName }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        showToast?.(t('hook.tagUndoRename'));
      } catch (err) {
        console.error('[Undo] Rename rollback error:', err);
      }
    } else if (lastAction.type === 'REORDER') {
      const { updates } = lastAction;
      setTags((prev) => applyTagUndoToState(prev, lastAction));
      try {
        const res = await fetch('/api/tags/reorder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            updates: updates.map((u) => ({
              id: u.id,
              parent_id: u.oldParentId,
              sort_order: u.oldSortOrder,
            })),
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        showToast?.(t('hook.tagUndoReorder'));
      } catch (err) {
        console.error('[Undo] Reorder rollback error:', err);
      }
    } else if (lastAction.type === 'DELETE') {
      const { tag, affectedChildren, deletedChildren, fileIds = [] } = lastAction;

      // 1. 0ミリ秒でローカルStateを元の完全なTagItemで即時復元
      setTags((prev) => applyTagUndoToState(prev, lastAction));

      // 元の親タグを展開
      if (tag.parent_id !== null) {
        expandTag(tag.parent_id);
      }

      showToast?.(t('hook.tagRestored', { name: tag.name }));

      // 2. バックエンドへ元のIDと親、fileIds で完全復元
      try {
        const res = await fetch('/api/tags/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tag,
            fileIds,
            childIds: affectedChildren?.map((c) => c.id) || [],
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        // keepChildren=false で連鎖削除された子孫タグも親→子の順で復元
        if (deletedChildren && deletedChildren.length > 0) {
          for (const childTag of orderTagsParentFirst(deletedChildren)) {
            const childRes = await fetch('/api/tags/restore', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                tag: childTag,
                fileIds: [],
                childIds: [],
              }),
            });
            if (!childRes.ok) throw new Error(`HTTP ${childRes.status}`);
          }
        }
      } catch (err) {
        console.error('[Undo] Tag restore API error:', err);
      }
    } else if (lastAction.type === 'BATCH_COLOR') {
      const { updates } = lastAction;
      setTags((prev) => applyTagUndoToState(prev, lastAction));
      try {
        const res = await fetch('/api/tags/batch-color', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            updates: updates.map((u) => ({ id: u.id, color: u.oldColor })),
          }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        showToast?.(t('hook.tagUndoBatchColor'));
      } catch (err) {
        console.error('[Undo] Batch color rollback error:', err);
      }
    }
  }, [expandTag, setTags, showToast]);

  // 4. Ctrl + Z / Cmd + Z キーボードショートカット
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        const active = document.activeElement;
        if (
          active &&
          (active.tagName === 'INPUT' ||
            active.tagName === 'TEXTAREA' ||
            (active as HTMLElement).isContentEditable)
        ) {
          return; // 入力フォーム内の通常のUndoを優先
        }
        e.preventDefault();
        void handleUndo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleUndo]);

  // 5. 楽観的親移動（DnD・アウトデント・インデント・親選択）
  const moveTagOptimistic = useCallback(
    async (tagId: number, newParentId: number | null, newSortOrder?: number) => {
      const current = tags.find((t) => t.id === tagId);
      if (
        !current ||
        (current.parent_id === newParentId &&
          (newSortOrder === undefined || current.sort_order === newSortOrder))
      ) {
        return;
      }
      if (wouldCreateTagCycle(tags, tagId, newParentId)) {
        return;
      }

      const oldParentId = current.parent_id;
      const oldSortOrder = current.sort_order;
      const actionItem: TagAction = {
        type: 'MOVE',
        tagId,
        oldParentId,
        newParentId,
        oldSortOrder,
        newSortOrder,
      };

      pushHistory(actionItem);

      // 0ミリ秒でUI更新
      setTags((prev) =>
        prev.map((t) =>
          t.id === tagId
            ? {
                ...t,
                parent_id: newParentId,
                ...(newSortOrder !== undefined ? { sort_order: newSortOrder } : {}),
              }
            : t
        )
      );

      // 移動先親タグを自動展開
      if (newParentId !== null) {
        expandTag(newParentId);
      }

      // トースト通知連動（Undoボタン付き）
      if (showToastWithUndo) {
        showToastWithUndo(t('hook.tagMoved', { name: current.name }), handleUndo);
      }

      // バックグラウンド非同期API実行（成功時も再フェッチは停止）
      try {
        const res = await fetch(`/api/tags/${tagId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parent_id: newParentId,
            ...(newSortOrder !== undefined ? { sort_order: newSortOrder } : {}),
          }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
      } catch (err) {
        console.error('[Optimistic] Move tag failed, rolling back:', err);
        historyRef.current = popTopMatchingTagAction(historyRef.current, actionItem);
        // エラー時ロールバック
        setTags((prev) => applyTagUndoToState(prev, actionItem));
        showToast?.(t('hook.tagMoveRollback'));
      }
    },
    [tags, pushHistory, setTags, expandTag, showToastWithUndo, handleUndo, showToast]
  );

  // 6. 楽観的一括並び替え（ドラッグ＆ドロップ同階層並び替え・上下ボタンなど）
  const reorderTagsOptimistic = useCallback(
    async (
      updates: Array<{ id: number; parent_id?: number | null; sort_order: number }>,
      msg?: string
    ) => {
      if (updates.length === 0) return;
      if (wouldReorderCreateTagCycle(tags, updates)) return;

      const tagMap = new Map(tags.map((t) => [t.id, t]));
      const historyUpdates: Array<{
        id: number;
        oldParentId: number | null;
        newParentId: number | null;
        oldSortOrder: number;
        newSortOrder: number;
      }> = [];

      for (const u of updates) {
        const existing = tagMap.get(u.id);
        if (existing) {
          historyUpdates.push({
            id: u.id,
            oldParentId: existing.parent_id,
            newParentId: u.parent_id !== undefined ? u.parent_id : existing.parent_id,
            oldSortOrder: existing.sort_order ?? 0,
            newSortOrder: u.sort_order,
          });
        }
      }
      if (historyUpdates.length === 0) return;

      const actionItem: TagAction = {
        type: 'REORDER',
        updates: historyUpdates,
      };
      pushHistory(actionItem);

      // 0ミリ秒でUI更新
      const updateMap = new Map(updates.map((u) => [u.id, u]));
      setTags((prev) =>
        prev.map((t) => {
          const u = updateMap.get(t.id);
          if (u) {
            return {
              ...t,
              parent_id: u.parent_id !== undefined ? u.parent_id : t.parent_id,
              sort_order: u.sort_order,
            };
          }
          return t;
        })
      );

      // 移動先の親を展開
      for (const u of updates) {
        if (u.parent_id) expandTag(u.parent_id);
      }

      if (showToastWithUndo) {
        showToastWithUndo(msg ?? t('hook.tagOrderUpdated'), handleUndo);
      }

      // バックグラウンド実行
      try {
        const res = await fetch('/api/tags/reorder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ updates }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
      } catch (err) {
        console.error('[Optimistic] Reorder failed, rolling back:', err);
        historyRef.current = popTopMatchingTagAction(historyRef.current, actionItem);
        setTags((prev) => applyTagUndoToState(prev, actionItem));
        showToast?.(t('hook.tagReorderRollback'));
      }
    },
    [tags, pushHistory, setTags, expandTag, showToastWithUndo, handleUndo, showToast]
  );

  // 7. 楽観的タグ名変更
  const renameTagOptimistic = useCallback(
    async (tagId: number, newName: string) => {
      const trimmedName = newName.trim();
      const current = tags.find((t) => t.id === tagId);
      if (!current || !trimmedName || current.name === trimmedName) return;

      const oldName = current.name;
      const actionItem: TagAction = { type: 'RENAME', tagId, oldName, newName: trimmedName };
      pushHistory(actionItem);

      // 0ミリ秒でUI更新
      setTags((prev) =>
        prev.map((t) => (t.id === tagId ? { ...t, name: trimmedName } : t))
      );

      if (showToastWithUndo) {
        showToastWithUndo(t('hook.tagRenamed', { name: trimmedName }), handleUndo);
      }

      try {
        const res = await fetch(`/api/tags/${tagId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: trimmedName }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
      } catch (err) {
        console.error('[Optimistic] Rename failed, rolling back:', err);
        historyRef.current = popTopMatchingTagAction(historyRef.current, actionItem);
        setTags((prev) => applyTagUndoToState(prev, actionItem));
        showToast?.(t('hook.tagRenameRollback'));
      }
    },
    [tags, pushHistory, setTags, showToastWithUndo, handleUndo, showToast]
  );

  // 8. 楽観的タグ削除
  const deleteTagOptimistic = useCallback(
    async (tag: TagItem, keepChildren: boolean = true) => {
      const { actionItem, deletedChildIds } = planTagDelete(tags, tag, keepChildren);
      pushHistory(actionItem);

      // 0ミリ秒でUI更新
      setTags((prev) => {
        if (keepChildren) {
          // 子タグを1階層上（tag.parent_id）へ引き上げる
          return prev
            .filter((t) => t.id !== tag.id)
            .map((t) =>
              t.parent_id === tag.id ? { ...t, parent_id: tag.parent_id } : t
            );
        } else {
          return prev.filter((t) => t.id !== tag.id && !deletedChildIds?.has(t.id));
        }
      });

      if (showToastWithUndo) {
        showToastWithUndo(t('hook.tagDeletedHash', { name: tag.name }), handleUndo);
      }

      try {
        const res = await fetch(`/api/tags/${tag.id}?keepChildren=${keepChildren}`, {
          method: 'DELETE',
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = await res.json();
        if (Array.isArray(data.fileIds)) {
          actionItem.fileIds = data.fileIds;
        }
      } catch (err) {
        console.error('[Optimistic] Delete failed, rolling back:', err);
        historyRef.current = popTopMatchingTagAction(historyRef.current, actionItem);
        setTags((prev) => applyTagUndoToState(prev, actionItem));
        showToast?.(t('hook.tagDeleteFailed'));
      }
    },
    [tags, pushHistory, setTags, showToastWithUndo, handleUndo, showToast]
  );

  // 9. 楽観的一括カラー変更（子孫含むオプション・Ctrl+Z Undo対応）
  const batchColorTagsOptimistic = useCallback(
    async (tagIds: number[], color: string, includeDescendants: boolean = false) => {
      const plan = planBatchColorUpdate(tags, tagIds, color, includeDescendants);
      if (!plan) return;
      const { cleanColor, seedIds, targetIdSet, historyUpdates } = plan;

      const actionItem: TagAction = { type: 'BATCH_COLOR', updates: historyUpdates };
      pushHistory(actionItem);

      setTags((prev) =>
        prev.map((t) => (targetIdSet.has(t.id) ? { ...t, color: cleanColor } : t))
      );

      if (showToastWithUndo) {
        showToastWithUndo(
          t('hook.tagBatchColorChanged', { count: historyUpdates.length }),
          handleUndo
        );
      }

      try {
        const res = await fetch('/api/tags/batch-color', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tagIds: seedIds,
            color: cleanColor,
            includeDescendants,
          }),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
      } catch (err) {
        console.error('[Optimistic] Batch color failed, rolling back:', err);
        historyRef.current = popTopMatchingTagAction(historyRef.current, actionItem);
        setTags((prev) => applyTagUndoToState(prev, actionItem));
        showToast?.(t('hook.tagBatchColorRollback'));
      }
    },
    [tags, pushHistory, setTags, showToastWithUndo, handleUndo, showToast]
  );

  return {
    expandedIds,
    setExpandedIds,
    toggleExpand,
    expandTag,
    expandAll,
    collapseAll,
    moveTagOptimistic,
    reorderTagsOptimistic,
    renameTagOptimistic,
    deleteTagOptimistic,
    batchColorTagsOptimistic,
    handleUndo,
    canUndo: historyRef.current.length > 0,
  };
}
