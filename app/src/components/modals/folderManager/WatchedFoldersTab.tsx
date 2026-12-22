import React, { useState, useEffect, useMemo } from 'react';
import {
  Upload,
  FolderPlus,
  RefreshCw,
  Trash2,
  Smartphone,
} from 'lucide-react';
import type {
  TagItem,
  WatchedFolderItem,
  UploadDefaultFolders,
  SystemStats,
} from '../../../types.ts';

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

interface WatchedFoldersTabProps {
  folders: WatchedFolderItem[];
  uploadDefaults?: UploadDefaultFolders | null;
  tags: TagItem[];
  stats: SystemStats | null;
  onAddFolder: (name: string, path: string) => Promise<void>;
  onRemoveFolder: (id: number) => Promise<void>;
  onSaveUploadDefaults?: (next: UploadDefaultFolders) => Promise<void>;
  onTriggerScan: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
}

export const WatchedFoldersTab: React.FC<WatchedFoldersTabProps> = ({
  folders,
  uploadDefaults,
  tags,
  stats,
  onAddFolder,
  onRemoveFolder,
  onSaveUploadDefaults,
  onTriggerScan,
  onRefreshAll,
}) => {
  const [name, setName] = useState('');
  const [folderPath, setFolderPath] = useState('');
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
    const fallbackId =
      folders.find((f) => Boolean(f.is_default_inbox))?.id ?? enabledFoldersForUpload[0]?.id ?? null;
    setDraftDefaults({
      defaultFolderId: uploadDefaults?.defaultFolderId ?? fallbackId,
      imageFolderId: uploadDefaults?.imageFolderId ?? null,
      videoFolderId: uploadDefaults?.videoFolderId ?? null,
      pdfFolderId: uploadDefaults?.pdfFolderId ?? null,
    });
    setDefaultsStatusMsg('');
  }, [uploadDefaults, folders, enabledFoldersForUpload]);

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

  const [targetFolderId, setTargetFolderId] = useState<string>('');
  const [rootParentTagId, setRootParentTagId] = useState<string>('');
  const [attachMode, setAttachMode] = useState<'leaf_only' | 'all_levels'>('leaf_only');
  const [includeRootFolderName, setIncludeRootFolderName] = useState<boolean>(false);
  const [isConverting, setIsConverting] = useState<boolean>(false);
  const [conversionResult, setConversionResult] = useState<HierarchyConversionPreview | null>(null);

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

  return (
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
                onChange={(e) => setAttachMode(e.target.checked ? 'all_levels' : 'leaf_only')}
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
              <span>ベースフォルダ名（例: Photos 等）も最上位の親タグに含める</span>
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
                  {(uploadDefaults?.defaultFolderId === f.id ||
                    (!uploadDefaults && f.is_default_inbox === 1)) && (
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
  );
};
