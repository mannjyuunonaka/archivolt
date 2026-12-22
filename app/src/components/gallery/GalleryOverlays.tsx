import React from 'react';
import { Upload, Ban, Check, Pin, Edit3, Merge, X } from 'lucide-react';
import type { TagItem, TagPinPosition, TagSortRule } from '../../types.ts';
import type { SubBarTagContextMenuState } from './GalleryFilterSubBar.tsx';
import { isLightColor, getColorVisibilityClass } from '../../constants/tagColors.ts';

interface ExternalDropOverlayProps {
  isExternalFileDragging: boolean;
  currentAmbiguityReasons: string[];
  includeTagIds: number[];
  tagMap: Map<number, TagItem>;
  getTagPathString: (tagId: number) => string;
  onStopDragging: () => void;
  onDropForceConfirm: (files: File[]) => void;
}

export const ExternalDropOverlay = React.memo<ExternalDropOverlayProps>(
  function ExternalDropOverlay({
    isExternalFileDragging,
    currentAmbiguityReasons,
    includeTagIds,
    tagMap,
    getTagPathString,
    onStopDragging,
    onDropForceConfirm,
  }) {
    if (!isExternalFileDragging) return null;

    return (
      <div className="absolute inset-0 z-50 bg-black/80 backdrop-blur-sm flex flex-col items-center justify-center p-6 pointer-events-auto">
        <div className="w-full max-w-xl rounded-2xl border-2 border-dashed border-blue-400 bg-[#18181b]/95 p-8 text-center space-y-4 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center mx-auto">
            <Upload className="w-7 h-7 text-blue-400 animate-bounce" />
          </div>

          {currentAmbiguityReasons.length === 0 && includeTagIds.length > 0 ? (
            <>
              <div className="space-y-1.5">
                <h3 className="text-base font-bold text-white">
                  ここにドロップして表示中のタグに自動紐付け＆即座にアップロード
                </h3>
                <p className="text-xs text-zinc-400">
                  現在表示している以下のタグ（階層・AND検索すべて含む）が自動的に付与されます：
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 py-1">
                {includeTagIds.map((tid) => {
                  const t = tagMap.get(tid);
                  if (!t) return null;
                  return (
                    <span
                      key={tid}
                      className={`px-3 py-1 rounded-lg text-xs font-bold shadow-md ${getColorVisibilityClass(
                        t.color
                      )}`}
                      style={{
                        backgroundColor: t.color,
                        color: isLightColor(t.color) ? '#09090b' : '#ffffff',
                      }}
                    >
                      {getTagPathString(tid)}
                    </span>
                  );
                })}
              </div>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'copy';
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onStopDragging();
                  if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                    onDropForceConfirm(Array.from(e.dataTransfer.files));
                  }
                }}
                className="mt-3 p-3 rounded-xl bg-[#202024] hover:bg-purple-600/20 border border-[#3f3f46] hover:border-purple-400 text-xs text-zinc-300 transition-colors"
              >
                🔍 タグ構成や親階層オプションを確認・変更してからアップロードする場合は
                <strong>この枠内</strong>にドロップ
              </div>
            </>
          ) : (
            <div className="space-y-2.5">
              <h3 className="text-base font-bold text-amber-300">
                ここにドロップして確認画面を開く（タグ紐付けの確認後にアップロード）
              </h3>
              <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-left text-xs text-amber-100 space-y-1">
                {currentAmbiguityReasons.map((r, i) => (
                  <div key={i}>• {r}</div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
);

interface SubBarTagContextMenuOverlayProps {
  menu: SubBarTagContextMenuState | null;
  onClose: () => void;
  onToggleIncludeTag: (tagId: number, append?: boolean) => void;
  onToggleExcludeTag: (tagId: number) => void;
  onUpdateTag: (
    id: number,
    payload: {
      name?: string;
      parent_id?: number | null;
      color?: string;
      is_pinned?: boolean;
      is_category?: boolean;
      is_exclusive?: boolean;
      sort_order?: number;
      sort_rule?: TagSortRule;
      pin_position?: TagPinPosition;
      thumbnail_file_id?: number | null;
    }
  ) => Promise<void>;
  onEditTag: (tag: TagItem) => void;
  onOpenMergeModal: (sourceTagIds?: number[]) => void;
}

export const SubBarTagContextMenuOverlay = React.memo<SubBarTagContextMenuOverlayProps>(
  function SubBarTagContextMenuOverlay({
    menu,
    onClose,
    onToggleIncludeTag,
    onToggleExcludeTag,
    onUpdateTag,
    onEditTag,
    onOpenMergeModal,
  }) {
    if (!menu) return null;

    return (
      <div
        data-subbar-tag-context="true"
        className="fixed z-50 bg-[#1e1e24] border border-zinc-700/80 rounded-xl shadow-2xl py-1 min-w-[210px] max-w-[260px] text-xs text-zinc-200 animate-in fade-in zoom-in-95 duration-100 backdrop-blur-md select-none"
        style={{
          top: `${Math.max(
            12,
            Math.min(
              menu.mouseY,
              typeof window !== 'undefined' ? window.innerHeight - 240 : menu.mouseY
            )
          )}px`,
          left: `${Math.max(
            12,
            Math.min(
              menu.mouseX,
              typeof window !== 'undefined' ? window.innerWidth - 230 : menu.mouseX
            )
          )}px`,
        }}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="px-3 py-1.5 text-[11px] font-semibold text-zinc-300 border-b border-zinc-800 flex items-center gap-1.5">
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: menu.tag.color }}
          />
          <span className="truncate font-bold">#{menu.tag.name}</span>
        </div>

        <div className="py-1">
          {menu.mode === 'include' ? (
            <button
              type="button"
              onClick={() => {
                const tid = menu.tag.id;
                onClose();
                onToggleIncludeTag(tid);
                onToggleExcludeTag(tid);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-rose-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
            >
              <Ban className="w-3.5 h-3.5 text-rose-400" />
              <span>除外条件 [NOT] に切り替える</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                const tid = menu.tag.id;
                onClose();
                onToggleExcludeTag(tid);
                onToggleIncludeTag(tid, true);
              }}
              className="w-full px-3 py-1.5 text-left hover:bg-blue-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
            >
              <Check className="w-3.5 h-3.5 text-blue-400" />
              <span>通常検索 [含む] に戻す</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              const t = menu.tag;
              onClose();
              void onUpdateTag(t.id, { is_pinned: !t.is_pinned });
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-zinc-700 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
          >
            <Pin className="w-3.5 h-3.5 text-amber-400" />
            <span>{menu.tag.is_pinned ? 'ピン留めを解除' : 'ピン留めに追加'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const t = menu.tag;
              onClose();
              onEditTag(t);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-zinc-700 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
          >
            <Edit3 className="w-3.5 h-3.5 text-zinc-400" />
            <span>タグを編集…</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const tid = menu.tag.id;
              onClose();
              onOpenMergeModal([tid]);
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-purple-600 hover:text-white flex items-center gap-2 cursor-pointer transition-colors"
          >
            <Merge className="w-3.5 h-3.5 text-purple-400" />
            <span>他のタグと統合…</span>
          </button>

          <div className="border-t border-zinc-800 my-1" />

          <button
            type="button"
            onClick={() => {
              const tid = menu.tag.id;
              const mode = menu.mode;
              onClose();
              if (mode === 'include') {
                onToggleIncludeTag(tid);
              } else {
                onToggleExcludeTag(tid);
              }
            }}
            className="w-full px-3 py-1.5 text-left hover:bg-rose-600/30 text-rose-400 hover:text-rose-200 flex items-center gap-2 cursor-pointer transition-colors"
          >
            <X className="w-3.5 h-3.5 text-rose-400" />
            <span>このタグ条件を解除</span>
          </button>
        </div>
      </div>
    );
  }
);
