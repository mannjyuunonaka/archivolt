import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { TagItem } from '../../types.ts';
import { buildTagTree } from '../../utils/tagTree.ts';
import { computeOptimisticNextTags } from '../../utils/galleryFilterMatch.ts';
import type { SingleFileTagToggleResult } from '../../hooks/useFileTagBatchActions.ts';
import { useI18n } from '../../i18n/index.ts';
import { AiAnalysisSettingsPanel } from './AiAnalysisSettingsPanel.tsx';
import type {
  AiHubModalProps,
  AiHubReviewTagTarget,
  AiHubTab,
  AiReviewItem,
  AiReviewLevel,
  AiReviewQueueResponse,
  AiReviewSummary,
  ReviewQueueMode,
} from './aiHub/types.ts';
import {
  buildReviewQueueSearchParams,
  buildTagParentLookupMaps,
  collectTagAncestorsAndDescendants,
  computeNextSelectedAfterRemoval,
  computeNextSelectedAfterStay,
  getReviewMarkNotificationKey,
  toggleIdInSet,
} from './aiHub/aiHubHelpers.ts';
import { AiHubHeaderAndTabs } from './aiHub/AiHubHeaderAndTabs.tsx';
import { AiHubMissingFacetsTab } from './aiHub/AiHubMissingFacetsTab.tsx';
import { AiHubReviewTab } from './aiHub/AiHubReviewTab.tsx';

export type { AiHubTab, AiHubModalProps } from './aiHub/types.ts';

