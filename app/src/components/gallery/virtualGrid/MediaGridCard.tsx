import React, { useState, useEffect } from 'react';
import {
  Check,
  Star,
  Film,
  GripHorizontal,
  Layers,
  Sparkles,
  FileText,
} from 'lucide-react';
import type { MediaFileItem } from '../../../types.ts';
import type { StackScrubState } from '../../../hooks/useGridHoverAndScrub.ts';
import { isLightColor, getColorVisibilityClass } from '../../../constants/tagColors.ts';
import { useI18n } from '../../../i18n/index.ts';
import {
  computeAspectImageHeight,
  getMediaItemAspectRatio,
  isVideoMediaFile,
  resolveMediaThumbUrl,
} from './gridUtils.ts';

export type CardTagBadge = {
  id: number;
  name: string;
  color: string;
  parent_id?: number | null;
};

interface GridThumbnailImageProps {
  file: MediaFileItem;
  isFastScrolling: boolean;
  aspectRatio: string;
  className?: string;
  isSelected?: boolean;
  isHovered?: boolean;
}

const GridThumbnailImage: React.FC<GridThumbnailImageProps> = React.memo(({
  file,
  isFastScrolling,
  aspectRatio,
  className,
  isSelected,
  isHovered = false,
}) => {
  // 高速ジャンプ中以外は、画面内およびバッファ（overscan）に入った時点で先行ロードを実行
  const [shouldLoad, setShouldLoad] = useState<boolean>(!isFastScrolling);
  const [animError, setAnimError] = useState<boolean>(false);

  useEffect(() => {
    if (!isFastScrolling && !shouldLoad) {
      setShouldLoad(true);
    }
  }, [isFastScrolling, shouldLoad]);

  useEffect(() => {
    if (!isHovered) {
      setAnimError(false);
    }
  }, [isHovered]);

  const isVideo = isVideoMediaFile(file);
  const thumbUrl = resolveMediaThumbUrl(file);
  const animUrl = `/api/media/${file.id}/animated-preview`;
  const activeSrc = isVideo && isHovered && !animError ? animUrl : thumbUrl;

  if (!shouldLoad) {
    // 高速ジャンプ中のみ通信ゼロ・最軽量スケルトンを表示
    return (
      <div
        className="w-full h-full bg-bg-sunken flex items-center justify-center animate-pulse"
        style={{ aspectRatio }}
      >
        <div className="w-6 h-6 rounded-full bg-bg-raised/60" />
      </div>
    );
  }

  return (
    <img
      src={activeSrc}
      alt={file.original_name || file.filename}
      width={file.width > 0 ? file.width : 360}
      height={file.height > 0 ? file.height : 360}
      loading="lazy"
      decoding="async" // メインスレッドをブロックせず非同期でビットマップ展開
      className={
        className ||
        `w-full h-full object-cover transition-opacity duration-150 ${
          isSelected ? 'scale-95 opacity-85' : ''
        }`
      }
      onLoad={(e) => {
        (e.currentTarget as HTMLElement).style.opacity = '1';
      }}
      onError={() => {
        if (isHovered && !animError) {
          setAnimError(true);
        }
      }}
      ref={(img) => {
        if (img && img.complete) {
          img.style.opacity = '1';
        }
      }}
      style={{ opacity: 0, aspectRatio }}
    />
  );
});

