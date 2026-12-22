import React, { useState, useEffect, useCallback } from 'react';
import {
  X,
  Layers,
  Check,
  Trash2,
  RefreshCw,
  Sparkles,
  EyeOff,
  Hash,
  Calendar,
  Cpu,
  Zap,
  Pause,
  Play,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
} from 'lucide-react';
import type { FileTagBadge, AiStatusResponse } from '../types.ts';
import { isLightColor, getColorVisibilityClass } from '../constants/tagColors.ts';

type DetectionMode = 'all' | 'hash' | 'datetime';

interface DuplicateFileInfo {
  id: number;
  filename: string;
  original_name?: string | null;
  width: number;
  height: number;
  file_size: number;
  phash: string | null;
  thumbnail_path: string | null;
  preview_path?: string | null;
  file_hash: string;
  content_hash?: string | null;
  taken_at?: string | null;
  created_at: string;
  folder_id: number | null;
  relative_path: string;
  tags?: FileTagBadge[];
}

interface DuplicatePair {
  fileA: DuplicateFileInfo;
  fileB: DuplicateFileInfo;
  distance: number;
  type: 'exact' | 'icloud' | 'phash';
  reason?: string;
}

interface DuplicateDiagnostics {
  exactCount?: number;
  icloudCount?: number;
  phashCount?: number;
  totalHashed?: number;
}

const getStoredIgnoredSet = (): Set<string> => {
  try {
    const raw = localStorage.getItem('duplicate_ignored_pairs');
    return raw ? new Set<string>(JSON.parse(raw)) : new Set<string>();
  } catch {
    return new Set<string>();
  }
};

const addStoredIgnoredPair = (idA: number, idB: number) => {
  try {
    const set = getStoredIgnoredSet();
    set.add(`${Math.min(idA, idB)}_${Math.max(idA, idB)}`);
    localStorage.setItem('duplicate_ignored_pairs', JSON.stringify(Array.from(set)));
  } catch {}
};

// キープ推奨側（高解像度 > 大容量 > タグ数多 > ID小）を常に fileA（A側）へ揃える
const normalizePairOrder = (pair: DuplicatePair): DuplicatePair => {
  const a = pair.fileA;
  const b = pair.fileB;
  const resA = (Number(a.width) || 0) * (Number(a.height) || 0);
  const resB = (Number(b.width) || 0) * (Number(b.height) || 0);
  const sizeA = Number(a.file_size) || 0;
  const sizeB = Number(b.file_size) || 0;
  const tagsA = a.tags?.length || 0;
  const tagsB = b.tags?.length || 0;

  const shouldSwap =
    resB > resA ||
    (resB === resA && sizeB > sizeA) ||
    (resB === resA && sizeB === sizeA && tagsB > tagsA) ||
    (resB === resA && sizeB === sizeA && tagsB === tagsA && Number(b.id) < Number(a.id));

  if (!shouldSwap) return pair;
  return {
    ...pair,
    fileA: b,
    fileB: a,
  };
};

