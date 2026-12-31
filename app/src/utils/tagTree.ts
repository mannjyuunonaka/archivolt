import type { TagItem, TagTreeNode, TagSortRule } from '../types.ts';
import { getIntlLocale, type AppLocale } from '../i18n/index.ts';

export interface BuildTagTreeOptions {
  sortCountOverrides?: ReadonlyMap<number, number>;
  locale?: AppLocale;
}

/**
 * タグの並び替えに使う代表件数を取得する
 */
export function getTagSortCount(
  tag: Pick<TagItem, 'recursive_count' | 'direct_count' | 'media_count' | 'count'>
): number {
  return tag.recursive_count ?? tag.direct_count ?? tag.media_count ?? tag.count ?? 0;
}

/**
 * 指定されたソートルールに従ってタグツリーノード配列を整列する（pin_position による上下固定を優先）
 */
export function sortTagNodes(
  nodes: TagTreeNode[],
  rule: TagSortRule = 'manual',
  sortCountOverrides?: ReadonlyMap<number, number>,
  locale?: AppLocale
): TagTreeNode[] {
  const intlLocale = getIntlLocale(locale);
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
        return a.name.localeCompare(b.name, intlLocale, { numeric: true });
      case 'name-desc':
        return b.name.localeCompare(a.name, intlLocale, { numeric: true });
      case 'count-desc': {
        const countA = sortCountOverrides?.get(a.id) ?? getTagSortCount(a);
        const countB = sortCountOverrides?.get(b.id) ?? getTagSortCount(b);
        if (countB !== countA) return countB - countA;
        return a.name.localeCompare(b.name, intlLocale, { numeric: true });
      }
      case 'count-asc': {
        const countA = sortCountOverrides?.get(a.id) ?? getTagSortCount(a);
        const countB = sortCountOverrides?.get(b.id) ?? getTagSortCount(b);
        if (countA !== countB) return countA - countB;
        return a.name.localeCompare(b.name, intlLocale, { numeric: true });
      }
      case 'manual':
      default: {
        const diff = (a.sort_order ?? 0) - (b.sort_order ?? 0);
        if (diff !== 0) return diff;
        return a.name.localeCompare(b.name, intlLocale, { numeric: true });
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
export function buildTagTree(tags: TagItem[], options?: BuildTagTreeOptions): TagTreeNode[] {
  const sortCountOverrides = options?.sortCountOverrides;
  const sortLocale = options?.locale;
  const map = new Map<number, TagTreeNode>();
  const roots: TagTreeNode[] = [];

  for (const t of tags) {
    map.set(t.id, { ...t, children: [], depth: 0 });
  }

  // 1. 親子関係のツリー構造（children配列）を構築（重複ID・自己参照を除外）
  for (const node of map.values()) {
    if (node.parent_id != null && node.parent_id !== node.id && map.has(node.parent_id)) {
      const parent = map.get(node.parent_id)!;
      parent.children.push(node);
    } else {
      roots.push(node);
    }
  }

  // 循環参照で roots から到達不能になったノードが残らないよう保護
  // 循環にぶら下がる通常の子ノードを誤ってルート昇格しないよう、parent_id を辿って循環上のノードを特定して切断する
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
  for (const node of map.values()) {
    if (reachable.has(node.id)) continue;

    // 親チェーンを遡り、循環を構成する先頭ノードを特定する
    const chainVisited = new Set<number>();
    let curr: TagTreeNode | undefined = node;
    while (curr && !chainVisited.has(curr.id) && !reachable.has(curr.id)) {
      chainVisited.add(curr.id);
      curr = curr.parent_id != null ? map.get(curr.parent_id) : undefined;
    }

    const cycleEntry = curr && !reachable.has(curr.id) ? curr : node;
    if (cycleEntry.parent_id != null) {
      const cycleParent = map.get(cycleEntry.parent_id);
      if (cycleParent) {
        cycleParent.children = cycleParent.children.filter((c) => c.id !== cycleEntry.id);
      }
    }
    roots.push(cycleEntry);
    markReachable([cycleEntry]);
  }

  // 2. 各親ノードの children を親の sort_rule に基づいて整列（循環ガード付き再帰）
  const sortVisited = new Set<number>();
  const sortSubTree = (node: TagTreeNode) => {
    if (sortVisited.has(node.id)) return;
    sortVisited.add(node.id);
    node.children = node.children.filter((c) => !sortVisited.has(c.id));
    if (node.children.length > 1) {
      node.children = sortTagNodes(
        node.children,
        node.sort_rule || 'manual',
        sortCountOverrides,
        sortLocale
      );
    }
    for (const child of node.children) {
      sortSubTree(child);
    }
  };

  // 3. ルート階層の整列 & 子階層の整列
  const sortedRoots = sortTagNodes(roots, 'manual', sortCountOverrides, sortLocale);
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

/**
 * 既存の並び順固定スナップショットを破壊せず、未登録のタグIDのみ初期カウントを追記して返す。
 */
export function syncFrozenTagSortCounts(
  snapshot: ReadonlyMap<number, number>,
  tags: readonly TagItem[]
): Map<number, number> {
  let hasMissing = false;
  for (const tag of tags) {
    if (!snapshot.has(tag.id)) {
      hasMissing = true;
      break;
    }
  }
  if (!hasMissing) {
    return snapshot instanceof Map ? snapshot : new Map(snapshot);
  }
  const next = new Map(snapshot);
  for (const tag of tags) {
    if (!next.has(tag.id)) {
      next.set(tag.id, getTagSortCount(tag));
    }
  }
  return next;
}

/**
 * 固定カウント順とライブの登録数順で、実際の兄弟ノードの並び順に差分があるかを判定する。
 */
export function hasPendingCountSortDifference(
  tags: readonly TagItem[],
  sortCountOverrides?: ReadonlyMap<number, number>,
  locale?: AppLocale
): boolean {
  if (!sortCountOverrides || sortCountOverrides.size === 0) return false;
  const hasCountSortParent = tags.some(
    (t) => t.sort_rule === 'count-desc' || t.sort_rule === 'count-asc'
  );
  if (!hasCountSortParent) return false;

  const frozenTree = buildTagTree(tags as TagItem[], { sortCountOverrides, locale });
  const liveTree = buildTagTree(tags as TagItem[], { locale });

  const treesDiffer = (a: TagTreeNode[], b: TagTreeNode[]): boolean => {
    if (a.length !== b.length) return true;
    for (let i = 0; i < a.length; i++) {
      if (a[i].id !== b[i].id) return true;
      if (treesDiffer(a[i].children, b[i].children)) return true;
    }
    return false;
  };

  return treesDiffer(frozenTree, liveTree);
}
