import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  X,
  Sparkles,
  Layers,
  Search,
  CheckCircle2,
  Star,
  AlertTriangle,
  RefreshCw,
  ChevronRight,
  ChevronDown,
  FolderOpen,
  Tag as TagIcon,
  ExternalLink,
  RotateCcw,
  Target,
  Cpu,
  Plus,
  ChevronLeft,
  ArrowLeft,
  Check,
} from 'lucide-react';
import type { MediaFileItem, TagItem, TagTreeNode, TagUpdatePayload } from '../../types.ts';
import { buildTagTree } from '../../utils/tagTree.ts';
import { computeOptimisticNextTags } from '../../utils/galleryFilterMatch.ts';
import type { SingleFileTagToggleResult } from '../../hooks/useFileTagBatchActions.ts';
import { getColorVisibilityClass } from '../../constants/tagColors.ts';
import { formatNumber, useI18n } from '../../i18n/index.ts';
import { AiAnalysisSettingsPanel } from './AiAnalysisSettingsPanel.tsx';

export type AiHubTab = 'models' | 'review' | 'missing';
type ReviewQueueMode = 'review' | 'stale' | 'reviewed';

interface AiReviewSummary {
  totalImages: number;
  reviewedCount: number;
  goldCount: number;
  unreviewedCount: number;
  staleForNewTagsCount: number;
  latestTagCreatedAt: string | null;
}

interface AiReviewConflictPair {
  parentTagId: number;
  parentTagName: string;
  tagA: { id: number; name: string; score: number };
  tagB: { id: number; name: string; score: number };
  margin: number;
}

interface AiReviewItem extends MediaFileItem {
  ai_reviewed_at?: string | null;
  ai_review_level?: 0 | 1 | 2;
  reviewScore: number;
  reasons: string[];
  conflictPairs: AiReviewConflictPair[];
  ambiguousCandidateCount: number;
  wdHighConfidenceCount: number;
  suggestedTags: Array<{ id: number; name: string; color: string; score: number }>;
  isStaleForNewTags: boolean;
}

interface AiReviewQueueResponse {
  ok: boolean;
  mode: ReviewQueueMode;
  items: AiReviewItem[];
  totalMatched: number;
  scannedCount: number;
  summary: AiReviewSummary;
  elapsedMs: number;
}

export interface AiHubModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: AiHubTab;
  tags: TagItem[];
  onUpdateTag?: (id: number, payload: TagUpdatePayload) => Promise<void>;
  onRefreshTags?: () => Promise<void> | void;
  onRunTagAiSearch?: (tagName: string, includeAlreadyTagged: boolean) => void;
  onOpenDuplicateModal?: () => void;
  onOpenFileInLightbox?: (file: MediaFileItem) => void;
  onToggleFileTag?: (
    fileId: number,
    tagId: number,
    hasTag: boolean
  ) => Promise<SingleFileTagToggleResult | void>;
  onNotify?: (message: string) => void;
}

function filterTagTreeByName(nodes: TagTreeNode[], searchLower: string): TagTreeNode[] {
  if (!searchLower) return nodes;
  const result: TagTreeNode[] = [];
  for (const node of nodes) {
    const filteredChildren = filterTagTreeByName(node.children, searchLower);
    const matchesSearch = node.name.toLowerCase().includes(searchLower);
    if (matchesSearch || filteredChildren.length > 0) {
      result.push({
        ...node,
        children: matchesSearch ? node.children : filteredChildren,
      });
    }
  }
  return result;
}

