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
import { TagColorPicker } from '../TagColorPicker.tsx';
import type { DropPosition } from '../../hooks/useTagManagerDragScroll.ts';
import type { TagManagerUpdatePayload } from './TagPreviewDrawer.tsx';
import type { SortPreset } from '../TagManagerView.tsx';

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
  onToggleSelectTag: (id: number) => void;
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
            ? 'opacity-40 border-dashed border-blue-400 bg-blue-950/20'
            : activeDropPos === 'inside'
            ? 'bg-blue-600/30 border-blue-400 ring-2 ring-blue-400'
            : isSelected
            ? 'bg-blue-500/15 border-blue-500/40'
            : 'bg-[#1b1b1f] hover:bg-[#222228] border-[#2e2e34]'
        }`}
        style={{ marginLeft: `${indentPx}px` }}
      >
        {/* Top / Bottom / Inside Drop Indicators */}
        {activeDropPos === 'before' && (
          <div className="pointer-events-none absolute -top-1.5 inset-x-2 h-1 rounded-full bg-blue-400 shadow-[0_0_8px_#60a5fa] flex items-center z-20">
            <span className="ml-4 -mt-4 px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-bold shadow">
              ↑「#{node.name}」のすぐ上へ移動
            </span>
          </div>
        )}
        {activeDropPos === 'after' && (
          <div className="pointer-events-none absolute -bottom-1.5 inset-x-2 h-1 rounded-full bg-blue-400 shadow-[0_0_8px_#60a5fa] flex items-center z-20">
            <span className="ml-4 mt-4 px-2 py-0.5 rounded bg-blue-600 text-white text-[10px] font-bold shadow">
              ↓「#{node.name}」のすぐ下へ移動
            </span>
          </div>
        )}
        {activeDropPos === 'inside' && (
          <div className="pointer-events-none absolute right-4 -top-2.5 px-2 py-0.5 rounded bg-purple-600 text-white text-[10px] font-bold shadow z-20">
            📂「#{node.name}」の子タグへ入れる
          </div>
        )}

        {/* Left: Drag Grip, Checkbox, Expand Toggle, Color, Name */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {/* 階層深さバッジ (L1〜L5) */}
          <span
            className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border shrink-0 ${
              node.depth === 0
                ? 'bg-zinc-800 text-zinc-300 border-zinc-700'
                : node.depth === 1
                ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                : node.depth === 2
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : node.depth === 3
                ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                : 'bg-purple-500/15 text-purple-300 border-purple-500/30'
            }`}
            title={`第${node.depth + 1}階層タグ`}
          >
            L{node.depth + 1}
          </span>

          {/* ドラッグハンドル */}
          <div
            className="cursor-grab active:cursor-grabbing text-zinc-500 hover:text-white p-0.5"
            title="ここを掴んでドラッグして階層・並び順を変更"
          >
            <GripVertical className="w-3.5 h-3.5" />
          </div>

          {/* 選択チェックボックス */}
          <button
            type="button"
            onClick={() => onToggleSelectTag(node.id)}
            className="text-zinc-500 hover:text-blue-400 p-0.5"
            title="一括操作用に選択"
          >
            {isSelected ? (
              <CheckSquare className="w-4 h-4 text-blue-400" />
            ) : (
              <Square className="w-4 h-4" />
            )}
          </button>

          {/* 展開トグル */}
          {hasChildren ? (
            <button
              type="button"
              onClick={() => onToggleExpand(node.id)}
              className="p-1 rounded-md hover:bg-white/10 text-zinc-300 flex items-center gap-1"
              title={isExpanded ? '子タグを折りたたむ' : '子タグを展開'}
            >
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" style={{ color: node.color || '#3b82f6' }} />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" style={{ color: node.color || '#3b82f6' }} />
              )}
              <Folder className="w-3.5 h-3.5 text-blue-400/80" />
            </button>
          ) : (
            <span className="w-6 shrink-0 flex items-center justify-center">
              <TagIcon className="w-3 h-3 text-zinc-600" />
            </span>
          )}

          {/* アイコン（サムネイル画像 または カラードット） */}
          <div className="relative">
            {node.thumbnail_url ? (
              <button
                type="button"
                onClick={() => onSetColorPickerId(colorPickerId === node.id ? null : node.id)}
                title="カラー / アイコンを変更"
                className="w-5 h-5 rounded-full ring-2 ring-white/20 hover:ring-white transition-transform hover:scale-110 shrink-0 shadow-xs cursor-pointer flex items-center justify-center p-[1px]"
                style={{ backgroundColor: node.color }}
              >
                <img
                  src={node.thumbnail_url}
                  alt={node.name}
                  className="w-full h-full rounded-full object-cover bg-zinc-900"
                  loading="lazy"
                />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSetColorPickerId(colorPickerId === node.id ? null : node.id)}
                title="カラーを変更"
                className={`w-3.5 h-3.5 rounded-full ring-2 ring-white/20 hover:ring-white transition-transform hover:scale-110 shrink-0 ${getColorVisibilityClass(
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
                    title="タグカラーを選択"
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
                autoFocus
                className="px-2 py-0.5 rounded-lg bg-[#121214] border border-blue-500 text-xs text-white w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
              />
              <button
                type="submit"
                className="p-1 rounded bg-blue-600 text-white hover:bg-blue-500"
              >
                <Check className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={onCancelEditName}
                className="p-1 rounded bg-zinc-800 text-zinc-300"
              >
                <X className="w-3 h-3" />
              </button>
            </form>
          ) : (
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <span
                onDoubleClick={() => onStartEditName(node)}
                className="text-xs sm:text-sm font-bold text-zinc-100 truncate cursor-pointer hover:text-blue-300"
                title="ダブルクリックでタグ名を編集"
              >
                #{node.name}
              </span>

              {hasChildren && (
                <span className="text-[10px] font-semibold px-1.5 py-0.2 rounded-full bg-zinc-800 text-zinc-400 border border-zinc-700/60">
                  子 {node.children.length}
                </span>
              )}

              {node.is_pinned === 1 && (
                <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[9px] font-semibold flex items-center gap-0.5">
                  <Pin className="w-2.5 h-2.5" />
                  ピン
                </span>
              )}

              {node.pin_position === 'top' && (
                <span className="px-1.5 py-0.2 rounded bg-amber-500/25 text-amber-300 border border-amber-500/40 text-[9px] font-bold flex items-center gap-0.5">
                  <Pin className="w-2.5 h-2.5" />
                  最上部固定
                </span>
              )}

              {node.pin_position === 'bottom' && (
                <span className="px-1.5 py-0.2 rounded bg-purple-500/25 text-purple-300 border border-purple-500/40 text-[9px] font-bold flex items-center gap-0.5">
                  <Anchor className="w-2.5 h-2.5" />
                  最下部固定
                </span>
              )}

              {hasChildren && node.sort_rule && node.sort_rule !== 'manual' && (
                <span
                  title={`配下の自動整列: ${
                    node.sort_rule === 'name-asc'
                      ? '五十音順 (あ→ん)'
                      : node.sort_rule === 'name-desc'
                      ? '五十音順 (ん→あ)'
                      : node.sort_rule === 'count-desc'
                      ? '登録件数順 (多い順)'
                      : '登録件数順 (少ない順)'
                  }`}
                  className="px-1.5 py-0.2 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[9px] font-semibold flex items-center gap-0.5 font-mono"
                >
                  <ArrowUpDown className="w-2.5 h-2.5" />
                  {node.sort_rule === 'name-asc' || node.sort_rule === 'name-desc'
                    ? '五十音自動'
                    : '件数自動'}
                </span>
              )}

              {Boolean(node.is_category) && (
                <span className="px-1.5 py-0.2 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[9px] font-semibold flex items-center gap-0.5">
                  <ChevronRight className="w-2.5 h-2.5" />
                  見出し
                </span>
              )}

              {Boolean(node.is_exclusive) && (
                <span
                  title="排他カテゴリ（子タグ同士をAI検索・提案でNOT負例学習・除外）"
                  className="px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-300 border border-rose-500/35 text-[9px] font-semibold flex items-center gap-0.5"
                >
                  <Ban className="w-2.5 h-2.5" />
                  排他
                </span>
              )}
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
            title={`「#${node.name}」の画像を右サイドパネルでクイックプレビュー`}
            className={`px-2 py-0.5 rounded-lg border text-[11px] font-mono font-semibold flex items-center gap-1 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
              previewTagId === node.id
                ? 'bg-blue-600 text-white border-blue-500 shadow-sm'
                : 'bg-[#141417] hover:bg-blue-600/25 border-[#2e2e34] hover:border-blue-500/40 text-zinc-300 hover:text-blue-200'
            }`}
          >
            <Eye className="w-3 h-3" />
            <span>{node.recursive_count ?? node.count ?? 0}件</span>
          </button>

          {/* ギャラリー画面へ移動して全件表示 */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTagInGallery(node.id);
            }}
            title="ギャラリー画面へ移動して全件表示"
            className="p-1 rounded hover:bg-white/10 text-zinc-500 hover:text-zinc-200 cursor-pointer mr-1"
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
                title={`「#${node.name}」配下の子タグ(${directChildren.length}件)を自動整列`}
                onClick={() => onSetOpenSortMenuTagId(isSortingChildren ? null : node.id)}
                className={`p-1.5 rounded-lg border text-xs transition-colors flex items-center gap-1 cursor-pointer mr-0.5 ${
                  isSortingChildren
                    ? 'bg-blue-600 text-white border-blue-500 shadow-sm'
                    : 'bg-[#141417] hover:bg-blue-600/20 border-[#2e2e34] text-zinc-400 hover:text-blue-300'
                }`}
              >
                <ArrowDownUp className="w-3 h-3" />
                <span className="hidden xl:inline text-[10px]">整列</span>
              </button>

              {isSortingChildren && (
                <div className="absolute right-0 top-8 w-60 bg-[#1a1a1e] border border-zinc-700/80 rounded-xl shadow-2xl py-1 z-50 text-xs text-zinc-200 backdrop-blur-md animate-in fade-in zoom-in-95 duration-100 divide-y divide-zinc-800">
                  <div>
                    <div className="px-3 py-1.5 text-[10px] text-zinc-400 font-semibold flex items-center justify-between">
                      <span className="flex items-center gap-1 text-blue-400 font-bold">
                        <ArrowUpDown className="w-3 h-3" />
                        配下の自動整列ルール（動的）
                      </span>
                      <button
                        type="button"
                        onClick={() => onSetOpenSortMenuTagId(null)}
                        className="text-zinc-500 hover:text-white"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                    <p className="px-3 pb-1 text-[9px] text-zinc-500">
                      件数変動や新規タグ追加時も常に自動で再ソートされます
                    </p>
                    {(
                      [
                        { rule: 'manual', label: '🖐️ 手動（ドラッグ配置順）' },
                        { rule: 'name-asc', label: '🔤 五十音順（あ→ん / A→Z）' },
                        { rule: 'name-desc', label: '🔤 五十音順（ん→あ / Z→A）' },
                        { rule: 'count-desc', label: '📊 登録件数順（多い順）' },
                        { rule: 'count-asc', label: '📉 登録件数順（少ない順）' },
                      ] as const
                    ).map((item) => (
                      <button
                        key={item.rule}
                        type="button"
                        className={`w-full text-left px-3 py-1.5 hover:bg-blue-600/20 hover:text-blue-300 flex items-center justify-between cursor-pointer transition-colors ${
                          (node.sort_rule || 'manual') === item.rule
                            ? 'text-blue-400 font-semibold bg-blue-600/10'
                            : 'text-zinc-300'
                        }`}
                        onClick={async () => {
                          onSetOpenSortMenuTagId(null);
                          await onUpdateTag(node.id, { sort_rule: item.rule });
                        }}
                      >
                        <span>{item.label}</span>
                        {(node.sort_rule || 'manual') === item.rule && (
                          <Check className="w-3.5 h-3.5 text-blue-400" />
                        )}
                      </button>
                    ))}
                  </div>

                  <div className="pt-1">
                    <div className="px-3 py-1 text-[10px] text-zinc-400 font-semibold">
                      手動ワンタイム整列（固定採番）
                    </div>
                    <button
                      type="button"
                      className="w-full text-left px-3 py-1.5 hover:bg-blue-600/20 hover:text-blue-300 flex items-center gap-2 cursor-pointer transition-colors text-zinc-400"
                      onClick={() => void onApplySort(node.id, 'alphabetical')}
                    >
                      <span>🔤</span> 五十音順で1回並び替え
                    </button>
                    <button
                      type="button"
                      className="w-full text-left px-3 py-1.5 hover:bg-blue-600/20 hover:text-blue-300 flex items-center gap-2 cursor-pointer transition-colors text-zinc-400"
                      onClick={() => void onApplySort(node.id, 'count-desc')}
                    >
                      <span>📊</span> 件数順（多い順）で1回並び替え
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 同階層内の並び替え (↑ / ↓) */}
          <div className="flex items-center rounded-lg bg-[#141417] border border-[#2e2e34] p-0.5">
            <button
              type="button"
              disabled={isFirstSibling}
              onClick={() => void onMoveUpDown(node, 'up')}
              title="同じ階層内で位置を1つ上へ移動"
              className="p-1 rounded hover:bg-[#28282e] text-zinc-400 hover:text-zinc-200 disabled:opacity-20 disabled:pointer-events-none"
            >
              <ArrowUp className="w-3 h-3" />
            </button>
            <button
              type="button"
              disabled={isLastSibling}
              onClick={() => void onMoveUpDown(node, 'down')}
              title="同じ階層内で位置を1つ下へ移動"
              className="p-1 rounded hover:bg-[#28282e] text-zinc-400 hover:text-zinc-200 disabled:opacity-20 disabled:pointer-events-none"
            >
              <ArrowDown className="w-3 h-3" />
            </button>
          </div>

          {/* 階層移動 (← アウトデント / → インデント) */}
          <div className="flex items-center rounded-lg bg-[#141417] border border-[#2e2e34] p-0.5">
            <button
              type="button"
              disabled={node.parent_id === null}
              onClick={() => void onOutdentTag(node)}
              title="階層を1つ上げる（親タグと同じ階層へ出す）"
              className="p-1 rounded hover:bg-[#28282e] text-zinc-400 hover:text-zinc-200 disabled:opacity-20 disabled:pointer-events-none"
            >
              <ArrowLeft className="w-3 h-3" />
            </button>
            <button
              type="button"
              disabled={isFirstSibling}
              onClick={() => void onIndentTag(node)}
              title="階層を1つ下げる（すぐ上のタグの子タグにする）"
              className="p-1 rounded hover:bg-[#28282e] text-zinc-400 hover:text-zinc-200 disabled:opacity-20 disabled:pointer-events-none"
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
              title="親タグ（所属階層）を検索して変更"
              className={`p-1.5 rounded-lg border text-xs transition-colors flex items-center gap-1 ${
                isReparenting
                  ? 'bg-blue-600 text-white border-blue-500'
                  : 'bg-[#141417] hover:bg-[#222228] border-[#2e2e34] text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <FolderTree className="w-3 h-3" />
              <span className="hidden xl:inline text-[10px]">
                {node.parent_id ? '親変更' : 'ルート'}
              </span>
            </button>

            {/* 親タグ検索付きポップオーバー（対象ノードのみレンダリング） */}
            {isReparenting && (
              <div
                data-reparent-popover="true"
                className="absolute right-0 top-8 z-40 w-72 p-2.5 rounded-xl bg-[#202024] border border-[#2e2e34] shadow-2xl space-y-2"
              >
                <div className="flex items-center justify-between text-xs font-bold text-zinc-200 pb-1 border-b border-[#2e2e34]">
                  <span>親タグを選択</span>
                  <button
                    type="button"
                    onClick={() => onSetReparentingTagId(null)}
                    className="text-zinc-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="relative">
                  <Search className="w-3 h-3 text-zinc-400 absolute left-2 top-2" />
                  <input
                    type="text"
                    value={reparentSearchText}
                    onChange={(e) => onChangeReparentSearchText(e.target.value)}
                    placeholder="親タグを検索…"
                    autoFocus
                    className="w-full pl-6 pr-2 py-1 rounded-lg bg-[#141417] border border-[#2e2e34] text-xs text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
                  />
                </div>

                <div className="max-h-48 overflow-y-auto overscroll-y-contain space-y-1 pr-1 text-xs">
                  <button
                    type="button"
                    onClick={async () => {
                      onSetReparentingTagId(null);
                      await onUpdateTag(node.id, { parent_id: null });
                    }}
                    className={`w-full text-left px-2 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 ${
                      node.parent_id === null
                        ? 'bg-blue-600/30 text-blue-300 font-bold'
                        : 'hover:bg-white/10 text-zinc-300'
                    }`}
                  >
                    <CornerLeftUp className="w-3 h-3 text-blue-400" />
                    <span>ルート最上位（親なし）にする</span>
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
                      className={`w-full text-left px-2 py-1 rounded-lg transition-colors truncate ${
                        node.parent_id === cand.id
                          ? 'bg-blue-600/30 text-blue-300 font-bold'
                          : 'hover:bg-white/10 text-zinc-300'
                      }`}
                      title={tagPathMap.get(cand.id)}
                    >
                      📁 {tagPathMap.get(cand.id)}
                    </button>
                  ))}
                  {reparentCandidates.length === 0 && (
                    <div className="text-[11px] text-zinc-500 py-2 text-center">
                      該当する親タグがありません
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
            title="このタグの下に子タグを追加"
            className="p-1.5 rounded-lg bg-[#141417] hover:bg-blue-600/20 border border-[#2e2e34] text-zinc-400 hover:text-blue-300"
          >
            <Plus className="w-3 h-3" />
          </button>

          {/* 名前変更ボタン */}
          <button
            type="button"
            onClick={() => onStartEditName(node)}
            title="タグ名を変更"
            className="p-1.5 rounded-lg bg-[#141417] hover:bg-[#28282e] border border-[#2e2e34] text-zinc-400 hover:text-zinc-200"
          >
            <Edit3 className="w-3 h-3" />
          </button>

          {/* ピン留めトグル */}
          <button
            type="button"
            onClick={() => void onUpdateTag(node.id, { is_pinned: !node.is_pinned })}
            title={node.is_pinned ? 'ピン留め解除' : 'サイドバー上部にピン留め'}
            className={`p-1.5 rounded-lg border transition-colors ${
              node.is_pinned
                ? 'bg-amber-500/20 border-amber-500/40 text-amber-300'
                : 'bg-[#141417] border-[#2e2e34] text-zinc-500 hover:text-amber-300'
            }`}
          >
            <Pin className="w-3 h-3" />
          </button>

          {/* 階層内位置固定（最上部 / 最下部トグル） */}
          <div className="flex items-center rounded-lg bg-[#141417] border border-[#2e2e34] p-0.5">
            <button
              type="button"
              onClick={() => {
                const next = node.pin_position === 'top' ? 'none' : 'top';
                void onUpdateTag(node.id, { pin_position: next });
              }}
              title={
                node.pin_position === 'top'
                  ? '最上部固定を解除'
                  : 'このタグを階層の最上部に固定（自動ソートより優先）'
              }
              className={`p-1 rounded transition-colors ${
                node.pin_position === 'top'
                  ? 'bg-amber-500/30 text-amber-300 font-bold'
                  : 'text-zinc-500 hover:text-amber-400'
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
                  ? '最下部固定を解除'
                  : 'このタグを階層の最下部に固定（自動ソートより優先）'
              }
              className={`p-1 rounded transition-colors ${
                node.pin_position === 'bottom'
                  ? 'bg-purple-500/30 text-purple-300 font-bold'
                  : 'text-zinc-500 hover:text-purple-400'
              }`}
            >
              <Anchor className="w-3 h-3" />
            </button>
          </div>

          {/* 分類見出しトグル */}
          <button
            type="button"
            onClick={() => void onUpdateTag(node.id, { is_category: !node.is_category })}
            title={node.is_category ? '見出し解除（通常タグに戻す）' : '目次・分類見出しに設定'}
            className={`p-1.5 rounded-lg border transition-colors ${
              node.is_category
                ? 'bg-purple-500/20 border-purple-500/40 text-purple-300'
                : 'bg-[#141417] border-[#2e2e34] text-zinc-500 hover:text-purple-300'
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
                ? '排他カテゴリを解除（子タグ共存可）'
                : '排他カテゴリに設定（子タグ同士は共存しない・AI検索でNOT学習）'
            }
            className={`p-1.5 rounded-lg border transition-colors ${
              node.is_exclusive
                ? 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                : 'bg-[#141417] border-[#2e2e34] text-zinc-500 hover:text-rose-300'
            }`}
          >
            <Ban className="w-3 h-3" />
          </button>

          {/* 統合モーダル */}
          {onOpenMergeModal && (
            <button
              type="button"
              onClick={() => onOpenMergeModal([node.id])}
              title="他のタグと統合…"
              className="p-1.5 rounded-lg bg-[#141417] hover:bg-purple-600/25 border border-[#2e2e34] text-zinc-500 hover:text-purple-300"
            >
              <Merge className="w-3 h-3" />
            </button>
          )}

          {/* 削除 */}
          <button
            type="button"
            onClick={() => onRequestDeleteTag(node)}
            title="このタグを削除…"
            className="p-1.5 rounded-lg bg-[#141417] hover:bg-rose-500/25 border border-[#2e2e34] text-zinc-500 hover:text-rose-300"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* 子タグ作成インラインフォーム */}
      {creatingChildForId === node.id && (
        <form
          onSubmit={(e) => void onCreateChildTag(e, node.id)}
          className="mt-1 mb-2 p-2.5 rounded-xl bg-[#18181c] border border-blue-500/40 flex items-center gap-2"
          style={{ marginLeft: `${indentPx + 20}px` }}
        >
          <span className="text-xs text-blue-300 font-semibold shrink-0">
            「#{node.name}」の子タグ追加:
          </span>
          <input
            type="text"
            value={childTagName}
            onChange={(e) => onChangeChildTagName(e.target.value)}
            placeholder="新しい子タグ名…"
            autoFocus
            className="flex-1 px-3 py-1 rounded-lg bg-[#121214] border border-[#2e2e34] text-xs text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
          />
          <button
            type="submit"
            className="px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold"
          >
            追加
          </button>
          <button
            type="button"
            onClick={() => onSetCreatingChildForId(null)}
            className="px-2.5 py-1 rounded-lg bg-zinc-800 text-zinc-300 text-xs"
          >
            キャンセル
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
