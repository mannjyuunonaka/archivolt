import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import sharp from 'sharp';
import { createCanvas } from '@napi-rs/canvas';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument } from 'pdf-lib';
import { pickLocale, type ServerLocale } from './i18n.ts';

sharp.cache(false);

export interface PdfRenderResult {
  width: number;
  height: number;
  pageCount: number;
}

export interface PdfEditResult {
  pageCount: number;
  fileSize: number;
  fileHash: string;
  backupPath: string;
}

async function safeUnlinkTmp(filePath: string): Promise<void> {
  for (let i = 0; i < 3; i++) {
    try {
      await fs.promises.unlink(filePath);
      return;
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'ENOENT') return;
      if ((code === 'EBUSY' || code === 'EPERM') && i < 2) {
        await new Promise((r) => setTimeout(r, 120 * (i + 1)));
        continue;
      }
      return;
    }
  }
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

/**
 * PDFのページ順変更・削除を実行する（編集前バックアップ作成＋原子的リネーム）
 * @param pageOrderOneBased 残すページの1始まり番号配列（例: [2, 1, 4]）
 */
export async function editPdfPages(
  pdfPath: string,
  pageOrderOneBased: number[],
  backupDir: string,
  fileId: number,
  locale: ServerLocale = 'en'
): Promise<PdfEditResult> {
  if (!Array.isArray(pageOrderOneBased) || pageOrderOneBased.length === 0) {
    throw new Error(
      pickLocale(locale, '少なくとも1ページ以上残す必要があります', 'At least 1 page must remain')
    );
  }

  const originalBuf = await fs.promises.readFile(pdfPath);
  const srcDoc = await PDFDocument.load(originalBuf);
  const totalPages = srcDoc.getPageCount();

  const zeroBasedIndices = pageOrderOneBased.map((p) => {
    if (!Number.isInteger(p) || p < 1 || p > totalPages) {
      throw new Error(
        pickLocale(
          locale,
          `無効なページ番号です: ${p} (全 ${totalPages} ページ)`,
          `Invalid page number: ${p} (total ${totalPages} pages)`
        )
      );
    }
    return p - 1;
  });

  // 安全のため、変更前の原本を SSD バックアップディレクトリへ退避コピー
  await fs.promises.mkdir(backupDir, { recursive: true });
  const backupPath = path.join(backupDir, `pdf_${fileId}_${Date.now()}.pdf`);
  await fs.promises.writeFile(backupPath, originalBuf);

  const newDoc = await PDFDocument.create();
  const copiedPages = await newDoc.copyPages(srcDoc, zeroBasedIndices);
  for (const page of copiedPages) {
    newDoc.addPage(page);
  }

  const outBytes = await newDoc.save();
  if (!outBytes || outBytes.length === 0) {
    throw new Error(
      pickLocale(locale, '生成されたPDFデータが空です', 'Generated PDF output is empty')
    );
  }

  // 出力結果が破損していないか再読込で検証
  const verifiedDoc = await PDFDocument.load(outBytes);
  const finalPageCount = verifiedDoc.getPageCount();
  if (finalPageCount !== zeroBasedIndices.length) {
    throw new Error(
      pickLocale(locale, '生成後のページ数検証に失敗しました', 'Generated PDF page count verification failed')
    );
  }

  const dir = path.dirname(pdfPath);
  const tmpPath = path.join(dir, `.tmp_pdf_${process.pid}_${Date.now()}.pdf`);
  try {
    await fs.promises.writeFile(tmpPath, outBytes);
    await fs.promises.rename(tmpPath, pdfPath);
  } finally {
    await safeUnlinkTmp(tmpPath);
  }

  const fileHash = crypto.createHash('sha256').update(outBytes).digest('hex');

  return {
    pageCount: finalPageCount,
    fileSize: outBytes.length,
    fileHash,
    backupPath,
  };
}
