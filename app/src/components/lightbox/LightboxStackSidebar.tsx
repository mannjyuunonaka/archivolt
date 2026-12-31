import React, { useState, useRef, useEffect } from 'react';
import {
  ChevronUp,
  ChevronDown,
  Layers,
  Crown,
  PanelLeft,
  PanelLeftClose,
  GripVertical,
  Unlink,
} from 'lucide-react';
import type { MediaFileItem } from '../../types.ts';
import { useDragAutoScroll } from '../../hooks/useDragAutoScroll.ts';
import { useI18n } from '../../i18n/index.ts';

export interface LightboxStackSidebarProps {
  fileId: number;
  stackSiblings: MediaFileItem[];
  isStackSidebarOpen: boolean;
  onSetIsStackSidebarOpen: (open: boolean) => void;
  onExpandStack: () => void;
  onSelectStackSibling: (sibling: MediaFileItem) => void;
  onMoveStackItem: (
    fileId: number,
    direction: 'up' | 'down',
    scrollContainer: HTMLDivElement | null
  ) => void;
  onMoveStackOrderById: (fromId: number, toId: number) => void;
  onSetCoverInLightbox: (fileId: number) => Promise<void>;
  onRemoveFromStackInLightbox: (fileId: number) => Promise<void>;
}

const stopPropagation = (e: React.TouchEvent | React.MouseEvent) => {
  e.stopPropagation();
};

