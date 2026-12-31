import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  AlertTriangle,
  Check,
  Trash2,
  ArrowRight,
  X,
  RefreshCw,
  Search,
  Image as ImageIcon,
  CheckCheck,
} from 'lucide-react';
import type { TagItem } from '../types.ts';
import { getClientErrorMessage } from '../types.ts';
import { useI18n } from '../i18n/index.ts';

interface GhostItem {
  id: number;
  filename: string;
  original_name?: string | null;
  file_path?: string | null;
  relative_path?: string | null;
  thumbnail_path?: string | null;
  content_hash?: string | null;
  file_hash?: string | null;
  file_size?: number;
  created_at?: string;
  tags: TagItem[];
}

interface ValidFileItem {
  id: number;
  filename: string;
  original_name?: string | null;
  thumbnail_path?: string | null;
  content_hash?: string | null;
  file_hash?: string | null;
  file_size?: number;
  created_at?: string;
}

export interface GhostRecordResolverModalProps {
  isOpen: boolean;
  onClose: () => void;
  onResolved?: () => void | Promise<void>;
}

export const GhostRecordResolverModal: React.FC<GhostRecordResolverModalProps> = ({
  isOpen,
  onClose,
  onResolved,
}) => {
  const { t } = useI18n();
  const [ghosts, setGhosts] = useState<GhostItem[]>([]);
  const [validFiles, setValidFiles] = useState<ValidFileItem[]>([]);
  const [selectedGhost, setSelectedGhost] = useState<GhostItem | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<ValidFileItem | null>(null);
  const [searchTargetQuery, setSearchTargetQuery] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isValidFilesLoading, setIsValidFilesLoading] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 実体ファイルの検索・一覧取得（初期時は空クエリで最新150件を高速取得）
  const loadValidFiles = useCallback(async (query: string = '') => {
    setIsValidFilesLoading(true);
    try {
      const res = await fetch(`/api/system/search-valid-files?q=${encodeURIComponent(query.trim())}`);
      if (!res.ok) {
        let errText = `HTTP ${res.status}`;
        try {
          const errJson = await res.json();
          if (errJson.error) errText += ` (${errJson.error})`;
        } catch {}
        throw new Error(errText);
      }
      const data = await res.json();
      setValidFiles(data.files || []);
    } catch (e) {
      console.error('[GhostManual] Failed to load valid files:', e);
    } finally {
      setIsValidFilesLoading(false);
    }
  }, []);

  // ゴースト一覧の走査・取得
  const fetchGhosts = useCallback(async () => {
    setIsLoading(true);
    setFeedbackMsg(null);
    try {
      const res = await fetch('/api/system/ghost-manual-data');
      if (!res.ok) {
        let errText = `HTTP ${res.status}`;
        try {
          const errJson = await res.json();
          if (errJson.error) errText += ` (${errJson.error})`;
        } catch {}
        throw new Error(errText);
      }
      const data = await res.json();
      setGhosts(data.ghosts || []);
      // もしvalidFilesがまだ空なら初期補完
      if (data.validFiles && data.validFiles.length > 0) {
        setValidFiles((prev) => (prev.length === 0 ? data.validFiles : prev));
      }
    } catch (e: unknown) {
      console.error('[GhostManual] Failed to load ghost data:', e);
      setFeedbackMsg({
        type: 'error',
        text: t('ghost.fetchFailed', { error: getClientErrorMessage(e) }),
      });
    } finally {
      setIsLoading(false);
    }
  }, [t]);

  // モーダルオープン時または再スキャン時の全データ初期化
  const handleFullRefresh = useCallback(() => {
    setSelectedGhost(null);
    setSelectedTarget(null);
    setSearchTargetQuery('');
    fetchGhosts();
    loadValidFiles('');
  }, [fetchGhosts, loadValidFiles]);

  useEffect(() => {
    if (isOpen) {
      handleFullRefresh();
    }
  }, [isOpen, handleFullRefresh]);

  // Escキーで閉じる（処理中は誤閉鎖防止）
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isProcessing) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, isProcessing, onClose]);

  // 右側の実体ファイル検索（デバウンス & 即時リセット）
  const handleSearchChange = (val: string) => {
    setSearchTargetQuery(val);
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
    }
    if (!val.trim()) {
      // 空白時は即座に最新150件へ復帰
      loadValidFiles('');
      return;
    }
    searchTimerRef.current = setTimeout(() => {
      loadValidFiles(val);
    }, 250);
  };

  const handleClearSearch = () => {
    setSearchTargetQuery('');
    if (searchTimerRef.current) {
      clearTimeout(searchTimerRef.current);
    }
    loadValidFiles('');
  };

  // 統合 or 削除の実行
  const handleExecute = async (action: 'merge' | 'delete_only') => {
    if (!selectedGhost) return;
    if (action === 'merge' && !selectedTarget) return;

    const ghostId = selectedGhost.id;
    const targetId = selectedTarget?.id;
    const ghostName = selectedGhost.filename;
    const targetName = selectedTarget?.filename;

    setIsProcessing(true);
    setFeedbackMsg(null);

    try {
      const res = await fetch('/api/system/resolve-ghost-manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          ghostId,
          targetFileId: targetId,
        }),
      });

      if (!res.ok) {
        let errText = `HTTP ${res.status}`;
        try {
          const errJson = await res.json();
          if (errJson.error) errText += ` (${errJson.error})`;
        } catch {}
        throw new Error(errText);
      }
      const data = await res.json();

      if (data.success) {
        // 処理済みゴーストを一覧から除外
        setGhosts((prev) => prev.filter((g) => g.id !== ghostId));
        setSelectedGhost(null);
        setSelectedTarget(null);

        if (action === 'merge') {
          setFeedbackMsg({
            type: 'success',
            text: t('ghost.mergedSuccess', {
              ghostId,
              ghostName,
              targetId: targetId ?? '',
              targetName: targetName ?? '',
            }),
          });
        } else {
          setFeedbackMsg({
            type: 'success',
            text: t('ghost.deletedSuccess', { ghostId, ghostName }),
          });
        }

        // 親コンポーネント（TagManagerView）のタグ一覧・統計を再同期
        if (onResolved) {
          try {
            await onResolved();
          } catch (err) {
            console.error('[GhostManual] onResolved callback failed:', err);
          }
        }
      } else {
        throw new Error(data.error || t('ghost.unknownError'));
      }
    } catch (e: unknown) {
      console.error('[GhostManual] Execute failed:', e);
      setFeedbackMsg({
        type: 'error',
        text: t('ghost.actionFailed', { error: getClientErrorMessage(e) }),
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const getThumbUrl = (file: ValidFileItem) => {
    if (file.thumbnail_path) {
      return file.thumbnail_path.startsWith('/') || file.thumbnail_path.startsWith('http')
        ? file.thumbnail_path
        : `/thumbnails/${file.thumbnail_path}`;
    }
    if (file.content_hash) {
      return `/thumbnails/${file.content_hash}.webp`;
    }
    if (file.file_hash) {
      return `/thumbnails/${file.file_hash}.webp`;
    }
    return `/api/media/${file.id}/preview`;
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isProcessing) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ghost-resolver-title"
        className="bg-bg-surface border border-border-default w-full max-w-5xl h-[88vh] rounded-2xl flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
      >
        {/* ヘッダー */}
        <div className="flex items-center justify-between px-6 py-3.5 border-b border-border-subtle bg-bg-sunken shrink-0">
          <div className="flex items-center gap-2.5 text-amber-400 font-semibold text-base">
            <AlertTriangle className="w-5 h-5 text-amber-400" />
            <h2 id="ghost-resolver-title" className="text-text-primary font-bold">
              {t('ghost.title')}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleFullRefresh}
              disabled={isLoading || isProcessing}
              title={t('ghost.rescanTitle')}
              className="px-2.5 py-1.5 hover:bg-bg-raised rounded-lg text-text-muted hover:text-text-primary text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              <span>{t('dup.rescan')}</span>
            </button>
            <button
              type="button"
              disabled={isProcessing}
              onClick={onClose}
              aria-label={t('common.close')}
              className="p-1.5 hover:bg-bg-raised rounded-lg text-text-muted hover:text-text-primary transition-colors cursor-pointer disabled:opacity-50"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* トースト・フィードバックバー */}
        {feedbackMsg && (
          <div
            className={`px-6 py-2 text-xs flex items-center justify-between border-b ${
              feedbackMsg.type === 'success'
                ? 'bg-emerald-950/70 border-emerald-800/60 text-emerald-300'
                : 'bg-red-950/70 border-red-800/60 text-red-300'
            }`}
          >
            <div className="flex items-center gap-1.5">
              {feedbackMsg.type === 'success' ? (
                <CheckCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
              )}
              <span>{feedbackMsg.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedbackMsg(null)}
              aria-label={t('common.close')}
              className="text-text-muted hover:text-text-primary ml-2 text-xs cursor-pointer"
            >
              ×
            </button>
          </div>
        )}

        {/* メイン 2 カラムエリア */}
        <div className="flex-1 grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-border-subtle overflow-hidden min-h-0">
          {/* 左カラム: 実体なしゴースト一覧 */}
          <div className="flex flex-col h-full overflow-hidden bg-bg-surface">
            <div className="px-4 py-2.5 bg-bg-sunken border-b border-border-subtle flex items-center justify-between shrink-0">
              <span className="text-xs font-semibold text-rose-400 tabular-nums-ui">
                {t('ghost.step1Heading', { count: ghosts.length })}
              </span>
              <span className="text-[11px] text-text-muted">{t('ghost.clickToSelect')}</span>
            </div>
            <div className="flex-1 overflow-y-auto overscroll-y-contain p-3 space-y-2 custom-scrollbar">
              {isLoading && ghosts.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-text-muted text-xs gap-2">
                  <RefreshCw className="w-5 h-5 animate-spin text-amber-500" />
                  <span>{t('ghost.scanning')}</span>
                </div>
              ) : ghosts.length === 0 ? (
                <div className="text-center py-16 text-text-muted text-xs">
                  {t('ghost.empty')}
                </div>
              ) : (
                ghosts.map((ghost) => {
                  const isSelected = selectedGhost?.id === ghost.id;
                  return (
                    <div
                      key={ghost.id}
                      onClick={() => setSelectedGhost(ghost)}
                      className={`p-3 rounded-lg border cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                        isSelected
                          ? 'bg-rose-950/40 border-rose-500 text-text-primary shadow-lg ring-1 ring-rose-500/50'
                          : 'bg-bg-sunken border-border-default hover:border-border-strong text-text-secondary'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-mono tabular-nums-ui font-bold text-rose-400">
                          ID: #{ghost.id}
                        </span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-900/40 text-rose-300 border border-rose-800/50 font-medium">
                          {t('ghost.missingBadge')}
                        </span>
                      </div>
                      <div className="text-xs font-mono truncate mt-1 text-text-primary" title={ghost.filename}>
                        {ghost.filename}
                      </div>
                      {ghost.original_name && ghost.original_name !== ghost.filename && (
                        <div className="text-[11px] text-text-muted truncate mt-0.5 font-sans" title={ghost.original_name}>
                          {t('ghost.origNamePrefix', { name: ghost.original_name })}
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1 mt-2">
                        {ghost.tags && ghost.tags.length > 0 ? (
                          ghost.tags.map((tagItem) => (
                            <span
                              key={tagItem.id}
                              style={
                                tagItem.color
                                  ? {
                                      backgroundColor: `${tagItem.color}25`,
                                      borderColor: `${tagItem.color}55`,
                                      color: tagItem.color,
                                    }
                                  : undefined
                              }
                              className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30"
                            >
                              #{tagItem.name}
                            </span>
                          ))
                        ) : (
                          <span className="text-[10px] text-text-muted">{t('dup.noTags')}</span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* 右カラム: 統合先の実体ファイル一覧 */}
          <div className="flex flex-col h-full overflow-hidden bg-bg-surface">
            <div className="px-4 py-2 bg-bg-sunken border-b border-border-subtle flex items-center justify-between gap-3 shrink-0">
              <span className="text-xs font-semibold text-emerald-400 shrink-0 tabular-nums-ui">
                {t('ghost.step2Heading', { count: validFiles.length })}
              </span>
              <div className="relative flex-1 max-w-[240px]">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2.5 text-text-muted pointer-events-none" />
                <input
                  type="text"
                  aria-label={t('ghost.searchPlaceholder')}
                  placeholder={t('ghost.searchPlaceholder')}
                  value={searchTargetQuery}
                  onChange={(e) => handleSearchChange(e.target.value)}
                  className="w-full bg-bg-canvas border border-border-input rounded-md pl-8 pr-7 py-1 text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid"
                />
                {isValidFilesLoading ? (
                  <RefreshCw className="w-3.5 h-3.5 absolute right-2.5 top-2.5 text-text-muted animate-spin pointer-events-none" />
                ) : searchTargetQuery ? (
                  <button
                    type="button"
                    onClick={handleClearSearch}
                    aria-label={t('ghost.clearSearch')}
                    className="absolute right-2 top-2 p-0.5 text-text-muted hover:text-text-primary rounded hover:bg-bg-raised transition-colors cursor-pointer"
                    title={t('ghost.clearSearch')}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : null}
              </div>
            </div>
            <div className="flex-1 overflow-y-auto overscroll-y-contain p-3 space-y-2 custom-scrollbar">
              {isValidFilesLoading && validFiles.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-text-muted text-xs gap-2">
                  <RefreshCw className="w-5 h-5 animate-spin text-emerald-500" />
                  <span>{t('ghost.loadingValid')}</span>
                </div>
              ) : validFiles.length === 0 ? (
                <div className="text-center py-16 text-text-muted text-xs">
                  {searchTargetQuery ? t('ghost.noValidMatch') : t('ghost.noValidFiles')}
                </div>
              ) : (
                validFiles.map((file) => {
                  const isSelected = selectedTarget?.id === file.id;
                  const thumbUrl = getThumbUrl(file);

                  return (
                    <div
                      key={file.id}
                      onClick={() => setSelectedTarget(file)}
                      className={`p-2.5 rounded-lg border cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] flex items-center gap-3 ${
                        isSelected
                          ? 'bg-accent-subtle border-accent-border text-text-primary shadow-lg ring-1 ring-accent-border'
                          : 'bg-bg-sunken border-border-default hover:border-border-strong text-text-secondary'
                      }`}
                    >
                      <div className="w-12 h-12 rounded bg-bg-canvas border border-border-subtle overflow-hidden shrink-0 flex items-center justify-center relative">
                        <img
                          src={thumbUrl}
                          alt=""
                          loading="lazy"
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            const target = e.currentTarget;
                            if (!target.dataset.triedFallback) {
                              target.dataset.triedFallback = '1';
                              target.src = `/api/media/${file.id}/preview`;
                            } else {
                              target.style.display = 'none';
                            }
                          }}
                        />
                        <ImageIcon className="w-4 h-4 text-text-muted absolute pointer-events-none -z-10" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono tabular-nums-ui font-bold text-emerald-400">
                            ID: #{file.id}
                          </span>
                          <span className="text-[11px] text-text-muted font-mono truncate" title={file.filename}>
                            {file.filename}
                          </span>
                        </div>
                        {file.original_name && file.original_name !== file.filename && (
                          <div className="text-[11px] text-text-muted truncate mt-0.5 font-sans" title={file.original_name}>
                            {t('ghost.origNamePrefix', { name: file.original_name })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* フッター操作アクション */}
        <div className="p-4 border-t border-border-subtle bg-bg-sunken flex flex-col md:flex-row items-center justify-between gap-4 shrink-0">
          <div className="text-xs text-text-secondary flex items-center gap-2 flex-wrap min-w-0">
            {selectedGhost ? (
              <>
                <span className="font-mono tabular-nums-ui text-rose-400 font-medium">
                  {t('ghost.footerGhost', {
                    id: selectedGhost.id,
                    count: selectedGhost.tags?.length || 0,
                  })}
                </span>
                <ArrowRight className="w-4 h-4 text-text-muted shrink-0" />
                {selectedTarget ? (
                  <span className="font-mono tabular-nums-ui text-emerald-400 font-medium truncate max-w-[280px]">
                    {t('ghost.footerTarget', {
                      id: selectedTarget.id,
                      name: selectedTarget.filename,
                    })}
                  </span>
                ) : (
                  <span className="text-text-muted italic">{t('ghost.footerSelectTarget')}</span>
                )}
              </>
            ) : (
              <span className="text-text-muted">{t('ghost.footerSelectGhost')}</span>
            )}
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto justify-end shrink-0">
            <button
              type="button"
              disabled={!selectedGhost || !selectedTarget || isProcessing}
              onClick={() => handleExecute('merge')}
              className="px-4 py-2 bg-accent-solid hover:bg-accent-solid-hover disabled:opacity-40 disabled:hover:bg-accent-solid text-white rounded-lg text-xs font-semibold flex items-center gap-1.5 shadow transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <Check className="w-4 h-4" />
              <span>{t('ghost.mergeBtn')}</span>
            </button>
            <button
              type="button"
              disabled={!selectedGhost || isProcessing}
              onClick={() => handleExecute('delete_only')}
              className="px-3.5 py-2 bg-bg-raised hover:bg-rose-950 hover:text-rose-300 hover:border-rose-800/60 border border-border-default disabled:opacity-40 text-text-secondary rounded-lg text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed"
            >
              <Trash2 className="w-4 h-4 text-rose-400" />
              <span>{t('ghost.deleteOnlyBtn')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
