import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  Sparkles,
  RefreshCw,
  Plus,
  X,
  Compass,
  Lightbulb,
  ChevronDown,
  ChevronRight,
} from 'lucide-react';
import type {
  AiFacetSuggestionGroup,
  AiMediaContext,
  AiSuggestedTagItem,
  AiTaxonomyGuidance,
  MediaFileItem,
  TagItem,
} from '../../types.ts';
import { getFacetRoleLabel, getMediaDomainLabel } from '../../utils/tagTaxonomy.ts';
import { useI18n } from '../../i18n/index.ts';

interface LightboxFacetGuideSectionProps {
  fileId: number;
  mediaType?: MediaFileItem['media_type'];
  tags: TagItem[];
  attachedTagIds: Set<number>;
  aiSuggestedTags: AiSuggestedTagItem[];
  suggestionsByFacet: AiFacetSuggestionGroup[];
  mediaContext: AiMediaContext | null;
  guidance: AiTaxonomyGuidance | null;
  isLoadingAiSuggestions: boolean;
  onToggleTag: (tagId: number, isCurrentlyActive: boolean) => void;
  onRejectSuggestion: (sug: AiSuggestedTagItem) => void;
  onFocusFacetRoot?: (rootTagId: number) => void;
  onOpenTagContextMenu?: (
    e: React.MouseEvent | { clientX: number; clientY: number },
    tag: { id: number; name: string; color: string; parent_id?: number | null }
  ) => void;
  compact?: boolean;
  fixedSlot?: boolean;
  isCollapsed?: boolean;
  onToggleCollapsed?: () => void;
  isStaleFile?: boolean;
}

