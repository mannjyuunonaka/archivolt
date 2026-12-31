import React, { useMemo } from 'react';
import {
  X,
  Search,
  CheckCircle2,
  Star,
  ChevronRight,
  ChevronDown,
  FolderOpen,
  ExternalLink,
  RotateCcw,
  Plus,
  ChevronLeft,
  ArrowLeft,
  Check,
} from 'lucide-react';
import type { MediaFileItem, TagTreeNode } from '../../../types.ts';
import { getColorVisibilityClass } from '../../../constants/tagColors.ts';
import { useI18n } from '../../../i18n/index.ts';
import type {
  AiHubReviewTagTarget,
  AiReviewItem,
  AiReviewLevel,
} from './types.ts';
import {
  filterTagTreeByName,
  formatConflictPairText,
  getReviewBadgeState,
  getReviewThumbUrl,
} from './aiHubHelpers.ts';

export interface AiHubReviewDetailViewProps {
  item: AiReviewItem;
  itemIndex: number;
  totalItems: number;
  prevItemId: number | null;
  nextItemId: number | null;
  fullTree: TagTreeNode[];
  parentIds: ReadonlySet<number>;
  detailTagSearch: string;
  onDetailTagSearchChange: (value: string) => void;
  detailExpandedIds: ReadonlySet<number>;
  onToggleDetailExpand: (id: number) => void;
  onExpandAllDetail: () => void;
  onCollapseAllDetail: () => void;
  markingFileId: number | null;
  taggingBusyKey: string | null;
  onBackToList: () => void;
  onSelectReviewFileId: (fileId: number) => void;
  onMarkReview: (fileId: number, level: AiReviewLevel, advanceNext?: boolean) => Promise<void>;
  onToggleTagOnReviewItem: (
    fileId: number,
    tag: AiHubReviewTagTarget,
    hasTag: boolean
  ) => Promise<void>;
  onOpenFileInLightbox?: (file: MediaFileItem) => void;
}

