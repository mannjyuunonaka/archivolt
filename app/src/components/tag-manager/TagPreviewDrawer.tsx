import React, { useState, useRef, useEffect } from 'react';
import {
  Tag as TagIcon,
  X,
  ExternalLink,
  RefreshCw,
  Image as ImageIcon,
  Crop,
} from 'lucide-react';
import type { TagItem, MediaFileItem, TagUpdatePayload } from '../../types.ts';
import { getColorVisibilityClass } from '../../constants/tagColors.ts';
import {
  readSavedMuteState,
  saveMuteState,
  syncVideoMuteState,
  releaseVideoElement,
} from '../../utils/lightboxMedia.ts';
import { useI18n } from '../../i18n/index.ts';

export type TagManagerUpdatePayload = TagUpdatePayload;

interface TagPreviewDrawerProps {
  previewTag: TagItem | null;
  onClose: () => void;
  onUpdatePreviewTag: React.Dispatch<React.SetStateAction<TagItem | null>>;
  onOpenTagInGallery: (tagId: number) => void;
  onOpenTagCropModal?: (tag: TagItem, imageUrl: string, fileId?: number) => void;
  onUpdateTag: (id: number, payload: TagManagerUpdatePayload) => Promise<void>;
}

export const TagPreviewDrawer: React.FC<TagPreviewDrawerProps> = React.memo(({
  previewTag,
  onClose,
  onUpdatePreviewTag,
  onOpenTagInGallery,
  onOpenTagCropModal,
  onUpdateTag,
}) => {
  const { t } = useI18n();
  const [previewFiles, setPreviewFiles] = useState<MediaFileItem[]>([]);
  const [isLoadingPreview, setIsLoadingPreview] = useState<boolean>(false);
  const [previewZoomMedia, setPreviewZoomMedia] = useState<MediaFileItem | null>(null);
  const [hoveredPreviewVideoId, setHoveredPreviewVideoId] = useState<number | null>(null);
  const previewHoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const zoomVideoRef = useRef<HTMLVideoElement | null>(null);
  const zoomVideoReadyRef = useRef<boolean>(false);

  useEffect(() => {
    zoomVideoReadyRef.current = false;
    const vid = zoomVideoRef.current;
    return () => {
      if (vid) releaseVideoElement(vid);
    };
  }, [previewZoomMedia?.id]);

  // プレビュー用メディア取得（上位60件の軽量フェッチ）
  useEffect(() => {
    if (!previewTag) {
      setPreviewFiles([]);
      setPreviewZoomMedia(null);
      setHoveredPreviewVideoId(null);
      return;
    }
    let isMounted = true;
    setIsLoadingPreview(true);

    fetch('/api/media/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        includeTagIds: [previewTag.id],
        limit: 60,
        recursive: true,
        sortBy: 'taken_at',
        sortOrder: 'desc',
      }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (isMounted) {
          setPreviewFiles(data.items || data.files || []);
        }
      })
      .catch((err) => console.error('Failed to fetch preview files:', err))
      .finally(() => {
        if (isMounted) setIsLoadingPreview(false);
      });

    return () => {
      isMounted = false;
    };
  }, [previewTag]);

  useEffect(() => {
    return () => {
      if (previewHoverTimeoutRef.current) clearTimeout(previewHoverTimeoutRef.current);
    };
  }, []);

  useEffect(() => {
    if (!previewZoomMedia) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setPreviewZoomMedia(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [previewZoomMedia]);

  if (!previewTag && !previewZoomMedia) {
    return null;
  }

  return (
    <>
      {/* 右サイドスライド・タグメディアプレビューパネル */}
      {previewTag && (
        <aside className="fixed inset-y-0 right-0 z-40 w-80 sm:w-96 bg-bg-surface/95 border-l border-border-default shadow-2xl backdrop-blur-md flex flex-col animate-in slide-in-from-right duration-200">
          <div className="h-14 px-4 border-b border-border-default flex items-center justify-between shrink-0 bg-bg-sunken">
            <div className="flex items-center gap-2 min-w-0">
              {previewTag.thumbnail_url ? (
                <span
                  className="w-6 h-6 rounded-full shrink-0 flex items-center justify-center p-[1.5px] shadow-xs"
                  style={{ backgroundColor: previewTag.color || '#3b82f6' }}
                >
                  <img
                    src={previewTag.thumbnail_url}
                    alt={previewTag.name}
                    className="w-full h-full rounded-full object-cover bg-bg-surface"
                    loading="lazy"
                  />
                </span>
              ) : (
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 shadow-xs ${getColorVisibilityClass(
                    previewTag.color || '#3b82f6'
                  )}`}
                  style={{ backgroundColor: previewTag.color || '#3b82f6' }}
                />
              )}
              <div className="min-w-0">
                <div className="text-xs font-bold text-text-primary truncate">#{previewTag.name}</div>
                <div className="text-[10px] text-text-muted font-mono tabular-nums-ui">
                  {isLoadingPreview
                    ? t('tagPreview.loading')
                    : t('tagPreview.mediaCount', {
                        count: previewTag.recursive_count ?? previewFiles.length,
                      })}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {onOpenTagCropModal && (previewTag.thumbnail_url || previewTag.thumbnail_file_id) && (
                <button
                  type="button"
                  onClick={() => {
                    const cropUrl =
                      previewTag.thumbnail_url ||
                      (previewTag.thumbnail_file_id
                        ? `/api/media/${previewTag.thumbnail_file_id}/preview`
                        : '');
                    if (cropUrl) {
                      onOpenTagCropModal(
                        previewTag,
                        cropUrl,
                        previewTag.thumbnail_file_id ?? undefined
                      );
                    }
                  }}
                  className="px-2 py-1 rounded-lg bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 border border-purple-500/30 text-[11px] font-medium flex items-center gap-1 transition-colors cursor-pointer"
                  title={t('tagPreview.cropTitle')}
                >
                  <Crop className="w-3 h-3 text-purple-400" />
                  <span>{t('tagPreview.crop')}</span>
                </button>
              )}
              {previewTag.thumbnail_file_id && (
                <button
                  type="button"
                  onClick={async () => {
                    await onUpdateTag(previewTag.id, { thumbnail_file_id: null });
                    onUpdatePreviewTag((prev) =>
                      prev ? { ...prev, thumbnail_file_id: null, thumbnail_url: null } : null
                    );
                  }}
                  className="px-2 py-1 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-rose-300 text-[11px] font-medium transition-colors cursor-pointer"
                  title={t('tagPreview.removeIconTitle')}
                >
                  {t('tagPreview.removeIcon')}
                </button>
              )}
              <button
                type="button"
                onClick={() => onOpenTagInGallery(previewTag.id)}
                className="px-2.5 py-1 rounded-lg bg-accent-subtle hover:bg-accent-solid/30 text-accent-text border border-accent-border text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                title={t('tagPreview.openGalleryTitle')}
              >
                <span>{t('tagPreview.gallery')}</span>
                <ExternalLink className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('tagPreview.close')}
                className="p-1 rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-raised cursor-pointer transition-colors"
                title={t('tagPreview.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto overscroll-y-contain p-3 custom-scrollbar">
            {isLoadingPreview ? (
              <div className="h-40 flex flex-col items-center justify-center text-text-muted gap-2">
                <RefreshCw className="w-5 h-5 animate-spin text-accent-text" />
                <span className="text-xs">{t('tagPreview.loadingThumbs')}</span>
              </div>
            ) : previewFiles.length === 0 ? (
              <div className="h-40 flex flex-col items-center justify-center text-text-muted gap-1.5 text-xs text-center">
                <ImageIcon className="w-6 h-6 text-text-muted" />
                <span>{t('tagPreview.empty')}</span>
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-1.5">
                {previewFiles.map((f) => {
                  const version = f.thumb_version || 0;
                  const rot = f.rotation || 0;
                  const isVideo =
                    f.media_type === 'video' ||
                    /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(f.filename || '');
                  const isHovered = isVideo && hoveredPreviewVideoId === f.id;
                  const thumbUrl = f.thumbnail_path
                    ? `/thumbnails/${f.thumbnail_path}?v=${version}&r=${rot}`
                    : f.content_hash
                    ? `/thumbnails/${f.content_hash}.webp?v=${version}&r=${rot}`
                    : `/api/media/${f.id}/thumbnail?v=${version}&r=${rot}`;
                  const animUrl = `/api/media/${f.id}/animated-preview`;

                  return (
                    <div
                      key={f.id}
                      onClick={() => setPreviewZoomMedia(f)}
                      onMouseEnter={() => {
                        if (!isVideo) return;
                        if (previewHoverTimeoutRef.current) {
                          clearTimeout(previewHoverTimeoutRef.current);
                        }
                        previewHoverTimeoutRef.current = setTimeout(() => {
                          setHoveredPreviewVideoId(f.id);
                        }, 150);
                      }}
                      onMouseLeave={() => {
                        if (previewHoverTimeoutRef.current) {
                          clearTimeout(previewHoverTimeoutRef.current);
                          previewHoverTimeoutRef.current = null;
                        }
                        setHoveredPreviewVideoId((prev) => (prev === f.id ? null : prev));
                      }}
                      className="aspect-square rounded-md overflow-hidden bg-bg-canvas border border-border-subtle relative group cursor-pointer hover:border-accent-solid transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] hover:scale-[1.03]"
                    >
                      <img
                        src={isHovered ? animUrl : thumbUrl}
                        alt={f.original_name || f.filename}
                        loading="lazy"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        onError={(e) => {
                          const target = e.currentTarget;
                          if (!target.dataset.triedFallback) {
                            target.dataset.triedFallback = '1';
                            target.src = thumbUrl;
                          }
                        }}
                      />
                      {isVideo && (
                        <div className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/75 text-[9px] text-text-primary flex items-center gap-0.5 font-mono tabular-nums-ui">
                          <span>🎬</span>
                          {f.duration ? `${Math.round(f.duration)}s` : ''}
                          {isHovered && (
                            <span className="text-amber-400 font-bold ml-0.5">PREVIEW</span>
                          )}
                        </div>
                      )}

                      {/* この画像をタグのアイコンに設定するワンクリックボタン */}
                      {onOpenTagCropModal && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenTagCropModal(previewTag, thumbUrl, f.id);
                          }}
                          title={t('tagPreview.cropIconTitle')}
                          aria-label={t('tagPreview.cropIconTitle')}
                          className="absolute top-1 right-8 p-1 rounded-md bg-black/70 hover:bg-purple-600 text-text-secondary hover:text-white opacity-0 group-hover:opacity-100 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-md cursor-pointer"
                        >
                          <Crop className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          const isCurrent = previewTag.thumbnail_file_id === f.id;
                          const newFileId = isCurrent ? null : f.id;
                          await onUpdateTag(previewTag.id, { thumbnail_file_id: newFileId });
                          onUpdatePreviewTag((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  thumbnail_file_id: newFileId,
                                  thumbnail_url: newFileId ? thumbUrl : null,
                                }
                              : null
                          );
                        }}
                        title={
                          previewTag.thumbnail_file_id === f.id
                            ? t('tagPreview.currentIconTitle')
                            : t('tagPreview.setIconTitle')
                        }
                        aria-label={
                          previewTag.thumbnail_file_id === f.id
                            ? t('tagPreview.currentIconTitle')
                            : t('tagPreview.setIconTitle')
                        }
                        aria-pressed={previewTag.thumbnail_file_id === f.id}
                        className={`absolute top-1 right-1 p-1 rounded-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                          previewTag.thumbnail_file_id === f.id
                            ? 'bg-accent-solid text-white shadow-md'
                            : 'bg-black/70 hover:bg-accent-solid text-text-secondary hover:text-white opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        <TagIcon className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      )}

      {/* 画像クリック時の拡大小窓モーダル */}
      {previewZoomMedia && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewZoomMedia(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={previewZoomMedia.original_name || previewZoomMedia.filename}
            className="max-w-3xl max-h-[85vh] bg-bg-surface border border-border-default rounded-xl overflow-hidden flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-2.5 border-b border-border-default flex items-center justify-between text-xs text-text-secondary">
              <span className="truncate max-w-md font-semibold">
                {previewZoomMedia.original_name || previewZoomMedia.filename}
              </span>
              <button
                type="button"
                onClick={() => setPreviewZoomMedia(null)}
                aria-label={t('tagPreview.close')}
                className="p-1 hover:bg-bg-raised rounded text-text-muted hover:text-text-primary cursor-pointer"
                title={t('tagPreview.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-2 flex items-center justify-center bg-black overflow-hidden flex-1">
              {previewZoomMedia.media_type === 'video' ? (
                <video
                  ref={(el) => {
                    zoomVideoRef.current = el;
                    if (el && !zoomVideoReadyRef.current) {
                      syncVideoMuteState(el, readSavedMuteState());
                    }
                  }}
                  key={previewZoomMedia.id}
                  muted={readSavedMuteState()}
                  src={`/stream/${previewZoomMedia.id}`}
                  controls
                  autoPlay
                  playsInline
                  onLoadedMetadata={(e) => {
                    syncVideoMuteState(e.currentTarget, readSavedMuteState());
                    zoomVideoReadyRef.current = true;
                  }}
                  onVolumeChange={(e) => {
                    if (!zoomVideoReadyRef.current) {
                      syncVideoMuteState(e.currentTarget, readSavedMuteState());
                      return;
                    }
                    saveMuteState(e.currentTarget.muted || e.currentTarget.volume === 0);
                  }}
                  className="max-h-[70vh] max-w-full object-contain"
                />
              ) : (
                <img
                  src={`/stream/${previewZoomMedia.id}`}
                  alt={previewZoomMedia.filename || t('cropModal.zoomPreviewAlt')}
                  className="max-h-[70vh] max-w-full object-contain"
                  onError={(e) => {
                    const target = e.currentTarget;
                    if (!target.dataset.triedStreamFallback) {
                      target.dataset.triedStreamFallback = '1';
                      target.src = `/api/media/${previewZoomMedia.id}/preview`;
                    }
                  }}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
});
