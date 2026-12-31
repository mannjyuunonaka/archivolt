import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import * as systemModule from '../routes/system.ts';
import systemRouter, {
  extractTokenFromReq,
  getLocalIpAddresses,
  runTrackedBackup,
} from '../routes/system.ts';
import { extractTokenFromReq as authExtractTokenFromReq } from '../routes/system/authRouter.ts';
import { getLocalIpAddresses as statusGetLocalIpAddresses } from '../routes/system/statusAndAlltaskerRouter.ts';
import { runTrackedBackup as backupRunTrackedBackup } from '../routes/system/backupAndMaintenanceRouter.ts';

interface RouterLayerLike {
  name?: string;
  route?: {
    path: string | string[];
    methods: Record<string, boolean>;
  };
  handle?: {
    stack?: RouterLayerLike[];
  };
}

interface MountedRouteEntry {
  method: string;
  path: string;
  registrationIndex: number;
}

function collectMountedRoutes(router: unknown): {
  registrationCount: number;
  entries: MountedRouteEntry[];
} {
  const entries: MountedRouteEntry[] = [];
  let registrationCount = 0;

  const walk = (stack: RouterLayerLike[] | undefined) => {
    if (!Array.isArray(stack)) return;
    for (const layer of stack) {
      if (layer.route) {
        const regIndex = registrationCount++;
        const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        const methods = Object.keys(layer.route.methods || {})
          .filter((m) => layer.route?.methods[m])
          .map((m) => m.toUpperCase());
        for (const method of methods) {
          for (const p of paths) {
            entries.push({ method, path: p, registrationIndex: regIndex });
          }
        }
      } else if (layer.handle && Array.isArray(layer.handle.stack)) {
        walk(layer.handle.stack);
      }
    }
  };

  walk((router as { stack?: RouterLayerLike[] }).stack);
  return { registrationCount, entries };
}

const EXPECTED_ROUTE_ENDPOINTS: Array<[string, string]> = [
  // 1. authRouter.ts (7)
  ['GET', '/auth/status'],
  ['POST', '/auth/setup'],
  ['POST', '/auth/login'],
  ['POST', '/auth/logout'],
  ['GET', '/auth/sessions'],
  ['DELETE', '/auth/sessions/:sessionId'],
  ['POST', '/auth/settings'],
  // 2. statusAndAlltaskerRouter.ts (6)
  ['GET', '/stats'],
  ['GET', '/status'],
  ['GET', '/system/status'],
  ['GET', '/system/alltasker'],
  ['PUT', '/system/alltasker'],
  ['POST', '/system/alltasker/test'],
  // 3. smartListsRouter.ts (5)
  ['GET', '/smart-lists'],
  ['POST', '/smart-lists/reorder'],
  ['POST', '/smart-lists'],
  ['PATCH', '/smart-lists/:id'],
  ['DELETE', '/smart-lists/:id'],
  // 4. foldersAndScanRouter.ts (6)
  ['GET', '/folders'],
  ['PUT', '/folders/upload-defaults'],
  ['POST', '/folders'],
  ['POST', '/folders/auto-tag-hierarchy'],
  ['DELETE', '/folders/:id'],
  ['POST', '/scan'],
  // 5. backupAndMaintenanceRouter.ts (10 registrations -> 12 endpoints)
  ['GET', '/backups'],
  ['POST', '/backup'],
  ['DELETE', '/backups/:filename'],
  ['GET', '/maintenance/health'],
  ['POST', '/maintenance/relink'],
  ['POST', '/maintenance/cleanup-missing'],
  ['GET', '/maintenance/orphan-thumbnails'],
  ['POST', '/maintenance/db-cleanup'],
  ['POST', '/maintenance/purge-orphans'],
  ['POST', '/system/cleanup-ghosts'],
  ['POST', '/maintenance/cleanup-ghosts'],
  ['POST', '/maintenance/cleanup-ghost-records'],
  // 6. ghostResolverRouter.ts (5 registrations -> 10 endpoints)
  ['GET', '/system/ghost-pairs'],
  ['GET', '/maintenance/ghost-pairs'],
  ['POST', '/system/resolve-ghost'],
  ['POST', '/maintenance/resolve-ghost'],
  ['GET', '/system/ghost-manual-data'],
  ['GET', '/maintenance/ghost-manual-data'],
  ['GET', '/system/search-valid-files'],
  ['GET', '/maintenance/search-valid-files'],
  ['POST', '/system/resolve-ghost-manual'],
  ['POST', '/maintenance/resolve-ghost-manual'],
];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROUTES_DIR = path.resolve(__dirname, '../routes');
const SYSTEM_FACADE_FILE = path.join(ROUTES_DIR, 'system.ts');
const SYSTEM_SUBROUTERS_DIR = path.join(ROUTES_DIR, 'system');

function parseRelativeImports(filePath: string): string[] {
  const source = fs.readFileSync(filePath, 'utf8');
  const results: string[] = [];
  const regex = /\b(?:import|export)\s+(?:type\s+)?[\s\S]*?\bfrom\s+['"](\.[^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(source)) !== null) {
    results.push(match[1]);
  }
  return results;
}

