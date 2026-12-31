import { t } from './i18n/index.ts';

export type TagSortRule = 'manual' | 'name-asc' | 'name-desc' | 'count-desc' | 'count-asc';
export type TagPinPosition = 'none' | 'top' | 'bottom';
export type TagFacetRole =
  | 'medium'
  | 'ai_flag'
  | 'subject_scale'
  | 'work_character'
  | 'person_name'
  | 'creator'
  | 'ai_creator'
  | 'camera'
  | 'pose'
  | 'costume'
  | 'attribute';
export type MediaDomain = 'photo' | 'illust' | '3d';

export interface TagUpdatePayload {
  name?: string;
  parent_id?: number | null;
  color?: string;
  is_pinned?: boolean;
  is_category?: boolean;
  is_exclusive?: boolean;
  description?: string;
  aliases?: string;
  facet_role?: TagFacetRole | '';
  media_scope?: string;
  media_domain?: MediaDomain | '';
  sort_order?: number;
  sort_rule?: TagSortRule;
  pin_position?: TagPinPosition;
  hide_unclassified_badge?: boolean;
  thumbnail_file_id?: number | null;
}

export interface TagItem {
  id: number;
  name: string;
  parent_id: number | null;
  color: string;
  is_pinned: number;
  is_category?: number;
  is_exclusive?: number;
  description?: string;
  aliases?: string;
  facet_role?: TagFacetRole | '';
  media_scope?: string;
  media_domain?: MediaDomain | '';
  thumbnail_file_id?: number | null;
  thumbnail_url?: string | null;
  custom_avatar_path?: string | null;
  avatar_updated_at?: number | null;
  sort_order: number;
  sort_rule?: TagSortRule;
  pin_position?: TagPinPosition;
  hide_unclassified_badge?: number;
  direct_count?: number;
  recursive_count?: number;
  count?: number;
  media_count?: number;
  created_at?: string;
}

export interface TagTreeNode extends TagItem {
  children: TagTreeNode[];
  depth: number;
}

export interface FileTagBadge {
  id: number;
  name: string;
  color: string;
  parent_id: number | null;
}

export interface MediaFileItem {
  id: number;
  folder_id: number | null;
  folder_name?: string;
  relative_path: string;
  filename: string;
  original_name?: string;
  ext: string;
  media_type: 'image' | 'video' | 'pdf';
  file_size: number;
  file_hash: string;
  content_hash?: string;
  width: number;
  height: number;
  aspect_ratio: number;
  duration: number;
  page_count?: number;
  thumbnail_path: string | null;
  preview_path: string | null;
  taken_at: string;
  mtime: number;
  created_at?: string;
  is_deleted: number;
  deleted_at: string | null;
  rating: number;
  is_favorite?: number | boolean;
  notes: string;
  rotation?: number;
  custom_order?: number;
  stack_id?: number | null;
  stack_order?: number;
  is_stack_cover?: number;
  stack_count?: number;
  thumb_version?: number;
  is_animated?: number;
  author?: string | null;
  source_work?: string | null;
  series_name?: string | null;
  volume_number?: number | null;
  _mockThumbUrl?: string;
  _thumbTimestamp?: number;
  tags: FileTagBadge[];
}

export type BookshelfAxis = 'series' | 'author' | 'source_work';
export type BookshelfGroupSort = 'count_desc' | 'name_asc';

export interface BookMetaSuggestionItem {
  name: string;
  count: number;
}

export interface BookMetaSuggestions {
  authors: BookMetaSuggestionItem[];
  sourceWorks: BookMetaSuggestionItem[];
  seriesNames: BookMetaSuggestionItem[];
}

export interface SearchQueryState {
  includeMode: 'AND' | 'OR';
  includeTagIds: number[];
  excludeTagIds: number[];
  untaggedOnly: boolean;
  favoriteOnly?: boolean;
  favoriteFirst?: boolean;
  collapseStacks?: boolean;
  daysWithin?: number;
  mediaType: 'all' | 'image' | 'video' | 'animation' | 'pdf';
  folderId: number | null;
  isDeleted: boolean;
  searchText: string;
  author?: string | null;
  sourceWork?: string | null;
  seriesName?: string | null;
  recursive: boolean;
  sortBy: 'taken_at' | 'created_at' | 'file_size' | 'filename' | 'rating' | 'custom' | 'custom_order' | 'random';
  sortOrder: 'asc' | 'desc';
  limit?: number;
  offset?: number;
  all?: boolean;
}

export interface SmartListItem {
  id: number;
  name: string;
  icon: string;
  color: string;
  query_json: string;
  sort_order?: number;
  query: SearchQueryState;
  matchingCount: number;
}

