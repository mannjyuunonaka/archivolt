/// <reference types="vite/client" />
import '../polyfills.ts';
import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  BookOpen,
  ScrollText,
  Trash2,
  Save,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  GripVertical,
  PanelLeft,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import type { MediaFileItem } from '../types.ts';
import { useI18n } from '../i18n/index.ts';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfSavedPayload {
  id: number;
  page_count: number;
  file_size: number;
  file_hash: string;
  width: number;
  height: number;
  aspect_ratio: number;
  thumb_version: number;
  timestamp: number;
}

export interface PdfLightboxStageProps {
  file: MediaFileItem;
  isSidebarOpen: boolean;
  onOpenSidebar: () => void;
  onActivePageChange?: (currentPage: number, totalPages: number) => void;
  onPdfSaved?: (payload: PdfSavedPayload) => void;
  onShowToast?: (message: string) => void;
  defaultViewMode?: 'scroll' | 'single';
  swipeSensitivity?: 'sensitive' | 'normal' | 'firm';
}

interface PdfThumbCanvasProps {
  pdfDoc: PDFDocumentProxy;
  origPageNum: number;
}

const PdfThumbCanvas: React.FC<PdfThumbCanvasProps> = React.memo(({ pdfDoc, origPageNum }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setIsVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '250px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    if (!isVisible) return;
    let cancelled = false;
    let renderTask: RenderTask | null = null;

    const renderThumb = async () => {
      try {
        const page = await pdfDoc.getPage(origPageNum);
        if (cancelled) return;
        const baseVp = page.getViewport({ scale: 1 });
        const scale = Math.min(0.6, Math.max(0.15, 160 / Math.max(1, baseVp.width)));
        const vp = page.getViewport({ scale });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        canvas.width = Math.max(1, Math.ceil(vp.width));
        canvas.height = Math.max(1, Math.ceil(vp.height));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        renderTask = page.render({
          canvasContext: ctx,
          canvas,
          viewport: vp,
        });
        await renderTask.promise;
      } catch {
        // ignore cancelled render
      }
    };

    void renderThumb();
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {}
    };
  }, [isVisible, pdfDoc, origPageNum]);

  return (
    <div
      ref={hostRef}
      className="w-full aspect-[3/4] bg-bg-surface rounded-md overflow-hidden flex items-center justify-center"
    >
      <canvas ref={canvasRef} className="max-w-full max-h-full object-contain block" />
    </div>
  );
});

interface PdfMainPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  origPageNum: number;
  slotIndex: number;
  shouldRender: boolean;
  zoomScale: number;
  containerWidth: number;
  isHiddenNeighbor?: boolean;
  onRegisterRef: (slotIndex: number, el: HTMLDivElement | null) => void;
}

