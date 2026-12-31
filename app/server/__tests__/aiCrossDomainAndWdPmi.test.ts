import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  db,
  initDatabase,
  CLIP_EMBEDDING_DIM,
  CLIP_MODEL_VERSION,
  getDbChangeStamp,
  upsertFileEmbeddingsBatch,
  upsertFileAiTagsBatch,
} from '../db.ts';
import { ensureDirectories, INBOX_DIR } from '../paths.ts';
import {
  SIGLIP2_EMBEDDING_DIM,
  SIGLIP2_MODEL_VERSION,
  setActiveEmbeddingModelId,
} from '../aiModels.ts';
import {
  dropModelVectorIndexFromMemory,
  ensureVectorIndexLoaded,
  upsertVectorsInMemoryIndex,
} from '../aiEngine.ts';
import { buildTagTaxonomyIndex } from '../tagTaxonomy.ts';
import {
  computeStyleDebiasedVector,
  getDomainCenteringCacheStats,
  getOrBuildDomainCenteringCache,
  inferFileMediaDomain,
  invalidateDomainCenteringCache,
  searchSimilarContentDebiased,
} from '../aiDomainCentering.ts';
import {
  applyMediaScopeAdjustment,
  selectFacetBalancedSuggestions,
} from '../aiTagSuggestScoring.ts';
import {
  getWdCorrelationCacheStats,
  getWdCorrelationLookup,
  invalidateWdCorrelationCache,
  rebuildTagWdCorrelations,
} from '../wdCorrelationLearner.ts';
import {
  getTagPrototypeCacheStats,
  invalidateTagPrototypeCache,
  scoreCandidateTagsWithContrastivePrototypes,
} from '../tagAiSearch.ts';
import { WD_TAGGER_MODEL_VERSION } from '../wdTaggerClient.ts';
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
  for (let i = 0; i < dim; i++) vec[i] /= norm;
  return vec;
}

