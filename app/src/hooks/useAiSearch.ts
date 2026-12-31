import { useState, useEffect, useCallback, useRef } from 'react';
import type {
  AiStatusResponse,
  AiSimilarMatchItem,
  AiTextSearchResponse,
  AiMatchedTagSummary,
  AiNegativeTagSummary,
  SearchQueryState,
} from '../types.ts';
import { getClientErrorMessage } from '../types.ts';
import { t } from '../i18n/index.ts';
import type { ActivePageView } from '../utils/appQueryState.ts';
import { fetchWithRetry } from '../utils/resilientFetch.ts';

export const DEFAULT_AI_SEARCH_THRESHOLD = 0.21;
export const DEFAULT_AI_SEARCH_LIMIT = 120;

export interface AiBatchStatusState {
  isRunning: boolean;
  progressPercent: number;
  unembeddedCount: number;
  autoEnabled: boolean;
  jobMode: 'manual' | 'auto' | null;
}

export interface AiSearchMetaState {
  query: string;
  translatedPrompt: string;
  wasTranslated: boolean;
  elapsedMs: number;
  indexedCount: number;
  matchedTags: AiMatchedTagSummary[];
  negativeTags: AiNegativeTagSummary[];
  exclusiveSiblingExcludedCount: number;
  usedNegativeLearning: boolean;
  includeAlreadyTagged: boolean;
  alreadyTaggedExcludedCount: number;
  autoEmbeddedCount: number;
  usedTagPrototypes: boolean;
}

export function normalizeAiBatchStatus(
  status: Partial<AiStatusResponse> | null | undefined
): AiBatchStatusState {
  const rawProgress = Number(status?.progressPercent ?? 0);
  const progressPercent = Number.isFinite(rawProgress)
    ? Math.min(100, Math.max(0, rawProgress))
    : 0;
  const rawUnembedded = Number(status?.unembeddedCount ?? 0);
  const unembeddedCount = Number.isFinite(rawUnembedded)
    ? Math.max(0, Math.trunc(rawUnembedded))
    : 0;
  const jobMode =
    status?.jobMode === 'manual' || status?.jobMode === 'auto' ? status.jobMode : null;

  return {
    isRunning: Boolean(status?.isBatchRunning),
    progressPercent,
    unembeddedCount,
    autoEnabled: status?.autoConfig?.enabled ?? true,
    jobMode,
  };
}

export function buildAiSearchFilterKey(
  query: Pick<
    SearchQueryState,
    'includeMode' | 'includeTagIds' | 'excludeTagIds' | 'favoriteOnly' | 'folderId' | 'recursive'
  >
): string {
  return `${query.includeMode}:${query.includeTagIds.join(',')}:${query.excludeTagIds.join(',')}:${query.favoriteOnly ? 1 : 0}:${query.folderId ?? ''}:${query.recursive ? 1 : 0}`;
}

export function shouldClearAiSearchForQuery(
  query: Pick<SearchQueryState, 'isDeleted' | 'mediaType'>,
  activeSmartListId: number | null
): boolean {
  return Boolean(query.isDeleted || activeSmartListId !== null || query.mediaType === 'pdf');
}