export interface WatchedFolderItem {
  id: number;
  name: string;
  path: string;
  absPath: string;
  is_default_inbox: number;
  enabled: number;
  last_scanned_at: string | null;
  file_count: number;
  exists: boolean;
}

export interface UploadDefaultFolders {
  defaultFolderId: number | null;
  imageFolderId: number | null;
  videoFolderId: number | null;
  pdfFolderId: number | null;
}

export interface SystemStats {
  totalActive: number;
  totalImages: number;
  totalVideos: number;
  totalAnimations?: number;
  totalPdfs?: number;
  totalUntagged: number;
  totalFavorites?: number;
  totalTrash: number;
  totalSize: number;
  rootDir: string;
  localIps: string[];
  scanState: {
    isScanning: boolean;
    totalFiles: number;
    processedFiles: number;
    currentFile: string;
    lastCompletedAt: string | null;
  };
}

export interface SystemDriveInfo {
  drive: string;
  label?: string;
  totalGB: number;
  usedGB: number;
  freeGB: number;
  usagePercent: number;
}

export interface SystemStatusResponse {
  hardware: {
    cpu: {
      usagePercent: number;
      cores: number;
      model: string;
    };
    memory: {
      totalGB: number;
      usedGB: number;
      freeGB: number;
      usagePercent: number;
    };
    storage: {
      ssdD: SystemDriveInfo | null;
      hddE: SystemDriveInfo | null;
      driveD?: SystemDriveInfo | null;
      driveE?: SystemDriveInfo | null;
      driveC?: SystemDriveInfo | null;
      drives: SystemDriveInfo[];
    };
  };
  system: {
    uptimeSeconds: number;
    uptimeText: string;
    platform: string;
    arch: string;
    nodeVersion: string;
  };
  tasks: {
    totalMedia: number;
    pendingThumbnails: number;
    scannerStatus: 'idle' | 'scanning';
    isScannerActive: boolean;
    scanProgress?: {
      isScanning: boolean;
      totalFiles: number;
      processedFiles: number;
      currentFile: string;
      lastCompletedAt: string | null;
    };
  };
}

export interface TagPresetItem {
  id: number;
  name: string;
  tag_ids: number[];
  sort_order: number;
  created_at: string;
  updated_at?: string;
}

export interface RawTagBadge {
  id: number;
  name: string;
  color: string;
  parent_id?: number | null;
}

export interface RawMediaFileItem {
  id: number;
  folder_id?: number | null;
  folder_name?: string | null;
  relative_path?: string;
  filename?: string;
  original_name?: string | null;
  ext?: string;
  media_type?: 'image' | 'video' | 'pdf';
  file_size?: number;
  file_hash?: string;
  content_hash?: string | null;
  width?: number;
  height?: number;
  aspect_ratio?: number;
  duration?: number;
  page_count?: number;
  thumbnail_path?: string | null;
  preview_path?: string | null;
  taken_at?: string | null;
  mtime?: number;
  created_at?: string;
  is_deleted?: number | boolean;
  deleted_at?: string | null;
  rating?: number;
  is_favorite?: number | boolean;
  notes?: string;
  rotation?: number;
  custom_order?: number | null;
  stack_id?: number | null;
  stack_order?: number;
  is_stack_cover?: number | boolean;
  stack_count?: number;
  thumb_version?: number;
  is_animated?: number | boolean;
  author?: string | null;
  source_work?: string | null;
  series_name?: string | null;
  volume_number?: number | null;
  tags?: Array<number | RawTagBadge>;
}

export interface FilesQueryResponse {
  items?: RawMediaFileItem[];
  files?: RawMediaFileItem[];
  tagMap?: Record<string, RawTagBadge>;
  total?: number;
  count?: number;
  hasMore?: boolean;
  nextCursor?: string | null;
  limit?: number;
  offset?: number;
}

export interface SmartListFormQuery {
  favoriteOnly: boolean;
  untaggedOnly: boolean;
  mediaType: SearchQueryState['mediaType'];
  includeMode: SearchQueryState['includeMode'];
  includeTagIds: number[];
  excludeTagIds: number[];
  daysWithin?: number;
  searchText: string;
  sortBy?: SearchQueryState['sortBy'];
  sortOrder?: SearchQueryState['sortOrder'];
}

export interface AiAutoConfig {
  enabled: boolean;
  triggerOnIngest: boolean;
  periodicEnabled: boolean;
  intervalMinutes: number;
  chunkDelayMs: number;
  maxImagesPerAutoCycle: number;
  debounceMs: number;
}

