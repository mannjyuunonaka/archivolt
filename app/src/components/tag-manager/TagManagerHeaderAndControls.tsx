import React, { useState, useMemo } from 'react';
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
} from '../../constants/tagColors.ts';
import type { ConfirmDeleteInfo } from './TagManagerDeleteModal.tsx';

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
  onBulkMoveParent: (targetParent: string) => Promise<boolean>;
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
  onBulkMoveParent,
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
  const [newTagName, setNewTagName] = useState('');
  const [newTagParentId, setNewTagParentId] = useState<number | null>(null);
  const [newTagColor, setNewTagColor] = useState('#3b82f6');
  const [newTagPinned, setNewTagPinned] = useState(false);
  const [bulkParentTarget, setBulkParentTarget] = useState<string>('');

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
      <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-[#242429]">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-blue-600/20 text-blue-400 border border-blue-500/30">
            <FolderTree className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              タグ管理リスト ＆ 階層エディタ
            </h2>
            <p className="text-xs text-zinc-400">
              タグ行をドラッグして他のタグへドロップ（同階層並び替えや子タグ化）、または矢印ボタンで直感的に整理できます
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {onUndo && (
            <button
              type="button"
              onClick={() => void onUndo()}
              className="px-3 py-1.5 rounded-xl bg-[#202024] hover:bg-[#28282e] border border-[#2e2e34] text-xs font-semibold text-zinc-300 hover:text-white flex items-center gap-1.5 transition-colors"
              title="直前のタグ操作を元に戻す (Ctrl + Z)"
            >
              <RotateCcw className="w-3.5 h-3.5 text-blue-400" />
              <span>元に戻す</span>
              <kbd className="hidden sm:inline px-1 py-0.2 rounded bg-black/40 text-[10px] text-zinc-400 border border-zinc-700">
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
            className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow flex items-center gap-1.5"
          >
            <span>メディア一覧へ戻る</span>
          </button>
        </div>
      </div>

      {/* サマリーカード ＆ 新規タグ作成 */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* サマリー */}
        <div className="lg:col-span-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
          <div className="p-3 rounded-xl bg-[#18181b] border border-[#2e2e34]">
            <div className="text-[11px] text-zinc-400">総タグ数</div>
            <div className="text-xl font-bold text-white font-mono mt-0.5">{tags.length}</div>
          </div>
          <div className="p-3 rounded-xl bg-[#18181b] border border-[#2e2e34]">
            <div className="text-[11px] text-zinc-400">ルート(親)タグ</div>
            <div className="text-xl font-bold text-blue-400 font-mono mt-0.5">
              {tags.filter((t) => t.parent_id === null).length}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[#18181b] border border-[#2e2e34]">
            <div className="text-[11px] text-zinc-400">ピン留めタグ</div>
            <div className="text-xl font-bold text-amber-400 font-mono mt-0.5">
              {tags.filter((t) => t.is_pinned === 1).length}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-[#18181b] border border-[#2e2e34] flex flex-col justify-between">
            <div className="text-[11px] text-zinc-400">未使用タグ (0件)</div>
            <div className="flex items-center justify-between mt-0.5">
              <span className="text-xl font-bold text-zinc-300 font-mono">{unusedTags.length}</span>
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
                  一括整理
                </button>
              )}
            </div>
          </div>
        </div>

        {/* クイック作成カード（検索付き親選択で1300個のタグでも超高速） */}
        <form
          onSubmit={handleSubmitCreate}
          className="lg:col-span-7 p-3.5 rounded-xl bg-[#18181b] border border-[#2e2e34] flex flex-col justify-between gap-2.5"
        >
          <div className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-blue-400" />
            新規タグを作成（ルートまたは指定親タグの配下に追加）
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
            <input
              type="text"
              value={newTagName}
              onChange={(e) => setNewTagName(e.target.value)}
              placeholder="新しいタグ名を入力…"
              className="sm:col-span-5 px-3 py-1.5 rounded-lg bg-[#121214] border border-[#2e2e34] text-xs text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
            />
            <div className="sm:col-span-4 relative">
              <select
                value={newTagParentId ?? ''}
                onChange={(e) =>
                  setNewTagParentId(e.target.value === '' ? null : Number(e.target.value))
                }
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#121214] border border-[#2e2e34] text-xs text-zinc-200"
              >
                <option value="">親タグなし (ルート最上位)</option>
                {candidateParentsForNewTag.map((t) => (
                  <option key={t.id} value={t.id}>
                    親: {tagPathMap.get(t.id)}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="sm:col-span-3 py-1.5 px-3 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold shadow"
            >
              ＋ タグ追加
            </button>
          </div>
          <div className="flex items-center justify-between flex-wrap gap-2 pt-0.5">
            <div className="flex items-center gap-2 pt-1">
              <span className="text-[11px] text-zinc-400 shrink-0">色:</span>
              <div className="flex flex-wrap items-center gap-1.5 max-w-md">
                {PRESET_TAG_COLORS.map((c) => {
                  const isSelected = newTagColor.toLowerCase() === c.hex.toLowerCase();
                  return (
                    <button
                      key={c.hex}
                      type="button"
                      onClick={() => setNewTagColor(c.hex)}
                      title={`${c.name} (${c.hex})`}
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
                  title="自由なカラーを選択 (RGB/HEX)"
                  className={`relative w-4 h-4 rounded-full border border-dashed border-zinc-500 flex items-center justify-center cursor-pointer bg-[#242429] hover:border-zinc-300 transition-transform hover:scale-110 shrink-0 ${
                    !PRESET_TAG_COLORS.some(
                      (c) => c.hex.toLowerCase() === newTagColor.toLowerCase()
                    )
                      ? 'ring-2 ring-purple-400 border-purple-400'
                      : ''
                  }`}
                >
                  <Palette className="w-2.5 h-2.5 text-zinc-400" />
                  <input
                    type="color"
                    value={newTagColor}
                    onChange={(e) => setNewTagColor(e.target.value)}
                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                  />
                </label>
              </div>
            </div>
            <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={newTagPinned}
                onChange={(e) => setNewTagPinned(e.target.checked)}
                className="rounded border-zinc-600 accent-blue-500"
              />
              ピン留めタグに登録
            </label>
          </div>
        </form>
      </div>

      {/* 一括操作ツールバー */}
      {selectedTagIds.size > 0 && (
        <div className="p-3 rounded-xl bg-gradient-to-r from-blue-950/60 to-purple-950/60 border border-blue-500/40 flex flex-wrap items-center justify-between gap-3 shadow-lg">
          <div className="flex items-center gap-2 text-xs font-bold text-blue-200">
            <Sparkles className="w-4 h-4 text-blue-400" />
            <span>{selectedTagIds.size} 件のタグを選択中</span>
            <button
              type="button"
              onClick={onClearSelection}
              className="text-[11px] text-zinc-400 hover:text-white underline ml-1"
            >
              選択解除
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* 一括階層移動 */}
            <div className="flex items-center gap-1.5 bg-[#141417] px-2.5 py-1 rounded-lg border border-[#2e2e34]">
              <span className="text-[11px] text-zinc-300">一括移動:</span>
              <select
                value={bulkParentTarget}
                onChange={(e) => setBulkParentTarget(e.target.value)}
                className="px-2 py-1 rounded bg-[#202024] border border-[#2e2e34] text-xs text-white max-w-[180px]"
              >
                <option value="">移動先の親を選択…</option>
                <option value="root">⬆️ ルート（最上位）へ移動</option>
                {sortedTags
                  .filter((t) => !selectedTagIds.has(t.id))
                  .slice(0, 100)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      📂 {tagPathMap.get(t.id)} の下へ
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
                className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-bold"
              >
                実行
              </button>
            </div>

            {/* 一括統合 */}
            {onOpenMergeModal && (
              <button
                type="button"
                onClick={() => onOpenMergeModal(Array.from(selectedTagIds))}
                className="px-3 py-1 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold flex items-center gap-1"
              >
                <Merge className="w-3.5 h-3.5" />
                <span>選択タグを統合</span>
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
              <span>一括削除</span>
            </button>
          </div>
        </div>
      )}

      {/* 検索・フィルターバー ＆ 全開閉ボタン */}
      <div className="p-3 rounded-xl bg-[#18181b] border border-[#2e2e34] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 min-w-[240px]">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchText}
              onChange={(e) => onSearchTextChange(e.target.value)}
              placeholder="タグ名や階層パスでインクリメンタル検索…"
              className="w-full pl-8 pr-8 py-1.5 rounded-lg bg-[#121214] border border-[#2e2e34] text-xs text-white placeholder-zinc-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
            />
            {searchText && (
              <button
                type="button"
                onClick={() => onSearchTextChange('')}
                className="absolute right-2.5 top-2 text-zinc-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 bg-[#121214] p-0.5 rounded-lg border border-[#2e2e34] text-xs">
            {(
              [
                ['all', 'すべて'],
                ['root', 'ルートのみ'],
                ['pinned', 'ピン留め'],
                ['category', '分類フォルダ'],
                ['unused', `未使用 (${unusedTags.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => onFilterModeChange(key)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  filterMode === key
                    ? 'bg-blue-600 text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 flex-wrap text-xs">
          <label
            className="flex items-center gap-1.5 text-zinc-300 cursor-pointer"
            title="ONの場合、親タグを削除しても子タグは消さずに上の階層へ自動で引き上げます"
          >
            <input
              type="checkbox"
              checked={keepChildrenOnDelete}
              onChange={(e) => onKeepChildrenOnDeleteChange(e.target.checked)}
              className="rounded border-zinc-600 accent-blue-500"
            />
            <span>親削除時に子を残す</span>
          </label>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onExpandAll}
              className="px-2.5 py-1 rounded-lg bg-[#202024] hover:bg-[#28282e] text-zinc-300 border border-[#2e2e34] cursor-pointer"
            >
              すべて展開
            </button>
            <button
              type="button"
              onClick={onCollapseAll}
              className="px-2.5 py-1 rounded-lg bg-[#202024] hover:bg-[#28282e] text-zinc-300 border border-[#2e2e34] cursor-pointer"
            >
              すべて折りたたむ
            </button>

            <button
              type="button"
              onClick={onOpenDuplicateMerge}
              title="散在している同名タグを自動検出し、一括でマスタータグへ合流マージします"
              className="px-3 py-1 rounded-lg bg-gradient-to-r from-purple-600/30 to-blue-600/30 hover:from-purple-600/50 hover:to-blue-600/50 text-purple-200 hover:text-white border border-purple-500/40 flex items-center gap-1.5 font-semibold text-xs shadow-xs cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ml-1"
            >
              <Merge className="w-3.5 h-3.5 text-purple-400" />
              <span>同名タグ一括整理 / マージ</span>
            </button>

            <button
              type="button"
              onClick={onOpenGhostResolver}
              title="実体ファイルが存在しないゴーストレコードを検出し、実体ファイルへタグを引き継いで統合・削除します"
              className="px-3 py-1 rounded-lg bg-gradient-to-r from-amber-600/30 to-rose-600/30 hover:from-amber-600/50 hover:to-rose-600/50 text-amber-200 hover:text-white border border-amber-500/40 flex items-center gap-1.5 font-semibold text-xs shadow-xs cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ml-1"
            >
              <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
              <span>ゴースト修復 / タグ統合</span>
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
            ? 'border-blue-400 bg-blue-600/30 text-white shadow-lg'
            : draggingTagId !== null
            ? 'border-blue-500/50 bg-blue-950/20 text-blue-200'
            : 'border-[#2e2e34] bg-[#16161a] text-zinc-500'
        }`}
      >
        <CornerLeftUp className="w-4 h-4 text-blue-400 shrink-0" />
        <span>
          子タグをここにドラッグ＆ドロップすると「ルート階層（親なし・最上位）」へ引き上げます
        </span>
      </div>
    </>
  );
});