export function buildAiTextSearchParams(options: {
  rawText: string;
  threshold?: number;
  untaggedOnly?: boolean;
  includeAlreadyTagged?: boolean;
  query: Pick<
    SearchQueryState,
    'includeMode' | 'includeTagIds' | 'excludeTagIds' | 'favoriteOnly' | 'folderId' | 'recursive'
  >;
  limit?: number;
}): { queryText: string; params: URLSearchParams } | null {
  const queryText = options.rawText.trim();
  if (!queryText) return null;

  const rawThreshold = options.threshold ?? DEFAULT_AI_SEARCH_THRESHOLD;
  const safeThreshold = Number.isFinite(rawThreshold)
    ? Math.min(1, Math.max(0, rawThreshold))
    : DEFAULT_AI_SEARCH_THRESHOLD;

  const rawLimit = options.limit ?? DEFAULT_AI_SEARCH_LIMIT;
  const safeLimit =
    Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.floor(rawLimit)
      : DEFAULT_AI_SEARCH_LIMIT;

  const includeAlready = options.includeAlreadyTagged ?? true;
  const smartQ = options.query;

  const params = new URLSearchParams({
    q: queryText,
    limit: String(safeLimit),
    threshold: String(safeThreshold),
    includeAlreadyTagged: includeAlready ? '1' : '0',
    ...(options.untaggedOnly ? { untaggedOnly: '1' } : {}),
    ...(smartQ.includeTagIds.length > 0
      ? { includeTagIds: smartQ.includeTagIds.join(',') }
      : {}),
    ...(smartQ.excludeTagIds.length > 0
      ? { excludeTagIds: smartQ.excludeTagIds.join(',') }
      : {}),
    ...(smartQ.includeTagIds.length > 0 ? { includeMode: smartQ.includeMode } : {}),
    ...(smartQ.favoriteOnly ? { favoriteOnly: '1' } : {}),
    ...(smartQ.folderId !== null && smartQ.folderId > 0
      ? { folderId: String(smartQ.folderId) }
      : {}),
    ...(smartQ.recursive === false ? { recursive: '0' } : {}),
  });

  return { queryText, params };
}

export function buildAiSearchMetaState(
  data: Partial<AiTextSearchResponse> | null | undefined,
  fallbackQuery: string,
  fallbackIncludeAlreadyTagged: boolean
): AiSearchMetaState {
  const safeNonNegative = (val: unknown): number => {
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  };
  return {
    query: typeof data?.query === 'string' && data.query.trim() ? data.query : fallbackQuery,
    translatedPrompt:
      typeof data?.translatedPrompt === 'string' && data.translatedPrompt.trim()
        ? data.translatedPrompt
        : fallbackQuery,
    wasTranslated: Boolean(data?.wasTranslated),
    elapsedMs: safeNonNegative(data?.totalElapsedMs ?? data?.searchElapsedMs ?? 0),
    indexedCount: safeNonNegative(data?.indexedCount ?? 0),
    matchedTags: Array.isArray(data?.matchedTags) ? data.matchedTags : [],
    negativeTags: Array.isArray(data?.negativeTags) ? data.negativeTags : [],
    exclusiveSiblingExcludedCount: safeNonNegative(data?.exclusiveSiblingExcludedCount ?? 0),
    usedNegativeLearning: Boolean(data?.usedNegativeLearning),
    includeAlreadyTagged:
      typeof data?.includeAlreadyTagged === 'boolean'
        ? data.includeAlreadyTagged
        : fallbackIncludeAlreadyTagged,
    alreadyTaggedExcludedCount: safeNonNegative(data?.alreadyTaggedExcludedCount ?? 0),
    autoEmbeddedCount: safeNonNegative(data?.autoEmbeddedCount ?? 0),
    usedTagPrototypes: Boolean(data?.usedTagPrototypes),
  };
}

interface UseAiSearchOptions {
  authenticated: boolean;
  authEnabled: boolean;
  query: SearchQueryState;
  activeSmartListId: number | null;
  setActivePage: (page: ActivePageView) => void;
  onToast: (message: string) => void;
}

