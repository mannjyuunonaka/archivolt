import React from 'react';
import { Star, BookOpen } from 'lucide-react';
import type { BookshelfSection } from '../../../utils/bookshelf.ts';
import { useI18n } from '../../../i18n/index.ts';

interface BookshelfSectionHeaderProps {
  virtualIndex: number;
  size: number;
  start: number;
  section: BookshelfSection;
  subtitleText: string | null;
  onClickBookshelfHeader?: (section: BookshelfSection) => void;
}

export const BookshelfSectionHeader: React.FC<BookshelfSectionHeaderProps> = React.memo(
  ({ virtualIndex, size, start, section, subtitleText, onClickBookshelfHeader }) => {
    const { t } = useI18n();
    const isInteractive = !section.isUnassigned && Boolean(onClickBookshelfHeader);

    return (
      <div
        data-index={virtualIndex}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: `${size}px`,
          transform: `translateY(${start}px)`,
          paddingTop: virtualIndex === 0 ? '2px' : '10px',
          paddingBottom: '4px',
        }}
        className="flex items-center"
      >
        <div className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-bg-surface border border-border-default shadow-xs">
          <button
            type="button"
            disabled={!isInteractive}
            onClick={(e) => {
              e.stopPropagation();
              if (!section.isUnassigned) onClickBookshelfHeader?.(section);
            }}
            title={
              section.isUnassigned
                ? section.title
                : t('grid.filterSectionTitle', { title: section.title })
            }
            className={`flex items-center gap-2 min-w-0 text-left ${
              !isInteractive ? 'cursor-default' : 'hover:text-rose-200 cursor-pointer'
            }`}
          >
            <BookOpen
              className={`w-4 h-4 shrink-0 ${
                section.isUnassigned ? 'text-text-muted' : 'text-rose-400'
              }`}
            />
            <span className="text-xs sm:text-sm font-bold text-text-primary truncate">
              {section.title}
            </span>
            {subtitleText && (
              <span className="text-[11px] text-text-secondary truncate hidden sm:inline">
                {subtitleText}
              </span>
            )}
          </button>
          <div className="flex items-center gap-1.5 shrink-0">
            {section.favoriteCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/35 text-[10px] font-bold flex items-center gap-0.5 tabular-nums-ui">
                <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400" />
                <span>{section.favoriteCount}</span>
              </span>
            )}
            <span className="px-2 py-0.5 rounded-full bg-bg-raised text-text-primary border border-border-subtle text-[11px] font-mono font-bold tabular-nums-ui">
              {t('grid.booksCount', { count: section.count })}
            </span>
          </div>
        </div>
      </div>
    );
  }
);
