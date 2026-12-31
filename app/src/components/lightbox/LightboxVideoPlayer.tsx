import React, { useRef } from 'react';
import {
  Star,
  Info,
  Folder,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Tag as TagIcon,
  RotateCw,
  Gauge,
} from 'lucide-react';
import type { MediaFileItem, FileTagBadge } from '../../types.ts';
import type { VideoPlaybackRate, VideoLoadingEvent } from '../../hooks/useLightboxVideoPlayback.ts';
import { formatDuration } from '../VirtualMediaGrid.tsx';
import { useI18n } from '../../i18n/index.ts';

export interface LightboxVideoPlayerProps {
  file: MediaFileItem;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  seekBarRef: React.RefObject<HTMLDivElement | null>;
  seekFillRef: React.RefObject<HTMLDivElement | null>;
  seekTimeLabelRef: React.RefObject<HTMLDivElement | null>;
  transcodeFallbackFileId: number | null;
  onSetTranscodeFallbackFileId: (id: number) => void;
  forceTranscode?: boolean;
  onFatalVideoError?: (fileId: number) => void;
  isMuted: boolean;
  isVideoLoading: boolean;
  playbackRate: VideoPlaybackRate;
  onSyncMuteElement: (video: HTMLVideoElement) => void;
  onToggleMute: () => void;
  onCyclePlaybackRate: () => void;
  onSetIsPlaying: (playing: boolean) => void;
  onVideoLoadingEvent: (event: VideoLoadingEvent, video?: HTMLVideoElement | null) => void;
  onLoadedMetadata: () => void;
  onTimeUpdate: () => void;
  localRotation: number;
  playFeedback: 'play' | 'pause' | null;
  seekFeedback: { delta: number; id: number } | null;
  onVideoAreaClick: () => void;
  onToggleFavorite?: (fileId: number, isFavorite?: boolean) => void | Promise<void>;
  sortedFileTags: FileTagBadge[];
  onOpenTagManager: () => void;
  onRotate: () => void;
  isBottomSheetOpen: boolean;
  showInspector: boolean;
  onToggleInspector: () => void;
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
  onOpenBottomSheet: () => void;
  isScrubbing: boolean;
  onSetIsScrubbing: (scrubbing: boolean) => void;
  onSeekToClientX: (clientX: number, commitImmediate?: boolean) => void;
  currentTime: number;
  duration: number;
}

const stopPropagation = (e: React.TouchEvent | React.MouseEvent) => {
  e.stopPropagation();
};

