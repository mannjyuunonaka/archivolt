import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { TagItem } from '../../types.ts';
import { buildTagTree } from '../../utils/tagTree.ts';
import { buildClientTagTaxonomy } from '../../utils/tagTaxonomy.ts';
import { formatNumber, useI18n } from '../../i18n/index.ts';
import type {
  AiAnalysisSettingsPanelProps,
  AiModelEntry,
  AiModelsResponse,
  FieldRollbackSnapshot,
  TagOverridesMap,
  TaxonomyFieldPatch,
  TaxonomySuggestionItem,
  WdCorrelationStatus,
  WdTaggerStatusResponse,
} from './aiSettings/types.ts';
import {
  applyOptimisticFieldPatch,
  applyTaxonomySuggestionOverrides,
  collectParentTagIds,
  countExclusiveTags,
  hasAnyAiJobRunning,
  mergeTagsWithOverrides,
  reconcileTagOverrides,
  rollbackOptimisticFieldPatch,
} from './aiSettings/aiSettingsHelpers.ts';
import { AiModelEngineSection } from './aiSettings/AiModelEngineSection.tsx';
import { WdTaggerAndCorrelationSection } from './aiSettings/WdTaggerAndCorrelationSection.tsx';
import { TaxonomyTreeSection } from './aiSettings/TaxonomyTreeSection.tsx';

export type { AiAnalysisSettingsPanelProps } from './aiSettings/types.ts';

