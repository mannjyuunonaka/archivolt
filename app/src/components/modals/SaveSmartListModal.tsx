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
    if (!name.trim()) return;
    await onSave(name.trim(), color, icon);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-[#202024] border border-[#2e2e34] p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bookmark className="w-5 h-5 text-purple-400" />
            <h3 className="text-base font-bold text-white">{t('saveSmart.title')}</h3>
          </div>
          <button type="button" onClick={onClose} className="text-zinc-400 hover:text-white">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 条件サマリー */}
        <div className="p-3 rounded-xl bg-[#18181b] border border-[#2e2e34] text-xs text-zinc-300 space-y-1.5">
          <div className="font-semibold text-zinc-400 pb-1 border-b border-zinc-800">
            {t('saveSmart.summaryHeading')}
          </div>
          <div className="flex flex-wrap gap-1.5 pt-0.5">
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
              <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-200 border border-zinc-700">
                {t('saveSmart.badgeSearch', { query: query.searchText })}
              </span>
            )}
          </div>
        </div>

        {/* プリセット提案 */}
        <div className="space-y-1.5">
          <label className="text-[11px] text-zinc-400 font-medium">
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
                className="px-2.5 py-1 rounded-md text-[11px] bg-zinc-850 hover:bg-zinc-800 text-zinc-300 hover:text-white border border-zinc-750 transition-colors flex items-center gap-1 cursor-pointer"
              >
                <span>{p.name}</span>
              </button>
            ))}
          </div>
        </div>

        {/* 名前入力 */}
        <div className="space-y-1.5">
          <label className="text-xs text-zinc-400">{t('saveSmart.nameLabel')}</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t('saveSmart.namePlaceholder')}
            autoFocus
            className="w-full px-3 py-2 text-xs rounded-lg bg-[#18181b] border border-[#2e2e34] text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-purple-500"
          />
        </div>

        {/* アイコン選択 */}
        <div className="space-y-1.5">
          <label className="text-xs text-zinc-400">{t('saveSmart.iconLabel')}</label>
          <div className="flex items-center gap-1.5 flex-wrap">
            {availableIcons.map(({ id, label, Icon: IconComp }) => (
              <button
                key={id}
                type="button"
                onClick={() => setIcon(id)}
                title={label}
                className={`p-2 rounded-lg flex items-center justify-center transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                  icon === id
                    ? 'bg-purple-600/30 border border-purple-500 text-white shadow-sm ring-1 ring-purple-500/50'
                    : 'bg-[#18181b] border border-[#2e2e34] text-zinc-400 hover:text-white hover:bg-zinc-800'
                }`}
              >
                <IconComp className="w-4 h-4" />
              </button>
            ))}
          </div>
        </div>

        {/* カラー選択 */}
        <div className="space-y-1.5">
          <label className="text-xs text-zinc-400">{t('saveSmart.colorLabel')}</label>
          <div className="pt-0.5">
            <TagColorPicker value={color} onChange={setColor} size="md" />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-[#2e2e34]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-zinc-800 text-zinc-300 text-xs hover:bg-zinc-700 transition-colors cursor-pointer"
          >
            {t('tagMgr.cancel')}
          </button>
          <button
            type="submit"
            className="px-5 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold"
          >
            {t('saveSmart.saveBtn')}
          </button>
        </div>
      </form>
    </div>
  );
};
