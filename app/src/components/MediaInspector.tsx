import React, { useState, useMemo } from 'react';
import {
  Star,
  Pin,
  Tag as TagIcon,
  Plus,
  X,
  Folder,
  Maximize2,
  Fingerprint,
  Trash2,
  RotateCw,
  Sparkles,
} from 'lucide-react';
import type { MediaFileItem, TagItem, FileTagBadge } from '../types.ts';
import { HierarchicalTagPicker } from './HierarchicalTagPicker.tsx';
import { formatDuration } from './VirtualMediaGrid.tsx';
import { useI18n } from '../i18n/index.ts';

export interface MediaInspectorProps {
  file: MediaFileItem;
  tags: TagItem[];
  onToggleTag: (tagId: number, hasTag: boolean) => Promise<void> | void;
  onToggleFavorite?: (fileId: number, isFavorite?: boolean) => void | Promise<void>;
  onTrashSingle?: (fileId: number) => Promise<void> | void;
  onRotateFile?: (fileId: number, nextRotation: number) => Promise<void> | void;
  onOpenAiSimilar?: (file: MediaFileItem) => void;
  onClose?: () => void;
  className?: string;
  tagWeightMap?: Map<number, number>;
}

export const MediaInspector: React.FC<MediaInspectorProps> = ({
  file,
  tags,
  onToggleTag,
  onToggleFavorite,
  onTrashSingle,
  onRotateFile,
  onOpenAiSimilar,
  onClose,
  className = '',
  tagWeightMap,
}) => {
  const { t } = useI18n();
  const [showTagPicker, setShowTagPicker] = useState(false);

  const attachedTagIds = useMemo(() => {
    return new Set((file.tags || []).map((t) => t.id));
  }, [file.tags]);

  const pinnedTags = useMemo(() => {
    return tags.filter((t) => t.is_pinned === 1);
  }, [tags]);

  // タグを階層重み順（親タグ優先）にソートして表示
  const sortedAttachedTags = useMemo<FileTagBadge[]>(() => {
    if (!file.tags) return [];
    if (!tagWeightMap) return file.tags;
    return [...file.tags].sort((a, b) => {
      const wA = tagWeightMap.get(a.id) ?? 999999;
      const wB = tagWeightMap.get(b.id) ?? 999999;
      return wA - wB;
    });
  }, [file.tags, tagWeightMap]);

  const handleToggleSingleTag = async (tagId: number) => {
    const hasTag = attachedTagIds.has(tagId);
    await onToggleTag(tagId, hasTag);
  };

  return (
    <div className={`space-y-5 text-text-secondary ${className}`}>
      {/* 1. Favorite Toggle */}
      {onToggleFavorite && (
        <div className="flex items-center justify-between pb-3 border-b border-border-subtle">
          <span className="text-xs font-semibold text-text-muted">{t('lightbox.favorite')}</span>
          <button
            type="button"
            aria-pressed={Boolean(file.is_favorite)}
            onClick={() => void onToggleFavorite(file.id, !Boolean(file.is_favorite))}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
              file.is_favorite
                ? 'bg-amber-500/20 text-amber-300 border border-amber-400/50'
                : 'bg-bg-raised text-text-secondary hover:bg-bg-raised-hover border border-border-default'
            }`}
          >
            <Star
              className={`w-4 h-4 ${
                file.is_favorite ? 'text-amber-400 fill-amber-400' : 'text-text-muted'
              }`}
            />
            <span>{file.is_favorite ? t('inspector.favorited') : t('inspector.addFavorite')}</span>
          </button>
        </div>
      )}

      {/* 2. Pinned Tags Quick Toggle */}
      {pinnedTags.length > 0 && (
        <div className="space-y-2">
          <div className="text-xs font-semibold text-amber-400 flex items-center gap-1.5">
            <Pin className="w-3.5 h-3.5" />
            {t('inspector.pinnedTagsHeading')}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {pinnedTags.map((tag) => {
              const active = attachedTagIds.has(tag.id);
              return (
                <button
                  key={tag.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => void handleToggleSingleTag(tag.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95 ${
                    active
                      ? 'text-white ring-2 ring-white shadow-md'
                      : 'bg-bg-sunken text-text-secondary hover:bg-bg-surface-hover border border-border-default'
                  }`}
                  style={active ? { backgroundColor: tag.color } : undefined}
                >
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: active ? '#fff' : tag.color }}
                  />
                  <span>#{tag.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Attached Tags Summary & Add Tag Button */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="text-xs font-semibold text-text-secondary flex items-center gap-1.5">
            <TagIcon className="w-3.5 h-3.5 text-blue-400" />
            <span className="tabular-nums-ui">{t('inspector.attachedTagsHeading', { count: file.tags?.length || 0 })}</span>
          </div>
          <button
            type="button"
            aria-expanded={showTagPicker}
            onClick={() => setShowTagPicker((prev) => !prev)}
            className="px-2.5 py-1 rounded-lg bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-blue-300 text-xs font-semibold flex items-center gap-1 transition-colors shadow-xs"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{showTagPicker ? t('inspector.closePicker') : t('inspector.addTag')}</span>
          </button>
        </div>

        {/* 付与中タグ一覧 */}
        <div className="flex flex-wrap gap-1.5 min-h-[30px] p-2 rounded-xl bg-bg-sunken border border-border-subtle">
          {sortedAttachedTags.length > 0 ? (
            sortedAttachedTags.map((tag) => (
              <button
                key={tag.id}
                type="button"
                onClick={() => void handleToggleSingleTag(tag.id)}
                className="px-2.5 py-1 rounded-lg text-xs font-medium flex items-center gap-1.5 bg-blue-600/30 text-blue-200 border border-blue-500/40 hover:bg-rose-600/30 hover:border-rose-500/40 hover:text-rose-200 transition-colors group"
                title={t('inspector.clickToRemoveTag')}
              >
                <span
                  className="w-2 h-2 rounded-full"
                  style={{ backgroundColor: tag.color }}
                />
                <span>#{tag.name}</span>
                <X className="w-3 h-3 opacity-60 group-hover:opacity-100" />
              </button>
            ))
          ) : (
            <span className="text-xs text-text-muted italic py-1 px-1">
              {t('inspector.noTagsAssigned')}
            </span>
          )}
        </div>

        {/* 階層式タグ追加ピッカー（インライン展開またはポップオーバー） */}
        {showTagPicker && (
          <div className="pt-1 animate-in fade-in duration-150">
            <HierarchicalTagPicker
              tags={tags}
              assignedTagIds={attachedTagIds}
              onToggleTag={handleToggleSingleTag}
              onClose={() => setShowTagPicker(false)}
              title={t('inspector.tagPickerTitle')}
              className="w-full shadow-xl"
            />
          </div>
        )}
      </div>

      {/* 4. File Metadata (PC横画面向け・縦画面/モバイルでは非表示) */}
      <div className="pt-3 border-t border-border-subtle space-y-2 text-xs text-text-muted max-lg:hidden portrait:hidden">
        <div className="font-semibold text-text-secondary">{t('inspector.fileInfo')}</div>
        <div className="flex items-center gap-2">
          <Folder className="w-3.5 h-3.5 text-text-muted shrink-0" />
          <span className="truncate" title={file.relative_path}>
            {file.folder_name ? `${file.folder_name} / ` : ''}{file.relative_path}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Maximize2 className="w-3.5 h-3.5 text-text-muted shrink-0" />
          <span className="tabular-nums-ui">
            {file.width} × {file.height} px
            {file.aspect_ratio ? ` (${t('inspector.aspectRatio', { ratio: file.aspect_ratio })})` : ''}
            {file.media_type === 'video' && file.duration ? ` • ${formatDuration(file.duration)}` : ''}
          </span>
        </div>
        {file.file_hash && (
          <div className="flex items-center gap-2">
            <Fingerprint className="w-3.5 h-3.5 text-text-muted shrink-0" />
            <span className="font-mono text-[11px] text-text-muted truncate">
              Hash: {file.file_hash}
            </span>
          </div>
        )}
      </div>

      {/* AI Visual Similarity Search */}
      {file.media_type === 'image' && onOpenAiSimilar && (
        <div className="pt-3 border-t border-border-subtle">
          <button
            type="button"
            onClick={() => onOpenAiSimilar(file)}
            className="w-full py-2 px-3 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 border border-violet-500/50 text-violet-200 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-violet-300" />
            <span>{t('inspector.aiSimilarShort')}</span>
          </button>
        </div>
      )}

      {/* 5. Danger Zone / Actions */}
      {onTrashSingle && (
        <div className="pt-3 border-t border-border-subtle">
          <button
            type="button"
            onClick={() => void onTrashSingle(file.id)}
            className="w-full py-2 px-3 rounded-lg bg-rose-950/30 hover:bg-rose-900/40 border border-rose-800/40 text-rose-300 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-400" />
            <span>{t('inspector.moveToTrash')}</span>
          </button>
        </div>
      )}
    </div>
  );
};
