import { db } from '../db.ts';
import type { FlatVectorIndex } from '../aiEngine.ts';
import {
  buildTagTaxonomyIndex,
  type TagTaxonomyIndex,
} from '../tagTaxonomy.ts';
import { translateVisualQueryToClipEnglish } from '../clipTextEncoder.ts';
import {
  SQLITE_IN_CHUNK_SIZE,
  type MatchedTagDescriptor,
  type TagRow,
} from './types.ts';

/**
 * Splits a user-supplied alias string (comma / Japanese comma / semicolon / newline)
 * into clean, non-empty alias tokens.
 */
export function parseTagAliases(aliases?: string | null): string[] {
  if (!aliases) return [];
  return aliases
    .split(/[,、;\r\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function normalizeQueryText(input: string): string {
  return input.normalize('NFKC').trim().toLowerCase();
}

export function stripTagPrefix(token: string): { clean: string; hadExplicitPrefix: boolean } {
  const trimmed = token.trim();
  if (trimmed.startsWith('#') || trimmed.startsWith('＃')) {
    return { clean: trimmed.slice(1).trim(), hadExplicitPrefix: true };
  }
  if (/^tag:/i.test(trimmed)) {
    return { clean: trimmed.slice(4).trim(), hadExplicitPrefix: true };
  }
  return { clean: trimmed, hadExplicitPrefix: false };
}

export function findBestTagForToken(
  tokenClean: string,
  hadExplicitPrefix: boolean,
  allTags: TagRow[],
  taxonomy?: TagTaxonomyIndex,
  tagFileCounts?: ReadonlyMap<number, number>
): { tag: TagRow; matchType: 'exact' | 'prefix' | 'substring' } | null {
  const tokenNorm = normalizeQueryText(tokenClean);
  if (!tokenNorm) return null;

  // Prefer attachable tags (is_category=0) over heading folders, then higher file count, then shorter name
  const rankCandidates = (list: TagRow[]) => {
    list.sort((a, b) => {
      const catA = Number(a.is_category) === 1 ? 1 : 0;
      const catB = Number(b.is_category) === 1 ? 1 : 0;
      if (catA !== catB) return catA - catB;
      if (tagFileCounts) {
        const cntA = tagFileCounts.get(a.id) ?? 0;
        const cntB = tagFileCounts.get(b.id) ?? 0;
        if (cntB !== cntA) return cntB - cntA;
      }
      return a.name.length - b.name.length || a.id - b.id;
    });
  };

  const matchTagsAgainst = (
    targetNorm: string,
    qualifierNorms: string[]
  ): { exact: TagRow[]; prefix: TagRow[]; substring: TagRow[] } => {
    const exact: TagRow[] = [];
    const prefix: TagRow[] = [];
    const substring: TagRow[] = [];

    for (const tag of allTags) {
      if (qualifierNorms.length > 0) {
        const parentPathNorm = normalizeQueryText(taxonomy?.byId.get(tag.id)?.parentPath || '');
        const matchesAllQualifiers = qualifierNorms.every((q) => parentPathNorm.includes(q));
        if (!matchesAllQualifiers) continue;
      }

      const candidates = [tag.name, ...parseTagAliases(tag.aliases)];
      let bestKind: 'exact' | 'prefix' | 'substring' | null = null;
      for (const cand of candidates) {
        const tagNorm = normalizeQueryText(cand);
        if (!tagNorm) continue;
        if (tagNorm === targetNorm) {
          bestKind = 'exact';
          break;
        } else if (
          (targetNorm.length >= 2 || hadExplicitPrefix) &&
          tagNorm.startsWith(targetNorm)
        ) {
          if (bestKind !== 'prefix') bestKind = 'prefix';
        } else if (
          (targetNorm.length >= 2 || hadExplicitPrefix) &&
          tagNorm.includes(targetNorm)
        ) {
          if (!bestKind) bestKind = 'substring';
        }
      }
      if (bestKind === 'exact') exact.push(tag);
      else if (bestKind === 'prefix') prefix.push(tag);
      else if (bestKind === 'substring') substring.push(tag);
    }

    return { exact, prefix, substring };
  };

  // 1. Check unsplit tokenNorm first so literal tag names containing "/" or ">" (e.g. "Fate/Zero") match directly
  const direct = matchTagsAgainst(tokenNorm, []);
  if (direct.exact.length > 0) {
    rankCandidates(direct.exact);
    return { tag: direct.exact[0], matchType: 'exact' };
  }

  // 2. Fall back to explicit parent path disambiguation syntax: e.g. "被写体>大" or "作品A/大"
  const pathParts = tokenNorm
    .split(/[>＞\/／]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (pathParts.length >= 2) {
    const leafNorm = pathParts[pathParts.length - 1];
    const qualifierNorms = pathParts.slice(0, -1);
    const qualified = matchTagsAgainst(leafNorm, qualifierNorms);
    if (qualified.exact.length > 0) {
      rankCandidates(qualified.exact);
      return { tag: qualified.exact[0], matchType: 'exact' };
    }
    if (qualified.prefix.length > 0) {
      rankCandidates(qualified.prefix);
      return { tag: qualified.prefix[0], matchType: 'prefix' };
    }
    if (qualified.substring.length > 0) {
      rankCandidates(qualified.substring);
      return { tag: qualified.substring[0], matchType: 'substring' };
    }
  }

  // 3. Fall back to direct prefix/substring matches against unsplit tokenNorm (e.g. "Fate/stay")
  if (direct.prefix.length > 0) {
    rankCandidates(direct.prefix);
    return { tag: direct.prefix[0], matchType: 'prefix' };
  }
  if (direct.substring.length > 0) {
    rankCandidates(direct.substring);
    return { tag: direct.substring[0], matchType: 'substring' };
  }
  return null;
}

export function getTagFileStats(
  directTagId: number,
  descendantTagIds: number[],
  idx: FlatVectorIndex
): {
  directCount: number;
  descendantCount: number;
  indexedFileIds: number[];
  allTaggedFileIds: Set<number>;
} {
  const directFileIds = new Set<number>();
  const allTaggedFileIds = new Set<number>();
  const uniqueTagIds = Array.from(new Set(descendantTagIds));

  for (let i = 0; i < uniqueTagIds.length; i += SQLITE_IN_CHUNK_SIZE) {
    const chunk = uniqueTagIds.slice(i, i + SQLITE_IN_CHUNK_SIZE);
    const ph = chunk.map(() => '?').join(',');
    const stmt = db.prepare(
      `SELECT ft.file_id, ft.tag_id
       FROM file_tags ft
       INNER JOIN files f ON f.id = ft.file_id
       WHERE ft.tag_id IN (${ph})
         AND f.is_deleted = 0
         AND f.media_type = 'image'`
    );
    for (const r of stmt.iterate(...chunk) as IterableIterator<{
      file_id: number;
      tag_id: number;
    }>) {
      allTaggedFileIds.add(r.file_id);
      if (r.tag_id === directTagId) {
        directFileIds.add(r.file_id);
      }
    }
  }

  const directIndexed: number[] = [];
  const childIndexed: number[] = [];
  for (const fid of allTaggedFileIds) {
    if (!idx.idToSlot.has(fid)) continue;
    if (directFileIds.has(fid)) directIndexed.push(fid);
    else childIndexed.push(fid);
  }
  directIndexed.sort((a, b) => b - a);
  childIndexed.sort((a, b) => b - a);

  // Prefer direct tag images first; supplement with descendant tag images cleanly
  const combinedIndexed =
    directIndexed.length >= 60
      ? directIndexed
      : [...directIndexed, ...childIndexed];

  return {
    directCount: directFileIds.size,
    descendantCount: allTaggedFileIds.size,
    indexedFileIds: combinedIndexed,
    allTaggedFileIds,
  };
}

/**
 * Matches query terms against hierarchical tags (including `-tag` / `-term` NOT expressions)
 * and extracts any remaining positive/negative visual CLIP keywords.
 */
export function parseQueryAndMatchTags(
  rawQuery: string,
  excludeTagIds: number[],
  idx: FlatVectorIndex
): {
  allTags: TagRow[];
  taxonomy: TagTaxonomyIndex;
  descendantMap: Map<number, number[]>;
  matchedTags: MatchedTagDescriptor[];
  explicitNegativeTags: MatchedTagDescriptor[];
  taggedFileSetsByTag: Map<number, Set<number>>;
  explicitNegativeFileSetsByTag: Map<number, Set<number>>;
  clipVisualQuery: string;
  positiveTextQuery: string;
  negativeVisualQuery: string;
  hasExplicitVisualText: boolean;
  allPositiveTokensExplicitTag: boolean;
} {
  const allTags = db
    .prepare(
      'SELECT id, name, color, parent_id, is_category, is_exclusive, description, aliases, facet_role, media_scope, media_domain, created_at FROM tags ORDER BY id ASC'
    )
    .all() as TagRow[];

  if (allTags.length === 0) {
    const fallbackPositiveTokens: string[] = [];
    const fallbackNegativeTokens: string[] = [];
    for (const rawTok of rawQuery
      .split(/[\s,、+&]+/)
      .map((s) => s.trim())
      .filter(Boolean)) {
      const isNeg = (rawTok.startsWith('-') || rawTok.startsWith('−')) && rawTok.length > 1;
      const bodyTok = isNeg ? rawTok.slice(1).trim() : rawTok;
      const { clean } = stripTagPrefix(bodyTok);
      if (!clean) continue;
      if (isNeg) fallbackNegativeTokens.push(clean);
      else fallbackPositiveTokens.push(clean);
    }
    const positiveText = fallbackPositiveTokens.join(' ').trim();
    return {
      allTags: [],
      taxonomy: buildTagTaxonomyIndex([]),
      descendantMap: new Map(),
      matchedTags: [],
      explicitNegativeTags: [],
      taggedFileSetsByTag: new Map(),
      explicitNegativeFileSetsByTag: new Map(),
      clipVisualQuery: positiveText,
      positiveTextQuery: positiveText,
      negativeVisualQuery: fallbackNegativeTokens.join(' ').trim(),
      hasExplicitVisualText: positiveText.length > 0,
      allPositiveTokensExplicitTag: false,
    };
  }

  const tagById = new Map(allTags.map((t) => [t.id, t]));
  const taxonomy = buildTagTaxonomyIndex(allTags);
  const descendantMap = taxonomy.descendantsByTagId;

  // Lightweight direct counts map for disambiguating duplicate tag names
  const tagFileCounts = new Map<number, number>();
  const cntRows = db
    .prepare(
      `SELECT ft.tag_id, COUNT(*) AS cnt
       FROM file_tags ft
       INNER JOIN files f ON f.id = ft.file_id
       WHERE f.is_deleted = 0
       GROUP BY ft.tag_id`
    )
    .all() as Array<{ tag_id: number; cnt: number }>;
  for (const r of cntRows) {
    tagFileCounts.set(r.tag_id, r.cnt);
  }

  const fullStripped = stripTagPrefix(rawQuery);
  const hasLeadingOrInlineNeg =
    rawQuery.trim().startsWith('-') ||
    rawQuery.trim().startsWith('−') ||
    /(?:^|[\s,、+&])[-−][^\s,、+&]+/.test(rawQuery);

  const pickedTags = new Map<number, { tag: TagRow; matchType: 'exact' | 'prefix' | 'substring' }>();
  const pickedNegativeTags = new Map<
    number,
    { tag: TagRow; matchType: 'exact' | 'prefix' | 'substring' }
  >();
  const unmatchedTokens: string[] = [];
  const unmatchedNegativeTokens: string[] = [];
  const translatableMatchedNames: string[] = [];
  const positiveCleanTokens: string[] = [];
  let positiveMatchedTokenCount = 0;
  let allPositiveTokensExplicitTag = true;

  // Step 1: Try whole-query exact tag match (when no -NOT operator is present)
  const fullExact = hasLeadingOrInlineNeg
    ? null
    : findBestTagForToken(
        fullStripped.clean,
        fullStripped.hadExplicitPrefix,
        allTags,
        taxonomy,
        tagFileCounts
      );
  if (fullExact && fullExact.matchType === 'exact') {
    pickedTags.set(fullExact.tag.id, fullExact);
    if (fullStripped.clean) positiveCleanTokens.push(fullStripped.clean);
    positiveMatchedTokenCount++;
    if (!fullStripped.hadExplicitPrefix) allPositiveTokensExplicitTag = false;
    const trans = translateVisualQueryToClipEnglish(fullExact.tag.name);
    const isAsciiEnglish = /^[\x20-\x7E]+$/.test(fullExact.tag.name.trim());
    if (!fullStripped.hadExplicitPrefix && (trans.wasTranslated || isAsciiEnglish)) {
      translatableMatchedNames.push(fullExact.tag.name);
    }
  } else {
    // Step 2: Tokenize query into positive/negative tag tokens + visual descriptors
    // Note: keep "/" intact inside tokens so "parent/child" path disambiguation works
    const rawTokens = rawQuery
      .split(/[\s,、+&]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    for (const rawTok of rawTokens) {
      const isNegativeToken =
        (rawTok.startsWith('-') || rawTok.startsWith('−')) && rawTok.length > 1;
      const bodyTok = isNegativeToken ? rawTok.slice(1).trim() : rawTok;
      const { clean, hadExplicitPrefix } = stripTagPrefix(bodyTok);
      if (!clean) continue;

      const hit = findBestTagForToken(clean, hadExplicitPrefix, allTags, taxonomy, tagFileCounts);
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

      positiveCleanTokens.push(clean);
      if (hit) {
        pickedNegativeTags.delete(hit.tag.id);
        if (!pickedTags.has(hit.tag.id)) {
          pickedTags.set(hit.tag.id, hit);
        }
        positiveMatchedTokenCount++;
        if (!hadExplicitPrefix) allPositiveTokensExplicitTag = false;
        const trans = translateVisualQueryToClipEnglish(hit.tag.name);
        const isAsciiEnglish = /^[\x20-\x7E]+$/.test(hit.tag.name.trim());
        if (!hadExplicitPrefix && (trans.wasTranslated || isAsciiEnglish)) {
          translatableMatchedNames.push(hit.tag.name);
        }
      } else {
        allPositiveTokensExplicitTag = false;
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
  const positiveTextQuery = positiveCleanTokens.join(' ').trim();
  const clipVisualParts = [...unmatchedTokens, ...translatableMatchedNames];
  const clipVisualQuery =
    matchedTags.length === 0 ? positiveTextQuery : clipVisualParts.join(' ').trim();
  const negativeVisualQuery = unmatchedNegativeTokens.join(' ').trim();

  return {
    allTags,
    taxonomy,
    descendantMap,
    matchedTags,
    explicitNegativeTags,
    taggedFileSetsByTag,
    explicitNegativeFileSetsByTag,
    clipVisualQuery,
    positiveTextQuery,
    negativeVisualQuery,
    hasExplicitVisualText,
    allPositiveTokensExplicitTag: positiveMatchedTokenCount > 0 && allPositiveTokensExplicitTag,
  };
}