export const DuplicateResolverModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  onResolved?: () => void;
  onAiStatusChange?: (status: AiStatusResponse) => void;
}> = ({ isOpen, onClose, onResolved, onAiStatusChange }) => {
  const [pairs, setPairs] = useState<DuplicatePair[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [remainingUnhashed, setRemainingUnhashed] = useState<number>(0);
  const [threshold, setThreshold] = useState<number>(6);
  const [detectionMode, setDetectionMode] = useState<DetectionMode>('hash');
  const [isBatchComputing, setIsBatchComputing] = useState<boolean>(false);
  const [diagnostics, setDiagnostics] = useState<DuplicateDiagnostics | null>(null);
  const [aiStatus, setAiStatus] = useState<AiStatusResponse | null>(null);
  const [aiModelsState, setAiModelsState] = useState<{
    activeModelId: string;
    models: Array<{
      id: string;
      displayName: string;
      dim: number;
      modelReady: boolean;
      isActive: boolean;
      isBackfilling: boolean;
      isStopping: boolean;
      speedImgPerSec: number | null;
      embeddedCount: number;
      unembeddedCount: number;
      totalImages: number;
      progressPercent: number;
    }>;
  } | null>(null);
  const [isAiActionPending, setIsAiActionPending] = useState<boolean>(false);
  const [isToolsExpanded, setIsToolsExpanded] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );

  // 拡大比較中のペア情報
  const [inspectingPair, setInspectingPair] = useState<{
    pair: DuplicatePair;
    pairIndex: number;
  } | null>(null);
  const [inspectSide, setInspectSide] = useState<'A' | 'B'>('A');

  // キーボード操作（← / → / Space でA/B切り替え、Escapeで閉じる）
  useEffect(() => {
    if (!inspectingPair) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        document.activeElement?.tagName === 'INPUT' ||
        document.activeElement?.tagName === 'TEXTAREA'
      ) {
        return;
      }

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        setInspectSide((prev) => (prev === 'A' ? 'B' : 'A'));
      } else if (e.key === 'Escape') {
        e.preventDefault();
        setInspectingPair(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [inspectingPair]);

  const fetchPairs = async (targetThreshold?: number, targetMode?: DetectionMode) => {
    setIsLoading(true);
    try {
      const t = targetThreshold !== undefined ? targetThreshold : threshold;
      const m = targetMode !== undefined ? targetMode : detectionMode;
      const res = await fetch(`/api/system/duplicate-pairs?threshold=${t}&mode=${m}`);
      const data = await res.json();
      const localIgnored = getStoredIgnoredSet();
      const rawPairs: DuplicatePair[] = data.pairs || [];
      const filteredPairs = rawPairs
        .filter(
          (p) =>
            !localIgnored.has(
              `${Math.min(Number(p.fileA.id), Number(p.fileB.id))}_${Math.max(
                Number(p.fileA.id),
                Number(p.fileB.id)
              )}`
            )
        )
        .map(normalizePairOrder);
      setPairs(filteredPairs);
      setRemainingUnhashed(data.remainingUnhashed || 0);
      setDiagnostics({ ...data.stats, totalHashed: data.totalHashed });
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  const fetchAiStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/status');
      if (!res.ok) return;
      const data = (await res.json()) as AiStatusResponse;
      setAiStatus(data);
      onAiStatusChange?.(data);
    } catch {
      // ignore status error
    }
  }, [onAiStatusChange]);

  const fetchAiModels = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/models');
      if (!res.ok) return;
      const data = await res.json();
      if (data?.ok && Array.isArray(data.models)) {
        setAiModelsState({
          activeModelId: String(data.activeModelId || ''),
          models: data.models,
        });
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      void fetchPairs(threshold, detectionMode);
      void fetchAiStatus();
      void fetchAiModels();
    }
  }, [isOpen, fetchAiStatus, fetchAiModels]);

  // サーバー側でGPU解析またはSigLIP2バックフィル稼働中はモーダルを開いている間ライブ進捗を同期
  const isAnySiglipBackfilling = Boolean(aiModelsState?.models.some((m) => m.isBackfilling));
  useEffect(() => {
    if (!isOpen || (!aiStatus?.isBatchRunning && !isAnySiglipBackfilling)) return;
    const timer = window.setInterval(() => {
      void fetchAiStatus();
      void fetchAiModels();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [isOpen, aiStatus?.isBatchRunning, isAnySiglipBackfilling, fetchAiStatus, fetchAiModels]);

  if (!isOpen) return null;

  // タグ統合＆片方ゴミ箱
  const handleResolve = async (
    pairIndex: number,
    keepId: number,
    removeId: number,
    action: string
  ) => {
    try {
      await fetch('/api/system/resolve-duplicate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keepId, removeId, action }),
      });
      // そのペアをリストから即時除外（Optimistic UI）
      setPairs((prev) => prev.filter((_, idx) => idx !== pairIndex));
      onResolved?.();
    } catch (err) {
      console.error(err);
    }
  };

  // 重複ではない（無視・通過）フラグ
  const handleIgnore = async (pairIndex: number, fileIdA: number, fileIdB: number) => {
    // 1. ローカルストレージに即時永続保存（リフェッチや全件解析時も完全防御）
    addStoredIgnoredPair(Number(fileIdA), Number(fileIdB));
    // 2. 現在のUIから即時除外
    setPairs((prev) => prev.filter((_, idx) => idx !== pairIndex));

    // 3. バックエンドDBにも永続保存
    try {
      await fetch('/api/system/ignore-duplicate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIdA, fileIdB }),
      });
    } catch (err) {
      console.error(err);
    }
  };

  const handleRunAiEmbedBatch = async () => {
    if (isAiActionPending) return;
    setIsAiActionPending(true);
    try {
      const endpoint = aiStatus?.isBatchRunning
        ? '/api/ai/embed-job/stop'
        : '/api/ai/embed-job/start';
      const res: Response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchSize: 100 }),
      });
      if (res.ok) {
        const data = (await res.json()) as AiStatusResponse;
        setAiStatus(data);
        onAiStatusChange?.(data);
      } else {
        await fetchAiStatus();
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsAiActionPending(false);
    }
  };

  const handleToggleAutoAi = async () => {
    if (isAiActionPending) return;
    setIsAiActionPending(true);
    const nextEnabled = !(aiStatus?.autoConfig?.enabled ?? true);
    try {
      const res: Response = await fetch('/api/ai/auto-config', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      if (res.ok) {
        const data = (await res.json()) as AiStatusResponse;
        setAiStatus(data);
        onAiStatusChange?.(data);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsAiActionPending(false);
    }
  };

  const handleToggleSiglip2Backfill = async (isRunning: boolean) => {
    if (isAiActionPending) return;
    setIsAiActionPending(true);
    try {
      const res = await fetch(
        isRunning ? '/api/ai/models/backfill/stop' : '/api/ai/models/backfill/start',
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ batchSize: 40 }) }
      );
      if (res.ok) {
        const data = await res.json();
        if (data?.ok && Array.isArray(data.models)) {
          setAiModelsState({ activeModelId: String(data.activeModelId || ''), models: data.models });
        }
      }
    } finally {
      setIsAiActionPending(false);
    }
  };

  const handleSwitchActiveModel = async (modelId: string) => {
    if (isAiActionPending) return;
    setIsAiActionPending(true);
    try {
      const res = await fetch('/api/ai/models/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ modelId }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.ok && Array.isArray(data.models)) {
          setAiModelsState({ activeModelId: String(data.activeModelId || ''), models: data.models });
        }
      }
    } finally {
      setIsAiActionPending(false);
    }
  };

  const handlePurgeInactiveModel = async (modelId: string, label: string) => {
    if (isAiActionPending) return;
    if (!window.confirm(`非アクティブなモデル「${label}」のベクトルデータをDBから削除しますか？`)) return;
    setIsAiActionPending(true);
    try {
      const res = await fetch(`/api/ai/models/embeddings?modelId=${encodeURIComponent(modelId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.ok && Array.isArray(data.models)) {
          setAiModelsState({ activeModelId: String(data.activeModelId || ''), models: data.models });
        }
      }
    } finally {
      setIsAiActionPending(false);
    }
  };

  // 全件解析完了時：現在の感度 threshold と検出モード detectionMode を維持してフェッチ
  const handleRunBatchCompute = async () => {
    setIsBatchComputing(true);
    try {
      let remaining = 1;
      while (remaining > 0) {
        const res = await fetch('/api/system/phash-batch-compute', { method: 'POST' });
        const data = await res.json();
        remaining = data.remaining || 0;
        setRemainingUnhashed(remaining);
        if (data.processed === 0) break;
      }
      await fetchPairs(threshold, detectionMode);
    } catch (e) {
      console.error(e);
    } finally {
      setIsBatchComputing(false);
    }
  };

  // renderFileCard の改修: 左右で画像配置を切り替え、中央に画像を寄せる（A情報 A画像 : B画像 B情報）
  const renderFileCard = (
    file: DuplicateFileInfo,
    other: DuplicateFileInfo,
    onKeep: () => void,
    onTrash: () => void,
    position: 'left' | 'right',
    pair: DuplicatePair,
    pairIndex: number,
    side: 'A' | 'B'
  ) => {
    const thumbUrl = file.thumbnail_path
      ? `/thumbnails/${file.thumbnail_path}`
      : file.content_hash || file.file_hash
      ? `/thumbnails/${file.content_hash || file.file_hash}.webp`
      : `/api/media/${file.id}/thumbnail`;

    const isHigherRes = file.width * file.height > other.width * other.height;
    const isLargerSize = file.file_size > other.file_size;
    const isRecommended = side === 'A';
    const isLeft = position === 'left';

    return (
      <div
        className={`flex flex-col ${isLeft ? 'sm:flex-row-reverse' : 'sm:flex-row'} gap-2.5 sm:gap-3.5 p-2.5 sm:p-3 rounded-xl bg-[#1c1c20] border min-w-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
          isRecommended ? 'border-emerald-500/50 shadow-md shadow-emerald-950/20' : 'border-zinc-800'
        }`}
      >
        {/* サムネイル画像枠（クリックで拡大・切り替え比較ビューア起動） */}
        <div
          onClick={() => {
            setInspectingPair({ pair, pairIndex });
            setInspectSide(side);
          }}
          className="w-full sm:w-64 sm:h-64 h-48 bg-black/70 rounded-xl overflow-hidden shrink-0 flex items-center justify-center border border-zinc-850 p-1.5 relative group cursor-zoom-in"
          title="クリックして拡大・切り替え比較"
        >
          <img
            src={thumbUrl}
            alt={file.filename}
            className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-105"
          />
          <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-black/75 backdrop-blur-sm text-[10px] font-mono text-zinc-300 border border-zinc-700/50">
            {file.width} × {file.height}
          </div>
          <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/60 backdrop-blur-sm text-[10px] text-zinc-300 border border-zinc-700/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1">
            <span>拡大比較</span>
          </div>
        </div>

        {/* メタデータ ＆ 操作パネル */}
        <div className="flex-1 flex flex-col justify-between min-w-0 py-0.5">
          <div className="min-w-0">
            <div className={`flex items-center gap-1.5 mb-1.5 min-w-0 ${isLeft ? 'sm:justify-end' : 'sm:justify-start'}`}>
              <span className="text-xs font-mono font-bold text-zinc-200 truncate">
                #{file.id}: {file.filename}
              </span>
              {isRecommended && (
                <span className="px-1.5 py-0.2 rounded text-[10px] bg-emerald-500/20 text-emerald-400 font-bold border border-emerald-500/40 shrink-0">
                  キープ推奨
                </span>
              )}
            </div>

            <div className="text-[11px] text-zinc-400 space-y-0.5 font-mono bg-zinc-900/60 p-2 rounded-lg border border-zinc-850 mb-2">
              <div className="flex justify-between">
                <span className="text-zinc-500">解像度:</span>
                <span className={isHigherRes ? 'text-emerald-400 font-bold' : 'text-zinc-300'}>
                  {file.width} × {file.height}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">容量:</span>
                <span className={isLargerSize ? 'text-zinc-200' : 'text-zinc-400'}>
                  {(file.file_size / (1024 * 1024)).toFixed(2)} MB
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">日時:</span>
                <span className="text-zinc-300 truncate max-w-[140px]">
                  {file.taken_at || file.created_at}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">Hash:</span>
                <span className="text-emerald-400/90 truncate max-w-[140px]">
                  {file.phash || (file.content_hash ? file.content_hash.slice(0, 16) : '未解析')}
                </span>
              </div>
            </div>

            {/* 付与タグ */}
            <div className="space-y-0.5">
              <span className="text-[10px] text-zinc-500">
                付与タグ ({file.tags?.length || 0}):
              </span>
              <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto overscroll-y-contain p-1 bg-zinc-950/40 rounded border border-zinc-850">
                {file.tags && file.tags.length > 0 ? (
                  file.tags.map((t: FileTagBadge) => (
                    <span
                      key={t.id}
                      className={`px-1.5 py-0.2 rounded text-[9px] truncate max-w-[120px] ${getColorVisibilityClass(
                        t.color
                      )}`}
                      style={{
                        backgroundColor: t.color,
                        color: isLightColor(t.color) ? '#09090b' : '#ffffff',
                      }}
                    >
                      #{t.name}
                    </span>
                  ))
                ) : (
                  <span className="text-[9px] text-zinc-600 italic">タグなし</span>
                )}
              </div>
            </div>
          </div>

          {/* 個別アクション */}
          <div className="flex items-center gap-2 mt-2 pt-2 border-t border-zinc-800">
            <button
              type="button"
              onClick={onKeep}
              className="flex-1 py-1.5 px-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-colors shadow-sm"
            >
              <Check className="w-3.5 h-3.5" />
              こちらを残しタグ統合
            </button>
            <button
              type="button"
              onClick={onTrash}
              title="この画像のみゴミ箱へ"
              className="px-2 py-1.5 text-zinc-500 hover:text-rose-400 rounded-lg hover:bg-rose-950/30 border border-zinc-800 hover:border-rose-900/50 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-[96vw] bg-[#141416] border-0 sm:border border-zinc-800 rounded-none sm:rounded-2xl flex flex-col h-[100dvh] sm:h-[94dvh] shadow-2xl overflow-hidden font-sans">
        {/* ヘッダー 1段目: タイトル・件数・詳細折りたたみ・再スキャン・閉じる */}
        <div className="px-3 py-2 sm:px-4 sm:py-2.5 border-b border-zinc-800/90 flex items-center justify-between gap-2 bg-[#18181c] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400 shrink-0" />
            <h3 className="text-sm font-bold text-zinc-100 truncate">
              <span className="sm:hidden">重複・類似選別</span>
              <span className="hidden sm:inline">重複・類似画像の選別リスト</span>
            </h3>
            <span className="text-[11px] sm:text-xs px-1.5 sm:px-2 py-0.5 rounded bg-zinc-800 text-zinc-200 font-mono font-semibold tabular-nums-ui whitespace-nowrap shrink-0">
              <span className="hidden sm:inline">検出: </span>
              {pairs.length}
              <span className="hidden sm:inline"> ペア</span>
              <span className="sm:hidden">件</span>
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              aria-expanded={isToolsExpanded}
              onClick={() => setIsToolsExpanded((v) => !v)}
              className={`px-2 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isToolsExpanded
                  ? 'bg-violet-600/20 border-violet-500/50 text-violet-200 hover:bg-violet-600/30'
                  : 'bg-zinc-900 border-zinc-700/80 text-zinc-300 hover:bg-zinc-800'
              }`}
              title="診断統計・AIインデックス設定パネルを開閉"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span>詳細・AI</span>
              {(aiStatus?.isBatchRunning || isAnySiglipBackfilling) && (
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
              )}
              {isToolsExpanded ? (
                <ChevronUp className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void fetchPairs(threshold, detectionMode)}
              disabled={isLoading}
              title="再スキャン"
              className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs flex items-center gap-1 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isLoading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">再スキャン</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="閉じる"
              className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* ヘッダー 2段目: 横スクロール可能な検出モード切替・感度・未解析バッチ */}
        <div className="px-3 py-1.5 sm:px-4 sm:py-2 border-b border-zinc-800 bg-[#15151a] flex items-center gap-2 overflow-x-auto whitespace-nowrap scrollbar-none [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden shrink-0">
          {/* 検出方式切り替えタブ（Hash / 日時 / すべて） */}
          <div className="flex items-center bg-zinc-900 p-0.5 rounded-lg border border-zinc-800 shrink-0">
            <button
              type="button"
              onClick={() => {
                setDetectionMode('hash');
                void fetchPairs(threshold, 'hash');
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                detectionMode === 'hash'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Hash className="w-3.5 h-3.5 shrink-0" />
              <span className="md:hidden">Hash</span>
              <span className="hidden md:inline">Hash検出 (pHash・完全一致)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setDetectionMode('datetime');
                void fetchPairs(threshold, 'datetime');
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                detectionMode === 'datetime'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 shrink-0" />
              <span className="md:hidden">日時</span>
              <span className="hidden md:inline">日時検出 (iCloud等)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setDetectionMode('all');
                void fetchPairs(threshold, 'all');
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                detectionMode === 'all'
                  ? 'bg-zinc-700 text-white shadow-sm'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              すべて
            </button>
          </div>

          <div
            className={`shrink-0 flex items-center gap-1 bg-zinc-900 px-2 py-1 rounded-lg border border-zinc-800 text-xs transition-opacity ${
              detectionMode === 'datetime' ? 'opacity-40 pointer-events-none' : ''
            }`}
            title={detectionMode === 'datetime' ? 'Hash検出時のみ有効' : 'pHash類似度の許容ビット数'}
          >
            <span className="text-zinc-400 hidden sm:inline whitespace-nowrap">Hash感度:</span>
            <select
              value={threshold}
              onChange={(e) => {
                const val = Number(e.target.value);
                setThreshold(val);
                void fetchPairs(val, detectionMode);
              }}
              className="bg-transparent text-zinc-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 cursor-pointer"
            >
              <option value={0} className="bg-zinc-900">
                完全一致のみ (0 bit)
              </option>
              <option value={4} className="bg-zinc-900">
                高精度 (〜4 bit)
              </option>
              <option value={6} className="bg-zinc-900">
                標準 (〜6 bit)
              </option>
              <option value={10} className="bg-zinc-900">
                類似含む (〜10 bit)
              </option>
              <option value={14} className="bg-zinc-900">
                広域類似 (〜14 bit)
              </option>
            </select>
          </div>

          {remainingUnhashed > 0 && (
            <button
              type="button"
              onClick={() => void handleRunBatchCompute()}
              disabled={isBatchComputing}
              className="px-2.5 py-1 bg-amber-600/85 hover:bg-amber-600 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50"
            >
              <Sparkles className={`w-3.5 h-3.5 shrink-0 ${isBatchComputing ? 'animate-spin' : ''}`} />
              <span>
                {isBatchComputing
                  ? `解析中 (残り ${remainingUnhashed})…`
                  : `全件解析 (${remainingUnhashed}件)`}
              </span>
            </button>
          )}
        </div>

        {/* 診断バー ＆ AIインデックス管理パネル（スマホ初期折りたたみ） */}
        {isToolsExpanded && (
          <div className="max-h-[45dvh] md:max-h-none overflow-y-auto overscroll-y-contain shrink-0 border-b border-zinc-800">
            {/* 診断バー */}
            <div className="px-3 sm:px-4 py-1.5 bg-zinc-900/90 border-b border-zinc-800 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-zinc-400">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span className="whitespace-nowrap">
                  解析済: <strong className="text-zinc-200">{diagnostics?.totalHashed ?? 0}</strong> 枚
                </span>
                <span className="text-zinc-600">•</span>
                <button
                  type="button"
                  onClick={() => {
                    setDetectionMode('hash');
                    void fetchPairs(threshold, 'hash');
                  }}
                  className={`whitespace-nowrap hover:underline cursor-pointer ${
                    detectionMode === 'hash' ? 'text-zinc-100 font-semibold' : ''
                  }`}
                >
                  完全一致:{' '}
                  <strong className="text-blue-400">{diagnostics?.exactCount ?? 0}</strong> / pHash類似:{' '}
                  <strong className="text-emerald-400">{diagnostics?.phashCount ?? 0}</strong>
                </button>
                <span className="text-zinc-600">•</span>
                <button
                  type="button"
                  onClick={() => {
                    setDetectionMode('datetime');
                    void fetchPairs(threshold, 'datetime');
                  }}
                  className={`whitespace-nowrap hover:underline cursor-pointer ${
                    detectionMode === 'datetime' ? 'text-zinc-100 font-semibold' : ''
                  }`}
                >
                  日時・ベース名:{' '}
                  <strong className="text-purple-400">{diagnostics?.icloudCount ?? 0}</strong>
                </button>
              </div>
              <span className="text-zinc-500">
                ※「重複ではない」を押すと次回以降リストから除外されます
              </span>
            </div>

            {/* CLIP AIベクトル（構図・絵柄類似検索用）一括解析バー */}
            {(() => {
              const isAiRunning = Boolean(aiStatus?.isBatchRunning);
              const isAiStopping = Boolean(aiStatus?.isStopping);
              const aiSpeed = aiStatus?.speedImgPerSec ?? null;
              const unembedded = aiStatus?.unembeddedCount ?? 0;

              return (
                <div className="px-3 sm:px-4 py-2 bg-[#171622] border-b border-zinc-800 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1.5 font-bold text-violet-300 whitespace-nowrap">
                      <Sparkles className={`w-3.5 h-3.5 text-violet-400 ${isAiRunning ? 'animate-pulse' : ''}`} />
                      <span>AI構図・絵柄インデックス (CLIP)</span>
                    </span>
                    {isAiRunning && (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-300 text-[10px] font-bold whitespace-nowrap">
                        <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                        <span>
                          {isAiStopping
                            ? '停止処理中…'
                            : aiStatus?.jobMode === 'auto'
                              ? '自動・省負荷実行中'
                              : 'バックグラウンド実行中'}
                        </span>
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-300 whitespace-nowrap">
                      {aiStatus?.isGpu ? (
                        <Zap className="w-3 h-3 text-amber-400" />
                      ) : (
                        <Cpu className="w-3 h-3 text-zinc-400" />
                      )}
                      <span>{aiStatus?.provider || '確認中…'}</span>
                    </span>
                    <div
                      role="status"
                      aria-live="polite"
                      className="flex items-center gap-2 text-[11px] text-zinc-300 whitespace-nowrap"
                    >
                      <span>
                        計算済:{' '}
                        <strong className="text-violet-300 font-mono">
                          {(aiStatus?.embeddedCount ?? 0).toLocaleString()}
                        </strong>{' '}
                        / {(aiStatus?.totalImages ?? 0).toLocaleString()} 枚 (
                        {aiStatus?.progressPercent ?? 0}%)
                      </span>
                      {isAiRunning && aiSpeed !== null && (
                        <span className="text-amber-300 font-mono">({aiSpeed} 枚/秒)</span>
                      )}
                    </div>
                    <progress
                      className="ai-progress w-32 sm:w-44 h-2 block"
                      aria-label="CLIP AIベクトル計算の進捗"
                      max={Math.max(1, aiStatus?.totalImages ?? 1)}
                      {...(aiStatus ? { value: aiStatus.embeddedCount } : {})}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      title="スキャン・アップロード・画像回転後や一定周期（10分おき）に、GPU負荷と温度を抑えた省負荷モード（待機180ms・1回最大400件）で未解析画像を自動インデックス化します"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-700/80 text-[11px] text-zinc-200 cursor-pointer hover:border-violet-500/50 transition-colors whitespace-nowrap"
                    >
                      <input
                        type="checkbox"
                        checked={aiStatus?.autoConfig?.enabled ?? true}
                        disabled={isAiActionPending}
                        onChange={() => void handleToggleAutoAi()}
                        className="accent-violet-500"
                      />
                      <span>自動維持 (省負荷)</span>
                    </label>

                    {unembedded > 0 || isAiRunning ? (
                      <button
                        type="button"
                        disabled={isAiActionPending || isAiStopping}
                        onClick={() => void handleRunAiEmbedBatch()}
                        className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-60 ${
                          isAiRunning
                            ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-sm ring-1 ring-amber-400/50'
                            : 'bg-violet-600 hover:bg-violet-500 text-white shadow-sm'
                        }`}
                        title={
                          isAiRunning
                            ? 'サーバー側でGPU解析がバックグラウンド実行中です。クリックで安全に一時停止できます（モーダルを閉じても処理は継続します）'
                            : 'SSD上のWebPサムネイルのみを使用してCLIPベクトルを一括計算します（原本HDD非アクセス・モーダルを閉じても継続）'
                        }
                      >
                        {isAiStopping ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>停止中…</span>
                          </>
                        ) : isAiRunning ? (
                          <>
                            <Pause className="w-3.5 h-3.5" />
                            <span>解析中・一時停止 (残り {unembedded.toLocaleString()}件)</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5" />
                            <span>AIベクトル一括解析 ({unembedded.toLocaleString()}件)</span>
                          </>
                        )}
                      </button>
                    ) : (
                      <span className="text-[11px] text-emerald-400 font-semibold flex items-center gap-1 whitespace-nowrap">
                        <Check className="w-3.5 h-3.5" />
                        全画像AIベクトル解析完了
                      </span>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* マルチモデル共存・SigLIP 2 無停止移行バー */}
            {aiModelsState && aiModelsState.models.length > 1 && (() => {
              const siglip = aiModelsState.models.find((m) => m.id.includes('siglip2'));
              const clip = aiModelsState.models.find((m) => m.id.includes('clip'));
              if (!siglip || !clip) return null;
              const inactiveWithData = aiModelsState.models.find((m) => !m.isActive && m.embeddedCount > 0);
              return (
                <div className="px-3 sm:px-4 py-1.5 bg-[#12121b] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2 text-zinc-300">
                    <span className="font-semibold text-sky-300 whitespace-nowrap">検索モデル:</span>
                    <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/40 text-sky-200 font-semibold whitespace-nowrap">
                      {siglip.isActive ? siglip.displayName : clip.displayName}
                    </span>
                    <span className="text-zinc-400 whitespace-nowrap">
                      SigLIP 2 多言語:{' '}
                      <strong className="text-sky-300 font-mono">
                        {siglip.embeddedCount.toLocaleString()}
                      </strong>{' '}
                      / {siglip.totalImages.toLocaleString()} ({siglip.progressPercent}%)
                      {siglip.isBackfilling && siglip.speedImgPerSec !== null && (
                        <span className="text-amber-300 font-mono ml-1">({siglip.speedImgPerSec} 枚/秒)</span>
                      )}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {siglip.modelReady && (siglip.unembeddedCount > 0 || siglip.isBackfilling) && (
                      <button
                        type="button"
                        disabled={isAiActionPending || siglip.isStopping}
                        onClick={() => void handleToggleSiglip2Backfill(siglip.isBackfilling)}
                        className={`px-2.5 py-1 rounded-lg font-bold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50 ${
                          siglip.isBackfilling
                            ? 'bg-amber-600 hover:bg-amber-500 text-white'
                            : 'bg-sky-600/80 hover:bg-sky-500 text-white'
                        }`}
                      >
                        {siglip.isStopping
                          ? '停止中…'
                          : siglip.isBackfilling
                            ? 'SigLIP 2 構築停止'
                            : 'SigLIP 2 裏で事前構築'}
                      </button>
                    )}
                    {siglip.modelReady && (
                      <button
                        type="button"
                        disabled={isAiActionPending || (!siglip.isActive && siglip.embeddedCount === 0)}
                        onClick={() =>
                          void handleSwitchActiveModel(siglip.isActive ? clip.id : siglip.id)
                        }
                        className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700 font-semibold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-40"
                        title={
                          siglip.isActive
                            ? '検索エンジンを CLIP 512d に切り替えます'
                            : '検索エンジンを多言語 SigLIP 2 (768d) に切り替えます'
                        }
                      >
                        {siglip.isActive ? 'CLIP に戻す' : 'SigLIP 2 に切替'}
                      </button>
                    )}
                    {inactiveWithData && (
                      <button
                        type="button"
                        disabled={isAiActionPending}
                        onClick={() =>
                          void handlePurgeInactiveModel(
                            inactiveWithData.id,
                            inactiveWithData.displayName
                          )
                        }
                        className="px-2 py-1 rounded-lg bg-zinc-900 hover:bg-rose-950/70 text-zinc-400 hover:text-rose-300 border border-zinc-800 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-40"
                        title="非アクティブなモデルのベクトルを削除して容量を解放します"
                      >
                        旧モデル削除
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* ペア縦スクロールリスト領域 */}
        <div className="flex-1 overflow-y-auto overscroll-y-contain p-2.5 sm:p-4 space-y-3 sm:space-y-3.5">
          {isLoading ? (
            <div className="h-64 flex flex-col items-center justify-center gap-2 text-zinc-400 text-xs">
              <RefreshCw className="w-6 h-6 animate-spin text-emerald-500" />
              <span>重複・類似ペアを走査中…</span>
            </div>
          ) : pairs.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center gap-2 text-zinc-500 text-sm">
              <Check className="w-8 h-8 text-emerald-500" />
              <span>現在未処理の重複・類似画像ペアはありません！</span>
            </div>
          ) : (
            pairs.map((pair, index) => (
              <div
                key={`${pair.fileA.id}_${pair.fileB.id}_${index}`}
                className="bg-[#18181c] border border-zinc-800/80 rounded-xl p-2.5 sm:p-3 flex flex-col gap-2.5 hover:border-zinc-700 transition-colors shadow-md min-w-0"
              >
                {/* ペアヘッダー */}
                <div className="flex items-center justify-between gap-2 text-xs pb-1.5 border-b border-zinc-800/60">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-zinc-500 text-[11px] shrink-0">#{index + 1}</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold truncate ${
                        pair.type === 'exact'
                          ? 'bg-blue-500/20 text-blue-300'
                          : pair.type === 'icloud'
                          ? 'bg-purple-500/20 text-purple-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {pair.reason ||
                        (pair.distance === 0 ? '完全一致' : `差異: ${pair.distance} bit`)}
                    </span>
                  </div>

                  {/* 「重複ではない（無視）」ボタン */}
                  <button
                    type="button"
                    onClick={() => void handleIgnore(index, pair.fileA.id, pair.fileB.id)}
                    className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white text-xs flex items-center gap-1.5 transition-colors border border-zinc-700/60 whitespace-nowrap shrink-0"
                  >
                    <EyeOff className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                    <span className="sm:hidden">重複ではない</span>
                    <span className="hidden sm:inline">重複ではない (無視)</span>
                  </button>
                </div>

                {/* 左右カード並び（A情報 A画像 : B画像 B情報 の中央寄せ対比配置） */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 min-w-0">
                  {renderFileCard(
                    pair.fileA,
                    pair.fileB,
                    () =>
                      void handleResolve(
                        index,
                        pair.fileA.id,
                        pair.fileB.id,
                        'merge_tags_and_trash'
                      ),
                    () =>
                      void handleResolve(index, pair.fileB.id, pair.fileA.id, 'trash_remove_only'),
                    'left',
                    pair,
                    index,
                    'A'
                  )}
                  {renderFileCard(
                    pair.fileB,
                    pair.fileA,
                    () =>
                      void handleResolve(
                        index,
                        pair.fileB.id,
                        pair.fileA.id,
                        'merge_tags_and_trash'
                      ),
                    () =>
                      void handleResolve(index, pair.fileA.id, pair.fileB.id, 'trash_remove_only'),
                    'right',
                    pair,
                    index,
                    'B'
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* 拡大比較ライトボックス */}
      {inspectingPair && (() => {
        const { pair, pairIndex } = inspectingPair;
        const currentFile = inspectSide === 'A' ? pair.fileA : pair.fileB;
        const otherFile = inspectSide === 'A' ? pair.fileB : pair.fileA;
        const isA = inspectSide === 'A';

        const currentImgUrl = currentFile.preview_path
          ? (currentFile.preview_path.startsWith('/') ? currentFile.preview_path : `/previews/${currentFile.preview_path}`)
          : currentFile.thumbnail_path
          ? (currentFile.thumbnail_path.startsWith('/') ? currentFile.thumbnail_path : `/thumbnails/${currentFile.thumbnail_path}`)
          : currentFile.content_hash || currentFile.file_hash
          ? `/thumbnails/${currentFile.content_hash || currentFile.file_hash}.webp`
          : `/api/media/${currentFile.id}/preview`;

        return (
          <div className="fixed inset-0 z-60 bg-black/95 backdrop-blur-md flex flex-col justify-between p-2 sm:p-4 animate-in fade-in duration-150 select-none">
            {/* 上部バー */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-4 bg-zinc-900/80 border border-zinc-800 rounded-xl shrink-0">
              <div className="flex items-center gap-2 sm:gap-3 text-xs flex-wrap min-w-0">
                <span className="font-mono px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 font-bold border border-blue-500/30 whitespace-nowrap">
                  表示中: {isA ? '画像 A (キープ推奨)' : '画像 B'}
                </span>
                <span className="font-mono font-bold text-zinc-200 truncate max-w-[160px] sm:max-w-[280px]">
                  #{currentFile.id}: {currentFile.filename}
                </span>
                <span className="text-zinc-400 font-mono">
                  ({currentFile.width} × {currentFile.height} / {(currentFile.file_size / (1024 * 1024)).toFixed(2)} MB)
                </span>
              </div>

              {/* A ⇄ B 切替セグメントコントロール */}
              <div className="flex items-center gap-1 bg-zinc-950 p-1 rounded-lg border border-zinc-800 shrink-0">
                <button
                  type="button"
                  onClick={() => setInspectSide('A')}
                  className={`px-3 py-1 rounded text-xs font-bold transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                    isA ? 'bg-blue-600 text-white shadow' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  ◀ A画像
                </button>
                <button
                  type="button"
                  onClick={() => setInspectSide('B')}
                  className={`px-3 py-1 rounded text-xs font-bold transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                    !isA ? 'bg-blue-600 text-white shadow' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  B画像 ▶
                </button>
              </div>

              <button
                type="button"
                onClick={() => setInspectingPair(null)}
                className="p-1.5 text-zinc-400 hover:text-white rounded-lg hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
                title="閉じる (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* 中央：同一位置での瞬時切り替えプレビュー */}
            <div
              className="flex-1 flex items-center justify-center p-2 relative overflow-hidden cursor-pointer min-h-0"
              onClick={() => setInspectSide((prev) => (prev === 'A' ? 'B' : 'A'))}
              title="クリックまたは左右キーでA/B切り替え"
            >
              <img
                key={currentFile.id}
                src={currentImgUrl}
                alt={currentFile.filename}
                className="max-h-[75vh] max-w-[90vw] object-contain rounded-lg shadow-2xl transition-opacity duration-75"
                onError={(e) => {
                  const target = e.currentTarget;
                  if (!target.dataset.triedFallback) {
                    target.dataset.triedFallback = '1';
                    target.src = `/api/media/${currentFile.id}/preview`;
                  }
                }}
              />

              {/* 左右切り替えフローティング矢印ボタン */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setInspectSide('A');
                }}
                className={`absolute left-4 top-1/2 -translate-y-1/2 p-3 rounded-full bg-zinc-900/80 hover:bg-blue-600 text-white border border-zinc-700/80 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                  isA ? 'opacity-40 pointer-events-none' : 'opacity-90'
                }`}
                title="A画像を表示 (←)"
              >
                ◀
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setInspectSide('B');
                }}
                className={`absolute right-4 top-1/2 -translate-y-1/2 p-3 rounded-full bg-zinc-900/80 hover:bg-blue-600 text-white border border-zinc-700/80 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                  !isA ? 'opacity-40 pointer-events-none' : 'opacity-90'
                }`}
                title="B画像を表示 (→)"
              >
                ▶
              </button>
            </div>

            {/* 下部：その場で選別できるアクションバー */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-6 sm:py-3 bg-zinc-900/90 border border-zinc-800 rounded-xl max-w-4xl mx-auto w-full shrink-0">
              <span className="hidden sm:inline text-[11px] text-zinc-400">
                ※ 画面クリックまたはキーボードの{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200 border border-zinc-700 font-mono">←</kbd>{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200 border border-zinc-700 font-mono">→</kbd>{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-200 border border-zinc-700 font-mono">Space</kbd>{' '}
                で瞬時切り替え
              </span>

              <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                <button
                  type="button"
                  onClick={() => {
                    void handleResolve(pairIndex, currentFile.id, otherFile.id, 'merge_tags_and_trash');
                    setInspectingPair(null);
                  }}
                  className="px-3 sm:px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 shadow transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Check className="w-4 h-4 shrink-0" />
                  表示中の画像（{isA ? 'A' : 'B'}）を残しタグ統合
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void handleIgnore(pairIndex, pair.fileA.id, pair.fileB.id);
                    setInspectingPair(null);
                  }}
                  className="px-3 py-2 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs rounded-lg flex items-center gap-1 border border-zinc-700 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <EyeOff className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">重複ではない</span>
                  <span className="hidden sm:inline">重複ではない (無視)</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