export const LightboxFacetGuideSection: React.FC<LightboxFacetGuideSectionProps> = React.memo(
  function LightboxFacetGuideSection({
    fileId,
    mediaType = 'image',
    tags,
    attachedTagIds,
    aiSuggestedTags,
    suggestionsByFacet,
    mediaContext,
    guidance,
    isLoadingAiSuggestions,
    onToggleTag,
    onRejectSuggestion,
    onFocusFacetRoot,
    onOpenTagContextMenu,
    compact = false,
    fixedSlot = false,
    isCollapsed = false,
    onToggleCollapsed,
    isStaleFile = false,
  }) {
    const { t, locale } = useI18n();
    const [dismissedHintKeys, setDismissedHintKeys] = useState<Set<string>>(() => new Set());

    // Reset dismissed hints when navigating to a different image
    useEffect(() => {
      setDismissedHintKeys(new Set());
    }, [fileId]);

    const isImage = mediaType === 'image';
    const suppressContent = fixedSlot && (!isImage || isStaleFile);

    const visibleFlat = suppressContent
      ? []
      : aiSuggestedTags.filter((s) => !attachedTagIds.has(s.id));
    const visibleGroups = suppressContent
      ? []
      : suggestionsByFacet
          .map((g) => ({
            ...g,
            items: g.items.filter((it) => !attachedTagIds.has(it.id)),
          }))
          .filter((g) => g.items.length > 0);

    const effectiveMissing = suppressContent ? [] : (guidance?.missingFacets ?? []);
    const effectiveConflicts = suppressContent ? [] : (guidance?.exclusiveConflicts ?? []);
    const hasMissing = effectiveMissing.length > 0;
    const hasConflicts = effectiveConflicts.length > 0;
    const visibleHints = suppressContent
      ? []
      : (guidance?.softHints ?? []).filter(
          (h) => !dismissedHintKeys.has(`${h.kind}:${h.suggestedTagIds.join(',')}`)
        );
    const hasMediaBadge =
      !suppressContent &&
      Boolean(
        mediaContext &&
          (mediaContext.confirmedDomains.length > 0 ||
            (mediaContext.inferredDomain && mediaContext.inferredConfidence >= 0.05))
      );

    if (
      !fixedSlot &&
      !isLoadingAiSuggestions &&
      visibleFlat.length === 0 &&
      !hasMissing &&
      !hasConflicts &&
      visibleHints.length === 0 &&
      !hasMediaBadge
    ) {
      return null;
    }

    const useGroupedDisplay =
      visibleGroups.length > 1 ||
      (visibleGroups.length === 1 && visibleGroups[0].facetRole !== 'other');

    const renderSuggestionChip = (sug: AiSuggestedTagItem) => {
      const fullTag = tags.find((t) => t.id === sug.id);
      const shortParent = sug.isDuplicateName && sug.parentPath
        ? sug.parentPath.split(' > ').slice(-1)[0]
        : '';
      const label = shortParent ? `${shortParent}/${sug.name}` : sug.name;
      const sourceText =
        sug.sources && sug.sources.length > 0
          ? ` [${sug.sources
              .map((s) =>
                s === 'cross_domain'
                  ? t('facetGuide.sourceCross')
                  : s === 'wd_pmi'
                    ? t('facetGuide.sourceWdPmi')
                    : s === 'wd_dict'
                      ? t('facetGuide.sourceWdDict')
                      : t('facetGuide.sourceSimilar')
              )
              .join('+')}]`
          : '';
      const titleParts = [
        sug.parentPath ? `${sug.parentPath} > ${sug.name}` : `#${sug.name}`,
        t('facetGuide.simStats', {
          hits: sug.hitCount,
          pct: Math.round(sug.maxSimilarity * 100),
          source: sourceText,
        }),
        t('facetGuide.tapToAssign'),
      ];

      return (
        <div
          key={sug.id}
          className="inline-flex items-center rounded-md bg-bg-surface border border-violet-500/40 hover:border-violet-400 overflow-hidden transition-colors"
        >
          <button
            type="button"
            onClick={() => onToggleTag(sug.id, false)}
            onContextMenu={(e) => {
              if (!fullTag || !onOpenTagContextMenu) return;
              e.preventDefault();
              e.stopPropagation();
              onOpenTagContextMenu(e, fullTag);
            }}
            title={titleParts.join(' — ')}
            className="pl-2 pr-1 py-0.5 text-[11px] font-medium hover:bg-violet-600/30 text-violet-100 flex items-center gap-1 transition-colors active:scale-95 cursor-pointer"
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: sug.color }}
            />
            <span className="truncate max-w-[140px]">#{label}</span>
            <span className="text-[9px] font-mono tabular-nums-ui px-1 rounded bg-violet-500/20 text-violet-200">
              {sug.hitCount}
            </span>
            <Plus className="w-2.5 h-2.5 text-violet-300 shrink-0" />
          </button>
          <button
            type="button"
            aria-label={t('facetGuide.rejectAria', { name: sug.name })}
            title={t('facetGuide.rejectTitle')}
            onClick={(e) => {
              e.stopPropagation();
              onRejectSuggestion(sug);
            }}
            className="px-1 py-0.5 text-violet-300/70 hover:text-rose-300 hover:bg-rose-500/20 border-l border-violet-500/25 transition-colors cursor-pointer"
          >
            <X className="w-2.5 h-2.5" />
          </button>
        </div>
      );
    };

    const suggestionCount = visibleFlat.length;
    const missingCount = effectiveMissing.length;
    const conflictCount = effectiveConflicts.length;
    const showLoadingSpinner = isImage && (isStaleFile || isLoadingAiSuggestions);

    const renderGuideDetails = (omitInnerBox: boolean) => {
      const hasAnyContent =
        hasMediaBadge ||
        hasMissing ||
        hasConflicts ||
        visibleHints.length > 0 ||
        visibleFlat.length > 0;

      if (omitInnerBox) {
        if (!isImage) {
          return (
            <div className="h-full flex items-center justify-center text-[11px] text-text-muted text-center px-2">
              {t('facetGuide.notApplicableVideoPdf')}
            </div>
          );
        }
        if (isStaleFile || (isLoadingAiSuggestions && !hasAnyContent)) {
          return (
            <div className="h-full flex items-center justify-center gap-1.5 text-[11px] text-violet-300/80">
              <RefreshCw className="w-3 h-3 animate-spin text-violet-400 shrink-0" />
              <span>{t('facetGuide.analyzing')}</span>
            </div>
          );
        }
        if (!hasAnyContent) {
          return (
            <div className="h-full flex items-center justify-center text-[11px] text-text-muted text-center px-2">
              {t('facetGuide.empty')}
            </div>
          );
        }
      }

      return (
        <>
          {/* 1. Missing facets quick-jump strip + detected media badge */}
          {(hasMediaBadge || hasMissing) && (
            <div className="flex items-center gap-1 overflow-x-auto flex-nowrap scrollbar-none pb-0.5">
              {hasMediaBadge && mediaContext && (
                <span
                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold shrink-0 border ${
                    mediaContext.confirmedDomains.length > 0
                      ? 'bg-emerald-500/15 text-emerald-200 border-emerald-400/35'
                      : 'bg-sky-500/15 text-sky-200 border-sky-400/35 border-dashed'
                  }`}
                  title={
                    mediaContext.confirmedDomains.length > 0
                      ? t('facetGuide.confirmedDomainTitle')
                      : t('facetGuide.inferredDomainTitle', {
                          pct: (mediaContext.inferredConfidence * 100).toFixed(0),
                        })
                  }
                >
                  {mediaContext.confirmedDomains.length > 0
                    ? mediaContext.confirmedDomains.map((d) => getMediaDomainLabel(d, locale)).join(locale === 'ja' ? '・' : ' / ')
                    : t('facetGuide.inferredBadge', {
                        domain: mediaContext.inferredDomain
                          ? getMediaDomainLabel(mediaContext.inferredDomain, locale)
                          : '',
                      })}
                </span>
              )}
              {effectiveMissing.map((mf) => {
                const facetLabel = getFacetRoleLabel(mf.facetRole, locale) || mf.label;
                return (
                  <button
                    key={mf.facetRole}
                    type="button"
                    onClick={() => {
                      if (mf.rootTagId !== null && onFocusFacetRoot) {
                        onFocusFacetRoot(mf.rootTagId);
                      }
                    }}
                    title={`${t('facetGuide.missingFacetTitle', { label: facetLabel })}${mf.rootTagId ? t('facetGuide.missingFacetJumpHint') : ''}`}
                    className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-bg-sunken hover:bg-bg-raised text-text-secondary hover:text-text-primary border border-dashed border-border-strong shrink-0 flex items-center gap-0.5 cursor-pointer transition-colors"
                  >
                    <Compass className="w-2.5 h-2.5 text-text-muted" />
                    <span>{t('facetGuide.missingPrefix', { label: facetLabel })}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* 2. Non-destructive exclusive conflicts guide */}
          {hasConflicts &&
            effectiveConflicts.map((conflict) => (
              <div
                key={conflict.exclusiveRootId}
                className="p-2 rounded-lg bg-amber-500/12 border border-amber-400/35 space-y-1"
              >
                <div className="flex items-center gap-1 text-[10px] font-semibold text-amber-200">
                  <AlertTriangle className="w-3 h-3 text-amber-300 shrink-0" />
                  <span className="truncate">{t('facetGuide.exclusiveConflictHeading', { name: conflict.exclusiveRootName })}</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {conflict.conflictingTags.map((ct) => (
                    <button
                      key={ct.id}
                      type="button"
                      onClick={() => onToggleTag(ct.id, true)}
                      title={`${ct.parentPath ? `${ct.parentPath} > ` : ''}${ct.name}${t('facetGuide.tapToRemove')}`}
                      className="px-1.5 py-0.5 rounded text-[10px] bg-bg-surface hover:bg-rose-500/25 text-amber-100 hover:text-rose-200 border border-amber-400/30 flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: ct.color }}
                      />
                      <span className="truncate max-w-[120px]">#{ct.name}</span>
                      <X className="w-2.5 h-2.5 opacity-80" />
                    </button>
                  ))}
                </div>
              </div>
            ))}

          {/* 3. Non-destructive soft hints */}
          {visibleHints.map((hint) => {
            const hintKey = `${hint.kind}:${hint.suggestedTagIds.join(',')}`;
            return (
              <div
                key={hintKey}
                className="p-2 rounded-lg bg-sky-500/10 border border-sky-400/30 space-y-1"
              >
                <div className="flex items-start justify-between gap-1.5">
                  <span className="text-[10px] text-sky-200 flex items-start gap-1 leading-snug">
                    <Lightbulb className="w-3 h-3 text-sky-300 shrink-0 mt-0.5" />
                    <span>{hint.message}</span>
                  </span>
                  <button
                    type="button"
                    aria-label={t('facetGuide.dismissHintAria')}
                    onClick={() =>
                      setDismissedHintKeys((prev) => {
                        const next = new Set(prev);
                        next.add(hintKey);
                        return next;
                      })
                    }
                    className="text-sky-300/70 hover:text-sky-100 p-0.5 cursor-pointer shrink-0"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
                {hint.suggestedTags.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {hint.suggestedTags.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => onToggleTag(st.id, false)}
                        title={`${st.parentPath ? `${st.parentPath} > ` : ''}${st.name}${t('facetGuide.tapToAdd')}`}
                        className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-bg-surface hover:bg-sky-500/25 text-sky-100 border border-sky-400/35 flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: st.color }}
                        />
                        <span>+#{st.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {/* 4. AI recommended tags */}
          {omitInnerBox ? (
            visibleFlat.length > 0 &&
            (useGroupedDisplay ? (
              <div className="space-y-1.5">
                {visibleGroups.map((group) => (
                  <div key={group.facetRole} className="space-y-0.5">
                    <div className="text-[10px] font-semibold text-violet-300/80">
                      {group.label}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {group.items.map(renderSuggestionChip)}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="flex flex-wrap gap-1 pt-0.5">
                {visibleFlat.map(renderSuggestionChip)}
              </div>
            ))
          ) : (
            (isLoadingAiSuggestions || visibleFlat.length > 0) && (
              <div className="p-2 rounded-xl bg-violet-950/20 border border-violet-500/30 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[11px] font-semibold text-violet-300 flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-violet-400" />
                    <span>{t('facetGuide.recommendedHeading')}</span>
                  </div>
                  {isLoadingAiSuggestions ? (
                    <RefreshCw className="w-3 h-3 animate-spin text-violet-400" />
                  ) : (
                    <span className="text-[10px] text-violet-300/70">{t('facetGuide.oneTapAssign')}</span>
                  )}
                </div>

                {useGroupedDisplay ? (
                  <div
                    className={`space-y-1.5 overflow-y-auto overscroll-y-contain ${
                      compact ? 'max-h-36' : 'max-h-28'
                    }`}
                  >
                    {visibleGroups.map((group) => (
                      <div key={group.facetRole} className="space-y-0.5">
                        <div className="text-[10px] font-semibold text-violet-300/80">
                          {group.label}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {group.items.map(renderSuggestionChip)}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : visibleFlat.length > 0 ? (
                  <div
                    className={`flex flex-wrap gap-1 overflow-y-auto overscroll-y-contain pt-0.5 ${
                      compact ? 'max-h-28' : 'max-h-20'
                    }`}
                  >
                    {visibleFlat.map(renderSuggestionChip)}
                  </div>
                ) : null}
              </div>
            )
          )}
        </>
      );
    };

    if (fixedSlot) {
      if (isCollapsed) {
        return (
          <button
            type="button"
            aria-expanded={false}
            onClick={onToggleCollapsed}
            title={t('facetGuide.expandTitle')}
            className="w-full h-8 px-2.5 rounded-xl bg-bg-sunken/90 border border-violet-500/25 hover:border-violet-400/45 flex items-center justify-between gap-2 overflow-hidden shrink-0 cursor-pointer transition-colors"
          >
            <span className="flex items-center gap-1.5 min-w-0 text-[11px] font-semibold text-violet-300">
              <Sparkles className="w-3 h-3 text-violet-400 shrink-0" />
              <span className="truncate">{t('facetGuide.collapsedHeading')}</span>
            </span>
            <span className="flex items-center gap-1 shrink-0 whitespace-nowrap">
              {showLoadingSpinner && (
                <RefreshCw className="w-3 h-3 animate-spin text-violet-400 shrink-0" />
              )}
              {!isImage ? (
                <span className="px-1.5 py-0.5 rounded text-[10px] bg-bg-raised text-text-muted">
                  {t('facetGuide.notApplicableShort')}
                </span>
              ) : (
                <>
                  {conflictCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold tabular-nums-ui bg-amber-500/20 text-amber-200 border border-amber-400/35">
                      {t('facetGuide.conflictCount', { count: conflictCount })}
                    </span>
                  )}
                  {suggestionCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold tabular-nums-ui bg-violet-500/20 text-violet-200 border border-violet-400/35">
                      {t('facetGuide.suggestionCount', { count: suggestionCount })}
                    </span>
                  )}
                  {missingCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-medium tabular-nums-ui bg-bg-raised text-text-secondary border border-border-default">
                      {t('facetGuide.missingCount', { count: missingCount })}
                    </span>
                  )}
                </>
              )}
              <ChevronRight className="w-3.5 h-3.5 text-text-muted shrink-0" />
            </span>
          </button>
        );
      }

      return (
        <div
          className={`shrink-0 flex flex-col overflow-hidden rounded-xl bg-violet-950/20 border border-violet-500/30 ${
            compact ? 'h-[124px]' : 'h-[136px] xl:h-[152px]'
          }`}
        >
          <div className="h-7 px-2.5 border-b border-violet-500/20 flex items-center justify-between gap-2 shrink-0 bg-violet-950/30">
            <button
              type="button"
              aria-expanded={true}
              onClick={onToggleCollapsed}
              title={t('facetGuide.collapseTitle')}
              className="flex items-center justify-between gap-2 w-full h-full min-w-0 cursor-pointer"
            >
              <span className="text-[11px] font-semibold text-violet-300 flex items-center gap-1 min-w-0">
                <Sparkles className="w-3 h-3 text-violet-400 shrink-0" />
                <span className="truncate">{t('facetGuide.expandedHeading')}</span>
              </span>
              <span className="flex items-center gap-1 shrink-0 whitespace-nowrap">
                {showLoadingSpinner ? (
                  <RefreshCw className="w-3 h-3 animate-spin text-violet-400 shrink-0" />
                ) : !isImage ? (
                  <span className="text-[10px] text-text-muted">{t('facetGuide.notApplicableShort')}</span>
                ) : (
                  <>
                    {conflictCount > 0 && (
                      <span className="px-1 rounded text-[9px] font-semibold tabular-nums-ui bg-amber-500/20 text-amber-200">
                        {t('facetGuide.conflictCount', { count: conflictCount })}
                      </span>
                    )}
                    {suggestionCount > 0 && (
                      <span className="px-1 rounded text-[9px] font-semibold tabular-nums-ui bg-violet-500/20 text-violet-200">
                        {t('facetGuide.suggestionCount', { count: suggestionCount })}
                      </span>
                    )}
                  </>
                )}
                <ChevronDown className="w-3.5 h-3.5 text-violet-300/80 shrink-0" />
              </span>
            </button>
          </div>
          <div
            style={{ overflowAnchor: 'none' }}
            className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain p-2 space-y-1.5"
          >
            {renderGuideDetails(true)}
          </div>
        </div>
      );
    }

    return <div className="shrink-0 space-y-1.5">{renderGuideDetails(false)}</div>;
  }
);
