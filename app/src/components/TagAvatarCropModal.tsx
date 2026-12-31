import React, { useState, useRef, useEffect, useCallback } from 'react';
import { X, Check, ZoomIn, ZoomOut, Move, Loader2, Sparkles, Palette } from 'lucide-react';
import { TagItem, getClientErrorMessage } from '../types';
import { TagColorPicker } from './TagColorPicker';
import { useI18n } from '../i18n/index.ts';

interface TagAvatarCropModalProps {
  isOpen: boolean;
  onClose: () => void;
  tag: TagItem;
  imageUrl: string;
  fileId?: number;
  onSuccess: (updatedTag: TagItem) => void;
}

interface CropBox {
  x: number; // percentage (0 - 100) or pixel in displayed image
  y: number;
  size: number; // square width & height
}

export const TagAvatarCropModal: React.FC<TagAvatarCropModalProps> = ({
  isOpen,
  onClose,
  tag,
  imageUrl,
  fileId,
  onSuccess,
}) => {
  const { t } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  const [imageLoaded, setImageLoaded] = useState(false);
  const [displaySize, setDisplaySize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const [crop, setCrop] = useState<CropBox>({ x: 0, y: 0, size: 100 });
  const [currentColor, setCurrentColor] = useState(tag.color || '#3b82f6');
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (tag.color) {
      setCurrentColor(tag.color);
    }
  }, [tag.id, tag.color]);

  // Dragging state
  const dragModeRef = useRef<'none' | 'move' | 'nw' | 'ne' | 'se' | 'sw'>('none');
  const dragStartRef = useRef<{ mouseX: number; mouseY: number; startCrop: CropBox }>({
    mouseX: 0,
    mouseY: 0,
    startCrop: { x: 0, y: 0, size: 100 },
  });

  // Calculate initial crop box when image loads
  const handleImageLoad = () => {
    if (!imageRef.current) return;
    const { offsetWidth, offsetHeight } = imageRef.current;
    setDisplaySize({ width: offsetWidth, height: offsetHeight });

    // Initial square: min dimension * 0.7 centered
    const initialSize = Math.min(offsetWidth, offsetHeight) * 0.7;
    const initialX = (offsetWidth - initialSize) / 2;
    const initialY = (offsetHeight - initialSize) / 2;

    setCrop({
      x: Math.max(0, initialX),
      y: Math.max(0, initialY),
      size: Math.max(20, initialSize),
    });
    setImageLoaded(true);
  };

  // Re-calculate display size on window resize
  useEffect(() => {
    if (!isOpen) {
      setImageLoaded(false);
      return;
    }

    const updateSize = () => {
      if (imageRef.current) {
        const { offsetWidth, offsetHeight } = imageRef.current;
        if (offsetWidth > 0 && offsetHeight > 0) {
          setDisplaySize({ width: offsetWidth, height: offsetHeight });
        }
      }
    };

    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, [isOpen]);

  // Update real-time circular preview canvas
  const updatePreview = useCallback(() => {
    if (!imageRef.current || !previewCanvasRef.current || !imageLoaded) return;
    const img = imageRef.current;
    const canvas = previewCanvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scaleX = img.naturalWidth / displaySize.width;
    const scaleY = img.naturalHeight / displaySize.height;

    const sx = Math.max(0, crop.x * scaleX);
    const sy = Math.max(0, crop.y * scaleY);
    const sSize = Math.min(
      crop.size * scaleX,
      img.naturalWidth - sx,
      (crop.size * scaleY) * (img.naturalWidth / img.naturalHeight)
    );

    canvas.width = 128;
    canvas.height = 128;

    ctx.clearRect(0, 0, 128, 128);
    // Draw circular clip
    ctx.save();
    ctx.beginPath();
    ctx.arc(64, 64, 64, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();

    ctx.drawImage(img, sx, sy, crop.size * scaleX, crop.size * scaleY, 0, 0, 128, 128);
    ctx.restore();
  }, [crop, displaySize, imageLoaded]);

  useEffect(() => {
    updatePreview();
  }, [updatePreview]);

  // Mouse / Touch Drag handlers
  const handleMouseDown = (e: React.MouseEvent, mode: 'move' | 'nw' | 'ne' | 'se' | 'sw') => {
    e.preventDefault();
    e.stopPropagation();
    dragModeRef.current = mode;
    dragStartRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      startCrop: { ...crop },
    };
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      const mode = dragModeRef.current;
      if (mode === 'none' || !displaySize.width || !displaySize.height) return;

      const dx = e.clientX - dragStartRef.current.mouseX;
      const dy = e.clientY - dragStartRef.current.mouseY;
      const start = dragStartRef.current.startCrop;
      const maxW = displaySize.width;
      const maxH = displaySize.height;

      if (mode === 'move') {
        let newX = start.x + dx;
        let newY = start.y + dy;

        newX = Math.max(0, Math.min(newX, maxW - start.size));
        newY = Math.max(0, Math.min(newY, maxH - start.size));

        setCrop((prev) => ({ ...prev, x: newX, y: newY }));
      } else {
        // Resizing with 1:1 aspect ratio
        let delta = 0;
        if (mode === 'se') delta = Math.max(dx, dy);
        else if (mode === 'sw') delta = Math.max(-dx, dy);
        else if (mode === 'ne') delta = Math.max(dx, -dy);
        else if (mode === 'nw') delta = Math.max(-dx, -dy);

        let newSize = Math.max(30, start.size + delta);
        newSize = Math.min(newSize, maxW - (mode.includes('w') ? 0 : start.x), maxH - (mode.includes('n') ? 0 : start.y));

        let newX = start.x;
        let newY = start.y;

        if (mode === 'nw') {
          newX = start.x + (start.size - newSize);
          newY = start.y + (start.size - newSize);
        } else if (mode === 'ne') {
          newY = start.y + (start.size - newSize);
        } else if (mode === 'sw') {
          newX = start.x + (start.size - newSize);
        }

        // Clamp
        if (newX < 0) {
          newSize += newX;
          newX = 0;
        }
        if (newY < 0) {
          newSize += newY;
          newY = 0;
        }
        if (newX + newSize > maxW) newSize = maxW - newX;
        if (newY + newSize > maxH) newSize = maxH - newY;

        setCrop({ x: Math.max(0, newX), y: Math.max(0, newY), size: Math.max(30, newSize) });
      }
    };

    const handleMouseUp = () => {
      dragModeRef.current = 'none';
    };

    if (isOpen) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isOpen, displaySize]);

  // Zoom buttons / Wheel control
  const handleZoom = (direction: 'in' | 'out') => {
    const factor = direction === 'in' ? -15 : 15;
    const maxW = displaySize.width;
    const maxH = displaySize.height;
    const newSize = Math.max(30, Math.min(crop.size + factor, maxW, maxH));
    const delta = newSize - crop.size;
    const newX = Math.max(0, Math.min(crop.x - delta / 2, maxW - newSize));
    const newY = Math.max(0, Math.min(crop.y - delta / 2, maxH - newSize));
    setCrop({ x: newX, y: newY, size: newSize });
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  const handleSave = async () => {
    if (!imageRef.current || isSaving) return;
    setIsSaving(true);
    setErrorMessage(null);

    try {
      const img = imageRef.current;
      const scaleX = img.naturalWidth / displaySize.width;
      const scaleY = img.naturalHeight / displaySize.height;

      const sx = Math.max(0, crop.x * scaleX);
      const sy = Math.max(0, crop.y * scaleY);
      const sSizeX = crop.size * scaleX;
      const sSizeY = crop.size * scaleY;

      // Render high-quality 256x256 square
      const offscreen = document.createElement('canvas');
      offscreen.width = 256;
      offscreen.height = 256;
      const ctx = offscreen.getContext('2d');
      if (!ctx) throw new Error(t('cropModal.canvasError'));

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, sx, sy, sSizeX, sSizeY, 0, 0, 256, 256);

      // Convert to webp/jpeg base64
      let dataUrl = offscreen.toDataURL('image/webp', 0.92);
      if (!dataUrl.startsWith('data:image/webp')) {
        dataUrl = offscreen.toDataURL('image/jpeg', 0.92);
      }

      const res = await fetch(`/api/tags/${tag.id}/avatar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image_base64: dataUrl,
          thumbnail_file_id: fileId || tag.thumbnail_file_id,
          color: currentColor,
        }),
      });

      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.error || t('cropModal.serverError', { status: res.status }));
      }

      const data = await res.json();
      if (data.tag) {
        onSuccess(data.tag);
      }
      onClose();
    } catch (err: unknown) {
      console.error('[TagAvatarCropModal] save error:', err);
      setErrorMessage(getClientErrorMessage(err, t('cropModal.saveError')));
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fade-in"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="tag-avatar-crop-title"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-4xl max-h-[92vh] flex flex-col bg-bg-surface border border-border-default rounded-2xl shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-border-subtle bg-bg-sunken">
          <div className="flex items-center gap-3">
            <div
              className="w-4 h-4 rounded-full ring-2 ring-white/10 transition-colors"
              style={{ backgroundColor: currentColor }}
            />
            <div>
              <h3 id="tag-avatar-crop-title" className="text-base font-semibold text-text-primary flex items-center gap-2">
                <span>{t('cropModal.title')}</span>
                <span
                  className="text-xs px-2 py-0.5 rounded-full font-mono transition-colors border"
                  style={{
                    backgroundColor: `${currentColor}25`,
                    color: currentColor,
                    borderColor: `${currentColor}40`,
                  }}
                >
                  #{tag.name}
                </span>
              </h3>
              <p className="text-xs text-text-muted mt-0.5">
                {t('cropModal.subtitle')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-2 text-text-muted hover:text-text-primary rounded-lg hover:bg-bg-raised transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Main Body */}
        <div className="flex-1 overflow-hidden flex flex-col md:flex-row items-center gap-6 p-6">
          {/* Crop Area */}
          <div
            ref={containerRef}
            className="relative flex-1 w-full h-[360px] md:h-[480px] bg-black/50 rounded-xl overflow-hidden flex items-center justify-center border border-border-subtle select-none"
          >
            <img
              ref={imageRef}
              src={imageUrl}
              alt={t('cropModal.cropTargetAlt')}
              crossOrigin="anonymous"
              onLoad={handleImageLoad}
              className="max-w-full max-h-full object-contain pointer-events-none select-none"
            />

            {imageLoaded && displaySize.width > 0 && (
              <div
                className="absolute inset-0 pointer-events-none"
                style={{
                  width: displaySize.width,
                  height: displaySize.height,
                  left: '50%',
                  top: '50%',
                  transform: 'translate(-50%, -50%)',
                }}
              >
                {/* Crop Box */}
                <div
                  className="absolute pointer-events-auto cursor-move border-2 rounded-lg group transition-colors duration-150"
                  style={{
                    left: `${crop.x}px`,
                    top: `${crop.y}px`,
                    width: `${crop.size}px`,
                    height: `${crop.size}px`,
                    borderColor: currentColor,
                    boxShadow: `0 0 10px ${currentColor}60, 0 0 0 9999px rgba(0,0,0,0.68)`,
                  }}
                  onMouseDown={(e) => handleMouseDown(e, 'move')}
                >
                  {/* Grid Lines (Rule of Thirds) */}
                  <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none opacity-40">
                    <div className="border-r border-b" style={{ borderColor: `${currentColor}60` }}></div>
                    <div className="border-r border-b" style={{ borderColor: `${currentColor}60` }}></div>
                    <div className="border-b" style={{ borderColor: `${currentColor}60` }}></div>
                    <div className="border-r border-b" style={{ borderColor: `${currentColor}60` }}></div>
                    <div className="border-r border-b" style={{ borderColor: `${currentColor}60` }}></div>
                    <div className="border-b" style={{ borderColor: `${currentColor}60` }}></div>
                    <div className="border-r" style={{ borderColor: `${currentColor}60` }}></div>
                    <div className="border-r" style={{ borderColor: `${currentColor}60` }}></div>
                    <div></div>
                  </div>

                  {/* Circular preview guide */}
                  <div className="absolute inset-0 border border-white/40 rounded-full pointer-events-none" />

                  {/* Corner Resize Handles */}
                  <div
                    className="absolute -top-1.5 -left-1.5 w-4 h-4 border border-white rounded-full cursor-nwse-resize shadow-md transition-colors"
                    style={{ backgroundColor: currentColor }}
                    onMouseDown={(e) => handleMouseDown(e, 'nw')}
                  />
                  <div
                    className="absolute -top-1.5 -right-1.5 w-4 h-4 border border-white rounded-full cursor-nesw-resize shadow-md transition-colors"
                    style={{ backgroundColor: currentColor }}
                    onMouseDown={(e) => handleMouseDown(e, 'ne')}
                  />
                  <div
                    className="absolute -bottom-1.5 -right-1.5 w-4 h-4 border border-white rounded-full cursor-nwse-resize shadow-md transition-colors"
                    style={{ backgroundColor: currentColor }}
                    onMouseDown={(e) => handleMouseDown(e, 'se')}
                  />
                  <div
                    className="absolute -bottom-1.5 -left-1.5 w-4 h-4 border border-white rounded-full cursor-nesw-resize shadow-md transition-colors"
                    style={{ backgroundColor: currentColor }}
                    onMouseDown={(e) => handleMouseDown(e, 'sw')}
                  />

                  {/* Center hint pill */}
                  <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 px-2 py-0.5 rounded-full bg-black/60 backdrop-blur-xs text-[10px] text-white/80 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap flex items-center gap-1">
                    <Move className="w-2.5 h-2.5" /> {t('cropModal.dragHint')}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Preview & Control Panel */}
          <div className="w-full md:w-72 max-h-[480px] overflow-y-auto overscroll-y-contain scrollbar-thin flex flex-col gap-4 p-4 bg-bg-sunken border border-border-subtle rounded-xl">
            {/* Preview Section */}
            <div>
              <div className="text-xs font-semibold text-text-secondary mb-1.5 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5" style={{ color: currentColor }} />
                <span>{t('cropModal.previewTitle')}</span>
              </div>
              <p className="text-[11px] text-text-muted mb-2.5">
                {t('cropModal.previewDesc')}
              </p>

              {/* Preview Cards */}
              <div className="flex flex-col items-center justify-center p-3 bg-bg-canvas/70 border border-border-subtle rounded-xl space-y-3">
                {/* Large Preview */}
                <div className="flex flex-col items-center gap-1.5">
                  <div
                    className="relative w-16 h-16 rounded-full shadow-lg bg-bg-surface flex items-center justify-center p-0.5 transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow]"
                    style={{ backgroundColor: currentColor }}
                  >
                    <canvas ref={previewCanvasRef} className="w-full h-full rounded-full object-cover" />
                  </div>
                  <span className="text-[10px] text-text-muted">{t('cropModal.managerDisplay')}</span>
                </div>

                {/* Sidebar Mock Preview */}
                <div className="w-full pt-2 border-t border-border-subtle flex items-center gap-2 px-2 py-1.5 rounded-lg bg-bg-surface">
                  <div
                    className="relative w-5 h-5 rounded-full shrink-0 flex items-center justify-center p-[1.5px] transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow]"
                    style={{ backgroundColor: currentColor }}
                  >
                    <canvas
                      ref={(c) => {
                        if (c && previewCanvasRef.current) {
                          const ctx = c.getContext('2d');
                          if (ctx) {
                            c.width = 32;
                            c.height = 32;
                            ctx.drawImage(previewCanvasRef.current, 0, 0, 32, 32);
                          }
                        }
                      }}
                      className="w-full h-full rounded-full object-cover"
                    />
                  </div>
                  <span className="text-xs text-text-primary truncate font-medium flex-1">
                    {tag.name}
                  </span>
                  <span className="text-[10px] text-text-muted font-mono tabular-nums-ui">128</span>
                </div>
              </div>
            </div>

            {/* Tag Color & Border Color Palette */}
            <div>
              <div className="text-xs font-semibold text-text-secondary mb-1.5 flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5" style={{ color: currentColor }} />
                <span>{t('cropModal.colorTitle')}</span>
              </div>
              <p className="text-[11px] text-text-muted mb-2">
                {t('cropModal.colorDesc')}
              </p>
              <div className="flex justify-center">
                <TagColorPicker
                  value={currentColor}
                  onChange={(col) => setCurrentColor(col)}
                  className="w-full !p-2 !bg-bg-canvas/70 !border-border-subtle"
                  hideFooter
                />
              </div>
            </div>

            {/* Zoom Controls */}
            <div>
              <div className="text-xs font-medium text-text-muted mb-1.5">{t('cropModal.sizeTitle')}</div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleZoom('in')}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 bg-bg-raised hover:bg-bg-raised-hover text-text-primary text-xs font-medium rounded-lg transition-colors border border-border-default cursor-pointer"
                  title={t('cropModal.zoomInTitle')}
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                  <span>{t('cropModal.zoomIn')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleZoom('out')}
                  className="flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 bg-bg-raised hover:bg-bg-raised-hover text-text-primary text-xs font-medium rounded-lg transition-colors border border-border-default cursor-pointer"
                  title={t('cropModal.zoomOutTitle')}
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                  <span>{t('cropModal.zoomOut')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-t border-border-subtle bg-bg-sunken">
          <div className="text-xs text-rose-400 truncate flex-1 mr-2">
            {errorMessage && (
              <span className="flex items-center gap-1.5 bg-rose-500/10 border border-rose-500/20 px-2.5 py-1 rounded-md">
                ⚠️ {errorMessage}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 text-xs font-medium text-text-muted hover:text-text-primary hover:bg-bg-raised rounded-lg transition-colors cursor-pointer"
            >
              {t('tagMgr.cancel')}
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving || !imageLoaded}
              style={{ backgroundColor: currentColor }}
              className="px-5 py-2 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg shadow-md transition-[color,background-color,border-color,outline-color,opacity,transform,box-shadow] flex items-center gap-2 cursor-pointer filter drop-shadow-sm"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{t('cropModal.saving')}</span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>{t('cropModal.confirm')}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
