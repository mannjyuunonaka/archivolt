import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  FolderTree,
  RotateCcw,
  Plus,
  Palette,
  Sparkles,
  Merge,
  Trash2,
  Search,
  X,
  AlertTriangle,
  CornerLeftUp,
} from 'lucide-react';
import type { TagItem } from '../../types.ts';
import {
  PRESET_TAG_COLORS,
  getColorVisibilityClass,
  getTagColorName,
} from '../../constants/tagColors.ts';
import { TagColorPicker } from '../TagColorPicker.tsx';
import type { ConfirmDeleteInfo } from './TagManagerDeleteModal.tsx';
import { useI18n } from '../../i18n/index.ts';

export type TagFilterMode = 'all' | 'root' | 'pinned' | 'unused' | 'category';

interface TagManagerHeaderAndControlsProps {
  tags: TagItem[];
  sortedTags: TagItem[];
  unusedTags: TagItem[];
  tagPathMap: Map<number, string>;
  selectedTagIds: Set<number>;
  searchText: string;
  filterMode: TagFilterMode;
  keepChildrenOnDelete: boolean;
  feedback: { type: 'ok' | 'err'; text: string } | null;
  draggingTagId: number | null;
  isOverRootZone: boolean;
  onUndo?: () => Promise<void>;
  onBackToGallery: () => void;
  onSearchTextChange: (value: string) => void;
  onFilterModeChange: (mode: TagFilterMode) => void;
  onKeepChildrenOnDeleteChange: (checked: boolean) => void;
  onClearSelection: () => void;
  onSelectAllVisible: () => void;
  onBulkMoveParent: (targetParent: string) => Promise<boolean>;
  onBulkChangeColor: (color: string, includeDescendants: boolean) => Promise<boolean>;
  onOpenMergeModal?: (sourceTagIds: number[], targetTagId?: number | null) => void;
  onRequestConfirmDelete: (info: ConfirmDeleteInfo) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onOpenDuplicateMerge: () => void;
  onOpenGhostResolver: () => void;
  onCreateTag: (payload: {
    name: string;
    parentId: number | null;
    color: string;
    isPinned: boolean;
  }) => Promise<void>;
  onSetIsOverRootZone: (over: boolean) => void;
  onDropOnRootZone: (e: React.DragEvent) => void;
}

