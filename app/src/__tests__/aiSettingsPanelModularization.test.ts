import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TagItem, TagTreeNode } from '../types.ts';
import * as AiPanelModule from '../components/modals/AiAnalysisSettingsPanel.tsx';
import type { AiAnalysisSettingsPanelProps } from '../components/modals/AiAnalysisSettingsPanel.tsx';
import {
  applyOptimisticFieldPatch,
  applyTaxonomySuggestionOverrides,
  clampProgressPercent,
  collectParentTagIds,
  countExclusiveTags,
  filterTagTree,
  formatSpeedImgPerSec,
  hasAnyAiJobRunning,
  mergeTagsWithOverrides,
  reconcileTagOverrides,
  rollbackOptimisticFieldPatch,
} from '../components/modals/aiSettings/aiSettingsHelpers.ts';
import type {
  AiModelsResponse,
  TagOverridesMap,
  TaxonomySuggestionItem,
  WdTaggerStatusResponse,
} from '../components/modals/aiSettings/types.ts';

const MODALS_DIR = path.resolve(__dirname, '../components/modals');
const AI_SETTINGS_DIR = path.join(MODALS_DIR, 'aiSettings');

function makeTag(overrides: Partial<TagItem> & { id: number; name: string }): TagItem {
  return {
    color: '#3b82f6',
    parent_id: null,
    is_pinned: 0,
    sort_order: 0,
    is_exclusive: 0,
    is_category: 0,
    facet_role: '',
    media_scope: '',
    media_domain: '',
    ...overrides,
  };
}

function makeNode(
  overrides: Partial<TagTreeNode> & { id: number; name: string },
  children: TagTreeNode[] = []
): TagTreeNode {
  return {
    ...makeTag(overrides),
    depth: overrides.depth ?? 0,
    children,
  };
}