export interface MediaGridCardProps {
  file: MediaFileItem;
  gridMode: 'square' | 'aspect';
  cellWidth: number;
  isFastScrolling: boolean;
  isSelected: boolean;
  selectedCountForDragBadge: number;
  selectionMode: boolean;
  isCustomOrder: boolean;
  isMarqueeActive: boolean;
  collapseStacks: boolean;
  isCardHovered: boolean;
  activeStackScrub: StackScrubState | null;
  reorderDropPos: 'before' | 'after' | null;
  sortedFileTags: ReadonlyArray<CardTagBadge>;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerEnter: (file: MediaFileItem, e: React.PointerEvent<HTMLDivElement>) => void;
  onPointerLeave: (fileId: number) => void;
  onMouseEnter: (file: MediaFileItem) => void;
  onMouseMove: (file: MediaFileItem, e: React.MouseEvent<HTMLDivElement>) => void;
  onMouseLeave: (fileId: number) => void;
  onDragStart: (e: React.DragEvent<HTMLElement>, file: MediaFileItem) => void;
  onDragEnd: () => void;
  onDragOver: (e: React.DragEvent<HTMLElement>, file: MediaFileItem) => void;
  onDragLeave: (e: React.DragEvent<HTMLElement>, file: MediaFileItem) => void;
  onDrop: (e: React.DragEvent<HTMLElement>, file: MediaFileItem) => void;
  onContextMenu: (e: React.MouseEvent<HTMLElement>, file: MediaFileItem) => void;
  onTouchStart: (file: MediaFileItem, e: React.TouchEvent<HTMLDivElement>) => void;
  onTouchMove: (e: React.TouchEvent<HTMLDivElement>) => void;
  onTouchEnd: (file: MediaFileItem, e: React.TouchEvent<HTMLDivElement>) => void;
  onTouchCancel: () => void;
  onCardClick: (file: MediaFileItem, e: React.MouseEvent<HTMLDivElement>) => void;
  onToggleSelect: (id: number, shiftKey?: boolean) => void;
  onToggleFavorite?: (fileId: number, isFavorite: boolean) => void;
  onOpenStackManager?: (file: MediaFileItem) => void;
  onToggleIncludeTag?: (tagId: number, append?: boolean) => void;
  onOpenTagContextMenu: (
    e: React.MouseEvent | { clientX: number; clientY: number },
    tag: CardTagBadge,
    file: MediaFileItem
  ) => void;
  onTouchStartTagBadge: (
    e: React.TouchEvent,
    tag: CardTagBadge,
    file: MediaFileItem
  ) => void;
  onTouchEndTagBadge: () => void;
}

