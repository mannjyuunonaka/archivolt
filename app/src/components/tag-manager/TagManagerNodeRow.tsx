import React from 'react';
import {
  Tag as TagIcon,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  ChevronDown,
  Pin,
  Edit3,
  Check,
  X,
  Search,
  GripVertical,
  FolderTree,
  Folder,
  Merge,
  ExternalLink,
  CheckSquare,
  Square,
  CornerLeftUp,
  Eye,
  ArrowDownUp,
  Anchor,
  ArrowUpDown,
  Ban,
} from 'lucide-react';
import type { TagItem, TagTreeNode } from '../../types.ts';
import { getColorVisibilityClass } from '../../constants/tagColors.ts';
import {
  getFacetRoleLabel,
  getMediaDomainLabel,
  formatMediaScopeLabel,
  type ClientTagTaxonomy,
} from '../../utils/tagTaxonomy.ts';
import { TagColorPicker } from '../TagColorPicker.tsx';
import type { DropPosition } from '../../hooks/useTagManagerDragScroll.ts';
import type { TagManagerUpdatePayload } from './TagPreviewDrawer.tsx';
import type { SortPreset } from '../TagManagerView.tsx';
import { useI18n } from '../../i18n/index.ts';

interface TagManagerNodeRowProps {
  node: TagTreeNode;
  getSiblings: (parentId: number | null) => TagItem[];
  expandedIds: Set<number>;
  selectedTagIds: Set<number>;
  draggingTagId: number | null;
  draggingTagIdRef: React.MutableRefObject<number | null>;
  dragScrollRef: React.MutableRefObject<{
    rafId: number | null;
    speed: number;
    isDragging: boolean;
  }>;
  dropTarget: { tagId: number; position: DropPosition } | null;
  editingId: number | null;
  editingName: string;
  colorPickerId: number | null;
  creatingChildForId: number | null;
  childTagName: string;
  reparentingTagId: number | null;
  reparentSearchText: string;
  reparentCandidates: TagItem[];
  openSortMenuTagId: number | null;
  previewTagId: number | null;
  tagPathMap: Map<number, string>;
  clientTaxonomy?: ClientTagTaxonomy;
  onToggleSelectTag: (id: number, shiftKey?: boolean) => void;
  onToggleExpand: (id: number) => void;
  onExpandTag: (id: number) => void;
  onSetColorPickerId: (id: number | null) => void;
  onStartEditName: (tag: TagItem) => void;
  onChangeEditingName: (name: string) => void;
  onCancelEditName: () => void;
  onUpdateTag: (id: number, payload: TagManagerUpdatePayload) => Promise<void>;
  onSelectPreviewTag: (tag: TagItem) => void;
  onOpenTagInGallery: (tagId: number) => void;
  onSetOpenSortMenuTagId: (id: number | null) => void;
  onApplySort: (parentId: number, preset: SortPreset) => Promise<void>;
  onMoveUpDown: (tag: TagItem, direction: 'up' | 'down') => Promise<void>;
  onOutdentTag: (tag: TagItem) => Promise<void>;
  onIndentTag: (tag: TagItem) => Promise<void>;
  onSetReparentingTagId: (id: number | null) => void;
  onChangeReparentSearchText: (text: string) => void;
  onSetCreatingChildForId: (id: number | null) => void;
  onChangeChildTagName: (name: string) => void;
  onCreateChildTag: (e: React.FormEvent, parentId: number) => Promise<void>;
  onOpenMergeModal?: (sourceTagIds: number[], targetTagId?: number | null) => void;
  onRequestDeleteTag: (tag: TagItem) => void;
  onSetDraggingTagId: (id: number | null) => void;
  onSetDropTarget: (target: { tagId: number; position: DropPosition } | null) => void;
  onSetIsOverRootZone: (over: boolean) => void;
  onCheckAutoScroll: (clientY: number) => void;
  onHandleDropOrEnd: () => void;
  onComputeDropPos: (e: React.DragEvent) => DropPosition;
  onResolveDraggedTagId: (e: React.DragEvent) => number | null;
  onDropOnTag: (draggedId: number, targetId: number, position: DropPosition) => Promise<void>;
}

