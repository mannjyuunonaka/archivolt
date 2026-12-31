import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AiHubModal, type AiHubModalProps, type AiHubTab } from '../components/modals/AiHubModal.tsx';
import {
  buildReviewQueueSearchParams,
  buildTagParentLookupMaps,
  collectTagAncestorsAndDescendants,
  computeNextSelectedAfterRemoval,
  computeNextSelectedAfterStay,
  computeReviewSummaryStats,
  filterTagTreeByName,
  formatConflictPairText,
  getReviewBadgeState,
  getReviewEmptyStateKey,
  getReviewMarkNotificationKey,
  getReviewThumbUrl,
  getTagNodeCount,
  shouldRemoveItemAfterReviewMark,
  toggleIdInSet,
} from '../components/modals/aiHub/aiHubHelpers.ts';
import type { AiReviewConflictPair, AiReviewSummary } from '../components/modals/aiHub/types.ts';
import type { TagItem, TagTreeNode } from '../types.ts';

const MODALS_DIR = path.resolve(__dirname, '../components/modals');
const AI_HUB_DIR = path.join(MODALS_DIR, 'aiHub');

function makeTagNode(
  id: number,
  name: string,
  children: TagTreeNode[] = [],
  extras: Partial<TagTreeNode> = {}
): TagTreeNode {
  return {
    id,
    name,
    color: '#3b82f6',
    parent_id: null,
    sort_order: 0,
    depth: 0,
    children,
    ...extras,
  } as TagTreeNode;
}

