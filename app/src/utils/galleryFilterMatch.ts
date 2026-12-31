import type { FileTagBadge, MediaFileItem, SearchQueryState, TagItem } from '../types.ts';

export interface GalleryAiFilterContext {
  active: boolean;
  untaggedOnly: boolean;
  includeAlreadyTagged: boolean;
  matchedTagIds: number[];
  explicitNegativeTagIds: number[];
  exclusiveSiblingTagIds?: number[];
}

export interface ExclusiveSiblingRule {
  positiveBranch: Set<number>;
  exclusiveSiblingTagIds: Set<number>;
}

export interface CompiledGalleryFilterMatcher {
  isDeletedView: boolean;
  favoriteOnly: boolean;
  folderId: number | null;
  untaggedOnly: boolean;
  includeMode: 'AND' | 'OR';
  includeBranches: Set<number>[];
  excludeBranches: Set<number>[];
  aiActive: boolean;
  aiExplicitNegativeBranches: Set<number>[];
  aiExclusiveSiblingRules: ExclusiveSiblingRule[];
  aiExcludeMatchedBranches: Set<number>[];
}

function hasAnyTagInBranch(fileTagIds: ReadonlySet<number>, branch: ReadonlySet<number>): boolean {
  for (const tid of branch) {
    if (fileTagIds.has(tid)) return true;
  }
  return false;
}

/**
 * 通常検索・AI予測検索の双方で共有する単一真実源のフィルタマッチャーを構築する。
 */
export function buildGalleryFilterMatcher(
  query: SearchQueryState,
  tags: readonly TagItem[],
  aiContext?: GalleryAiFilterContext | null
): CompiledGalleryFilterMatcher {
  const tagById = new Map<number, TagItem>();
  const childrenByParent = new Map<number, number[]>();

  for (const t of tags) {
    const id = Number(t.id);
    tagById.set(id, t);
    if (t.parent_id !== null && t.parent_id !== undefined) {
      const pid = Number(t.parent_id);
      const list = childrenByParent.get(pid);
      if (list) list.push(id);
      else childrenByParent.set(pid, [id]);
    }
  }

  const branchCache = new Map<number, Set<number>>();
  const collectBranch = (rootTagId: number): Set<number> => {
    const rootId = Number(rootTagId);
    const cached = branchCache.get(rootId);
    if (cached) return cached;

    const result = new Set<number>();
    const stack = [rootId];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (result.has(cur)) continue;
      result.add(cur);
      const children = childrenByParent.get(cur);
      if (children) {
        for (const childId of children) {
          if (!result.has(childId)) stack.push(childId);
        }
      }
    }
    branchCache.set(rootId, result);
    return result;
  };

  const includeBranches = (query.includeTagIds ?? []).map((tid) =>
    query.recursive ? collectBranch(Number(tid)) : new Set([Number(tid)])
  );
  const excludeBranches = (query.excludeTagIds ?? []).map((tid) =>
    query.recursive ? collectBranch(Number(tid)) : new Set([Number(tid)])
  );

  const aiActive = Boolean(aiContext?.active);
  const untaggedOnly = Boolean(query.untaggedOnly || (aiActive && aiContext?.untaggedOnly));

  let aiExplicitNegativeBranches: Set<number>[] = [];
  const aiExclusiveSiblingRules: ExclusiveSiblingRule[] = [];
  let aiExcludeMatchedBranches: Set<number>[] = [];

  if (aiActive && aiContext) {
    const matchedTagIds = aiContext.matchedTagIds ?? [];
    aiExplicitNegativeBranches = (aiContext.explicitNegativeTagIds ?? []).map((tid) =>
      collectBranch(Number(tid))
    );

    if (!aiContext.includeAlreadyTagged && matchedTagIds.length > 0) {
      aiExcludeMatchedBranches = matchedTagIds.map((tid) => collectBranch(Number(tid)));
    }

    // server/tagAiSearch.ts (resolveExclusiveSiblingNegatives) と同一仕様の排他兄弟ルール
    const positiveTagIdSet = new Set(matchedTagIds.map(Number));
    const coveredSiblingIds = new Set<number>();
    const allPositiveUnion = new Set<number>();

    for (const posTagId of positiveTagIdSet) {
      const positiveBranch = collectBranch(posTagId);
      for (const pid of positiveBranch) {
        allPositiveUnion.add(pid);
      }

      const siblingIds = new Set<number>();
      let childId = posTagId;
      let parentId = tagById.get(posTagId)?.parent_id ?? null;
      const visited = new Set<number>([posTagId]);

      while (parentId !== null && parentId !== undefined && !visited.has(Number(parentId))) {
        const numParentId = Number(parentId);
        visited.add(numParentId);
        const parentTag = tagById.get(numParentId);
        if (!parentTag) break;

        if (parentTag.is_exclusive) {
          const branchChildren = childrenByParent.get(numParentId) ?? [];
          for (const sibId of branchChildren) {
            if (sibId === childId || positiveTagIdSet.has(sibId)) continue;
            const sibBranch = collectBranch(sibId);
            if (hasAnyTagInBranch(positiveTagIdSet, sibBranch)) continue;
            for (const id of sibBranch) {
              siblingIds.add(id);
              coveredSiblingIds.add(id);
            }
          }
        }

        childId = numParentId;
        parentId = parentTag.parent_id ?? null;
      }

      if (siblingIds.size > 0) {
        aiExclusiveSiblingRules.push({
          positiveBranch,
          exclusiveSiblingTagIds: siblingIds,
        });
      }
    }

    const serverFallbackSiblings = new Set<number>();
    for (const rawSibId of aiContext.exclusiveSiblingTagIds ?? []) {
      const sibId = Number(rawSibId);
      if (coveredSiblingIds.has(sibId) || positiveTagIdSet.has(sibId)) continue;
      const sibBranch = collectBranch(sibId);
      if (hasAnyTagInBranch(positiveTagIdSet, sibBranch)) continue;
      for (const id of sibBranch) {
        serverFallbackSiblings.add(id);
      }
    }

    if (serverFallbackSiblings.size > 0 && allPositiveUnion.size > 0) {
      aiExclusiveSiblingRules.push({
        positiveBranch: allPositiveUnion,
        exclusiveSiblingTagIds: serverFallbackSiblings,
      });
    }
  }

  return {
    isDeletedView: Boolean(query.isDeleted),
    favoriteOnly: Boolean(query.favoriteOnly),
    folderId: query.folderId ?? null,
    untaggedOnly,
    includeMode: query.includeMode,
    includeBranches,
    excludeBranches,
    aiActive,
    aiExplicitNegativeBranches,
    aiExclusiveSiblingRules,
    aiExcludeMatchedBranches,
  };
}