describe('systemRouter modularization contract', () => {
  it('preserves exact public exports and identity with sub-router singletons', () => {
    const exportedKeys = Object.keys(systemModule).sort();
    expect(exportedKeys).toEqual([
      'default',
      'extractTokenFromReq',
      'getLocalIpAddresses',
      'runTrackedBackup',
    ]);

    expect(typeof systemRouter).toBe('function');
    expect(typeof extractTokenFromReq).toBe('function');
    expect(typeof getLocalIpAddresses).toBe('function');
    expect(typeof runTrackedBackup).toBe('function');

    // Re-exports must point directly to sub-router implementations (zero duplicated singletons)
    expect(extractTokenFromReq).toBe(authExtractTokenFromReq);
    expect(getLocalIpAddresses).toBe(statusGetLocalIpAddresses);
    expect(runTrackedBackup).toBe(backupRunTrackedBackup);
  });

  it('mounts all system routes with exact HTTP methods and zero missing or extra endpoints', () => {
    const { registrationCount, entries } = collectMountedRoutes(systemRouter);

    expect(registrationCount).toBe(39);
    const actualPairs = entries.map((e) => `${e.method} ${e.path}`);
    const expectedPairs = EXPECTED_ROUTE_ENDPOINTS.map(([m, p]) => `${m} ${p}`);

    expect(actualPairs).toHaveLength(expectedPairs.length);
    expect(new Set(actualPairs)).toEqual(new Set(expectedPairs));
  });

  it('preserves static-before-param route matching order', () => {
    const { entries } = collectMountedRoutes(systemRouter);
    const indexOf = (method: string, routePath: string) =>
      entries.findIndex((e) => e.method === method && e.path === routePath);

    // Smart lists: /smart-lists/reorder before /smart-lists/:id
    const reorderIdx = indexOf('POST', '/smart-lists/reorder');
    const patchSmartListIdx = indexOf('PATCH', '/smart-lists/:id');
    const deleteSmartListIdx = indexOf('DELETE', '/smart-lists/:id');
    expect(reorderIdx).toBeGreaterThanOrEqual(0);
    expect(patchSmartListIdx).toBeGreaterThan(reorderIdx);
    expect(deleteSmartListIdx).toBeGreaterThan(reorderIdx);

    // Folders: /folders/upload-defaults and /folders/auto-tag-hierarchy before /folders/:id
    const uploadDefaultsIdx = indexOf('PUT', '/folders/upload-defaults');
    const autoTagHierarchyIdx = indexOf('POST', '/folders/auto-tag-hierarchy');
    const deleteFolderIdx = indexOf('DELETE', '/folders/:id');
    expect(uploadDefaultsIdx).toBeGreaterThanOrEqual(0);
    expect(autoTagHierarchyIdx).toBeGreaterThanOrEqual(0);
    expect(deleteFolderIdx).toBeGreaterThan(uploadDefaultsIdx);
    expect(deleteFolderIdx).toBeGreaterThan(autoTagHierarchyIdx);
  });

  it('keeps system.ts as a thin facade using .ts relative imports and has zero circular imports among routes/system/*.ts', () => {
    const facadeLines = fs.readFileSync(SYSTEM_FACADE_FILE, 'utf8').trim().split(/\r?\n/);
    expect(facadeLines.length).toBeLessThanOrEqual(50);

    const facadeImports = parseRelativeImports(SYSTEM_FACADE_FILE);
    expect(facadeImports.length).toBe(6);
    for (const spec of facadeImports) {
      expect(spec.endsWith('.ts')).toBe(true);
    }

    const subRouterFiles = fs
      .readdirSync(SYSTEM_SUBROUTERS_DIR)
      .filter((name) => name.endsWith('.ts'))
      .sort();

    expect(subRouterFiles).toEqual([
      'authRouter.ts',
      'backupAndMaintenanceRouter.ts',
      'foldersAndScanRouter.ts',
      'ghostResolverRouter.ts',
      'smartListsRouter.ts',
      'statusAndAlltaskerRouter.ts',
    ]);

    // Build directed import graph across system.ts and routes/system/*.ts
    const graphFiles = [
      SYSTEM_FACADE_FILE,
      ...subRouterFiles.map((f) => path.join(SYSTEM_SUBROUTERS_DIR, f)),
    ];
    const graphSet = new Set(graphFiles.map((f) => path.normalize(f)));
    const edges = new Map<string, string[]>();

    for (const file of graphFiles) {
      const normalizedFile = path.normalize(file);
      const specs = parseRelativeImports(file);
      const resolvedTargets: string[] = [];
      for (const spec of specs) {
        expect(spec.endsWith('.ts')).toBe(true);
        const resolved = path.normalize(path.resolve(path.dirname(file), spec));
        if (graphSet.has(resolved)) {
          resolvedTargets.push(resolved);
        }
      }
      edges.set(normalizedFile, resolvedTargets);
    }

    // No sub-router may import back into system.ts or form any cycle
    for (const subFile of subRouterFiles) {
      const absSub = path.normalize(path.join(SYSTEM_SUBROUTERS_DIR, subFile));
      const targets = edges.get(absSub) || [];
      expect(targets).not.toContain(path.normalize(SYSTEM_FACADE_FILE));
    }

    // DFS cycle detection across the graph
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const hasCycle = (node: string): boolean => {
      if (visiting.has(node)) return true;
      if (visited.has(node)) return false;
      visiting.add(node);
      for (const next of edges.get(node) || []) {
        if (hasCycle(next)) return true;
      }
      visiting.delete(node);
      visited.add(node);
      return false;
    };

    for (const node of edges.keys()) {
      expect(hasCycle(node)).toBe(false);
    }
  });
});
