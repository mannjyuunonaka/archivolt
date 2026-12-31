import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Sparkles,
  Play,
  Square,
  RefreshCw,
  CheckCircle2,
  ChevronRight,
  ChevronDown,
  FolderOpen,
  Search,
  AlertTriangle,
  Globe,
  Cpu,
  Layers,
  Tag as TagIcon,
  Wand2,
} from 'lucide-react';
import type {
  MediaDomain,
  TagFacetRole,
  TagItem,
  TagTreeNode,
  TagUpdatePayload,
} from '../../types.ts';
import { buildTagTree } from '../../utils/tagTree.ts';
import {
  getFacetRoleLabel,
  getFacetRoleOptions,
  getMediaDomainLabel,
  getMediaDomainOptions,
  getMediaScopePresets,
  buildClientTagTaxonomy,
  formatMediaScopeLabel,
} from '../../utils/tagTaxonomy.ts';
import { getColorVisibilityClass } from '../../constants/tagColors.ts';
import { formatNumber, useI18n } from '../../i18n/index.ts';

interface AiModelEntry {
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

interface AiModelsResponse {
  ok: boolean;
  activeModelId: string;
  models: AiModelEntry[];
}

interface WdTaggerStatusResponse {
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

interface WdCorrelationStatus {
  correlationCount: number;
  tagCount: number;
  lastUpdatedAt: string | null;
  isRebuilding: boolean;
}

interface TaxonomySuggestionItem {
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

export interface AiAnalysisSettingsPanelProps {
  tags: TagItem[];
  onUpdateTag?: (id: number, payload: TagUpdatePayload) => Promise<void>;
  onRefreshTags?: () => Promise<void> | void;
  onNotify?: (message: string) => void;
}

const SIGLIP2_MODEL_ID = 'google/siglip2-base-patch16-384';

function filterTagTree(
  nodes: TagTreeNode[],
  searchLower: string,
  parentOnly: boolean
): TagTreeNode[] {
  const result: TagTreeNode[] = [];
  for (const node of nodes) {
    const filteredChildren = filterTagTree(node.children, searchLower, parentOnly);
    const hasOriginalChildren = node.children.length > 0;
    const isParentOrFlagged =
      hasOriginalChildren || Boolean(node.is_exclusive) || Boolean(node.is_category);
    const matchesSearch = !searchLower || node.name.toLowerCase().includes(searchLower);

    if (parentOnly && !isParentOrFlagged && filteredChildren.length === 0) {
      continue;
    }

    if (matchesSearch || filteredChildren.length > 0) {
      result.push({
        ...node,
        children: matchesSearch && searchLower
          ? parentOnly
            ? filteredChildren
            : node.children
          : filteredChildren,
      });
    }
  }
  return result;
}

export const AiAnalysisSettingsPanel: React.FC<AiAnalysisSettingsPanelProps> = React.memo(({
  tags,
  onUpdateTag,
  onRefreshTags,
  onNotify,
}) => {
  const { t, locale } = useI18n();
  const facetRoleOptions = useMemo(() => getFacetRoleOptions(locale), [locale]);
  const mediaDomainOptions = useMemo(() => getMediaDomainOptions(locale), [locale]);
  const mediaScopePresets = useMemo(() => getMediaScopePresets(locale), [locale]);

  const [modelsData, setModelsData] = useState<AiModelsResponse | null>(null);
  const [wdStatus, setWdStatus] = useState<WdTaggerStatusResponse | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState<boolean>(true);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [tagSearch, setTagSearch] = useState<string>('');
  const [parentOnly, setParentOnly] = useState<boolean>(true);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set());
  const [localTagOverrides, setLocalTagOverrides] = useState<Record<number, Partial<TagItem>>>({});
  const [wdCorrStatus, setWdCorrStatus] = useState<WdCorrelationStatus | null>(null);
  const [isRebuildingCorr, setIsRebuildingCorr] = useState<boolean>(false);
  const [taxSuggestions, setTaxSuggestions] = useState<TaxonomySuggestionItem[] | null>(null);
  const [selectedTaxIds, setSelectedTaxIds] = useState<Set<number>>(() => new Set());
  const [isLoadingTaxSug, setIsLoadingTaxSug] = useState<boolean>(false);
  const [isApplyingTaxSug, setIsApplyingTaxSug] = useState<boolean>(false);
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
    setLocalTagOverrides((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      const tagById = new Map(tags.map((item) => [item.id, item]));
      let changed = false;
      const next: Record<number, Partial<TagItem>> = {};
      for (const idStr of keys) {
        const id = Number(idStr);
        const ov = prev[id];
        const tag = tagById.get(id);
        if (!ov || !tag) {
          changed = true;
          continue;
        }
        const remaining: Partial<TagItem> = {};
        for (const field of Object.keys(ov) as Array<keyof TagItem>) {
          if (tag[field] !== ov[field]) {
            (remaining as Record<string, unknown>)[field] = ov[field];
          } else {
            changed = true;
          }
        }
        if (Object.keys(remaining).length > 0) {
          next[id] = remaining;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [tags]);
  const [editingMetaTagId, setEditingMetaTagId] = useState<number | null>(null);
  const [metaDraftAliases, setMetaDraftAliases] = useState<string>('');
  const [metaDraftDescription, setMetaDraftDescription] = useState<string>('');
  const [savingMetaTagId, setSavingMetaTagId] = useState<number | null>(null);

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

      setLocalTagOverrides((prev) => {
        const next = { ...prev };
        for (const s of chosen) {
          next[s.tagId] = {
            ...next[s.tagId],
            ...(s.recommended.facet_role !== undefined
              ? { facet_role: s.recommended.facet_role }
              : {}),
            ...(s.recommended.media_scope !== undefined
              ? { media_scope: s.recommended.media_scope }
              : {}),
            ...(s.recommended.media_domain !== undefined
              ? { media_domain: s.recommended.media_domain }
              : {}),
            ...(s.recommended.is_exclusive !== undefined
              ? { is_exclusive: s.recommended.is_exclusive ? 1 : 0 }
              : {}),
            ...(s.recommended.is_category !== undefined
              ? { is_category: s.recommended.is_category ? 1 : 0 }
              : {}),
          };
        }
        return next;
      });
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

  const handleUpdateTaxonomyField = useCallback(
    async (
      tag: TagItem,
      patch: { facet_role?: TagFacetRole | ''; media_scope?: string; media_domain?: MediaDomain | '' }
    ) => {
      const patchKeys = Object.keys(patch) as Array<keyof typeof patch>;
      const prevFieldSnapshot: Partial<
        Record<keyof typeof patch, { had: boolean; value: unknown }>
      > = {};

      setLocalTagOverrides((prev) => {
        const existing = prev[tag.id];
        for (const k of patchKeys) {
          prevFieldSnapshot[k] = {
            had: Boolean(existing && Object.prototype.hasOwnProperty.call(existing, k)),
            value: existing?.[k],
          };
        }
        return {
          ...prev,
          [tag.id]: { ...existing, ...patch },
        };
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
        setLocalTagOverrides((prev) => {
          const current: Partial<TagItem> = { ...(prev[tag.id] || {}) };
          for (const k of patchKeys) {
            if (current[k] === patch[k]) {
              const snap = prevFieldSnapshot[k];
              if (snap?.had) {
                (current as Record<string, unknown>)[k] = snap.value;
              } else {
                delete (current as Record<string, unknown>)[k];
              }
            }
          }
          if (Object.keys(current).length === 0) {
            const next = { ...prev };
            delete next[tag.id];
            return next;
          }
          return {
            ...prev,
            [tag.id]: current,
          };
        });
        setErrorMsg(t('aiPanel.taxUpdateError', { name: tag.name }));
      }
    },
    [onUpdateTag, onRefreshTags, t]
  );

  useEffect(() => {
    void fetchStatuses(false);
  }, [fetchStatuses]);

  const isAnyJobRunning = Boolean(
    wdStatus?.isBatchRunning || modelsData?.models.some((m) => m.isBackfilling)
  );

  useEffect(() => {
    if (!isAnyJobRunning) return;
    const timer = window.setInterval(() => {
      void fetchStatuses(true);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [isAnyJobRunning, fetchStatuses]);

  const mergedTags = useMemo<TagItem[]>(() => {
    if (Object.keys(localTagOverrides).length === 0) return tags;
    return tags.map((t) => {
      const ov = localTagOverrides[t.id];
      return ov ? { ...t, ...ov } : t;
    });
  }, [tags, localTagOverrides]);

  const fullTree = useMemo(() => buildTagTree(mergedTags, { locale }), [mergedTags, locale]);
  const clientTaxonomy = useMemo(() => buildClientTagTaxonomy(mergedTags), [mergedTags]);

  const parentTagIds = useMemo(() => {
    const ids = new Set<number>();
    for (const t of mergedTags) {
      if (t.parent_id !== null && t.parent_id !== undefined) {
        ids.add(t.parent_id);
      }
    }
    return ids;
  }, [mergedTags]);

  const exclusiveCount = useMemo(
    () => mergedTags.filter((t) => Boolean(t.is_exclusive)).length,
    [mergedTags]
  );

  const visibleTree = useMemo(() => {
    const searchLower = tagSearch.trim().toLowerCase();
    return filterTagTree(fullTree, searchLower, parentOnly);
  }, [fullTree, tagSearch, parentOnly]);

  const toggleExpand = useCallback((id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleExpandAll = useCallback(() => {
    setExpandedIds(new Set(parentTagIds));
  }, [parentTagIds]);

  const handleCollapseAll = useCallback(() => {
    setExpandedIds(new Set());
  }, []);

  const handleToggleFlag = useCallback(
    async (tag: TagItem, field: 'is_exclusive' | 'is_category') => {
      const nextBool = !Boolean(tag[field]);
      const nextInt = nextBool ? 1 : 0;

      setLocalTagOverrides((prev) => ({
        ...prev,
        [tag.id]: { ...prev[tag.id], [field]: nextInt },
      }));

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
        setLocalTagOverrides((prev) => ({
          ...prev,
          [tag.id]: { ...prev[tag.id], [field]: nextBool ? 0 : 1 },
        }));
        setErrorMsg(t('aiPanel.tagUpdateError', { name: tag.name }));
      }
    },
    [onUpdateTag, onNotify, t]
  );

  const handleOpenMetaEditor = useCallback(
    (tag: TagItem) => {
      if (editingMetaTagId === tag.id) {
        setEditingMetaTagId(null);
        return;
      }
      setEditingMetaTagId(tag.id);
      setMetaDraftAliases(tag.aliases ?? '');
      setMetaDraftDescription(tag.description ?? '');
    },
    [editingMetaTagId]
  );

  const handleSaveMeta = useCallback(
    async (tag: TagItem) => {
      const nextAliases = metaDraftAliases.trim();
      const nextDescription = metaDraftDescription.trim();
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
        setEditingMetaTagId(null);
        onNotify?.(t('aiPanel.metaSaved', { name: tag.name }));
      } catch (err) {
        console.error('[AiAnalysisSettingsPanel] save meta error:', err);
        setErrorMsg(t('aiPanel.metaSaveError', { name: tag.name }));
      } finally {
        setSavingMetaTagId(null);
      }
    },
    [metaDraftAliases, metaDraftDescription, onUpdateTag, onNotify, t]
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

  const renderTagRow = (node: TagTreeNode): React.ReactNode => {
    const hasChildren = node.children.length > 0 || parentTagIds.has(node.id);
    const isCategoryFolder = Boolean(node.is_category);
    const isExclusive = Boolean(node.is_exclusive);
    const isExpanded = Boolean(tagSearch.trim()) || expandedIds.has(node.id);
    const taxMeta = clientTaxonomy.byId.get(node.id);
    const showDomainSelect =
      taxMeta?.effectiveFacetRole === 'medium' || Boolean(node.media_domain);

    return (
      <div key={node.id}>
        <div
          className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs transition-colors hover:bg-bg-raised/70 ${
            isExclusive ? 'bg-amber-500/8' : ''
          }`}
          style={{ paddingLeft: `${node.depth * 14 + 8}px` }}
        >
          {/* Left: Sidebar-style tag visual */}
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleExpand(node.id)}
                aria-label={
                  isExpanded
                    ? t('aiPanel.collapseTagAria', { name: node.name })
                    : t('aiPanel.expandTagAria', { name: node.name })
                }
                className="p-0.5 rounded hover:bg-white/10 shrink-0 cursor-pointer"
              >
                {isExpanded ? (
                  <ChevronDown
                    className="w-3.5 h-3.5"
                    style={{ color: node.color || '#3b82f6' }}
                  />
                ) : (
                  <ChevronRight
                    className="w-3.5 h-3.5"
                    style={{ color: node.color || '#3b82f6' }}
                  />
                )}
              </button>
            ) : (
              <span className="w-4.5 shrink-0" />
            )}

            {isCategoryFolder ? (
              <span className="w-5 h-5 rounded-md shrink-0 flex items-center justify-center bg-amber-500/15 border border-amber-500/35">
                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
              </span>
            ) : node.thumbnail_url ? (
              <span
                className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center p-[1.5px] shadow-xs"
                style={{ backgroundColor: node.color }}
              >
                <img
                  src={node.thumbnail_url}
                  alt={node.name}
                  className="w-full h-full rounded-full object-cover bg-zinc-900"
                  loading="lazy"
                />
              </span>
            ) : (
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 shadow-xs ${getColorVisibilityClass(
                  node.color
                )}`}
                style={{ backgroundColor: node.color }}
              />
            )}

            <span
              className={`truncate ${
                isCategoryFolder
                  ? 'font-bold text-zinc-100'
                  : hasChildren
                  ? 'font-semibold text-zinc-100'
                  : 'font-medium text-zinc-200'
              }`}
              title={node.name}
            >
              {node.name}
            </span>

            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-bg-sunken text-text-muted border border-border-subtle font-mono tabular-nums-ui shrink-0">
              {node.recursive_count ?? node.direct_count ?? 0}
            </span>
          </div>

          {/* Right: Facet / Scope / Domain / Exclusive / Category / AI Meta toggles */}
          <div className="flex flex-wrap items-center justify-end gap-1 shrink-0">
            <select
              aria-label={t('aiPanel.facetSelectAria', { name: node.name })}
              value={node.facet_role ?? ''}
              onChange={(e) =>
                void handleUpdateTaxonomyField(node, {
                  facet_role: e.target.value as TagFacetRole | '',
                })
              }
              title={
                taxMeta?.facetInherited && taxMeta.effectiveFacetRole
                  ? t('aiPanel.facetInheritedTitle', {
                      role: getFacetRoleLabel(taxMeta.effectiveFacetRole, locale),
                    })
                  : t('aiPanel.facetSelectTitle')
              }
              className={`px-1.5 py-0.5 rounded-md text-[10px] border bg-bg-sunken focus:outline-none focus-visible:ring-1 focus-visible:ring-violet-500 cursor-pointer ${
                node.facet_role
                  ? 'border-violet-400/45 text-violet-200'
                  : taxMeta?.facetInherited
                    ? 'border-border-subtle text-text-muted'
                    : 'border-border-subtle text-text-muted'
              }`}
            >
              {facetRoleOptions.map((opt) => (
                <option key={opt.value || 'inherit'} value={opt.value}>
                  {opt.value === '' && taxMeta?.facetInherited
                    ? t('aiPanel.inheritPrefix', {
                        label:
                          facetRoleOptions.find((o) => o.value === taxMeta.effectiveFacetRole)
                            ?.label ?? '',
                      })
                    : opt.label}
                </option>
              ))}
            </select>
            <select
              aria-label={t('aiPanel.scopeSelectAria', { name: node.name })}
              value={node.media_scope ?? ''}
              onChange={(e) =>
                void handleUpdateTaxonomyField(node, { media_scope: e.target.value })
              }
              title={t('aiPanel.scopeSelectTitle')}
              className={`px-1.5 py-0.5 rounded-md text-[10px] border bg-bg-sunken focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-500 cursor-pointer ${
                node.media_scope && node.media_scope !== 'all'
                  ? 'border-sky-400/45 text-sky-200'
                  : 'border-border-subtle text-text-muted'
              }`}
            >
              {mediaScopePresets.map((opt) => (
                <option key={opt.value || 'inherit'} value={opt.value}>
                  {opt.value === '' && taxMeta?.scopeInherited
                    ? t('aiPanel.inheritPrefix', {
                        label: formatMediaScopeLabel(taxMeta.effectiveMediaScope, locale),
                      })
                    : opt.label}
                </option>
              ))}
            </select>
            {showDomainSelect && (
              <select
                aria-label={t('aiPanel.domainSelectAria', { name: node.name })}
                value={node.media_domain ?? ''}
                onChange={(e) =>
                  void handleUpdateTaxonomyField(node, {
                    media_domain: e.target.value as MediaDomain | '',
                  })
                }
                title={t('aiPanel.domainSelectTitle')}
                className={`px-1.5 py-0.5 rounded-md text-[10px] border bg-bg-sunken focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500 cursor-pointer ${
                  node.media_domain
                    ? 'border-emerald-400/45 text-emerald-200'
                    : 'border-border-subtle text-text-muted'
                }`}
              >
                {mediaDomainOptions.map((opt) => (
                  <option key={opt.value || 'none'} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => handleOpenMetaEditor(node)}
              title={t('aiPanel.metaBtnTitle')}
              className={`px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors cursor-pointer ${
                editingMetaTagId === node.id
                  ? 'bg-violet-500/25 text-violet-200 border-violet-400/50'
                  : (node.aliases && node.aliases.trim()) ||
                      (node.description && node.description.trim())
                    ? 'bg-violet-500/15 text-violet-200 border-violet-400/35'
                    : 'bg-bg-sunken text-text-muted border-border-subtle hover:text-text-secondary hover:border-border-default'
              }`}
            >
              {(node.aliases && node.aliases.trim()) ||
              (node.description && node.description.trim())
                ? t('aiPanel.metaBtnFilled')
                : t('aiPanel.metaBtnEmpty')}
            </button>
            {hasChildren && (
              <button
                type="button"
                aria-pressed={isExclusive}
                onClick={() => void handleToggleFlag(node, 'is_exclusive')}
                title={t('aiPanel.exclusiveBtnTitle')}
                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer ${
                  isExclusive
                    ? 'bg-amber-500/20 text-amber-200 border-amber-400/50 shadow-xs'
                    : 'bg-bg-sunken text-text-muted border-border-default hover:text-text-primary hover:border-border-strong'
                }`}
              >
                {isExclusive ? t('aiPanel.exclusiveOn') : t('aiPanel.exclusiveOff')}
              </button>
            )}
            <button
              type="button"
              aria-pressed={isCategoryFolder}
              onClick={() => void handleToggleFlag(node, 'is_category')}
              title={t('aiPanel.categoryBtnTitle')}
              className={`px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors cursor-pointer ${
                isCategoryFolder
                  ? 'bg-sky-500/20 text-sky-200 border-sky-400/50'
                  : 'bg-bg-sunken text-text-muted border-border-subtle hover:text-text-secondary hover:border-border-default'
              }`}
            >
              {isCategoryFolder ? t('aiPanel.categoryOn') : t('aiPanel.categoryOff')}
            </button>
          </div>
        </div>

        {editingMetaTagId === node.id && (
          <div
            className="mt-1 mb-1.5 mr-1 p-2.5 rounded-lg bg-bg-surface border border-violet-500/35 space-y-2"
            style={{ marginLeft: `${node.depth * 14 + 24}px` }}
          >
            <div className="space-y-1">
              <label className="block text-[10px] font-semibold text-text-secondary">
                {t('aiPanel.metaAliasesLabel')}
              </label>
              <input
                type="text"
                value={metaDraftAliases}
                onChange={(e) => setMetaDraftAliases(e.target.value)}
                placeholder={t('aiPanel.metaAliasesPlaceholder')}
                className="w-full px-2.5 py-1.5 rounded-md bg-bg-canvas border border-border-input text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/70"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] font-semibold text-text-secondary">
                {t('aiPanel.metaDescLabel')}
              </label>
              <input
                type="text"
                value={metaDraftDescription}
                onChange={(e) => setMetaDraftDescription(e.target.value)}
                placeholder={t('aiPanel.metaDescPlaceholder')}
                className="w-full px-2.5 py-1.5 rounded-md bg-bg-canvas border border-border-input text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/70"
              />
            </div>
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setEditingMetaTagId(null)}
                className="px-2 py-1 rounded-md text-[11px] text-text-secondary hover:text-text-primary bg-bg-sunken hover:bg-bg-raised border border-border-default cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={savingMetaTagId === node.id}
                onClick={() => void handleSaveMeta(node)}
                className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-violet-600 hover:bg-violet-500 text-white cursor-pointer disabled:opacity-50"
              >
                {savingMetaTagId === node.id ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>
        )}

        {hasChildren && isExpanded && node.children.length > 0 && (
          <div>{node.children.map((child) => renderTagRow(child))}</div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {errorMsg && (
        <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-300" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Section 1: Embedding Models & Multilingual SigLIP 2 */}
      <section className="space-y-2.5 p-3.5 rounded-xl bg-bg-sunken border border-border-default">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-accent-text" />
            <h3 className="text-xs font-bold text-text-primary">
              {t('aiPanel.modelsHeading')}
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void fetchStatuses(false)}
            disabled={isLoadingStatus}
            className="px-2 py-1 rounded-md text-[11px] text-text-secondary hover:text-text-primary bg-bg-surface hover:bg-bg-raised border border-border-default flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${isLoadingStatus ? 'animate-spin' : ''}`} />
            <span>{t('common.refresh')}</span>
          </button>
        </div>

        <p className="text-[11px] text-text-muted leading-relaxed">
          <strong className="text-text-secondary">{t('aiPanel.modelsDescStrong')}</strong>
          {t('aiPanel.modelsDescRest')}
        </p>

        <div className="space-y-2.5">
          {modelsData?.models.map((model) => {
            const isSiglip = model.id === SIGLIP2_MODEL_ID;
            return (
              <div
                key={model.id}
                className={`p-3 rounded-lg border space-y-2 ${
                  model.isActive
                    ? 'bg-accent-subtle border-accent-border'
                    : 'bg-bg-surface border-border-default'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="text-xs font-bold text-text-primary">{model.displayName}</span>
                    {model.multilingual && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-200 border border-emerald-400/40">
                        {t('aiPanel.multilingualBadge')}
                      </span>
                    )}
                    {model.isActive && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-accent-solid text-white flex items-center gap-0.5">
                        <CheckCircle2 className="w-3 h-3" />
                        {t('aiPanel.activeBadge')}
                      </span>
                    )}
                    {!model.modelReady && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/20 text-rose-200 border border-rose-400/40">
                        {t('aiPanel.missingBadge')}
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] font-mono text-text-muted tabular-nums-ui flex items-center gap-1.5">
                    <Cpu className="w-3 h-3" />
                    <span>{model.inputSize}px / {model.dim}d</span>
                    {model.provider && <span>· {model.provider}</span>}
                  </div>
                </div>

                {/* Progress bar */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums-ui">
                    <span className="text-text-secondary">
                      {t('aiPanel.precomputeProgress', {
                        done: formatNumber(model.embeddedCount, locale),
                        total: formatNumber(model.totalImages, locale),
                        percent: model.progressPercent,
                      })}
                    </span>
                    {model.isBackfilling && model.speedImgPerSec !== null && (
                      <span className="text-accent-text">
                        {t('aiPanel.speedImgPerSec', { speed: model.speedImgPerSec.toFixed(1) })}
                      </span>
                    )}
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-bg-sunken overflow-hidden border border-border-subtle">
                    <div
                      className={`h-full transition-[width] duration-300 ${
                        model.multilingual
                          ? 'bg-gradient-to-r from-emerald-500 to-cyan-400'
                          : 'bg-accent-solid'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, model.progressPercent))}%` }}
                    />
                  </div>
                </div>

                {model.lastError && (
                  <div className="text-[11px] text-rose-300">{model.lastError}</div>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  {isSiglip && model.modelReady && model.unembeddedCount > 0 && (
                    <button
                      type="button"
                      disabled={actionBusy === 'siglip-job'}
                      onClick={() => void handleToggleSiglipBackfill(!model.isBackfilling)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                        model.isBackfilling
                          ? 'bg-rose-600 hover:bg-rose-500 text-white'
                          : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                      }`}
                    >
                      {model.isBackfilling ? (
                        <>
                          <Square className="w-3 h-3 fill-current" />
                          <span>{model.isStopping ? t('aiPanel.stopping') : t('aiPanel.stopPrecompute')}</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3 fill-current" />
                          <span>
                            {t('aiPanel.startPrecomputeCount', {
                              count: formatNumber(model.unembeddedCount, locale),
                            })}
                          </span>
                        </>
                      )}
                    </button>
                  )}

                  {!model.isActive && model.modelReady && (
                    <button
                      type="button"
                      disabled={actionBusy === `switch-${model.id}`}
                      onClick={() => void handleSwitchModel(model)}
                      className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-bg-raised hover:bg-bg-raised-hover text-text-primary border border-border-default transition-colors cursor-pointer disabled:opacity-50"
                    >
                      {t('aiPanel.switchToModel')}
                    </button>
                  )}

                  {!model.isActive && model.embeddedCount === 0 && (
                    <span className="text-[10px] text-amber-300">
                      {t('aiPanel.precomputeRecommendNote')}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 2: WD-EVA02-Large-Tagger-v3 Precomputation */}
      <section className="space-y-2.5 p-3.5 rounded-xl bg-bg-sunken border border-border-default">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-violet-300" />
            <h3 className="text-xs font-bold text-text-primary">
              {t('aiPanel.wdHeading')}
            </h3>
          </div>
          {wdStatus?.provider && (
            <span className="text-[10px] font-mono text-text-muted">{wdStatus.provider}</span>
          )}
        </div>

        <p className="text-[11px] text-text-muted leading-relaxed">
          {t('aiPanel.wdDesc')}
        </p>

        {wdStatus ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums-ui">
              <span className="text-text-secondary">
                {t('aiPanel.wdProgress', {
                  done: formatNumber(wdStatus.taggedCount, locale),
                  total: formatNumber(wdStatus.totalImages, locale),
                  percent: wdStatus.progressPercent,
                })}
              </span>
              {wdStatus.isBatchRunning && wdStatus.speedImgPerSec !== null && (
                <span className="text-violet-300">
                  {t('aiPanel.speedImgPerSec', { speed: wdStatus.speedImgPerSec.toFixed(1) })}
                </span>
              )}
            </div>
            <div className="w-full h-1.5 rounded-full bg-bg-surface overflow-hidden border border-border-subtle">
              <div
                className="h-full bg-gradient-to-r from-violet-500 to-fuchsia-400 transition-[width] duration-300"
                style={{ width: `${Math.min(100, Math.max(0, wdStatus.progressPercent))}%` }}
              />
            </div>

            {wdStatus.lastError && (
              <div className="text-[11px] text-rose-300">{wdStatus.lastError}</div>
            )}

            <div className="flex items-center gap-2 pt-0.5">
              {wdStatus.untaggedCount > 0 ? (
                <button
                  type="button"
                  disabled={actionBusy === 'wd-job' || wdStatus.modelReady === false}
                  onClick={() => void handleToggleWdJob(!wdStatus.isBatchRunning)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                    wdStatus.isBatchRunning
                      ? 'bg-rose-600 hover:bg-rose-500 text-white'
                      : 'bg-violet-600 hover:bg-violet-500 text-white'
                  }`}
                >
                  {wdStatus.isBatchRunning ? (
                    <>
                      <Square className="w-3 h-3 fill-current" />
                      <span>{wdStatus.isStopping ? t('aiPanel.stopping') : t('aiPanel.stopPrecompute')}</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3 fill-current" />
                      <span>
                        {t('aiPanel.startPrecomputeCount', {
                          count: formatNumber(wdStatus.untaggedCount, locale),
                        })}
                      </span>
                    </>
                  )}
                </button>
              ) : (
                <span className="text-xs text-emerald-300 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {t('aiPanel.wdAllDone')}
                </span>
              )}
            </div>

            <div className="mt-2 pt-2.5 border-t border-border-subtle flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-text-secondary font-mono tabular-nums-ui">
                {t('aiPanel.pmiLabel')}{' '}
                <strong className="text-violet-200">
                  {wdCorrStatus ? formatNumber(wdCorrStatus.correlationCount, locale) : '—'}
                </strong>{' '}
                {t('aiPanel.pmiUnit', {
                  tags: wdCorrStatus ? formatNumber(wdCorrStatus.tagCount, locale) : '—',
                })}
              </div>
              <button
                type="button"
                disabled={isRebuildingCorr || Boolean(wdCorrStatus?.isRebuilding)}
                onClick={() => void handleRebuildWdCorrelations()}
                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-bg-surface hover:bg-bg-raised text-violet-200 border border-violet-500/40 flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3 h-3 ${isRebuildingCorr ? 'animate-spin' : ''}`} />
                <span>{isRebuildingCorr ? t('aiPanel.pmiRebuilding') : t('aiPanel.pmiRebuild')}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="text-xs text-text-muted">{t('aiPanel.statusLoading')}</div>
        )}
      </section>

      {/* Section 3: Facet / Scope / Exclusive Category Settings (Sidebar-style Tag Tree) */}
      <section className="space-y-2.5 p-3.5 rounded-xl bg-bg-sunken border border-border-default">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-amber-300" />
            <h3 className="text-xs font-bold text-text-primary">
              {t('aiPanel.taxHeading')}
            </h3>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={isLoadingTaxSug}
              onClick={() => void handlePreviewTaxonomySuggestions()}
              className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border border-violet-400/40 flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Wand2 className="w-3 h-3" />
              <span>{isLoadingTaxSug ? t('aiPanel.taxDetecting') : t('aiPanel.taxDetectBtn')}</span>
            </button>
            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/40 font-mono tabular-nums-ui">
              {t('aiPanel.taxExclusiveCount', { count: exclusiveCount })}
            </span>
          </div>
        </div>

        <p className="text-[11px] text-text-muted leading-relaxed">
          {t('aiPanel.taxDescPre')}
          <strong className="text-violet-200">{t('aiPanel.taxDescFacet')}</strong>
          {t('aiPanel.taxDescMid1')}
          <strong className="text-sky-200">{t('aiPanel.taxDescScope')}</strong>
          {t('aiPanel.taxDescMid2')}
          <strong className="text-emerald-200">{t('aiPanel.taxDescDomain')}</strong>
          {t('aiPanel.taxDescPost')}
        </p>

        {taxSuggestions && taxSuggestions.length > 0 && (
          <div className="p-2.5 rounded-lg bg-bg-surface border border-violet-500/40 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-violet-200">
                {t('aiPanel.taxDetectedTitle', {
                  selected: selectedTaxIds.size,
                  total: taxSuggestions.length,
                })}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setTaxSuggestions(null)}
                  className="px-2 py-1 rounded text-[10px] text-text-secondary hover:text-text-primary bg-bg-sunken border border-border-default cursor-pointer"
                >
                  {t('common.close')}
                </button>
                <button
                  type="button"
                  disabled={isApplyingTaxSug || selectedTaxIds.size === 0}
                  onClick={() => void handleApplyTaxonomySuggestions()}
                  className="px-2.5 py-1 rounded text-[10px] font-semibold bg-violet-600 hover:bg-violet-500 text-white cursor-pointer disabled:opacity-50"
                >
                  {isApplyingTaxSug ? t('aiPanel.taxApplying') : t('aiPanel.taxApplySelected')}
                </button>
              </div>
            </div>
            <div className="max-h-48 overflow-y-auto overscroll-y-contain space-y-1 pr-1 custom-scrollbar">
              {taxSuggestions.map((s) => {
                const checked = selectedTaxIds.has(s.tagId);
                return (
                  <label
                    key={`${s.tagId}-${s.reason}`}
                    className="flex items-start gap-2 p-1.5 rounded-md bg-bg-canvas border border-border-subtle text-[11px] cursor-pointer hover:border-violet-400/40"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setSelectedTaxIds((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(s.tagId);
                          else next.delete(s.tagId);
                          return next;
                        });
                      }}
                      className="mt-0.5 rounded accent-violet-500 cursor-pointer"
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-text-primary">
                          {s.parentPath ? `${s.parentPath} > ` : ''}#{s.name}
                        </span>
                        {s.recommended.facet_role && (
                          <span className="px-1.5 py-0.2 rounded bg-violet-500/20 text-violet-200 text-[9px]">
                            {t('aiPanel.taxBadgeFacet', {
                              label: getFacetRoleLabel(s.recommended.facet_role, locale),
                            })}
                          </span>
                        )}
                        {s.recommended.media_scope && (
                          <span className="px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-200 text-[9px]">
                            {t('aiPanel.taxBadgeScope', {
                              label: formatMediaScopeLabel(s.recommended.media_scope, locale),
                            })}
                          </span>
                        )}
                        {s.recommended.media_domain && (
                          <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-200 text-[9px]">
                            {t('aiPanel.taxBadgeDomain', {
                              label: getMediaDomainLabel(s.recommended.media_domain, locale),
                            })}
                          </span>
                        )}
                        {s.recommended.is_exclusive && (
                          <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-200 text-[9px]">
                            {t('aiPanel.taxBadgeExclusive')}
                          </span>
                        )}
                        {s.recommended.is_category && (
                          <span className="px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-200 text-[9px]">
                            {t('aiPanel.taxBadgeCategory')}
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-text-muted">{s.reason}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        )}

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[160px]">
            <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={tagSearch}
              onChange={(e) => setTagSearch(e.target.value)}
              aria-label={t('aiPanel.searchPlaceholder')}
              placeholder={t('aiPanel.searchPlaceholder')}
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-bg-surface border border-border-input text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
            />
          </div>

          <div className="flex items-center rounded-lg bg-bg-surface border border-border-default p-0.5">
            <button
              type="button"
              onClick={() => setParentOnly(true)}
              className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                parentOnly
                  ? 'bg-accent-solid text-white'
                  : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              {t('aiPanel.parentOnly')}
            </button>
            <button
              type="button"
              onClick={() => setParentOnly(false)}
              className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
                !parentOnly
                  ? 'bg-accent-solid text-white'
                  : 'text-text-secondary hover:text-text-primary'
              }`}
            >
              {t('aiPanel.showAll')}
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleExpandAll}
              className="px-2 py-1 rounded-md text-[11px] text-text-secondary hover:text-text-primary bg-bg-surface hover:bg-bg-raised border border-border-default cursor-pointer"
            >
              {t('aiPanel.expandAll')}
            </button>
            <button
              type="button"
              onClick={handleCollapseAll}
              className="px-2 py-1 rounded-md text-[11px] text-text-secondary hover:text-text-primary bg-bg-surface hover:bg-bg-raised border border-border-default cursor-pointer"
            >
              {t('aiPanel.collapseAll')}
            </button>
          </div>
        </div>

        {/* Sidebar-style tree list */}
        <div className="max-h-72 overflow-y-auto overscroll-y-contain rounded-lg bg-bg-canvas border border-border-subtle p-1.5 space-y-0.5 custom-scrollbar">
          {visibleTree.length === 0 ? (
            <div className="py-6 text-center text-xs text-text-muted flex flex-col items-center gap-1.5">
              <TagIcon className="w-4 h-4 opacity-60" />
              <span>{t('aiPanel.noMatchingTags')}</span>
            </div>
          ) : (
            visibleTree.map((node) => renderTagRow(node))
          )}
        </div>
      </section>
    </div>
  );
});
