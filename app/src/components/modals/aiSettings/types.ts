import type {
  MediaDomain,
  TagFacetRole,
  TagItem,
  TagUpdatePayload,
} from '../../../types.ts';

export const SIGLIP2_MODEL_ID = 'google/siglip2-base-patch16-384';

export interface AiModelEntry {
  id: string;
  displayName: string;
  dim: number;
  inputSize: number;
  multilingual: boolean;
  modelReady: boolean;
  isActive: boolean;
  isBackfilling: boolean;
  isStopping: boolean;
  speedImgPerSec: number | null;
  processedInRun: number;
  lastError: string | null;
  provider: string;
  totalImages: number;
  embeddedCount: number;
  unembeddedCount: number;
  progressPercent: number;
}

export interface AiModelsResponse {
  ok: boolean;
  activeModelId: string;
  models: AiModelEntry[];
}

export interface WdTaggerStatusResponse {
  ok: boolean;
  modelReady?: boolean;
  provider?: string;
  totalImages: number;
  taggedCount: number;
  untaggedCount: number;
  progressPercent: number;
  isBatchRunning: boolean;
  isStopping: boolean;
  processedInRun: number;
  speedImgPerSec: number | null;
  lastError: string | null;
}

export interface WdCorrelationStatus {
  correlationCount: number;
  tagCount: number;
  lastUpdatedAt: string | null;
  isRebuilding: boolean;
}

export interface TaxonomySuggestionItem {
  tagId: number;
  name: string;
  parentPath: string;
  childCount: number;
  recommended: {
    facet_role?: TagFacetRole | '';
    media_scope?: string;
    media_domain?: MediaDomain | '';
    is_exclusive?: boolean;
    is_category?: boolean;
  };
  reason: string;
}

export interface TaxonomyFieldPatch {
  facet_role?: TagFacetRole | '';
  media_scope?: string;
  media_domain?: MediaDomain | '';
}

export type TagOverridesMap = Record<number, Partial<TagItem>>;

export type FieldRollbackSnapshot<K extends keyof TagItem = keyof TagItem> = Partial<
  Record<K, { had: boolean; value: unknown }>
>;

export interface AiAnalysisSettingsPanelProps {
  tags: TagItem[];
  onUpdateTag?: (id: number, payload: TagUpdatePayload) => Promise<void>;
  onRefreshTags?: () => Promise<void> | void;
  onNotify?: (message: string) => void;
}
