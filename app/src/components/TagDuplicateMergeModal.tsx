import React, { useState, useMemo, useEffect } from 'react';
import {
  X,
  Merge,
  Search,
  AlertTriangle,
  Check,
  CheckSquare,
  Square,
  Tag,
  ArrowRight,
  ShieldCheck,
  Layers,
  Sparkles,
  Info,
  Loader2,
  FolderTree,
  ChevronRight,
  ChevronDown,
} from 'lucide-react';
import type { TagItem, TagTreeNode } from '../types.ts';
import { buildTagTree } from './Sidebar.tsx';
import { useI18n } from '../i18n/index.ts';

interface TagDuplicateMergeModalProps {
  isOpen: boolean;
  tags: TagItem[];
  onClose: () => void;
  onRefreshAll: () => Promise<void>;
  onSuccessToast?: (msg: string) => void;
}

interface DuplicateGroup {
  name: string;
  tags: TagItem[];
  totalMedia: number;
}

export const TagDuplicateMergeModal: React.FC<TagDuplicateMergeModalProps> = ({
  isOpen,
  tags,
  onClose,
  onRefreshAll,
  onSuccessToast,
}) => {
  const { t, locale, intlLocale } = useI18n();
  const [groupSearch, setGroupSearch] = useState('');
  const [activeGroupName, setActiveGroupName] = useState<string | null>(null);
  const [selectedSourceTagIds, setSelectedSourceTagIds] = useState<Set<number>>(new Set());

  // Target tag state
  const [targetSearch, setTargetSearch] = useState('');
  const [targetTagId, setTargetTagId] = useState<number | null>(null);
  const [reparentChildren, setReparentChildren] = useState(true);
  const [targetTreeExpandedIds, setTargetTreeExpandedIds] = useState<Set<number>>(new Set());
  const [excludeCategoryHeaders, setExcludeCategoryHeaders] = useState<boolean>(true);

  // 階層ツリーデータの生成
  const targetTree = useMemo(() => buildTagTree(tags, { locale }), [tags, locale]);

  const toggleTargetTreeExpand = (id: number) => {
    setTargetTreeExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const expandAllTargetTree = () => {
    const parentIds = tags
      .filter((t) => tags.some((c) => c.parent_id === t.id))
      .map((t) => t.id);
    setTargetTreeExpandedIds(new Set(parentIds));
  };

  const collapseAllTargetTree = () => {
    setTargetTreeExpandedIds(new Set());
  };

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Map for fast tag lookup
  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);

  // Compute hierarchical path for each tag (e.g. "ゲームA / 衣装 / スーツ")
  const tagPathMap = useMemo(() => {
    const map = new Map<number, string>();
    const getPath = (id: number): string => {
      const cached = map.get(id);
      if (cached) return cached;
      const t = tagMap.get(id);
      if (!t) return '';
      if (!t.parent_id) {
        map.set(id, t.name);
        return t.name;
      }
      const pPath = getPath(t.parent_id);
      const res = pPath ? `${pPath} > ${t.name}` : t.name;
      map.set(id, res);
      return res;
    };
    for (const t of tags) {
      getPath(t.id);
    }
    return map;
  }, [tags, tagMap]);

  // 1. Detect duplicate tags (same name, 2+ occurrences), optionally excluding intentional category headers (e.g. 大/中/小 under works)
  const duplicateGroups = useMemo<DuplicateGroup[]>(() => {
    const map = new Map<string, TagItem[]>();
    for (const t of tags) {
      if (excludeCategoryHeaders && Boolean(t.is_category)) continue;
      const trimmed = t.name.trim();
      const lower = trimmed.toLowerCase();
      if (!map.has(lower)) {
        map.set(lower, []);
      }
      map.get(lower)!.push(t);
    }

    const groups: DuplicateGroup[] = [];
    for (const [, list] of map.entries()) {
      if (list.length >= 2) {
        const totalMedia = list.reduce((sum, item) => sum + (item.count ?? item.recursive_count ?? 0), 0);
        groups.push({
          name: list[0].name.trim(),
          tags: list,
          totalMedia,
        });
      }
    }

    // Sort by count of duplicates descending
    return groups.sort(
      (a, b) => b.tags.length - a.tags.length || a.name.localeCompare(b.name, intlLocale)
    );
  }, [tags, excludeCategoryHeaders, intlLocale]);

  // Filtered duplicate groups
  const filteredGroups = useMemo(() => {
    if (!groupSearch.trim()) return duplicateGroups;
    const q = groupSearch.trim().toLowerCase();
    return duplicateGroups.filter((g) => g.name.toLowerCase().includes(q));
  }, [duplicateGroups, groupSearch]);

  // Active duplicate group
  const activeGroup = useMemo(() => {
    if (!activeGroupName) return duplicateGroups[0] ?? null;
    return duplicateGroups.find((g) => g.name.toLowerCase() === activeGroupName.toLowerCase()) ?? duplicateGroups[0] ?? null;
  }, [duplicateGroups, activeGroupName]);

  // Recursive renderer for target hierarchy tree
  const renderTargetTreeNode = (node: TagTreeNode): React.ReactNode => {
    const hasChildren = node.children && node.children.length > 0;
    const isExpanded = targetTreeExpandedIds.has(node.id);
    const isSourceTag = selectedSourceTagIds.has(node.id);
    const isSelected = targetTagId === node.id;

    return (
      <div key={node.id} className="select-none">
        <div
          onClick={() => {
            if (!isSourceTag) {
              setTargetTagId(node.id);
            }
          }}
          style={{ paddingLeft: `${node.depth * 14 + 6}px` }}
          className={`group flex items-center justify-between gap-1 py-1.5 pr-2 rounded-lg text-xs transition-colors ${
            isSelected
              ? 'bg-emerald-600 text-white font-semibold shadow-xs'
              : isSourceTag
              ? 'opacity-35 cursor-not-allowed text-text-muted bg-bg-sunken'
              : 'hover:bg-bg-surface-hover text-text-secondary cursor-pointer'
          }`}
          title={isSourceTag ? t('dupMerge.cannotPickSource') : undefined}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {/* Expand / Collapse Button */}
            {hasChildren ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleTargetTreeExpand(node.id);
                }}
                aria-expanded={isExpanded}
                aria-label={isExpanded ? t('tagRow.collapseChildren') : t('tagRow.expandChildren')}
                className="w-4 h-4 flex items-center justify-center rounded hover:bg-white/10 text-text-muted hover:text-text-primary shrink-0 cursor-pointer"
              >
                {isExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
            ) : (
              <span className="w-4 h-4 shrink-0" />
            )}

            {/* Tag Color Dot */}
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: node.color || '#3b82f6' }}
            />

            {/* Tag Name */}
            <span className="truncate">
              #{node.name}
            </span>

            {isSourceTag && (
              <span className="text-[10px] text-amber-400/80 bg-amber-950/40 border border-amber-600/30 px-1 py-0.2 rounded font-normal shrink-0">
                {t('dupMerge.sourceBadge')}
              </span>
            )}
          </div>

          {/* Media Count Badge */}
          <span
            className={`text-[10px] font-mono tabular-nums-ui shrink-0 ml-1 ${
              isSelected ? 'text-emerald-100' : 'text-text-muted'
            }`}
          >
            {t('tagRow.itemCount', { count: node.recursive_count ?? node.count ?? 0 })}
          </span>
        </div>

        {/* Children */}
        {hasChildren && isExpanded && (
          <div className="space-y-0.5">
            {node.children.map((child) => renderTargetTreeNode(child))}
          </div>
        )}
      </div>
    );
  };

  // When active group changes, auto select all source tags in this group
  useEffect(() => {
    if (activeGroup) {
      setSelectedSourceTagIds(new Set(activeGroup.tags.map((t) => t.id)));
    }
  }, [activeGroup?.name]);

  // Reset state on open
  useEffect(() => {
    if (isOpen) {
      setGroupSearch('');
      setTargetSearch('');
      setTargetTagId(null);
      setReparentChildren(true);
      setErrorMsg('');
      setIsSubmitting(false);
      if (duplicateGroups.length > 0) {
        setActiveGroupName(duplicateGroups[0].name);
        setSelectedSourceTagIds(new Set(duplicateGroups[0].tags.map((t) => t.id)));
      }
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) return null;

  const targetTag = targetTagId ? tagMap.get(targetTagId) : null;

  // Search target tags
  const filteredTargetTags = tags
    .filter((t) => !selectedSourceTagIds.has(t.id))
    .filter((t) => {
      if (!targetSearch.trim()) return true;
      const q = targetSearch.trim().toLowerCase();
      const p = (tagPathMap.get(t.id) || t.name).toLowerCase();
      return p.includes(q);
    })
    .slice(0, 40);

  // Toggle selection for a single source tag
  const handleToggleSourceTag = (id: number) => {
    setSelectedSourceTagIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  // Toggle select all in active group
  const handleSelectAllInGroup = () => {
    if (!activeGroup) return;
    setSelectedSourceTagIds(new Set(activeGroup.tags.map((t) => t.id)));
  };

  const handleDeselectAllInGroup = () => {
    setSelectedSourceTagIds(new Set());
  };

  // Calculate sum of media for selected tags
  const selectedMediaCount = Array.from(selectedSourceTagIds).reduce((sum, id) => {
    const t = tagMap.get(id);
    return sum + (t?.count ?? t?.recursive_count ?? 0);
  }, 0);

  // Submit bulk merge
  const handleExecuteBulkMerge = async () => {
    if (selectedSourceTagIds.size === 0) {
      setErrorMsg(t('dupMerge.errNoSource'));
      return;
    }
    if (!targetTagId) {
      setErrorMsg(t('dupMerge.errNoTarget'));
      return;
    }

    const target = tagMap.get(targetTagId);
    const sourceCount = selectedSourceTagIds.size;
    const confirmText = t('dupMerge.confirmDialog', {
      count: sourceCount,
      group: activeGroup?.name || '',
      target: target?.name || '',
      media: selectedMediaCount,
      childAction: reparentChildren ? t('dupMerge.childPromote') : t('dupMerge.childMove'),
    });

    if (!window.confirm(confirmText)) {
      return;
    }

    setIsSubmitting(true);
    setErrorMsg('');

    try {
      const res = await fetch('/api/tags/bulk-merge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceTagIds: Array.from(selectedSourceTagIds),
          targetTagId,
          reparentChildrenToGrandparent: reparentChildren,
        }),
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || t('dupMerge.failed'));
      }

      const result = await res.json();
      onSuccessToast?.(
        t('dupMerge.successToast', {
          count: result.mergedCount,
          target: result.targetTagName,
          media: result.affectedMediaCount,
        })
      );

      await onRefreshAll();
      onClose();
    } catch (err) {
      console.error('[BulkMerge] Error:', err);
      setErrorMsg(err instanceof Error ? err.message : t('dupMerge.errorGeneric'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 animate-in fade-in duration-150"
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="tag-duplicate-merge-title"
        className="w-full max-w-5xl h-[92vh] max-h-[820px] bg-bg-surface border border-border-default rounded-2xl shadow-2xl flex flex-col overflow-hidden text-text-primary"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-border-default bg-bg-sunken flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-xl bg-purple-600/20 text-purple-400 border border-purple-500/30">
              <Merge className="w-5 h-5" />
            </div>
            <div>
              <h3 id="tag-duplicate-merge-title" className="text-sm font-bold text-text-primary flex items-center gap-2">
                {t('dupMerge.title')}
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono tabular-nums-ui font-bold bg-purple-500/20 text-purple-300 border border-purple-500/30">
                  {t('dupMerge.detectedBadge', { count: duplicateGroups.length })}
                </span>
              </h3>
              <p className="text-[11px] text-text-muted">
                {t('dupMerge.subtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1.5 rounded-lg text-text-muted hover:text-text-primary hover:bg-bg-raised transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Error notice */}
        {errorMsg && (
          <div className="mx-4 mt-3 p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 text-xs flex items-center gap-2 shrink-0">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Main 2-Pane Body */}
        <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
          {/* LEFT COLUMN: Duplicate Groups & Sub-tag Selection (w-7/12) */}
          <div className="flex-1 md:w-7/12 flex flex-col border-b md:border-b-0 md:border-r border-border-default min-h-0 bg-bg-sunken">
            {/* Left Top: Group Selection Tabs */}
            <div className="p-3 border-b border-border-subtle bg-bg-surface flex flex-col gap-2 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-text-secondary flex items-center gap-1.5 tabular-nums-ui">
                  <Layers className="w-3.5 h-3.5 text-blue-400" />
                  {t('dupMerge.groupsHeading', { count: filteredGroups.length })}
                </span>
                <label className="flex items-center gap-1.5 text-[11px] text-text-secondary cursor-pointer select-none ml-auto mr-2">
                  <input
                    type="checkbox"
                    checked={excludeCategoryHeaders}
                    onChange={(e) => setExcludeCategoryHeaders(e.target.checked)}
                    className="rounded border-border-strong accent-purple-500 cursor-pointer"
                  />
                  <span>{t('dupMerge.excludeCategories')}</span>
                </label>
                <div className="relative w-44">
                  <Search className="w-3 h-3 text-text-muted absolute left-2.5 top-2" />
                  <input
                    type="text"
                    value={groupSearch}
                    onChange={(e) => setGroupSearch(e.target.value)}
                    placeholder={t('dupMerge.groupSearch')}
                    aria-label={t('dupMerge.groupSearch')}
                    className="w-full pl-7 pr-2 py-1 text-xs rounded-lg bg-bg-canvas border border-border-default text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-accent-solid placeholder:text-text-muted"
                  />
                </div>
              </div>

              {/* Duplicate Group Chips */}
              <div className="flex items-center gap-1.5 overflow-x-auto py-1 no-scrollbar min-h-[38px]">
                {filteredGroups.length === 0 ? (
                  <span className="text-xs text-text-muted italic py-1">{t('dupMerge.noDuplicates')}</span>
                ) : (
                  filteredGroups.map((g) => {
                    const isSelected = activeGroup?.name.toLowerCase() === g.name.toLowerCase();
                    return (
                      <button
                        key={g.name}
                        type="button"
                        onClick={() => setActiveGroupName(g.name)}
                        aria-pressed={isSelected}
                        className={`px-2.5 py-1 rounded-lg text-xs font-medium shrink-0 flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                          isSelected
                            ? 'bg-purple-600 text-white shadow-md font-bold'
                            : 'bg-bg-raised hover:bg-bg-raised-hover text-text-secondary border border-border-default'
                        }`}
                      >
                        <span>#{g.name}</span>
                        <span
                          className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono tabular-nums-ui ${
                            isSelected ? 'bg-purple-800 text-purple-200' : 'bg-black/40 text-text-muted'
                          }`}
                        >
                          {t('dupMerge.dupCountChip', { count: g.tags.length })}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Left Middle: Selected Group Tags with Checkboxes */}
            <div className="flex-1 flex flex-col min-h-0 p-3 space-y-2">
              <div className="flex items-center justify-between shrink-0 pb-1 border-b border-border-subtle">
                <div className="text-xs text-text-muted tabular-nums-ui">
                  {t('dupMerge.groupDetailPrefix', {
                    name: activeGroup?.name || '',
                    count: activeGroup?.tags.length || 0,
                  })}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllInGroup}
                    className="text-[11px] text-accent-text hover:text-text-primary font-medium cursor-pointer"
                  >
                    {t('dupMerge.selectAll')}
                  </button>
                  <span className="text-text-muted">|</span>
                  <button
                    type="button"
                    onClick={handleDeselectAllInGroup}
                    className="text-[11px] text-text-muted hover:text-text-secondary font-medium cursor-pointer"
                  >
                    {t('dupMerge.deselectAll')}
                  </button>
                </div>
              </div>

              {/* Tag rows */}
              <div className="flex-1 overflow-y-auto overscroll-y-contain space-y-1 pr-1 custom-scrollbar">
                {activeGroup?.tags.map((tagItem) => {
                  const isChecked = selectedSourceTagIds.has(tagItem.id);
                  const path = tagPathMap.get(tagItem.id) || tagItem.name;
                  const mediaCount = tagItem.count ?? tagItem.recursive_count ?? 0;

                  return (
                    <div
                      key={tagItem.id}
                      onClick={() => handleToggleSourceTag(tagItem.id)}
                      className={`p-2 rounded-xl border flex items-center justify-between gap-3 cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                        isChecked
                          ? 'bg-purple-950/30 border-purple-500/50 text-text-primary'
                          : 'bg-bg-surface border-border-subtle text-text-muted hover:bg-bg-surface-hover hover:text-text-primary'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <button
                          type="button"
                          aria-pressed={isChecked}
                          aria-label={path}
                          className="text-purple-400 shrink-0 cursor-pointer"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleSourceTag(tagItem.id);
                          }}
                        >
                          {isChecked ? (
                            <CheckSquare className="w-4 h-4 fill-purple-600 text-white" />
                          ) : (
                            <Square className="w-4 h-4 text-text-muted" />
                          )}
                        </button>
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 shadow-xs"
                          style={{ backgroundColor: tagItem.color || '#3b82f6' }}
                        />
                        <div className="min-w-0 flex-1 truncate">
                          <div className="text-xs font-semibold truncate text-text-primary flex items-center gap-1.5">
                            <span className="truncate">#{tagItem.name}</span>
                            {Boolean(tagItem.is_category) && (
                              <span className="text-[9px] px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-200 border border-sky-400/35 shrink-0">
                                {t('tagRow.categoryBadge')}
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-text-muted truncate font-mono">
                            {path}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] font-mono tabular-nums-ui text-text-secondary px-2 py-0.5 rounded-md bg-bg-canvas border border-border-default">
                          {t('tagRow.itemCount', { count: mediaCount })}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* RIGHT COLUMN: Target Tag Selector & Execution Summary (w-5/12) */}
          <div className="flex-1 md:w-5/12 flex flex-col min-h-0 bg-bg-surface p-4 space-y-4">
            {/* Step 1: Destination Tag Selection */}
            <div className="space-y-2 flex-1 flex flex-col min-h-0">
              <label className="text-xs font-bold text-text-primary flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-emerald-400" />
                  {t('dupMerge.targetHeading')}
                </span>
                {targetTag && (
                  <span className="text-[10px] text-emerald-400 font-semibold bg-emerald-950/60 px-1.5 py-0.2 rounded border border-emerald-600/40">
                    {t('dupMerge.selectedBadge')}
                  </span>
                )}
              </label>

              {/* Selected Target Preview Card */}
              {targetTag ? (
                <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/50 flex items-center justify-between gap-3 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="w-3.5 h-3.5 rounded-full shrink-0 shadow-xs"
                      style={{ backgroundColor: targetTag.color || '#10b981' }}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-text-primary truncate">
                        #{targetTag.name}
                      </div>
                      <div className="text-[10px] text-emerald-300/80 truncate font-mono">
                        {tagPathMap.get(targetTag.id) || targetTag.name}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTargetTagId(null)}
                    aria-label={t('dupMerge.changeTitle')}
                    className="p-1 rounded text-text-muted hover:text-text-primary hover:bg-bg-raised text-xs shrink-0 cursor-pointer"
                    title={t('dupMerge.changeTitle')}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="p-2.5 rounded-xl bg-bg-sunken border border-dashed border-border-default text-center text-xs text-text-muted shrink-0">
                  {t('dupMerge.targetEmpty')}
                </div>
              )}

              {/* Search target & Tree Controls */}
              <div className="flex items-center gap-1.5 shrink-0">
                <div className="relative flex-1">
                  <Search className="w-3.5 h-3.5 text-text-muted absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={targetSearch}
                    onChange={(e) => setTargetSearch(e.target.value)}
                    placeholder={t('dupMerge.targetSearch')}
                    aria-label={t('dupMerge.targetSearch')}
                    className="w-full pl-8 pr-7 py-1.5 text-xs rounded-xl bg-bg-canvas border border-border-default text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-emerald-500 placeholder:text-text-muted"
                  />
                  {targetSearch && (
                    <button
                      type="button"
                      onClick={() => setTargetSearch('')}
                      aria-label={t('common.clear')}
                      className="absolute right-2 top-2 p-0.5 text-text-muted hover:text-text-primary rounded cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {!targetSearch.trim() && (
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={expandAllTargetTree}
                      className="px-2 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-[10px] text-text-secondary hover:text-text-primary border border-border-default cursor-pointer whitespace-nowrap transition-colors"
                      title={t('dupMerge.expandAllTitle')}
                    >
                      {t('dupMerge.expandAll')}
                    </button>
                    <button
                      type="button"
                      onClick={collapseAllTargetTree}
                      className="px-2 py-1.5 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-[10px] text-text-secondary hover:text-text-primary border border-border-default cursor-pointer whitespace-nowrap transition-colors"
                      title={t('dupMerge.collapseAllTitle')}
                    >
                      {t('dupMerge.collapseAll')}
                    </button>
                  </div>
                )}
              </div>

              {/* Target candidates: Tree or Flat Search Results */}
              <div className="flex-1 overflow-y-auto overscroll-y-contain space-y-0.5 border border-border-subtle rounded-xl p-1.5 bg-bg-canvas custom-scrollbar">
                {targetSearch.trim() ? (
                  filteredTargetTags.length > 0 ? (
                    filteredTargetTags.map((tagItem) => {
                      const isSelected = targetTagId === tagItem.id;
                      const path = tagPathMap.get(tagItem.id) || tagItem.name;

                      return (
                        <button
                          key={tagItem.id}
                          type="button"
                          onClick={() => setTargetTagId(tagItem.id)}
                          aria-pressed={isSelected}
                          className={`w-full p-2 rounded-lg text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-emerald-600 text-white font-semibold shadow-xs'
                              : 'hover:bg-bg-surface-hover text-text-secondary'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1">
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: tagItem.color || '#3b82f6' }}
                            />
                            <div className="truncate">
                              <span className="font-bold">#{tagItem.name}</span>
                              <span className="text-[10px] text-text-muted ml-1.5 font-mono">
                                ({path})
                              </span>
                            </div>
                          </div>
                          <span className="text-[10px] font-mono tabular-nums-ui text-text-muted shrink-0">
                            {t('tagRow.itemCount', { count: tagItem.recursive_count ?? tagItem.count ?? 0 })}
                          </span>
                        </button>
                      );
                    })
                  ) : (
                    <div className="p-4 text-center text-xs text-text-muted">
                      {t('dupMerge.noTargetMatch')}
                    </div>
                  )
                ) : (
                  targetTree.length > 0 ? (
                    targetTree.map((node) => renderTargetTreeNode(node))
                  ) : (
                    <div className="p-4 text-center text-xs text-text-muted">
                      {t('dupMerge.noTags')}
                    </div>
                  )
                )}
              </div>

              {/* Selected Path Breadcrumb Indicator */}
              {targetTag && (
                <div className="px-3 py-2 rounded-xl bg-emerald-950/30 border border-emerald-500/30 shrink-0 text-xs">
                  <div className="text-[10px] text-emerald-400 font-semibold mb-0.5 flex items-center gap-1">
                    <Check className="w-3 h-3 text-emerald-400" />
                    {t('dupMerge.confirmedPath')}
                  </div>
                  <div className="text-text-primary font-mono text-[11px] truncate" title={tagPathMap.get(targetTag.id) || targetTag.name}>
                    {tagPathMap.get(targetTag.id) || targetTag.name}
                  </div>
                </div>
              )}
            </div>

            {/* Step 2: Safety Reparenting Option */}
            <div className="p-3 rounded-xl bg-bg-raised border border-border-subtle space-y-2 shrink-0">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={reparentChildren}
                  onChange={(e) => setReparentChildren(e.target.checked)}
                  className="mt-0.5 rounded text-emerald-600 focus:ring-0 cursor-pointer"
                />
                <div className="text-xs">
                  <div className="font-bold text-text-primary flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    {t('dupMerge.promoteTitle')}
                  </div>
                  <p className="text-[11px] text-text-muted mt-0.5">
                    {t('dupMerge.promoteDesc')}
                  </p>
                </div>
              </label>
            </div>

            {/* Step 3: Execution Summary & Button */}
            <div className="p-3.5 rounded-xl bg-gradient-to-br from-bg-raised to-bg-sunken border border-purple-500/30 space-y-3 shrink-0">
              <div className="text-xs space-y-1">
                <div className="flex items-center justify-between text-text-secondary">
                  <span>{t('dupMerge.summarySources')}</span>
                  <span className="font-bold text-text-primary font-mono tabular-nums-ui text-sm">
                    {t('dupMerge.summarySourcesVal', { count: selectedSourceTagIds.size })}
                  </span>
                </div>
                <div className="flex items-center justify-between text-text-secondary">
                  <span>{t('dupMerge.summaryMedia')}</span>
                  <span className="font-bold text-purple-300 font-mono tabular-nums-ui text-sm">
                    {t('dupMerge.summaryMediaVal', { count: selectedMediaCount })}
                  </span>
                </div>
                <div className="flex items-center justify-between text-text-secondary">
                  <span>{t('dupMerge.summaryTarget')}</span>
                  <span className="font-bold text-emerald-400 truncate max-w-[180px]">
                    {targetTag ? `#${targetTag.name}` : t('dupMerge.unselected')}
                  </span>
                </div>
              </div>

              <button
                type="button"
                disabled={isSubmitting || selectedSourceTagIds.size === 0 || !targetTagId}
                onClick={handleExecuteBulkMerge}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-purple-600 to-blue-600 hover:from-purple-500 hover:to-blue-500 text-white font-bold text-xs shadow-lg shadow-purple-600/30 flex items-center justify-center gap-2 disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] active:scale-[0.99]"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-white" />
                    <span>{t('dupMerge.running')}</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 text-purple-200" />
                    <span>{t('dupMerge.executeBtn')}</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
