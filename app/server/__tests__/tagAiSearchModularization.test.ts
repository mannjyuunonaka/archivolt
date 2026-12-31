import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect, afterEach } from 'vitest';
import * as tagAiSearchBarrel from '../tagAiSearch.ts';
import type {
  AiMatchSource,
  MatchedTagDescriptor,
  NegativeTagReason,
  NegativeTagSummary,
  TagVisualPrototypes,
  TagNegativePrototype,
  HybridTagSearchHit,
  HybridTagSearchOptions,
  HybridTagSearchResult,
} from '../tagAiSearch.ts';
import {
  cacheTagPrototype,
  getTagPrototypeCacheStats as getCacheStatsDirect,
  invalidateTagPrototypeCache as invalidateCacheDirect,
} from '../tagAiSearch/prototypeCache.ts';
import { parseTagAliases as parseTagAliasesDirect } from '../tagAiSearch/queryParser.ts';
import {
  scoreCandidateTagsWithContrastivePrototypes as scoreCandidatesDirect,
  computeSiblingCooccurrenceRatio as computeCooccurrenceDirect,
  scoreContrastivePrototype as scoreContrastiveDirect,
} from '../tagAiSearch/contrastiveScoring.ts';
import { executeHybridTagAiSearch as executeHybridDirect } from '../tagAiSearch/hybridSearchExecutor.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverDir = path.resolve(__dirname, '..');
const submodulesDir = path.join(serverDir, 'tagAiSearch');

