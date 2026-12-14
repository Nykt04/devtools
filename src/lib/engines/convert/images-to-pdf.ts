import { zipSync } from 'fflate';
import { PDFDocument, type PDFImage } from 'pdf-lib';
import { dedupeName, replaceExt } from '@/lib/file-utils';
import { throwIfAborted, type EngineResult, type ProgressCallback } from '../types';
import { detectFormat } from './formats';
import {
  DEFAULT_IMAGE_TO_PDF_OPTIONS,
  MARGIN_PT,
  resolvePageDimensionsPt,
  type ImageToPdfOptions,
  type ScanFilterMode,
} from './options';

const CORRUPT_IMAGE_ERROR = 'This image file appears corrupted or cannot be decoded.';
const EMPTY_FILE_ERROR = 'This file is empty (0 bytes) and has no content to convert.';
const MAX_PDF_DIM_PT = 14400;

function isPngBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

function isJpegBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function computeOtsuThreshold(rgba: Uint8ClampedArray): number {
  const hist = new Int32Array(256);
  const pixelCount = Math.floor(rgba.length / 4);
  if (pixelCount === 0) return 128;

  let sum = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3];
    const lum =
      a < 16
        ? 255
        : Math.round((0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) * (a / 255) + 255 * (1 - a / 255));
    const idx = Math.max(0, Math.min(255, lum));
    hist[idx] += 1;
    sum += idx;
  }

  let sumB = 0;
  let wB = 0;
  let maxVar = 0;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = pixelCount - wB;
    if (wF === 0) break;

    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const betweenVar = wB * wF * (mB - mF) * (mB - mF);
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      threshold = t;
    }
  }

  return threshold;
}

function applyScanFilterToRgba(rgba: Uint8ClampedArray, mode: ScanFilterMode): void {
  if (mode === 'none') return;

  if (mode === 'bw') {
    const threshold = computeOtsuThreshold(rgba);
    for (let i = 0; i < rgba.length; i += 4) {
      const a = rgba[i + 3];
      const lum =
        a < 16
          ? 255
          : 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      const val = lum < threshold ? 0 : 255;
      rgba[i] = val;
      rgba[i + 1] = val;
      rgba[i + 2] = val;
      rgba[i + 3] = 255;
    }
    return;
  }

  // 'document': whiten paper background and boost ink contrast while preserving color cues
  const hist = new Int32Array(256);
  const pixelCount = Math.floor(rgba.length / 4);
  for (let i = 0; i < rgba.length; i += 4) {
    const lum = Math.max(
      0,
      Math.min(255, Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2])),
    );
    hist[lum] += 1;
  }

  let acc = 0;
  let blackPt = 20;
  let whitePt = 235;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= pixelCount * 0.03) {
      blackPt = Math.min(90, i);
      break;
    }
  }
  acc = 0;
  for (let i = 255; i >= 0; i--) {
    acc += hist[i];
    if (acc >= pixelCount * 0.12) {
      whitePt = Math.max(165, i);
      break;
    }
  }
  const span = Math.max(32, whitePt - blackPt);

  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3] / 255;
    const r = rgba[i] * a + 255 * (1 - a);
    const g = rgba[i + 1] * a + 255 * (1 - a);
    const b = rgba[i + 2] * a + 255 * (1 - a);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    if (lum >= whitePt) {
      rgba[i] = 255;
      rgba[i + 1] = 255;
      rgba[i + 2] = 255;
    } else {
      const stretch = (c: number) => {
        const norm = Math.max(0, Math.min(1, (c - blackPt) / span));
        return Math.round(Math.pow(norm, 1.18) * 255);
      };
      rgba[i] = stretch(r);
      rgba[i + 1] = stretch(g);
      rgba[i + 2] = stretch(b);
    }
    rgba[i + 3] = 255;
  }
}

async function decodeAndFilterInBrowser(
  file: File,
  scanFilter: ScanFilterMode,
  signal?: AbortSignal,
): Promise<{ pngBytes: Uint8Array }> {
  throwIfAborted(signal);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error(CORRUPT_IMAGE_ERROR);
  }

  try {
    throwIfAborted(signal);
    const width = bitmap.width;
    const height = bitmap.height;
    if (width <= 0 || height <= 0) {
      throw new Error(CORRUPT_IMAGE_ERROR);
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);

    if (scanFilter !== 'none') {
      const imgData = ctx.getImageData(0, 0, width, height);
      applyScanFilterToRgba(imgData.data, scanFilter);
      ctx.putImageData(imgData, 0, 0);
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error(CORRUPT_IMAGE_ERROR))),
        'image/png',
      );
    });
    return { pngBytes: new Uint8Array(await blob.arrayBuffer()) };
  } finally {
    bitmap.close();
  }
}

