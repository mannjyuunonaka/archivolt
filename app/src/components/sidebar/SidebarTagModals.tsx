import React, { useState, useEffect } from 'react';
import {
  X,
  Check,
  Crop,
  ChevronRight,
  ArrowUpDown,
  Pin,
  Anchor,
  AlertTriangle,
  Trash2,
} from 'lucide-react';
import type {
  TagItem,
  TagSortRule,
  TagPinPosition,
  MediaFileItem,
} from '../../types.ts';
import { TagColorPicker } from '../TagColorPicker.tsx';

export type UpdateTagPayload = {
  name?: string;
  parent_id?: number | null;
  color?: string;
  is_pinned?: boolean;
  is_category?: boolean;
  is_exclusive?: boolean;
  sort_order?: number;
  sort_rule?: TagSortRule;
  pin_position?: TagPinPosition;
  hide_unclassified_badge?: boolean;
  thumbnail_file_id?: number | null;
};

interface SidebarTagModalsProps {
  editingTag: TagItem | null;
  confirmDeleteTag: TagItem | null;
  tags: TagItem[];
  onCloseEdit: () => void;
  onClearEditingTagOnly: () => void;
  onRequestDeleteFromEdit: (tag: TagItem) => void;
  onCloseDelete: () => void;
  onUpdateTag: (id: number, payload: UpdateTagPayload) => Promise<void>;
  onOpenTagCropModal?: (tag: TagItem, imageUrl: string, fileId?: number) => void;
  onDeleteTag: (id: number, keepChildren?: boolean) => Promise<void>;
  onDeleteTagOptimistic?: (tag: TagItem, keepChildren?: boolean) => Promise<void>;
}

