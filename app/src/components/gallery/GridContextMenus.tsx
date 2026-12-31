import React, { useState, useEffect } from 'react';
import {
  Check,
  Star,
  Eye,
  Tag as TagIcon,
  X,
  Search,
  RefreshCw,
  Crop,
  Plus,
  Ban,
  Edit3,
} from 'lucide-react';
import type { MediaFileItem, TagItem } from '../../types.ts';
import { getColorVisibilityClass } from '../../constants/tagColors.ts';
import { useI18n } from '../../i18n/index.ts';

export interface MediaContextMenuState {
  mouseX: number;
  mouseY: number;
  media: MediaFileItem;
}

export interface TagPickerPopoverState {
  mouseX: number;
  mouseY: number;
  targetMediaIds: number[];
}

export interface TagContextMenuState {
  mouseX: number;
  mouseY: number;
  tag: { id: number; name: string; color: string; parent_id?: number | null };
  file: MediaFileItem;
}

interface GridContextMenusProps {
  mediaContextMenu: MediaContextMenuState | null;
  setMediaContextMenu: React.Dispatch<React.SetStateAction<MediaContextMenuState | null>>;
  tagPickerPopover: TagPickerPopoverState | null;
  setTagPickerPopover: React.Dispatch<React.SetStateAction<TagPickerPopoverState | null>>;
  tagContextMenu: TagContextMenuState | null;
  setTagContextMenu: React.Dispatch<React.SetStateAction<TagContextMenuState | null>>;
  selectedIds: Set<number>;
  tags: TagItem[];
  onOpenPreview: (file: MediaFileItem) => void;
  onToggleFavorite?: (fileId: number, isFavorite: boolean) => void;
  onRegenerateThumbnail?: (fileId: number) => Promise<void> | void;
  onAssignTagToMedia?: (fileIds: number[], tagId: number) => Promise<void> | void;
  onUpdateTag?: (
    id: number,
    payload: {
      name?: string;
      parent_id?: number | null;
      color?: string;
      is_pinned?: boolean;
      thumbnail_file_id?: number | null;
    }
  ) => Promise<void>;
  onOpenTagCropModal?: (tag: TagItem, imageUrl: string, fileId?: number) => void;
  onToggleSelect: (id: number, shiftKey?: boolean) => void;
  onToggleIncludeTag?: (tagId: number, append?: boolean) => void;
  onToggleExcludeTag?: (tagId: number) => void;
  onToggleFileTag?: (fileId: number, tagId: number, hasTag: boolean) => Promise<unknown>;
  onOpenTagEditModal?: (tag: TagItem) => void;
}

function resolveMediaPreviewUrl(media: MediaFileItem): string {
  const hash = media.content_hash || media.file_hash;
  if (media.preview_path) return `/previews/${media.preview_path}`;
  if (media.thumbnail_path) return `/thumbnails/${media.thumbnail_path}`;
  if (hash) return `/previews/${hash}_preview.webp`;
  return `/api/media/${media.id}/preview`;
}

/**
 * ギャラリーカード上の右クリック/長押しメニュー、クイックタグピッカーポップオーバー、
 * およびカード内タグバッジ右クリックメニューを描画するオーバーレイ群。
 * 検索入力状態等をローカルに閉じ込めることで、入力中の親グリッド再レンダリングを防止する。
 */