export const MediaGridCard: React.FC<MediaGridCardProps> = React.memo(({
  file,
  gridMode,
  cellWidth,
  isFastScrolling,
  isSelected,
  selectedCountForDragBadge,
  selectionMode,
  isCustomOrder,
  isMarqueeActive,
  collapseStacks,
  isCardHovered,
  activeStackScrub,
  reorderDropPos,
  sortedFileTags,
  onPointerDown,
  onPointerEnter,
  onPointerLeave,
  onMouseEnter,
  onMouseMove,
  onMouseLeave,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
  onContextMenu,
  onTouchStart,
  onTouchMove,
  onTouchEnd,
  onTouchCancel,
  onCardClick,
  onToggleSelect,
  onToggleFavorite,
  onOpenStackManager,
  onToggleIncludeTag,
  onOpenTagContextMenu,
  onTouchStartTagBadge,
  onTouchEndTagBadge,
}) => {
  const { t } = useI18n();
  const displayName = file.original_name || file.filename;
  const itemAspectRatio = getMediaItemAspectRatio(file, gridMode);
  const isStack = collapseStacks && Boolean(file.stack_id) && (file.stack_count || 1) > 1;
  const isStackScrubbing = isStack && activeStackScrub !== null;
  const displayFile =
    isStackScrubbing && activeStackScrub.activeFile ? activeStackScrub.activeFile : file;

  return (
    <div
      data-file-id={file.id}
      data-media-card="true"
      draggable={!isMarqueeActive && (isCustomOrder || isSelected)}
      onPointerDown={onPointerDown}
      onPointerEnter={(e) => onPointerEnter(file, e)}
      onPointerLeave={() => onPointerLeave(file.id)}
      onMouseEnter={() => onMouseEnter(file)}
      onMouseMove={(e) => onMouseMove(file, e)}
      onMouseLeave={() => onMouseLeave(file.id)}
      onDragStart={(e) => onDragStart(e, file)}
      onDragEnd={onDragEnd}
      onDragOver={(e) => onDragOver(e, file)}
      onDragLeave={(e) => onDragLeave(e, file)}
      onDrop={(e) => onDrop(e, file)}
      onContextMenu={(e) => onContextMenu(e, file)}
      onTouchStart={(e) => onTouchStart(file, e)}
      onTouchMove={onTouchMove}
      onTouchEnd={(e) => onTouchEnd(file, e)}
      onTouchCancel={onTouchCancel}
      onClick={(e) => onCardClick(file, e)}
      style={{
        WebkitTouchCallout: 'none',
        WebkitUserSelect: 'none',
        userSelect: 'none',
      }}
      className={`group relative transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] duration-150 ${
        isCustomOrder || isSelected ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
      } ${
        gridMode === 'square'
          ? 'rounded-md bg-bg-sunken'
          : 'rounded-xl bg-bg-surface border border-border-default flex flex-col justify-between p-1.5'
      } ${
        isSelected
          ? 'ring-2 ring-accent-solid ring-offset-1 ring-offset-bg-canvas'
          : isStack
          ? 'shadow-[3px_-3px_0_0_var(--color-bg-surface),3px_-3px_0_1px_rgba(99,102,241,0.5)] ring-1 ring-indigo-500/60 hover:ring-indigo-400'
          : file.stack_id
          ? 'ring-1 ring-indigo-500/40 hover:ring-indigo-400'
          : 'hover:border-border-strong'
      }`}
    >
      {/* Visual Drop Reorder Insertion Indicator */}
      {isCustomOrder && reorderDropPos && (
        <div
          className={`absolute top-0 bottom-0 z-30 pointer-events-none transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
            reorderDropPos === 'before'
              ? '-left-1 w-1.5 bg-accent-solid shadow-[0_0_12px_rgba(59,130,246,0.9)] rounded-full'
              : '-right-1 w-1.5 bg-accent-solid shadow-[0_0_12px_rgba(59,130,246,0.9)] rounded-full'
          }`}
        />
      )}

      {/* Thumbnail Container */}
      <div
        className={`relative w-full overflow-hidden outline outline-1 -outline-offset-1 outline-white/10 ${
          gridMode === 'square'
            ? 'aspect-square rounded-md'
            : 'flex items-center justify-center bg-bg-sunken rounded-md'
        }`}
        style={
          gridMode === 'aspect'
            ? {
                height: `${computeAspectImageHeight(cellWidth, file.aspect_ratio || 1)}px`,
              }
            : undefined
        }
      >
        <GridThumbnailImage
          file={displayFile}
          isFastScrolling={isFastScrolling}
          aspectRatio={itemAspectRatio}
          className={`w-full h-full transition-opacity duration-150 ${
            gridMode === 'square'
              ? 'object-cover group-hover:scale-[1.03]'
              : 'object-contain'
          } ${isSelected ? 'scale-95 opacity-85' : ''}`}
          isSelected={isSelected}
          isHovered={isCardHovered}
        />

        {/* Subtle bottom gradient overlay */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />

        {/* Stack (Series / Variations) Badge */}
        {Boolean(file.stack_id) && (
          <button
            type="button"
            data-stack-btn="true"
            onClick={(e) => {
              e.stopPropagation();
              onOpenStackManager?.(file);
            }}
            title={t('grid.stackBadgeTitle', { count: file.stack_count || 1 })}
            className={`absolute top-1.5 left-1.5 px-2 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-1 shadow-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] z-10 cursor-pointer tabular-nums-ui ${
              isStackScrubbing
                ? 'bg-indigo-600 text-white ring-1 ring-indigo-400 scale-105 shadow-indigo-500/40'
                : 'bg-indigo-950/90 hover:bg-indigo-600 text-indigo-200 hover:text-white border border-indigo-400/50'
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-indigo-300" />
            <span>
              {isStackScrubbing
                ? `${activeStackScrub.activeIndex + 1}/${activeStackScrub.totalCount}`
                : file.stack_count || 1}
            </span>
          </button>
        )}

        {/* Animation Badge (GIF / Animated WebP) */}
        {(Boolean(file.is_animated) || file.ext === '.gif') && !file.stack_id && (
          <div
            className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-emerald-950/90 text-emerald-300 border border-emerald-500/40 text-[9px] font-bold shadow-xs flex items-center gap-1 z-10 select-none pointer-events-none"
            title={file.ext === '.gif' ? t('grid.gifAnim') : t('grid.webpAnim')}
          >
            <Sparkles className="w-2.5 h-2.5 text-emerald-400" />
            <span>{file.ext === '.gif' ? 'GIF' : 'ANIM'}</span>
          </div>
        )}

        {/* PDF Badge */}
        {file.media_type === 'pdf' && !file.stack_id && (
          <div
            className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-rose-950/90 text-rose-200 border border-rose-500/40 text-[9px] font-bold shadow-xs flex items-center gap-1 z-10 select-none pointer-events-none tabular-nums-ui"
            title={
              file.page_count
                ? t('grid.pdfPagesTitle', { count: file.page_count })
                : t('grid.pdfDocTitle')
            }
          >
            <FileText className="w-2.5 h-2.5 text-rose-400" />
            <span>
              {typeof file.volume_number === 'number' && Number.isFinite(file.volume_number)
                ? t('grid.volumeLabel', {
                    vol: file.volume_number,
                    pages: file.page_count && file.page_count > 0 ? ` · ${file.page_count}P` : '',
                  })
                : file.page_count && file.page_count > 0
                ? `PDF · ${file.page_count}P`
                : 'PDF'}
            </span>
          </div>
        )}

        {/* Stack Scrubbing Progress Bar */}
        {isStack && isStackScrubbing && (
          <div className="absolute bottom-0 inset-x-0 h-1 bg-black/70 z-20 overflow-hidden flex pointer-events-none">
            {Array.from({ length: activeStackScrub.totalCount }).map((_, idx) => (
              <div
                key={idx}
                className={`flex-1 h-full border-r border-black/30 transition-colors ${
                  idx === activeStackScrub.activeIndex
                    ? 'bg-indigo-400'
                    : idx < activeStackScrub.activeIndex
                    ? 'bg-indigo-600/70'
                    : 'bg-white/20'
                }`}
              />
            ))}
          </div>
        )}

        {/* Direct Drag Handle */}
        <div
          data-drag-handle="true"
          draggable={true}
          onDragStart={(e) => {
            e.stopPropagation();
            onDragStart(e, file);
          }}
          onDragEnd={(e) => {
            e.stopPropagation();
            onDragEnd();
          }}
          onClick={(e) => e.stopPropagation()}
          title={
            isSelected
              ? t('grid.dragSelectedTitle', { count: selectedCountForDragBadge })
              : t('grid.dragSingleTitle')
          }
          className={`absolute top-1.5 ${
            file.stack_id ? 'left-14' : 'left-1.5'
          } px-1.5 py-1 rounded-md bg-black/75 hover:bg-blue-600 text-white text-[10px] font-semibold flex items-center gap-1 cursor-grab active:cursor-grabbing transition-opacity z-10 ${
            isSelected
              ? 'opacity-100 bg-blue-600/90 shadow-md'
              : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          <GripHorizontal className="w-3.5 h-3.5" />
          {isSelected && selectedCountForDragBadge > 1 && (
            <span className="tabular-nums-ui">
              {t('grid.moveCountLabel', { count: selectedCountForDragBadge })}
            </span>
          )}
        </div>

        {/* Selection Checkbox Button */}
        <button
          type="button"
          data-select-btn="true"
          aria-pressed={isSelected}
          onClick={(e) => {
            e.stopPropagation();
            if (e.shiftKey) e.preventDefault();
            onToggleSelect(file.id, e.shiftKey);
          }}
          aria-label={isSelected ? t('grid.deselectAria') : t('grid.selectAria')}
          className={`absolute top-1.5 right-1.5 w-7 h-7 rounded-full flex items-center justify-center transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] z-10 cursor-pointer ${
            isSelected
              ? 'bg-accent-solid text-white shadow-md scale-105'
              : selectionMode
              ? 'bg-black/70 text-white/90 border border-white/50'
              : 'bg-black/55 text-white/85 border border-white/30 opacity-85 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100'
          }`}
        >
          <Check className="w-4 h-4 stroke-[2.5]" />
        </button>

        {/* Favorite Star Button (0ms Optimistic toggle) */}
        <button
          type="button"
          data-fav-btn="true"
          aria-pressed={Boolean(file.is_favorite)}
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite?.(file.id, !Boolean(file.is_favorite));
          }}
          aria-label={file.is_favorite ? t('grid.unfavAria') : t('grid.favAria')}
          title={file.is_favorite ? t('grid.unfavAria') : t('grid.favAria')}
          className={`absolute top-1.5 right-9.5 w-7 h-7 rounded-full flex items-center justify-center transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] z-10 cursor-pointer ${
            file.is_favorite
              ? 'bg-black/70 text-amber-400 shadow-md scale-105'
              : 'bg-black/55 text-white/75 hover:text-amber-300 border border-white/25 opacity-85 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100'
          }`}
        >
          <Star
            className={`w-3.5 h-3.5 transition-transform active:scale-125 ${
              file.is_favorite
                ? 'text-amber-400 fill-amber-400 scale-110'
                : 'text-text-secondary hover:text-amber-300'
            }`}
          />
        </button>

        {/* Rating Star Badge */}
        {file.rating > 0 && (
          <div className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-amber-400 flex items-center gap-0.5 tabular-nums-ui">
            <Star className="w-2.5 h-2.5 fill-amber-400" />
            <span>{file.rating}</span>
          </div>
        )}

        {/* Tag Color Badges in Square Mode */}
        {gridMode === 'square' && sortedFileTags.length > 0 && (
          <div
            className="absolute bottom-1.5 left-1.5 flex items-center gap-1 max-w-[75%] overflow-hidden z-10"
            onClick={(e) => e.stopPropagation()}
          >
            {sortedFileTags.slice(0, 4).map((tagItem) => (
              <button
                key={tagItem.id}
                type="button"
                title={t('grid.tagChipTitle', { name: tagItem.name })}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleIncludeTag?.(tagItem.id, e.shiftKey || e.ctrlKey || e.metaKey);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpenTagContextMenu(e, tagItem, file);
                }}
                onTouchStart={(e) => onTouchStartTagBadge(e, tagItem, file)}
                onTouchEnd={onTouchEndTagBadge}
                onTouchMove={onTouchEndTagBadge}
                onTouchCancel={onTouchEndTagBadge}
                className={`px-1.5 py-0.2 rounded text-[10px] font-medium shadow-xs truncate max-w-[72px] cursor-pointer hover:brightness-125 hover:scale-105 active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${getColorVisibilityClass(
                  tagItem.color
                )}`}
                style={{
                  backgroundColor: `${tagItem.color}dd`,
                  color: isLightColor(tagItem.color) ? '#09090b' : '#ffffff',
                }}
              >
                {tagItem.name}
              </button>
            ))}
            {sortedFileTags.length > 4 && (
              <span className="px-1 rounded bg-black/80 text-[10px] text-text-secondary tabular-nums-ui">
                +{sortedFileTags.length - 4}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Allusion Aspect Mode Footer (Filename + Tag Badges) */}
      {gridMode === 'aspect' && (
        <div className="pt-1.5 px-1 flex flex-col gap-1 min-w-0">
          <div className="flex items-center justify-between gap-1 text-[11px] text-text-primary min-w-0">
            <span className="truncate font-medium min-w-0" title={displayName}>
              {displayName}
            </span>
            {file.media_type === 'video' ? (
              <span className="text-[10px] text-text-muted shrink-0">
                <Film className="w-3 h-3 inline text-purple-400" />
              </span>
            ) : (
              <span className="text-[10px] text-text-muted font-mono tabular-nums-ui shrink-0 max-lg:hidden portrait:hidden">
                {file.width}×{file.height}
              </span>
            )}
          </div>
          <div
            className="flex items-center gap-1 overflow-x-auto no-scrollbar min-h-[18px]"
            onClick={(e) => e.stopPropagation()}
          >
            {sortedFileTags.length > 0 ? (
              sortedFileTags.map((tagItem) => (
                <button
                  key={tagItem.id}
                  type="button"
                  title={t('grid.tagChipTitle', { name: tagItem.name })}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleIncludeTag?.(tagItem.id, e.shiftKey || e.ctrlKey || e.metaKey);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenTagContextMenu(e, tagItem, file);
                  }}
                  onTouchStart={(e) => onTouchStartTagBadge(e, tagItem, file)}
                  onTouchEnd={onTouchEndTagBadge}
                  onTouchMove={onTouchEndTagBadge}
                  onTouchCancel={onTouchEndTagBadge}
                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 leading-none cursor-pointer hover:brightness-125 hover:scale-105 active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${getColorVisibilityClass(
                    tagItem.color
                  )}`}
                  style={{
                    backgroundColor: `${tagItem.color}cc`,
                    color: isLightColor(tagItem.color) ? '#09090b' : '#ffffff',
                  }}
                >
                  #{tagItem.name}
                </button>
              ))
            ) : (
              <span className="text-[10px] text-text-muted italic">{t('grid.untagged')}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
});
