import { db } from './db.ts';
import { WD_TAGGER_MODEL_VERSION } from './wdTaggerClient.ts';
import { evaluateWdTagFusion } from './aiTagSuggestScoring.ts';
import type { WdPredictedTag } from './wdTaggerWorker.ts';

export const DEFAULT_MAX_WD_PER_TAG = 20;
export const MAX_TOTAL_CORRELATIONS = 25_000;

export interface LearnedWdCorrelationEntry {
  tagId: number;
  wdTagName: string;
  wdCategory: string;
  cooccurCount: number;
  pmi: number;
  lift: number;
  precision: number;
}

export interface WdCorrelationRebuildOptions {
  minTagSamples?: number;
  minCooccur?: number;
  maxWdPerTag?: number;
  maxTotalRows?: number;
  modelVersion?: string;
}

export interface WdCorrelationRebuildResult {
  totalUnits: number;
  tagCount: number;
  correlationCount: number;
  elapsedMs: number;
}

export interface WdCorrelationStatus {
  correlationCount: number;
  tagCount: number;
  lastUpdatedAt: string | null;
  isRebuilding: boolean;
}

let cachedInvertedLookup: Map<string, LearnedWdCorrelationEntry[]> | null = null;
let cachedRowCount = 0;
let activeRebuildPromise: Promise<WdCorrelationRebuildResult> | null = null;

function normalizeWdKey(raw: string): string {
  return raw.normalize('NFKC').trim().toLowerCase().replace(/_/g, ' ');
}

export function invalidateWdCorrelationCache(): void {
  cachedInvertedLookup = null;
  cachedRowCount = 0;
}

export function getWdCorrelationCacheStats(): {
  loaded: boolean;
  wdKeyCount: number;
  rowCount: number;
} {
  return {
    loaded: cachedInvertedLookup !== null,
    wdKeyCount: cachedInvertedLookup?.size ?? 0,
    rowCount: cachedRowCount,
  };
}

