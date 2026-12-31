import React, { useState, useMemo, useCallback } from 'react';
import {
  ChevronRight,
  ChevronDown,
  FolderOpen,
  Search,
  Layers,
  Tag as TagIcon,
  Wand2,
} from 'lucide-react';
import type {
  MediaDomain,
  TagFacetRole,
  TagItem,
  TagTreeNode,
} from '../../../types.ts';
import {
  getFacetRoleLabel,
  getFacetRoleOptions,
  getMediaDomainLabel,
  getMediaDomainOptions,
  getMediaScopePresets,
  formatMediaScopeLabel,
  type ClientTagTaxonomy,
} from '../../../utils/tagTaxonomy.ts';
import { getColorVisibilityClass } from '../../../constants/tagColors.ts';
import { useI18n } from '../../../i18n/index.ts';
import type { TaxonomyFieldPatch, TaxonomySuggestionItem } from './types.ts';
import { filterTagTree } from './aiSettingsHelpers.ts';

export interface TaxonomyTreeSectionProps {
  fullTree: TagTreeNode[];
  parentTagIds: Set<number>;
  exclusiveCount: number;
  clientTaxonomy: ClientTagTaxonomy;
  taxSuggestions: TaxonomySuggestionItem[] | null;
  selectedTaxIds: Set<number>;
  isLoadingTaxSug: boolean;
  isApplyingTaxSug: boolean;
  savingMetaTagId: number | null;
  onPreviewTaxonomySuggestions: () => void;
  onApplyTaxonomySuggestions: () => void;
  onCloseTaxonomySuggestions: () => void;
  onToggleTaxSuggestionSelection: (tagId: number, checked: boolean) => void;
  onUpdateTaxonomyField: (tag: TagItem, patch: TaxonomyFieldPatch) => void;
  onToggleFlag: (tag: TagItem, field: 'is_exclusive' | 'is_category') => void;
  onSaveMeta: (tag: TagItem, aliases: string, description: string) => Promise<boolean>;
}

