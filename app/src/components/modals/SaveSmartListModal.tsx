import React, { useState, useEffect } from 'react';
import {
  X,
  Bookmark,
  Sparkles,
  Clock,
  Star,
  Film,
  FolderTree,
  Flame,
} from 'lucide-react';
import type { SearchQueryState } from '../../types.ts';
import { TagColorPicker } from '../TagColorPicker.tsx';
import { useI18n } from '../../i18n/index.ts';

export interface SaveSmartListModalProps {
  isOpen: boolean;
  query: SearchQueryState;
  onClose: () => void;
  onSave: (name: string, color: string, icon?: string) => Promise<void> | void;
}

export const SaveSmartListModal: React.FC<SaveSmartListModalProps> = ({
  isOpen,
  query,
  onClose,
  onSave,
}) => {
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [color, setColor] = useState('#8b5cf6');
  const [icon, setIcon] = useState('Sparkles');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, isSaving, onClose]);

  useEffect(() => {
    if (isOpen) {
      if (query.favoriteOnly && query.untaggedOnly) {
        setName(t('saveSmart.defaultFavUntagged'));
        setColor('#f59e0b');
        setIcon('Star');
      } else if (query.favoriteOnly) {
        setName(t('saveSmart.defaultFav'));
        setColor('#f59e0b');
        setIcon('Star');
      } else if (query.untaggedOnly) {
        setName(t('saveSmart.defaultUntagged'));
        setColor('#ec4899');
        setIcon('Clock');
      } else if (query.mediaType === 'video') {
        setName(t('saveSmart.defaultVideo'));
        setColor('#3b82f6');
        setIcon('Film');
      } else if (query.daysWithin && query.daysWithin > 0) {
        setName(t('saveSmart.defaultRecent', { days: query.daysWithin }));
        setColor('#10b981');
        setIcon('Clock');
      } else if (query.searchText && query.searchText.trim()) {
        setName(t('saveSmart.defaultSearch', { query: query.searchText.trim() }));
        setColor('#8b5cf6');
        setIcon('Bookmark');
      } else {
        setName('');
        setColor('#8b5cf6');
        setIcon('Sparkles');
      }
    }
  }, [isOpen, query, t]);

  if (!isOpen) return null;

  const availableIcons = [
    { id: 'Sparkles', label: t('saveSmart.iconSparkles'), Icon: Sparkles },
    { id: 'Star', label: t('saveSmart.iconStar'), Icon: Star },
    { id: 'Film', label: t('saveSmart.iconFilm'), Icon: Film },
    { id: 'Clock', label: t('saveSmart.iconClock'), Icon: Clock },
    { id: 'Flame', label: t('saveSmart.iconFlame'), Icon: Flame },
    { id: 'FolderTree', label: t('saveSmart.iconTree'), Icon: FolderTree },
    { id: 'Bookmark', label: t('saveSmart.iconBookmark'), Icon: Bookmark },
  ];

  const presets = [
    { name: t('saveSmart.presetFavUntagged'), color: '#f59e0b', icon: 'Star' },
    { name: t('saveSmart.presetRecent14'), color: '#10b981', icon: 'Clock' },
    { name: t('saveSmart.presetVideos'), color: '#3b82f6', icon: 'Film' },
    { name: t('saveSmart.presetInbox'), color: '#ec4899', icon: 'Clock' },
    { name: t('saveSmart.presetFeatured'), color: '#ef4444', icon: 'Flame' },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || isSaving) return;
    setIsSaving(true);
    try {
      await onSave(name.trim(), color, icon);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-smart-list-title"
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-bg-surface border border-border-default p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bookmark className="w-5 h-5 text-purple-400" />
            <h3 id="save-smart-list-title" className="text-base font-bold text-text-primary">
              {t('saveSmart.title')}
            </h3>
          </div>
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            aria-label={t('common.close')}
            className="text-text-muted hover:text-text-primary hover:bg-bg-raised p-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 条件サマリー */}
        <div className="p-3 rounded-xl bg-bg-sunken border border-border-default text-xs text-text-secondary space-y-1.5">
          <div className="font-semibold text-text-muted pb-1 border-b border-border-subtle">
            {t('saveSmart.summaryHeading')}
          </div>
          <div className="flex flex-wrap gap-1.5 pt-0.5 tabular-nums-ui">
            {query.favoriteOnly && (
              <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold border border-amber-500/30">
                {t('saveSmart.badgeFav')}
              </span>
            )}
            {query.untaggedOnly && (
              <span className="px-2 py-0.5 rounded bg-pink-500/20 text-pink-300 font-bold border border-pink-500/30">
                {t('saveSmart.badgeUntagged')}
              </span>
            )}
            {query.mediaType !== 'all' && (
              <span className="px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 font-bold border border-blue-500/30">
                {query.mediaType === 'video'
                  ? t('smartMgr.badgeVideo')
                  : query.mediaType === 'animation'
                  ? t('saveSmart.badgeAnimOnly')
                  : query.mediaType === 'pdf'
                  ? t('smartMgr.badgePdf')
                  : t('smartMgr.badgeImage')}
              </span>
            )}
            {query.daysWithin && query.daysWithin > 0 && (
              <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/30">
                {t('saveSmart.badgeRecent', { days: query.daysWithin })}
              </span>
            )}
            {query.includeTagIds.length > 0 && (
              <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30">
                {t('saveSmart.badgeInclude', { mode: query.includeMode, count: query.includeTagIds.length })}
              </span>
            )}
            {query.excludeTagIds.length > 0 && (
              <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30">
                {t('saveSmart.badgeExclude', { count: query.excludeTagIds.length })}
              </span>
            )}
            {query.searchText && (
              <span className="px-2 py-0.5 rounded bg-bg-raised text-text-primary border border-border-default">
                {t('saveSmart.badgeSearch', { query: query.searchText })}
              </span>
            )}
          </div>
        </div>

        {/* プリセット提案 */}
        <div className="space-y-1.5">
          <label className="text-[11px] text-text-muted font-medium">
            {t('saveSmart.presetsLabel')}
          </label>
          <div className="flex flex-wrap gap-1.5">
            {presets.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => {
                  setName(p.name);
                  setColor(p.color);
                  setIcon(p.icon);
                }}
                className="px-2.5 py-1 rounded-md text-[11px] bg-bg-sunken hover:bg-bg-raised text-text-secondary hover:text-text-primary border border-border-default transition-colors flex items-center gap-1 cursor-pointer"
              >
                <span>{p.name}</span>
              </button>
            ))}
          </div>
        </div>

        {/* 名前入力 */}
        <div className="space-y-1.5">
          <label htmlFor="save-smart-list-name" className="text-xs text-text-muted">
            {t('saveSmart.nameLabel')}
          </label>
          <input
            id="save-smart-list-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('saveSmart.namePlaceholder')}
            autoFocus
            className="w-full px-3 py-2 text-xs rounded-lg bg-bg-sunken border border-border-input text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-purple-500"
          />
        </div>

        {/* アイコン選択 */}
        <div className="space-y-1.5">
          <label className="text-xs text-text-muted">{t('saveSmart.iconLabel')}</label>
          <div className="flex items-center gap-1.5 flex-wrap">
            {availableIcons.map(({ id, label, Icon: IconComp }) => (
              <button
                key={id}
                type="button"
                aria-label={label}
                aria-pressed={icon === id}
                onClick={() => setIcon(id)}
                title={label}
                className={`p-2 rounded-lg flex items-center justify-center transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                  icon === id
                    ? 'bg-purple-600/30 border border-purple-500 text-white shadow-sm ring-1 ring-purple-500/50'
                    : 'bg-bg-sunken border border-border-default text-text-muted hover:text-text-primary hover:bg-bg-raised'
                }`}
              >
                <IconComp className="w-4 h-4" />
              </button>
            ))}
          </div>
        </div>

        {/* カラー選択 */}
        <div className="space-y-1.5">
          <label className="text-xs text-text-muted">{t('saveSmart.colorLabel')}</label>
          <div className="pt-0.5">
            <TagColorPicker value={color} onChange={setColor} size="md" />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-border-subtle">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-bg-raised text-text-secondary text-xs hover:bg-bg-raised-hover hover:text-text-primary transition-colors cursor-pointer disabled:opacity-50"
          >
            {t('tagMgr.cancel')}
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="px-5 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
          >
            {t('saveSmart.saveBtn')}
          </button>
        </div>
      </form>
    </div>
  );
};
