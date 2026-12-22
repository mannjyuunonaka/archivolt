import {
  db,
  CLIP_EMBEDDING_DIM,
  CLIP_MODEL_VERSION,
  upsertFileEmbeddingsBatch,
  expandDescendantTagIds,
} from './db.ts';
import {
  ensureClipSession,
  resolveSsdThumbnailAbsPath,
  computeClipEmbeddingsForThumbnails,
  ensureVectorIndexLoaded,
  upsertVectorsInMemoryIndex,
  dotProductVectorSlot,
  type FlatVectorIndex,
} from './aiEngine.ts';
import {
  translateVisualQueryToClipEnglish,
  computeClipTextQueryEmbedding,
} from './clipTextEncoder.ts';
import {
  SIGLIP2_MODEL_VERSION,
  getActiveEmbeddingModelId,
  getModelSpec,
  isEmbeddingModelFilesReady,
} from './aiModels.ts';
import {
  embedSiglip2ThumbnailsInWorker,
  embedSiglip2TextInWorker,
} from './siglip2Client.ts';

export type AiMatchSource =
  | 'tag_and_visual'
  | 'visual_tag_candidate'
  | 'hybrid'
  | 'clip_text';

export interface MatchedTagDescriptor {
  id: number;
  name: string;
  color: string;
  parent_id: number | null;
  matchType: 'exact' | 'prefix' | 'substring';
  descendantTagIds: number[];
  directFileCount: number;
  descendantFileCount: number;
  indexedVectorCount: number;
}

export type NegativeTagReason =
  | 'explicit_query'
  | 'exclusive_sibling'
  | 'auto_inferred_sibling';

export interface NegativeTagSummary {
  id: number;
  name: string;
  color: string;
  reason: NegativeTagReason;
  indexedSampleCount: number;
}

export interface TagVisualPrototypes {
  tagId: number;
  centroid: Float32Array;
  subPrototypes: Float32Array[];
  sampleCount: number;
}

export interface TagNegativePrototype {
  centroid: Float32Array;
  subPrototypes: Float32Array[];
  discriminativeDir: Float32Array;
  sampleCount: number;
  strength: 'strong' | 'soft';
}

export interface HybridTagSearchHit {
  fileId: number;
  similarity: number;
  alreadyMatchedTag: boolean;
  matchSource: AiMatchSource;
}

export interface HybridTagSearchOptions {
  rawQuery: string;
  limit: number;
  threshold: number;
  untaggedOnly: boolean;
  favoriteOnly: boolean;
  includeAlreadyTagged: boolean;
  includeTagIds?: number[];
  excludeTagIds?: number[];
  includeMode?: 'AND' | 'OR';
  recursive?: boolean;
  folderId?: number | null;
}

export interface HybridTagSearchResult {
  matches: HybridTagSearchHit[];
  matchedTags: Array<{
    id: number;
    name: string;
    color: string;
    parent_id: number | null;
    matchType: 'exact' | 'prefix' | 'substring';
    taggedCount: number;
    indexedSampleCount: number;
  }>;
  negativeTags: NegativeTagSummary[];
  exclusiveSiblingExcludedCount: number;
  usedNegativeLearning: boolean;
  translatedPrompt: string;
  wasTranslated: boolean;
  provider: string;
  indexedCount: number;
  searchElapsedMs: number;
  autoEmbeddedCount: number;
  alreadyTaggedExcludedCount: number;
  includeAlreadyTagged: boolean;
  usedTagPrototypes: boolean;
  usedClipText: boolean;
}

interface TagRow {
  id: number;
  name: string;
  color: string;
  parent_id: number | null;
  is_category?: number;
  is_exclusive?: number;
}

interface CachedPrototypeEntry {
  signature: string;
  prototype: TagVisualPrototypes | null;
  cachedAt: number;
}

const MAX_TAG_SAMPLE_VECTORS = 420;
const MAX_SUB_PROTOTYPES = 8;
const MAX_NEG_SUB_PROTOTYPES = 6;
const AUTO_EXCLUSIVE_MAX_COOCCURRENCE = 0.05;
const AUTO_EXCLUSIVE_MIN_SAMPLES = 3;
const ON_DEMAND_EMBED_TRIGGER_THRESHOLD = 32;
const ON_DEMAND_EMBED_MAX_ITEMS = 32;
const PROTOTYPE_CACHE_MAX_ENTRIES = 64;
const PROTOTYPE_CACHE_TTL_MS = 120_000;

const tagPrototypeCache = new Map<number, CachedPrototypeEntry>();

export function invalidateTagPrototypeCache(): void {
  tagPrototypeCache.clear();
}

/**
 * Scores a bounded list of candidate tags against a single query embedding using
 * cached multi-sub-prototype centroids and exclusive-sibling contrastive negatives.
 */
export function scoreCandidateTagsWithContrastivePrototypes(
  excludeFileId: number,
  queryVec: Float32Array,
  candidateTagIds: number[],
  maxCandidates = 24
): Map<number, number> {
  const scores = new Map<number, number>();
  if (candidateTagIds.length === 0) return scores;

  const activeModelId = getActiveEmbeddingModelId();
  const spec = getModelSpec(activeModelId);
  const idx = ensureVectorIndexLoaded(spec.id, spec.dim);
  if (!idx || queryVec.length !== idx.dimension) return scores;

  const uniqueIds = Array.from(new Set(candidateTagIds)).slice(0, maxCandidates);
  const allTags = db
    .prepare('SELECT id, name, color, parent_id, is_category, is_exclusive FROM tags')
    .all() as TagRow[];
  const tagById = new Map<number, TagRow>(allTags.map((t) => [t.id, t]));
  const descMap = buildDescendantMap(allTags);

  const childrenByParent = new Map<number, number[]>();
  for (const t of allTags) {
    if (t.parent_id !== null) {
      let arr = childrenByParent.get(t.parent_id);
      if (!arr) {
        arr = [];
        childrenByParent.set(t.parent_id, arr);
      }
      arr.push(t.id);
    }
  }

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

    const posProto = computeTagVisualPrototypes(descriptor, idx);
    if (!posProto || posProto.sampleCount < 2) continue;

    let negProto: TagNegativePrototype | null = null;
    if (tagRow.parent_id !== null) {
      const parentRow = tagById.get(tagRow.parent_id);
      if (parentRow && Number(parentRow.is_exclusive) === 1) {
        const siblings = (childrenByParent.get(tagRow.parent_id) ?? []).filter(
          (sid) => sid !== tid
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
            const placeholders = sibIdArr.map(() => '?').join(',');
            const negRows = db
              .prepare(
                `SELECT DISTINCT ft.file_id
                 FROM file_tags ft
                 INNER JOIN files f ON f.id = ft.file_id
                 WHERE f.is_deleted = 0 AND ft.file_id != ? AND ft.tag_id IN (${placeholders})
                 LIMIT ?`
              )
              .all(excludeFileId, ...sibIdArr, MAX_TAG_SAMPLE_VECTORS) as Array<{
              file_id: number;
            }>;
            if (negRows.length >= 2) {
              negProto = buildNegativePrototypeFromFileIds(
                negRows.map((r) => r.file_id),
                posProto.centroid,
                'strong',
                idx
              );
            }
          }
        }
      }
    }

    const score = scoreContrastivePrototype(queryVec, 0, idx.dimension, posProto, negProto);
    scores.set(tid, score);
  }

  return scores;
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
  let posMaxSubSim = -Infinity;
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
  let negMaxSubSim = -Infinity;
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

