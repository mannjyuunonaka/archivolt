import { describe, it, expect, beforeAll } from 'vitest';
import { db, initDatabase } from '../db.ts';
import {
  computeTemperatureNeighborWeight,
  computeTagIdfFactor,
  evaluateWdTagFusion,
  accumulateStackDedupedKnnVotes,
  applyIdfDampingToVotes,
  applyPrototypeContrastiveBoost,
  applyExclusiveCategoryCompetition,
} from '../aiTagSuggestScoring.ts';

describe('AI Tag Suggestion Algorithm v2 (Stack Dedup, IDF, Temp Weighting, WD Gating, Proto Boost, Rejections)', () => {
  beforeAll(() => {
    initDatabase();
  });

  it('weights high-similarity neighbors exponentially higher than borderline neighbors', () => {
    const low = computeTemperatureNeighborWeight(0.62, 0.6, 0.1);
    const high = computeTemperatureNeighborWeight(0.9, 0.6, 0.1);
    expect(high).toBeGreaterThan(low * 10);
    expect(computeTemperatureNeighborWeight(0, 0.6, 0.1)).toBe(0);
  });

  it('damps overly frequent tags using mild sublinear IDF scaling', () => {
    const rare = computeTagIdfFactor(2);
    const common = computeTagIdfFactor(500);
    expect(rare).toBeGreaterThan(common);

    const votes = new Map([
      [1, { weightSum: 2.0, knnWeightSum: 2.0, hitCount: 2, maxSim: 0.8 }], // rare
      [2, { weightSum: 2.0, knnWeightSum: 2.0, hitCount: 2, maxSim: 0.8 }], // common
    ]);
    applyIdfDampingToVotes(
      votes,
      new Map([
        [1, 3],
        [2, 1000],
      ])
    );
    expect(votes.get(1)!.weightSum).toBeGreaterThan(votes.get(2)!.weightSum);
  });

  it('enforces category-aware WD-EVA02 thresholds without unconditional hitCount bypass', () => {
    // Low-confidence general/character tags rejected
    expect(evaluateWdTagFusion({ category: 'general', score: 0.28 }).accepted).toBe(false);
    expect(evaluateWdTagFusion({ category: 'character', score: 0.4 }).accepted).toBe(false);

    // Mid-confidence general/character tags accepted as corroboration only (hitIncrement = 1)
    const midGeneral = evaluateWdTagFusion({ category: 'general', score: 0.45 });
    expect(midGeneral.accepted).toBe(true);
    expect(midGeneral.hitIncrement).toBe(1);

    const midChar = evaluateWdTagFusion({ category: 'character', score: 0.52 });
    expect(midChar.accepted).toBe(true);
    expect(midChar.hitIncrement).toBe(1);

    // High-confidence general/character tags can stand alone (hitIncrement = 2)
    const highChar = evaluateWdTagFusion({ category: 'character', score: 0.75 });
    expect(highChar.accepted).toBe(true);
    expect(highChar.hitIncrement).toBe(2);
    expect(highChar.weight).toBeGreaterThan(midGeneral.weight);

    // Rating tag gated strictly at >= 0.70 and never standalone
    expect(evaluateWdTagFusion({ category: 'rating', score: 0.65 }).accepted).toBe(false);
    const highRating = evaluateWdTagFusion({ category: 'rating', score: 0.85 });
    expect(highRating.accepted).toBe(true);
    expect(highRating.hitIncrement).toBe(1);
  });

  it('deduplicates multiple neighbor votes belonging to the same stack_id', () => {
    const votes = accumulateStackDedupedKnnVotes({
      neighborLinks: [
        { file_id: 101, tag_id: 10 },
        { file_id: 102, tag_id: 10 },
        { file_id: 103, tag_id: 10 }, // same stack 500 -> should count once at max sim (0.85)
        { file_id: 201, tag_id: 20 }, // standalone file
        { file_id: 202, tag_id: 20 }, // standalone file
      ],
      simByFileId: new Map([
        [101, 0.72],
        [102, 0.85],
        [103, 0.79],
        [201, 0.8],
        [202, 0.8],
      ]),
      stackIdByFileId: new Map([
        [101, 500],
        [102, 500],
        [103, 500],
        [201, null],
        [202, null],
      ]),
      minSim: 0.6,
      excludedTagIds: new Set(),
      categoryTagIds: new Set(),
    });

    expect(votes.get(10)!.hitCount).toBe(1);
    expect(votes.get(10)!.maxSim).toBe(0.85);
    expect(votes.get(20)!.hitCount).toBe(2);
  });

  it('boosts high contrastive prototype scores and penalizes weak/rival siblings', () => {
    const strong = { weightSum: 1.0, knnWeightSum: 1.0, hitCount: 2, maxSim: 0.7 };
    const weak = { weightSum: 1.0, knnWeightSum: 1.0, hitCount: 2, maxSim: 0.7 };
    applyPrototypeContrastiveBoost(strong, 0.45);
    applyPrototypeContrastiveBoost(weak, 0.1);
    expect(strong.weightSum).toBeGreaterThan(1.5);
    expect(weak.weightSum).toBeLessThan(1.0);

    const voteMap = new Map([
      [11, { weightSum: 3.0, knnWeightSum: 3.0, hitCount: 3, maxSim: 0.88 }],
      [12, { weightSum: 1.0, knnWeightSum: 1.0, hitCount: 2, maxSim: 0.68 }],
    ]);
    const tagDict = new Map([
      [1, { id: 1, parent_id: null, is_exclusive: 1 }],
      [11, { id: 11, parent_id: 1 }],
      [12, { id: 12, parent_id: 1 }],
    ]);
    applyExclusiveCategoryCompetition(voteMap, tagDict);
    expect(voteMap.get(11)!.weightSum).toBeGreaterThan(voteMap.get(12)!.weightSum);
    expect(voteMap.get(12)!.weightSum).toBe(0);
  });

  it('persists file_ai_tag_rejections table idempotently', () => {
    const cols = db
      .prepare('PRAGMA table_info(file_ai_tag_rejections)')
      .all() as Array<{ name: string }>;
    const names = cols.map((c) => c.name);
    expect(names).toContain('file_id');
    expect(names).toContain('tag_id');
    expect(names).toContain('created_at');
  });
});
