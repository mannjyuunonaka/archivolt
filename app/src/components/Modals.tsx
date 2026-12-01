import React, { useState, useEffect, useMemo, useCallback, useRef, useId } from 'react';
import {
  X,
  Upload,
  FolderPlus,
  RefreshCw,
  HardDrive,
  Database,
  Bookmark,
  Check,
  Trash2,
  Smartphone,
  AlertTriangle,
  GitBranch,
  ChevronRight,
  Activity,
  Link2,
  Sparkles,
  CheckCircle2,
  Clock,
  ShieldCheck,
  Cpu,
  Server,
  Star,
  Film,
  FolderTree,
  Flame,
} from 'lucide-react';
import type {
  TagItem,
  WatchedFolderItem,
  UploadDefaultFolders,
  SearchQueryState,
  SystemStats,
  SystemStatusResponse,
  MediaFileItem,
} from '../types.ts';
import { TagColorPicker } from './TagColorPicker.tsx';
import { HierarchicalTagPicker } from './HierarchicalTagPicker.tsx';
import { useTagTreeExpandedState } from '../hooks/useTagTreeExpandedState.ts';

interface UploadModalProps {
  isOpen: boolean;
  tags: TagItem[];
  folders?: WatchedFolderItem[];
  uploadDefaults?: UploadDefaultFolders | null;
  initialFiles?: File[];
  initialTagIds?: number[];
  ambiguityReasons?: string[];
  onClose: () => void;
  onUploaded: (uploadedCount?: number, appliedTagIds?: number[], newFiles?: MediaFileItem[]) => Promise<void>;
}