function normalizeQueryText(input: string): string {
  return input.normalize('NFKC').trim().toLowerCase();
}

function stripTagPrefix(token: string): { clean: string; hadExplicitPrefix: boolean } {
  const trimmed = token.trim();
  if (trimmed.startsWith('#') || trimmed.startsWith('＃')) {
    return { clean: trimmed.slice(1).trim(), hadExplicitPrefix: true };
  }
  if (/^tag:/i.test(trimmed)) {
    return { clean: trimmed.slice(4).trim(), hadExplicitPrefix: true };
  }
  return { clean: trimmed, hadExplicitPrefix: false };
}

function normalizeL2InPlace(vec: Float32Array): Float32Array {
  let sq = 0;
  for (let i = 0; i < vec.length; i++) {
    sq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sq);
  if (norm > 1e-12) {
    const inv = 1 / norm;
    for (let i = 0; i < vec.length; i++) {
      vec[i] *= inv;
    }
  }
  return vec;
}

function dotArrays(a: Float32Array, b: Float32Array): number {
  return dotProductVectorSlot(a, b, 0, a.length);
}

/**
 * Calibrates CLIP image-to-prototype cosine similarity (~0.42..0.88) into the
 * text-to-image threshold scale (~0.15..0.40, default 0.21) so both sliders & UI work intuitively.
 */
function calibratePrototypeSimilarity(rawProtoSim: number): number {
  const scaled = 0.21 + (rawProtoSim - 0.58) * 1.15;
  return Math.min(0.99, Math.max(0, scaled));
}

function buildDescendantMap(tags: TagRow[]): Map<number, number[]> {
  const childrenMap = new Map<number, number[]>();
  for (const t of tags) {
    if (t.parent_id !== null) {
      let arr = childrenMap.get(t.parent_id);
      if (!arr) {
        arr = [];
        childrenMap.set(t.parent_id, arr);
      }
      arr.push(t.id);
    }
  }

  const descMap = new Map<number, number[]>();
  for (const t of tags) {
    const collected: number[] = [];
    const visited = new Set<number>();
    const stack: number[] = [t.id];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      if (visited.has(cur)) continue;
      visited.add(cur);
      collected.push(cur);
      const children = childrenMap.get(cur);
      if (children) {
        for (const childId of children) {
          stack.push(childId);
        }
      }
    }
    descMap.set(t.id, collected);
  }
  return descMap;
}

function findBestTagForToken(
  tokenClean: string,
  hadExplicitPrefix: boolean,
  allTags: TagRow[]
): { tag: TagRow; matchType: 'exact' | 'prefix' | 'substring' } | null {
  const tokenNorm = normalizeQueryText(tokenClean);
  if (!tokenNorm) return null;

  const exactMatches: TagRow[] = [];
  const prefixMatches: TagRow[] = [];
  const substringMatches: TagRow[] = [];

  for (const tag of allTags) {
    const tagNorm = normalizeQueryText(tag.name);
    if (!tagNorm) continue;
    if (tagNorm === tokenNorm) {
      exactMatches.push(tag);
    } else if (
      (tokenNorm.length >= 2 || hadExplicitPrefix) &&
      tagNorm.startsWith(tokenNorm)
    ) {
      prefixMatches.push(tag);
    } else if (
      (tokenNorm.length >= 2 || hadExplicitPrefix) &&
      tagNorm.includes(tokenNorm)
    ) {
      substringMatches.push(tag);
    }
  }

  if (exactMatches.length > 0) {
    return { tag: exactMatches[0], matchType: 'exact' };
  }
  if (prefixMatches.length > 0) {
    prefixMatches.sort((a, b) => a.name.length - b.name.length || a.id - b.id);
    return { tag: prefixMatches[0], matchType: 'prefix' };
  }
  if (substringMatches.length > 0) {
    substringMatches.sort((a, b) => a.name.length - b.name.length || a.id - b.id);
    return { tag: substringMatches[0], matchType: 'substring' };
  }
  return null;
}

