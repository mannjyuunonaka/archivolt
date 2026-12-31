import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Star, Film, BookOpen, Layers } from 'lucide-react';
import type { MediaFileItem } from '../../types.ts';
import { releaseVideoElement, syncVideoMuteState } from '../../utils/lightboxMedia.ts';
import { useI18n } from '../../i18n/index.ts';

export interface HoverAnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

export interface GridHoverPreviewState {
  file: MediaFileItem;
  anchorRect: HoverAnchorRect;
}

export type HoverPreviewPlacement = 'right' | 'left' | 'top' | 'bottom';

/**
 * ホバー中カードの矩形位置と画面サイズから、画面外や下部選択ドックと被らない最適配置を計算する純粋関数
 */
export function computeHoverPreviewPosition(
  anchorRect: HoverAnchorRect,
  viewportW: number,
  viewportH: number,
  previewW: number,
  previewH: number,
  bottomMargin = 72
): { left: number; top: number; placement: HoverPreviewPlacement } {
  const EDGE_MARGIN = 12;
  const CARD_GAP = 14;
  const effectiveBottom = Math.max(EDGE_MARGIN + 80, viewportH - Math.max(EDGE_MARGIN, bottomMargin));

  const clampX = (x: number) =>
    Math.max(EDGE_MARGIN, Math.min(x, Math.max(EDGE_MARGIN, viewportW - previewW - EDGE_MARGIN)));
  const clampY = (y: number) =>
    Math.max(EDGE_MARGIN, Math.min(y, Math.max(EDGE_MARGIN, effectiveBottom - previewH)));

  const centeredY = clampY(anchorRect.top + anchorRect.height / 2 - previewH / 2);

  if (anchorRect.right + CARD_GAP + previewW <= viewportW - EDGE_MARGIN) {
    return {
      left: anchorRect.right + CARD_GAP,
      top: centeredY,
      placement: 'right',
    };
  }

  if (anchorRect.left - CARD_GAP - previewW >= EDGE_MARGIN) {
    return {
      left: anchorRect.left - CARD_GAP - previewW,
      top: centeredY,
      placement: 'left',
    };
  }

  const centeredX = clampX(anchorRect.left + anchorRect.width / 2 - previewW / 2);
  const spaceBelow = effectiveBottom - (anchorRect.bottom + CARD_GAP);
  const spaceAbove = anchorRect.top - CARD_GAP - EDGE_MARGIN;

  if (spaceBelow >= spaceAbove) {
    return {
      left: centeredX,
      top: clampY(anchorRect.bottom + CARD_GAP),
      placement: 'bottom',
    };
  }

  return {
    left: centeredX,
    top: clampY(anchorRect.top - CARD_GAP - previewH),
    placement: 'top',
  };
}

