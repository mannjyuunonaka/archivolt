import React, { useMemo } from 'react';
import {
  Search,
  ChevronRight,
  ChevronDown,
  FolderOpen,
  Tag as TagIcon,
  Target,
} from 'lucide-react';
import type { TagTreeNode } from '../../../types.ts';
import { getColorVisibilityClass } from '../../../constants/tagColors.ts';
import { useI18n } from '../../../i18n/index.ts';
import { filterTagTreeByName, getTagNodeCount } from './aiHubHelpers.ts';

export interface AiHubMissingFacetsTabProps {
  fullTree: TagTreeNode[];
  parentIds: ReadonlySet<number>;
  missingSearch: string;
  onMissingSearchChange: (value: string) => void;
  missingExpandedIds: ReadonlySet<number>;
  onToggleMissingExpand: (id: number) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  onRunTagAiSearch?: (tagName: string, includeAlreadyTagged: boolean) => void;
  onClose: () => void;
}

export const AiHubMissingFacetsTab: React.FC<AiHubMissingFacetsTabProps> = React.memo(({
  fullTree,
  parentIds,
  missingSearch,
  onMissingSearchChange,
  missingExpandedIds,
  onToggleMissingExpand,
  onExpandAll,
  onCollapseAll,
  onRunTagAiSearch,
  onClose,
}) => {
  const { t } = useI18n();

  const visibleMissingTree = useMemo(
    () => filterTagTreeByName(fullTree, missingSearch.trim().toLowerCase()),
    [fullTree, missingSearch]
  );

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
                onClick={() => onToggleMissingExpand(node.id)}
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

            {isExclusive && (
              <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-200 border border-amber-400/30 shrink-0">
                {t('aiHub.exclusiveChip')}
              </span>
            )}

            <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-bg-sunken text-text-muted border border-border-subtle font-mono tabular-nums-ui shrink-0">
              {getTagNodeCount(node)}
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

  return (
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
              onChange={(e) => onMissingSearchChange(e.target.value)}
              aria-label={t('aiHub.missingSearchPlaceholder')}
              placeholder={t('aiHub.missingSearchPlaceholder')}
              className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-bg-surface border border-border-input text-xs text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75"
            />
          </div>
          <button
            type="button"
            onClick={onExpandAll}
            className="px-2.5 py-1.5 rounded-lg text-xs text-text-secondary hover:text-text-primary bg-bg-surface hover:bg-bg-raised border border-border-default cursor-pointer"
          >
            {t('aiPanel.expandAll')}
          </button>
          <button
            type="button"
            onClick={onCollapseAll}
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
  );
});