export const GridContextMenus: React.FC<GridContextMenusProps> = React.memo(
  function GridContextMenus({
    mediaContextMenu,
    setMediaContextMenu,
    tagPickerPopover,
    setTagPickerPopover,
    tagContextMenu,
    setTagContextMenu,
    selectedIds,
    tags,
    onOpenPreview,
    onToggleFavorite,
    onRegenerateThumbnail,
    onAssignTagToMedia,
    onUpdateTag,
    onOpenTagCropModal,
    onToggleSelect,
    onToggleIncludeTag,
    onToggleExcludeTag,
    onToggleFileTag,
    onOpenTagEditModal,
  }) {
    const { t } = useI18n();
    const [tagSearchText, setTagSearchText] = useState<string>('');
    const [tagIconSubmenuOpen, setTagIconSubmenuOpen] = useState<boolean>(false);

    // メニューが閉じたり対象が変わったら検索欄・サブメニューをリセット
    useEffect(() => {
      if (!tagPickerPopover) {
        setTagSearchText('');
      }
    }, [tagPickerPopover]);

    useEffect(() => {
      setTagIconSubmenuOpen(false);
    }, [mediaContextMenu]);

    // Close menus on outside click, window scroll, or Escape key
    useEffect(() => {
      if (!mediaContextMenu && !tagPickerPopover && !tagContextMenu) return;

      const handleOutsideClick = (e: Event) => {
        const target = e.target as HTMLElement | null;
        if (
          target?.closest('[data-context-menu="true"]') ||
          target?.closest('[data-tag-picker="true"]') ||
          target?.closest('[data-tag-context-menu="true"]')
        ) {
          return;
        }
        setMediaContextMenu(null);
        setTagPickerPopover(null);
        setTagIconSubmenuOpen(false);
        setTagContextMenu(null);
      };

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setMediaContextMenu(null);
          setTagPickerPopover(null);
          setTagIconSubmenuOpen(false);
          setTagContextMenu(null);
        }
      };

      window.addEventListener('click', handleOutsideClick);
      window.addEventListener('scroll', handleOutsideClick, true);
      window.addEventListener('keydown', handleKeyDown);

      return () => {
        window.removeEventListener('click', handleOutsideClick);
        window.removeEventListener('scroll', handleOutsideClick, true);
        window.removeEventListener('keydown', handleKeyDown);
      };
    }, [
      mediaContextMenu,
      tagPickerPopover,
      tagContextMenu,
      setMediaContextMenu,
      setTagPickerPopover,
      setTagContextMenu,
    ]);

    const normalizedSearch = tagSearchText.trim().toLowerCase();
    const filteredPickerTags = tags.filter(
      (t) => !t.is_category && t.name.toLowerCase().includes(normalizedSearch)
    );

    return (
      <>
        {/* Media Context Menu (Right Click / Long Press) */}
        {mediaContextMenu && (
          <div
            role="menu"
            aria-label={mediaContextMenu.media.original_name || mediaContextMenu.media.filename}
            data-context-menu="true"
            className="fixed z-50 bg-bg-surface border border-border-default rounded-xl shadow-2xl py-1 min-w-[220px] max-w-[320px] max-h-[calc(100vh-32px)] overflow-y-auto overscroll-y-contain custom-scrollbar text-xs text-text-secondary animate-in fade-in zoom-in-95 duration-100 backdrop-blur-md select-none"
            style={{
              top: `${Math.max(
                12,
                Math.min(
                  mediaContextMenu.mouseY,
                  typeof window !== 'undefined' ? window.innerHeight - 380 : mediaContextMenu.mouseY
                )
              )}px`,
              left: `${Math.max(
                12,
                Math.min(
                  mediaContextMenu.mouseX,
                  typeof window !== 'undefined' ? window.innerWidth - 240 : mediaContextMenu.mouseX
                )
              )}px`,
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            {/* ヘッダー */}
            <div className="px-3 py-1.5 text-[11px] font-semibold text-text-muted border-b border-border-subtle flex items-center justify-between">
              <span className="truncate max-w-[130px] font-mono">
                {mediaContextMenu.media.original_name || mediaContextMenu.media.filename}
              </span>
              {selectedIds.has(mediaContextMenu.media.id) && selectedIds.size > 1 && (
                <span className="text-[10px] text-accent-text font-semibold tabular-nums-ui">
                  {t('gridMenu.selectedCount', { count: selectedIds.size })}
                </span>
              )}
            </div>

            <div className="py-1">
              {/* プレビューを開く */}
              <button
                type="button"
                role="menuitem"
                className="w-full px-3 py-1.5 text-left hover:bg-accent-solid hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
                onClick={() => {
                  onOpenPreview(mediaContextMenu.media);
                  setMediaContextMenu(null);
                }}
              >
                <Eye className="w-3.5 h-3.5 text-blue-400" />
                <span>{t('gridMenu.openPreview')}</span>
              </button>

              {/* お気に入り切り替え */}
              <button
                type="button"
                role="menuitem"
                className="w-full px-3 py-1.5 text-left hover:bg-amber-600/30 hover:text-amber-300 flex items-center gap-2 cursor-pointer transition-colors"
                onClick={() => {
                  const isFav = Boolean(mediaContextMenu.media.is_favorite);
                  onToggleFavorite?.(mediaContextMenu.media.id, !isFav);
                  setMediaContextMenu(null);
                }}
              >
                <Star
                  className={`w-3.5 h-3.5 ${
                    mediaContextMenu.media.is_favorite
                      ? 'text-amber-400 fill-amber-400'
                      : 'text-text-muted'
                  }`}
                />
                <span>
                  {mediaContextMenu.media.is_favorite
                    ? t('gridMenu.unfavorite')
                    : t('gridMenu.favorite')}
                </span>
              </button>

              {/* サムネイルを再生成 */}
              <button
                type="button"
                role="menuitem"
                className="w-full px-3 py-1.5 text-left hover:bg-bg-raised-hover hover:text-text-primary flex items-center gap-2 cursor-pointer transition-colors"
                onClick={async () => {
                  const targetId = mediaContextMenu.media.id;
                  setMediaContextMenu(null);
                  await onRegenerateThumbnail?.(targetId);
                }}
              >
                <RefreshCw className="w-3.5 h-3.5 text-blue-400" />
                <span>{t('gridMenu.regenThumb')}</span>
              </button>

              {/* タグを付与 / 変更… */}
              <button
                type="button"
                role="menuitem"
                className="w-full px-3 py-1.5 text-left hover:bg-accent-solid hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
                onClick={() => {
                  const targetIds = selectedIds.has(mediaContextMenu.media.id)
                    ? Array.from(selectedIds)
                    : [mediaContextMenu.media.id];

                  setTagPickerPopover({
                    mouseX: mediaContextMenu.mouseX,
                    mouseY: mediaContextMenu.mouseY,
                    targetMediaIds: targetIds,
                  });
                  setMediaContextMenu(null);
                  setTagSearchText('');
                }}
              >
                <TagIcon className="w-3.5 h-3.5 text-amber-400" />
                <span className="tabular-nums-ui">
                  {t('gridMenu.assignTag')}
                  {selectedIds.has(mediaContextMenu.media.id) && selectedIds.size > 1
                    ? ` (${selectedIds.size})`
                    : ''}
                </span>
              </button>

              {/* この画像をタグのアイコンに設定 */}
              {onUpdateTag && (
                <div className="relative">
                  {mediaContextMenu.media.tags && mediaContextMenu.media.tags.length > 0 ? (
                    (() => {
                      const media = mediaContextMenu.media;
                      const mediaPreviewUrl = resolveMediaPreviewUrl(media);

                      if (media.tags.length === 1) {
                        const targetTag = media.tags[0];
                        return (
                          <div className="py-0.5">
                            {/* トリミング切り抜き設定 (推奨) */}
                            <button
                              type="button"
                              role="menuitem"
                              className="w-full px-3 py-1.5 text-left hover:bg-purple-600 hover:text-white flex items-center justify-between cursor-pointer transition-colors"
                              onClick={() => {
                                const tagItem = tags.find((t) => t.id === targetTag.id) || {
                                  id: targetTag.id,
                                  name: targetTag.name,
                                  color: targetTag.color,
                                  parent_id: targetTag.parent_id,
                                  is_pinned: 0,
                                  sort_order: 0,
                                };
                                setMediaContextMenu(null);
                                if (onOpenTagCropModal) {
                                  onOpenTagCropModal(tagItem, mediaPreviewUrl, media.id);
                                } else {
                                  void onUpdateTag(targetTag.id, { thumbnail_file_id: media.id });
                                }
                              }}
                              title={t('gridMenu.cropTagTitle', { name: targetTag.name })}
                            >
                              <div className="flex items-center gap-2 truncate">
                                <Crop className="w-3.5 h-3.5 text-purple-400" />
                                <span className="truncate">
                                  {t('gridMenu.cropTagLabel', { name: targetTag.name })}
                                </span>
                              </div>
                              <span className="text-[10px] bg-purple-500/20 text-purple-300 px-1 py-0.5 rounded">
                                {t('gridMenu.cropBadge')}
                              </span>
                            </button>
                          </div>
                        );
                      }

                      // 複数タグが付いている場合はサブメニュー展開
                      return (
                        <div>
                          <button
                            type="button"
                            role="menuitem"
                            aria-expanded={tagIconSubmenuOpen}
                            className="w-full px-3 py-1.5 text-left hover:bg-purple-600 hover:text-white flex items-center justify-between cursor-pointer transition-colors"
                            onClick={() => setTagIconSubmenuOpen((v) => !v)}
                          >
                            <div className="flex items-center gap-2 truncate">
                              <Crop className="w-3.5 h-3.5 text-purple-400" />
                              <span>{t('gridMenu.cropSubmenu')}</span>
                            </div>
                            <span className="text-[10px] text-text-muted font-mono tabular-nums-ui">
                              {t('gridMenu.cropCount', { count: media.tags.length })}
                            </span>
                          </button>

                          {tagIconSubmenuOpen && (
                            <div className="my-1 mx-2 p-1.5 bg-bg-sunken border border-border-default rounded-lg space-y-1 max-h-48 overflow-y-auto overscroll-y-contain custom-scrollbar">
                              <div className="text-[10px] text-text-muted px-1.5 py-0.5">
                                {t('gridMenu.selectTagToCrop')}
                              </div>
                              {media.tags.map((tagItem) => (
                                <div
                                  key={tagItem.id}
                                  className="flex items-center gap-1 group/item hover:bg-purple-600/30 rounded p-1 transition-colors"
                                >
                                  <button
                                    type="button"
                                    role="menuitem"
                                    className="flex-1 text-left rounded text-[11px] flex items-center gap-1.5 transition-colors cursor-pointer truncate"
                                    onClick={() => {
                                      const resolvedTag = tags.find((tg) => tg.id === tagItem.id) || {
                                        id: tagItem.id,
                                        name: tagItem.name,
                                        color: tagItem.color,
                                        parent_id: tagItem.parent_id,
                                        is_pinned: 0,
                                        sort_order: 0,
                                      };
                                      setMediaContextMenu(null);
                                      setTagIconSubmenuOpen(false);
                                      if (onOpenTagCropModal) {
                                        onOpenTagCropModal(resolvedTag, mediaPreviewUrl, media.id);
                                      } else {
                                        void onUpdateTag(tagItem.id, { thumbnail_file_id: media.id });
                                      }
                                    }}
                                    title={t('gridMenu.cropIconTitle')}
                                  >
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0"
                                      style={{ backgroundColor: tagItem.color }}
                                    />
                                    <span className="truncate group-hover/item:text-white">
                                      #{tagItem.name}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={async (e) => {
                                      e.stopPropagation();
                                      setMediaContextMenu(null);
                                      setTagIconSubmenuOpen(false);
                                      await onUpdateTag(tagItem.id, { thumbnail_file_id: media.id });
                                    }}
                                    className="text-[9px] px-1.5 py-0.5 rounded bg-bg-raised text-text-muted hover:text-text-primary hover:bg-bg-raised-hover shrink-0 cursor-pointer"
                                    title={t('gridMenu.useFullImageTitle')}
                                  >
                                    {t('gridMenu.useFullImage')}
                                  </button>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })()
                  ) : (
                    <div
                      className="w-full px-3 py-1.5 text-left text-text-muted flex items-center gap-2 cursor-not-allowed text-[11px] opacity-75"
                      title={t('gridMenu.noTagsForCropTitle')}
                    >
                      <Crop className="w-3.5 h-3.5 text-text-muted" />
                      <span>{t('gridMenu.noTagsForCrop')}</span>
                    </div>
                  )}
                </div>
              )}

              {/* 選択切り替え */}
              <button
                type="button"
                role="menuitem"
                className="w-full px-3 py-1.5 text-left hover:bg-bg-raised-hover hover:text-text-primary flex items-center gap-2 cursor-pointer transition-colors"
                onClick={() => {
                  onToggleSelect(mediaContextMenu.media.id);
                  setMediaContextMenu(null);
                }}
              >
                <Check className="w-3.5 h-3.5 text-text-muted" />
                <span>
                  {selectedIds.has(mediaContextMenu.media.id)
                    ? t('gridMenu.deselect')
                    : t('gridMenu.selectItem')}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Quick Tag Picker Popover */}
        {tagPickerPopover && (
          <div
            role="dialog"
            aria-label={t('gridMenu.pickerHeader', { count: tagPickerPopover.targetMediaIds.length })}
            data-tag-picker="true"
            className="fixed z-50 bg-bg-surface border border-border-default rounded-xl shadow-2xl p-2.5 w-68 max-h-[calc(100vh-32px)] overflow-y-auto overscroll-y-contain custom-scrollbar text-xs text-text-secondary animate-in fade-in zoom-in-95 duration-100 select-none flex flex-col gap-2 backdrop-blur-md"
            style={{
              top: `${Math.max(
                12,
                Math.min(
                  tagPickerPopover.mouseY,
                  typeof window !== 'undefined' ? window.innerHeight - 340 : tagPickerPopover.mouseY
                )
              )}px`,
              left: `${Math.max(
                12,
                Math.min(
                  tagPickerPopover.mouseX,
                  typeof window !== 'undefined' ? window.innerWidth - 290 : tagPickerPopover.mouseX
                )
              )}px`,
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            {/* ヘッダー＆閉じる */}
            <div className="flex items-center justify-between pb-1 border-b border-border-subtle text-[11px] font-semibold text-text-muted">
              <span className="tabular-nums-ui">{t('gridMenu.pickerHeader', { count: tagPickerPopover.targetMediaIds.length })}</span>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setTagPickerPopover(null)}
                className="p-0.5 rounded hover:bg-bg-raised-hover text-text-muted hover:text-text-primary cursor-pointer"
                title={t('gridMenu.closeEsc')}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* インクリメンタル検索インプット（自動フォーカス） */}
            <div className="relative">
              <Search className="w-3 h-3 text-text-muted absolute left-2.5 top-2" />
              <input
                type="text"
                value={tagSearchText}
                onChange={(e) => setTagSearchText(e.target.value)}
                placeholder={t('gridMenu.filterTagsPlaceholder')}
                aria-label={t('gridMenu.filterTagsPlaceholder')}
                autoFocus
                className="w-full pl-7 pr-2 py-1 rounded-lg bg-bg-sunken border border-border-input text-xs text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid-hover placeholder:text-text-muted"
              />
            </div>

            {/* ピン留めタグ（クイック付与用） */}
            {!tagSearchText && (
              <div className="flex flex-wrap gap-1 max-h-16 overflow-y-auto overscroll-y-contain py-0.5 border-b border-border-subtle custom-scrollbar">
                {tags
                  .filter((t) => t.is_pinned === 1 && !t.is_category)
                  .map((pt) => (
                    <button
                      key={pt.id}
                      type="button"
                      onClick={() => {
                        onAssignTagToMedia?.(tagPickerPopover.targetMediaIds, pt.id);
                        setTagPickerPopover(null);
                      }}
                      className="px-2 py-0.5 rounded bg-amber-500/15 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${getColorVisibilityClass(
                          pt.color || '#f59e0b'
                        )}`}
                        style={{ backgroundColor: pt.color || '#f59e0b' }}
                      />
                      #{pt.name}
                    </button>
                  ))}
              </div>
            )}

            {/* 検索結果・タグ一覧（最大高さ200pxスクロール） */}
            <div className="max-h-48 overflow-y-auto overscroll-y-contain space-y-0.5 pr-1 custom-scrollbar">
              {filteredPickerTags.slice(0, 30).map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => {
                    onAssignTagToMedia?.(tagPickerPopover.targetMediaIds, tag.id);
                    setTagPickerPopover(null);
                  }}
                  className="w-full px-2 py-1.5 rounded-lg text-left hover:bg-accent-solid hover:text-white flex items-center justify-between text-xs transition-colors group cursor-pointer"
                >
                  <div className="flex items-center gap-1.5 truncate">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${getColorVisibilityClass(
                        tag.color || '#3b82f6'
                      )}`}
                      style={{ backgroundColor: tag.color || '#3b82f6' }}
                    />
                    <span className="truncate">#{tag.name}</span>
                  </div>
                  <span className="text-[10px] text-text-muted group-hover:text-blue-200 font-mono tabular-nums-ui">
                    {t('tagMenu.count', { count: tag.recursive_count ?? 0 })}
                  </span>
                </button>
              ))}
              {filteredPickerTags.length === 0 && (
                <div className="text-center py-4 text-xs text-text-muted">
                  {t('gridMenu.noTagsMatch')}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tag Badge Context Menu (Right-Click / Long-Press on Tag Badge) */}
        {tagContextMenu && (
          <div
            role="menu"
            aria-label={tagContextMenu.tag.name}
            data-tag-context-menu="true"
            className="fixed z-50 bg-bg-surface border border-border-default rounded-xl shadow-2xl py-1 min-w-[210px] max-w-[280px] text-xs text-text-secondary animate-in fade-in zoom-in-95 duration-100 backdrop-blur-md select-none"
            style={{
              top: `${Math.max(
                12,
                Math.min(
                  tagContextMenu.mouseY,
                  typeof window !== 'undefined' ? window.innerHeight - 260 : tagContextMenu.mouseY
                )
              )}px`,
              left: `${Math.max(
                12,
                Math.min(
                  tagContextMenu.mouseX,
                  typeof window !== 'undefined' ? window.innerWidth - 230 : tagContextMenu.mouseX
                )
              )}px`,
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            {/* Tag Header */}
            <div className="px-3 py-1.5 text-[11px] font-semibold text-text-secondary border-b border-border-subtle flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: tagContextMenu.tag.color }}
              />
              <span className="truncate font-bold">#{tagContextMenu.tag.name}</span>
            </div>

            <div className="py-1">
              {/* 1. Filter by this tag */}
              <button
                type="button"
                role="menuitem"
                className="w-full px-3 py-1.5 text-left hover:bg-accent-solid hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
                onClick={() => {
                  onToggleIncludeTag?.(tagContextMenu.tag.id, false);
                  setTagContextMenu(null);
                }}
              >
                <Search className="w-3.5 h-3.5 text-blue-400" />
                <span>{t('gridMenu.filterByTag')}</span>
              </button>

              {/* 2. Add to current filter (AND) */}
              <button
                type="button"
                role="menuitem"
                className="w-full px-3 py-1.5 text-left hover:bg-accent-solid hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
                onClick={() => {
                  onToggleIncludeTag?.(tagContextMenu.tag.id, true);
                  setTagContextMenu(null);
                }}
              >
                <Plus className="w-3.5 h-3.5 text-emerald-400" />
                <span>{t('gridMenu.addToAnd')}</span>
              </button>

              {/* 3. Exclude filter (NOT) */}
              {onToggleExcludeTag && (
                <button
                  type="button"
                  role="menuitem"
                  className="w-full px-3 py-1.5 text-left hover:bg-rose-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
                  onClick={() => {
                    onToggleExcludeTag(tagContextMenu.tag.id);
                    setTagContextMenu(null);
                  }}
                >
                  <Ban className="w-3.5 h-3.5 text-rose-400" />
                  <span>{t('gridMenu.excludeNot')}</span>
                </button>
              )}

              <div className="border-t border-border-subtle my-1" role="separator" />

              {/* 4. Remove tag from this media */}
              {onToggleFileTag && (
                <button
                  type="button"
                  role="menuitem"
                  className="w-full px-3 py-1.5 text-left hover:bg-rose-600/30 hover:text-rose-200 text-rose-400 flex items-center gap-2 cursor-pointer transition-colors"
                  onClick={async () => {
                    const { file, tag } = tagContextMenu;
                    setTagContextMenu(null);
                    await onToggleFileTag(file.id, tag.id, true);
                  }}
                >
                  <X className="w-3.5 h-3.5 text-rose-400" />
                  <span>{t('gridMenu.removeTagFromItem')}</span>
                </button>
              )}

              {/* 5. Set as tag avatar */}
              {onOpenTagCropModal && (
                <button
                  type="button"
                  role="menuitem"
                  className="w-full px-3 py-1.5 text-left hover:bg-purple-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
                  onClick={() => {
                    const { file, tag } = tagContextMenu;
                    const tagItem = tags.find((tg) => tg.id === tag.id) || {
                      id: tag.id,
                      name: tag.name,
                      color: tag.color,
                      parent_id: tag.parent_id ?? null,
                      is_pinned: 0,
                      sort_order: 0,
                    };
                    const mediaPreviewUrl = resolveMediaPreviewUrl(file);

                    setTagContextMenu(null);
                    onOpenTagCropModal(tagItem, mediaPreviewUrl, file.id);
                  }}
                >
                  <Crop className="w-3.5 h-3.5 text-purple-400" />
                  <span>{t('gridMenu.setAsTagAvatar')}</span>
                </button>
              )}

              {/* 6. Edit tag */}
              {onOpenTagEditModal && (
                <button
                  type="button"
                  role="menuitem"
                  className="w-full px-3 py-1.5 text-left hover:bg-bg-raised-hover hover:text-text-primary flex items-center gap-2 cursor-pointer transition-colors"
                  onClick={() => {
                    const { tag } = tagContextMenu;
                    const tagItem = tags.find((tg) => tg.id === tag.id) || {
                      id: tag.id,
                      name: tag.name,
                      color: tag.color,
                      parent_id: tag.parent_id ?? null,
                      is_pinned: 0,
                      sort_order: 0,
                    };
                    setTagContextMenu(null);
                    onOpenTagEditModal(tagItem);
                  }}
                >
                  <Edit3 className="w-3.5 h-3.5 text-text-muted" />
                  <span>{t('gridMenu.editTag')}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </>
    );
  }
);
