import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { initDatabase } from '../db.ts';
import { CLIP_MODEL_VERSION } from '../db.ts';
import { setManualBatchRunningFlag } from '../aiAutoScheduler.ts';
import aiRouter from '../routes/ai.ts';
import {
  siglip2BackfillJobState,
  wdTaggerJobState,
  sessionSkippedMissingThumbIds,
  isAnyEmbeddingJobRunning,
  isEmbedBatchBusy,
} from '../routes/ai/aiSharedState.ts';

interface MountedRouteEntry {
  method: string;
  path: string;
}

interface ExpressLayerLike {
  name?: string;
  route?: {
    path: string;
    methods: Record<string, boolean>;
  };
  handle?: {
    stack?: ExpressLayerLike[];
  };
}

function collectMountedRoutes(router: express.Router): MountedRouteEntry[] {
  const routes: MountedRouteEntry[] = [];
  const walk = (stack: ExpressLayerLike[] | undefined) => {
    if (!Array.isArray(stack)) return;
    for (const layer of stack) {
      if (layer.route) {
        const methods = Object.keys(layer.route.methods)
          .filter((m) => layer.route?.methods[m])
          .map((m) => m.toUpperCase());
        for (const method of methods) {
          routes.push({ method, path: layer.route.path });
        }
      } else if (layer.handle && Array.isArray(layer.handle.stack)) {
        walk(layer.handle.stack);
      }
    }
  };
  walk((router as unknown as { stack?: ExpressLayerLike[] }).stack);
  return routes;
}

const EXPECTED_ROUTES: MountedRouteEntry[] = [
  // embeddingsAndModelsRouter (10)
  { method: 'GET', path: '/ai/status' },
  { method: 'PUT', path: '/ai/auto-config' },
  { method: 'POST', path: '/ai/embed-job/start' },
  { method: 'POST', path: '/ai/embed-job/stop' },
  { method: 'POST', path: '/ai/embed-batch' },
  { method: 'GET', path: '/ai/models' },
  { method: 'POST', path: '/ai/models/active' },
  { method: 'POST', path: '/ai/models/backfill/start' },
  { method: 'POST', path: '/ai/models/backfill/stop' },
  { method: 'DELETE', path: '/ai/models/embeddings' },
  // searchAndSimilarRouter (2)
  { method: 'GET', path: '/ai/similar/:fileId' },
  { method: 'GET', path: '/ai/search-text' },
  // suggestTagsRouter (3)
  { method: 'GET', path: '/ai/suggest-tags/:fileId' },
  { method: 'POST', path: '/ai/suggest-tags/:fileId/reject' },
  { method: 'DELETE', path: '/ai/suggest-tags/:fileId/reject/:tagId' },
  // reviewQueueRouter (4)
  { method: 'GET', path: '/ai/review-queue/summary' },
  { method: 'GET', path: '/ai/review-queue' },
  { method: 'POST', path: '/ai/review-queue/batch-mark' },
  { method: 'POST', path: '/ai/review-queue/:fileId/mark' },
  // wdTaggerRouter (6)
  { method: 'GET', path: '/ai/wd-tagger/status' },
  { method: 'POST', path: '/ai/wd-tagger/predict/:fileId' },
  { method: 'POST', path: '/ai/wd-tagger/job/start' },
  { method: 'POST', path: '/ai/wd-tagger/job/stop' },
  { method: 'GET', path: '/ai/wd-correlations/status' },
  { method: 'POST', path: '/ai/wd-correlations/rebuild' },
];

