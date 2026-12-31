import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import {
  Pin,
  Tag as TagIcon,
  Trash2,
  RotateCcw,
  X,
  CheckSquare,
  Square,
  Plus,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Layers,
  Film,
  Sparkles,
  Check,
  BookOpen,
  Download,
  Loader2,
} from 'lucide-react';
import type { TagItem, MediaFileItem, TagPresetItem } from '../types.ts';
import { isLightColor } from '../constants/tagColors.ts';
import { formatDownloadBytes } from '../utils/downloadHelper.ts';
import { useI18n } from '../i18n/index.ts';

interface BatchActionDockProps {
  selectedIds: Set<number>;
  files: MediaFileItem[];
  selectedFilesMap?: Map<number, MediaFileItem>;
  tags: TagItem[];
  tagPresets?: TagPresetItem[];
  activePresetId?: number | null;
  onApplyTagPreset?: (presetId: number) => Promise<void>;
  isTrashView: boolean;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onRemoveSelection?: (id: number) => void;
  onOpenPreview?: (file: MediaFileItem) => void;
  onBatchTagToggle: (tagId: number, action: 'add' | 'remove') => Promise<void>;
  onCreateStack?: (fileIds: number[]) => Promise<void> | void;
  onDissolveSelectedStacks?: (fileIds: number[]) => Promise<void> | void;
  onOpenBookMetaModal?: () => void;
  onBatchDownload?: (fileIds: number[]) => Promise<void> | void;
  isDownloading?: boolean;
  onBatchTrash: (restore: boolean) => Promise<void>;
  onEmptyTrashSelected: () => Promise<void>;
}

interface HorizontalScrollStripProps {
  children: React.ReactNode;
  className?: string;
  scrollKey?: string | number;
  ariaLabel?: string;
}

/**
 * 大量のタグ候補・選択中タグ・サムネイルが幅に収まらない場合に、
 * はみ出し時のみ左右スクロールボタン（‹ / ›）を表示し、PCホイール横スクロールにも対応するストリップ
 */
const HorizontalScrollStrip: React.FC<HorizontalScrollStripProps> = ({
  children,
  className = '',
  scrollKey,
  ariaLabel,
}) => {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollEdges = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(maxScroll > 2 && el.scrollLeft < maxScroll - 2);
  }, []);

  useEffect(() => {
    updateScrollEdges();
    const el = scrollRef.current;
    if (!el) return;

    const ro = new ResizeObserver(() => {
      updateScrollEdges();
    });
    ro.observe(el);
    window.addEventListener('resize', updateScrollEdges);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateScrollEdges);
    };
  }, [updateScrollEdges, scrollKey]);

  const scrollByDirection = (dir: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const step = Math.max(180, Math.round(el.clientWidth * 0.65));
    el.scrollBy({ left: dir * step, behavior: 'smooth' });
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el || el.scrollWidth <= el.clientWidth + 2) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      el.scrollLeft += e.deltaY;
      updateScrollEdges();
      e.preventDefault();
    }
  };

  return (
    <div className="relative flex items-center min-w-0 max-w-full">
      {canScrollLeft && (
        <button
          type="button"
          onClick={() => scrollByDirection(-1)}
          aria-label={ariaLabel ? t('dock.scrollLeftAria', { label: ariaLabel }) : t('dock.scrollLeft')}
          title={t('dock.scrollLeft')}
          className="absolute left-0 z-10 h-full px-1 flex items-center justify-center rounded-l-md bg-gradient-to-r from-bg-raised via-bg-raised/95 to-transparent text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4 shrink-0" />
        </button>
      )}
      <div
        ref={scrollRef}
        onScroll={updateScrollEdges}
        onWheel={handleWheel}
        className={`flex items-center overflow-x-auto scrollbar-none min-w-0 w-full ${className}`}
      >
        {children}
      </div>
      {canScrollRight && (
        <button
          type="button"
          onClick={() => scrollByDirection(1)}
          aria-label={ariaLabel ? t('dock.scrollRightAria', { label: ariaLabel }) : t('dock.scrollRight')}
          title={t('dock.scrollRight')}
          className="absolute right-0 z-10 h-full px-1 flex items-center justify-center rounded-r-md bg-gradient-to-l from-bg-raised via-bg-raised/95 to-transparent text-text-secondary hover:text-text-primary transition-colors cursor-pointer"
        >
          <ChevronRight className="w-4 h-4 shrink-0" />
        </button>
      )}
    </div>
  );
};

