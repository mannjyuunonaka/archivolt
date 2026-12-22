import React, { useState, useMemo } from 'react';
import {
  Sparkles,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  GripVertical,
  ExternalLink,
  Edit3,
  X,
  Star,
  Search,
} from 'lucide-react';
import type { TagItem, SmartListItem, SearchQueryState, SmartListFormQuery } from '../types.ts';
import { getColorVisibilityClass } from '../constants/tagColors.ts';
import { TagColorPicker } from './TagColorPicker.tsx';
import { useDragAutoScroll } from '../hooks/useDragAutoScroll.ts';

export type { SmartListItem };

const DEFAULT_SMART_LIST_FORM_QUERY: SmartListFormQuery = {
  favoriteOnly: false,
  untaggedOnly: false,
  mediaType: 'all',
  includeMode: 'AND',
  includeTagIds: [],
  excludeTagIds: [],
  daysWithin: undefined,
  searchText: '',
};

interface SmartListManagerViewProps {
  smartLists: SmartListItem[];
  tags: TagItem[];
  onRefreshAll: () => Promise<void>;
  onOpenSmartListInGallery: (list: SmartListItem) => void;
  onBackToGallery: () => void;
}

export const SmartListManagerView: React.FC<SmartListManagerViewProps> = ({
  smartLists,
  tags,
  onRefreshAll,
  onOpenSmartListInGallery,
  onBackToGallery,
}) => {
  // 並び順でソート
  const sortedLists = useMemo(() => {
    return [...smartLists].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
  }, [smartLists]);

  // 新規作成・編集モーダル状態
  const [editingItem, setEditingItem] = useState<SmartListItem | null>(null);
  const [isCreatingNew, setIsCreatingNew] = useState(false);

  // ドラッグ＆ドロップ並び替え状態
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  // ドラッグ操作時の上下端オートスクロール ＆ マウスホイールスクロール
  const isDragging = draggedIndex !== null;
  const { containerRef: scrollContainerRef, checkAutoScroll } =
    useDragAutoScroll<HTMLDivElement>(isDragging, { edgeThreshold: 70, maxSpeed: 18 });

  // フォーム用ステート
  const [formName, setFormName] = useState('');
  const [formColor, setFormColor] = useState('#8b5cf6');
  const [formIcon, setFormIcon] = useState('Sparkles');
  const [formQuery, setFormQuery] = useState<SmartListFormQuery>({
    ...DEFAULT_SMART_LIST_FORM_QUERY,
  });

  const [tagSearchText, setTagSearchText] = useState('');

  // 編集開始
  const handleStartEdit = (item: SmartListItem) => {
    setEditingItem(item);
    setFormName(item.name);
    setFormColor(item.color || '#8b5cf6');
    setFormIcon(item.icon || 'Sparkles');
    const existingQuery = (item.query || {}) as Partial<SearchQueryState>;
    setFormQuery({
      ...DEFAULT_SMART_LIST_FORM_QUERY,
      ...existingQuery,
    });
    setIsCreatingNew(false);
  };

  // 新規作成開始（空から作成）
  const handleStartCreate = () => {
    setEditingItem(null);
    setFormName('');
    setFormColor('#8b5cf6');
    setFormIcon('Sparkles');
    setFormQuery({ ...DEFAULT_SMART_LIST_FORM_QUERY });
    setIsCreatingNew(true);
  };

  // 保存処理（新規 or 更新）
  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) return;

    try {
      let res: Response | null = null;
      if (isCreatingNew) {
        res = await fetch('/api/smart-lists', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: formName.trim(),
            color: formColor,
            icon: formIcon,
            query: formQuery,
          }),
        });
      } else if (editingItem) {
        res = await fetch(`/api/smart-lists/${editingItem.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: formName.trim(),
            color: formColor,
            icon: formIcon,
            query: formQuery,
          }),
        });
      }
      if (res && !res.ok) {
        const errData = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errData?.error || `HTTP ${res.status}`);
      }

      setIsCreatingNew(false);
      setEditingItem(null);
      await onRefreshAll();
    } catch (err: unknown) {
      console.error('Failed to save smart list:', err);
    }
  };

  // 削除処理
  const handleDelete = async (id: number) => {
    if (!window.confirm('このスマートリストを削除しますか？')) return;
    try {
      const res = await fetch(`/api/smart-lists/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      await onRefreshAll();
    } catch (err: unknown) {
      console.error('Failed to delete smart list:', err);
    }
  };

  // 並び替え (Move Up / Down)
  const handleMoveUpDown = async (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= sortedLists.length) return;

    const reordered = [...sortedLists];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);

    const updates = reordered.map((item, i) => ({
      id: item.id,
      sort_order: (i + 1) * 10,
    }));

    try {
      const res = await fetch('/api/smart-lists/reorder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      await onRefreshAll();
    } catch (err: unknown) {
      console.error('Failed to reorder smart lists:', err);
    }
  };

  // ドラッグ＆ドロップ処理
  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    checkAutoScroll(e.clientX, e.clientY);
    if (dragOverIndex !== index) {
      setDragOverIndex(index);
    }
  };

  const handleDrop = async (e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    setDragOverIndex(null);
    if (draggedIndex === null || draggedIndex === targetIndex) {
      setDraggedIndex(null);
      return;
    }

    const reordered = [...sortedLists];
    const [moved] = reordered.splice(draggedIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    setDraggedIndex(null);

    const updates = reordered.map((item, i) => ({
      id: item.id,
      sort_order: (i + 1) * 10,
    }));

    try {
      await fetch('/api/smart-lists/reorder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ updates }),
      });
      await onRefreshAll();
    } catch (err) {
      console.error('Failed to reorder smart lists on drop:', err);
    }
  };

  // タグトグル
  const handleToggleTag = (tagId: number, type: 'include' | 'exclude') => {
    setFormQuery((prev) => {
      const inc = new Set<number>(prev.includeTagIds || []);
      const exc = new Set<number>(prev.excludeTagIds || []);
      if (type === 'include') {
        exc.delete(tagId);
        if (inc.has(tagId)) {
          inc.delete(tagId);
        } else {
          inc.add(tagId);
        }
      } else {
        inc.delete(tagId);
        if (exc.has(tagId)) {
          exc.delete(tagId);
        } else {
          exc.add(tagId);
        }
      }
      return {
        ...prev,
        includeTagIds: Array.from(inc),
        excludeTagIds: Array.from(exc),
      };
    });
  };

  const filteredTags = useMemo(() => {
    if (!tagSearchText.trim()) return tags.slice(0, 35);
    const q = tagSearchText.toLowerCase();
    return tags.filter((t) => t.name.toLowerCase().includes(q)).slice(0, 45);
  }, [tags, tagSearchText]);

  return (
    <div
      ref={scrollContainerRef}
      onDragOver={(e) => {
        checkAutoScroll(e.clientX, e.clientY);
      }}
      className="flex-1 w-full min-w-0 overflow-y-auto overscroll-y-contain p-4 sm:p-6 space-y-4 bg-[#121214]"
    >
      {/* ページタイトル ＆ アクション */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#242429]">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-purple-600/20 text-purple-400 border border-purple-500/30 shadow-inner">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-white flex items-center gap-2">
              スマートリスト管理 ＆ ルール設定
            </h2>
            <p className="text-xs text-zinc-400">
              タグ条件、お気に入り、未分類、動画/画像を自由に組み合わせた動的アルバムを作成・並び替え整理できます
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleStartCreate}
            className="px-3.5 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>空から新規作成</span>
          </button>
          <button
            type="button"
            onClick={onBackToGallery}
            className="px-4 py-2 rounded-xl bg-[#202024] hover:bg-[#28282e] border border-[#2e2e34] text-zinc-300 hover:text-white text-xs font-bold transition-colors cursor-pointer"
          >
            メディア一覧へ戻る
          </button>
        </div>
      </div>

      {/* スマートリスト一覧テーブル / リスト */}
      <div className="space-y-2">
        {sortedLists.length === 0 ? (
          <div className="p-12 rounded-2xl bg-[#18181b] border border-[#2e2e34] text-center text-zinc-500 space-y-2">
            <Sparkles className="w-8 h-8 mx-auto text-zinc-600" />
            <div className="text-sm font-medium text-zinc-300">スマートリストがありません</div>
            <div className="text-xs">右上の「空から新規作成」ボタンから独自の抽出ルールを作成してください。</div>
          </div>
        ) : (
          sortedLists.map((item, idx) => {
            const isFirst = idx === 0;
            const isLast = idx === sortedLists.length - 1;
            const q = item.query || {};
            const isBeingDragged = draggedIndex === idx;
            const isDragOver = dragOverIndex === idx && !isBeingDragged;

            return (
              <div
                key={item.id}
                draggable
                onDragStart={(e) => handleDragStart(e, idx)}
                onDragOver={(e) => handleDragOver(e, idx)}
                onDrop={(e) => void handleDrop(e, idx)}
                onDragEnd={() => {
                  setDraggedIndex(null);
                  setDragOverIndex(null);
                }}
                className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#18181b] hover:bg-[#1e1e24] border transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                  isBeingDragged ? 'opacity-40 border-purple-500/50 scale-[0.99]' : 'border-[#2e2e34]'
                } ${isDragOver ? 'border-purple-400 bg-purple-950/20 shadow-md' : ''}`}
              >
                {/* 左側: ドラッグハンドル、並び替えボタン、カラー、名前、条件バッジ */}
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div
                    className="cursor-grab active:cursor-grabbing text-zinc-500 hover:text-zinc-300 p-0.5"
                    title="ドラッグして並び替え"
                  >
                    <GripVertical className="w-4 h-4" />
                  </div>

                  <div className="flex items-center rounded-lg bg-[#141417] border border-[#2e2e34] p-0.5">
                    <button
                      type="button"
                      disabled={isFirst}
                      onClick={() => void handleMoveUpDown(idx, 'up')}
                      title="上へ移動"
                      className="p-1 rounded hover:bg-[#28282e] text-zinc-400 hover:text-zinc-200 disabled:opacity-20 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={isLast}
                      onClick={() => void handleMoveUpDown(idx, 'down')}
                      title="下へ移動"
                      className="p-1 rounded hover:bg-[#28282e] text-zinc-400 hover:text-zinc-200 disabled:opacity-20 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <span
                    className={`w-3.5 h-3.5 rounded-full shrink-0 ring-2 ring-white/10 ${getColorVisibilityClass(
                      item.color || '#8b5cf6'
                    )}`}
                    style={{ backgroundColor: item.color || '#8b5cf6' }}
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-bold text-white truncate">{item.name}</span>
                      {item.matchingCount !== undefined && (
                        <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-[#141417] text-zinc-400 font-mono border border-[#28282e]">
                          {item.matchingCount} 件
                        </span>
                      )}
                    </div>

                    {/* ルールバッジサマリー */}
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      {q.favoriteOnly && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-semibold flex items-center gap-0.5">
                          <Star className="w-2.5 h-2.5 fill-amber-400" /> お気に入り
                        </span>
                      )}
                      {q.untaggedOnly && (
                        <span className="px-1.5 py-0.5 rounded bg-pink-500/20 text-pink-300 text-[10px] font-semibold">
                          未分類のみ
                        </span>
                      )}
                      {q.mediaType && q.mediaType !== 'all' && (
                        <span className="px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 text-[10px]">
                          {q.mediaType === 'video'
                            ? '🎬 動画のみ'
                            : q.mediaType === 'animation'
                            ? '✨ GIF・アニメ'
                            : q.mediaType === 'pdf'
                            ? '📖 PDF本棚'
                            : '🖼️ 画像のみ'}
                        </span>
                      )}
                      {q.daysWithin && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px]">
                          直近 {q.daysWithin} 日以内
                        </span>
                      )}
                      {q.sortBy === 'random' && (
                        <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 text-[10px] font-semibold flex items-center gap-0.5">
                          🔀 ランダム順
                        </span>
                      )}
                      {(q.includeTagIds?.length ?? 0) > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 text-[10px]">
                          タグ {q.includeMode ?? 'AND'} ({q.includeTagIds.length}件)
                        </span>
                      )}
                      {(q.excludeTagIds?.length ?? 0) > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px]">
                          除外 ({q.excludeTagIds.length}件)
                        </span>
                      )}
                      {q.searchText && (
                        <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[10px]">
                          &quot;{q.searchText}&quot;
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* 右側アクション: ギャラリーで表示、ルール編集、削除 */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenSmartListInGallery(item)}
                    title="このスマートリストをギャラリーで開く"
                    className="p-1.5 rounded-lg bg-[#141417] hover:bg-purple-600/30 border border-[#2e2e34] text-zinc-300 hover:text-purple-300 flex items-center gap-1 text-xs cursor-pointer transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">開く</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStartEdit(item)}
                    title="ルールや設定を変更"
                    className="p-1.5 rounded-lg bg-[#141417] hover:bg-[#28282e] border border-[#2e2e34] text-zinc-400 hover:text-white cursor-pointer transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(item.id)}
                    title="削除"
                    className="p-1.5 rounded-lg bg-[#141417] hover:bg-rose-500/25 border border-[#2e2e34] text-zinc-500 hover:text-rose-300 cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 新規作成 / 編集用ルール設定モーダル */}
      {(isCreatingNew || editingItem) && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveForm(e)}
            className="w-full max-w-2xl max-h-[90vh] rounded-2xl bg-[#1c1c20] border border-[#2e2e34] shadow-2xl flex flex-col overflow-hidden"
          >
            {/* モーダルヘッダー */}
            <div className="px-5 py-3.5 border-b border-[#2e2e34] flex items-center justify-between bg-[#16161a]">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Sparkles className="w-4 h-4 text-purple-400" />
                <span>{isCreatingNew ? '新しいスマートリストを作成' : `「${editingItem?.name}」のルール編集`}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsCreatingNew(false);
                  setEditingItem(null);
                }}
                className="text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* モーダルボディ（スクロール可） */}
            <div className="p-5 overflow-y-auto overscroll-y-contain space-y-4 flex-1 text-xs">
              {/* 名前とカラー */}
              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="text-zinc-400 font-semibold">リスト名</label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="例: ★夜景イラスト、未整理動画…"
                    autoFocus
                    required
                    className="w-full px-3 py-1.5 rounded-lg bg-[#121214] border border-[#2e2e34] text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-purple-500 font-medium"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-zinc-400 font-semibold">カラー（20色プリセット ＆ 自由色）</label>
                  <div className="pt-1">
                    <TagColorPicker
                      value={formColor}
                      onChange={setFormColor}
                      size="md"
                    />
                  </div>
                </div>
              </div>

              {/* フラグ＆メディア種別設定 */}
              <div className="p-3 rounded-xl bg-[#141417] border border-[#2e2e34] space-y-3">
                <div className="font-semibold text-zinc-300">基本フィルター条件:</div>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 cursor-pointer text-zinc-200">
                    <input
                      type="checkbox"
                      checked={formQuery.favoriteOnly || false}
                      onChange={(e) =>
                        setFormQuery((prev) => ({ ...prev, favoriteOnly: e.target.checked }))
                      }
                      className="rounded accent-amber-500 cursor-pointer"
                    />
                    <span>★ お気に入りのみ</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer text-zinc-200">
                    <input
                      type="checkbox"
                      checked={formQuery.untaggedOnly || false}
                      onChange={(e) =>
                        setFormQuery((prev) => ({ ...prev, untaggedOnly: e.target.checked }))
                      }
                      className="rounded accent-pink-500 cursor-pointer"
                    />
                    <span>未分類（タグなし）のみ</span>
                  </label>

                  <div className="flex items-center gap-2">
                    <span className="text-zinc-400">メディア:</span>
                    <select
                      value={formQuery.mediaType || 'all'}
                      onChange={(e) =>
                        setFormQuery((prev) => ({
                          ...prev,
                          mediaType: e.target.value as SearchQueryState['mediaType'],
                        }))
                      }
                      className="px-2 py-1 rounded bg-[#202024] border border-[#2e2e34] text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                    >
                      <option value="all">すべて (画像・動画)</option>
                      <option value="image">画像のみ</option>
                      <option value="video">動画のみ</option>
                      <option value="animation">GIF・WebPアニメ</option>
                      <option value="pdf">PDF本棚 (PDFのみ)</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-zinc-400">期間:</span>
                    <select
                      value={formQuery.daysWithin ?? ''}
                      onChange={(e) =>
                        setFormQuery((prev) => ({
                          ...prev,
                          daysWithin: e.target.value ? Number(e.target.value) : undefined,
                        }))
                      }
                      className="px-2 py-1 rounded bg-[#202024] border border-[#2e2e34] text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                    >
                      <option value="">全期間</option>
                      <option value="7">直近7日以内</option>
                      <option value="14">直近14日以内</option>
                      <option value="30">直近30日以内</option>
                      <option value="90">直近90日以内</option>
                      <option value="180">直近180日以内</option>
                      <option value="365">直近1年以内</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-zinc-400">並び順:</span>
                    <select
                      value={
                        formQuery.sortBy === 'random'
                          ? 'random:desc'
                          : `${formQuery.sortBy || 'taken_at'}:${formQuery.sortOrder || 'desc'}`
                      }
                      onChange={(e) => {
                        const [sortBy, sortOrder] = e.target.value.split(':') as [
                          SearchQueryState['sortBy'],
                          SearchQueryState['sortOrder'],
                        ];
                        setFormQuery((prev) => ({ ...prev, sortBy, sortOrder }));
                      }}
                      className="px-2 py-1 rounded bg-[#202024] border border-[#2e2e34] text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                    >
                      <option value="taken_at:desc">📅 撮影日 (新しい順)</option>
                      <option value="taken_at:asc">📅 撮影日 (古い順)</option>
                      <option value="random:desc">🔀 ランダム (シャッフル)</option>
                      <option value="custom:asc">カスタム手動順</option>
                      <option value="file_size:desc">💾 サイズ (大きい順)</option>
                      <option value="filename:asc">🔤 ファイル名 (A→Z)</option>
                    </select>
                  </div>
                </div>

                <div className="pt-2 border-t border-[#242429] flex items-center gap-2">
                  <span className="text-zinc-400 shrink-0">フリーワード検索:</span>
                  <input
                    type="text"
                    value={formQuery.searchText || ''}
                    onChange={(e) =>
                      setFormQuery((prev) => ({ ...prev, searchText: e.target.value }))
                    }
                    placeholder="ファイル名・メモ等に含まれる語句…"
                    className="flex-1 px-2.5 py-1 rounded bg-[#18181b] border border-[#2e2e34] text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                  />
                </div>
              </div>

              {/* タグ条件ビルダー */}
              <div className="p-3 rounded-xl bg-[#141417] border border-[#2e2e34] space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-zinc-300">タグ絞り込み条件:</div>
                  <div className="flex items-center gap-2">
                    <span className="text-zinc-400">タグの一致方式:</span>
                    <select
                      value={formQuery.includeMode || 'AND'}
                      onChange={(e) =>
                        setFormQuery((prev) => ({
                          ...prev,
                          includeMode: e.target.value as SearchQueryState['includeMode'],
                        }))
                      }
                      className="px-2 py-0.5 rounded bg-[#202024] border border-[#2e2e34] text-white cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                    >
                      <option value="AND">すべてのタグを含む (AND)</option>
                      <option value="OR">いずれかのタグを含む (OR)</option>
                    </select>
                  </div>
                </div>

                {/* 選択中タグ一覧 */}
                <div className="flex flex-wrap gap-1.5 min-h-[32px] p-2 rounded-lg bg-[#121214] border border-[#242428] items-center">
                  {(formQuery.includeTagIds || []).map((id: number) => {
                    const t = tags.find((x) => x.id === id);
                    return (
                      <span
                        key={id}
                        className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 flex items-center gap-1 font-mono text-[11px]"
                      >
                        <span>#{t?.name || id}</span>
                        <X
                          className="w-3 h-3 cursor-pointer hover:text-white"
                          onClick={() => handleToggleTag(id, 'include')}
                        />
                      </span>
                    );
                  })}
                  {(formQuery.excludeTagIds || []).map((id: number) => {
                    const t = tags.find((x) => x.id === id);
                    return (
                      <span
                        key={id}
                        className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 flex items-center gap-1 font-mono text-[11px]"
                      >
                        <span>NOT #{t?.name || id}</span>
                        <X
                          className="w-3 h-3 cursor-pointer hover:text-white"
                          onClick={() => handleToggleTag(id, 'exclude')}
                        />
                      </span>
                    );
                  })}
                  {!formQuery.includeTagIds?.length && !formQuery.excludeTagIds?.length && (
                    <span className="text-zinc-500 text-[11px]">
                      下のリストから含めるタグ（#名）または除外タグ（NOT）を選択してください
                    </span>
                  )}
                </div>

                {/* タグクイック選択ピッカー */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={tagSearchText}
                    onChange={(e) => setTagSearchText(e.target.value)}
                    placeholder="タグを検索して追加…"
                    className="w-full pl-8 pr-3 py-1 rounded bg-[#18181b] border border-[#2e2e34] text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                  />
                </div>

                <div className="max-h-36 overflow-y-auto overscroll-y-contain flex flex-wrap gap-1 p-1">
                  {filteredTags.map((t) => {
                    const isInc = (formQuery.includeTagIds || []).includes(t.id);
                    const isExc = (formQuery.excludeTagIds || []).includes(t.id);
                    return (
                      <div
                        key={t.id}
                        className="flex items-center rounded border border-[#2e2e34] bg-[#18181b] overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleTag(t.id, 'include')}
                          className={`px-2 py-1 text-[11px] cursor-pointer transition-colors ${
                            isInc
                              ? 'bg-purple-600 text-white font-bold'
                              : 'text-zinc-300 hover:text-white hover:bg-zinc-800'
                          }`}
                        >
                          #{t.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleTag(t.id, 'exclude')}
                          title="このタグを除外(NOT)に設定"
                          className={`px-1.5 py-1 text-[10px] border-l border-[#2e2e34] cursor-pointer transition-colors ${
                            isExc
                              ? 'bg-rose-600 text-white font-bold'
                              : 'text-zinc-500 hover:text-rose-300 hover:bg-zinc-800'
                          }`}
                        >
                          NOT
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* モーダルフッター */}
            <div className="px-5 py-3 border-t border-[#2e2e34] bg-[#16161a] flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsCreatingNew(false);
                  setEditingItem(null);
                }}
                className="px-4 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-semibold cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="submit"
                className="px-5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow cursor-pointer transition-colors"
              >
                {isCreatingNew ? 'スマートリストを作成' : '変更を保存'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
