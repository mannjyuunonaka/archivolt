import { useState, useEffect, useCallback } from 'react';

export const EXPANDED_TAGS_STORAGE_KEY = 'allusion_vault_expanded_tags';

export function useTagTreeExpandedState() {
  const [expandedIds, setExpandedIdsState] = useState<Set<number>>(() => {
    try {
      const saved = localStorage.getItem(EXPANDED_TAGS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return new Set<number>(parsed.map(Number).filter(Boolean));
        }
      }
    } catch {
      // ignore
    }
    // デフォルト: 空のSet（初期表示は全親タグが折りたたまれた状態・ルート階層のみ）
    return new Set<number>();
  });

  const saveToStorage = useCallback((ids: Set<number>) => {
    try {
      if (ids.size === 0) {
        localStorage.removeItem(EXPANDED_TAGS_STORAGE_KEY);
      } else {
        localStorage.setItem(EXPANDED_TAGS_STORAGE_KEY, JSON.stringify([...ids]));
      }
    } catch {
      // ignore
    }
  }, []);

  const setExpandedIds = useCallback(
    (updater: Set<number> | ((prev: Set<number>) => Set<number>)) => {
      setExpandedIdsState((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;
        saveToStorage(next);
        return next;
      });
    },
    [saveToStorage]
  );

  const toggleExpand = useCallback(
    (id: number) => {
      setExpandedIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        return next;
      });
    },
    [setExpandedIds]
  );

  const expandTag = useCallback(
    (id: number) => {
      setExpandedIds((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev).add(id);
        return next;
      });
    },
    [setExpandedIds]
  );

  const expandAll = useCallback(
    (allIds: number[] | Set<number>) => {
      const next = new Set(allIds);
      setExpandedIds(next);
    },
    [setExpandedIds]
  );

  const collapseAll = useCallback(() => {
    setExpandedIds(new Set());
  }, [setExpandedIds]);

  // 同一ブラウザの他タブや他コンポーネントとの同期
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === EXPANDED_TAGS_STORAGE_KEY) {
        try {
          if (!e.newValue) {
            setExpandedIdsState(new Set());
          } else {
            const parsed = JSON.parse(e.newValue);
            if (Array.isArray(parsed)) {
              setExpandedIdsState(new Set(parsed.map(Number).filter(Boolean)));
            }
          }
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  return {
    expandedIds,
    setExpandedIds,
    toggleExpand,
    expandTag,
    expandAll,
    collapseAll,
  };
}