export const AiHubModal: React.FC<AiHubModalProps> = React.memo(({
  isOpen,
  onClose,
  initialTab = 'models',
  tags,
  onUpdateTag,
  onRefreshTags,
  onRunTagAiSearch,
  onOpenDuplicateModal,
  onOpenFileInLightbox,
  onToggleFileTag,
  onNotify,
}) => {
  const { t, locale } = useI18n();
  const [activeTab, setActiveTab] = useState<AiHubTab>(initialTab);
  const [summary, setSummary] = useState<AiReviewSummary | null>(null);

  // Review queue state
  const [reviewMode, setReviewMode] = useState<ReviewQueueMode>('review');
  const [goldOnly, setGoldOnly] = useState<boolean>(false);
  const [reviewItems, setReviewItems] = useState<AiReviewItem[]>([]);
  const reviewAbortRef = useRef<AbortController | null>(null);
  const reviewRequestSeqRef = useRef<number>(0);
  const mountedRef = useRef<boolean>(true);
  const [reviewTotalMatched, setReviewTotalMatched] = useState<number>(0);
  const [reviewLoading, setReviewLoading] = useState<boolean>(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [markingFileId, setMarkingFileId] = useState<number | null>(null);
  const [taggingBusyKey, setTaggingBusyKey] = useState<string | null>(null);
  const [selectedReviewFileId, setSelectedReviewFileId] = useState<number | null>(null);
  const [detailTagSearch, setDetailTagSearch] = useState<string>('');
  const [detailExpandedIds, setDetailExpandedIds] = useState<Set<number>>(() => new Set());

  // Missing-tag sidebar-style tree state
  const [missingSearch, setMissingSearch] = useState<string>('');
  const [missingExpandedIds, setMissingExpandedIds] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      reviewAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      reviewAbortRef.current?.abort();
      reviewAbortRef.current = null;
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  const fetchSummary = useCallback(async () => {
    try {
      const res = await fetch('/api/ai/review-queue/summary');
      if (!res.ok) return;
      const data = (await res.json()) as AiReviewSummary & { ok: boolean };
      if (data.ok && mountedRef.current) {
        setSummary(data);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const fetchReviewQueue = useCallback(
    async (mode: ReviewQueueMode, minGoldOnly: boolean) => {
      reviewAbortRef.current?.abort();
      const ac = new AbortController();
      reviewAbortRef.current = ac;
      const seq = ++reviewRequestSeqRef.current;

      setReviewLoading(true);
      setReviewError(null);
      try {
        const params = buildReviewQueueSearchParams(mode, minGoldOnly, 40);
        const res = await fetch(`/api/ai/review-queue?${params.toString()}`, {
          signal: ac.signal,
        });
        if (!res.ok) {
          throw new Error(t('aiHub.reviewFetchError'));
        }
        const data = (await res.json()) as AiReviewQueueResponse;
        if (!mountedRef.current || ac.signal.aborted || seq !== reviewRequestSeqRef.current) {
          return;
        }
        setReviewItems(data.items || []);
        setReviewTotalMatched(data.totalMatched ?? 0);
        if (data.summary) setSummary(data.summary);
      } catch (err) {
        if (!mountedRef.current || ac.signal.aborted || seq !== reviewRequestSeqRef.current) {
          return;
        }
        setReviewError(err instanceof Error ? err.message : t('aiHub.reviewFetchError'));
      } finally {
        if (mountedRef.current && seq === reviewRequestSeqRef.current) {
          setReviewLoading(false);
        }
      }
    },
    [t]
  );

  useEffect(() => {
    if (!isOpen) return;
    void fetchSummary();
  }, [isOpen, fetchSummary]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'review') return;
    setSelectedReviewFileId(null);
    void fetchReviewQueue(reviewMode, goldOnly);
  }, [isOpen, activeTab, reviewMode, goldOnly, fetchReviewQueue]);

  const selectedReviewIndex = useMemo(() => {
    if (selectedReviewFileId === null) return -1;
    return reviewItems.findIndex((i) => i.id === selectedReviewFileId);
  }, [reviewItems, selectedReviewFileId]);

  const selectedReviewItem = useMemo(() => {
    if (selectedReviewIndex < 0) return null;
    return reviewItems[selectedReviewIndex] ?? null;
  }, [reviewItems, selectedReviewIndex]);

  const fullTree = useMemo(() => buildTagTree(tags, { locale }), [tags, locale]);
  const { tagByIdMap, childrenByParentMap, parentIds } = useMemo(
    () => buildTagParentLookupMaps(tags),
    [tags]
  );

  const handleMarkReview = useCallback(
    async (fileId: number, level: AiReviewLevel, advanceNext = false) => {
      setMarkingFileId(fileId);
      const willRemoveFromList =
        (reviewMode === 'review' && level >= 1) ||
        (reviewMode === 'reviewed' && (level === 0 || (goldOnly && level < 2)));

      try {
        const res = await fetch(`/api/ai/review-queue/${fileId}/mark`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ level }),
        });
        if (!res.ok) {
          throw new Error(t('aiHub.markUpdateError'));
        }
        const data = (await res.json()) as {
          ok: boolean;
          ai_reviewed_at: string | null;
          ai_review_level: AiReviewLevel;
          summary?: AiReviewSummary;
        };
        if (!mountedRef.current) return;
        if (data.summary) setSummary(data.summary);

        if (willRemoveFromList) {
          let nextSelectedId: number | null | undefined = undefined;
          setReviewItems((prev) => {
            nextSelectedId = computeNextSelectedAfterRemoval(
              prev,
              fileId,
              selectedReviewFileId,
              advanceNext
            );
            return prev.filter((item) => item.id !== fileId);
          });
          setReviewTotalMatched((prev) => Math.max(0, prev - 1));
          if (nextSelectedId !== undefined) {
            setSelectedReviewFileId(nextSelectedId);
          }
        } else {
          let nextSelectedId: number | undefined = undefined;
          setReviewItems((prev) => {
            nextSelectedId = computeNextSelectedAfterStay(prev, fileId, advanceNext);
            return prev.map((item) =>
              item.id === fileId
                ? {
                    ...item,
                    ai_reviewed_at: data.ai_reviewed_at,
                    ai_review_level: data.ai_review_level,
                    isStaleForNewTags: false,
                  }
                : item
            );
          });
          if (nextSelectedId !== undefined) {
            setSelectedReviewFileId(nextSelectedId);
          }
        }

        onNotify?.(t(getReviewMarkNotificationKey(level)));
      } catch (err) {
        if (!mountedRef.current) return;
        onNotify?.(err instanceof Error ? err.message : t('aiHub.markUpdateError'));
      } finally {
        if (mountedRef.current) {
          setMarkingFileId(null);
        }
      }
    },
    [reviewMode, goldOnly, selectedReviewFileId, onNotify, t]
  );

  const handleToggleTagOnReviewItem = useCallback(
    async (fileId: number, tag: AiHubReviewTagTarget, hasTag: boolean) => {
      const busyKey = `${fileId}-${tag.id}`;
      setTaggingBusyKey(busyKey);
      try {
        let toggleResult: SingleFileTagToggleResult | void;
        if (onToggleFileTag) {
          toggleResult = await onToggleFileTag(fileId, tag.id, hasTag);
          if (toggleResult && (!toggleResult.ok || toggleResult.skipped)) {
            return;
          }
        } else {
          const res = await fetch('/api/media/batch-tags', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(
              hasTag
                ? { fileIds: [fileId], removeTagIds: [tag.id] }
                : { fileIds: [fileId], addTagIds: [tag.id] }
            ),
          });
          if (!res.ok) throw new Error(t('aiHub.tagUpdateError'));
          const data = await res.json().catch(() => null);
          if (!hasTag && data && typeof data.skippedCount === 'number' && data.skippedCount > 0) {
            onNotify?.(t('hook.singleTagSkipped', { label: `#${tag.name}` }));
            return;
          }
        }

        const { ancestorSet, descendantSet } = collectTagAncestorsAndDescendants(
          tag.id,
          tag.parent_id,
          tagByIdMap,
          childrenByParentMap
        );
        const fullTagObj: TagItem =
          tagByIdMap.get(tag.id) ??
          ({
            id: tag.id,
            name: tag.name,
            color: tag.color,
            parent_id: tag.parent_id ?? null,
          } as TagItem);

        setReviewItems((prev) =>
          prev.map((item) => {
            if (item.id !== fileId) return item;
            const opt = computeOptimisticNextTags({
              currentTags: item.tags,
              tagId: tag.id,
              tagObj: fullTagObj,
              action: hasTag ? 'remove' : 'add',
              ancestorSet,
              descendantSet,
            });
            return {
              ...item,
              tags: opt.nextTags,
              suggestedTags: !hasTag
                ? item.suggestedTags.filter((s) => s.id !== tag.id)
                : item.suggestedTags,
            };
          })
        );
        onNotify?.(
          hasTag
            ? t('aiHub.tagRemoved', { name: tag.name })
            : t('aiHub.tagAdded', { name: tag.name })
        );
      } catch (err) {
        onNotify?.(err instanceof Error ? err.message : t('aiHub.tagUpdateError'));
      } finally {
        if (mountedRef.current) {
          setTaggingBusyKey(null);
        }
      }
    },
    [onToggleFileTag, onNotify, t, tagByIdMap, childrenByParentMap]
  );

  const handleQuickOpenReview = useCallback((mode: ReviewQueueMode, nextGoldOnly?: boolean) => {
    setActiveTab('review');
    setReviewMode(mode);
    if (nextGoldOnly !== undefined) {
      setGoldOnly(nextGoldOnly);
    }
  }, []);

  const handleToggleGoldOnly = useCallback(() => {
    setGoldOnly((prev) => !prev);
  }, []);

  const handleReloadQueue = useCallback(() => {
    void fetchReviewQueue(reviewMode, goldOnly);
  }, [fetchReviewQueue, reviewMode, goldOnly]);

  const toggleMissingExpand = useCallback((id: number) => {
    setMissingExpandedIds((prev) => toggleIdInSet(prev, id));
  }, []);

  const handleExpandAllMissing = useCallback(() => {
    setMissingExpandedIds(new Set(parentIds));
  }, [parentIds]);

  const handleCollapseAllMissing = useCallback(() => {
    setMissingExpandedIds(new Set());
  }, []);

  const toggleDetailExpand = useCallback((id: number) => {
    setDetailExpandedIds((prev) => toggleIdInSet(prev, id));
  }, []);

  const handleExpandAllDetail = useCallback(() => {
    setDetailExpandedIds(new Set(parentIds));
  }, [parentIds]);

  const handleCollapseAllDetail = useCallback(() => {
    setDetailExpandedIds(new Set());
  }, []);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/75 p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('aiHub.dialogTitle')}
        className="w-full max-w-5xl max-h-[92dvh] flex flex-col rounded-2xl bg-bg-surface border border-border-default shadow-2xl overflow-hidden"
      >
        <AiHubHeaderAndTabs
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          summary={summary}
          onQuickOpenReview={handleQuickOpenReview}
          onOpenDuplicateModal={onOpenDuplicateModal}
          onClose={onClose}
        />

        {/* Body */}
        <div className="flex-1 overflow-y-auto overscroll-y-contain p-4 custom-scrollbar">
          {activeTab === 'models' && (
            <AiAnalysisSettingsPanel
              tags={tags}
              onUpdateTag={onUpdateTag}
              onRefreshTags={onRefreshTags}
              onNotify={onNotify}
            />
          )}

          {activeTab === 'missing' && (
            <AiHubMissingFacetsTab
              fullTree={fullTree}
              parentIds={parentIds}
              missingSearch={missingSearch}
              onMissingSearchChange={setMissingSearch}
              missingExpandedIds={missingExpandedIds}
              onToggleMissingExpand={toggleMissingExpand}
              onExpandAll={handleExpandAllMissing}
              onCollapseAll={handleCollapseAllMissing}
              onRunTagAiSearch={onRunTagAiSearch}
              onClose={onClose}
            />
          )}

          {activeTab === 'review' && (
            <AiHubReviewTab
              reviewMode={reviewMode}
              onChangeReviewMode={setReviewMode}
              goldOnly={goldOnly}
              onToggleGoldOnly={handleToggleGoldOnly}
              reviewItems={reviewItems}
              reviewTotalMatched={reviewTotalMatched}
              reviewLoading={reviewLoading}
              reviewError={reviewError}
              onReloadQueue={handleReloadQueue}
              selectedReviewIndex={selectedReviewIndex}
              selectedReviewItem={selectedReviewItem}
              onSelectReviewFileId={setSelectedReviewFileId}
              fullTree={fullTree}
              parentIds={parentIds}
              detailTagSearch={detailTagSearch}
              onDetailTagSearchChange={setDetailTagSearch}
              detailExpandedIds={detailExpandedIds}
              onToggleDetailExpand={toggleDetailExpand}
              onExpandAllDetail={handleExpandAllDetail}
              onCollapseAllDetail={handleCollapseAllDetail}
              markingFileId={markingFileId}
              taggingBusyKey={taggingBusyKey}
              onMarkReview={handleMarkReview}
              onToggleTagOnReviewItem={handleToggleTagOnReviewItem}
              onOpenFileInLightbox={onOpenFileInLightbox}
            />
          )}
        </div>
      </div>
    </div>
  );
});
