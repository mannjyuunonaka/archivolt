import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  X,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Pin,
  Info,
  Fingerprint,
  Folder,
  Maximize2,
  Tag as TagIcon,
  Plus,
  RefreshCw,
  Check,
  Sparkles,
  BookOpen,
} from 'lucide-react';
import type {
  MediaFileItem,
  TagItem,
  FileTagBadge,
  TagPresetItem,
  BookMetaSuggestions,
  AiSuggestedTagItem,
  AiSuggestTagsResponse,
} from '../../types.ts';
import { formatDuration } from '../VirtualMediaGrid.tsx';
import { HierarchicalTagPicker } from '../HierarchicalTagPicker.tsx';
import { LightboxSyncTagTree } from '../LightboxSyncTagTree.tsx';
import { isLightColor } from '../../constants/tagColors.ts';

const stopTouchPropagation = (e: React.TouchEvent | React.MouseEvent | React.WheelEvent) => {
  e.stopPropagation();
};

function useLightboxAiSuggestedTags(
  file: MediaFileItem,
  onShowToast?: (message: string) => void
) {
  const [aiSuggestedTags, setAiSuggestedTags] = useState<AiSuggestedTagItem[]>([]);
  const [isLoadingAiSuggestions, setIsLoadingAiSuggestions] = useState<boolean>(false);
  const aiSuggestCacheRef = useRef<Map<number, AiSuggestedTagItem[]>>(new Map());

  useEffect(() => {
    if (!file || file.media_type !== 'image') {
      setAiSuggestedTags([]);
      setIsLoadingAiSuggestions(false);
      return;
    }

    const targetId = file.id;
    const cached = aiSuggestCacheRef.current.get(targetId);
    if (cached) {
      setAiSuggestedTags(cached);
      setIsLoadingAiSuggestions(false);
      return;
    }

    const abortController = new AbortController();
    setIsLoadingAiSuggestions(true);
    const timer = window.setTimeout(() => {
      fetch(`/api/ai/suggest-tags/${targetId}?limit=8`, { signal: abortController.signal })
        .then((res) => (res.ok ? (res.json() as Promise<AiSuggestTagsResponse>) : null))
        .then((data) => {
          if (!data || abortController.signal.aborted) return;
          const list = Array.isArray(data.suggestions) ? data.suggestions : [];
          if (aiSuggestCacheRef.current.size > 300) {
            aiSuggestCacheRef.current.clear();
          }
          aiSuggestCacheRef.current.set(targetId, list);
          setAiSuggestedTags(list);
        })
        .catch(() => {})
        .finally(() => {
          if (!abortController.signal.aborted) {
            setIsLoadingAiSuggestions(false);
          }
        });
    }, 140);

    return () => {
      window.clearTimeout(timer);
      abortController.abort();
    };
  }, [file.id, file.media_type]);

  const rejectSuggestedTag = useCallback(
    async (sug: AiSuggestedTagItem) => {
      const targetId = file.id;
      const prevCached = aiSuggestCacheRef.current.get(targetId);

      // 楽観的に予測リストとキャッシュから即時除外
      setAiSuggestedTags((prev) => {
        const next = prev.filter((item) => item.id !== sug.id);
        aiSuggestCacheRef.current.set(targetId, next);
        return next;
      });

      try {
        const res = await fetch(`/api/ai/suggest-tags/${targetId}/reject`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tagId: sug.id }),
        });
        if (!res.ok) {
          throw new Error('Failed to reject suggestion');
        }
        onShowToast?.(`「#${sug.name}」を予測候補から除外しました`);
      } catch (err) {
        console.error('[Lightbox] rejectSuggestedTag error:', err);
        if (prevCached) {
          aiSuggestCacheRef.current.set(targetId, prevCached);
          setAiSuggestedTags(prevCached);
        }
        onShowToast?.('⚠️ 予測候補の除外に失敗しました');
      }
    },
    [file.id, onShowToast]
  );

  return { aiSuggestedTags, isLoadingAiSuggestions, rejectSuggestedTag };
}

interface LightboxBookMetaEditorProps {
  file: MediaFileItem;
  bookMetaSuggestions?: BookMetaSuggestions;
  onBookMetaUpdated?: (updatedFile: MediaFileItem) => void;
  onShowToast?: (message: string) => void;
}