/**
 * 1件のメディアアイテムが現在のギャラリー／AI検索フィルタ条件を満たすか判定する。
 */
export function matchesGalleryFilter(
  file: Pick<MediaFileItem, 'is_deleted' | 'is_favorite' | 'rating' | 'folder_id' | 'tags'>,
  matcher: CompiledGalleryFilterMatcher,
  overrideTags?: readonly (TagItem | FileTagBadge)[]
): boolean {
  if (matcher.isDeletedView ? !file.is_deleted : Boolean(file.is_deleted)) return false;
  if (matcher.favoriteOnly && !file.is_favorite && file.rating !== 1) return false;
  if (matcher.folderId !== null && file.folder_id !== matcher.folderId) return false;

  const sourceTags = overrideTags ?? file.tags ?? [];
  const fileTagIds = new Set<number>();
  for (const t of sourceTags) {
    fileTagIds.add(Number(t.id));
  }

  if (matcher.untaggedOnly && fileTagIds.size > 0) return false;

  for (const branch of matcher.excludeBranches) {
    if (hasAnyTagInBranch(fileTagIds, branch)) return false;
  }

  if (matcher.includeBranches.length > 0) {
    const passed =
      matcher.includeMode === 'OR'
        ? matcher.includeBranches.some((branch) => hasAnyTagInBranch(fileTagIds, branch))
        : matcher.includeBranches.every((branch) => hasAnyTagInBranch(fileTagIds, branch));
    if (!passed) return false;
  }

  if (matcher.aiActive) {
    for (const branch of matcher.aiExplicitNegativeBranches) {
      if (hasAnyTagInBranch(fileTagIds, branch)) return false;
    }

    for (const rule of matcher.aiExclusiveSiblingRules) {
      if (
        hasAnyTagInBranch(fileTagIds, rule.exclusiveSiblingTagIds) &&
        !hasAnyTagInBranch(fileTagIds, rule.positiveBranch)
      ) {
        return false;
      }
    }

    if (
      matcher.aiExcludeMatchedBranches.length > 0 &&
      matcher.aiExcludeMatchedBranches.every((branch) => hasAnyTagInBranch(fileTagIds, branch))
    ) {
      return false;
    }
  }

  return true;
}

