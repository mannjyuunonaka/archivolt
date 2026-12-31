import React, { useState, useMemo, useEffect } from 'react';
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
import { useI18n } from '../i18n/index.ts';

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
  const { t } = useI18n();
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
    if (!window.confirm(t('smartMgr.deleteConfirm'))) return;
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

  const isModalOpen = isCreatingNew || Boolean(editingItem);
  useEffect(() => {
    if (!isModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setIsCreatingNew(false);
        setEditingItem(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isModalOpen]);

  return (
    <div
      ref={scrollContainerRef}
      onDragOver={(e) => {
        checkAutoScroll(e.clientX, e.clientY);
      }}
      className="flex-1 w-full min-w-0 overflow-y-auto overscroll-y-contain p-4 sm:p-6 space-y-4 bg-bg-canvas"
    >
      {/* ページタイトル ＆ アクション */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border-subtle">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-purple-600/20 text-purple-400 border border-purple-500/30 shadow-inner">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-text-primary flex items-center gap-2">
              {t('smartMgr.title')}
            </h2>
            <p className="text-xs text-text-muted">
              {t('smartMgr.subtitle')}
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
            <span>{t('smartMgr.createNew')}</span>
          </button>
          <button
            type="button"
            onClick={onBackToGallery}
            className="px-4 py-2 rounded-xl bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-text-secondary hover:text-text-primary text-xs font-bold transition-colors cursor-pointer"
          >
            {t('tagMgr.backToGallery')}
          </button>
        </div>
      </div>

      {/* スマートリスト一覧テーブル / リスト */}
      <div className="space-y-2">
        {sortedLists.length === 0 ? (
          <div className="p-12 rounded-2xl bg-bg-surface border border-border-default text-center text-text-muted space-y-2">
            <Sparkles className="w-8 h-8 mx-auto text-text-muted" />
            <div className="text-sm font-medium text-text-secondary">{t('smartMgr.emptyTitle')}</div>
            <div className="text-xs">{t('smartMgr.emptyDesc')}</div>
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
                className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-bg-surface hover:bg-bg-surface-hover border transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                  isBeingDragged ? 'opacity-40 border-purple-500/50 scale-[0.99]' : 'border-border-default'
                } ${isDragOver ? 'border-purple-400 bg-purple-950/20 shadow-md' : ''}`}
              >
                {/* 左側: ドラッグハンドル、並び替えボタン、カラー、名前、条件バッジ */}
                <div className="flex items-center gap-3 min-w-0 flex-1">
                  <div
                    className="cursor-grab active:cursor-grabbing text-text-muted hover:text-text-primary p-0.5"
                    title={t('smartMgr.dragTitle')}
                  >
                    <GripVertical className="w-4 h-4" />
                  </div>

                  <div className="flex items-center rounded-lg bg-bg-sunken border border-border-default p-0.5">
                    <button
                      type="button"
                      disabled={isFirst}
                      onClick={() => void handleMoveUpDown(idx, 'up')}
                      title={t('smartMgr.moveUp')}
                      aria-label={t('smartMgr.moveUp')}
                      className="p-1 rounded hover:bg-bg-raised-hover text-text-muted hover:text-text-primary disabled:opacity-20 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={isLast}
                      onClick={() => void handleMoveUpDown(idx, 'down')}
                      title={t('smartMgr.moveDown')}
                      aria-label={t('smartMgr.moveDown')}
                      className="p-1 rounded hover:bg-bg-raised-hover text-text-muted hover:text-text-primary disabled:opacity-20 cursor-pointer disabled:cursor-not-allowed"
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
                      <span className="text-sm font-bold text-text-primary truncate">{item.name}</span>
                      {item.matchingCount !== undefined && (
                        <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-bg-sunken text-text-muted font-mono tabular-nums-ui border border-border-subtle">
                          {t('smartMgr.matchingCount', { count: item.matchingCount })}
                        </span>
                      )}
                    </div>

                    {/* ルールバッジサマリー */}
                    <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                      {q.favoriteOnly && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-semibold flex items-center gap-0.5">
                          <Star className="w-2.5 h-2.5 fill-amber-400" /> {t('smartMgr.badgeFavorite')}
                        </span>
                      )}
                      {q.untaggedOnly && (
                        <span className="px-1.5 py-0.5 rounded bg-pink-500/20 text-pink-300 text-[10px] font-semibold">
                          {t('smartMgr.badgeUntagged')}
                        </span>
                      )}
                      {q.mediaType && q.mediaType !== 'all' && (
                        <span className="px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 text-[10px]">
                          {q.mediaType === 'video'
                            ? t('smartMgr.badgeVideo')
                            : q.mediaType === 'animation'
                            ? t('smartMgr.badgeAnimation')
                            : q.mediaType === 'pdf'
                            ? t('smartMgr.badgePdf')
                            : t('smartMgr.badgeImage')}
                        </span>
                      )}
                      {q.daysWithin && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] tabular-nums-ui">
                          {t('smartMgr.badgeDaysWithin', { days: q.daysWithin })}
                        </span>
                      )}
                      {q.sortBy === 'random' && (
                        <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 text-[10px] font-semibold flex items-center gap-0.5">
                          {t('smartMgr.badgeRandom')}
                        </span>
                      )}
                      {(q.includeTagIds?.length ?? 0) > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 text-[10px] tabular-nums-ui">
                          {t('smartMgr.badgeTags', { mode: q.includeMode ?? 'AND', count: q.includeTagIds.length })}
                        </span>
                      )}
                      {(q.excludeTagIds?.length ?? 0) > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 text-[10px] tabular-nums-ui">
                          {t('smartMgr.badgeExclude', { count: q.excludeTagIds.length })}
                        </span>
                      )}
                      {q.searchText && (
                        <span className="px-1.5 py-0.5 rounded bg-bg-raised text-text-secondary text-[10px]">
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
                    title={t('smartMgr.openTitle')}
                    className="p-1.5 rounded-lg bg-bg-sunken hover:bg-purple-600/30 border border-border-default text-text-secondary hover:text-purple-300 flex items-center gap-1 text-xs cursor-pointer transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t('smartMgr.open')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStartEdit(item)}
                    title={t('smartMgr.editTitle')}
                    aria-label={t('smartMgr.editTitle')}
                    className="p-1.5 rounded-lg bg-bg-sunken hover:bg-bg-raised-hover border border-border-default text-text-muted hover:text-text-primary cursor-pointer transition-colors"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(item.id)}
                    title={t('smartMgr.deleteTitle')}
                    aria-label={t('smartMgr.deleteTitle')}
                    className="p-1.5 rounded-lg bg-bg-sunken hover:bg-rose-500/25 border border-border-default text-text-muted hover:text-rose-300 cursor-pointer transition-colors"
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
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            setIsCreatingNew(false);
            setEditingItem(null);
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="smart-list-modal-title"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleSaveForm(e)}
            className="w-full max-w-2xl max-h-[90vh] rounded-2xl bg-bg-surface border border-border-default shadow-2xl flex flex-col overflow-hidden"
          >
            {/* モーダルヘッダー */}
            <div className="px-5 py-3.5 border-b border-border-default flex items-center justify-between bg-bg-sunken">
              <div id="smart-list-modal-title" className="flex items-center gap-2 text-sm font-bold text-text-primary">
                <Sparkles className="w-4 h-4 text-purple-400" />
                <span>
                  {isCreatingNew
                    ? t('smartMgr.modalCreateTitle')
                    : t('smartMgr.modalEditTitle', { name: editingItem?.name || '' })}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsCreatingNew(false);
                  setEditingItem(null);
                }}
                aria-label={t('common.close')}
                className="text-text-muted hover:text-text-primary cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* モーダルボディ（スクロール可） */}
            <div className="p-5 overflow-y-auto overscroll-y-contain space-y-4 flex-1 text-xs">
              {/* 名前とカラー */}
              <div className="space-y-3">
                <div className="space-y-1">
                  <label className="text-text-muted font-semibold">{t('smartMgr.nameLabel')}</label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder={t('smartMgr.namePlaceholder')}
                    aria-label={t('smartMgr.nameLabel')}
                    autoFocus
                    required
                    className="w-full px-3 py-1.5 rounded-lg bg-bg-canvas border border-border-default text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-purple-500 font-medium"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-text-muted font-semibold">{t('smartMgr.colorLabel')}</label>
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
              <div className="p-3 rounded-xl bg-bg-sunken border border-border-default space-y-3">
                <div className="font-semibold text-text-secondary">{t('smartMgr.basicFilters')}</div>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 cursor-pointer text-text-primary">
                    <input
                      type="checkbox"
                      checked={formQuery.favoriteOnly || false}
                      onChange={(e) =>
                        setFormQuery((prev) => ({ ...prev, favoriteOnly: e.target.checked }))
                      }
                      className="rounded accent-amber-500 cursor-pointer"
                    />
                    <span>{t('smartMgr.favoritesOnly')}</span>
                  </label>

                  <label className="flex items-center gap-2 cursor-pointer text-text-primary">
                    <input
                      type="checkbox"
                      checked={formQuery.untaggedOnly || false}
                      onChange={(e) =>
                        setFormQuery((prev) => ({ ...prev, untaggedOnly: e.target.checked }))
                      }
                      className="rounded accent-pink-500 cursor-pointer"
                    />
                    <span>{t('smartMgr.untaggedOnly')}</span>
                  </label>

                  <div className="flex items-center gap-2">
                    <span className="text-text-muted">{t('smartMgr.mediaLabel')}</span>
                    <select
                      value={formQuery.mediaType || 'all'}
                      onChange={(e) =>
                        setFormQuery((prev) => ({
                          ...prev,
                          mediaType: e.target.value as SearchQueryState['mediaType'],
                        }))
                      }
                      aria-label={t('smartMgr.mediaLabel')}
                      className="px-2 py-1 rounded bg-bg-raised border border-border-default text-text-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                    >
                      <option value="all">{t('smartMgr.mediaAll')}</option>
                      <option value="image">{t('smartMgr.mediaImage')}</option>
                      <option value="video">{t('smartMgr.mediaVideo')}</option>
                      <option value="animation">{t('smartMgr.mediaAnimation')}</option>
                      <option value="pdf">{t('smartMgr.mediaPdf')}</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-text-muted">{t('smartMgr.periodLabel')}</span>
                    <select
                      value={formQuery.daysWithin ?? ''}
                      onChange={(e) =>
                        setFormQuery((prev) => ({
                          ...prev,
                          daysWithin: e.target.value ? Number(e.target.value) : undefined,
                        }))
                      }
                      aria-label={t('smartMgr.periodLabel')}
                      className="px-2 py-1 rounded bg-bg-raised border border-border-default text-text-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                    >
                      <option value="">{t('smartMgr.periodAll')}</option>
                      <option value="7">{t('smartMgr.period7')}</option>
                      <option value="14">{t('smartMgr.period14')}</option>
                      <option value="30">{t('smartMgr.period30')}</option>
                      <option value="90">{t('smartMgr.period90')}</option>
                      <option value="180">{t('smartMgr.period180')}</option>
                      <option value="365">{t('smartMgr.period365')}</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-text-muted">{t('smartMgr.sortLabel')}</span>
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
                      aria-label={t('smartMgr.sortLabel')}
                      className="px-2 py-1 rounded bg-bg-raised border border-border-default text-text-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                    >
                      <option value="taken_at:desc">{t('smartMgr.sortTakenDesc')}</option>
                      <option value="taken_at:asc">{t('smartMgr.sortTakenAsc')}</option>
                      <option value="random:desc">{t('smartMgr.sortRandom')}</option>
                      <option value="custom:asc">{t('smartMgr.sortCustom')}</option>
                      <option value="file_size:desc">{t('smartMgr.sortSizeDesc')}</option>
                      <option value="filename:asc">{t('smartMgr.sortNameAsc')}</option>
                    </select>
                  </div>
                </div>

                <div className="pt-2 border-t border-border-subtle flex items-center gap-2">
                  <span className="text-text-muted shrink-0">{t('smartMgr.searchLabel')}</span>
                  <input
                    type="text"
                    value={formQuery.searchText || ''}
                    onChange={(e) =>
                      setFormQuery((prev) => ({ ...prev, searchText: e.target.value }))
                    }
                    placeholder={t('smartMgr.searchPlaceholder')}
                    aria-label={t('smartMgr.searchLabel')}
                    className="flex-1 px-2.5 py-1 rounded bg-bg-surface border border-border-default text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                  />
                </div>
              </div>

              {/* タグ条件ビルダー */}
              <div className="p-3 rounded-xl bg-bg-sunken border border-border-default space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="font-semibold text-text-secondary">{t('smartMgr.tagFilterHeading')}</div>
                  <div className="flex items-center gap-2">
                    <span className="text-text-muted">{t('smartMgr.tagMatchMode')}</span>
                    <select
                      value={formQuery.includeMode || 'AND'}
                      onChange={(e) =>
                        setFormQuery((prev) => ({
                          ...prev,
                          includeMode: e.target.value as SearchQueryState['includeMode'],
                        }))
                      }
                      aria-label={t('smartMgr.tagMatchMode')}
                      className="px-2 py-0.5 rounded bg-bg-raised border border-border-default text-text-primary cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                    >
                      <option value="AND">{t('smartMgr.modeAnd')}</option>
                      <option value="OR">{t('smartMgr.modeOr')}</option>
                    </select>
                  </div>
                </div>

                {/* 選択中タグ一覧 */}
                <div className="flex flex-wrap gap-1.5 min-h-[32px] p-2 rounded-lg bg-bg-canvas border border-border-subtle items-center">
                  {(formQuery.includeTagIds || []).map((id: number) => {
                    const tagItem = tags.find((x) => x.id === id);
                    return (
                      <span
                        key={id}
                        className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 flex items-center gap-1 font-mono text-[11px]"
                      >
                        <span>#{tagItem?.name || id}</span>
                        <button
                          type="button"
                          onClick={() => handleToggleTag(id, 'include')}
                          aria-label={t('common.clear')}
                          className="cursor-pointer hover:text-white"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    );
                  })}
                  {(formQuery.excludeTagIds || []).map((id: number) => {
                    const tagItem = tags.find((x) => x.id === id);
                    return (
                      <span
                        key={id}
                        className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 flex items-center gap-1 font-mono text-[11px]"
                      >
                        <span>NOT #{tagItem?.name || id}</span>
                        <button
                          type="button"
                          onClick={() => handleToggleTag(id, 'exclude')}
                          aria-label={t('common.clear')}
                          className="cursor-pointer hover:text-white"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    );
                  })}
                  {!formQuery.includeTagIds?.length && !formQuery.excludeTagIds?.length && (
                    <span className="text-text-muted text-[11px]">
                      {t('smartMgr.tagFilterEmpty')}
                    </span>
                  )}
                </div>

                {/* タグクイック選択ピッカー */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={tagSearchText}
                    onChange={(e) => setTagSearchText(e.target.value)}
                    placeholder={t('smartMgr.tagSearchPlaceholder')}
                    aria-label={t('smartMgr.tagSearchPlaceholder')}
                    className="w-full pl-8 pr-3 py-1 rounded bg-bg-surface border border-border-default text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                  />
                </div>

                <div className="max-h-36 overflow-y-auto overscroll-y-contain flex flex-wrap gap-1 p-1">
                  {filteredTags.map((tagItem) => {
                    const isInc = (formQuery.includeTagIds || []).includes(tagItem.id);
                    const isExc = (formQuery.excludeTagIds || []).includes(tagItem.id);
                    return (
                      <div
                        key={tagItem.id}
                        className="flex items-center rounded border border-border-default bg-bg-surface overflow-hidden"
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleTag(tagItem.id, 'include')}
                          aria-pressed={isInc}
                          className={`px-2 py-1 text-[11px] cursor-pointer transition-colors ${
                            isInc
                              ? 'bg-purple-600 text-white font-bold'
                              : 'text-text-secondary hover:text-text-primary hover:bg-bg-raised'
                          }`}
                        >
                          #{tagItem.name}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleTag(tagItem.id, 'exclude')}
                          title={t('smartMgr.excludeNotTitle')}
                          aria-label={t('smartMgr.excludeNotTitle')}
                          aria-pressed={isExc}
                          className={`px-1.5 py-1 text-[10px] border-l border-border-default cursor-pointer transition-colors ${
                            isExc
                              ? 'bg-rose-600 text-white font-bold'
                              : 'text-text-muted hover:text-rose-300 hover:bg-bg-raised'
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
            <div className="px-5 py-3 border-t border-border-default bg-bg-sunken flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsCreatingNew(false);
                  setEditingItem(null);
                }}
                className="px-4 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-secondary text-xs font-semibold cursor-pointer"
              >
                {t('tagMgr.cancel')}
              </button>
              <button
                type="submit"
                className="px-5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow cursor-pointer transition-colors"
              >
                {isCreatingNew ? t('smartMgr.saveCreateBtn') : t('smartMgr.saveEditBtn')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
