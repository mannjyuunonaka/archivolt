import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  db,
  initDatabase,
  CLIP_EMBEDDING_DIM,
  CLIP_MODEL_VERSION,
  upsertFileEmbeddingsBatch,
  upsertFileAiTagsBatch,
} from '../db.ts';
import { ensureDirectories, INBOX_DIR } from '../paths.ts';
import {
  dropModelVectorIndexFromMemory,
  upsertVectorsInMemoryIndex,
} from '../aiEngine.ts';
import { setActiveEmbeddingModelId } from '../aiModels.ts';
import { WD_TAGGER_MODEL_VERSION } from '../wdTaggerClient.ts';
import {
  getAiReviewQueue,
  getAiReviewSummary,
  markFileAiReview,
  batchMarkFilesAiReview,
} from '../aiReviewQueue.ts';
import aiRouter from '../routes/ai.ts';

function makeNormalizedVector(
  weights: Array<[number, number]>,
  dim = CLIP_EMBEDDING_DIM
): Float32Array {
  const vec = new Float32Array(dim);
  let sq = 0;
  for (const [idx, val] of weights) {
    vec[idx] = val;
    sq += val * val;
  }
  const norm = Math.sqrt(sq) || 1;
  for (let i = 0; i < dim; i++) {
    vec[i] /= norm;
  }
  return vec;
}

