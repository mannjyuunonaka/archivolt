export type {
  AiMatchSource,
  MatchedTagDescriptor,
  NegativeTagReason,
  NegativeTagSummary,
  TagVisualPrototypes,
  TagNegativePrototype,
  HybridTagSearchHit,
  HybridTagSearchOptions,
  HybridTagSearchResult,
} from './tagAiSearch/types.ts';

export { parseTagAliases } from './tagAiSearch/queryParser.ts';

export {
  invalidateTagPrototypeCache,
  getTagPrototypeCacheStats,
} from './tagAiSearch/prototypeCache.ts';

export {
  scoreCandidateTagsWithContrastivePrototypes,
  computeSiblingCooccurrenceRatio,
  scoreContrastivePrototype,
} from './tagAiSearch/contrastiveScoring.ts';

export { executeHybridTagAiSearch } from './tagAiSearch/hybridSearchExecutor.ts';