describe('AiAnalysisSettingsPanel modularization & pure helpers', () => {
  describe('override reconciliation & merging', () => {
    it('preserves prev reference when overrides are empty or none have caught up', () => {
      const tags = [makeTag({ id: 1, name: 'Style', is_exclusive: 0, facet_role: '' })];

      const empty: TagOverridesMap = {};
      expect(reconcileTagOverrides(empty, tags)).toBe(empty);

      const pending: TagOverridesMap = { 1: { is_exclusive: 1, facet_role: 'medium' } };
      expect(reconcileTagOverrides(pending, tags)).toBe(pending);
    });

    it('drops caught-up fields while retaining still-divergent fields and removes deleted tags', () => {
      const prev: TagOverridesMap = {
        1: { is_exclusive: 1, facet_role: 'medium' },
        2: { is_category: 1 },
        99: { media_scope: 'photo' },
      };
      const tags = [
        makeTag({ id: 1, name: 'Style', is_exclusive: 1, facet_role: '' }),
        makeTag({ id: 2, name: 'Category', is_category: 1 }),
      ];

      const next = reconcileTagOverrides(prev, tags);
      expect(next).not.toBe(prev);
      expect(next).toEqual({ 1: { facet_role: 'medium' } });
      expect(2 in next).toBe(false);
      expect(99 in next).toBe(false);
    });

    it('merges overrides cleanly without mutating tags and returns original reference when empty', () => {
      const tags = [
        makeTag({ id: 1, name: 'Photo', media_domain: '' }),
        makeTag({ id: 2, name: 'Pose', facet_role: '' }),
      ];
      expect(mergeTagsWithOverrides(tags, {})).toBe(tags);

      const merged = mergeTagsWithOverrides(tags, { 1: { media_domain: 'photo' } });
      expect(merged).not.toBe(tags);
      expect(merged[0].media_domain).toBe('photo');
      expect(merged[1]).toBe(tags[1]);
      expect(tags[0].media_domain).toBe('');
    });

    it('applies batch taxonomy suggestion overrides including boolean-to-int conversions', () => {
      const prev: TagOverridesMap = {
        10: { aliases: 'existing-alias' },
      };
      const chosen: TaxonomySuggestionItem[] = [
        {
          tagId: 10,
          name: 'Medium',
          parentPath: '',
          childCount: 3,
          recommended: {
            facet_role: 'medium',
            media_scope: 'all',
            media_domain: 'photo',
            is_exclusive: true,
            is_category: false,
          },
          reason: 'Root medium group',
        },
      ];

      const next = applyTaxonomySuggestionOverrides(prev, chosen);
      expect(next[10]).toEqual({
        aliases: 'existing-alias',
        facet_role: 'medium',
        media_scope: 'all',
        media_domain: 'photo',
        is_exclusive: 1,
        is_category: 0,
      });
    });
  });

  describe('per-key optimistic patch & rollback', () => {
    it('rolls back newly added override keys and prunes empty tag entries', () => {
      const initial: TagOverridesMap = {};
      const patch = { facet_role: 'pose' as const };
      const { next, snapshot } = applyOptimisticFieldPatch(initial, 5, patch);

      expect(next).toEqual({ 5: { facet_role: 'pose' } });
      expect(snapshot).toEqual({ facet_role: { had: false, value: undefined } });

      const rolledBack = rollbackOptimisticFieldPatch(next, 5, patch, snapshot);
      expect(rolledBack).toEqual({});
      expect(5 in rolledBack).toBe(false);
    });

    it('restores prior override values and preserves sibling keys on rollback', () => {
      const initial: TagOverridesMap = {
        5: { facet_role: 'camera', media_scope: 'photo' },
      };
      const patch = { facet_role: 'pose' as const };
      const { next, snapshot } = applyOptimisticFieldPatch(initial, 5, patch);
      expect(next[5]).toEqual({ facet_role: 'pose', media_scope: 'photo' });

      const rolledBack = rollbackOptimisticFieldPatch(next, 5, patch, snapshot);
      expect(rolledBack[5]).toEqual({ facet_role: 'camera', media_scope: 'photo' });
    });

    it('does not clobber a newer concurrent edit to the same field during rollback', () => {
      const initial: TagOverridesMap = {};
      const firstPatch = { media_scope: 'photo' };
      const { next: afterFirst, snapshot: firstSnap } = applyOptimisticFieldPatch(
        initial,
        7,
        firstPatch
      );
      const { next: afterSecond } = applyOptimisticFieldPatch(afterFirst, 7, {
        media_scope: 'illust',
      });

      const afterFirstFailed = rollbackOptimisticFieldPatch(
        afterSecond,
        7,
        firstPatch,
        firstSnap
      );
      expect(afterFirstFailed[7]?.media_scope).toBe('illust');
    });
  });

  describe('tree filtering, counting & progress helpers', () => {
    const sampleTree: TagTreeNode[] = [
      makeNode(
        { id: 1, name: 'Medium', is_exclusive: 1, depth: 0 },
        [
          makeNode({ id: 2, name: 'Photo', parent_id: 1, depth: 1 }),
          makeNode({ id: 3, name: 'Illust', parent_id: 1, is_category: 1, depth: 1 }),
        ]
      ),
      makeNode({ id: 4, name: 'LooseLeaf', depth: 0 }),
      makeNode({ id: 5, name: 'CategoryOnly', is_category: 1, depth: 0 }),
    ];

    it('filters plain leaves when parentOnly=true while keeping parents and flagged nodes', () => {
      const filtered = filterTagTree(sampleTree, '', true);
      expect(filtered.map((n) => n.id)).toEqual([1, 5]);
      // Child #3 is flagged is_category so it stays; plain leaf #2 is filtered out
      expect(filtered[0].children.map((c) => c.id)).toEqual([3]);
    });

    it('keeps all nodes when parentOnly=false and matches search case-insensitively', () => {
      const all = filterTagTree(sampleTree, '', false);
      expect(all.map((n) => n.id)).toEqual([1, 4, 5]);
      expect(all[0].children.map((c) => c.id)).toEqual([2, 3]);

      const searchParentAll = filterTagTree(sampleTree, 'medium', false);
      expect(searchParentAll).toHaveLength(1);
      expect(searchParentAll[0].children.map((c) => c.id)).toEqual([2, 3]);

      const searchChild = filterTagTree(sampleTree, 'photo', false);
      expect(searchChild).toHaveLength(1);
      expect(searchChild[0].id).toBe(1);
      expect(searchChild[0].children.map((c) => c.id)).toEqual([2]);
    });

    it('collects parent ids and counts exclusive tags accurately', () => {
      const flatTags: TagItem[] = [
        makeTag({ id: 1, name: 'Root', is_exclusive: 1 }),
        makeTag({ id: 2, name: 'ChildA', parent_id: 1, is_exclusive: 0 }),
        makeTag({ id: 3, name: 'ChildB', parent_id: 1, is_exclusive: 1 }),
        makeTag({ id: 4, name: 'Grandchild', parent_id: 2 }),
      ];

      expect([...collectParentTagIds(flatTags)].sort((a, b) => a - b)).toEqual([1, 2]);
      expect(countExclusiveTags(flatTags)).toBe(2);
    });

    it('clamps progress, formats speeds, and detects running AI jobs', () => {
      expect(clampProgressPercent(-15)).toBe(0);
      expect(clampProgressPercent(42.5)).toBe(42.5);
      expect(clampProgressPercent(150)).toBe(100);
      expect(clampProgressPercent(Number.NaN)).toBe(0);

      expect(formatSpeedImgPerSec(12.34)).toBe('12.3');
      expect(formatSpeedImgPerSec(0)).toBe('0.0');
      expect(formatSpeedImgPerSec(null)).toBeNull();
      expect(formatSpeedImgPerSec(Number.POSITIVE_INFINITY)).toBeNull();

      const idleModels: AiModelsResponse = {
        ok: true,
        activeModelId: 'clip',
        models: [
          {
            id: 'clip',
            displayName: 'CLIP',
            dim: 512,
            inputSize: 224,
            multilingual: false,
            modelReady: true,
            isActive: true,
            isBackfilling: false,
            isStopping: false,
            speedImgPerSec: null,
            processedInRun: 0,
            lastError: null,
            provider: 'cpu',
            totalImages: 10,
            embeddedCount: 10,
            unembeddedCount: 0,
            progressPercent: 100,
          },
        ],
      };
      const idleWd: WdTaggerStatusResponse = {
        ok: true,
        totalImages: 10,
        taggedCount: 10,
        untaggedCount: 0,
        progressPercent: 100,
        isBatchRunning: false,
        isStopping: false,
        processedInRun: 0,
        speedImgPerSec: null,
        lastError: null,
      };
      expect(hasAnyAiJobRunning(idleModels, idleWd)).toBe(false);
      expect(hasAnyAiJobRunning(idleModels, { ...idleWd, isBatchRunning: true })).toBe(true);
      expect(
        hasAnyAiJobRunning(
          { ...idleModels, models: [{ ...idleModels.models[0], isBackfilling: true }] },
          idleWd
        )
      ).toBe(true);
    });
  });

  describe('public exports & acyclic module graph', () => {
    it('preserves exact public exports and keeps AiAnalysisSettingsPanel concise', () => {
      // Runtime export surface
      expect(Object.keys(AiPanelModule).sort()).toEqual(['AiAnalysisSettingsPanel']);
      expect(AiPanelModule.AiAnalysisSettingsPanel).toBeDefined();

      // Compile-time type export verification
      const sampleProps: AiAnalysisSettingsPanelProps = { tags: [] };
      expect(sampleProps.tags).toEqual([]);

      const panelSrc = fs.readFileSync(
        path.join(MODALS_DIR, 'AiAnalysisSettingsPanel.tsx'),
        'utf8'
      );
      expect(panelSrc).toMatch(/export\s+type\s+\{\s*AiAnalysisSettingsPanelProps\s*\}/);
      expect(panelSrc).toMatch(/export\s+const\s+AiAnalysisSettingsPanel\b/);
      expect(panelSrc.split(/\r?\n/).length).toBeLessThanOrEqual(500);
    });

    it('has zero circular imports among AiAnalysisSettingsPanel and modals/aiSettings/*', () => {
      const moduleFiles = [
        path.join(MODALS_DIR, 'AiAnalysisSettingsPanel.tsx'),
        ...fs
          .readdirSync(AI_SETTINGS_DIR)
          .filter((name) => name.endsWith('.ts') || name.endsWith('.tsx'))
          .map((name) => path.join(AI_SETTINGS_DIR, name)),
      ];
      expect(moduleFiles.length).toBeGreaterThanOrEqual(6);

      const tracked = new Set(moduleFiles.map((f) => path.normalize(f)));
      const adj = new Map<string, string[]>();
      const importRe = /\b(?:import|export)\b[^'"]*?\bfrom\s+['"](\.[^'"]+)['"]/g;

      for (const filePath of moduleFiles) {
        const normFile = path.normalize(filePath);
        const content = fs.readFileSync(filePath, 'utf8');
        const deps: string[] = [];
        let match: RegExpExecArray | null;
        while ((match = importRe.exec(content)) !== null) {
          const resolved = path.normalize(path.resolve(path.dirname(filePath), match[1]));
          if (tracked.has(resolved)) {
            deps.push(resolved);
          }
        }
        adj.set(normFile, deps);
      }

      const visiting = new Set<string>();
      const visited = new Set<string>();
      const cycles: string[][] = [];

      const dfs = (node: string, stack: string[]) => {
        visiting.add(node);
        stack.push(node);
        for (const dep of adj.get(node) ?? []) {
          if (visiting.has(dep)) {
            const idx = stack.indexOf(dep);
            cycles.push([...stack.slice(idx), dep]);
          } else if (!visited.has(dep)) {
            dfs(dep, stack);
          }
        }
        stack.pop();
        visiting.delete(node);
        visited.add(node);
      };

      for (const node of tracked) {
        if (!visited.has(node)) dfs(node, []);
      }

      expect(cycles).toEqual([]);
    });
  });
});