function getTagFileStats(
  directTagId: number,
  descendantTagIds: number[],
  idx: FlatVectorIndex
): {
  directCount: number;
  descendantCount: number;
  indexedFileIds: number[];
  allTaggedFileIds: Set<number>;
} {
  const ph = descendantTagIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT ft.file_id, MAX(CASE WHEN ft.tag_id = ? THEN 1 ELSE 0 END) AS is_direct
       FROM file_tags ft
       INNER JOIN files f ON f.id = ft.file_id
       WHERE ft.tag_id IN (${ph})
         AND f.is_deleted = 0
         AND f.media_type = 'image'
       GROUP BY ft.file_id
       ORDER BY is_direct DESC, ft.file_id DESC`
    )
    .all(directTagId, ...descendantTagIds) as Array<{ file_id: number; is_direct: number }>;

  let directCount = 0;
  const allTaggedFileIds = new Set<number>();
  const directIndexed: number[] = [];
  const childIndexed: number[] = [];

  for (const r of rows) {
    allTaggedFileIds.add(r.file_id);
    if (r.is_direct === 1) directCount++;
    if (idx.idToSlot.has(r.file_id)) {
      if (r.is_direct === 1) directIndexed.push(r.file_id);
      else childIndexed.push(r.file_id);
    }
  }

  // Prefer direct tag images first; supplement with descendant tag images cleanly
  const combinedIndexed =
    directIndexed.length >= 60
      ? directIndexed
      : [...directIndexed, ...childIndexed];

  return {
    directCount,
    descendantCount: rows.length,
    indexedFileIds: combinedIndexed,
    allTaggedFileIds,
  };
}

/**
 * Matches query terms against hierarchical tags (including `-tag` / `-term` NOT expressions)
 * and extracts any remaining positive/negative visual CLIP keywords.
 */
function parseQueryAndMatchTags(
  rawQuery: string,
  excludeTagIds: number[],
  idx: FlatVectorIndex
): {
  allTags: TagRow[];
  descendantMap: Map<number, number[]>;
  matchedTags: MatchedTagDescriptor[];
  explicitNegativeTags: MatchedTagDescriptor[];
  taggedFileSetsByTag: Map<number, Set<number>>;
  explicitNegativeFileSetsByTag: Map<number, Set<number>>;
  clipVisualQuery: string;
  negativeVisualQuery: string;
  hasExplicitVisualText: boolean;
} {
  const allTags = db
    .prepare('SELECT id, name, color, parent_id, is_category, is_exclusive FROM tags ORDER BY id ASC')
    .all() as TagRow[];

  if (allTags.length === 0) {
    return {
      allTags: [],
      descendantMap: new Map(),
      matchedTags: [],
      explicitNegativeTags: [],
      taggedFileSetsByTag: new Map(),
      explicitNegativeFileSetsByTag: new Map(),
      clipVisualQuery: rawQuery.trim(),
      negativeVisualQuery: '',
      hasExplicitVisualText: true,
    };
  }

  const tagById = new Map(allTags.map((t) => [t.id, t]));
  const descendantMap = buildDescendantMap(allTags);
  const fullStripped = stripTagPrefix(rawQuery);
  const hasLeadingOrInlineNeg =
    rawQuery.trim().startsWith('-') ||
    rawQuery.trim().startsWith('−') ||
    /(?:^|[\s,、+/&])[-−][^\s,、+/&]+/.test(rawQuery);

  const pickedTags = new Map<number, { tag: TagRow; matchType: 'exact' | 'prefix' | 'substring' }>();
  const pickedNegativeTags = new Map<
    number,
    { tag: TagRow; matchType: 'exact' | 'prefix' | 'substring' }
  >();
  const unmatchedTokens: string[] = [];
  const unmatchedNegativeTokens: string[] = [];
  const translatableMatchedNames: string[] = [];

  // Step 1: Try whole-query exact tag match (when no -NOT operator is present)
  const fullExact = hasLeadingOrInlineNeg
    ? null
    : findBestTagForToken(fullStripped.clean, fullStripped.hadExplicitPrefix, allTags);
  if (fullExact && fullExact.matchType === 'exact') {
    pickedTags.set(fullExact.tag.id, fullExact);
    const trans = translateVisualQueryToClipEnglish(fullExact.tag.name);
    const isAsciiEnglish = /^[\x20-\x7E]+$/.test(fullExact.tag.name.trim());
    if (trans.wasTranslated || isAsciiEnglish) {
      translatableMatchedNames.push(fullExact.tag.name);
    }
  } else {
    // Step 2: Tokenize query into positive/negative tag tokens + visual descriptors
    const rawTokens = rawQuery
      .split(/[\s,、+/&]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const rawTok of rawTokens) {
      const isNegativeToken =
        (rawTok.startsWith('-') || rawTok.startsWith('−')) && rawTok.length > 1;
      const bodyTok = isNegativeToken ? rawTok.slice(1).trim() : rawTok;
      const { clean, hadExplicitPrefix } = stripTagPrefix(bodyTok);
      if (!clean) continue;

      const hit = findBestTagForToken(clean, hadExplicitPrefix, allTags);
      if (isNegativeToken) {
        if (hit) {
          if (!pickedTags.has(hit.tag.id) && !pickedNegativeTags.has(hit.tag.id)) {
            pickedNegativeTags.set(hit.tag.id, hit);
          }
        } else {
          unmatchedNegativeTokens.push(clean);
        }
        continue;
      }

      if (hit) {
        pickedNegativeTags.delete(hit.tag.id);
        if (!pickedTags.has(hit.tag.id)) {
          pickedTags.set(hit.tag.id, hit);
        }
        const trans = translateVisualQueryToClipEnglish(hit.tag.name);
        const isAsciiEnglish = /^[\x20-\x7E]+$/.test(hit.tag.name.trim());
        if (!hadExplicitPrefix && (trans.wasTranslated || isAsciiEnglish)) {
          translatableMatchedNames.push(hit.tag.name);
        }
      } else {
        unmatchedTokens.push(clean);
      }
    }
  }

  // Merge sidebar excludeTagIds into explicitNegativeTags for negative visual contrast
  for (const exId of excludeTagIds) {
    if (pickedTags.has(exId) || pickedNegativeTags.has(exId)) continue;
    const tag = tagById.get(exId);
    if (tag) {
      pickedNegativeTags.set(tag.id, { tag, matchType: 'exact' });
    }
  }

  const matchedTags: MatchedTagDescriptor[] = [];
  const taggedFileSetsByTag = new Map<number, Set<number>>();

  for (const { tag, matchType } of pickedTags.values()) {
    const descendantTagIds = descendantMap.get(tag.id) || [tag.id];
    const stats = getTagFileStats(tag.id, descendantTagIds, idx);
    taggedFileSetsByTag.set(tag.id, stats.allTaggedFileIds);
    matchedTags.push({
      id: tag.id,
      name: tag.name,
      color: tag.color,
      parent_id: tag.parent_id,
      matchType,
      descendantTagIds,
      directFileCount: stats.directCount,
      descendantFileCount: stats.descendantCount,
      indexedVectorCount: stats.indexedFileIds.length,
    });
  }

  const explicitNegativeTags: MatchedTagDescriptor[] = [];
  const explicitNegativeFileSetsByTag = new Map<number, Set<number>>();

  for (const { tag, matchType } of pickedNegativeTags.values()) {
    const descendantTagIds = descendantMap.get(tag.id) || [tag.id];
    const stats = getTagFileStats(tag.id, descendantTagIds, idx);
    explicitNegativeFileSetsByTag.set(tag.id, stats.allTaggedFileIds);
    explicitNegativeTags.push({
      id: tag.id,
      name: tag.name,
      color: tag.color,
      parent_id: tag.parent_id,
      matchType,
      descendantTagIds,
      directFileCount: stats.directCount,
      descendantFileCount: stats.descendantCount,
      indexedVectorCount: stats.indexedFileIds.length,
    });
  }

  const hasExplicitVisualText = unmatchedTokens.length > 0;
  const clipVisualParts = [...unmatchedTokens, ...translatableMatchedNames];
  const clipVisualQuery =
    matchedTags.length === 0 ? unmatchedTokens.join(' ').trim() || rawQuery.trim() : clipVisualParts.join(' ').trim();
  const negativeVisualQuery = unmatchedNegativeTokens.join(' ').trim();

  return {
    allTags,
    descendantMap,
    matchedTags,
    explicitNegativeTags,
    taggedFileSetsByTag,
    explicitNegativeFileSetsByTag,
    clipVisualQuery,
    negativeVisualQuery,
    hasExplicitVisualText,
  };
}

/**
 * Safely embeds missing SSD thumbnails on the GPU for matched tags that currently have
 * too few indexed vectors, ensuring immediate visual prototype accuracy without touching HDD originals.
 */
async function ensureMatchedTagsEmbeddedOnGpu(
  matchedTags: MatchedTagDescriptor[],
  taggedFileSetsByTag: Map<number, Set<number>>,
  idx: FlatVectorIndex,
  activeModelId: string
): Promise<number> {
  if (matchedTags.length === 0) return 0;

  const candidateIds: number[] = [];
  const seen = new Set<number>();

  for (const tag of matchedTags) {
    if (tag.indexedVectorCount >= ON_DEMAND_EMBED_TRIGGER_THRESHOLD) continue;
    const tagFiles = taggedFileSetsByTag.get(tag.id);
    if (!tagFiles || tagFiles.size === 0) continue;

    for (const fileId of tagFiles) {
      if (seen.has(fileId) || idx.idToSlot.has(fileId)) continue;
      seen.add(fileId);
      candidateIds.push(fileId);
      if (candidateIds.length >= ON_DEMAND_EMBED_MAX_ITEMS) break;
    }
    if (candidateIds.length >= ON_DEMAND_EMBED_MAX_ITEMS) break;
  }

  if (candidateIds.length === 0) return 0;

  const ph = candidateIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT f.id, f.thumbnail_path, f.file_hash, f.content_hash
       FROM files f
       LEFT JOIN file_embeddings fe ON fe.file_id = f.id AND fe.model_version = ?
       WHERE f.id IN (${ph})
         AND f.is_deleted = 0
         AND f.media_type = 'image'
         AND fe.file_id IS NULL`
    )
    .all(activeModelId, ...candidateIds) as Array<{
    id: number;
    thumbnail_path: string | null;
    file_hash: string;
    content_hash: string | null;
  }>;

  if (rows.length === 0) return 0;

  const validItems: Array<{ fileId: number; thumbAbsPath: string }> = [];
  for (const row of rows) {
    const thumbAbsPath = resolveSsdThumbnailAbsPath(row);
    if (thumbAbsPath) {
      validItems.push({ fileId: row.id, thumbAbsPath });
    }
  }

  if (validItems.length === 0) return 0;

  let computed: Array<{ fileId: number; embedding: Float32Array }>;
  if (activeModelId === SIGLIP2_MODEL_VERSION) {
    computed = await embedSiglip2ThumbnailsInWorker(validItems);
  } else {
    await ensureClipSession();
    computed = await computeClipEmbeddingsForThumbnails(validItems);
  }
  if (computed.length === 0) return 0;

  upsertFileEmbeddingsBatch(
    computed.map((item) => ({
      fileId: item.fileId,
      embedding: item.embedding,
      modelVersion: activeModelId,
    }))
  );
  upsertVectorsInMemoryIndex(computed, activeModelId);

  // Refresh indexed counts and invalidate stale prototypes for updated tags
  for (const tag of matchedTags) {
    tagPrototypeCache.delete(tag.id);
    const filesForTag = taggedFileSetsByTag.get(tag.id);
    if (filesForTag) {
      let indexed = 0;
      for (const fid of filesForTag) {
        if (idx.idToSlot.has(fid)) indexed++;
      }
      tag.indexedVectorCount = indexed;
    }
  }

  return computed.length;
}

