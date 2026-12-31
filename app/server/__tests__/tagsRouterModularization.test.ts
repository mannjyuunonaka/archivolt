import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Router } from 'express';
import * as tagsModule from '../routes/tags.ts';
import defaultTagsRouter, {
  attachTagsWithHierarchy,
  cleanupRedundantAncestorFileTags,
} from '../routes/tags.ts';
import { executeSafeTagMerge } from '../routes/tags/tagMergeRouter.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const routesDir = path.resolve(__dirname, '../routes');
const tagsSubDir = path.join(routesDir, 'tags');

interface StackLayer {
  name?: string;
  route?: {
    path: string | string[];
    methods: Record<string, boolean>;
  };
  handle?: {
    stack?: StackLayer[];
  };
}

interface FlattenedRoute {
  method: string;
  path: string;
  routeIndex: number;
}

/**
 * Recursively flatten Express router stack in exact middleware/route registration order.
 * Each router.<method>(path, ...) registration increments routeIndex once; array paths
 * share the same routeIndex and expand to individual path entries for lookup.
 */
function flattenRouterStack(router: Router): {
  registeredRouteCount: number;
  entries: FlattenedRoute[];
} {
  const entries: FlattenedRoute[] = [];
  let registeredRouteCount = 0;

  const walk = (stack: StackLayer[] | undefined) => {
    if (!Array.isArray(stack)) return;
    for (const layer of stack) {
      if (layer.route) {
        const idx = registeredRouteCount++;
        const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        const methods = Object.keys(layer.route.methods).filter((m) => layer.route!.methods[m]);
        for (const method of methods) {
          for (const p of paths) {
            entries.push({
              method: method.toUpperCase(),
              path: p,
              routeIndex: idx,
            });
          }
        }
      } else if (layer.handle && Array.isArray(layer.handle.stack)) {
        walk(layer.handle.stack);
      }
    }
  };

  walk((router as unknown as { stack?: StackLayer[] }).stack);
  return { registeredRouteCount, entries };
}

