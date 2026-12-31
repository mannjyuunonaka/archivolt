import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  RotateCcw,
  Sparkles,
  Star,
  Tag as TagIcon,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n/index.ts';
import type { TagFacetRole } from '../../types.ts';
import { getFacetRoleLabel, getMediaDomainLabel } from '../../utils/tagTaxonomy.ts';
import { sandboxText } from './sandboxCopy.ts';
import {
  SANDBOX_FACET_ROLES,
  generateMockAiReviewItems,
  type SandboxAiReviewCard,
  type SandboxReviewStatus,
  type SandboxTagSuggestion,
} from './sandboxMockData.ts';

type ReviewFilter = 'all' | SandboxReviewStatus;

function getConfidencePillClass(confidence: number): string {
  if (confidence >= 0.88) {
    return 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300';
  }
  if (confidence >= 0.75) {
    return 'bg-accent-subtle border-accent-border text-accent-text';
  }
  return 'bg-amber-500/15 border-amber-500/40 text-amber-300';
}

export const SandboxAiFeaturesPanel: React.FC = () => {
  const { locale } = useI18n();
  const [cards, setCards] = useState<SandboxAiReviewCard[]>(() => generateMockAiReviewItems());
  const [filter, setFilter] = useState<ReviewFilter>('all');

  const counts = useMemo(() => {
    let pending = 0;
    let reviewed = 0;
    let gold = 0;
    for (const card of cards) {
      if (card.status === 'pending') pending += 1;
      else if (card.status === 'reviewed') reviewed += 1;
      else gold += 1;
    }
    return { all: cards.length, pending, reviewed, gold };
  }, [cards]);

  const visibleCards = useMemo(() => {
    if (filter === 'all') return cards;
    return cards.filter((c) => c.status === filter);
  }, [cards, filter]);

  const missingCountByFacet = useMemo(() => {
    const map = new Map<TagFacetRole, number>();
    for (const role of SANDBOX_FACET_ROLES) {
      map.set(role, 0);
    }
    for (const card of cards) {
      for (const role of card.missingFacets) {
        map.set(role, (map.get(role) ?? 0) + 1);
      }
    }
    return map;
  }, [cards]);

  const handleSetStatus = (cardId: number, status: SandboxReviewStatus) => {
    setCards((prev) =>
      prev.map((card) => (card.id === cardId ? { ...card, status } : card))
    );
  };

  const handleToggleFacetCompletion = (cardId: number, role: TagFacetRole) => {
    setCards((prev) =>
      prev.map((card) => {
        if (card.id !== cardId) return card;
        const isMissing = card.missingFacets.includes(role);
        if (isMissing) {
          return {
            ...card,
            missingFacets: card.missingFacets.filter((r) => r !== role),
            satisfiedFacets: card.satisfiedFacets.includes(role)
              ? card.satisfiedFacets
              : [...card.satisfiedFacets, role],
          };
        }
        return {
          ...card,
          satisfiedFacets: card.satisfiedFacets.filter((r) => r !== role),
          missingFacets: [...card.missingFacets, role],
        };
      })
    );
  };

  const handleAcceptSuggestion = (cardId: number, suggestion: SandboxTagSuggestion) => {
    setCards((prev) =>
      prev.map((card) => {
        if (card.id !== cardId) return card;
        const alreadyApplied = card.appliedTags.some((tag) => tag.name === suggestion.tagName);
        return {
          ...card,
          appliedTags: alreadyApplied
            ? card.appliedTags
            : [...card.appliedTags, { name: suggestion.tagName, color: suggestion.color }],
          suggestions: card.suggestions.filter((s) => s.id !== suggestion.id),
          missingFacets: card.missingFacets.filter((r) => r !== suggestion.facetRole),
          satisfiedFacets: card.satisfiedFacets.includes(suggestion.facetRole)
            ? card.satisfiedFacets
            : [...card.satisfiedFacets, suggestion.facetRole],
        };
      })
    );
  };

  const handleRejectSuggestion = (cardId: number, suggestionId: string) => {
    setCards((prev) =>
      prev.map((card) =>
        card.id === cardId
          ? { ...card, suggestions: card.suggestions.filter((s) => s.id !== suggestionId) }
          : card
      )
    );
  };

  const handleReset = () => {
    setCards(generateMockAiReviewItems());
    setFilter('all');
  };

  const filterButtons: Array<{ id: ReviewFilter; label: string }> = [
    { id: 'all', label: sandboxText('aiFilterAll', locale, { count: counts.all }) },
    { id: 'pending', label: sandboxText('aiFilterPending', locale, { count: counts.pending }) },
    { id: 'reviewed', label: sandboxText('aiFilterReviewed', locale, { count: counts.reviewed }) },
    { id: 'gold', label: sandboxText('aiFilterGold', locale, { count: counts.gold }) },
  ];

  return (
    <div className="flex-1 overflow-y-auto bg-bg-canvas p-4 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-5">
        {/* Top Banner & Queue Filter Controls */}
        <section className="rounded-xl bg-bg-surface border border-border-default p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <Sparkles className="w-4 h-4 text-purple-400 shrink-0" />
                <h2 className="text-sm sm:text-base font-bold text-text-primary tracking-tight">
                  {sandboxText('aiHeaderTitle', locale)}
                </h2>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-bg-raised border border-border-default text-text-secondary tabular-nums-ui">
                  {sandboxText('aiQueueSummary', locale, {
                    pending: counts.pending,
                    reviewed: counts.reviewed,
                    gold: counts.gold,
                  })}
                </span>
              </div>
              <p className="text-xs text-text-muted leading-relaxed">
                {sandboxText('aiHeaderSubtitle', locale)}
              </p>
            </div>

            <button
              type="button"
              onClick={handleReset}
              className="px-3 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover border border-border-default text-xs font-semibold text-text-secondary hover:text-text-primary flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {sandboxText('aiResetQueue', locale)}
            </button>
          </div>

          <div
            role="group"
            aria-label={sandboxText('aiFilterAria', locale)}
            className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap scrollbar-none pb-0.5"
          >
            {filterButtons.map((btn) => {
              const active = filter === btn.id;
              return (
                <button
                  key={btn.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(btn.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer shrink-0 tabular-nums-ui border ${
                    active
                      ? 'bg-accent-solid border-accent-border text-text-primary'
                      : 'bg-bg-sunken border-border-subtle text-text-muted hover:text-text-primary hover:bg-bg-surface-hover'
                  }`}
                >
                  {btn.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* Synthetic Review Queue Cards */}
        {visibleCards.length === 0 ? (
          <div className="rounded-xl bg-bg-surface border border-border-default p-8 text-center text-xs text-text-muted">
            {sandboxText('aiEmptyFiltered', locale)}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {visibleCards.map((card) => {
              const statusPillClass =
                card.status === 'gold'
                  ? 'bg-amber-500/15 border-amber-500/45 text-amber-300'
                  : card.status === 'reviewed'
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-bg-raised border-border-strong text-text-secondary';

              const statusLabel =
                card.status === 'gold'
                  ? sandboxText('aiStatusGold', locale)
                  : card.status === 'reviewed'
                  ? sandboxText('aiStatusReviewed', locale)
                  : sandboxText('aiStatusPending', locale);

              return (
                <article
                  key={card.id}
                  className="rounded-xl bg-bg-surface border border-border-default overflow-hidden flex flex-col"
                >
                  {/* Card Header with Mock SVG Thumbnail */}
                  <div className="p-3.5 border-b border-border-subtle flex items-start gap-3">
                    <img
                      src={card.thumbUrl}
                      alt={card.title}
                      className="w-24 h-18 rounded-lg object-cover border border-border-default shrink-0 bg-bg-sunken"
                    />
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-text-primary truncate">
                          {card.title}
                        </h3>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 inline-flex items-center gap-1 ${statusPillClass}`}
                        >
                          {card.status === 'gold' ? (
                            <Star className="w-3 h-3" />
                          ) : card.status === 'reviewed' ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : null}
                          {statusLabel}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-[11px] text-text-muted tabular-nums-ui flex-wrap">
                        <span className="px-1.5 py-0.5 rounded bg-bg-raised border border-border-subtle text-text-secondary font-medium">
                          {getMediaDomainLabel(card.domain, locale)}
                        </span>
                        <span>{card.dimensions}</span>
                      </div>

                      {/* Review State Transition Buttons */}
                      <div className="flex items-center gap-1.5 pt-1 flex-wrap">
                        <button
                          type="button"
                          onClick={() => handleSetStatus(card.id, 'pending')}
                          aria-pressed={card.status === 'pending'}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer border ${
                            card.status === 'pending'
                              ? 'bg-bg-raised-hover border-border-strong text-text-primary'
                              : 'bg-bg-sunken border-border-subtle text-text-muted hover:text-text-primary hover:bg-bg-raised'
                          }`}
                        >
                          {sandboxText('aiActionPending', locale)}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSetStatus(card.id, 'reviewed')}
                          aria-pressed={card.status === 'reviewed'}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer border flex items-center gap-1 ${
                            card.status === 'reviewed'
                              ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                              : 'bg-bg-sunken border-border-subtle text-text-muted hover:text-emerald-300 hover:bg-bg-raised'
                          }`}
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          {sandboxText('aiActionReviewed', locale)}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSetStatus(card.id, 'gold')}
                          aria-pressed={card.status === 'gold'}
                          className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors cursor-pointer border flex items-center gap-1 ${
                            card.status === 'gold'
                              ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                              : 'bg-bg-sunken border-border-subtle text-text-muted hover:text-amber-300 hover:bg-bg-raised'
                          }`}
                        >
                          <Star className="w-3 h-3" />
                          {sandboxText('aiActionGold', locale)}
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Card Body: Conflict Note, Missing-Facet Guidance, Applied Tags, AI Suggestions */}
                  <div className="p-3.5 space-y-3 flex-1 bg-bg-surface">
                    {card.conflictNote && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/35 text-amber-300 text-[11px] flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>{card.conflictNote[locale]}</span>
                      </div>
                    )}

                    {/* Missing-Facet Guidance Chips */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-text-muted">
                        {sandboxText('aiMissingFacetsLabel', locale)}
                      </div>
                      {card.missingFacets.length === 0 ? (
                        <div className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] font-medium">
                          <Check className="w-3 h-3" />
                          {sandboxText('aiAllFacetsComplete', locale)}
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {card.missingFacets.map((role) => (
                            <button
                              key={role}
                              type="button"
                              onClick={() => handleToggleFacetCompletion(card.id, role)}
                              className="px-2 py-0.5 rounded-full bg-amber-500/12 hover:bg-amber-500/22 border border-amber-500/40 text-amber-300 text-[11px] font-medium transition-colors cursor-pointer"
                            >
                              + {getFacetRoleLabel(role, locale)}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Applied Tags */}
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-semibold text-text-muted flex items-center gap-1">
                        <TagIcon className="w-3 h-3" />
                        {sandboxText('aiAppliedTagsLabel', locale)}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {card.appliedTags.map((tag) => (
                          <span
                            key={tag.name}
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-bg-raised border border-border-default text-[11px] font-medium text-text-primary"
                          >
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: tag.color }}
                            />
                            {tag.name}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* AI Tag Suggestion & Confidence Pills */}
                    <div className="space-y-1.5 pt-1 border-t border-border-subtle">
                      <div className="text-[11px] font-semibold text-text-muted flex items-center gap-1">
                        <Sparkles className="w-3 h-3 text-purple-400" />
                        {sandboxText('aiSuggestionsLabel', locale)}
                      </div>
                      {card.suggestions.length === 0 ? (
                        <p className="text-[11px] text-text-muted">
                          {sandboxText('aiNoPendingSuggestions', locale)}
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {card.suggestions.map((sug) => {
                            const pct = Math.round(sug.confidence * 100);
                            return (
                              <div
                                key={sug.id}
                                className={`inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-full border text-[11px] font-medium ${getConfidencePillClass(
                                  sug.confidence
                                )}`}
                              >
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: sug.color }}
                                />
                                <span>{sug.tagName}</span>
                                <span className="tabular-nums-ui font-semibold opacity-90">
                                  {pct}%
                                </span>
                                <span className="text-[10px] opacity-75 hidden sm:inline">
                                  ({sug.source})
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleAcceptSuggestion(card.id, sug)}
                                  aria-label={sandboxText('aiAcceptSuggestionAria', locale, {
                                    tag: sug.tagName,
                                  })}
                                  className="p-0.5 rounded-full hover:bg-bg-canvas/50 transition-colors cursor-pointer"
                                >
                                  <Check className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRejectSuggestion(card.id, sug.id)}
                                  aria-label={sandboxText('aiRejectSuggestionAria', locale, {
                                    tag: sug.tagName,
                                  })}
                                  className="p-0.5 rounded-full hover:bg-bg-canvas/50 transition-colors cursor-pointer"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Localized Taxonomy Facet Overview Matrix */}
        <section className="rounded-xl bg-bg-surface border border-border-default p-4 space-y-3">
          <div className="space-y-0.5">
            <h3 className="text-sm font-semibold text-text-primary">
              {sandboxText('aiFacetMatrixTitle', locale)}
            </h3>
            <p className="text-xs text-text-muted">
              {sandboxText('aiFacetMatrixHint', locale)}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {SANDBOX_FACET_ROLES.map((role) => {
              const missing = missingCountByFacet.get(role) ?? 0;
              return (
                <div
                  key={role}
                  className="px-3 py-2 rounded-lg bg-bg-sunken border border-border-subtle flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-text-primary truncate">
                      {getFacetRoleLabel(role, locale)}
                    </div>
                    <div className="text-[10px] font-mono text-text-muted truncate">{role}</div>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold shrink-0 tabular-nums-ui border ${
                      missing > 0
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                        : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    }`}
                  >
                    {missing > 0
                      ? sandboxText('aiFacetMissingBadge', locale, { count: missing })
                      : sandboxText('aiFacetCompleteBadge', locale)}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