function sampleEvenly(fileIds: number[], maxCount: number): number[] {
  if (fileIds.length <= maxCount) return fileIds;
  const sampled: number[] = [];
  const step = fileIds.length / maxCount;
  for (let i = 0; i < maxCount; i++) {
    sampled.push(fileIds[Math.floor(i * step)]);
  }
  return sampled;
}

function buildSubPrototypes(
  sampleVecs: Float32Array[],
  centroid: Float32Array,
  dim: number,
  maxSubPrototypes: number
): Float32Array[] {
  const targetK = Math.min(maxSubPrototypes, sampleVecs.length);
  const seedIndices: number[] = [];

  let bestCentralIdx = 0;
  let bestCentralSim = -Infinity;
  for (let i = 0; i < sampleVecs.length; i++) {
    const sim = dotArrays(centroid, sampleVecs[i]);
    if (sim > bestCentralSim) {
      bestCentralSim = sim;
      bestCentralIdx = i;
    }
  }
  seedIndices.push(bestCentralIdx);

  const maxSimToSeeds = new Float32Array(sampleVecs.length);
  for (let i = 0; i < sampleVecs.length; i++) {
    maxSimToSeeds[i] = dotArrays(sampleVecs[bestCentralIdx], sampleVecs[i]);
  }

  while (seedIndices.length < targetK) {
    let farthestIdx = -1;
    let lowestMaxSim = Infinity;
    for (let i = 0; i < sampleVecs.length; i++) {
      if (maxSimToSeeds[i] < lowestMaxSim) {
        lowestMaxSim = maxSimToSeeds[i];
        farthestIdx = i;
      }
    }
    if (farthestIdx < 0 || lowestMaxSim >= 0.86) break;
    seedIndices.push(farthestIdx);
    const newSeed = sampleVecs[farthestIdx];
    for (let i = 0; i < sampleVecs.length; i++) {
      const s = dotArrays(newSeed, sampleVecs[i]);
      if (s > maxSimToSeeds[i]) {
        maxSimToSeeds[i] = s;
      }
    }
  }

  const accum = seedIndices.map(() => new Float32Array(dim));
  const counts = new Int32Array(seedIndices.length);

  for (let i = 0; i < sampleVecs.length; i++) {
    const vec = sampleVecs[i];
    let bestSeed = 0;
    let bestSim = -Infinity;
    for (let s = 0; s < seedIndices.length; s++) {
      const sim = dotArrays(sampleVecs[seedIndices[s]], vec);
      if (sim > bestSim) {
        bestSim = sim;
        bestSeed = s;
      }
    }
    counts[bestSeed]++;
    const targetAcc = accum[bestSeed];
    for (let d = 0; d < dim; d++) {
      targetAcc[d] += vec[d];
    }
  }

  const minClusterSize = sampleVecs.length >= 10 ? 2 : 1;
  const subPrototypes: Float32Array[] = [];
  for (let s = 0; s < seedIndices.length; s++) {
    if (counts[s] >= minClusterSize) {
      subPrototypes.push(normalizeL2InPlace(accum[s]));
    }
  }
  if (subPrototypes.length === 0) {
    subPrototypes.push(centroid);
  }
  return subPrototypes;
}

/**
 * Builds a centroid plus up to MAX_SUB_PROTOTYPES greedy farthest-point visual cluster prototypes
 * for a tag, filtering singleton outliers when sufficient samples exist.
 */
