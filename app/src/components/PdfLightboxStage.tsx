/// <reference types="vite/client" />
import '../polyfills.ts';
import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  ZoomIn,
  ZoomOut,
  PanelLeft,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import type { MediaFileItem } from '../types.ts';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfLightboxStageProps {
  file: MediaFileItem;
  isSidebarOpen: boolean;
  onOpenSidebar: () => void;
  onActivePageChange?: (currentPage: number, totalPages: number) => void;
}

interface PdfThumbCanvasProps {
  pdfDoc: PDFDocumentProxy;
  origPageNum: number;
}

const PdfThumbCanvas: React.FC<PdfThumbCanvasProps> = ({ pdfDoc, origPageNum }) => {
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
      className="w-full aspect-[3/4] bg-zinc-900 rounded-md overflow-hidden flex items-center justify-center"
    >
      <canvas ref={canvasRef} className="max-w-full max-h-full object-contain block" />
    </div>
  );
};

interface PdfMainPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  origPageNum: number;
  slotIndex: number;
  shouldRender: boolean;
  zoomScale: number;
  containerWidth: number;
  onRegisterRef: (slotIndex: number, el: HTMLDivElement | null) => void;
}

const PdfMainPageCanvas: React.FC<PdfMainPageCanvasProps> = ({
  pdfDoc,
  origPageNum,
  slotIndex,
  shouldRender,
  zoomScale,
  containerWidth,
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
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.max(1, Math.ceil(vp.width));
        canvas.height = Math.max(1, Math.ceil(vp.height));
        canvas.style.width = `${Math.round(vp.width / dpr)}px`;
        canvas.style.height = `${Math.round(vp.height / dpr)}px`;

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
      style={{ minHeight: shouldRender ? undefined : `${approxHeight}px`, minWidth: `${Math.round(approxWidth)}px` }}
    >
      <div className="relative rounded-md overflow-hidden shadow-2xl border border-white/10 bg-white">
        <canvas ref={canvasRef} className="block" />
        <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/65 text-white/90 text-[10px] font-mono pointer-events-none">
          P.{slotIndex + 1}
        </div>
      </div>
    </div>
  );
};