function formatDurationCompact(seconds: number): string {
  if (!seconds || seconds <= 0) return '0:00';
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatBytesCompact(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i > 1 ? 1 : 0)} ${units[i]}`;
}

interface GridHoverPreviewCardProps {
  preview: GridHoverPreviewState | null;
  activeFile?: MediaFileItem;
  stackBadge?: { activeIndex: number; totalCount: number } | null;
  isSelected: boolean;
  hasBottomDock: boolean;
}

/**
 * リスト上で一定時間カーソルを合わせたアイテムを浮動拡大表示する軽量オーバーレイ。
 * pointer-events-none を徹底し、複数選択モードのクリックやホバー判定を一切妨げない。
 */
export const GridHoverPreviewCard: React.FC<GridHoverPreviewCardProps> = React.memo(
  function GridHoverPreviewCard({
    preview,
    activeFile,
    stackBadge,
    isSelected,
    hasBottomDock,
  }) {
    const { t } = useI18n();
    const media = activeFile || preview?.file || null;
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const [imgFallback, setImgFallback] = useState<'primary' | 'thumbnail'>('primary');
    const [videoErrored, setVideoErrored] = useState(false);

    useEffect(() => {
      setImgFallback('primary');
      setVideoErrored(false);
    }, [media?.id]);

    useEffect(() => {
      const vid = videoRef.current;
      return () => {
        if (vid) releaseVideoElement(vid);
      };
    }, [media?.id]);

    if (!preview || !media || typeof document === 'undefined') {
      return null;
    }

    const viewportW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const viewportH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const previewW = Math.min(420, Math.max(280, Math.round(viewportW * 0.36)));
    const previewH = Math.min(460, Math.max(300, Math.round(viewportH * 0.64)));
    const bottomMargin = hasBottomDock ? 96 : 20;

    const { left, top } = computeHoverPreviewPosition(
      preview.anchorRect,
      viewportW,
      viewportH,
      previewW,
      previewH,
      bottomMargin
    );

    const isVideo =
      media.media_type === 'video' || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(media.filename || '');
    const isPdf = media.media_type === 'pdf';
    const isGif = !isVideo && (media.ext === '.gif' || /\.gif$/i.test(media.filename || ''));
    const version = media.thumb_version || 0;
    const rot = media.rotation || 0;
    const qs = `?v=${version}&r=${rot}`;

    const previewImgUrl = media.preview_path
      ? `/previews/${media.preview_path}${qs}`
      : `/api/media/${media.id}/preview${qs}`;
    const thumbFallbackUrl = media.thumbnail_path
      ? `/thumbnails/${media.thumbnail_path}${qs}`
      : `/api/media/${media.id}/thumbnail${qs}`;

    const primaryImgSrc = isGif ? `/stream/${media.id}` : previewImgUrl;
    const activeImgSrc = imgFallback === 'primary' ? primaryImgSrc : thumbFallbackUrl;

    const tags = media.tags || [];
    const visibleTags = tags.slice(0, 6);
    const extraTagsCount = Math.max(0, tags.length - visibleTags.length);
    const displayName = media.original_name || media.filename;

    return createPortal(
      <div
        role="tooltip"
        data-hover-preview-card="true"
        className="fixed z-40 pointer-events-none select-none bg-bg-surface/95 border border-border-strong rounded-xl shadow-2xl overflow-hidden flex flex-col animate-in fade-in duration-100"
        style={{
          left: `${Math.round(left)}px`,
          top: `${Math.round(top)}px`,
          width: `${previewW}px`,
          height: `${previewH}px`,
        }}
      >
        {/* 上部メディア表示領域 */}
        <div className="flex-1 min-h-0 bg-black/90 flex items-center justify-center relative overflow-hidden">
          {isVideo && !videoErrored ? (
            <video
              ref={(el) => {
                videoRef.current = el;
                if (el) syncVideoMuteState(el, true);
              }}
              key={`hp-vid-${media.id}`}
              muted
              autoPlay
              loop
              playsInline
              preload="auto"
              src={`/stream/${media.id}`}
              poster={previewImgUrl}
              onLoadedMetadata={(e) => syncVideoMuteState(e.currentTarget, true)}
              onPlay={(e) => syncVideoMuteState(e.currentTarget, true)}
              onPlaying={(e) => syncVideoMuteState(e.currentTarget, true)}
              onVolumeChange={(e) => syncVideoMuteState(e.currentTarget, true)}
              onError={() => setVideoErrored(true)}
              className="max-w-full max-h-full w-full h-full object-contain"
            />
          ) : (
            <img
              key={`hp-img-${media.id}-${imgFallback}`}
              src={activeImgSrc}
              alt={displayName}
              draggable={false}
              onError={() => {
                if (imgFallback === 'primary') {
                  setImgFallback('thumbnail');
                }
              }}
              className="max-w-full max-h-full w-full h-full object-contain"
              style={rot !== 0 ? { transform: `rotate(${rot}deg)` } : undefined}
            />
          )}

          {/* 左上: 選択状態・お気に入りバッジ */}
          <div className="absolute top-2 left-2 flex items-center gap-1.5">
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-bold flex items-center gap-1 shadow-sm ${
                isSelected
                  ? 'bg-accent-solid text-white'
                  : 'bg-black/70 text-text-primary border border-white/15'
              }`}
            >
              {isSelected && <Check className="w-3 h-3" strokeWidth={3} />}
              {isSelected ? t('hover.selected') : t('hover.unselected')}
            </span>
            {Boolean(media.is_favorite) && (
              <span className="p-1 rounded-full bg-black/70 border border-white/15 text-amber-400">
                <Star className="w-3 h-3 fill-amber-400" />
              </span>
            )}
          </div>

          {/* 右上: メディア種別・尺 / ページ数 */}
          {(isVideo || isPdf) && (
            <div className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/75 border border-white/15 text-[11px] font-mono tabular-nums-ui text-white flex items-center gap-1">
              {isVideo ? (
                <>
                  <Film className="w-3 h-3 text-sky-400" />
                  <span>{formatDurationCompact(media.duration || 0)}</span>
                </>
              ) : (
                <>
                  <BookOpen className="w-3 h-3 text-emerald-400" />
                  <span>{media.page_count ? `${media.page_count}P` : 'PDF'}</span>
                </>
              )}
            </div>
          )}

          {/* 左下: スタックスクラブ位置 */}
          {stackBadge && (
            <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-indigo-600/90 text-white text-[11px] font-bold tabular-nums-ui flex items-center gap-1 shadow">
              <Layers className="w-3 h-3" />
              <span>
                {stackBadge.activeIndex + 1} / {stackBadge.totalCount}
              </span>
            </div>
          )}
        </div>

        {/* 下部メタデータフッター */}
        <div className="px-3 py-2 bg-bg-surface border-t border-border-subtle space-y-1 shrink-0">
          <div className="text-xs font-semibold text-text-primary truncate">{displayName}</div>
          <div className="text-[11px] text-text-secondary font-mono tabular-nums-ui flex items-center gap-2 flex-wrap">
            {media.width > 0 && media.height > 0 && (
              <span>
                {media.width}×{media.height}
              </span>
            )}
            <span>{formatBytesCompact(media.file_size || 0)}</span>
            {isVideo && (media.duration || 0) > 0 && (
              <span>{formatDurationCompact(media.duration || 0)}</span>
            )}
            {isPdf && (media.page_count || 0) > 0 && <span>{t('hover.pages', { count: media.page_count ?? 0 })}</span>}
          </div>

          {visibleTags.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {visibleTags.map((t) => (
                <span
                  key={t.id}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-bg-sunken border border-border-default text-[10px] text-text-primary max-w-[110px] truncate"
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: t.color || '#3b82f6' }}
                  />
                  <span className="truncate">{t.name}</span>
                </span>
              ))}
              {extraTagsCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-bg-sunken border border-border-default text-[10px] text-text-muted">
                  +{extraTagsCount}
                </span>
              )}
            </div>
          )}
        </div>
      </div>,
      document.body
    );
  }
);