function computeTagVisualPrototypes(
  tag: MatchedTagDescriptor,
  idx: FlatVectorIndex
): TagVisualPrototypes | null {
  const stats = getTagFileStats(tag.id, tag.descendantTagIds, idx);
  const signature = `${idx.modelVersion}:${stats.directCount}:${stats.descendantCount}:${stats.indexedFileIds.length}`;

  const cached = tagPrototypeCache.get(tag.id);
  if (
    cached &&
    cached.signature === signature &&
    Date.now() - cached.cachedAt < PROTOTYPE_CACHE_TTL_MS
  ) {
    return cached.prototype;
  }

  if (stats.indexedFileIds.length === 0) {
    cacheTagPrototype(tag.id, signature, null);
    return null;
  }

  const chosenIds = sampleEvenly(stats.indexedFileIds, MAX_TAG_SAMPLE_VECTORS);
  const dim = idx.dimension;
  const sampleVecs: Float32Array[] = [];

  const centroid = new Float32Array(dim);
  for (const fid of chosenIds) {
    const slot = idx.idToSlot.get(fid);
    if (slot === undefined) continue;
    const slice = idx.vectors.subarray(slot * dim, (slot + 1) * dim);
    sampleVecs.push(slice);
    for (let d = 0; d < dim; d++) {
      centroid[d] += slice[d];
    }
  }

  if (sampleVecs.length === 0) {
    cacheTagPrototype(tag.id, signature, null);
    return null;
  }

  normalizeL2InPlace(centroid);
  const subPrototypes = buildSubPrototypes(sampleVecs, centroid, dim, MAX_SUB_PROTOTYPES);

  const proto: TagVisualPrototypes = {
    tagId: tag.id,
    centroid,
    subPrototypes,
    sampleCount: sampleVecs.length,
  };
  cacheTagPrototype(tag.id, signature, proto);
  return proto;
}

function buildNegativePrototypeFromFileIds(
  fileIds: number[],
  posCentroid: Float32Array,
  strength: 'strong' | 'soft',
  idx: FlatVectorIndex
): TagNegativePrototype | null {
  if (fileIds.length === 0) return null;
  const chosen = sampleEvenly(fileIds, MAX_TAG_SAMPLE_VECTORS);
  const dim = idx.dimension;
  const sampleVecs: Float32Array[] = [];
  const negCentroid = new Float32Array(dim);

  for (const fid of chosen) {
    const slot = idx.idToSlot.get(fid);
    if (slot === undefined) continue;
    const slice = idx.vectors.subarray(slot * dim, (slot + 1) * dim);
    sampleVecs.push(slice);
    for (let d = 0; d < dim; d++) {
      negCentroid[d] += slice[d];
    }
  }

  if (sampleVecs.length === 0) return null;
  normalizeL2InPlace(negCentroid);
  const subPrototypes = buildSubPrototypes(sampleVecs, negCentroid, dim, MAX_NEG_SUB_PROTOTYPES);

  const alpha = strength === 'strong' ? 0.55 : 0.35;
  const discriminativeDir = new Float32Array(dim);
  for (let d = 0; d < dim; d++) {
    discriminativeDir[d] = posCentroid[d] - alpha * negCentroid[d];
  }
  normalizeL2InPlace(discriminativeDir);

  return {
    centroid: negCentroid,
    subPrototypes,
    discriminativeDir,
    sampleCount: sampleVecs.length,
    strength,
  };
}

function resolveExclusiveSiblingNegatives(params: {
  allTags: TagRow[];
  descendantMap: Map<number, number[]>;
  matchedTags: MatchedTagDescriptor[];
  explicitNegativeTags: MatchedTagDescriptor[];
  taggedFileSetsByTag: Map<number, Set<number>>;
  explicitNegativeFileSetsByTag: Map<number, Set<number>>;
  posProtoByTagId: Map<number, TagVisualPrototypes>;
  idx: FlatVectorIndex;
}): {
  negProtoByPosTagId: Map<number, TagNegativePrototype>;
  hardExclusiveExcludedFileIds: Set<number>;
  softConflictingSiblingFileIds: Set<number>;
  negativeTagsSummary: NegativeTagSummary[];
} {
  const {
    allTags,
    descendantMap,
    matchedTags,
    explicitNegativeTags,
    taggedFileSetsByTag,
    explicitNegativeFileSetsByTag,
    posProtoByTagId,
    idx,
  } = params;

  const tagById = new Map(allTags.map((t) => [t.id, t]));
  const positiveTagIds = new Set(matchedTags.map((t) => t.id));
  const explicitNegativeTagIds = new Set(explicitNegativeTags.map((t) => t.id));
  const negProtoByPosTagId = new Map<number, TagNegativePrototype>();
  const hardExclusiveExcludedFileIds = new Set<number>();
  const softConflictingSiblingFileIds = new Set<number>();
  const negativeSummaryMap = new Map<number, NegativeTagSummary>();

  for (const nt of explicitNegativeTags) {
    negativeSummaryMap.set(nt.id, {
      id: nt.id,
      name: nt.name,
      color: nt.color,
      reason: 'explicit_query',
      indexedSampleCount: nt.indexedVectorCount,
    });
  }

  for (const posTag of matchedTags) {
    const posProto = posProtoByTagId.get(posTag.id);
    const posFileSet = taggedFileSetsByTag.get(posTag.id) || new Set<number>();
    const strongSampleIds: number[] = [];
    const softSampleIds: number[] = [];
    const seenStrong = new Set<number>();
    const seenSoft = new Set<number>();

    // Explicit -tag negative samples also feed contrastive learning for this positive tag
    for (const negTag of explicitNegativeTags) {
      const negSet = explicitNegativeFileSetsByTag.get(negTag.id) || new Set<number>();
      for (const fid of negSet) {
        if (!posFileSet.has(fid) && idx.idToSlot.has(fid) && !seenStrong.has(fid)) {
          seenStrong.add(fid);
          strongSampleIds.push(fid);
        }
      }
    }

    if (posTag.parent_id !== null) {
      const parentTag = tagById.get(posTag.parent_id);
      const isExplicitExclusiveParent = Number(parentTag?.is_exclusive) === 1;
      const siblings = allTags.filter(
        (t) =>
          t.parent_id === posTag.parent_id &&
          t.id !== posTag.id &&
          !t.is_category &&
          !positiveTagIds.has(t.id) &&
          !explicitNegativeTagIds.has(t.id)
      );

      for (const sib of siblings) {
        const descIds = descendantMap.get(sib.id) || [sib.id];
        const sibStats = getTagFileStats(sib.id, descIds, idx);
        const sibSet = sibStats.allTaggedFileIds;

        let inferredReason: NegativeTagReason | null = null;
        if (isExplicitExclusiveParent) {
          inferredReason = 'exclusive_sibling';
        } else if (
          posFileSet.size >= AUTO_EXCLUSIVE_MIN_SAMPLES &&
          sibSet.size >= AUTO_EXCLUSIVE_MIN_SAMPLES &&
          computeSiblingCooccurrenceRatio(posFileSet, sibSet) <= AUTO_EXCLUSIVE_MAX_COOCCURRENCE
        ) {
          inferredReason = 'auto_inferred_sibling';
        }

        if (!inferredReason) continue;

        const existingSummary = negativeSummaryMap.get(sib.id);
        if (!existingSummary || inferredReason === 'exclusive_sibling') {
          negativeSummaryMap.set(sib.id, {
            id: sib.id,
            name: sib.name,
            color: sib.color,
            reason: inferredReason,
            indexedSampleCount: sibStats.indexedFileIds.length,
          });
        }

        if (inferredReason === 'exclusive_sibling') {
          for (const fid of sibSet) {
            if (!posFileSet.has(fid)) {
              hardExclusiveExcludedFileIds.add(fid);
            }
          }
          for (const fid of sibStats.indexedFileIds) {
            if (!posFileSet.has(fid) && !seenStrong.has(fid)) {
              seenStrong.add(fid);
              strongSampleIds.push(fid);
            }
          }
        } else {
          for (const fid of sibSet) {
            if (!posFileSet.has(fid)) {
              softConflictingSiblingFileIds.add(fid);
            }
          }
          for (const fid of sibStats.indexedFileIds) {
            if (!posFileSet.has(fid) && !seenSoft.has(fid)) {
              seenSoft.add(fid);
              softSampleIds.push(fid);
            }
          }
        }
      }
    }

    if (posProto) {
      if (strongSampleIds.length > 0) {
        const negProto = buildNegativePrototypeFromFileIds(
          strongSampleIds,
          posProto.centroid,
          'strong',
          idx
        );
        if (negProto) negProtoByPosTagId.set(posTag.id, negProto);
      } else if (softSampleIds.length > 0) {
        const negProto = buildNegativePrototypeFromFileIds(
          softSampleIds,
          posProto.centroid,
          'soft',
          idx
        );
        if (negProto) negProtoByPosTagId.set(posTag.id, negProto);
      }
    }
  }

  return {
    negProtoByPosTagId,
    hardExclusiveExcludedFileIds,
    softConflictingSiblingFileIds,
    negativeTagsSummary: Array.from(negativeSummaryMap.values()),
  };
}

