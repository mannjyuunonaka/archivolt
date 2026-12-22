import React, { useState, useEffect, useMemo, useCallback } from 'react';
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
} from 'lucide-react';
import type { TagItem, TagTreeNode } from '../../types.ts';
import { buildTagTree } from '../../utils/tagTree.ts';
import { getColorVisibilityClass } from '../../constants/tagColors.ts';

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

export interface AiAnalysisSettingsPanelProps {
  tags: TagItem[];
  onUpdateTag?: (
    id: number,
    payload: { is_exclusive?: boolean; is_category?: boolean }
  ) => Promise<void>;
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
  onNotify,
}) => {
  const [modelsData, setModelsData] = useState<AiModelsResponse | null>(null);
  const [wdStatus, setWdStatus] = useState<WdTaggerStatusResponse | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState<boolean>(true);
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [tagSearch, setTagSearch] = useState<string>('');
  const [parentOnly, setParentOnly] = useState<boolean>(true);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set());
  const [localTagOverrides, setLocalTagOverrides] = useState<
    Record<number, { is_exclusive?: number; is_category?: number }>
  >({});

  const fetchStatuses = useCallback(async (silent = false) => {
    if (!silent) setIsLoadingStatus(true);
    try {
      const [mRes, wRes] = await Promise.all([
        fetch('/api/ai/models'),
        fetch('/api/ai/wd-tagger/status'),
      ]);
      if (mRes.ok) {
        setModelsData((await mRes.json()) as AiModelsResponse);
      }
      if (wRes.ok) {
        setWdStatus((await wRes.json()) as WdTaggerStatusResponse);
      }
      setErrorMsg(null);
    } catch (err) {
      console.error('[AiAnalysisSettingsPanel] status fetch error:', err);
      if (!silent) {
        setErrorMsg('AI ステータスの取得に失敗しました');
      }
    } finally {
      if (!silent) setIsLoadingStatus(false);
    }
  }, []);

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

  const fullTree = useMemo(() => buildTagTree(mergedTags), [mergedTags]);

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
            ? `「#${tag.name}」の排他カテゴリを ${nextBool ? 'ON' : 'OFF'} にしました`
            : `「#${tag.name}」の見出しフォルダ設定を ${nextBool ? 'ON' : 'OFF'} にしました`
        );
      } catch (err) {
        console.error('[AiAnalysisSettingsPanel] tag toggle error:', err);
        setLocalTagOverrides((prev) => ({
          ...prev,
          [tag.id]: { ...prev[tag.id], [field]: nextBool ? 0 : 1 },
        }));
        setErrorMsg(`「#${tag.name}」の更新に失敗しました`);
      }
    },
    [onUpdateTag, onNotify]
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
          throw new Error(data?.error || 'モデル切替に失敗しました');
        }
        setModelsData(data as AiModelsResponse);
        onNotify?.(`検索・分析モデルを「${model.displayName}」に切り替えました`);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'モデル切替に失敗しました');
      } finally {
        setActionBusy(null);
      }
    },
    [onNotify]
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
          throw new Error(data?.error || 'SigLIP 2 ジョブ操作に失敗しました');
        }
        setModelsData(data as AiModelsResponse);
        onNotify?.(
          shouldStart
            ? 'SigLIP 2 多言語ベクトルの事前計算を開始しました'
            : 'SigLIP 2 事前計算の停止をリクエストしました'
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'SigLIP 2 ジョブ操作に失敗しました');
      } finally {
        setActionBusy(null);
      }
    },
    [onNotify]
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
          throw new Error(data?.error || 'WD-EVA02 ジョブ操作に失敗しました');
        }
        setWdStatus(data as WdTaggerStatusResponse);
        onNotify?.(
          shouldStart
            ? 'WD-EVA02 AIタグ事前計算を開始しました'
            : 'WD-EVA02 事前計算の停止をリクエストしました'
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'WD-EVA02 ジョブ操作に失敗しました');
      } finally {
        setActionBusy(null);
      }
    },
    [onNotify]
  );

  const renderTagRow = (node: TagTreeNode): React.ReactNode => {
    const hasChildren = node.children.length > 0 || parentTagIds.has(node.id);
    const isCategoryFolder = Boolean(node.is_category);
    const isExclusive = Boolean(node.is_exclusive);
    const isExpanded = Boolean(tagSearch.trim()) || expandedIds.has(node.id);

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
                aria-label={isExpanded ? `${node.name}を折りたたむ` : `${node.name}を展開`}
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

          {/* Right: Exclusive / Category toggles */}
          <div className="flex items-center gap-1.5 shrink-0">
            {hasChildren && (
              <button
                type="button"
                aria-pressed={isExclusive}
                onClick={() => void handleToggleFlag(node, 'is_exclusive')}
                title="配下の子タグを互いに排他（同時付与されない対比グループ）として AI 分析に活用します"
                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer ${
                  isExclusive
                    ? 'bg-amber-500/20 text-amber-200 border-amber-400/50 shadow-xs'
                    : 'bg-bg-sunken text-text-muted border-border-default hover:text-text-primary hover:border-border-strong'
                }`}
              >
                {isExclusive ? '排他 ON' : '排他'}
              </button>
            )}
            <button
              type="button"
              aria-pressed={isCategoryFolder}
              onClick={() => void handleToggleFlag(node, 'is_category')}
              title="分類用の見出しフォルダとして扱い、AI タグ予測候補から除外します"
              className={`px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors cursor-pointer ${
                isCategoryFolder
                  ? 'bg-sky-500/20 text-sky-200 border-sky-400/50'
                  : 'bg-bg-sunken text-text-muted border-border-subtle hover:text-text-secondary hover:border-border-default'
              }`}
            >
              {isCategoryFolder ? '見出し ON' : '見出し'}
            </button>
          </div>
        </div>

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
              埋め込みモデル・多言語対応 (SigLIP 2 / CLIP)
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void fetchStatuses(false)}
            disabled={isLoadingStatus}
            className="px-2 py-1 rounded-md text-[11px] text-text-secondary hover:text-text-primary bg-bg-surface hover:bg-bg-raised border border-border-default flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${isLoadingStatus ? 'animate-spin' : ''}`} />
            <span>更新</span>
          </button>
        </div>

        <p className="text-[11px] text-text-muted leading-relaxed">
          <strong className="text-text-secondary">SigLIP 2 Base-384 多言語</strong>
          に切り替えると日本語・英語などの多言語検索や近傍タグ予測の精度が向上します。
          事前計算が完了してから切り替えると無停止で移行できます。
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
                        多言語対応
                      </span>
                    )}
                    {model.isActive && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-accent-solid text-white flex items-center gap-0.5">
                        <CheckCircle2 className="w-3 h-3" />
                        使用中
                      </span>
                    )}
                    {!model.modelReady && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-rose-500/20 text-rose-200 border border-rose-400/40">
                        未配置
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
                      事前計算: {model.embeddedCount.toLocaleString()} / {model.totalImages.toLocaleString()} 件 ({model.progressPercent}%)
                    </span>
                    {model.isBackfilling && model.speedImgPerSec !== null && (
                      <span className="text-accent-text">{model.speedImgPerSec.toFixed(1)} 枚/秒</span>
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
                          <span>{model.isStopping ? '停止中…' : '事前計算を停止'}</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3 h-3 fill-current" />
                          <span>事前計算を開始 ({model.unembeddedCount.toLocaleString()}件)</span>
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
                      このモデルに切替
                    </button>
                  )}

                  {!model.isActive && model.embeddedCount === 0 && (
                    <span className="text-[10px] text-amber-300">
                      ※ まず事前計算を進めてから切り替えることを推奨します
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
              WD-EVA02-Large-Tagger-v3 事前計算
            </h3>
          </div>
          {wdStatus?.provider && (
            <span className="text-[10px] font-mono text-text-muted">{wdStatus.provider}</span>
          )}
        </div>

        <p className="text-[11px] text-text-muted leading-relaxed">
          画像の事前タグ推論結果をキャッシュすることで、タグ予測の精度と応答速度を大幅に引き上げます。
        </p>

        {wdStatus ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums-ui">
              <span className="text-text-secondary">
                解析済み: {wdStatus.taggedCount.toLocaleString()} / {wdStatus.totalImages.toLocaleString()} 件 ({wdStatus.progressPercent}%)
              </span>
              {wdStatus.isBatchRunning && wdStatus.speedImgPerSec !== null && (
                <span className="text-violet-300">{wdStatus.speedImgPerSec.toFixed(1)} 枚/秒</span>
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
                      <span>{wdStatus.isStopping ? '停止中…' : '事前計算を停止'}</span>
                    </>
                  ) : (
                    <>
                      <Play className="w-3 h-3 fill-current" />
                      <span>事前計算を開始 ({wdStatus.untaggedCount.toLocaleString()}件)</span>
                    </>
                  )}
                </button>
              ) : (
                <span className="text-xs text-emerald-300 flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  すべての画像が解析済みです
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="text-xs text-text-muted">ステータスを取得中…</div>
        )}
      </section>

      {/* Section 3: Exclusive Category Settings (Sidebar-style Tag Tree) */}
      <section className="space-y-2.5 p-3.5 rounded-xl bg-bg-sunken border border-border-default">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-amber-300" />
            <h3 className="text-xs font-bold text-text-primary">
              排他カテゴリ・見出し設定（サイドパネル表示）
            </h3>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/40 font-mono tabular-nums-ui">
            排他 ON: {exclusiveCount} 件
          </span>
        </div>

        <p className="text-[11px] text-text-muted leading-relaxed">
          「髪色」「衣装」など配下の子タグが同時に付かない親タグを <strong className="text-amber-200">排他 ON</strong> にすると、AI タグ予測と AI 検索で兄弟タグの誤爆を自動で抑止します。
        </p>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[160px]">
            <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={tagSearch}
              onChange={(e) => setTagSearch(e.target.value)}
              placeholder="タグ名を検索…"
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
              親タグのみ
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
              すべて表示
            </button>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleExpandAll}
              className="px-2 py-1 rounded-md text-[11px] text-text-secondary hover:text-text-primary bg-bg-surface hover:bg-bg-raised border border-border-default cursor-pointer"
            >
              全展開
            </button>
            <button
              type="button"
              onClick={handleCollapseAll}
              className="px-2 py-1 rounded-md text-[11px] text-text-secondary hover:text-text-primary bg-bg-surface hover:bg-bg-raised border border-border-default cursor-pointer"
            >
              折りたたむ
            </button>
          </div>
        </div>

        {/* Sidebar-style tree list */}
        <div className="max-h-72 overflow-y-auto overscroll-y-contain rounded-lg bg-bg-canvas border border-border-subtle p-1.5 space-y-0.5 custom-scrollbar">
          {visibleTree.length === 0 ? (
            <div className="py-6 text-center text-xs text-text-muted flex flex-col items-center gap-1.5">
              <TagIcon className="w-4 h-4 opacity-60" />
              <span>該当するタグがありません</span>
            </div>
          ) : (
            visibleTree.map((node) => renderTagRow(node))
          )}
        </div>
      </section>
    </div>
  );
});
