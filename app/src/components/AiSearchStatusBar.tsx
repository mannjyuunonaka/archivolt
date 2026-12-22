import React from 'react';
import { Sparkles, X, Ban, Plus, Star } from 'lucide-react';
import type { AiBatchStatusState, AiSearchMetaState } from '../hooks/useAiSearch.ts';
import type { TagItem } from '../types.ts';

interface AiSearchStatusBarProps {
  meta: AiSearchMetaState;
  hitCount: number;
  includeAlreadyTagged: boolean;
  untaggedOnly: boolean;
  threshold: number;
  aiBatchStatus: AiBatchStatusState | null;
  includeTagIds: number[];
  excludeTagIds: number[];
  includeMode: 'AND' | 'OR';
  favoriteOnly: boolean;
  tagMap: Map<number, TagItem>;
  onRemoveIncludeTag: (tagId: number) => void;
  onRemoveExcludeTag: (tagId: number) => void;
  onToggleIncludeMode: () => void;
  onClearSmartFilters: () => void;
  onChangeIncludeAlreadyTagged: (checked: boolean) => void;
  onChangeUntaggedOnly: (checked: boolean) => void;
  onChangeThreshold: (nextThreshold: number) => void;
  onToggleAutoAiEnabled: (enabled: boolean) => void;
  onStartManualGpuIndex: () => void;
  onClear: () => void;
}

