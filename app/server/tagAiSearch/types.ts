export const SQLITE_IN_CHUNK_SIZE = 400;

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
  rejectedExcludedCount: number;
  reviewedNegativeSampleCount: number;
  usedNegativeLearning: boolean;
  usedWdTagger: boolean;
  wdMatchedCount: number;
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

export interface TagRow {
  id: number;
  name: string;
  color: string;
  parent_id: number | null;
  is_category?: number;
  is_exclusive?: number;
  description?: string;
  aliases?: string;
  facet_role?: string;
  media_scope?: string;
  media_domain?: string;
  created_at?: string;
}

export interface CachedPrototypeEntry {
  signature: string;
  prototype: TagVisualPrototypes | null;
  cachedAt: number;
}

export interface SmartFilterSets {
  taggedFileIds: Set<number> | null;
  favoriteFileIds: Set<number> | null;
  allowedIncludeFileIds: Set<number> | null;
  excludedTagFileIds: Set<number> | null;
  folderAllowedFileIds: Set<number> | null;
}
