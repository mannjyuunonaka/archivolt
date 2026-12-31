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
import { formatNumber, useI18n } from '../i18n/index.ts';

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
  const { t, locale } = useI18n();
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

  // モーダル本体の Escape クローズ（比較ビューア未展開かつバッチ解析中でないとき）
  useEffect(() => {
    if (!isOpen || inspectingPair) return;
    const handleModalEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isBatchComputing) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleModalEsc, true);
    return () => window.removeEventListener('keydown', handleModalEsc, true);
  }, [isOpen, inspectingPair, isBatchComputing, onClose]);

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
    if (!window.confirm(t('dup.confirmPurgeModel', { label }))) return;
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
        className={`flex flex-col ${isLeft ? 'sm:flex-row-reverse' : 'sm:flex-row'} gap-2.5 sm:gap-3.5 p-2.5 sm:p-3 rounded-xl bg-bg-surface border min-w-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
          isRecommended ? 'border-emerald-500/50 shadow-md shadow-emerald-950/20' : 'border-border-default'
        }`}
      >
        {/* サムネイル画像枠（クリックで拡大・切り替え比較ビューア起動） */}
        <div
          onClick={() => {
            setInspectingPair({ pair, pairIndex });
            setInspectSide(side);
          }}
          className="w-full sm:w-64 sm:h-64 h-48 bg-black/70 rounded-xl overflow-hidden shrink-0 flex items-center justify-center border border-border-subtle p-1.5 relative group cursor-zoom-in"
          title={t('dup.zoomCompareTitle')}
        >
          <img
            src={thumbUrl}
            alt={file.filename}
            className="w-full h-full object-contain transition-transform duration-200 group-hover:scale-105"
          />
          <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-black/75 backdrop-blur-sm text-[10px] font-mono tabular-nums-ui text-text-secondary border border-border-default/60">
            {file.width} × {file.height}
          </div>
          <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded bg-black/60 backdrop-blur-sm text-[10px] text-text-secondary border border-border-default/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1">
            <span>{t('dup.zoomCompareBadge')}</span>
          </div>
        </div>

        {/* メタデータ ＆ 操作パネル */}
        <div className="flex-1 flex flex-col justify-between min-w-0 py-0.5">
          <div className="min-w-0">
            <div className={`flex items-center gap-1.5 mb-1.5 min-w-0 ${isLeft ? 'sm:justify-end' : 'sm:justify-start'}`}>
              <span className="text-xs font-mono tabular-nums-ui font-bold text-text-primary truncate">
                #{file.id}: {file.filename}
              </span>
              {isRecommended && (
                <span className="px-1.5 py-0.2 rounded text-[10px] bg-emerald-500/20 text-emerald-400 font-bold border border-emerald-500/40 shrink-0">
                  {t('dup.recommended')}
                </span>
              )}
            </div>

            <div className="text-[11px] text-text-muted space-y-0.5 font-mono tabular-nums-ui bg-bg-sunken p-2 rounded-lg border border-border-subtle mb-2">
              <div className="flex justify-between">
                <span className="text-text-muted">{t('dup.resolution')}</span>
                <span className={isHigherRes ? 'text-emerald-400 font-bold' : 'text-text-secondary'}>
                  {file.width} × {file.height}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">{t('dup.size')}</span>
                <span className={isLargerSize ? 'text-text-primary' : 'text-text-muted'}>
                  {(file.file_size / (1024 * 1024)).toFixed(2)} MB
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">{t('dup.date')}</span>
                <span className="text-text-secondary truncate max-w-[140px]">
                  {file.taken_at || file.created_at}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-text-muted">Hash:</span>
                <span className="text-emerald-400/90 truncate max-w-[140px]">
                  {file.phash || (file.content_hash ? file.content_hash.slice(0, 16) : t('dup.unhashed'))}
                </span>
              </div>
            </div>

            {/* 付与タグ */}
            <div className="space-y-0.5">
              <span className="text-[10px] text-text-muted tabular-nums-ui">
                {t('dup.tagsCount', { count: file.tags?.length || 0 })}
              </span>
              <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto overscroll-y-contain p-1 bg-bg-canvas/70 rounded border border-border-subtle">
                {file.tags && file.tags.length > 0 ? (
                  file.tags.map((tagItem: FileTagBadge) => (
                    <span
                      key={tagItem.id}
                      className={`px-1.5 py-0.2 rounded text-[9px] truncate max-w-[120px] ${getColorVisibilityClass(
                        tagItem.color
                      )}`}
                      style={{
                        backgroundColor: tagItem.color,
                        color: isLightColor(tagItem.color) ? '#09090b' : '#ffffff',
                      }}
                    >
                      #{tagItem.name}
                    </span>
                  ))
                ) : (
                  <span className="text-[9px] text-text-muted italic">{t('dup.noTags')}</span>
                )}
              </div>
            </div>
          </div>

          {/* 個別アクション */}
          <div className="flex items-center gap-2 mt-2 pt-2 border-t border-border-subtle">
            <button
              type="button"
              onClick={onKeep}
              className="flex-1 py-1.5 px-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1 transition-colors shadow-sm cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              {t('dup.keepAndMergeBtn')}
            </button>
            <button
              type="button"
              onClick={onTrash}
              aria-label={t('dup.trashThisOnlyTitle')}
              title={t('dup.trashThisOnlyTitle')}
              className="px-2 py-1.5 text-text-muted hover:text-rose-400 rounded-lg hover:bg-rose-950/30 border border-border-default hover:border-rose-900/50 transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !inspectingPair && !isBatchComputing) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="duplicate-resolver-title"
        className="w-full sm:max-w-[96vw] bg-bg-canvas border-0 sm:border border-border-default rounded-none sm:rounded-2xl flex flex-col h-[100dvh] sm:h-[94dvh] shadow-2xl overflow-hidden font-sans"
      >
        {/* ヘッダー 1段目: タイトル・件数・詳細折りたたみ・再スキャン・閉じる */}
        <div className="px-3 py-2 sm:px-4 sm:py-2.5 border-b border-border-subtle flex items-center justify-between gap-2 bg-bg-sunken shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400 shrink-0" />
            <h3 id="duplicate-resolver-title" className="text-sm font-bold text-text-primary truncate">
              <span className="sm:hidden">{t('dup.titleShort')}</span>
              <span className="hidden sm:inline">{t('dup.titleFull')}</span>
            </h3>
            <span className="text-[11px] sm:text-xs px-1.5 sm:px-2 py-0.5 rounded bg-bg-raised text-text-primary font-mono font-semibold tabular-nums-ui whitespace-nowrap shrink-0">
              <span className="hidden sm:inline">{t('dup.detectedPrefix')}</span>
              {pairs.length}
              <span className="hidden sm:inline">{t('dup.pairsUnit')}</span>
              <span className="sm:hidden">{t('dup.itemsShort')}</span>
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
                  : 'bg-bg-surface border-border-default text-text-secondary hover:bg-bg-raised hover:text-text-primary'
              }`}
              title={t('dup.toolsToggleTitle')}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              <span>{t('dup.toolsBtn')}</span>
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
              title={t('dup.rescan')}
              aria-label={t('dup.rescan')}
              className="p-1.5 sm:px-2.5 sm:py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-text-secondary hover:text-text-primary text-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${isLoading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{t('dup.rescan')}</span>
            </button>

            <button
              type="button"
              disabled={isBatchComputing}
              onClick={onClose}
              aria-label={t('tagPreview.close')}
              className="p-1.5 text-text-muted hover:text-text-primary rounded-lg hover:bg-bg-raised shrink-0 cursor-pointer disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* ヘッダー 2段目: 横スクロール可能な検出モード切替・感度・未解析バッチ */}
        <div className="px-3 py-1.5 sm:px-4 sm:py-2 border-b border-border-subtle bg-bg-surface flex items-center gap-2 overflow-x-auto whitespace-nowrap scrollbar-none [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden shrink-0">
          {/* 検出方式切り替えタブ（Hash / 日時 / すべて） */}
          <div
            role="tablist"
            aria-label={t('dup.titleFull')}
            className="flex items-center bg-bg-sunken p-0.5 rounded-lg border border-border-default shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={detectionMode === 'hash'}
              onClick={() => {
                setDetectionMode('hash');
                void fetchPairs(threshold, 'hash');
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                detectionMode === 'hash'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              <Hash className="w-3.5 h-3.5 shrink-0" />
              <span className="md:hidden">Hash</span>
              <span className="hidden md:inline">{t('dup.modeHashFull')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={detectionMode === 'datetime'}
              onClick={() => {
                setDetectionMode('datetime');
                void fetchPairs(threshold, 'datetime');
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                detectionMode === 'datetime'
                  ? 'bg-purple-600 text-white shadow-sm'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 shrink-0" />
              <span className="md:hidden">{t('dup.modeDateShort')}</span>
              <span className="hidden md:inline">{t('dup.modeDateFull')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={detectionMode === 'all'}
              onClick={() => {
                setDetectionMode('all');
                void fetchPairs(threshold, 'all');
              }}
              className={`px-2.5 py-1 rounded-md text-xs font-bold flex items-center gap-1 whitespace-nowrap shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                detectionMode === 'all'
                  ? 'bg-bg-raised text-text-primary shadow-sm'
                  : 'text-text-muted hover:text-text-primary'
              }`}
            >
              {t('dup.modeAll')}
            </button>
          </div>

          <div
            className={`shrink-0 flex items-center gap-1 bg-bg-sunken px-2 py-1 rounded-lg border border-border-default text-xs transition-opacity ${
              detectionMode === 'datetime' ? 'opacity-40 pointer-events-none' : ''
            }`}
            title={detectionMode === 'datetime' ? t('dup.hashOnlyTitle') : t('dup.hashSensTitle')}
          >
            <span className="text-text-muted hidden sm:inline whitespace-nowrap">{t('dup.hashSensLabel')}</span>
            <select
              value={threshold}
              onChange={(e) => {
                const val = Number(e.target.value);
                setThreshold(val);
                void fetchPairs(val, detectionMode);
              }}
              className="bg-transparent text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 cursor-pointer"
            >
              <option value={0} className="bg-bg-surface">
                {t('dup.sens0')}
              </option>
              <option value={4} className="bg-bg-surface">
                {t('dup.sens4')}
              </option>
              <option value={6} className="bg-bg-surface">
                {t('dup.sens6')}
              </option>
              <option value={10} className="bg-bg-surface">
                {t('dup.sens10')}
              </option>
              <option value={14} className="bg-bg-surface">
                {t('dup.sens14')}
              </option>
            </select>
          </div>

          {remainingUnhashed > 0 && (
            <button
              type="button"
              onClick={() => void handleRunBatchCompute()}
              disabled={isBatchComputing}
              className="px-2.5 py-1 bg-amber-600/85 hover:bg-amber-600 text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors disabled:opacity-50 cursor-pointer tabular-nums-ui"
            >
              <Sparkles className={`w-3.5 h-3.5 shrink-0 ${isBatchComputing ? 'animate-spin' : ''}`} />
              <span>
                {isBatchComputing
                  ? t('dup.computingProgress', { count: remainingUnhashed })
                  : t('dup.computeAllBtn', { count: remainingUnhashed })}
              </span>
            </button>
          )}
        </div>

        {/* 診断バー ＆ AIインデックス管理パネル（スマホ初期折りたたみ） */}
        {isToolsExpanded && (
          <div className="max-h-[45dvh] md:max-h-none overflow-y-auto overscroll-y-contain shrink-0 border-b border-border-subtle">
            {/* 診断バー */}
            <div className="px-3 sm:px-4 py-1.5 bg-bg-surface border-b border-border-subtle flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-text-muted">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums-ui">
                <span className="whitespace-nowrap">
                  {t('dup.diagHashed')} <strong className="text-text-primary">{diagnostics?.totalHashed ?? 0}</strong>
                </span>
                <span className="text-border-strong">•</span>
                <button
                  type="button"
                  onClick={() => {
                    setDetectionMode('hash');
                    void fetchPairs(threshold, 'hash');
                  }}
                  className={`whitespace-nowrap hover:underline cursor-pointer ${
                    detectionMode === 'hash' ? 'text-text-primary font-semibold' : ''
                  }`}
                >
                  {t('dup.diagExact')}{' '}
                  <strong className="text-accent-text">{diagnostics?.exactCount ?? 0}</strong> / {t('dup.diagPhash')}{' '}
                  <strong className="text-emerald-400">{diagnostics?.phashCount ?? 0}</strong>
                </button>
                <span className="text-border-strong">•</span>
                <button
                  type="button"
                  onClick={() => {
                    setDetectionMode('datetime');
                    void fetchPairs(threshold, 'datetime');
                  }}
                  className={`whitespace-nowrap hover:underline cursor-pointer ${
                    detectionMode === 'datetime' ? 'text-text-primary font-semibold' : ''
                  }`}
                >
                  {t('dup.diagDate')}{' '}
                  <strong className="text-purple-400">{diagnostics?.icloudCount ?? 0}</strong>
                </button>
              </div>
              <span className="text-text-muted">
                {t('dup.ignoreNote')}
              </span>
            </div>

            {/* CLIP AIベクトル（構図・絵柄類似検索用）一括解析バー */}
            {(() => {
              const isAiRunning = Boolean(aiStatus?.isBatchRunning);
              const isAiStopping = Boolean(aiStatus?.isStopping);
              const aiSpeed = aiStatus?.speedImgPerSec ?? null;
              const unembedded = aiStatus?.unembeddedCount ?? 0;

              return (
                <div className="px-3 sm:px-4 py-2 bg-bg-sunken border-b border-border-subtle flex flex-wrap items-center justify-between gap-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="inline-flex items-center gap-1.5 font-bold text-violet-300 whitespace-nowrap">
                      <Sparkles className={`w-3.5 h-3.5 text-violet-400 ${isAiRunning ? 'animate-pulse' : ''}`} />
                      <span>{t('dup.aiIndexTitle')}</span>
                    </span>
                    {isAiRunning && (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-400/50 text-amber-300 text-[10px] font-bold whitespace-nowrap">
                        <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                        <span>
                          {isAiStopping
                            ? t('dup.stopping')
                            : aiStatus?.jobMode === 'auto'
                              ? t('dup.autoLowLoad')
                              : t('dup.bgRunning')}
                        </span>
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-bg-surface border border-border-default text-[11px] text-text-secondary whitespace-nowrap">
                      {aiStatus?.isGpu ? (
                        <Zap className="w-3 h-3 text-amber-400" />
                      ) : (
                        <Cpu className="w-3 h-3 text-text-muted" />
                      )}
                      <span>{aiStatus?.provider || t('dup.checking')}</span>
                    </span>
                    <div
                      role="status"
                      aria-live="polite"
                      className="flex items-center gap-2 text-[11px] text-text-secondary whitespace-nowrap tabular-nums-ui"
                    >
                      <span>
                        {t('dup.computedLabel')}{' '}
                        <strong className="text-violet-300 font-mono">
                          {formatNumber(aiStatus?.embeddedCount ?? 0, locale)}
                        </strong>{' '}
                        / {formatNumber(aiStatus?.totalImages ?? 0, locale)} (
                        {aiStatus?.progressPercent ?? 0}%)
                      </span>
                      {isAiRunning && aiSpeed !== null && (
                        <span className="text-amber-300 font-mono">{t('dup.speedUnit', { speed: aiSpeed })}</span>
                      )}
                    </div>
                    <progress
                      className="ai-progress w-32 sm:w-44 h-2 block"
                      aria-label={t('dup.aiProgressAria')}
                      max={Math.max(1, aiStatus?.totalImages ?? 1)}
                      {...(aiStatus ? { value: aiStatus.embeddedCount } : {})}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      title={t('dup.autoMaintainTitle')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-bg-surface border border-border-default text-[11px] text-text-primary cursor-pointer hover:border-violet-500/50 transition-colors whitespace-nowrap"
                    >
                      <input
                        type="checkbox"
                        checked={aiStatus?.autoConfig?.enabled ?? true}
                        disabled={isAiActionPending}
                        onChange={() => void handleToggleAutoAi()}
                        className="accent-violet-500"
                      />
                      <span>{t('dup.autoMaintain')}</span>
                    </label>

                    {unembedded > 0 || isAiRunning ? (
                      <button
                        type="button"
                        disabled={isAiActionPending || isAiStopping}
                        onClick={() => void handleRunAiEmbedBatch()}
                        className={`px-3 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-60 tabular-nums-ui ${
                          isAiRunning
                            ? 'bg-amber-600 hover:bg-amber-500 text-white shadow-sm ring-1 ring-amber-400/50'
                            : 'bg-violet-600 hover:bg-violet-500 text-white shadow-sm'
                        }`}
                        title={
                          isAiRunning
                            ? t('dup.stopTitle')
                            : t('dup.startTitle')
                        }
                      >
                        {isAiStopping ? (
                          <>
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            <span>{t('dup.stoppingShort')}</span>
                          </>
                        ) : isAiRunning ? (
                          <>
                            <Pause className="w-3.5 h-3.5" />
                            <span>{t('dup.pauseRemaining', { count: formatNumber(unembedded, locale) })}</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5" />
                            <span>{t('dup.startEmbed', { count: formatNumber(unembedded, locale) })}</span>
                          </>
                        )}
                      </button>
                    ) : (
                      <span className="text-[11px] text-emerald-400 font-semibold flex items-center gap-1 whitespace-nowrap">
                        <Check className="w-3.5 h-3.5" />
                        {t('dup.allEmbedded')}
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
                <div className="px-3 sm:px-4 py-1.5 bg-bg-canvas flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2 text-text-secondary">
                    <span className="font-semibold text-sky-300 whitespace-nowrap">{t('dup.searchModelLabel')}</span>
                    <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/40 text-sky-200 font-semibold whitespace-nowrap">
                      {siglip.isActive ? siglip.displayName : clip.displayName}
                    </span>
                    <span className="text-text-muted whitespace-nowrap tabular-nums-ui">
                      SigLIP 2:{' '}
                      <strong className="text-sky-300 font-mono">
                        {formatNumber(siglip.embeddedCount, locale)}
                      </strong>{' '}
                      / {formatNumber(siglip.totalImages, locale)} ({siglip.progressPercent}%)
                      {siglip.isBackfilling && siglip.speedImgPerSec !== null && (
                        <span className="text-amber-300 font-mono ml-1">{t('dup.speedUnit', { speed: siglip.speedImgPerSec })}</span>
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
                          ? t('dup.stoppingShort')
                          : siglip.isBackfilling
                            ? t('dup.siglipBackfillStop')
                            : t('dup.siglipBackfillStart')}
                      </button>
                    )}
                    {siglip.modelReady && (
                      <button
                        type="button"
                        disabled={isAiActionPending || (!siglip.isActive && siglip.embeddedCount === 0)}
                        onClick={() =>
                          void handleSwitchActiveModel(siglip.isActive ? clip.id : siglip.id)
                        }
                        className="px-2.5 py-1 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-primary border border-border-default font-semibold whitespace-nowrap transition-colors cursor-pointer disabled:opacity-40"
                        title={
                          siglip.isActive
                            ? t('dup.switchToClipTitle')
                            : t('dup.switchToSiglipTitle')
                        }
                      >
                        {siglip.isActive ? t('dup.switchToClip') : t('dup.switchToSiglip')}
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
                        className="px-2 py-1 rounded-lg bg-bg-surface hover:bg-rose-950/70 text-text-muted hover:text-rose-300 border border-border-default whitespace-nowrap transition-colors cursor-pointer disabled:opacity-40"
                        title={t('dup.purgeOldModelTitle')}
                      >
                        {t('dup.purgeOldModel')}
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
        )}

        {/* ペア縦スクロールリスト領域 */}
        <div className="flex-1 overflow-y-auto overscroll-y-contain p-2.5 sm:p-4 space-y-3 sm:space-y-3.5 custom-scrollbar">
          {isLoading ? (
            <div className="h-64 flex flex-col items-center justify-center gap-2 text-text-muted text-xs">
              <RefreshCw className="w-6 h-6 animate-spin text-emerald-500" />
              <span>{t('dup.scanningPairs')}</span>
            </div>
          ) : pairs.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center gap-2 text-text-muted text-sm">
              <Check className="w-8 h-8 text-emerald-500" />
              <span>{t('dup.noPairs')}</span>
            </div>
          ) : (
            pairs.map((pair, index) => (
              <div
                key={`${pair.fileA.id}_${pair.fileB.id}_${index}`}
                className="bg-bg-sunken border border-border-default rounded-xl p-2.5 sm:p-3 flex flex-col gap-2.5 hover:border-border-strong transition-colors shadow-md min-w-0"
              >
                {/* ペアヘッダー */}
                <div className="flex items-center justify-between gap-2 text-xs pb-1.5 border-b border-border-subtle">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono tabular-nums-ui text-text-muted text-[11px] shrink-0">#{index + 1}</span>
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold truncate tabular-nums-ui ${
                        pair.type === 'exact'
                          ? 'bg-accent-subtle text-accent-text'
                          : pair.type === 'icloud'
                          ? 'bg-purple-500/20 text-purple-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {pair.reason ||
                        (pair.distance === 0
                          ? t('dup.exactMatch')
                          : t('dup.distanceBits', { bits: pair.distance }))}
                    </span>
                  </div>

                  {/* 「重複ではない（無視）」ボタン */}
                  <button
                    type="button"
                    onClick={() => void handleIgnore(index, pair.fileA.id, pair.fileB.id)}
                    className="px-2.5 py-1 rounded bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary text-xs flex items-center gap-1.5 transition-colors border border-border-default whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <EyeOff className="w-3.5 h-3.5 text-text-muted shrink-0" />
                    <span className="sm:hidden">{t('dup.notDuplicateShort')}</span>
                    <span className="hidden sm:inline">{t('dup.notDuplicateFull')}</span>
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
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('dup.zoomCompareTitle')}
            className="fixed inset-0 z-60 bg-black/95 backdrop-blur-md flex flex-col justify-between p-2 sm:p-4 animate-in fade-in duration-150 select-none"
          >
            {/* 上部バー */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-4 bg-bg-surface/90 border border-border-default rounded-xl shrink-0">
              <div className="flex items-center gap-2 sm:gap-3 text-xs flex-wrap min-w-0">
                <span className="font-mono px-2 py-0.5 rounded bg-accent-subtle text-accent-text font-bold border border-accent-border whitespace-nowrap">
                  {isA ? t('dup.viewingA') : t('dup.viewingB')}
                </span>
                <span className="font-mono tabular-nums-ui font-bold text-text-primary truncate max-w-[160px] sm:max-w-[280px]">
                  #{currentFile.id}: {currentFile.filename}
                </span>
                <span className="text-text-muted font-mono tabular-nums-ui">
                  ({currentFile.width} × {currentFile.height} / {(currentFile.file_size / (1024 * 1024)).toFixed(2)} MB)
                </span>
              </div>

              {/* A ⇄ B 切替セグメントコントロール */}
              <div className="flex items-center gap-1 bg-bg-sunken p-1 rounded-lg border border-border-default shrink-0">
                <button
                  type="button"
                  aria-pressed={isA}
                  onClick={() => setInspectSide('A')}
                  className={`px-3 py-1 rounded text-xs font-bold transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                    isA ? 'bg-accent-solid text-white shadow' : 'text-text-muted hover:text-text-primary'
                  }`}
                >
                  {t('dup.imageA')}
                </button>
                <button
                  type="button"
                  aria-pressed={!isA}
                  onClick={() => setInspectSide('B')}
                  className={`px-3 py-1 rounded text-xs font-bold transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                    !isA ? 'bg-accent-solid text-white shadow' : 'text-text-muted hover:text-text-primary'
                  }`}
                >
                  {t('dup.imageB')}
                </button>
              </div>

              <button
                type="button"
                onClick={() => setInspectingPair(null)}
                aria-label={t('tagPreview.close')}
                className="p-1.5 text-text-muted hover:text-text-primary rounded-lg hover:bg-bg-raised transition-colors cursor-pointer shrink-0"
                title={`${t('tagPreview.close')} (Esc)`}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* 中央：同一位置での瞬時切り替えプレビュー */}
            <div
              className="flex-1 flex items-center justify-center p-2 relative overflow-hidden cursor-pointer min-h-0"
              onClick={() => setInspectSide((prev) => (prev === 'A' ? 'B' : 'A'))}
              title={t('dup.toggleHint')}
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
                aria-label={t('dup.showATitle')}
                className={`absolute left-4 top-1/2 -translate-y-1/2 p-3 rounded-full bg-bg-surface/85 hover:bg-accent-solid text-white border border-border-strong transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                  isA ? 'opacity-40 pointer-events-none' : 'opacity-90'
                }`}
                title={t('dup.showATitle')}
              >
                ◀
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setInspectSide('B');
                }}
                aria-label={t('dup.showBTitle')}
                className={`absolute right-4 top-1/2 -translate-y-1/2 p-3 rounded-full bg-bg-surface/85 hover:bg-accent-solid text-white border border-border-strong transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                  !isA ? 'opacity-40 pointer-events-none' : 'opacity-90'
                }`}
                title={t('dup.showBTitle')}
              >
                ▶
              </button>
            </div>

            {/* 下部：その場で選別できるアクションバー */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-6 sm:py-3 bg-bg-surface/90 border border-border-default rounded-xl max-w-4xl mx-auto w-full shrink-0">
              <span className="hidden sm:inline text-[11px] text-text-muted">
                {t('dup.kbdHintPre')}{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-bg-raised text-text-primary border border-border-default font-mono">←</kbd>{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-bg-raised text-text-primary border border-border-default font-mono">→</kbd>{' '}
                <kbd className="px-1.5 py-0.5 rounded bg-bg-raised text-text-primary border border-border-default font-mono">Space</kbd>{' '}
                {t('dup.kbdHintPost')}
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
                  {t('dup.keepCurrentAndMerge', { side: isA ? 'A' : 'B' })}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    void handleIgnore(pairIndex, pair.fileA.id, pair.fileB.id);
                    setInspectingPair(null);
                  }}
                  className="px-3 py-2 bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary text-xs rounded-lg flex items-center gap-1 border border-border-default transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <EyeOff className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">{t('dup.notDuplicateShort')}</span>
                  <span className="hidden sm:inline">{t('dup.notDuplicateFull')}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