const PdfMainPageCanvas: React.FC<PdfMainPageCanvasProps> = React.memo(({
  pdfDoc,
  origPageNum,
  slotIndex,
  shouldRender,
  zoomScale,
  containerWidth,
  isHiddenNeighbor = false,
  onRegisterRef,
}) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pageRatio, setPageRatio] = useState<number>(0.707);

  useEffect(() => {
    onRegisterRef(slotIndex, wrapperRef.current);
    return () => onRegisterRef(slotIndex, null);
  }, [slotIndex, onRegisterRef]);

  useEffect(() => {
    let cancelled = false;
    let renderTask: RenderTask | null = null;

    if (!shouldRender) {
      const c = canvasRef.current;
      if (c) {
        c.width = 0;
        c.height = 0;
      }
      return;
    }

    const renderPage = async () => {
      try {
        const page = await pdfDoc.getPage(origPageNum);
        if (cancelled) return;
        const baseVp = page.getViewport({ scale: 1 });
        if (baseVp.height > 0) {
          setPageRatio(baseVp.width / baseVp.height);
        }

        const targetCssWidth = Math.max(260, Math.min(1100, containerWidth - 40)) * zoomScale;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const renderScale = (targetCssWidth * dpr) / Math.max(1, baseVp.width);
        const vp = page.getViewport({ scale: renderScale });

        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        const targetW = Math.max(1, Math.ceil(vp.width));
        const targetH = Math.max(1, Math.ceil(vp.height));

        // ダブルバッファリング: オフスクリーンへ描画してから転送することでズーム/ページ切替時の白フラッシュを防止
        const offscreen = document.createElement('canvas');
        offscreen.width = targetW;
        offscreen.height = targetH;
        const offCtx = offscreen.getContext('2d');
        if (!offCtx) return;
        offCtx.fillStyle = '#ffffff';
        offCtx.fillRect(0, 0, targetW, targetH);

        renderTask = page.render({
          canvasContext: offCtx,
          canvas: offscreen,
          viewport: vp,
        });
        await renderTask.promise;
        if (cancelled) return;

        if (canvas.width !== targetW) canvas.width = targetW;
        if (canvas.height !== targetH) canvas.height = targetH;
        canvas.style.width = `${Math.round(vp.width / dpr)}px`;
        canvas.style.height = `${Math.round(vp.height / dpr)}px`;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(offscreen, 0, 0);
        }
      } catch {
        // ignore cancelled render
      }
    };

    void renderPage();
    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {}
    };
  }, [pdfDoc, origPageNum, shouldRender, zoomScale, containerWidth]);

  const approxWidth = Math.max(260, Math.min(1100, containerWidth - 40)) * zoomScale;
  const approxHeight = Math.round(approxWidth / Math.max(0.2, pageRatio));

  return (
    <div
      ref={wrapperRef}
      data-pdf-slot={slotIndex}
      className="relative flex flex-col items-center justify-center shrink-0 mx-auto"
      style={{
        minHeight: shouldRender ? undefined : `${approxHeight}px`,
        minWidth: `${Math.round(approxWidth)}px`,
        ...(isHiddenNeighbor
          ? { position: 'absolute', opacity: 0, pointerEvents: 'none', zIndex: -1 }
          : undefined),
      }}
    >
      <div className="relative rounded-md overflow-hidden shadow-2xl border border-white/10 bg-white">
        <canvas ref={canvasRef} className="block" />
        <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/65 text-white/90 text-[10px] font-mono tabular-nums-ui pointer-events-none">
          P.{slotIndex + 1}
        </div>
      </div>
    </div>
  );
});

