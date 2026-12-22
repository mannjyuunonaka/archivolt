import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import {
  db,
  initDatabase,
  CLIP_EMBEDDING_DIM,
  CLIP_MODEL_VERSION,
  upsertFileEmbeddingsBatch,
} from '../db.ts';
import { ensureDirectories, INBOX_DIR } from '../paths.ts';
import {
  dropModelVectorIndexFromMemory,
  upsertVectorsInMemoryIndex,
} from '../aiEngine.ts';
import { setActiveEmbeddingModelId } from '../aiModels.ts';
import {
  computeSiblingCooccurrenceRatio,
  scoreContrastivePrototype,
  executeHybridTagAiSearch,
  invalidateTagPrototypeCache,
  type TagVisualPrototypes,
  type TagNegativePrototype,
} from '../tagAiSearch.ts';
import tagsRouter from '../routes/tags.ts';

function makeNormalizedVector(weights: Array<[number, number]>, dim = CLIP_EMBEDDING_DIM): Float32Array {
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

describe('Contrastive Tag-Aware AI Search & Exclusive Category NOT Learning', () => {
  let server: http.Server;
  let baseUrl = '';
  let folderId = 0;

  let exclusiveCatId = 0;
  let typeAlphaTagId = 0;
  let typeBetaTagId = 0;
  let extraGroupTagId = 0;

  let autoCatId = 0;
  let autoOnlyATagId = 0;
  let autoOnlyBTagId = 0;
  let cooccurCTagId = 0;

  const alphaFileIds: number[] = [];
  const betaFileIds: number[] = [];
  const extraFileIds: number[] = [];
  let untaggedAlphaLikeId = 0;
  let untaggedBetaLikeId = 0;
  let untaggedExtraLikeId = 0;

  function insertDummyFile(name: string): number {
    const res = db
      .prepare(
        `INSERT INTO files (folder_id, filename, relative_path, ext, media_type, file_size, file_hash, content_hash, width, height, aspect_ratio, taken_at, mtime)
         VALUES (?, ?, ?, '.png', 'image', 1024, ?, ?, 512, 512, 1.0, '2026-01-01T00:00:00Z', 1700000000000)`
      )
      .run(folderId, name, name, `hash_${name}`, `chash_${name}`);
    return Number(res.lastInsertRowid);
  }

  beforeAll(async () => {
    ensureDirectories();
    initDatabase();
    setActiveEmbeddingModelId(CLIP_MODEL_VERSION);

    const fRes = db
      .prepare('INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 1, 1)')
      .run('Inbox', INBOX_DIR);
    folderId = Number(fRes.lastInsertRowid);

    // 1. Explicit exclusive category hierarchy
    exclusiveCatId = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id, is_category, is_exclusive) VALUES ('体型テスト群', NULL, 1, 1)")
        .run().lastInsertRowid
    );
    typeAlphaTagId = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id) VALUES ('タイプ甲', ?)")
        .run(exclusiveCatId).lastInsertRowid
    );
    typeBetaTagId = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id) VALUES ('タイプ乙', ?)")
        .run(exclusiveCatId).lastInsertRowid
    );
    extraGroupTagId = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('別背景群', NULL)").run().lastInsertRowid
    );

    // 2. Non-exclusive parent for auto-inferred co-occurrence check
    autoCatId = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id, is_category, is_exclusive) VALUES ('自動判定群', NULL, 1, 0)")
        .run().lastInsertRowid
    );
    autoOnlyATagId = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id) VALUES ('特徴い', ?)")
        .run(autoCatId).lastInsertRowid
    );
    autoOnlyBTagId = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id) VALUES ('特徴ろ', ?)")
        .run(autoCatId).lastInsertRowid
    );
    cooccurCTagId = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id) VALUES ('共存は', ?)")
        .run(autoCatId).lastInsertRowid
    );

    // Seed embeddings along orthogonal axes with shared base component dim[0]
    const seeded: Array<{ fileId: number; embedding: Float32Array }> = [];

    for (let i = 0; i < 3; i++) {
      const id = insertDummyFile(`alpha_${i}.png`);
      alphaFileIds.push(id);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(id, typeAlphaTagId);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(id, autoOnlyATagId);
      if (i < 2) {
        db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(id, cooccurCTagId);
      }
      seeded.push({
        fileId: id,
        embedding: makeNormalizedVector([
          [0, 0.55],
          [1, 0.83 + i * 0.01],
        ]),
      });
    }

    for (let i = 0; i < 3; i++) {
      const id = insertDummyFile(`beta_${i}.png`);
      betaFileIds.push(id);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(id, typeBetaTagId);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(id, autoOnlyBTagId);
      seeded.push({
        fileId: id,
        embedding: makeNormalizedVector([
          [0, 0.55],
          [2, 0.83 + i * 0.01],
        ]),
      });
    }

    for (let i = 0; i < 3; i++) {
      const id = insertDummyFile(`extra_${i}.png`);
      extraFileIds.push(id);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(id, extraGroupTagId);
      seeded.push({
        fileId: id,
        embedding: makeNormalizedVector([
          [0, 0.4],
          [3, 0.91 + i * 0.01],
        ]),
      });
    }

    untaggedAlphaLikeId = insertDummyFile('untagged_alpha_like.png');
    seeded.push({
      fileId: untaggedAlphaLikeId,
      embedding: makeNormalizedVector([
        [0, 0.62],
        [1, 0.78],
      ]),
    });

    untaggedBetaLikeId = insertDummyFile('untagged_beta_like.png');
    seeded.push({
      fileId: untaggedBetaLikeId,
      embedding: makeNormalizedVector([
        [0, 0.62],
        [2, 0.78],
      ]),
    });

    untaggedExtraLikeId = insertDummyFile('untagged_extra_like.png');
    seeded.push({
      fileId: untaggedExtraLikeId,
      embedding: makeNormalizedVector([
        [0, 0.45],
        [1, 0.5],
        [3, 0.74],
      ]),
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
    app.use('/api', tagsRouter);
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

  beforeEach(() => {
    invalidateTagPrototypeCache();
  });

  it('computes sibling co-occurrence ratios accurately', () => {
    expect(computeSiblingCooccurrenceRatio(new Set([1, 2, 3]), new Set([4, 5, 6]))).toBe(0);
    expect(computeSiblingCooccurrenceRatio(new Set([1, 2, 3, 4]), new Set([3, 4, 9, 10]))).toBe(0.5);
    expect(computeSiblingCooccurrenceRatio(new Set(), new Set([1, 2]))).toBe(0);
  });

  it('scores positive-aligned vectors above negative-sibling vectors via scoreContrastivePrototype', () => {
    const posCenter = makeNormalizedVector([
      [0, 0.55],
      [1, 0.83],
    ]);
    const negCenter = makeNormalizedVector([
      [0, 0.55],
      [2, 0.83],
    ]);
    const discDir = makeNormalizedVector([
      [0, 0.55 - 0.55 * 0.55],
      [1, 0.83],
      [2, -0.55 * 0.83],
    ]);

    const posProto: TagVisualPrototypes = {
      tagId: 1,
      centroid: posCenter,
      subPrototypes: [posCenter],
      sampleCount: 3,
    };
    const negProto: TagNegativePrototype = {
      centroid: negCenter,
      subPrototypes: [negCenter],
      discriminativeDir: discDir,
      sampleCount: 3,
      strength: 'strong',
    };

    const candidatePos = makeNormalizedVector([
      [0, 0.62],
      [1, 0.78],
    ]);
    const candidateNeg = makeNormalizedVector([
      [0, 0.62],
      [2, 0.78],
    ]);

    const scorePos = scoreContrastivePrototype(candidatePos, 0, CLIP_EMBEDDING_DIM, posProto, negProto);
    const scoreNeg = scoreContrastivePrototype(candidateNeg, 0, CLIP_EMBEDDING_DIM, posProto, negProto);
    expect(scorePos).toBeGreaterThan(scoreNeg + 0.25);
  });

  it('hard-excludes explicit exclusive siblings and suppresses conflicting untagged visuals', async () => {
    const res = await executeHybridTagAiSearch({
      rawQuery: '#タイプ甲',
      limit: 50,
      threshold: 0.15,
      untaggedOnly: false,
      favoriteOnly: false,
      includeAlreadyTagged: true,
    });

    expect(res.usedTagPrototypes).toBe(true);
    expect(res.usedNegativeLearning).toBe(true);
    expect(res.exclusiveSiblingExcludedCount).toBe(betaFileIds.length);
    expect(res.negativeTags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: typeBetaTagId,
          reason: 'exclusive_sibling',
        }),
      ])
    );

    const hitIds = res.matches.map((m) => m.fileId);
    for (const betaId of betaFileIds) {
      expect(hitIds).not.toContain(betaId);
    }
    expect(hitIds).toContain(untaggedAlphaLikeId);
    expect(hitIds).not.toContain(untaggedBetaLikeId);
  });

  it('auto-infers non-cooccurring siblings without hard-excluding co-occurring siblings', async () => {
    const res = await executeHybridTagAiSearch({
      rawQuery: '#特徴い',
      limit: 50,
      threshold: 0.15,
      untaggedOnly: false,
      favoriteOnly: false,
      includeAlreadyTagged: true,
    });

    expect(res.usedNegativeLearning).toBe(true);
    expect(res.exclusiveSiblingExcludedCount).toBe(0);
    expect(res.negativeTags.map((n) => n.id)).toContain(autoOnlyBTagId);
    expect(res.negativeTags.find((n) => n.id === autoOnlyBTagId)?.reason).toBe('auto_inferred_sibling');
    // cooccurCTagId shares 2/3 overlap with autoOnlyATagId (>5%), so it must NOT be marked negative
    expect(res.negativeTags.map((n) => n.id)).not.toContain(cooccurCTagId);

    const hitIds = res.matches.map((m) => m.fileId);
    expect(hitIds).toContain(untaggedAlphaLikeId);
    expect(hitIds).not.toContain(untaggedBetaLikeId);
  });

  it('supports explicit -tag negative queries to exclude and penalize conflicting items', async () => {
    const res = await executeHybridTagAiSearch({
      rawQuery: '#タイプ甲 -#別背景群',
      limit: 50,
      threshold: 0.15,
      untaggedOnly: false,
      favoriteOnly: false,
      includeAlreadyTagged: true,
    });

    expect(res.usedNegativeLearning).toBe(true);
    expect(res.negativeTags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: extraGroupTagId,
          reason: 'explicit_query',
        }),
      ])
    );

    const hitIds = res.matches.map((m) => m.fileId);
    for (const exId of extraFileIds) {
      expect(hitIds).not.toContain(exId);
    }
    const alphaHit = res.matches.find((m) => m.fileId === untaggedAlphaLikeId);
    const extraLikeHit = res.matches.find((m) => m.fileId === untaggedExtraLikeId);
    expect(alphaHit).toBeDefined();
    expect((alphaHit?.similarity ?? 0)).toBeGreaterThan(extraLikeHit?.similarity ?? 0);
  });

  it('persists is_exclusive via PATCH /api/tags/:id', async () => {
    const enableRes = await fetch(`${baseUrl}/api/tags/${autoCatId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_exclusive: true }),
    });
    expect(enableRes.status).toBe(200);
    const enabledJson = (await enableRes.json()) as { tag: { is_exclusive: number } };
    expect(enabledJson.tag.is_exclusive).toBe(1);

    const disableRes = await fetch(`${baseUrl}/api/tags/${autoCatId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ is_exclusive: false }),
    });
    expect(disableRes.status).toBe(200);
    const disabledJson = (await disableRes.json()) as { tag: { is_exclusive: number } };
    expect(disabledJson.tag.is_exclusive).toBe(0);
  });
});
