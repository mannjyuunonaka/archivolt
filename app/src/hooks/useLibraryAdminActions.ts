import { useCallback } from 'react';
import type React from 'react';
import type {
  MediaFileItem,
  TagItem,
  TagPresetItem,
  UploadDefaultFolders,
  SearchQueryState,
  SystemStats,
  TagUpdatePayload,
} from '../types.ts';
import {
  prepareAndDownloadBatchMedia,
  formatDownloadBytes,
} from '../utils/downloadHelper.ts';
import { t } from '../i18n/index.ts';

interface UseLibraryAdminActionsOptions {
  files: MediaFileItem[];
  setFiles: React.Dispatch<React.SetStateAction<MediaFileItem[]>>;
  displayFiles: MediaFileItem[];
  stats: SystemStats | null;
  setStats: React.Dispatch<React.SetStateAction<SystemStats | null>>;
  setTags: React.Dispatch<React.SetStateAction<TagItem[]>>;
  tagPresets: TagPresetItem[];
  setTagPresets: React.Dispatch<React.SetStateAction<TagPresetItem[]>>;
  activePresetId: number | null;
  setActivePresetId: React.Dispatch<React.SetStateAction<number | null>>;
  activeSmartListId: number | null;
  setActiveSmartListId: React.Dispatch<React.SetStateAction<number | null>>;
  setUploadDefaults: React.Dispatch<React.SetStateAction<UploadDefaultFolders | null>>;
  query: SearchQueryState;
  setQuery: React.Dispatch<React.SetStateAction<SearchQueryState>>;
  selectedIds: Set<number>;
  setSelectedIds: React.Dispatch<React.SetStateAction<Set<number>>>;
  lastSelectedId: number | null;
  setLastSelectedId: React.Dispatch<React.SetStateAction<number | null>>;
  setTotalFilesCount: React.Dispatch<React.SetStateAction<number>>;
  previewFile: MediaFileItem | null;
  setPreviewFile: React.Dispatch<React.SetStateAction<MediaFileItem | null>>;
  isBatchDownloading: boolean;
  setIsBatchDownloading: React.Dispatch<React.SetStateAction<boolean>>;
  fetchTags: () => Promise<void>;
  fetchOtherMetadata: () => Promise<void>;
  refreshAll: () => Promise<void>;
  showToast: (message: string) => void;
  setActionToast: React.Dispatch<
    React.SetStateAction<{ message: string; undo?: () => Promise<void> } | null>
  >;
}