describe('tagAiSearch modularization contract', () => {
  afterEach(() => {
    invalidateCacheDirect();
  });

  it('re-exports all 7 runtime functions verbatim from server/tagAiSearch.ts', () => {
    const expectedRuntimeExports = [
      'parseTagAliases',
      'invalidateTagPrototypeCache',
      'getTagPrototypeCacheStats',
      'scoreCandidateTagsWithContrastivePrototypes',
      'computeSiblingCooccurrenceRatio',
      'scoreContrastivePrototype',
      'executeHybridTagAiSearch',
    ] as const;

    for (const name of expectedRuntimeExports) {
      expect(typeof tagAiSearchBarrel[name]).toBe('function');
    }

    expect(Object.keys(tagAiSearchBarrel).sort()).toEqual([...expectedRuntimeExports].sort());
    expect(tagAiSearchBarrel.parseTagAliases).toBe(parseTagAliasesDirect);
    expect(tagAiSearchBarrel.invalidateTagPrototypeCache).toBe(invalidateCacheDirect);
    expect(tagAiSearchBarrel.getTagPrototypeCacheStats).toBe(getCacheStatsDirect);
    expect(tagAiSearchBarrel.scoreCandidateTagsWithContrastivePrototypes).toBe(
      scoreCandidatesDirect
    );
    expect(tagAiSearchBarrel.computeSiblingCooccurrenceRatio).toBe(computeCooccurrenceDirect);
    expect(tagAiSearchBarrel.scoreContrastivePrototype).toBe(scoreContrastiveDirect);
    expect(tagAiSearchBarrel.executeHybridTagAiSearch).toBe(executeHybridDirect);

    // Compile-time type check ensuring all 9 exported public types remain available from the barrel
    const typeCheck = (
      _source: AiMatchSource,
      _desc: MatchedTagDescriptor,
      _reason: NegativeTagReason,
      _summary: NegativeTagSummary,
      _proto: TagVisualPrototypes,
      _negProto: TagNegativePrototype,
      _hit: HybridTagSearchHit,
      _opts: HybridTagSearchOptions,
      _res: HybridTagSearchResult
    ) => Boolean(_source && _desc && _reason && _summary && _proto && _negProto && _hit && _opts && _res);
    expect(typeof typeCheck).toBe('function');
  });

  it('shares one single prototype LRU cache instance between barrel and prototypeCache.ts', () => {
    tagAiSearchBarrel.invalidateTagPrototypeCache();
    expect(tagAiSearchBarrel.getTagPrototypeCacheStats().size).toBe(0);
    expect(getCacheStatsDirect().size).toBe(0);
    expect(tagAiSearchBarrel.getTagPrototypeCacheStats().maxEntries).toBe(
      getCacheStatsDirect().maxEntries
    );

    const dummyProto: TagVisualPrototypes = {
      tagId: 9001,
      centroid: new Float32Array([1, 0, 0, 0]),
      subPrototypes: [new Float32Array([1, 0, 0, 0])],
      sampleCount: 3,
    };
    cacheTagPrototype(9001, 'test:1:1:3', dummyProto);

    // Both barrel and direct import observe the exact same populated entry
    expect(tagAiSearchBarrel.getTagPrototypeCacheStats().size).toBe(1);
    expect(getCacheStatsDirect().size).toBe(1);

    // Invalidating through barrel clears the cache observed by prototypeCache.ts
    tagAiSearchBarrel.invalidateTagPrototypeCache();
    expect(tagAiSearchBarrel.getTagPrototypeCacheStats().size).toBe(0);
    expect(getCacheStatsDirect().size).toBe(0);

    // Populating again and invalidating directly is observed by barrel
    cacheTagPrototype(9002, 'test:2:2:4', { ...dummyProto, tagId: 9002 });
    expect(tagAiSearchBarrel.getTagPrototypeCacheStats().size).toBe(1);
    invalidateCacheDirect();
    expect(tagAiSearchBarrel.getTagPrototypeCacheStats().size).toBe(0);
  });

  it('has zero circular imports among server/tagAiSearch/*.ts and keeps barrel thin', () => {
    const expectedFiles = [
      'types.ts',
      'queryParser.ts',
      'prototypeCache.ts',
      'contrastiveScoring.ts',
      'wdAndNegatives.ts',
      'hybridSearchExecutor.ts',
    ];
    const actualFiles = fs
      .readdirSync(submodulesDir)
      .filter((f) => f.endsWith('.ts'))
      .sort();
    expect(actualFiles).toEqual([...expectedFiles].sort());

    const barrelSource = fs.readFileSync(path.join(serverDir, 'tagAiSearch.ts'), 'utf8');
    const barrelLineCount = barrelSource.trimEnd().split(/\r?\n/).length;
    expect(barrelLineCount).toBeLessThanOrEqual(55);

    // Build dependency graph of internal ./ imports among server/tagAiSearch/*.ts
    const graph = new Map<string, string[]>();
    const importRe = /(?:import|export)\s+(?:type\s+)?[\s\S]*?\s+from\s+['"](\.\/[^'"]+)['"]/g;

    for (const file of actualFiles) {
      const content = fs.readFileSync(path.join(submodulesDir, file), 'utf8');
      const deps: string[] = [];
      let match: RegExpExecArray | null;
      while ((match = importRe.exec(content)) !== null) {
        const spec = match[1];
        expect(spec.endsWith('.ts')).toBe(true);
        const target = path.basename(spec);
        deps.push(target);
      }
      graph.set(file, deps);
    }

    // DFS 3-color cycle detection (0=unvisited, 1=visiting, 2=visited)
    const color = new Map<string, number>();
    const cycles: string[][] = [];
    const stack: string[] = [];

    const visit = (node: string) => {
      color.set(node, 1);
      stack.push(node);
      for (const next of graph.get(node) ?? []) {
        const state = color.get(next) ?? 0;
        if (state === 1) {
          const cycleStart = stack.indexOf(next);
          cycles.push([...stack.slice(cycleStart), next]);
        } else if (state === 0) {
          visit(next);
        }
      }
      stack.pop();
      color.set(node, 2);
    };

    for (const node of actualFiles) {
      if ((color.get(node) ?? 0) === 0) {
        visit(node);
      }
    }

    expect(cycles).toEqual([]);
  });
});
