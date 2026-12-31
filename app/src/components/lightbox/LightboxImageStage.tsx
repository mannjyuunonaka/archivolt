import React from 'react';
import {
  X,
  ChevronRight,
  Star,
  Play,
  Layers,
  Crown,
  ArrowLeft,
  ArrowRight,
} from 'lucide-react';
import type { MediaFileItem } from '../../types.ts';
import type { SwipeAxis } from '../../hooks/useViewerPreferences.ts';
import { useI18n } from '../../i18n/index.ts';

interface LightboxFavoriteFabProps {
  file: MediaFileItem;
  onToggleFavorite: (fileId: number, isFavorite?: boolean) => void | Promise<void>;
  stopTouchPropagation: (e: React.TouchEvent | React.MouseEvent) => void;
}

export const LightboxFavoriteFab: React.FC<LightboxFavoriteFabProps> = React.memo(({
  file,
  onToggleFavorite,
  stopTouchPropagation,
}) => {
  const { t } = useI18n();
  return (
  <div
    className="absolute right-3 sm:right-4 bottom-16 lg:bottom-6 pb-safe z-20"
    onTouchStart={stopTouchPropagation}
    onTouchMove={stopTouchPropagation}
    onTouchEnd={stopTouchPropagation}
    onMouseDown={stopTouchPropagation}
    onDoubleClick={stopTouchPropagation}
    onClick={stopTouchPropagation}
  >
    <button
      type="button"
      onClick={() => void onToggleFavorite(file.id, !Boolean(file.is_favorite))}
      className="flex flex-col items-center gap-1 group cursor-pointer active:scale-90 transition-transform"
      title={t('lightbox.favoriteTitle')}
      aria-label={t('lightbox.favorite')}
      aria-pressed={Boolean(file.is_favorite)}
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
      <span className="text-[10px] text-white/85 font-medium drop-shadow">
        {t('lightbox.favorite')}
      </span>
    </button>
  </div>
  );
});

interface LightboxImageStageProps {
  file: MediaFileItem;
  stackSiblings: MediaFileItem[];
  stackCurrentIndex: number;
  isStackExpanded: boolean;
  isVerticalScrollMode: boolean;
  verticalScrollContainerRef: React.RefObject<HTMLDivElement | null>;
  carouselTrackRef: React.RefObject<HTMLDivElement | null>;
  zoomImgRef: React.RefObject<HTMLImageElement | null>;
  swipeAxis: SwipeAxis;
  prevFile: MediaFileItem | null;
  nextFile: MediaFileItem | null;
  targetPrev: MediaFileItem | null;
  targetNext: MediaFileItem | null;
  scale: number;
  position: { x: number; y: number };
  localRotation: number;
  isTouching: boolean;
  getSlideMediaSrc: (target: MediaFileItem) => string;
  onSetIsStackExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  onNavigate: (nextFile: MediaFileItem) => void;
  onNavigateWithClear: (targetFile: MediaFileItem) => void;
  onMoveStackItem: (
    fileId: number,
    direction: 'up' | 'down',
    sidebarContainer?: HTMLDivElement | null
  ) => void;
  onVerticalScroll: () => void;
  onVerticalScrollWheel: (e: React.WheelEvent) => void;
  onVerticalTouchStart: (e: React.TouchEvent) => void;
  onVerticalTouchEnd: (e: React.TouchEvent) => void;
  stopTouchPropagation: (e: React.TouchEvent | React.MouseEvent) => void;
}