export function useLibraryAdminActions({
  files,
  setFiles,
  displayFiles,
  stats,
  setStats,
  setTags,
  tagPresets,
  setTagPresets,
  activePresetId,
  setActivePresetId,
  activeSmartListId,
  setActiveSmartListId,
  setUploadDefaults,
  query,
  setQuery,
  selectedIds,
  setSelectedIds,
  lastSelectedId,
  setLastSelectedId,
  setTotalFilesCount,
  previewFile,
  setPreviewFile,
  isBatchDownloading,
  setIsBatchDownloading,
  fetchTags,
  fetchOtherMetadata,
  refreshAll,
  showToast,
  setActionToast,
}: UseLibraryAdminActionsOptions) {
  const handleToggleFavorite = useCallback(
    async (fileId: number, isFavoriteOverride?: boolean) => {
      if (selectedIds.has(fileId) && selectedIds.size > 1) {
        const selectedFiles = files.filter((f) => selectedIds.has(f.id));
        const hasUnfavorite = selectedFiles.some((f) => !f.is_favorite);
        const newFavoriteState = hasUnfavorite ? 1 : 0;
        const newRatingVal = hasUnfavorite ? 5 : 0;

        const targetIdSet = new Set(selectedIds);
        setFiles((prev) =>
          prev.map((f) =>
            targetIdSet.has(f.id)
              ? { ...f, is_favorite: newFavoriteState, rating: newRatingVal }
              : f
          )
        );
        if (previewFile && targetIdSet.has(previewFile.id)) {
          setPreviewFile((prev) =>
            prev ? { ...prev, is_favorite: newFavoriteState, rating: newRatingVal } : null
          );
        }

        const countDiff = hasUnfavorite
          ? selectedFiles.filter((f) => !f.is_favorite).length
          : -selectedFiles.filter((f) => f.is_favorite).length;
        setStats((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            totalFavorites: Math.max(0, (prev.totalFavorites ?? 0) + countDiff),
          };
        });

        try {
          await fetch('/api/media/batch-favorite', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ids: Array.from(selectedIds),
              fileIds: Array.from(selectedIds),
              is_favorite: newFavoriteState,
              isFavorite: Boolean(newFavoriteState),
            }),
          });
        } catch (e) {
          console.error('Failed to batch toggle favorite:', e);
        }
        return;
      }

      const currentFile = files.find((f) => f.id === fileId);
      const isFavorite =
        isFavoriteOverride !== undefined ? isFavoriteOverride : !currentFile?.is_favorite;
      const favVal = isFavorite ? 1 : 0;
      const ratingVal = isFavorite ? 5 : 0;

      if (query.favoriteOnly && !isFavorite) {
        setFiles((prev) => prev.filter((f) => f.id !== fileId));
        setTotalFilesCount((prev) => Math.max(0, prev - 1));
        if (previewFile?.id === fileId) {
          const currentIdx = displayFiles.findIndex((df) => df.id === fileId);
          if (currentIdx !== -1) {
            const nextTarget =
              displayFiles[currentIdx + 1] ?? displayFiles[currentIdx - 1] ?? null;
            setPreviewFile(nextTarget);
            if (!nextTarget) {
              showToast(t('hook.triageComplete'));
            }
          }
        }
      } else {
        setFiles((prev) =>
          prev.map((f) =>
            f.id === fileId ? { ...f, is_favorite: favVal, rating: ratingVal } : f
          )
        );
        if (previewFile?.id === fileId) {
          setPreviewFile((prev) =>
            prev ? { ...prev, is_favorite: favVal, rating: ratingVal } : null
          );
        }
      }
      setStats((prev) =>
        prev
          ? {
              ...prev,
              totalFavorites: Math.max(
                0,
                (prev.totalFavorites ?? 0) + (isFavorite ? 1 : -1)
              ),
            }
          : null
      );

      try {
        const res = await fetch(`/api/media/${fileId}/favorite`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ isFavorite, is_favorite: favVal }),
        });
        if (!res.ok) {
          console.error('Failed to toggle favorite on server');
        }
      } catch (err) {
        console.error('Error toggling favorite:', err);
      }
    },
    [
      selectedIds,
      files,
      setFiles,
      displayFiles,
      previewFile,
      setPreviewFile,
      query.favoriteOnly,
      setTotalFilesCount,
      setStats,
      showToast,
    ]
  );

  const handleDropFilesToFavorite = useCallback(
    async (fileIds?: number[]) => {
      const targetIds =
        fileIds && fileIds.length > 0
          ? fileIds
          : selectedIds.size > 0
          ? Array.from(selectedIds)
          : [];
      if (targetIds.length === 0) return;

      const targetSet = new Set(targetIds);

      setFiles((prev) =>
        prev.map((f) => (targetSet.has(f.id) ? { ...f, is_favorite: 1, rating: 5 } : f))
      );
      if (previewFile && targetSet.has(previewFile.id)) {
        setPreviewFile((prev) => (prev ? { ...prev, is_favorite: 1, rating: 5 } : null));
      }

      try {
        const res = await fetch('/api/media/batch-favorite', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileIds: targetIds, isFavorite: true }),
        });
        if (res.ok) {
          setActionToast({
            message: t('hook.batchFavAdded', { count: targetIds.length }),
          });
          void fetchOtherMetadata();
        }
      } catch (err) {
        console.error('Failed to batch favorite files:', err);
      }
    },
    [selectedIds, setFiles, previewFile, setPreviewFile, setActionToast, fetchOtherMetadata]
  );

  const handleApplyTagPreset = useCallback(
    async (presetId: number) => {
      try {
        const res = await fetch(`/api/tag-presets/${presetId}/apply`, {
          method: 'POST',
        });
        if (res.ok) {
          setActivePresetId(presetId);
          localStorage.setItem('activeTagPresetId', String(presetId));
          await fetchTags();
          const p = tagPresets.find((tp) => tp.id === presetId);
          showToast(t('hook.presetApplied', { name: p?.name || t('hook.specifiedPreset') }));
        } else {
          showToast(t('hook.presetApplyFailed'));
        }
      } catch (e) {
        console.error(e);
        showToast(t('hook.presetApplyError'));
      }
    },
    [tagPresets, fetchTags, setActivePresetId, showToast]
  );

  const handleCreateTagPreset = useCallback(
    async (name: string, tagIds?: number[]) => {
      try {
        const res = await fetch('/api/tag-presets', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, tag_ids: tagIds }),
        });
        if (res.ok) {
          const data = await res.json();
          const newPreset: TagPresetItem = data.preset;
          setTagPresets((prev) => [...prev, newPreset]);
          setActivePresetId(newPreset.id);
          localStorage.setItem('activeTagPresetId', String(newPreset.id));
          showToast(t('hook.presetSaved', { name: newPreset.name }));
        } else {
          showToast(t('hook.presetSaveFailed'));
        }
      } catch (e) {
        console.error(e);
        showToast(t('hook.presetSaveError'));
      }
    },
    [setTagPresets, setActivePresetId, showToast]
  );

  const handleUpdateTagPreset = useCallback(
    async (presetId: number, name?: string, tagIds?: number[]) => {
      try {
        const res = await fetch(`/api/tag-presets/${presetId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name, tag_ids: tagIds }),
        });
        if (res.ok) {
          const data = await res.json();
          setTagPresets((prev) => prev.map((p) => (p.id === presetId ? data.preset : p)));
          showToast(t('hook.presetUpdated', { name: data.preset.name }));
        } else {
          showToast(t('hook.presetUpdateFailed'));
        }
      } catch (e) {
        console.error(e);
        showToast(t('hook.presetUpdateError'));
      }
    },
    [setTagPresets, showToast]
  );

  const handleDeleteTagPreset = useCallback(
    async (presetId: number) => {
      try {
        const res = await fetch(`/api/tag-presets/${presetId}`, {
          method: 'DELETE',
        });
        if (res.ok) {
          setTagPresets((prev) => prev.filter((p) => p.id !== presetId));
          if (activePresetId === presetId) {
            setActivePresetId(null);
            localStorage.removeItem('activeTagPresetId');
          }
          showToast(t('hook.presetDeleted'));
        } else {
          showToast(t('hook.presetDeleteFailed'));
        }
      } catch (e) {
        console.error(e);
        showToast(t('hook.presetDeleteError'));
      }
    },
    [activePresetId, setTagPresets, setActivePresetId, showToast]
  );

  const handleClearAllPins = useCallback(async () => {
    try {
      const res = await fetch('/api/tag-presets/clear-pins', {
        method: 'POST',
      });
      if (res.ok) {
        setActivePresetId(null);
        localStorage.removeItem('activeTagPresetId');
        await fetchTags();
        showToast(t('hook.allPinsCleared'));
      } else {
        showToast(t('hook.clearPinsFailed'));
      }
    } catch (e) {
      console.error(e);
      showToast(t('hook.clearPinsError'));
    }
  }, [fetchTags, setActivePresetId, showToast]);

  const handleReorderMedia = useCallback(
    async (movedIds: number[], targetId: number, dropPos: 'before' | 'after') => {
      const movedSet = new Set(movedIds);
      if (movedSet.has(targetId) && movedIds.length === 1) return;

      const movedItems: MediaFileItem[] = [];
      const remainingItems: MediaFileItem[] = [];

      for (const f of files) {
        if (movedSet.has(f.id)) {
          movedItems.push({ ...f });
        } else {
          remainingItems.push(f);
        }
      }

      if (movedItems.length === 0) return;

      let targetIndex = remainingItems.findIndex((f) => f.id === targetId);
      if (targetIndex === -1) {
        targetIndex = remainingItems.length;
      }

      const insertIndex = dropPos === 'before' ? targetIndex : targetIndex + 1;
      const newFiles = [...remainingItems];
      newFiles.splice(insertIndex, 0, ...movedItems);

      const prevItem = insertIndex > 0 ? newFiles[insertIndex - 1] : null;
      const nextItem =
        insertIndex + movedItems.length < newFiles.length
          ? newFiles[insertIndex + movedItems.length]
          : null;

      const prevOrder = prevItem ? (prevItem.custom_order ?? prevItem.id * 1000.0) : null;
      const nextOrder = nextItem ? (nextItem.custom_order ?? nextItem.id * 1000.0) : null;

      let startBase = 0;
      let step = 1000.0;
      if (prevOrder !== null && nextOrder !== null) {
        step = (nextOrder - prevOrder) / (movedItems.length + 1);
        startBase = prevOrder;
      } else if (prevOrder !== null) {
        step = 1000.0;
        startBase = prevOrder;
      } else if (nextOrder !== null) {
        step = 1000.0;
        startBase = nextOrder - step * (movedItems.length + 1);
      }

      movedItems.forEach((item, idx) => {
        item.custom_order = startBase + step * (idx + 1);
      });

      const previousFiles = files;
      setFiles(newFiles);

      setActionToast({
        message: t('hook.mediaReordered', { count: movedItems.length }),
        undo: async () => {
          setFiles(previousFiles);
          for (const item of previousFiles.filter((f) => movedSet.has(f.id))) {
            const ord = item.custom_order ?? item.id * 1000.0;
            await fetch('/api/media/reorder', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                movedIds: [item.id],
                prevOrder: ord - 1,
                nextOrder: ord + 1,
              }),
            });
          }
          setActionToast(null);
        },
      });

      try {
        const res = await fetch('/api/media/reorder', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            movedIds,
            prevOrder,
            nextOrder,
          }),
        });
        if (!res.ok) {
          throw new Error('Failed to save media order');
        }
      } catch (err) {
        console.error('[Reorder] Error saving media reorder:', err);
        setFiles(previousFiles);
        setActionToast({
          message: t('hook.mediaReorderFailed'),
        });
      }
    },
    [files, setFiles, setActionToast]
  );

  const handleRegenerateThumbnail = useCallback(
    async (fileId: number, timestamp?: number) => {
      try {
        let ts = timestamp;
        let newVersion: number | undefined;

        const res = await fetch(`/api/media/${fileId}/regenerate-thumbnail`, {
          method: 'POST',
        });
        const data = await res.json();
        if (data.success) {
          ts = data.timestamp || Date.now();
          newVersion = data.thumb_version;
        } else {
          setActionToast({ message: t('hook.thumbRegenFailed', { error: data.error || '' }) });
          return;
        }

        setFiles((prev) =>
          prev.map((f) =>
            f.id === fileId
              ? {
                  ...f,
                  thumb_version: newVersion ?? (f.thumb_version || 0) + 1,
                  _thumbTimestamp: ts,
                }
              : f
          )
        );
        if (previewFile?.id === fileId) {
          setPreviewFile((prev) =>
            prev
              ? {
                  ...prev,
                  thumb_version: newVersion ?? (prev.thumb_version || 0) + 1,
                  _thumbTimestamp: ts,
                }
              : null
          );
        }
        setActionToast({ message: t('hook.thumbRegenSuccess') });
      } catch (err) {
        console.error('Failed to regenerate thumbnail:', err);
        setActionToast({ message: t('hook.thumbRegenError') });
      }
    },
    [previewFile?.id, setFiles, setPreviewFile, setActionToast]
  );

  const handleBatchDownload = useCallback(
    async (fileIds: number[]) => {
      if (fileIds.length === 0 || isBatchDownloading) return;
      setIsBatchDownloading(true);
      try {
        const result = await prepareAndDownloadBatchMedia(fileIds);
        const sizeText = result.totalBytes > 0 ? ` (${formatDownloadBytes(result.totalBytes)})` : '';
        const missingNote =
          result.missingCount > 0
            ? t('hook.downloadMissingNote', { count: result.missingCount })
            : '';
        if (result.mode === 'single') {
          setActionToast({
            message: t('hook.downloadSingleStarted', {
              filename: result.filename,
              size: sizeText,
              missing: missingNote,
            }),
          });
        } else {
          setActionToast({
            message: t('hook.downloadZipStartedAdmin', {
              count: result.fileCount,
              size: sizeText,
              missing: missingNote,
            }),
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : t('hook.downloadStartFailed');
        setActionToast({ message: `❌ ${msg}` });
      } finally {
        setIsBatchDownloading(false);
      }
    },
    [isBatchDownloading, setIsBatchDownloading, setActionToast]
  );

  const handleBatchTrash = useCallback(
    async (restore: boolean) => {
      const fileIds = Array.from(selectedIds);
      if (fileIds.length === 0) return;

      setFiles((prev) => prev.filter((f) => !fileIds.includes(f.id)));
      setTotalFilesCount((prev) => Math.max(0, prev - fileIds.length));
      setSelectedIds(new Set());
      setLastSelectedId(null);

      try {
        await fetch('/api/media/batch-trash', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileIds, restore }),
        });
        void fetchOtherMetadata();
      } catch (err) {
        console.error('Batch trash error:', err);
        await refreshAll();
      }
    },
    [
      selectedIds,
      setFiles,
      setTotalFilesCount,
      setSelectedIds,
      setLastSelectedId,
      fetchOtherMetadata,
      refreshAll,
    ]
  );

  const handleTrashSingle = useCallback(
    async (fileId: number) => {
      setFiles((prev) => prev.filter((f) => f.id !== fileId));
      setTotalFilesCount((prev) => Math.max(0, prev - 1));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(fileId);
        if (next.size === 0) {
          setLastSelectedId(null);
        } else if (lastSelectedId === fileId) {
          const remaining = Array.from(next);
          setLastSelectedId(remaining.length > 0 ? remaining[remaining.length - 1] : null);
        }
        return next;
      });

      try {
        await fetch('/api/media/batch-trash', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileIds: [fileId], restore: false }),
        });
        void fetchOtherMetadata();
      } catch (err) {
        console.error('Single trash error:', err);
        await refreshAll();
      }
    },
    [
      lastSelectedId,
      setFiles,
      setTotalFilesCount,
      setSelectedIds,
      setLastSelectedId,
      fetchOtherMetadata,
      refreshAll,
    ]
  );

  const handleRotateFile = useCallback(
    async (fileId: number, nextRotation: number) => {
      setFiles((prev) =>
        prev.map((f) => (f.id === fileId ? { ...f, rotation: nextRotation } : f))
      );
      if (previewFile && previewFile.id === fileId) {
        setPreviewFile((prev) => (prev ? { ...prev, rotation: nextRotation } : null));
      }

      try {
        const res = await fetch(`/api/media/${fileId}/rotate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ direction: 'cw' }),
        });
        if (res.ok) {
          const data = await res.json();
          if (typeof data.rotation === 'number') {
            setFiles((prev) =>
              prev.map((f) => (f.id === fileId ? { ...f, rotation: data.rotation } : f))
            );
            if (previewFile && previewFile.id === fileId) {
              setPreviewFile((prev) => (prev ? { ...prev, rotation: data.rotation } : null));
            }
          }
        }
      } catch (err) {
        console.error('Rotate file error:', err);
      }
    },
    [previewFile, setFiles, setPreviewFile]
  );

  const handleEmptyTrash = useCallback(
    async (onlySelected = false) => {
      const fileIds = onlySelected ? Array.from(selectedIds) : undefined;
      const count = fileIds ? fileIds.length : (stats?.totalTrash ?? 0);
      if (!window.confirm(t('hook.confirmEmptyTrash', { count }))) {
        return;
      }
      await fetch('/api/media/empty-trash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ permanent: true, fileIds }),
      });
      setSelectedIds(new Set());
      setLastSelectedId(null);
      await refreshAll();
    },
    [selectedIds, stats?.totalTrash, setSelectedIds, setLastSelectedId, refreshAll]
  );

  const handleCreateTag = useCallback(
    async (
      name: string,
      parentId: number | null,
      color: string,
      isPinned: boolean,
      isCategory: boolean = false
    ) => {
      await fetch('/api/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          parent_id: parentId,
          color,
          is_pinned: isPinned,
          is_category: isCategory,
        }),
      });
      await refreshAll();
    },
    [refreshAll]
  );

  const handleUpdateTag = useCallback(
    async (id: number, payload: TagUpdatePayload) => {
      setTags((prev) =>
        prev.map((t) =>
          t.id === id
            ? {
                ...t,
                ...(payload.name !== undefined ? { name: payload.name } : {}),
                ...(payload.parent_id !== undefined ? { parent_id: payload.parent_id } : {}),
                ...(payload.color !== undefined ? { color: payload.color } : {}),
                ...(payload.is_pinned !== undefined ? { is_pinned: payload.is_pinned ? 1 : 0 } : {}),
                ...(payload.is_category !== undefined
                  ? { is_category: payload.is_category ? 1 : 0 }
                  : {}),
                ...(payload.is_exclusive !== undefined
                  ? { is_exclusive: payload.is_exclusive ? 1 : 0 }
                  : {}),
                ...(payload.description !== undefined ? { description: payload.description } : {}),
                ...(payload.aliases !== undefined ? { aliases: payload.aliases } : {}),
                ...(payload.facet_role !== undefined ? { facet_role: payload.facet_role } : {}),
                ...(payload.media_scope !== undefined ? { media_scope: payload.media_scope } : {}),
                ...(payload.media_domain !== undefined ? { media_domain: payload.media_domain } : {}),
                ...(payload.sort_order !== undefined ? { sort_order: payload.sort_order } : {}),
                ...(payload.sort_rule !== undefined ? { sort_rule: payload.sort_rule } : {}),
                ...(payload.pin_position !== undefined
                  ? { pin_position: payload.pin_position }
                  : {}),
                ...(payload.hide_unclassified_badge !== undefined
                  ? { hide_unclassified_badge: payload.hide_unclassified_badge ? 1 : 0 }
                  : {}),
                ...(payload.thumbnail_file_id !== undefined
                  ? { thumbnail_file_id: payload.thumbnail_file_id }
                  : {}),
              }
            : t
        )
      );

      try {
        const res = await fetch(`/api/tags/${id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (data.tag) {
          setTags((prev) => prev.map((t) => (t.id === id ? { ...t, ...data.tag } : t)));
        }
      } catch (e) {
        console.error('[App] handleUpdateTag error:', e);
        await refreshAll();
      }
    },
    [setTags, refreshAll]
  );

  const handleDeleteTag = useCallback(
    async (id: number, keepChildren: boolean = true) => {
      await fetch(`/api/tags/${id}?keepChildren=${keepChildren !== false}`, { method: 'DELETE' });
      setQuery((prev) => ({
        ...prev,
        includeTagIds: prev.includeTagIds.filter((tid) => tid !== id),
        excludeTagIds: prev.excludeTagIds.filter((tid) => tid !== id),
      }));
      await refreshAll();
    },
    [setQuery, refreshAll]
  );

  const handleSaveSmartList = useCallback(
    async (name: string, color: string, icon = 'Sparkles') => {
      await fetch('/api/smart-lists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, color, icon, query }),
      });
      await refreshAll();
    },
    [query, refreshAll]
  );

  const handleDeleteSmartList = useCallback(
    async (id: number) => {
      await fetch(`/api/smart-lists/${id}`, { method: 'DELETE' });
      if (activeSmartListId === id) {
        setActiveSmartListId(null);
      }
      await refreshAll();
    },
    [activeSmartListId, setActiveSmartListId, refreshAll]
  );

  const handleAddFolder = useCallback(
    async (name: string, folderPath: string) => {
      const res = await fetch('/api/folders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, folderPath }),
      });
      if (!res.ok) {
        const errData = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errData?.error || t('hook.folderAddFailed'));
      }
      setTimeout(() => void refreshAll(), 600);
      await refreshAll();
    },
    [refreshAll]
  );

  const handleRemoveFolder = useCallback(
    async (id: number) => {
      await fetch(`/api/folders/${id}`, { method: 'DELETE' });
      await refreshAll();
    },
    [refreshAll]
  );

  const handleSaveUploadDefaults = useCallback(
    async (next: UploadDefaultFolders) => {
      const res = await fetch('/api/folders/upload-defaults', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(next),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || t('hook.uploadDefaultsSaveFailed'));
      }
      if (data.uploadDefaults) {
        setUploadDefaults(data.uploadDefaults);
      }
      await refreshAll();
    },
    [setUploadDefaults, refreshAll]
  );

  const handleTriggerScan = useCallback(async () => {
    await fetch('/api/scan', { method: 'POST' });
    setTimeout(() => void refreshAll(), 800);
    await refreshAll();
  }, [refreshAll]);

  return {
    handleToggleFavorite,
    handleDropFilesToFavorite,
    handleApplyTagPreset,
    handleCreateTagPreset,
    handleUpdateTagPreset,
    handleDeleteTagPreset,
    handleClearAllPins,
    handleReorderMedia,
    handleRegenerateThumbnail,
    handleBatchDownload,
    handleBatchTrash,
    handleTrashSingle,
    handleRotateFile,
    handleEmptyTrash,
    handleCreateTag,
    handleUpdateTag,
    handleDeleteTag,
    handleSaveSmartList,
    handleDeleteSmartList,
    handleAddFolder,
    handleRemoveFolder,
    handleSaveUploadDefaults,
    handleTriggerScan,
  };
}