export const SidebarTagModals: React.FC<SidebarTagModalsProps> = React.memo(({
  editingTag,
  confirmDeleteTag,
  tags,
  onCloseEdit,
  onClearEditingTagOnly,
  onRequestDeleteFromEdit,
  onCloseDelete,
  onUpdateTag,
  onOpenTagCropModal,
  onDeleteTag,
  onDeleteTagOptimistic,
}) => {
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState('#3b82f6');
  const [editParentId, setEditParentId] = useState<number | null>(null);
  const [editIsCategory, setEditIsCategory] = useState(false);
  const [editIsExclusive, setEditIsExclusive] = useState(false);
  const [editSortRule, setEditSortRule] = useState<TagSortRule>('manual');
  const [editPinPosition, setEditPinPosition] = useState<TagPinPosition>('none');
  const [editThumbnailFileId, setEditThumbnailFileId] = useState<number | null>(null);
  const [tagCandidates, setTagCandidates] = useState<
    Array<{ id: number; thumbnail_url: string; filename: string }>
  >([]);
  const [isLoadingCandidates, setIsLoadingCandidates] = useState<boolean>(false);

  useEffect(() => {
    if (!editingTag) return;

    setEditName(editingTag.name);
    setEditColor(editingTag.color);
    setEditParentId(editingTag.parent_id);
    setEditIsCategory(Boolean(editingTag.is_category));
    setEditIsExclusive(Boolean(editingTag.is_exclusive));
    setEditSortRule(editingTag.sort_rule || 'manual');
    setEditPinPosition(editingTag.pin_position || 'none');
    setEditThumbnailFileId(editingTag.thumbnail_file_id ?? null);
    setTagCandidates([]);

    let cancelled = false;
    setIsLoadingCandidates(true);

    fetch('/api/media/query', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        includeTagIds: [editingTag.id],
        limit: 30,
        sortBy: 'created_at',
        sortOrder: 'desc',
      }),
    })
      .then((res) => (res.ok ? res.json() : { items: [] }))
      .then((data) => {
        if (cancelled) return;
        const items: MediaFileItem[] = data.items || data.files || [];
        const mapped = items.map((f) => {
          const hash = f.content_hash || f.file_hash;
          const url = f.thumbnail_path
            ? `/thumbnails/${f.thumbnail_path}`
            : hash
            ? `/thumbnails/${hash}.webp`
            : `/api/media/${f.id}/thumbnail`;
          return { id: f.id, thumbnail_url: url, filename: f.filename };
        });
        setTagCandidates(mapped);
      })
      .catch((err) => {
        if (!cancelled) {
          console.warn('Failed to load candidate media for tag:', err);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingCandidates(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [editingTag]);

  if (!editingTag && !confirmDeleteTag) {
    return null;
  }

  const handleSubmitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTag || !editName.trim()) return;
    await onUpdateTag(editingTag.id, {
      name: editName.trim(),
      color: editColor,
      parent_id: editParentId,
      thumbnail_file_id: editThumbnailFileId,
      is_category: editIsCategory,
      is_exclusive: editIsExclusive,
      sort_rule: editSortRule,
      pin_position: editPinPosition,
    });
    onCloseEdit();
  };

  return (
    <>
      {/* Edit / Reparent Tag Modal */}
      {editingTag && (
        <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSubmitEdit}
            className="w-full max-w-sm rounded-xl bg-[#202024] border border-[#2e2e34] p-4 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-zinc-100">タグ編集・階層移動</h3>
              <button
                type="button"
                onClick={onCloseEdit}
                className="text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-zinc-400">タグ名</label>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-lg bg-[#18181b] border border-[#2e2e34] text-white"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-zinc-400">親タグ (階層移動)</label>
              <select
                value={editParentId ?? ''}
                onChange={(e) =>
                  setEditParentId(e.target.value === '' ? null : Number(e.target.value))
                }
                className="w-full px-3 py-1.5 text-xs rounded-lg bg-[#18181b] border border-[#2e2e34] text-white"
              >
                <option value="">(ルート / 親タグなし)</option>
                {tags
                  .filter((t) => t.id !== editingTag.id)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      #{t.name}
                    </option>
                  ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs text-zinc-400">アイコン表示 (ドット / サムネイル)</label>
                {editThumbnailFileId !== null && (
                  <button
                    type="button"
                    onClick={() => setEditThumbnailFileId(null)}
                    className="text-[11px] text-rose-400 hover:text-rose-300 hover:underline cursor-pointer"
                  >
                    ドット表示に戻す
                  </button>
                )}
              </div>

              {isLoadingCandidates ? (
                <div className="p-3 text-center text-xs text-zinc-500 bg-[#18181b] rounded-lg border border-[#2e2e34]">
                  割り当て画像を取得中…
                </div>
              ) : tagCandidates.length > 0 ? (
                <div className="space-y-1">
                  <div className="text-[10px] text-zinc-500">
                    割り当て画像からアイコンを選択（現在:{' '}
                    {editThumbnailFileId ? `#${editThumbnailFileId}` : 'カラードット'}）:
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto py-1 px-1 bg-[#18181b] rounded-lg border border-[#2e2e34] max-h-20 scrollbar-thin">
                    {tagCandidates.map((c) => {
                      const isSelected = editThumbnailFileId === c.id;
                      return (
                        <div
                          key={c.id}
                          onClick={() => setEditThumbnailFileId(isSelected ? null : c.id)}
                          className={`relative shrink-0 w-12 h-12 rounded-lg overflow-hidden border cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                            isSelected
                              ? 'ring-2 ring-blue-400 border-white scale-105 shadow-md'
                              : 'border-zinc-700/80 opacity-70 hover:opacity-100 hover:border-zinc-500'
                          }`}
                          title={
                            isSelected
                              ? 'クリックで解除（ドットに戻す）'
                              : `この画像をタグアイコンに設定 (#${c.id})`
                          }
                        >
                          <img
                            src={c.thumbnail_url}
                            alt={c.filename}
                            className="w-full h-full object-cover"
                            loading="lazy"
                          />
                          {isSelected && (
                            <div className="absolute inset-0 bg-blue-600/30 flex items-center justify-center">
                              <Check className="w-4 h-4 text-white drop-shadow" />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  {/* クロップトリミングボタン */}
                  {onOpenTagCropModal && (editThumbnailFileId !== null || editingTag.thumbnail_url) && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          const selectedCandidate = tagCandidates.find(
                            (c) => c.id === editThumbnailFileId
                          );
                          const cropUrl = selectedCandidate
                            ? selectedCandidate.thumbnail_url
                            : editingTag.thumbnail_url || '';
                          if (cropUrl) {
                            onClearEditingTagOnly();
                            onOpenTagCropModal(editingTag, cropUrl, editThumbnailFileId ?? undefined);
                          }
                        }}
                        className="w-full py-1.5 px-3 bg-purple-600/20 hover:bg-purple-600/30 text-purple-300 border border-purple-500/40 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Crop className="w-3.5 h-3.5 text-purple-400" />
                        <span>顔・範囲を四角くトリミングして設定…</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-2 text-center text-[11px] text-zinc-500 bg-[#18181b] rounded-lg border border-[#2e2e34]">
                  このタグが付与されている画像がまだありません
                </div>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-xs text-zinc-400">バッジカラー（20色 ＆ 自由色）</label>
              <div className="pt-1">
                <TagColorPicker value={editColor} onChange={setEditColor} size="md" />
              </div>
            </div>

            <div className="pt-2 border-t border-[#2e2e34]">
              <label className="flex items-start gap-2.5 p-2 rounded-lg bg-zinc-900/60 border border-zinc-800/80 hover:border-zinc-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={editIsCategory}
                  onChange={(e) => setEditIsCategory(e.target.checked)}
                  className="mt-0.5 rounded border-zinc-700 text-blue-600 focus:ring-blue-500 bg-zinc-900 w-4 h-4 cursor-pointer"
                />
                <div className="text-xs">
                  <span className="font-semibold text-zinc-100 flex items-center gap-1.5">
                    <ChevronRight className="w-3.5 h-3.5 text-blue-400" />
                    目次・分類見出しにする
                  </span>
                  <p className="text-[10px] text-zinc-400 mt-0.5 leading-snug">
                    アコーディオン見出しとして子タグを整理します。画像一覧やタグ候補からは自動除外され、検索を汚しません。
                  </p>
                </div>
              </label>

              <label className="mt-2 flex items-start gap-2.5 p-2 rounded-lg bg-zinc-900/60 border border-zinc-800/80 hover:border-rose-500/40 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={editIsExclusive}
                  onChange={(e) => setEditIsExclusive(e.target.checked)}
                  className="mt-0.5 rounded border-zinc-700 text-rose-500 focus:ring-rose-500 bg-zinc-900 w-4 h-4 cursor-pointer"
                />
                <div className="text-xs">
                  <span className="font-semibold text-zinc-100 flex items-center gap-1.5">
                    排他カテゴリにする（子タグ同士は共存しない・AI 負例学習）
                  </span>
                  <p className="text-[10px] text-zinc-400 mt-0.5 leading-snug">
                    例: 体型（大/中/小）や髪色など。AI検索・タグ提案で同カテゴリの別タグを NOT 要素として学習・除外します。
                  </p>
                </div>
              </label>
            </div>

            <div className="pt-2 border-t border-[#2e2e34] space-y-3">
              {/* 子タグの自動ソートルール */}
              <div className="space-y-1">
                <label className="text-xs text-zinc-300 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-medium">
                    <ArrowUpDown className="w-3.5 h-3.5 text-blue-400" />
                    配下（子タグ）の自動整列ルール
                  </span>
                  <span className="text-[10px] text-zinc-500">件数変動時も自動維持</span>
                </label>
                <select
                  value={editSortRule}
                  onChange={(e) => setEditSortRule(e.target.value as TagSortRule)}
                  className="w-full bg-[#18181b] border border-[#2e2e34] rounded-lg px-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500"
                >
                  <option value="manual">🖐️ 手動（ドラッグ配置順）</option>
                  <option value="name-asc">🔤 五十音順（昇順: あ→ん / A→Z）</option>
                  <option value="name-desc">🔤 五十音順（降順: ん→あ / Z→A）</option>
                  <option value="count-desc">📊 登録件数順（多い順）</option>
                  <option value="count-asc">📉 登録件数順（少ない順 / 整理用）</option>
                </select>
              </div>

              {/* 例外的な位置固定 */}
              <div className="space-y-1">
                <label className="text-xs text-zinc-300 flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-medium">
                    <Pin className="w-3.5 h-3.5 text-amber-400" />
                    このタグの階層内固定（例外指定）
                  </span>
                  <span className="text-[10px] text-zinc-500">自動ソートより優先</span>
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditPinPosition('none')}
                    className={`px-2 py-1.5 text-xs rounded-lg border font-medium transition-colors ${
                      editPinPosition === 'none'
                        ? 'bg-blue-600/20 border-blue-500 text-blue-300'
                        : 'bg-[#18181b] border-[#2e2e34] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    通常
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditPinPosition('top')}
                    className={`px-2 py-1.5 text-xs rounded-lg border font-medium flex items-center justify-center gap-1 transition-colors ${
                      editPinPosition === 'top'
                        ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                        : 'bg-[#18181b] border-[#2e2e34] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Pin className="w-3 h-3 text-amber-400" />
                    最上部固定
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditPinPosition('bottom')}
                    className={`px-2 py-1.5 text-xs rounded-lg border font-medium flex items-center justify-center gap-1 transition-colors ${
                      editPinPosition === 'bottom'
                        ? 'bg-purple-500/20 border-purple-500 text-purple-300'
                        : 'bg-[#18181b] border-[#2e2e34] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Anchor className="w-3 h-3 text-purple-400" />
                    最下部固定
                  </button>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#2e2e34]">
              <button
                type="button"
                onClick={() => onRequestDeleteFromEdit(editingTag)}
                className="px-3 py-1.5 rounded-lg bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 text-xs font-medium cursor-pointer"
              >
                タグを削除
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onCloseEdit}
                  className="px-3 py-1.5 rounded-lg bg-zinc-800 text-zinc-300 text-xs"
                >
                  キャンセル
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
                >
                  保存
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* タグ削除確認モーダル（誤削除防止ガード） */}
      {confirmDeleteTag && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-fade-in">
          <div className="w-full max-w-sm bg-bg-raised border border-border-strong rounded-2xl shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/15 text-rose-400 shrink-0 border border-rose-500/30">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-text-primary">タグを削除しますか？</h3>
                <div className="flex items-center gap-1.5 mt-1 truncate">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: confirmDeleteTag.color }}
                  />
                  <span className="text-xs font-semibold text-text-primary truncate">
                    #{confirmDeleteTag.name}
                  </span>
                  {confirmDeleteTag.direct_count !== undefined && (
                    <span className="text-[11px] text-text-secondary font-mono tabular-nums-ui">
                      ({confirmDeleteTag.direct_count}件)
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="p-3 bg-bg-sunken rounded-xl border border-border-default space-y-1.5 text-xs text-text-secondary leading-relaxed">
              <p>このタグの割り当て情報が解除されます。</p>
              <p className="text-[11px] text-amber-400/90 flex items-center gap-1">
                <span>※ メディア画像ファイル自体は削除されません。</span>
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border-subtle">
              <button
                type="button"
                onClick={onCloseDelete}
                className="px-4 py-2 text-xs font-medium text-text-secondary hover:text-text-primary rounded-lg hover:bg-bg-raised-hover transition-colors cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={async () => {
                  const tag = confirmDeleteTag;
                  onCloseDelete();
                  if (onDeleteTagOptimistic) {
                    await onDeleteTagOptimistic(tag, true);
                  } else {
                    await onDeleteTag(tag.id, true);
                  }
                }}
                className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg shadow-md transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>削除する</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
});