export const LightboxStackSidebar = React.memo<LightboxStackSidebarProps>(
  function LightboxStackSidebar({
    fileId,
    stackSiblings,
    isStackSidebarOpen,
    onSetIsStackSidebarOpen,
    onExpandStack,
    onSelectStackSibling,
    onMoveStackItem,
    onMoveStackOrderById,
    onSetCoverInLightbox,
    onRemoveFromStackInLightbox,
  }) {
    const { t } = useI18n();
    const [draggedStackId, setDraggedStackId] = useState<number | null>(null);
    const [dragOverStackId, setDragOverStackId] = useState<number | null>(null);

    const isDraggingStack = draggedStackId !== null;
    const { containerRef: stackSidebarScrollRef, checkAutoScroll: checkStackSidebarAutoScroll } =
      useDragAutoScroll<HTMLDivElement>(isDraggingStack, { edgeThreshold: 60, maxSpeed: 16 });

    const sidebarTouchStartPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
    const isSidebarScrollMovedRef = useRef<boolean>(false);
    const sidebarTouchResetTimerRef = useRef<number | null>(null);

    useEffect(() => {
      return () => {
        if (sidebarTouchResetTimerRef.current !== null) {
          window.clearTimeout(sidebarTouchResetTimerRef.current);
          sidebarTouchResetTimerRef.current = null;
        }
      };
    }, []);

    const handleSidebarTouchStart = (e: React.TouchEvent) => {
      e.stopPropagation();
      onExpandStack();
      if (e.touches.length !== 1) return;
      sidebarTouchStartPosRef.current = {
        x: e.touches[0].clientX,
        y: e.touches[0].clientY,
      };
      isSidebarScrollMovedRef.current = false;
    };

    const handleSidebarTouchMove = (e: React.TouchEvent) => {
      e.stopPropagation();
      if (e.touches.length !== 1) return;
      const dy = Math.abs(e.touches[0].clientY - sidebarTouchStartPosRef.current.y);
      const dx = Math.abs(e.touches[0].clientX - sidebarTouchStartPosRef.current.x);
      if (dy > 8 || dx > 8) {
        isSidebarScrollMovedRef.current = true;
      }
    };

    const handleSidebarTouchEnd = (e: React.TouchEvent) => {
      e.stopPropagation();
      if (isSidebarScrollMovedRef.current) {
        if (sidebarTouchResetTimerRef.current !== null) {
          window.clearTimeout(sidebarTouchResetTimerRef.current);
        }
        sidebarTouchResetTimerRef.current = window.setTimeout(() => {
          isSidebarScrollMovedRef.current = false;
          sidebarTouchResetTimerRef.current = null;
        }, 100);
      }
    };

    return (
      <>
        <div
          data-stack-sidebar="true"
          className={`h-full flex flex-col bg-bg-canvas/90 backdrop-blur-md border-r border-white/10 z-30 shrink-0 transition-[width,opacity,transform] duration-300 ease-out select-none ${
            stackSiblings.length > 1 && isStackSidebarOpen
              ? 'w-28 sm:w-32 md:w-36 opacity-100 translate-x-0'
              : 'w-0 overflow-hidden border-r-0 opacity-0 -translate-x-full pointer-events-none'
          }`}
          onClick={stopPropagation}
          onTouchStart={stopPropagation}
          onTouchMove={stopPropagation}
          onTouchEnd={stopPropagation}
          onWheel={(e) => e.stopPropagation()}
        >
          <div className="h-10 px-2 flex items-center justify-between border-b border-white/10 shrink-0">
            <span className="text-[11px] font-bold text-text-secondary flex items-center gap-1 truncate tabular-nums-ui">
              <Layers className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span>{t('lightbox.stackCount', { count: stackSiblings.length })}</span>
            </span>
            <button
              type="button"
              onClick={() => onSetIsStackSidebarOpen(false)}
              aria-label={t('lightbox.closeSidebarTitle')}
              className="p-1 rounded hover:bg-white/15 text-text-muted hover:text-white transition-colors cursor-pointer"
              title={t('lightbox.closeSidebarTitle')}
            >
              <PanelLeftClose className="w-3.5 h-3.5" />
            </button>
          </div>

          <div
            ref={stackSidebarScrollRef}
            onPointerDown={onExpandStack}
            onDragOver={(e) => {
              checkStackSidebarAutoScroll(e.clientX, e.clientY);
            }}
            onTouchStart={handleSidebarTouchStart}
            onTouchMove={handleSidebarTouchMove}
            onTouchEnd={handleSidebarTouchEnd}
            onTouchCancel={handleSidebarTouchEnd}
            onWheel={(e) => e.stopPropagation()}
            style={{
              touchAction: 'pan-y',
              WebkitOverflowScrolling: 'touch',
            }}
            className="stack-sidebar-scroll flex-1 overflow-y-auto overscroll-y-contain touch-pan-y custom-scrollbar p-2 pb-16 space-y-3"
          >
            {stackSiblings.map((sibling, sIdx) => {
              const isCurrent = sibling.id === fileId;
              const isCover = Boolean(sibling.is_stack_cover);
              const isDragging = draggedStackId === sibling.id;
              const isDragOver = dragOverStackId === sibling.id;
              const thumb = sibling.thumbnail_path
                ? `/thumbnails/${sibling.thumbnail_path.replace(/\\/g, '/')}`
                : sibling.file_hash
                ? `/thumbnails/${sibling.file_hash}.webp`
                : `/api/media/${sibling.id}/thumbnail`;

              return (
                <div
                  key={sibling.id}
                  id={`sidebar-stack-item-${sibling.id}`}
                  draggable
                  style={{ touchAction: 'pan-y' }}
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/plain', String(sibling.id));
                    setDraggedStackId(sibling.id);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    checkStackSidebarAutoScroll(e.clientX, e.clientY);
                    if (dragOverStackId !== sibling.id) setDragOverStackId(sibling.id);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (draggedStackId !== null && draggedStackId !== sibling.id) {
                      onMoveStackOrderById(draggedStackId, sibling.id);
                    }
                    setDraggedStackId(null);
                    setDragOverStackId(null);
                  }}
                  onDragEnd={() => {
                    setDraggedStackId(null);
                    setDragOverStackId(null);
                  }}
                  className={`group relative flex flex-col items-center rounded-xl p-1 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                    isDragging ? 'opacity-30 scale-95' : 'opacity-100'
                  } ${
                    isDragOver
                      ? 'ring-2 ring-indigo-400 bg-indigo-500/20 shadow-lg'
                      : isCurrent
                      ? 'bg-white/10 ring-1.5 ring-indigo-500/70 shadow-md'
                      : 'hover:bg-white/5'
                  }`}
                >
                  <div
                    onClick={() => {
                      if (!isSidebarScrollMovedRef.current) {
                        onSelectStackSibling(sibling);
                      }
                    }}
                    className={`relative w-full aspect-[3/4] rounded-lg overflow-hidden bg-black/60 border cursor-pointer shadow transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] ${
                      isCurrent
                        ? 'border-indigo-400 ring-2 ring-indigo-500 shadow-indigo-500/30 scale-[1.02]'
                        : 'border-border-default hover:border-text-muted'
                    }`}
                    title={`#${sIdx + 1} ${sibling.filename}${isCover ? t('lightbox.stackItemCoverSuffix') : ''}`}
                  >
                    <img
                      src={thumb}
                      alt=""
                      className="w-full h-full object-cover pointer-events-none select-none"
                      loading="lazy"
                    />

                    <div className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-sm text-[10px] font-mono tabular-nums-ui font-bold text-white border border-white/10 shadow">
                      {sIdx + 1}
                    </div>

                    {isCover && (
                      <div
                        className="absolute top-1 right-1 p-1 rounded-full bg-amber-500 text-amber-950 shadow-md"
                        title={t('lightbox.coverImageTitle')}
                      >
                        <Crown className="w-2.5 h-2.5 fill-amber-950" />
                      </div>
                    )}

                    <div className="absolute bottom-1 right-1 p-0.5 rounded bg-black/60 text-white/70 opacity-0 group-hover:opacity-100 transition-opacity">
                      <GripVertical className="w-3 h-3 cursor-grab" />
                    </div>
                  </div>

                  <div className="w-full mt-1.5 flex items-center justify-between px-0.5">
                    <div className="flex items-center rounded-lg bg-black/70 border border-white/20 backdrop-blur-md overflow-hidden shadow">
                      <button
                        type="button"
                        disabled={sIdx === 0}
                        aria-label={t('lightbox.moveOneUpTitle')}
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveStackItem(sibling.id, 'up', stackSidebarScrollRef.current);
                        }}
                        className={`w-7 h-7 sm:w-8 sm:h-7 flex items-center justify-center transition-colors active:scale-95 border-r border-white/15 ${
                          sIdx === 0
                            ? 'opacity-20 cursor-not-allowed text-text-muted'
                            : 'text-text-primary hover:text-white hover:bg-white/20 active:bg-indigo-600 cursor-pointer'
                        }`}
                        title={t('lightbox.moveOneUpTitle')}
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={sIdx === stackSiblings.length - 1}
                        aria-label={t('lightbox.moveOneDownTitle')}
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveStackItem(sibling.id, 'down', stackSidebarScrollRef.current);
                        }}
                        className={`w-7 h-7 sm:w-8 sm:h-7 flex items-center justify-center transition-colors active:scale-95 ${
                          sIdx === stackSiblings.length - 1
                            ? 'opacity-20 cursor-not-allowed text-text-muted'
                            : 'text-text-primary hover:text-white hover:bg-white/20 active:bg-indigo-600 cursor-pointer'
                        }`}
                        title={t('lightbox.moveOneDownTitle')}
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      {!isCover ? (
                        <button
                          type="button"
                          aria-label={t('lightbox.setCoverTitle')}
                          onClick={(e) => {
                            e.stopPropagation();
                            void onSetCoverInLightbox(sibling.id);
                          }}
                          className="w-7 h-7 flex items-center justify-center rounded-lg bg-black/70 hover:bg-amber-500/25 text-text-muted hover:text-amber-400 border border-white/20 hover:border-amber-400/40 shadow cursor-pointer transition-colors active:scale-95"
                          title={t('lightbox.setCoverTitle')}
                        >
                          <Crown className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <div className="w-7 h-7 flex items-center justify-center">
                          <Crown className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                        </div>
                      )}

                      <button
                        type="button"
                        aria-label={t('lightbox.removeItemFromStackTitle')}
                        onClick={(e) => {
                          e.stopPropagation();
                          void onRemoveFromStackInLightbox(sibling.id);
                        }}
                        className="w-7 h-7 flex items-center justify-center rounded-lg bg-black/70 hover:bg-rose-500/30 text-text-muted hover:text-rose-300 border border-white/20 hover:border-rose-400/40 shadow cursor-pointer transition-colors active:scale-95"
                        title={t('lightbox.removeItemFromStackTitle')}
                      >
                        <Unlink className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {stackSiblings.length > 1 && !isStackSidebarOpen && (
          <button
            type="button"
            aria-expanded={false}
            aria-label={t('lightbox.openStackSidebarTitle')}
            onClick={() => onSetIsStackSidebarOpen(true)}
            className="absolute left-2 top-3 z-30 p-2 rounded-xl bg-black/75 hover:bg-black/90 backdrop-blur-md text-white border border-white/20 shadow-xl transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer active:scale-95 flex items-center gap-1.5 text-xs font-semibold tabular-nums-ui"
            title={t('lightbox.openStackSidebarTitle')}
          >
            <PanelLeft className="w-4 h-4 text-indigo-400" />
            <span className="hidden sm:inline">{t('lightbox.listLabel', { count: stackSiblings.length })}</span>
          </button>
        )}
      </>
    );
  }
);
