import React, { useEffect, useRef, useState } from 'react';
import { BookOpen, X, Hash, Sparkles, RotateCcw, Save } from 'lucide-react';
import type { BookMetaSuggestions, MediaFileItem } from '../types.ts';
import { extractVolumeFromFilename, naturalCompare } from '../utils/bookshelf.ts';
import { useI18n } from '../i18n/index.ts';

interface BookMetaModalProps {
  isOpen: boolean;
  files: MediaFileItem[];
  suggestions: BookMetaSuggestions;
  onClose: () => void;
  onSaved: (
    updates: Array<{
      id: number;
      author: string | null;
      source_work: string | null;
      series_name: string | null;
      volume_number: number | null;
    }>,
    nextSuggestions?: BookMetaSuggestions
  ) => void;
}

export const BookMetaModal: React.FC<BookMetaModalProps> = ({
  isOpen,
  files,
  suggestions,
  onClose,
  onSaved,
}) => {
  const { t, locale } = useI18n();
  const [author, setAuthor] = useState('');
  const [sourceWork, setSourceWork] = useState('');
  const [seriesName, setSeriesName] = useState('');
  const [applyAuthor, setApplyAuthor] = useState(false);
  const [applySourceWork, setApplySourceWork] = useState(false);
  const [applySeriesName, setApplySeriesName] = useState(false);
  const [mixedFields, setMixedFields] = useState<{
    author: boolean;
    sourceWork: boolean;
    seriesName: boolean;
  }>({ author: false, sourceWork: false, seriesName: false });
  const [volumes, setVolumes] = useState<Record<number, string>>({});
  const [startSeq, setStartSeq] = useState('1');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current || files.length === 0) return;
    wasOpenRef.current = true;

    const inspectField = (getter: (f: MediaFileItem) => string | null | undefined) => {
      const vals = files.map((f) => (getter(f) || '').trim());
      const distinct = new Set(vals);
      const isMixed = distinct.size > 1;
      const uniformVal = distinct.size === 1 ? vals[0] : '';
      return { isMixed, uniformVal };
    };

    const aInfo = inspectField((f) => f.author);
    const sInfo = inspectField((f) => f.source_work);
    const serInfo = inspectField((f) => f.series_name);
    const isSingle = files.length === 1;

    setAuthor(aInfo.uniformVal);
    setSourceWork(sInfo.uniformVal);
    setSeriesName(serInfo.uniformVal);
    // 複数選択時は意図しない上書き・引きずりを防ぐためデフォルトOFF（入力・明示チェック時のみ上書き）
    setApplyAuthor(isSingle);
    setApplySourceWork(isSingle);
    setApplySeriesName(isSingle);
    setMixedFields({
      author: aInfo.isMixed,
      sourceWork: sInfo.isMixed,
      seriesName: serInfo.isMixed,
    });
    setStartSeq('1');
    setErrorMsg('');

    const volMap: Record<number, string> = {};
    for (const f of files) {
      volMap[f.id] =
        typeof f.volume_number === 'number' && Number.isFinite(f.volume_number)
          ? String(f.volume_number)
          : '';
    }
    setVolumes(volMap);
  }, [isOpen, files]);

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

  if (!isOpen || files.length === 0) return null;

  const sortedFiles = [...files].sort((a, b) =>
    naturalCompare(a.original_name || a.filename, b.original_name || b.filename, locale)
  );

  const handleAssignSequential = () => {
    const start = Number(startSeq);
    const base = Number.isFinite(start) ? start : 1;
    const next: Record<number, string> = {};
    sortedFiles.forEach((f, idx) => {
      next[f.id] = String(base + idx);
    });
    setVolumes(next);
  };

  const handleExtractFromNames = () => {
    const next: Record<number, string> = {};
    for (const f of files) {
      const extracted = extractVolumeFromFilename(f.original_name || f.filename);
      next[f.id] = extracted !== null ? String(extracted) : '';
    }
    setVolumes(next);
  };

  const handleClearVolumes = () => {
    const next: Record<number, string> = {};
    for (const f of files) {
      next[f.id] = '';
    }
    setVolumes(next);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setErrorMsg('');

    try {
      const items = files.map((f) => {
        const rawVol = (volumes[f.id] ?? '').trim();
        const parsedVol = rawVol === '' ? null : Number(rawVol);
        return {
          id: f.id,
          author: applyAuthor ? (author.trim() || null) : (f.author ?? null),
          source_work: applySourceWork ? (sourceWork.trim() || null) : (f.source_work ?? null),
          series_name: applySeriesName ? (seriesName.trim() || null) : (f.series_name ?? null),
          volume_number: parsedVol !== null && Number.isFinite(parsedVol) ? parsedVol : null,
        };
      });

      const res = await fetch('/api/media/batch-book-meta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || t('bookMeta.saveFailed'));
      }
      onSaved(items, data.suggestions);
      onClose();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 select-text"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isSaving) onClose();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="book-meta-title"
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl bg-bg-surface border border-border-default shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-border-subtle bg-bg-sunken flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <BookOpen className="w-5 h-5 text-teal-400" />
            <h3 id="book-meta-title" className="text-sm sm:text-base font-bold text-text-primary tabular-nums-ui">
              {t('bookMeta.title', { count: files.length })}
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

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto overscroll-y-contain flex-1 custom-scrollbar">
          {/* Common Fields: Author / Source Work / Series Name */}
          <div className="space-y-2 p-3.5 rounded-xl bg-bg-sunken border border-border-default">
            {files.length > 1 && (
              <div className="text-[11px] text-text-muted">
                {t('bookMeta.multiHint')}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                {
                  key: 'author' as const,
                  label: t('bookMeta.authorLabel'),
                  listId: 'book-meta-authors',
                  value: author,
                  setValue: setAuthor,
                  apply: applyAuthor,
                  setApply: setApplyAuthor,
                  isMixed: mixedFields.author,
                  defaultPlaceholder: t('bookMeta.authorPlaceholder'),
                  options: suggestions.authors,
                },
                {
                  key: 'sourceWork' as const,
                  label: t('bookMeta.sourceLabel'),
                  listId: 'book-meta-sources',
                  value: sourceWork,
                  setValue: setSourceWork,
                  apply: applySourceWork,
                  setApply: setApplySourceWork,
                  isMixed: mixedFields.sourceWork,
                  defaultPlaceholder: t('bookMeta.sourcePlaceholder'),
                  options: suggestions.sourceWorks,
                },
                {
                  key: 'seriesName' as const,
                  label: t('bookMeta.seriesLabel'),
                  listId: 'book-meta-series',
                  value: seriesName,
                  setValue: setSeriesName,
                  apply: applySeriesName,
                  setApply: setApplySeriesName,
                  isMixed: mixedFields.seriesName,
                  defaultPlaceholder: t('bookMeta.seriesPlaceholder'),
                  options: suggestions.seriesNames,
                },
              ].map((field) => (
                <div key={field.key} className="space-y-1">
                  <label className="flex items-center justify-between text-[11px] font-semibold text-text-secondary cursor-pointer">
                    <span className="flex items-center gap-1.5">
                      <span>{field.label}</span>
                      <span
                        className={`px-1.5 py-0 rounded text-[9px] font-bold ${
                          field.apply
                            ? 'bg-teal-500/20 text-teal-300 border border-teal-500/35'
                            : 'bg-bg-raised text-text-muted border border-border-default'
                        }`}
                      >
                        {field.apply ? t('bookMeta.badgeUpdate') : t('bookMeta.badgeKeep')}
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={field.apply}
                      onChange={(e) => field.setApply(e.target.checked)}
                      title={t('bookMeta.applyFieldTitle', { label: field.label })}
                      className="accent-teal-500"
                    />
                  </label>
                  <input
                    type="text"
                    list={field.listId}
                    value={field.value}
                    onChange={(e) => {
                      field.setValue(e.target.value);
                      if (!field.apply && e.target.value.trim().length > 0) {
                        field.setApply(true);
                      }
                    }}
                    placeholder={
                      field.isMixed && !field.apply
                        ? t('bookMeta.mixedPlaceholder')
                        : field.defaultPlaceholder
                    }
                    className={`w-full px-2.5 py-1.5 rounded-lg bg-bg-canvas border text-xs placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-teal-500 ${
                      field.apply ? 'border-teal-500/60 text-text-primary' : 'border-border-input text-text-secondary'
                    }`}
                  />
                  <datalist id={field.listId}>
                    {field.options.map((s) => (
                      <option key={s.name} value={s.name} />
                    ))}
                  </datalist>
                </div>
              ))}
            </div>
          </div>

          {/* Per-item Volume Editor */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-text-primary flex items-center gap-1.5">
                <Hash className="w-3.5 h-3.5 text-amber-400" />
                <span>{t('bookMeta.volumesHeading')}</span>
              </span>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-text-muted">{t('bookMeta.startLabel')}</span>
                <input
                  type="number"
                  step="any"
                  value={startSeq}
                  onChange={(e) => setStartSeq(e.target.value)}
                  className="w-12 px-1.5 py-1 rounded bg-bg-canvas border border-border-input text-text-primary text-center font-mono tabular-nums-ui"
                />
                <button
                  type="button"
                  onClick={handleAssignSequential}
                  className="px-2.5 py-1 rounded-md bg-teal-600/25 hover:bg-teal-600/40 text-teal-200 border border-teal-500/40 font-semibold cursor-pointer"
                >
                  {t('bookMeta.seqAssignBtn')}
                </button>
                <button
                  type="button"
                  onClick={handleExtractFromNames}
                  className="px-2.5 py-1 rounded-md bg-amber-600/25 hover:bg-amber-600/40 text-amber-200 border border-amber-500/40 font-semibold flex items-center gap-1 cursor-pointer"
                >
                  <Sparkles className="w-3 h-3" />
                  <span>{t('bookMeta.extractBtn')}</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearVolumes}
                  className="px-2 py-1 rounded-md bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary border border-border-default flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{t('upload.clear')}</span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5 max-h-72 overflow-y-auto overscroll-y-contain pr-1 custom-scrollbar">
              {sortedFiles.map((f) => {
                const thumbSrc = f.thumbnail_path
                  ? `/thumbnails/${f.thumbnail_path.replace(/\\/g, '/')}`
                  : f.file_hash
                  ? `/thumbnails/${f.file_hash}.webp`
                  : `/api/media/${f.id}/thumbnail`;
                return (
                  <div
                    key={f.id}
                    className="flex items-center justify-between gap-2.5 p-2 rounded-xl bg-bg-sunken border border-border-default"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <img
                        src={thumbSrc}
                        alt={f.original_name || f.filename}
                        className="w-9 h-12 object-cover rounded border border-border-subtle shrink-0 bg-bg-canvas"
                      />
                      <div className="min-w-0">
                        <div className="text-xs text-text-primary font-medium truncate">
                          {f.original_name || f.filename}
                        </div>
                        <div className="text-[10px] text-text-muted truncate">
                          {[f.author, f.source_work, f.series_name].filter(Boolean).join(' / ') || t('bookMeta.unset')}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] text-text-muted">{t('lightbox.volPrefix')}</span>
                      <input
                        type="number"
                        step="any"
                        placeholder="-"
                        value={volumes[f.id] ?? ''}
                        onChange={(e) =>
                          setVolumes((prev) => ({
                            ...prev,
                            [f.id]: e.target.value,
                          }))
                        }
                        className="w-16 px-2 py-1 rounded-lg bg-bg-canvas border border-border-input text-xs text-text-primary placeholder:text-text-muted text-center font-mono tabular-nums-ui focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-rose-500"
                      />
                      {t('lightbox.volSuffix') && (
                        <span className="text-[11px] text-text-muted">{t('lightbox.volSuffix')}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {errorMsg && <div className="text-xs text-rose-400">{errorMsg}</div>}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-border-subtle flex items-center justify-end gap-2 shrink-0 bg-bg-sunken">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-secondary hover:text-text-primary border border-border-default text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            {t('tagMgr.cancel')}
          </button>
          <button
            type="submit"
            disabled={isSaving}
            className="px-5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{isSaving ? t('bookMeta.saving') : t('bookMeta.saveBtn')}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