async function applyScanFilterToPngInNode(
  bytes: Uint8Array,
  scanFilter: ScanFilterMode,
): Promise<Uint8Array> {
  const upngMod = await import('upng-js');
  const UPNG = upngMod.default ?? upngMod;
  const decoded = UPNG.decode(bytes);
  const rgbaFrames = UPNG.toRGBA8(decoded);
  if (!rgbaFrames || rgbaFrames.length === 0) {
    throw new Error(CORRUPT_IMAGE_ERROR);
  }
  const rgba = new Uint8ClampedArray(rgbaFrames[0]);
  applyScanFilterToRgba(rgba, scanFilter);
  const copyBuf = rgba.buffer.slice(rgba.byteOffset, rgba.byteOffset + rgba.byteLength);
  const encoded = UPNG.encode([copyBuf], decoded.width, decoded.height, 0);
  return new Uint8Array(encoded);
}

async function embedImageFile(
  pdfDoc: PDFDocument,
  file: File,
  scanFilter: ScanFilterMode,
  signal?: AbortSignal,
): Promise<PDFImage> {
  throwIfAborted(signal);
  const detected = detectFormat(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  throwIfAborted(signal);

  const canDirectEmbed =
    scanFilter === 'none' &&
    (detected === 'png' || detected === 'jpg' || isPngBytes(bytes) || isJpegBytes(bytes));

  if (canDirectEmbed) {
    try {
      if (isPngBytes(bytes) || (detected === 'png' && !isJpegBytes(bytes))) {
        return await pdfDoc.embedPng(bytes);
      }
      if (isJpegBytes(bytes) || detected === 'jpg') {
        return await pdfDoc.embedJpg(bytes);
      }
    } catch {
      if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
        throw new Error(CORRUPT_IMAGE_ERROR);
      }
    }
  }

  if (typeof document !== 'undefined' && typeof createImageBitmap !== 'undefined') {
    const { pngBytes } = await decodeAndFilterInBrowser(file, scanFilter, signal);
    try {
      return await pdfDoc.embedPng(pngBytes);
    } catch {
      throw new Error(CORRUPT_IMAGE_ERROR);
    }
  }

  if (scanFilter !== 'none' && isPngBytes(bytes)) {
    try {
      const filtered = await applyScanFilterToPngInNode(bytes, scanFilter);
      return await pdfDoc.embedPng(filtered);
    } catch {
      throw new Error(CORRUPT_IMAGE_ERROR);
    }
  }

  throw new Error(CORRUPT_IMAGE_ERROR);
}

