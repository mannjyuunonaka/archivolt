import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Layers,
  Crown,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  ArrowDownUp,
  Clock,
  X,
  Trash2,
  Unlink,
  Check,
  AlertCircle,
  GripVertical,
  LayoutGrid,
  Square,
  Maximize2,
} from 'lucide-react';
import type { MediaFileItem } from '../types.ts';
import { formatBytes } from './VirtualMediaGrid.tsx';
import { useDragAutoScroll } from '../hooks/useDragAutoScroll.ts';
import {
  getStackCache,
  setStackCache,
  invalidateStackCache,
  saveStackReorderDebounced,
  flushStackReorder,
} from '../utils/stackCache.ts';
import { useI18n } from '../i18n/index.ts';

interface StackManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetFile: MediaFileItem | null;
  onStackUpdated: (stackId: number, updatedFiles: MediaFileItem[]) => void;
  onStackDissolved: (stackId: number) => void;
  onSelectFile?: (file: MediaFileItem) => void;
}

export const StackManagerModal: React.FC<StackManagerModalProps> = ({
  isOpen,
  onClose,
  targetFile,
  onStackUpdated,
  onStackDissolved,
  onSelectFile,
}) => {
  const { t, intlLocale } = useI18n();
  const [stackFiles, setStackFiles] = useState<MediaFileItem[]>([]);
  const stackFilesRef = useRef<MediaFileItem[]>([]);
  useEffect(() => {
    stackFilesRef.current = stackFiles;
  }, [stackFiles]);

  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [draggedFileId, setDraggedFileId] = useState<number | null>(null);
  const [dragOverFileId, setDragOverFileId] = useState<number | null>(null);
  // 表示形式: 'single' (大きめの縦スクロール1列) または 'grid' (2〜3列カード)
  const [viewLayout, setViewLayout] = useState<'single' | 'grid'>('single');

  // ドラッグ操作時の上下端オートスクロール ＆ マウスホイールスクロール
  const isDragging = draggedFileId !== null;
  const { containerRef: scrollContainerRef, checkAutoScroll } =
    useDragAutoScroll<HTMLDivElement>(isDragging, { edgeThreshold: 70, maxSpeed: 18 });

  const stackId = targetFile?.stack_id;

  const handleClose = useCallback(() => {
    if (stackId) {
      void flushStackReorder(stackId);
    }
    onClose();
  }, [stackId, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, handleClose]);

  // スタック内メディア一覧の取得
  const fetchStackFiles = useCallback(async () => {
    if (!stackId) return;
    const cached = getStackCache(stackId);
    if (cached) {
      setStackFiles(cached);
      stackFilesRef.current = cached;
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/stacks/${stackId}/files`);
      if (!res.ok) throw new Error(t('stackMgr.fetchFailed'));
      const data = await res.json();
      const files = data.files || [];
      setStackFiles(files);
      stackFilesRef.current = files;
      setStackCache(stackId, files);
    } catch (err) {
      console.error('[StackManagerModal] fetch error:', err);
      setError(String(err));
    } finally {
      setIsLoading(false);
    }
  }, [stackId, t]);

  useEffect(() => {
    if (isOpen && stackId) {
      void fetchStackFiles();
    } else {
      setStackFiles([]);
      stackFilesRef.current = [];
      setError(null);
    }
  }, [isOpen, stackId, fetchStackFiles]);

  if (!isOpen || !stackId) return null;

  // 前後順序の移動 (fileId基準: 連打時のクロージャ古化・インデックス不整合を完全排除)
  const handleMoveOrderItem = (fileId: number, direction: 'prev' | 'next') => {
    if (!stackId) return;
    const currentList = [...stackFilesRef.current];
    const fromIdx = currentList.findIndex((f) => f.id === fileId);
    if (fromIdx === -1) return;
    const toIdx = direction === 'prev' ? fromIdx - 1 : fromIdx + 1;
    if (toIdx < 0 || toIdx >= currentList.length) return;

    const [moved] = currentList.splice(fromIdx, 1);
    currentList.splice(toIdx, 0, moved);

    // 0ms Optimistic UI & キャッシュ同期
    stackFilesRef.current = currentList;
    setStackCache(stackId, currentList);
    setStackFiles(currentList);

    // デバウンス保存 (連打時は停止後に最新の順序を1回だけ保存)
    saveStackReorderDebounced(
      stackId,
      currentList.map((f) => f.id),
      (savedFiles) => {
        onStackUpdated(stackId, savedFiles);
      }
    );
  };

  // 一括並べ替え＆自動即時保存
  const handleSortAndSave = async (
    sortType: 'reverse' | 'name_asc' | 'name_desc' | 'date_asc' | 'date_desc'
  ) => {
    if (stackFiles.length < 2) return;
    const sorted = [...stackFilesRef.current];

    if (sortType === 'reverse') {
      sorted.reverse();
    } else if (sortType === 'name_asc') {
      sorted.sort((a, b) =>
        (a.filename || '').localeCompare(b.filename || '', intlLocale, {
          numeric: true,
          sensitivity: 'base',
        })
      );
    } else if (sortType === 'name_desc') {
      sorted.sort((a, b) =>
        (b.filename || '').localeCompare(a.filename || '', intlLocale, {
          numeric: true,
          sensitivity: 'base',
        })
      );
    } else if (sortType === 'date_asc') {
      sorted.sort((a, b) => {
        const timeA = new Date(a.taken_at || a.created_at || a.mtime || 0).getTime();
        const timeB = new Date(b.taken_at || b.created_at || b.mtime || 0).getTime();
        if (timeA !== timeB) return timeA - timeB;
        return (a.filename || '').localeCompare(b.filename || '', intlLocale, { numeric: true });
      });
    } else if (sortType === 'date_desc') {
      sorted.sort((a, b) => {
        const timeA = new Date(a.taken_at || a.created_at || a.mtime || 0).getTime();
        const timeB = new Date(b.taken_at || b.created_at || b.mtime || 0).getTime();
        if (timeA !== timeB) return timeB - timeA;
        return (b.filename || '').localeCompare(a.filename || '', intlLocale, { numeric: true });
      });
    }

    // カバー画像が消えないよう、もしカバー指定が外れたら先頭をカバーに
    const hasCover = sorted.some((f) => Boolean(f.is_stack_cover));
    if (!hasCover && sorted.length > 0) {
      sorted[0] = { ...sorted[0], is_stack_cover: 1 };
    }

    // 0ms Optimistic UI 更新
    stackFilesRef.current = sorted;
    setStackCache(stackId, sorted);
    setStackFiles(sorted);

    saveStackReorderDebounced(
      stackId,
      sorted.map((f) => f.id),
      (savedFiles) => {
        onStackUpdated(stackId, savedFiles);
      }
    );
  };

  // 代表カバー画像の設定
  const handleSetCover = async (fileId: number) => {
    const updated = stackFilesRef.current.map((f) => ({
      ...f,
      is_stack_cover: f.id === fileId ? 1 : 0,
    }));
    stackFilesRef.current = updated;
    setStackCache(stackId, updated);
    setStackFiles(updated);

    try {
      const res = await fetch(`/api/stacks/${stackId}/cover`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ coverFileId: fileId }),
      });
      if (!res.ok) throw new Error(t('stackMgr.coverFailed'));
      const data = await res.json();
      if (data.files) {
        setStackFiles(data.files);
        stackFilesRef.current = data.files;
        setStackCache(stackId, data.files);
        onStackUpdated(stackId, data.files);
      }
    } catch (err) {
      console.error('[StackManagerModal] setCover error:', err);
      setError(String(err));
    }
  };

  // スタックから1枚除外
  const handleRemoveFromStack = async (fileId: number) => {
    if (stackFiles.length <= 2) {
      if (!confirm(t('stackMgr.removeConfirmLast'))) {
        return;
      }
    }

    // Optimistic UI
    const updated = stackFiles.filter((f) => f.id !== fileId);
    setStackFiles(updated);

    try {
      const res = await fetch(`/api/stacks/${stackId}/files/${fileId}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(t('stackMgr.removeFailed'));
      const data = await res.json();
      if (!data.files || data.files.length <= 1) {
        invalidateStackCache(stackId);
        onStackDissolved(stackId);
        onClose();
      } else {
        setStackFiles(data.files);
        setStackCache(stackId, data.files);
        onStackUpdated(stackId, data.files);
      }
    } catch (err) {
      console.error('[StackManagerModal] removeFromStack error:', err);
      setError(String(err));
      void fetchStackFiles();
    }
  };

  // スタックの解散（全解除）
  const handleDissolveStack = async () => {
    if (!confirm(t('stackMgr.dissolveConfirm', { count: stackFiles.length }))) {
      return;
    }
    try {
      const res = await fetch(`/api/stacks/${stackId}`, {
        method: 'DELETE',
      });
      if (!res.ok) throw new Error(t('stackMgr.dissolveFailed'));
      invalidateStackCache(stackId);
      onStackDissolved(stackId);
      onClose();
    } catch (err) {
      console.error('[StackManagerModal] dissolveStack error:', err);
      setError(String(err));
    }
  };

  // ドラッグ＆ドロップ (ID基準)
  const handleDragStart = (e: React.DragEvent, fileId: number) => {
    setDraggedFileId(fileId);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(fileId));
  };

  const handleDragOver = (e: React.DragEvent, fileId: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverFileId !== fileId) {
      setDragOverFileId(fileId);
    }
  };

  const handleDrop = (e: React.DragEvent, toId: number) => {
    e.preventDefault();
    if (draggedFileId === null || draggedFileId === toId || !stackId) {
      setDraggedFileId(null);
      setDragOverFileId(null);
      return;
    }
    const currentList = [...stackFilesRef.current];
    const fromIdx = currentList.findIndex((f) => f.id === draggedFileId);
    const toIdx = currentList.findIndex((f) => f.id === toId);
    if (fromIdx !== -1 && toIdx !== -1) {
      const [moved] = currentList.splice(fromIdx, 1);
      currentList.splice(toIdx, 0, moved);

      stackFilesRef.current = currentList;
      setStackCache(stackId, currentList);
      setStackFiles(currentList);

      saveStackReorderDebounced(
        stackId,
        currentList.map((f) => f.id),
        (savedFiles) => {
          onStackUpdated(stackId, savedFiles);
        }
      );
    }
    setDraggedFileId(null);
    setDragOverFileId(null);
  };

  return (
    <div
      className="fixed inset-0 z-[65] flex items-center justify-center p-2 sm:p-5 bg-black/80 backdrop-blur-md"
      onClick={handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="stack-manager-title"
        className="w-full max-w-4xl max-h-[92vh] bg-bg-surface border border-border-default rounded-2xl shadow-2xl flex flex-col overflow-hidden text-text-primary animate-in fade-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-border-subtle flex items-center justify-between gap-3 bg-bg-sunken">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div>
              <h2 id="stack-manager-title" className="text-sm sm:text-base font-bold text-text-primary flex items-center gap-2">
                <span>{t('stackMgr.title')}</span>
                <span className="px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 text-xs font-semibold tabular-nums-ui">
                  {t('stackMgr.countBadge', { count: stackFiles.length })}
                </span>
              </h2>
              <p className="text-[11px] text-text-muted mt-0.5">
                {t('stackMgr.subtitle')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* 1列縦スクロール / 2列カード 切り替え */}
            <div className="flex items-center p-0.5 rounded-lg bg-bg-canvas border border-border-default text-xs">
              <button
                type="button"
                aria-pressed={viewLayout === 'single'}
                onClick={() => setViewLayout('single')}
                className={`px-2.5 py-1 rounded-md flex items-center gap-1.5 transition-colors cursor-pointer ${
                  viewLayout === 'single'
                    ? 'bg-indigo-600 text-white font-bold shadow-xs'
                    : 'text-text-muted hover:text-text-primary'
                }`}
                title={t('stackMgr.layoutSingleTitle')}
              >
                <Square className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('stackMgr.layoutSingle')}</span>
              </button>
              <button
                type="button"
                aria-pressed={viewLayout === 'grid'}
                onClick={() => setViewLayout('grid')}
                className={`px-2.5 py-1 rounded-md flex items-center gap-1.5 transition-colors cursor-pointer ${
                  viewLayout === 'grid'
                    ? 'bg-indigo-600 text-white font-bold shadow-xs'
                    : 'text-text-muted hover:text-text-primary'
                }`}
                title={t('stackMgr.layoutGridTitle')}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{t('stackMgr.layoutGrid')}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleClose}
              aria-label={t('common.close')}
              className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-raised transition-colors cursor-pointer"
              title={`${t('tagPreview.close')} (Esc)`}
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* 一括並べ替えツールバー (ワンクリックで即時保存) */}
        <div className="px-5 py-2.5 bg-bg-sunken/70 border-b border-border-subtle flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[11px] text-text-muted font-semibold mr-1 flex items-center gap-1">
              <ArrowDownUp className="w-3.5 h-3.5 text-indigo-400" />
              <span>{t('stackMgr.batchSortLabel')}</span>
            </span>

            {/* 1. 逆順反転 */}
            <button
              type="button"
              onClick={() => void handleSortAndSave('reverse')}
              className="px-2.5 py-1 rounded-lg bg-bg-raised hover:bg-indigo-600/30 hover:border-indigo-500/50 border border-border-default text-text-secondary hover:text-text-primary text-xs font-medium flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer shadow-xs"
              title={t('stackMgr.reverseTitle')}
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-indigo-400" />
              <span>{t('stackMgr.reverseBtn')}</span>
            </button>

            {/* 2. ファイル名自然順 (昇順 1→2→10) */}
            <button
              type="button"
              onClick={() => void handleSortAndSave('name_asc')}
              className="px-2.5 py-1 rounded-lg bg-bg-raised hover:bg-indigo-600/30 hover:border-indigo-500/50 border border-border-default text-text-secondary hover:text-text-primary text-xs font-medium flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer shadow-xs"
              title={t('stackMgr.nameAscTitle')}
            >
              <span>{t('stackMgr.nameAscBtn')}</span>
            </button>

            {/* 3. 古い順 (登録・作成順) */}
            <button
              type="button"
              onClick={() => void handleSortAndSave('date_asc')}
              className="px-2.5 py-1 rounded-lg bg-bg-raised hover:bg-indigo-600/30 hover:border-indigo-500/50 border border-border-default text-text-secondary hover:text-text-primary text-xs font-medium flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer shadow-xs"
              title={t('stackMgr.dateAscTitle')}
            >
              <Clock className="w-3.5 h-3.5 text-amber-400" />
              <span>{t('stackMgr.dateAscBtn')}</span>
            </button>

            {/* 4. 新しい順 */}
            <button
              type="button"
              onClick={() => void handleSortAndSave('date_desc')}
              className="px-2.5 py-1 rounded-lg bg-bg-raised hover:bg-indigo-600/30 hover:border-indigo-500/50 border border-border-default text-text-secondary hover:text-text-primary text-xs font-medium flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer shadow-xs"
              title={t('stackMgr.dateDescTitle')}
            >
              <span>{t('stackMgr.dateDescBtn')}</span>
            </button>
          </div>

          <div className="text-[11px] text-text-muted hidden sm:block">
            {t('stackMgr.autoSavedHint')}
          </div>
        </div>

        {/* Error Alert */}
        {error && (
          <div className="mx-5 mt-3 p-3 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Content: 縦スクロール形式の画像カード一覧 (上下端オートスクロール・ホイール対応) */}
        <div
          ref={scrollContainerRef}
          onDragOver={(e) => {
            checkAutoScroll(e.clientX, e.clientY);
          }}
          className="flex-1 overflow-y-auto overscroll-y-contain p-3 sm:p-5 custom-scrollbar bg-bg-canvas"
        >
          {isLoading && stackFiles.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center text-text-muted text-xs gap-2">
              <div className="w-6 h-6 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
              <span>{t('stackMgr.loading')}</span>
            </div>
          ) : stackFiles.length === 0 ? (
            <div className="py-16 text-center text-text-muted text-xs">
              {t('stackMgr.empty')}
            </div>
          ) : (
            <div
              className={
                viewLayout === 'single'
                  ? 'flex flex-col gap-4 max-w-2xl mx-auto'
                  : 'grid grid-cols-1 sm:grid-cols-2 gap-3.5'
              }
            >
              {stackFiles.map((file, idx) => {
                const isCover = Boolean(file.is_stack_cover);
                const thumbUrl = file.thumbnail_path
                  ? `/thumbnails/${file.thumbnail_path.replace(/\\/g, '/')}`
                  : `/media/${file.relative_path.replace(/\\/g, '/')}`;

                const isDraggingThis = draggedFileId === file.id;
                const isDragOverThis = dragOverFileId === file.id;

                return (
                  <div
                    key={file.id}
                    draggable
                    onDragStart={(e) => handleDragStart(e, file.id)}
                    onDragOver={(e) => {
                      checkAutoScroll(e.clientX, e.clientY);
                      handleDragOver(e, file.id);
                    }}
                    onDrop={(e) => handleDrop(e, file.id)}
                    onDragEnd={() => {
                      setDraggedFileId(null);
                      setDragOverFileId(null);
                    }}
                    className={`group relative rounded-xl border overflow-hidden flex flex-col bg-bg-surface transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                      isDraggingThis
                        ? 'opacity-35 border-dashed border-indigo-400'
                        : isDragOverThis
                        ? 'border-indigo-500 ring-2 ring-indigo-500/60 shadow-xl translate-y-0.5'
                        : isCover
                        ? 'border-indigo-500/60 ring-1 ring-indigo-500/40 shadow-md'
                        : 'border-border-default hover:border-border-strong shadow'
                    }`}
                  >
                    {/* Main Image Display Box */}
                    <div
                      className={`relative w-full bg-black/75 flex items-center justify-center overflow-hidden cursor-pointer select-none ${
                        viewLayout === 'single'
                          ? 'h-[280px] sm:h-[360px]'
                          : 'h-[200px] sm:h-[240px]'
                      }`}
                      onClick={() => onSelectFile?.(file)}
                      title={t('stackMgr.zoomTitle')}
                    >
                      <img
                        src={thumbUrl}
                        alt={file.filename}
                        className="w-full h-full object-contain group-hover:scale-[1.01] transition-transform duration-150"
                        loading="lazy"
                      />

                      {/* Top-Left: Page Number Badge & Drag Grip */}
                      <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/75 backdrop-blur-md border border-white/20 text-white shadow-md z-10 tabular-nums-ui">
                        <GripVertical className="w-3.5 h-3.5 text-text-muted group-hover:text-white cursor-grab active:cursor-grabbing" />
                        <span className="text-xs font-mono font-bold">
                          #{idx + 1}
                        </span>
                        <span className="text-[10px] text-text-muted">
                          ({idx + 1}/{stackFiles.length})
                        </span>
                      </div>

                      {/* Top-Right: Cover Badge & Remove from Stack */}
                      <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 z-10">
                        {isCover && (
                          <div className="px-2.5 py-1 rounded-lg bg-amber-500/90 text-amber-950 font-bold text-xs flex items-center gap-1 shadow-md">
                            <Crown className="w-3.5 h-3.5 fill-amber-950" />
                            <span>{t('lightbox.coverBadge')}</span>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleRemoveFromStack(file.id);
                          }}
                          aria-label={t('stackMgr.unstackTitle')}
                          className="p-1.5 rounded-lg bg-black/70 hover:bg-rose-600/90 text-text-muted hover:text-white border border-white/15 backdrop-blur-md transition-colors cursor-pointer"
                          title={t('stackMgr.unstackTitle')}
                        >
                          <Unlink className="w-4 h-4" />
                        </button>
                      </div>

                      {/* ★ Bottom-Left: 画像自体の移動ボタン [← 前へ] [次へ →] ★ */}
                      <div
                        className="absolute bottom-2.5 left-2.5 flex items-center gap-1.5 z-10"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveOrderItem(file.id, 'prev')}
                          className={`px-2.5 py-1.5 rounded-lg flex items-center gap-1 text-xs font-bold border backdrop-blur-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-md cursor-pointer ${
                            idx === 0
                              ? 'bg-black/40 text-text-muted border-white/5 cursor-not-allowed opacity-40'
                              : 'bg-black/80 hover:bg-indigo-600 text-white border-white/20 hover:border-indigo-400 active:scale-95'
                          }`}
                          title={t('stackMgr.prevTitle')}
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                          <span className="text-[11px]">{t('lightbox.prev')}</span>
                        </button>

                        <button
                          type="button"
                          disabled={idx === stackFiles.length - 1}
                          onClick={() => handleMoveOrderItem(file.id, 'next')}
                          className={`px-2.5 py-1.5 rounded-lg flex items-center gap-1 text-xs font-bold border backdrop-blur-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-md cursor-pointer ${
                            idx === stackFiles.length - 1
                              ? 'bg-black/40 text-text-muted border-white/5 cursor-not-allowed opacity-40'
                              : 'bg-black/80 hover:bg-indigo-600 text-white border-white/20 hover:border-indigo-400 active:scale-95'
                          }`}
                          title={t('stackMgr.nextTitle')}
                        >
                          <span className="text-[11px]">{t('lightbox.next')}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Bottom-Right: 代表カバーにするボタン */}
                      <div
                        className="absolute bottom-2.5 right-2.5 z-10"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {!isCover ? (
                          <button
                            type="button"
                            onClick={() => void handleSetCover(file.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-black/80 hover:bg-amber-500/25 text-text-primary hover:text-amber-300 border border-white/20 hover:border-amber-500/40 text-xs font-semibold flex items-center gap-1.5 backdrop-blur-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer shadow-md active:scale-95"
                            title={t('stackMgr.setCoverTitle')}
                          >
                            <Crown className="w-3.5 h-3.5 text-amber-400" />
                            <span>{t('stackMgr.setCoverBtn')}</span>
                          </button>
                        ) : (
                          <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/40 text-xs font-bold flex items-center gap-1 backdrop-blur-md">
                            <Check className="w-3.5 h-3.5" />
                            <span>{t('stackMgr.coverShort')}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Bottom Metadata Bar */}
                    <div className="px-3.5 py-2.5 bg-bg-sunken border-t border-border-subtle flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="font-semibold text-text-primary truncate" title={file.filename}>
                          {file.filename}
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-text-muted mt-0.5 tabular-nums-ui">
                          <span>
                            {file.width && file.height ? `${file.width} × ${file.height}` : file.ext.toUpperCase()}
                          </span>
                          <span>•</span>
                          <span>{formatBytes(file.file_size)}</span>
                          {file.tags && file.tags.length > 0 && (
                            <>
                              <span>•</span>
                              <span className="truncate max-w-[150px] sm:max-w-[240px]">
                                {file.tags.map((t) => `#${t.name}`).join(' ')}
                              </span>
                            </>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => onSelectFile?.(file)}
                        aria-label={t('stackMgr.lightboxPreviewTitle')}
                        className="p-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-text-muted hover:text-text-primary transition-colors shrink-0 cursor-pointer"
                        title={t('stackMgr.lightboxPreviewTitle')}
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3 border-t border-border-subtle bg-bg-sunken flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => void handleDissolveStack()}
            className="px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 hover:text-rose-200 border border-rose-500/30 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            title={t('stackMgr.dissolveTitle')}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t('stackMgr.dissolveBtn')}</span>
          </button>

          <div className="flex items-center gap-2">
            {stackFiles.length > 0 && !stackFiles[0]?.is_stack_cover && (
              <button
                type="button"
                onClick={() => void handleSetCover(stackFiles[0].id)}
                className="px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                title={t('stackMgr.setFirstCoverTitle')}
              >
                <Crown className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('stackMgr.setFirstCoverBtn')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleClose}
              className="px-5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
            >
              {t('stackMgr.done')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
