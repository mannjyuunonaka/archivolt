import type { TagItem, TagTreeNode, TagSortRule } from '../types.ts';

/**
 * 指定されたソートルールに従ってタグツリーノード配列を整列する（pin_position による上下固定を優先）
 */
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

/**
 * フラットなタグ配列から階層ツリー（循環参照ガード・親 sort_rule・depth 付与済み）を構築する
 */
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

/**
 * 親タグ直下の「未分類 N」バッジを表示すべきか判定する。
 * `hide_unclassified_badge` が 1（デフォルト非表示）または未設定の場合は常に非表示とし、
 * 明示的に表示設定（0）にした親タグのみ直下件数または選択状態に応じて表示する。
 */
export function shouldShowUnclassifiedBadge(params: {
  hasChildren: boolean;
  isCategoryFolder: boolean;
  hideUnclassifiedBadge?: number | boolean;
  directCount?: number;
  isActiveParentUnclassified: boolean;
}): boolean {
  if (!params.hasChildren || params.isCategoryFolder) return false;
  const isBadgeEnabled =
    params.hideUnclassifiedBadge !== undefined && !Boolean(params.hideUnclassifiedBadge);
  if (!isBadgeEnabled) return false;
  return (params.directCount ?? 0) > 0 || params.isActiveParentUnclassified;
}
