import React from 'react';
import { Image as ImageIcon } from 'lucide-react';
import type { MarqueeBox } from '../../../hooks/useGridMarqueeSelection.ts';
import { useI18n } from '../../../i18n/index.ts';

interface GridLoadingSkeletonProps {
  columns: number;
  gridMode: 'square' | 'aspect';
}

export const GridLoadingSkeleton: React.FC<GridLoadingSkeletonProps> = React.memo(
  ({ columns, gridMode }) => (
    <div className="flex-1 overflow-hidden p-4">
      <div
        className="grid gap-3"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: Math.min(24, columns * 4) }).map((_, i) => (
          <div key={i} className="animate-pulse flex flex-col gap-2">
            <div
              className="w-full rounded-xl bg-bg-surface border border-border-default"
              style={{ aspectRatio: gridMode === 'square' ? '1 / 1' : '4 / 3' }}
            />
            {gridMode === 'aspect' && <div className="h-3.5 bg-bg-surface/70 rounded w-2/3 mx-1" />}
          </div>
        ))}
      </div>
    </div>
  )
);

interface GridEmptyStateProps {
  onBackgroundClick: (e: React.MouseEvent<HTMLDivElement>) => void;
}

export const GridEmptyState: React.FC<GridEmptyStateProps> = React.memo(({ onBackgroundClick }) => {
  const { t } = useI18n();
  return (
    <div
      onClick={onBackgroundClick}
      className="flex-1 flex flex-col items-center justify-center text-text-secondary p-8 text-center"
    >
      <div className="w-16 h-16 rounded-2xl bg-bg-surface border border-border-default flex items-center justify-center mb-4 shadow-sm">
        <ImageIcon className="w-8 h-8 text-text-secondary" />
      </div>
      <p className="text-base font-medium text-text-primary mb-1">{t('grid.emptyTitle')}</p>
      <p className="text-xs text-text-secondary max-w-md leading-relaxed">
        {t('grid.emptyDesc')}
      </p>
    </div>
  );
});

interface GridRowSkeletonProps {
  rowIndex: number;
  columns: number;
  gridMode: 'square' | 'aspect';
}

export const GridRowSkeleton: React.FC<GridRowSkeletonProps> = React.memo(
  ({ rowIndex, columns, gridMode }) => (
    <>
      {Array.from({ length: columns }).map((_, cIdx) => (
        <div
          key={`skeleton-${rowIndex}-${cIdx}`}
          className="animate-pulse flex flex-col gap-2 rounded-lg overflow-hidden"
        >
          <div
            className="w-full rounded-lg bg-bg-surface/60 border border-border-subtle"
            style={{
              aspectRatio: gridMode === 'square' ? '1 / 1' : '4 / 3',
            }}
          />
          {gridMode === 'aspect' && (
            <div className="h-3.5 bg-bg-surface/50 rounded w-2/3 mx-1" />
          )}
        </div>
      ))}
    </>
  )
);

interface GridPinchHudProps {
  columns: number | null;
}

export const GridPinchHud: React.FC<GridPinchHudProps> = React.memo(({ columns }) => {
  const { t } = useI18n();
  if (columns === null) return null;
  return (
    <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-full bg-black/80 backdrop-blur-md border border-white/15 text-xs font-bold text-white shadow-xl tabular-nums-ui">
      {t('grid.pinchColumnsHud', { count: columns })}
    </div>
  );
});

interface GridMarqueeOverlayProps {
  marquee: MarqueeBox | null;
  selectedCount: number;
}

export const GridMarqueeOverlay: React.FC<GridMarqueeOverlayProps> = React.memo(
  ({ marquee, selectedCount }) => {
    const { t } = useI18n();
    if (!marquee) return null;
    return (
      <div
        className="fixed pointer-events-none z-50 bg-blue-500/20 border-2 border-blue-400 rounded-sm shadow-lg"
        style={{
          left: `${Math.min(marquee.startX, marquee.currentX)}px`,
          top: `${Math.min(marquee.startY, marquee.currentY)}px`,
          width: `${Math.abs(marquee.currentX - marquee.startX)}px`,
          height: `${Math.abs(marquee.currentY - marquee.startY)}px`,
        }}
      >
        <div className="absolute -top-6 left-0 px-2 py-0.5 rounded bg-blue-600 text-white text-[11px] font-bold shadow whitespace-nowrap tabular-nums-ui">
          {t('grid.selectedCountBadge', { count: selectedCount })}
        </div>
      </div>
    );
  }
);