const LightboxBookMetaEditor = React.memo<LightboxBookMetaEditorProps>(
  function LightboxBookMetaEditor({
    file,
    bookMetaSuggestions,
    onBookMetaUpdated,
    onShowToast,
  }) {
    const [bookAuthor, setBookAuthor] = useState(file.author || '');
    const [bookSourceWork, setBookSourceWork] = useState(file.source_work || '');
    const [bookSeriesName, setBookSeriesName] = useState(file.series_name || '');
    const [bookVolumeNumber, setBookVolumeNumber] = useState(
      typeof file.volume_number === 'number' && Number.isFinite(file.volume_number)
        ? String(file.volume_number)
        : ''
    );
    const [isSavingBookMeta, setIsSavingBookMeta] = useState(false);

    useEffect(() => {
      setBookAuthor(file.author || '');
      setBookSourceWork(file.source_work || '');
      setBookSeriesName(file.series_name || '');
      setBookVolumeNumber(
        typeof file.volume_number === 'number' && Number.isFinite(file.volume_number)
          ? String(file.volume_number)
          : ''
      );
    }, [file.id, file.author, file.source_work, file.series_name, file.volume_number]);

    if (file.media_type !== 'pdf') return null;

    const handleSaveBookMeta = async () => {
      setIsSavingBookMeta(true);
      try {
        const parsedVol =
          bookVolumeNumber.trim() === '' ? null : Number(bookVolumeNumber.trim());
        const res = await fetch(`/api/media/${file.id}/book-meta`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            author: bookAuthor.trim() || null,
            source_work: bookSourceWork.trim() || null,
            series_name: bookSeriesName.trim() || null,
            volume_number: parsedVol !== null && Number.isFinite(parsedVol) ? parsedVol : null,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || '書誌情報の保存に失敗しました');
        }
        if (data.file) {
          onBookMetaUpdated?.({
            ...file,
            author: data.file.author ?? null,
            source_work: data.file.source_work ?? null,
            series_name: data.file.series_name ?? null,
            volume_number: data.file.volume_number ?? null,
          });
        }
        onShowToast?.('✅ 本棚の書誌・巻数情報を保存しました');
      } catch (err) {
        onShowToast?.(`❌ 書誌保存エラー: ${String(err)}`);
      } finally {
        setIsSavingBookMeta(false);
      }
    };

    return (
      <div className="p-2.5 rounded-xl bg-[#16161b] border border-rose-500/25 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-rose-200 flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-rose-400" />
            <span>本棚情報（作者・原作・シリーズ・巻数）</span>
          </span>
          <button
            type="button"
            disabled={isSavingBookMeta}
            onClick={() => void handleSaveBookMeta()}
            className="px-2.5 py-0.5 rounded-md bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
          >
            {isSavingBookMeta ? '保存中…' : '保存'}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-xs">
          <input
            type="text"
            list="lightbox-meta-authors"
            value={bookAuthor}
            onChange={(e) => setBookAuthor(e.target.value)}
            placeholder="作者"
            className="px-2 py-1 rounded bg-[#111115] border border-[#2f2f38] text-white text-[11px] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-rose-500"
          />
          <input
            type="text"
            list="lightbox-meta-sources"
            value={bookSourceWork}
            onChange={(e) => setBookSourceWork(e.target.value)}
            placeholder="原作"
            className="px-2 py-1 rounded bg-[#111115] border border-[#2f2f38] text-white text-[11px] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-rose-500"
          />
          <input
            type="text"
            list="lightbox-meta-series"
            value={bookSeriesName}
            onChange={(e) => setBookSeriesName(e.target.value)}
            placeholder="シリーズ名"
            className="px-2 py-1 rounded bg-[#111115] border border-[#2f2f38] text-white text-[11px] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-rose-500"
          />
          <div className="flex items-center gap-1 bg-[#111115] border border-[#2f2f38] rounded px-2 py-1 focus-within:border-rose-500">
            <span className="text-[10px] text-zinc-400 shrink-0">第</span>
            <input
              type="number"
              step="any"
              value={bookVolumeNumber}
              onChange={(e) => setBookVolumeNumber(e.target.value)}
              placeholder="-"
              className="w-full bg-transparent text-white text-[11px] font-mono focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 text-center"
            />
            <span className="text-[10px] text-zinc-400 shrink-0">巻</span>
          </div>
        </div>
        {bookMetaSuggestions && (
          <>
            <datalist id="lightbox-meta-authors">
              {bookMetaSuggestions.authors.map((s) => (
                <option key={s.name} value={s.name} />
              ))}
            </datalist>
            <datalist id="lightbox-meta-sources">
              {bookMetaSuggestions.sourceWorks.map((s) => (
                <option key={s.name} value={s.name} />
              ))}
            </datalist>
            <datalist id="lightbox-meta-series">
              {bookMetaSuggestions.seriesNames.map((s) => (
                <option key={s.name} value={s.name} />
              ))}
            </datalist>
          </>
        )}
      </div>
    );
  }
);

