import React, { Suspense } from 'react';
import type { PdfSavedPayload } from './PdfLightboxStage.tsx';
import type {
  MediaFileItem,
  TagItem,
  TagPresetItem,
  TagUpdatePayload,
  WatchedFolderItem,
  UploadDefaultFolders,
  BookMetaSuggestions,
  SearchQueryState,
  SystemStats,
  AiStatusResponse,
} from '../types.ts';
import type { useUploadQueue } from '../hooks/useUploadQueue.ts';
import type { SingleFileTagToggleResult } from '../hooks/useFileTagBatchActions.ts';
import { lazyWithRetry } from '../utils/lazyWithRetry.ts';
import { t } from '../i18n/index.ts';

const MediaLightbox = lazyWithRetry(() =>
  import('./MediaLightbox.tsx').then((m) => ({ default: m.MediaLightbox }))
);
const ViewerSettingsModal = lazyWithRetry(() =>
  import('./modals/ViewerSettingsModal.tsx').then((m) => ({
    default: m.ViewerSettingsModal,
  }))
);
const AiHubModal = lazyWithRetry(() =>
  import('./modals/AiHubModal.tsx').then((m) => ({
    default: m.AiHubModal,
  }))
);
const UploadModal = lazyWithRetry(() =>
  import('./modals/UploadModal.tsx').then((m) => ({ default: m.UploadModal }))
);
const SaveSmartListModal = lazyWithRetry(() =>
  import('./modals/SaveSmartListModal.tsx').then((m) => ({
    default: m.SaveSmartListModal,
  }))
);
const FolderManagerModal = lazyWithRetry(() =>
  import('./modals/FolderManagerModal.tsx').then((m) => ({
    default: m.FolderManagerModal,
  }))
);
const BookMetaModal = lazyWithRetry(() =>
  import('./BookMetaModal.tsx').then((m) => ({ default: m.BookMetaModal }))
);
const TagAvatarCropModal = lazyWithRetry(() =>
  import('./TagAvatarCropModal.tsx').then((m) => ({ default: m.TagAvatarCropModal }))
);
const TagMergeModal = lazyWithRetry(() =>
  import('./TagMergeModal.tsx').then((m) => ({ default: m.TagMergeModal }))
);
const DuplicateResolverModal = lazyWithRetry(() =>
  import('./DuplicateResolverModal.tsx').then((m) => ({
    default: m.DuplicateResolverModal,
  }))
);
const StackManagerModal = lazyWithRetry(() =>
  import('./StackManagerModal.tsx').then((m) => ({ default: m.StackManagerModal }))
);
const AiSimilarModal = lazyWithRetry(() =>
  import('./AiSimilarModal.tsx').then((m) => ({ default: m.AiSimilarModal }))
);

export interface TagCropModalState {
  isOpen: boolean;
  tag: TagItem | null;
  imageUrl: string;
  fileId?: number;
}