describe('aiRouter modularization & shared state invariants', () => {
  let server: http.Server;
  let baseUrl = '';

  beforeAll(async () => {
    initDatabase();
    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api', aiRouter);

    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = (server.address() as AddressInfo).port;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('mounts all 25 AI routes with exact HTTP methods and static-before-param ordering', () => {
    const mounted = collectMountedRoutes(aiRouter);
    expect(mounted).toHaveLength(25);
    expect(mounted).toEqual(EXPECTED_ROUTES);

    // Explicitly verify static review-queue routes precede parameterized /:fileId/mark
    const summaryIdx = mounted.findIndex(
      (r) => r.method === 'GET' && r.path === '/ai/review-queue/summary'
    );
    const batchMarkIdx = mounted.findIndex(
      (r) => r.method === 'POST' && r.path === '/ai/review-queue/batch-mark'
    );
    const paramMarkIdx = mounted.findIndex(
      (r) => r.method === 'POST' && r.path === '/ai/review-queue/:fileId/mark'
    );
    expect(summaryIdx).toBeGreaterThanOrEqual(0);
    expect(batchMarkIdx).toBeGreaterThanOrEqual(0);
    expect(paramMarkIdx).toBeGreaterThanOrEqual(0);
    expect(summaryIdx).toBeLessThan(paramMarkIdx);
    expect(batchMarkIdx).toBeLessThan(paramMarkIdx);
  });

  it('keeps routes/ai.ts as a thin facade (<= 40 lines) with zero circular imports among routes/ai/*.ts', () => {
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const routesDir = path.resolve(currentDir, '../routes');
    const facadePath = path.join(routesDir, 'ai.ts');
    const aiSubDir = path.join(routesDir, 'ai');

    const facadeSource = fs.readFileSync(facadePath, 'utf8');
    const facadeLineCount = facadeSource.trimEnd().split(/\r?\n/).length;
    expect(facadeLineCount).toBeLessThanOrEqual(40);

    const subFiles = fs
      .readdirSync(aiSubDir)
      .filter((f) => f.endsWith('.ts'))
      .map((f) => path.join(aiSubDir, f));

    expect(subFiles.map((f) => path.basename(f)).sort()).toEqual([
      'aiSharedState.ts',
      'embeddingsAndModelsRouter.ts',
      'reviewQueueRouter.ts',
      'searchAndSimilarRouter.ts',
      'suggestTagsRouter.ts',
      'wdTaggerRouter.ts',
    ]);

    const graphFiles = [facadePath, ...subFiles];
    const graphSet = new Set(graphFiles.map((p) => path.normalize(p)));
    const adj = new Map<string, string[]>();

    const importRe = /(?:import|export)\s+(?:type\s+)?[\s\S]*?from\s+['"]([^'"]+)['"]/g;

    for (const filePath of graphFiles) {
      const normalized = path.normalize(filePath);
      const src = fs.readFileSync(filePath, 'utf8');
      const deps: string[] = [];
      let match: RegExpExecArray | null;
      while ((match = importRe.exec(src)) !== null) {
        const spec = match[1];
        if (!spec.startsWith('.')) continue;
        // Relative imports inside routes/ai* must use explicit .ts extensions
        expect(spec.endsWith('.ts')).toBe(true);
        const resolved = path.normalize(path.resolve(path.dirname(filePath), spec));
        if (graphSet.has(resolved)) {
          deps.push(resolved);
        }
      }
      adj.set(normalized, deps);
    }

    // aiSharedState.ts must be a leaf within routes/ai/* (imports no sibling router or facade)
    const sharedPath = path.normalize(path.join(aiSubDir, 'aiSharedState.ts'));
    expect(adj.get(sharedPath)).toEqual([]);

    // No sub-router may import another sub-router or ../ai.ts
    for (const subFile of subFiles) {
      const normalized = path.normalize(subFile);
      if (normalized === sharedPath) continue;
      for (const dep of adj.get(normalized) ?? []) {
        expect(dep).toBe(sharedPath);
      }
    }

    // DFS cycle check across the entire facade + sub-router graph
    const state = new Map<string, 'visiting' | 'visited'>();
    const hasCycle = (node: string): boolean => {
      state.set(node, 'visiting');
      for (const next of adj.get(node) ?? []) {
        if (state.get(next) === 'visiting') return true;
        if (!state.has(next) && hasCycle(next)) return true;
      }
      state.set(node, 'visited');
      return false;
    };
    for (const node of adj.keys()) {
      if (!state.has(node)) {
        expect(hasCycle(node)).toBe(false);
      }
    }
  });

  it('enforces 409 busy guards via single shared state for backfill and batch embedding jobs', async () => {
    expect(isAnyEmbeddingJobRunning()).toBe(false);
    expect(isEmbedBatchBusy()).toBe(false);
    expect(sessionSkippedMissingThumbIds).toBeInstanceOf(Set);

    // 1. SigLIP 2 backfill running -> DELETE /api/ai/models/embeddings must return 409
    siglip2BackfillJobState.isRunning = true;
    try {
      expect(isAnyEmbeddingJobRunning()).toBe(true);
      const delRes = await fetch(
        `${baseUrl}/api/ai/models/embeddings?modelId=${encodeURIComponent(CLIP_MODEL_VERSION)}`,
        { method: 'DELETE' }
      );
      expect(delRes.status).toBe(409);
      const delJson = (await delRes.json()) as { ok: boolean; busy: boolean; error: string };
      expect(delJson.ok).toBe(false);
      expect(delJson.busy).toBe(true);
      expect(delJson.error.length).toBeGreaterThan(0);

      // Stop endpoint toggles stopRequested on the exact same shared state object
      const stopRes = await fetch(`${baseUrl}/api/ai/models/backfill/stop`, { method: 'POST' });
      expect(stopRes.status).toBe(200);
      const stopJson = (await stopRes.json()) as { stopRequested: boolean };
      expect(stopJson.stopRequested).toBe(true);
      expect(siglip2BackfillJobState.stopRequested).toBe(true);
    } finally {
      siglip2BackfillJobState.isRunning = false;
      siglip2BackfillJobState.stopRequested = false;
    }

    // 2. Manual/auto batch job running -> both POST /api/ai/embed-batch and DELETE /api/ai/models/embeddings return 409
    setManualBatchRunningFlag(true);
    try {
      expect(isEmbedBatchBusy()).toBe(true);
      expect(isAnyEmbeddingJobRunning()).toBe(true);

      const batchRes = await fetch(`${baseUrl}/api/ai/embed-batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchSize: 10 }),
      });
      expect(batchRes.status).toBe(409);
      const batchJson = (await batchRes.json()) as { ok: boolean; busy: boolean };
      expect(batchJson.ok).toBe(false);
      expect(batchJson.busy).toBe(true);

      const delRes = await fetch(
        `${baseUrl}/api/ai/models/embeddings?modelId=${encodeURIComponent(CLIP_MODEL_VERSION)}`,
        { method: 'DELETE' }
      );
      expect(delRes.status).toBe(409);
      const delJson = (await delRes.json()) as { ok: boolean; busy: boolean };
      expect(delJson.ok).toBe(false);
      expect(delJson.busy).toBe(true);
    } finally {
      setManualBatchRunningFlag(false);
    }

    // 3. WD-Tagger shared state reflects stop requests through wdTaggerRouter
    wdTaggerJobState.isRunning = true;
    try {
      const stopWdRes = await fetch(`${baseUrl}/api/ai/wd-tagger/job/stop`, { method: 'POST' });
      expect(stopWdRes.status).toBe(200);
      const stopWdJson = (await stopWdRes.json()) as {
        ok: boolean;
        isBatchRunning: boolean;
        isStopping: boolean;
        stopRequested: boolean;
      };
      expect(stopWdJson.ok).toBe(true);
      expect(stopWdJson.isBatchRunning).toBe(true);
      expect(stopWdJson.isStopping).toBe(true);
      expect(stopWdJson.stopRequested).toBe(true);
      expect(wdTaggerJobState.stopRequested).toBe(true);
    } finally {
      wdTaggerJobState.isRunning = false;
      wdTaggerJobState.stopRequested = false;
    }
  });

  it('serves endpoints across all 5 sub-routers with preserved validation and response shapes', async () => {
    const statusRes = await fetch(`${baseUrl}/api/ai/status`);
    expect(statusRes.status).toBe(200);

    const modelsRes = await fetch(`${baseUrl}/api/ai/models`);
    expect(modelsRes.status).toBe(200);
    const modelsJson = (await modelsRes.json()) as { ok: boolean; models: unknown[] };
    expect(modelsJson.ok).toBe(true);
    expect(Array.isArray(modelsJson.models)).toBe(true);

    const emptySearchRes = await fetch(`${baseUrl}/api/ai/search-text`);
    expect(emptySearchRes.status).toBe(400);

    const invalidSimilarRes = await fetch(`${baseUrl}/api/ai/similar/not-a-number`);
    expect(invalidSimilarRes.status).toBe(400);

    const invalidRejectRes = await fetch(`${baseUrl}/api/ai/suggest-tags/0/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tagId: 1 }),
    });
    expect(invalidRejectRes.status).toBe(400);

    const reviewSummaryRes = await fetch(`${baseUrl}/api/ai/review-queue/summary`);
    expect(reviewSummaryRes.status).toBe(200);
    const reviewSummaryJson = (await reviewSummaryRes.json()) as { ok: boolean };
    expect(reviewSummaryJson.ok).toBe(true);

    const batchMarkBadRes = await fetch(`${baseUrl}/api/ai/review-queue/batch-mark`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [] }),
    });
    expect(batchMarkBadRes.status).toBe(400);

    const invalidMarkRes = await fetch(`${baseUrl}/api/ai/review-queue/abc/mark`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ level: 1 }),
    });
    expect(invalidMarkRes.status).toBe(400);

    const wdStatusRes = await fetch(`${baseUrl}/api/ai/wd-tagger/status`);
    expect(wdStatusRes.status).toBe(200);

    const wdCorrRes = await fetch(`${baseUrl}/api/ai/wd-correlations/status`);
    expect(wdCorrRes.status).toBe(200);
  });
});
