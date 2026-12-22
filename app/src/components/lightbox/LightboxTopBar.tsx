import React from 'react';
import {
  X,
  Trash2,
  Info,
  RotateCw,
  Sparkles,
  Layers,
  ArrowUpDown,
  ChevronsUpDown,
  PanelLeft,
  Unlink,
  Download,
  SlidersHorizontal,
} from 'lucide-react';
import type { MediaFileItem } from '../../types.ts';
import { formatBytes } from '../VirtualMediaGrid.tsx';
import { downloadSingleMedia } from '../../utils/downloadHelper.ts';

export interface LightboxTopBarProps {
  file: MediaFileItem;
  filesLength: number;
  totalCount?: number;
  currentIndex: number;
  stackSiblingsLength: number;
  stackCurrentIndex: number;
  isStackExpanded: boolean;
  isStackSidebarOpen: boolean;
  onToggleStackSidebar: () => void;
  pdfPageInfo: { current: number; total: number } | null;
  isVerticalScrollMode: boolean;
  onToggleVerticalScrollMode: () => void;
  onReverseStackOrder: () => void;
  onRemoveCurrentFromStack: () => void;
  scale: number;
  onResetZoom: () => void;
  onOpenAiSimilar?: (file: MediaFileItem) => void;
  onRotate: () => void;
  isRotating: boolean;
  onShowToast?: (message: string) => void;
  showInspector: boolean;
  onToggleDesktopInspector: () => void;
  onTrashCurrent: () => void;
  onClose: () => void;
  onOpenStackManager?: (file: MediaFileItem) => void;
  onOpenViewerSettings?: () => void;
}

const stopPropagation = (e: React.TouchEvent | React.MouseEvent) => {
  e.stopPropagation();
};