/**
 * 選択中のアイテムをリスト上にピン留め維持しつつ、現在のフィルタ条件でアイテムを絞り込む。
 */
export function filterGalleryItemsWithSelectionPin<
  T extends Pick<MediaFileItem, 'id' | 'is_deleted' | 'is_favorite' | 'rating' | 'folder_id' | 'tags'>
>(items: readonly T[], matcher: CompiledGalleryFilterMatcher, selectedIds: ReadonlySet<number>): T[] {
  return items.filter((item) => {
    if (matcher.isDeletedView ? !item.is_deleted : Boolean(item.is_deleted)) return false;
    return selectedIds.has(item.id) || matchesGalleryFilter(item, matcher);
  });
}

/**
 * 選択解除されたIDのうち、現在のフィルタ条件を満たさないアイテムだけを除外して返す。
 * 除外対象が0件の場合は元の配列参照をそのまま返す。
 */
export function cleanupDeselectedItems<
  T extends Pick<MediaFileItem, 'id' | 'is_deleted' | 'is_favorite' | 'rating' | 'folder_id' | 'tags'>
>(
  items: readonly T[],
  deselectedIds: ReadonlySet<number>,
  matcher: CompiledGalleryFilterMatcher
): { items: T[]; removedCount: number } {
  if (deselectedIds.size === 0) {
    return { items: items as T[], removedCount: 0 };
  }

  let removedCount = 0;
  const remaining: T[] = [];
  for (const item of items) {
    if (deselectedIds.has(item.id) && !matchesGalleryFilter(item, matcher)) {
      removedCount++;
      continue;
    }
    remaining.push(item);
  }

  if (removedCount === 0) {
    return { items: items as T[], removedCount: 0 };
  }
  return { items: remaining, removedCount };
}

/**
 * 階層タグ制約（子タグ存在時のスキップ・先祖タグ自動解除）を含めた楽観タグ更新を計算する。
 */
export function computeOptimisticNextTags(params: {
  currentTags: readonly (FileTagBadge | TagItem)[];
  tagId: number;
  tagObj: TagItem | undefined;
  action: 'add' | 'remove';
  ancestorSet: ReadonlySet<number>;
  descendantSet: ReadonlySet<number>;
}): {
  nextTags: FileTagBadge[];
  added: boolean;
  skipped: boolean;
  removedAncestorIds: number[];
} {
  const { currentTags, tagId, tagObj, action, ancestorSet, descendantSet } = params;
  const targetTagId = Number(tagId);

  if (action === 'add') {
    if (
      currentTags.some((t) => {
        const tid = Number(t.id);
        return tid !== targetTagId && descendantSet.has(tid);
      })
    ) {
      return {
        nextTags: currentTags as FileTagBadge[],
        added: false,
        skipped: true,
        removedAncestorIds: [],
      };
    }

    const removedAncestorIds: number[] = [];
    const filtered = currentTags.filter((t) => {
      const tid = Number(t.id);
      if (tid !== targetTagId && ancestorSet.has(tid)) {
        removedAncestorIds.push(tid);
        return false;
      }
      return true;
    });

    if (filtered.some((t) => Number(t.id) === targetTagId)) {
      return {
        nextTags: filtered as FileTagBadge[],
        added: false,
        skipped: false,
        removedAncestorIds,
      };
    }

    if (tagObj) {
      const badge: FileTagBadge = {
        id: tagObj.id,
        name: tagObj.name,
        color: tagObj.color,
        parent_id: tagObj.parent_id ?? null,
      };
      return {
        nextTags: [...(filtered as FileTagBadge[]), badge],
        added: true,
        skipped: false,
        removedAncestorIds,
      };
    }

    return {
      nextTags: filtered as FileTagBadge[],
      added: false,
      skipped: false,
      removedAncestorIds,
    };
  }

  return {
    nextTags: currentTags.filter((t) => Number(t.id) !== targetTagId) as FileTagBadge[],
    added: false,
    skipped: false,
    removedAncestorIds: [],
  };
}