interface AppModalsLayerProps {
  previewFile: MediaFileItem | null;
  setPreviewFile: React.Dispatch<React.SetStateAction<MediaFileItem | null>>;
  displayFiles: MediaFileItem[];
  files: MediaFileItem[];
  setFiles: React.Dispatch<React.SetStateAction<MediaFileItem[]>>;
  tags: TagItem[];
  setTags: React.Dispatch<React.SetStateAction<TagItem[]>>;
  tagPresets: TagPresetItem[];
  activePresetId: number | null;
  folders: WatchedFolderItem[];
  uploadDefaults: UploadDefaultFolders | null;
  stats: SystemStats | null;
  query: SearchQueryState;
  totalFilesCount: number;
  hasMoreFiles: boolean;
  selectedIds: Set<number>;
  selectedFilesCache: Map<number, MediaFileItem>;
  bookMetaSuggestions: BookMetaSuggestions;
  setBookMetaSuggestions: React.Dispatch<React.SetStateAction<BookMetaSuggestions>>;
  expandedIds: Set<number>;
  onToggleExpandTag: (id: number) => void;
  onCollapseAllTags: () => void;
  onExpandAllTags: () => void;
  isBookMetaModalOpen: boolean;
  setIsBookMetaModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isUploadOpen: boolean;
  setIsUploadOpen: React.Dispatch<React.SetStateAction<boolean>>;
  uploadInitialFiles: File[];
  setUploadInitialFiles: React.Dispatch<React.SetStateAction<File[]>>;
  uploadInitialTagIds: number[];
  uploadAmbiguityReasons: string[];
  uploadQueue: ReturnType<typeof useUploadQueue>;
  isSaveSmartOpen: boolean;
  setIsSaveSmartOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isFolderModalOpen: boolean;
  setIsFolderModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isMergeModalOpen: boolean;
  setIsMergeModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  mergeInitialSourceIds: number[];
  mergeInitialTargetId: number | null;
  stackManagerTargetFile: MediaFileItem | null;
  setStackManagerTargetFile: React.Dispatch<React.SetStateAction<MediaFileItem | null>>;
  isDuplicateModalOpen: boolean;
  setIsDuplicateModalOpen: React.Dispatch<React.SetStateAction<boolean>>;
  isViewerSettingsOpen: boolean;
  setIsViewerSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  viewerSettingsInitialTab?: 'gestures' | 'shortcuts' | 'ai';
  isAiHubOpen: boolean;
  setIsAiHubOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onRunTagAiSearch?: (tagName: string, includeAlreadyTagged: boolean) => void;
  aiSimilarTargetFile: MediaFileItem | null;
  setAiSimilarTargetFile: React.Dispatch<React.SetStateAction<MediaFileItem | null>>;
  tagCropModal: TagCropModalState;
  setTagCropModal: React.Dispatch<React.SetStateAction<TagCropModalState>>;
  setExternalEditingTag: React.Dispatch<React.SetStateAction<TagItem | null>>;
  setActionToast: React.Dispatch<
    React.SetStateAction<{ message: string; undo?: () => Promise<void> } | null>
  >;
  showToast: (message: string) => void;
  fetchTags: () => Promise<void>;
  refreshAll: () => Promise<void>;
  handleLoadMore: () => Promise<void>;
  handleApplyTagPreset: (presetId: number) => Promise<void>;
  handleCloseLightbox: () => void;
  handleNavigateLightbox: (nextFile: MediaFileItem) => void;
  handleSingleFileTagToggle: (
    fileId: number,
    tagId: number,
    hasTag: boolean,
    options?: { expandStacks?: boolean }
  ) => Promise<SingleFileTagToggleResult>;
  handleDismissMediaFromList: (mediaId: number) => void;
  handleTrashSingle: (fileId: number) => Promise<void>;
  handleRotateFile: (fileId: number, nextRotation: number) => Promise<void>;
  handleRegenerateThumbnail: (fileId: number, timestamp?: number) => Promise<void>;
  handleToggleFavorite: (fileId: number, isFavorite?: boolean) => Promise<void>;
  handleJumpToTag: (tagId: number, append?: boolean) => void;
  handleToggleExcludeTag: (tagId: number) => void;
  handleOpenTagCropModal: (tag: TagItem, imageUrl: string, fileId?: number) => void;
  handleUpdateTag?: (id: number, payload: TagUpdatePayload) => Promise<void>;
  handleOpenStackManager: (file: MediaFileItem) => void;
  handleStackUpdated: (stackId: number, updatedFiles: MediaFileItem[]) => void;
  handleStackDissolved: (stackId: number) => void;
  handleStackItemRemoved: (
    stackId: number,
    removedFileId: number,
    remainingFiles: MediaFileItem[]
  ) => void;
  handleCreateTag: (
    name: string,
    parentId: number | null,
    color: string,
    isPinned: boolean,
    isCategory?: boolean
  ) => Promise<void>;
  handleSaveSmartList: (name: string, color: string, icon?: string) => Promise<void>;
  handleAddFolder: (name: string, folderPath: string) => Promise<void>;
  handleRemoveFolder: (id: number) => Promise<void>;
  handleSaveUploadDefaults: (next: UploadDefaultFolders) => Promise<void>;
  handleTriggerScan: () => Promise<void>;
  handleAiStatusSync: (status: AiStatusResponse) => void;
}