export const LightboxVideoPlayer = React.memo<LightboxVideoPlayerProps>(
  function LightboxVideoPlayer({
    file,
    videoRef,
    seekBarRef,
    seekFillRef,
    seekTimeLabelRef,
    transcodeFallbackFileId,
    onSetTranscodeFallbackFileId,
    forceTranscode = false,
    onFatalVideoError,
    isMuted,
    isVideoLoading,
    playbackRate,
    onSyncMuteElement,
    onToggleMute,
    onCyclePlaybackRate,
    onSetIsPlaying,
    onVideoLoadingEvent,
    onLoadedMetadata,
    onTimeUpdate,
    localRotation,
    playFeedback,
    seekFeedback,
    onVideoAreaClick,
    onToggleFavorite,
    sortedFileTags,
    onOpenTagManager,
    onRotate,
    isBottomSheetOpen,
    showInspector,
    onToggleInspector,
    onJumpToTag,
    onOpenTagContextMenu,
    onTouchStartTagBadge,
    onTouchEndTagBadge,
    onOpenBottomSheet,
    isScrubbing,
    onSetIsScrubbing,
    onSeekToClientX,
    currentTime,
    duration,
  }) {
    const { t } = useI18n();
    const lastSeekTouchEndAtRef = useRef<number>(0);

    return (
      <div
        className="relative w-full h-full flex items-center justify-center bg-black select-none overflow-hidden"
        onClick={onVideoAreaClick}
      >
        <video
          ref={(el) => {
            videoRef.current = el;
            if (el) onSyncMuteElement(el);
          }}
          key={`${file.id}-${forceTranscode || transcodeFallbackFileId === file.id ? 'tc' : 'orig'}`}
          muted={isMuted}
          autoPlay
          loop
          playsInline
          src={
            forceTranscode || transcodeFallbackFileId === file.id
              ? `/stream/${file.id}?transcode=1`
              : `/stream/${file.id}`
          }
          onLoadStart={(e) => onVideoLoadingEvent('loadstart', e.currentTarget)}
          onWaiting={(e) => onVideoLoadingEvent('waiting', e.currentTarget)}
          onStalled={(e) => onVideoLoadingEvent('stalled', e.currentTarget)}
          onSeeking={(e) => onVideoLoadingEvent('seeking', e.currentTarget)}
          onSeeked={(e) => onVideoLoadingEvent('seeked', e.currentTarget)}
          onCanPlay={(e) => onVideoLoadingEvent('canplay', e.currentTarget)}
          onError={(e) => {
            if (forceTranscode) {
              onVideoLoadingEvent('error', e.currentTarget);
              onFatalVideoError?.(file.id);
              return;
            }
            if (transcodeFallbackFileId !== file.id) {
              onVideoLoadingEvent('loadstart', e.currentTarget);
              onSetTranscodeFallbackFileId(file.id);
            } else {
              onVideoLoadingEvent('error', e.currentTarget);
              onFatalVideoError?.(file.id);
            }
          }}
          onPlay={(e) => {
            onSyncMuteElement(e.currentTarget);
            onSetIsPlaying(true);
          }}
          onPause={(e) => {
            onSetIsPlaying(false);
            onVideoLoadingEvent('pause', e.currentTarget);
          }}
          onPlaying={(e) => {
            onSyncMuteElement(e.currentTarget);
            onVideoLoadingEvent('playing', e.currentTarget);
          }}
          onVolumeChange={(e) => {
            if (e.currentTarget !== videoRef.current) return;
            onSyncMuteElement(e.currentTarget);
          }}
          onLoadedMetadata={onLoadedMetadata}
          onTimeUpdate={onTimeUpdate}
          style={{
            transform: `rotate(${localRotation}deg)`,
            maxHeight: localRotation % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
            maxWidth: localRotation % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
          }}
          className="max-w-full max-h-full object-contain pointer-events-none select-none transition-transform duration-150"
        />

        {isVideoLoading && !playFeedback && !seekFeedback && (
          <div
            role="status"
            aria-label={t('lightbox.videoLoading')}
            className="absolute inset-0 flex items-center justify-center pointer-events-none z-25"
          >
            <svg
              viewBox="0 0 50 50"
              aria-hidden="true"
              className="w-14 h-14 sm:w-16 sm:h-16 yt-video-spinner drop-shadow-[0_2px_8px_rgba(0,0,0,0.65)]"
            >
              <circle
                cx="25"
                cy="25"
                r="20"
                fill="none"
                stroke="rgba(255, 255, 255, 0.22)"
                strokeWidth="4"
              />
              <circle
                cx="25"
                cy="25"
                r="20"
                fill="none"
                stroke="#ffffff"
                strokeWidth="4"
                strokeLinecap="round"
                className="yt-video-spinner-arc"
              />
            </svg>
          </div>
        )}

        {playFeedback && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none z-30">
            <div className="w-16 h-16 rounded-full bg-black/60 backdrop-blur-md border border-white/15 flex items-center justify-center text-white shadow-2xl animate-scale-fade">
              {playFeedback === 'play' ? (
                <Play className="w-8 h-8 fill-white ml-1" />
              ) : (
                <Pause className="w-8 h-8 fill-white" />
              )}
            </div>
          </div>
        )}

        {seekFeedback && (
          <div
            key={seekFeedback.id}
            className="absolute inset-0 flex items-center justify-center pointer-events-none z-30"
          >
            <div className="px-4 py-2 rounded-full bg-black/75 backdrop-blur-md border border-white/20 text-white text-sm font-mono tabular-nums-ui font-bold shadow-2xl animate-scale-fade">
              {seekFeedback.delta > 0 ? `+${seekFeedback.delta}s ⏩` : `⏪ ${seekFeedback.delta}s`}
            </div>
          </div>
        )}

        <div
          className="absolute right-4 bottom-20 pb-safe flex flex-col items-center gap-3.5 z-20"
          onMouseDown={stopPropagation}
          onTouchStart={stopPropagation}
          onTouchMove={stopPropagation}
          onTouchEnd={stopPropagation}
          onClick={stopPropagation}
        >
          <button
            type="button"
            aria-pressed={Boolean(file.is_favorite)}
            onClick={() => onToggleFavorite?.(file.id, !Boolean(file.is_favorite))}
            className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
            title={t('lightbox.favoriteTitle')}
          >
            <div
              className={`w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-lg ${
                file.is_favorite
                  ? 'bg-amber-500/25 text-amber-400 border border-amber-400/50'
                  : 'bg-black/45 text-white/90 border border-white/15 hover:bg-black/65'
              }`}
            >
              <Star
                className={`w-5 h-5 ${
                  file.is_favorite ? 'fill-amber-400 text-amber-400' : ''
                }`}
              />
            </div>
            <span className="text-[10px] text-white/85 font-medium drop-shadow">{t('lightbox.favorite')}</span>
          </button>

          <button
            type="button"
            onClick={onOpenTagManager}
            className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
            title={t('lightbox.openTagManagerTitle')}
          >
            <div className="w-11 h-11 rounded-full bg-black/45 backdrop-blur-md border border-white/15 text-white/90 flex items-center justify-center hover:bg-black/65 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-lg relative">
              <TagIcon className="w-5 h-5" />
              {sortedFileTags.length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-accent-solid text-[10px] font-bold tabular-nums-ui text-white flex items-center justify-center shadow">
                  {sortedFileTags.length}
                </span>
              )}
            </div>
            <span className="text-[10px] text-white/85 font-medium drop-shadow">{t('lightbox.tagsShort')}</span>
          </button>

          <button
            type="button"
            onClick={onRotate}
            className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
            title={t('lightbox.rotateTitle')}
          >
            <div className="w-11 h-11 rounded-full bg-black/45 backdrop-blur-md border border-white/15 text-white/90 flex items-center justify-center hover:bg-black/65 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-lg">
              <RotateCw className="w-5 h-5" />
            </div>
            <span className="text-[10px] text-white/85 font-medium drop-shadow">{t('lightbox.rotateShort')}</span>
          </button>

          <button
            type="button"
            aria-pressed={isBottomSheetOpen || showInspector}
            onClick={onToggleInspector}
            className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
            title={t('lightbox.detailsMetaTitle')}
          >
            <div
              className={`w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-lg ${
                isBottomSheetOpen || showInspector
                  ? 'bg-blue-600/40 border-blue-400/50 text-blue-200'
                  : 'bg-black/45 border-white/15 text-white/90 hover:bg-black/65'
              }`}
            >
              <Info className="w-5 h-5" />
            </div>
            <span className="text-[10px] text-white/85 font-medium drop-shadow">{t('lightbox.detailsShort')}</span>
          </button>

          <button
            type="button"
            onClick={onCyclePlaybackRate}
            className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
            title={t('lightbox.cyclePlaybackRateTitle')}
          >
            <div
              className={`w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-lg ${
                playbackRate !== 1
                  ? 'bg-indigo-500/35 border-indigo-400/60 text-indigo-200'
                  : 'bg-black/45 border-white/15 text-white/90 hover:bg-black/65'
              }`}
            >
              <Gauge className="w-5 h-5" />
            </div>
            <span className="text-[10px] text-white/85 font-mono tabular-nums-ui font-semibold drop-shadow">
              {playbackRate}x
            </span>
          </button>

          <button
            type="button"
            aria-pressed={isMuted}
            onClick={onToggleMute}
            className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
            title={isMuted ? t('lightbox.unmuteTitle') : t('lightbox.muteTitle')}
          >
            <div
              className={`w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-lg ${
                isMuted
                  ? 'bg-rose-500/25 border-rose-400/50 text-rose-300'
                  : 'bg-black/45 border-white/15 text-white/90 hover:bg-black/65'
              }`}
            >
              {isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            </div>
            <span className="text-[10px] text-white/85 font-medium drop-shadow">
              {isMuted ? t('lightbox.mutedShort') : t('lightbox.audioShort')}
            </span>
          </button>
        </div>

        <div className="absolute left-0 bottom-7 pb-safe right-20 px-4 pb-2 pt-8 bg-gradient-to-t from-black/80 via-black/40 to-transparent z-10 pointer-events-none">
          <div className="flex items-center gap-1.5 text-[11px] text-text-secondary/90 drop-shadow mb-0.5 truncate max-w-md max-lg:hidden portrait:hidden">
            <Folder className="w-3 h-3 text-text-muted shrink-0" />
            <span className="truncate">
              {file.folder_name} / {file.relative_path}
            </span>
          </div>
          <div className="text-sm font-semibold text-white drop-shadow truncate max-w-md">
            {file.original_name || file.filename}
          </div>
          {sortedFileTags.length > 0 && (
            <div
              className="flex flex-wrap gap-1.5 mt-2 max-w-lg pointer-events-auto"
              onTouchStart={stopPropagation}
              onTouchEnd={stopPropagation}
              onClick={(e) => e.stopPropagation()}
            >
              {sortedFileTags.slice(0, 5).map((tagItem) => (
                <button
                  key={tagItem.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToTag?.(tagItem.id, e.shiftKey || e.ctrlKey || e.metaKey);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenTagContextMenu(e, tagItem);
                  }}
                  onTouchStart={(e) => onTouchStartTagBadge(e, tagItem)}
                  onTouchEnd={onTouchEndTagBadge}
                  onTouchMove={onTouchEndTagBadge}
                  onTouchCancel={onTouchEndTagBadge}
                  title={t('lightbox.jumpToTagTitle', { name: tagItem.name })}
                  className="text-xs px-2.5 py-0.5 rounded-full bg-white/20 hover:bg-white/35 backdrop-blur-md text-white border border-white/20 drop-shadow flex items-center gap-1 cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-95"
                >
                  <span
                    className="w-1.5 h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: tagItem.color }}
                  />
                  <span>#{tagItem.name}</span>
                </button>
              ))}
              {sortedFileTags.length > 5 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenBottomSheet();
                  }}
                  className="text-xs px-2 py-0.5 rounded-full bg-white/15 hover:bg-white/25 text-white/80 border border-white/10 cursor-pointer"
                  title={t('lightbox.showAllTagsTitle')}
                >
                  +{sortedFileTags.length - 5}
                </button>
              )}
            </div>
          )}
        </div>

        {/* 44pxタッチヒット領域を備えた 60fps シークバー */}
        <div
          ref={seekBarRef}
          className="absolute bottom-0 left-0 right-0 h-11 pb-safe flex items-end z-20 cursor-pointer group"
          style={{ touchAction: 'none' }}
          onTouchStart={(e) => {
            e.stopPropagation();
            onSetIsScrubbing(true);
            if (e.touches[0]) onSeekToClientX(e.touches[0].clientX, false);
          }}
          onTouchMove={(e) => {
            e.stopPropagation();
            if (e.touches[0]) onSeekToClientX(e.touches[0].clientX, false);
          }}
          onTouchEnd={(e) => {
            e.stopPropagation();
            lastSeekTouchEndAtRef.current = Date.now();
            if (e.changedTouches[0]) onSeekToClientX(e.changedTouches[0].clientX, true);
            onSetIsScrubbing(false);
          }}
          onTouchCancel={(e) => {
            e.stopPropagation();
            lastSeekTouchEndAtRef.current = Date.now();
            onSetIsScrubbing(false);
          }}
          onMouseDown={(e) => {
            e.stopPropagation();
            onSetIsScrubbing(true);
            onSeekToClientX(e.clientX, false);
          }}
          onMouseMove={(e) => {
            if (!isScrubbing) return;
            e.stopPropagation();
            onSeekToClientX(e.clientX, false);
          }}
          onMouseUp={(e) => {
            e.stopPropagation();
            onSeekToClientX(e.clientX, true);
            onSetIsScrubbing(false);
          }}
          onClick={(e) => {
            e.stopPropagation();
            if (Date.now() - lastSeekTouchEndAtRef.current < 400) return;
            onSeekToClientX(e.clientX, true);
          }}
        >
          <div
            ref={seekTimeLabelRef}
            className={`absolute bottom-7 left-4 px-2 py-0.5 rounded bg-black/75 backdrop-blur-md text-[11px] font-mono tabular-nums-ui text-white border border-white/10 pointer-events-none transition-opacity ${
              isScrubbing ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
          >
            {formatDuration(currentTime)} / {formatDuration(duration || file.duration)}
          </div>

          <div
            className={`w-full bg-white/25 transition-[height] duration-100 relative ${
              isScrubbing ? 'h-[6px]' : 'h-[3px] group-hover:h-[6px]'
            }`}
          >
            <div
              ref={seekFillRef}
              className="bg-red-600 h-full relative will-change-[width]"
              style={{
                width: `${
                  (duration || file.duration) > 0
                    ? Math.min(
                        100,
                        Math.max(0, (currentTime / (duration || file.duration)) * 100)
                      )
                    : 0
                }%`,
              }}
            >
              <div
                className={`absolute right-0 top-1/2 -translate-y-1/2 w-3.5 h-3.5 bg-red-600 rounded-full transition-transform shadow-md ${
                  isScrubbing ? 'scale-125' : 'scale-0 group-hover:scale-100'
                }`}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }
);
