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
    historyRef.current.push(action);
    if (historyRef.current.length > 20) {
      historyRef.current.shift();
    }
  }, []);

  // 3. Undo実行処理
  const handleUndo = useCallback(async () => {
    const lastAction = historyRef.current.pop();
    if (!lastAction) return;

    if (lastAction.type === 'MOVE') {
      const { tagId, oldParentId, oldSortOrder } = lastAction;
      // 楽観的復元（0ミリ秒）
      setTags((prev) =>
        prev.map((t) =>
          t.id === tagId
            ? {
                ...t,
                parent_id: oldParentId,
                ...(oldSortOrder !== undefined ? { sort_order: oldSortOrder } : {}),
              }
            : t
        )
      );
      if (oldParentId !== null) {
        expandTag(oldParentId);
      }
      try {
        await fetch(`/api/tags/${tagId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parent_id: oldParentId,
            ...(oldSortOrder !== undefined ? { sort_order: oldSortOrder } : {}),
          }),
        });
        showToast?.(t('hook.tagUndoMove'));
      } catch (err) {
        console.error('[Undo] Move rollback error:', err);
      }
    } else if (lastAction.type === 'RENAME') {
      const { tagId, oldName } = lastAction;
      setTags((prev) =>
        prev.map((t) => (t.id === tagId ? { ...t, name: oldName } : t))
      );
      try {
        await fetch(`/api/tags/${tagId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: oldName }),
        });
        showToast?.(t('hook.tagUndoRename'));
      } catch (err) {
        console.error('[Undo] Rename rollback error:', err);
      }
    } else if (lastAction.type === 'REORDER') {
      const { updates } = lastAction;
      const rollbackMap = new Map(updates.map((u) => [u.id, u]));
      setTags((prev) =>
        prev.map((t) => {
          const item = rollbackMap.get(t.id);
          if (item) {
            return {
              ...t,
              parent_id: item.oldParentId,
              sort_order: item.oldSortOrder,
            };
          }
          return t;
        })
      );
      try {
        await fetch('/api/tags/reorder', {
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
        showToast?.(t('hook.tagUndoReorder'));
      } catch (err) {
        console.error('[Undo] Reorder rollback error:', err);
      }
    } else if (lastAction.type === 'DELETE') {
      const { tag, affectedChildren, deletedChildren, fileIds = [] } = lastAction;

      // 1. 0ミリ秒でローカルStateを元の完全なTagItemで即時復元
      setTags((prev) => {
        const restoreIds = new Set<number>([tag.id, ...(deletedChildren?.map((c) => c.id) ?? [])]);
        const withoutRestored = prev.filter((t) => !restoreIds.has(t.id));
        const restored = [...withoutRestored, tag, ...(deletedChildren ?? [])];
        if (affectedChildren && affectedChildren.length > 0) {
          const affSet = new Set(affectedChildren.map((a) => a.id));
          return restored.map((t) =>
            affSet.has(t.id) ? { ...t, parent_id: tag.id } : t
          );
        }
        return restored;
      });

      // 元の親タグを展開
      if (tag.parent_id !== null) {
        expandTag(tag.parent_id);
      }

      showToast?.(t('hook.tagRestored', { name: tag.name }));

      // 2. バックエンドへ元のIDと親、fileIds で完全復元
      try {
        await fetch('/api/tags/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tag,
            fileIds,
            childIds: affectedChildren?.map((c) => c.id) || [],
          }),
        });
      } catch (err) {
        console.error('[Undo] Tag restore API error:', err);
      }
    } else if (lastAction.type === 'BATCH_COLOR') {
      const { updates } = lastAction;
      const oldColorMap = new Map(updates.map((u) => [u.id, u.oldColor]));
      setTags((prev) =>
        prev.map((t) => {
          const oldColor = oldColorMap.get(t.id);
          return oldColor !== undefined ? { ...t, color: oldColor } : t;
        })
      );
      try {
        await fetch('/api/tags/batch-color', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            updates: updates.map((u) => ({ id: u.id, color: u.oldColor })),
          }),
        });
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
      if (!current || (current.parent_id === newParentId && newSortOrder === undefined)) {
        return;
      }

      const oldParentId = current.parent_id;
      const oldSortOrder = current.sort_order;

      pushHistory({
        type: 'MOVE',
        tagId,
        oldParentId,
        newParentId,
        oldSortOrder,
        newSortOrder,
      });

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
        await fetch(`/api/tags/${tagId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parent_id: newParentId,
            ...(newSortOrder !== undefined ? { sort_order: newSortOrder } : {}),
          }),
        });
      } catch (err) {
        console.error('[Optimistic] Move tag failed, rolling back:', err);
        // エラー時ロールバック
        setTags((prev) =>
          prev.map((t) =>
            t.id === tagId
              ? {
                  ...t,
                  parent_id: oldParentId,
                  sort_order: oldSortOrder,
                }
              : t
          )
        );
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

      pushHistory({
        type: 'REORDER',
        updates: historyUpdates,
      });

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
        await fetch('/api/tags/reorder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ updates }),
        });
      } catch (err) {
        console.error('[Optimistic] Reorder failed, rolling back:', err);
        const rollbackMap = new Map(historyUpdates.map((h) => [h.id, h]));
        setTags((prev) =>
          prev.map((t) => {
            const h = rollbackMap.get(t.id);
            if (h) {
              return { ...t, parent_id: h.oldParentId, sort_order: h.oldSortOrder };
            }
            return t;
          })
        );
        showToast?.(t('hook.tagReorderRollback'));
      }
    },
    [tags, pushHistory, setTags, expandTag, showToastWithUndo, handleUndo, showToast]
  );

  // 7. 楽観的タグ名変更
  const renameTagOptimistic = useCallback(
    async (tagId: number, newName: string) => {
      const current = tags.find((t) => t.id === tagId);
      if (!current || current.name === newName) return;

      const oldName = current.name;
      pushHistory({ type: 'RENAME', tagId, oldName, newName });

      // 0ミリ秒でUI更新
      setTags((prev) =>
        prev.map((t) => (t.id === tagId ? { ...t, name: newName } : t))
      );

      if (showToastWithUndo) {
        showToastWithUndo(t('hook.tagRenamed', { name: newName }), handleUndo);
      }

      try {
        await fetch(`/api/tags/${tagId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: newName }),
        });
      } catch (err) {
        console.error('[Optimistic] Rename failed, rolling back:', err);
        setTags((prev) =>
          prev.map((t) => (t.id === tagId ? { ...t, name: oldName } : t))
        );
        showToast?.(t('hook.tagRenameRollback'));
      }
    },
    [tags, pushHistory, setTags, showToastWithUndo, handleUndo, showToast]
  );

  // 8. 楽観的タグ削除
  const deleteTagOptimistic = useCallback(
    async (tag: TagItem, keepChildren: boolean = true) => {
      const tagMap = new Map(tags.map((t) => [t.id, t]));
      const children = tags.filter((t) => t.parent_id === tag.id);

      const affectedChildren = keepChildren
        ? children.map((c) => ({ id: c.id, oldParentId: c.parent_id }))
        : undefined;

      const deletedChildren = !keepChildren
        ? tags.filter((t) => {
            let p = t.parent_id;
            while (p !== null) {
              if (p === tag.id) return true;
              p = tagMap.get(p)?.parent_id ?? null;
            }
            return false;
          })
        : undefined;

      const actionItem: TagAction = {
        type: 'DELETE',
        tag,
        affectedChildren,
        deletedChildren,
        fileIds: [],
      };
      pushHistory(actionItem);

      const deletedChildIds = deletedChildren
        ? new Set(deletedChildren.map((c) => c.id))
        : null;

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
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.fileIds)) {
            actionItem.fileIds = data.fileIds;
          }
        }
      } catch (err) {
        console.error('[Optimistic] Delete failed:', err);
        showToast?.(t('hook.tagDeleteFailed'));
      }
    },
    [tags, pushHistory, setTags, showToastWithUndo, handleUndo, showToast]
  );

  // 9. 楽観的一括カラー変更（子孫含むオプション・Ctrl+Z Undo対応）
  const batchColorTagsOptimistic = useCallback(
    async (tagIds: number[], color: string, includeDescendants: boolean = false) => {
      const cleanColor = color.trim();
      if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(cleanColor)) return;
      const seedIds = Array.from(
        new Set(tagIds.filter((id) => Number.isInteger(id) && id > 0))
      );
      if (seedIds.length === 0) return;

      const targetIdSet = new Set<number>(seedIds);
      if (includeDescendants) {
        const childrenMap = new Map<number, number[]>();
        for (const t of tags) {
          if (t.parent_id !== null && t.parent_id !== undefined && t.parent_id !== t.id) {
            const list = childrenMap.get(t.parent_id);
            if (list) list.push(t.id);
            else childrenMap.set(t.parent_id, [t.id]);
          }
        }
        const stack = [...seedIds];
        while (stack.length > 0) {
          const cur = stack.pop()!;
          const kids = childrenMap.get(cur);
          if (!kids) continue;
          for (const k of kids) {
            if (!targetIdSet.has(k)) {
              targetIdSet.add(k);
              stack.push(k);
            }
          }
        }
      }

      const historyUpdates: Array<{ id: number; oldColor: string; newColor: string }> = [];
      for (const t of tags) {
        if (targetIdSet.has(t.id)) {
          historyUpdates.push({
            id: t.id,
            oldColor: t.color || '#3b82f6',
            newColor: cleanColor,
          });
        }
      }
      if (historyUpdates.length === 0) return;

      pushHistory({ type: 'BATCH_COLOR', updates: historyUpdates });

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
        const rollbackMap = new Map(historyUpdates.map((u) => [u.id, u.oldColor]));
        setTags((prev) =>
          prev.map((t) => {
            const oldColor = rollbackMap.get(t.id);
            return oldColor !== undefined ? { ...t, color: oldColor } : t;
          })
        );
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