export const TagManagerHeaderAndControls: React.FC<TagManagerHeaderAndControlsProps> = React.memo(({
  tags,
  sortedTags,
  unusedTags,
  tagPathMap,
  selectedTagIds,
  searchText,
  filterMode,
  keepChildrenOnDelete,
  feedback,
  draggingTagId,
  isOverRootZone,
  onUndo,
  onBackToGallery,
  onSearchTextChange,
  onFilterModeChange,
  onKeepChildrenOnDeleteChange,
  onClearSelection,
  onSelectAllVisible,
  onBulkMoveParent,
  onBulkChangeColor,
  onOpenMergeModal,
  onRequestConfirmDelete,
  onExpandAll,
  onCollapseAll,
  onOpenDuplicateMerge,
  onOpenGhostResolver,
  onCreateTag,
  onSetIsOverRootZone,
  onDropOnRootZone,
}) => {
  const { t, locale } = useI18n();
  const [newTagName, setNewTagName] = useState('');
  const [newTagParentId, setNewTagParentId] = useState<number | null>(null);
  const [newTagColor, setNewTagColor] = useState('#3b82f6');
  const [newTagPinned, setNewTagPinned] = useState(false);
  const [bulkParentTarget, setBulkParentTarget] = useState<string>('');
  const [isBulkColorOpen, setIsBulkColorOpen] = useState<boolean>(false);
  const [bulkColor, setBulkColor] = useState<string>('#3b82f6');
  const [bulkColorIncludeDescendants, setBulkColorIncludeDescendants] = useState<boolean>(false);
  const bulkColorPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (selectedTagIds.size === 0 && isBulkColorOpen) {
      setIsBulkColorOpen(false);
    }
  }, [selectedTagIds.size, isBulkColorOpen]);

  useEffect(() => {
    if (!isBulkColorOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (
        bulkColorPopoverRef.current &&
        e.target instanceof Node &&
        !bulkColorPopoverRef.current.contains(e.target)
      ) {
        setIsBulkColorOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsBulkColorOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isBulkColorOpen]);

  const candidateParentsForNewTag = useMemo(() => sortedTags.slice(0, 50), [sortedTags]);

  const handleSubmitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTagName.trim();
    if (!trimmed) return;
    await onCreateTag({
      name: trimmed,
      parentId: newTagParentId,
      color: newTagColor,
      isPinned: newTagPinned,
    });
    setNewTagName('');
  };

  return (
    <>
      {/* ページタイトル ＆ メディア一覧へ戻る */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-border-subtle">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-accent-subtle text-accent-text border border-accent-border">
            <FolderTree className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-text-primary flex items-center gap-2">
              {t('tagMgr.title')}
            </h2>
            <p className="text-xs text-text-muted">
              {t('tagMgr.subtitle')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onUndo && (
            <button
              type="button"
              onClick={() => void onUndo()}
              className="px-3 py-1.5 rounded-xl bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-xs font-semibold text-text-secondary hover:text-text-primary flex items-center gap-1.5 transition-colors cursor-pointer"
              title={t('tagMgr.undoTitle')}
            >
              <RotateCcw className="w-3.5 h-3.5 text-accent-text" />
              <span>{t('tagMgr.undo')}</span>
              <kbd className="hidden sm:inline px-1 py-0.2 rounded bg-black/40 text-[10px] text-text-muted border border-border-default">
                Ctrl+Z
              </kbd>
            </button>
          )}
          {feedback && (
            <div
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                feedback.type === 'ok'
                  ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/40'
                  : 'bg-rose-500/20 text-rose-200 border-rose-500/40'
              }`}
            >
              {feedback.text}
            </div>
          )}
          <button
            type="button"
            onClick={onBackToGallery}
            className="px-4 py-2 rounded-xl bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-bold shadow flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <span>{t('tagMgr.backToGallery')}</span>
          </button>
        </div>
      </div>

      {/* サマリーカード ＆ 新規タグ作成 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* サマリー */}
        <div className="lg:col-span-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
          <div className="p-3 rounded-xl bg-bg-surface border border-border-default">
            <div className="text-[11px] text-text-muted">{t('tagMgr.statTotal')}</div>
            <div className="text-xl font-bold text-text-primary font-mono tabular-nums-ui mt-0.5">{tags.length}</div>
          </div>
          <div className="p-3 rounded-xl bg-bg-surface border border-border-default">
            <div className="text-[11px] text-text-muted">{t('tagMgr.statRoot')}</div>
            <div className="text-xl font-bold text-accent-text font-mono tabular-nums-ui mt-0.5">
              {tags.filter((tagItem) => tagItem.parent_id === null).length}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-bg-surface border border-border-default">
            <div className="text-[11px] text-text-muted">{t('tagMgr.statPinned')}</div>
            <div className="text-xl font-bold text-amber-400 font-mono tabular-nums-ui mt-0.5">
              {tags.filter((tagItem) => tagItem.is_pinned === 1).length}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-bg-surface border border-border-default flex flex-col justify-between">
            <div className="text-[11px] text-text-muted">{t('tagMgr.statUnused')}</div>
            <div className="flex items-center justify-between mt-0.5">
              <span className="text-xl font-bold text-text-secondary font-mono tabular-nums-ui">{unusedTags.length}</span>
              {unusedTags.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    onRequestConfirmDelete({
                      type: 'bulk',
                      tagIds: unusedTags.map((u) => u.id),
                      count: unusedTags.length,
                    })
                  }
                  className="px-2 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/35 text-rose-300 text-[10px] font-semibold cursor-pointer"
                >
                  {t('tagMgr.cleanUp')}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* クイック作成カード（検索付き親選択で1300個のタグでも超高速） */}
        <form
          onSubmit={handleSubmitCreate}
          className="lg:col-span-7 p-3.5 rounded-xl bg-bg-surface border border-border-default flex flex-col justify-between gap-2.5"
        >
          <div className="text-xs font-bold text-text-primary flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-accent-text" />
            {t('tagMgr.createHeading')}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder={t('tagMgr.newNamePlaceholder')}
              aria-label={t('tagMgr.newNamePlaceholder')}
              className="sm:col-span-5 px-3 py-1.5 rounded-lg bg-bg-sunken border border-border-default text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid"
            />
            <div className="sm:col-span-4 relative">
              <select
                value={newTagParentId ?? ''}
                onChange={(e) =>
                  setNewTagParentId(e.target.value === '' ? null : Number(e.target.value))
                }
                aria-label={t('tagMgr.noParentRoot')}
                className="w-full px-2.5 py-1.5 rounded-lg bg-bg-sunken border border-border-default text-xs text-text-primary"
              >
                <option value="">{t('tagMgr.noParentRoot')}</option>
                {candidateParentsForNewTag.map((tagItem) => (
                  <option key={tagItem.id} value={tagItem.id}>
                    {t('tagMgr.parentOptionPrefix', { path: tagPathMap.get(tagItem.id) || tagItem.name })}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="sm:col-span-3 py-1.5 px-3 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-bold shadow transition-colors cursor-pointer"
            >
              {t('tagMgr.addTagButton')}
            </button>
          </div>
          <div className="flex items-center justify-between flex-wrap gap-2 pt-0.5">
            <div className="flex items-center gap-2 pt-1">
              <span className="text-[11px] text-text-muted shrink-0">{t('tagMgr.colorLabel')}</span>
              <div className="flex flex-wrap items-center gap-1.5 max-w-md">
                {PRESET_TAG_COLORS.map((c) => {
                  const isSelected = newTagColor.toLowerCase() === c.hex.toLowerCase();
                  const colorLabel = `${getTagColorName(c, locale)} (${c.hex})`;
                  return (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() => setNewTagColor(c.hex)}
                      title={colorLabel}
                      aria-label={colorLabel}
                      aria-pressed={isSelected}
                      className={`w-4 h-4 rounded-full transition-transform cursor-pointer ${getColorVisibilityClass(
                        c.hex
                      )} ${
                        isSelected
                          ? 'ring-2 ring-blue-400 scale-125 z-10'
                          : 'hover:scale-110 opacity-90 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: c.hex }}
                    />
                  );
                })}
                <label
                  title={t('tagMgr.customColorTitle')}
                  className={`relative w-4 h-4 rounded-full border border-dashed border-border-input flex items-center justify-center cursor-pointer bg-bg-raised hover:border-text-secondary transition-transform hover:scale-110 shrink-0 ${
                    !PRESET_TAG_COLORS.some(
                      (c) => c.hex.toLowerCase() === newTagColor.toLowerCase()
                    )
                      ? 'ring-2 ring-purple-400 border-purple-400'
                      : ''
                  }`}
                >
                  <Palette className="w-2.5 h-2.5 text-text-muted" />
                  <input
                    type="color"
                    value={newTagColor}
                    onChange={(e) => setNewTagColor(e.target.value)}
                    aria-label={t('tagMgr.customColorTitle')}
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </label>
              </div>
            </div>
            <label className="flex items-center gap-1.5 text-xs text-text-secondary cursor-pointer">
              <input
                type="checkbox"
                checked={newTagPinned}
                onChange={(e) => setNewTagPinned(e.target.checked)}
                className="rounded border-border-strong accent-blue-500"
              />
              {t('tagMgr.pinToSidebar')}
            </label>
          </div>
        </form>
      </div>

      {/* 一括操作ツールバー */}
      {selectedTagIds.size > 0 && (
        <div className="p-3 rounded-xl bg-gradient-to-r from-blue-950/60 to-purple-950/60 border border-accent-border flex flex-wrap items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-2 text-xs font-bold text-accent-text">
            <Sparkles className="w-4 h-4 text-accent-text" />
            <span className="tabular-nums-ui">{t('tagMgr.selectedCount', { count: selectedTagIds.size })}</span>
            <button
              type="button"
              onClick={onSelectAllVisible}
              className="text-[11px] text-accent-text hover:text-text-primary underline ml-1 cursor-pointer"
            >
              {t('tagMgr.selectAllVisible')}
            </button>
            <button
              type="button"
              onClick={onClearSelection}
              className="text-[11px] text-text-muted hover:text-text-primary underline ml-1 cursor-pointer"
            >
              {t('tagMgr.clearSelection')}
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* 一括色変更 */}
            <div ref={bulkColorPopoverRef} className="relative">
              <button
                type="button"
                onClick={() => setIsBulkColorOpen((prev) => !prev)}
                aria-expanded={isBulkColorOpen}
                className={`px-3 py-1 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer ${
                  isBulkColorOpen
                    ? 'bg-indigo-600 text-white border-indigo-400'
                    : 'bg-bg-sunken hover:bg-bg-surface-hover text-text-primary border-border-default'
                }`}
              >
                <span
                  className={`w-3 h-3 rounded-full shrink-0 border border-white/30 ${getColorVisibilityClass(
                    bulkColor
                  )}`}
                  style={{ backgroundColor: bulkColor }}
                />
                <Palette className="w-3.5 h-3.5 text-indigo-300" />
                <span>{t('tagMgr.bulkColorBtn')}</span>
              </button>

              {isBulkColorOpen && (
                <div className="absolute left-0 sm:left-auto sm:right-0 top-9 z-50 rounded-xl bg-bg-surface border border-border-strong shadow-2xl p-2 space-y-2">
                  <TagColorPicker
                    value={bulkColor}
                    onChange={setBulkColor}
                    title={t('tagMgr.bulkColorTitle')}
                    onClose={() => setIsBulkColorOpen(false)}
                    className="border-0 shadow-none p-1"
                  />
                  <label className="flex items-center gap-2 px-1.5 py-1 rounded-lg bg-bg-sunken border border-border-subtle text-[11px] text-text-secondary cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={bulkColorIncludeDescendants}
                      onChange={(e) => setBulkColorIncludeDescendants(e.target.checked)}
                      className="rounded border-border-strong accent-indigo-500 cursor-pointer"
                    />
                    <span>{t('tagMgr.includeDescendants')}</span>
                  </label>
                  <div className="flex items-center justify-end gap-1.5 px-1 pb-0.5">
                    <button
                      type="button"
                      onClick={() => setIsBulkColorOpen(false)}
                      className="px-2.5 py-1 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-secondary text-xs cursor-pointer"
                    >
                      {t('tagMgr.cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await onBulkChangeColor(
                          bulkColor,
                          bulkColorIncludeDescendants
                        );
                        if (ok) {
                          setIsBulkColorOpen(false);
                        }
                      }}
                      className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold tabular-nums-ui cursor-pointer"
                    >
                      {t('tagMgr.applyColorCount', { count: selectedTagIds.size })}
                    </button>
                  </div>
                </div>
              )}
            </div>
            {/* 一括階層移動 */}
            <div className="flex items-center gap-1.5 bg-bg-sunken px-2.5 py-1 rounded-lg border border-border-default">
              <span className="text-[11px] text-text-secondary">{t('tagMgr.bulkMoveLabel')}</span>
              <select
                value={bulkParentTarget}
                onChange={(e) => setBulkParentTarget(e.target.value)}
                aria-label={t('tagMgr.selectTargetParent')}
                className="px-2 py-1 rounded bg-bg-raised border border-border-default text-xs text-text-primary max-w-[180px]"
              >
                <option value="">{t('tagMgr.selectTargetParent')}</option>
                <option value="root">{t('tagMgr.moveToRootOption')}</option>
                {sortedTags
                  .filter((tagItem) => !selectedTagIds.has(tagItem.id))
                  .slice(0, 100)
                  .map((tagItem) => (
                    <option key={tagItem.id} value={tagItem.id}>
                      {t('tagMgr.moveUnderOption', { path: tagPathMap.get(tagItem.id) || tagItem.name })}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                disabled={!bulkParentTarget}
                onClick={async () => {
                  const ok = await onBulkMoveParent(bulkParentTarget);
                  if (ok) {
                    setBulkParentTarget('');
                  }
                }}
                className="px-2.5 py-1 rounded bg-accent-solid hover:bg-accent-solid-hover disabled:opacity-40 text-white text-xs font-bold cursor-pointer"
              >
                {t('tagMgr.execute')}
              </button>
            </div>

            {/* 一括統合 */}
            {onOpenMergeModal && (
              <button
                type="button"
                onClick={() => onOpenMergeModal(Array.from(selectedTagIds))}
                className="px-3 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
              >
                <Merge className="w-3.5 h-3.5" />
                <span>{t('tagMgr.mergeSelected')}</span>
              </button>
            )}

            {/* 一括削除 */}
            <button
              type="button"
              onClick={() =>
                onRequestConfirmDelete({
                  type: 'bulk',
                  tagIds: Array.from(selectedTagIds),
                  count: selectedTagIds.size,
                })
              }
              className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t('tagMgr.bulkDelete')}</span>
            </button>
          </div>
        </div>
      )}

      {/* 検索・フィルターバー ＆ 全開閉ボタン */}
      <div className="p-3 rounded-xl bg-bg-surface border border-border-default flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-text-muted absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => onSearchTextChange(e.target.value)}
              placeholder={t('tagMgr.searchPlaceholder')}
              aria-label={t('tagMgr.searchPlaceholder')}
              className="w-full pl-8 pr-8 py-1.5 rounded-lg bg-bg-sunken border border-border-default text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => onSearchTextChange('')}
                aria-label={t('common.clear')}
                className="absolute right-2.5 top-2 text-text-muted hover:text-text-primary cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 bg-bg-sunken p-0.5 rounded-lg border border-border-default text-xs">
            {(
              [
                ['all', t('tagMgr.filterAll')],
                ['root', t('tagMgr.filterRoot')],
                ['pinned', t('tagMgr.filterPinned')],
                ['category', t('tagMgr.filterCategory')],
                ['unused', t('tagMgr.filterUnused', { count: unusedTags.length })],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => onFilterModeChange(key)}
                aria-pressed={filterMode === key}
                className={`px-2.5 py-1 rounded-md font-medium tabular-nums-ui transition-colors cursor-pointer ${
                  filterMode === key
                    ? 'bg-accent-solid text-white'
                    : 'text-text-muted hover:text-text-primary'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap text-xs">
          <label
            className="flex items-center gap-1.5 text-text-secondary cursor-pointer"
            title={t('tagMgr.keepChildrenTitle')}
          >
            <input
              type="checkbox"
              checked={keepChildrenOnDelete}
              onChange={(e) => onKeepChildrenOnDeleteChange(e.target.checked)}
              className="rounded border-border-strong accent-blue-500"
            />
            <span>{t('tagMgr.keepChildren')}</span>
          </label>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onExpandAll}
              className="px-2.5 py-1 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary border border-border-default cursor-pointer transition-colors"
            >
              {t('tagMgr.expandAll')}
            </button>
            <button
              type="button"
              onClick={onCollapseAll}
              className="px-2.5 py-1 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary border border-border-default cursor-pointer transition-colors"
            >
              {t('tagMgr.collapseAll')}
            </button>

            <button
              type="button"
              onClick={onOpenDuplicateMerge}
              title={t('tagMgr.dupMergeTitle')}
              className="px-3 py-1 rounded-lg bg-gradient-to-r from-purple-600/30 to-blue-600/30 hover:from-purple-600/50 hover:to-blue-600/50 text-purple-200 hover:text-white border border-purple-500/40 flex items-center gap-1.5 font-semibold text-xs shadow-xs cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ml-1"
            >
              <Merge className="w-3.5 h-3.5 text-purple-400" />
              <span>{t('tagMgr.dupMergeBtn')}</span>
            </button>

            <button
              type="button"
              onClick={onOpenGhostResolver}
              title={t('tagMgr.ghostTitle')}
              className="px-3 py-1 rounded-lg bg-gradient-to-r from-amber-600/30 to-rose-600/30 hover:from-amber-600/50 hover:to-rose-600/50 text-amber-200 hover:text-white border border-amber-500/40 flex items-center gap-1.5 font-semibold text-xs shadow-xs cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ml-1"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              <span>{t('tagMgr.ghostBtn')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* ルート階層ドロップゾーン */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (!isOverRootZone) onSetIsOverRootZone(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          onSetIsOverRootZone(false);
        }}
        onDrop={onDropOnRootZone}
        className={`px-4 py-2 rounded-xl border-2 border-dashed flex items-center justify-center gap-2 text-xs font-semibold transition-colors ${
          isOverRootZone
            ? 'border-blue-400 bg-accent-solid/30 text-text-primary shadow-lg'
            : draggingTagId !== null
            ? 'border-accent-border bg-accent-subtle text-accent-text'
            : 'border-border-default bg-bg-sunken text-text-muted'
        }`}
      >
        <CornerLeftUp className="w-4 h-4 text-accent-text shrink-0" />
        <span>
          {t('tagMgr.rootDropHint')}
        </span>
      </div>
    </>
  );
});