export interface AiStatusResponse {
  ok: boolean;
  modelVersion: string;
  embeddingDim: number;
  provider: string;
  providerKey: string;
  isGpu: boolean;
  modelLoaded: boolean;
  modelFileReady: boolean;
  totalImages: number;
  embeddedCount: number;
  unembeddedCount: number;
  unembeddedTaggedCount?: number;
  progressPercent: number;
  isBatchRunning: boolean;
  isStopping?: boolean;
  jobMode?: 'manual' | 'auto' | null;
  triggerReason?: string | null;
  speedImgPerSec?: number | null;
  processedInRun?: number;
  startedAt?: string | null;
  lastError?: string | null;
  autoConfig?: AiAutoConfig;
}

export interface AiEmbedBatchResponse {
  ok: boolean;
  success?: boolean;
  processed: number;
  skippedMissingThumb?: number;
  remaining: number;
  unembeddedCount?: number;
  embeddedCount: number;
  totalImages: number;
  provider?: string;
  isGpu?: boolean;
  elapsedMs?: number;
  nextCursorId: number | null;
  error?: string;
}

export type AiMatchSource =
  | 'tag_and_visual'
  | 'visual_tag_candidate'
  | 'hybrid'
  | 'clip_text';

export interface AiMatchedTagSummary {
  id: number;
  name: string;
  color: string;
  parent_id: number | null;
  matchType: 'exact' | 'prefix' | 'substring';
  taggedCount: number;
  indexedSampleCount: number;
}

export interface AiSimilarMatchItem extends MediaFileItem {
  similarity: number;
  alreadyMatchedTag?: boolean;
  matchSource?: AiMatchSource;
}

export interface AiSimilarSearchResponse {
  ok: boolean;
  success: boolean;
  targetId: number;
  target?: MediaFileItem;
  provider: string;
  isGpu: boolean;
  indexedCount: number;
  totalImages: number;
  unembeddedCount: number;
  searchElapsedMs: number;
  threshold: number;
  matches: AiSimilarMatchItem[];
}

export interface AiNegativeTagSummary {
  id: number;
  name: string;
  color: string;
  reason: 'explicit_query' | 'exclusive_sibling' | 'auto_inferred_sibling';
  indexedSampleCount: number;
}

export interface AiTextSearchResponse {
  ok: boolean;
  success: boolean;
  query: string;
  translatedPrompt: string;
  wasTranslated: boolean;
  provider: string;
  indexedCount: number;
  totalImages: number;
  unembeddedCount: number;
  searchElapsedMs: number;
  totalElapsedMs: number;
  threshold: number;
  matchedTags?: AiMatchedTagSummary[];
  negativeTags?: AiNegativeTagSummary[];
  exclusiveSiblingExcludedCount?: number;
  usedNegativeLearning?: boolean;
  includeAlreadyTagged?: boolean;
  alreadyTaggedExcludedCount?: number;
  autoEmbeddedCount?: number;
  usedTagPrototypes?: boolean;
  usedClipText?: boolean;
  matches: AiSimilarMatchItem[];
  error?: string;
}

export interface AiSuggestedTagItem {
  id: number;
  name: string;
  color: string;
  parent_id: number | null;
  parentPath?: string;
  facetRole?: TagFacetRole | '';
  isDuplicateName?: boolean;
  hitCount: number;
  maxSimilarity: number;
  weightScore: number;
  sources?: string[];
}

export interface AiFacetSuggestionGroup {
  facetRole: TagFacetRole | 'other';
  label: string;
  items: AiSuggestedTagItem[];
}

export interface AiMediaContext {
  confirmedDomains: MediaDomain[];
  inferredDomain: MediaDomain | null;
  inferredConfidence: number;
  activeDomainCentroids: number;
}

export interface AiTaxonomyGuidance {
  missingFacets: Array<{
    facetRole: TagFacetRole;
    label: string;
    rootTagId: number | null;
  }>;
  exclusiveConflicts: Array<{
    exclusiveRootId: number;
    exclusiveRootName: string;
    conflictingTags: Array<{
      id: number;
      name: string;
      color: string;
      parentPath: string;
    }>;
  }>;
  softHints: Array<{
    kind: 'ai_creator_missing_flag' | 'creator_ai_overlap' | 'visual_subject_scale';
    message: string;
    suggestedTagIds: number[];
    suggestedTags: Array<{
      id: number;
      name: string;
      color: string;
      parentPath: string;
    }>;
  }>;
}

export interface AiSuggestTagsResponse {
  ok: boolean;
  fileId: number;
  neighborCount: number;
  elapsedMs: number;
  suggestions: AiSuggestedTagItem[];
  suggestionsByFacet?: AiFacetSuggestionGroup[];
  mediaContext?: AiMediaContext;
  guidance?: AiTaxonomyGuidance;
}

export function getClientErrorMessage(err: unknown, fallback?: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg) return msg;
  }
  return fallback ?? t('common.unknownError');
}
