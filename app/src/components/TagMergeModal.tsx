import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Merge,
  Search,
  AlertTriangle,
  Check,
  Tag,
  ArrowRight,
  Info,
  Loader2,
} from 'lucide-react';
import type { TagItem } from '../types.ts';

interface TagMergeModalProps {
  isOpen: boolean;
  tags: TagItem[];
  initialSourceTagIds?: number[];
  initialTargetTagId?: number | null;
  onClose: () => void;
  onMerged?: (result: {
    mergedCount: number;
    targetTagName: string;
    affectedMediaCount: number;
  }) => void;
  onRefreshAll: () => Promise<void>;
}

export const TagMergeModal: React.FC<TagMergeModalProps> = ({
  isOpen,
  tags,
  initialSourceTagIds = [],
  initialTargetTagId = null,
  onClose,
  onMerged,
  onRefreshAll,
}) => {
  const [selectedSourceIds, setSelectedSourceIds] = useState<Set<number>>(new Set());
  const [targetTagId, setTargetTagId] = useState<number | null>(null);
  const [sourceSearch, setSourceSearch] = useState('');
  const [targetSearch, setTargetSearch] = useState('');
  const [isConfirmStep, setIsConfirmStep] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Map for fast tag lookup
  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

  // Compute hierarchical path for each tag (e.g., "イラスト / 人物 / 女の子")
  const tagPathMap = useMemo(() => {
    const map = new Map<number, string>();
    const getPath = (id: number): string => {
      const cached = map.get(id);
      if (cached) return cached;
      const t = tagMap.get(id);
      if (!t) return '';
      if (!t.parent_id) {
        map.set(id, t.name);
        return t.name;
      }
      const pPath = getPath(t.parent_id);
      const res = pPath ? `${pPath} / ${t.name}` : t.name;
      map.set(id, res);
      return res;
    };
    for (const t of tags) {
      getPath(t.id);
    }
    return map;
  }, [tags, tagMap]);

  // Reset state when modal opens
  useEffect(() => {
    if (isOpen) {
      setSelectedSourceIds(new Set(initialSourceTagIds.filter((id) => id !== initialTargetTagId)));
      setTargetTagId(initialTargetTagId ?? null);
      setSourceSearch('');
      setTargetSearch('');
      setIsConfirmStep(false);
      setIsSubmitting(false);
      setErrorMsg('');
    }
  }, [isOpen, initialSourceTagIds, initialTargetTagId]);

  if (!isOpen) return null;

  const targetTag = targetTagId ? tagMap.get(targetTagId) : null;
  const sourceTags = Array.from(selectedSourceIds)
    .map((id) => tagMap.get(id))
    .filter((t): t is TagItem => Boolean(t));

  // Available source tags (exclude targetTag)
  const filteredAvailableSources = tags
    .filter((t) => t.id !== targetTagId)
    .filter((t) => {
      if (!sourceSearch.trim()) return true;
      const q = sourceSearch.trim().toLowerCase();
      const p = (tagPathMap.get(t.id) || t.name).toLowerCase();
      return p.includes(q);
    });

  // Available target tags (exclude selected source tags)
  const filteredAvailableTargets = tags
    .filter((t) => !selectedSourceIds.has(t.id))
    .filter((t) => {
      if (!targetSearch.trim()) return true;
      const q = targetSearch.trim().toLowerCase();
      const p = (tagPathMap.get(t.id) || t.name).toLowerCase();
      return p.includes(q);
    });

  const toggleSourceTag = (id: number) => {
    setErrorMsg('');
    setSelectedSourceIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectTarget = (id: number) => {
    setErrorMsg('');
    setTargetTagId(id);
    setSelectedSourceIds((prev) => {
      if (prev.has(id)) {
        const next = new Set(prev);
        next.delete(id);
        return next;
      }
      return prev;
    });
  };

  const handleExecuteMerge = async () => {
    if (!targetTagId || selectedSourceIds.size === 0) {
      setErrorMsg('統合元タグと統合先タグの両方を指定してください');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');

    try {
      const res = await fetch('/api/tags/merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceTagIds: Array.from(selectedSourceIds),
          targetTagId,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'タグの統合に失敗しました');
      }

      await onRefreshAll();

      if (onMerged) {
        onMerged({
          mergedCount: data.mergedCount || selectedSourceIds.size,
          targetTagName: targetTag?.name || '',
          affectedMediaCount: data.affectedMediaCount || 0,
        });
      }

      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      setIsConfirmStep(false);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="bg-[#18181b] border border-[#2e2e34] rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#2e2e34] flex items-center justify-between bg-[#141417]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-purple-600/20 border border-purple-500/30 flex items-center justify-center text-purple-400">
              <Merge className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
                タグの統合 (Tag Merge)
              </h2>
              <p className="text-[11px] text-zinc-400">
                重複・類似したタグを1つにまとめ、メディアの紐付けを安全に引き継ぎます
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Error message */}
        {errorMsg && (
          <div className="mx-5 mt-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-2.5 text-xs text-rose-300">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Modal Body */}
        {!isConfirmStep ? (
          <div className="p-5 flex-1 overflow-y-auto overscroll-y-contain space-y-5">
            {/* 1. 統合元タグ (Source Tags - Multi-select) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                  <span className="w-5 h-5 rounded-full bg-rose-500/20 text-rose-400 border border-rose-500/30 flex items-center justify-center text-[10px] font-bold">
                    1
                  </span>
                  <span>統合元タグ (合流して削除されるタグ - 複数選択可)</span>
                  <span className="text-[11px] font-normal text-rose-400 font-mono">
                    ({selectedSourceIds.size}件選択中)
                  </span>
                </label>
                {selectedSourceIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedSourceIds(new Set())}
                    className="text-[10px] text-zinc-400 hover:text-white underline"
                  >
                    選択解除
                  </button>
                )}
              </div>

              {/* Selected Source Tag Badges */}
              {sourceTags.length > 0 ? (
                <div className="p-2.5 rounded-xl bg-[#121214] border border-[#2e2e34] flex flex-wrap gap-1.5 max-h-24 overflow-y-auto overscroll-y-contain">
                  {sourceTags.map((t) => (
                    <span
                      key={t.id}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-white shadow-xs"
                      style={{ backgroundColor: `${t.color}dd` }}
                    >
                      <Tag className="w-3 h-3" />
                      <span>#{t.name}</span>
                      <span className="text-[10px] opacity-80 font-mono">
                        ({t.recursive_count ?? 0}件)
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleSourceTag(t.id)}
                        className="hover:bg-black/30 rounded-full p-0.5 ml-0.5 transition-colors"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <div className="p-2.5 rounded-xl bg-[#121214] border border-dashed border-[#2e2e34] text-xs text-zinc-500 text-center">
                  下のリストから統合元にするタグをクリックして選択してください
                </div>
              )}

              {/* Source Tag Search & Selection List */}
              <div className="border border-[#2e2e34] rounded-xl overflow-hidden bg-[#141417]">
                <div className="p-2 border-b border-[#2e2e34] flex items-center gap-2 bg-[#121214]">
                  <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <input
                    type="text"
                    value={sourceSearch}
                    onChange={(e) => setSourceSearch(e.target.value)}
                    placeholder="統合元タグを検索…"
                    className="w-full bg-transparent text-xs text-white placeholder-zinc-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                  />
                  {sourceSearch && (
                    <button
                      type="button"
                      onClick={() => setSourceSearch('')}
                      className="text-zinc-500 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="max-h-36 overflow-y-auto overscroll-y-contain p-1.5 grid grid-cols-1 sm:grid-cols-2 gap-1">
                  {filteredAvailableSources.map((t) => {
                    const isSelected = selectedSourceIds.has(t.id);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => toggleSourceTag(t.id)}
                        className={`px-2 py-1.5 rounded-lg text-left text-xs flex items-center justify-between gap-1.5 transition-colors ${
                          isSelected
                            ? 'bg-rose-500/20 text-rose-200 border border-rose-500/40 font-medium'
                            : 'hover:bg-white/5 text-zinc-300'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: t.color }}
                          />
                          <span className="truncate">{tagPathMap.get(t.id) || t.name}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0 font-mono text-[10px] text-zinc-400">
                          <span>{t.recursive_count ?? 0}</span>
                          {isSelected && <Check className="w-3 h-3 text-rose-400 stroke-[3]" />}
                        </div>
                      </button>
                    );
                  })}
                  {filteredAvailableSources.length === 0 && (
                    <div className="col-span-full py-4 text-center text-xs text-zinc-500">
                      該当するタグがありません
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* 2. 統合先タグ (Target Tag - Single selection) */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                <span className="w-5 h-5 rounded-full bg-purple-500/20 text-purple-400 border border-purple-500/30 flex items-center justify-center text-[10px] font-bold">
                  2
                </span>
                <span>統合先タグ (残るタグ - 1つ選択)</span>
                {targetTag && (
                  <span className="text-[11px] font-semibold text-purple-300">
                    →「#{targetTag.name}」
                  </span>
                )}
              </label>

              {/* Target Search & Selection List */}
              <div className="border border-[#2e2e34] rounded-xl overflow-hidden bg-[#141417]">
                <div className="p-2 border-b border-[#2e2e34] flex items-center gap-2 bg-[#121214]">
                  <Search className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <input
                    type="text"
                    value={targetSearch}
                    onChange={(e) => setTargetSearch(e.target.value)}
                    placeholder="統合先タグを検索・選択…"
                    className="w-full bg-transparent text-xs text-white placeholder-zinc-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                  />
                  {targetSearch && (
                    <button
                      type="button"
                      onClick={() => setTargetSearch('')}
                      className="text-zinc-500 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="max-h-36 overflow-y-auto overscroll-y-contain p-1.5 grid grid-cols-1 sm:grid-cols-2 gap-1">
                  {filteredAvailableTargets.map((t) => {
                    const isSelected = targetTagId === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => handleSelectTarget(t.id)}
                        className={`px-2 py-1.5 rounded-lg text-left text-xs flex items-center justify-between gap-1.5 transition-colors ${
                          isSelected
                            ? 'bg-purple-600/30 text-purple-100 border border-purple-500 font-bold'
                            : 'hover:bg-white/5 text-zinc-300'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: t.color }}
                          />
                          <span className="truncate">{tagPathMap.get(t.id) || t.name}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0 font-mono text-[10px] text-zinc-400">
                          <span>{t.recursive_count ?? 0}</span>
                          {isSelected && <Check className="w-3.5 h-3.5 text-purple-300 stroke-[3]" />}
                        </div>
                      </button>
                    );
                  })}
                  {filteredAvailableTargets.length === 0 && (
                    <div className="col-span-full py-4 text-center text-xs text-zinc-500">
                      該当するタグがありません
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Explanation / Notes Box */}
            <div className="p-3.5 rounded-xl bg-purple-950/20 border border-purple-800/30 space-y-1.5 text-xs text-zinc-300">
              <div className="flex items-center gap-1.5 font-bold text-purple-300">
                <Info className="w-4 h-4 text-purple-400 shrink-0" />
                <span>統合時の処理内容</span>
              </div>
              <ul className="list-disc list-inside space-y-0.5 text-[11px] text-zinc-400 pl-1 leading-relaxed">
                <li>統合元タグがついた全メディアへ、統合先タグが安全に引き継がれます（重複は自動防止）。</li>
                <li>統合元のタグはDBから削除され、元に戻せません。</li>
                <li>統合元に子タグが存在する場合、親タグは統合先タグへと自動的に引き継がれます。</li>
              </ul>
            </div>
          </div>
        ) : (
          /* Step 2: Confirmation Screen */
          <div className="p-6 flex-1 flex flex-col items-center justify-center text-center space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
              <AlertTriangle className="w-7 h-7" />
            </div>

            <div className="space-y-1.5 max-w-lg">
              <h3 className="text-base font-bold text-white">タグの統合を実行しますか？</h3>
              <p className="text-xs text-zinc-300 leading-relaxed">
                選択した <strong className="text-rose-400">{selectedSourceIds.size}個</strong> のタグを
                『<strong className="text-purple-300">#{targetTag?.name}</strong>』へ統合します。
              </p>
            </div>

            {/* Summary preview badge flow */}
            <div className="w-full max-w-md p-3.5 rounded-xl bg-[#121214] border border-[#2e2e34] flex items-center justify-center gap-3">
              <div className="flex flex-col items-end gap-1 max-w-[40%]">
                <span className="text-[10px] text-zinc-500">統合元 ({selectedSourceIds.size}件)</span>
                <div className="flex flex-wrap justify-end gap-1 max-h-16 overflow-y-auto overscroll-y-contain">
                  {sourceTags.slice(0, 4).map((t) => (
                    <span
                      key={t.id}
                      className="px-1.5 py-0.5 rounded text-[10px] font-medium text-white truncate max-w-[100px]"
                      style={{ backgroundColor: `${t.color}cc` }}
                    >
                      #{t.name}
                    </span>
                  ))}
                  {sourceTags.length > 4 && (
                    <span className="text-[10px] text-zinc-400">+{sourceTags.length - 4}件</span>
                  )}
                </div>
              </div>

              <ArrowRight className="w-5 h-5 text-zinc-500 shrink-0" />

              <div className="flex flex-col items-start gap-1 max-w-[40%]">
                <span className="text-[10px] text-zinc-500">統合先 (残るタグ)</span>
                {targetTag && (
                  <span
                    className="px-2 py-1 rounded-lg text-xs font-bold text-white truncate shadow-sm"
                    style={{ backgroundColor: `${targetTag.color}ee` }}
                  >
                    #{targetTag.name}
                  </span>
                )}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300 max-w-md">
              ⚠️ 統合元のタグは完全に削除され、<strong>この操作は取り消せません</strong>。
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[#2e2e34] flex items-center justify-between bg-[#141417]">
          {!isConfirmStep ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
              >
                キャンセル
              </button>
              <button
                type="button"
                disabled={selectedSourceIds.size === 0 || !targetTagId}
                onClick={() => setIsConfirmStep(true)}
                className="px-5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-40 disabled:pointer-events-none text-white text-xs font-bold flex items-center gap-1.5 shadow-md shadow-purple-900/30 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] hover:scale-[1.02] active:scale-[0.98]"
              >
                <Merge className="w-3.5 h-3.5" />
                <span>統合を確認する</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => setIsConfirmStep(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-zinc-400 hover:text-white hover:bg-white/5 transition-colors"
              >
                戻る
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={() => void handleExecuteMerge()}
                className="px-6 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 shadow-lg shadow-rose-900/40 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] hover:scale-[1.02] active:scale-[0.98]"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>統合を実行中…</span>
                  </>
                ) : (
                  <>
                    <Merge className="w-3.5 h-3.5" />
                    <span>同意して統合を実行する</span>
                  </>
                )}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};