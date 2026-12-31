import { describe, it, expect } from 'vitest';
import {
  getTagSortCount,
  sortTagNodes,
  buildTagTree,
  shouldShowUnclassifiedBadge,
  syncFrozenTagSortCounts,
  hasPendingCountSortDifference,
} from '../utils/tagTree.ts';
import {
  MAX_TAG_UNDO_HISTORY,
  pushTagHistory,
  popTopMatchingTagAction,
  collectDescendantTagIds,
  wouldCreateTagCycle,
  wouldReorderCreateTagCycle,
  orderTagsParentFirst,
  planTagDelete,
  applyTagUndoToState,
  planBatchColorUpdate,
  type TagAction,
} from '../hooks/useTagManager.ts';
import {
  buildTagChildrenByParentMap,
  getStrictAncestorTagIdsFromMap,
  getStrictDescendantTagIdsFromMap,
  computeNextSelectionAfterRemoval,
  computeOptimisticTagBatchTransition,
  applySingleFileTagCountDelta,
} from '../hooks/useFileTagBatchActions.ts';
import {
  normalizeCreateStackFileIds,
  collectTargetStackIdsForFiles,
  applyCreatedStackToFiles,
  applyDissolvedStacksToFiles,
  applyUpdatedStackToFiles,
  applyStackItemRemovedToFiles,
} from '../hooks/useStackOperations.ts';
import { buildGalleryFilterMatcher } from '../utils/galleryFilterMatch.ts';
import { DEFAULT_QUERY } from '../utils/appQueryState.ts';
import type {
  AiSimilarMatchItem,
  FileTagBadge,
  MediaFileItem,
  TagItem,
  TagTreeNode,
} from '../types.ts';

function makeTag(
  id: number,
  name: string,
  parent_id: number | null = null,
  overrides: Partial<TagItem> = {}
): TagItem {
  return {
    id,
    name,
    parent_id,
    color: '#3b82f6',
    is_pinned: 0,
    sort_order: 0,
    created_at: '2026-01-01T00:00:00Z',
    ...overrides,
  };
}

function makeBadge(id: number, name: string, parent_id: number | null = null): FileTagBadge {
  return { id, name, color: '#3b82f6', parent_id };
}

function makeMediaFile(
  id: number,
  overrides: Partial<MediaFileItem> = {}
): MediaFileItem {
  return {
    id,
    folder_id: 1,
    relative_path: `file_${id}.jpg`,
    filename: `file_${id}.jpg`,
    ext: '.jpg',
    media_type: 'image',
    file_size: 1024,
    file_hash: `hash_${id}`,
    width: 800,
    height: 600,
    aspect_ratio: 4 / 3,
    duration: 0,
    thumbnail_path: null,
    preview_path: null,
    taken_at: '2026-01-01T00:00:00Z',
    mtime: 1700000000000,
    is_deleted: 0,
    deleted_at: null,
    rating: 0,
    is_favorite: 0,
    notes: '',
    tags: [],
    ...overrides,
  };
}