export interface LightboxSharedInspectorProps {
  file: MediaFileItem;
  tags: TagItem[];
  sortedFileTags: FileTagBadge[];
  pinnedTags: TagItem[];
  attachedTagIds: Set<number>;
  tagPresets: TagPresetItem[];
  activePresetId: number | null;
  onApplyTagPreset?: (presetId: number) => Promise<void>;
  onToggleTag: (tagId: number, isCurrentlyActive: boolean) => void;
  onJumpToTag?: (tagId: number, append?: boolean) => void;
  onOpenTagContextMenu: (
    e: React.MouseEvent | { clientX: number; clientY: number },
    tag: { id: number; name: string; color: string; parent_id?: number | null }
  ) => void;
  onTouchStartTagBadge: (
    e: React.TouchEvent,
    tag: { id: number; name: string; color: string; parent_id?: number | null }
  ) => void;
  onTouchEndTagBadge: () => void;
  effectiveExpandedIds: Set<number>;
  onToggleExpandTag: (tagId: number) => void;
  onExpandAllTags: () => void;
  onCollapseAllTags: () => void;
  onCreateTag?: (
    name: string,
    parentId: number | null,
    color: string,
    isPinned: boolean,
    isCategory?: boolean
  ) => Promise<void>;
  bookMetaSuggestions?: BookMetaSuggestions;
  onBookMetaUpdated?: (updatedFile: MediaFileItem) => void;
  onShowToast?: (message: string) => void;
  onOpenAiSimilar?: (file: MediaFileItem) => void;
  onThumbnailUpdated?: (fileId: number, timestamp?: number) => void;
}

export interface LightboxMobileBottomSheetProps extends LightboxSharedInspectorProps {
  isBottomSheetOpen: boolean;
  onSetIsBottomSheetOpen: (open: boolean) => void;
  showTagPicker: boolean;
  onSetShowTagPicker: React.Dispatch<React.SetStateAction<boolean>>;
}