export const PdfLightboxStage: React.FC<PdfLightboxStageProps> = ({
  file,
  isSidebarOpen,
  onOpenSidebar,
  onActivePageChange,
}) => {
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageNumbers, setPageNumbers] = useState<number[]>([]);
  const [activeSlotIndex, setActiveSlotIndex] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [zoomScale, setZoomScale] = useState<number>(1.0);
  const [containerWidth, setContainerWidth] = useState<number>(800);

  const mainScrollRef = useRef<HTMLDivElement>(null);
  const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());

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
    setLoadError(null);
    setPdfDoc(null);
    setActiveSlotIndex(0);

    const url = `/stream/${file.id}?v=${file.thumb_version || 0}`;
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
        setPageNumbers(Array.from({ length: doc.numPages }, (_, i) => i + 1));
        setIsLoading(false);
        onActivePageChange?.(1, doc.numPages);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('[PDF Viewer] Failed to load PDF:', err);
        setLoadError('PDFの読み込みに失敗しました');
        setIsLoading(false);
      });

    return () => {
      cancelled = true;
      void activeDoc?.cleanup?.();
      try {
        void loadingTask.destroy();
      } catch {}
    };
  }, [file.id, file.thumb_version]);

  // Track currently visible page during vertical scroll
  useEffect(() => {
    const root = mainScrollRef.current;
    if (!root || pageNumbers.length === 0) return;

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
          onActivePageChange?.(bestIdx + 1, pageNumbers.length);
        }
      },
      { root, threshold: [0.15, 0.4, 0.7] }
    );

    pageElementsRef.current.forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, [pageNumbers, pdfDoc, onActivePageChange]);

  const scrollToSlot = (slotIndex: number) => {
    setActiveSlotIndex(slotIndex);
    onActivePageChange?.(slotIndex + 1, pageNumbers.length);
    const el = pageElementsRef.current.get(slotIndex);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const stopProp = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  return (
    <div
      className="flex-1 w-full h-full min-h-0 flex overflow-hidden relative bg-zinc-950"
      onTouchStart={stopProp}
      onTouchMove={stopProp}
      onTouchEnd={stopProp}
      onWheel={stopProp}
    >
      {/* Left Page Thumbnail Sidebar */}
      <div
        data-stack-sidebar="true"
        className={`h-full flex flex-col bg-zinc-950/95 backdrop-blur-md border-r border-white/10 z-30 shrink-0 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] duration-300 ease-out select-none ${
          isSidebarOpen
            ? 'w-32 sm:w-36 md:w-44 opacity-100 translate-x-0'
            : 'w-0 overflow-hidden border-r-0 opacity-0 -translate-x-full pointer-events-none'
        }`}
      >
        <div className="p-2.5 border-b border-white/10 shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold text-zinc-300 tracking-wide">
              PDF ページ ({pageNumbers.length})
            </span>
          </div>
        </div>

        <div className="stack-sidebar-scroll flex-1 overflow-y-auto overscroll-y-contain p-2 space-y-2.5">
          {pdfDoc &&
            pageNumbers.map((origPageNum, idx) => {
              const isActive = idx === activeSlotIndex;
              return (
                <div
                  key={origPageNum}
                  onClick={() => scrollToSlot(idx)}
                  className={`group relative rounded-xl p-1.5 border transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer ${
                    isActive
                      ? 'border-indigo-400 bg-indigo-950/35 ring-2 ring-indigo-500/80'
                      : 'border-white/10 bg-zinc-900/70 hover:border-white/30'
                  }`}
                >
                  <PdfThumbCanvas pdfDoc={pdfDoc} origPageNum={origPageNum} />

                  <div className="mt-1 flex items-center justify-between px-0.5 text-[10px] font-mono">
                    <span className={isActive ? 'text-indigo-300 font-bold' : 'text-zinc-400'}>
                      #{idx + 1}
                    </span>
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
          onClick={onOpenSidebar}
          className="absolute left-2 top-3 z-30 p-2 rounded-xl bg-black/75 hover:bg-black/90 backdrop-blur-md text-white border border-white/20 shadow-xl transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] cursor-pointer active:scale-95 flex items-center gap-1.5 text-xs font-semibold"
          title="ページ一覧サイドバーを開く"
        >
          <PanelLeft className="w-4 h-4 text-indigo-400" />
          <span className="hidden sm:inline">ページ ({pageNumbers.length})</span>
        </button>
      )}

      {/* 中央縦スクロール PDF ビューポート（連続スクロール） */}
      <div
        ref={mainScrollRef}
        className="flex-1 w-full h-full overflow-y-auto overscroll-y-contain overflow-x-auto px-3 sm:px-6 py-4 pb-20 lg:pb-8 flex flex-col gap-4 select-none"
        style={{ touchAction: 'pan-y pinch-zoom' }}
      >
        {isLoading && (
          <div className="m-auto flex flex-col items-center gap-2 text-zinc-400 text-xs">
            <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
            <span>PDF を読み込み中…</span>
          </div>
        )}

        {loadError && !isLoading && (
          <div className="m-auto flex flex-col items-center gap-2 text-rose-400 text-xs">
            <AlertCircle className="w-7 h-7" />
            <span>{loadError}</span>
          </div>
        )}

        {pdfDoc &&
          !isLoading &&
          pageNumbers.map((origPageNum, idx) => (
            <PdfMainPageCanvas
              key={origPageNum}
              pdfDoc={pdfDoc}
              origPageNum={origPageNum}
              slotIndex={idx}
              shouldRender={Math.abs(idx - activeSlotIndex) <= 2}
              zoomScale={zoomScale}
              containerWidth={containerWidth}
              onRegisterRef={registerPageRef}
            />
          ))}
      </div>

      {/* ズーム操作フロートピル（左下） */}
      <div className="absolute left-3 bottom-16 lg:bottom-4 z-20 flex items-center gap-1 px-2 py-1 rounded-full bg-black/70 backdrop-blur-md border border-white/15 text-zinc-200 text-xs shadow-xl">
        <button
          type="button"
          onClick={() => setZoomScale((s) => Math.max(0.6, Number((s - 0.2).toFixed(2))))}
          className="p-1 rounded-full hover:bg-white/15 cursor-pointer"
          title="縮小"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setZoomScale(1.0)}
          className="px-1.5 font-mono text-[11px] hover:text-white cursor-pointer"
          title="100% にリセット"
        >
          {Math.round(zoomScale * 100)}%
        </button>
        <button
          type="button"
          onClick={() => setZoomScale((s) => Math.min(2.5, Number((s + 0.2).toFixed(2))))}
          className="p-1 rounded-full hover:bg-white/15 cursor-pointer"
          title="拡大"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