function flattenTree(nodes: TagTreeNode[]): Array<{ id: number; depth: number }> {
  const out: Array<{ id: number; depth: number }> = [];
  const walk = (list: TagTreeNode[]) => {
    for (const n of list) {
      out.push({ id: n.id, depth: n.depth });
      walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

describe('tagTree.ts — hierarchy building, cycles, sorting, badges & frozen counts', () => {
  it('resolves getTagSortCount fallback chain while preserving explicit zero', () => {
    expect(getTagSortCount({ recursive_count: 0, direct_count: 5, media_count: 9, count: 12 })).toBe(0);
    expect(getTagSortCount({ direct_count: 0, media_count: 9, count: 12 })).toBe(0);
    expect(getTagSortCount({ direct_count: 4, media_count: 9 })).toBe(4);
    expect(getTagSortCount({ media_count: 7, count: 12 })).toBe(7);
    expect(getTagSortCount({ count: 12 })).toBe(12);
    expect(getTagSortCount({})).toBe(0);
  });

  it('handles 2-cycles (A<->B), 3-cycles (A->B->C->A), and self-parents (A->A) without duplication or infinite recursion', () => {
    const twoCycle = [
      makeTag(1, 'A', 2, { sort_order: 1 }),
      makeTag(2, 'B', 1, { sort_order: 2 }),
    ];
    const twoTree = buildTagTree(twoCycle);
    const twoFlat = flattenTree(twoTree);
    expect(twoFlat.map((x) => x.id).sort((a, b) => a - b)).toEqual([1, 2]);
    expect(twoTree).toHaveLength(1);
    expect(twoTree[0].depth).toBe(0);
    expect(twoTree[0].children).toHaveLength(1);
    expect(twoTree[0].children[0].depth).toBe(1);
    expect(twoTree[0].children[0].children).toEqual([]);

    const threeCycle = [
      makeTag(10, 'X', 20),
      makeTag(20, 'Y', 30),
      makeTag(30, 'Z', 10),
    ];
    const threeTree = buildTagTree(threeCycle);
    const threeFlat = flattenTree(threeTree);
    expect(threeFlat).toEqual([
      { id: 10, depth: 0 },
      { id: 30, depth: 1 },
      { id: 20, depth: 2 },
    ]);

    const selfParent = [
      makeTag(5, 'Self', 5),
      makeTag(6, 'ChildOfSelf', 5),
    ];
    const selfTree = buildTagTree(selfParent);
    expect(flattenTree(selfTree)).toEqual([
      { id: 5, depth: 0 },
      { id: 6, depth: 1 },
    ]);
  });

  it('breaks cycles at an actual cycle node when non-cycle children appear earlier in input order (no duplicate root/child)', () => {
    // Regression: C (parent=A) appears before cycle A<->B, and B sorts before C.
    // Previously C was erroneously pushed to roots AND remained under B -> A -> C.
    const tags = [
      makeTag(3, 'C_ChildOfA', 1, { sort_order: 2 }),
      makeTag(2, 'B_Cycle', 1, { sort_order: 0 }),
      makeTag(1, 'A_Cycle', 2, { sort_order: 1 }),
      makeTag(4, 'D_GrandChildOfC', 3, { sort_order: 3 }),
    ];

    const tree = buildTagTree(tags);
    const flat = flattenTree(tree);
    expect(flat.map((x) => x.id).sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
    expect(new Set(flat.map((x) => x.id)).size).toBe(4);

    // Cycle is broken at A (root), preserving C under A and D under C
    expect(tree).toHaveLength(1);
    expect(tree[0].id).toBe(1);
    expect(tree[0].depth).toBe(0);
    expect(tree[0].children.map((c) => ({ id: c.id, depth: c.depth }))).toEqual([
      { id: 2, depth: 1 },
      { id: 3, depth: 1 },
    ]);
    const nodeC = tree[0].children.find((c) => c.id === 3)!;
    expect(nodeC.children.map((c) => ({ id: c.id, depth: c.depth }))).toEqual([
      { id: 4, depth: 2 },
    ]);
  });

  it('handles multiple disjoint cycles, orphan parent_ids, duplicate IDs, and 25-level deep nesting', () => {
    const mixed = [
      makeTag(1, 'Root', null, { sort_order: 0 }),
      makeTag(2, 'Orphan', 9999, { sort_order: 1 }),
      makeTag(3, 'OrphanChild', 2, { sort_order: 0 }),
      makeTag(4, 'Cycle1A', 5, { sort_order: 2 }),
      makeTag(5, 'Cycle1B', 4, { sort_order: 3 }),
      makeTag(6, 'Cycle2A', 7, { sort_order: 4 }),
      makeTag(7, 'Cycle2B', 6, { sort_order: 5 }),
      // Duplicate ID should not duplicate node in tree
      makeTag(1, 'RootUpdated', null, { sort_order: 0 }),
    ];
    const mixedTree = buildTagTree(mixed);
    const mixedFlat = flattenTree(mixedTree);
    expect(mixedFlat.map((x) => x.id).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(mixedTree.find((n) => n.id === 1)?.name).toBe('RootUpdated');
    expect(mixedTree.find((n) => n.id === 2)?.children.map((c) => c.id)).toEqual([3]);

    // 25 levels deep
    const deepTags: TagItem[] = [];
    for (let i = 1; i <= 25; i++) {
      deepTags.push(makeTag(i, `Level_${i}`, i === 1 ? null : i - 1));
    }
    const deepTree = buildTagTree(deepTags);
    const deepFlat = flattenTree(deepTree);
    expect(deepFlat).toHaveLength(25);
    expect(deepFlat[0]).toEqual({ id: 1, depth: 0 });
    expect(deepFlat[24]).toEqual({ id: 25, depth: 24 });
  });

  it('sorts tag nodes across all sort_rule modes, pin_position bands, numeric natural order, and locales', () => {
    const baseNodes: TagTreeNode[] = [
      { ...makeTag(1, 'Item 10', 100, { sort_order: 3, recursive_count: 20 }), children: [], depth: 1 },
      { ...makeTag(2, 'Item 2', 100, { sort_order: 1, recursive_count: 20 }), children: [], depth: 1 },
      { ...makeTag(3, 'Top B', 100, { sort_order: 2, recursive_count: 1, pin_position: 'top' }), children: [], depth: 1 },
      { ...makeTag(4, 'Top A', 100, { sort_order: 1, recursive_count: 50, pin_position: 'top' }), children: [], depth: 1 },
      { ...makeTag(5, 'Bottom Z', 100, { sort_order: 1, recursive_count: 100, pin_position: 'bottom' }), children: [], depth: 1 },
      { ...makeTag(6, 'Item 1', 100, { sort_order: 1, recursive_count: 5 }), children: [], depth: 1 },
    ];

    // manual: top (4,3), normal sorted by sort_order then numeric name (6,2,1), bottom (5)
    expect(sortTagNodes(baseNodes, 'manual', undefined, 'en').map((n) => n.id)).toEqual([4, 3, 6, 2, 1, 5]);

    // name-asc: numeric natural collation
    expect(sortTagNodes(baseNodes, 'name-asc', undefined, 'en').map((n) => n.id)).toEqual([4, 3, 6, 2, 1, 5]);

    // name-desc
    expect(sortTagNodes(baseNodes, 'name-desc', undefined, 'en').map((n) => n.id)).toEqual([3, 4, 1, 2, 6, 5]);

    // count-desc: ties broken by name-asc (Item 2 before Item 10)
    expect(sortTagNodes(baseNodes, 'count-desc', undefined, 'en').map((n) => n.id)).toEqual([4, 3, 2, 1, 6, 5]);

    // count-asc: ties broken by name-asc
    expect(sortTagNodes(baseNodes, 'count-asc', undefined, 'en').map((n) => n.id)).toEqual([3, 4, 6, 2, 1, 5]);

    // frozen sortCountOverrides overrides live recursive_count
    const overrides = new Map<number, number>([
      [1, 99],
      [2, 1],
      [6, 50],
    ]);
    expect(sortTagNodes(baseNodes, 'count-desc', overrides, 'ja').map((n) => n.id)).toEqual([
      4, 3, 1, 6, 2, 5,
    ]);

    // Japanese kana collation in buildTagTree
    const jaTags = [
      makeTag(10, 'Root', null, { sort_rule: 'name-asc' }),
      makeTag(11, 'うさぎ', 10),
      makeTag(12, 'あり', 10),
      makeTag(13, 'いぬ', 10),
    ];
    expect(buildTagTree(jaTags, { locale: 'ja' })[0].children.map((c) => c.id)).toEqual([12, 13, 11]);
  });

  it('evaluates shouldShowUnclassifiedBadge across all boolean/numeric edge cases', () => {
    expect(
      shouldShowUnclassifiedBadge({
        hasChildren: true,
        isCategoryFolder: false,
        hideUnclassifiedBadge: false,
        directCount: 1,
        isActiveParentUnclassified: false,
      })
    ).toBe(true);
    expect(
      shouldShowUnclassifiedBadge({
        hasChildren: true,
        isCategoryFolder: false,
        hideUnclassifiedBadge: true,
        directCount: 10,
        isActiveParentUnclassified: true,
      })
    ).toBe(false);
    expect(
      shouldShowUnclassifiedBadge({
        hasChildren: true,
        isCategoryFolder: false,
        hideUnclassifiedBadge: 0,
        directCount: undefined,
        isActiveParentUnclassified: false,
      })
    ).toBe(false);
  });

  it('syncs frozen counts immutably and checks pending count sort differences respecting pin bands & locale', () => {
    const roSnapshot: ReadonlyMap<number, number> = new Map([[1, 10]]);
    const tags = [
      makeTag(1, 'Parent', null, { sort_rule: 'count-desc' }),
      makeTag(2, 'PinnedTop', 1, { pin_position: 'top', recursive_count: 1 }),
      makeTag(3, 'NormalA', 1, { recursive_count: 10 }),
      makeTag(4, 'NormalB', 1, { recursive_count: 5 }),
    ];

    const synced = syncFrozenTagSortCounts(roSnapshot, tags);
    expect(synced.get(1)).toBe(10);
    expect(synced.get(2)).toBe(1);
    expect(synced.get(3)).toBe(10);
    expect(synced.get(4)).toBe(5);
    expect(syncFrozenTagSortCounts(synced, tags)).toBe(synced);

    // PinnedTop is overtaken by NormalA in count, but pin_position keeps PinnedTop first -> no order diff
    const raisedPinned = tags.map((t) => (t.id === 2 ? { ...t, recursive_count: 100 } : t));
    expect(hasPendingCountSortDifference(raisedPinned, synced, 'en')).toBe(false);

    // NormalB overtakes NormalA -> order diff detected
    const swappedNormals = tags.map((t) => (t.id === 4 ? { ...t, recursive_count: 25 } : t));
    expect(hasPendingCountSortDifference(swappedNormals, synced, 'en')).toBe(true);

    // Empty / undefined overrides -> false
    expect(hasPendingCountSortDifference(swappedNormals, undefined)).toBe(false);
    expect(hasPendingCountSortDifference(swappedNormals, new Map())).toBe(false);
  });
});

describe('useTagManager.ts — history cap, cycle checks, delete keepChildren/cascade, undo & batch color', () => {
  it('caps undo history at MAX_TAG_UNDO_HISTORY (20) and pops top matching action cleanly on rollback', () => {
    let history: TagAction[] = [];
    for (let i = 1; i <= 25; i++) {
      history = pushTagHistory(history, {
        type: 'RENAME',
        tagId: i,
        oldName: `old_${i}`,
        newName: `new_${i}`,
      });
    }
    expect(history).toHaveLength(MAX_TAG_UNDO_HISTORY);
    expect((history[0] as Extract<TagAction, { type: 'RENAME' }>).tagId).toBe(6);
    expect((history[history.length - 1] as Extract<TagAction, { type: 'RENAME' }>).tagId).toBe(25);

    const top = history[history.length - 1];
    const notTop = history[0];
    expect(popTopMatchingTagAction(history, notTop)).toHaveLength(20);
    const popped = popTopMatchingTagAction(history, top);
    expect(popped).toHaveLength(19);
    expect((popped[popped.length - 1] as Extract<TagAction, { type: 'RENAME' }>).tagId).toBe(24);
  });

  it('detects direct, deep, self-parent, and batch reorder cycles without looping on pre-existing cycles', () => {
    const tags = [
      makeTag(1, 'Root', null),
      makeTag(2, 'Child', 1),
      makeTag(3, 'GrandChild', 2),
      makeTag(4, 'Sibling', null),
      // Pre-existing corrupted cycle elsewhere
      makeTag(90, 'CorruptA', 91),
      makeTag(91, 'CorruptB', 90),
    ];

    expect(wouldCreateTagCycle(tags, 1, null)).toBe(false);
    expect(wouldCreateTagCycle(tags, 1, 1)).toBe(true);
    expect(wouldCreateTagCycle(tags, 1, 2)).toBe(true);
    expect(wouldCreateTagCycle(tags, 1, 3)).toBe(true);
    expect(wouldCreateTagCycle(tags, 1, 4)).toBe(false);
    expect(wouldCreateTagCycle(tags, 3, 4)).toBe(false);
    // Moving under a pre-existing cycle detects cycle safely and terminates
    expect(wouldCreateTagCycle(tags, 4, 90)).toBe(true);

    // Batch reorder checks
    expect(wouldReorderCreateTagCycle(tags, [{ id: 1, parent_id: 1 }])).toBe(true);
    expect(
      wouldReorderCreateTagCycle(tags, [
        { id: 1, parent_id: 4 },
        { id: 4, parent_id: 1 },
      ])
    ).toBe(true);
    expect(
      wouldReorderCreateTagCycle(tags, [
        { id: 3, parent_id: 1 },
        { id: 2, parent_id: 3 },
      ])
    ).toBe(false);
    expect(
      wouldReorderCreateTagCycle(tags, [
        { id: 1, parent_id: null },
        { id: 4, parent_id: null },
      ])
    ).toBe(false);
  });

  it('plans delete with keepChildren=true (promotes children) and keepChildren=false (cascade, cycle-safe)', () => {
    const tags = [
      makeTag(1, 'GrandParent', null),
      makeTag(2, 'Parent', 1),
      makeTag(3, 'ChildA', 2),
      makeTag(4, 'GrandChildA1', 3),
      makeTag(5, 'Other', null),
      // Unrelated cycle must never hang keepChildren=false
      makeTag(80, 'Cyc1', 81),
      makeTag(81, 'Cyc2', 80),
    ];

    // keepChildren = true
    const keepPlan = planTagDelete(tags, tags[1], true);
    expect(keepPlan.deletedChildIds).toBeNull();
    expect(keepPlan.actionItem.affectedChildren).toEqual([{ id: 3, oldParentId: 2 }]);
    expect(keepPlan.nextTags.find((t) => t.id === 2)).toBeUndefined();
    expect(keepPlan.nextTags.find((t) => t.id === 3)?.parent_id).toBe(1);
    expect(keepPlan.nextTags.find((t) => t.id === 4)?.parent_id).toBe(3);

    // Undo keepChildren = true restores Parent and re-attaches ChildA to Parent
    const restoredKeep = applyTagUndoToState(keepPlan.nextTags, keepPlan.actionItem);
    expect(restoredKeep.find((t) => t.id === 2)?.parent_id).toBe(1);
    expect(restoredKeep.find((t) => t.id === 3)?.parent_id).toBe(2);

    // keepChildren = false (cascade)
    const cascadePlan = planTagDelete(tags, tags[1], false);
    expect(Array.from(cascadePlan.deletedChildIds ?? []).sort()).toEqual([3, 4]);
    expect(cascadePlan.nextTags.map((t) => t.id).sort((a, b) => a - b)).toEqual([1, 5, 80, 81]);

    // Undo keepChildren = false restores Parent + ChildA + GrandChildA1 cleanly without duplicates
    const restoredCascade = applyTagUndoToState(cascadePlan.nextTags, cascadePlan.actionItem);
    expect(restoredCascade.map((t) => t.id).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 80, 81]);

    // orderTagsParentFirst ensures ChildA precedes GrandChildA1 for sequential backend restore
    const shuffled = [tags[3], tags[2]];
    expect(orderTagsParentFirst(shuffled).map((t) => t.id)).toEqual([3, 4]);
  });

  it('applies undo cleanly for MOVE, RENAME, REORDER, and BATCH_COLOR actions', () => {
    const initial = [
      makeTag(1, 'Alpha', null, { sort_order: 10, color: '#111111' }),
      makeTag(2, 'Beta', 1, { sort_order: 20, color: '#222222' }),
    ];

    const moved = initial.map((t) => (t.id === 2 ? { ...t, parent_id: null, sort_order: 99 } : t));
    const afterMoveUndo = applyTagUndoToState(moved, {
      type: 'MOVE',
      tagId: 2,
      oldParentId: 1,
      newParentId: null,
      oldSortOrder: 20,
      newSortOrder: 99,
    });
    expect(afterMoveUndo.find((t) => t.id === 2)).toMatchObject({ parent_id: 1, sort_order: 20 });

    const renamed = initial.map((t) => (t.id === 1 ? { ...t, name: 'Gamma' } : t));
    const afterRenameUndo = applyTagUndoToState(renamed, {
      type: 'RENAME',
      tagId: 1,
      oldName: 'Alpha',
      newName: 'Gamma',
    });
    expect(afterRenameUndo.find((t) => t.id === 1)?.name).toBe('Alpha');

    const reordered = initial.map((t) =>
      t.id === 1 ? { ...t, sort_order: 2 } : { ...t, parent_id: null, sort_order: 1 }
    );
    const afterReorderUndo = applyTagUndoToState(reordered, {
      type: 'REORDER',
      updates: [
        { id: 1, oldParentId: null, newParentId: null, oldSortOrder: 10, newSortOrder: 2 },
        { id: 2, oldParentId: 1, newParentId: null, oldSortOrder: 20, newSortOrder: 1 },
      ],
    });
    expect(afterReorderUndo.find((t) => t.id === 1)?.sort_order).toBe(10);
    expect(afterReorderUndo.find((t) => t.id === 2)).toMatchObject({ parent_id: 1, sort_order: 20 });

    const recolored = initial.map((t) => ({ ...t, color: '#ff00aa' }));
    const afterColorUndo = applyTagUndoToState(recolored, {
      type: 'BATCH_COLOR',
      updates: [
        { id: 1, oldColor: '#111111', newColor: '#ff00aa' },
        { id: 2, oldColor: '#222222', newColor: '#ff00aa' },
      ],
    });
    expect(afterColorUndo.map((t) => t.color)).toEqual(['#111111', '#222222']);
  });

  it('validates and expands planBatchColorUpdate (hex validation, dedup, descendants, cycle safety)', () => {
    const tags = [
      makeTag(1, 'Root', null, { color: '#111111' }),
      makeTag(2, 'Child', 1, { color: '' }),
      makeTag(3, 'GrandChild', 2, { color: '#333333' }),
      makeTag(4, 'CycleA', 5, { color: '#444444' }),
      makeTag(5, 'CycleB', 4, { color: '#555555' }),
    ];

    expect(planBatchColorUpdate(tags, [1], 'not-a-color', false)).toBeNull();
    expect(planBatchColorUpdate(tags, [0, -1, 1.5], '#fff', false)).toBeNull();
    expect(planBatchColorUpdate(tags, [999], '#fff', false)).toBeNull();

    const directOnly = planBatchColorUpdate(tags, [1, 1, -2], ' #abc ', false)!;
    expect(directOnly.cleanColor).toBe('#abc');
    expect(directOnly.seedIds).toEqual([1]);
    expect(directOnly.historyUpdates).toEqual([
      { id: 1, oldColor: '#111111', newColor: '#abc' },
    ]);

    const withDesc = planBatchColorUpdate(tags, [1], '#00ff00', true)!;
    expect(withDesc.historyUpdates.map((u) => u.id)).toEqual([1, 2, 3]);
    // Empty oldColor falls back to default '#3b82f6'
    expect(withDesc.historyUpdates.find((u) => u.id === 2)?.oldColor).toBe('#3b82f6');

    // Cycle-safe descendant expansion
    expect(Array.from(collectDescendantTagIds(tags, [4]))).toEqual([5]);
  });
});

describe('useFileTagBatchActions.ts — hierarchy traversal, optimistic batch transitions & count deltas', () => {
  const tags: TagItem[] = [
    makeTag(1, 'Root', null, { direct_count: 5, recursive_count: 10 }),
    makeTag(2, 'Mid', 1, { direct_count: 3, recursive_count: 5 }),
    makeTag(3, 'Leaf', 2, { direct_count: 2, recursive_count: 2 }),
    makeTag(4, 'Other', null, { direct_count: 1, recursive_count: 1 }),
    makeTag(50, 'Self', 50),
    makeTag(60, 'CycA', 61),
    makeTag(61, 'CycB', 60),
  ];
  const tagMap = new Map(tags.map((t) => [t.id, t]));
  const childrenByParentMap = buildTagChildrenByParentMap(tags);

  it('traverses strict ancestors and strict descendants safely across deep chains, self-parents, and cycles', () => {
    expect(Array.from(getStrictAncestorTagIdsFromMap(tagMap, 3)).sort()).toEqual([1, 2]);
    expect(Array.from(getStrictDescendantTagIdsFromMap(childrenByParentMap, 1)).sort()).toEqual([2, 3]);
    expect(Array.from(getStrictAncestorTagIdsFromMap(tagMap, 50))).toEqual([]);
    expect(Array.from(getStrictDescendantTagIdsFromMap(childrenByParentMap, 50))).toEqual([]);
    expect(Array.from(getStrictAncestorTagIdsFromMap(tagMap, 60))).toEqual([61]);
    expect(Array.from(getStrictDescendantTagIdsFromMap(childrenByParentMap, 60))).toEqual([61]);
  });

  it('applies hierarchical batch add (ancestor auto-removal + descendant skip) and pins selected items on filter eviction', () => {
    // Query: untaggedOnly = true -> adding a tag makes files fail the filter!
    const untaggedMatcher = buildGalleryFilterMatcher(
      { ...DEFAULT_QUERY, untaggedOnly: true },
      tags
    );
    const f1 = makeMediaFile(101, { tags: [makeBadge(1, 'Root', null)] }); // has ancestor -> auto-removed
    const f2 = makeMediaFile(102, { tags: [makeBadge(3, 'Leaf', 2)] }); // has descendant of Mid -> skipped
    const f3 = makeMediaFile(103, { tags: [] }); // untagged, NOT selected -> evicted when Mid added
    const f4 = makeMediaFile(104, { tags: [] }); // untagged, SELECTED -> pinned despite filter mismatch

    const result = computeOptimisticTagBatchTransition({
      files: [f1, f2, f3, f4],
      aiSearchRawMatches: null,
      displayFiles: [f1, f2, f3, f4],
      previewFile: null,
      fileIds: [101, 102, 103, 104],
      tagId: 2, // Mid
      action: 'add',
      tagMap,
      childrenByParentMap,
      baseQueryMatcher: untaggedMatcher,
      activeGalleryFilterMatcher: untaggedMatcher,
      selectedIds: new Set([101, 102, 104]),
    });

    expect(result.addedCount).toBe(3); // f1, f3, f4
    expect(result.skippedCount).toBe(1); // f2
    expect(Array.from(result.removedAncestorIds)).toEqual([1]);
    expect(result.removedFromFilesCount).toBe(1); // only unselected f3 evicted
    expect(Array.from(result.removedIdSet)).toEqual([103]);
    expect(result.nextFiles.map((f) => f.id)).toEqual([101, 102, 104]);
    // f1 had Root auto-removed and Mid added
    expect(result.nextFiles.find((f) => f.id === 101)?.tags.map((x) => x.id)).toEqual([2]);
    // f2 kept Leaf untouched
    expect(result.nextFiles.find((f) => f.id === 102)?.tags.map((x) => x.id)).toEqual([3]);
  });

  it('auto-advances previewFile forward, backward, and exhausts to null when filtered out in Lightbox', () => {
    const untaggedMatcher = buildGalleryFilterMatcher(
      { ...DEFAULT_QUERY, untaggedOnly: true },
      tags
    );
    const f1 = makeMediaFile(1, { tags: [] });
    const f2 = makeMediaFile(2, { tags: [] });
    const f3 = makeMediaFile(3, { tags: [] });

    // Middle item evicted -> advances forward to f3
    const forward = computeOptimisticTagBatchTransition({
      files: [f1, f2, f3],
      aiSearchRawMatches: null,
      displayFiles: [f1, f2, f3],
      previewFile: f2,
      fileIds: [2],
      tagId: 4,
      action: 'add',
      tagMap,
      childrenByParentMap,
      baseQueryMatcher: untaggedMatcher,
      activeGalleryFilterMatcher: untaggedMatcher,
      selectedIds: new Set(),
    });
    expect(forward.previewAction).toBe('advance');
    expect(forward.nextPreviewFile?.id).toBe(3);
    expect(forward.previewExhausted).toBe(false);

    // Last item evicted -> falls back backward to f2
    const backward = computeOptimisticTagBatchTransition({
      files: [f1, f2, f3],
      aiSearchRawMatches: null,
      displayFiles: [f1, f2, f3],
      previewFile: f3,
      fileIds: [3],
      tagId: 4,
      action: 'add',
      tagMap,
      childrenByParentMap,
      baseQueryMatcher: untaggedMatcher,
      activeGalleryFilterMatcher: untaggedMatcher,
      selectedIds: new Set(),
    });
    expect(backward.previewAction).toBe('advance');
    expect(backward.nextPreviewFile?.id).toBe(2);
    expect(backward.previewExhausted).toBe(false);

    // Only remaining item evicted -> null + previewExhausted
    const exhausted = computeOptimisticTagBatchTransition({
      files: [f1],
      aiSearchRawMatches: null,
      displayFiles: [f1],
      previewFile: f1,
      fileIds: [1],
      tagId: 4,
      action: 'add',
      tagMap,
      childrenByParentMap,
      baseQueryMatcher: untaggedMatcher,
      activeGalleryFilterMatcher: untaggedMatcher,
      selectedIds: new Set(),
    });
    expect(exhausted.previewAction).toBe('advance');
    expect(exhausted.nextPreviewFile).toBeNull();
    expect(exhausted.previewExhausted).toBe(true);
  });

  it('accounts for addedCount, skippedCount, and removedAncestorIds for non-cover stack member in Lightbox', () => {
    // Regression: when previewFile is a non-cover member of an expanded stack, it is NOT in collapsed `files`
    const allMatcher = buildGalleryFilterMatcher(DEFAULT_QUERY, tags);
    const coverFile = makeMediaFile(200, { stack_id: 9, is_stack_cover: 1 });
    const stackPageWithDescendant = makeMediaFile(201, {
      stack_id: 9,
      is_stack_cover: 0,
      tags: [makeBadge(3, 'Leaf', 2)],
    });

    const skippedRes = computeOptimisticTagBatchTransition({
      files: [coverFile],
      aiSearchRawMatches: null,
      displayFiles: [coverFile],
      previewFile: stackPageWithDescendant,
      fileIds: [201],
      tagId: 1, // Root (ancestor of Leaf) -> must be skipped!
      action: 'add',
      tagMap,
      childrenByParentMap,
      baseQueryMatcher: allMatcher,
      activeGalleryFilterMatcher: allMatcher,
      selectedIds: new Set(),
    });
    expect(skippedRes.processedCount).toBe(1);
    expect(skippedRes.skippedCount).toBe(1);
    expect(skippedRes.addedCount).toBe(0);
    expect(skippedRes.nextPreviewFile?.tags.map((x) => x.id)).toEqual([3]);

    const stackPageWithAncestor = makeMediaFile(202, {
      stack_id: 9,
      is_stack_cover: 0,
      tags: [makeBadge(1, 'Root', null)],
    });
    const promotedRes = computeOptimisticTagBatchTransition({
      files: [coverFile],
      aiSearchRawMatches: null,
      displayFiles: [coverFile],
      previewFile: stackPageWithAncestor,
      fileIds: [202],
      tagId: 3, // Leaf -> must auto-remove Root
      action: 'add',
      tagMap,
      childrenByParentMap,
      baseQueryMatcher: allMatcher,
      activeGalleryFilterMatcher: allMatcher,
      selectedIds: new Set(),
    });
    expect(promotedRes.processedCount).toBe(1);
    expect(promotedRes.addedCount).toBe(1);
    expect(Array.from(promotedRes.removedAncestorIds)).toEqual([1]);
    expect(promotedRes.nextPreviewFile?.tags.map((x) => x.id)).toEqual([3]);
  });

  it('merges live files into AI view without double-counting and updates selection & tag count deltas safely', () => {
    const baseMatcher = buildGalleryFilterMatcher(DEFAULT_QUERY, tags);
    const aiMatcher = buildGalleryFilterMatcher(DEFAULT_QUERY, tags, {
      active: true,
      untaggedOnly: false,
      includeAlreadyTagged: false,
      matchedTagIds: [2],
      explicitNegativeTagIds: [],
    });

    const f1 = makeMediaFile(301, { tags: [makeBadge(1, 'Root', null)] });
    const aiHit1: AiSimilarMatchItem = { ...makeMediaFile(301, { tags: [] }), similarity: 0.91 };
    const aiHit2: AiSimilarMatchItem = { ...makeMediaFile(302, { tags: [] }), similarity: 0.85 };

    const aiRes = computeOptimisticTagBatchTransition({
      files: [f1],
      aiSearchRawMatches: [aiHit1, aiHit2],
      displayFiles: [aiHit1, aiHit2],
      previewFile: aiHit1,
      fileIds: [301, 302],
      tagId: 2,
      action: 'add',
      tagMap,
      childrenByParentMap,
      baseQueryMatcher: baseMatcher,
      activeGalleryFilterMatcher: aiMatcher,
      selectedIds: new Set(),
    });

    // 301 is in both `files` and `aiSearchRawMatches` -> counted ONCE, total addedCount = 2
    expect(aiRes.addedCount).toBe(2);
    expect(aiRes.processedCount).toBe(2);
    // Both hits now match `matchedTagIds: [2]` with includeAlreadyTagged=false -> evicted from AI matches
    expect(aiRes.nextAiMatches).toEqual([]);
    expect(aiRes.previewAction).toBe('advance');
    expect(aiRes.nextPreviewFile).toBeNull();
    expect(aiRes.previewExhausted).toBe(true);

    // Selection removal edge cases
    const selSame = computeNextSelectionAfterRemoval(new Set([1, 2]), new Set([9]), 2);
    expect(selSame.changed).toBe(false);
    const selShift = computeNextSelectionAfterRemoval(new Set([1, 2, 3]), new Set([3]), 3);
    expect(selShift.changed).toBe(true);
    expect(Array.from(selShift.nextSelectedIds)).toEqual([1, 2]);
    expect(selShift.nextLastSelectedId).toBe(2);
    const selEmpty = computeNextSelectionAfterRemoval(new Set([1]), new Set([1]), 1);
    expect(selEmpty.nextSelectedIds.size).toBe(0);
    expect(selEmpty.nextLastSelectedId).toBeNull();

    // Tag count delta clamping & idempotent guard
    const afterAdd = applySingleFileTagCountDelta(tags, {
      tagId: 3,
      action: 'add',
      removedAncestorIds: new Set([1]),
      shouldAdjustTargetCount: true,
    });
    expect(afterAdd.find((t) => t.id === 3)).toMatchObject({ direct_count: 3, recursive_count: 3 });
    // Ancestor direct_count decremented while recursive_count stays intact
    expect(afterAdd.find((t) => t.id === 1)).toMatchObject({ direct_count: 4, recursive_count: 10 });

    // Idempotent guard: shouldAdjustTargetCount=false avoids double-counting
    const noOp = applySingleFileTagCountDelta(tags, {
      tagId: 3,
      action: 'add',
      removedAncestorIds: new Set(),
      shouldAdjustTargetCount: false,
    });
    expect(noOp.find((t) => t.id === 3)).toMatchObject({ direct_count: 2, recursive_count: 2 });

    // Remove clamps at 0
    const zeroTag = [makeTag(9, 'Zero', null, { direct_count: 0, recursive_count: 0 })];
    const clamped = applySingleFileTagCountDelta(zeroTag, {
      tagId: 9,
      action: 'remove',
      removedAncestorIds: new Set(),
      shouldAdjustTargetCount: true,
    });
    expect(clamped[0]).toMatchObject({ direct_count: 0, recursive_count: 0 });
  });
});

describe('useStackOperations.ts — validation, create/dissolve/update/remove & collapse invariants', () => {
  it('normalizes create-stack file IDs (dedups in order, rejects non-positive/non-integer values)', () => {
    expect(normalizeCreateStackFileIds([10, 20, 10, 0, -5, 3.5, Number.NaN, 30])).toEqual([
      10, 20, 30,
    ]);
    expect(normalizeCreateStackFileIds([1, 1])).toEqual([1]);
    expect(normalizeCreateStackFileIds([])).toEqual([]);
  });

  it('collects unique target stack IDs only for selected stacked files', () => {
    const files = [
      makeMediaFile(1, { stack_id: 100 }),
      makeMediaFile(2, { stack_id: 100 }),
      makeMediaFile(3, { stack_id: null }),
      makeMediaFile(4, { stack_id: 200 }),
      makeMediaFile(5, { stack_id: 300 }),
    ];
    expect(Array.from(collectTargetStackIdsForFiles(files, [1, 2, 3, 4])).sort()).toEqual([
      100, 200,
    ]);
    expect(collectTargetStackIdsForFiles(files, [3]).size).toBe(0);
  });

  it('applies created stacks cleanly in collapsed & expanded modes, respecting server-chosen cover and merged members', () => {
    const prev = [
      makeMediaFile(1),
      makeMediaFile(2),
      makeMediaFile(3, { stack_id: 50 }),
      makeMediaFile(4),
    ];
    // Server merged 1, 2, and existing stack member 3, electing 2 as cover
    const serverFiles = [
      makeMediaFile(2, { stack_id: 77, stack_order: 0, is_stack_cover: 1 }),
      makeMediaFile(1, { stack_id: 77, stack_order: 1, is_stack_cover: 0 }),
      makeMediaFile(3, { stack_id: 77, stack_order: 2, is_stack_cover: 0 }),
    ];

    const collapsed = applyCreatedStackToFiles(prev, [1, 2], 1, serverFiles, true);
    expect(collapsed.map((f) => f.id)).toEqual([2, 4]);
    expect(collapsed[0]).toMatchObject({ stack_id: 77, is_stack_cover: 1, stack_count: 3 });

    const expanded = applyCreatedStackToFiles(prev, [1, 2], 1, serverFiles, false);
    expect(expanded.map((f) => f.id)).toEqual([1, 2, 3, 4]);
    expect(expanded.filter((f) => f.stack_id === 77).every((f) => f.stack_count === 3)).toBe(true);
  });

  it('handles stack updates for cover swap, newly added standalone dedup, and empty auto-dissolved stack safely', () => {
    // Regression 1: empty updatedFiles (e.g. 2->1 auto-dissolve) must NOT spread undefined or lose id
    const prevWithStack = [
      makeMediaFile(10, { stack_id: 5, is_stack_cover: 1, stack_count: 2 }),
      makeMediaFile(20, { stack_id: 6, is_stack_cover: 1, stack_count: 3 }),
    ];
    const afterEmpty = applyUpdatedStackToFiles(prevWithStack, 5, [], true);
    expect(afterEmpty).toHaveLength(2);
    expect(afterEmpty[0]).toMatchObject({
      id: 10,
      stack_id: null,
      stack_order: 0,
      is_stack_cover: 0,
      stack_count: undefined,
    });
    expect(afterEmpty[1].stack_id).toBe(6);

    // Regression 2: adding standalone file 30 into stack 5 in collapsed mode must NOT emit duplicate cover rows
    const prevBeforeAdd = [
      makeMediaFile(10, { stack_id: 5, is_stack_cover: 1, stack_count: 2 }),
      makeMediaFile(30, { stack_id: null }),
      makeMediaFile(40, { stack_id: null }),
    ];
    const updatedAfterAdd = [
      makeMediaFile(30, { stack_id: 5, stack_order: 0, is_stack_cover: 1 }),
      makeMediaFile(10, { stack_id: 5, stack_order: 1, is_stack_cover: 0 }),
      makeMediaFile(11, { stack_id: 5, stack_order: 2, is_stack_cover: 0 }),
    ];
    const collapsedAfterAdd = applyUpdatedStackToFiles(prevBeforeAdd, 5, updatedAfterAdd, true);
    expect(collapsedAfterAdd.map((f) => f.id)).toEqual([30, 40]);
    expect(collapsedAfterAdd[0]).toMatchObject({ stack_id: 5, is_stack_cover: 1, stack_count: 3 });

    // Single auto-dissolved file in updatedFiles drops stack_count badge
    const singleDissolved = applyUpdatedStackToFiles(
      prevWithStack,
      5,
      [makeMediaFile(10, { stack_id: null, stack_order: 0, is_stack_cover: 0 })],
      true
    );
    expect(singleDissolved[0]).toMatchObject({ id: 10, stack_id: null, stack_count: undefined });
  });

  it('dissolves targeted stacks and removes single items cleanly in both collapsed and expanded modes', () => {
    const expandedPrev = [
      makeMediaFile(1, { stack_id: 10, stack_order: 0, is_stack_cover: 1, stack_count: 3 }),
      makeMediaFile(2, { stack_id: 10, stack_order: 1, is_stack_cover: 0, stack_count: 3 }),
      makeMediaFile(3, { stack_id: 10, stack_order: 2, is_stack_cover: 0, stack_count: 3 }),
      makeMediaFile(4, { stack_id: 20, stack_order: 0, is_stack_cover: 1, stack_count: 2 }),
    ];

    const dissolved = applyDissolvedStacksToFiles(expandedPrev, new Set([10]));
    expect(dissolved.slice(0, 3).every((f) => f.stack_id === null && f.stack_count === undefined)).toBe(true);
    expect(dissolved[3]).toMatchObject({ stack_id: 20, stack_count: 2 });

    // Remove item 2 from stack 10 in expanded mode
    const remaining = [
      makeMediaFile(1, { stack_id: 10, stack_order: 0, is_stack_cover: 1 }),
      makeMediaFile(3, { stack_id: 10, stack_order: 1, is_stack_cover: 0 }),
    ];
    const afterRemove = applyStackItemRemovedToFiles(expandedPrev, 10, 2, remaining, false);
    expect(afterRemove.find((f) => f.id === 2)).toMatchObject({
      stack_id: null,
      stack_order: 0,
      is_stack_cover: 0,
      stack_count: undefined,
    });
    expect(afterRemove.find((f) => f.id === 1)?.stack_count).toBe(2);
    expect(afterRemove.find((f) => f.id === 3)?.stack_count).toBe(2);

    // Remove cover from 2-item collapsed stack resulting in empty remainingFiles (auto-dissolve)
    const collapsedTwo = [
      makeMediaFile(1, { stack_id: 10, stack_order: 0, is_stack_cover: 1, stack_count: 2 }),
    ];
    const afterAutoDissolve = applyStackItemRemovedToFiles(collapsedTwo, 10, 1, [], true);
    expect(afterAutoDissolve).toEqual([
      expect.objectContaining({
        id: 1,
        stack_id: null,
        stack_order: 0,
        is_stack_cover: 0,
        stack_count: undefined,
      }),
    ]);
  });
});