function cacheTagPrototype(
  tagId: number,
  signature: string,
  prototype: TagVisualPrototypes | null
): void {
  if (tagPrototypeCache.size >= PROTOTYPE_CACHE_MAX_ENTRIES && !tagPrototypeCache.has(tagId)) {
    const oldestKey = tagPrototypeCache.keys().next().value;
    if (oldestKey !== undefined) {
      tagPrototypeCache.delete(oldestKey);
    }
  }
  tagPrototypeCache.set(tagId, {
    signature,
    prototype,
    cachedAt: Date.now(),
  });
}

interface SmartFilterSets {
  taggedFileIds: Set<number> | null;
  favoriteFileIds: Set<number> | null;
  allowedIncludeFileIds: Set<number> | null;
  excludedTagFileIds: Set<number> | null;
  folderAllowedFileIds: Set<number> | null;
}

function queryFileIdsHavingAnyTag(tagIds: number[]): Set<number> {
  const result = new Set<number>();
  if (tagIds.length === 0) return result;
  const ph = tagIds.map(() => '?').join(',');
  const rows = db
    .prepare(`SELECT DISTINCT file_id FROM file_tags WHERE tag_id IN (${ph})`)
    .all(...tagIds) as Array<{ file_id: number }>;
  for (const r of rows) result.add(r.file_id);
  return result;
}

function loadOptionalFilterSets(options: {
  untaggedOnly: boolean;
  favoriteOnly: boolean;
  includeTagIds: number[];
  excludeTagIds: number[];
  includeMode: 'AND' | 'OR';
  recursive: boolean;
  folderId: number | null;
}): SmartFilterSets {
  let taggedFileIds: Set<number> | null = null;
  let favoriteFileIds: Set<number> | null = null;
  let allowedIncludeFileIds: Set<number> | null = null;
  let excludedTagFileIds: Set<number> | null = null;
  let folderAllowedFileIds: Set<number> | null = null;

  if (options.untaggedOnly) {
    taggedFileIds = new Set<number>();
    const rows = db
      .prepare('SELECT DISTINCT file_id FROM file_tags')
      .all() as Array<{ file_id: number }>;
    for (const r of rows) taggedFileIds.add(r.file_id);
  }

  if (options.favoriteOnly) {
    favoriteFileIds = new Set<number>();
    const rows = db
      .prepare(
        "SELECT id FROM files WHERE is_deleted = 0 AND media_type = 'image' AND is_favorite = 1"
      )
      .all() as Array<{ id: number }>;
    for (const r of rows) favoriteFileIds.add(r.id);
  }

  if (!options.untaggedOnly && options.includeTagIds.length > 0) {
    if (options.includeMode === 'AND') {
      const branchSets = options.includeTagIds.map((tid) => {
        const expanded = options.recursive ? expandDescendantTagIds([tid]) : [tid];
        return queryFileIdsHavingAnyTag(expanded);
      });
      branchSets.sort((a, b) => a.size - b.size);
      const intersected = new Set<number>();
      for (const fid of branchSets[0]) {
        if (branchSets.every((s) => s.has(fid))) {
          intersected.add(fid);
        }
      }
      allowedIncludeFileIds = intersected;
    } else {
      const expanded = options.recursive
        ? expandDescendantTagIds(options.includeTagIds)
        : options.includeTagIds;
      allowedIncludeFileIds = queryFileIdsHavingAnyTag(expanded);
    }
  }

  if (options.excludeTagIds.length > 0) {
    const expandedExclude = options.recursive
      ? expandDescendantTagIds(options.excludeTagIds)
      : options.excludeTagIds;
    excludedTagFileIds = queryFileIdsHavingAnyTag(expandedExclude);
  }

  if (options.folderId !== null && options.folderId > 0) {
    folderAllowedFileIds = new Set<number>();
    const rows = db
      .prepare(
        "SELECT id FROM files WHERE is_deleted = 0 AND media_type = 'image' AND folder_id = ?"
      )
      .all(options.folderId) as Array<{ id: number }>;
    for (const r of rows) folderAllowedFileIds.add(r.id);
  }

  return {
    taggedFileIds,
    favoriteFileIds,
    allowedIncludeFileIds,
    excludedTagFileIds,
    folderAllowedFileIds,
  };
}

function computeAlreadyMatchedFileSet(
  matchedTags: MatchedTagDescriptor[],
  taggedFileSetsByTag: Map<number, Set<number>>
): Set<number> {
  if (matchedTags.length === 0) return new Set<number>();
  if (matchedTags.length === 1) {
    return new Set(taggedFileSetsByTag.get(matchedTags[0].id) || []);
  }
  // For multi-tag queries, an image is considered "already matched" if it has ALL searched tags
  const sets = matchedTags.map((t) => taggedFileSetsByTag.get(t.id) || new Set<number>());
  sets.sort((a, b) => a.size - b.size);
  const intersection = new Set<number>();
  for (const fid of sets[0]) {
    if (sets.every((s) => s.has(fid))) {
      intersection.add(fid);
    }
  }
  return intersection;
}

/**
 * Executes unified Tag-Visual Prototype + CLIP Text hybrid search across the in-memory
 * normalized vector index, honoring `includeAlreadyTagged`, `untaggedOnly`, and `favoriteOnly`.
 */
