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
  const [aiSearchThreshold, setAiSearchThreshold] = useState<number>(0.21);
  const [aiSearchUntaggedOnly, setAiSearchUntaggedOnly] = useState<boolean>(false);
  const [aiSearchIncludeAlreadyTagged, setAiSearchIncludeAlreadyTagged] = useState<boolean>(true);
  const [isAiTextSearching, setIsAiTextSearching] = useState<boolean>(false);
  const [aiSearchRawMatches, setAiSearchRawMatches] = useState<AiSimilarMatchItem[] | null>(null);
  const [aiSearchMeta, setAiSearchMeta] = useState<AiSearchMetaState | null>(null);
  const queryRef = useRef(query);
  queryRef.current = query;
  const activeQueryKeyRef = useRef<string | null>(null);

  const handleAiStatusSync = useCallback((status: AiStatusResponse) => {
    setAiBatchStatus({
      isRunning: Boolean(status.isBatchRunning),
      progressPercent: Number(status.progressPercent ?? 0),
      unembeddedCount: Number(status.unembeddedCount ?? 0),
      autoEnabled: status.autoConfig?.enabled ?? true,
      jobMode: status.jobMode ?? null,
    });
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
      const q = rawText.trim();
      if (!q) {
        setAiSearchRawMatches(null);
        setAiSearchMeta(null);
        activeQueryKeyRef.current = null;
        return;
      }
      const th = targetThreshold ?? aiSearchThreshold;
      const untagged = targetUntaggedOnly ?? aiSearchUntaggedOnly;
      const includeAlready = targetIncludeAlreadyTagged ?? aiSearchIncludeAlreadyTagged;
      const smartQ = overrideQuery ?? queryRef.current;
      setIsAiTextSearching(true);
      setActivePage('gallery');
      try {
        const params = new URLSearchParams({
          q,
          limit: '120',
          threshold: String(th),
          includeAlreadyTagged: includeAlready ? '1' : '0',
          ...(untagged ? { untaggedOnly: '1' } : {}),
          ...(smartQ.includeTagIds.length > 0
            ? { includeTagIds: smartQ.includeTagIds.join(',') }
            : {}),
          ...(smartQ.excludeTagIds.length > 0
            ? { excludeTagIds: smartQ.excludeTagIds.join(',') }
            : {}),
          ...(smartQ.includeTagIds.length > 0 ? { includeMode: smartQ.includeMode } : {}),
          ...(smartQ.favoriteOnly ? { favoriteOnly: '1' } : {}),
          ...(smartQ.folderId ? { folderId: String(smartQ.folderId) } : {}),
          ...(smartQ.recursive === false ? { recursive: '0' } : {}),
        });
        const res = await fetchWithRetry(`/api/ai/search-text?${params.toString()}`, undefined, {
          retries: 2,
          baseDelayMs: 400,
        });
        const data = (await res.json()) as AiTextSearchResponse;
        if (!res.ok) {
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        activeQueryKeyRef.current = `${smartQ.includeMode}:${smartQ.includeTagIds.join(',')}:${smartQ.excludeTagIds.join(',')}:${smartQ.favoriteOnly ? 1 : 0}:${smartQ.folderId ?? ''}:${smartQ.recursive ? 1 : 0}`;
        setAiSearchRawMatches(data.matches || []);
        setAiSearchMeta({
          query: data.query || q,
          translatedPrompt: data.translatedPrompt || q,
          wasTranslated: Boolean(data.wasTranslated),
          elapsedMs: data.totalElapsedMs ?? data.searchElapsedMs ?? 0,
          indexedCount: data.indexedCount ?? 0,
          matchedTags: data.matchedTags || [],
          negativeTags: data.negativeTags || [],
          exclusiveSiblingExcludedCount: data.exclusiveSiblingExcludedCount ?? 0,
          usedNegativeLearning: Boolean(data.usedNegativeLearning),
          includeAlreadyTagged: data.includeAlreadyTagged ?? includeAlready,
          alreadyTaggedExcludedCount: data.alreadyTaggedExcludedCount ?? 0,
          autoEmbeddedCount: data.autoEmbeddedCount ?? 0,
          usedTagPrototypes: Boolean(data.usedTagPrototypes),
        });
      } catch (err) {
        onToast(t('hook.aiSearchErrorWithMsg', { msg: getClientErrorMessage(err) }));
      } finally {
        setIsAiTextSearching(false);
      }
    },
    [aiSearchThreshold, aiSearchUntaggedOnly, aiSearchIncludeAlreadyTagged, setActivePage, onToast]
  );

  const clearAiNaturalLanguageSearch = useCallback(() => {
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
    if (query.isDeleted || activeSmartListId !== null || query.mediaType === 'pdf') {
      setAiSearchRawMatches(null);
      setAiSearchMeta(null);
      activeQueryKeyRef.current = null;
    }
  }, [query.isDeleted, query.mediaType, activeSmartListId]);

  // AI検索稼働中にサイドバーのスマート検索条件（AND/OR/NOT/お気に入り/フォルダ等）が変更された場合、自動再検索して併用する
  useEffect(() => {
    if (!aiSearchMeta || query.isDeleted || activeSmartListId !== null) return;
    const nextKey = `${query.includeMode}:${query.includeTagIds.join(',')}:${query.excludeTagIds.join(',')}:${query.favoriteOnly ? 1 : 0}:${query.folderId ?? ''}:${query.recursive ? 1 : 0}`;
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