function appendImagePage(
  pdfDoc: PDFDocument,
  embedded: PDFImage,
  opts: Required<ImageToPdfOptions>,
): void {
  const imgW = Math.max(1, embedded.width);
  const imgH = Math.max(1, embedded.height);
  const marginPt = MARGIN_PT[opts.margin];

  if (opts.pageSize === 'fit') {
    let baseW = imgW;
    let baseH = imgH;

    if (opts.pageOrientation === 'portrait' && baseW >= baseH) {
      baseH = Math.max(baseH, baseW * (841.89 / 595.28));
    } else if (opts.pageOrientation === 'landscape' && baseH >= baseW) {
      baseW = Math.max(baseW, baseH * (841.89 / 595.28));
    }

    let pageW = baseW + marginPt * 2;
    let pageH = baseH + marginPt * 2;
    let fitScale = 1;
    if (pageW > MAX_PDF_DIM_PT || pageH > MAX_PDF_DIM_PT) {
      fitScale = MAX_PDF_DIM_PT / Math.max(pageW, pageH);
      pageW *= fitScale;
      pageH *= fitScale;
    }

    const scaledMargin = marginPt * fitScale;
    const availW = Math.max(1, pageW - scaledMargin * 2);
    const availH = Math.max(1, pageH - scaledMargin * 2);
    const drawScale = Math.min(availW / imgW, availH / imgH);
    const drawW = imgW * drawScale;
    const drawH = imgH * drawScale;

    const page = pdfDoc.addPage([Math.max(1, pageW), Math.max(1, pageH)]);
    page.drawImage(embedded, {
      x: scaledMargin + (availW - drawW) / 2,
      y: scaledMargin + (availH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
    return;
  }

  const orientation: 'portrait' | 'landscape' =
    opts.pageOrientation === 'auto'
      ? imgW > imgH
        ? 'landscape'
        : 'portrait'
      : opts.pageOrientation;

  const { width: pageW, height: pageH } = resolvePageDimensionsPt(opts.pageSize, orientation);
  const clampedMargin = Math.min(marginPt, Math.max(0, Math.min(pageW, pageH) / 2 - 4));
  const availW = Math.max(1, pageW - clampedMargin * 2);
  const availH = Math.max(1, pageH - clampedMargin * 2);
  const scale = Math.min(availW / imgW, availH / imgH);
  const drawW = imgW * scale;
  const drawH = imgH * scale;

  const page = pdfDoc.addPage([pageW, pageH]);
  page.drawImage(embedded, {
    x: clampedMargin + (availW - drawW) / 2,
    y: clampedMargin + (availH - drawH) / 2,
    width: drawW,
    height: drawH,
  });
}

function fileStem(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name || 'images';
}

export async function imagesToPdf(
  files: File[],
  options: {
    imageToPdf?: ImageToPdfOptions;
    signal?: AbortSignal;
    onProgress?: ProgressCallback;
  } = {},
): Promise<EngineResult> {
  const { imageToPdf, signal, onProgress } = options;
  throwIfAborted(signal);

  if (files.length === 0) {
    throw new Error('Select at least one image to convert.');
  }
  for (const file of files) {
    if (file.size === 0) {
      throw new Error(EMPTY_FILE_ERROR);
    }
  }

  const resolvedOpts: Required<ImageToPdfOptions> = {
    pageSize: imageToPdf?.pageSize ?? DEFAULT_IMAGE_TO_PDF_OPTIONS.pageSize,
    pageOrientation: imageToPdf?.pageOrientation ?? DEFAULT_IMAGE_TO_PDF_OPTIONS.pageOrientation,
    margin: imageToPdf?.margin ?? DEFAULT_IMAGE_TO_PDF_OPTIONS.margin,
    mergeIntoSinglePdf:
      imageToPdf?.mergeIntoSinglePdf ?? DEFAULT_IMAGE_TO_PDF_OPTIONS.mergeIntoSinglePdf,
    scanFilter: imageToPdf?.scanFilter ?? DEFAULT_IMAGE_TO_PDF_OPTIONS.scanFilter,
  };

  const totalOriginalBytes = files.reduce((sum, f) => sum + f.size, 0);
  onProgress?.(0.05, 'process');

  if (resolvedOpts.mergeIntoSinglePdf || files.length === 1) {
    const pdfDoc = await PDFDocument.create();
    for (let i = 0; i < files.length; i++) {
      throwIfAborted(signal);
      const embedded = await embedImageFile(pdfDoc, files[i], resolvedOpts.scanFilter, signal);
      appendImagePage(pdfDoc, embedded, resolvedOpts);
      onProgress?.(0.05 + ((i + 1) / files.length) * 0.85, 'process');
    }

    throwIfAborted(signal);
    const outBytes = await pdfDoc.save();
    onProgress?.(1, 'process');

    const copy = new Uint8Array(outBytes.byteLength);
    copy.set(outBytes);
    const blob = new Blob([copy.buffer], { type: 'application/pdf' });

    const filename =
      files.length === 1 ? replaceExt(files[0].name, '.pdf') : 'images.pdf';
    const firstFmt = detectFormat(files[0])?.toUpperCase() ?? 'IMAGE';
    const engineLabel =
      files.length === 1
        ? `${firstFmt} → PDF`
        : `Images → PDF (${files.length})`;

    return {
      blob,
      filename,
      originalBytes: totalOriginalBytes,
      outputBytes: blob.size,
      engineLabel,
    };
  }

  // Separate PDFs bundled into a ZIP archive
  const usedNames = new Set<string>();
  const zipEntries: Record<string, Uint8Array> = {};

  for (let i = 0; i < files.length; i++) {
    throwIfAborted(signal);
    const file = files[i];
    const singleDoc = await PDFDocument.create();
    const embedded = await embedImageFile(singleDoc, file, resolvedOpts.scanFilter, signal);
    appendImagePage(singleDoc, embedded, resolvedOpts);
    const pdfBytes = await singleDoc.save();
    const entryName = dedupeName(replaceExt(file.name, '.pdf'), usedNames);
    zipEntries[entryName] = pdfBytes;
    onProgress?.(0.05 + ((i + 1) / files.length) * 0.85, 'process');
  }

  throwIfAborted(signal);
  const zipped = zipSync(zipEntries, { level: 1 });
  onProgress?.(1, 'process');

  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  const blob = new Blob([copy.buffer], { type: 'application/zip' });

  return {
    blob,
    filename: `${fileStem(files[0].name)}-pdfs.zip`,
    originalBytes: totalOriginalBytes,
    outputBytes: blob.size,
    engineLabel: `Images → PDFs ZIP (${files.length})`,
  };
}
