import React from 'react';
import { Search, Plus, Ban, X, Crop, Edit3 } from 'lucide-react';
import type { MediaFileItem, TagItem } from '../types.ts';
import { useI18n } from '../i18n/index.ts';

export interface LightboxTagContextMenuState {
  mouseX: number;
  mouseY: number;
  tag: {
    id: number;
    name: string;
    color: string;
    parent_id?: number | null;
  };
}

interface LightboxTagContextMenuProps {
  menu: LightboxTagContextMenuState;
  file: MediaFileItem | null;
  tags: TagItem[];
  onClose: () => void;
  onJumpToTag?: (tagId: number, append?: boolean) => void;
  onToggleExcludeTag?: (tagId: number) => void;
  onRemoveTag: (tagId: number) => Promise<void>;
  onOpenTagCropModal?: (tag: TagItem, imageUrl: string, fileId?: number) => void;
  onOpenTagEditModal?: (tag: TagItem) => void;
}

export const LightboxTagContextMenu: React.FC<LightboxTagContextMenuProps> = React.memo(
  ({
    menu,
    file,
    tags,
    onClose,
    onJumpToTag,
    onToggleExcludeTag,
    onRemoveTag,
    onOpenTagCropModal,
    onOpenTagEditModal,
  }) => {
    const { t } = useI18n();
    const resolveFullTag = (): TagItem =>
      tags.find((tg) => tg.id === menu.tag.id) || {
        id: menu.tag.id,
        name: menu.tag.name,
        color: menu.tag.color,
        parent_id: menu.tag.parent_id ?? null,
        is_pinned: 0,
        sort_order: 0,
      };

    return (
      <div
        role="menu"
        aria-label={menu.tag.name}
        data-lightbox-tag-context="true"
        className="fixed z-50 bg-bg-surface border border-border-default rounded-xl shadow-2xl py-1 min-w-[210px] max-w-[280px] text-xs text-text-secondary animate-in fade-in zoom-in-95 duration-100 backdrop-blur-md select-none"
        style={{
          top: `${Math.max(
            12,
            Math.min(
              menu.mouseY,
              typeof window !== 'undefined' ? window.innerHeight - 260 : menu.mouseY
            )
          )}px`,
          left: `${Math.max(
            12,
            Math.min(
              menu.mouseX,
              typeof window !== 'undefined' ? window.innerWidth - 230 : menu.mouseX
            )
          )}px`,
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="px-3 py-1.5 text-[11px] font-semibold text-text-secondary border-b border-border-subtle flex items-center gap-1.5">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: menu.tag.color }}
          />
          <span className="truncate font-bold">#{menu.tag.name}</span>
        </div>

        <div className="py-1">
          <button
            type="button"
            role="menuitem"
            className="w-full px-3 py-1.5 text-left hover:bg-accent-solid hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
            onClick={() => {
              onJumpToTag?.(menu.tag.id, false);
              onClose();
            }}
          >
            <Search className="w-3.5 h-3.5 text-blue-400" />
            <span>{t('lightbox.tagCtx.filterOnly')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            className="w-full px-3 py-1.5 text-left hover:bg-accent-solid hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
            onClick={() => {
              onJumpToTag?.(menu.tag.id, true);
              onClose();
            }}
          >
            <Plus className="w-3.5 h-3.5 text-emerald-400" />
            <span>{t('lightbox.tagCtx.addAnd')}</span>
          </button>

          {onToggleExcludeTag && (
            <button
              type="button"
              role="menuitem"
              className="w-full px-3 py-1.5 text-left hover:bg-rose-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              onClick={() => {
                onToggleExcludeTag(menu.tag.id);
                onClose();
              }}
            >
              <Ban className="w-3.5 h-3.5 text-rose-400" />
              <span>{t('lightbox.tagCtx.excludeNot')}</span>
            </button>
          )}

          <div className="border-t border-border-subtle my-1" role="separator" />

          <button
            type="button"
            role="menuitem"
            className="w-full px-3 py-1.5 text-left hover:bg-rose-600/30 hover:text-rose-200 text-rose-400 flex items-center gap-2 cursor-pointer transition-colors"
            onClick={async () => {
              const tagId = menu.tag.id;
              onClose();
              await onRemoveTag(tagId);
            }}
          >
            <X className="w-3.5 h-3.5 text-rose-400" />
            <span>{t('lightbox.tagCtx.removeFromMedia')}</span>
          </button>

          {onOpenTagCropModal && file && (
            <button
              type="button"
              role="menuitem"
              className="w-full px-3 py-1.5 text-left hover:bg-purple-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
              onClick={() => {
                const tagItem = resolveFullTag();
                const hash = file.content_hash || file.file_hash;
                const mediaPreviewUrl = file.preview_path
                  ? `/previews/${file.preview_path}`
                  : file.thumbnail_path
                    ? `/thumbnails/${file.thumbnail_path}`
                    : hash
                      ? `/previews/${hash}_preview.webp`
                      : `/api/media/${file.id}/preview`;

                onClose();
                onOpenTagCropModal(tagItem, mediaPreviewUrl, file.id);
              }}
            >
              <Crop className="w-3.5 h-3.5 text-purple-400" />
              <span>{t('lightbox.tagCtx.setIcon')}</span>
            </button>
          )}

          {onOpenTagEditModal && (
            <button
              type="button"
              role="menuitem"
              className="w-full px-3 py-1.5 text-left hover:bg-bg-raised-hover hover:text-text-primary flex items-center gap-2 cursor-pointer transition-colors"
              onClick={() => {
                const tagItem = resolveFullTag();
                onClose();
                onOpenTagEditModal(tagItem);
              }}
            >
              <Edit3 className="w-3.5 h-3.5 text-text-muted" />
              <span>{t('lightbox.tagCtx.editTag')}</span>
            </button>
          )}
        </div>
      </div>
    );
  }
);

LightboxTagContextMenu.displayName = 'LightboxTagContextMenu';
