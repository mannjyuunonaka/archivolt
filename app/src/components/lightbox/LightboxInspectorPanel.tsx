import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from 'react';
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
  AiFacetSuggestionGroup,
  AiMediaContext,
  AiTaxonomyGuidance,
  AiSuggestTagsResponse,
} from '../../types.ts';
import { formatDuration } from '../VirtualMediaGrid.tsx';
import { HierarchicalTagPicker } from '../HierarchicalTagPicker.tsx';
import { LightboxSyncTagTree } from '../LightboxSyncTagTree.tsx';
import { LightboxFacetGuideSection } from './LightboxFacetGuideSection.tsx';
import {
  buildClientTagTaxonomy,
  formatDisambiguatedTagLabel,
} from '../../utils/tagTaxonomy.ts';
import { isLightColor } from '../../constants/tagColors.ts';
import { useI18n } from '../../i18n/index.ts';

const stopTouchPropagation = (e: React.TouchEvent | React.MouseEvent | React.WheelEvent) => {
  e.stopPropagation();
};

const AI_SUGGEST_LRU_MAX = 80;
const AI_GUIDE_COLLAPSED_STORAGE_KEY = 'archivolt_lightbox_ai_guide_collapsed';

function useAiGuideCollapsedState() {
  const [isAiGuideCollapsed, setIsAiGuideCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(AI_GUIDE_COLLAPSED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  const toggleAiGuideCollapsed = useCallback(() => {
    setIsAiGuideCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(AI_GUIDE_COLLAPSED_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  }, []);

  return { isAiGuideCollapsed, toggleAiGuideCollapsed };
}

interface CachedSuggestPayload {
  suggestions: AiSuggestedTagItem[];
  suggestionsByFacet: AiFacetSuggestionGroup[];
  mediaContext: AiMediaContext | null;
  guidance: AiTaxonomyGuidance | null;
}

const EMPTY_SUGGEST_PAYLOAD: CachedSuggestPayload = {
  suggestions: [],
  suggestionsByFacet: [],
  mediaContext: null,
  guidance: null,
};

function setLruSuggestCache(
  cache: Map<string, CachedSuggestPayload>,
  key: string,
  value: CachedSuggestPayload
): void {
  if (cache.has(key)) {
    cache.delete(key);
  }
  while (cache.size >= AI_SUGGEST_LRU_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  cache.set(key, value);
}

function useLightboxAiSuggestedTags(
  file: MediaFileItem,
  attachedTagKey: string,
  enabled: boolean,
  onShowToast?: (message: string) => void
) {
  const { t, locale } = useI18n();
  const [suggestState, setSuggestState] = useState<{
    fileId: number | null;
    locale: string;
    data: CachedSuggestPayload;
  }>({ fileId: null, locale, data: EMPTY_SUGGEST_PAYLOAD });
  const [isLoadingAiSuggestions, setIsLoadingAiSuggestions] = useState<boolean>(false);
  const aiSuggestCacheRef = useRef<Map<string, CachedSuggestPayload>>(new Map());
  const cacheKey = `${locale}:${file.id}:${attachedTagKey}`;

  // Release bounded LRU cache completely when inspector unmounts
  useEffect(() => {
    const cache = aiSuggestCacheRef.current;
    return () => {
      cache.clear();
    };
  }, []);

  useEffect(() => {
    if (!enabled || !file || file.media_type !== 'image') {
      setIsLoadingAiSuggestions(false);
      if (!file || file.media_type !== 'image') {
        setSuggestState({ fileId: null, locale, data: EMPTY_SUGGEST_PAYLOAD });
      }
      return;
    }

    const cache = aiSuggestCacheRef.current;
    const cached = cache.get(cacheKey);
    if (cached) {
      // Refresh LRU recency
      setLruSuggestCache(cache, cacheKey, cached);
      setSuggestState({ fileId: file.id, locale, data: cached });
      setIsLoadingAiSuggestions(false);
      return;
    }

    const abortController = new AbortController();
    setIsLoadingAiSuggestions(true);
    const timer = window.setTimeout(() => {
      fetch(`/api/ai/suggest-tags/${file.id}?limit=10`, { signal: abortController.signal })
        .then((res) => (res.ok ? (res.json() as Promise<AiSuggestTagsResponse>) : null))
        .then((data) => {
          if (abortController.signal.aborted) return;
          if (!data) {
            // Settle state without caching so failed requests do not spin forever
            setSuggestState({ fileId: file.id, locale, data: EMPTY_SUGGEST_PAYLOAD });
            return;
          }
          const nextPayload: CachedSuggestPayload = {
            suggestions: Array.isArray(data.suggestions) ? data.suggestions : [],
            suggestionsByFacet: Array.isArray(data.suggestionsByFacet)
              ? data.suggestionsByFacet
              : [],
            mediaContext: data.mediaContext ?? null,
            guidance: data.guidance ?? null,
          };
          setLruSuggestCache(cache, cacheKey, nextPayload);
          setSuggestState({ fileId: file.id, locale, data: nextPayload });
        })
        .catch(() => {
          if (!abortController.signal.aborted) {
            setSuggestState({ fileId: file.id, locale, data: EMPTY_SUGGEST_PAYLOAD });
          }
        })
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
  }, [file.id, file.media_type, cacheKey, enabled, locale]);

  const rejectSuggestedTag = useCallback(
    async (sug: AiSuggestedTagItem) => {
      const targetId = file.id;
      const cache = aiSuggestCacheRef.current;
      const prevCached = cache.get(cacheKey);

      const stripId = (p: CachedSuggestPayload): CachedSuggestPayload => ({
        ...p,
        suggestions: p.suggestions.filter((item) => item.id !== sug.id),
        suggestionsByFacet: p.suggestionsByFacet
          .map((g) => ({ ...g, items: g.items.filter((item) => item.id !== sug.id) }))
          .filter((g) => g.items.length > 0),
      });

      setSuggestState((prev) => {
        if (prev.fileId !== targetId) return prev;
        const next = stripId(prev.data);
        setLruSuggestCache(cache, cacheKey, next);
        return { fileId: targetId, locale, data: next };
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
        onShowToast?.(t('lightbox.rejectSuccess', { name: sug.name }));
      } catch (err) {
        console.error('[Lightbox] rejectSuggestedTag error:', err);
        if (prevCached) {
          setLruSuggestCache(cache, cacheKey, prevCached);
          setSuggestState((prev) =>
            prev.fileId === targetId ? { fileId: targetId, locale, data: prevCached } : prev
          );
        }
        onShowToast?.(t('lightbox.rejectFailed'));
      }
    },
    [file.id, cacheKey, locale, onShowToast, t]
  );

  const isStaleFile =
    file.media_type === 'image' &&
    (suggestState.fileId !== file.id || suggestState.locale !== locale);
  const payload = isStaleFile ? EMPTY_SUGGEST_PAYLOAD : suggestState.data;

  return {
    aiSuggestedTags: payload.suggestions,
    suggestionsByFacet: payload.suggestionsByFacet,
    mediaContext: payload.mediaContext,
    guidance: payload.guidance,
    isLoadingAiSuggestions,
    isStaleFile,
    rejectSuggestedTag,
  };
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
    const { t } = useI18n();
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
          throw new Error(data.error || t('lightbox.bookMetaSaveFailed'));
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
        onShowToast?.(t('lightbox.bookMetaSaved'));
      } catch (err) {
        onShowToast?.(t('lightbox.bookMetaSaveError', { error: String(err) }));
      } finally {
        setIsSavingBookMeta(false);
      }
    };

    return (
      <div className="p-2.5 rounded-xl bg-bg-sunken border border-rose-500/25 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-rose-200 flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-rose-400" />
            <span>{t('lightbox.bookMetaHeading')}</span>
          </span>
          <button
            type="button"
            disabled={isSavingBookMeta}
            onClick={() => void handleSaveBookMeta()}
            className="px-2.5 py-0.5 rounded-md bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-[11px] font-bold cursor-pointer"
          >
            {isSavingBookMeta ? t('lightbox.saving') : t('lightbox.save')}
          </button>
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-xs">
          <input
            type="text"
            list="lightbox-meta-authors"
            value={bookAuthor}
            onChange={(e) => setBookAuthor(e.target.value)}
            placeholder={t('lightbox.authorPlaceholder')}
            aria-label={t('lightbox.authorPlaceholder')}
            className="px-2 py-1 rounded bg-bg-canvas border border-border-input text-text-primary text-[11px] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-rose-500"
          />
          <input
            type="text"
            list="lightbox-meta-sources"
            value={bookSourceWork}
            onChange={(e) => setBookSourceWork(e.target.value)}
            placeholder={t('lightbox.sourceWorkPlaceholder')}
            aria-label={t('lightbox.sourceWorkPlaceholder')}
            className="px-2 py-1 rounded bg-bg-canvas border border-border-input text-text-primary text-[11px] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-rose-500"
          />
          <input
            type="text"
            list="lightbox-meta-series"
            value={bookSeriesName}
            onChange={(e) => setBookSeriesName(e.target.value)}
            placeholder={t('lightbox.seriesPlaceholder')}
            aria-label={t('lightbox.seriesPlaceholder')}
            className="px-2 py-1 rounded bg-bg-canvas border border-border-input text-text-primary text-[11px] focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-rose-500"
          />
          <div className="flex items-center gap-1 bg-bg-canvas border border-border-input rounded px-2 py-1 focus-within:border-rose-500">
            <span className="text-[10px] text-text-muted shrink-0">{t('lightbox.volPrefix')}</span>
            <input
              type="number"
              step="any"
              value={bookVolumeNumber}
              onChange={(e) => setBookVolumeNumber(e.target.value)}
              placeholder="-"
              aria-label={t('lightbox.volPrefix')}
              className="w-full bg-transparent text-text-primary text-[11px] font-mono tabular-nums-ui focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 text-center"
            />
            {t('lightbox.volSuffix') && (
              <span className="text-[10px] text-text-muted shrink-0">{t('lightbox.volSuffix')}</span>
            )}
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
  sortCountOverrides?: ReadonlyMap<number, number>;
  hasPendingTagSortOrderChange?: boolean;
  onRefreshTagSortOrder?: () => void;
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
    sortCountOverrides,
    hasPendingTagSortOrderChange,
    onRefreshTagSortOrder,
    isBottomSheetOpen,
    onSetIsBottomSheetOpen,
    showTagPicker,
    onSetShowTagPicker,
  }) {
    const { t } = useI18n();
    const attachedTagKey = useMemo(
      () => Array.from(attachedTagIds).sort((a, b) => a - b).join(','),
      [attachedTagIds]
    );
    const clientTaxonomy = useMemo(() => buildClientTagTaxonomy(tags), [tags]);
    const { isAiGuideCollapsed, toggleAiGuideCollapsed } = useAiGuideCollapsedState();
    const {
      aiSuggestedTags,
      suggestionsByFacet,
      mediaContext,
      guidance,
      isLoadingAiSuggestions,
      isStaleFile: isStaleAiSuggestions,
      rejectSuggestedTag,
    } = useLightboxAiSuggestedTags(file, attachedTagKey, isBottomSheetOpen, onShowToast);
    const [isRegeneratingThumb, setIsRegeneratingThumb] = useState(false);
    const sheetScrollRef = useRef<HTMLDivElement>(null);
    const savedSheetScrollTopRef = useRef<number>(0);

    useEffect(() => {
      if (!isBottomSheetOpen) {
        savedSheetScrollTopRef.current = 0;
      }
    }, [isBottomSheetOpen]);

    useLayoutEffect(() => {
      if (!isBottomSheetOpen) return;
      const el = sheetScrollRef.current;
      if (el && el.scrollTop !== savedSheetScrollTopRef.current) {
        el.scrollTop = savedSheetScrollTopRef.current;
      }
    }, [isBottomSheetOpen, file.id, attachedTagKey]);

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
              aria-expanded={false}
              onClick={() => onSetIsBottomSheetOpen(true)}
              className="px-3.5 py-1.5 rounded-full bg-black/85 hover:bg-black text-text-primary hover:text-white border border-white/25 backdrop-blur-md shadow-2xl flex items-center gap-1.5 text-xs font-semibold active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer"
              title={t('lightbox.openInspectorTitle')}
            >
              <ChevronUp className="w-3.5 h-3.5 text-indigo-400" />
              <span className="tabular-nums-ui">{t('lightbox.tagsShort')} {sortedFileTags.length > 0 ? `(${sortedFileTags.length})` : ''}</span>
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
              role="region"
              aria-label={t('lightbox.bottomSheetHeading')}
              onTouchStart={stopTouchPropagation}
              onTouchMove={stopTouchPropagation}
              onTouchEnd={stopTouchPropagation}
              onClick={stopTouchPropagation}
              onWheel={stopTouchPropagation}
              className="lg:hidden fixed bottom-0 inset-x-0 z-40 max-h-[75vh] bg-bg-surface border-t border-white/20 rounded-t-2xl shadow-2xl flex flex-col transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] duration-300 ease-out animate-in slide-in-from-bottom"
            >
              <div
                onClick={() => onSetIsBottomSheetOpen(false)}
                className="w-full pt-2 pb-2 px-4 flex items-center justify-between border-b border-border-subtle cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <TagIcon className="w-4 h-4 text-blue-400" />
                  <span className="text-xs font-bold text-text-primary">{t('lightbox.bottomSheetHeading')}</span>
                </div>
                <div className="w-10 h-1 bg-border-strong rounded-full" />
                <button
                  type="button"
                  onClick={() => onSetIsBottomSheetOpen(false)}
                  aria-label={t('lightbox.closeSheetTitle')}
                  className="p-1 rounded-full bg-white/10 hover:bg-white/20 text-text-secondary hover:text-white cursor-pointer"
                  title={t('lightbox.closeSheetTitle')}
                >
                  <ChevronDown className="w-4 h-4" />
                </button>
              </div>

              <div
                ref={sheetScrollRef}
                onScroll={(e) => {
                  savedSheetScrollTopRef.current = e.currentTarget.scrollTop;
                }}
                style={{ overflowAnchor: 'none' }}
                className="overflow-y-auto overscroll-y-contain p-4 pb-8 flex-1"
              >
                <div className="space-y-5">
                  <LightboxBookMetaEditor
                    file={file}
                    bookMetaSuggestions={bookMetaSuggestions}
                    onBookMetaUpdated={onBookMetaUpdated}
                    onShowToast={onShowToast}
                  />

                  {(pinnedTags.length > 0 || tagPresets.length > 0) && (
                    <div className="space-y-2 p-2.5 rounded-xl bg-bg-sunken border border-border-default">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-xs font-semibold text-amber-400 flex items-center gap-1.5">
                          <Pin className="w-3.5 h-3.5" />
                          <span>{t('lightbox.pinnedFacetsMobile')}</span>
                        </div>
                        <span className="text-[10px] text-text-muted font-mono tabular-nums-ui">
                          {t('lightbox.pinnedAttachedRatio', {
                            attached: pinnedTags.filter((tagItem) => attachedTagIds.has(tagItem.id)).length,
                            total: pinnedTags.length,
                          })}
                        </span>
                      </div>

                      {tagPresets.length > 0 && (
                        <div className="flex items-center gap-1 overflow-x-auto pb-1 scrollbar-none border-b border-border-subtle">
                          {tagPresets.map((p) => {
                            const isActive = p.id === activePresetId;
                            return (
                              <button
                                key={p.id}
                                type="button"
                                aria-pressed={isActive}
                                onClick={() => void onApplyTagPreset?.(p.id)}
                                title={t('lightbox.switchPresetTitle', { name: p.name })}
                                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold flex items-center gap-1 shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                                  isActive
                                    ? 'bg-amber-500 text-slate-975 shadow-xs'
                                    : 'bg-bg-raised text-text-secondary hover:bg-bg-raised-hover hover:text-text-primary border border-border-default/80'
                                }`}
                              >
                                <Sparkles
                                  className={`w-2.5 h-2.5 ${
                                    isActive ? 'text-slate-975' : 'text-amber-400'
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
                                aria-pressed={active}
                                onClick={() => onToggleTag(tag.id, active)}
                                onContextMenu={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  onOpenTagContextMenu(e, tag);
                                }}
                                title={
                                  active
                                    ? t('lightbox.pinnedAssignedTitle', { name: tag.name })
                                    : t('lightbox.pinnedUnassignedTitle', { name: tag.name })
                                }
                                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer ${
                                  active
                                    ? 'border-white/85 shadow-md'
                                    : 'bg-bg-surface text-text-muted hover:text-text-primary hover:bg-bg-raised border-dashed border-border-default hover:border-border-strong'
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
                                <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0">
                                  {active ? (
                                    <Check
                                      className="w-3.5 h-3.5 stroke-[3]"
                                      style={{ color: lightBg ? '#09090b' : '#ffffff' }}
                                    />
                                  ) : (
                                    <span
                                      className="w-2 h-2 rounded-full"
                                      style={{ backgroundColor: tag.color }}
                                    />
                                  )}
                                </span>
                                <span>#{tag.name}</span>
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="text-[11px] text-text-muted italic py-1">
                          {t('lightbox.selectPresetHint')}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold text-text-secondary flex items-center gap-1.5">
                        <TagIcon className="w-3.5 h-3.5 text-blue-400" />
                        <span className="tabular-nums-ui">{t('lightbox.assignedTagsList', { count: file.tags.length })}</span>
                      </div>
                      <button
                        type="button"
                        aria-expanded={showTagPicker}
                        onClick={() => onSetShowTagPicker((prev) => !prev)}
                        className="px-2.5 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-blue-300 text-xs font-semibold flex items-center gap-1 transition-colors shadow-xs cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{showTagPicker ? t('inspector.closePicker') : t('inspector.addTag')}</span>
                      </button>
                    </div>

                    <div
                      style={{ overflowAnchor: 'none' }}
                      className="flex flex-wrap content-start gap-1.5 h-[76px] overflow-y-auto overscroll-y-contain p-2 rounded-xl bg-bg-sunken border border-border-subtle"
                    >
                      {sortedFileTags.length > 0 ? (
                        sortedFileTags.map((tag) => (
                          <div
                            key={tag.id}
                            className="pl-2 pr-1 py-1 rounded-lg text-xs font-medium flex items-center gap-1 bg-bg-raised text-text-primary border border-border-default hover:border-blue-400/60 transition-colors group select-none"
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
                              title={t('lightbox.tagBadgeJumpTitle', {
                                path: clientTaxonomy.byId.get(tag.id)?.breadcrumbPath || `#${tag.name}`,
                              })}
                              className="flex items-center gap-1.5 hover:text-blue-300 hover:underline cursor-pointer"
                            >
                              <span>#{formatDisambiguatedTagLabel(tag, clientTaxonomy)}</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleTag(tag.id, true);
                              }}
                              aria-label={`${t('lightbox.tagCtx.removeFromMedia')}: #${tag.name}`}
                              title={t('lightbox.tagCtx.removeFromMedia')}
                              className="p-0.5 rounded hover:bg-rose-500/40 hover:text-rose-200 text-text-muted opacity-70 group-hover:opacity-100 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        ))
                      ) : (
                        <span className="text-xs text-text-muted italic py-1 px-1">
                          {t('lightbox.noTagsMobile')}
                        </span>
                      )}
                    </div>
                  </div>

                  <LightboxFacetGuideSection
                    fileId={file.id}
                    mediaType={file.media_type}
                    tags={tags}
                    attachedTagIds={attachedTagIds}
                    aiSuggestedTags={aiSuggestedTags}
                    suggestionsByFacet={suggestionsByFacet}
                    mediaContext={mediaContext}
                    guidance={guidance}
                    isLoadingAiSuggestions={isLoadingAiSuggestions}
                    isStaleFile={isStaleAiSuggestions}
                    onToggleTag={onToggleTag}
                    onRejectSuggestion={(sug) => void rejectSuggestedTag(sug)}
                    onFocusFacetRoot={() => onSetShowTagPicker(true)}
                    onOpenTagContextMenu={onOpenTagContextMenu}
                    compact
                    fixedSlot
                    isCollapsed={isAiGuideCollapsed}
                    onToggleCollapsed={toggleAiGuideCollapsed}
                  />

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
                        title={t('lightbox.hierarchicalPickerTitle')}
                        className="w-full shadow-lg border border-border-strong"
                        expandedIds={effectiveExpandedIds}
                        onToggleExpand={onToggleExpandTag}
                        onExpandAll={onExpandAllTags}
                        onCollapseAll={onCollapseAllTags}
                        fileId={file.id}
                        sortCountOverrides={sortCountOverrides}
                        hasPendingSortOrderChange={hasPendingTagSortOrderChange}
                        onRefreshSortOrder={onRefreshTagSortOrder}
                      />
                    </div>
                  )}

                  <div className="pt-3 border-t border-border-subtle space-y-2 text-xs text-text-muted max-lg:hidden portrait:hidden">
                    <div className="font-semibold text-text-secondary">
                      {t('lightbox.fileInfoNonDestructive')}
                    </div>
                    <div className="flex items-center gap-2">
                      <Folder className="w-3.5 h-3.5 text-text-muted shrink-0" />
                      <span className="truncate" title={file.relative_path}>
                        {file.folder_name} / {file.relative_path}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Maximize2 className="w-3.5 h-3.5 text-text-muted shrink-0" />
                      <span className="tabular-nums-ui">
                        {file.width} × {file.height} px ({t('inspector.aspectRatio', { ratio: file.aspect_ratio })})
                        {file.media_type === 'video' ? ` • ${formatDuration(file.duration)}` : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Fingerprint className="w-3.5 h-3.5 text-text-muted shrink-0" />
                      <span className="font-mono text-[11px] text-text-muted truncate">
                        Hash: {file.file_hash}
                      </span>
                    </div>
                  </div>

                  {file.media_type === 'image' && onOpenAiSimilar && (
                    <div className="pt-2 border-t border-border-subtle">
                      <button
                        type="button"
                        onClick={() => onOpenAiSimilar(file)}
                        onTouchStart={stopTouchPropagation}
                        className="w-full py-2 px-3 rounded-lg border border-violet-500/50 bg-violet-600/20 hover:bg-violet-600/35 text-violet-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-sm"
                        title={t('lightbox.aiSimilarButtonTitle')}
                      >
                        <Sparkles className="w-3.5 h-3.5 text-violet-300" />
                        <span>{t('inspector.aiSimilarShort')}</span>
                      </button>
                    </div>
                  )}

                  <div className="pt-2 border-t border-border-subtle max-lg:hidden portrait:hidden">
                    <button
                      type="button"
                      disabled={isRegeneratingThumb}
                      onClick={() => void handleRegenerateThumbnail()}
                      onTouchStart={stopTouchPropagation}
                      className="w-full py-1.5 px-3 rounded-lg border border-border-default bg-bg-raised/80 hover:bg-bg-raised-hover text-text-secondary text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
                      title={t('lightbox.regenerateThumbTitle')}
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          isRegeneratingThumb ? 'animate-spin text-blue-400' : 'text-text-muted'
                        }`}
                      />
                      <span>
                        {isRegeneratingThumb ? t('lightbox.regeneratingThumb') : t('lightbox.regenerateThumb')}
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
    sortCountOverrides,
    hasPendingTagSortOrderChange,
    onRefreshTagSortOrder,
    showInspector,
    onCloseInspector,
    tagTreeSearchInputRef,
  }) {
    const { t } = useI18n();
    const attachedTagKey = useMemo(
      () => Array.from(attachedTagIds).sort((a, b) => a - b).join(','),
      [attachedTagIds]
    );
    const clientTaxonomy = useMemo(() => buildClientTagTaxonomy(tags), [tags]);
    const { isAiGuideCollapsed, toggleAiGuideCollapsed } = useAiGuideCollapsedState();
    const {
      aiSuggestedTags,
      suggestionsByFacet,
      mediaContext,
      guidance,
      isLoadingAiSuggestions,
      isStaleFile: isStaleAiSuggestions,
      rejectSuggestedTag,
    } = useLightboxAiSuggestedTags(file, attachedTagKey, showInspector, onShowToast);
    const [focusFacetTagId, setFocusFacetTagId] = useState<{ id: number; nonce: number } | null>(null);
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
        className="hidden lg:flex w-88 bg-bg-surface border-l border-border-subtle flex-col overflow-hidden p-3.5 gap-2.5 shrink-0 z-20"
      >
        <div className="flex items-center justify-between pb-2 border-b border-border-subtle shrink-0">
          <span className="text-xs font-bold text-text-secondary flex items-center gap-1.5">
            <TagIcon className="w-3.5 h-3.5 text-blue-400" />
            {t('lightbox.inspectorPanel')}
          </span>
          <button
            type="button"
            onClick={onCloseInspector}
            aria-label={t('lightbox.collapsePanelTitle')}
            className="p-1 rounded hover:bg-white/10 text-text-muted hover:text-text-primary cursor-pointer"
            title={t('lightbox.collapsePanelTitle')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="shrink-0 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-text-secondary">
            <span className="flex items-center gap-1 tabular-nums-ui">
              <TagIcon className="w-3 h-3 text-blue-400" />
              {t('inspector.attachedTagsHeading', { count: file.tags.length })}
            </span>
          </div>
          <div
            style={{ overflowAnchor: 'none' }}
            className="flex flex-wrap content-start gap-1.5 h-[76px] overflow-y-auto overscroll-y-contain p-2 rounded-xl bg-bg-sunken border border-border-subtle"
          >
            {sortedFileTags.length > 0 ? (
              sortedFileTags.map((tag) => (
                <div
                  key={tag.id}
                  className="pl-2 pr-1 py-0.5 rounded-md text-[11px] font-medium flex items-center gap-1 bg-bg-raised text-text-primary border border-border-default hover:border-blue-400/60 transition-colors group select-none"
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
                    title={t('lightbox.jumpToTagBreadcrumbTitle', {
                      label: clientTaxonomy.byId.get(tag.id)?.breadcrumbPath || `#${tag.name}`,
                    })}
                    className="flex items-center gap-1 hover:text-blue-300 hover:underline cursor-pointer"
                  >
                    <span>#{formatDisambiguatedTagLabel(tag, clientTaxonomy)}</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleTag(tag.id, true);
                    }}
                    aria-label={`${t('lightbox.removeTagFromMediaTitle')}: #${tag.name}`}
                    title={t('lightbox.removeTagFromMediaTitle')}
                    className="p-0.5 rounded hover:bg-rose-500/40 hover:text-rose-200 text-text-muted opacity-70 group-hover:opacity-100 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))
            ) : (
              <span className="text-[11px] text-text-muted italic py-0.5">
                {t('lightbox.emptyTagsDesktop')}
              </span>
            )}
          </div>
        </div>

        {(pinnedTags.length > 0 || tagPresets.length > 0) && (
          <div className="shrink-0 space-y-1.5 p-2 rounded-xl bg-bg-sunken border border-border-default">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-semibold text-amber-400 flex items-center gap-1">
                <Pin className="w-3 h-3" />
                <span>{t('lightbox.pinnedFacetsShort')}</span>
              </div>
              <span className="text-[10px] text-text-muted font-mono tabular-nums-ui">
                {pinnedTags.filter((t) => attachedTagIds.has(t.id)).length}/{pinnedTags.length}
              </span>
            </div>
            {tagPresets.length > 0 && (
              <div className="flex items-center gap-1 overflow-x-auto pb-1 scrollbar-none border-b border-border-subtle">
                {tagPresets.map((p) => {
                  const isActive = p.id === activePresetId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => void onApplyTagPreset?.(p.id)}
                      title={t('lightbox.switchPresetTitle', { name: p.name })}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold flex items-center gap-1 shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                        isActive
                          ? 'bg-amber-500 text-slate-975 shadow-xs'
                          : 'bg-bg-raised text-text-secondary hover:bg-bg-raised-hover hover:text-text-primary border border-border-default/80'
                      }`}
                    >
                      <Sparkles
                        className={`w-2.5 h-2.5 ${isActive ? 'text-slate-975' : 'text-amber-400'}`}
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
                      aria-pressed={active}
                      onClick={() => onToggleTag(tag.id, active)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenTagContextMenu(e, tag);
                      }}
                      title={
                        idx < 9
                          ? t('lightbox.pinnedShortcutTitle', { name: tag.name, key: idx + 1 })
                          : `#${tag.name}`
                      }
                      className={`px-2 py-1 rounded-md text-[11px] font-semibold border flex items-center gap-1 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer ${
                        active
                          ? 'border-white/80 shadow-sm'
                          : 'bg-bg-surface text-text-muted hover:text-text-primary hover:bg-bg-raised border-dashed border-border-default hover:border-border-strong'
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
                          className={`text-[9px] font-mono tabular-nums-ui px-1 rounded ${
                            active
                              ? lightBg
                                ? 'bg-black/15 text-slate-975'
                                : 'bg-white/20 text-white'
                              : 'bg-bg-raised text-text-muted'
                          }`}
                        >
                          {idx + 1}
                        </span>
                      )}
                      <span className="w-3 h-3 flex items-center justify-center shrink-0">
                        {active ? (
                          <Check
                            className="w-3 h-3 stroke-[3]"
                            style={{ color: lightBg ? '#09090b' : '#ffffff' }}
                          />
                        ) : (
                          <span
                            className="w-2 h-2 rounded-full"
                            style={{ backgroundColor: tag.color }}
                          />
                        )}
                      </span>
                      <span>#{tag.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <LightboxFacetGuideSection
          fileId={file.id}
          mediaType={file.media_type}
          tags={tags}
          attachedTagIds={attachedTagIds}
          aiSuggestedTags={aiSuggestedTags}
          suggestionsByFacet={suggestionsByFacet}
          mediaContext={mediaContext}
          guidance={guidance}
          isLoadingAiSuggestions={isLoadingAiSuggestions}
          isStaleFile={isStaleAiSuggestions}
          onToggleTag={onToggleTag}
          onRejectSuggestion={(sug) => void rejectSuggestedTag(sug)}
          onFocusFacetRoot={(rootTagId) =>
            setFocusFacetTagId((prev) => ({ id: rootTagId, nonce: (prev?.nonce ?? 0) + 1 }))
          }
          onOpenTagContextMenu={onOpenTagContextMenu}
          fixedSlot
          isCollapsed={isAiGuideCollapsed}
          onToggleCollapsed={toggleAiGuideCollapsed}
        />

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
          focusTagRequest={focusFacetTagId}
          sortCountOverrides={sortCountOverrides}
          hasPendingSortOrderChange={hasPendingTagSortOrderChange}
          onRefreshSortOrder={onRefreshTagSortOrder}
        />

        <LightboxBookMetaEditor
          file={file}
          bookMetaSuggestions={bookMetaSuggestions}
          onBookMetaUpdated={onBookMetaUpdated}
          onShowToast={onShowToast}
        />

        {onOpenAiSimilar && (
          <div className="shrink-0 pt-2 border-t border-border-subtle">
            <button
              type="button"
              disabled={file.media_type !== 'image'}
              onClick={() => {
                if (file.media_type === 'image') {
                  onOpenAiSimilar(file);
                }
              }}
              onTouchStart={stopTouchPropagation}
              className="w-full py-2 px-3 rounded-lg border border-violet-500/50 bg-violet-600/20 hover:bg-violet-600/35 disabled:opacity-45 disabled:border-border-default disabled:bg-bg-sunken disabled:text-text-muted disabled:hover:bg-bg-sunken disabled:cursor-not-allowed text-violet-200 text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-sm"
              title={
                file.media_type === 'image'
                  ? t('lightbox.aiSimilarButtonTitle')
                  : t('lightbox.aiSimilarImageOnlyTitle')
              }
            >
              <Sparkles className="w-3.5 h-3.5 text-violet-300" />
              <span>{t('inspector.aiSimilarShort')}</span>
            </button>
          </div>
        )}

        <div className="shrink-0 pt-2 border-t border-border-subtle">
          <button
            type="button"
            aria-expanded={showDesktopFileDetails}
            onClick={() => setShowDesktopFileDetails((v) => !v)}
            className="w-full flex items-center justify-between text-[11px] font-semibold text-text-muted hover:text-text-primary py-1 cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 text-text-muted" />
              <span>{t('lightbox.fileInfoAndRegen')}</span>
            </span>
            {showDesktopFileDetails ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
          {showDesktopFileDetails && (
            <div className="mt-2 space-y-2 text-xs text-text-muted">
              <div className="flex items-center gap-2">
                <Folder className="w-3.5 h-3.5 text-text-muted shrink-0" />
                <span className="truncate" title={file.relative_path}>
                  {file.folder_name} / {file.relative_path}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Maximize2 className="w-3.5 h-3.5 text-text-muted shrink-0" />
                <span className="tabular-nums-ui">
                  {file.width} × {file.height} px {t('lightbox.aspectRatioLabel', { ratio: file.aspect_ratio })}
                  {file.media_type === 'video' ? ` • ${formatDuration(file.duration)}` : ''}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Fingerprint className="w-3.5 h-3.5 text-text-muted shrink-0" />
                <span className="font-mono text-[11px] text-text-muted truncate">
                  Hash: {file.file_hash}
                </span>
              </div>
              <button
                type="button"
                disabled={isRegeneratingThumb}
                onClick={() => void handleRegenerateThumbnail()}
                onTouchStart={stopTouchPropagation}
                className="w-full py-1.5 px-3 rounded-lg border border-border-default bg-bg-raised/80 hover:bg-bg-raised-hover text-text-secondary text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
                title={t('lightbox.regenerateThumbTitle')}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    isRegeneratingThumb ? 'animate-spin text-blue-400' : 'text-text-muted'
                  }`}
                />
                <span>{isRegeneratingThumb ? t('lightbox.regeneratingThumb') : t('lightbox.regenerateThumb')}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }
);
