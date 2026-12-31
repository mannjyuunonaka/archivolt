import { db } from '../db.ts';
import {
  ensureVectorIndexLoaded,
  dotProductVectorSlot,
} from '../aiEngine.ts';
import {
  buildTagTaxonomyIndex,
  type TagTaxonomyIndex,
} from '../tagTaxonomy.ts';
import {
  getActiveEmbeddingModelId,
  getModelSpec,
} from '../aiModels.ts';
import {
  SQLITE_IN_CHUNK_SIZE,
  type MatchedTagDescriptor,
  type TagNegativePrototype,
  type TagRow,
  type TagVisualPrototypes,
} from './types.ts';
import {
  MAX_TAG_SAMPLE_VECTORS,
  computeTagVisualPrototypes,
  buildNegativePrototypeFromFileIds,
} from './prototypeCache.ts';

/**
 * Calibrates CLIP image-to-prototype cosine similarity (~0.42..0.88) into the
 * text-to-image threshold scale (~0.15..0.40, default 0.21) so both sliders & UI work intuitively.
 */
export function calibratePrototypeSimilarity(rawProtoSim: number): number {
  const scaled = 0.21 + (rawProtoSim - 0.58) * 1.15;
  return Math.min(0.99, Math.max(0, scaled));
}

export function computeSiblingCooccurrenceRatio(
  setA: ReadonlySet<number>,
  setB: ReadonlySet<number>
): number {
  const denom = Math.min(setA.size, setB.size);
  if (denom <= 0) return 0;
  const [smaller, larger] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
  let overlap = 0;
  for (const id of smaller) {
    if (larger.has(id)) overlap++;
  }
  return overlap / denom;
}

export function scoreContrastivePrototype(
  vectors: Float32Array,
  baseOffset: number,
  dim: number,
  posProto: TagVisualPrototypes,
  negProto?: TagNegativePrototype | null
): number {
  const posCentroidSim = dotProductVectorSlot(posProto.centroid, vectors, baseOffset, dim);
  let posMaxSubSim = posProto.subPrototypes.length > 0 ? -Infinity : posCentroidSim;
  for (let k = 0; k < posProto.subPrototypes.length; k++) {
    const s = dotProductVectorSlot(posProto.subPrototypes[k], vectors, baseOffset, dim);
    if (s > posMaxSubSim) posMaxSubSim = s;
  }
  const rawPosSim = 0.42 * posCentroidSim + 0.58 * posMaxSubSim;
  const baseCal = calibratePrototypeSimilarity(rawPosSim);
  if (!negProto) {
    return baseCal;
  }

  const negCentroidSim = dotProductVectorSlot(negProto.centroid, vectors, baseOffset, dim);
  let negMaxSubSim = negProto.subPrototypes.length > 0 ? -Infinity : negCentroidSim;
  for (let k = 0; k < negProto.subPrototypes.length; k++) {
    const s = dotProductVectorSlot(negProto.subPrototypes[k], vectors, baseOffset, dim);
    if (s > negMaxSubSim) negMaxSubSim = s;
  }
  const rawNegSim = 0.35 * negCentroidSim + 0.65 * negMaxSubSim;
  const margin = rawPosSim - rawNegSim;
  const discSim = dotProductVectorSlot(negProto.discriminativeDir, vectors, baseOffset, dim);
  const lambda = negProto.strength === 'strong' ? 1.0 : 0.65;
  const marginAdj =
    margin >= 0 ? Math.min(0.08, margin * 0.45 * lambda) : margin * 1.15 * lambda;
  const discAdj = Math.max(-0.08, Math.min(0.06, (discSim - 0.15) * 0.25 * lambda));

  return Math.min(0.99, Math.max(0, baseCal + marginAdj + discAdj));
}

/**
 * Scores a bounded list of candidate tags against a single query embedding using
 * cached multi-sub-prototype centroids and deep exclusive-ancestor contrastive negatives.
 */