export const AiHubReviewDetailView: React.FC<AiHubReviewDetailViewProps> = React.memo(({
  item,
  itemIndex,
  totalItems,
  prevItemId,
  nextItemId,
  fullTree,
  parentIds,
  detailTagSearch,
  onDetailTagSearchChange,
  detailExpandedIds,
  onToggleDetailExpand,
  onExpandAllDetail,
  onCollapseAllDetail,
  markingFileId,
  taggingBusyKey,
  onBackToList,
  onSelectReviewFileId,
  onMarkReview,
  onToggleTagOnReviewItem,
  onOpenFileInLightbox,
}) => {
  const { t } = useI18n();
  const badgeState = getReviewBadgeState(item.ai_review_level);

  const visibleDetailTree = useMemo(
    () => filterTagTreeByName(fullTree, detailTagSearch.trim().toLowerCase()),
    [fullTree, detailTagSearch]
  );

  const attachedIds = useMemo(
    () => new Set(item.tags.map((tagItem) => tagItem.id)),
    [item.tags]
  );

  const renderDetailTagRow = (node: TagTreeNode): React.ReactNode => {
    const hasChildren = node.children.length > 0 || parentIds.has(node.id);
    const isCategoryFolder = Boolean(node.is_category);
    const isExclusive = Boolean(node.is_exclusive);
    const isExpanded = Boolean(detailTagSearch.trim()) || detailExpandedIds.has(node.id);
    const isAttached = attachedIds.has(node.id);
    const isBusy = taggingBusyKey === `${item.id}-${node.id}`;

    return (
      <div key={node.id}>
        <div
          className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs transition-colors ${
            isAttached
              ? 'bg-accent-subtle border border-accent-border'
              : 'hover:bg-bg-raised/70 border border-transparent'
          }`}
          style={{ paddingLeft: `${node.depth * 14 + 6}px` }}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => onToggleDetailExpand(node.id)}
                aria-label={
                  isExpanded
                    ? t('aiPanel.collapseTagAria', { name: node.name })
                    : t('aiPanel.expandTagAria', { name: node.name })
                }
                className="p-0.5 rounded hover:bg-white/10 shrink-0 cursor-pointer"
              >
                {isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" style={{ color: node.color || '#3b82f6' }} />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" style={{ color: node.color || '#3b82f6' }} />
                )}
              </button>
            ) : (
              <span className="w-4.5 shrink-0" />
            )}

            <button
              type="button"
              disabled={isCategoryFolder || isBusy}
              onClick={() => {
                if (!isCategoryFolder) {
                  void onToggleTagOnReviewItem(item.id, node, isAttached);
                }
              }}
              className={`flex items-center gap-1.5 min-w-0 flex-1 text-left ${
                isCategoryFolder ? 'cursor-default' : 'cursor-pointer'
              }`}
            >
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
                    : isAttached
                      ? 'font-semibold text-accent-text'
                      : 'font-medium text-text-secondary'
                }`}
              >
                {node.name}
              </span>

              {isExclusive && (
                <span className="text-[10px] px-1 py-0.2 rounded bg-amber-500/15 text-amber-200 border border-amber-400/30 shrink-0">
                  {t('aiHub.exclusiveChip')}
                </span>
              )}
            </button>
          </div>

          {!isCategoryFolder && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void onToggleTagOnReviewItem(item.id, node, isAttached)}
              className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 border transition-colors cursor-pointer disabled:opacity-50 ${
                isAttached
                  ? 'bg-accent-solid text-white border-accent-solid'
                  : 'bg-bg-sunken text-text-muted border-border-default hover:text-text-primary hover:border-border-strong'
              }`}
              aria-label={
                isAttached
                  ? t('aiHub.tagRemoveTitle', { name: node.name })
                  : t('aiHub.tagAddTitle', { name: node.name })
              }
              title={
                isAttached
                  ? t('aiHub.tagRemoveTitle', { name: node.name })
                  : t('aiHub.tagAddTitle', { name: node.name })
              }
            >
              {isAttached ? <Check className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
            </button>
          )}
        </div>

        {hasChildren && isExpanded && node.children.length > 0 && (
          <div>{node.children.map((child) => renderDetailTagRow(child))}</div>
        )}
      </div>
    );
  };

  return (
    /* In-modal self-contained review & tagging view (no exit to gallery needed) */
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-bg-sunken border border-border-default">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBackToList}
            className="px-2.5 py-1 rounded-lg text-xs font-medium bg-bg-surface hover:bg-bg-raised text-text-secondary hover:text-text-primary border border-border-default flex items-center gap-1 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{t('aiHub.backToList')}</span>
          </button>
          <span className="text-xs font-mono tabular-nums-ui text-text-muted">
            {itemIndex + 1} / {totalItems}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={prevItemId === null}
            onClick={() => {
              if (prevItemId !== null) onSelectReviewFileId(prevItemId);
            }}
            className="px-2 py-1 rounded-lg text-xs bg-bg-surface hover:bg-bg-raised border border-border-default text-text-secondary hover:text-text-primary flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>{t('aiHub.prev')}</span>
          </button>
          <button
            type="button"
            disabled={nextItemId === null}
            onClick={() => {
              if (nextItemId !== null) onSelectReviewFileId(nextItemId);
            }}
            className="px-2 py-1 rounded-lg text-xs bg-bg-surface hover:bg-bg-raised border border-border-default text-text-secondary hover:text-text-primary flex items-center gap-1 cursor-pointer disabled:opacity-40"
          >
            <span>{t('aiHub.next')}</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          {onOpenFileInLightbox && (
            <button
              type="button"
              onClick={() => onOpenFileInLightbox(item)}
              className="px-2 py-1 rounded-lg text-[11px] bg-bg-surface hover:bg-bg-raised border border-border-default text-text-muted hover:text-text-primary flex items-center gap-1 cursor-pointer"
              title={t('aiHub.openLightboxTitle')}
            >
              <ExternalLink className="w-3 h-3" />
              <span className="hidden sm:inline">{t('aiHub.expand')}</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Left: Image preview + conflicts + current & suggested tags + mark actions */}
        <div className="space-y-3 p-3 rounded-xl bg-bg-sunken border border-border-default flex flex-col">
          <div className="w-full aspect-square max-h-[42dvh] rounded-lg overflow-hidden bg-bg-canvas border border-border-subtle flex items-center justify-center relative">
            <img
              src={getReviewThumbUrl(item)}
              alt={item.filename}
              className="max-w-full max-h-full object-contain"
            />
            {badgeState.isGold && (
              <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-amber-500/90 text-slate-975 text-[10px] font-bold flex items-center gap-1">
                <Star className="w-3 h-3 fill-current" />
                {t('aiHub.goldBadge')}
              </span>
            )}
          </div>

          <div className="space-y-2 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span
                className="text-xs font-semibold text-text-primary truncate"
                title={item.filename}
              >
                {item.filename}
              </span>
              <span className="text-[10px] font-mono tabular-nums-ui text-text-muted shrink-0">
                {t('aiHub.priorityLabel', { score: item.reviewScore.toFixed(2) })}
              </span>
            </div>

            <div className="flex flex-wrap gap-1">
              {item.reasons.map((r, idx) => (
                <span
                  key={idx}
                  className="px-1.5 py-0.5 rounded text-[10px] bg-violet-500/15 text-violet-200 border border-violet-400/30"
                >
                  {r}
                </span>
              ))}
            </div>

            {item.conflictPairs.map((pair, idx) => (
              <div
                key={idx}
                className="text-[10px] text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded px-2 py-1 font-mono tabular-nums-ui"
              >
                {formatConflictPairText(pair)}
              </div>
            ))}

            {/* Currently attached tags (click × to remove) */}
            <div className="space-y-1">
              <div className="text-[10px] font-semibold text-text-muted">
                {t('aiHub.attachedTags', { count: item.tags.length })}
              </div>
              {item.tags.length === 0 ? (
                <div className="text-[11px] text-text-muted">{t('aiHub.noTagsYet')}</div>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {item.tags.map((tagItem) => (
                    <button
                      key={tagItem.id}
                      type="button"
                      disabled={taggingBusyKey === `${item.id}-${tagItem.id}`}
                      onClick={() => void onToggleTagOnReviewItem(item.id, tagItem, true)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-accent-subtle border border-accent-border text-accent-text hover:bg-rose-500/20 hover:border-rose-400/40 hover:text-rose-200 transition-colors cursor-pointer disabled:opacity-50"
                      title={t('aiHub.tagRemoveTitle', { name: tagItem.name })}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: tagItem.color }}
                      />
                      <span>{tagItem.name}</span>
                      <X className="w-2.5 h-2.5 opacity-75" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Suggested tags quick attach */}
            {item.suggestedTags.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] font-semibold text-text-muted">
                  {t('aiHub.suggestedTags')}
                </div>
                <div className="flex flex-wrap gap-1">
                  {item.suggestedTags.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      disabled={taggingBusyKey === `${item.id}-${st.id}`}
                      onClick={() => void onToggleTagOnReviewItem(item.id, st, false)}
                      className="px-2 py-0.5 rounded-full text-[11px] bg-bg-surface hover:bg-accent-subtle text-text-secondary hover:text-accent-text border border-border-default hover:border-accent-border flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50"
                      title={t('aiHub.tagAddScoreTitle', {
                        name: st.name,
                        score: st.score.toFixed(2),
                      })}
                    >
                      <Plus className="w-3 h-3" />
                      <span>{st.name}</span>
                      <span className="text-[10px] font-mono tabular-nums-ui opacity-70">
                        {st.score.toFixed(2)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Review stamp buttons (auto-advance) */}
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border-subtle">
            <button
              type="button"
              disabled={markingFileId === item.id}
              onClick={() => void onMarkReview(item.id, 1, true)}
              className="flex-1 min-w-[120px] px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{t('aiHub.markReviewedNext')}</span>
            </button>
            <button
              type="button"
              disabled={markingFileId === item.id}
              onClick={() => void onMarkReview(item.id, 2, true)}
              className="flex-1 min-w-[120px] px-3 py-2 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <Star className="w-3.5 h-3.5 fill-current" />
              <span>{t('aiHub.markGoldNext')}</span>
            </button>
            {badgeState.hasReviewMark && (
              <button
                type="button"
                disabled={markingFileId === item.id}
                onClick={() => void onMarkReview(item.id, 0, false)}
                className="px-2.5 py-2 rounded-lg text-xs text-text-secondary hover:text-text-primary bg-bg-surface hover:bg-bg-raised border border-border-default flex items-center gap-1 cursor-pointer disabled:opacity-50"
                title={t('aiHub.unmarkTitle')}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{t('aiHub.unmark')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Right: Sidebar-style full hierarchical tag picker */}
        <div className="space-y-2 p-3 rounded-xl bg-bg-sunken border border-border-default flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-text-primary">
              {t('aiHub.allTagsHeading')}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={onExpandAllDetail}
                className="px-2 py-0.5 rounded text-[10px] bg-bg-surface hover:bg-bg-raised border border-border-default text-text-secondary cursor-pointer"
              >
                {t('aiPanel.expandAll')}
              </button>
              <button
                type="button"
                onClick={onCollapseAllDetail}
                className="px-2 py-0.5 rounded text-[10px] bg-bg-surface hover:bg-bg-raised border border-border-default text-text-secondary cursor-pointer"
              >
                {t('aiHub.collapseShort')}
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={detailTagSearch}
              onChange={(e) => onDetailTagSearchChange(e.target.value)}
              aria-label={t('aiHub.detailTagSearchPlaceholder')}
              placeholder={t('aiHub.detailTagSearchPlaceholder')}
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-bg-surface border border-border-input text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
            />
          </div>

          <div className="flex-1 min-h-[260px] max-h-[52dvh] overflow-y-auto overscroll-y-contain rounded-lg bg-bg-canvas border border-border-subtle p-1.5 space-y-0.5 custom-scrollbar">
            {visibleDetailTree.length === 0 ? (
              <div className="py-8 text-center text-xs text-text-muted">
                {t('aiPanel.noMatchingTags')}
              </div>
            ) : (
              visibleDetailTree.map((node) => renderDetailTagRow(node))
            )}
          </div>
        </div>
      </div>
    </div>
  );
});
