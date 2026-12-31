import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Pin,
  Sparkles,
  ChevronDown,
  Check,
  Plus,
  Bookmark,
  Trash2,
  Ban,
} from 'lucide-react';
import type { TagItem, TagPresetItem, SearchQueryState } from '../../types.ts';
import { getColorVisibilityClass } from '../../constants/tagColors.ts';
import type { SidebarTagContextMenuState } from './SidebarTagContextMenu.tsx';
import { useI18n } from '../../i18n/index.ts';

interface SidebarPinnedSectionProps {
  pinnedTags: TagItem[];
  tagPresets: TagPresetItem[];
  activePresetId: number | null;
  query: SearchQueryState;
  isMultiTagFiltering: boolean;
  relatedTagCounts?: Map<number, number>;
  dragOverTarget: string | null;
  setDragOverTarget: React.Dispatch<React.SetStateAction<string | null>>;
  extractDroppedIds: (e: React.DragEvent) => number[] | undefined;
  onApplyTagPreset?: (presetId: number) => Promise<void>;
  onCreateTagPreset?: (name: string, tagIds?: number[]) => Promise<void>;
  onUpdateTagPreset?: (presetId: number, name?: string, tagIds?: number[]) => Promise<void>;
  onDeleteTagPreset?: (presetId: number) => Promise<void>;
  onClearAllPins?: () => Promise<void>;
  onToggleIncludeTag: (tagId: number, append?: boolean) => void;
  onDropFilesToTag: (tagId: number, fileIds?: number[], forceAdd?: boolean) => Promise<void>;
  onOpenContextMenu: (state: SidebarTagContextMenuState) => void;
  onTouchStartTag: (node: TagItem, e: React.TouchEvent) => void;
  onTouchEndOrMoveTag: () => void;
}

