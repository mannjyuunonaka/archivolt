import type { MediaFileItem, TagItem, TagUpdatePayload } from '../../../types.ts';
import type { SingleFileTagToggleResult } from '../../../hooks/useFileTagBatchActions.ts';

export type AiHubTab = 'models' | 'review' | 'missing';
export type ReviewQueueMode = 'review' | 'stale' | 'reviewed';
export type AiReviewLevel = 0 | 1 | 2;

export interface AiReviewSummary {
  totalImages: number;
  reviewedCount: number;
  goldCount: number;
  unreviewedCount: number;
  staleForNewTagsCount: number;
  latestTagCreatedAt: string | null;
}

export interface AiReviewConflictPair {
  parentTagId: number;
  parentTagName: string;
  tagA: { id: number; name: string; score: number };
  tagB: { id: number; name: string; score: number };
  margin: number;
}

export interface AiReviewSuggestedTag {
  id: number;
  name: string;
  color: string;
  score: number;
}

export interface AiReviewItem extends MediaFileItem {
  ai_reviewed_at?: string | null;
  ai_review_level?: AiReviewLevel;
  reviewScore: number;
  reasons: string[];
  conflictPairs: AiReviewConflictPair[];
  ambiguousCandidateCount: number;
  wdHighConfidenceCount: number;
  suggestedTags: AiReviewSuggestedTag[];
  isStaleForNewTags: boolean;
}

export interface AiReviewQueueResponse {
  ok: boolean;
  mode: ReviewQueueMode;
  items: AiReviewItem[];
  totalMatched: number;
  scannedCount: number;
  summary: AiReviewSummary;
  elapsedMs: number;
}

export interface AiHubReviewTagTarget {
  id: number;
  name: string;
  color: string;
  parent_id?: number | null;
}

export interface AiHubModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: AiHubTab;
  tags: TagItem[];
  onUpdateTag?: (id: number, payload: TagUpdatePayload) => Promise<void>;
  onRefreshTags?: () => Promise<void> | void;
  onRunTagAiSearch?: (tagName: string, includeAlreadyTagged: boolean) => void;
  onOpenDuplicateModal?: () => void;
  onOpenFileInLightbox?: (file: MediaFileItem) => void;
  onToggleFileTag?: (
    fileId: number,
    tagId: number,
    hasTag: boolean
  ) => Promise<SingleFileTagToggleResult | void>;
  onNotify?: (message: string) => void;
}