export const UploadModal: React.FC<UploadModalProps> = ({
  isOpen,
  tags,
  folders = [],
  uploadDefaults,
  initialFiles,
  initialTagIds,
  ambiguityReasons = [],
  onClose,
  onUploaded,
}) => {
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<Set<number>>(new Set());
  const [targetFolderId, setTargetFolderId] = useState<number | 'auto'>('auto');
  const [isUploading, setIsUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [isDragOverDropzone, setIsDragOverDropzone] = useState(false);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { expandedIds, toggleExpand, expandAll, collapseAll } = useTagTreeExpandedState();

  const enabledFolders = useMemo(() => folders.filter((f) => Boolean(f.enabled)), [folders]);
  const folderMap = useMemo(() => new Map(enabledFolders.map((f) => [f.id, f])), [enabledFolders]);
  const resolvedDefaultFolder = useMemo(
    () =>
      (uploadDefaults?.defaultFolderId ? folderMap.get(uploadDefaults.defaultFolderId) : undefined) ??
      enabledFolders.find((f) => Boolean(f.is_default_inbox)) ??
      enabledFolders[0],
    [uploadDefaults, folderMap, enabledFolders]
  );
  const resolvedPdfFolder = useMemo(
    () =>
      (uploadDefaults?.pdfFolderId ? folderMap.get(uploadDefaults.pdfFolderId) : undefined) ??
      resolvedDefaultFolder,
    [uploadDefaults, folderMap, resolvedDefaultFolder]
  );

  const tagMap = useMemo(() => new Map(tags.map((t) => [t.id, t])), [tags]);
  const allParentTagIds = useMemo(() => {
    const parentIds = new Set<number>();
    for (const t of tags) {
      if (t.parent_id !== null) parentIds.add(t.parent_id);
    }
    return Array.from(parentIds);
  }, [tags]);

  useEffect(() => {
    if (isOpen) {
      const filesList = initialFiles && initialFiles.length > 0 ? initialFiles : [];
      setSelectedFiles(filesList);
      setSelectedTagIds(new Set(initialTagIds || []));
      setErrorMsg('');
      setTargetFolderId('auto');
    }
  }, [isOpen, initialFiles, initialTagIds]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [isOpen]);

  // Fallback light-dismiss for browsers without native <dialog closedby="any">
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || !isOpen || isUploading || 'closedBy' in HTMLDialogElement.prototype) return;
    const outside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    const onDown = (e: PointerEvent) => {
      pressedOutside = outside(e);
    };
    const onUp = (e: PointerEvent) => {
      if (pressedOutside && outside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };
    dialog.addEventListener('pointerdown', onDown);
    dialog.addEventListener('pointerup', onUp);
    return () => {
      dialog.removeEventListener('pointerdown', onDown);
      dialog.removeEventListener('pointerup', onUp);
    };
  }, [isOpen, isUploading]);

  const getTagAncestors = (tagId: number): TagItem[] => {
    const chain: TagItem[] = [];
    let curr: TagItem | undefined = tagMap.get(tagId);
    const visited = new Set<number>();
    while (curr && !visited.has(curr.id)) {
      visited.add(curr.id);
      chain.unshift(curr);
      curr = curr.parent_id !== null ? tagMap.get(curr.parent_id) : undefined;
    }
    return chain;
  };

  // Ancestor tags of currently selected tags that are not yet directly selected
  const unselectedAncestorIds = useMemo(() => {
    const ancestors = new Set<number>();
    for (const tid of selectedTagIds) {
      const chain = getTagAncestors(tid);
      for (const item of chain) {
        if (item.id !== tid && !selectedTagIds.has(item.id)) {
          ancestors.add(item.id);
        }
      }
    }
    return Array.from(ancestors);
  }, [selectedTagIds, tagMap]);

  if (!isOpen) return null;

  const toggleTag = (id: number) => {
    setSelectedTagIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAddAllAncestors = () => {
    setSelectedTagIds((prev) => {
      const next = new Set(prev);
      for (const aid of unselectedAncestorIds) {
        next.add(aid);
      }
      return next;
    });
  };

  const handleDialogClose = () => {
    if (dialogRef.current) {
      dialogRef.current.returnValue = '';
    }
    onClose();
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedFiles.length === 0) return;
    setIsUploading(true);
    setErrorMsg('');

    try {
      const appliedIds = Array.from(selectedTagIds);
      const formData = new FormData();
      for (const file of selectedFiles) {
        formData.append('files', file);
      }
      formData.append('tags', appliedIds.join(','));
      formData.append('tagIds', JSON.stringify(appliedIds));
      if (targetFolderId !== 'auto') {
        formData.append('targetFolderId', String(targetFolderId));
      }

      const res = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Upload failed');
      }
      const data = await res.json();
      const count = selectedFiles.length;
      const returnedFiles: MediaFileItem[] =
        data.files && data.files.length > 0
          ? data.files
          : data.file
          ? [data.file]
          : [];
      await onUploaded(count, appliedIds, returnedFiles);
      setSelectedFiles([]);
      setSelectedTagIds(new Set());
      onClose();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={handleDialogClose}
      onCancel={(e) => {
        if (isUploading) e.preventDefault();
      }}
      {...({ closedby: isUploading ? 'none' : 'any' } as Record<string, string>)}
      className="archivolt-dialog w-[calc(100vw-1.5rem)] max-w-5xl rounded-2xl shadow-2xl"
    >
      <form
        onSubmit={handleUpload}
        className="flex flex-col max-h-[88dvh] rounded-2xl bg-[#202024] border border-[#2e2e34] overflow-hidden text-zinc-100"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#2e2e34] flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Upload className="w-4 h-4 text-blue-400 shrink-0" />
            <h1 id={titleId} className="text-sm sm:text-base font-bold text-white truncate">
              {initialFiles && initialFiles.length > 0
                ? 'ドロップしたファイルのアップロード'
                : 'メディアを追加'}
            </h1>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isUploading}
            aria-label="閉じる"
            className="text-zinc-400 hover:text-white disabled:opacity-40 p-1 rounded-lg hover:bg-white/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 2-Column Body (fits without modal-level scrolling on desktop/tablet) */}
        <div className="flex-1 min-h-0 p-4 sm:p-5 grid grid-cols-1 md:grid-cols-12 gap-4 overflow-y-auto md:overflow-hidden">
          {/* Left Column: Files, Destination, PDF Meta, Selected Tags */}
          <div className="md:col-span-5 flex flex-col gap-3 min-h-0 md:overflow-y-auto md:pr-1">
            {ambiguityReasons.length > 0 && (
              <div className="p-2.5 rounded-xl bg-amber-500/15 border border-amber-500/40 space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-bold text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>付与タグを確認してください</span>
                </div>
                <ul className="text-[11px] text-amber-100/90 space-y-0.5 list-disc list-inside">
                  {ambiguityReasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* File Dropzone / Selected Files */}
            <label
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragOverDropzone(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragOverDropzone(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDragOverDropzone(false);
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  const dropped = Array.from(e.dataTransfer.files);
                  setSelectedFiles((prev) => [...prev, ...dropped]);
                }
              }}
              className={`block border-2 border-dashed rounded-xl p-3.5 cursor-pointer transition-colors ${
                isDragOverDropzone
                  ? 'border-blue-400 bg-blue-500/15'
                  : selectedFiles.length > 0
                  ? 'border-emerald-500/40 bg-emerald-500/10 hover:border-emerald-400/70'
                  : 'border-[#3f3f46] hover:border-blue-500 bg-[#18181b] text-center'
              }`}
            >
              <input
                type="file"
                multiple
                accept="image/*,video/*,application/pdf,.heic,.heif,.mkv,.mov,.pdf"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    const picked = Array.from(e.target.files);
                    setSelectedFiles((prev) => (prev.length > 0 ? [...prev, ...picked] : picked));
                    e.target.value = '';
                  }
                }}
                className="hidden"
              />
              {selectedFiles.length === 0 ? (
                <div className="py-2">
                  <Upload className="w-6 h-6 text-blue-400 mx-auto mb-1.5" />
                  <div className="text-xs font-medium text-zinc-200">
                    クリックまたはドラッグ＆ドロップで追加
                  </div>
                  <div className="text-[11px] text-zinc-500 mt-0.5">
                    画像 / 動画 / PDF（複数選択可）
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-emerald-300">
                      {selectedFiles.length} 件選択中（クリック/ドロップで追加）
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setSelectedFiles([]);
                      }}
                      className="text-[11px] text-zinc-400 hover:text-rose-300 underline shrink-0"
                    >
                      クリア
                    </button>
                  </div>
                  <div className="max-h-24 overflow-y-auto overscroll-y-contain flex flex-wrap gap-1">
                    {selectedFiles.slice(0, 12).map((f, i) => (
                      <span
                        key={`${f.name}-${i}`}
                        className="px-2 py-0.5 rounded bg-black/40 text-[10px] text-zinc-300 font-mono truncate max-w-[170px]"
                      >
                        {f.name}
                      </span>
                    ))}
                    {selectedFiles.length > 12 && (
                      <span className="px-2 py-0.5 rounded bg-black/40 text-[10px] text-zinc-400">
                        +他 {selectedFiles.length - 12} 件
                      </span>
                    )}
                  </div>
                </div>
              )}
            </label>

            {/* Destination Folder */}
            {enabledFolders.length > 0 && (
              <div className="p-2.5 rounded-xl bg-[#18181b] border border-[#2e2e34] space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200 shrink-0">
                    <HardDrive className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    <span>保存先</span>
                  </div>
                  <select
                    value={targetFolderId}
                    onChange={(e) => {
                      const val = e.target.value;
                      setTargetFolderId(val === 'auto' ? 'auto' : Number(val));
                    }}
                    className="bg-[#121214] border border-[#3f3f46] rounded-lg px-2 py-1 text-xs text-zinc-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-blue-500 min-w-0 flex-1"
                  >
                    <option value="auto">
                      自動（既定: {resolvedDefaultFolder?.name ?? 'inbox'}）
                    </option>
                    {enabledFolders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                </div>
                {targetFolderId === 'auto' &&
                  resolvedPdfFolder &&
                  resolvedPdfFolder.id !== resolvedDefaultFolder?.id && (
                    <div className="text-[11px] text-zinc-400">
                      PDF は <code className="text-rose-300">{resolvedPdfFolder.name}</code> へ自動振り分け
                    </div>
                  )}
              </div>
            )}

            {/* Selected Tags Summary */}
            <div className="p-2.5 rounded-xl bg-[#18181b] border border-[#2e2e34] space-y-2 flex-1 min-h-0 flex flex-col">
              <div className="flex items-center justify-between gap-2 shrink-0">
                <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5 text-blue-400" />
                  <span>付与するタグ ({selectedTagIds.size}件)</span>
                </span>
                <div className="flex items-center gap-2">
                  {unselectedAncestorIds.length > 0 && (
                    <button
                      type="button"
                      onClick={handleAddAllAncestors}
                      title="選択中タグの親階層タグも直接付与します"
                      className="text-[11px] px-1.5 py-0.5 rounded bg-blue-600/25 hover:bg-blue-600/40 border border-blue-500/40 text-blue-200 font-medium transition-colors"
                    >
                      + 親タグも付与
                    </button>
                  )}
                  {selectedTagIds.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedTagIds(new Set())}
                      className="text-[11px] text-zinc-400 hover:text-white underline"
                    >
                      クリア
                    </button>
                  )}
                </div>
              </div>

              {selectedTagIds.size === 0 ? (
                <div className="text-xs text-zinc-400 py-1">
                  未選択（未タグとして登録されます）
                </div>
              ) : (
                <div className="flex flex-wrap gap-1.5 overflow-y-auto overscroll-y-contain pr-0.5">
                  {Array.from(selectedTagIds).map((tid) => {
                    const tag = tagMap.get(tid);
                    if (!tag) return null;
                    const ancestors = getTagAncestors(tid);
                    return (
                      <div
                        key={tid}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold text-white shadow-xs border border-white/15"
                        style={{ backgroundColor: tag.color }}
                      >
                        <span className="flex items-center gap-0.5">
                          {ancestors.map((anc, idx) => (
                            <React.Fragment key={anc.id}>
                              {idx > 0 && <ChevronRight className="w-3 h-3 opacity-75" />}
                              <span
                                className={
                                  idx < ancestors.length - 1 ? 'opacity-85 font-normal' : 'font-bold'
                                }
                              >
                                {anc.name}
                              </span>
                            </React.Fragment>
                          ))}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleTag(tid)}
                          className="ml-0.5 hover:bg-black/20 rounded p-0.5"
                          title="このタグを外す"
                          aria-label={`${tag.name}を外す`}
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

          {/* Right Column: Unified Hierarchical Tag Tree Picker */}
          <div className="md:col-span-7 flex flex-col min-h-[300px] md:min-h-0">
            <HierarchicalTagPicker
              tags={tags}
              assignedTagIds={selectedTagIds}
              onToggleTag={toggleTag}
              title="タグリストから選択（タップでON/OFF）"
              className="h-full min-h-0 w-full shadow-none border-[#2e2e34]"
              listClassName="flex-1 min-h-0"
              autoFocusSearch={false}
              disableEscapeHandler={true}
              expandedIds={expandedIds}
              onToggleExpand={toggleExpand}
              onExpandAll={() => expandAll(allParentTagIds)}
              onCollapseAll={collapseAll}
            />
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#2e2e34] bg-[#18181c] flex items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-rose-400 truncate">{errorMsg}</div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isUploading}
              className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-300 text-xs font-medium transition-colors"
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={selectedFiles.length === 0 || isUploading}
              className="px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow-lg transition-colors"
            >
              {isUploading ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  取り込み中…
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  アップロード ({selectedFiles.length}件)
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </dialog>
  );
};

interface SaveSmartListModalProps {
  isOpen: boolean;
  query: SearchQueryState;
  onClose: () => void;
  onSave: (name: string, color: string, icon?: string) => Promise<void> | void;
}

export const SaveSmartListModal: React.FC<SaveSmartListModalProps> = ({
  isOpen,
  query,
  onClose,
  onSave,
}) => {
  const [name, setName] = useState('');
  const [color, setColor] = useState('#8b5cf6');
  const [icon, setIcon] = useState('Sparkles');

  useEffect(() => {
    if (isOpen) {
      // 現在の条件に応じた初期名の推測
      if (query.favoriteOnly && query.untaggedOnly) {
        setName('★ お気に入り × 未分類');
        setColor('#f59e0b');
        setIcon('Star');
      } else if (query.favoriteOnly) {
        setName('★ お気に入りコレクション');
        setColor('#f59e0b');
        setIcon('Star');
      } else if (query.untaggedOnly) {
        setName('未整理インボックス');
        setColor('#ec4899');
        setIcon('Clock');
      } else if (query.mediaType === 'video') {
        setName('ビデオクリップ');
        setColor('#3b82f6');
        setIcon('Film');
      } else if (query.daysWithin && query.daysWithin > 0) {
        setName(`直近${query.daysWithin}日間の追加`);
        setColor('#10b981');
        setIcon('Clock');
      } else if (query.searchText && query.searchText.trim()) {
        setName(`検索: ${query.searchText.trim()}`);
        setColor('#8b5cf6');
        setIcon('Bookmark');
      } else {
        setName('');
        setColor('#8b5cf6');
        setIcon('Sparkles');
      }
    }
  }, [isOpen, query]);

  if (!isOpen) return null;

  const colors = ['#8b5cf6', '#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#ef4444', '#06b6d4'];

  const availableIcons = [
    { id: 'Sparkles', label: 'キラキラ', Icon: Sparkles },
    { id: 'Star', label: 'スター', Icon: Star },
    { id: 'Film', label: '動画', Icon: Film },
    { id: 'Clock', label: '時計', Icon: Clock },
    { id: 'Flame', label: '人気', Icon: Flame },
    { id: 'FolderTree', label: 'ツリー', Icon: FolderTree },
    { id: 'Bookmark', label: '保存', Icon: Bookmark },
  ];

  const presets = [
    { name: '★ お気に入り未整理', color: '#f59e0b', icon: 'Star' },
    { name: '直近14日間の追加', color: '#10b981', icon: 'Clock' },
    { name: '動画コレクション', color: '#3b82f6', icon: 'Film' },
    { name: '未整理インボックス', color: '#ec4899', icon: 'Clock' },
    { name: '注目コレクション', color: '#ef4444', icon: 'Flame' },
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onSave(name.trim(), color, icon);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-2xl bg-[#202024] border border-[#2e2e34] p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bookmark className="w-5 h-5 text-purple-400" />
            <h3 className="text-base font-bold text-white">
              検索条件をスマートリストに保存
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-white"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* 条件サマリー */}
        <div className="p-3 rounded-xl bg-[#18181b] border border-[#2e2e34] text-xs text-zinc-300 space-y-1.5">
          <div className="font-semibold text-zinc-400 pb-1 border-b border-zinc-800">
            保存される絞り込み条件:
          </div>
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {query.favoriteOnly && (
              <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold border border-amber-500/30">
                ★ お気に入り
              </span>
            )}
            {query.untaggedOnly && (
              <span className="px-2 py-0.5 rounded bg-pink-500/20 text-pink-300 font-bold border border-pink-500/30">
                未分類 (タグなし)
              </span>
            )}
            {query.mediaType !== 'all' && (
              <span className="px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 font-bold border border-blue-500/30">
                {query.mediaType === 'video'
                  ? '🎬 動画のみ'
                  : query.mediaType === 'animation'
                  ? '✨ GIF・アニメのみ'
                  : query.mediaType === 'pdf'
                  ? '📄 PDFのみ'
                  : '🖼️ 画像のみ'}
              </span>
            )}
            {query.daysWithin && query.daysWithin > 0 && (
              <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold border border-emerald-500/30">
                ⏱️ 直近{query.daysWithin}日以内
              </span>
            )}
            {query.includeTagIds.length > 0 && (
              <span className="px-2 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30">
                タグ{query.includeMode}一致: {query.includeTagIds.length}件
              </span>
            )}
            {query.excludeTagIds.length > 0 && (
              <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30">
                除外タグ: {query.excludeTagIds.length}件
              </span>
            )}
            {query.searchText && (
              <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-200 border border-zinc-700">
                検索語: &quot;{query.searchText}&quot;
              </span>
            )}
          </div>
        </div>

        {/* プリセット提案 */}
        <div className="space-y-1.5">
          <label className="text-[11px] text-zinc-400 font-medium">プリセット提案 (クリックで適用)</label>
          <div className="flex flex-wrap gap-1.5">
            {presets.map((p) => (
              <button
                key={p.name}
                type="button"
                onClick={() => {
                  setName(p.name);
                  setColor(p.color);
                  setIcon(p.icon);
                }}
                className="px-2.5 py-1 rounded-md text-[11px] bg-zinc-850 hover:bg-zinc-800 text-zinc-300 hover:text-white border border-zinc-750 transition-colors flex items-center gap-1 cursor-pointer"
              >
                <span>{p.name}</span>
              </button>
            ))}
          </div>
        </div>

        {/* 名前入力 */}
        <div className="space-y-1.5">
          <label className="text-xs text-zinc-400">スマートリスト名</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="例: ★未整理素材、夜景動画…"
            autoFocus
            className="w-full px-3 py-2 text-xs rounded-lg bg-[#18181b] border border-[#2e2e34] text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-solid/75 focus:border-purple-500"
          />
        </div>

        {/* アイコン選択 */}
        <div className="space-y-1.5">
          <label className="text-xs text-zinc-400">アイコン</label>
          <div className="flex items-center gap-1.5 flex-wrap">
            {availableIcons.map(({ id, label, Icon: IconComp }) => (
              <button
                key={id}
                type="button"
                onClick={() => setIcon(id)}
                title={label}
                className={`p-2 rounded-lg flex items-center justify-center transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                  icon === id
                    ? 'bg-purple-600/30 border border-purple-500 text-white shadow-sm ring-1 ring-purple-500/50'
                    : 'bg-[#18181b] border border-[#2e2e34] text-zinc-400 hover:text-white hover:bg-zinc-800'
                }`}
              >
                <IconComp className="w-4 h-4" />
              </button>
            ))}
          </div>
        </div>

        {/* カラー選択 */}
        <div className="space-y-1.5">
          <label className="text-xs text-zinc-400">アイコンカラー（20色 ＆ 自由色）</label>
          <div className="pt-0.5">
            <TagColorPicker
              value={color}
              onChange={setColor}
              size="md"
            />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-[#2e2e34]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-zinc-800 text-zinc-300 text-xs hover:bg-zinc-700 transition-colors cursor-pointer"
          >
            キャンセル
          </button>
          <button
            type="submit"
            className="px-5 py-2 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold"
          >
            左サイドバーに保存
          </button>
        </div>
      </form>
    </div>
  );
};

interface FolderManagerModalProps {
  isOpen: boolean;
  folders: WatchedFolderItem[];
  uploadDefaults?: UploadDefaultFolders | null;
  tags: TagItem[];
  stats: SystemStats | null;
  onClose: () => void;
  onAddFolder: (name: string, path: string) => Promise<void>;
  onRemoveFolder: (id: number) => Promise<void>;
  onSaveUploadDefaults?: (next: UploadDefaultFolders) => Promise<void>;
  onTriggerScan: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
}

interface HierarchyConversionPreview {
  dryRun: boolean;
  scannedFilesCount: number;
  filesWithSubfoldersCount: number;
  createdTagsCount: number;
  taggedFilesCount: number;
  tagLinksCreated: number;
  hierarchyPaths: Array<{
    pathString: string;
    fileCount: number;
    newTagsInPath: string[];
  }>;
}

interface MissingFileItem {
  id: number;
  folder_id: number | null;
  folder_name: string | null;
  relative_path: string;
  absolute_path: string;
  filename: string;
  media_type: 'image' | 'video';
  file_size: number;
  file_hash: string;
  rating: number;
  notes: string;
  is_deleted: number;
  tags: Array<{ id: number; name: string; color: string }>;
}

interface StorageHealthReport {
  checkedAt: string;
  storage: {
    sqlite: {
      dbBytes: number;
      walBytes: number;
      shmBytes: number;
      totalBytes: number;
    };
    thumbnails: {
      thumbnailsCount: number;
      thumbnailsBytes: number;
      previewsCount: number;
      previewsBytes: number;
      totalCount: number;
      totalBytes: number;
    };
    media: {
      imageCount: number;
      imageBytes: number;
      videoCount: number;
      videoBytes: number;
      trashCount: number;
      trashBytes: number;
      totalCount: number;
      totalBytes: number;
    };
  };
  missingFiles: {
    count: number;
    totalBytes: number;
    items: MissingFileItem[];
  };
  orphanThumbnails: {
    count: number;
    totalBytes: number;
    thumbnailsCount?: number;
    thumbnailsBytes?: number;
    previewsCount?: number;
    previewsBytes?: number;
    sampleFiles: string[];
  };
  dbIntegrity?: {
    orphanFileTagsMissingFile: number;
    orphanFileTagsMissingTag: number;
    orphanFileTagsTotal: number;
    orphanIgnoredDuplicates: number;
    staleTagThumbnailRefs: number;
    orphanFileFolderRefs: number;
  };
}

interface BackupFileInfo {
  filename: string;
  backupPath: string;
  size: number;
  createdAt: string;
}

function formatBytesHuman(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(2)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

export const FolderManagerModal: React.FC<FolderManagerModalProps> = ({
  isOpen,
  folders,
  uploadDefaults,
  tags,
  stats,
  onClose,
  onAddFolder,
  onRemoveFolder,
  onSaveUploadDefaults,
  onTriggerScan,
  onRefreshAll,
}) => {
  const [activeTab, setActiveTab] = useState<'folders' | 'system' | 'maintenance' | 'backup'>('folders');
  const [name, setName] = useState('');
  const [folderPath, setFolderPath] = useState('');
  const [backupDest, setBackupDest] = useState('');
  const [backupMessage, setBackupMessage] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const enabledFoldersForUpload = useMemo(
    () => folders.filter((f) => Boolean(f.enabled)),
    [folders]
  );
  const [draftDefaults, setDraftDefaults] = useState<UploadDefaultFolders>({
    defaultFolderId: null,
    imageFolderId: null,
    videoFolderId: null,
    pdfFolderId: null,
  });
  const [isSavingDefaults, setIsSavingDefaults] = useState(false);
  const [defaultsStatusMsg, setDefaultsStatusMsg] = useState('');

  useEffect(() => {
    if (isOpen) {
      const fallbackId =
        folders.find((f) => Boolean(f.is_default_inbox))?.id ?? enabledFoldersForUpload[0]?.id ?? null;
      setDraftDefaults({
        defaultFolderId: uploadDefaults?.defaultFolderId ?? fallbackId,
        imageFolderId: uploadDefaults?.imageFolderId ?? null,
        videoFolderId: uploadDefaults?.videoFolderId ?? null,
        pdfFolderId: uploadDefaults?.pdfFolderId ?? null,
      });
      setDefaultsStatusMsg('');
    }
  }, [isOpen, uploadDefaults, folders, enabledFoldersForUpload]);

  const handleSaveDefaultsClick = async () => {
    if (!onSaveUploadDefaults) return;
    setIsSavingDefaults(true);
    setDefaultsStatusMsg('');
    try {
      await onSaveUploadDefaults(draftDefaults);
      setDefaultsStatusMsg('✅ アップロード保存先のデフォルト設定を保存しました');
    } catch (err) {
      setDefaultsStatusMsg(`❌ 保存エラー: ${String(err)}`);
    } finally {
      setIsSavingDefaults(false);
    }
  };

  // System Status state
  const [systemStatus, setSystemStatus] = useState<SystemStatusResponse | null>(null);
  const [isLoadingSystem, setIsLoadingSystem] = useState<boolean>(false);
  const [autoRefreshSystem, setAutoRefreshSystem] = useState<boolean>(true);

  const fetchSystemStatus = useCallback(async () => {
    setIsLoadingSystem(true);
    try {
      const res = await fetch('/api/system/status');
      if (res.ok) {
        const data = await res.json();
        setSystemStatus(data);
      }
    } catch (err) {
      console.error('Failed to fetch system status:', err);
    } finally {
      setIsLoadingSystem(false);
    }
  }, []);

  // Folder Hierarchy -> Tag Tree state
  const [targetFolderId, setTargetFolderId] = useState<string>('');
  const [rootParentTagId, setRootParentTagId] = useState<string>('');
  const [attachMode, setAttachMode] = useState<'leaf_only' | 'all_levels'>('leaf_only');
  const [includeRootFolderName, setIncludeRootFolderName] = useState<boolean>(false);
  const [isConverting, setIsConverting] = useState<boolean>(false);
  const [conversionResult, setConversionResult] =
    useState<HierarchyConversionPreview | null>(null);

  // Health Check & Maintenance state
  const [healthReport, setHealthReport] = useState<StorageHealthReport | null>(null);
  const [isCheckingHealth, setIsCheckingHealth] = useState<boolean>(false);
  const [isRelinking, setIsRelinking] = useState<boolean>(false);
  const [isCleaningMissing, setIsCleaningMissing] = useState<boolean>(false);
  const [isPurgingOrphans, setIsPurgingOrphans] = useState<boolean>(false);
  const [isCleaningDb, setIsCleaningDb] = useState<boolean>(false);
  const [selectedMissingIds, setSelectedMissingIds] = useState<Set<number>>(new Set());
  const [maintenanceBanner, setMaintenanceBanner] = useState<{
    type: 'success' | 'info' | 'error';
    text: string;
    details?: string[];
  } | null>(null);

  // Backups state
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [maxGenerations, setMaxGenerations] = useState<number>(10);
  const [isLoadingBackups, setIsLoadingBackups] = useState<boolean>(false);
  const [isCreatingBackup, setIsCreatingBackup] = useState<boolean>(false);

  const fetchHealthReport = useCallback(async () => {
    setIsCheckingHealth(true);
    try {
      const res = await fetch('/api/maintenance/health');
      const data = await res.json();
      if (res.ok && data.report) {
        setHealthReport(data.report);
        setSelectedMissingIds(
          new Set((data.report.missingFiles?.items || []).map((i: MissingFileItem) => i.id))
        );
      }
    } catch (err) {
      setMaintenanceBanner({ type: 'error', text: `診断エラー: ${String(err)}` });
    } finally {
      setIsCheckingHealth(false);
    }
  }, []);

  const fetchBackups = useCallback(async () => {
    setIsLoadingBackups(true);
    try {
      const res = await fetch('/api/backups');
      const data = await res.json();
      if (res.ok && Array.isArray(data.backups)) {
        setBackups(data.backups);
        if (data.maxGenerations) setMaxGenerations(Number(data.maxGenerations));
      }
    } catch {
      // ignore
    } finally {
      setIsLoadingBackups(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    if (activeTab === 'system') {
      void fetchSystemStatus();
      if (!autoRefreshSystem) return;
      const timer = setInterval(() => {
        void fetchSystemStatus();
      }, 3000);
      return () => clearInterval(timer);
    } else if (activeTab === 'maintenance') {
      void fetchHealthReport();
    } else if (activeTab === 'backup') {
      void fetchBackups();
    }
  }, [isOpen, activeTab, autoRefreshSystem, fetchSystemStatus, fetchHealthReport, fetchBackups]);

  if (!isOpen) return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !folderPath.trim()) return;
    setErrorMsg('');
    try {
      await onAddFolder(name.trim(), folderPath.trim());
      setName('');
      setFolderPath('');
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleRunHierarchyConversion = async (dryRun: boolean) => {
    setIsConverting(true);
    setErrorMsg('');
    try {
      const res = await fetch('/api/folders/auto-tag-hierarchy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          folderId: targetFolderId === '' ? null : Number(targetFolderId),
          rootParentTagId: rootParentTagId === '' ? null : Number(rootParentTagId),
          attachMode,
          includeRootFolderName,
          dryRun,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || '変換に失敗しました');
      }
      setConversionResult(data);
      if (!dryRun) {
        await onRefreshAll();
      }
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setIsConverting(false);
    }
  };

  const handleRelinkMissing = async () => {
    setIsRelinking(true);
    setMaintenanceBanner(null);
    try {
      const res = await fetch('/api/maintenance/relink', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '自動追跡修復に失敗しました');
      if (data.report) {
        setHealthReport(data.report);
        setSelectedMissingIds(
          new Set((data.report.missingFiles?.items || []).map((i: MissingFileItem) => i.id))
        );
      }
      const details = (data.relinkedItems || []).map(
        (item: { filename: string; oldPath: string; newPath: string; folderName: string }) =>
          `[${item.folderName}] ${item.oldPath} → ${item.newPath}`
      );
      if (data.relinkedCount > 0) {
        setMaintenanceBanner({
          type: 'success',
          text: `✅ ファイル指紋 (SHA-256) 照合により ${data.relinkedCount} 件のリンク切れファイルを自動追跡修復しました！（タグ・星評価・メモ完全保持）`,
          details,
        });
        await onRefreshAll();
      } else {
        setMaintenanceBanner({
          type: 'info',
          text: `監視フォルダ内をスキャンしましたが、一致するファイル指紋を持つ移動先ファイルは見つかりませんでした（未解決: ${data.remainingMissingCount}件）。`,
        });
      }
    } catch (err) {
      setMaintenanceBanner({ type: 'error', text: `エラー: ${String(err)}` });
    } finally {
      setIsRelinking(false);
    }
  };

  const handleCleanupMissing = async (onlySelected: boolean) => {
    const targetIds = onlySelected
      ? Array.from(selectedMissingIds)
      : (healthReport?.missingFiles.items || []).map((i) => i.id);
    if (targetIds.length === 0) return;

    setIsCleaningMissing(true);
    setMaintenanceBanner(null);
    try {
      const res = await fetch('/api/maintenance/cleanup-missing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fileIds: targetIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'クリーンアップに失敗しました');
      if (data.report) {
        setHealthReport(data.report);
        setSelectedMissingIds(
          new Set((data.report.missingFiles?.items || []).map((i: MissingFileItem) => i.id))
        );
      }
      setMaintenanceBanner({
        type: 'success',
        text: `🗑️ 実ファイルが存在しないリンク切れレコード ${data.deletedCount} 件をDBからクリーンアップ削除しました。`,
      });
      await onRefreshAll();
    } catch (err) {
      setMaintenanceBanner({ type: 'error', text: `エラー: ${String(err)}` });
    } finally {
      setIsCleaningMissing(false);
    }
  };

  const handlePurgeOrphans = async () => {
    setIsPurgingOrphans(true);
    setMaintenanceBanner(null);
    try {
      const res = await fetch('/api/maintenance/purge-orphans', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '孤児サムネイル削除に失敗しました');
      if (data.report) {
        setHealthReport(data.report);
      }
      setMaintenanceBanner({
        type: 'success',
        text: `🧹 孤児サムネイルキャッシュ ${data.deletedCount} 件（合計 ${formatBytesHuman(data.freedBytes)}）を一括パージし、NVMe SSD容量を回復しました！`,
      });
    } catch (err) {
      setMaintenanceBanner({ type: 'error', text: `エラー: ${String(err)}` });
    } finally {
      setIsPurgingOrphans(false);
    }
  };

  const handleRunDbCleanup = async () => {
    setIsCleaningDb(true);
    setMaintenanceBanner(null);
    try {
      const res = await fetch('/api/maintenance/db-cleanup', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'DB整合性クリーンアップに失敗しました');
      await fetchHealthReport();
      setMaintenanceBanner({
        type: 'success',
        text: '🛡️ SQLite 孤立レコード整理と WAL チェックポイント（TRUNCATE）を実行しました。',
      });
    } catch (err) {
      setMaintenanceBanner({ type: 'error', text: `エラー: ${String(err)}` });
    } finally {
      setIsCleaningDb(false);
    }
  };

  const handleBackup = async () => {
    setIsCreatingBackup(true);
    setBackupMessage('バックアップ作成中…');
    try {
      const res = await fetch('/api/backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customDestDir: backupDest.trim() || undefined }),
      });
      const data = await res.json();
      if (data.ok) {
        const rotatedNotice =
          Array.isArray(data.rotatedOut) && data.rotatedOut.length > 0
            ? ` (古いバックアップ ${data.rotatedOut.length} 世代を自動ローテーション削除)`
            : '';
        setBackupMessage(
          `✅ バックアップ保存完了: ${data.filename} (${formatBytesHuman(data.size)})${rotatedNotice}`
        );
        if (Array.isArray(data.backups)) {
          setBackups(data.backups);
        } else {
          await fetchBackups();
        }
      } else {
        setBackupMessage(`エラー: ${data.error}`);
      }
    } catch (err) {
      setBackupMessage(`エラー: ${String(err)}`);
    } finally {
      setIsCreatingBackup(false);
    }
  };

  const handleDeleteBackup = async (filename: string) => {
    try {
      const res = await fetch(`/api/backups/${encodeURIComponent(filename)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && Array.isArray(data.backups)) {
        setBackups(data.backups);
        setBackupMessage(`🗑️ バックアップ ${filename} を削除しました`);
      } else {
        setBackupMessage(`削除エラー: ${data.error || '失敗'}`);
      }
    } catch (err) {
      setBackupMessage(`削除エラー: ${String(err)}`);
    }
  };

  const toggleSelectMissingId = (id: number) => {
    setSelectedMissingIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto overscroll-y-contain rounded-2xl bg-[#202024] border border-[#2e2e34] p-5 space-y-4 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2e2e34] pb-3">
          <div className="flex items-center gap-2">
            <HardDrive className="w-5 h-5 text-emerald-400" />
            <h3 className="text-base font-bold text-white">
              Archivolt 設定・ストレージ保守・バックアップ管理
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-zinc-400 hover:text-white p-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation Bar */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#18181b] border border-[#2e2e34]">
          <button
            type="button"
            onClick={() => setActiveTab('folders')}
            className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
              activeTab === 'folders'
                ? 'bg-blue-600 text-white shadow'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#242429]'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>📁 監視フォルダ</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('system')}
            className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
              activeTab === 'system'
                ? 'bg-purple-600 text-white shadow'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#242429]'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            <span>⚡ システム状態・リソース</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('maintenance')}
            className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
              activeTab === 'maintenance'
                ? 'bg-emerald-600 text-white shadow'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#242429]'
            }`}
          >
            <Activity className="w-3.5 h-3.5" />
            <span>🩺 保守・健康診断</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('backup')}
            className={`px-3 py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
              activeTab === 'backup'
                ? 'bg-amber-600 text-white shadow'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-[#242429]'
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>💾 バックアップ</span>
          </button>
        </div>

        {/* ==================== TAB 1: WATCHED FOLDERS & HIERARCHY TAG CONVERSION ==================== */}
        {activeTab === 'folders' && (
          <div className="space-y-4">
            {/* iPad / LAN Access Guide */}
            {stats && stats.localIps.length > 0 && (
              <div className="p-3.5 rounded-xl bg-blue-500/10 border border-blue-500/30 flex items-start gap-3">
                <Smartphone className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <div className="font-bold text-blue-200">
                    iPad (Safari / PWA) からのWi-Fi接続アドレス
                  </div>
                  <div className="text-zinc-300 flex flex-wrap gap-3 font-mono">
                    {stats.localIps.map((ip) => (
                      <span key={ip} className="px-2 py-0.5 rounded bg-black/40 text-blue-300">
                        http://{ip}:{window.location.port || '3000'}
                      </span>
                    ))}
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    iPadのSafariで上記URLを開き、「共有」→「ホーム画面に追加」でフルスクリーンアプリ(PWA)として動作します。
                  </div>
                </div>
              </div>
            )}

            {/* Folder Hierarchy -> Hierarchical Tag Tree Auto-Generator */}
            <div className="p-4 rounded-xl bg-gradient-to-br from-purple-500/10 to-blue-500/10 border border-purple-500/30 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-purple-200 flex items-center gap-1.5">
                    <span>📂 フォルダ階層 → 階層タグツリー自動生成＆一括タグ付け</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    監視フォルダ内のサブフォルダ構造（例:{' '}
                    <code className="text-purple-300">親フォルダ/子フォルダ/孫フォルダ/ファイル</code>
                    ）を読み取り、親子関係を維持した階層タグツリーを自動生成して各ファイルに一括付与します。
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">対象の監視フォルダ</label>
                  <select
                    value={targetFolderId}
                    onChange={(e) => setTargetFolderId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#18181b] border border-[#2e2e34] text-white text-xs"
                  >
                    <option value="">すべての監視フォルダ</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({f.file_count}件)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">作成先の親タグ (任意)</label>
                  <select
                    value={rootParentTagId}
                    onChange={(e) => setRootParentTagId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-[#18181b] border border-[#2e2e34] text-white text-xs"
                  >
                    <option value="">(ルート階層に直接作成)</option>
                    {tags.map((t) => (
                      <option key={t.id} value={t.id}>
                        #{t.name} の配下に作成
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 text-xs">
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 text-[11px] text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={attachMode === 'all_levels'}
                      onChange={(e) =>
                        setAttachMode(e.target.checked ? 'all_levels' : 'leaf_only')
                      }
                      className="rounded border-zinc-600 accent-purple-500"
                    />
                    <span>
                      親・中間フォルダのタグもすべてファイルに直接付与する（未チェック時は最下層タグのみ付与し、階層継承検索でヒット）
                    </span>
                  </label>

                  <label className="flex items-center gap-2 text-[11px] text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeRootFolderName}
                      onChange={(e) => setIncludeRootFolderName(e.target.checked)}
                      className="rounded border-zinc-600 accent-purple-500"
                    />
                    <span>
                      ベースフォルダ名（例: Photos 等）も最上位の親タグに含める
                    </span>
                  </label>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isConverting}
                  onClick={() => void handleRunHierarchyConversion(true)}
                  className="px-3 py-1.5 rounded-lg bg-[#28282e] hover:bg-[#32323a] text-zinc-200 text-xs font-medium border border-[#3f3f46]"
                >
                  プレビュー確認
                </button>
                <button
                  type="button"
                  disabled={isConverting}
                  onClick={() => void handleRunHierarchyConversion(false)}
                  className="px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold shadow"
                >
                  {isConverting ? '処理中…' : '階層タグ自動生成＆一括タグ付けを実行'}
                </button>
              </div>

              {conversionResult && (
                <div className="p-3 rounded-xl bg-[#18181b] border border-[#2e2e34] text-xs space-y-2">
                  <div className="flex items-center justify-between font-semibold">
                    <span className={conversionResult.dryRun ? 'text-amber-300' : 'text-emerald-400'}>
                      {conversionResult.dryRun
                        ? '🔍 プレビュー結果（未保存）'
                        : '✅ フォルダ階層からの階層タグ生成・一括付与が完了しました！'}
                    </span>
                    <span className="text-[11px] text-zinc-400 font-mono">
                      対象ファイル: {conversionResult.filesWithSubfoldersCount} /{' '}
                      {conversionResult.scannedFilesCount} 件
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="p-2 rounded-lg bg-[#202024]">
                      <div className="text-[10px] text-zinc-400">新規階層タグ数</div>
                      <div className="text-sm font-bold text-purple-300 font-mono">
                        +{conversionResult.createdTagsCount}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-[#202024]">
                      <div className="text-[10px] text-zinc-400">タグ付け対象ファイル</div>
                      <div className="text-sm font-bold text-blue-300 font-mono">
                        {conversionResult.taggedFilesCount}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-[#202024]">
                      <div className="text-[10px] text-zinc-400">新規タグ紐付け数</div>
                      <div className="text-sm font-bold text-emerald-300 font-mono">
                        +{conversionResult.tagLinksCreated}
                      </div>
                    </div>
                  </div>

                  {conversionResult.hierarchyPaths.length > 0 ? (
                    <div className="max-h-36 overflow-y-auto overscroll-y-contain space-y-1 pt-1">
                      {conversionResult.hierarchyPaths.map((hp) => (
                        <div
                          key={hp.pathString}
                          className="flex items-center justify-between text-[11px] px-2 py-1 rounded bg-[#202024] text-zinc-300"
                        >
                          <span className="font-mono truncate">{hp.pathString}</span>
                          <span className="text-zinc-400 shrink-0 ml-2">{hp.fileCount} 件</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="text-[11px] text-zinc-400">
                      ※ サブフォルダ階層を持つファイルが見つかりませんでした（ベースフォルダ直下のファイルも含める場合は「ベースフォルダ名も最上位の親タグに含める」にチェックを入れてください）。
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Upload Default Destination Settings */}
            {enabledFoldersForUpload.length > 0 && onSaveUploadDefaults && (
              <div className="p-4 rounded-xl bg-[#18181b] border border-sky-500/30 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-sky-200 flex items-center gap-1.5">
                      <Upload className="w-3.5 h-3.5 text-sky-400" />
                      <span>アップロード時のデフォルト保存先（共通 ＆ ファイル形式別）</span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      iPad・PCからアップロードした際の既定保存先を指定します。画像・動画・PDFごとに別フォルダへ自動振り分けすることも可能です。
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isSavingDefaults}
                    onClick={() => void handleSaveDefaultsClick()}
                    className="px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-bold shrink-0 cursor-pointer"
                  >
                    {isSavingDefaults ? '保存中…' : '保存先設定を保存'}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-zinc-300">
                      ★ 共通デフォルト保存先（基本）
                    </label>
                    <select
                      value={draftDefaults.defaultFolderId ?? ''}
                      onChange={(e) =>
                        setDraftDefaults((prev) => ({
                          ...prev,
                          defaultFolderId: e.target.value ? Number(e.target.value) : null,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#121214] border border-[#2e2e34] text-white text-xs"
                    >
                      {enabledFoldersForUpload.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} ({f.path})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-zinc-300">
                      📄 PDF (.pdf) の保存先
                    </label>
                    <select
                      value={draftDefaults.pdfFolderId ?? ''}
                      onChange={(e) =>
                        setDraftDefaults((prev) => ({
                          ...prev,
                          pdfFolderId: e.target.value ? Number(e.target.value) : null,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#121214] border border-[#2e2e34] text-white text-xs"
                    >
                      <option value="">(共通デフォルトに従う)</option>
                      {enabledFoldersForUpload.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} ({f.path})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-zinc-300">
                      🖼️ 画像 (JPG/PNG/WebP/HEIC等) の保存先
                    </label>
                    <select
                      value={draftDefaults.imageFolderId ?? ''}
                      onChange={(e) =>
                        setDraftDefaults((prev) => ({
                          ...prev,
                          imageFolderId: e.target.value ? Number(e.target.value) : null,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#121214] border border-[#2e2e34] text-white text-xs"
                    >
                      <option value="">(共通デフォルトに従う)</option>
                      {enabledFoldersForUpload.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} ({f.path})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-zinc-300">
                      🎬 動画 (MP4/MOV/MKV等) の保存先
                    </label>
                    <select
                      value={draftDefaults.videoFolderId ?? ''}
                      onChange={(e) =>
                        setDraftDefaults((prev) => ({
                          ...prev,
                          videoFolderId: e.target.value ? Number(e.target.value) : null,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#121214] border border-[#2e2e34] text-white text-xs"
                    >
                      <option value="">(共通デフォルトに従う)</option>
                      {enabledFoldersForUpload.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name} ({f.path})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {defaultsStatusMsg && (
                  <div className="text-[11px] text-emerald-300 font-medium">{defaultsStatusMsg}</div>
                )}
              </div>
            )}

            {/* Current Watched Folders */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-300">
                  登録済みの監視フォルダ (既存フォルダ構造・ファイル名は一切変更しません)
                </span>
                <button
                  type="button"
                  onClick={() => void onTriggerScan()}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${stats?.scanState.isScanning ? 'animate-spin' : ''}`}
                  />
                  {stats?.scanState.isScanning
                    ? `スキャン中 (${stats.scanState.processedFiles}/${stats.scanState.totalFiles})`
                    : '今すぐ全フォルダを再スキャン'}
                </button>
              </div>

              <div className="space-y-1.5">
                {folders.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center justify-between p-2.5 rounded-xl bg-[#18181b] border border-[#2e2e34] text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-zinc-200 flex items-center gap-2 flex-wrap">
                        <span>{f.name}</span>
                        <span className="px-2 py-0.5 rounded-full bg-[#28282e] text-[10px] text-emerald-400 font-mono">
                          {f.file_count} 件
                        </span>
                        {(uploadDefaults?.defaultFolderId === f.id || (!uploadDefaults && f.is_default_inbox === 1)) && (
                          <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 border border-sky-500/30 text-[10px] font-semibold">
                            ★ 共通既定
                          </span>
                        )}
                        {uploadDefaults?.imageFolderId === f.id && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-semibold">
                            画像既定
                          </span>
                        )}
                        {uploadDefaults?.videoFolderId === f.id && (
                          <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 border border-purple-500/30 text-[10px] font-semibold">
                            動画既定
                          </span>
                        )}
                        {uploadDefaults?.pdfFolderId === f.id && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[10px] font-semibold">
                            PDF既定
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-zinc-500 font-mono truncate mt-0.5">
                        保存パス: {f.path} → 実パス: {f.absPath}
                      </div>
                    </div>
                    {f.is_default_inbox === 0 && (
                      <button
                        type="button"
                        onClick={() => void onRemoveFolder(f.id)}
                        className="p-1.5 text-zinc-500 hover:text-rose-400"
                        title="監視リストから解除 (実ファイルは削除されません)"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Add External or Relative Folder */}
            <form
              onSubmit={handleAdd}
              className="p-3.5 rounded-xl bg-[#18181b] border border-[#2e2e34] space-y-3"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                  <FolderPlus className="w-4 h-4 text-emerald-400" />
                  監視フォルダを追加 (外部ドライブや既存メディアフォルダも直接参照可能)
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="表示名 (例: イラスト資料・写真ライブラリ)"
                  className="px-3 py-1.5 text-xs rounded-lg bg-[#202024] border border-[#2e2e34] text-white"
                />
                <input
                  type="text"
                  value={folderPath}
                  onChange={(e) => setFolderPath(e.target.value)}
                  placeholder="フォルダパス (例: D:\MediaLibrary または /mnt/media)"
                  className="px-3 py-1.5 text-xs rounded-lg bg-[#202024] border border-[#2e2e34] text-white font-mono"
                />
              </div>

              {errorMsg && <div className="text-xs text-rose-400">{errorMsg}</div>}

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                >
                  フォルダを登録してスキャン開始
                </button>
              </div>
            </form>
          </div>
        )}

        {/* ==================== TAB: SYSTEM STATUS & RESOURCE MONITORING ==================== */}
        {activeTab === 'system' && (
          <div className="space-y-4">
            {/* Top Status & Controls Bar */}
            <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#2e2e34] flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center gap-1.5 text-zinc-300">
                  <Clock className="w-4 h-4 text-purple-400" />
                  <span className="text-zinc-500">稼働時間:</span>
                  <span className="font-bold text-white font-mono">
                    {systemStatus?.system?.uptimeText || '取得中…'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-zinc-400 font-mono text-[11px] bg-black/40 px-2.5 py-1 rounded-lg">
                  <span className="text-zinc-500">Node:</span>
                  <span className="text-zinc-300">{systemStatus?.system?.nodeVersion || '-'}</span>
                  <span className="text-zinc-600">|</span>
                  <span className="text-zinc-300">
                    {systemStatus?.system?.platform} ({systemStatus?.system?.arch})
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-[11px] text-zinc-400 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={autoRefreshSystem}
                    onChange={(e) => setAutoRefreshSystem(e.target.checked)}
                    className="rounded accent-purple-500"
                  />
                  <span>3秒自動更新</span>
                </label>
                <button
                  type="button"
                  onClick={() => void fetchSystemStatus()}
                  disabled={isLoadingSystem}
                  className="px-2.5 py-1 rounded-lg bg-[#242429] hover:bg-[#2c2c33] text-zinc-300 text-xs flex items-center gap-1 font-medium transition-colors"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${
                      isLoadingSystem ? 'animate-spin text-purple-400' : ''
                    }`}
                  />
                  <span>更新</span>
                </button>
              </div>
            </div>

            {systemStatus ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {/* 1. CPU Card */}
                <div className="p-4 rounded-xl bg-[#141417] border border-[#2e2e34] space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-bold text-white text-xs">
                      <Cpu className="w-4 h-4 text-blue-400" />
                      <span>CPU 使用率</span>
                    </div>
                    <span className="text-base font-extrabold text-blue-400 font-mono">
                      {systemStatus.hardware.cpu.usagePercent}%
                    </span>
                  </div>

                  <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className={`h-full transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] duration-300 ${
                        systemStatus.hardware.cpu.usagePercent >= 85
                          ? 'bg-rose-500'
                          : systemStatus.hardware.cpu.usagePercent >= 60
                          ? 'bg-amber-400'
                          : 'bg-blue-500'
                      }`}
                      style={{
                        width: `${Math.min(100, systemStatus.hardware.cpu.usagePercent)}%`,
                      }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span
                      className="truncate max-w-[200px]"
                      title={systemStatus.hardware.cpu.model}
                    >
                      {systemStatus.hardware.cpu.model}
                    </span>
                    <span className="font-mono font-medium text-zinc-300 shrink-0">
                      {systemStatus.hardware.cpu.cores} 論理コア
                    </span>
                  </div>
                </div>

                {/* 2. Memory (RAM) Card */}
                <div className="p-4 rounded-xl bg-[#141417] border border-[#2e2e34] space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-bold text-white text-xs">
                      <Activity className="w-4 h-4 text-emerald-400" />
                      <span>RAM メモリ</span>
                    </div>
                    <span className="text-base font-extrabold text-emerald-400 font-mono">
                      {systemStatus.hardware.memory.usagePercent}%
                    </span>
                  </div>

                  <div className="w-full h-2 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      className={`h-full transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] duration-300 ${
                        systemStatus.hardware.memory.usagePercent >= 85
                          ? 'bg-rose-500'
                          : systemStatus.hardware.memory.usagePercent >= 65
                          ? 'bg-amber-400'
                          : 'bg-emerald-500'
                      }`}
                      style={{
                        width: `${Math.min(100, systemStatus.hardware.memory.usagePercent)}%`,
                      }}
                    />
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-zinc-400 font-mono">
                    <span>
                      使用中:{' '}
                      <strong className="text-zinc-200">
                        {systemStatus.hardware.memory.usedGB} GB
                      </strong>{' '}
                      / {systemStatus.hardware.memory.totalGB} GB
                    </span>
                    <span className="text-emerald-400">
                      空き: {systemStatus.hardware.memory.freeGB} GB
                    </span>
                  </div>
                </div>

                {/* 3. Storage Drives Card */}
                <div className="p-4 rounded-xl bg-[#141417] border border-[#2e2e34] space-y-3 md:col-span-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-bold text-white text-xs">
                      <HardDrive className="w-4 h-4 text-purple-400" />
                      <span>ストレージ空き容量 (Node.js fs.statfs)</span>
                    </div>
                    <span className="text-[11px] text-zinc-500 font-mono">
                      データ・監視先・システム領域
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {systemStatus.hardware.storage.drives.map((d) => (
                      <div
                        key={d.drive}
                        className="p-3 rounded-lg bg-[#18181b] border border-[#28282e] space-y-2"
                      >
                        <div className="flex items-center justify-between text-xs gap-2">
                          <span className="font-bold text-white font-mono flex items-center gap-1.5 min-w-0">
                            <span className="w-2 h-2 rounded-full bg-purple-400 shrink-0" />
                            <span className="truncate">{d.drive}</span>
                            {d.label && (
                              <span className="text-[10px] font-normal text-zinc-400 truncate">
                                ({d.label})
                              </span>
                            )}
                          </span>
                          <span className="font-mono font-bold text-zinc-300">
                            {d.usagePercent}%
                          </span>
                        </div>

                        <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                          <div
                            className={`h-full transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] duration-300 ${
                              d.usagePercent >= 90
                                ? 'bg-rose-500'
                                : d.usagePercent >= 75
                                ? 'bg-amber-400'
                                : 'bg-purple-500'
                            }`}
                            style={{ width: `${Math.min(100, d.usagePercent)}%` }}
                          />
                        </div>

                        <div className="flex items-center justify-between text-[10px] text-zinc-400 font-mono">
                          <span>使用: {d.usedGB} GB</span>
                          <span className="text-emerald-400 font-semibold">
                            空き: {d.freeGB} GB
                          </span>
                          <span>総計: {d.totalGB} GB</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* 4. Processing Queue & Task State */}
                <div className="p-4 rounded-xl bg-[#141417] border border-[#2e2e34] space-y-3 md:col-span-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-bold text-white text-xs">
                      <Database className="w-4 h-4 text-amber-400" />
                      <span>処理キュー・タスク進行状態</span>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="p-3 rounded-lg bg-[#18181b] border border-[#28282e] space-y-1">
                      <div className="text-[11px] text-zinc-400">登録総メディア数</div>
                      <div className="text-lg font-bold text-white font-mono">
                        {systemStatus.tasks.totalMedia.toLocaleString()}{' '}
                        <span className="text-xs font-normal text-zinc-500">件</span>
                      </div>
                    </div>

                    <div className="p-3 rounded-lg bg-[#18181b] border border-[#28282e] space-y-1">
                      <div className="text-[11px] text-zinc-400">サムネイル未生成キュー</div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-lg font-bold font-mono ${
                            systemStatus.tasks.pendingThumbnails > 0
                              ? 'text-amber-400'
                              : 'text-emerald-400'
                          }`}
                        >
                          {systemStatus.tasks.pendingThumbnails}
                        </span>
                        <span className="text-xs text-zinc-500">件</span>
                        {systemStatus.tasks.pendingThumbnails === 0 && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 font-medium border border-emerald-500/20">
                            すべて生成完了
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="p-3 rounded-lg bg-[#18181b] border border-[#28282e] space-y-1">
                      <div className="text-[11px] text-zinc-400">スキャナー (chokidar) 状態</div>
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2.5 h-2.5 rounded-full ${
                            systemStatus.tasks.isScannerActive
                              ? 'bg-blue-400 animate-ping'
                              : 'bg-emerald-400'
                          }`}
                        />
                        <span className="text-sm font-bold text-white">
                          {systemStatus.tasks.isScannerActive
                            ? 'スキャン処理中…'
                            : '待機中 (アイドル)'}
                        </span>
                      </div>
                      {systemStatus.tasks.scanProgress?.currentFile && (
                        <div className="text-[10px] text-zinc-400 truncate max-w-full font-mono">
                          {systemStatus.tasks.scanProgress.currentFile}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-12 flex flex-col items-center justify-center text-zinc-500 gap-2">
                <RefreshCw className="w-6 h-6 animate-spin text-purple-400" />
                <span className="text-xs">システムステータスを取得中…</span>
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 2: STORAGE HEALTH CHECK, AUTO-RELINK & ORPHAN CACHE PURGE ==================== */}
        {activeTab === 'maintenance' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="text-xs text-zinc-300">
                NVMe SSD（SQLite DB・WebPサムネイルキャッシュ）と HDD（実メディアファイル）の整合性をリアルタイム診断・修復します。
              </div>
              <button
                type="button"
                disabled={isCheckingHealth}
                onClick={() => void fetchHealthReport()}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isCheckingHealth ? 'animate-spin' : ''}`} />
                <span>{isCheckingHealth ? '診断中…' : '今すぐ再診断'}</span>
              </button>
            </div>

            {maintenanceBanner && (
              <div
                className={`p-3 rounded-xl border text-xs space-y-1.5 ${
                  maintenanceBanner.type === 'success'
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                    : maintenanceBanner.type === 'error'
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                      : 'bg-blue-500/15 border-blue-500/40 text-blue-200'
                }`}
              >
                <div className="font-bold">{maintenanceBanner.text}</div>
                {maintenanceBanner.details && maintenanceBanner.details.length > 0 && (
                  <div className="max-h-28 overflow-y-auto overscroll-y-contain space-y-0.5 font-mono text-[11px] bg-black/30 p-2 rounded-lg">
                    {maintenanceBanner.details.map((line, i) => (
                      <div key={i} className="truncate">
                        {line}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* 1. Storage Usage Visualization Cards */}
            {healthReport && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* SQLite DB Card */}
                <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#2e2e34] space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span className="font-semibold flex items-center gap-1.5 text-amber-300">
                      <Database className="w-3.5 h-3.5" />
                      SQLite DB (SSD)
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-mono">
                      WAL Mode
                    </span>
                  </div>
                  <div className="text-lg font-bold text-white font-mono">
                    {formatBytesHuman(healthReport.storage.sqlite.totalBytes)}
                  </div>
                  <div className="text-[11px] text-zinc-400 font-mono space-y-0.5">
                    <div>.sqlite 本体: {formatBytesHuman(healthReport.storage.sqlite.dbBytes)}</div>
                    <div>.sqlite-wal: {formatBytesHuman(healthReport.storage.sqlite.walBytes)}</div>
                    {healthReport.dbIntegrity && (
                      <div>
                        孤立file_tags: {healthReport.dbIntegrity.orphanFileTagsTotal.toLocaleString()}件
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={isCleaningDb}
                    onClick={() => void handleRunDbCleanup()}
                    className="mt-1.5 w-full py-1 px-2 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/30 text-indigo-300 text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors disabled:opacity-50 cursor-pointer"
                    title="孤立レコードの削除と WAL ファイルの TRUNCATE チェックポイントを実行します"
                  >
                    <RefreshCw className={`w-3 h-3 ${isCleaningDb ? 'animate-spin' : ''}`} />
                    <span>{isCleaningDb ? 'クリーンアップ中…' : 'DB整合性・WAL最適化'}</span>
                  </button>
                </div>

                {/* WebP Thumbnail Cache Card */}
                <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#2e2e34] space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span className="font-semibold flex items-center gap-1.5 text-blue-300">
                      <Sparkles className="w-3.5 h-3.5" />
                      WebP キャッシュ (SSD)
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 font-mono">
                      {healthReport.storage.thumbnails.totalCount.toLocaleString()} 枚
                    </span>
                  </div>
                  <div className="text-lg font-bold text-white font-mono">
                    {formatBytesHuman(healthReport.storage.thumbnails.totalBytes)}
                  </div>
                  <div className="text-[11px] text-zinc-400 font-mono space-y-0.5">
                    <div>
                      サムネイル: {healthReport.storage.thumbnails.thumbnailsCount.toLocaleString()}件 (
                      {formatBytesHuman(healthReport.storage.thumbnails.thumbnailsBytes)})
                    </div>
                    <div>
                      プレビュー: {healthReport.storage.thumbnails.previewsCount.toLocaleString()}件 (
                      {formatBytesHuman(healthReport.storage.thumbnails.previewsBytes)})
                    </div>
                  </div>
                </div>

                {/* Managed Media Total Card */}
                <div className="p-3.5 rounded-xl bg-[#18181b] border border-[#2e2e34] space-y-1.5">
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span className="font-semibold flex items-center gap-1.5 text-emerald-300">
                      <HardDrive className="w-3.5 h-3.5" />
                      管理中メディア (HDD)
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-mono">
                      {healthReport.storage.media.totalCount.toLocaleString()} 件
                    </span>
                  </div>
                  <div className="text-lg font-bold text-white font-mono">
                    {formatBytesHuman(healthReport.storage.media.totalBytes)}
                  </div>
                  <div className="text-[11px] text-zinc-400 font-mono space-y-0.5">
                    <div>
                      🖼️ 画像: {healthReport.storage.media.imageCount.toLocaleString()}件 (
                      {formatBytesHuman(healthReport.storage.media.imageBytes)})
                    </div>
                    <div>
                      🎬 動画: {healthReport.storage.media.videoCount.toLocaleString()}件 (
                      {formatBytesHuman(healthReport.storage.media.videoBytes)})
                    </div>
                    <div>
                      🗑️ ゴミ箱: {healthReport.storage.media.trashCount.toLocaleString()}件 (
                      {formatBytesHuman(healthReport.storage.media.trashBytes)})
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* 2. Missing Files (Link Broken Detection & Auto-Relink by Fingerprint & Cleanup) */}
            {healthReport && (
              <div className="p-4 rounded-xl bg-[#18181b] border border-[#2e2e34] space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-white flex items-center gap-2">
                      <Link2 className="w-4 h-4 text-amber-400" />
                      <span>
                        Missing Files（リンク切れ検出 ＆ ファイル指紋による自動追跡修復）
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-mono ${
                          healthReport.missingFiles.count === 0
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {healthReport.missingFiles.count} 件
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      エクスプローラー等で別フォルダへ移動・リネームされたファイルを部分SHA-256指紋（fingerprint）で追跡し、タグ・星評価・メモを失わずにパスを一括修復します。
                    </p>
                  </div>

                  {healthReport.missingFiles.count > 0 && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={isRelinking || isCleaningMissing}
                        onClick={() => void handleRelinkMissing()}
                        className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shadow"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isRelinking ? 'animate-spin' : ''}`} />
                        <span>
                          {isRelinking ? '追跡修復中…' : '🔍 自動追跡修復 (Relink)'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={
                          isCleaningMissing || isRelinking || selectedMissingIds.size === 0
                        }
                        onClick={() => void handleCleanupMissing(true)}
                        className="px-3 py-1.5 rounded-lg bg-rose-600/90 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>選択 ({selectedMissingIds.size}件) をDBから削除</span>
                      </button>
                    </div>
                  )}
                </div>

                {healthReport.missingFiles.count === 0 ? (
                  <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-2 text-xs text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      すべてのDB登録ファイル（{healthReport.storage.media.totalCount.toLocaleString()}{' '}
                      件）の実ファイル存在が確認されました。リンク切れは 0 件です。
                    </span>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-zinc-400 px-1">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={
                            selectedMissingIds.size === healthReport.missingFiles.items.length &&
                            healthReport.missingFiles.items.length > 0
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedMissingIds(
                                new Set(healthReport.missingFiles.items.map((i) => i.id))
                              );
                            } else {
                              setSelectedMissingIds(new Set());
                            }
                          }}
                          className="rounded border-zinc-600 accent-blue-500"
                        />
                        <span>すべて選択 / 解除</span>
                      </label>
                      <button
                        type="button"
                        disabled={isCleaningMissing}
                        onClick={() => void handleCleanupMissing(false)}
                        className="text-rose-400 hover:underline font-medium"
                      >
                        全 {healthReport.missingFiles.count} 件のリンク切れレコードを一括削除
                      </button>
                    </div>

                    <div className="max-h-52 overflow-y-auto overscroll-y-contain space-y-1.5 pr-1">
                      {healthReport.missingFiles.items.map((item) => (
                        <div
                          key={item.id}
                          className="p-2.5 rounded-lg bg-[#202024] border border-[#2e2e34] flex items-start gap-2.5 text-xs"
                        >
                          <input
                            type="checkbox"
                            checked={selectedMissingIds.has(item.id)}
                            onChange={() => toggleSelectMissingId(item.id)}
                            className="mt-1 rounded border-zinc-600 accent-blue-500"
                          />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-zinc-200 truncate">
                                {item.filename}
                              </span>
                              <span className="text-[10px] font-mono text-zinc-400 shrink-0">
                                {formatBytesHuman(item.file_size)} • hash:{item.file_hash.slice(0, 10)}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono text-rose-300/90 truncate">
                              不在パス: {item.absolute_path}
                            </div>
                            {(item.tags.length > 0 || item.rating > 0 || item.notes) && (
                              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                {item.rating > 0 && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px]">
                                    {'★'.repeat(item.rating)}
                                  </span>
                                )}
                                {item.tags.map((t) => (
                                  <span
                                    key={t.id}
                                    className="px-1.5 py-0.5 rounded text-[10px] text-white"
                                    style={{ backgroundColor: t.color }}
                                  >
                                    #{t.name}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* 3. Orphan Thumbnails (Detection & 1-Click Purge) */}
            {healthReport && (
              <div className="p-4 rounded-xl bg-[#18181b] border border-[#2e2e34] space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-white flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-purple-400" />
                      <span>Orphan Thumbnails（孤児サムネイルキャッシュの検出・一括パージ）</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-mono ${
                          healthReport.orphanThumbnails.count === 0
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-purple-500/20 text-purple-300'
                        }`}
                      >
                        {healthReport.orphanThumbnails.count} 件 (
                        {formatBytesHuman(healthReport.orphanThumbnails.totalBytes)})
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      <code className="text-zinc-300">data/thumbnails/</code> 内に残っている、DBに対応するレコードが存在しない不要な{' '}
                      <code className="text-zinc-300">.webp</code> キャッシュを一括削除してSSD空き容量を回復します。
                    </p>
                  </div>

                  {healthReport.orphanThumbnails.count > 0 && (
                    <button
                      type="button"
                      disabled={isPurgingOrphans}
                      onClick={() => void handlePurgeOrphans()}
                      className="px-4 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 shrink-0 shadow"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>
                        {isPurgingOrphans
                          ? 'パージ中…'
                          : `🧹 孤児キャッシュを一括削除 (${formatBytesHuman(healthReport.orphanThumbnails.totalBytes)} 回復)`}
                      </span>
                    </button>
                  )}
                </div>

                {healthReport.orphanThumbnails.count === 0 ? (
                  <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-2 text-xs text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      孤児サムネイルは 0 件です。NVMe SSD のキャッシュ領域はクリーンな状態です。
                    </span>
                  </div>
                ) : (
                  <div className="text-[11px] text-zinc-400 font-mono bg-[#202024] p-2.5 rounded-lg border border-[#2e2e34] space-y-1">
                    {typeof healthReport.orphanThumbnails.thumbnailsCount === 'number' && (
                      <div className="text-zinc-300">
                        内訳 — thumbnails:{' '}
                        {healthReport.orphanThumbnails.thumbnailsCount.toLocaleString()}件 (
                        {formatBytesHuman(healthReport.orphanThumbnails.thumbnailsBytes || 0)}) /
                        previews:{' '}
                        {(healthReport.orphanThumbnails.previewsCount || 0).toLocaleString()}件 (
                        {formatBytesHuman(healthReport.orphanThumbnails.previewsBytes || 0)})
                      </div>
                    )}
                    <div>
                      検出例: {healthReport.orphanThumbnails.sampleFiles.slice(0, 6).join(', ')}
                      {healthReport.orphanThumbnails.count > 6 &&
                        ` ...他 ${healthReport.orphanThumbnails.count - 6} 件`}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* ==================== TAB 3: SQLITE AUTO-ROTATION BACKUP & SECURITY ==================== */}
        {activeTab === 'backup' && (
          <div className="space-y-4">
            {/* Automatic 10-Generation Rotation Backup Manager */}
            <div className="p-4 rounded-xl bg-[#18181b] border border-[#2e2e34] space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-white flex items-center gap-2">
                    <Database className="w-4 h-4 text-amber-400" />
                    <span>SQLite 自動世代バックアップ管理（最大 {maxGenerations} 世代自動保持）</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    サーバー起動時・6時間ごと・手動実行時に{' '}
                    <code className="text-amber-300">data/backups/library-YYYYMMDD-HHMMSS.sqlite</code>{' '}
                    へWALチェックポイント済みスナップショットを保存し、{maxGenerations}世代を超えた古いバックアップは自動削除されます。
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] text-amber-300 font-mono shrink-0">
                  保持中: {backups.length} / {maxGenerations} 世代
                </span>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={backupDest}
                  onChange={(e) => setBackupDest(e.target.value)}
                  placeholder="カスタム保存先フォルダ (空欄で標準の data/backups/ へ世代ローテーション保存)"
                  className="flex-1 px-3 py-1.5 text-xs rounded-lg bg-[#202024] border border-[#2e2e34] text-white font-mono"
                />
                <button
                  type="button"
                  disabled={isCreatingBackup}
                  onClick={() => void handleBackup()}
                  className="px-4 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-bold shrink-0 flex items-center justify-center gap-1.5 shadow"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>{isCreatingBackup ? '作成中…' : '今すぐバックアップ作成'}</span>
                </button>
              </div>

              {backupMessage && (
                <div className="text-xs text-emerald-400 font-mono bg-emerald-500/10 border border-emerald-500/25 px-3 py-2 rounded-lg">
                  {backupMessage}
                </div>
              )}

              {/* Saved Backups List */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-xs font-semibold text-zinc-300">
                  <span className="flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-zinc-400" />
                    保存されているバックアップ一覧 (data/backups/)
                  </span>
                  <button
                    type="button"
                    onClick={() => void fetchBackups()}
                    className="text-[11px] text-zinc-400 hover:text-white flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3 h-3 ${isLoadingBackups ? 'animate-spin' : ''}`} />
                    <span>更新</span>
                  </button>
                </div>

                {backups.length === 0 ? (
                  <div className="p-3 rounded-lg bg-[#202024] text-xs text-zinc-400 text-center">
                    保存されているバックアップはまだありません。「今すぐバックアップ作成」を押すと作成されます。
                  </div>
                ) : (
                  <div className="max-h-56 overflow-y-auto overscroll-y-contain space-y-1.5 pr-1">
                    {backups.map((b, idx) => (
                      <div
                        key={b.filename}
                        className="flex items-center justify-between p-2.5 rounded-lg bg-[#202024] border border-[#2e2e34] text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                                idx === 0
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-zinc-700/60 text-zinc-300'
                              }`}
                            >
                              {idx === 0 ? '最新 #1' : `#${idx + 1}`}
                            </span>
                            <span className="font-mono font-semibold text-zinc-200 truncate">
                              {b.filename}
                            </span>
                          </div>
                          <div className="text-[11px] text-zinc-400 font-mono mt-0.5 flex items-center gap-3">
                            <span>日時: {new Date(b.createdAt).toLocaleString('ja-JP')}</span>
                            <span>サイズ: {formatBytesHuman(b.size)}</span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleDeleteBackup(b.filename)}
                          className="p-1.5 text-zinc-400 hover:text-rose-400 rounded-lg hover:bg-rose-500/10 transition-colors"
                          title="このバックアップ世代を削除"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Safe DB Restore Guide */}
              <div className="p-2.5 rounded-lg bg-[#1c1c21] border border-zinc-700/60 text-[11px] text-zinc-400 space-y-1">
                <div className="font-semibold text-zinc-200">
                  復元手順（サーバー停止後に差し替え）
                </div>
                <ol className="list-decimal list-inside space-y-0.5 text-[10px] leading-relaxed">
                  <li>
                    <code className="text-zinc-300">stop-server.bat</code> 等でサーバーを完全停止する
                  </li>
                  <li>
                    <code className="text-zinc-300">data/library.sqlite</code>・<code className="text-zinc-300">-wal</code>・<code className="text-zinc-300">-shm</code> を退避または削除する
                  </li>
                  <li>
                    <code className="text-zinc-300">data/backups/</code> の対象ファイルを <code className="text-zinc-300">data/library.sqlite</code> にコピーして再起動する
                  </li>
                </ol>
              </div>
            </div>

            {/* Simple Password Auth Settings Section */}
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-zinc-300 flex items-center gap-1.5 px-1">
                <ShieldCheck className="w-4 h-4 text-blue-400" />
                <span>LAN / iPad アクセス保護設定</span>
              </div>
              <PasswordAuthSettingsCard />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const PasswordAuthSettingsCard: React.FC = () => {
  const [authEnabled, setAuthEnabled] = useState<boolean>(true);
  const [newPassword, setNewPassword] = useState<string>('');
  const [hint, setHint] = useState<string>('');
  const [msg, setMsg] = useState<string>('');

  React.useEffect(() => {
    void (async () => {
      try {
        const res = await fetch('/api/auth/status');
        if (res.ok) {
          const data = await res.json();
          setAuthEnabled(Boolean(data.authEnabled));
          setHint(String(data.hint || ''));
        }
      } catch {
        // ignore
      }
    })();
  }, []);

  const handleSaveAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('保存中…');
    try {
      const res = await fetch('/api/auth/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          authEnabled,
          newPassword: newPassword.trim() || undefined,
          hint,
        }),
      });
      const data = await res.json();
      if (data.ok) {
        setNewPassword('');
        setMsg('✅ パスワード認証設定を保存しました');
      } else {
        setMsg(`エラー: ${data.error}`);
      }
    } catch (err) {
      setMsg(`エラー: ${String(err)}`);
    }
  };

  return (
    <form
      onSubmit={handleSaveAuth}
      className="p-3.5 rounded-xl bg-[#18181b] border border-[#2e2e34] space-y-3"
    >
      <div className="flex items-center justify-between">
        <div className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
          <span>🔐 簡易パスワード認証設定 (LAN内の別PC・iPadブラウザからのアクセス保護)</span>
        </div>
        <label className="flex items-center gap-1.5 text-xs text-zinc-300 cursor-pointer">
          <input
            type="checkbox"
            checked={authEnabled}
            onChange={(e) => setAuthEnabled(e.target.checked)}
            className="rounded border-zinc-600 accent-blue-500"
          />
          <span>パスワード認証を有効化</span>
        </label>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input
          type="password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          placeholder="新しいパスワード (変更する場合のみ入力)"
          className="px-3 py-1.5 text-xs rounded-lg bg-[#202024] border border-[#2e2e34] text-white"
        />
        <input
          type="text"
          value={hint}
          onChange={(e) => setHint(e.target.value)}
          placeholder="ログイン画面のヒント表示 (任意)"
          className="px-3 py-1.5 text-xs rounded-lg bg-[#202024] border border-[#2e2e34] text-white"
        />
      </div>

      <div className="flex items-center justify-between">
        <span className="text-[11px] text-emerald-400">{msg}</span>
        <button
          type="submit"
          className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
        >
          認証設定を更新
        </button>
      </div>
    </form>
  );
};