describe('AiHubModal modularization', () => {
  describe('public exports and container structure', () => {
    it('exports AiHubModal component and preserves AiHubTab / AiHubModalProps types', () => {
      expect(AiHubModal).toBeDefined();
      const tab: AiHubTab = 'review';
      const props: AiHubModalProps = {
        isOpen: false,
        onClose: () => {},
        initialTab: tab,
        tags: [],
      };
      expect(props.initialTab).toBe('review');

      const modalSource = fs.readFileSync(path.join(MODALS_DIR, 'AiHubModal.tsx'), 'utf8');
      expect(modalSource).toMatch(/export\s+type\s+\{[^}]*\bAiHubTab\b[^}]*\bAiHubModalProps\b[^}]*\}/);
      expect(modalSource).toMatch(/export\s+const\s+AiHubModal\b/);
      expect(modalSource.split(/\r?\n/).length).toBeLessThanOrEqual(550);
    });

    it('has zero circular imports across AiHubModal.tsx and modals/aiHub/*', () => {
      const aiHubFiles = fs
        .readdirSync(AI_HUB_DIR)
        .filter((f) => /\.(ts|tsx)$/.test(f))
        .map((f) => path.resolve(AI_HUB_DIR, f));
      const allFiles = [path.resolve(MODALS_DIR, 'AiHubModal.tsx'), ...aiHubFiles];
      const knownSet = new Set(allFiles);

      const graph = new Map<string, string[]>();
      const importRegex = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;

      for (const filePath of allFiles) {
        const src = fs.readFileSync(filePath, 'utf8');
        const deps: string[] = [];
        for (const match of src.matchAll(importRegex)) {
          const resolved = path.resolve(path.dirname(filePath), match[1]);
          if (knownSet.has(resolved)) {
            deps.push(resolved);
          }
        }
        graph.set(filePath, deps);
      }

      const visited = new Set<string>();
      const visiting = new Set<string>();

      const dfs = (node: string, trail: string[]): string[] | null => {
        if (visiting.has(node)) {
          return [...trail, node];
        }
        if (visited.has(node)) return null;
        visiting.add(node);
        for (const dep of graph.get(node) ?? []) {
          const cycle = dfs(dep, [...trail, node]);
          if (cycle) return cycle;
        }
        visiting.delete(node);
        visited.add(node);
        return null;
      };

      for (const filePath of allFiles) {
        const cycle = dfs(filePath, []);
        expect(cycle).toBeNull();
      }
      expect(aiHubFiles.length).toBeGreaterThanOrEqual(5);
    });
  });

  describe('filterTagTreeByName', () => {
    const sampleTree: TagTreeNode[] = [
      makeTagNode(1, 'Characters', [
        makeTagNode(2, 'Alice', [], { parent_id: 1, depth: 1 }),
        makeTagNode(3, 'Bob', [], { parent_id: 1, depth: 1 }),
      ]),
      makeTagNode(4, 'Scenes', [
        makeTagNode(5, 'Sunset Beach', [], { parent_id: 4, depth: 1 }),
      ]),
    ];

    it('returns original nodes when search is empty', () => {
      expect(filterTagTreeByName(sampleTree, '')).toBe(sampleTree);
    });

    it('keeps full subtree when a parent matches search', () => {
      const filtered = filterTagTreeByName(sampleTree, 'char');
      expect(filtered).toHaveLength(1);
      expect(filtered[0].id).toBe(1);
      expect(filtered[0].children.map((c) => c.name)).toEqual(['Alice', 'Bob']);
    });

    it('prunes non-matching siblings when only a descendant matches', () => {
      const filtered = filterTagTreeByName(sampleTree, 'alice');
      expect(filtered).toHaveLength(1);
      expect(filtered[0].id).toBe(1);
      expect(filtered[0].children.map((c) => c.name)).toEqual(['Alice']);
    });

    it('returns empty array when nothing matches', () => {
      expect(filterTagTreeByName(sampleTree, 'nonexistent')).toEqual([]);
    });
  });

  describe('getReviewThumbUrl', () => {
    it('prefers thumbnail_path, strips leading slashes, and appends thumb_version', () => {
      expect(
        getReviewThumbUrl({ id: 10, thumbnail_path: '///sub/a.webp', thumb_version: 3 })
      ).toBe('/thumbnails/sub/a.webp?v=3');
    });

    it('falls back to content_hash then file_hash', () => {
      expect(getReviewThumbUrl({ id: 11, content_hash: 'abc123' })).toBe(
        '/thumbnails/abc123.webp'
      );
      expect(getReviewThumbUrl({ id: 12, file_hash: 'def456', thumb_version: 2 })).toBe(
        '/thumbnails/def456.webp?v=2'
      );
    });

    it('falls back to api thumbnail endpoint when no path or hash exists', () => {
      expect(getReviewThumbUrl({ id: 42 })).toBe('/api/media/42/thumbnail');
    });
  });

  describe('tag hierarchy lookup helpers', () => {
    const tags = [
      { id: 1, name: 'Root', color: '#111', parent_id: null },
      { id: 2, name: 'Branch', color: '#222', parent_id: 1 },
      { id: 3, name: 'LeafA', color: '#333', parent_id: 2 },
      { id: 4, name: 'LeafB', color: '#444', parent_id: 2 },
    ] as TagItem[];

    it('builds tagByIdMap, childrenByParentMap, and parentIds in one pass', () => {
      const { tagByIdMap, childrenByParentMap, parentIds } = buildTagParentLookupMaps(tags);
      expect(tagByIdMap.size).toBe(4);
      expect(childrenByParentMap.get(1)).toEqual([2]);
      expect(childrenByParentMap.get(2)).toEqual([3, 4]);
      expect([...parentIds].sort((a, b) => a - b)).toEqual([1, 2]);
    });

    it('collects ancestors and descendants safely', () => {
      const { tagByIdMap, childrenByParentMap } = buildTagParentLookupMaps(tags);
      const mid = collectTagAncestorsAndDescendants(2, null, tagByIdMap, childrenByParentMap);
      expect([...mid.ancestorSet]).toEqual([1]);
      expect([...mid.descendantSet].sort((a, b) => a - b)).toEqual([3, 4]);

      const leaf = collectTagAncestorsAndDescendants(3, null, tagByIdMap, childrenByParentMap);
      expect([...leaf.ancestorSet].sort((a, b) => a - b)).toEqual([1, 2]);
      expect([...leaf.descendantSet]).toEqual([]);
    });

    it('handles cyclic parent references without infinite loops', () => {
      const cyclicTags = [
        { id: 10, name: 'A', color: '#111', parent_id: 11 },
        { id: 11, name: 'B', color: '#222', parent_id: 10 },
      ] as TagItem[];
      const { tagByIdMap, childrenByParentMap } = buildTagParentLookupMaps(cyclicTags);
      const rel = collectTagAncestorsAndDescendants(10, null, tagByIdMap, childrenByParentMap);
      expect([...rel.ancestorSet].sort((a, b) => a - b)).toEqual([10, 11]);
      expect([...rel.descendantSet].sort((a, b) => a - b)).toEqual([10, 11]);
    });
  });

  describe('review queue query, selection, badge, and summary helpers', () => {
    it('builds review queue search params respecting mode and minGoldOnly', () => {
      const p1 = buildReviewQueueSearchParams('review', true);
      expect(p1.get('mode')).toBe('review');
      expect(p1.get('limit')).toBe('40');
      expect(p1.get('minLevel')).toBe('1');

      const p2 = buildReviewQueueSearchParams('reviewed', true, 25);
      expect(p2.get('mode')).toBe('reviewed');
      expect(p2.get('limit')).toBe('25');
      expect(p2.get('minLevel')).toBe('2');

      const p3 = buildReviewQueueSearchParams('stale', false);
      expect(p3.get('minLevel')).toBe('1');
    });

    it('determines list removal after review mark accurately', () => {
      expect(shouldRemoveItemAfterReviewMark('review', 1, false)).toBe(true);
      expect(shouldRemoveItemAfterReviewMark('review', 0, false)).toBe(false);
      expect(shouldRemoveItemAfterReviewMark('stale', 2, true)).toBe(false);
      expect(shouldRemoveItemAfterReviewMark('reviewed', 0, false)).toBe(true);
      expect(shouldRemoveItemAfterReviewMark('reviewed', 1, false)).toBe(false);
      expect(shouldRemoveItemAfterReviewMark('reviewed', 1, true)).toBe(true);
      expect(shouldRemoveItemAfterReviewMark('reviewed', 2, true)).toBe(false);
    });

    it('computes next selected file id on removal and stay', () => {
      const items = [{ id: 10 }, { id: 20 }, { id: 30 }];
      expect(computeNextSelectedAfterRemoval(items, 20, 20, true)).toBe(30);
      expect(computeNextSelectedAfterRemoval(items, 30, 30, true)).toBe(20);
      expect(computeNextSelectedAfterRemoval([{ id: 10 }], 10, 10, true)).toBeNull();
      expect(computeNextSelectedAfterRemoval(items, 20, 20, false)).toBeNull();
      expect(computeNextSelectedAfterRemoval(items, 20, 10, true)).toBeUndefined();

      expect(computeNextSelectedAfterStay(items, 10, true)).toBe(20);
      expect(computeNextSelectedAfterStay(items, 30, true)).toBeUndefined();
      expect(computeNextSelectedAfterStay(items, 10, false)).toBeUndefined();
    });

    it('maps review notification keys, empty state keys, and badge states', () => {
      expect(getReviewMarkNotificationKey(2)).toBe('aiHub.markedGold');
      expect(getReviewMarkNotificationKey(1)).toBe('aiHub.markedReviewed');
      expect(getReviewMarkNotificationKey(0)).toBe('aiHub.markedCleared');

      expect(getReviewEmptyStateKey('stale')).toBe('aiHub.emptyStale');
      expect(getReviewEmptyStateKey('reviewed')).toBe('aiHub.emptyReviewed');
      expect(getReviewEmptyStateKey('review')).toBe('aiHub.emptyReview');

      expect(getReviewBadgeState(2)).toEqual({
        level: 2,
        isGold: true,
        isReviewed: false,
        hasReviewMark: true,
      });
      expect(getReviewBadgeState(1)).toEqual({
        level: 1,
        isGold: false,
        isReviewed: true,
        hasReviewMark: true,
      });
      expect(getReviewBadgeState(undefined)).toEqual({
        level: 0,
        isGold: false,
        isReviewed: false,
        hasReviewMark: false,
      });
    });

    it('computes summary stats, toggles ID sets, extracts tag counts, and formats conflict pairs', () => {
      const summary: AiReviewSummary = {
        totalImages: 200,
        reviewedCount: 50,
        goldCount: 20,
        unreviewedCount: 150,
        staleForNewTagsCount: 7,
        latestTagCreatedAt: '2026-01-01T00:00:00Z',
      };
      expect(computeReviewSummaryStats(summary)).toEqual({
        reviewedPercent: 25,
        goldPercent: 10,
        hasStale: true,
      });
      expect(
        computeReviewSummaryStats({
          ...summary,
          totalImages: 0,
          staleForNewTagsCount: 0,
        })
      ).toEqual({
        reviewedPercent: 0,
        goldPercent: 0,
        hasStale: false,
      });

      const initial = new Set([1, 2]);
      const added = toggleIdInSet(initial, 3);
      expect([...added].sort()).toEqual([1, 2, 3]);
      expect(initial.has(3)).toBe(false);
      const removed = toggleIdInSet(added, 2);
      expect([...removed].sort()).toEqual([1, 3]);

      expect(getTagNodeCount({ recursive_count: 15, direct_count: 3 })).toBe(15);
      expect(getTagNodeCount({ recursive_count: undefined, direct_count: 3 })).toBe(3);
      expect(getTagNodeCount({ recursive_count: undefined, direct_count: undefined })).toBe(0);

      const pair: AiReviewConflictPair = {
        parentTagId: 1,
        parentTagName: 'Style',
        tagA: { id: 2, name: 'Anime', score: 0.812 },
        tagB: { id: 3, name: 'Photo', score: 0.795 },
        margin: 0.017,
      };
      expect(formatConflictPairText(pair)).toBe('Style: #Anime (0.81) vs #Photo (0.80)');
    });
  });
});