export const TagManagerNodeRow: React.FC<TagManagerNodeRowProps> = React.memo((props) => {
  const { t, locale } = useI18n();
  const {
    node,
    getSiblings,
    expandedIds,
    selectedTagIds,
    draggingTagId,
    draggingTagIdRef,
    dragScrollRef,
    dropTarget,
    editingId,
    editingName,
    colorPickerId,
    creatingChildForId,
    childTagName,
    reparentingTagId,
    reparentSearchText,
    reparentCandidates,
    openSortMenuTagId,
    previewTagId,
    tagPathMap,
    clientTaxonomy,
    onToggleSelectTag,
    onToggleExpand,
    onExpandTag,
    onSetColorPickerId,
    onStartEditName,
    onChangeEditingName,
    onCancelEditName,
    onUpdateTag,
    onSelectPreviewTag,
    onOpenTagInGallery,
    onSetOpenSortMenuTagId,
    onApplySort,
    onMoveUpDown,
    onOutdentTag,
    onIndentTag,
    onSetReparentingTagId,
    onChangeReparentSearchText,
    onSetCreatingChildForId,
    onChangeChildTagName,
    onCreateChildTag,
    onOpenMergeModal,
    onRequestDeleteTag,
    onSetDraggingTagId,
    onSetDropTarget,
    onSetIsOverRootZone,
    onCheckAutoScroll,
    onHandleDropOrEnd,
    onComputeDropPos,
    onResolveDraggedTagId,
    onDropOnTag,
  } = props;

  const siblings = getSiblings(node.parent_id);
  const siblingIdx = siblings.findIndex((s) => s.id === node.id);
  const isFirstSibling = siblingIdx <= 0;
  const isLastSibling = siblingIdx === siblings.length - 1;
  const hasChildren = node.children.length > 0;
  const isExpanded = expandedIds.has(node.id);
  const isSelected = selectedTagIds.has(node.id);
  const isDraggingThis = draggingTagId === node.id;
  const activeDropPos = dropTarget?.tagId === node.id ? dropTarget.position : null;
  const isReparenting = reparentingTagId === node.id;
  const directChildren = getSiblings(node.id);
  const hasMultipleChildren = directChildren.length >= 2;
  const isSortingChildren = openSortMenuTagId === node.id;

  // 階層深さに応じたインデント（最大5〜6段対応・画面幅を突き破らない安全値）
  const indentPx = Math.min(node.depth, 6) * 22;

  return (
    <div className="select-none">
      <div
        draggable={editingId !== node.id}
        onDragStart={(e) => {
          e.stopPropagation();
          draggingTagIdRef.current = node.id;
          dragScrollRef.current.isDragging = true;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-allusion-tag', String(node.id));
          e.dataTransfer.setData('text/plain', String(node.id));
          window.setTimeout(() => {
            onSetDraggingTagId(node.id);
          }, 0);
        }}
        onDragEnd={(e) => {
          e.stopPropagation();
          onHandleDropOrEnd();
          onSetDraggingTagId(null);
          onSetDropTarget(null);
          onSetIsOverRootZone(false);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onCheckAutoScroll(e.clientY);
          const srcId = draggingTagIdRef.current ?? draggingTagId;
          if (srcId === node.id) return;
          e.dataTransfer.dropEffect = 'move';
          const pos = onComputeDropPos(e);
          if (dropTarget?.tagId !== node.id || dropTarget?.position !== pos) {
            onSetDropTarget({ tagId: node.id, position: pos });
          }
        }}
        onDragLeave={(e) => {
          e.stopPropagation();
          if (e.currentTarget.contains(e.relatedTarget as Node)) return;
          if (dropTarget?.tagId === node.id) {
            onSetDropTarget(null);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const pos =
            dropTarget?.tagId === node.id ? dropTarget.position : onComputeDropPos(e);
          onHandleDropOrEnd();
          const srcId = onResolveDraggedTagId(e);
          onSetDraggingTagId(null);
          onSetDropTarget(null);
          onSetIsOverRootZone(false);
          if (srcId && srcId !== node.id) {
            void onDropOnTag(srcId, node.id, pos);
          }
        }}
        className={`relative group flex items-center justify-between gap-2 px-3 py-2 rounded-xl border transition-colors ${
          isDraggingThis
            ? 'opacity-40 border-dashed border-blue-400 bg-accent-subtle'
            : activeDropPos === 'inside'
            ? 'bg-accent-solid/30 border-blue-400 ring-2 ring-blue-400'
            : isSelected
            ? 'bg-accent-subtle border-accent-border'
            : 'bg-bg-surface hover:bg-bg-surface-hover border-border-default'
        }`}
        style={{ marginLeft: `${indentPx}px` }}
      >
        {/* Top / Bottom / Inside Drop Indicators */}
        {activeDropPos === 'before' && (
          <div className="pointer-events-none absolute -top-1.5 inset-x-2 h-1 rounded-full bg-blue-400 shadow-[0_0_8px_#60a5fa] flex items-center z-20">
            <span className="ml-4 -mt-4 px-2 py-0.5 rounded bg-accent-solid text-white text-[10px] font-bold shadow">
              {t('tagRow.dropBefore', { name: node.name })}
            </span>
          </div>
        )}
        {activeDropPos === 'after' && (
          <div className="pointer-events-none absolute -bottom-1.5 inset-x-2 h-1 rounded-full bg-blue-400 shadow-[0_0_8px_#60a5fa] flex items-center z-20">
            <span className="ml-4 mt-4 px-2 py-0.5 rounded bg-accent-solid text-white text-[10px] font-bold shadow">
              {t('tagRow.dropAfter', { name: node.name })}
            </span>
          </div>
        )}
        {activeDropPos === 'inside' && (
          <div className="pointer-events-none absolute right-4 -top-2.5 px-2 py-0.5 rounded bg-purple-600 text-white text-[10px] font-bold shadow z-20">
            {t('tagRow.dropInside', { name: node.name })}
          </div>
        )}

        {/* Left: Drag Grip, Checkbox, Expand Toggle, Color, Name */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {/* 階層深さバッジ (L1〜L5) */}
          <span
            className={`text-[9px] font-mono tabular-nums-ui font-bold px-1.5 py-0.5 rounded border shrink-0 ${
              node.depth === 0
                ? 'bg-bg-raised text-text-secondary border-border-default'
                : node.depth === 1
                ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                : node.depth === 2
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : node.depth === 3
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                : 'bg-purple-500/15 text-purple-300 border-purple-500/30'
            }`}
            title={t('tagRow.depthTitle', { level: node.depth + 1 })}
          >
            L{node.depth + 1}
          </span>

          {/* ドラッグハンドル */}
          <div
            className="cursor-grab active:cursor-grabbing text-text-muted hover:text-text-primary p-0.5"
            title={t('tagRow.dragTitle')}
          >
            <GripVertical className="w-3.5 h-3.5" />
          </div>

          {/* 選択チェックボックス */}
          <button
            type="button"
            onClick={(e) => onToggleSelectTag(node.id, e.shiftKey)}
            aria-label={t('tagRow.selectTitle')}
            aria-pressed={isSelected}
            className="text-text-muted hover:text-accent-text p-0.5 cursor-pointer"
            title={t('tagRow.selectTitle')}
          >
            {isSelected ? (
              <CheckSquare className="w-4 h-4 text-accent-text" />
            ) : (
              <Square className="w-4 h-4" />
            )}
          </button>

          {/* 展開トグル */}
          {hasChildren ? (
            <button
              type="button"
              onClick={() => onToggleExpand(node.id)}
              aria-expanded={isExpanded}
              aria-label={isExpanded ? t('tagRow.collapseChildren') : t('tagRow.expandChildren')}
              className="p-1 rounded-md hover:bg-bg-raised text-text-secondary flex items-center gap-1 cursor-pointer"
              title={isExpanded ? t('tagRow.collapseChildren') : t('tagRow.expandChildren')}
            >
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" style={{ color: node.color || '#3b82f6' }} />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" style={{ color: node.color || '#3b82f6' }} />
              )}
              <Folder className="w-3.5 h-3.5 text-accent-text/80" />
            </button>
          ) : (
            <span className="w-6 shrink-0 flex items-center justify-center">
              <TagIcon className="w-3 h-3 text-text-muted" />
            </span>
          )}

          {/* アイコン（サムネイル画像 または カラードット） */}
          <div className="relative">
            {node.thumbnail_url ? (
              <button
                type="button"
                onClick={() => onSetColorPickerId(colorPickerId === node.id ? null : node.id)}
                title={t('tagRow.changeColorIcon')}
                aria-label={t('tagRow.changeColorIcon')}
                aria-expanded={colorPickerId === node.id}
                className="w-5 h-5 rounded-full ring-2 ring-white/20 hover:ring-white transition-transform hover:scale-110 shrink-0 shadow-xs cursor-pointer flex items-center justify-center p-[1px]"
                style={{ backgroundColor: node.color }}
              >
                <img
                  src={node.thumbnail_url}
                  alt={node.name}
                  className="w-full h-full rounded-full object-cover bg-bg-surface"
                  loading="lazy"
                />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSetColorPickerId(colorPickerId === node.id ? null : node.id)}
                title={t('tagRow.changeColor')}
                aria-label={t('tagRow.changeColor')}
                aria-expanded={colorPickerId === node.id}
                className={`w-3.5 h-3.5 rounded-full ring-2 ring-white/20 hover:ring-white transition-transform hover:scale-110 shrink-0 cursor-pointer ${getColorVisibilityClass(
                  node.color
                )}`}
                style={{ backgroundColor: node.color }}
              />
            )}
            {colorPickerId === node.id && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => onSetColorPickerId(null)}
                />
                <div className="absolute left-0 top-5 z-40">
                  <TagColorPicker
                    value={node.color}
                    onChange={async (newColor) => {
                      onSetColorPickerId(null);
                      await onUpdateTag(node.id, { color: newColor });
                    }}
                    title={t('tagRow.pickColorTitle')}
                    onClose={() => onSetColorPickerId(null)}
                  />
                </div>
              </>
            )}
          </div>

          {/* タグ名（インライン編集対応） */}
          {editingId === node.id ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (editingName.trim()) {
                  await onUpdateTag(node.id, { name: editingName.trim() });
                }
                onCancelEditName();
              }}
              className="flex items-center gap-1 flex-1 max-w-xs"
            >
              <input
                type="text"
                value={editingName}
                onChange={(e) => onChangeEditingName(e.target.value)}
                aria-label={t('tagRow.renameTitle')}
                autoFocus
                className="px-2 py-0.5 rounded-lg bg-bg-sunken border border-accent-solid text-xs text-text-primary w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
              />
              <button
                type="submit"
                aria-label={t('common.save')}
                className="p-1 rounded bg-accent-solid text-white hover:bg-accent-solid-hover cursor-pointer"
              >
                <Check className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={onCancelEditName}
                aria-label={t('tagMgr.cancel')}
                className="p-1 rounded bg-bg-raised hover:bg-bg-raised-hover text-text-secondary cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </form>
          ) : (
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <span
                onDoubleClick={() => onStartEditName(node)}
                className="text-xs sm:text-sm font-bold text-text-primary truncate cursor-pointer hover:text-accent-text"
                title={t('tagRow.doubleClickRename')}
              >
                #{node.name}
              </span>

              {hasChildren && (
                <span className="text-[10px] font-semibold tabular-nums-ui px-1.5 py-0.2 rounded-full bg-bg-raised text-text-muted border border-border-default">
                  {t('tagRow.childCount', { count: node.children.length })}
                </span>
              )}

              {node.is_pinned === 1 && (
                <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[9px] font-semibold flex items-center gap-0.5">
                  <Pin className="w-2.5 h-2.5" />
                  {t('tagRow.pinBadge')}
                </span>
              )}

              {node.pin_position === 'top' && (
                <span className="px-1.5 py-0.2 rounded bg-amber-500/25 text-amber-300 border border-amber-500/40 text-[9px] font-bold flex items-center gap-0.5">
                  <Pin className="w-2.5 h-2.5" />
                  {t('tagRow.pinnedTopBadge')}
                </span>
              )}

              {node.pin_position === 'bottom' && (
                <span className="px-1.5 py-0.2 rounded bg-purple-500/25 text-purple-300 border border-purple-500/40 text-[9px] font-bold flex items-center gap-0.5">
                  <Anchor className="w-2.5 h-2.5" />
                  {t('tagRow.pinnedBottomBadge')}
                </span>
              )}

              {hasChildren && node.sort_rule && node.sort_rule !== 'manual' && (
                <span
                  title={t('tagRow.autoSortTitle', {
                    rule:
                      node.sort_rule === 'name-asc'
                        ? t('tagRow.ruleNameAsc')
                        : node.sort_rule === 'name-desc'
                        ? t('tagRow.ruleNameDesc')
                        : node.sort_rule === 'count-desc'
                        ? t('tagRow.ruleCountDesc')
                        : t('tagRow.ruleCountAsc'),
                  })}
                  className="px-1.5 py-0.2 rounded bg-accent-subtle text-accent-text border border-accent-border text-[9px] font-semibold flex items-center gap-0.5 font-mono"
                >
                  <ArrowUpDown className="w-2.5 h-2.5" />
                  {node.sort_rule === 'name-asc' || node.sort_rule === 'name-desc'
                    ? t('tagRow.autoAlphaShort')
                    : t('tagRow.autoCountShort')}
                </span>
              )}

              {Boolean(node.is_category) && (
                <span className="px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[9px] font-semibold flex items-center gap-0.5">
                  <ChevronRight className="w-2.5 h-2.5" />
                  {t('tagRow.categoryBadge')}
                </span>
              )}

              {Boolean(node.is_exclusive) && (
                <span
                  title={t('tagRow.exclusiveTitle')}
                  className="px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-300 border border-rose-500/35 text-[9px] font-semibold flex items-center gap-0.5"
                >
                  <Ban className="w-2.5 h-2.5" />
                  {t('tagRow.exclusiveBadge')}
                </span>
              )}

              {(() => {
                const taxMeta = clientTaxonomy?.byId.get(node.id);
                if (!taxMeta) return null;
                return (
                  <>
                    {taxMeta.effectiveFacetRole && !taxMeta.facetInherited && (
                      <span
                        title={t('tagRow.facetTitle', { label: getFacetRoleLabel(taxMeta.effectiveFacetRole, locale) })}
                        className="px-1.5 py-0.2 rounded bg-violet-500/20 text-violet-200 border border-violet-400/35 text-[9px] font-semibold shrink-0"
                      >
                        {getFacetRoleLabel(taxMeta.effectiveFacetRole, locale)}
                      </span>
                    )}
                    {taxMeta.ownMediaScope && taxMeta.ownMediaScope !== 'all' && (
                      <span
                        title={t('tagRow.scopeTitle', { label: formatMediaScopeLabel(taxMeta.ownMediaScope, locale) })}
                        className="px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-200 border border-sky-400/35 text-[9px] font-semibold shrink-0"
                      >
                        {formatMediaScopeLabel(taxMeta.ownMediaScope, locale)}
                      </span>
                    )}
                    {taxMeta.ownMediaDomain && (
                      <span
                        title={t('tagRow.domainTitle', { label: getMediaDomainLabel(taxMeta.ownMediaDomain, locale) })}
                        className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-200 border border-emerald-400/35 text-[9px] font-semibold shrink-0"
                      >
                        {t('tagRow.domainBadge', { label: getMediaDomainLabel(taxMeta.ownMediaDomain, locale) })}
                      </span>
                    )}
                  </>
                );
              })()}
            </div>
          )}
        </div>

        {/* Right Section: Gallery Link, Reorder Buttons, Reparent Popover, Add Child, Delete */}
        <div className="flex items-center gap-1 shrink-0">
          {/* 右サイドパネルでクイックプレビュー */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelectPreviewTag(node);
            }}
            title={t('tagRow.previewTitle', { name: node.name })}
            aria-pressed={previewTagId === node.id}
            className={`px-2 py-0.5 rounded-lg border text-[11px] font-mono tabular-nums-ui font-semibold flex items-center gap-1 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
              previewTagId === node.id
                ? 'bg-accent-solid text-white border-accent-solid shadow-sm'
                : 'bg-bg-sunken hover:bg-accent-subtle border-border-default hover:border-accent-border text-text-secondary hover:text-accent-text'
            }`}
          >
            <Eye className="w-3 h-3" />
            <span>{t('tagRow.itemCount', { count: node.recursive_count ?? node.count ?? 0 })}</span>
          </button>

          {/* ギャラリー画面へ移動して全件表示 */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTagInGallery(node.id);
            }}
            title={t('tagRow.openGalleryTitle')}
            aria-label={t('tagRow.openGalleryTitle')}
            className="p-1 rounded hover:bg-bg-raised text-text-muted hover:text-text-primary cursor-pointer mr-1"
          >
            <ExternalLink className="w-3 h-3" />
          </button>

          {/* 子タグ並び順アシスト（2件以上の子タグを持つ親タグのみ表示） */}
          {hasMultipleChildren && (
            <div
              className="relative inline-block text-left"
              data-sort-menu="true"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                title={t('tagRow.sortChildrenTitle', { name: node.name, count: directChildren.length })}
                aria-label={t('tagRow.sortChildrenTitle', { name: node.name, count: directChildren.length })}
                aria-expanded={isSortingChildren}
                onClick={() => onSetOpenSortMenuTagId(isSortingChildren ? null : node.id)}
                className={`p-1.5 rounded-lg border text-xs transition-colors flex items-center gap-1 cursor-pointer mr-0.5 ${
                  isSortingChildren
                    ? 'bg-accent-solid text-white border-accent-solid shadow-sm'
                    : 'bg-bg-sunken hover:bg-accent-subtle border-border-default text-text-muted hover:text-accent-text'
                }`}
              >
                <ArrowDownUp className="w-3 h-3" />
                <span className="hidden xl:inline text-[10px]">{t('tagRow.sortShort')}</span>
              </button>

              {isSortingChildren && (
                <div className="absolute right-0 top-8 w-60 bg-bg-surface border border-border-default rounded-xl shadow-2xl py-1 z-50 text-xs text-text-primary backdrop-blur-md animate-in fade-in zoom-in-95 duration-100 divide-y divide-border-subtle">
                  <div>
                    <div className="px-3 py-1.5 text-[10px] text-text-muted font-semibold flex items-center justify-between">
                      <span className="flex items-center gap-1 text-accent-text font-bold">
                        <ArrowUpDown className="w-3 h-3" />
                        {t('tagRow.dynamicSortHeading')}
                      </span>
                      <button
                        type="button"
                        onClick={() => onSetOpenSortMenuTagId(null)}
                        aria-label={t('common.close')}
                        className="text-text-muted hover:text-text-primary cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                    <p className="px-3 pb-1 text-[9px] text-text-muted">
                      {t('tagRow.dynamicSortDesc')}
                    </p>
                    {(
                      [
                        { rule: 'manual', label: t('tagRow.optManual') },
                        { rule: 'name-asc', label: t('tagRow.optNameAsc') },
                        { rule: 'name-desc', label: t('tagRow.optNameDesc') },
                        { rule: 'count-desc', label: t('tagRow.optCountDesc') },
                        { rule: 'count-asc', label: t('tagRow.optCountAsc') },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.rule}
                        type="button"
                        className={`w-full text-left px-3 py-1.5 hover:bg-accent-subtle hover:text-accent-text flex items-center justify-between cursor-pointer transition-colors ${
                          (node.sort_rule || 'manual') === item.rule
                            ? 'text-accent-text font-semibold bg-accent-subtle'
                            : 'text-text-secondary'
                        }`}
                        onClick={async () => {
                          onSetOpenSortMenuTagId(null);
                          await onUpdateTag(node.id, { sort_rule: item.rule });
                        }}
                      >
                        <span>{item.label}</span>
                        {(node.sort_rule || 'manual') === item.rule && (
                          <Check className="w-3.5 h-3.5 text-accent-text" />
                        )}
                      </button>
                    ))}
                  </div>

                  <div className="pt-1">
                    <div className="px-3 py-1 text-[10px] text-text-muted font-semibold">
                      {t('tagRow.oneTimeSortHeading')}
                    </div>
                    <button
                      type="button"
                      className="w-full text-left px-3 py-1.5 hover:bg-accent-subtle hover:text-accent-text flex items-center gap-2 cursor-pointer transition-colors text-text-secondary"
                      onClick={() => void onApplySort(node.id, 'alphabetical')}
                    >
                      <span>🔤</span> {t('tagRow.oneTimeAlpha')}
                    </button>
                    <button
                      type="button"
                      className="w-full text-left px-3 py-1.5 hover:bg-accent-subtle hover:text-accent-text flex items-center gap-2 cursor-pointer transition-colors text-text-secondary"
                      onClick={() => void onApplySort(node.id, 'count-desc')}
                    >
                      <span>📊</span> {t('tagRow.oneTimeCount')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 同階層内の並び替え (↑ / ↓) */}
          <div className="flex items-center rounded-lg bg-bg-sunken border border-border-default p-0.5">
            <button
              type="button"
              disabled={isFirstSibling}
              onClick={() => void onMoveUpDown(node, 'up')}
              title={t('tagRow.moveUpTitle')}
              aria-label={t('tagRow.moveUpTitle')}
              className="p-1 rounded hover:bg-bg-raised-hover text-text-muted hover:text-text-primary disabled:opacity-20 disabled:pointer-events-none cursor-pointer"
            >
              <ArrowUp className="w-3 h-3" />
            </button>
            <button
              type="button"
              disabled={isLastSibling}
              onClick={() => void onMoveUpDown(node, 'down')}
              title={t('tagRow.moveDownTitle')}
              aria-label={t('tagRow.moveDownTitle')}
              className="p-1 rounded hover:bg-bg-raised-hover text-text-muted hover:text-text-primary disabled:opacity-20 disabled:pointer-events-none cursor-pointer"
            >
              <ArrowDown className="w-3 h-3" />
            </button>
          </div>

          {/* 階層移動 (← アウトデント / → インデント) */}
          <div className="flex items-center rounded-lg bg-bg-sunken border border-border-default p-0.5">
            <button
              type="button"
              disabled={node.parent_id === null}
              onClick={() => void onOutdentTag(node)}
              title={t('tagRow.outdentTitle')}
              aria-label={t('tagRow.outdentTitle')}
              className="p-1 rounded hover:bg-bg-raised-hover text-text-muted hover:text-text-primary disabled:opacity-20 disabled:pointer-events-none cursor-pointer"
            >
              <ArrowLeft className="w-3 h-3" />
            </button>
            <button
              type="button"
              disabled={isFirstSibling}
              onClick={() => void onIndentTag(node)}
              title={t('tagRow.indentTitle')}
              aria-label={t('tagRow.indentTitle')}
              className="p-1 rounded hover:bg-bg-raised-hover text-text-muted hover:text-text-primary disabled:opacity-20 disabled:pointer-events-none cursor-pointer"
            >
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>

          {/* 親タグ直接変更ボタン（軽量ポップオーバー開閉） */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                onSetReparentingTagId(isReparenting ? null : node.id);
                onChangeReparentSearchText('');
              }}
              title={t('tagRow.reparentTitle')}
              aria-label={t('tagRow.reparentTitle')}
              aria-expanded={isReparenting}
              className={`p-1.5 rounded-lg border text-xs transition-colors flex items-center gap-1 cursor-pointer ${
                isReparenting
                  ? 'bg-accent-solid text-white border-accent-solid'
                  : 'bg-bg-sunken hover:bg-bg-surface-hover border-border-default text-text-muted hover:text-text-primary'
              }`}
            >
              <FolderTree className="w-3 h-3" />
              <span className="hidden xl:inline text-[10px]">
                {node.parent_id ? t('tagRow.reparentLabel') : t('tagRow.rootLabel')}
              </span>
            </button>

            {/* 親タグ検索付きポップオーバー（対象ノードのみレンダリング） */}
            {isReparenting && (
              <div
                data-reparent-popover="true"
                className="absolute right-0 top-8 z-40 w-72 p-2.5 rounded-xl bg-bg-raised border border-border-default shadow-2xl space-y-2"
              >
                <div className="flex items-center justify-between text-xs font-bold text-text-primary pb-1 border-b border-border-default">
                  <span>{t('tagRow.selectParentHeading')}</span>
                  <button
                    type="button"
                    onClick={() => onSetReparentingTagId(null)}
                    aria-label={t('common.close')}
                    className="text-text-muted hover:text-text-primary cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="relative">
                  <Search className="w-3 h-3 text-text-muted absolute left-2 top-2" />
                  <input
                    type="text"
                    value={reparentSearchText}
                    onChange={(e) => onChangeReparentSearchText(e.target.value)}
                    placeholder={t('tagRow.searchParentPlaceholder')}
                    aria-label={t('tagRow.searchParentPlaceholder')}
                    autoFocus
                    className="w-full pl-6 pr-2 py-1 rounded-lg bg-bg-sunken border border-border-default text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid"
                  />
                </div>

                <div className="max-h-48 overflow-y-auto overscroll-y-contain space-y-1 pr-1 text-xs">
                  <button
                    type="button"
                    onClick={async () => {
                      onSetReparentingTagId(null);
                      await onUpdateTag(node.id, { parent_id: null });
                    }}
                    className={`w-full text-left px-2 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer ${
                      node.parent_id === null
                        ? 'bg-accent-subtle text-accent-text font-bold'
                        : 'hover:bg-bg-raised-hover text-text-secondary'
                    }`}
                  >
                    <CornerLeftUp className="w-3 h-3 text-accent-text" />
                    <span>{t('tagRow.makeRoot')}</span>
                  </button>

                  {reparentCandidates.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      onClick={async () => {
                        onSetReparentingTagId(null);
                        await onUpdateTag(node.id, { parent_id: cand.id });
                        onExpandTag(cand.id);
                      }}
                      className={`w-full text-left px-2 py-1 rounded-lg transition-colors truncate cursor-pointer ${
                        node.parent_id === cand.id
                          ? 'bg-accent-subtle text-accent-text font-bold'
                          : 'hover:bg-bg-raised-hover text-text-secondary'
                      }`}
                      title={tagPathMap.get(cand.id)}
                    >
                      📁 {tagPathMap.get(cand.id)}
                    </button>
                  ))}
                  {reparentCandidates.length === 0 && (
                    <div className="text-[11px] text-text-muted py-2 text-center">
                      {t('tagRow.noMatchingParent')}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* 子タグ追加ボタン */}
          <button
            type="button"
            onClick={() => {
              onSetCreatingChildForId(creatingChildForId === node.id ? null : node.id);
              onChangeChildTagName('');
            }}
            title={t('tagRow.addChildTitle')}
            aria-label={t('tagRow.addChildTitle')}
            aria-expanded={creatingChildForId === node.id}
            className="p-1.5 rounded-lg bg-bg-sunken hover:bg-accent-subtle border border-border-default text-text-muted hover:text-accent-text cursor-pointer"
          >
            <Plus className="w-3 h-3" />
          </button>

          {/* 名前変更ボタン */}
          <button
            type="button"
            onClick={() => onStartEditName(node)}
            title={t('tagRow.renameTitle')}
            aria-label={t('tagRow.renameTitle')}
            className="p-1.5 rounded-lg bg-bg-sunken hover:bg-bg-raised-hover border border-border-default text-text-muted hover:text-text-primary cursor-pointer"
          >
            <Edit3 className="w-3 h-3" />
          </button>

          {/* ピン留めトグル */}
          <button
            type="button"
            onClick={() => void onUpdateTag(node.id, { is_pinned: !node.is_pinned })}
            title={node.is_pinned ? t('tagRow.unpinTitle') : t('tagRow.pinTitle')}
            aria-label={node.is_pinned ? t('tagRow.unpinTitle') : t('tagRow.pinTitle')}
            aria-pressed={Boolean(node.is_pinned)}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
              node.is_pinned
                ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                : 'bg-bg-sunken border-border-default text-text-muted hover:text-amber-300'
            }`}
          >
            <Pin className="w-3 h-3" />
          </button>

          {/* 階層内位置固定（最上部 / 最下部トグル） */}
          <div className="flex items-center rounded-lg bg-bg-sunken border border-border-default p-0.5">
            <button
              type="button"
              onClick={() => {
                const next = node.pin_position === 'top' ? 'none' : 'top';
                void onUpdateTag(node.id, { pin_position: next });
              }}
              title={
                node.pin_position === 'top'
                  ? t('tagRow.unpinTopTitle')
                  : t('tagRow.pinTopTitle')
              }
              aria-label={
                node.pin_position === 'top'
                  ? t('tagRow.unpinTopTitle')
                  : t('tagRow.pinTopTitle')
              }
              aria-pressed={node.pin_position === 'top'}
              className={`p-1 rounded transition-colors cursor-pointer ${
                node.pin_position === 'top'
                  ? 'bg-amber-500/30 text-amber-300 font-bold'
                  : 'text-text-muted hover:text-amber-400'
              }`}
            >
              <Pin className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                const next = node.pin_position === 'bottom' ? 'none' : 'bottom';
                void onUpdateTag(node.id, { pin_position: next });
              }}
              title={
                node.pin_position === 'bottom'
                  ? t('tagRow.unpinBottomTitle')
                  : t('tagRow.pinBottomTitle')
              }
              aria-label={
                node.pin_position === 'bottom'
                  ? t('tagRow.unpinBottomTitle')
                  : t('tagRow.pinBottomTitle')
              }
              aria-pressed={node.pin_position === 'bottom'}
              className={`p-1 rounded transition-colors cursor-pointer ${
                node.pin_position === 'bottom'
                  ? 'bg-purple-500/30 text-purple-300 font-bold'
                  : 'text-text-muted hover:text-purple-400'
              }`}
            >
              <Anchor className="w-3 h-3" />
            </button>
          </div>

          {/* 分類見出しトグル */}
          <button
            type="button"
            onClick={() => void onUpdateTag(node.id, { is_category: !node.is_category })}
            title={node.is_category ? t('tagRow.unsetCategoryTitle') : t('tagRow.setCategoryTitle')}
            aria-label={node.is_category ? t('tagRow.unsetCategoryTitle') : t('tagRow.setCategoryTitle')}
            aria-pressed={Boolean(node.is_category)}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
              node.is_category
                ? 'bg-purple-500/20 border-purple-500/40 text-purple-300'
                : 'bg-bg-sunken border-border-default text-text-muted hover:text-purple-300'
            }`}
          >
            <ChevronRight className="w-3 h-3" />
          </button>

          {/* 排他カテゴリ（子タグ非共存・AI負例学習）トグル */}
          <button
            type="button"
            onClick={() => void onUpdateTag(node.id, { is_exclusive: !node.is_exclusive })}
            title={
              node.is_exclusive
                ? t('tagRow.unsetExclusiveTitle')
                : t('tagRow.setExclusiveTitle')
            }
            aria-label={
              node.is_exclusive
                ? t('tagRow.unsetExclusiveTitle')
                : t('tagRow.setExclusiveTitle')
            }
            aria-pressed={Boolean(node.is_exclusive)}
            className={`p-1.5 rounded-lg border transition-colors cursor-pointer ${
              node.is_exclusive
                ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                : 'bg-bg-sunken border-border-default text-text-muted hover:text-rose-300'
            }`}
          >
            <Ban className="w-3 h-3" />
          </button>

          {/* 統合モーダル */}
          {onOpenMergeModal && (
            <button
              type="button"
              onClick={() => onOpenMergeModal([node.id])}
              title={t('tagRow.mergeTitle')}
              aria-label={t('tagRow.mergeTitle')}
              className="p-1.5 rounded-lg bg-bg-sunken hover:bg-purple-600/25 border border-border-default text-text-muted hover:text-purple-300 cursor-pointer"
            >
              <Merge className="w-3 h-3" />
            </button>
          )}

          {/* 削除 */}
          <button
            type="button"
            onClick={() => onRequestDeleteTag(node)}
            title={t('tagRow.deleteTitle')}
            aria-label={t('tagRow.deleteTitle')}
            className="p-1.5 rounded-lg bg-bg-sunken hover:bg-rose-500/25 border border-border-default text-text-muted hover:text-rose-300 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* 子タグ作成インラインフォーム */}
      {creatingChildForId === node.id && (
        <form
          onSubmit={(e) => void onCreateChildTag(e, node.id)}
          className="mt-1 mb-2 p-2.5 rounded-xl bg-bg-surface border border-accent-border flex items-center gap-2"
          style={{ marginLeft: `${indentPx + 20}px` }}
        >
          <span className="text-xs text-accent-text font-semibold shrink-0">
            {t('tagRow.addChildPrefix', { name: node.name })}
          </span>
          <input
            type="text"
            value={childTagName}
            onChange={(e) => onChangeChildTagName(e.target.value)}
            placeholder={t('tagRow.newChildPlaceholder')}
            aria-label={t('tagRow.newChildPlaceholder')}
            autoFocus
            className="flex-1 px-3 py-1 rounded-lg bg-bg-sunken border border-border-default text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid"
          />
          <button
            type="submit"
            className="px-3 py-1 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-bold cursor-pointer"
          >
            {t('tagRow.addBtn')}
          </button>
          <button
            type="button"
            onClick={() => onSetCreatingChildForId(null)}
            className="px-2.5 py-1 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-secondary text-xs cursor-pointer"
          >
            {t('tagMgr.cancel')}
          </button>
        </form>
      )}

      {/* 子ノード再帰レンダリング（展開されている場合のみ） */}
      {hasChildren && isExpanded && (
        <div className="mt-1 space-y-1">
          {node.children.map((child) => (
            <TagManagerNodeRow {...props} key={child.id} node={child} />
          ))}
        </div>
      )}
    </div>
  );
});
