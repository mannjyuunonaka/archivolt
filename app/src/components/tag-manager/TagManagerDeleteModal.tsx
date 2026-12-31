import React, { useEffect } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import type { TagItem } from '../../types.ts';
import { useI18n } from '../../i18n/index.ts';

export interface ConfirmDeleteInfo {
  type: 'single' | 'bulk';
  tag?: TagItem;
  tagIds?: number[];
  count: number;
}

interface TagManagerDeleteModalProps {
  confirmDeleteInfo: ConfirmDeleteInfo | null;
  onClose: () => void;
  onConfirmDeleteSingle: (tag: TagItem) => Promise<void>;
  onConfirmBulkDelete: (tagIds?: number[]) => Promise<void>;
}

export const TagManagerDeleteModal: React.FC<TagManagerDeleteModalProps> = React.memo(({
  confirmDeleteInfo,
  onClose,
  onConfirmDeleteSingle,
  onConfirmBulkDelete,
}) => {
  const { t } = useI18n();

  useEffect(() => {
    if (!confirmDeleteInfo) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [confirmDeleteInfo, onClose]);

  if (!confirmDeleteInfo) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-fade-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="tag-delete-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm bg-bg-surface border border-border-default rounded-2xl shadow-2xl p-5 space-y-4"
      >
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-rose-500/15 text-rose-400 shrink-0 border border-rose-500/30">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 id="tag-delete-modal-title" className="text-sm font-bold text-text-primary tabular-nums-ui">
              {confirmDeleteInfo.type === 'single'
                ? t('tagDelete.singleTitle')
                : t('tagDelete.bulkTitle', { count: confirmDeleteInfo.count })}
            </h3>
            {confirmDeleteInfo.type === 'single' && confirmDeleteInfo.tag && (
              <div className="flex items-center gap-1.5 mt-1 truncate">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: confirmDeleteInfo.tag.color }}
                />
                <span className="text-xs font-semibold text-text-secondary truncate">
                  #{confirmDeleteInfo.tag.name}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className="p-3 bg-bg-sunken rounded-xl border border-border-subtle space-y-1.5 text-xs text-text-muted leading-relaxed">
          <p>
            {confirmDeleteInfo.type === 'single'
              ? t('tagDelete.singleBody')
              : t('tagDelete.bulkBody')}
          </p>
          <p className="text-[11px] text-amber-400/90 flex items-center gap-1">
            <span>{t('tagDelete.note')}</span>
          </p>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-border-subtle">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-text-muted hover:text-text-primary rounded-lg hover:bg-bg-raised transition-colors cursor-pointer"
          >
            {t('tagMgr.cancel')}
          </button>
          <button
            type="button"
            onClick={async () => {
              const info = confirmDeleteInfo;
              onClose();
              if (info.type === 'single' && info.tag) {
                await onConfirmDeleteSingle(info.tag);
              } else if (info.type === 'bulk') {
                await onConfirmBulkDelete(info.tagIds);
              }
            }}
            className="px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-500 rounded-lg shadow-md transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t('tagDelete.confirm')}</span>
          </button>
        </div>
      </div>
    </div>
  );
});
