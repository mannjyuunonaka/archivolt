import React, { useState, useEffect, useMemo } from 'react';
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
  TagUpdatePayload,
  TagFacetRole,
  MediaDomain,
  MediaFileItem,
} from '../../types.ts';
import {
  getFacetRoleOptions,
  getMediaDomainOptions,
  getMediaScopePresets,
  buildClientTagTaxonomy,
} from '../../utils/tagTaxonomy.ts';
import { TagColorPicker } from '../TagColorPicker.tsx';
import { useI18n } from '../../i18n/index.ts';

export type UpdateTagPayload = TagUpdatePayload;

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
  const { locale, t } = useI18n();
  const facetRoleOptions = useMemo(() => getFacetRoleOptions(locale), [locale]);
  const mediaDomainOptions = useMemo(() => getMediaDomainOptions(locale), [locale]);
  const mediaScopePresets = useMemo(() => getMediaScopePresets(locale), [locale]);
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState('#3b82f6');
  const [editParentId, setEditParentId] = useState<number | null>(null);
  const [editIsCategory, setEditIsCategory] = useState(false);
  const [editIsExclusive, setEditIsExclusive] = useState(false);
  const [editSortRule, setEditSortRule] = useState<TagSortRule>('manual');
  const [editPinPosition, setEditPinPosition] = useState<TagPinPosition>('none');
  const [editFacetRole, setEditFacetRole] = useState<TagFacetRole | ''>('');
  const [editMediaScope, setEditMediaScope] = useState<string>('');
  const [editMediaDomain, setEditMediaDomain] = useState<MediaDomain | ''>('');
  const [editAliases, setEditAliases] = useState<string>('');
  const [editDescription, setEditDescription] = useState<string>('');
  const [editThumbnailFileId, setEditThumbnailFileId] = useState<number | null>(null);
  const clientTaxonomy = useMemo(() => buildClientTagTaxonomy(tags), [tags]);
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
    setEditFacetRole((editingTag.facet_role || '') as TagFacetRole | '');
    setEditMediaScope(editingTag.media_scope || '');
    setEditMediaDomain((editingTag.media_domain || '') as MediaDomain | '');
    setEditAliases(editingTag.aliases || '');
    setEditDescription(editingTag.description || '');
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

  useEffect(() => {
    if (!editingTag && !confirmDeleteTag) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (confirmDeleteTag) {
          onCloseDelete();
        } else {
          onCloseEdit();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [editingTag, confirmDeleteTag, onCloseEdit, onCloseDelete]);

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
      facet_role: editFacetRole,
      media_scope: editMediaScope,
      media_domain: editMediaDomain,
      aliases: editAliases.trim(),
      description: editDescription.trim(),
    });
    onCloseEdit();
  };

  return (
    <>
      {/* Edit / Reparent Tag Modal */}
      {editingTag && (
        <div
          className="fixed inset-0 bg-black/70 z-[75] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCloseEdit();
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="sidebar-tag-edit-title"
            onSubmit={handleSubmitEdit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto overscroll-y-contain rounded-xl bg-bg-surface border border-border-default p-4 space-y-3 shadow-2xl custom-scrollbar"
          >
            <div className="flex items-center justify-between">
              <h3 id="sidebar-tag-edit-title" className="text-sm font-bold text-text-primary">
                {t('tagModal.editTitle')}
              </h3>
              <button
                type="button"
                onClick={onCloseEdit}
                aria-label={t('common.close')}
                className="text-text-muted hover:text-text-primary cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-xs text-text-muted">{t('tagModal.nameLabel')}</label>
              <input
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded-lg bg-bg-sunken border border-border-input text-text-primary"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs text-text-muted">{t('tagModal.parentLabel')}</label>
              <select
                value={editParentId ?? ''}
                onChange={(e) =>
                  setEditParentId(e.target.value === '' ? null : Number(e.target.value))
                }
                className="w-full px-3 py-1.5 text-xs rounded-lg bg-bg-sunken border border-border-input text-text-primary"
              >
                <option value="">{t('tagModal.rootOption')}</option>
                {tags
                  .filter((tItem) => tItem.id !== editingTag.id)
                  .map((tItem) => (
                    <option key={tItem.id} value={tItem.id}>
                      {clientTaxonomy.byId.get(tItem.id)?.breadcrumbPath || `#${tItem.name}`}
                    </option>
                  ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs text-text-muted">{t('tagModal.avatarLabel')}</label>
                {editThumbnailFileId !== null && (
                  <button
                    type="button"
                    onClick={() => setEditThumbnailFileId(null)}
                    className="text-[11px] text-rose-400 hover:text-rose-300 hover:underline cursor-pointer"
                  >
                    {t('tagModal.resetToDot')}
                  </button>
                )}
              </div>

              {isLoadingCandidates ? (
                <div className="p-3 text-center text-xs text-text-muted bg-bg-sunken rounded-lg border border-border-default">
                  {t('tagModal.loadingCandidates')}
                </div>
              ) : tagCandidates.length > 0 ? (
                <div className="space-y-1">
                  <div className="text-[10px] text-text-muted tabular-nums-ui">
                    {t('tagModal.selectAvatarHint', {
                      current: editThumbnailFileId ? `#${editThumbnailFileId}` : t('tagModal.colorDot'),
                    })}
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto py-1 px-1 bg-bg-sunken rounded-lg border border-border-default max-h-20 scrollbar-thin">
                    {tagCandidates.map((c) => {
                      const isSelected = editThumbnailFileId === c.id;
                      return (
                        <div
                          key={c.id}
                          onClick={() => setEditThumbnailFileId(isSelected ? null : c.id)}
                          className={`relative shrink-0 w-12 h-12 rounded-lg overflow-hidden border cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                            isSelected
                              ? 'ring-2 ring-blue-400 border-white scale-105 shadow-md'
                              : 'border-border-default opacity-70 hover:opacity-100 hover:border-border-strong'
                          }`}
                          title={
                            isSelected
                              ? t('tagModal.unselectAvatarTitle')
                              : t('tagModal.setAvatarTitle', { id: c.id })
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
                        <span>{t('tagModal.cropAvatar')}</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="p-2 text-center text-[11px] text-text-muted bg-bg-sunken rounded-lg border border-border-default">
                  {t('tagModal.noTaggedImages')}
                </div>
              )}
            </div>

            <div className="space-y-1">
              <label className="text-xs text-text-muted">{t('tagModal.colorLabel')}</label>
              <div className="pt-1">
                <TagColorPicker value={editColor} onChange={setEditColor} size="md" />
              </div>
            </div>

            <div className="pt-2 border-t border-border-subtle">
              <label className="flex items-start gap-2.5 p-2 rounded-lg bg-bg-sunken/80 border border-border-subtle hover:border-border-default cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={editIsCategory}
                  onChange={(e) => setEditIsCategory(e.target.checked)}
                  className="mt-0.5 rounded border-border-input text-accent-solid focus:ring-accent-solid bg-bg-sunken w-4 h-4 cursor-pointer"
                />
                <div className="text-xs">
                  <span className="font-semibold text-text-primary flex items-center gap-1.5">
                    <ChevronRight className="w-3.5 h-3.5 text-blue-400" />
                    {t('tagModal.isCategoryTitle')}
                  </span>
                  <p className="text-[10px] text-text-muted mt-0.5 leading-snug">
                    {t('tagModal.isCategoryDesc')}
                  </p>
                </div>
              </label>

              <label className="mt-2 flex items-start gap-2.5 p-2 rounded-lg bg-bg-sunken/80 border border-border-subtle hover:border-rose-500/40 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={editIsExclusive}
                  onChange={(e) => setEditIsExclusive(e.target.checked)}
                  className="mt-0.5 rounded border-border-input text-rose-500 focus:ring-rose-500 bg-bg-sunken w-4 h-4 cursor-pointer"
                />
                <div className="text-xs">
                  <span className="font-semibold text-text-primary flex items-center gap-1.5">
                    {t('tagModal.isExclusiveTitle')}
                  </span>
                  <p className="text-[10px] text-text-muted mt-0.5 leading-snug">
                    {t('tagModal.isExclusiveDesc')}
                  </p>
                </div>
              </label>
            </div>

            <div className="pt-2 border-t border-border-subtle space-y-2">
              <div className="text-[11px] font-semibold text-violet-300">
                {t('tagModal.taxonomyHeader')}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[10px] text-text-muted">{t('tagModal.facetLabel')}</label>
                  <select
                    value={editFacetRole}
                    onChange={(e) => setEditFacetRole(e.target.value as TagFacetRole | '')}
                    className="w-full bg-bg-sunken border border-border-input rounded-lg px-2 py-1 text-[11px] text-text-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                  >
                    {facetRoleOptions.map((opt) => (
                      <option key={opt.value || 'inherit'} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] text-text-muted">{t('tagModal.scopeLabel')}</label>
                  <select
                    value={editMediaScope}
                    onChange={(e) => setEditMediaScope(e.target.value)}
                    className="w-full bg-bg-sunken border border-border-input rounded-lg px-2 py-1 text-[11px] text-text-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                  >
                    {mediaScopePresets.map((opt) => (
                      <option key={opt.value || 'inherit'} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] text-text-muted">{t('tagModal.domainLabel')}</label>
                <select
                  value={editMediaDomain}
                  onChange={(e) => setEditMediaDomain(e.target.value as MediaDomain | '')}
                  className="w-full bg-bg-sunken border border-border-input rounded-lg px-2 py-1 text-[11px] text-text-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                >
                  {mediaDomainOptions.map((opt) => (
                    <option key={opt.value || 'none'} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[10px] text-text-muted">{t('tagModal.aliasesLabel')}</label>
                <input
                  type="text"
                  value={editAliases}
                  onChange={(e) => setEditAliases(e.target.value)}
                  placeholder={t('tagModal.aliasesPlaceholder')}
                  className="w-full px-2.5 py-1 text-[11px] rounded-lg bg-bg-sunken border border-border-input text-text-primary"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] text-text-muted">{t('tagModal.descLabel')}</label>
                <input
                  type="text"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  placeholder={t('tagModal.descPlaceholder')}
                  className="w-full px-2.5 py-1 text-[11px] rounded-lg bg-bg-sunken border border-border-input text-text-primary"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-border-subtle space-y-3">
              {/* 子タグの自動ソートルール */}
              <div className="space-y-1">
                <label className="text-xs text-text-secondary flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-medium">
                    <ArrowUpDown className="w-3.5 h-3.5 text-blue-400" />
                    {t('tagModal.sortRuleLabel')}
                  </span>
                  <span className="text-[10px] text-text-muted">{t('tagModal.sortRuleNote')}</span>
                </label>
                <select
                  value={editSortRule}
                  onChange={(e) => setEditSortRule(e.target.value as TagSortRule)}
                  className="w-full bg-bg-sunken border border-border-input rounded-lg px-2.5 py-1.5 text-xs text-text-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid-hover"
                >
                  <option value="manual">{t('tagModal.sortOpt.manual')}</option>
                  <option value="name-asc">{t('tagModal.sortOpt.nameAsc')}</option>
                  <option value="name-desc">{t('tagModal.sortOpt.nameDesc')}</option>
                  <option value="count-desc">{t('tagModal.sortOpt.countDesc')}</option>
                  <option value="count-asc">{t('tagModal.sortOpt.countAsc')}</option>
                </select>
              </div>

              {/* 例外的な位置固定 */}
              <div className="space-y-1">
                <label className="text-xs text-text-secondary flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-medium">
                    <Pin className="w-3.5 h-3.5 text-amber-400" />
                    {t('tagModal.pinPosLabel')}
                  </span>
                  <span className="text-[10px] text-text-muted">{t('tagModal.pinPosNote')}</span>
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    aria-pressed={editPinPosition === 'none'}
                    onClick={() => setEditPinPosition('none')}
                    className={`px-2 py-1.5 text-xs rounded-lg border font-medium transition-colors ${
                      editPinPosition === 'none'
                        ? 'bg-accent-subtle border-accent-border text-accent-text'
                        : 'bg-bg-sunken border-border-default text-text-muted hover:text-text-primary'
                    }`}
                  >
                    {t('tagModal.pinNormal')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={editPinPosition === 'top'}
                    onClick={() => setEditPinPosition('top')}
                    className={`px-2 py-1.5 text-xs rounded-lg border font-medium flex items-center justify-center gap-1 transition-colors ${
                      editPinPosition === 'top'
                        ? 'bg-amber-500/20 border-amber-500 text-amber-300'
                        : 'bg-bg-sunken border-border-default text-text-muted hover:text-text-primary'
                    }`}
                  >
                    <Pin className="w-3 h-3 text-amber-400" />
                    {t('tagModal.pinTop')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={editPinPosition === 'bottom'}
                    onClick={() => setEditPinPosition('bottom')}
                    className={`px-2 py-1.5 text-xs rounded-lg border font-medium flex items-center justify-center gap-1 transition-colors ${
                      editPinPosition === 'bottom'
                        ? 'bg-purple-500/20 border-purple-500 text-purple-300'
                        : 'bg-bg-sunken border-border-default text-text-muted hover:text-text-primary'
                    }`}
                  >
                    <Anchor className="w-3 h-3 text-purple-400" />
                    {t('tagModal.pinBottom')}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-border-subtle">
              <button
                type="button"
                onClick={() => onRequestDeleteFromEdit(editingTag)}
                className="px-3 py-1.5 rounded-lg bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 text-xs font-medium cursor-pointer"
              >
                {t('tagModal.deleteButton')}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onCloseEdit}
                  className="px-3 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-secondary text-xs transition-colors"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-medium transition-colors"
                >
                  {t('common.save')}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* タグ削除確認モーダル（誤削除防止ガード） */}
      {confirmDeleteTag && (
        <div
          className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-fade-in"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCloseDelete();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sidebar-tag-delete-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-bg-raised border border-border-strong rounded-2xl shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/15 text-rose-400 shrink-0 border border-rose-500/30">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 id="sidebar-tag-delete-title" className="text-sm font-bold text-text-primary">
                  {t('tagModal.deleteConfirmTitle')}
                </h3>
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
                      ({t('tagMenu.count', { count: confirmDeleteTag.direct_count })})
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="p-3 bg-bg-sunken rounded-xl border border-border-default space-y-1.5 text-xs text-text-secondary leading-relaxed">
              <p>{t('tagModal.deleteConfirmBody')}</p>
              <p className="text-[11px] text-amber-400/90 flex items-center gap-1">
                <span>{t('tagModal.deleteConfirmSafe')}</span>
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border-subtle">
              <button
                type="button"
                onClick={onCloseDelete}
                className="px-4 py-2 text-xs font-medium text-text-secondary hover:text-text-primary rounded-lg hover:bg-bg-raised-hover transition-colors cursor-pointer"
              >
                {t('common.cancel')}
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
                <span>{t('tagModal.deleteConfirmAction')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
});