export const LightboxMobileBottomSheet = React.memo<LightboxMobileBottomSheetProps>(
  function LightboxMobileBottomSheet({
    file,
    tags,
    sortedFileTags,
    pinnedTags,
    attachedTagIds,
    tagPresets,
    activePresetId,
    onApplyTagPreset,
    onToggleTag,
    onJumpToTag,
    onOpenTagContextMenu,
    onTouchStartTagBadge,
    onTouchEndTagBadge,
    effectiveExpandedIds,
    onToggleExpandTag,
    onExpandAllTags,
    onCollapseAllTags,
    bookMetaSuggestions,
    onBookMetaUpdated,
    onShowToast,
    onOpenAiSimilar,
    onThumbnailUpdated,
    isBottomSheetOpen,
    onSetIsBottomSheetOpen,
    showTagPicker,
    onSetShowTagPicker,
  }) {
    const { aiSuggestedTags, isLoadingAiSuggestions, rejectSuggestedTag } =
      useLightboxAiSuggestedTags(file, onShowToast);
    const [isRegeneratingThumb, setIsRegeneratingThumb] = useState(false);

    const handleRegenerateThumbnail = async () => {
      if (isRegeneratingThumb) return;
      setIsRegeneratingThumb(true);
      try {
        const res = await fetch(`/api/media/${file.id}/regenerate-thumbnail`, {
          method: 'POST',
        });
        const data = await res.json();
        if (data.success) {
          onThumbnailUpdated?.(file.id, data.timestamp);
        }
      } catch (err) {
        console.error('Failed to regenerate thumbnail:', err);
      } finally {
        setIsRegeneratingThumb(false);
      }
    };

    return (
      <>
        {!isBottomSheetOpen && file.media_type !== 'video' && (
          <div
            className="lg:hidden absolute bottom-2.5 left-1/2 -translate-x-1/2 z-30 pointer-events-auto"
            onTouchStart={stopTouchPropagation}
            onTouchEnd={stopTouchPropagation}
            onClick={stopTouchPropagation}
          >
            <button
              type="button"
              onClick={() => onSetIsBottomSheetOpen(true)}
              className="px-3.5 py-1.5 rounded-full bg-black/85 hover:bg-black text-zinc-200 hover:text-white border border-white/25 backdrop-blur-md shadow-2xl flex items-center gap-1.5 text-xs font-semibold active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer"
              title="タグ・詳細パネルを開く"
            >
              <ChevronUp className="w-3.5 h-3.5 text-indigo-400" />
              <span>タグ {sortedFileTags.length > 0 ? `(${sortedFileTags.length})` : ''}</span>
            </button>
          </div>
        )}

        {isBottomSheetOpen && (
          <>
            <div
              onClick={() => onSetIsBottomSheetOpen(false)}
              onTouchStart={stopTouchPropagation}
              className="lg:hidden fixed inset-0 bg-black/60 z-30 transition-opacity animate-in fade-in"
            />

            <div
              onTouchStart={stopTouchPropagation}
              onTouchMove={stopTouchPropagation}
              onTouchEnd={stopTouchPropagation}
              onClick={stopTouchPropagation}
              onWheel={stopTouchPropagation}
              className="lg:hidden fixed bottom-0 inset-x-0 z-40 max-h-[75vh] bg-[#1c1c20] border-t border-white/20 rounded-t-2xl shadow-2xl flex flex-col transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] duration-300 ease-out animate-in slide-in-from-bottom"
            >
              <div
                onClick={() => onSetIsBottomSheetOpen(false)}
                className="w-full pt-2 pb-2 px-4 flex items-center justify-between border-b border-[#2e2e34] cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <TagIcon className="w-4 h-4 text-blue-400" />
                  <span className="text-xs font-bold text-white">タグ付与・詳細情報</span>
                </div>
                <div className="w-10 h-1 bg-zinc-600 rounded-full" />
                <button
                  type="button"
                  onClick={() => onSetIsBottomSheetOpen(false)}
                  className="p-1 rounded-full bg-white/10 hover:bg-white/20 text-zinc-300 hover:text-white"
                  title="シートを閉じる"
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
              </div>

              <div className="overflow-y-auto overscroll-y-contain p-4 pb-8 flex-1">
                <div className="space-y-5">
                  <LightboxBookMetaEditor
                    file={file}
                    bookMetaSuggestions={bookMetaSuggestions}
                    onBookMetaUpdated={onBookMetaUpdated}
                    onShowToast={onShowToast}
                  />

                  {(pinnedTags.length > 0 || tagPresets.length > 0) && (
                    <div className="space-y-2 p-2.5 rounded-xl bg-[#16161b] border border-[#2a2a32]">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-amber-400 flex items-center gap-1.5">
                          <Pin className="w-3.5 h-3.5" />
                          <span>ピン留め分類 (ワンタップON/OFF)</span>
                        </div>
                        <span className="text-[10px] text-zinc-500 font-mono">
                          {pinnedTags.filter((t) => attachedTagIds.has(t.id)).length}/
                          {pinnedTags.length} 付与中
                        </span>
                      </div>

                      {tagPresets.length > 0 && (
                        <div className="flex items-center gap-1 overflow-x-auto pb-1 scrollbar-none border-b border-[#25252d]">
                          {tagPresets.map((p) => {
                            const isActive = p.id === activePresetId;
                            return (
                              <button
                                key={p.id}
                                type="button"
                                onClick={() => void onApplyTagPreset?.(p.id)}
                                title={`プリセット「${p.name}」に切替`}
                                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold flex items-center gap-1 shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                                  isActive
                                    ? 'bg-amber-500 text-zinc-950 shadow-xs'
                                    : 'bg-[#22222a] text-zinc-300 hover:bg-[#2c2c36] hover:text-white border border-zinc-700/60'
                                }`}
                              >
                                <Sparkles
                                  className={`w-2.5 h-2.5 ${
                                    isActive ? 'text-zinc-950' : 'text-amber-400'
                                  }`}
                                />
                                <span className="truncate max-w-[110px]">{p.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {pinnedTags.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {pinnedTags.map((tag) => {
                            const active = attachedTagIds.has(tag.id);
                            const lightBg = active && isLightColor(tag.color);
                            return (
                              <button
                                key={tag.id}
                                type="button"
                                onClick={() => onToggleTag(tag.id, active)}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  onOpenTagContextMenu(e, tag);
                                }}
                                title={
                                  active
                                    ? `✓ #${tag.name} (付与済み — クリックで解除 / 右クリックでメニュー)`
                                    : `+#${tag.name} (未付与 — クリックで付与 / 右クリックでメニュー)`
                                }
                                className={`px-2.5 py-1.5 rounded-lg text-xs flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer ${
                                  active
                                    ? 'font-bold ring-2 ring-white shadow-md scale-[1.02]'
                                    : 'font-medium bg-[#1f1f26] text-zinc-400 hover:text-zinc-100 hover:bg-[#282832] border border-dashed border-zinc-700 hover:border-zinc-500'
                                }`}
                                style={
                                  active
                                    ? {
                                        backgroundColor: tag.color,
                                        color: lightBg ? '#09090b' : '#ffffff',
                                      }
                                    : undefined
                                }
                              >
                                {active ? (
                                  <Check
                                    className="w-3.5 h-3.5 stroke-[3] shrink-0"
                                    style={{ color: lightBg ? '#09090b' : '#ffffff' }}
                                  />
                                ) : (
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: tag.color }}
                                  />
                                )}
                                <span>#{tag.name}</span>
                                {!active && <Plus className="w-3 h-3 opacity-50 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="text-[11px] text-zinc-500 italic py-1">
                          上のプリセットを選択するとピン留めタグが表示されます
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5">
                        <TagIcon className="w-3.5 h-3.5 text-blue-400" />
                        <span>付与中タグ一覧 ({file.tags.length})</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSetShowTagPicker((prev) => !prev)}
                        className="px-2.5 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-blue-300 text-xs font-semibold flex items-center gap-1 transition-colors shadow-xs cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{showTagPicker ? 'ピッカーを閉じる' : 'タグを追加'}</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap gap-1.5 min-h-[34px] p-2 rounded-xl bg-[#16161a] border border-[#2e2e34]">
                      {sortedFileTags.length > 0 ? (
                        sortedFileTags.map((tag) => (
                          <div
                            key={tag.id}
                            className="pl-2 pr-1 py-1 rounded-lg text-xs font-medium flex items-center gap-1 bg-[#22222a] text-zinc-100 border border-[#363642] hover:border-blue-400/60 transition-colors group select-none"
                            style={{ borderLeftWidth: '3px', borderLeftColor: tag.color }}
                          >
                            <button
                              type="button"
                              onClick={(e) =>
                                onJumpToTag?.(tag.id, e.shiftKey || e.ctrlKey || e.metaKey)
                              }
                              onContextMenu={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                onOpenTagContextMenu(e, tag);
                              }}
                              onTouchStart={(e) => onTouchStartTagBadge(e, tag)}
                              onTouchEnd={onTouchEndTagBadge}
                              onTouchMove={onTouchEndTagBadge}
                              onTouchCancel={onTouchEndTagBadge}
                              title={`#${tag.name} の画像一覧へジャンプ（Shift+クリックでAND追加 / 右クリックでメニュー）`}
                              className="flex items-center gap-1.5 hover:text-blue-300 hover:underline cursor-pointer"
                            >
                              <span>#{tag.name}</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleTag(tag.id, true);
                              }}
                              title="この画像からタグを外す"
                              className="p-0.5 rounded hover:bg-rose-500/40 hover:text-rose-200 text-zinc-400 opacity-70 group-hover:opacity-100 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))
                      ) : (
                        <span className="text-xs text-zinc-500 italic py-1 px-1">
                          タグ未設定（「タグを追加」から選択）
                        </span>
                      )}
                    </div>
                  </div>

                  {file.media_type === 'image' &&
                    (isLoadingAiSuggestions ||
                      aiSuggestedTags.some((s) => !attachedTagIds.has(s.id))) && (
                      <div className="space-y-1.5 p-2.5 rounded-xl bg-violet-950/20 border border-violet-500/30">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-violet-300 flex items-center gap-1.5">
                            <Sparkles className="w-3.5 h-3.5 text-violet-400" />
                            <span>AIおすすめタグ候補（類似画像より）</span>
                          </span>
                          {isLoadingAiSuggestions && (
                            <RefreshCw className="w-3 h-3 animate-spin text-violet-400" />
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {aiSuggestedTags
                            .filter((s) => !attachedTagIds.has(s.id))
                            .map((sug) => (
                              <div
                                key={sug.id}
                                className="inline-flex items-center rounded-lg bg-[#1f1d2b] border border-violet-500/40 overflow-hidden"
                              >
                                <button
                                  type="button"
                                  onClick={() => onToggleTag(sug.id, false)}
                                  title={`類似画像 ${sug.hitCount} 件に付与（最大類似度 ${Math.round(
                                    sug.maxSimilarity * 100
                                  )}%）— タップで付与`}
                                  className="pl-2.5 pr-1.5 py-1 text-xs font-medium hover:bg-violet-600/30 text-violet-100 flex items-center gap-1.5 transition-colors active:scale-95 cursor-pointer"
                                >
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: sug.color }}
                                  />
                                  <span>+#{sug.name}</span>
                                  <span className="text-[10px] font-mono text-violet-300/80">
                                    ({sug.hitCount})
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  aria-label={`「${sug.name}」を予測候補から除外`}
                                  title="この画像では予測候補から除外（不採用）"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void rejectSuggestedTag(sug);
                                  }}
                                  className="px-1.5 py-1 text-violet-300/70 hover:text-rose-300 hover:bg-rose-500/20 border-l border-violet-500/25 transition-colors cursor-pointer"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}

                  {showTagPicker && (
                    <div className="space-y-1.5 animate-in fade-in duration-150">
                      <HierarchicalTagPicker
                        tags={tags}
                        assignedTagIds={attachedTagIds}
                        onToggleTag={(tagId) => {
                          const active = attachedTagIds.has(tagId);
                          onToggleTag(tagId, active);
                        }}
                        onClose={() => onSetShowTagPicker(false)}
                        title="階層タグ選択・追加"
                        className="w-full shadow-lg border border-[#3f3f46]"
                        expandedIds={effectiveExpandedIds}
                        onToggleExpand={onToggleExpandTag}
                        onExpandAll={onExpandAllTags}
                        onCollapseAll={onCollapseAllTags}
                      />
                    </div>
                  )}

                  <div className="pt-3 border-t border-[#2e2e34] space-y-2 text-xs text-zinc-400 max-lg:hidden portrait:hidden">
                    <div className="font-semibold text-zinc-300">
                      ファイル情報 (非破壊・相対パス管理)
                    </div>
                    <div className="flex items-center gap-2">
                      <Folder className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                      <span className="truncate" title={file.relative_path}>
                        {file.folder_name} / {file.relative_path}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Maximize2 className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                      <span>
                        {file.width} × {file.height} px (比率 {file.aspect_ratio})
                        {file.media_type === 'video' ? ` • ${formatDuration(file.duration)}` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Fingerprint className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                      <span className="font-mono text-[11px] text-zinc-500 truncate">
                        Hash: {file.file_hash}
                      </span>
                    </div>
                  </div>

                  {file.media_type === 'image' && onOpenAiSimilar && (
                    <div className="pt-2 border-t border-[#2e2e34]">
                      <button
                        type="button"
                        onClick={() => onOpenAiSimilar(file)}
                        onTouchStart={stopTouchPropagation}
                        className="w-full py-2 px-3 rounded-lg border border-violet-500/50 bg-violet-600/20 hover:bg-violet-600/35 text-violet-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-sm"
                        title="CLIP AIベクトルにより構図・絵柄・雰囲気の似た画像を検索します"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-violet-300" />
                        <span>AI類似検索（構図・絵柄）</span>
                      </button>
                    </div>
                  )}

                  <div className="pt-2 border-t border-[#2e2e34] max-lg:hidden portrait:hidden">
                    <button
                      type="button"
                      disabled={isRegeneratingThumb}
                      onClick={() => void handleRegenerateThumbnail()}
                      onTouchStart={stopTouchPropagation}
                      className="w-full py-1.5 px-3 rounded-lg border border-zinc-700 bg-zinc-800/60 hover:bg-zinc-700 text-zinc-300 text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
                      title="白抜け・黒抜けなどの破損サムネイルを再生成します"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          isRegeneratingThumb ? 'animate-spin text-blue-400' : 'text-zinc-400'
                        }`}
                      />
                      <span>
                        {isRegeneratingThumb ? 'サムネイル再生成中…' : 'サムネイルを再生成'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </>
    );
  }
);

export interface LightboxDesktopInspectorProps extends LightboxSharedInspectorProps {
  showInspector: boolean;
  onCloseInspector: () => void;
  tagTreeSearchInputRef: React.RefObject<HTMLInputElement | null>;
}

export const LightboxDesktopInspector = React.memo<LightboxDesktopInspectorProps>(
  function LightboxDesktopInspector({
    file,
    tags,
    sortedFileTags,
    pinnedTags,
    attachedTagIds,
    tagPresets,
    activePresetId,
    onApplyTagPreset,
    onToggleTag,
    onJumpToTag,
    onOpenTagContextMenu,
    effectiveExpandedIds,
    onToggleExpandTag,
    onExpandAllTags,
    onCollapseAllTags,
    onCreateTag,
    bookMetaSuggestions,
    onBookMetaUpdated,
    onShowToast,
    onOpenAiSimilar,
    onThumbnailUpdated,
    showInspector,
    onCloseInspector,
    tagTreeSearchInputRef,
  }) {
    const { aiSuggestedTags, isLoadingAiSuggestions, rejectSuggestedTag } =
      useLightboxAiSuggestedTags(file, onShowToast);
    const [showDesktopFileDetails, setShowDesktopFileDetails] = useState(false);
    const [isRegeneratingThumb, setIsRegeneratingThumb] = useState(false);

    if (!showInspector) return null;

    const handleRegenerateThumbnail = async () => {
      if (isRegeneratingThumb) return;
      setIsRegeneratingThumb(true);
      try {
        const res = await fetch(`/api/media/${file.id}/regenerate-thumbnail`, {
          method: 'POST',
        });
        const data = await res.json();
        if (data.success) {
          onThumbnailUpdated?.(file.id, data.timestamp);
        }
      } catch (err) {
        console.error('Failed to regenerate thumbnail:', err);
      } finally {
        setIsRegeneratingThumb(false);
      }
    };

    return (
      <div
        onWheel={stopTouchPropagation}
        className="hidden lg:flex w-88 bg-[#202024] border-l border-[#2e2e34] flex-col overflow-hidden p-3.5 gap-2.5 shrink-0 z-20"
      >
        <div className="flex items-center justify-between pb-2 border-b border-[#2e2e34] shrink-0">
          <span className="text-xs font-bold text-zinc-300 flex items-center gap-1.5">
            <TagIcon className="w-3.5 h-3.5 text-blue-400" />
            タグ・詳細パネル
          </span>
          <button
            type="button"
            onClick={onCloseInspector}
            className="p-1 rounded hover:bg-white/10 text-zinc-400 hover:text-white cursor-pointer"
            title="パネルを折りたたむ"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="shrink-0 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-zinc-300">
            <span className="flex items-center gap-1">
              <TagIcon className="w-3 h-3 text-blue-400" />
              付与中タグ ({file.tags.length})
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto overscroll-y-contain p-2 rounded-xl bg-[#16161a] border border-[#2e2e34]">
            {sortedFileTags.length > 0 ? (
              sortedFileTags.map((tag) => (
                <div
                  key={tag.id}
                  className="pl-2 pr-1 py-0.5 rounded-md text-[11px] font-medium flex items-center gap-1 bg-[#22222a] text-zinc-100 border border-[#363642] hover:border-blue-400/60 transition-colors group select-none"
                  style={{ borderLeftWidth: '3px', borderLeftColor: tag.color }}
                >
                  <button
                    type="button"
                    onClick={(e) => onJumpToTag?.(tag.id, e.shiftKey || e.ctrlKey || e.metaKey)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenTagContextMenu(e, tag);
                    }}
                    title={`#${tag.name} の画像一覧へジャンプ（Shift+クリックでAND追加 / 右クリックでメニュー）`}
                    className="flex items-center gap-1 hover:text-blue-300 hover:underline cursor-pointer"
                  >
                    <span>#{tag.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleTag(tag.id, true);
                    }}
                    title="この画像からタグを外す"
                    className="p-0.5 rounded hover:bg-rose-500/40 hover:text-rose-200 text-zinc-400 opacity-70 group-hover:opacity-100 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))
            ) : (
              <span className="text-[11px] text-zinc-500 italic py-0.5">
                下のタグ一覧からクリックして付与できます
              </span>
            )}
          </div>
        </div>

        {(pinnedTags.length > 0 || tagPresets.length > 0) && (
          <div className="shrink-0 space-y-1.5 p-2 rounded-xl bg-[#16161b] border border-[#2a2a32]">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-semibold text-amber-400 flex items-center gap-1">
                <Pin className="w-3 h-3" />
                <span>ピン留め分類</span>
              </div>
              <span className="text-[10px] text-zinc-500 font-mono">
                {pinnedTags.filter((t) => attachedTagIds.has(t.id)).length}/{pinnedTags.length}
              </span>
            </div>
            {tagPresets.length > 0 && (
              <div className="flex items-center gap-1 overflow-x-auto pb-1 scrollbar-none border-b border-[#25252d]">
                {tagPresets.map((p) => {
                  const isActive = p.id === activePresetId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => void onApplyTagPreset?.(p.id)}
                      title={`プリセット「${p.name}」に切替`}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold flex items-center gap-1 shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                        isActive
                          ? 'bg-amber-500 text-zinc-950 shadow-xs'
                          : 'bg-[#22222a] text-zinc-300 hover:bg-[#2c2c36] hover:text-white border border-zinc-700/60'
                      }`}
                    >
                      <Sparkles
                        className={`w-2.5 h-2.5 ${isActive ? 'text-zinc-950' : 'text-amber-400'}`}
                      />
                      <span className="truncate max-w-[96px]">{p.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {pinnedTags.length > 0 && (
              <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto overscroll-y-contain pt-0.5">
                {pinnedTags.map((tag, idx) => {
                  const active = attachedTagIds.has(tag.id);
                  const lightBg = active && isLightColor(tag.color);
                  return (
                    <button
                      key={tag.id}
                      type="button"
                      onClick={() => onToggleTag(tag.id, active)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenTagContextMenu(e, tag);
                      }}
                      title={
                        idx < 9
                          ? `#${tag.name} (ショートカットキー: ${idx + 1})`
                          : `#${tag.name}`
                      }
                      className={`px-2 py-1 rounded-md text-[11px] flex items-center gap-1 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer ${
                        active
                          ? 'font-bold ring-1 ring-white shadow-sm'
                          : 'font-medium bg-[#1f1f26] text-zinc-400 hover:text-zinc-100 hover:bg-[#282832] border border-dashed border-zinc-700 hover:border-zinc-500'
                      }`}
                      style={
                        active
                          ? {
                              backgroundColor: tag.color,
                              color: lightBg ? '#09090b' : '#ffffff',
                            }
                          : undefined
                      }
                    >
                      {idx < 9 && (
                        <span
                          className={`text-[9px] font-mono px-1 rounded ${
                            active
                              ? lightBg
                                ? 'bg-black/15 text-zinc-900'
                                : 'bg-white/20 text-white'
                              : 'bg-zinc-800 text-zinc-400'
                          }`}
                        >
                          {idx + 1}
                        </span>
                      )}
                      {active ? (
                        <Check
                          className="w-3 h-3 stroke-[3] shrink-0"
                          style={{ color: lightBg ? '#09090b' : '#ffffff' }}
                        />
                      ) : (
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: tag.color }}
                        />
                      )}
                      <span>#{tag.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {file.media_type === 'image' &&
          (isLoadingAiSuggestions ||
            aiSuggestedTags.some((s) => !attachedTagIds.has(s.id))) && (
            <div className="shrink-0 space-y-1.5 p-2 rounded-xl bg-violet-950/20 border border-violet-500/30">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-semibold text-violet-300 flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-violet-400" />
                  <span>AIおすすめタグ候補</span>
                </div>
                {isLoadingAiSuggestions ? (
                  <RefreshCw className="w-3 h-3 animate-spin text-violet-400" />
                ) : (
                  <span className="text-[10px] text-violet-300/70">ワンタップ付与</span>
                )}
              </div>
              {aiSuggestedTags.some((s) => !attachedTagIds.has(s.id)) && (
                <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto overscroll-y-contain pt-0.5">
                  {aiSuggestedTags
                    .filter((s) => !attachedTagIds.has(s.id))
                    .map((sug) => {
                      const fullTag = tags.find((t) => t.id === sug.id);
                      return (
                        <div
                          key={sug.id}
                          className="inline-flex items-center rounded-md bg-[#1f1d2b] border border-violet-500/40 hover:border-violet-400 overflow-hidden transition-colors"
                        >
                          <button
                            type="button"
                            onClick={() => onToggleTag(sug.id, false)}
                            onContextMenu={(e) => {
                              if (!fullTag) return;
                              e.preventDefault();
                              e.stopPropagation();
                              onOpenTagContextMenu(e, fullTag);
                            }}
                            title={`類似画像 ${sug.hitCount} 件に付与（最大類似度 ${Math.round(
                              sug.maxSimilarity * 100
                            )}%）— クリックで付与`}
                            className="pl-2 pr-1 py-0.5 text-[11px] font-medium hover:bg-violet-600/35 text-violet-100 flex items-center gap-1 transition-colors active:scale-95 cursor-pointer"
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: sug.color }}
                            />
                            <span>#{sug.name}</span>
                            <span className="text-[9px] font-mono px-1 rounded bg-violet-500/20 text-violet-200">
                              {sug.hitCount}
                            </span>
                            <Plus className="w-2.5 h-2.5 text-violet-300 shrink-0" />
                          </button>
                          <button
                            type="button"
                            aria-label={`「${sug.name}」を予測候補から除外`}
                            title="この画像では予測候補から除外（不採用）"
                            onClick={(e) => {
                              e.stopPropagation();
                              void rejectSuggestedTag(sug);
                            }}
                            className="px-1 py-0.5 text-violet-300/70 hover:text-rose-300 hover:bg-rose-500/20 border-l border-violet-500/25 transition-colors cursor-pointer"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          )}

        <LightboxSyncTagTree
          tags={tags}
          assignedTagIds={attachedTagIds}
          expandedIds={effectiveExpandedIds}
          onToggleExpand={onToggleExpandTag}
          onExpandAll={onExpandAllTags}
          onCollapseAll={onCollapseAllTags}
          onToggleTag={(tagId, active) => onToggleTag(tagId, active)}
          onTagContextMenu={onOpenTagContextMenu}
          onCreateTag={onCreateTag}
          searchInputRef={tagTreeSearchInputRef}
          fileId={file.id}
        />

        <LightboxBookMetaEditor
          file={file}
          bookMetaSuggestions={bookMetaSuggestions}
          onBookMetaUpdated={onBookMetaUpdated}
          onShowToast={onShowToast}
        />

        {file.media_type === 'image' && onOpenAiSimilar && (
          <div className="shrink-0 pt-2 border-t border-[#2e2e34]">
            <button
              type="button"
              onClick={() => onOpenAiSimilar(file)}
              onTouchStart={stopTouchPropagation}
              className="w-full py-2 px-3 rounded-lg border border-violet-500/50 bg-violet-600/20 hover:bg-violet-600/35 text-violet-200 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-sm"
              title="CLIP AIベクトルにより構図・絵柄・雰囲気の似た画像を検索します"
            >
              <Sparkles className="w-3.5 h-3.5 text-violet-300" />
              <span>AI類似検索（構図・絵柄）</span>
            </button>
          </div>
        )}

        <div className="shrink-0 pt-2 border-t border-[#2e2e34]">
          <button
            type="button"
            onClick={() => setShowDesktopFileDetails((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] font-semibold text-zinc-400 hover:text-zinc-200 py-1 cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-zinc-500" />
              <span>ファイル情報・サムネイル再生成</span>
            </span>
            {showDesktopFileDetails ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
          {showDesktopFileDetails && (
            <div className="mt-2 space-y-2 text-xs text-zinc-400">
              <div className="flex items-center gap-2">
                <Folder className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                <span className="truncate" title={file.relative_path}>
                  {file.folder_name} / {file.relative_path}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Maximize2 className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                <span>
                  {file.width} × {file.height} px (比率 {file.aspect_ratio})
                  {file.media_type === 'video' ? ` • ${formatDuration(file.duration)}` : ''}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Fingerprint className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                <span className="font-mono text-[11px] text-zinc-500 truncate">
                  Hash: {file.file_hash}
                </span>
              </div>
              <button
                type="button"
                disabled={isRegeneratingThumb}
                onClick={() => void handleRegenerateThumbnail()}
                onTouchStart={stopTouchPropagation}
                className="w-full py-1.5 px-3 rounded-lg border border-zinc-700 bg-zinc-800/60 hover:bg-zinc-700 text-zinc-300 text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
                title="白抜け・黒抜けなどの破損サムネイルを再生成します"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    isRegeneratingThumb ? 'animate-spin text-blue-400' : 'text-zinc-400'
                  }`}
                />
                <span>{isRegeneratingThumb ? 'サムネイル再生成中…' : 'サムネイルを再生成'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }
);