export async function executeHybridTagAiSearch(
  options: HybridTagSearchOptions
): Promise<HybridTagSearchResult> {
  const {
    rawQuery,
    limit,
    threshold,
    untaggedOnly,
    favoriteOnly,
    includeAlreadyTagged,
    includeTagIds = [],
    excludeTagIds = [],
    includeMode = 'AND',
    recursive = true,
    folderId = null,
  } = options;

  const activeModelId = getActiveEmbeddingModelId();
  const useSiglip2 =
    activeModelId === SIGLIP2_MODEL_VERSION && isEmbeddingModelFilesReady(SIGLIP2_MODEL_VERSION);
  const effectiveModelId = useSiglip2 ? SIGLIP2_MODEL_VERSION : CLIP_MODEL_VERSION;
  const spec = getModelSpec(effectiveModelId);

  const idx = ensureVectorIndexLoaded(effectiveModelId, spec.dim);
  const parsed = parseQueryAndMatchTags(rawQuery, excludeTagIds, idx);

  let autoEmbeddedCount = 0;
  if (parsed.matchedTags.length > 0) {
    autoEmbeddedCount = await ensureMatchedTagsEmbeddedOnGpu(
      parsed.matchedTags,
      parsed.taggedFileSetsByTag,
      idx,
      effectiveModelId
    );
  }

  const prototypes: TagVisualPrototypes[] = [];
  const posProtoByTagId = new Map<number, TagVisualPrototypes>();
  for (const tag of parsed.matchedTags) {
    const proto = computeTagVisualPrototypes(tag, idx);
    if (proto) {
      prototypes.push(proto);
      posProtoByTagId.set(tag.id, proto);
    }
  }

  const explicitNegativePrototypes: TagVisualPrototypes[] = [];
  const explicitNegativeFileIds = new Set<number>();
  for (const negTag of parsed.explicitNegativeTags) {
    const negSet = parsed.explicitNegativeFileSetsByTag.get(negTag.id);
    if (negSet) {
      for (const fid of negSet) explicitNegativeFileIds.add(fid);
    }
    const negProto = computeTagVisualPrototypes(negTag, idx);
    if (negProto) explicitNegativePrototypes.push(negProto);
  }

  const {
    negProtoByPosTagId,
    hardExclusiveExcludedFileIds,
    softConflictingSiblingFileIds,
    negativeTagsSummary,
  } = resolveExclusiveSiblingNegatives({
    allTags: parsed.allTags,
    descendantMap: parsed.descendantMap,
    matchedTags: parsed.matchedTags,
    explicitNegativeTags: parsed.explicitNegativeTags,
    taggedFileSetsByTag: parsed.taggedFileSetsByTag,
    explicitNegativeFileSetsByTag: parsed.explicitNegativeFileSetsByTag,
    posProtoByTagId,
    idx,
  });

  const hasUsablePrototypes = prototypes.length > 0;
  const clipTransCheck = parsed.clipVisualQuery
    ? translateVisualQueryToClipEnglish(parsed.clipVisualQuery)
    : { englishPrompt: '', wasTranslated: false };
  const clipIsAscii = /^[\x20-\x7E]+$/.test(parsed.clipVisualQuery);

  // SigLIP 2 natively understands Japanese & English; CLIP uses English/translated visual prompts
  const shouldRunTextEncoder = useSiglip2
    ? !hasUsablePrototypes || parsed.hasExplicitVisualText || rawQuery.trim().length > 0
    : !hasUsablePrototypes ||
      (parsed.clipVisualQuery.length > 0 &&
        (parsed.hasExplicitVisualText || clipTransCheck.wasTranslated || clipIsAscii));

  let textEmbedding: Float32Array | null = null;
  let negTextEmbedding: Float32Array | null = null;
  let translatedPrompt = '';
  let wasTranslated = false;
  let providerLabel = hasUsablePrototypes
    ? `Tag Visual Prototype (${spec.displayName})`
    : spec.displayName;

  if (shouldRunTextEncoder) {
    if (useSiglip2) {
      const effectiveTextQuery = parsed.hasExplicitVisualText
        ? parsed.clipVisualQuery || rawQuery
        : rawQuery;
      const siglipRes = await embedSiglip2TextInWorker(effectiveTextQuery);
      textEmbedding = siglipRes.embedding;
      translatedPrompt = effectiveTextQuery;
      wasTranslated = false;
      providerLabel = hasUsablePrototypes
        ? `Tag Prototype + ${siglipRes.provider}`
        : siglipRes.provider;
    } else {
      const effectiveTextQuery = parsed.clipVisualQuery || rawQuery;
      const textResult = await computeClipTextQueryEmbedding(effectiveTextQuery);
      textEmbedding = textResult.embedding;
      translatedPrompt = textResult.englishPrompt;
      wasTranslated = textResult.wasTranslated;
      providerLabel = hasUsablePrototypes
        ? `Tag Prototype + ${textResult.provider}`
        : textResult.provider;
    }
  } else {
    translatedPrompt = parsed.matchedTags.map((t) => `#${t.name}`).join(' ');
    wasTranslated = false;
  }

  if (parsed.negativeVisualQuery.length > 0) {
    if (useSiglip2) {
      const negSiglip = await embedSiglip2TextInWorker(parsed.negativeVisualQuery);
      negTextEmbedding = negSiglip.embedding;
    } else {
      const negClip = await computeClipTextQueryEmbedding(parsed.negativeVisualQuery);
      negTextEmbedding = negClip.embedding;
    }
  }

  const tScanStart = performance.now();
  const {
    taggedFileIds,
    favoriteFileIds,
    allowedIncludeFileIds,
    excludedTagFileIds,
    folderAllowedFileIds,
  } = loadOptionalFilterSets({
    untaggedOnly,
    favoriteOnly,
    includeTagIds,
    excludeTagIds,
    includeMode,
    recursive,
    folderId,
  });
  const alreadyMatchedFileIds = computeAlreadyMatchedFileSet(
    parsed.matchedTags,
    parsed.taggedFileSetsByTag
  );

  const candidateCap = Math.min(Math.max(limit, 80), 300);
  const topIds = new Int32Array(candidateCap);
  const topScores = new Float32Array(candidateCap);
  const topAlreadyMatched = new Uint8Array(candidateCap);
  let topSize = 0;
  let minTopIdx = 0;
  let minTopScore = threshold;
  let alreadyTaggedExcludedCount = 0;
  let exclusiveSiblingExcludedCount = 0;

  const { count, fileIds, vectors, dimension } = idx;
  const protoCount = prototypes.length;
  const negProtoPairs = prototypes.map((p) => negProtoByPosTagId.get(p.tagId) ?? null);
  const expNegCount = explicitNegativePrototypes.length;

  for (let slot = 0; slot < count; slot++) {
    const fid = fileIds[slot];

    if (taggedFileIds && taggedFileIds.has(fid)) continue;
    if (favoriteFileIds && !favoriteFileIds.has(fid)) continue;
    if (allowedIncludeFileIds && !allowedIncludeFileIds.has(fid)) continue;
    if (excludedTagFileIds && excludedTagFileIds.has(fid)) continue;
    if (folderAllowedFileIds && !folderAllowedFileIds.has(fid)) continue;
    if (explicitNegativeFileIds.has(fid)) continue;
    if (hardExclusiveExcludedFileIds.has(fid)) {
      exclusiveSiblingExcludedCount++;
      continue;
    }

    const base = slot * dimension;
    let combinedProtoScore = 0;

    if (hasUsablePrototypes) {
      let minProtoScore = Infinity;
      let sumProtoScore = 0;

      for (let p = 0; p < protoCount; p++) {
        const cal = scoreContrastivePrototype(
          vectors,
          base,
          dimension,
          prototypes[p],
          negProtoPairs[p]
        );
        if (cal < minProtoScore) minProtoScore = cal;
        sumProtoScore += cal;
      }

      combinedProtoScore =
        protoCount === 1
          ? sumProtoScore
          : 0.55 * minProtoScore + 0.45 * (sumProtoScore / protoCount);
    }

    let textSim = 0;
    if (textEmbedding) {
      const rawTextDot = dotProductVectorSlot(textEmbedding, vectors, base, dimension);
      // Calibrate SigLIP 2 text-image cosine (~0.08..0.22) into the UI threshold scale (~0.15..0.35)
      textSim = useSiglip2
        ? Math.min(0.99, Math.max(0, 0.21 + (rawTextDot - 0.11) * 1.6))
        : rawTextDot;
    }

    let finalScore: number;
    if (hasUsablePrototypes && textEmbedding) {
      const protoWeight = parsed.hasExplicitVisualText ? 0.62 : 0.78;
      finalScore = protoWeight * combinedProtoScore + (1 - protoWeight) * textSim;
      if (parsed.hasExplicitVisualText && textSim < 0.14) {
        finalScore *= 0.85;
      }
    } else if (hasUsablePrototypes) {
      finalScore = combinedProtoScore;
    } else {
      finalScore = textSim;
    }

    // Apply explicit -tag negative visual prototype penalty to untagged/non-excluded candidates
    if (expNegCount > 0) {
      let maxExpNegSim = -Infinity;
      for (let n = 0; n < expNegCount; n++) {
        const np = explicitNegativePrototypes[n];
        const cSim = dotProductVectorSlot(np.centroid, vectors, base, dimension);
        let mSub = -Infinity;
        for (let k = 0; k < np.subPrototypes.length; k++) {
          const s = dotProductVectorSlot(np.subPrototypes[k], vectors, base, dimension);
          if (s > mSub) mSub = s;
        }
        const sim = 0.35 * cSim + 0.65 * mSub;
        if (sim > maxExpNegSim) maxExpNegSim = sim;
      }
      if (maxExpNegSim > 0.56) {
        finalScore = Math.max(0, finalScore - (maxExpNegSim - 0.56) * 0.85);
      }
    }

    // Apply explicit -text negative embedding penalty
    if (negTextEmbedding) {
      const rawNegTextDot = dotProductVectorSlot(negTextEmbedding, vectors, base, dimension);
      const negTextSim = useSiglip2
        ? Math.min(0.99, Math.max(0, 0.21 + (rawNegTextDot - 0.11) * 1.6))
        : rawNegTextDot;
      if (negTextSim > 0.18) {
        finalScore = Math.max(0, finalScore - (negTextSim - 0.18) * 0.75);
      }
    }

    // Auto-inferred sibling (soft exclusivity): demote items already tagged with a rarely co-occurring sibling
    if (softConflictingSiblingFileIds.has(fid)) {
      finalScore = Math.max(0, finalScore - 0.06);
    }

    const isAlreadyTagged = alreadyMatchedFileIds.has(fid);
    if (!includeAlreadyTagged && isAlreadyTagged) {
      if (finalScore >= threshold) {
        alreadyTaggedExcludedCount++;
      }
      continue;
    }

    // Confirmed tagged items get a mild Bayesian affinity prior when included
    const effectiveScore = isAlreadyTagged
      ? Math.min(0.99, finalScore + 0.035)
      : finalScore;

    if (effectiveScore < minTopScore) continue;

    if (topSize < candidateCap) {
      topIds[topSize] = fid;
      topScores[topSize] = effectiveScore;
      topAlreadyMatched[topSize] = isAlreadyTagged ? 1 : 0;
      topSize++;
      if (topSize === candidateCap) {
        minTopIdx = 0;
        minTopScore = topScores[0];
        for (let k = 1; k < candidateCap; k++) {
          if (topScores[k] < minTopScore) {
            minTopScore = topScores[k];
            minTopIdx = k;
          }
        }
      }
    } else {
      topIds[minTopIdx] = fid;
      topScores[minTopIdx] = effectiveScore;
      topAlreadyMatched[minTopIdx] = isAlreadyTagged ? 1 : 0;
      minTopIdx = 0;
      minTopScore = topScores[0];
      for (let k = 1; k < candidateCap; k++) {
        if (topScores[k] < minTopScore) {
          minTopScore = topScores[k];
          minTopIdx = k;
        }
      }
    }
  }

  const matchSourceDefault: AiMatchSource =
    hasUsablePrototypes && textEmbedding
      ? 'hybrid'
      : hasUsablePrototypes
        ? 'visual_tag_candidate'
        : 'clip_text';

  const hits: HybridTagSearchHit[] = [];
  for (let k = 0; k < topSize; k++) {
    const isAlready = topAlreadyMatched[k] === 1;
    hits.push({
      fileId: topIds[k],
      similarity: Math.min(1, Math.max(-1, topScores[k])),
      alreadyMatchedTag: isAlready,
      matchSource: isAlready ? 'tag_and_visual' : matchSourceDefault,
    });
  }
  hits.sort((a, b) => b.similarity - a.similarity);

  const searchElapsedMs = +(performance.now() - tScanStart).toFixed(2);
  const protoByTagId = new Map(prototypes.map((p) => [p.tagId, p.sampleCount]));

  return {
    matches: hits.slice(0, limit),
    matchedTags: parsed.matchedTags.map((t) => ({
      id: t.id,
      name: t.name,
      color: t.color,
      parent_id: t.parent_id,
      matchType: t.matchType,
      taggedCount: t.descendantFileCount,
      indexedSampleCount: protoByTagId.get(t.id) ?? t.indexedVectorCount,
    })),
    negativeTags: negativeTagsSummary,
    exclusiveSiblingExcludedCount,
    usedNegativeLearning: Boolean(negativeTagsSummary.length > 0 || negTextEmbedding),
    translatedPrompt,
    wasTranslated,
    provider: providerLabel,
    indexedCount: count,
    searchElapsedMs,
    autoEmbeddedCount,
    alreadyTaggedExcludedCount,
    includeAlreadyTagged,
    usedTagPrototypes: hasUsablePrototypes,
    usedClipText: Boolean(textEmbedding),
  };
}