describe('Cross-Domain Style Debiasing, WD PMI Learner, Facet Balancing & Bounded Cache Hygiene', () => {
  let server: http.Server;
  let baseUrl = '';
  let folderId = 0;

  let photoTagId = 0;
  let illustTagId = 0;
  let poseRootId = 0;
  let squatPoseTagId = 0;
  let animeCreatorRootId = 0;
  let animeCreatorATagId = 0;

  const createdFileIds: number[] = [];

  function insertImageFile(name: string, stackId: number | null = null): number {
    const res = db
      .prepare(
        `INSERT INTO files (folder_id, filename, relative_path, ext, media_type, file_size, file_hash, content_hash, width, height, aspect_ratio, taken_at, mtime, stack_id)
         VALUES (?, ?, ?, '.png', 'image', 1024, ?, ?, 512, 512, 1.0, '2026-01-01T00:00:00Z', 1700000000000, ?)`
      )
      .run(folderId, name, name, `cd_hash_${name}`, `cd_chash_${name}`, stackId);
    const id = Number(res.lastInsertRowid);
    createdFileIds.push(id);
    return id;
  }

  beforeAll(async () => {
    ensureDirectories();
    initDatabase();
    setActiveEmbeddingModelId(CLIP_MODEL_VERSION);

    const fRes = db
      .prepare(
        'INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 0, 1)'
      )
      .run('CrossDomainTestFolder', INBOX_DIR);
    folderId = Number(fRes.lastInsertRowid);

    const medRootId = Number(
      db
        .prepare(
          "INSERT INTO tags (name, parent_id, is_category, is_exclusive, facet_role) VALUES ('CD媒体', NULL, 1, 1, 'medium')"
        )
        .run().lastInsertRowid
    );
    photoTagId = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id, media_domain) VALUES ('CD写真', ?, 'photo')")
        .run(medRootId).lastInsertRowid
    );
    illustTagId = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id, media_domain) VALUES ('CD絵', ?, 'illust')")
        .run(medRootId).lastInsertRowid
    );
    poseRootId = Number(
      db
        .prepare(
          "INSERT INTO tags (name, parent_id, is_category, facet_role, media_scope) VALUES ('CDポーズ', NULL, 1, 'pose', 'all')"
        )
        .run().lastInsertRowid
    );
    squatPoseTagId = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id) VALUES ('CD屈みポーズ', ?)")
        .run(poseRootId).lastInsertRowid
    );
    animeCreatorRootId = Number(
      db
        .prepare(
          "INSERT INTO tags (name, parent_id, is_category, facet_role, media_scope) VALUES ('CD絵師', NULL, 1, 'creator', 'illust,3d')"
        )
        .run().lastInsertRowid
    );
    animeCreatorATagId = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id) VALUES ('CD絵師甲', ?)")
        .run(animeCreatorRootId).lastInsertRowid
    );

    // Seed photo vectors (domain dim[0]=+0.92) & illust vectors (domain dim[1]=+0.92)
    // Shared pose content lives on dim[5]
    const seeded: Array<{ fileId: number; embedding: Float32Array }> = [];
    for (let i = 0; i < 6; i++) {
      const fid = insertImageFile(`photo_${i}.png`);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fid, photoTagId);
      const isPose = i < 2;
      seeded.push({
        fileId: fid,
        embedding: makeNormalizedVector([
          [0, 0.92],
          [5, isPose ? 0.38 : 0.0],
          [10 + i, 0.1],
        ]),
      });
    }

    for (let i = 0; i < 6; i++) {
      const fid = insertImageFile(`illust_${i}.png`);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fid, illustTagId);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fid, animeCreatorATagId);
      const isPose = i < 2;
      if (isPose) {
        db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fid, squatPoseTagId);
      }
      seeded.push({
        fileId: fid,
        embedding: makeNormalizedVector([
          [1, 0.92],
          [5, isPose ? 0.38 : 0.0],
          [20 + i, 0.1],
        ]),
      });
    }

    upsertFileEmbeddingsBatch(
      seeded.map((s) => ({ ...s, modelVersion: CLIP_MODEL_VERSION }))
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
    invalidateDomainCenteringCache();
    invalidateTagPrototypeCache();
    invalidateWdCorrelationCache();
  });

  it('removes domain centroid projection and retrieves cross-domain pose matches', () => {
    const mu = makeNormalizedVector([[0, 1]]);
    const raw = makeNormalizedVector([
      [0, 0.9],
      [5, 0.4],
    ]);
    const debiased = computeStyleDebiasedVector(raw, mu, 1.0);
    // Pure projection removal should zero out the domain component dim[0]
    expect(Math.abs(debiased[0])).toBeLessThan(1e-5);
    expect(debiased[5]).toBeGreaterThan(0.99);

    const allTags = db
      .prepare('SELECT id, name, parent_id, is_category, is_exclusive, facet_role, media_scope, media_domain FROM tags')
      .all() as Array<{
      id: number;
      name: string;
      parent_id: number | null;
      is_category: number;
      is_exclusive: number;
      facet_role: string;
      media_scope: string;
      media_domain: string;
    }>;
    const taxonomy = buildTagTaxonomyIndex(allTags);
    const idx = ensureVectorIndexLoaded(CLIP_MODEL_VERSION, CLIP_EMBEDDING_DIM);
    const cache = getOrBuildDomainCenteringCache(idx, taxonomy, getDbChangeStamp());
    expect(cache.validDomainCount).toBe(2);

    // Query with a photo having the shared pose component dim[5]
    const queryPhotoPose = makeNormalizedVector([
      [0, 0.92],
      [5, 0.38],
      [40, 0.05],
    ]);
    const inferred = inferFileMediaDomain(queryPhotoPose, [], cache);
    expect(inferred.domain).toBe('photo');
    expect(inferred.confidence).toBeGreaterThan(0.5);

    const crossHits = searchSimilarContentDebiased({
      queryVec: queryPhotoPose,
      queryDomain: 'photo',
      excludeFileId: -1,
      idx,
      cache,
      limit: 6,
      minSimilarity: 0.3,
    });
    const hitFileNames = crossHits.map((h) => {
      const r = db.prepare('SELECT filename FROM files WHERE id = ?').get(h.fileId) as { filename: string };
      return r.filename;
    });
    // Cross-domain matching must surface illust_0.png and illust_1.png (shared pose) ahead of non-pose items
    expect(hitFileNames.slice(0, 4)).toEqual(
      expect.arrayContaining(['illust_0.png', 'illust_1.png', 'photo_0.png', 'photo_1.png'])
    );
  });

  it('learns WD-EVA02 PMI correlations with stack_id deduplication and enforces bounded caches', async () => {
    // Insert 4 distinct positive files (plus 3 duplicate frames inside stack 9001) and 12 negative background files
    const targetTagId = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('独自日本語ポーズタグ', NULL)").run().lastInsertRowid
    );

    const wdPayload: Array<{
      fileId: number;
      tags: Array<{ name: string; rawName: string; score: number; category: 'general' | 'character' | 'rating' }>;
    }> = [];
    for (let i = 0; i < 4; i++) {
      const fid = insertImageFile(`pmi_pos_${i}.png`);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fid, targetTagId);
      wdPayload.push({
        fileId: fid,
        tags: [{ name: 'contrapposto', rawName: 'contrapposto', score: 0.85, category: 'general' }],
      });
    }
    // 3 frames in the same stack_id 9001 with unrelated noise tag -> should count only as 1 stack unit!
    const noiseTagId = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('スタックノイズタグ', NULL)").run().lastInsertRowid
    );
    for (let i = 0; i < 3; i++) {
      const fid = insertImageFile(`pmi_stack_${i}.png`, 9001);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fid, noiseTagId);
      wdPayload.push({
        fileId: fid,
        tags: [{ name: 'rare_stack_noise', rawName: 'rare_stack_noise', score: 0.8, category: 'general' }],
      });
    }
    for (let i = 0; i < 16; i++) {
      const fid = insertImageFile(`pmi_bg_${i}.png`);
      wdPayload.push({
        fileId: fid,
        tags: [{ name: 'simple_background', rawName: 'simple_background', score: 0.9, category: 'general' }],
      });
    }
    upsertFileAiTagsBatch(WD_TAGGER_MODEL_VERSION, wdPayload);

    const rebuilt = await rebuildTagWdCorrelations({ minTagSamples: 3, minCooccur: 3 });
    expect(rebuilt.correlationCount).toBeGreaterThanOrEqual(1);

    const lookup = getWdCorrelationLookup();
    const contrappostoHits = lookup.get('contrapposto') ?? [];
    expect(contrappostoHits.some((e) => e.tagId === targetTagId)).toBe(true);
    // Stack-deduped noise tag only had 1 effective unit (< 3 minCooccur) -> must NOT be learned
    expect(lookup.get('rare stack noise')).toBeUndefined();

    expect(getWdCorrelationCacheStats().loaded).toBe(true);
    invalidateWdCorrelationCache();
    expect(getWdCorrelationCacheStats().loaded).toBe(false);
  });

  it('enforces media_scope exclusion on confirmed domains and facet-balanced selection', () => {
    const taxonomy = buildTagTaxonomyIndex([
      { id: 1, name: '作者', parent_id: null, is_category: 1, facet_role: 'creator', media_scope: 'illust,3d' },
      { id: 2, name: '絵師1', parent_id: 1 },
      { id: 3, name: '絵師2', parent_id: 1 },
      { id: 4, name: '絵師3', parent_id: 1 },
      { id: 5, name: '衣装', parent_id: null, is_category: 1, facet_role: 'costume', media_scope: 'all' },
      { id: 6, name: '制服', parent_id: 5 },
      { id: 7, name: 'ポーズ', parent_id: null, is_category: 1, facet_role: 'pose', media_scope: 'all' },
      { id: 8, name: '座り', parent_id: 7 },
    ]);

    const voteMap = new Map([
      [2, { weightSum: 5.0, knnWeightSum: 5.0, hitCount: 5, maxSim: 0.9 }],
      [3, { weightSum: 4.5, knnWeightSum: 4.5, hitCount: 4, maxSim: 0.88 }],
      [4, { weightSum: 4.0, knnWeightSum: 4.0, hitCount: 3, maxSim: 0.85 }],
      [6, { weightSum: 2.0, knnWeightSum: 2.0, hitCount: 2, maxSim: 0.72 }],
      [8, { weightSum: 1.8, knnWeightSum: 1.8, hitCount: 2, maxSim: 0.7 }],
    ]);

    // Soft attenuation on inferred photo
    const softRes = applyMediaScopeAdjustment({
      voteMap: new Map(Array.from(voteMap.entries()).map(([k, v]) => [k, { ...v }])),
      taxonomy,
      confirmedDomains: new Set(),
      inferredDomain: 'photo',
      inferredConfidence: 0.2,
    });
    expect(softRes.excludedCount).toBe(0);
    expect(softRes.attenuatedCount).toBe(3);

    // Hard exclusion on confirmed photo
    const confirmedMap = new Map(Array.from(voteMap.entries()).map(([k, v]) => [k, { ...v }]));
    const hardRes = applyMediaScopeAdjustment({
      voteMap: confirmedMap,
      taxonomy,
      confirmedDomains: new Set(['photo']),
      inferredDomain: null,
      inferredConfidence: 0,
    });
    expect(hardRes.excludedCount).toBe(3);
    expect(confirmedMap.has(2)).toBe(false);
    expect(confirmedMap.has(6)).toBe(true);

    // Facet balancing keeps pose & costume even when creator dominates scores
    const balanced = selectFacetBalancedSuggestions({
      voteMap,
      taxonomy,
      missingFacets: [{ facetRole: 'pose' }, { facetRole: 'costume' }],
      limit: 3,
      maxPerFacet: 4,
    });
    const pickedRoles = balanced.suggestions.map((s) => s.facetRole);
    expect(pickedRoles).toContain('pose');
    expect(pickedRoles).toContain('costume');
  });

  it('matches SigLIP 2 768d dimension inside contrastive prototypes and clears dependent caches on index drop', () => {
    const f1 = insertImageFile('siglip_a.png');
    const f2 = insertImageFile('siglip_b.png');
    const tagId = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('SigLIP検証タグ', NULL)").run().lastInsertRowid
    );
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(f1, tagId);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(f2, tagId);

    const v1 = makeNormalizedVector([[0, 0.9], [1, 0.4]], SIGLIP2_EMBEDDING_DIM);
    const v2 = makeNormalizedVector([[0, 0.88], [1, 0.45]], SIGLIP2_EMBEDDING_DIM);
    upsertFileEmbeddingsBatch([
      { fileId: f1, embedding: v1, modelVersion: SIGLIP2_MODEL_VERSION },
      { fileId: f2, embedding: v2, modelVersion: SIGLIP2_MODEL_VERSION },
    ]);
    dropModelVectorIndexFromMemory(SIGLIP2_MODEL_VERSION);
    upsertVectorsInMemoryIndex(
      [
        { fileId: f1, embedding: v1 },
        { fileId: f2, embedding: v2 },
      ],
      SIGLIP2_MODEL_VERSION
    );

    const scores = scoreCandidateTagsWithContrastivePrototypes(
      -1,
      v1,
      [tagId],
      10,
      SIGLIP2_MODEL_VERSION
    );
    expect(scores.has(tagId)).toBe(true);
    expect(getTagPrototypeCacheStats().size).toBeGreaterThan(0);

    // Dropping the vector index MUST evict both prototype cache and domain centering cache
    const idx = ensureVectorIndexLoaded(SIGLIP2_MODEL_VERSION, SIGLIP2_EMBEDDING_DIM);
    getOrBuildDomainCenteringCache(idx, buildTagTaxonomyIndex([]), getDbChangeStamp());
    expect(getDomainCenteringCacheStats().models).toContain(SIGLIP2_MODEL_VERSION);

    dropModelVectorIndexFromMemory(SIGLIP2_MODEL_VERSION);
    expect(getTagPrototypeCacheStats().size).toBe(0);
    expect(getDomainCenteringCacheStats().models).not.toContain(SIGLIP2_MODEL_VERSION);
  });

  it('returns v3 facet/mediaContext/guidance payload from /api/ai/suggest-tags/:fileId', async () => {
    const queryFileId = createdFileIds[0]; // photo_0.png (has photoTagId)
    const res = await fetch(`${baseUrl}/api/ai/suggest-tags/${queryFileId}?limit=8&minSim=0.4`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      suggestions: Array<{ id: number }>;
      suggestionsByFacet?: unknown[];
      mediaContext?: { confirmedDomains: string[] };
      guidance?: { missingFacets: unknown[]; exclusiveConflicts: unknown[]; softHints: unknown[] };
      algorithm?: { version: string; activeModelId: string };
    };
    expect(body.ok).toBe(true);
    expect(body.algorithm?.version).toBe('v3_facet_domain_wdpmi');
    expect(body.algorithm?.activeModelId).toBe(CLIP_MODEL_VERSION);
    expect(body.mediaContext?.confirmedDomains).toContain('photo');
    // animeCreatorATagId (illust,3d scoped) MUST NOT appear on confirmed photo
    expect(body.suggestions.some((s) => s.id === animeCreatorATagId)).toBe(false);
    expect(Array.isArray(body.suggestionsByFacet)).toBe(true);
    expect(Array.isArray(body.guidance?.missingFacets)).toBe(true);
  });
});