describe('AI Active-Learning Review Queue & Gold-Set Stamp', () => {
  let server: http.Server;
  let baseUrl = '';
  let folderId = 0;

  let exclusiveParentId = 0;
  let sibATagId = 0;
  let sibBTagId = 0;

  let conflictImageId = 0;
  let clearImageId = 0;
  let wdOnlyImageId = 0;
  let unrelatedImageId = 0;

  function insertFile(name: string): number {
    const res = db
      .prepare(
        `INSERT INTO files (folder_id, filename, relative_path, ext, media_type, file_size, file_hash, content_hash, width, height, aspect_ratio, taken_at, mtime)
         VALUES (?, ?, ?, '.png', 'image', 1024, ?, ?, 512, 512, 1.0, '2026-01-01T00:00:00Z', 1700000000000)`
      )
      .run(folderId, name, name, `rq_hash_${name}`, `rq_chash_${name}`);
    return Number(res.lastInsertRowid);
  }

  beforeAll(async () => {
    ensureDirectories();
    initDatabase();
    setActiveEmbeddingModelId(CLIP_MODEL_VERSION);

    const fRes = db
      .prepare(
        'INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 1, 1)'
      )
      .run('Inbox', INBOX_DIR);
    folderId = Number(fRes.lastInsertRowid);

    exclusiveParentId = Number(
      db
        .prepare(
          "INSERT INTO tags (name, parent_id, is_category, is_exclusive, created_at) VALUES ('排他テスト', NULL, 1, 1, '2026-01-01 00:00:00')"
        )
        .run().lastInsertRowid
    );
    sibATagId = Number(
      db
        .prepare(
          "INSERT INTO tags (name, parent_id, created_at) VALUES ('スタイルA', ?, '2026-01-01 00:00:00')"
        )
        .run(exclusiveParentId).lastInsertRowid
    );
    sibBTagId = Number(
      db
        .prepare(
          "INSERT INTO tags (name, parent_id, created_at) VALUES ('スタイルB', ?, '2026-01-01 00:00:00')"
        )
        .run(exclusiveParentId).lastInsertRowid
    );

    const seeded: Array<{ fileId: number; embedding: Float32Array }> = [];

    // Seed 2 samples for スタイルA (dim 0 + dim 1)
    for (let i = 0; i < 2; i++) {
      const id = insertFile(`seed_a_${i}.png`);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(id, sibATagId);
      // Mark seed items reviewed so they don't clutter unreviewed queue
      db.prepare(
        "UPDATE files SET ai_reviewed_at = '2026-01-10 00:00:00', ai_review_level = 1 WHERE id = ?"
      ).run(id);
      seeded.push({
        fileId: id,
        embedding: makeNormalizedVector([
          [0, 0.55],
          [1, 0.83],
        ]),
      });
    }

    // Seed 2 samples for スタイルB (dim 0 + dim 2)
    for (let i = 0; i < 2; i++) {
      const id = insertFile(`seed_b_${i}.png`);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(id, sibBTagId);
      db.prepare(
        "UPDATE files SET ai_reviewed_at = '2026-01-10 00:00:00', ai_review_level = 1 WHERE id = ?"
      ).run(id);
      seeded.push({
        fileId: id,
        embedding: makeNormalizedVector([
          [0, 0.55],
          [2, 0.83],
        ]),
      });
    }

    // Conflicting image right between A and B
    conflictImageId = insertFile('conflict_ab.png');
    seeded.push({
      fileId: conflictImageId,
      embedding: makeNormalizedVector([
        [0, 0.56],
        [1, 0.58],
        [2, 0.59],
      ]),
    });

    // Clear image strongly aligned with A only
    clearImageId = insertFile('clear_a.png');
    seeded.push({
      fileId: clearImageId,
      embedding: makeNormalizedVector([
        [0, 0.55],
        [1, 0.83],
      ]),
    });

    // WD-rich untagged image far from A and B
    wdOnlyImageId = insertFile('wd_rich.png');
    seeded.push({
      fileId: wdOnlyImageId,
      embedding: makeNormalizedVector([[10, 1.0]]),
    });
    upsertFileAiTagsBatch(WD_TAGGER_MODEL_VERSION, [
      {
        fileId: wdOnlyImageId,
        tags: [
          { name: 'blue sky', rawName: 'blue_sky', category: 'general', score: 0.92 },
          { name: 'smile', rawName: 'smile', category: 'general', score: 0.81 },
        ],
      },
    ]);

    // Completely unrelated untagged image with no WD hits
    unrelatedImageId = insertFile('unrelated.png');
    seeded.push({
      fileId: unrelatedImageId,
      embedding: makeNormalizedVector([[20, 1.0]]),
    });

    upsertFileEmbeddingsBatch(
      seeded.map((s) => ({
        fileId: s.fileId,
        embedding: s.embedding,
        modelVersion: CLIP_MODEL_VERSION,
      }))
    );
    dropModelVectorIndexFromMemory(CLIP_MODEL_VERSION);
    upsertVectorsInMemoryIndex(seeded, CLIP_MODEL_VERSION);

    const app = express();
    app.use(express.json());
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

  it('prioritizes exclusive-category conflicting items above clear and unrelated items', () => {
    const queue = getAiReviewQueue({ mode: 'review', limit: 20 });
    expect(queue.items.length).toBeGreaterThanOrEqual(3);

    const conflictItem = queue.items.find((i) => i.id === conflictImageId);
    const clearItem = queue.items.find((i) => i.id === clearImageId);
    const wdItem = queue.items.find((i) => i.id === wdOnlyImageId);
    const unrelatedItem = queue.items.find((i) => i.id === unrelatedImageId);

    expect(conflictItem).toBeDefined();
    expect(conflictItem?.conflictPairs.length).toBe(1);
    expect(conflictItem?.conflictPairs[0].parentTagId).toBe(exclusiveParentId);
    expect(conflictItem?.reasons).toContain('Conflicting candidates in exclusive category');
    expect(conflictItem?.reviewScore ?? 0).toBeGreaterThan(clearItem?.reviewScore ?? 0);

    const queueJa = getAiReviewQueue({ mode: 'review', limit: 20, locale: 'ja' });
    const conflictItemJa = queueJa.items.find((i) => i.id === conflictImageId);
    expect(conflictItemJa?.reasons).toContain('排他カテゴリ内で候補が拮抗・矛盾');

    expect(wdItem).toBeDefined();
    expect(wdItem?.wdHighConfidenceCount).toBe(2);
    expect(wdItem?.reviewScore ?? 0).toBeGreaterThan(unrelatedItem?.reviewScore ?? 0);

    // Top item should be the conflicting image
    expect(queue.items[0].id).toBe(conflictImageId);
  });

  it('marks reviewed/gold stamps, detects stale items for new tags, and supports batch-mark', () => {
    // Mark conflict image as gold (level=2) and clear image as reviewed (level=1)
    const m1 = markFileAiReview(conflictImageId, 2);
    const m2 = markFileAiReview(clearImageId, 1);
    expect(m1?.ai_review_level).toBe(2);
    expect(m2?.ai_review_level).toBe(1);

    // Backdate reviewed timestamps so a new tag created "now" is strictly newer
    db.prepare(
      "UPDATE files SET ai_reviewed_at = '2026-02-01 00:00:00' WHERE id IN (?, ?)"
    ).run(conflictImageId, clearImageId);

    // Newly added tag group after review timestamp
    const newTagId = Number(
      db
        .prepare(
          "INSERT INTO tags (name, parent_id, created_at) VALUES ('新規タグ群X', NULL, '2026-03-01 00:00:00')"
        )
        .run().lastInsertRowid
    );

    const summary = getAiReviewSummary();
    expect(summary.reviewedCount).toBeGreaterThanOrEqual(2);
    expect(summary.goldCount).toBeGreaterThanOrEqual(1);
    expect(summary.staleForNewTagsCount).toBeGreaterThanOrEqual(2);

    const stale = getAiReviewQueue({ mode: 'stale', sinceTagId: newTagId, limit: 20 });
    expect(stale.items.map((i) => i.id)).toContain(conflictImageId);
    expect(stale.items.map((i) => i.id)).toContain(clearImageId);
    // Gold-set (level=2) must appear before normal reviewed (level=1)
    expect(stale.items[0].id).toBe(conflictImageId);
    expect(stale.items[0].isStaleForNewTags).toBe(true);

    // Filtering minLevel=2 returns only gold-set
    const staleGold = getAiReviewQueue({ mode: 'stale', minLevel: 2, sinceTagId: newTagId });
    expect(staleGold.items.every((i) => i.ai_review_level === 2)).toBe(true);
    expect(staleGold.items.map((i) => i.id)).toContain(conflictImageId);
    expect(staleGold.items.map((i) => i.id)).not.toContain(clearImageId);

    // Unmark via batchMarkFilesAiReview
    const cleared = batchMarkFilesAiReview([clearImageId], 0);
    expect(cleared).toBe(1);
    const afterClear = getAiReviewQueue({ mode: 'reviewed', limit: 20 });
    expect(afterClear.items.map((i) => i.id)).not.toContain(clearImageId);
  });

  it('serves /api/ai/review-queue endpoints cleanly over HTTP', async () => {
    const sumRes = await fetch(`${baseUrl}/api/ai/review-queue/summary`);
    expect(sumRes.status).toBe(200);
    const sumJson = (await sumRes.json()) as { ok: boolean; goldCount: number };
    expect(sumJson.ok).toBe(true);
    expect(sumJson.goldCount).toBeGreaterThanOrEqual(1);

    const qRes = await fetch(`${baseUrl}/api/ai/review-queue?mode=review&limit=10`);
    expect(qRes.status).toBe(200);
    const qJson = (await qRes.json()) as { ok: boolean; items: Array<{ id: number }> };
    expect(qJson.ok).toBe(true);
    expect(qJson.items.map((i) => i.id)).not.toContain(conflictImageId);

    const markRes = await fetch(`${baseUrl}/api/ai/review-queue/${wdOnlyImageId}/mark`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ level: 1 }),
    });
    expect(markRes.status).toBe(200);
    const markJson = (await markRes.json()) as { ok: boolean; ai_review_level: number };
    expect(markJson.ok).toBe(true);
    expect(markJson.ai_review_level).toBe(1);

    const batchRes = await fetch(`${baseUrl}/api/ai/review-queue/batch-mark`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fileIds: [wdOnlyImageId], level: 0 }),
    });
    expect(batchRes.status).toBe(200);
    const batchJson = (await batchRes.json()) as { ok: boolean; updatedCount: number };
    expect(batchJson.ok).toBe(true);
    expect(batchJson.updatedCount).toBe(1);
  });
});