function getReviewThumbUrl(item: {
  id: number;
  thumbnail_path?: string | null;
  content_hash?: string | null;
  file_hash?: string | null;
  thumb_version?: number;
}): string {
  const ver = item.thumb_version ? `?v=${item.thumb_version}` : '';
  if (item.thumbnail_path) {
    const clean = item.thumbnail_path.replace(/^\/+/, '');
    return `/thumbnails/${clean}${ver}`;
  }
  const hash = item.content_hash || item.file_hash;
  if (hash) {
    return `/thumbnails/${hash}.webp${ver}`;
  }
  return `/api/media/${item.id}/thumbnail${ver}`;
}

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
  const reviewItemsRef = useRef<AiReviewItem[]>(reviewItems);
  reviewItemsRef.current = reviewItems;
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
        const params = new URLSearchParams({
          mode,
          limit: '40',
          minLevel: minGoldOnly && mode !== 'review' ? '2' : '1',
        });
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

  const tagByIdMap = useMemo(() => new Map(tags.map((tag) => [tag.id, tag])), [tags]);
  const childrenByParentMap = useMemo(() => {
    const map = new Map<number, number[]>();
    for (const tag of tags) {
      if (tag.parent_id !== null && tag.parent_id !== undefined) {
        const list = map.get(tag.parent_id) ?? [];
        list.push(tag.id);
        map.set(tag.parent_id, list);
      }
    }
    return map;
  }, [tags]);

  const handleMarkReview = useCallback(
    async (fileId: number, level: 0 | 1 | 2, advanceNext = false) => {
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
          ai_review_level: 0 | 1 | 2;
          summary?: AiReviewSummary;
        };
        if (!mountedRef.current) return;
        if (data.summary) setSummary(data.summary);

        if (willRemoveFromList) {
          let nextSelectedId: number | null | undefined = undefined;
          setReviewItems((prev) => {
            const idx = prev.findIndex((i) => i.id === fileId);
            const remaining = prev.filter((item) => item.id !== fileId);
            if (selectedReviewFileId === fileId) {
              if (advanceNext && remaining.length > 0) {
                const nextIdx = Math.min(Math.max(0, idx), remaining.length - 1);
                nextSelectedId = remaining[nextIdx].id;
              } else {
                nextSelectedId = null;
              }
            }
            return remaining;
          });
          setReviewTotalMatched((prev) => Math.max(0, prev - 1));
          if (nextSelectedId !== undefined) {
            setSelectedReviewFileId(nextSelectedId);
          }
        } else {
          let nextSelectedId: number | undefined = undefined;
          setReviewItems((prev) => {
            const idx = prev.findIndex((i) => i.id === fileId);
            if (advanceNext && idx >= 0 && idx + 1 < prev.length) {
              nextSelectedId = prev[idx + 1].id;
            }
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

        onNotify?.(
          level === 2
            ? t('aiHub.markedGold')
            : level === 1
              ? t('aiHub.markedReviewed')
              : t('aiHub.markedCleared')
        );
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
    async (
      fileId: number,
      tag: { id: number; name: string; color: string; parent_id?: number | null },
      hasTag: boolean
    ) => {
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

        const ancestorSet = new Set<number>();
        let curParent = tagByIdMap.get(tag.id)?.parent_id ?? tag.parent_id ?? null;
        while (curParent !== null && curParent !== undefined && !ancestorSet.has(curParent)) {
          ancestorSet.add(curParent);
          curParent = tagByIdMap.get(curParent)?.parent_id ?? null;
        }
        const descendantSet = new Set<number>();
        const stack = [...(childrenByParentMap.get(tag.id) ?? [])];
        while (stack.length > 0) {
          const childId = stack.pop()!;
          if (descendantSet.has(childId)) continue;
          descendantSet.add(childId);
          for (const grand of childrenByParentMap.get(childId) ?? []) {
            stack.push(grand);
          }
        }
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

  // Build sidebar-style tag tree for "付け漏れ整理" tab
  const fullTree = useMemo(() => buildTagTree(tags, { locale }), [tags, locale]);
  const parentIds = useMemo(() => {
    const ids = new Set<number>();
    for (const t of tags) {
      if (t.parent_id !== null && t.parent_id !== undefined) {
        ids.add(t.parent_id);
      }
    }
    return ids;
  }, [tags]);

  const visibleMissingTree = useMemo(
    () => filterTagTreeByName(fullTree, missingSearch.trim().toLowerCase()),
    [fullTree, missingSearch]
  );

  const visibleDetailTree = useMemo(
    () => filterTagTreeByName(fullTree, detailTagSearch.trim().toLowerCase()),
    [fullTree, detailTagSearch]
  );

  const toggleMissingExpand = useCallback((id: number) => {
    setMissingExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleDetailExpand = useCallback((id: number) => {
    setDetailExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const renderDetailTagRow = (
    node: TagTreeNode,
    item: AiReviewItem,
    attachedIds: Set<number>
  ): React.ReactNode => {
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
                onClick={() => toggleDetailExpand(node.id)}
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
                  void handleToggleTagOnReviewItem(item.id, node, isAttached);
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
                    className="w-full h-full rounded-full object-cover bg-zinc-900"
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
                    ? 'font-bold text-zinc-100'
                    : isAttached
                      ? 'font-semibold text-accent-text'
                      : 'font-medium text-zinc-200'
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
              onClick={() => void handleToggleTagOnReviewItem(item.id, node, isAttached)}
              className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 border transition-colors cursor-pointer disabled:opacity-50 ${
                isAttached
                  ? 'bg-accent-solid text-white border-accent-solid'
                  : 'bg-bg-sunken text-text-muted border-border-default hover:text-text-primary hover:border-border-strong'
              }`}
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
          <div>{node.children.map((child) => renderDetailTagRow(child, item, attachedIds))}</div>
        )}
      </div>
    );
  };

  const renderMissingTagRow = (node: TagTreeNode): React.ReactNode => {
    const hasChildren = node.children.length > 0 || parentIds.has(node.id);
    const isCategoryFolder = Boolean(node.is_category);
    const isExclusive = Boolean(node.is_exclusive);
    const isExpanded = Boolean(missingSearch.trim()) || missingExpandedIds.has(node.id);

    return (
      <div key={node.id}>
        <div
          className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs transition-colors hover:bg-bg-raised/70 ${
            isExclusive ? 'bg-amber-500/8' : ''
          }`}
          style={{ paddingLeft: `${node.depth * 14 + 8}px` }}
        >
          {/* Left: exact sidebar-style tag appearance */}
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => toggleMissingExpand(node.id)}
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
                  className="w-full h-full rounded-full object-cover bg-zinc-900"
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
                  ? 'font-bold text-zinc-100'
                  : hasChildren
                    ? 'font-semibold text-zinc-100'
                    : 'font-medium text-zinc-200'
              }`}
              title={node.name}
            >
              {node.name}
            </span>

            {isExclusive && (
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-200 border border-amber-400/30 shrink-0">
                {t('aiHub.exclusiveChip')}
              </span>
            )}

            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-bg-sunken text-text-muted border border-border-subtle font-mono tabular-nums-ui shrink-0">
              {node.recursive_count ?? node.direct_count ?? 0}
            </span>
          </div>

          {/* Right: Missing-tag audit actions */}
          {!isCategoryFolder && onRunTagAiSearch && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onRunTagAiSearch(node.name, false);
                  onClose();
                }}
                className="px-2 py-1 rounded-md text-[10px] font-semibold bg-accent-subtle text-accent-text hover:bg-accent-solid hover:text-white border border-accent-border transition-colors flex items-center gap-1 cursor-pointer"
                title={t('aiHub.missingCandidateTitle', { name: node.name })}
              >
                <Target className="w-3 h-3" />
                <span>{t('aiHub.missingCandidateBtn')}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onRunTagAiSearch(node.name, true);
                  onClose();
                }}
                className="px-2 py-1 rounded-md text-[10px] font-medium bg-bg-sunken text-text-secondary hover:text-text-primary hover:bg-bg-raised border border-border-default transition-colors cursor-pointer"
                title={t('aiHub.missingAllTitle', { name: node.name })}
              >
                {t('aiHub.missingAllBtn')}
              </button>
            </div>
          )}
        </div>

        {hasChildren && isExpanded && node.children.length > 0 && (
          <div>{node.children.map((child) => renderMissingTagRow(child))}</div>
        )}
      </div>
    );
  };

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
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-border-default bg-bg-canvas">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-xl bg-violet-500/20 border border-violet-400/40 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-violet-300" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-text-primary truncate">
                {t('aiHub.dialogTitle')}
              </h2>
              <p className="text-[11px] text-text-muted truncate">
                {t('aiHub.dialogSubtitle')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenDuplicateModal && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenDuplicateModal();
                }}
                className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-bg-sunken text-emerald-300 hover:bg-emerald-500/15 border border-emerald-500/35 flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>{t('aiHub.duplicatesBtn')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close')}
              className="p-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-bg-raised transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Summary strip + Tab navigation */}
        <div className="px-4 py-2 border-b border-border-default bg-bg-sunken/70 space-y-2">
          {summary && (
            <div className="flex items-center gap-2 overflow-x-auto flex-nowrap scrollbar-none text-[11px] font-mono tabular-nums-ui">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('review');
                  setReviewMode('review');
                }}
                className="px-2 py-1 rounded-md bg-bg-surface border border-border-default text-text-secondary hover:text-text-primary shrink-0 cursor-pointer"
              >
                {t('aiHub.summaryUnreviewed')} <strong className="text-text-primary">{formatNumber(summary.unreviewedCount, locale)}</strong>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('review');
                  setReviewMode('reviewed');
                  setGoldOnly(false);
                }}
                className="px-2 py-1 rounded-md bg-bg-surface border border-border-default text-text-secondary hover:text-text-primary shrink-0 cursor-pointer"
              >
                {t('aiHub.summaryReviewed')} <strong className="text-emerald-300">{formatNumber(summary.reviewedCount, locale)}</strong>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('review');
                  setReviewMode('reviewed');
                  setGoldOnly(true);
                }}
                className="px-2 py-1 rounded-md bg-bg-surface border border-amber-500/35 text-amber-200 hover:bg-amber-500/10 shrink-0 cursor-pointer"
              >
                {t('aiHub.summaryGold')} <strong>{formatNumber(summary.goldCount, locale)}</strong>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('review');
                  setReviewMode('stale');
                  setGoldOnly(false);
                }}
                className={`px-2 py-1 rounded-md border shrink-0 cursor-pointer ${
                  summary.staleForNewTagsCount > 0
                    ? 'bg-violet-500/15 border-violet-400/45 text-violet-200'
                    : 'bg-bg-surface border-border-default text-text-muted'
                }`}
              >
                {t('aiHub.summaryStale')} <strong>{formatNumber(summary.staleForNewTagsCount, locale)}</strong>
              </button>
            </div>
          )}

          <div
            role="tablist"
            aria-label={t('aiHub.dialogTitle')}
            className="flex items-center gap-1.5 overflow-x-auto flex-nowrap scrollbar-none"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'models'}
              onClick={() => setActiveTab('models')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                activeTab === 'models'
                  ? 'bg-accent-solid text-white shadow-xs'
                  : 'bg-bg-surface text-text-secondary hover:text-text-primary border border-border-default'
              }`}
            >
              <Cpu className="w-3.5 h-3.5" />
              <span>{t('aiHub.tabModels')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'missing'}
              onClick={() => setActiveTab('missing')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                activeTab === 'missing'
                  ? 'bg-accent-solid text-white shadow-xs'
                  : 'bg-bg-surface text-text-secondary hover:text-text-primary border border-border-default'
              }`}
            >
              <Target className="w-3.5 h-3.5" />
              <span>{t('aiHub.tabMissing')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'review'}
              onClick={() => setActiveTab('review')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer ${
                activeTab === 'review'
                  ? 'bg-accent-solid text-white shadow-xs'
                  : 'bg-bg-surface text-text-secondary hover:text-text-primary border border-border-default'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{t('aiHub.tabReview')}</span>
              {summary && summary.staleForNewTagsCount > 0 && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] bg-violet-500/30 text-violet-100 font-mono tabular-nums-ui">
                  {formatNumber(summary.staleForNewTagsCount, locale)}
                </span>
              )}
            </button>
          </div>
        </div>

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
            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-bg-sunken border border-border-default space-y-2">
                <p className="text-xs text-text-secondary leading-relaxed">
                  {t('aiHub.missingDescPre')}
                  <strong className="text-accent-text">{t('aiHub.missingDescBtn')}</strong>
                  {t('aiHub.missingDescPost')}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={missingSearch}
                      onChange={(e) => setMissingSearch(e.target.value)}
                      aria-label={t('aiHub.missingSearchPlaceholder')}
                      placeholder={t('aiHub.missingSearchPlaceholder')}
                      className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-bg-surface border border-border-input text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setMissingExpandedIds(new Set(parentIds))}
                    className="px-2.5 py-1.5 rounded-lg text-xs text-text-secondary hover:text-text-primary bg-bg-surface hover:bg-bg-raised border border-border-default cursor-pointer"
                  >
                    {t('aiPanel.expandAll')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMissingExpandedIds(new Set())}
                    className="px-2.5 py-1.5 rounded-lg text-xs text-text-secondary hover:text-text-primary bg-bg-surface hover:bg-bg-raised border border-border-default cursor-pointer"
                  >
                    {t('aiPanel.collapseAll')}
                  </button>
                </div>
              </div>

              <div className="rounded-xl bg-bg-canvas border border-border-subtle p-1.5 space-y-0.5 max-h-[55dvh] overflow-y-auto overscroll-y-contain custom-scrollbar">
                {visibleMissingTree.length === 0 ? (
                  <div className="py-10 text-center text-xs text-text-muted flex flex-col items-center gap-1.5">
                    <TagIcon className="w-4 h-4 opacity-60" />
                    <span>{t('aiPanel.noMatchingTags')}</span>
                  </div>
                ) : (
                  visibleMissingTree.map((node) => renderMissingTagRow(node))
                )}
              </div>
            </div>
          )}

          {activeTab === 'review' && (
            <div className="space-y-3">
              {/* Sub-mode controls */}
              <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-bg-sunken border border-border-default">
                <div
                  role="tablist"
                  aria-label={t('aiHub.tabReview')}
                  className="flex items-center gap-1 overflow-x-auto flex-nowrap scrollbar-none"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={reviewMode === 'review'}
                    onClick={() => setReviewMode('review')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium shrink-0 cursor-pointer transition-colors ${
                      reviewMode === 'review'
                        ? 'bg-accent-solid text-white'
                        : 'bg-bg-surface text-text-secondary hover:text-text-primary border border-border-default'
                    }`}
                  >
                    {t('aiHub.reviewModeConflict')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={reviewMode === 'stale'}
                    onClick={() => setReviewMode('stale')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium shrink-0 cursor-pointer transition-colors ${
                      reviewMode === 'stale'
                        ? 'bg-violet-600 text-white'
                        : 'bg-bg-surface text-text-secondary hover:text-text-primary border border-border-default'
                    }`}
                  >
                    {t('aiHub.reviewModeStale')}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={reviewMode === 'reviewed'}
                    onClick={() => setReviewMode('reviewed')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium shrink-0 cursor-pointer transition-colors ${
                      reviewMode === 'reviewed'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-bg-surface text-text-secondary hover:text-text-primary border border-border-default'
                    }`}
                  >
                    {t('aiHub.reviewModeReviewed')}
                  </button>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {reviewMode !== 'review' && (
                    <button
                      type="button"
                      aria-pressed={goldOnly}
                      onClick={() => setGoldOnly((prev) => !prev)}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 border cursor-pointer transition-colors ${
                        goldOnly
                          ? 'bg-amber-500/20 text-amber-200 border-amber-400/50'
                          : 'bg-bg-surface text-text-muted border-border-default hover:text-text-primary'
                      }`}
                    >
                      <Star className={`w-3 h-3 ${goldOnly ? 'fill-amber-300 text-amber-300' : ''}`} />
                      <span>{t('aiHub.goldOnly')}</span>
                    </button>
                  )}
                  <span className="text-[11px] text-text-muted font-mono tabular-nums-ui">
                    {t('aiHub.countItems', { count: formatNumber(reviewTotalMatched, locale) })}
                  </span>
                  <button
                    type="button"
                    onClick={() => void fetchReviewQueue(reviewMode, goldOnly)}
                    disabled={reviewLoading}
                    aria-label={t('aiHub.reloadTitle')}
                    className="p-1.5 rounded-lg bg-bg-surface hover:bg-bg-raised border border-border-default text-text-secondary hover:text-text-primary cursor-pointer disabled:opacity-50"
                    title={t('aiHub.reloadTitle')}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${reviewLoading ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>

              {reviewError && (
                <div className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{reviewError}</span>
                </div>
              )}

              {reviewLoading && reviewItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-text-muted">{t('common.loading')}</div>
              ) : selectedReviewItem ? (
                /* In-modal self-contained review & tagging view (no exit to gallery needed) */
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-bg-sunken border border-border-default">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedReviewFileId(null)}
                        className="px-2.5 py-1 rounded-lg text-xs font-medium bg-bg-surface hover:bg-bg-raised text-text-secondary hover:text-text-primary border border-border-default flex items-center gap-1 cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>{t('aiHub.backToList')}</span>
                      </button>
                      <span className="text-xs font-mono tabular-nums-ui text-text-muted">
                        {selectedReviewIndex + 1} / {reviewItems.length}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={selectedReviewIndex <= 0}
                        onClick={() =>
                          setSelectedReviewFileId(reviewItems[selectedReviewIndex - 1].id)
                        }
                        className="px-2 py-1 rounded-lg text-xs bg-bg-surface hover:bg-bg-raised border border-border-default text-text-secondary hover:text-text-primary flex items-center gap-1 cursor-pointer disabled:opacity-40"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>{t('aiHub.prev')}</span>
                      </button>
                      <button
                        type="button"
                        disabled={selectedReviewIndex >= reviewItems.length - 1}
                        onClick={() =>
                          setSelectedReviewFileId(reviewItems[selectedReviewIndex + 1].id)
                        }
                        className="px-2 py-1 rounded-lg text-xs bg-bg-surface hover:bg-bg-raised border border-border-default text-text-secondary hover:text-text-primary flex items-center gap-1 cursor-pointer disabled:opacity-40"
                      >
                        <span>{t('aiHub.next')}</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                      {onOpenFileInLightbox && (
                        <button
                          type="button"
                          onClick={() => onOpenFileInLightbox(selectedReviewItem)}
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
                          src={getReviewThumbUrl(selectedReviewItem)}
                          alt={selectedReviewItem.filename}
                          className="max-w-full max-h-full object-contain"
                        />
                        {(selectedReviewItem.ai_review_level ?? 0) === 2 && (
                          <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-amber-500/90 text-zinc-950 text-[10px] font-bold flex items-center gap-1">
                            <Star className="w-3 h-3 fill-current" />
                            {t('aiHub.goldBadge')}
                          </span>
                        )}
                      </div>

                      <div className="space-y-2 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="text-xs font-semibold text-text-primary truncate"
                            title={selectedReviewItem.filename}
                          >
                            {selectedReviewItem.filename}
                          </span>
                          <span className="text-[10px] font-mono tabular-nums-ui text-text-muted shrink-0">
                            {t('aiHub.priorityLabel', { score: selectedReviewItem.reviewScore.toFixed(2) })}
                          </span>
                        </div>

                        <div className="flex flex-wrap gap-1">
                          {selectedReviewItem.reasons.map((r, idx) => (
                            <span
                              key={idx}
                              className="px-1.5 py-0.5 rounded text-[10px] bg-violet-500/15 text-violet-200 border border-violet-400/30"
                            >
                              {r}
                            </span>
                          ))}
                        </div>

                        {selectedReviewItem.conflictPairs.map((pair, idx) => (
                          <div
                            key={idx}
                            className="text-[10px] text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded px-2 py-1 font-mono tabular-nums-ui"
                          >
                            {pair.parentTagName}: #{pair.tagA.name} ({pair.tagA.score.toFixed(2)}) vs #{pair.tagB.name} ({pair.tagB.score.toFixed(2)})
                          </div>
                        ))}

                        {/* Currently attached tags (click × to remove) */}
                        <div className="space-y-1">
                          <div className="text-[10px] font-semibold text-text-muted">
                            {t('aiHub.attachedTags', { count: selectedReviewItem.tags.length })}
                          </div>
                          {selectedReviewItem.tags.length === 0 ? (
                            <div className="text-[11px] text-text-muted">{t('aiHub.noTagsYet')}</div>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {selectedReviewItem.tags.map((tagItem) => (
                                <button
                                  key={tagItem.id}
                                  type="button"
                                  disabled={taggingBusyKey === `${selectedReviewItem.id}-${tagItem.id}`}
                                  onClick={() =>
                                    void handleToggleTagOnReviewItem(selectedReviewItem.id, tagItem, true)
                                  }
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
                        {selectedReviewItem.suggestedTags.length > 0 && (
                          <div className="space-y-1">
                            <div className="text-[10px] font-semibold text-text-muted">
                              {t('aiHub.suggestedTags')}
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {selectedReviewItem.suggestedTags.map((st) => (
                                <button
                                  key={st.id}
                                  type="button"
                                  disabled={taggingBusyKey === `${selectedReviewItem.id}-${st.id}`}
                                  onClick={() =>
                                    void handleToggleTagOnReviewItem(selectedReviewItem.id, st, false)
                                  }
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
                          disabled={markingFileId === selectedReviewItem.id}
                          onClick={() => void handleMarkReview(selectedReviewItem.id, 1, true)}
                          className="flex-1 min-w-[120px] px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{t('aiHub.markReviewedNext')}</span>
                        </button>
                        <button
                          type="button"
                          disabled={markingFileId === selectedReviewItem.id}
                          onClick={() => void handleMarkReview(selectedReviewItem.id, 2, true)}
                          className="flex-1 min-w-[120px] px-3 py-2 rounded-lg text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          <Star className="w-3.5 h-3.5 fill-current" />
                          <span>{t('aiHub.markGoldNext')}</span>
                        </button>
                        {(selectedReviewItem.ai_review_level ?? 0) >= 1 && (
                          <button
                            type="button"
                            disabled={markingFileId === selectedReviewItem.id}
                            onClick={() => void handleMarkReview(selectedReviewItem.id, 0, false)}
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
                            onClick={() => setDetailExpandedIds(new Set(parentIds))}
                            className="px-2 py-0.5 rounded text-[10px] bg-bg-surface hover:bg-bg-raised border border-border-default text-text-secondary cursor-pointer"
                          >
                            {t('aiPanel.expandAll')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDetailExpandedIds(new Set())}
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
                          onChange={(e) => setDetailTagSearch(e.target.value)}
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
                          (() => {
                            const attachedIds = new Set(selectedReviewItem.tags.map((tagItem) => tagItem.id));
                            return visibleDetailTree.map((node) =>
                              renderDetailTagRow(node, selectedReviewItem, attachedIds)
                            );
                          })()
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              ) : reviewItems.length === 0 ? (
                <div className="py-12 text-center text-xs text-text-muted space-y-1">
                  <CheckCircle2 className="w-5 h-5 mx-auto text-emerald-400/70" />
                  <div>
                    {reviewMode === 'stale'
                      ? t('aiHub.emptyStale')
                      : reviewMode === 'reviewed'
                        ? t('aiHub.emptyReviewed')
                        : t('aiHub.emptyReview')}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {reviewItems.map((item) => {
                    const isMarking = markingFileId === item.id;
                    const level = item.ai_review_level ?? 0;
                    return (
                      <div
                        key={item.id}
                        className="flex gap-3 p-2.5 rounded-xl bg-bg-sunken border border-border-default hover:border-border-strong transition-colors"
                      >
                        {/* Thumbnail: opens in-modal review detail view */}
                        <button
                          type="button"
                          onClick={() => setSelectedReviewFileId(item.id)}
                          className="w-20 h-20 rounded-lg overflow-hidden bg-bg-canvas border border-border-subtle shrink-0 relative group cursor-pointer"
                          title={t('aiHub.openInModalTitle')}
                        >
                          <img
                            src={getReviewThumbUrl(item)}
                            alt={item.filename}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                          {level === 2 && (
                            <span className="absolute top-1 left-1 p-0.5 rounded bg-amber-500/90 text-zinc-950">
                              <Star className="w-2.5 h-2.5 fill-current" />
                            </span>
                          )}
                          <span className="absolute inset-0 bg-black/0 group-hover:bg-black/35 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity text-[10px] font-bold text-white">
                            {t('aiHub.openBadge')}
                          </span>
                        </button>

                        {/* Details */}
                        <div className="flex-1 min-w-0 flex flex-col justify-between gap-1.5">
                          <div className="space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedReviewFileId(item.id)}
                                className="text-xs font-medium text-text-primary hover:text-accent-text truncate text-left cursor-pointer"
                                title={item.filename}
                              >
                                {item.filename}
                              </button>
                              <span className="text-[10px] font-mono tabular-nums-ui text-text-muted shrink-0">
                                {item.reviewScore.toFixed(2)}
                              </span>
                            </div>

                            {/* Reasons */}
                            <div className="flex flex-wrap gap-1">
                              {item.reasons.map((reason, idx) => (
                                <span
                                  key={idx}
                                  className="px-1.5 py-0.5 rounded text-[10px] bg-violet-500/15 text-violet-200 border border-violet-400/30"
                                >
                                  {reason}
                                </span>
                              ))}
                            </div>

                            {/* Exclusive Conflict Pairs */}
                            {item.conflictPairs.map((pair, idx) => (
                              <div
                                key={idx}
                                className="text-[10px] text-amber-200 bg-amber-500/10 border border-amber-400/30 rounded px-1.5 py-0.5 font-mono tabular-nums-ui"
                              >
                                {pair.parentTagName}: #{pair.tagA.name} ({pair.tagA.score.toFixed(2)}) vs #{pair.tagB.name} ({pair.tagB.score.toFixed(2)})
                              </div>
                            ))}

                            {/* Suggested Tags (Quick Attach) */}
                            {item.suggestedTags.length > 0 && (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {item.suggestedTags.slice(0, 4).map((st) => {
                                  const busy = taggingBusyKey === `${item.id}-${st.id}`;
                                  return (
                                    <button
                                      key={st.id}
                                      type="button"
                                      disabled={busy}
                                      onClick={() =>
                                        void handleToggleTagOnReviewItem(item.id, st, false)
                                      }
                                      className="px-1.5 py-0.5 rounded-full text-[10px] bg-bg-surface hover:bg-accent-subtle text-text-secondary hover:text-accent-text border border-border-default hover:border-accent-border flex items-center gap-0.5 transition-colors cursor-pointer disabled:opacity-50"
                                      title={t('aiHub.tagQuickAddTitle', {
                                        name: st.name,
                                        score: st.score.toFixed(2),
                                      })}
                                    >
                                      <Plus className="w-2.5 h-2.5" />
                                      <span>{st.name}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {/* Current Tags */}
                            {item.tags.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {item.tags.slice(0, 5).map((tagItem) => (
                                  <span
                                    key={tagItem.id}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[10px] bg-bg-canvas border border-border-subtle text-text-secondary"
                                  >
                                    <span
                                      className="w-1.5 h-1.5 rounded-full shrink-0"
                                      style={{ backgroundColor: tagItem.color }}
                                    />
                                    <span className="truncate max-w-[90px]">{tagItem.name}</span>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Actions */}
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            <button
                              type="button"
                              onClick={() => setSelectedReviewFileId(item.id)}
                              className="px-2 py-1 rounded-md text-[10px] font-semibold bg-accent-subtle text-accent-text hover:bg-accent-solid hover:text-white border border-accent-border transition-colors cursor-pointer"
                            >
                              {t('aiHub.detailTagBtn')}
                            </button>
                            <button
                              type="button"
                              disabled={isMarking}
                              onClick={() => void handleMarkReview(item.id, 1, false)}
                              className={`px-2 py-1 rounded-md text-[10px] font-semibold flex items-center gap-1 border transition-colors cursor-pointer disabled:opacity-50 ${
                                level === 1
                                  ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50'
                                  : 'bg-bg-surface text-text-secondary hover:text-emerald-200 border-border-default hover:border-emerald-400/40'
                              }`}
                            >
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{t('aiHub.reviewedBtn')}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isMarking}
                              onClick={() => void handleMarkReview(item.id, 2, false)}
                              className={`px-2 py-1 rounded-md text-[10px] font-semibold flex items-center gap-1 border transition-colors cursor-pointer disabled:opacity-50 ${
                                level === 2
                                  ? 'bg-amber-500/25 text-amber-200 border-amber-400/50'
                                  : 'bg-bg-surface text-text-secondary hover:text-amber-200 border-border-default hover:border-amber-400/40'
                              }`}
                            >
                              <Star className={`w-3 h-3 ${level === 2 ? 'fill-amber-300' : ''}`} />
                              <span>{t('aiHub.goldBtn')}</span>
                            </button>
                            {level >= 1 && (
                              <button
                                type="button"
                                disabled={isMarking}
                                onClick={() => void handleMarkReview(item.id, 0, false)}
                                aria-label={t('aiHub.unmarkTitle')}
                                className="px-1.5 py-1 rounded-md text-[10px] text-text-muted hover:text-text-primary hover:bg-bg-raised cursor-pointer disabled:opacity-50"
                                title={t('aiHub.unmarkTitle')}
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