export const PdfLightboxStage: React.FC<PdfLightboxStageProps> = ({
  file,
  isSidebarOpen,
  onOpenSidebar,
  onActivePageChange,
  onPdfSaved,
  onShowToast,
  defaultViewMode = 'scroll',
  swipeSensitivity = 'normal',
}) => {
  const { t } = useI18n();
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [totalOrigPages, setTotalOrigPages] = useState<number>(0);
  const [pageOrder, setPageOrder] = useState<number[]>([]);
  const [activeSlotIndex, setActiveSlotIndex] = useState<number>(0);
  const [viewMode, setViewMode] = useState<'scroll' | 'single'>(defaultViewMode);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [zoomScale, setZoomScale] = useState<number>(1.0);
  const [containerWidth, setContainerWidth] = useState<number>(800);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const mainScrollRef = useRef<HTMLDivElement>(null);
  const pinchStageRef = useRef<HTMLDivElement>(null);
  const singleTrackRef = useRef<HTMLDivElement>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const zoomScaleRef = useRef<number>(zoomScale);
  zoomScaleRef.current = zoomScale;

  useEffect(() => {
    setViewMode(defaultViewMode);
  }, [defaultViewMode, file.id]);

  const registerPageRef = useCallback((slotIndex: number, el: HTMLDivElement | null) => {
    if (el) {
      pageElementsRef.current.set(slotIndex, el);
    } else {
      pageElementsRef.current.delete(slotIndex);
    }
  }, []);

  // Measure center viewport width
  useEffect(() => {
    const el = mainScrollRef.current;
    if (!el) return;
    const updateWidth = () => setContainerWidth(el.clientWidth || 800);
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Load PDF document via HTTP Range stream
  useEffect(() => {
    let cancelled = false;
    let activeDoc: PDFDocumentProxy | null = null;
    setIsLoading(true);
    setLoadError(false);
    setPdfDoc(null);
    setActiveSlotIndex(0);

    const url = `/stream/${file.id}?v=${file.thumb_version || 0}&rn=${reloadNonce}`;
    const loadingTask = pdfjsLib.getDocument({
      url,
      rangeChunkSize: 65536,
      disableAutoFetch: true,
      disableStream: false,
    });

    loadingTask.promise
      .then((doc) => {
        if (cancelled) {
          void loadingTask.destroy();
          return;
        }
        activeDoc = doc;
        setPdfDoc(doc);
        setTotalOrigPages(doc.numPages);
        setPageOrder(Array.from({ length: doc.numPages }, (_, i) => i + 1));
        setIsLoading(false);
        onActivePageChange?.(1, doc.numPages);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('[PDF Viewer] Failed to load PDF:', err);
        setLoadError(true);
        setIsLoading(false);
      });

    return () => {
      cancelled = true;
      void activeDoc?.cleanup?.();
      try {
        void loadingTask.destroy();
      } catch {}
    };
  }, [file.id, file.thumb_version, reloadNonce]);

  // Track currently visible page during vertical scroll
  useEffect(() => {
    const root = mainScrollRef.current;
    if (!root || pageOrder.length === 0 || viewMode !== 'scroll') return;

    const obs = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const idxAttr = entry.target.getAttribute('data-pdf-slot');
          if (idxAttr == null) continue;
          const idx = Number(idxAttr);
          if (entry.intersectionRatio > bestRatio) {
            bestRatio = entry.intersectionRatio;
            bestIdx = idx;
          }
        }
        if (bestIdx >= 0) {
          setActiveSlotIndex(bestIdx);
          onActivePageChange?.(bestIdx + 1, pageOrder.length);
        }
      },
      { root, threshold: [0.15, 0.4, 0.7] }
    );

    pageElementsRef.current.forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [pageOrder, pdfDoc, onActivePageChange, viewMode]);

  const scrollToSlot = useCallback(
    (slotIndex: number) => {
      if (pageOrder.length === 0) return;
      const clamped = Math.max(0, Math.min(pageOrder.length - 1, slotIndex));
      setActiveSlotIndex(clamped);
      onActivePageChange?.(clamped + 1, pageOrder.length);
      if (viewMode === 'scroll') {
        const el = pageElementsRef.current.get(clamped);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      } else if (mainScrollRef.current) {
        mainScrollRef.current.scrollTop = 0;
      }
    },
    [pageOrder.length, onActivePageChange, viewMode]
  );

  // 60fps 2本指ピンチズーム & 単ページモード時の横スワイプページ送り
  useEffect(() => {
    const el = mainScrollRef.current;
    if (!el) return;

    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    let pendingLiveZoom = zoomScaleRef.current;
    let isPinching = false;
    let pinchRafId = 0;

    let swipeStartX = 0;
    let swipeStartY = 0;
    let isTrackingSwipe = false;
    let isHorizontalSwipe = false;
    let currentSwipeDx = 0;
    let swipeRafId = 0;

    const swipeThreshold =
      swipeSensitivity === 'sensitive' ? 32 : swipeSensitivity === 'firm' ? 88 : 56;

    const getTouchDistance = (t1: Touch, t2: Touch) =>
      Math.hypot(t1.clientX - t2.clientX, t1.clientY - t2.clientY);

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        isPinching = true;
        isTrackingSwipe = false;
        isHorizontalSwipe = false;
        if (singleTrackRef.current) {
          singleTrackRef.current.style.transform = '';
          singleTrackRef.current.style.transition = '';
        }
        pinchStartDist = Math.max(1, getTouchDistance(e.touches[0], e.touches[1]));
        pinchStartZoom = zoomScaleRef.current;
        pendingLiveZoom = zoomScaleRef.current;
        return;
      }

      if (e.touches.length === 1 && viewMode === 'single' && zoomScaleRef.current <= 1.05) {
        swipeStartX = e.touches[0].clientX;
        swipeStartY = e.touches[0].clientY;
        isTrackingSwipe = true;
        isHorizontalSwipe = false;
        currentSwipeDx = 0;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (isPinching && e.touches.length === 2) {
        e.preventDefault();
        const dist = getTouchDistance(e.touches[0], e.touches[1]);
        const nextLive = Math.max(0.6, Math.min(2.5, pinchStartZoom * (dist / pinchStartDist)));
        pendingLiveZoom = nextLive;
        const relScale = nextLive / Math.max(0.1, zoomScaleRef.current);

        if (pinchRafId) cancelAnimationFrame(pinchRafId);
        pinchRafId = requestAnimationFrame(() => {
          if (pinchStageRef.current) {
            pinchStageRef.current.style.transition = 'none';
            pinchStageRef.current.style.transform = `scale(${relScale})`;
          }
        });
        return;
      }

      if (isTrackingSwipe && e.touches.length === 1 && viewMode === 'single') {
        const dx = e.touches[0].clientX - swipeStartX;
        const dy = e.touches[0].clientY - swipeStartY;
        if (!isHorizontalSwipe) {
          if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
          if (Math.abs(dx) > Math.abs(dy) * 1.15) {
            isHorizontalSwipe = true;
          } else {
            isTrackingSwipe = false;
            return;
          }
        }
        e.preventDefault();
        currentSwipeDx = dx;
        if (swipeRafId) cancelAnimationFrame(swipeRafId);
        swipeRafId = requestAnimationFrame(() => {
          if (singleTrackRef.current) {
            singleTrackRef.current.style.transition = 'none';
            singleTrackRef.current.style.transform = `translate3d(${dx}px, 0, 0)`;
          }
        });
      }
    };

    const finishTouches = () => {
      if (isPinching) {
        isPinching = false;
        if (pinchRafId) {
          cancelAnimationFrame(pinchRafId);
          pinchRafId = 0;
        }
        if (pinchStageRef.current) {
          pinchStageRef.current.style.transition = '';
          pinchStageRef.current.style.transform = '';
        }
        setZoomScale(Number(pendingLiveZoom.toFixed(2)));
      }

      if (isTrackingSwipe) {
        isTrackingSwipe = false;
        if (swipeRafId) {
          cancelAnimationFrame(swipeRafId);
          swipeRafId = 0;
        }
        const track = singleTrackRef.current;
        if (track) {
          track.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
          track.style.transform = 'translate3d(0, 0, 0)';
        }
        if (isHorizontalSwipe) {
          if (currentSwipeDx <= -swipeThreshold && activeSlotIndex < pageOrder.length - 1) {
            scrollToSlot(activeSlotIndex + 1);
          } else if (currentSwipeDx >= swipeThreshold && activeSlotIndex > 0) {
            scrollToSlot(activeSlotIndex - 1);
          }
        }
        isHorizontalSwipe = false;
        currentSwipeDx = 0;
      }
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', finishTouches, { passive: true });
    el.addEventListener('touchcancel', finishTouches, { passive: true });

    return () => {
      if (pinchRafId) cancelAnimationFrame(pinchRafId);
      if (swipeRafId) cancelAnimationFrame(swipeRafId);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', finishTouches);
      el.removeEventListener('touchcancel', finishTouches);
    };
  }, [viewMode, swipeSensitivity, activeSlotIndex, pageOrder.length, scrollToSlot]);

  // PDF ページ送りキーボードショートカット（単ページ時は ArrowLeft/ArrowRight/Space を優先処理）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (pageOrder.length === 0) return;

      if (e.key === 'PageDown') {
        e.preventDefault();
        e.stopImmediatePropagation();
        scrollToSlot(activeSlotIndex + 1);
      } else if (e.key === 'PageUp') {
        e.preventDefault();
        e.stopImmediatePropagation();
        scrollToSlot(activeSlotIndex - 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        e.stopImmediatePropagation();
        scrollToSlot(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        e.stopImmediatePropagation();
        scrollToSlot(pageOrder.length - 1);
      } else if (viewMode === 'single') {
        if (e.key === 'ArrowRight' || e.key === ' ') {
          e.preventDefault();
          e.stopImmediatePropagation();
          scrollToSlot(activeSlotIndex + 1);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopImmediatePropagation();
          scrollToSlot(activeSlotIndex - 1);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [viewMode, activeSlotIndex, pageOrder.length, scrollToSlot]);

  const hasChanges =
    totalOrigPages > 0 &&
    (pageOrder.length !== totalOrigPages ||
      pageOrder.some((origPage, idx) => origPage !== idx + 1));

  const handleMovePage = (index: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= pageOrder.length) return;
    setPageOrder((prev) => {
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(targetIdx, 0, moved);
      return next;
    });
    setActiveSlotIndex(targetIdx);
  };

  const handleDropPage = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) return;
    setPageOrder((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
    setActiveSlotIndex(toIndex);
  };

  const handleDeletePage = (index: number) => {
    if (pageOrder.length <= 1) {
      onShowToast?.(t('pdf.cannotDeleteLastPage'));
      return;
    }
    setPageOrder((prev) => prev.filter((_, idx) => idx !== index));
    setActiveSlotIndex((prev) => Math.max(0, Math.min(prev, pageOrder.length - 2)));
  };

  const handleResetChanges = () => {
    if (totalOrigPages <= 0) return;
    setPageOrder(Array.from({ length: totalOrigPages }, (_, i) => i + 1));
    setActiveSlotIndex(0);
  };

  const handleSaveChanges = async () => {
    if (!hasChanges || isSaving) return;
    setIsSaving(true);
    try {
      const res = await fetch(`/api/media/${file.id}/pdf-pages`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pageOrder }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || t('pdf.saveFailed'));
      }
      onPdfSaved?.(data as PdfSavedPayload);
      onShowToast?.(t('pdf.saved', { count: data.page_count }));
      setReloadNonce((n) => n + 1);
    } catch (err) {
      onShowToast?.(`❌ ${err instanceof Error ? err.message : t('pdf.saveFailed')}`);
    } finally {
      setIsSaving(false);
    }
  };

  const stopProp = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  return (
    <div
      className="flex-1 w-full h-full min-h-0 flex overflow-hidden relative bg-bg-canvas"
      onTouchStart={stopProp}
      onTouchMove={stopProp}
      onTouchEnd={stopProp}
      onWheel={stopProp}
    >
      {/* iPad PDF風 左ページサムネイルサイドバー（並び替え＆削除対応） */}
      <div
        data-stack-sidebar="true"
        className={`h-full flex flex-col bg-bg-canvas/95 backdrop-blur-md border-r border-white/10 z-30 shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] duration-300 ease-out select-none ${
          isSidebarOpen
            ? 'w-32 sm:w-36 md:w-44 opacity-100 translate-x-0'
            : 'w-0 overflow-hidden border-r-0 opacity-0 -translate-x-full pointer-events-none'
        }`}
      >
        <div className="p-2.5 border-b border-white/10 shrink-0 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-text-secondary tracking-wide tabular-nums-ui">
              {t('pdf.sidebarTitle', { count: pageOrder.length })}
            </span>
            {hasChanges && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold">
                {t('pdf.unsaved')}
              </span>
            )}
          </div>

          {hasChanges && (
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => void handleSaveChanges()}
                className="w-full py-1.5 px-2 rounded-lg bg-accent-solid hover:bg-accent-solid-hover text-white text-[11px] font-bold flex items-center justify-center gap-1 shadow transition-colors disabled:opacity-50 cursor-pointer"
              >
                {isSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>{isSaving ? t('lightbox.saving') : t('pdf.saveChanges')}</span>
              </button>
              <button
                type="button"
                disabled={isSaving}
                onClick={handleResetChanges}
                className="w-full py-1 px-2 rounded-lg bg-bg-raised hover:bg-bg-raised-hover text-text-secondary text-[10px] font-semibold flex items-center justify-center gap-1 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{t('pdf.revert')}</span>
              </button>
            </div>
          )}
        </div>

        <div className="stack-sidebar-scroll flex-1 overflow-y-auto overscroll-y-contain p-2 space-y-2.5">
          {pdfDoc &&
            pageOrder.map((origPageNum, idx) => {
              const isActive = idx === activeSlotIndex;
              const isDragTarget = dragOverIndex === idx && dragIndex !== idx;
              return (
                <div
                  key={`${origPageNum}-${idx}`}
                  draggable
                  onDragStart={() => setDragIndex(idx)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverIndex !== idx) setDragOverIndex(idx);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragIndex !== null) handleDropPage(dragIndex, idx);
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onClick={() => scrollToSlot(idx)}
                  className={`group relative rounded-xl p-1.5 border transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                    isActive
                      ? 'border-indigo-400 bg-indigo-950/35 ring-2 ring-indigo-500/80'
                      : isDragTarget
                      ? 'border-blue-400 bg-blue-950/30'
                      : 'border-white/10 bg-bg-surface/70 hover:border-white/30'
                  }`}
                >
                  <PdfThumbCanvas pdfDoc={pdfDoc} origPageNum={origPageNum} />

                  <div className="mt-1 flex items-center justify-between px-0.5 text-[10px] font-mono tabular-nums-ui">
                    <span className={isActive ? 'text-indigo-300 font-bold' : 'text-text-muted'}>
                      #{idx + 1}
                      {origPageNum !== idx + 1 ? t('pdf.originalPage', { orig: origPageNum }) : ''}
                    </span>
                    <GripVertical className="w-3 h-3 text-text-muted/60 group-hover:text-text-muted" />
                  </div>

                  {/* 並べ替え・削除コントロール */}
                  <div
                    className="mt-1 flex items-center justify-between gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        disabled={idx === 0}
                        aria-label={t('pdf.movePageUp')}
                        onClick={() => handleMovePage(idx, 'up')}
                        className="p-1 rounded bg-bg-raised hover:bg-indigo-600 text-text-secondary hover:text-white disabled:opacity-25 disabled:pointer-events-none cursor-pointer"
                        title={t('pdf.movePageUp')}
                      >
                        <ChevronUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === pageOrder.length - 1}
                        aria-label={t('pdf.movePageDown')}
                        onClick={() => handleMovePage(idx, 'down')}
                        className="p-1 rounded bg-bg-raised hover:bg-indigo-600 text-text-secondary hover:text-white disabled:opacity-25 disabled:pointer-events-none cursor-pointer"
                        title={t('pdf.movePageDown')}
                      >
                        <ChevronDown className="w-3 h-3" />
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={pageOrder.length <= 1}
                      aria-label={t('pdf.deletePage')}
                      onClick={() => handleDeletePage(idx)}
                      className="p-1 rounded bg-rose-500/15 hover:bg-rose-600 text-rose-300 hover:text-white disabled:opacity-25 disabled:pointer-events-none cursor-pointer"
                      title={t('pdf.deletePage')}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
        </div>
      </div>

      {/* サイドバー折りたたみ時の再展開ボタン */}
      {!isSidebarOpen && (
        <button
          type="button"
          aria-expanded={false}
          aria-label={t('pdf.openPagesSidebar')}
          onClick={onOpenSidebar}
          className="absolute left-2 top-3 z-30 p-2 rounded-xl bg-black/75 hover:bg-black/90 backdrop-blur-md text-white border border-white/20 shadow-xl transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer active:scale-95 flex items-center gap-1.5 text-xs font-semibold tabular-nums-ui"
          title={t('pdf.openPagesSidebar')}
        >
          <PanelLeft className="w-4 h-4 text-indigo-400" />
          <span className="hidden sm:inline">{t('lightbox.pagesLabel', { count: pageOrder.length })}</span>
        </button>
      )}

      {/* 中央 PDF ビューポート（連続縦スクロール ＆ 単ページ切替 + 60fps ピンチズーム） */}
      <div
        ref={mainScrollRef}
        className="flex-1 w-full h-full overflow-y-auto overscroll-y-contain overflow-x-auto px-3 sm:px-6 py-4 pb-20 lg:pb-8 flex flex-col gap-4 select-none"
        style={{
          touchAction: viewMode === 'single' && zoomScale <= 1.05 ? 'pan-y pinch-zoom' : 'pan-x pan-y pinch-zoom',
        }}
      >
        {isLoading && (
          <div className="m-auto flex flex-col items-center gap-2 text-text-muted text-xs">
            <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
            <span>{t('pdf.loading')}</span>
          </div>
        )}

        {loadError && !isLoading && (
          <div className="m-auto flex flex-col items-center gap-2 text-rose-400 text-xs">
            <AlertCircle className="w-7 h-7" />
            <span>{t('pdf.loadFailed')}</span>
          </div>
        )}

        {pdfDoc && !isLoading && (
          <div
            ref={pinchStageRef}
            className={
              viewMode === 'single'
                ? 'w-full min-h-full flex items-center justify-center relative will-change-transform'
                : 'flex flex-col gap-4 items-center will-change-transform'
            }
            style={{ transformOrigin: viewMode === 'single' ? 'center center' : 'center top' }}
          >
            {viewMode === 'single' ? (
              <div
                ref={singleTrackRef}
                className="w-full flex items-center justify-center relative will-change-transform"
              >
                {pageOrder.map((origPageNum, idx) => {
                  const shouldRender = Math.abs(idx - activeSlotIndex) <= 2;
                  if (!shouldRender) return null;
                  return (
                    <PdfMainPageCanvas
                      key={`${origPageNum}-${idx}`}
                      pdfDoc={pdfDoc}
                      origPageNum={origPageNum}
                      slotIndex={idx}
                      shouldRender={true}
                      zoomScale={zoomScale}
                      containerWidth={containerWidth}
                      isHiddenNeighbor={idx !== activeSlotIndex}
                      onRegisterRef={registerPageRef}
                    />
                  );
                })}
              </div>
            ) : (
              pageOrder.map((origPageNum, idx) => (
                <PdfMainPageCanvas
                  key={`${origPageNum}-${idx}`}
                  pdfDoc={pdfDoc}
                  origPageNum={origPageNum}
                  slotIndex={idx}
                  shouldRender={Math.abs(idx - activeSlotIndex) <= 2}
                  zoomScale={zoomScale}
                  containerWidth={containerWidth}
                  onRegisterRef={registerPageRef}
                />
              ))
            )}
          </div>
        )}
      </div>

      {/* 表示モード・ページ送り・ズーム操作フロートピル（左下） */}
      <div className="absolute left-3 bottom-16 lg:bottom-4 pb-safe z-20 flex items-center gap-1 px-2 py-1 rounded-full bg-black/75 backdrop-blur-md border border-white/15 text-text-primary text-xs shadow-xl">
        <button
          type="button"
          aria-pressed={viewMode === 'single'}
          aria-label={viewMode === 'scroll' ? t('pdf.switchToSingle') : t('pdf.switchToScroll')}
          onClick={() => setViewMode((m) => (m === 'scroll' ? 'single' : 'scroll'))}
          className="flex items-center gap-1 px-2 py-1 rounded-full hover:bg-white/15 text-[11px] font-semibold cursor-pointer"
          title={viewMode === 'scroll' ? t('pdf.switchToSingle') : t('pdf.switchToScroll')}
        >
          {viewMode === 'scroll' ? (
            <>
              <ScrollText className="w-3.5 h-3.5 text-indigo-400" />
              <span className="hidden sm:inline">{t('pdf.modeScroll')}</span>
            </>
          ) : (
            <>
              <BookOpen className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden sm:inline">{t('pdf.modeSingle')}</span>
            </>
          )}
        </button>

        <div className="w-px h-3.5 bg-white/15 mx-0.5" />

        <button
          type="button"
          aria-label={t('pdf.prevPageTitle')}
          onClick={() => scrollToSlot(activeSlotIndex - 1)}
          disabled={activeSlotIndex <= 0}
          className="p-1 rounded-full hover:bg-white/15 disabled:opacity-30 cursor-pointer disabled:cursor-default"
          title={t('pdf.prevPageTitle')}
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
        <span className="px-1 font-mono text-[11px] text-text-secondary tabular-nums-ui">
          {pageOrder.length > 0 ? activeSlotIndex + 1 : 0}/{pageOrder.length}
        </span>
        <button
          type="button"
          aria-label={t('pdf.nextPageTitle')}
          onClick={() => scrollToSlot(activeSlotIndex + 1)}
          disabled={activeSlotIndex >= pageOrder.length - 1}
          className="p-1 rounded-full hover:bg-white/15 disabled:opacity-30 cursor-pointer disabled:cursor-default"
          title={t('pdf.nextPageTitle')}
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>

        <div className="w-px h-3.5 bg-white/15 mx-0.5" />

        <button
          type="button"
          aria-label={t('pdf.zoomOutTitle')}
          onClick={() => setZoomScale((s) => Math.max(0.6, Number((s - 0.2).toFixed(2))))}
          className="p-1 rounded-full hover:bg-white/15 cursor-pointer"
          title={t('pdf.zoomOutTitle')}
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          aria-label={t('pdf.resetZoomTitle')}
          onClick={() => setZoomScale(1.0)}
          className="px-1.5 font-mono tabular-nums-ui text-[11px] hover:text-white cursor-pointer"
          title={t('pdf.resetZoomTitle')}
        >
          {Math.round(zoomScale * 100)}%
        </button>
        <button
          type="button"
          aria-label={t('pdf.zoomInTitle')}
          onClick={() => setZoomScale((s) => Math.min(2.5, Number((s + 0.2).toFixed(2))))}
          className="p-1 rounded-full hover:bg-white/15 cursor-pointer"
          title={t('pdf.zoomInTitle')}
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
