import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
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
  dropModelVectorIndexFromMemory,
  ensureVectorIndexLoaded,
  upsertVectorsInMemoryIndex,
} from '../aiEngine.ts';
import * as aiModels from '../aiModels.ts';
import * as siglip2Client from '../siglip2Client.ts';
import { setManualBatchRunningFlag } from '../aiAutoScheduler.ts';
import { WD_TAGGER_MODEL_VERSION } from '../wdTaggerClient.ts';
import {
  applyExclusiveCategoryCompetition,
  applyMediaScopeAdjustment,
  evaluateLearnedWdCorrelationWeight,
  selectFacetBalancedSuggestions,
  type TagVoteBucket,
} from '../aiTagSuggestScoring.ts';
import {
  executeHybridTagAiSearch,
  invalidateTagPrototypeCache,
  scoreContrastivePrototype,
  type TagNegativePrototype,
  type TagVisualPrototypes,
} from '../tagAiSearch.ts';
import {
  getAiReviewQueue,
  invalidateReviewQueuePrototypeCache,
} from '../aiReviewQueue.ts';
import {
  INFERRED_MEDIA_DOMAIN_MIN_CONFIDENCE,
  buildTagTaxonomyIndex,
  detectFileTaxonomyGuidance,
  suggestInitialTaxonomyMappings,
} from '../tagTaxonomy.ts';
import {
  getOrBuildDomainCenteringCache,
  invalidateDomainCenteringCache,
} from '../aiDomainCentering.ts';
import {
  getWdCorrelationLookup,
  invalidateWdCorrelationCache,
  rebuildTagWdCorrelations,
} from '../wdCorrelationLearner.ts';
import {
  INFERRED_MEDIA_DOMAIN_MIN_CONFIDENCE as CLIENT_INFERRED_MIN_CONFIDENCE,
  buildClientTagTaxonomy,
  formatMediaScopeLabel,
  normalizeFacetRole as clientNormalizeFacetRole,
  normalizeMediaDomain as clientNormalizeMediaDomain,
  normalizeMediaScope as clientNormalizeMediaScope,
} from '../../src/utils/tagTaxonomy.ts';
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