export const LightboxImageStage: React.FC<LightboxImageStageProps> = React.memo(({
  file,
  stackSiblings,
  stackCurrentIndex,
  isStackExpanded,
  isVerticalScrollMode,
  verticalScrollContainerRef,
  carouselTrackRef,
  zoomImgRef,
  swipeAxis,
  prevFile,
  nextFile,
  targetPrev,
  targetNext,
  scale,
  position,
  localRotation,
  isTouching,
  getSlideMediaSrc,
  onSetIsStackExpanded,
  onNavigate,
  onNavigateWithClear,
  onMoveStackItem,
  onVerticalScroll,
  onVerticalScrollWheel,
  onVerticalTouchStart,
  onVerticalTouchEnd,
  stopTouchPropagation,
}) => {
  const { t } = useI18n();
  if (isStackExpanded && isVerticalScrollMode && stackSiblings.length > 1) {
    return (
      <div
        ref={verticalScrollContainerRef}
        onScroll={onVerticalScroll}
        onWheel={onVerticalScrollWheel}
        className="vertical-scroll-container absolute inset-0 w-full h-full overflow-y-auto overscroll-y-contain snap-y snap-mandatory custom-scrollbar z-10"
        style={{ touchAction: 'pan-y' }}
        onTouchStart={onVerticalTouchStart}
        onTouchMove={stopTouchPropagation}
        onTouchEnd={onVerticalTouchEnd}
        onTouchCancel={stopTouchPropagation}
        onClick={stopTouchPropagation}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onSetIsStackExpanded(false);
          }}
          className="absolute top-3 left-3 sm:top-4 sm:left-4 z-30 px-3.5 py-1.5 rounded-full bg-black/85 hover:bg-black text-white border border-white/25 backdrop-blur-md shadow-2xl flex items-center gap-1.5 text-xs font-semibold active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer"
          title={t('lightbox.exitStackTitle')}
        >
          <X className="w-4 h-4 text-text-secondary" />
          <span>{t('lightbox.exitStack')}</span>
        </button>

        {stackSiblings.map((sibling, sIdx) => {
          const isCurrent = sibling.id === file.id;
          const isCover = Boolean(sibling.is_stack_cover);
          const isNear =
            Math.abs(sIdx - (stackCurrentIndex >= 0 ? stackCurrentIndex : 0)) <= 1;
          const thumbSrc = sibling.thumbnail_path
            ? `/thumbnails/${sibling.thumbnail_path.replace(/\\/g, '/')}`
            : sibling.file_hash
            ? `/thumbnails/${sibling.file_hash}.webp`
            : `/api/media/${sibling.id}/thumbnail`;
          const imgSrc = isNear ? `/stream/${sibling.id}` : thumbSrc;

          return (
            <div
              key={sibling.id}
              id={`stack-item-${sibling.id}`}
              className="w-full h-full min-h-full snap-start snap-always relative flex items-center justify-center p-2 sm:p-4 pb-20 lg:pb-4 select-none shrink-0"
              onClick={() => {
                if (!isCurrent) onNavigateWithClear(sibling);
              }}
            >
              <img
                src={imgSrc}
                alt={sibling.filename}
                loading="lazy"
                decoding="async"
                style={{
                  maxHeight: '100%',
                  maxWidth: '100%',
                  touchAction: 'none',
                }}
                className={`object-contain rounded-md shadow-2xl select-none pointer-events-none will-change-transform transition-opacity duration-200 ${
                  isNear ? 'opacity-100' : 'opacity-70 blur-[0.5px]'
                }`}
                draggable={false}
              />

              <div className="absolute top-3 left-32 sm:top-4 sm:left-36 z-20 flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/75 backdrop-blur-md border border-white/20 text-white shadow-xl text-xs font-mono tabular-nums-ui font-bold select-none pointer-events-auto">
                <span className="text-indigo-400">#{sIdx + 1}</span>
                <span className="text-[11px] text-text-muted">
                  ({sIdx + 1}/{stackSiblings.length})
                </span>
              </div>

              {isCover && (
                <div className="absolute top-3 right-3 sm:top-4 sm:right-4 z-20 px-3 py-1 rounded-full bg-amber-500/90 text-amber-950 font-bold text-xs flex items-center gap-1 shadow-xl backdrop-blur-xs select-none pointer-events-auto">
                  <Crown className="w-3.5 h-3.5 fill-amber-950" />
                  <span>{t('lightbox.coverBadge')}</span>
                </div>
              )}

              <div
                className="absolute bottom-16 sm:bottom-6 left-4 sm:left-6 z-20 flex items-center gap-2 pointer-events-auto"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  disabled={sIdx === 0}
                  onClick={() => onMoveStackItem(sibling.id, 'up')}
                  className={`px-3 py-2 rounded-xl flex items-center gap-1.5 text-xs font-bold border backdrop-blur-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-2xl cursor-pointer ${
                    sIdx === 0
                      ? 'bg-black/40 text-text-muted border-white/5 cursor-not-allowed opacity-30'
                      : 'bg-black/85 hover:bg-indigo-600 text-white border-white/25 hover:border-indigo-400 active:scale-95'
                  }`}
                  title={t('lightbox.movePrevTitle')}
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span className="text-xs">{t('lightbox.prev')}</span>
                </button>

                <button
                  type="button"
                  disabled={sIdx === stackSiblings.length - 1}
                  onClick={() => onMoveStackItem(sibling.id, 'down')}
                  className={`px-3 py-2 rounded-xl flex items-center gap-1.5 text-xs font-bold border backdrop-blur-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow-2xl cursor-pointer ${
                    sIdx === stackSiblings.length - 1
                      ? 'bg-black/40 text-text-muted border-white/5 cursor-not-allowed opacity-30'
                      : 'bg-black/85 hover:bg-indigo-600 text-white border-white/25 hover:border-indigo-400 active:scale-95'
                  }`}
                  title={t('lightbox.moveNextTitle')}
                >
                  <span className="text-xs">{t('lightbox.next')}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  const isHorizontalTrack = swipeAxis === 'horizontal';
  const renderOffscreenSlide = (slideFile: MediaFileItem, transform: string, keyPrefix: string) => (
    <div
      key={`${keyPrefix}-${slideFile.id}`}
      className="absolute inset-0 w-full h-full flex items-center justify-center pointer-events-none select-none"
      style={{ transform }}
      aria-hidden="true"
    >
      <img
        src={getSlideMediaSrc(slideFile)}
        alt={slideFile.original_name || slideFile.filename}
        decoding="async"
        loading="eager"
        style={{
          maxHeight: (slideFile.rotation || 0) % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
          maxWidth: (slideFile.rotation || 0) % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
          transform:
            (slideFile.rotation || 0) !== 0 ? `rotate(${slideFile.rotation}deg)` : undefined,
        }}
        className="object-contain rounded-md shadow-2xl select-none"
        draggable={false}
      />
      {slideFile.media_type === 'video' && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="w-14 h-14 rounded-full bg-black/60 backdrop-blur-sm border border-white/20 flex items-center justify-center text-white shadow-xl">
            <Play className="w-6 h-6 fill-white ml-0.5" />
          </div>
        </div>
      )}
    </div>
  );

  const horizontalTransformPrev = 'translate3d(calc(-100% - 32px), 0, 0)';
  const horizontalTransformNext = 'translate3d(calc(100% + 32px), 0, 0)';
  const verticalTransformPrev = 'translate3d(0, calc(-100% - 32px), 0)';
  const verticalTransformNext = 'translate3d(0, calc(100% + 32px), 0)';

  return (
    <div
      ref={carouselTrackRef}
      className="relative w-full h-full flex items-center justify-center will-change-transform"
      style={{ transform: 'translate3d(0, 0, 0)' }}
    >
      {isStackExpanded && !isVerticalScrollMode ? (
        <>
          {targetPrev && renderOffscreenSlide(targetPrev, verticalTransformPrev, 'stack-prev')}
          {targetNext && renderOffscreenSlide(targetNext, verticalTransformNext, 'stack-next')}
          {prevFile && renderOffscreenSlide(prevFile, horizontalTransformPrev, 'gallery-prev')}
          {nextFile && renderOffscreenSlide(nextFile, horizontalTransformNext, 'gallery-next')}
        </>
      ) : (
        <>
          {targetPrev &&
            renderOffscreenSlide(
              targetPrev,
              isHorizontalTrack ? horizontalTransformPrev : verticalTransformPrev,
              'single-prev'
            )}
          {targetNext &&
            renderOffscreenSlide(
              targetNext,
              isHorizontalTrack ? horizontalTransformNext : verticalTransformNext,
              'single-next'
            )}
        </>
      )}

      <div className="relative w-full h-full flex items-center justify-center">
        <img
          ref={zoomImgRef}
          key={file.id}
          src={`/stream/${file.id}`}
          alt={file.original_name || file.filename}
          decoding="sync"
          style={{
            transform: `translate3d(${position.x}px, ${position.y}px, 0) scale(${scale}) rotate(${localRotation}deg)`,
            transformOrigin: 'center center',
            transition: isTouching
              ? 'none'
              : 'transform 0.24s cubic-bezier(0.22, 1, 0.36, 1)',
            maxHeight: localRotation % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
            maxWidth: localRotation % 180 !== 0 ? 'min(82vw, 82vh)' : '100%',
            touchAction: 'none',
          }}
          className="object-contain rounded-md shadow-2xl select-none pointer-events-none will-change-transform"
          draggable={false}
        />

        {isStackExpanded && !isVerticalScrollMode && stackSiblings.length > 1 && (
          <button
            type="button"
            onTouchStart={stopTouchPropagation}
            onTouchMove={stopTouchPropagation}
            onTouchEnd={stopTouchPropagation}
            onMouseDown={stopTouchPropagation}
            onDoubleClick={stopTouchPropagation}
            onClick={(e) => {
              e.stopPropagation();
              onSetIsStackExpanded(false);
            }}
            className="absolute top-3 left-3 sm:top-4 sm:left-4 z-30 px-3.5 py-1.5 rounded-full bg-black/85 hover:bg-black text-white border border-white/25 backdrop-blur-md shadow-2xl flex items-center gap-1.5 text-xs font-semibold active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer"
            title={t('lightbox.exitStackTitle')}
          >
            <X className="w-4 h-4 text-text-secondary" />
            <span>{t('lightbox.exitStack')}</span>
          </button>
        )}

        {isStackExpanded &&
          !isVerticalScrollMode &&
          stackSiblings.length > 1 &&
          stackCurrentIndex >= 0 && (
            <div className="absolute top-3 left-32 sm:top-4 sm:left-36 z-20 flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/75 backdrop-blur-md border border-white/20 text-white shadow-xl text-xs font-mono tabular-nums-ui font-bold select-none pointer-events-auto">
              <span className="text-indigo-400">#{stackCurrentIndex + 1}</span>
              <span className="text-[11px] text-text-muted">
                ({stackCurrentIndex + 1}/{stackSiblings.length})
              </span>
            </div>
          )}

        {isStackExpanded && !isVerticalScrollMode && Boolean(file.is_stack_cover) && (
          <div className="absolute top-3 right-3 sm:top-4 sm:right-4 z-20 px-3 py-1 rounded-full bg-amber-500/90 text-amber-950 font-bold text-xs flex items-center gap-1 shadow-xl backdrop-blur-xs select-none pointer-events-auto">
            <Crown className="w-3.5 h-3.5 fill-amber-950" />
            <span>{t('lightbox.coverBadge')}</span>
          </div>
        )}

        {stackSiblings.length > 1 && !isStackExpanded && (
          <div
            className="absolute bottom-16 sm:bottom-10 left-1/2 -translate-x-1/2 z-20 pointer-events-auto"
            onTouchStart={stopTouchPropagation}
            onTouchMove={stopTouchPropagation}
            onTouchEnd={stopTouchPropagation}
            onMouseDown={stopTouchPropagation}
            onDoubleClick={stopTouchPropagation}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                if (stackSiblings.length > 0) {
                  const firstItem = stackSiblings[0];
                  if (firstItem && firstItem.id !== file.id) {
                    onNavigate(firstItem);
                  }
                }
                onSetIsStackExpanded(true);
              }}
              className="px-4 py-2 rounded-full bg-black/85 hover:bg-indigo-600/90 text-white border border-white/25 hover:border-indigo-400 backdrop-blur-md shadow-2xl flex items-center gap-2 text-xs sm:text-sm font-semibold active:scale-95 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer group"
              title={t('lightbox.expandStackTitle')}
            >
              <Layers className="w-4 h-4 text-indigo-400 group-hover:scale-110 transition-transform" />
              <span className="tabular-nums-ui">{t('lightbox.viewAllStack', { count: stackSiblings.length })}</span>
              <ChevronRight className="w-4 h-4 text-text-muted group-hover:text-white group-hover:translate-x-0.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow]" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
});
