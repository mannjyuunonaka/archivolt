import React, { useState, useEffect, useCallback } from 'react';
import {
  RefreshCw,
  HardDrive,
  Database,
  Trash2,
  Link2,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import { formatDownloadBytes } from '../../../utils/downloadHelper.ts';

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

interface MaintenanceHealthTabProps {
  onRefreshAll: () => Promise<void>;
}

export const MaintenanceHealthTab: React.FC<MaintenanceHealthTabProps> = ({ onRefreshAll }) => {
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

  useEffect(() => {
    void fetchHealthReport();
  }, [fetchHealthReport]);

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
        text: `🧹 孤児サムネイルキャッシュ ${data.deletedCount} 件（合計 ${formatDownloadBytes(data.freedBytes)}）を一括パージし、NVMe SSD容量を回復しました！`,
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

  const toggleSelectMissingId = (id: number) => {
    setSelectedMissingIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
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
              {formatDownloadBytes(healthReport.storage.sqlite.totalBytes)}
            </div>
            <div className="text-[11px] text-zinc-400 font-mono space-y-0.5">
              <div>.sqlite 本体: {formatDownloadBytes(healthReport.storage.sqlite.dbBytes)}</div>
              <div>.sqlite-wal: {formatDownloadBytes(healthReport.storage.sqlite.walBytes)}</div>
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
              {formatDownloadBytes(healthReport.storage.thumbnails.totalBytes)}
            </div>
            <div className="text-[11px] text-zinc-400 font-mono space-y-0.5">
              <div>
                サムネイル: {healthReport.storage.thumbnails.thumbnailsCount.toLocaleString()}件 (
                {formatDownloadBytes(healthReport.storage.thumbnails.thumbnailsBytes)})
              </div>
              <div>
                プレビュー: {healthReport.storage.thumbnails.previewsCount.toLocaleString()}件 (
                {formatDownloadBytes(healthReport.storage.thumbnails.previewsBytes)})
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
              {formatDownloadBytes(healthReport.storage.media.totalBytes)}
            </div>
            <div className="text-[11px] text-zinc-400 font-mono space-y-0.5">
              <div>
                🖼️ 画像: {healthReport.storage.media.imageCount.toLocaleString()}件 (
                {formatDownloadBytes(healthReport.storage.media.imageBytes)})
              </div>
              <div>
                🎬 動画: {healthReport.storage.media.videoCount.toLocaleString()}件 (
                {formatDownloadBytes(healthReport.storage.media.videoBytes)})
              </div>
              <div>
                🗑️ ゴミ箱: {healthReport.storage.media.trashCount.toLocaleString()}件 (
                {formatDownloadBytes(healthReport.storage.media.trashBytes)})
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Missing Files */}
      {healthReport && (
        <div className="p-4 rounded-xl bg-[#18181b] border border-[#2e2e34] space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-white flex items-center gap-2">
                <Link2 className="w-4 h-4 text-amber-400" />
                <span>Missing Files（リンク切れ検出 ＆ ファイル指紋による自動追跡修復）</span>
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
                  <span>{isRelinking ? '追跡修復中…' : '🔍 自動追跡修復 (Relink)'}</span>
                </button>
                <button
                  type="button"
                  disabled={isCleaningMissing || isRelinking || selectedMissingIds.size === 0}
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
                        <span className="font-bold text-zinc-200 truncate">{item.filename}</span>
                        <span className="text-[10px] font-mono text-zinc-400 shrink-0">
                          {formatDownloadBytes(item.file_size)} • hash:{item.file_hash.slice(0, 10)}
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

      {/* Orphan Thumbnails */}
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
                  {formatDownloadBytes(healthReport.orphanThumbnails.totalBytes)})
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
                    : `🧹 孤児キャッシュを一括削除 (${formatDownloadBytes(healthReport.orphanThumbnails.totalBytes)} 回復)`}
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
                  {formatDownloadBytes(healthReport.orphanThumbnails.thumbnailsBytes || 0)}) /
                  previews: {(healthReport.orphanThumbnails.previewsCount || 0).toLocaleString()}件 (
                  {formatDownloadBytes(healthReport.orphanThumbnails.previewsBytes || 0)})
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
  );
};