export const AiAnalysisSettingsPanel: React.FC<AiAnalysisSettingsPanelProps> = React.memo(({
  tags,
  onUpdateTag,
  onRefreshTags,
  onNotify,
}) => {
  const { t, locale } = useI18n();

  const [modelsData, setModelsData] = useState<AiModelsResponse | null>(null);
  const [wdStatus, setWdStatus] = useState<WdTaggerStatusResponse | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState<boolean>(true);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [localTagOverrides, setLocalTagOverrides] = useState<TagOverridesMap>({});
  const [wdCorrStatus, setWdCorrStatus] = useState<WdCorrelationStatus | null>(null);
  const [isRebuildingCorr, setIsRebuildingCorr] = useState<boolean>(false);
  const [taxSuggestions, setTaxSuggestions] = useState<TaxonomySuggestionItem[] | null>(null);
  const [selectedTaxIds, setSelectedTaxIds] = useState<Set<number>>(() => new Set());
  const [isLoadingTaxSug, setIsLoadingTaxSug] = useState<boolean>(false);
  const [isApplyingTaxSug, setIsApplyingTaxSug] = useState<boolean>(false);
  const [savingMetaTagId, setSavingMetaTagId] = useState<number | null>(null);

  const mountedRef = useRef<boolean>(true);
  const corrAbortRef = useRef<AbortController | null>(null);
  const taxSugAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      corrAbortRef.current?.abort();
      taxSugAbortRef.current?.abort();
    };
  }, []);

  // Reconcile local optimistic overrides whenever parent `tags` catches up
  useEffect(() => {
    setLocalTagOverrides((prev) => reconcileTagOverrides(prev, tags));
  }, [tags]);

  const fetchStatuses = useCallback(async (silent = false) => {
    if (!silent) setIsLoadingStatus(true);
    try {
      const [mRes, wRes, cRes] = await Promise.all([
        fetch('/api/ai/models'),
        fetch('/api/ai/wd-tagger/status'),
        fetch('/api/ai/wd-correlations/status'),
      ]);
      if (!mountedRef.current) return;
      if (mRes.ok) {
        setModelsData((await mRes.json()) as AiModelsResponse);
      }
      if (wRes.ok) {
        setWdStatus((await wRes.json()) as WdTaggerStatusResponse);
      }
      if (cRes.ok) {
        setWdCorrStatus((await cRes.json()) as WdCorrelationStatus);
      }
      setErrorMsg(null);
    } catch (err) {
      console.error('[AiAnalysisSettingsPanel] status fetch error:', err);
      if (!silent && mountedRef.current) {
        setErrorMsg(t('aiPanel.statusFetchError'));
      }
    } finally {
      if (!silent && mountedRef.current) setIsLoadingStatus(false);
    }
  }, [t]);

  useEffect(() => {
    void fetchStatuses(false);
  }, [fetchStatuses]);

  const isAnyJobRunning = hasAnyAiJobRunning(modelsData, wdStatus);

  useEffect(() => {
    if (!isAnyJobRunning) return;
    const timer = window.setInterval(() => {
      void fetchStatuses(true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [isAnyJobRunning, fetchStatuses]);

  const handleRebuildWdCorrelations = useCallback(async () => {
    setIsRebuildingCorr(true);
    setErrorMsg(null);
    corrAbortRef.current?.abort();
    const ac = new AbortController();
    corrAbortRef.current = ac;
    try {
      const res = await fetch('/api/ai/wd-correlations/rebuild', {
        method: 'POST',
        signal: ac.signal,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || t('aiPanel.corrRebuildError'));
      if (!mountedRef.current || ac.signal.aborted) return;
      if (data.status) setWdCorrStatus(data.status as WdCorrelationStatus);
      onNotify?.(
        t('aiPanel.corrRebuildDone', {
          pairs: formatNumber(data.correlationCount ?? 0, locale),
          tags: formatNumber(data.tagCount ?? 0, locale),
        })
      );
    } catch (err) {
      if (ac.signal.aborted || !mountedRef.current) return;
      setErrorMsg(err instanceof Error ? err.message : t('aiPanel.corrRebuildError'));
    } finally {
      if (mountedRef.current && corrAbortRef.current === ac) {
        setIsRebuildingCorr(false);
      }
    }
  }, [onNotify, t, locale]);

  const handlePreviewTaxonomySuggestions = useCallback(async () => {
    setIsLoadingTaxSug(true);
    setErrorMsg(null);
    taxSugAbortRef.current?.abort();
    const ac = new AbortController();
    taxSugAbortRef.current = ac;
    try {
      const res = await fetch('/api/tags/taxonomy/suggestions', { signal: ac.signal });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || t('aiPanel.taxFetchError'));
      if (!mountedRef.current || ac.signal.aborted) return;
      const list = Array.isArray(data.suggestions)
        ? (data.suggestions as TaxonomySuggestionItem[])
        : [];
      setTaxSuggestions(list);
      setSelectedTaxIds(new Set(list.map((s) => s.tagId)));
      if (list.length === 0) {
        onNotify?.(t('aiPanel.taxNoneFound'));
      }
    } catch (err) {
      if (ac.signal.aborted || !mountedRef.current) return;
      setErrorMsg(err instanceof Error ? err.message : t('aiPanel.taxFetchError'));
    } finally {
      if (mountedRef.current && taxSugAbortRef.current === ac) {
        setIsLoadingTaxSug(false);
      }
    }
  }, [onNotify, t]);

  const handleApplyTaxonomySuggestions = useCallback(async () => {
    if (!taxSuggestions || selectedTaxIds.size === 0) return;
    const chosen = taxSuggestions.filter((s) => selectedTaxIds.has(s.tagId));
    setIsApplyingTaxSug(true);
    setErrorMsg(null);
    try {
      const updates = chosen.map((s) => ({
        id: s.tagId,
        ...s.recommended,
      }));
      const res = await fetch('/api/tags/taxonomy/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || t('aiPanel.taxApplyError'));
      if (!mountedRef.current) return;

      setLocalTagOverrides((prev) => applyTaxonomySuggestionOverrides(prev, chosen));
      setTaxSuggestions(null);
      setSelectedTaxIds(new Set());
      void onRefreshTags?.();
      onNotify?.(t('aiPanel.taxApplied', { count: data.updatedCount ?? chosen.length }));
    } catch (err) {
      if (!mountedRef.current) return;
      setErrorMsg(err instanceof Error ? err.message : t('aiPanel.taxApplyError'));
    } finally {
      if (mountedRef.current) setIsApplyingTaxSug(false);
    }
  }, [taxSuggestions, selectedTaxIds, onRefreshTags, onNotify, t]);

  const handleCloseTaxonomySuggestions = useCallback(() => {
    setTaxSuggestions(null);
  }, []);

  const handleToggleTaxSuggestionSelection = useCallback((tagId: number, checked: boolean) => {
    setSelectedTaxIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(tagId);
      else next.delete(tagId);
      return next;
    });
  }, []);

  const handleUpdateTaxonomyField = useCallback(
    async (tag: TagItem, patch: TaxonomyFieldPatch) => {
      let prevFieldSnapshot: FieldRollbackSnapshot<keyof TaxonomyFieldPatch> = {};

      setLocalTagOverrides((prev) => {
        const { next, snapshot } = applyOptimisticFieldPatch(prev, tag.id, patch);
        prevFieldSnapshot = snapshot;
        return next;
      });

      try {
        if (onUpdateTag) {
          await onUpdateTag(tag.id, patch);
        } else {
          const res = await fetch(`/api/tags/${tag.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch),
          });
          if (!res.ok) throw new Error('Failed to update tag taxonomy');
          void onRefreshTags?.();
        }
      } catch (err) {
        console.error('[AiAnalysisSettingsPanel] taxonomy patch error:', err);
        setLocalTagOverrides((prev) =>
          rollbackOptimisticFieldPatch(prev, tag.id, patch, prevFieldSnapshot)
        );
        setErrorMsg(t('aiPanel.taxUpdateError', { name: tag.name }));
      }
    },
    [onUpdateTag, onRefreshTags, t]
  );

  const handleToggleFlag = useCallback(
    async (tag: TagItem, field: 'is_exclusive' | 'is_category') => {
      const nextBool = !Boolean(tag[field]);
      const patch = { [field]: nextBool ? 1 : 0 } as Pick<Partial<TagItem>, typeof field>;
      let prevFieldSnapshot: FieldRollbackSnapshot<typeof field> = {};

      setLocalTagOverrides((prev) => {
        const { next, snapshot } = applyOptimisticFieldPatch(prev, tag.id, patch);
        prevFieldSnapshot = snapshot;
        return next;
      });

      try {
        if (onUpdateTag) {
          await onUpdateTag(tag.id, { [field]: nextBool });
        } else {
          const res = await fetch(`/api/tags/${tag.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ [field]: nextBool }),
          });
          if (!res.ok) {
            throw new Error('Failed to update tag');
          }
        }
        onNotify?.(
          field === 'is_exclusive'
            ? t('aiPanel.exclusiveToggled', { name: tag.name, state: nextBool ? 'ON' : 'OFF' })
            : t('aiPanel.categoryToggled', { name: tag.name, state: nextBool ? 'ON' : 'OFF' })
        );
      } catch (err) {
        console.error('[AiAnalysisSettingsPanel] tag toggle error:', err);
        setLocalTagOverrides((prev) =>
          rollbackOptimisticFieldPatch(prev, tag.id, patch, prevFieldSnapshot)
        );
        setErrorMsg(t('aiPanel.tagUpdateError', { name: tag.name }));
      }
    },
    [onUpdateTag, onNotify, t]
  );

  const handleSaveMeta = useCallback(
    async (tag: TagItem, draftAliases: string, draftDescription: string): Promise<boolean> => {
      const nextAliases = draftAliases.trim();
      const nextDescription = draftDescription.trim();
      setSavingMetaTagId(tag.id);
      setErrorMsg(null);
      try {
        if (onUpdateTag) {
          await onUpdateTag(tag.id, {
            aliases: nextAliases,
            description: nextDescription,
          });
        } else {
          const res = await fetch(`/api/tags/${tag.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              aliases: nextAliases,
              description: nextDescription,
            }),
          });
          if (!res.ok) throw new Error('Failed to save tag metadata');
        }
        setLocalTagOverrides((prev) => ({
          ...prev,
          [tag.id]: {
            ...prev[tag.id],
            aliases: nextAliases,
            description: nextDescription,
          },
        }));
        onNotify?.(t('aiPanel.metaSaved', { name: tag.name }));
        return true;
      } catch (err) {
        console.error('[AiAnalysisSettingsPanel] save meta error:', err);
        setErrorMsg(t('aiPanel.metaSaveError', { name: tag.name }));
        return false;
      } finally {
        setSavingMetaTagId(null);
      }
    },
    [onUpdateTag, onNotify, t]
  );

  const handleSwitchModel = useCallback(
    async (model: AiModelEntry) => {
      setActionBusy(`switch-${model.id}`);
      setErrorMsg(null);
      try {
        const res = await fetch('/api/ai/models/active', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ modelId: model.id }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || t('aiPanel.switchModelError'));
        }
        setModelsData(data as AiModelsResponse);
        onNotify?.(t('aiPanel.switchedModel', { name: model.displayName }));
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : t('aiPanel.switchModelError'));
      } finally {
        setActionBusy(null);
      }
    },
    [onNotify, t]
  );

  const handleToggleSiglipBackfill = useCallback(
    async (shouldStart: boolean) => {
      setActionBusy('siglip-job');
      setErrorMsg(null);
      try {
        const endpoint = shouldStart
          ? '/api/ai/models/backfill/start'
          : '/api/ai/models/backfill/stop';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(shouldStart ? { batchSize: 40 } : {}),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || t('aiPanel.siglipJobError'));
        }
        setModelsData(data as AiModelsResponse);
        onNotify?.(shouldStart ? t('aiPanel.siglipStarted') : t('aiPanel.siglipStopRequested'));
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : t('aiPanel.siglipJobError'));
      } finally {
        setActionBusy(null);
      }
    },
    [onNotify, t]
  );

  const handleToggleWdJob = useCallback(
    async (shouldStart: boolean) => {
      setActionBusy('wd-job');
      setErrorMsg(null);
      try {
        const endpoint = shouldStart
          ? '/api/ai/wd-tagger/job/start'
          : '/api/ai/wd-tagger/job/stop';
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(shouldStart ? { batchSize: 24 } : {}),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data?.error || t('aiPanel.wdJobError'));
        }
        setWdStatus(data as WdTaggerStatusResponse);
        onNotify?.(shouldStart ? t('aiPanel.wdStarted') : t('aiPanel.wdStopRequested'));
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : t('aiPanel.wdJobError'));
      } finally {
        setActionBusy(null);
      }
    },
    [onNotify, t]
  );

  const mergedTags = useMemo<TagItem[]>(
    () => mergeTagsWithOverrides(tags, localTagOverrides),
    [tags, localTagOverrides]
  );
  const fullTree = useMemo(() => buildTagTree(mergedTags, { locale }), [mergedTags, locale]);
  const clientTaxonomy = useMemo(() => buildClientTagTaxonomy(mergedTags), [mergedTags]);
  const parentTagIds = useMemo(() => collectParentTagIds(mergedTags), [mergedTags]);
  const exclusiveCount = useMemo(() => countExclusiveTags(mergedTags), [mergedTags]);

  const handleRefresh = useCallback(() => {
    void fetchStatuses(false);
  }, [fetchStatuses]);

  return (
    <div className="space-y-5">
      {errorMsg && (
        <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-300" />
          <span>{errorMsg}</span>
        </div>
      )}

      <AiModelEngineSection
        modelsData={modelsData}
        isLoadingStatus={isLoadingStatus}
        actionBusy={actionBusy}
        onRefresh={handleRefresh}
        onSwitchModel={(model) => void handleSwitchModel(model)}
        onToggleSiglipBackfill={(shouldStart) => void handleToggleSiglipBackfill(shouldStart)}
      />

      <WdTaggerAndCorrelationSection
        wdStatus={wdStatus}
        wdCorrStatus={wdCorrStatus}
        actionBusy={actionBusy}
        isRebuildingCorr={isRebuildingCorr}
        onToggleWdJob={(shouldStart) => void handleToggleWdJob(shouldStart)}
        onRebuildWdCorrelations={() => void handleRebuildWdCorrelations()}
      />

      <TaxonomyTreeSection
        fullTree={fullTree}
        parentTagIds={parentTagIds}
        exclusiveCount={exclusiveCount}
        clientTaxonomy={clientTaxonomy}
        taxSuggestions={taxSuggestions}
        selectedTaxIds={selectedTaxIds}
        isLoadingTaxSug={isLoadingTaxSug}
        isApplyingTaxSug={isApplyingTaxSug}
        savingMetaTagId={savingMetaTagId}
        onPreviewTaxonomySuggestions={() => void handlePreviewTaxonomySuggestions()}
        onApplyTaxonomySuggestions={() => void handleApplyTaxonomySuggestions()}
        onCloseTaxonomySuggestions={handleCloseTaxonomySuggestions}
        onToggleTaxSuggestionSelection={handleToggleTaxSuggestionSelection}
        onUpdateTaxonomyField={(tag, patch) => void handleUpdateTaxonomyField(tag, patch)}
        onToggleFlag={(tag, field) => void handleToggleFlag(tag, field)}
        onSaveMeta={handleSaveMeta}
      />
    </div>
  );
});