export const LightboxTopBar = React.memo<LightboxTopBarProps>(function LightboxTopBar({
  file,
  filesLength,
  totalCount,
  currentIndex,
  stackSiblingsLength,
  stackCurrentIndex,
  isStackExpanded,
  isStackSidebarOpen,
  onToggleStackSidebar,
  pdfPageInfo,
  isVerticalScrollMode,
  onToggleVerticalScrollMode,
  onReverseStackOrder,
  onRemoveCurrentFromStack,
  scale,
  onResetZoom,
  onOpenAiSimilar,
  onRotate,
  isRotating,
  onShowToast,
  showInspector,
  onToggleDesktopInspector,
  onTrashCurrent,
  onClose,
  onOpenStackManager,
  onOpenViewerSettings,
}) {
  return (
    <div
      className="min-h-14 pt-safe px-2.5 sm:px-4 flex items-center justify-between gap-2 bg-gradient-to-b from-black/85 via-black/40 to-transparent z-20 shrink-0"
      onTouchStart={stopPropagation}
      onTouchMove={stopPropagation}
      onTouchEnd={stopPropagation}
      onClick={stopPropagation}
    >
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 overflow-hidden">
        <button
          type="button"
          onClick={onClose}
          className="p-2 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] shadow shrink-0"
          title="ビューアを閉じる (Esc)"
        >
          <X className="w-5 h-5" />
        </button>

        {(stackSiblingsLength > 1 || file.media_type === 'pdf') && (
          <button
            type="button"
            onClick={onToggleStackSidebar}
            className={`p-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer shadow shrink-0 ${
              isStackSidebarOpen
                ? 'bg-indigo-600 text-white font-bold ring-1 ring-indigo-400'
                : 'bg-white/10 hover:bg-white/20 text-zinc-300'
            }`}
            title={
              isStackSidebarOpen
                ? 'ページ一覧サイドバーを閉じる'
                : 'ページ一覧サイドバーを開く (iPad風)'
            }
          >
            <PanelLeft className="w-4 h-4" />
            <span className="max-lg:hidden portrait:hidden">
              {file.media_type === 'pdf'
                ? `ページ (${pdfPageInfo?.total || file.page_count || '?'})`
                : `一覧 (${stackSiblingsLength})`}
            </span>
          </button>
        )}

        <div className="min-w-0 flex-1 overflow-hidden">
          <div className="text-xs sm:text-sm font-semibold text-white truncate">
            {file.original_name || file.filename}
          </div>
          <div className="text-[11px] text-zinc-400 flex items-center gap-1.5 whitespace-nowrap overflow-hidden">
            <span className="truncate">
              {file.media_type === 'pdf' && pdfPageInfo ? (
                <>
                  <span className="font-bold text-indigo-300">P.{pdfPageInfo.current}</span> /{' '}
                  {pdfPageInfo.total}
                  <span className="max-lg:hidden portrait:hidden">
                    <span className="text-zinc-500 mx-1">•</span>
                    全体: {currentIndex >= 0 ? `${currentIndex + 1} / ${totalCount || filesLength}` : ''}
                  </span>
                </>
              ) : isStackExpanded && stackSiblingsLength > 1 && stackCurrentIndex >= 0 ? (
                <>
                  <span className="font-bold text-indigo-300">#{stackCurrentIndex + 1}</span> /{' '}
                  {stackSiblingsLength}
                  <span className="max-lg:hidden portrait:hidden">
                    <span className="text-zinc-500 mx-1">•</span>
                    全体: {currentIndex >= 0 ? `${currentIndex + 1} / ${totalCount || filesLength}` : ''}
                  </span>
                </>
              ) : currentIndex >= 0 ? (
                `${currentIndex + 1} / ${totalCount || filesLength}`
              ) : (
                '選択項目'
              )}
              <span className="max-lg:hidden portrait:hidden">
                {' '}
                • {file.width}×{file.height} • {formatBytes(file.file_size)}
              </span>
            </span>
            {Boolean(file.stack_id) && (
              <button
                type="button"
                onClick={() => onOpenStackManager?.(file)}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/25 hover:bg-indigo-500/40 text-indigo-300 hover:text-white border border-indigo-500/40 text-[10px] font-bold cursor-pointer transition-colors shrink-0 max-lg:hidden portrait:hidden"
                title="このメディアのスタック順序・差分管理を開く"
              >
                <Layers className="w-3 h-3 text-indigo-400" />
                <span>差分スタック ({file.stack_count || stackSiblingsLength || '複数'})</span>
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {stackSiblingsLength > 1 && (
          <>
            <button
              type="button"
              onClick={onToggleVerticalScrollMode}
              className={`p-2 sm:px-3 sm:py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow max-lg:hidden portrait:hidden ${
                isVerticalScrollMode
                  ? 'bg-indigo-600 text-white font-bold ring-1 ring-indigo-400'
                  : 'bg-white/10 hover:bg-white/20 text-indigo-300'
              }`}
              title="スタック全画像を上から下へスクロール表示 (Webtoon/縦読みモード)"
            >
              <ChevronsUpDown className="w-4 h-4" />
              <span>{isVerticalScrollMode ? '縦スクロール中' : '縦スクロール'}</span>
            </button>

            <button
              type="button"
              onClick={onReverseStackOrder}
              className="p-2 sm:px-2.5 sm:py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow bg-white/10 hover:bg-white/20 text-slate-300 hover:text-white max-lg:hidden portrait:hidden"
              title="スタック全画像の順番を反転 (1→N を N→1 に)"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-emerald-400" />
              <span>反転</span>
            </button>

            <button
              type="button"
              onClick={onRemoveCurrentFromStack}
              className="p-2 sm:px-2.5 sm:py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow bg-white/10 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 border border-transparent hover:border-rose-500/30 max-lg:hidden portrait:hidden"
              title="表示中の画像をスタックから外す（単独メディアに戻す）"
            >
              <Unlink className="w-3.5 h-3.5 text-rose-400" />
              <span>スタックから外す</span>
            </button>
          </>
        )}

        {file.media_type === 'image' && scale > 1.05 && (
          <button
            type="button"
            onClick={onResetZoom}
            className="px-2.5 py-1 rounded-lg bg-blue-600/80 hover:bg-blue-600 active:scale-95 text-white text-xs font-semibold flex items-center gap-1 shadow transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow]"
            title="ズームをリセット (100%)"
          >
            <span>{Math.round(scale * 100)}%</span>
            <X className="w-3.5 h-3.5" />
          </button>
        )}

        {file.media_type === 'image' && onOpenAiSimilar && (
          <button
            type="button"
            onClick={() => onOpenAiSimilar(file)}
            className="p-2 lg:px-3 lg:py-1.5 rounded-lg bg-violet-600/25 hover:bg-violet-600/45 border border-violet-400/40 active:scale-95 text-violet-100 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] flex items-center gap-1.5 shadow cursor-pointer"
            title="AI類似検索（構図・絵柄・雰囲気）"
          >
            <Sparkles className="w-4 h-4 text-violet-300" />
            <span className="max-lg:hidden portrait:hidden text-xs font-semibold">AI類似検索</span>
          </button>
        )}

        {file.media_type === 'image' && (
          <button
            type="button"
            onClick={onRotate}
            disabled={isRotating}
            className="p-2 lg:px-3 lg:py-1.5 rounded-lg bg-white/10 hover:bg-white/20 active:scale-95 text-white transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] flex items-center gap-1.5 shadow"
            title="右に90°回転 (R)"
          >
            <RotateCw className={`w-4 h-4 ${isRotating ? 'animate-spin' : ''}`} />
            <span className="max-lg:hidden portrait:hidden text-xs font-medium">90°回転</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            downloadSingleMedia(file);
            onShowToast?.(`「${file.filename}」のダウンロードを開始しました`);
          }}
          className="p-2 lg:px-3 lg:py-1.5 rounded-lg bg-sky-600/25 hover:bg-sky-600/45 border border-sky-400/40 active:scale-95 text-sky-100 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] flex items-center gap-1.5 shadow cursor-pointer"
          title="元ファイルを直接ダウンロード"
          aria-label="元ファイルを直接ダウンロード"
        >
          <Download className="w-4 h-4 text-sky-300" />
          <span className="max-lg:hidden portrait:hidden text-xs font-semibold">ダウンロード</span>
        </button>

        {onOpenViewerSettings && (
          <button
            type="button"
            onClick={onOpenViewerSettings}
            className="p-2 rounded-lg bg-white/10 hover:bg-white/20 active:scale-95 text-zinc-200 transition-colors cursor-pointer shrink-0"
            title="ビューア操作・ショートカット設定"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          onClick={onToggleDesktopInspector}
          className={`hidden lg:flex px-3 py-1.5 rounded-lg text-xs font-medium items-center gap-1.5 transition-colors ${
            showInspector
              ? 'bg-blue-600 text-white shadow'
              : 'bg-white/10 hover:bg-white/20 text-zinc-200'
          }`}
        >
          <Info className="w-4 h-4" />
          <span>タグ・詳細パネル</span>
        </button>

        <button
          type="button"
          onClick={onTrashCurrent}
          className="p-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 active:scale-95 text-rose-300 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow]"
          title="ゴミ箱へ移動"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
});
