import type { TagItem, TagTreeNode } from '../../../types.ts';
import type {
  AiReviewConflictPair,
  AiReviewLevel,
  AiReviewSummary,
  ReviewQueueMode,
} from './types.ts';

export interface TagParentLookupMaps {
  tagByIdMap: Map<number, TagItem>;
  childrenByParentMap: Map<number, number[]>;
  parentIds: Set<number>;
}

export interface TagHierarchyRelations {
  ancestorSet: Set<number>;
  descendantSet: Set<number>;
}

export interface ReviewBadgeState {
  level: AiReviewLevel;
  isGold: boolean;
  isReviewed: boolean;
  hasReviewMark: boolean;
}

export interface ReviewSummaryStats {
  reviewedPercent: number;
  goldPercent: number;
  hasStale: boolean;
}

export function filterTagTreeByName(nodes: TagTreeNode[], searchLower: string): TagTreeNode[] {
  if (!searchLower) return nodes;
  const result: TagTreeNode[] = [];
  for (const node of nodes) {
    const filteredChildren = filterTagTreeByName(node.children, searchLower);
    const matchesSearch = node.name.toLowerCase().includes(searchLower);
    if (matchesSearch || filteredChildren.length > 0) {
      result.push({
        ...node,
        children: matchesSearch ? node.children : filteredChildren,
      });
    }
  }
  return result;
}

export function getReviewThumbUrl(item: {
  id: number;
  thumbnail_path?: string | null;
  content_hash?: string | null;
  file_hash?: string | null;
  thumb_version?: number;
}): string {
  const ver = item.thumb_version ? `?v=${item.thumb_version}` : '';
  if (item.thumbnail_path) {
    const clean = item.thumbnail_path.replace(/^\/+/, '');
    return `/thumbnails/${clean}${ver}`;
  }
  const hash = item.content_hash || item.file_hash;
  if (hash) {
    return `/thumbnails/${hash}.webp${ver}`;
  }
  return `/api/media/${item.id}/thumbnail${ver}`;
}

export function buildTagParentLookupMaps(tags: readonly TagItem[]): TagParentLookupMaps {
  const tagByIdMap = new Map<number, TagItem>();
  const childrenByParentMap = new Map<number, number[]>();
  const parentIds = new Set<number>();

  for (const tag of tags) {
    tagByIdMap.set(tag.id, tag);
    if (tag.parent_id !== null && tag.parent_id !== undefined) {
      parentIds.add(tag.parent_id);
      const list = childrenByParentMap.get(tag.parent_id) ?? [];
      list.push(tag.id);
      childrenByParentMap.set(tag.parent_id, list);
    }
  }

  return { tagByIdMap, childrenByParentMap, parentIds };
}

export function collectTagAncestorsAndDescendants(
  tagId: number,
  fallbackParentId: number | null | undefined,
  tagByIdMap: ReadonlyMap<number, TagItem>,
  childrenByParentMap: ReadonlyMap<number, readonly number[]>
): TagHierarchyRelations {
  const ancestorSet = new Set<number>();
  let curParent = tagByIdMap.get(tagId)?.parent_id ?? fallbackParentId ?? null;
  while (curParent !== null && curParent !== undefined && !ancestorSet.has(curParent)) {
    ancestorSet.add(curParent);
    curParent = tagByIdMap.get(curParent)?.parent_id ?? null;
  }

  const descendantSet = new Set<number>();
  const stack = [...(childrenByParentMap.get(tagId) ?? [])];
  while (stack.length > 0) {
    const childId = stack.pop()!;
    if (descendantSet.has(childId)) continue;
    descendantSet.add(childId);
    for (const grand of childrenByParentMap.get(childId) ?? []) {
      stack.push(grand);
    }
  }

  return { ancestorSet, descendantSet };
}

export function buildReviewQueueSearchParams(
  mode: ReviewQueueMode,
  minGoldOnly: boolean,
  limit = 40
): URLSearchParams {
  return new URLSearchParams({
    mode,
    limit: String(limit),
    minLevel: minGoldOnly && mode !== 'review' ? '2' : '1',
  });
}

export function shouldRemoveItemAfterReviewMark(
  reviewMode: ReviewQueueMode,
  level: AiReviewLevel,
  goldOnly: boolean
): boolean {
  return (
    (reviewMode === 'review' && level >= 1) ||
    (reviewMode === 'reviewed' && (level === 0 || (goldOnly && level < 2)))
  );
}

export function computeNextSelectedAfterRemoval(
  items: ReadonlyArray<{ id: number }>,
  removedFileId: number,
  selectedFileId: number | null,
  advanceNext: boolean
): number | null | undefined {
  if (selectedFileId !== removedFileId) return undefined;
  const idx = items.findIndex((i) => i.id === removedFileId);
  const remaining = items.filter((item) => item.id !== removedFileId);
  if (advanceNext && remaining.length > 0) {
    const nextIdx = Math.min(Math.max(0, idx), remaining.length - 1);
    return remaining[nextIdx].id;
  }
  return null;
}

export function computeNextSelectedAfterStay(
  items: ReadonlyArray<{ id: number }>,
  markedFileId: number,
  advanceNext: boolean
): number | undefined {
  if (!advanceNext) return undefined;
  const idx = items.findIndex((i) => i.id === markedFileId);
  if (idx >= 0 && idx + 1 < items.length) {
    return items[idx + 1].id;
  }
  return undefined;
}

export function getReviewMarkNotificationKey(
  level: AiReviewLevel
): 'aiHub.markedGold' | 'aiHub.markedReviewed' | 'aiHub.markedCleared' {
  if (level === 2) return 'aiHub.markedGold';
  if (level === 1) return 'aiHub.markedReviewed';
  return 'aiHub.markedCleared';
}

export function getReviewEmptyStateKey(
  mode: ReviewQueueMode
): 'aiHub.emptyStale' | 'aiHub.emptyReviewed' | 'aiHub.emptyReview' {
  if (mode === 'stale') return 'aiHub.emptyStale';
  if (mode === 'reviewed') return 'aiHub.emptyReviewed';
  return 'aiHub.emptyReview';
}

export function getReviewBadgeState(rawLevel?: AiReviewLevel | number | null): ReviewBadgeState {
  const level: AiReviewLevel = rawLevel === 2 ? 2 : rawLevel === 1 ? 1 : 0;
  return {
    level,
    isGold: level === 2,
    isReviewed: level === 1,
    hasReviewMark: level >= 1,
  };
}

export function computeReviewSummaryStats(summary: AiReviewSummary): ReviewSummaryStats {
  const total = Math.max(0, summary.totalImages);
  const reviewedPercent = total > 0 ? Math.min(100, Math.round((summary.reviewedCount / total) * 100)) : 0;
  const goldPercent = total > 0 ? Math.min(100, Math.round((summary.goldCount / total) * 100)) : 0;
  return {
    reviewedPercent,
    goldPercent,
    hasStale: summary.staleForNewTagsCount > 0,
  };
}

export function toggleIdInSet(prev: ReadonlySet<number>, id: number): Set<number> {
  const next = new Set(prev);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

export function getTagNodeCount(
  node: Pick<TagTreeNode, 'recursive_count' | 'direct_count'>
): number {
  return node.recursive_count ?? node.direct_count ?? 0;
}

export function formatConflictPairText(pair: AiReviewConflictPair): string {
  return `${pair.parentTagName}: #${pair.tagA.name} (${pair.tagA.score.toFixed(2)}) vs #${pair.tagB.name} (${pair.tagB.score.toFixed(2)})`;
}
