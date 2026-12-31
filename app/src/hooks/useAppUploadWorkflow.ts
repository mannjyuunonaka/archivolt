import React, { useState, useCallback, useMemo } from 'react';
import type { MediaFileItem, TagItem, SearchQueryState } from '../types.ts';
import { useUploadQueue } from './useUploadQueue.ts';
import { getIntlLocale, t } from '../i18n/index.ts';

interface UseAppUploadWorkflowOptions {
  tags: TagItem[];
  tagMap: Map<number, TagItem>;
  query: SearchQueryState;
  draggingFileIds: number[];
  setFiles: React.Dispatch<React.SetStateAction<MediaFileItem[]>>;
  setTotalFilesCount: React.Dispatch<React.SetStateAction<number>>;
  refreshAll: () => Promise<void>;
  setActionToast: React.Dispatch<
    React.SetStateAction<{ message: string; undo?: () => Promise<void> } | null>
  >;
}

/**
 * アップロードキュー連携・タグ階層パス解決・曖昧さ判定・外部ファイルD&D制御フック
 */
export function useAppUploadWorkflow({
  tags,
  tagMap,
  query,
  draggingFileIds,
  setFiles,
  setTotalFilesCount,
  refreshAll,
  setActionToast,
}: UseAppUploadWorkflowOptions) {
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [uploadInitialFiles, setUploadInitialFiles] = useState<File[]>([]);
  const [uploadInitialTagIds, setUploadInitialTagIds] = useState<number[]>([]);
  const [uploadAmbiguityReasons, setUploadAmbiguityReasons] = useState<string[]>([]);
  const [isExternalFileDragging, setIsExternalFileDragging] = useState(false);

  const getTagPathString = useCallback(
    (tagId: number): string => {
      const chain: string[] = [];
      let curr: TagItem | undefined = tagMap.get(tagId);
      const visited = new Set<number>();
      while (curr && !visited.has(curr.id)) {
        visited.add(curr.id);
        chain.unshift(`#${curr.name}`);
        curr = curr.parent_id !== null ? tagMap.get(curr.parent_id) : undefined;
      }
      return chain.join(' > ');
    },
    [tagMap]
  );

  const computeUploadAmbiguity = useCallback(
    (targetTagIds: number[], fromCurrentQuery: boolean): string[] => {
      const reasons: string[] = [];
      if (targetTagIds.length === 0) {
        reasons.push(
          query.untaggedOnly
            ? t('hook.uploadAmbiguousUntagged')
            : t('hook.uploadAmbiguousAll')
        );
        return reasons;
      }

      if (fromCurrentQuery && query.includeMode === 'OR' && targetTagIds.length > 1) {
        const names = targetTagIds.map((id) => getTagPathString(id)).join(' / ');
        reasons.push(t('hook.uploadAmbiguousOr', { names }));
      }

      for (const tid of targetTagIds) {
        const children = tags.filter((tItem) => tItem.parent_id === tid);
        if (children.length > 0 && (!fromCurrentQuery || query.recursive)) {
          const parentName = getTagPathString(tid);
          const childNames = children
            .slice(0, 4)
            .map((c) => `#${c.name}`)
            .join(', ');
          reasons.push(
            t('hook.uploadAmbiguousChildren', {
              parent: parentName,
              children: childNames,
              more: children.length > 4 ? t('hook.uploadAmbiguousMore') : '',
            })
          );
        }
      }

      return reasons;
    },
    [query.untaggedOnly, query.includeMode, query.recursive, tags, getTagPathString]
  );

  const uploadQueue = useUploadQueue({
    onItemUploaded: (_item, createdFiles) => {
      if (!createdFiles || createdFiles.length === 0) return;
      const visibleNewItems = createdFiles.filter((f) =>
        query.mediaType === 'pdf'
          ? f.media_type === 'pdf'
          : query.mediaType === 'all'
          ? f.media_type !== 'pdf'
          : query.mediaType === 'animation'
          ? Boolean(f.is_animated)
          : f.media_type === query.mediaType
      );
      if (visibleNewItems.length > 0) {
        const newIdSet = new Set(visibleNewItems.map((f) => f.id));
        setFiles((prev) => {
          const merged = [...visibleNewItems, ...prev.filter((f) => !newIdSet.has(f.id))];
          const dir = query.sortOrder === 'asc' ? 1 : -1;
          if (query.sortBy === 'taken_at') {
            merged.sort((a, b) => {
              const ka = a.taken_at || a.created_at || '';
              const kb = b.taken_at || b.created_at || '';
              if (ka !== kb) return ka < kb ? -dir : dir;
              return (a.id - b.id) * dir;
            });
          } else if (query.sortBy === 'created_at') {
            merged.sort((a, b) => {
              const ka = a.created_at || '';
              const kb = b.created_at || '';
              if (ka !== kb) return ka < kb ? -dir : dir;
              return (a.id - b.id) * dir;
            });
          } else if (query.sortBy === 'filename') {
            merged.sort((a, b) => a.filename.localeCompare(b.filename, getIntlLocale()) * dir);
          } else if (query.sortBy === 'file_size') {
            merged.sort((a, b) => ((a.file_size || 0) - (b.file_size || 0)) * dir);
          }
          return merged;
        });
        setTotalFilesCount((prev) => prev + visibleNewItems.length);
      }
    },
    onBatchSettled: (info) => {
      if (info.doneCount > 0) {
        void refreshAll();
        const label =
          info.lastTagIds.length > 0
            ? info.lastTagIds.map((id) => getTagPathString(id)).join(' + ')
            : t('hook.uploadUntaggedLabel');
        const pdfCount = info.uploadedItems.filter((f) => f.media_type === 'pdf').length;
        const issueSuffix =
          info.failedCount > 0
            ? t('hook.uploadIssueFailed', { count: info.failedCount })
            : info.canceledCount > 0
            ? t('hook.uploadIssueCanceled', { count: info.canceledCount })
            : '';
        setActionToast({
          message:
            pdfCount > 0 && query.mediaType !== 'pdf'
              ? t('hook.uploadDoneWithPdf', {
                  count: info.doneCount,
                  label,
                  pdfCount,
                  suffix: issueSuffix,
                })
              : t('hook.uploadDone', {
                  count: info.doneCount,
                  label,
                  suffix: issueSuffix,
                }),
        });
      } else if (info.failedCount > 0) {
        setActionToast({
          message: t('hook.uploadFailedWithRetry', { count: info.failedCount }),
        });
      }
    },
  });

  const handleOpenUploadModal = useCallback(
    (filesToPreload: File[] = [], explicitTagIds?: number[], forceConfirm = false) => {
      const targetTagIds = explicitTagIds ?? query.includeTagIds;
      const fromQuery = explicitTagIds === undefined;
      const reasons = computeUploadAmbiguity(targetTagIds, fromQuery);

      if (
        filesToPreload.length > 0 &&
        !forceConfirm &&
        reasons.length === 0 &&
        targetTagIds.length > 0
      ) {
        uploadQueue.enqueueFiles(filesToPreload, {
          tagIds: targetTagIds,
          targetFolderId: 'auto',
        });
        return;
      }

      setUploadInitialFiles(filesToPreload);
      setUploadInitialTagIds(targetTagIds);
      setUploadAmbiguityReasons(reasons);
      setIsUploadOpen(true);
    },
    [query.includeTagIds, computeUploadAmbiguity, uploadQueue]
  );

  const handleOpenUploadModalBtn = useCallback(
    () => handleOpenUploadModal([], undefined, true),
    [handleOpenUploadModal]
  );

  const currentAmbiguityReasons = useMemo(
    () => computeUploadAmbiguity(query.includeTagIds, true),
    [computeUploadAmbiguity, query.includeTagIds]
  );

  const handleMainDragOver = useCallback(
    (e: React.DragEvent<HTMLElement>) => {
      const types = Array.from(e.dataTransfer.types);
      if (
        types.includes('Files') &&
        !types.includes('application/x-allusion-media') &&
        !types.includes('application/x-allusion-tag') &&
        draggingFileIds.length === 0 &&
        !isUploadOpen
      ) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (!isExternalFileDragging) {
          setIsExternalFileDragging(true);
        }
      }
    },
    [draggingFileIds.length, isExternalFileDragging, isUploadOpen]
  );

  const handleMainDragLeave = useCallback(
    (e: React.DragEvent<HTMLElement>) => {
      if (e.currentTarget.contains(e.relatedTarget as Node)) return;
      if (isExternalFileDragging) {
        setIsExternalFileDragging(false);
      }
    },
    [isExternalFileDragging]
  );

  const handleMainDrop = useCallback(
    (e: React.DragEvent<HTMLElement>) => {
      const types = Array.from(e.dataTransfer.types);
      if (
        types.includes('Files') &&
        !types.includes('application/x-allusion-media') &&
        !types.includes('application/x-allusion-tag')
      ) {
        e.preventDefault();
        setIsExternalFileDragging(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          handleOpenUploadModal(Array.from(e.dataTransfer.files), undefined, false);
        }
      }
    },
    [handleOpenUploadModal]
  );

  return {
    isUploadOpen,
    setIsUploadOpen,
    uploadInitialFiles,
    setUploadInitialFiles,
    uploadInitialTagIds,
    uploadAmbiguityReasons,
    isExternalFileDragging,
    setIsExternalFileDragging,
    getTagPathString,
    currentAmbiguityReasons,
    uploadQueue,
    handleOpenUploadModal,
    handleOpenUploadModalBtn,
    handleMainDragOver,
    handleMainDragLeave,
    handleMainDrop,
  };
}