export const AiSearchStatusBar: React.FC<AiSearchStatusBarProps> = React.memo(
  ({
    meta,
    hitCount,
    includeAlreadyTagged,
    untaggedOnly,
    threshold,
    aiBatchStatus,
    includeTagIds,
    excludeTagIds,
    includeMode,
    favoriteOnly,
    tagMap,
    onRemoveIncludeTag,
    onRemoveExcludeTag,
    onToggleIncludeMode,
    onClearSmartFilters,
    onChangeIncludeAlreadyTagged,
    onChangeUntaggedOnly,
    onChangeThreshold,
    onToggleAutoAiEnabled,
    onStartManualGpuIndex,
    onClear,
  }) => {
    const hasSmartFilters =
      includeTagIds.length > 0 || excludeTagIds.length > 0 || favoriteOnly;

    return (
      <div
        role="status"
        aria-live="polite"
        className="px-4 py-2 bg-[#1c172b] border-b border-violet-500/40 flex flex-col gap-1.5 text-xs shrink-0"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 font-bold text-violet-200">
              <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0" />
              <span>AI概念検索: 「{meta.query}」</span>
            </span>
            {meta.matchedTags.length > 0 && (
              <div className="flex flex-wrap items-center gap-1">
                {meta.matchedTags.map((mt) => (
                  <span
                    key={mt.id}
                    title={`タグ統合AIモデル (${mt.indexedSampleCount}/${mt.taggedCount}件の視覚特徴を学習済)`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-zinc-900/90 border text-[11px] font-semibold text-zinc-100"
                    style={{ borderColor: mt.color || '#8b5cf6' }}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: mt.color || '#8b5cf6' }}
                    />
                    <span>#{mt.name}</span>
                    <span className="text-[10px] text-zinc-400 font-mono">
                      ({mt.indexedSampleCount}/{mt.taggedCount})
                    </span>
                  </span>
                ))}
              </div>
            )}
            {meta.usedNegativeLearning && meta.negativeTags.length > 0 && (
              <div
                className="flex flex-wrap items-center gap-1"
                title="排他カテゴリやマイナス検索から負例(NOT)として視覚特徴を学習し、競合候補を抑制しています"
              >
                <span className="text-[10px] font-semibold text-rose-300/90">NOT学習:</span>
                {meta.negativeTags.slice(0, 5).map((nt) => {
                  const reasonLabel =
                    nt.reason === 'explicit_query'
                      ? 'マイナス検索 / NOT指定'
                      : nt.reason === 'exclusive_sibling'
                      ? '排他カテゴリの兄弟タグ'
                      : '低共起から自動推定された非共存タグ';
                  return (
                    <span
                      key={nt.id}
                      title={`${reasonLabel} (${nt.indexedSampleCount}件を負例学習)`}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-950/60 border border-rose-500/40 text-[10px] font-semibold text-rose-200"
                    >
                      <span>-{nt.name}</span>
                    </span>
                  );
                })}
                {meta.negativeTags.length > 5 && (
                  <span className="px-1.5 py-0.5 rounded bg-rose-950/50 border border-rose-500/30 text-[10px] text-rose-300">
                    +{meta.negativeTags.length - 5}
                  </span>
                )}
              </div>
            )}
            {meta.exclusiveSiblingExcludedCount > 0 && (
              <span
                title="排他カテゴリの別タグが既に付与されているため結果から除外した件数"
                className="px-2 py-0.5 rounded bg-rose-500/15 border border-rose-400/35 text-rose-200 text-[11px] font-mono"
              >
                排他除外 {meta.exclusiveSiblingExcludedCount}件
              </span>
            )}
            {meta.autoEmbeddedCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-[10px] font-semibold">
                GPU即時解析 +{meta.autoEmbeddedCount}件
              </span>
            )}
            {meta.wasTranslated && (
              <span className="text-[11px] text-violet-300/80 font-mono truncate max-w-xs">
                (CLIP解釈: {meta.translatedPrompt})
              </span>
            )}
            <span className="px-2 py-0.5 rounded bg-violet-500/25 border border-violet-400/40 text-violet-100 font-mono font-bold">
              {hitCount} 件ヒット
            </span>
            {!includeAlreadyTagged && meta.alreadyTaggedExcludedCount > 0 && (
              <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[11px] font-mono">
                既タグ {meta.alreadyTaggedExcludedCount}件除外
              </span>
            )}
            <span className="text-[11px] text-emerald-400 font-mono">({meta.elapsedMs} ms)</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label
              title="検索したタグが既に付与されている画像を結果に含めるか切り替えます（OFFで未タグ候補のみ表示）"
              className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                includeAlreadyTagged
                  ? 'bg-zinc-900/90 border-zinc-700 text-zinc-200'
                  : 'bg-amber-500/15 border-amber-500/45 text-amber-100'
              }`}
            >
              <input
                type="checkbox"
                checked={includeAlreadyTagged}
                onChange={(e) => onChangeIncludeAlreadyTagged(e.target.checked)}
                className="accent-violet-500"
              />
              <span>すでにタグ該当を表示</span>
            </label>

            <label className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-zinc-900/90 border border-zinc-700 text-[11px] text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={untaggedOnly}
                onChange={(e) => onChangeUntaggedOnly(e.target.checked)}
                className="accent-violet-500"
              />
              <span>未タグ画像のみ</span>
            </label>

            <label className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-900/90 border border-zinc-700 text-[11px] text-zinc-300">
              <span>感度:</span>
              <select
                value={threshold}
                onChange={(e) => onChangeThreshold(Number(e.target.value))}
                className="bg-transparent text-zinc-100 font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 cursor-pointer"
              >
                <option value={0.3} className="bg-zinc-900">
                  厳密 (30%+)
                </option>
                <option value={0.25} className="bg-zinc-900">
                  高精度 (25%+)
                </option>
                <option value={0.21} className="bg-zinc-900">
                  標準 (21%+)
                </option>
                <option value={0.18} className="bg-zinc-900">
                  広め (18%+)
                </option>
                <option value={0.12} className="bg-zinc-900">
                  上位120件 (12%+)
                </option>
              </select>
            </label>

            {aiBatchStatus && (
              <label
                title="スキャン・アップロード・回転後や10分おきに省負荷モード（待機180ms・上限400件/回）で未解析画像を自動解析します"
                className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-zinc-900/90 border border-zinc-700 text-[11px] text-zinc-200 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={aiBatchStatus.autoEnabled}
                  onChange={(e) => onToggleAutoAiEnabled(e.target.checked)}
                  className="accent-violet-500"
                />
                <span>自動AI維持</span>
              </label>
            )}

            {aiBatchStatus && aiBatchStatus.unembeddedCount > 0 && (
              <button
                type="button"
                disabled={aiBatchStatus.isRunning}
                onClick={onStartManualGpuIndex}
                className="px-2 py-1 rounded-lg bg-violet-600/30 hover:bg-violet-600/50 disabled:opacity-60 border border-violet-400/40 text-violet-100 text-[11px] font-semibold flex items-center gap-1 transition-colors cursor-pointer"
                title="未解析画像を安全な負荷でGPUバックグラウンド解析します（タグ付き画像優先）"
              >
                <Sparkles className="w-3 h-3" />
                <span>
                  {aiBatchStatus.isRunning
                    ? `${aiBatchStatus.jobMode === 'auto' ? '自動解析中' : 'GPU解析中'} ${aiBatchStatus.progressPercent}%`
                    : `GPU解析 (残${aiBatchStatus.unembeddedCount.toLocaleString()}件)`}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onClear}
              className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 font-semibold flex items-center gap-1 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>通常一覧に戻す</span>
            </button>
          </div>
        </div>

        {/* AI検索 × スマート絞り込み併用バー (サイドバーの +AND/+OR/NOT との統合状態を表示) */}
        {hasSmartFilters && (
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-violet-500/20 text-[11px]">
            <span className="text-violet-300/85 font-semibold shrink-0">
              併用スマート条件:
            </span>
            {includeTagIds.length > 1 && (
              <button
                type="button"
                onClick={onToggleIncludeMode}
                className="px-1.5 py-0.5 rounded bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-400/40 text-emerald-200 font-mono font-bold cursor-pointer transition-colors"
                title="クリックで AND / OR 条件を切り替え"
              >
                {includeMode}
              </button>
            )}
            {includeTagIds.map((tid) => {
              const t = tagMap.get(tid);
              return (
                <span
                  key={`ai-inc-${tid}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-100"
                >
                  <Plus className="w-2.5 h-2.5 text-emerald-300" />
                  <span>#{t?.name || tid}</span>
                  <button
                    type="button"
                    aria-label={`AND/OR条件から ${t?.name || tid} を外す`}
                    onClick={() => onRemoveIncludeTag(tid)}
                    className="text-emerald-300 hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              );
            })}
            {excludeTagIds.map((tid) => {
              const t = tagMap.get(tid);
              return (
                <span
                  key={`ai-exc-${tid}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/40 text-rose-100"
                >
                  <Ban className="w-2.5 h-2.5 text-rose-300" />
                  <span>NOT #{t?.name || tid}</span>
                  <button
                    type="button"
                    aria-label={`NOT除外から ${t?.name || tid} を外す`}
                    onClick={() => onRemoveExcludeTag(tid)}
                    className="text-rose-300 hover:text-white cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              );
            })}
            {favoriteOnly && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/40 text-amber-200">
                <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                <span>お気に入りのみ</span>
              </span>
            )}
            <button
              type="button"
              onClick={onClearSmartFilters}
              className="ml-auto px-2 py-0.5 rounded bg-zinc-800/90 hover:bg-zinc-700 text-zinc-300 text-[10px] cursor-pointer transition-colors"
            >
              スマート条件のみ解除
            </button>
          </div>
        )}
      </div>
    );
  }
);

AiSearchStatusBar.displayName = 'AiSearchStatusBar';