export const TaxonomyTreeSection: React.FC<TaxonomyTreeSectionProps> = React.memo(({
  fullTree,
  parentTagIds,
  exclusiveCount,
  clientTaxonomy,
  taxSuggestions,
  selectedTaxIds,
  isLoadingTaxSug,
  isApplyingTaxSug,
  savingMetaTagId,
  onPreviewTaxonomySuggestions,
  onApplyTaxonomySuggestions,
  onCloseTaxonomySuggestions,
  onToggleTaxSuggestionSelection,
  onUpdateTaxonomyField,
  onToggleFlag,
  onSaveMeta,
}) => {
  const { t, locale } = useI18n();
  const facetRoleOptions = useMemo(() => getFacetRoleOptions(locale), [locale]);
  const mediaDomainOptions = useMemo(() => getMediaDomainOptions(locale), [locale]);
  const mediaScopePresets = useMemo(() => getMediaScopePresets(locale), [locale]);

  const [tagSearch, setTagSearch] = useState<string>('');
  const [parentOnly, setParentOnly] = useState<boolean>(true);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set());
  const [editingMetaTagId, setEditingMetaTagId] = useState<number | null>(null);
  const [metaDraftAliases, setMetaDraftAliases] = useState<string>('');
  const [metaDraftDescription, setMetaDraftDescription] = useState<string>('');

  const visibleTree = useMemo(() => {
    const searchLower = tagSearch.trim().toLowerCase();
    return filterTagTree(fullTree, searchLower, parentOnly);
  }, [fullTree, tagSearch, parentOnly]);

  const toggleExpand = useCallback((id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleExpandAll = useCallback(() => {
    setExpandedIds(new Set(parentTagIds));
  }, [parentTagIds]);

  const handleCollapseAll = useCallback(() => {
    setExpandedIds(new Set());
  }, []);

  const handleOpenMetaEditor = useCallback(
    (tag: TagItem) => {
      if (editingMetaTagId === tag.id) {
        setEditingMetaTagId(null);
        return;
      }
      setEditingMetaTagId(tag.id);
      setMetaDraftAliases(tag.aliases ?? '');
      setMetaDraftDescription(tag.description ?? '');
    },
    [editingMetaTagId]
  );

  const handleSaveMetaClick = useCallback(
    async (tag: TagItem) => {
      const saved = await onSaveMeta(tag, metaDraftAliases, metaDraftDescription);
      if (saved) {
        setEditingMetaTagId(null);
      }
    },
    [onSaveMeta, metaDraftAliases, metaDraftDescription]
  );

  const renderTagRow = (node: TagTreeNode): React.ReactNode => {
    const hasChildren = node.children.length > 0 || parentTagIds.has(node.id);
    const isCategoryFolder = Boolean(node.is_category);
    const isExclusive = Boolean(node.is_exclusive);
    const isExpanded = Boolean(tagSearch.trim()) || expandedIds.has(node.id);
    const taxMeta = clientTaxonomy.byId.get(node.id);
    const showDomainSelect =
      taxMeta?.effectiveFacetRole === 'medium' || Boolean(node.media_domain);

    return (
      <div key={node.id}>
        <div
          className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs transition-colors hover:bg-bg-raised/70 ${
            isExclusive ? 'bg-amber-500/8' : ''
          }`}
          style={{ paddingLeft: `${node.depth * 14 + 8}px` }}
        >
          {/* Left: Sidebar-style tag visual */}
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleExpand(node.id)}
                aria-label={
                  isExpanded
                    ? t('aiPanel.collapseTagAria', { name: node.name })
                    : t('aiPanel.expandTagAria', { name: node.name })
                }
                className="p-0.5 rounded hover:bg-white/10 shrink-0 cursor-pointer"
              >
                {isExpanded ? (
                  <ChevronDown
                    className="w-3.5 h-3.5"
                    style={{ color: node.color || '#3b82f6' }}
                  />
                ) : (
                  <ChevronRight
                    className="w-3.5 h-3.5"
                    style={{ color: node.color || '#3b82f6' }}
                  />
                )}
              </button>
            ) : (
              <span className="w-4.5 shrink-0" />
            )}

            {isCategoryFolder ? (
              <span className="w-5 h-5 rounded-md shrink-0 flex items-center justify-center bg-amber-500/15 border border-amber-500/35">
                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
              </span>
            ) : node.thumbnail_url ? (
              <span
                className="w-5 h-5 rounded-full shrink-0 flex items-center justify-center p-[1.5px] shadow-xs"
                style={{ backgroundColor: node.color }}
              >
                <img
                  src={node.thumbnail_url}
                  alt={node.name}
                  className="w-full h-full rounded-full object-cover bg-bg-surface"
                  loading="lazy"
                />
              </span>
            ) : (
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 shadow-xs ${getColorVisibilityClass(
                  node.color
                )}`}
                style={{ backgroundColor: node.color }}
              />
            )}

            <span
              className={`truncate ${
                isCategoryFolder
                  ? 'font-bold text-text-primary'
                  : hasChildren
                  ? 'font-semibold text-text-primary'
                  : 'font-medium text-text-secondary'
              }`}
              title={node.name}
            >
              {node.name}
            </span>

            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-bg-sunken text-text-muted border border-border-subtle font-mono tabular-nums-ui shrink-0">
              {node.recursive_count ?? node.direct_count ?? 0}
            </span>
          </div>

          {/* Right: Facet / Scope / Domain / Exclusive / Category / AI Meta toggles */}
          <div className="flex flex-wrap items-center justify-end gap-1 shrink-0">
            <select
              aria-label={t('aiPanel.facetSelectAria', { name: node.name })}
              value={node.facet_role ?? ''}
              onChange={(e) =>
                onUpdateTaxonomyField(node, {
                  facet_role: e.target.value as TagFacetRole | '',
                })
              }
              title={
                taxMeta?.facetInherited && taxMeta.effectiveFacetRole
                  ? t('aiPanel.facetInheritedTitle', {
                      role: getFacetRoleLabel(taxMeta.effectiveFacetRole, locale),
                    })
                  : t('aiPanel.facetSelectTitle')
              }
              className={`px-1.5 py-0.5 rounded-md text-[10px] border bg-bg-sunken focus:outline-none focus-visible:ring-1 focus-visible:ring-violet-500 cursor-pointer ${
                node.facet_role
                  ? 'border-violet-400/45 text-violet-200'
                  : taxMeta?.facetInherited
                    ? 'border-border-subtle text-text-muted'
                    : 'border-border-subtle text-text-muted'
              }`}
            >
              {facetRoleOptions.map((opt) => (
                <option key={opt.value || 'inherit'} value={opt.value}>
                  {opt.value === '' && taxMeta?.facetInherited
                    ? t('aiPanel.inheritPrefix', {
                        label:
                          facetRoleOptions.find((o) => o.value === taxMeta.effectiveFacetRole)
                            ?.label ?? '',
                      })
                    : opt.label}
                </option>
              ))}
            </select>
            <select
              aria-label={t('aiPanel.scopeSelectAria', { name: node.name })}
              value={node.media_scope ?? ''}
              onChange={(e) =>
                onUpdateTaxonomyField(node, { media_scope: e.target.value })
              }
              title={t('aiPanel.scopeSelectTitle')}
              className={`px-1.5 py-0.5 rounded-md text-[10px] border bg-bg-sunken focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-500 cursor-pointer ${
                node.media_scope && node.media_scope !== 'all'
                  ? 'border-sky-400/45 text-sky-200'
                  : 'border-border-subtle text-text-muted'
              }`}
            >
              {mediaScopePresets.map((opt) => (
                <option key={opt.value || 'inherit'} value={opt.value}>
                  {opt.value === '' && taxMeta?.scopeInherited
                    ? t('aiPanel.inheritPrefix', {
                        label: formatMediaScopeLabel(taxMeta.effectiveMediaScope, locale),
                      })
                    : opt.label}
                </option>
              ))}
            </select>
            {showDomainSelect && (
              <select
                aria-label={t('aiPanel.domainSelectAria', { name: node.name })}
                value={node.media_domain ?? ''}
                onChange={(e) =>
                  onUpdateTaxonomyField(node, {
                    media_domain: e.target.value as MediaDomain | '',
                  })
                }
                title={t('aiPanel.domainSelectTitle')}
                className={`px-1.5 py-0.5 rounded-md text-[10px] border bg-bg-sunken focus:outline-none focus-visible:ring-1 focus-visible:ring-emerald-500 cursor-pointer ${
                  node.media_domain
                    ? 'border-emerald-400/45 text-emerald-200'
                    : 'border-border-subtle text-text-muted'
                }`}
              >
                {mediaDomainOptions.map((opt) => (
                  <option key={opt.value || 'none'} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={() => handleOpenMetaEditor(node)}
              title={t('aiPanel.metaBtnTitle')}
              className={`px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors cursor-pointer ${
                editingMetaTagId === node.id
                  ? 'bg-violet-500/25 text-violet-200 border-violet-400/50'
                  : (node.aliases && node.aliases.trim()) ||
                      (node.description && node.description.trim())
                    ? 'bg-violet-500/15 text-violet-200 border-violet-400/35'
                    : 'bg-bg-sunken text-text-muted border-border-subtle hover:text-text-secondary hover:border-border-default'
              }`}
            >
              {(node.aliases && node.aliases.trim()) ||
              (node.description && node.description.trim())
                ? t('aiPanel.metaBtnFilled')
                : t('aiPanel.metaBtnEmpty')}
            </button>
            {hasChildren && (
              <button
                type="button"
                aria-pressed={isExclusive}
                onClick={() => onToggleFlag(node, 'is_exclusive')}
                title={t('aiPanel.exclusiveBtnTitle')}
                className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer ${
                  isExclusive
                    ? 'bg-amber-500/20 text-amber-200 border-amber-400/50 shadow-xs'
                    : 'bg-bg-sunken text-text-muted border-border-default hover:text-text-primary hover:border-border-strong'
                }`}
              >
                {isExclusive ? t('aiPanel.exclusiveOn') : t('aiPanel.exclusiveOff')}
              </button>
            )}
            <button
              type="button"
              aria-pressed={isCategoryFolder}
              onClick={() => onToggleFlag(node, 'is_category')}
              title={t('aiPanel.categoryBtnTitle')}
              className={`px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors cursor-pointer ${
                isCategoryFolder
                  ? 'bg-sky-500/20 text-sky-200 border-sky-400/50'
                  : 'bg-bg-sunken text-text-muted border-border-subtle hover:text-text-secondary hover:border-border-default'
              }`}
            >
              {isCategoryFolder ? t('aiPanel.categoryOn') : t('aiPanel.categoryOff')}
            </button>
          </div>
        </div>

        {editingMetaTagId === node.id && (
          <div
            className="mt-1 mb-1.5 mr-1 p-2.5 rounded-lg bg-bg-surface border border-violet-500/35 space-y-2"
            style={{ marginLeft: `${node.depth * 14 + 24}px` }}
          >
            <div className="space-y-1">
              <label className="block text-[10px] font-semibold text-text-secondary">
                {t('aiPanel.metaAliasesLabel')}
              </label>
              <input
                type="text"
                value={metaDraftAliases}
                onChange={(e) => setMetaDraftAliases(e.target.value)}
                placeholder={t('aiPanel.metaAliasesPlaceholder')}
                className="w-full px-2.5 py-1.5 rounded-md bg-bg-canvas border border-border-input text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/70"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] font-semibold text-text-secondary">
                {t('aiPanel.metaDescLabel')}
              </label>
              <input
                type="text"
                value={metaDraftDescription}
                onChange={(e) => setMetaDraftDescription(e.target.value)}
                placeholder={t('aiPanel.metaDescPlaceholder')}
                className="w-full px-2.5 py-1.5 rounded-md bg-bg-canvas border border-border-input text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/70"
              />
            </div>
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setEditingMetaTagId(null)}
                className="px-2 py-1 rounded-md text-[11px] text-text-secondary hover:text-text-primary bg-bg-sunken hover:bg-bg-raised border border-border-default cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={savingMetaTagId === node.id}
                onClick={() => void handleSaveMetaClick(node)}
                className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-violet-600 hover:bg-violet-500 text-white cursor-pointer disabled:opacity-50"
              >
                {savingMetaTagId === node.id ? t('common.saving') : t('common.save')}
              </button>
            </div>
          </div>
        )}

        {hasChildren && isExpanded && node.children.length > 0 && (
          <div>{node.children.map((child) => renderTagRow(child))}</div>
        )}
      </div>
    );
  };

  return (
    <section className="space-y-2.5 p-3.5 rounded-xl bg-bg-sunken border border-border-default">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-amber-300" />
          <h3 className="text-xs font-bold text-text-primary">
            {t('aiPanel.taxHeading')}
          </h3>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={isLoadingTaxSug}
            onClick={onPreviewTaxonomySuggestions}
            className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-violet-500/15 hover:bg-violet-500/25 text-violet-200 border border-violet-400/40 flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Wand2 className="w-3 h-3" />
            <span>{isLoadingTaxSug ? t('aiPanel.taxDetecting') : t('aiPanel.taxDetectBtn')}</span>
          </button>
          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-500/20 text-amber-200 border border-amber-400/40 font-mono tabular-nums-ui">
            {t('aiPanel.taxExclusiveCount', { count: exclusiveCount })}
          </span>
        </div>
      </div>

      <p className="text-[11px] text-text-muted leading-relaxed">
        {t('aiPanel.taxDescPre')}
        <strong className="text-violet-200">{t('aiPanel.taxDescFacet')}</strong>
        {t('aiPanel.taxDescMid1')}
        <strong className="text-sky-200">{t('aiPanel.taxDescScope')}</strong>
        {t('aiPanel.taxDescMid2')}
        <strong className="text-emerald-200">{t('aiPanel.taxDescDomain')}</strong>
        {t('aiPanel.taxDescPost')}
      </p>

      {taxSuggestions && taxSuggestions.length > 0 && (
        <div className="p-2.5 rounded-lg bg-bg-surface border border-violet-500/40 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-violet-200">
              {t('aiPanel.taxDetectedTitle', {
                selected: selectedTaxIds.size,
                total: taxSuggestions.length,
              })}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onCloseTaxonomySuggestions}
                className="px-2 py-1 rounded text-[10px] text-text-secondary hover:text-text-primary bg-bg-sunken border border-border-default cursor-pointer"
              >
                {t('common.close')}
              </button>
              <button
                type="button"
                disabled={isApplyingTaxSug || selectedTaxIds.size === 0}
                onClick={onApplyTaxonomySuggestions}
                className="px-2.5 py-1 rounded text-[10px] font-semibold bg-violet-600 hover:bg-violet-500 text-white cursor-pointer disabled:opacity-50"
              >
                {isApplyingTaxSug ? t('aiPanel.taxApplying') : t('aiPanel.taxApplySelected')}
              </button>
            </div>
          </div>
          <div className="max-h-48 overflow-y-auto overscroll-y-contain space-y-1 pr-1 custom-scrollbar">
            {taxSuggestions.map((s) => {
              const checked = selectedTaxIds.has(s.tagId);
              return (
                <label
                  key={`${s.tagId}-${s.reason}`}
                  className="flex items-start gap-2 p-1.5 rounded-md bg-bg-canvas border border-border-subtle text-[11px] cursor-pointer hover:border-violet-400/40"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) => onToggleTaxSuggestionSelection(s.tagId, e.target.checked)}
                    className="mt-0.5 rounded accent-violet-500 cursor-pointer"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-text-primary">
                        {s.parentPath ? `${s.parentPath} > ` : ''}#{s.name}
                      </span>
                      {s.recommended.facet_role && (
                        <span className="px-1.5 py-0.2 rounded bg-violet-500/20 text-violet-200 text-[9px]">
                          {t('aiPanel.taxBadgeFacet', {
                            label: getFacetRoleLabel(s.recommended.facet_role, locale),
                          })}
                        </span>
                      )}
                      {s.recommended.media_scope && (
                        <span className="px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-200 text-[9px]">
                          {t('aiPanel.taxBadgeScope', {
                            label: formatMediaScopeLabel(s.recommended.media_scope, locale),
                          })}
                        </span>
                      )}
                      {s.recommended.media_domain && (
                        <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-200 text-[9px]">
                          {t('aiPanel.taxBadgeDomain', {
                            label: getMediaDomainLabel(s.recommended.media_domain, locale),
                          })}
                        </span>
                      )}
                      {s.recommended.is_exclusive && (
                        <span className="px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-200 text-[9px]">
                          {t('aiPanel.taxBadgeExclusive')}
                        </span>
                      )}
                      {s.recommended.is_category && (
                        <span className="px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-200 text-[9px]">
                          {t('aiPanel.taxBadgeCategory')}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-text-muted">{s.reason}</div>
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[160px]">
          <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={tagSearch}
            onChange={(e) => setTagSearch(e.target.value)}
            aria-label={t('aiPanel.searchPlaceholder')}
            placeholder={t('aiPanel.searchPlaceholder')}
            className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-bg-surface border border-border-input text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
          />
        </div>

        <div className="flex items-center rounded-lg bg-bg-surface border border-border-default p-0.5">
          <button
            type="button"
            onClick={() => setParentOnly(true)}
            className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
              parentOnly
                ? 'bg-accent-solid text-white'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            {t('aiPanel.parentOnly')}
          </button>
          <button
            type="button"
            onClick={() => setParentOnly(false)}
            className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
              !parentOnly
                ? 'bg-accent-solid text-white'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            {t('aiPanel.showAll')}
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handleExpandAll}
            className="px-2 py-1 rounded-md text-[11px] text-text-secondary hover:text-text-primary bg-bg-surface hover:bg-bg-raised border border-border-default cursor-pointer"
          >
            {t('aiPanel.expandAll')}
          </button>
          <button
            type="button"
            onClick={handleCollapseAll}
            className="px-2 py-1 rounded-md text-[11px] text-text-secondary hover:text-text-primary bg-bg-surface hover:bg-bg-raised border border-border-default cursor-pointer"
          >
            {t('aiPanel.collapseAll')}
          </button>
        </div>
      </div>

      {/* Sidebar-style tree list */}
      <div className="max-h-72 overflow-y-auto overscroll-y-contain rounded-lg bg-bg-canvas border border-border-subtle p-1.5 space-y-0.5 custom-scrollbar">
        {visibleTree.length === 0 ? (
          <div className="py-6 text-center text-xs text-text-muted flex flex-col items-center gap-1.5">
            <TagIcon className="w-4 h-4 opacity-60" />
            <span>{t('aiPanel.noMatchingTags')}</span>
          </div>
        ) : (
          visibleTree.map((node) => renderTagRow(node))
        )}
      </div>
    </section>
  );
});