export const AppModalsLayer: React.FC<AppModalsLayerProps> = React.memo(({
  previewFile,
  setPreviewFile,
  displayFiles,
  tags,
  setTags,
  tagPresets,
  activePresetId,
  folders,
  uploadDefaults,
  stats,
  query,
  totalFilesCount,
  hasMoreFiles,
  selectedIds,
  selectedFilesCache,
  bookMetaSuggestions,
  setBookMetaSuggestions,
  expandedIds,
  onToggleExpandTag,
  onCollapseAllTags,
  onExpandAllTags,
  isBookMetaModalOpen,
  setIsBookMetaModalOpen,
  isUploadOpen,
  setIsUploadOpen,
  uploadInitialFiles,
  setUploadInitialFiles,
  uploadInitialTagIds,
  uploadAmbiguityReasons,
  uploadQueue,
  isSaveSmartOpen,
  setIsSaveSmartOpen,
  isFolderModalOpen,
  setIsFolderModalOpen,
  isMergeModalOpen,
  setIsMergeModalOpen,
  mergeInitialSourceIds,
  mergeInitialTargetId,
  stackManagerTargetFile,
  setStackManagerTargetFile,
  isDuplicateModalOpen,
  setIsDuplicateModalOpen,
  isViewerSettingsOpen,
  setIsViewerSettingsOpen,
  viewerSettingsInitialTab = 'gestures',
  isAiHubOpen,
  setIsAiHubOpen,
  onRunTagAiSearch,
  aiSimilarTargetFile,
  setAiSimilarTargetFile,
  tagCropModal,
  setTagCropModal,
  setExternalEditingTag,
  setActionToast,
  showToast,
  fetchTags,
  refreshAll,
  handleLoadMore,
  handleApplyTagPreset,
  handleCloseLightbox,
  handleNavigateLightbox,
  handleSingleFileTagToggle,
  handleDismissMediaFromList,
  handleTrashSingle,
  handleRotateFile,
  handleRegenerateThumbnail,
  handleToggleFavorite,
  handleJumpToTag,
  handleToggleExcludeTag,
  handleOpenTagCropModal,
  handleUpdateTag,
  handleOpenStackManager,
  handleStackUpdated,
  handleStackDissolved,
  handleStackItemRemoved,
  handleCreateTag,
  handleSaveSmartList,
  handleAddFolder,
  handleRemoveFolder,
  handleSaveUploadDefaults,
  handleTriggerScan,
  handleAiStatusSync,
  setFiles,
}) => (
  <>
    {previewFile !== null && (
      <Suspense fallback={null}>
        <MediaLightbox
          file={previewFile}
          files={displayFiles}
          tags={tags}
          tagPresets={tagPresets}
          activePresetId={activePresetId}
          onApplyTagPreset={handleApplyTagPreset}
          activeFilterTagIds={query.includeTagIds}
          onClose={handleCloseLightbox}
          onNavigate={handleNavigateLightbox}
          onToggleFileTag={handleSingleFileTagToggle}
          onDismissMedia={handleDismissMediaFromList}
          onShowToast={showToast}
          onTrashSingle={handleTrashSingle}
          onRotateFile={handleRotateFile}
          onThumbnailUpdated={(id, ts) => handleRegenerateThumbnail(id, ts)}
          onToggleFavorite={handleToggleFavorite}
          onJumpToTag={handleJumpToTag}
          onToggleExcludeTag={handleToggleExcludeTag}
          onOpenTagEditModal={(tag) => setExternalEditingTag(tag)}
          onOpenTagCropModal={handleOpenTagCropModal}
          onUpdateTag={handleUpdateTag}
          onRefreshTags={fetchTags}
          onOpenStackManager={handleOpenStackManager}
          onStackUpdated={handleStackUpdated}
          onStackDissolved={handleStackDissolved}
          onStackItemRemoved={handleStackItemRemoved}
          onPdfPagesUpdated={(payload: PdfSavedPayload) => {
            const patchItem = (item: MediaFileItem): MediaFileItem =>
              item.id === payload.id
                ? {
                    ...item,
                    page_count: payload.page_count,
                    file_size: payload.file_size,
                    file_hash: payload.file_hash,
                    content_hash: payload.file_hash,
                    width: payload.width,
                    height: payload.height,
                    aspect_ratio: payload.aspect_ratio,
                    thumb_version: payload.thumb_version,
                    _thumbTimestamp: payload.timestamp,
                  }
                : item;
            setFiles((prev) => prev.map(patchItem));
            setPreviewFile((prev) => (prev && prev.id === payload.id ? patchItem(prev) : prev));
          }}
          totalCount={totalFilesCount || displayFiles.length}
          hasMore={hasMoreFiles}
          onLoadMore={handleLoadMore}
          expandedIds={expandedIds}
          onToggleExpandTag={onToggleExpandTag}
          onCollapseAllTags={onCollapseAllTags}
          onExpandAllTags={onExpandAllTags}
          onCreateTag={handleCreateTag}
          onOpenAiSimilar={(target) => setAiSimilarTargetFile(target)}
          bookMetaSuggestions={bookMetaSuggestions}
          onBookMetaUpdated={(updated) => {
            setFiles((prev) =>
              prev.map((f) => (f.id === updated.id ? { ...f, ...updated } : f))
            );
            setPreviewFile((prev) =>
              prev && prev.id === updated.id ? { ...prev, ...updated } : prev
            );
            void fetch('/api/media/book-meta-suggestions')
              .then((r) => (r.ok ? r.json() : null))
              .then((d) => {
                if (d) {
                  setBookMetaSuggestions({
                    authors: d.authors || [],
                    sourceWorks: d.sourceWorks || [],
                    seriesNames: d.seriesNames || [],
                  });
                }
              })
              .catch(() => {});
          }}
        />
      </Suspense>
    )}

    {isBookMetaModalOpen && (
      <Suspense fallback={null}>
        <BookMetaModal
          isOpen={isBookMetaModalOpen}
          files={(() => {
            const displayMap = new Map(displayFiles.map((f) => [f.id, f]));
            return Array.from(selectedIds)
              .map((id) => displayMap.get(id) || selectedFilesCache.get(id))
              .filter((f): f is MediaFileItem => Boolean(f));
          })()}
          suggestions={bookMetaSuggestions}
          onClose={() => setIsBookMetaModalOpen(false)}
          onSaved={(updates, nextSuggestions) => {
            const updateMap = new Map(updates.map((u) => [u.id, u]));
            setFiles((prev) =>
              prev.map((f) => {
                const u = updateMap.get(f.id);
                return u
                  ? {
                      ...f,
                      author: u.author,
                      source_work: u.source_work,
                      series_name: u.series_name,
                      volume_number: u.volume_number,
                    }
                  : f;
              })
            );
            if (nextSuggestions) {
              setBookMetaSuggestions(nextSuggestions);
            }
            setActionToast({
              message: t('toast.bookMetaSaved', { count: updates.length }),
            });
          }}
        />
      </Suspense>
    )}

    {isUploadOpen && (
      <Suspense fallback={null}>
        <UploadModal
          isOpen={isUploadOpen}
          tags={tags}
          folders={folders}
          uploadDefaults={uploadDefaults}
          bookMetaSuggestions={bookMetaSuggestions}
          initialFiles={uploadInitialFiles}
          initialTagIds={uploadInitialTagIds}
          ambiguityReasons={uploadAmbiguityReasons}
          uploadQueue={uploadQueue}
          onClose={() => {
            setIsUploadOpen(false);
            setUploadInitialFiles([]);
          }}
        />
      </Suspense>
    )}

    {isSaveSmartOpen && (
      <Suspense fallback={null}>
        <SaveSmartListModal
          isOpen={isSaveSmartOpen}
          query={query}
          onClose={() => setIsSaveSmartOpen(false)}
          onSave={handleSaveSmartList}
        />
      </Suspense>
    )}

    {isFolderModalOpen && (
      <Suspense fallback={null}>
        <FolderManagerModal
          isOpen={isFolderModalOpen}
          folders={folders}
          uploadDefaults={uploadDefaults}
          tags={tags}
          stats={stats}
          onClose={() => setIsFolderModalOpen(false)}
          onAddFolder={handleAddFolder}
          onRemoveFolder={handleRemoveFolder}
          onSaveUploadDefaults={handleSaveUploadDefaults}
          onTriggerScan={handleTriggerScan}
          onRefreshAll={refreshAll}
        />
      </Suspense>
    )}

    {isMergeModalOpen && (
      <Suspense fallback={null}>
        <TagMergeModal
          isOpen={isMergeModalOpen}
          tags={tags}
          initialSourceTagIds={mergeInitialSourceIds}
          initialTargetTagId={mergeInitialTargetId}
          onClose={() => setIsMergeModalOpen(false)}
          onMerged={(res) => {
            setActionToast({
              message: t('toast.tagsMerged', {
                mergedCount: res.mergedCount,
                targetName: res.targetTagName,
                affectedCount: res.affectedMediaCount,
              }),
            });
          }}
          onRefreshAll={refreshAll}
        />
      </Suspense>
    )}

    {Boolean(stackManagerTargetFile) && (
      <Suspense fallback={null}>
        <StackManagerModal
          isOpen={Boolean(stackManagerTargetFile)}
          onClose={() => setStackManagerTargetFile(null)}
          targetFile={stackManagerTargetFile}
          onStackUpdated={handleStackUpdated}
          onStackDissolved={handleStackDissolved}
          onSelectFile={(file) => setPreviewFile(file)}
        />
      </Suspense>
    )}

    {isDuplicateModalOpen && (
      <Suspense fallback={null}>
        <DuplicateResolverModal
          isOpen={isDuplicateModalOpen}
          onClose={() => setIsDuplicateModalOpen(false)}
          onResolved={() => void refreshAll()}
          onAiStatusChange={handleAiStatusSync}
        />
      </Suspense>
    )}

    {Boolean(aiSimilarTargetFile) && (
      <Suspense fallback={null}>
        <AiSimilarModal
          isOpen={Boolean(aiSimilarTargetFile)}
          targetFile={aiSimilarTargetFile}
          onClose={() => setAiSimilarTargetFile(null)}
          onAiStatusChange={handleAiStatusSync}
          onSelectFile={(selected) => {
            setPreviewFile(selected);
            setAiSimilarTargetFile(null);
          }}
        />
      </Suspense>
    )}

    {tagCropModal.isOpen && tagCropModal.tag && (
      <Suspense fallback={null}>
        <TagAvatarCropModal
          isOpen={tagCropModal.isOpen}
          tag={tagCropModal.tag}
          imageUrl={tagCropModal.imageUrl}
          fileId={tagCropModal.fileId}
          onClose={() => setTagCropModal((prev) => ({ ...prev, isOpen: false }))}
          onSuccess={(updatedTag) => {
            setTags((prev) =>
              prev.map((t) => (t.id === updatedTag.id ? { ...t, ...updatedTag } : t))
            );
            setActionToast({
              message: t('toast.tagAvatarSet', { name: updatedTag.name }),
            });
            void refreshAll();
          }}
        />
      </Suspense>
    )}

    {isViewerSettingsOpen && (
      <Suspense fallback={null}>
        <ViewerSettingsModal
          isOpen={isViewerSettingsOpen}
          onClose={() => setIsViewerSettingsOpen(false)}
          tags={tags}
          onUpdateTag={handleUpdateTag}
          onRefreshTags={fetchTags}
          onNotify={showToast}
          initialTab={viewerSettingsInitialTab}
        />
      </Suspense>
    )}

    {isAiHubOpen && (
      <Suspense fallback={null}>
        <AiHubModal
          isOpen={isAiHubOpen}
          onClose={() => setIsAiHubOpen(false)}
          tags={tags}
          onUpdateTag={handleUpdateTag}
          onRefreshTags={fetchTags}
          onRunTagAiSearch={onRunTagAiSearch}
          onOpenDuplicateModal={() => setIsDuplicateModalOpen(true)}
          onOpenFileInLightbox={(file) => {
            setIsAiHubOpen(false);
            setPreviewFile(file);
          }}
          onToggleFileTag={(fileId, tagId, hasTag) =>
            handleSingleFileTagToggle(fileId, tagId, hasTag)
          }
          onNotify={showToast}
        />
      </Suspense>
    )}
  </>
));