export const SidebarPinnedSection: React.FC<SidebarPinnedSectionProps> = React.memo(({
  pinnedTags,
  tagPresets,
  activePresetId,
  query,
  isMultiTagFiltering,
  relatedTagCounts,
  dragOverTarget,
  setDragOverTarget,
  extractDroppedIds,
  onApplyTagPreset,
  onCreateTagPreset,
  onUpdateTagPreset,
  onDeleteTagPreset,
  onClearAllPins,
  onToggleIncludeTag,
  onDropFilesToTag,
  onOpenContextMenu,
  onTouchStartTag,
  onTouchEndOrMoveTag,
}) => {
  const { t } = useI18n();
  const [isPresetMenuOpen, setIsPresetMenuOpen] = useState(false);
  const [isSavingNewPreset, setIsSavingNewPreset] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const presetMenuRef = useRef<HTMLDivElement>(null);

  const activePreset = useMemo(() => {
    if (!tagPresets || !activePresetId) return null;
    return tagPresets.find((p) => p.id === activePresetId) || null;
  }, [tagPresets, activePresetId]);

  useEffect(() => {
    if (!isPresetMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (presetMenuRef.current && !presetMenuRef.current.contains(e.target as Node)) {
        setIsPresetMenuOpen(false);
        setIsSavingNewPreset(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => window.removeEventListener('mousedown', handleClickOutside);
  }, [isPresetMenuOpen]);

  return (
    <div className="space-y-1.5 p-2 rounded-xl bg-bg-sunken border border-border-default">
      <div className="flex items-center justify-between gap-1">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-amber-400/90 flex items-center gap-1">
          <Pin className="w-3 h-3 text-amber-400" />
          <span>{t('pinned.title')}</span>
          {pinnedTags.length > 0 && (
            <span className="text-text-muted font-mono tabular-nums-ui">({pinnedTags.length})</span>
          )}
        </div>

        {/* Preset Save / Manage Menu Button */}
        <div className="relative" ref={presetMenuRef}>
          <button
            type="button"
            aria-expanded={isPresetMenuOpen}
            aria-haspopup="menu"
            onClick={() => {
              setIsPresetMenuOpen((v) => !v);
              setIsSavingNewPreset(false);
            }}
            className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-amber-300 border border-border-default transition-colors cursor-pointer"
            title={t('pinned.manageTitle')}
          >
            <Sparkles className="w-2.5 h-2.5 text-amber-400" />
            <span>{t('pinned.manage')}</span>
            <ChevronDown className="w-2.5 h-2.5 opacity-70" />
          </button>

          {isPresetMenuOpen && (
            <div
              role="menu"
              aria-label={t('pinned.manage')}
              className="absolute right-0 top-full mt-1 w-56 rounded-xl bg-bg-surface border border-border-default shadow-2xl py-1 z-50 text-xs"
            >
              <div className="px-2.5 py-1 text-[10px] font-semibold text-text-muted uppercase tracking-wider flex items-center justify-between">
                <span>{t('pinned.manage')}</span>
                <span className="text-text-muted font-normal tabular-nums-ui">{t('pinned.count', { count: tagPresets.length })}</span>
              </div>
              {tagPresets.length > 0 && (
                <div className="max-h-44 overflow-y-auto overscroll-y-contain border-b border-border-subtle pb-1 mb-1">
                  {tagPresets.map((p) => {
                    const isActive = p.id === activePresetId;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          void onApplyTagPreset?.(p.id);
                          setIsPresetMenuOpen(false);
                        }}
                        className={`w-full px-2.5 py-1.5 text-left flex items-center justify-between hover:bg-bg-raised-hover transition-colors cursor-pointer ${
                          isActive ? 'text-amber-300 font-semibold bg-amber-500/10' : 'text-text-secondary'
                        }`}
                      >
                        <span className="truncate flex items-center gap-1.5">
                          {isActive ? (
                            <Check className="w-3 h-3 text-amber-400 shrink-0" />
                          ) : (
                            <span className="w-3 shrink-0" />
                          )}
                          <span className="truncate">{p.name}</span>
                        </span>
                        <span className="text-[10px] text-text-muted tabular-nums-ui shrink-0 ml-1">
                          ({p.tag_ids.length})
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {isSavingNewPreset ? (
                <div className="p-2 space-y-1.5">
                  <input
                    type="text"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        if (newPresetName.trim()) {
                          const currentPinnedIds = pinnedTags.map((t) => t.id);
                          void onCreateTagPreset?.(newPresetName.trim(), currentPinnedIds);
                          setIsSavingNewPreset(false);
                          setIsPresetMenuOpen(false);
                          setNewPresetName('');
                        }
                      } else if (e.key === 'Escape') {
                        setIsSavingNewPreset(false);
                      }
                    }}
                    placeholder={t('pinned.presetPlaceholder')}
                    aria-label={t('pinned.presetPlaceholder')}
                    autoFocus
                    className="w-full px-2 py-1 text-xs rounded bg-bg-sunken border border-border-input text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-amber-400"
                  />
                  <div className="flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => setIsSavingNewPreset(false)}
                      className="px-2 py-0.5 text-[10px] rounded text-text-muted hover:text-text-primary"
                    >
                      {t('common.cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (newPresetName.trim()) {
                          const currentPinnedIds = pinnedTags.map((tItem) => tItem.id);
                          void onCreateTagPreset?.(newPresetName.trim(), currentPinnedIds);
                          setIsSavingNewPreset(false);
                          setIsPresetMenuOpen(false);
                          setNewPresetName('');
                        }
                      }}
                      disabled={!newPresetName.trim()}
                      className="px-2 py-0.5 text-[10px] rounded bg-amber-500 text-slate-975 font-semibold hover:bg-amber-400 disabled:opacity-50"
                    >
                      {t('common.save')}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setIsSavingNewPreset(true);
                      setNewPresetName('');
                    }}
                    className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-bg-raised-hover text-text-secondary transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 text-amber-400" />
                    <span>{t('pinned.saveCurrent')}</span>
                  </button>

                  {activePreset && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const currentPinnedIds = pinnedTags.map((tItem) => tItem.id);
                        void onUpdateTagPreset?.(activePreset.id, undefined, currentPinnedIds);
                        setIsPresetMenuOpen(false);
                      }}
                      className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-bg-raised-hover text-text-secondary transition-colors cursor-pointer"
                    >
                      <Bookmark className="w-3.5 h-3.5 text-blue-400" />
                      <span className="truncate">{t('pinned.overwrite', { name: activePreset.name })}</span>
                    </button>
                  )}

                  {activePreset && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        if (window.confirm(t('pinned.confirmDelete', { name: activePreset.name }))) {
                          void onDeleteTagPreset?.(activePreset.id);
                          setIsPresetMenuOpen(false);
                        }
                      }}
                      className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-rose-500/20 text-rose-300 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                      <span className="truncate">{t('pinned.deleteNamed', { name: activePreset.name })}</span>
                    </button>
                  )}

                  {pinnedTags.length > 0 && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        void onClearAllPins?.();
                        setIsPresetMenuOpen(false);
                      }}
                      className="w-full px-2.5 py-1.5 text-left flex items-center gap-2 hover:bg-bg-raised-hover text-text-muted hover:text-text-primary transition-colors cursor-pointer"
                    >
                      <Ban className="w-3.5 h-3.5 text-text-muted" />
                      <span>{t('pinned.clearAll')}</span>
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 1-Click Preset Switching Pill Bar */}
      {tagPresets.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto pb-1 scrollbar-none">
          {tagPresets.map((p) => {
            const isActive = p.id === activePresetId;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => void onApplyTagPreset?.(p.id)}
                title={t('pinned.switchTitle', { name: p.name, count: p.tag_ids.length })}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold flex items-center gap-1 shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                  isActive
                    ? 'bg-amber-500 text-slate-975 shadow-xs'
                    : 'bg-bg-raised text-text-secondary hover:bg-bg-raised-hover hover:text-text-primary border border-border-default/80'
                }`}
              >
                <Sparkles className={`w-2.5 h-2.5 ${isActive ? 'text-slate-975' : 'text-amber-400'}`} />
                <span className="truncate max-w-[110px]">{p.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {pinnedTags.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {pinnedTags.map((tag) => {
            const isIncluded = query.includeTagIds.includes(tag.id);
            const pinTargetKey = `pin-${tag.id}`;
            const isPinDragOver = dragOverTarget === pinTargetKey;
            const facetCount =
              isMultiTagFiltering && relatedTagCounts ? (relatedTagCounts.get(tag.id) ?? 0) : null;
            const isFacetMatch = isMultiTagFiltering && facetCount !== null && facetCount > 0;

            return (
              <button
                key={tag.id}
                type="button"
                aria-pressed={isIncluded}
                title={t('pinned.chipTitle', { name: tag.name })}
                onClick={(e) => onToggleIncludeTag(tag.id, e.shiftKey || e.metaKey || e.ctrlKey)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpenContextMenu({
                    mouseX: e.clientX,
                    mouseY: e.clientY,
                    tag,
                  });
                }}
                onTouchStart={(e) => onTouchStartTag(tag, e)}
                onTouchMove={onTouchEndOrMoveTag}
                onTouchEnd={onTouchEndOrMoveTag}
                onTouchCancel={onTouchEndOrMoveTag}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOverTarget(pinTargetKey);
                }}
                onDragLeave={() => {
                  if (dragOverTarget === pinTargetKey) setDragOverTarget(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverTarget(null);
                  const ids = extractDroppedIds(e);
                  const forceAdd = e.ctrlKey || e.altKey || e.metaKey;
                  void onDropFilesToTag(tag.id, ids, forceAdd);
                }}
                className={`px-2 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                  isPinDragOver
                    ? 'ring-2 ring-blue-400 bg-blue-600 text-white scale-105 shadow-lg'
                    : isIncluded
                    ? 'ring-2 ring-white text-white shadow font-bold'
                    : isFacetMatch
                    ? 'bg-bg-raised text-white font-semibold border border-blue-500/50 shadow-xs ring-1 ring-blue-500/20'
                    : 'bg-bg-surface text-text-secondary hover:text-text-primary hover:bg-bg-raised border border-border-default'
                }`}
                style={isIncluded && !isPinDragOver ? { backgroundColor: tag.color } : undefined}
              >
                {tag.thumbnail_url ? (
                  <span
                    className="w-4 h-4 rounded-full shrink-0 flex items-center justify-center p-[1px]"
                    style={{ backgroundColor: isIncluded ? '#fff' : tag.color }}
                  >
                    <img
                      src={tag.thumbnail_url}
                      alt={tag.name}
                      className="w-full h-full rounded-full object-cover bg-bg-sunken"
                      loading="lazy"
                    />
                  </span>
                ) : (
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 shadow-xs ${
                      !isIncluded ? getColorVisibilityClass(tag.color) : ''
                    }`}
                    style={{ backgroundColor: isIncluded ? '#fff' : tag.color }}
                  />
                )}
                <span>#{tag.name}</span>
                {isMultiTagFiltering && facetCount !== null && facetCount > 0 && !isIncluded && (
                  <span
                    className="text-[10px] font-mono tabular-nums-ui px-1 py-0 rounded bg-blue-500/25 text-blue-200 font-bold border border-blue-500/40"
                    title={t('pinned.facetCountTitle', { count: facetCount })}
                  >
                    {facetCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="px-1 py-1 text-[11px] text-text-muted italic">
          {t('pinned.empty')}
        </div>
      )}
    </div>
  );
});