export function getWdCorrelationStatus(): WdCorrelationStatus {
  try {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS cnt, COUNT(DISTINCT tag_id) AS tag_cnt, MAX(updated_at) AS last_updated
         FROM tag_wd_correlations`
      )
      .get() as { cnt?: number; tag_cnt?: number; last_updated?: string | null } | undefined;
    return {
      correlationCount: row?.cnt ?? 0,
      tagCount: row?.tag_cnt ?? 0,
      lastUpdatedAt: row?.last_updated ?? null,
      isRebuilding: activeRebuildPromise !== null,
    };
  } catch {
    return {
      correlationCount: 0,
      tagCount: 0,
      lastUpdatedAt: null,
      isRebuilding: activeRebuildPromise !== null,
    };
  }
}

export function getWdCorrelationLookup(): ReadonlyMap<string, LearnedWdCorrelationEntry[]> {
  if (cachedInvertedLookup) return cachedInvertedLookup;

  const lookup = new Map<string, LearnedWdCorrelationEntry[]>();
  let total = 0;
  try {
    const stmt = db.prepare(
      `SELECT tag_id, wd_tag_name, wd_category, cooccur_count, pmi_score, lift_score, precision_score
       FROM tag_wd_correlations
       ORDER BY pmi_score DESC
       LIMIT ?`
    );
    for (const row of stmt.iterate(MAX_TOTAL_CORRELATIONS) as IterableIterator<{
      tag_id: number;
      wd_tag_name: string;
      wd_category: string;
      cooccur_count: number;
      pmi_score: number;
      lift_score: number;
      precision_score: number;
    }>) {
      const key = normalizeWdKey(row.wd_tag_name);
      if (!key) continue;
      const entry: LearnedWdCorrelationEntry = {
        tagId: row.tag_id,
        wdTagName: row.wd_tag_name,
        wdCategory: row.wd_category || 'general',
        cooccurCount: row.cooccur_count,
        pmi: row.pmi_score,
        lift: row.lift_score,
        precision: row.precision_score,
      };
      const list = lookup.get(key);
      if (list) list.push(entry);
      else lookup.set(key, [entry]);
      total++;
    }
  } catch {
    // Table may not exist in minimal mock DBs
  }

  cachedInvertedLookup = lookup;
  cachedRowCount = total;
  return lookup;
}

export function getCorrelatedWdNamesForTagIds(
  tagIds: number[]
): Map<number, Array<{ wdTagName: string; pmi: number; precision: number }>> {
  const result = new Map<number, Array<{ wdTagName: string; pmi: number; precision: number }>>();
  if (tagIds.length === 0) return result;

  try {
    const unique = Array.from(new Set(tagIds));
    for (let i = 0; i < unique.length; i += 200) {
      const chunk = unique.slice(i, i + 200);
      const ph = chunk.map(() => '?').join(',');
      const stmt = db.prepare(
        `SELECT tag_id, wd_tag_name, pmi_score, precision_score
         FROM tag_wd_correlations
         WHERE tag_id IN (${ph})
         ORDER BY pmi_score DESC`
      );
      for (const row of stmt.iterate(...chunk) as IterableIterator<{
        tag_id: number;
        wd_tag_name: string;
        pmi_score: number;
        precision_score: number;
      }>) {
        let list = result.get(row.tag_id);
        if (!list) {
          list = [];
          result.set(row.tag_id, list);
        }
        if (list.length < 16) {
          list.push({
            wdTagName: row.wd_tag_name,
            pmi: row.pmi_score,
            precision: row.precision_score,
          });
        }
      }
    }
  } catch {
    // Ignore if unavailable
  }

  return result;
}

/**
 * Rebuilds local PMI / Lift / Precision correlations between user tags (excluding category headers)
 * and cached WD-EVA02 tagger predictions using streaming SQLite cursors (`.iterate()`) and
 * stack_id deduplication so V8 heap usage remains flat even on 40,000+ images.
 */
export async function rebuildTagWdCorrelations(
  options: WdCorrelationRebuildOptions = {}
): Promise<WdCorrelationRebuildResult> {
  if (activeRebuildPromise) {
    return activeRebuildPromise;
  }

  const run = async (): Promise<WdCorrelationRebuildResult> => {
    const t0 = performance.now();
    const minTagSamples = options.minTagSamples ?? 3;
    const minCooccur = options.minCooccur ?? 3;
    const maxWdPerTag = Math.min(40, Math.max(1, options.maxWdPerTag ?? DEFAULT_MAX_WD_PER_TAG));
    const maxTotalRows = Math.min(
      MAX_TOTAL_CORRELATIONS,
      Math.max(100, options.maxTotalRows ?? MAX_TOTAL_CORRELATIONS)
    );
    const modelVersion = options.modelVersion ?? WD_TAGGER_MODEL_VERSION;

    // 1. Eligible non-category user tags
    const eligibleTags = new Set<number>();
    const tagStmt = db.prepare('SELECT id FROM tags WHERE is_category = 0');
    for (const r of tagStmt.iterate() as IterableIterator<{ id: number }>) {
      eligibleTags.add(r.id);
    }

    if (eligibleTags.size === 0) {
      db.prepare('DELETE FROM tag_wd_correlations').run();
      invalidateWdCorrelationCache();
      return {
        totalUnits: 0,
        tagCount: 0,
        correlationCount: 0,
        elapsedMs: +(performance.now() - t0).toFixed(1),
      };
    }

    // 2. Load non-deleted file -> user tag IDs via streaming iterator
    const tagsByFileId = new Map<number, number[]>();
    const fileTagStmt = db.prepare(
      `SELECT ft.file_id, ft.tag_id
       FROM file_tags ft
       INNER JOIN files f ON f.id = ft.file_id
       WHERE f.is_deleted = 0 AND f.media_type = 'image'`
    );
    for (const row of fileTagStmt.iterate() as IterableIterator<{
      file_id: number;
      tag_id: number;
    }>) {
      if (!eligibleTags.has(row.tag_id)) continue;
      let list = tagsByFileId.get(row.file_id);
      if (!list) {
        list = [];
        tagsByFileId.set(row.file_id, list);
      }
      list.push(row.tag_id);
    }

    // 3. Stream file_ai_tags ordered by f.stack_id (never .all() on 40k JSON rows)
    // Ordering by stack_id lets us deduplicate multi-image stacks in O(1) RAM by
    // resetting a single active-stack set whenever stack_id changes.
    let totalUnits = 0;
    const tagCounts = new Map<number, number>();
    const wdCounts = new Map<string, number>();
    const wdCategoryByKey = new Map<string, string>();
    const cooccurByTag = new Map<number, Map<string, number>>();
    let activeStackId: number | null = null;
    const currentStackSeenTags = new Set<number>();
    const currentStackSeenWd = new Set<string>();
    const currentStackSeenPairs = new Set<string>();

    const aiStmt = db.prepare(
      `SELECT fat.file_id, fat.tags_json, f.stack_id
       FROM file_ai_tags fat
       INNER JOIN files f ON f.id = fat.file_id
       WHERE f.is_deleted = 0
         AND f.media_type = 'image'
         AND fat.model_version = ?
       ORDER BY f.stack_id ASC, fat.file_id ASC`
    );

    for (const row of aiStmt.iterate(modelVersion) as IterableIterator<{
      file_id: number;
      tags_json: string;
      stack_id: number | null;
    }>) {
      const stackId = row.stack_id && row.stack_id > 0 ? row.stack_id : null;
      if (stackId !== activeStackId) {
        currentStackSeenTags.clear();
        currentStackSeenWd.clear();
        currentStackSeenPairs.clear();
        activeStackId = stackId;
        if (stackId !== null) {
          totalUnits++;
        }
      }
      if (stackId === null) {
        totalUnits++;
      }

      const userTags = tagsByFileId.get(row.file_id);
      if (userTags && userTags.length > 0) {
        for (const tid of userTags) {
          if (stackId !== null) {
            if (currentStackSeenTags.has(tid)) continue;
            currentStackSeenTags.add(tid);
          }
          tagCounts.set(tid, (tagCounts.get(tid) ?? 0) + 1);
        }
      }

      let parsed: WdPredictedTag[];
      try {
        const raw = JSON.parse(row.tags_json) as WdPredictedTag[];
        if (!Array.isArray(raw) || raw.length === 0) continue;
        parsed = raw;
      } catch {
        continue;
      }

      // Collect accepted WD tags for this file (exclude rating category from PMI mapping)
      const acceptedWd: string[] = [];
      const seenLocalWd = new Set<string>();
      for (const wt of parsed) {
        if (wt.category === 'rating') continue;
        const decision = evaluateWdTagFusion(wt);
        if (!decision.accepted) continue;
        const key = normalizeWdKey(wt.name);
        if (!key || seenLocalWd.has(key)) continue;
        seenLocalWd.add(key);
        acceptedWd.push(key);
        if (!wdCategoryByKey.has(key)) {
          wdCategoryByKey.set(key, wt.category || 'general');
        }
      }
      if (acceptedWd.length === 0) continue;

      for (const wk of acceptedWd) {
        if (stackId !== null) {
          if (currentStackSeenWd.has(wk)) continue;
          currentStackSeenWd.add(wk);
        }
        wdCounts.set(wk, (wdCounts.get(wk) ?? 0) + 1);
      }

      if (userTags && userTags.length > 0) {
        for (const tid of userTags) {
          let inner = cooccurByTag.get(tid);
          if (!inner) {
            inner = new Map<string, number>();
            cooccurByTag.set(tid, inner);
          }
          for (const wk of acceptedWd) {
            if (stackId !== null) {
              const pKey = `${tid}\0${wk}`;
              if (currentStackSeenPairs.has(pKey)) continue;
              currentStackSeenPairs.add(pKey);
            }
            inner.set(wk, (inner.get(wk) ?? 0) + 1);
          }
        }
      }
    }

    // Free stack tracking sets promptly before scoring
    currentStackSeenTags.clear();
    currentStackSeenWd.clear();
    currentStackSeenPairs.clear();
    tagsByFileId.clear();

    // 4. Compute smoothed PMI / Lift / Precision and retain bounded top entries per tag
    const collectedRows: LearnedWdCorrelationEntry[] = [];
    const tagsWithCorrelations = new Set<number>();

    if (totalUnits > 0) {
      for (const [tagId, wdMap] of cooccurByTag.entries()) {
        const tCount = tagCounts.get(tagId) ?? 0;
        if (tCount < minTagSamples) continue;

        const candidates: LearnedWdCorrelationEntry[] = [];
        for (const [wk, cooccur] of wdMap.entries()) {
          if (cooccur < minCooccur) continue;
          const wCount = wdCounts.get(wk) ?? 0;
          const lift = (cooccur * totalUnits) / ((tCount + 2) * (wCount + 2));
          const pmi = Math.log2(Math.max(1e-9, lift));
          const precision = cooccur / (wCount + 3);
          if (lift < 2.0 || pmi < 0.8 || precision < 0.06) continue;

          candidates.push({
            tagId,
            wdTagName: wk,
            wdCategory: wdCategoryByKey.get(wk) ?? 'general',
            cooccurCount: cooccur,
            pmi: +pmi.toFixed(4),
            lift: +lift.toFixed(4),
            precision: +precision.toFixed(4),
          });
        }

        if (candidates.length === 0) continue;
        candidates.sort((a, b) => b.pmi - a.pmi || b.precision - a.precision);
        const topForTag = candidates.slice(0, maxWdPerTag);
        tagsWithCorrelations.add(tagId);
        for (const item of topForTag) {
          collectedRows.push(item);
        }
      }
    }

    // Hard global cap to guarantee bounded DB & RAM footprint
    collectedRows.sort((a, b) => b.pmi - a.pmi || b.cooccurCount - a.cooccurCount);
    const boundedRows =
      collectedRows.length > maxTotalRows ? collectedRows.slice(0, maxTotalRows) : collectedRows;

    // 5. Atomic DB replace inside single transaction
    const insertStmt = db.prepare(
      `INSERT INTO tag_wd_correlations
       (tag_id, wd_tag_name, wd_category, cooccur_count, pmi_score, lift_score, precision_score, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    );
    const tx = db.transaction((rows: LearnedWdCorrelationEntry[]) => {
      db.prepare('DELETE FROM tag_wd_correlations').run();
      for (const r of rows) {
        insertStmt.run(
          r.tagId,
          r.wdTagName,
          r.wdCategory,
          r.cooccurCount,
          r.pmi,
          r.lift,
          r.precision
        );
      }
    });
    tx(boundedRows);

    // Refresh inverted cache cleanly
    invalidateWdCorrelationCache();
    getWdCorrelationLookup();

    return {
      totalUnits,
      tagCount: tagsWithCorrelations.size,
      correlationCount: boundedRows.length,
      elapsedMs: +(performance.now() - t0).toFixed(1),
    };
  };

  activeRebuildPromise = run().finally(() => {
    activeRebuildPromise = null;
  });
  return activeRebuildPromise;
}