export const BatchActionDock: React.FC<BatchActionDockProps> = React.memo(({
  selectedIds,
  files,
  selectedFilesMap,
  tags,
  tagPresets = [],
  activePresetId = null,
  onApplyTagPreset,
  isTrashView,
  onSelectAll,
  onClearSelection,
  onRemoveSelection,
  onOpenPreview,
  onBatchTagToggle,
  onCreateStack,
  onDissolveSelectedStacks,
  onOpenBookMetaModal,
  onBatchDownload,
  isDownloading = false,
  onBatchTrash,
  onEmptyTrashSelected,
}) => {
  const { t, intlLocale } = useI18n();
  const [showAllTagsPicker, setShowAllTagsPicker] = useState(false);
  const [showTrayThumbnails, setShowTrayThumbnails] = useState(false);
  const [tagSearch, setTagSearch] = useState('');

  // 画面外の選択中ファイルも消えないよう、Mapキャッシュを優先して全選択オブジェクトを再構築
  const selectedFiles = useMemo(() => {
    if (selectedIds.size === 0) return [];
    const list: MediaFileItem[] = [];
    const displayMap = new Map(files.map((f) => [f.id, f]));

    for (const id of selectedIds) {
      const item = displayMap.get(id) || selectedFilesMap?.get(id);
      if (item) {
        list.push(item);
      } else {
        // 万が一メタデータが未取得でもフォールバック表示
        list.push({
          id,
          folder_id: null,
          relative_path: '',
          filename: `File #${id}`,
          ext: '',
          media_type: 'image',
          file_size: 0,
          file_hash: '',
          width: 0,
          height: 0,
          aspect_ratio: 1,
          duration: 0,
          thumbnail_path: null,
          preview_path: null,
          taken_at: '',
          mtime: 0,
          created_at: '',
          is_deleted: 0,
          deleted_at: null,
          rating: 0,
          is_favorite: 0,
          notes: '',
          tags: [],
        });
      }
    }
    return list;
  }, [files, selectedIds, selectedFilesMap]);

  const hasStackedItems = useMemo(
    () => selectedFiles.some((f) => Boolean(f.stack_id)),
    [selectedFiles]
  );

  const selectedTotalBytes = useMemo(
    () => selectedFiles.reduce((sum, f) => sum + (f.file_size || 0), 0),
    [selectedFiles]
  );

  // Determine how many selected files have each tag
  const tagAttachmentCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const f of selectedFiles) {
      for (const t of f.tags || []) {
        counts.set(t.id, (counts.get(t.id) || 0) + 1);
      }
    }
    return counts;
  }, [selectedFiles]);

  const pinnedTags = useMemo(
    () => tags.filter((t) => t.is_pinned === 1 && !t.is_category),
    [tags]
  );

  // 選択中メディア「すべて」に付与されているタグ（count === selectedIds.size）のうち、ピン留めされていないタグ
  const commonUnpinnedTags = useMemo(() => {
    if (selectedIds.size === 0) return [];
    const pinnedIdSet = new Set(pinnedTags.map((t) => t.id));
    const tagMap = new Map(tags.map((t) => [t.id, t]));
    const list: TagItem[] = [];

    for (const [tagId, count] of tagAttachmentCounts.entries()) {
      if (count === selectedIds.size && !pinnedIdSet.has(tagId)) {
        const t = tagMap.get(tagId);
        if (t && !t.is_category) {
          list.push(t);
        }
      }
    }

    return list.sort((a, b) => a.name.localeCompare(b.name, intlLocale));
  }, [selectedIds.size, pinnedTags, tags, tagAttachmentCounts, intlLocale]);

  const filteredAllTags = useMemo(() => {
    const assignableTags = tags.filter((t) => !t.is_category);
    if (!tagSearch.trim()) return assignableTags;
    const q = tagSearch.trim().toLowerCase();
    return assignableTags.filter((t) => t.name.toLowerCase().includes(q));
  }, [tags, tagSearch]);

  if (selectedIds.size === 0) return null;

  const handleQuickTagTap = async (tagId: number) => {
    const attachedCount = tagAttachmentCounts.get(tagId) || 0;
    // If all selected files already have this tag, remove it; otherwise add it to all
    const action = attachedCount === selectedIds.size ? 'remove' : 'add';
    await onBatchTagToggle(tagId, action);
  };

  return (
    <div className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-[820px] max-h-[calc(100dvh-5rem)] overflow-y-auto overscroll-y-contain custom-scrollbar z-30 rounded-2xl bg-bg-raised/95 backdrop-blur-2xl border border-border-strong shadow-2xl p-3 flex flex-col gap-2.5 animate-in fade-in slide-in-from-bottom-4 duration-150">
      {/* 1. Selection Tray (Thumbnail Strip / Persistent Little Window) */}
      <div className="rounded-lg bg-bg-sunken/95 border border-border-default p-2 flex flex-col gap-1.5 shadow-inner">
        <div className="flex items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-accent-text flex items-center gap-1.5 tabular-nums-ui">
              <Layers className="w-3.5 h-3.5 text-accent-text" />
              {t('dock.selectedHeader', { count: selectedFiles.length })}
            </span>
            <span className="text-[10px] text-text-muted hidden sm:inline">
              {t('dock.persistHint')}
            </span>
          </div>

          <button
            type="button"
            aria-expanded={showTrayThumbnails}
            onClick={() => setShowTrayThumbnails((v) => !v)}
            className="flex items-center gap-1 text-[11px] text-text-secondary hover:text-text-primary px-1.5 py-0.5 rounded hover:bg-bg-surface-hover transition-colors cursor-pointer"
            title={showTrayThumbnails ? t('dock.collapseTrayTitle') : t('dock.expandTrayTitle')}
          >
            <span>{showTrayThumbnails ? t('dock.collapseTray') : t('dock.expandTray')}</span>
            {showTrayThumbnails ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* Horizontal Thumbnails Carousel / Strip */}
        {showTrayThumbnails && (
          <HorizontalScrollStrip
            scrollKey={selectedFiles.length}
            ariaLabel={t('dock.selectedThumbAria')}
            className="gap-2 py-1 px-0.5 max-h-24"
          >
            {selectedFiles.map((file) => {
              const hash = file.content_hash || file.file_hash;
              const thumbUrl = file.thumbnail_path
                ? `/thumbnails/${file.thumbnail_path}`
                : hash
                ? `/thumbnails/${hash}.webp`
                : `/api/media/${file.id}/thumbnail`;

              return (
                <div
                  key={file.id}
                  className="relative group shrink-0 w-16 h-16 rounded-md bg-black/60 outline outline-1 -outline-offset-1 outline-white/10 overflow-hidden hover:outline-accent-solid transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer shadow-sm"
                  onClick={() => onOpenPreview?.(file)}
                  title={t('dock.thumbTooltip', { name: file.filename })}
                >
                  <img
                    src={thumbUrl}
                    alt={file.filename}
                    width={64}
                    height={64}
                    decoding="async"
                    className="w-full h-full object-cover transition-transform duration-150 group-hover:scale-105"
                    loading="lazy"
                  />

                  {/* Video icon overlay */}
                  {file.media_type === 'video' && (
                    <div className="absolute bottom-1 left-1 p-0.5 rounded bg-black/70 text-white">
                      <Film className="w-2.5 h-2.5" />
                    </div>
                  )}

                  {/* 1-Click Deselect Button */}
                  <button
                    type="button"
                    aria-label={t('dock.deselectFileAria', { name: file.filename })}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveSelection?.(file.id);
                    }}
                    title={t('dock.deselectFileTitle')}
                    className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/80 hover:bg-rose-600 text-text-secondary hover:text-white flex items-center justify-center opacity-85 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity shadow-md cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </HorizontalScrollStrip>
        )}
      </div>

      {/* 2. Top Row: Pinned (Favorite) Quick Tag Bar with 1-Click Preset Pills */}
      {!isTrashView && (
        <div className="space-y-1.5 pb-1.5 border-b border-border-subtle min-w-0">
          {/* Preset Pill Row (if presets exist) */}
          {tagPresets.length > 0 && (
            <HorizontalScrollStrip
              scrollKey={`presets-${tagPresets.length}`}
              ariaLabel={t('dock.presetsAria')}
              className="gap-1.5 pb-0.5"
            >
              <span className="text-[10px] font-semibold text-text-muted flex items-center gap-1 shrink-0">
                <Sparkles className="w-3 h-3 text-amber-400" />
                <span>{t('dock.presetsLabel')}</span>
              </span>
              {tagPresets.map((p) => {
                const isActive = p.id === activePresetId;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => void onApplyTagPreset?.(p.id)}
                    title={t('dock.switchPresetTitle', { name: p.name })}
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold flex items-center gap-1 shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                      isActive
                        ? 'bg-amber-500 text-slate-975 shadow-xs'
                        : 'bg-bg-raised text-text-secondary hover:bg-bg-raised-hover hover:text-text-primary border border-border-default/80'
                    }`}
                  >
                    <span className="truncate max-w-[110px]">{p.name}</span>
                  </button>
                );
              })}
            </HorizontalScrollStrip>
          )}

          {/* Pinned & Common Tag Buttons Row */}
          <HorizontalScrollStrip
            scrollKey={`tags-${pinnedTags.length}-${commonUnpinnedTags.length}-${selectedIds.size}`}
            ariaLabel={t('dock.quickTagAria')}
            className="gap-1.5 py-0.5"
          >
            <span className="text-[11px] font-semibold text-amber-400 flex items-center gap-1 shrink-0">
              <Pin className="w-3.5 h-3.5" />
              <span>{t('dock.quickTagLabel')}</span>
            </span>

            {/* 1. ピン留めタグ一覧 */}
            {pinnedTags.map((tag) => {
              const count = tagAttachmentCounts.get(tag.id) || 0;
              const allHaveIt = count === selectedIds.size;
              const someHaveIt = count > 0 && !allHaveIt;
              const lightBg = allHaveIt && isLightColor(tag.color);

              return (
                <button
                  key={`pin-${tag.id}`}
                  type="button"
                  aria-pressed={allHaveIt}
                  onClick={() => void handleQuickTagTap(tag.id)}
                  title={
                    allHaveIt
                      ? t('dock.removeFromAllTitle', { count: selectedIds.size, name: tag.name })
                      : t('dock.addToAllTitle', { count: selectedIds.size, name: tag.name })
                  }
                  className={`px-2.5 py-1 rounded-lg text-xs flex items-center gap-1.5 shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer ${
                    allHaveIt
                      ? 'font-bold ring-2 ring-white shadow-md'
                      : someHaveIt
                      ? 'font-semibold bg-bg-raised text-text-primary border border-dashed border-amber-400/70'
                      : 'font-medium bg-bg-sunken text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover border border-border-default'
                  }`}
                  style={
                    allHaveIt
                      ? {
                          backgroundColor: tag.color,
                          color: lightBg ? '#09090b' : '#ffffff',
                        }
                      : undefined
                  }
                >
                  {allHaveIt ? (
                    <Check
                      className="w-3.5 h-3.5 stroke-[3] shrink-0"
                      style={{ color: lightBg ? '#09090b' : '#ffffff' }}
                    />
                  ) : (
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: tag.color }}
                    />
                  )}
                  <span>#{tag.name}</span>
                  {someHaveIt && (
                    <span className="text-[10px] font-mono tabular-nums-ui text-amber-300">
                      ({count}/{selectedIds.size})
                    </span>
                  )}
                  {!allHaveIt && <Plus className="w-3 h-3 opacity-70" />}
                </button>
              );
            })}

            {/* 2. 選択中メディアすべてに付与されている共通タグ（未ピン留めタグ） */}
            {commonUnpinnedTags.length > 0 && (
              <>
                <div className="h-4 w-px bg-border-default mx-1 shrink-0" />
                <span className="text-[10px] font-semibold text-blue-300 flex items-center gap-1 shrink-0">
                  <TagIcon className="w-3 h-3 text-blue-400" />
                  <span>{t('dock.commonTags')}</span>
                </span>
                {commonUnpinnedTags.map((tag) => {
                  const lightBg = isLightColor(tag.color);
                  return (
                    <button
                      key={`common-${tag.id}`}
                      type="button"
                      onClick={() => void handleQuickTagTap(tag.id)}
                      title={t('dock.commonTagTitle', { count: selectedIds.size })}
                      className="px-2.5 py-1 rounded-lg text-xs font-bold ring-2 ring-white shadow-md flex items-center gap-1.5 shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 cursor-pointer"
                      style={{
                        backgroundColor: tag.color,
                        color: lightBg ? '#09090b' : '#ffffff',
                      }}
                    >
                      <Check
                        className="w-3.5 h-3.5 stroke-[3] shrink-0"
                        style={{ color: lightBg ? '#09090b' : '#ffffff' }}
                      />
                      <span>#{tag.name}</span>
                    </button>
                  );
                })}
              </>
            )}

            {pinnedTags.length === 0 && commonUnpinnedTags.length === 0 && (
              <span className="text-xs text-text-muted">
                {t('dock.noPinnedHint')}
              </span>
            )}
          </HorizontalScrollStrip>
        </div>
      )}

      {/* 3. Expandable Full Tag Picker Drawer */}
      {showAllTagsPicker && !isTrashView && (
        <div className="p-2.5 rounded-xl bg-bg-sunken border border-border-default space-y-2 max-h-48 overflow-y-auto overscroll-y-contain custom-scrollbar">
          <div className="flex items-center justify-between gap-2">
            <input
              type="text"
              aria-label={t('dock.searchTagAria')}
              value={tagSearch}
              onChange={(e) => setTagSearch(e.target.value)}
              placeholder={t('dock.searchTagPlaceholder')}
              className="flex-1 px-2.5 py-1 text-xs rounded-lg bg-bg-surface border border-border-input text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid"
            />
            <button
              type="button"
              onClick={() => setShowAllTagsPicker(false)}
              className="text-xs text-text-secondary hover:text-text-primary px-2 py-1 cursor-pointer"
            >
              {t('common.close')}
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {filteredAllTags.map((tag) => {
              const count = tagAttachmentCounts.get(tag.id) || 0;
              const allHaveIt = count === selectedIds.size;
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => void handleQuickTagTap(tag.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                    allHaveIt
                      ? 'text-white ring-1 ring-white'
                      : 'bg-bg-surface text-text-primary hover:bg-bg-surface-hover border border-border-default'
                  }`}
                  style={allHaveIt ? { backgroundColor: tag.color } : undefined}
                >
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: allHaveIt ? '#fff' : tag.color }}
                  />
                  <span>#{tag.name}</span>
                  {count > 0 && (
                    <span className="text-[10px] opacity-85 font-mono tabular-nums-ui">
                      ({count}/{selectedIds.size})
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 4. Bottom Action Bar */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="px-2.5 py-1 rounded-lg bg-accent-subtle text-accent-text border border-accent-border text-xs font-bold tabular-nums-ui">
            {t('dock.selectedCountPill', { count: selectedIds.size })}
          </span>
          <button
            type="button"
            onClick={onSelectAll}
            className="px-2.5 py-1.5 rounded-lg bg-bg-surface hover:bg-bg-surface-hover border border-border-default text-text-primary text-xs flex items-center gap-1 transition-colors cursor-pointer"
          >
            <CheckSquare className="w-3.5 h-3.5" />
            {t('dock.selectAll')}
          </button>
          <button
            type="button"
            onClick={onClearSelection}
            className="px-2.5 py-1.5 rounded-lg bg-bg-surface hover:bg-bg-surface-hover border border-border-default text-text-secondary hover:text-text-primary text-xs flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Square className="w-3.5 h-3.5" />
            {t('dock.clear')}
          </button>
        </div>

        <div className="flex items-center flex-wrap gap-2">
          {!isTrashView ? (
            <>
              {/* Direct / Multi-File ZIP Download */}
              {selectedIds.size >= 1 && onBatchDownload && (
                <button
                  type="button"
                  disabled={isDownloading}
                  onClick={() => void onBatchDownload(Array.from(selectedIds))}
                  className="px-3 py-1.5 rounded-lg bg-sky-600/30 hover:bg-sky-600/45 disabled:opacity-60 disabled:cursor-wait text-sky-100 border border-sky-400/50 text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                  title={
                    selectedIds.size === 1
                      ? t('dock.downloadSingleTitle', {
                          size: selectedTotalBytes > 0 ? ` (${formatDownloadBytes(selectedTotalBytes)})` : '',
                        })
                      : t('dock.downloadZipTitle', {
                          count: selectedIds.size,
                          size:
                            selectedTotalBytes > 0
                              ? t('dock.downloadSizeTotal', { size: formatDownloadBytes(selectedTotalBytes) })
                              : '',
                        })
                  }
                >
                  {isDownloading ? (
                    <Loader2 className="w-3.5 h-3.5 text-sky-300 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5 text-sky-300" />
                  )}
                  <span>
                    {isDownloading
                      ? t('dock.preparing')
                      : selectedIds.size >= 2
                      ? t('dock.downloadZip')
                      : t('common.download')}
                  </span>
                </button>
              )}

              {/* Book Metadata & Volume Batch Edit */}
              {selectedIds.size >= 1 && onOpenBookMetaModal && (
                <button
                  type="button"
                  onClick={onOpenBookMetaModal}
                  className="px-3 py-1.5 rounded-lg bg-teal-600/30 hover:bg-teal-600/45 text-teal-200 border border-teal-500/50 text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                  title={t('dock.bookMetaTitle')}
                >
                  <BookOpen className="w-3.5 h-3.5 text-teal-300" />
                  <span>{t('dock.bookMeta')}</span>
                </button>
              )}

              {/* Stack Actions */}
              {selectedIds.size >= 2 && onCreateStack && (
                <button
                  type="button"
                  onClick={() => void onCreateStack(Array.from(selectedIds))}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
                  title={t('dock.createStackTitle')}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>{t('dock.createStack')}</span>
                </button>
              )}
              {hasStackedItems && onDissolveSelectedStacks && (
                <button
                  type="button"
                  onClick={() => void onDissolveSelectedStacks(Array.from(selectedIds))}
                  className="px-3 py-1.5 rounded-lg bg-bg-surface hover:bg-rose-500/20 text-text-secondary hover:text-rose-300 border border-border-default hover:border-rose-500/40 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
                  title={t('dock.dissolveStackTitle')}
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>{t('dock.dissolveStack')}</span>
                </button>
              )}
              <button
                type="button"
                aria-expanded={showAllTagsPicker}
                onClick={() => setShowAllTagsPicker((v) => !v)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer border ${
                  showAllTagsPicker
                    ? 'bg-accent-solid border-accent-solid text-white'
                    : 'bg-accent-subtle hover:bg-accent-solid/30 border-accent-border text-accent-text hover:text-white'
                }`}
              >
                <TagIcon className="w-3.5 h-3.5" />
                {t('dock.selectFromAllTags')}
              </button>
              <button
                type="button"
                onClick={() => void onBatchTrash(false)}
                className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 border border-rose-500/35 text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {t('dock.moveToTrash')}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void onBatchTrash(true)}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t('dock.restoreSelected')}
              </button>
              <button
                type="button"
                onClick={() => void onEmptyTrashSelected()}
                className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                {t('dock.deleteForever')}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onClearSelection}
            aria-label={t('dock.closeSelectionMode')}
            className="p-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-surface-hover transition-colors cursor-pointer"
            title={t('dock.closeSelectionMode')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
});