export function useAiSearch({
  authenticated,
  authEnabled,
  query,
  activeSmartListId,
  setActivePage,
  onToast,
}: UseAiSearchOptions) {
  const [aiBatchStatus, setAiBatchStatus] = useState<AiBatchStatusState | null>(null);
  const [isAiTextSearchMode, setIsAiTextSearchMode] = useState<boolean>(false);
  const [aiSearchInput, setAiSearchInput] = useState<string>('');
  const [aiSearchThreshold, setAiSearchThreshold] = useState<number>(DEFAULT_AI_SEARCH_THRESHOLD);
  const [aiSearchUntaggedOnly, setAiSearchUntaggedOnly] = useState<boolean>(false);
  const [aiSearchIncludeAlreadyTagged, setAiSearchIncludeAlreadyTagged] = useState<boolean>(true);
  const [isAiTextSearching, setIsAiTextSearching] = useState<boolean>(false);
  const [aiSearchRawMatches, setAiSearchRawMatches] = useState<AiSimilarMatchItem[] | null>(null);
  const [aiSearchMeta, setAiSearchMeta] = useState<AiSearchMetaState | null>(null);
  const queryRef = useRef(query);
  queryRef.current = query;
  const activeQueryKeyRef = useRef<string | null>(null);
  const searchRequestSeqRef = useRef<number>(0);

  const handleAiStatusSync = useCallback((status: AiStatusResponse) => {
    setAiBatchStatus(normalizeAiBatchStatus(status));
  }, []);

  // 起動時に1回だけAIジョブ稼働状態を確認し、稼働中のみ2秒間隔で同期
  useEffect(() => {
    if (!authenticated && authEnabled) return;
    let cancelled = false;
    const checkStatus = async () => {
      try {
        const res = await fetchWithRetry('/api/ai/status', undefined, { retries: 1, baseDelayMs: 500 });
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as AiStatusResponse;
        if (!cancelled) handleAiStatusSync(data);
      } catch {
        // ignore
      }
    };
    void checkStatus();
    return () => {
      cancelled = true;
    };
  }, [authenticated, authEnabled, handleAiStatusSync]);

  useEffect(() => {
    if (!aiBatchStatus?.isRunning) return;
    if (!authenticated && authEnabled) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch('/api/ai/status');
        if (!res.ok) return;
        const data = (await res.json()) as AiStatusResponse;
        handleAiStatusSync(data);
      } catch {
        // ignore
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [aiBatchStatus?.isRunning, authenticated, authEnabled, handleAiStatusSync]);

  const runAiNaturalLanguageSearch = useCallback(
    async (
      rawText: string,
      targetThreshold?: number,
      targetUntaggedOnly?: boolean,
      targetIncludeAlreadyTagged?: boolean,
      overrideQuery?: SearchQueryState
    ) => {
      const th = targetThreshold ?? aiSearchThreshold;
      const untagged = targetUntaggedOnly ?? aiSearchUntaggedOnly;
      const includeAlready = targetIncludeAlreadyTagged ?? aiSearchIncludeAlreadyTagged;
      const smartQ = overrideQuery ?? queryRef.current;

      const built = buildAiTextSearchParams({
        rawText,
        threshold: th,
        untaggedOnly: untagged,
        includeAlreadyTagged: includeAlready,
        query: smartQ,
      });
      if (!built) {
        searchRequestSeqRef.current += 1;
        setAiSearchRawMatches(null);
        setAiSearchMeta(null);
        activeQueryKeyRef.current = null;
        return;
      }

      const requestSeq = ++searchRequestSeqRef.current;
      setIsAiTextSearching(true);
      setActivePage('gallery');
      try {
        const res = await fetchWithRetry(
          `/api/ai/search-text?${built.params.toString()}`,
          undefined,
          {
            retries: 2,
            baseDelayMs: 400,
          }
        );
        let data: Partial<AiTextSearchResponse> | null = null;
        try {
          data = (await res.json()) as Partial<AiTextSearchResponse>;
        } catch {
          data = null;
        }
        if (!res.ok) {
          throw new Error((typeof data?.error === 'string' && data.error) || `HTTP ${res.status}`);
        }
        if (requestSeq !== searchRequestSeqRef.current) {
          return;
        }
        activeQueryKeyRef.current = buildAiSearchFilterKey(smartQ);
        setAiSearchRawMatches(Array.isArray(data?.matches) ? data.matches : []);
        setAiSearchMeta(buildAiSearchMetaState(data, built.queryText, includeAlready));
      } catch (err) {
        if (requestSeq === searchRequestSeqRef.current) {
          onToast(t('hook.aiSearchErrorWithMsg', { msg: getClientErrorMessage(err) }));
        }
      } finally {
        if (requestSeq === searchRequestSeqRef.current) {
          setIsAiTextSearching(false);
        }
      }
    },
    [aiSearchThreshold, aiSearchUntaggedOnly, aiSearchIncludeAlreadyTagged, setActivePage, onToast]
  );

  const clearAiNaturalLanguageSearch = useCallback(() => {
    searchRequestSeqRef.current += 1;
    setIsAiTextSearching(false);
    setAiSearchRawMatches(null);
    setAiSearchMeta(null);
    activeQueryKeyRef.current = null;
  }, []);

  const handleToggleAutoAiEnabled = useCallback(
    async (enabled: boolean) => {
      try {
        const res = await fetch('/api/ai/auto-config', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as AiStatusResponse;
        handleAiStatusSync(data);
        onToast(
          enabled
            ? t('hook.aiAutoEnabledLong')
            : t('hook.aiAutoDisabledLong')
        );
      } catch (err) {
        onToast(t('hook.settingsUpdateErrorWithMsg', { msg: getClientErrorMessage(err) }));
      }
    },
    [handleAiStatusSync, onToast]
  );

  const handleStartManualGpuIndex = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/embed-job/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchSize: 100 }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as AiStatusResponse;
      handleAiStatusSync(data);
      onToast(t('hook.aiBatchStartedWithProvider', { provider: data.provider }));
    } catch (err) {
      onToast(t('hook.aiBatchStartErrorWithMsg', { msg: getClientErrorMessage(err) }));
    }
  }, [handleAiStatusSync, onToast]);

  // ゴミ箱表示・スマートリスト・PDF等に切り替えた際のみAI検索を自動解除
  useEffect(() => {
    if (shouldClearAiSearchForQuery(query, activeSmartListId)) {
      searchRequestSeqRef.current += 1;
      setIsAiTextSearching(false);
      setAiSearchRawMatches(null);
      setAiSearchMeta(null);
      activeQueryKeyRef.current = null;
    }
  }, [query.isDeleted, query.mediaType, activeSmartListId]);

  // AI検索稼働中にサイドバーのスマート検索条件（AND/OR/NOT/お気に入り/フォルダ等）が変更された場合、自動再検索して併用する
  useEffect(() => {
    if (!aiSearchMeta || shouldClearAiSearchForQuery(query, activeSmartListId)) return;
    const nextKey = buildAiSearchFilterKey(query);
    if (activeQueryKeyRef.current === nextKey) return;
    activeQueryKeyRef.current = nextKey;
    void runAiNaturalLanguageSearch(
      aiSearchMeta.query,
      aiSearchThreshold,
      aiSearchUntaggedOnly,
      aiSearchIncludeAlreadyTagged,
      query
    );
  }, [
    aiSearchMeta,
    query,
    activeSmartListId,
    aiSearchThreshold,
    aiSearchUntaggedOnly,
    aiSearchIncludeAlreadyTagged,
    runAiNaturalLanguageSearch,
  ]);

  return {
    aiBatchStatus,
    isAiTextSearchMode,
    setIsAiTextSearchMode,
    aiSearchInput,
    setAiSearchInput,
    aiSearchThreshold,
    setAiSearchThreshold,
    aiSearchUntaggedOnly,
    setAiSearchUntaggedOnly,
    aiSearchIncludeAlreadyTagged,
    setAiSearchIncludeAlreadyTagged,
    isAiTextSearching,
    aiSearchRawMatches,
    setAiSearchRawMatches,
    aiSearchMeta,
    setAiSearchMeta,
    handleAiStatusSync,
    runAiNaturalLanguageSearch,
    clearAiNaturalLanguageSearch,
    handleToggleAutoAiEnabled,
    handleStartManualGpuIndex,
  };
}
