import React, { useState, useCallback, useMemo } from 'react';
import type { MediaFileItem, TagItem, SearchQueryState } from '../types.ts';
import { useUploadQueue } from './useUploadQueue.ts';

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
            ? '現在「未タグ付け (Untagged)」一覧を表示中です。タグなしで追加するか、初期タグを選択するか確認してください。'
            : '現在タグが選択されていない一覧（「すべてのメディア」等）を表示中です。未タグのまま追加するか、付与するタグを選択してください。'
        );
        return reasons;
      }

      if (fromCurrentQuery && query.includeMode === 'OR' && targetTagIds.length > 1) {
        const names = targetTagIds.map((id) => getTagPathString(id)).join(' / ');
        reasons.push(
          `現在「OR（いずれかを含む）」モードで複数のタグ（${names}）を表示中です。すべてのタグを付与するか、特定のタグのみを付与するか確認してください。`
        );
      }

      for (const tid of targetTagIds) {
        const children = tags.filter((t) => t.parent_id === tid);
        if (children.length > 0 && (!fromCurrentQuery || query.recursive)) {
          const parentName = getTagPathString(tid);
          const childNames = children
            .slice(0, 4)
            .map((c) => `#${c.name}`)
            .join(', ');
          reasons.push(
            `タグ「${parentName}」には子タグ（${childNames}${
              children.length > 4 ? ' ほか' : ''
            }）が存在します。親タグ自体に紐付けるか、特定の子タグに紐付けるか選択できます。`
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
            merged.sort((a, b) => a.filename.localeCompare(b.filename, 'ja') * dir);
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
            : '未タグ (Untagged)';
        const pdfCount = info.uploadedItems.filter((f) => f.media_type === 'pdf').length;
        const issueSuffix =
          info.failedCount > 0
            ? `（${info.failedCount}件失敗）`
            : info.canceledCount > 0
            ? `（${info.canceledCount}件中止）`
            : '';
        setActionToast({
          message:
            pdfCount > 0 && query.mediaType !== 'pdf'
              ? `✅ ${info.doneCount}件を「${label}」へ追加しました（PDF ${pdfCount}件はPDF本棚で確認できます）${issueSuffix}`
              : `✅ ${info.doneCount}件のアップロードが完了しました（${label}）${issueSuffix}`,
        });
      } else if (info.failedCount > 0) {
        setActionToast({
          message: `❌ ${info.failedCount}件のアップロードに失敗しました（進捗パネルから再試行できます）`,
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