describe('Stage 2 Batch B — AI Logic, Taxonomy, Review Queue & AI Routes Regressions', () => {
  let server: http.Server;
  let baseUrl = '';
  let folderId = 0;
  let fileSeq = 0;

  function insertImageFile(prefix: string, stackId: number | null = null): number {
    fileSeq++;
    const name = `${prefix}_${fileSeq}.png`;
    const res = db
      .prepare(
        `INSERT INTO files (folder_id, filename, relative_path, ext, media_type, file_size, file_hash, content_hash, width, height, aspect_ratio, taken_at, mtime, stack_id)
         VALUES (?, ?, ?, '.png', 'image', 1024, ?, ?, 512, 512, 1.0, '2026-01-01T00:00:00Z', 1700000000000, ?)`
      )
      .run(folderId, name, name, `b2_hash_${name}`, `b2_chash_${name}`, stackId);
    return Number(res.lastInsertRowid);
  }

  function clearMutableTables() {
    db.prepare('DELETE FROM file_ai_tag_rejections').run();
    db.prepare('DELETE FROM file_ai_tags').run();
    db.prepare('DELETE FROM tag_wd_correlations').run();
    db.prepare('DELETE FROM file_embeddings').run();
    db.prepare('DELETE FROM file_tags').run();
    db.prepare('DELETE FROM files').run();
    db.prepare('DELETE FROM tags').run();
    dropModelVectorIndexFromMemory(CLIP_MODEL_VERSION);
    dropModelVectorIndexFromMemory(aiModels.SIGLIP2_MODEL_VERSION);
    invalidateTagPrototypeCache();
    invalidateDomainCenteringCache();
    invalidateReviewQueuePrototypeCache();
    invalidateWdCorrelationCache();
    aiModels.setActiveEmbeddingModelId(CLIP_MODEL_VERSION);
  }

  beforeAll(async () => {
    ensureDirectories();
    initDatabase();
    clearMutableTables();

    const fRes = db
      .prepare(
        'INSERT INTO watched_folders (name, path, is_default_inbox, enabled) VALUES (?, ?, 1, 1)'
      )
      .run('Stage2BatchBInbox', INBOX_DIR);
    folderId = Number(fRes.lastInsertRowid);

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
    vi.restoreAllMocks();
    setManualBatchRunningFlag(false);
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    setManualBatchRunningFlag(false);
    clearMutableTables();
  });

  it('High #7: excludes exclusive-competition losers zeroed to weightSum=0 even on missing-facet Pass 2', () => {
    const taxonomy = buildTagTaxonomyIndex([
      {
        id: 1,
        name: 'Medium',
        parent_id: null,
        is_category: 1,
        is_exclusive: 1,
        facet_role: 'medium',
      },
      { id: 2, name: 'Illust', parent_id: 1 },
      { id: 3, name: 'Photo', parent_id: 1 },
      { id: 4, name: 'Pose', parent_id: null, is_category: 1, facet_role: 'pose' },
      { id: 5, name: 'Standing', parent_id: 4 },
    ]);
    const tagDict = new Map([
      [1, { id: 1, parent_id: null, is_category: 1, is_exclusive: 1 }],
      [2, { id: 2, parent_id: 1 }],
      [3, { id: 3, parent_id: 1 }],
      [4, { id: 4, parent_id: null, is_category: 1 }],
      [5, { id: 5, parent_id: 4 }],
    ]);

    const voteMap = new Map<number, TagVoteBucket>([
      [2, { weightSum: 4.0, knnWeightSum: 4.0, hitCount: 4, maxSim: 0.91 }],
      // Loser has hitCount >= 2 and maxSim >= 0.78, but 4.0 * 0.35 = 1.4 > 1.0 zeroes weightSum to 0
      [3, { weightSum: 1.0, knnWeightSum: 1.0, hitCount: 3, maxSim: 0.82 }],
      // Non-finite weight must also be skipped
      [5, { weightSum: Number.NaN, knnWeightSum: 1.0, hitCount: 3, maxSim: 0.85 }],
    ]);

    applyExclusiveCategoryCompetition(voteMap, tagDict, taxonomy);
    expect(voteMap.get(3)!.weightSum).toBe(0);

    const { suggestions, suggestionsByFacet } = selectFacetBalancedSuggestions({
      voteMap,
      taxonomy,
      missingFacets: [{ facetRole: 'medium' }, { facetRole: 'pose' }],
      limit: 10,
      maxPerFacet: 4,
      locale: 'en',
    });

    expect(suggestions.map((s) => s.id)).toEqual([2]);
    const mediumGroup = suggestionsByFacet.find((g) => g.facetRole === 'medium');
    expect(mediumGroup?.items.map((i) => i.id)).toEqual([2]);
    expect(suggestionsByFacet.find((g) => g.facetRole === 'pose')).toBeUndefined();
  });

  it('High #8: skips SigLIP 2 text encoder on pure #tag -#negTag queries and strips -negTag when text encoding runs', async () => {
    const posTagId = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('タイプ甲', NULL)").run().lastInsertRowid
    );
    const negTagId = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('別背景群', NULL)").run().lastInsertRowid
    );
    const emptyTagId = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('未登録タグ', NULL)").run().lastInsertRowid
    );

    const fPos = insertImageFile('siglip_pos');
    const fNeg = insertImageFile('siglip_neg');
    const fCand = insertImageFile('siglip_cand');
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fPos, posTagId);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fNeg, negTagId);

    const dim = aiModels.SIGLIP2_EMBEDDING_DIM;
    const vecs = [
      { fileId: fPos, embedding: makeNormalizedVector([[0, 0.9], [1, 0.4]], dim) },
      { fileId: fNeg, embedding: makeNormalizedVector([[2, 0.95], [3, 0.3]], dim) },
      { fileId: fCand, embedding: makeNormalizedVector([[0, 0.88], [1, 0.47]], dim) },
    ];
    upsertFileEmbeddingsBatch(
      vecs.map((v) => ({ ...v, modelVersion: aiModels.SIGLIP2_MODEL_VERSION }))
    );
    upsertVectorsInMemoryIndex(vecs, aiModels.SIGLIP2_MODEL_VERSION);

    aiModels.setActiveEmbeddingModelId(aiModels.SIGLIP2_MODEL_VERSION);
    vi.spyOn(aiModels, 'isEmbeddingModelFilesReady').mockReturnValue(true);
    const textSpy = vi
      .spyOn(siglip2Client, 'embedSiglip2TextInWorker')
      .mockImplementation(async () => ({
        embedding: makeNormalizedVector([[0, 1]], dim),
        provider: 'SigLIP2-Mock',
      }));

    // 1. Pure explicit `#tag -#negTag` with usable prototypes -> MUST NOT call text encoder
    const pureRes = await executeHybridTagAiSearch({
      rawQuery: '#タイプ甲 -#別背景群',
      limit: 20,
      threshold: 0.1,
      untaggedOnly: false,
      favoriteOnly: false,
      includeAlreadyTagged: true,
    });
    expect(pureRes.usedTagPrototypes).toBe(true);
    expect(pureRes.usedClipText).toBe(false);
    expect(textSpy).not.toHaveBeenCalled();

    // 2. Mixed `#tag visualText -#negTag` -> text encoder receives ONLY positive visual text ("夕焼け")
    const mixedRes = await executeHybridTagAiSearch({
      rawQuery: '#タイプ甲 夕焼け -#別背景群',
      limit: 20,
      threshold: 0.1,
      untaggedOnly: false,
      favoriteOnly: false,
      includeAlreadyTagged: true,
    });
    expect(mixedRes.usedClipText).toBe(true);
    expect(textSpy).toHaveBeenCalledTimes(1);
    expect(textSpy).toHaveBeenCalledWith('夕焼け');

    // 3. Explicit `#emptyTag -#negTag` with NO usable prototypes -> text encoder gets clean positive tag name only
    textSpy.mockClear();
    expect(emptyTagId).toBeGreaterThan(0);
    const noProtoRes = await executeHybridTagAiSearch({
      rawQuery: '#未登録タグ -#別背景群',
      limit: 20,
      threshold: 0.1,
      untaggedOnly: false,
      favoriteOnly: false,
      includeAlreadyTagged: true,
    });
    expect(noProtoRes.usedTagPrototypes).toBe(false);
    expect(noProtoRes.usedClipText).toBe(true);
    expect(textSpy).toHaveBeenCalledTimes(1);
    expect(textSpy).toHaveBeenCalledWith('未登録タグ');
  });

  it('High #9 & Medium #10: handles 450+ exclusive siblings and descendants via chunked batched queries', async () => {
    const exRootId = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id, is_category, is_exclusive) VALUES ('巨大作者群', NULL, 1, 1)")
        .run().lastInsertRowid
    );
    const targetCreatorId = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('対象作者0', ?)").run(exRootId)
        .lastInsertRowid
    );

    const insertTagStmt = db.prepare('INSERT INTO tags (name, parent_id) VALUES (?, ?)');
    const sibIds: number[] = [];
    const tx = db.transaction(() => {
      for (let i = 1; i <= 450; i++) {
        sibIds.push(Number(insertTagStmt.run(`別作者_${i}`, exRootId).lastInsertRowid));
      }
    });
    tx();

    const posFile = insertImageFile('bulk_pos');
    const rivalFile1 = insertImageFile('bulk_rival_1');
    const rivalFile2 = insertImageFile('bulk_rival_2');
    const candFile = insertImageFile('bulk_cand');

    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(posFile, targetCreatorId);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(rivalFile1, sibIds[0]);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(rivalFile2, sibIds[449]);

    const vecs = [
      { fileId: posFile, embedding: makeNormalizedVector([[0, 0.9], [1, 0.43]]) },
      { fileId: rivalFile1, embedding: makeNormalizedVector([[0, 0.5], [2, 0.86]]) },
      { fileId: rivalFile2, embedding: makeNormalizedVector([[0, 0.5], [3, 0.86]]) },
      { fileId: candFile, embedding: makeNormalizedVector([[0, 0.88], [1, 0.47]]) },
    ];
    upsertFileEmbeddingsBatch(vecs.map((v) => ({ ...v, modelVersion: CLIP_MODEL_VERSION })));
    upsertVectorsInMemoryIndex(vecs, CLIP_MODEL_VERSION);

    const res = await executeHybridTagAiSearch({
      rawQuery: '#対象作者0',
      limit: 50,
      threshold: 0.1,
      untaggedOnly: false,
      favoriteOnly: false,
      includeAlreadyTagged: true,
    });

    expect(res.exclusiveSiblingExcludedCount).toBe(2);
    const hitIds = res.matches.map((m) => m.fileId);
    expect(hitIds).toContain(candFile);
    expect(hitIds).not.toContain(rivalFile1);
    expect(hitIds).not.toContain(rivalFile2);
  });

  it('High #10: matches tag names containing "/" directly while preserving parent/child path disambiguation', async () => {
    const worksRoot = Number(
      db.prepare("INSERT INTO tags (name, parent_id, is_category) VALUES ('作品', NULL, 1)").run()
        .lastInsertRowid
    );
    const fateZeroId = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('Fate/Zero', ?)").run(worksRoot)
        .lastInsertRowid
    );
    const fateStayId = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('Fate/stay night', ?)").run(worksRoot)
        .lastInsertRowid
    );

    const workA = Number(
      db.prepare("INSERT INTO tags (name, parent_id, is_category) VALUES ('作品A', NULL, 1)").run()
        .lastInsertRowid
    );
    const scaleRoot = Number(
      db.prepare("INSERT INTO tags (name, parent_id, is_category) VALUES ('被写体', NULL, 1)").run()
        .lastInsertRowid
    );
    const workADai = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('大', ?)").run(workA).lastInsertRowid
    );
    const scaleDai = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('大', ?)").run(scaleRoot).lastInsertRowid
    );

    const f1 = insertImageFile('fate_zero');
    const f2 = insertImageFile('fate_stay');
    const f3 = insertImageFile('work_a_dai');
    const f4 = insertImageFile('scale_dai');
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(f1, fateZeroId);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(f2, fateStayId);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(f3, workADai);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(f4, scaleDai);

    const vecs = [
      { fileId: f1, embedding: makeNormalizedVector([[0, 1]]) },
      { fileId: f2, embedding: makeNormalizedVector([[1, 1]]) },
      { fileId: f3, embedding: makeNormalizedVector([[2, 1]]) },
      { fileId: f4, embedding: makeNormalizedVector([[3, 1]]) },
    ];
    upsertFileEmbeddingsBatch(vecs.map((v) => ({ ...v, modelVersion: CLIP_MODEL_VERSION })));
    upsertVectorsInMemoryIndex(vecs, CLIP_MODEL_VERSION);

    const fzRes = await executeHybridTagAiSearch({
      rawQuery: '#Fate/Zero',
      limit: 10,
      threshold: 0.1,
      untaggedOnly: false,
      favoriteOnly: false,
      includeAlreadyTagged: true,
    });
    expect(fzRes.matchedTags.map((t) => t.id)).toEqual([fateZeroId]);
    expect(fzRes.matchedTags[0].matchType).toBe('exact');

    const fsRes = await executeHybridTagAiSearch({
      rawQuery: '#Fate/stay',
      limit: 10,
      threshold: 0.1,
      untaggedOnly: false,
      favoriteOnly: false,
      includeAlreadyTagged: true,
    });
    expect(fsRes.matchedTags.map((t) => t.id)).toEqual([fateStayId]);

    const pathRes = await executeHybridTagAiSearch({
      rawQuery: '#作品A/大',
      limit: 10,
      threshold: 0.1,
      untaggedOnly: false,
      favoriteOnly: false,
      includeAlreadyTagged: true,
    });
    expect(pathRes.matchedTags.map((t) => t.id)).toEqual([workADai]);
  });

  it('High #11: escapes LIKE wildcards and avoids silent 24-term truncation in WD-EVA02 tag search', async () => {
    const parentId = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('巨大WD親タグ', NULL)").run()
        .lastInsertRowid
    );
    const wildcardTagId = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id, aliases) VALUES ('パーセント検証', NULL, '100%, a_b')")
        .run().lastInsertRowid
    );

    // Add 30 child tags so total likeTerms > 24
    for (let i = 1; i <= 30; i++) {
      db.prepare('INSERT INTO tags (name, parent_id) VALUES (?, ?)').run(`wd_child_${i}`, parentId);
    }

    const seedFile = insertImageFile('wd_seed');
    const hit30File = insertImageFile('wd_hit_30');
    const wildFalseFile = insertImageFile('wd_wild_false');
    const wildSeedFile = insertImageFile('wd_wild_seed');

    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(seedFile, parentId);
    db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(wildSeedFile, wildcardTagId);

    const vecs = [
      { fileId: seedFile, embedding: makeNormalizedVector([[0, 0.9], [1, 0.43]]) },
      { fileId: hit30File, embedding: makeNormalizedVector([[0, 0.85], [1, 0.52]]) },
      { fileId: wildSeedFile, embedding: makeNormalizedVector([[4, 0.9], [5, 0.43]]) },
      { fileId: wildFalseFile, embedding: makeNormalizedVector([[4, 0.85], [5, 0.52]]) },
    ];
    upsertFileEmbeddingsBatch(vecs.map((v) => ({ ...v, modelVersion: CLIP_MODEL_VERSION })));
    upsertVectorsInMemoryIndex(vecs, CLIP_MODEL_VERSION);

    upsertFileAiTagsBatch(WD_TAGGER_MODEL_VERSION, [
      {
        fileId: hit30File,
        tags: [{ name: 'wd child 30', rawName: 'wd_child_30', category: 'general', score: 0.9 }],
      },
      {
        fileId: wildFalseFile,
        tags: [{ name: 'axb_unrelated', rawName: 'axb_unrelated', category: 'general', score: 0.9 }],
      },
    ]);

    // Term #30 (beyond old 24-term cap) must still produce a WD match
    const manyRes = await executeHybridTagAiSearch({
      rawQuery: '#巨大WD親タグ',
      limit: 20,
      threshold: 0.1,
      untaggedOnly: false,
      favoriteOnly: false,
      includeAlreadyTagged: false,
    });
    expect(manyRes.usedWdTagger).toBe(true);
    expect(manyRes.wdMatchedCount).toBeGreaterThanOrEqual(1);
    expect(manyRes.matches.map((m) => m.fileId)).toContain(hit30File);

    // Wildcard alias `100%` / `a_b` must NOT match `axb_unrelated`
    const wildRes = await executeHybridTagAiSearch({
      rawQuery: '#パーセント検証',
      limit: 20,
      threshold: 0.1,
      untaggedOnly: false,
      favoriteOnly: false,
      includeAlreadyTagged: false,
    });
    expect(wildRes.wdMatchedCount).toBe(0);
  });

  it('High #12: eliminates 0-item review queue cliff on >limit unembedded items and prioritizes deep exclusive tags past 80', () => {
    // 1. Empty-queue cliff check: 50 unreviewed images with 0 embeddings and limit = 20
    for (let i = 0; i < 50; i++) {
      insertImageFile(`unembedded_${i}`);
    }
    const cliffQueue = getAiReviewQueue({ mode: 'review', limit: 20 });
    expect(cliffQueue.items.length).toBe(20);
    expect(cliffQueue.totalMatched).toBe(50);

    // 2. Deep exclusive tags prioritized ahead of 85 non-exclusive high-count tags
    clearMutableTables();
    const seededVecs: Array<{ fileId: number; embedding: Float32Array }> = [];

    // Create 85 non-exclusive tags with 3 samples each (would previously fill all 80 prototype slots)
    const nonExFiles: number[] = [];
    for (let i = 0; i < 3; i++) {
      const fid = insertImageFile(`nonex_seed_${i}`);
      db.prepare(
        "UPDATE files SET ai_reviewed_at = '2026-01-10 00:00:00', ai_review_level = 1 WHERE id = ?"
      ).run(fid);
      nonExFiles.push(fid);
      seededVecs.push({ fileId: fid, embedding: makeNormalizedVector([[30 + i, 1]]) });
    }
    for (let t = 0; t < 85; t++) {
      const tid = Number(
        db.prepare('INSERT INTO tags (name, parent_id) VALUES (?, NULL)').run(`一般タグ_${t}`)
          .lastInsertRowid
      );
      for (const fid of nonExFiles) {
        db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fid, tid);
      }
    }

    // Create deep multi-level exclusive category: ExRoot > BranchA > DeepLeafA vs ExRoot > BranchB > DeepLeafB
    const exRoot = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id, is_category, is_exclusive) VALUES ('深層排他ルート', NULL, 1, 1)")
        .run().lastInsertRowid
    );
    const branchA = Number(
      db.prepare("INSERT INTO tags (name, parent_id, is_category) VALUES ('中間A', ?, 1)").run(exRoot)
        .lastInsertRowid
    );
    const deepLeafA = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('深層葉A', ?)").run(branchA)
        .lastInsertRowid
    );
    const branchB = Number(
      db.prepare("INSERT INTO tags (name, parent_id, is_category) VALUES ('中間B', ?, 1)").run(exRoot)
        .lastInsertRowid
    );
    const deepLeafB = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('深層葉B', ?)").run(branchB)
        .lastInsertRowid
    );

    for (let i = 0; i < 2; i++) {
      const fA = insertImageFile(`deep_a_${i}`);
      const fB = insertImageFile(`deep_b_${i}`);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fA, deepLeafA);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fB, deepLeafB);
      db.prepare(
        "UPDATE files SET ai_reviewed_at = '2026-01-10 00:00:00', ai_review_level = 1 WHERE id IN (?, ?)"
      ).run(fA, fB);
      seededVecs.push({ fileId: fA, embedding: makeNormalizedVector([[0, 0.55], [1, 0.83]]) });
      seededVecs.push({ fileId: fB, embedding: makeNormalizedVector([[0, 0.55], [2, 0.83]]) });
    }

    const conflictFile = insertImageFile('deep_conflict');
    seededVecs.push({
      fileId: conflictFile,
      embedding: makeNormalizedVector([[0, 0.56], [1, 0.58], [2, 0.59]]),
    });

    upsertFileEmbeddingsBatch(
      seededVecs.map((v) => ({ ...v, modelVersion: CLIP_MODEL_VERSION }))
    );
    upsertVectorsInMemoryIndex(seededVecs, CLIP_MODEL_VERSION);

    const deepQueue = getAiReviewQueue({ mode: 'review', limit: 10, locale: 'en' });
    const conflictItem = deepQueue.items.find((i) => i.id === conflictFile);
    expect(conflictItem).toBeDefined();
    expect(conflictItem?.conflictPairs.length).toBe(1);
    expect(conflictItem?.conflictPairs[0].parentTagId).toBe(exRoot);
  });

  it('Medium #1, #2 & Low: localizes missingFacets, unifies confidence threshold, mirrors client normalization, and fixes creator word boundary', () => {
    expect(INFERRED_MEDIA_DOMAIN_MIN_CONFIDENCE).toBe(0.05);
    expect(CLIENT_INFERRED_MIN_CONFIDENCE).toBe(INFERRED_MEDIA_DOMAIN_MIN_CONFIDENCE);

    const taxonomy = buildTagTaxonomyIndex([
      { id: 1, name: 'Costume', parent_id: null, is_category: 1, facet_role: 'costume', media_scope: 'all' },
      { id: 2, name: 'Creator', parent_id: null, is_category: 1, facet_role: 'creator', media_scope: 'illust,3d' },
      { id: 3, name: 'Artist1', parent_id: 2 },
    ]);

    // English missingFacets must use English labels, not Japanese
    const guidanceEn = detectFileTaxonomyGuidance({
      attachedTagIds: new Set(),
      taxonomy,
      confirmedDomains: new Set(),
      inferredDomain: 'photo',
      inferredConfidence: 0.05,
      locale: 'en',
    });
    const costumeMissingEn = guidanceEn.missingFacets.find((m) => m.facetRole === 'costume');
    expect(costumeMissingEn?.label).toBe('Costume');
    // Confidence 0.05 meets unified threshold -> hides illust,3d-only creator on inferred photo
    expect(guidanceEn.missingFacets.find((m) => m.facetRole === 'creator')).toBeUndefined();

    // Japanese locale still returns Japanese label
    const guidanceJa = detectFileTaxonomyGuidance({
      attachedTagIds: new Set(),
      taxonomy,
      confirmedDomains: new Set(),
      inferredDomain: 'photo',
      inferredConfidence: 0.049,
      locale: 'ja',
    });
    expect(guidanceJa.missingFacets.find((m) => m.facetRole === 'costume')?.label).toBe('衣装');
    // Confidence 0.049 is below threshold -> creator still visible
    expect(guidanceJa.missingFacets.find((m) => m.facetRole === 'creator')).toBeDefined();

    // Media scope attenuation aligns with exact same 0.05 threshold
    const votesAtThreshold = new Map<number, TagVoteBucket>([
      [3, { weightSum: 2.0, knnWeightSum: 2.0, hitCount: 2, maxSim: 0.8 }],
    ]);
    const atRes = applyMediaScopeAdjustment({
      voteMap: votesAtThreshold,
      taxonomy,
      confirmedDomains: new Set(),
      inferredDomain: 'photo',
      inferredConfidence: 0.05,
    });
    expect(atRes.attenuatedCount).toBe(1);
    expect(votesAtThreshold.get(3)!.weightSum).toBeCloseTo(0.9, 5);

    // Client taxonomy normalization parity + cyclic parent_id safety
    expect(clientNormalizeFacetRole(' Pose ')).toBe('pose');
    expect(clientNormalizeFacetRole('unknown')).toBe('');
    expect(clientNormalizeMediaDomain('3D')).toBe('3d');
    expect(clientNormalizeMediaScope('3d, illust')).toBe('illust,3d');
    expect(clientNormalizeMediaScope('photo,illust,3d')).toBe('all');
    expect(formatMediaScopeLabel('3d, photo', 'en')).toBe('Photo / 3D');

    const clientTax = buildClientTagTaxonomy([
      {
        id: 10,
        name: 'CycleA',
        color: '#fff',
        parent_id: 11,
        is_pinned: 0,
        sort_order: 0,
        facet_role: ' Pose ' as unknown as 'pose',
        media_scope: '3d, illust',
        media_domain: '3D' as unknown as '3d',
      },
      {
        id: 11,
        name: 'CycleB',
        color: '#fff',
        parent_id: 10,
        is_pinned: 0,
        sort_order: 1,
        facet_role: 'invalid_role' as unknown as '',
        media_scope: '',
        media_domain: '',
      },
    ]);
    expect(clientTax.byId.get(10)?.ownFacetRole).toBe('pose');
    expect(clientTax.byId.get(10)?.effectiveMediaScope).toBe('illust,3d');
    expect(clientTax.byId.get(10)?.effectiveMediaDomain).toBe('3d');
    expect(clientTax.byId.get(11)?.effectiveFacetRole).toBe('pose');
    expect(clientTax.byId.get(11)?.effectiveMediaScope).toBe('illust,3d');
    expect(clientTax.byId.get(11)?.effectiveMediaDomain).toBe('3d');

    // Word boundary on !/\bai\b/ allows "Painter", "Main Artist", "Portrait Creator" while skipping "AI Author"
    const initialSuggestions = suggestInitialTaxonomyMappings(
      [
        { id: 101, name: 'Painter', parent_id: null },
        { id: 102, name: 'Main Artist', parent_id: null },
        { id: 103, name: 'Portrait Creator', parent_id: null },
        { id: 104, name: 'AI Author', parent_id: null },
      ],
      'en'
    );
    const sugMap = new Map(initialSuggestions.map((s) => [s.tagId, s.recommended.facet_role]));
    expect(sugMap.get(101)).toBe('creator');
    expect(sugMap.get(102)).toBe('creator');
    expect(sugMap.get(103)).toBe('creator');
    expect(sugMap.get(104)).toBeUndefined();
  });

  it('Medium #11: preserves unlabelled samples in per-domain sub-prototype allocation and excludes ambiguous multi-domain files', async () => {
    const medRoot = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id, is_category, facet_role) VALUES ('Media', NULL, 1, 'medium')")
        .run().lastInsertRowid
    );
    const photoTag = Number(
      db.prepare("INSERT INTO tags (name, parent_id, media_domain) VALUES ('Photo', ?, 'photo')").run(medRoot)
        .lastInsertRowid
    );
    const illustTag = Number(
      db.prepare("INSERT INTO tags (name, parent_id, media_domain) VALUES ('Illust', ?, 'illust')").run(medRoot)
        .lastInsertRowid
    );
    const poseRoot = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id, is_category, facet_role) VALUES ('Pose', NULL, 1, 'pose')")
        .run().lastInsertRowid
    );
    const wavePose = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('WavePose', ?)").run(poseRoot)
        .lastInsertRowid
    );

    const vecs: Array<{ fileId: number; embedding: Float32Array }> = [];
    // 2 photo samples (dim 0)
    for (let i = 0; i < 2; i++) {
      const fid = insertImageFile(`p_${i}`);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fid, photoTag);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fid, wavePose);
      vecs.push({ fileId: fid, embedding: makeNormalizedVector([[0, 1]]) });
    }
    // 2 illust samples (dim 1)
    for (let i = 0; i < 2; i++) {
      const fid = insertImageFile(`i_${i}`);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fid, illustTag);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fid, wavePose);
      vecs.push({ fileId: fid, embedding: makeNormalizedVector([[1, 1]]) });
    }
    // 20 unlabelled samples along dim 2 (majority!)
    for (let i = 0; i < 20; i++) {
      const fid = insertImageFile(`u_${i}`);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fid, wavePose);
      vecs.push({ fileId: fid, embedding: makeNormalizedVector([[2, 1]]) });
    }
    // Candidate matching the unlabelled dim 2 cluster
    const unlabelledTarget = insertImageFile('u_target');
    vecs.push({ fileId: unlabelledTarget, embedding: makeNormalizedVector([[2, 1]]) });

    upsertFileEmbeddingsBatch(vecs.map((v) => ({ ...v, modelVersion: CLIP_MODEL_VERSION })));
    upsertVectorsInMemoryIndex(vecs, CLIP_MODEL_VERSION);

    const res = await executeHybridTagAiSearch({
      rawQuery: '#WavePose',
      limit: 10,
      threshold: 0.2,
      untaggedOnly: false,
      favoriteOnly: false,
      includeAlreadyTagged: false,
    });
    // Because unlabelled samples are NOT discarded, u_target achieves a high sub-prototype match!
    const hit = res.matches.find((m) => m.fileId === unlabelledTarget);
    expect(hit).toBeDefined();
    expect(hit!.similarity).toBeGreaterThan(0.5);
  });

  it('Medium #12: deduplicates interleaved stacks accurately using ORDER BY f.stack_id streaming', async () => {
    const tagGood = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('スタック正常タグ', NULL)").run()
        .lastInsertRowid
    );
    const tagDupStack = Number(
      db.prepare("INSERT INTO tags (name, parent_id) VALUES ('同一スタック重複タグ', NULL)").run()
        .lastInsertRowid
    );

    const wdRows: Array<{
      fileId: number;
      tags: Array<{ name: string; rawName: string; category: 'general'; score: number }>;
    }> = [];

    // Interleave non-stacked, stack 100, and stack 200 rows in insertion order to verify ORDER BY f.stack_id grouping
    for (let i = 0; i < 4; i++) {
      const fGood = insertImageFile(`s_good_${i}`, null);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fGood, tagGood);
      wdRows.push({
        fileId: fGood,
        tags: [{ name: 'starry sky', rawName: 'starry_sky', category: 'general', score: 0.9 }],
      });

      const fStack100 = insertImageFile(`s100_${i}`, 100);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fStack100, tagDupStack);
      wdRows.push({
        fileId: fStack100,
        tags: [{ name: 'only_one_stack', rawName: 'only_one_stack', category: 'general', score: 0.9 }],
      });

      const fStack200 = insertImageFile(`s200_${i}`, 200);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fStack200, tagDupStack);
      wdRows.push({
        fileId: fStack200,
        tags: [{ name: 'only_one_stack', rawName: 'only_one_stack', category: 'general', score: 0.9 }],
      });
    }
    for (let i = 0; i < 16; i++) {
      const bg = insertImageFile(`s_bg_${i}`, null);
      wdRows.push({
        fileId: bg,
        tags: [{ name: 'plain bg', rawName: 'plain_bg', category: 'general', score: 0.9 }],
      });
    }
    upsertFileAiTagsBatch(WD_TAGGER_MODEL_VERSION, wdRows);

    const rebuilt = await rebuildTagWdCorrelations({ minTagSamples: 3, minCooccur: 3 });
    // 4 non-stacked + 1 stack (100) + 1 stack (200) + 16 bg = 22 units; tagDupStack has only 2 units (< 3)
    expect(rebuilt.totalUnits).toBe(22);
    const lookup = getWdCorrelationLookup();
    expect((lookup.get('starry sky') ?? []).some((e) => e.tagId === tagGood)).toBe(true);
    expect(lookup.get('only one stack')).toBeUndefined();
  });

  it('Medium #15 & #5: blocks prototype-chain modelIds, returns 409 on purge during batch job, and localizes AI route errors', async () => {
    // Prototype-chain modelId rejected on POST /api/ai/models/active and DELETE /api/ai/models/embeddings
    const protoPostRes = await fetch(`${baseUrl}/api/ai/models/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-archivolt-lang': 'en' },
      body: JSON.stringify({ modelId: 'constructor' }),
    });
    expect(protoPostRes.status).toBe(400);

    const protoDelRes = await fetch(`${baseUrl}/api/ai/models/embeddings?modelId=toString`, {
      method: 'DELETE',
      headers: { 'x-archivolt-lang': 'ja' },
    });
    expect(protoDelRes.status).toBe(400);
    const protoDelBody = (await protoDelRes.json()) as { error: string };
    expect(protoDelBody.error).toContain('無効');

    // 409 guard when batch embedding job is running
    setManualBatchRunningFlag(true);
    try {
      const busyRes = await fetch(
        `${baseUrl}/api/ai/models/embeddings?modelId=${encodeURIComponent(CLIP_MODEL_VERSION)}`,
        {
          method: 'DELETE',
          headers: { 'x-archivolt-lang': 'en' },
        }
      );
      expect(busyRes.status).toBe(409);
      const busyJson = (await busyRes.json()) as { busy: boolean; error: string };
      expect(busyJson.busy).toBe(true);
      expect(busyJson.error).toContain('running');
    } finally {
      setManualBatchRunningFlag(false);
    }

    // Localized JA error messages on routes/ai.ts endpoints
    const badSimilarJa = await fetch(`${baseUrl}/api/ai/similar/abc`, {
      headers: { 'x-archivolt-lang': 'ja' },
    });
    expect(badSimilarJa.status).toBe(400);
    expect(((await badSimilarJa.json()) as { error: string }).error).toContain('無効なファイルID');

    const badRejectJa = await fetch(`${baseUrl}/api/ai/suggest-tags/abc/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-archivolt-lang': 'ja' },
      body: JSON.stringify({ tagId: -1 }),
    });
    expect(badRejectJa.status).toBe(400);
    expect(((await badRejectJa.json()) as { error: string }).error).toContain('無効なファイルID');

    const badBatchMarkJa = await fetch(`${baseUrl}/api/ai/review-queue/batch-mark`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-archivolt-lang': 'ja' },
      body: JSON.stringify({ fileIds: [] }),
    });
    expect(badBatchMarkJa.status).toBe(400);
    expect(((await badBatchMarkJa.json()) as { error: string }).error).toContain('fileIds');
  });

  it('Low: guards empty subPrototypes, non-finite WD correlation stats, and zero-norm domain centroids', () => {
    // 1. scoreContrastivePrototype with empty subPrototypes
    const vec = makeNormalizedVector([[0, 1]]);
    const posProto: TagVisualPrototypes = {
      tagId: 1,
      centroid: vec,
      subPrototypes: [],
      sampleCount: 1,
    };
    const negProto: TagNegativePrototype = {
      centroid: makeNormalizedVector([[1, 1]]),
      subPrototypes: [],
      discriminativeDir: vec,
      sampleCount: 1,
      strength: 'strong',
    };
    const sPosOnly = scoreContrastivePrototype(vec, 0, CLIP_EMBEDDING_DIM, posProto, null);
    const sWithNeg = scoreContrastivePrototype(vec, 0, CLIP_EMBEDDING_DIM, posProto, negProto);
    expect(Number.isFinite(sPosOnly)).toBe(true);
    expect(Number.isFinite(sWithNeg)).toBe(true);
    expect(sPosOnly).toBeGreaterThan(0);

    // 2. evaluateLearnedWdCorrelationWeight with NaN/Infinity
    expect(evaluateLearnedWdCorrelationWeight(0.8, { pmi: Number.NaN, precision: 0.5 }).accepted).toBe(false);
    expect(evaluateLearnedWdCorrelationWeight(0.8, { pmi: 2.0, precision: Number.NaN }).accepted).toBe(false);
    expect(evaluateLearnedWdCorrelationWeight(0.8, { pmi: Infinity, precision: 0.5 }).accepted).toBe(false);

    // 3. Zero-norm cancelling domain centroid must NOT increment validDomainCount
    const medRoot = Number(
      db
        .prepare("INSERT INTO tags (name, parent_id, is_category, facet_role) VALUES ('ZeroMed', NULL, 1, 'medium')")
        .run().lastInsertRowid
    );
    const photoTag = Number(
      db.prepare("INSERT INTO tags (name, parent_id, media_domain) VALUES ('ZeroPhoto', ?, 'photo')").run(medRoot)
        .lastInsertRowid
    );

    const zeroVecs: Array<{ fileId: number; embedding: Float32Array }> = [];
    // 6 files whose vectors cancel out to exact zero sum (+1 and -1 pairs)
    for (let i = 0; i < 6; i++) {
      const fid = insertImageFile(`cancel_${i}`);
      db.prepare('INSERT INTO file_tags (file_id, tag_id) VALUES (?, ?)').run(fid, photoTag);
      const v = new Float32Array(CLIP_EMBEDDING_DIM);
      v[0] = i % 2 === 0 ? 1 : -1;
      zeroVecs.push({ fileId: fid, embedding: v });
    }
    upsertFileEmbeddingsBatch(zeroVecs.map((z) => ({ ...z, modelVersion: CLIP_MODEL_VERSION })));
    upsertVectorsInMemoryIndex(zeroVecs, CLIP_MODEL_VERSION);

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
    const tax = buildTagTaxonomyIndex(allTags);
    const idx = ensureVectorIndexLoaded(CLIP_MODEL_VERSION, CLIP_EMBEDDING_DIM);
    const cache = getOrBuildDomainCenteringCache(idx, tax, getDbChangeStamp());
    expect(cache.validDomainCount).toBe(0);
    expect(cache.centroids.photo).toBeUndefined();
  });
});
