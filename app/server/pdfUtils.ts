import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

sharp.cache(false);

export interface PdfRenderResult {
  width: number;
  height: number;
  pageCount: number;
}

/**
 * PDFの1ページ目を @napi-rs/canvas でレンダリングし、SSD側へ WebP サムネイル・プレビューを生成する
 */
export async function renderPdfFirstPageThumbnail(
  pdfPath: string,
  thumbPath: string,
  previewPath: string
): Promise<PdfRenderResult> {
  const buf = await fs.promises.readFile(pdfPath);
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buf),
    verbosity: 0,
    useSystemFonts: true,
  });

  const pdfDoc = await loadingTask.promise;
  try {
    const pageCount = pdfDoc.numPages;
    const page = await pdfDoc.getPage(1);
    const baseVp = page.getViewport({ scale: 1 });
    const maxDim = Math.max(1, Math.max(baseVp.width, baseVp.height));
    const renderScale = Math.min(2.5, Math.max(0.5, 1080 / maxDim));
    const vp = page.getViewport({ scale: renderScale });

    const canvasWidth = Math.max(1, Math.ceil(vp.width));
    const canvasHeight = Math.max(1, Math.ceil(vp.height));
    const canvas = createCanvas(canvasWidth, canvasHeight);
    const ctx = canvas.getContext('2d');

    // 白背景で塗りつぶし（透過PDFの黒抜け防止）
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    await page.render({
      canvasContext: ctx as unknown as CanvasRenderingContext2D,
      canvas: canvas as unknown as HTMLCanvasElement,
      viewport: vp,
    }).promise;

    const pngBuf = canvas.toBuffer('image/png');

    await fs.promises.mkdir(path.dirname(thumbPath), { recursive: true });
    await fs.promises.mkdir(path.dirname(previewPath), { recursive: true });

    const thumbBuf = await sharp(pngBuf)
      .resize({ width: 360, height: 360, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer();
    await fs.promises.writeFile(thumbPath, thumbBuf);

    const previewBuf = await sharp(pngBuf)
      .resize({ width: 960, height: 960, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    await fs.promises.writeFile(previewPath, previewBuf);

    return {
      width: Math.max(1, Math.round(baseVp.width)),
      height: Math.max(1, Math.round(baseVp.height)),
      pageCount,
    };
  } finally {
    await loadingTask.destroy();
  }
}
