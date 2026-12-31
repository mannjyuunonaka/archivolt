import type { TagItem, TagTreeNode } from '../../../types.ts';
import type {
  AiModelsResponse,
  FieldRollbackSnapshot,
  TagOverridesMap,
  TaxonomySuggestionItem,
  WdTaggerStatusResponse,
} from './types.ts';

export function clampProgressPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 0;
  return Math.min(100, Math.max(0, percent));
}

export function formatSpeedImgPerSec(speed: number | null | undefined): string | null {
  if (typeof speed !== 'number' || !Number.isFinite(speed)) return null;
  return speed.toFixed(1);
}

export function hasAnyAiJobRunning(
  modelsData: AiModelsResponse | null,
  wdStatus: WdTaggerStatusResponse | null
): boolean {
  return Boolean(
    wdStatus?.isBatchRunning || modelsData?.models.some((m) => m.isBackfilling)
  );
}

export function filterTagTree(
  nodes: TagTreeNode[],
  searchLower: string,
  parentOnly: boolean
): TagTreeNode[] {
  const result: TagTreeNode[] = [];
  for (const node of nodes) {
    const filteredChildren = filterTagTree(node.children, searchLower, parentOnly);
    const hasOriginalChildren = node.children.length > 0;
    const isParentOrFlagged =
      hasOriginalChildren || Boolean(node.is_exclusive) || Boolean(node.is_category);
    const matchesSearch = !searchLower || node.name.toLowerCase().includes(searchLower);

    if (parentOnly && !isParentOrFlagged && filteredChildren.length === 0) {
      continue;
    }

    if (matchesSearch || filteredChildren.length > 0) {
      result.push({
        ...node,
        children:
          matchesSearch && searchLower
            ? parentOnly
              ? filteredChildren
              : node.children
            : filteredChildren,
      });
    }
  }
  return result;
}

export function reconcileTagOverrides(
  prev: TagOverridesMap,
  tags: TagItem[]
): TagOverridesMap {
  const keys = Object.keys(prev);
  if (keys.length === 0) return prev;
  const tagById = new Map(tags.map((item) => [item.id, item]));
  let changed = false;
  const next: TagOverridesMap = {};
  for (const idStr of keys) {
    const id = Number(idStr);
    const ov = prev[id];
    const tag = tagById.get(id);
    if (!ov || !tag) {
      changed = true;
      continue;
    }
    const remaining: Partial<TagItem> = {};
    for (const field of Object.keys(ov) as Array<keyof TagItem>) {
      if (tag[field] !== ov[field]) {
        (remaining as Record<string, unknown>)[field] = ov[field];
      } else {
        changed = true;
      }
    }
    if (Object.keys(remaining).length > 0) {
      next[id] = remaining;
    } else {
      changed = true;
    }
  }
  return changed ? next : prev;
}

export function mergeTagsWithOverrides(
  tags: TagItem[],
  overrides: TagOverridesMap
): TagItem[] {
  if (Object.keys(overrides).length === 0) return tags;
  return tags.map((tag) => {
    const ov = overrides[tag.id];
    return ov ? { ...tag, ...ov } : tag;
  });
}

export function applyOptimisticFieldPatch<K extends keyof TagItem>(
  prev: TagOverridesMap,
  tagId: number,
  patch: Pick<Partial<TagItem>, K>
): { next: TagOverridesMap; snapshot: FieldRollbackSnapshot<K> } {
  const patchKeys = Object.keys(patch) as K[];
  const existing = prev[tagId];
  const snapshot: FieldRollbackSnapshot<K> = {};
  for (const k of patchKeys) {
    snapshot[k] = {
      had: Boolean(existing && Object.prototype.hasOwnProperty.call(existing, k)),
      value: existing?.[k],
    };
  }
  return {
    next: {
      ...prev,
      [tagId]: { ...existing, ...patch },
    },
    snapshot,
  };
}

export function rollbackOptimisticFieldPatch<K extends keyof TagItem>(
  prev: TagOverridesMap,
  tagId: number,
  patch: Pick<Partial<TagItem>, K>,
  snapshot: FieldRollbackSnapshot<K>
): TagOverridesMap {
  const patchKeys = Object.keys(patch) as K[];
  const current: Partial<TagItem> = { ...(prev[tagId] || {}) };
  for (const k of patchKeys) {
    if (current[k] === patch[k]) {
      const snap = snapshot[k];
      if (snap?.had) {
        (current as Record<string, unknown>)[k] = snap.value;
      } else {
        delete (current as Record<string, unknown>)[k];
      }
    }
  }
  if (Object.keys(current).length === 0) {
    const next = { ...prev };
    delete next[tagId];
    return next;
  }
  return {
    ...prev,
    [tagId]: current,
  };
}

export function applyTaxonomySuggestionOverrides(
  prev: TagOverridesMap,
  chosen: TaxonomySuggestionItem[]
): TagOverridesMap {
  const next: TagOverridesMap = { ...prev };
  for (const s of chosen) {
    next[s.tagId] = {
      ...next[s.tagId],
      ...(s.recommended.facet_role !== undefined
        ? { facet_role: s.recommended.facet_role }
        : {}),
      ...(s.recommended.media_scope !== undefined
        ? { media_scope: s.recommended.media_scope }
        : {}),
      ...(s.recommended.media_domain !== undefined
        ? { media_domain: s.recommended.media_domain }
        : {}),
      ...(s.recommended.is_exclusive !== undefined
        ? { is_exclusive: s.recommended.is_exclusive ? 1 : 0 }
        : {}),
      ...(s.recommended.is_category !== undefined
        ? { is_category: s.recommended.is_category ? 1 : 0 }
        : {}),
    };
  }
  return next;
}

export function collectParentTagIds(tags: TagItem[]): Set<number> {
  const ids = new Set<number>();
  for (const tag of tags) {
    if (tag.parent_id !== null && tag.parent_id !== undefined) {
      ids.add(tag.parent_id);
    }
  }
  return ids;
}

export function countExclusiveTags(tags: TagItem[]): number {
  let count = 0;
  for (const tag of tags) {
    if (tag.is_exclusive) count += 1;
  }
  return count;
}