export function scoreCandidateTagsWithContrastivePrototypes(
  excludeFileId: number,
  queryVec: Float32Array,
  candidateTagIds: number[],
  maxCandidates = 24,
  modelVersionOverride?: string,
  taxonomyOverride?: TagTaxonomyIndex
): Map<number, number> {
  const scores = new Map<number, number>();
  if (candidateTagIds.length === 0) return scores;

  const activeModelId = modelVersionOverride || getActiveEmbeddingModelId();
  const spec = getModelSpec(activeModelId);
  const idx = ensureVectorIndexLoaded(spec.id, spec.dim);
  if (!idx || queryVec.length !== idx.dimension) return scores;

  const uniqueIds = Array.from(new Set(candidateTagIds)).slice(0, maxCandidates);
  const allTags = db
    .prepare(
      'SELECT id, name, color, parent_id, is_category, is_exclusive, facet_role, media_scope, media_domain FROM tags'
    )
    .all() as TagRow[];
  const tagById = new Map<number, TagRow>(allTags.map((t) => [t.id, t]));
  const taxonomy = taxonomyOverride ?? buildTagTaxonomyIndex(allTags);
  const descMap = taxonomy.descendantsByTagId;

  for (const tid of uniqueIds) {
    const tagRow = tagById.get(tid);
    if (!tagRow || Number(tagRow.is_category) === 1) continue;

    const descIds = descMap.get(tid) ?? [tid];
    const descriptor: MatchedTagDescriptor = {
      id: tagRow.id,
      name: tagRow.name,
      color: tagRow.color,
      parent_id: tagRow.parent_id,
      matchType: 'exact',
      descendantTagIds: descIds,
      directFileCount: 0,
      descendantFileCount: 0,
      indexedVectorCount: 0,
    };

    const posProto = computeTagVisualPrototypes(descriptor, idx, taxonomy);
    if (!posProto || posProto.sampleCount < 2) continue;

    let negProto: TagNegativePrototype | null = null;
    const tagMeta = taxonomy.byId.get(tid);
    if (tagMeta && tagMeta.exclusiveAncestors.length > 0) {
      // Use the nearest exclusive ancestor and collect all rival branches as hard negatives
      const nearestEx = tagMeta.exclusiveAncestors[tagMeta.exclusiveAncestors.length - 1];
      const siblings = (taxonomy.childrenByParent.get(nearestEx.exclusiveRootId) ?? []).filter(
        (sid) => sid !== nearestEx.branchChildId
      );
      if (siblings.length > 0) {
        const sibBranchIds = new Set<number>();
        for (const sid of siblings) {
          for (const d of descMap.get(sid) ?? [sid]) {
            sibBranchIds.add(d);
          }
        }
        const sibIdArr = Array.from(sibBranchIds);
        if (sibIdArr.length > 0) {
          const negFileIdSet = new Set<number>();
          for (
            let i = 0;
            i < sibIdArr.length && negFileIdSet.size < MAX_TAG_SAMPLE_VECTORS;
            i += SQLITE_IN_CHUNK_SIZE
          ) {
            const chunk = sibIdArr.slice(i, i + SQLITE_IN_CHUNK_SIZE);
            const placeholders = chunk.map(() => '?').join(',');
            const remaining = MAX_TAG_SAMPLE_VECTORS - negFileIdSet.size;
            const stmt = db.prepare(
              `SELECT DISTINCT ft.file_id
               FROM file_tags ft
               INNER JOIN files f ON f.id = ft.file_id
               WHERE f.is_deleted = 0 AND ft.file_id != ? AND ft.tag_id IN (${placeholders})
               LIMIT ?`
            );
            for (const row of stmt.iterate(excludeFileId, ...chunk, remaining) as IterableIterator<{
              file_id: number;
            }>) {
              negFileIdSet.add(row.file_id);
              if (negFileIdSet.size >= MAX_TAG_SAMPLE_VECTORS) break;
            }
          }
          if (negFileIdSet.size >= 2) {
            negProto = buildNegativePrototypeFromFileIds(
              Array.from(negFileIdSet),
              posProto.centroid,
              'strong',
              idx
            );
          }
        }
      }
    }

    const score = scoreContrastivePrototype(queryVec, 0, idx.dimension, posProto, negProto);
    scores.set(tid, score);
  }

  return scores;
}
