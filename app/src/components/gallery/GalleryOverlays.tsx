import React from 'react';
import { Upload, Ban, Check, Pin, Edit3, Merge, X } from 'lucide-react';
import type { TagItem, TagPinPosition, TagSortRule } from '../../types.ts';
import type { SubBarTagContextMenuState } from './GalleryFilterSubBar.tsx';
import { isLightColor, getColorVisibilityClass } from '../../constants/tagColors.ts';
import { useI18n } from '../../i18n/index.ts';

interface ExternalDropOverlayProps {
  isExternalFileDragging: boolean;
  currentAmbiguityReasons: string[];
  includeTagIds: number[];
  tagMap: Map<number, TagItem>;
  getTagPathString: (tagId: number) => string;
  onStopDragging: () => void;
  onDropForceConfirm: (files: File[]) => void;
}

export const ExternalDropOverlay = React.memo<ExternalDropOverlayProps>(
  function ExternalDropOverlay({
    isExternalFileDragging,
    currentAmbiguityReasons,
    includeTagIds,
    tagMap,
    getTagPathString,
    onStopDragging,
    onDropForceConfirm,
  }) {
    const { t } = useI18n();
    if (!isExternalFileDragging) return null;

    return (
      <div className="absolute inset-0 z-50 bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center p-6 pointer-events-auto">
        <div className="w-full max-w-xl rounded-2xl border-2 border-dashed border-blue-400 bg-bg-surface/95 p-8 text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center mx-auto">
            <Upload className="w-7 h-7 text-blue-400 animate-bounce" />
          </div>

          {currentAmbiguityReasons.length === 0 && includeTagIds.length > 0 ? (
            <>
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-text-primary">
                  {t('overlay.dropAutoTitle')}
                </h3>
                <p className="text-xs text-text-muted">
                  {t('overlay.dropAutoDesc')}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 py-1">
                {includeTagIds.map((tid) => {
                  const t = tagMap.get(tid);
                  if (!t) return null;
                  return (
                    <span
                      key={tid}
                      className={`px-3 py-1 rounded-lg text-xs font-bold shadow-md ${getColorVisibilityClass(
                        t.color
                      )}`}
                      style={{
                        backgroundColor: t.color,
                        color: isLightColor(t.color) ? '#09090b' : '#ffffff',
                      }}
                    >
                      {getTagPathString(tid)}
                    </span>
                  );
                })}
              </div>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'copy';
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onStopDragging();
                  if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                    onDropForceConfirm(Array.from(e.dataTransfer.files));
                  }
                }}
                className="mt-3 p-3 rounded-xl bg-bg-raised hover:bg-purple-600/20 border border-border-strong hover:border-purple-400 text-xs text-text-secondary transition-colors"
              >
                {t('overlay.dropConfirmPrefix')}
                <strong>{t('overlay.dropConfirmHighlight')}</strong>
                {t('overlay.dropConfirmSuffix')}
              </div>
            </>
          ) : (
            <div className="space-y-2.5">
              <h3 className="text-base font-bold text-amber-300">
                {t('overlay.dropAmbiguousTitle')}
              </h3>
              <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-left text-xs text-amber-100 space-y-1">
                {currentAmbiguityReasons.map((r, i) => (
                  <div key={i}>• {r}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
);

interface SubBarTagContextMenuOverlayProps {
  menu: SubBarTagContextMenuState | null;
  onClose: () => void;
  onToggleIncludeTag: (tagId: number, append?: boolean) => void;
  onToggleExcludeTag: (tagId: number) => void;
  onUpdateTag: (
    id: number,
    payload: {
      name?: string;
      parent_id?: number | null;
      color?: string;
      is_pinned?: boolean;
      is_category?: boolean;
      is_exclusive?: boolean;
      sort_order?: number;
      sort_rule?: TagSortRule;
      pin_position?: TagPinPosition;
      thumbnail_file_id?: number | null;
    }
  ) => Promise<void>;
  onEditTag: (tag: TagItem) => void;
  onOpenMergeModal: (sourceTagIds?: number[]) => void;
}

export const SubBarTagContextMenuOverlay = React.memo<SubBarTagContextMenuOverlayProps>(
  function SubBarTagContextMenuOverlay({
    menu,
    onClose,
    onToggleIncludeTag,
    onToggleExcludeTag,
    onUpdateTag,
    onEditTag,
    onOpenMergeModal,
  }) {
    const { t } = useI18n();
    if (!menu) return null;

    return (
      <div
        role="menu"
        aria-label={menu.tag.name}
        data-subbar-tag-context="true"
        className="fixed z-50 bg-bg-surface border border-border-default rounded-xl shadow-2xl py-1 min-w-[210px] max-w-[260px] text-xs text-text-secondary animate-in fade-in zoom-in-95 duration-100 backdrop-blur-md select-none"
        style={{
          top: `${Math.max(
            12,
            Math.min(
              menu.mouseY,
              typeof window !== 'undefined' ? window.innerHeight - 240 : menu.mouseY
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
          {menu.mode === 'include' ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const tid = menu.tag.id;
                onClose();
                onToggleIncludeTag(tid);
                onToggleExcludeTag(tid);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-rose-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
            >
              <Ban className="w-3.5 h-3.5 text-rose-400" />
              <span>{t('overlay.switchToExclude')}</span>
            </button>
          ) : (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const tid = menu.tag.id;
                onClose();
                onToggleExcludeTag(tid);
                onToggleIncludeTag(tid, true);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-accent-solid hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
            >
              <Check className="w-3.5 h-3.5 text-blue-400" />
              <span>{t('overlay.switchToInclude')}</span>
            </button>
          )}

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const tagItem = menu.tag;
              onClose();
              void onUpdateTag(tagItem.id, { is_pinned: !tagItem.is_pinned });
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-bg-raised-hover hover:text-text-primary flex items-center gap-2 cursor-pointer transition-colors"
          >
            <Pin className="w-3.5 h-3.5 text-amber-400" />
            <span>{menu.tag.is_pinned ? t('overlay.unpinTag') : t('overlay.pinTag')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const tagItem = menu.tag;
              onClose();
              onEditTag(tagItem);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-bg-raised-hover hover:text-text-primary flex items-center gap-2 cursor-pointer transition-colors"
          >
            <Edit3 className="w-3.5 h-3.5 text-text-muted" />
            <span>{t('overlay.editTag')}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const tid = menu.tag.id;
              onClose();
              onOpenMergeModal([tid]);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-purple-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
          >
            <Merge className="w-3.5 h-3.5 text-purple-400" />
            <span>{t('overlay.mergeTag')}</span>
          </button>

          <div className="border-t border-border-subtle my-1" role="separator" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const tid = menu.tag.id;
              const mode = menu.mode;
              onClose();
              if (mode === 'include') {
                onToggleIncludeTag(tid);
              } else {
                onToggleExcludeTag(tid);
              }
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-rose-600/30 text-rose-400 hover:text-rose-200 flex items-center gap-2 cursor-pointer transition-colors"
          >
            <X className="w-3.5 h-3.5 text-rose-400" />
            <span>{t('overlay.removeCondition')}</span>
          </button>
        </div>
      </div>
    );
  }
);