describe('tags router modularization', () => {
  it('preserves exact public exports and thin facade structure', () => {
    const exportedKeys = Object.keys(tagsModule).sort();
    expect(exportedKeys).toEqual([
      'attachTagsWithHierarchy',
      'cleanupRedundantAncestorFileTags',
      'default',
    ]);
    expect(typeof attachTagsWithHierarchy).toBe('function');
    expect(typeof cleanupRedundantAncestorFileTags).toBe('function');
    expect(typeof defaultTagsRouter).toBe('function');
    expect(typeof executeSafeTagMerge).toBe('function');

    const facadeLines = fs
      .readFileSync(path.join(routesDir, 'tags.ts'), 'utf8')
      .trimEnd()
      .split(/\r?\n/);
    expect(facadeLines.length).toBeLessThanOrEqual(50);
  });

  it('registers all 23 routes with static paths strictly before parameterized /:id paths', () => {
    const { registeredRouteCount, entries } = flattenRouterStack(defaultTagsRouter);
    expect(registeredRouteCount).toBe(23);

    const expectedEndpoints: Array<[string, string]> = [
      // Media tagging (3)
      ['POST', '/media/batch-tags'],
      ['POST', '/media/attach-tag'],
      ['POST', '/media/:id/tags'],
      // Tag merge (2 route registrations, 3 path bindings)
      ['POST', '/tags/merge'],
      ['POST', '/tags/bulk-merge'],
      ['POST', '/tags/bulk-duplicate-merge'],
      // Tag CRUD & taxonomy & batch (12)
      ['GET', '/tags'],
      ['POST', '/tags'],
      ['GET', '/tags/taxonomy/suggestions'],
      ['POST', '/tags/taxonomy/batch'],
      ['POST', '/tags/restore'],
      ['POST', '/tags/reorder'],
      ['POST', '/tags/batch-delete'],
      ['POST', '/tags/batch-color'],
      ['PATCH', '/tags/:id'],
      ['POST', '/tags/:id/avatar'],
      ['DELETE', '/tags/:id/avatar'],
      ['DELETE', '/tags/:id'],
      // Tag presets (6)
      ['GET', '/tag-presets'],
      ['POST', '/tag-presets'],
      ['POST', '/tag-presets/clear-pins'],
      ['PATCH', '/tag-presets/:id'],
      ['DELETE', '/tag-presets/:id'],
      ['POST', '/tag-presets/:id/apply'],
    ];

    const findIndex = (method: string, routePath: string): number => {
      const match = entries.find((e) => e.method === method && e.path === routePath);
      return match ? match.routeIndex : -1;
    };

    for (const [method, routePath] of expectedEndpoints) {
      expect(findIndex(method, routePath), `Missing route ${method} ${routePath}`).toBeGreaterThanOrEqual(0);
    }

    // Verify media static routes come before /media/:id/tags
    const mediaParamIdx = findIndex('POST', '/media/:id/tags');
    expect(findIndex('POST', '/media/batch-tags')).toBeLessThan(mediaParamIdx);
    expect(findIndex('POST', '/media/attach-tag')).toBeLessThan(mediaParamIdx);

    // Verify all static /tags/* routes come before ANY /tags/:id* route
    const earliestTagParamIdx = Math.min(
      findIndex('PATCH', '/tags/:id'),
      findIndex('POST', '/tags/:id/avatar'),
      findIndex('DELETE', '/tags/:id/avatar'),
      findIndex('DELETE', '/tags/:id')
    );
    const staticTagRoutes: Array<[string, string]> = [
      ['POST', '/tags/merge'],
      ['POST', '/tags/bulk-merge'],
      ['POST', '/tags/bulk-duplicate-merge'],
      ['GET', '/tags'],
      ['POST', '/tags'],
      ['GET', '/tags/taxonomy/suggestions'],
      ['POST', '/tags/taxonomy/batch'],
      ['POST', '/tags/restore'],
      ['POST', '/tags/reorder'],
      ['POST', '/tags/batch-delete'],
      ['POST', '/tags/batch-color'],
    ];
    for (const [method, routePath] of staticTagRoutes) {
      expect(
        findIndex(method, routePath),
        `Static route ${method} ${routePath} must precede /tags/:id routes`
      ).toBeLessThan(earliestTagParamIdx);
    }

    // Verify /tag-presets/clear-pins comes before ANY /tag-presets/:id* route
    const earliestPresetParamIdx = Math.min(
      findIndex('PATCH', '/tag-presets/:id'),
      findIndex('DELETE', '/tag-presets/:id'),
      findIndex('POST', '/tag-presets/:id/apply')
    );
    expect(findIndex('POST', '/tag-presets/clear-pins')).toBeLessThan(earliestPresetParamIdx);
  });

  it('has zero circular imports among routes/tags/*.ts and routes/tags.ts', () => {
    const subFiles = fs
      .readdirSync(tagsSubDir)
      .filter((f) => f.endsWith('.ts'))
      .map((f) => path.resolve(tagsSubDir, f));
    expect(subFiles.length).toBe(5);

    const allFiles = [path.resolve(routesDir, 'tags.ts'), ...subFiles];
    const trackedSet = new Set(allFiles.map((f) => path.normalize(f).toLowerCase()));

    const graph = new Map<string, string[]>();
    const importRe = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g;

    for (const file of allFiles) {
      const key = path.normalize(file).toLowerCase();
      const src = fs.readFileSync(file, 'utf8');
      const deps: string[] = [];
      let m: RegExpExecArray | null;
      importRe.lastIndex = 0;
      while ((m = importRe.exec(src)) !== null) {
        const spec = m[1];
        if (!spec.startsWith('.')) continue;
        const resolved = path.normalize(path.resolve(path.dirname(file), spec)).toLowerCase();
        if (trackedSet.has(resolved)) {
          deps.push(resolved);
        }
      }
      graph.set(key, deps);
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const cycles: string[][] = [];

    const dfs = (node: string, trail: string[]) => {
      visiting.add(node);
      for (const dep of graph.get(node) ?? []) {
        if (visiting.has(dep)) {
          cycles.push([...trail, dep]);
        } else if (!visited.has(dep)) {
          dfs(dep, [...trail, dep]);
        }
      }
      visiting.delete(node);
      visited.add(node);
    };

    for (const node of graph.keys()) {
      if (!visited.has(node)) {
        dfs(node, [node]);
      }
    }

    expect(cycles).toEqual([]);
  });
});
