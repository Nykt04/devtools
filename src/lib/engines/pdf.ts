import { PDFDocument } from 'pdf-lib';
import { replaceExt } from '@/lib/file-utils';
import { throwIfAborted, type EngineResult, type ProgressCallback } from './types';

export interface PdfMergeOptions {
  signal?: AbortSignal;
  onProgress?: ProgressCallback;
}

export async function mergePdfs(files: File[], options: PdfMergeOptions = {}): Promise<EngineResult> {
  const { signal, onProgress } = options;
  if (files.length < 2) {
    throw new Error('Select at least two PDF files to merge.');
  }

  throwIfAborted(signal);
  onProgress?.(0.05, 'process');

  const merged = await PDFDocument.create();
  let originalBytes = 0;

  for (let i = 0; i < files.length; i++) {
    throwIfAborted(signal);
    const file = files[i];
    originalBytes += file.size;

    let doc: PDFDocument;
    try {
      const bytes = await file.arrayBuffer();
      doc = await PDFDocument.load(bytes);
    } catch {
      throw new Error('One of the PDFs is password-protected or corrupted.');
    }

    const pages = await merged.copyPages(doc, doc.getPageIndices());
    for (const page of pages) {
      merged.addPage(page);
    }

    onProgress?.(0.05 + ((i + 1) / files.length) * 0.85, 'process');
  }

  throwIfAborted(signal);
  const outBytes = await merged.save();
  onProgress?.(1, 'process');

  const copy = new Uint8Array(outBytes.byteLength);
  copy.set(outBytes);
  const blob = new Blob([copy.buffer], { type: 'application/pdf' });

  return {
    blob,
    filename: 'merged.pdf',
    originalBytes,
    outputBytes: blob.size,
  };
}

export type PdfCompressPreset = 'lossless' | 'balanced' | 'strong';

export interface PdfCompressOptions {
  preset: PdfCompressPreset;
  signal?: AbortSignal;
  onProgress?: ProgressCallback;
}

function buildCompressedFilename(name: string): string {
  return replaceExt(name, '.pdf').replace(/\.pdf$/i, '-compressed.pdf');
}

export async function compressPdf(file: File, options: PdfCompressOptions): Promise<EngineResult> {
  const { preset, signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.05, 'process');

  const sourceBuffer = await file.arrayBuffer();
  throwIfAborted(signal);

  if (preset === 'lossless') {
    let doc: PDFDocument;
    try {
      doc = await PDFDocument.load(sourceBuffer);
    } catch {
      throw new Error('This PDF is password-protected or corrupted.');
    }

    throwIfAborted(signal);
    onProgress?.(0.5, 'process');
    const outBytes = await doc.save({ useObjectStreams: true });
    throwIfAborted(signal);
    onProgress?.(1, 'process');

    const copy = new Uint8Array(outBytes.byteLength);
    copy.set(outBytes);
    const blob = new Blob([copy.buffer], { type: 'application/pdf' });

    return {
      blob,
      filename: buildCompressedFilename(file.name),
      originalBytes: file.size,
      outputBytes: blob.size,
      engineLabel: 'Lossless',
    };
  }

  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url,
  ).toString();

  let pdfDocProxy: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
  try {
    pdfDocProxy = await pdfjs.getDocument({ data: new Uint8Array(sourceBuffer) }).promise;
  } catch {
    throw new Error('This PDF is password-protected or corrupted.');
  }

  const scale = preset === 'balanced' ? 1.5 : 1.0;
  const jpegQuality = preset === 'balanced' ? 0.7 : 0.5;
  const outDoc = await PDFDocument.create();
  const totalPages = pdfDocProxy.numPages;

  // Reuse a single canvas across pages to avoid repeated DOM/GPU backing allocations
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context.');
  }

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    throwIfAborted(signal);
    const page = await pdfDocProxy.getPage(pageNum);
    const origViewport = page.getViewport({ scale: 1 });
    const renderViewport = page.getViewport({ scale });

    canvas.width = Math.max(1, Math.floor(renderViewport.width));
    canvas.height = Math.max(1, Math.floor(renderViewport.height));
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvas, canvasContext: ctx, viewport: renderViewport }).promise;
    throwIfAborted(signal);

    const jpegBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode PDF page image.'))),
        'image/jpeg',
        jpegQuality,
      );
    });

    const jpegBytes = await jpegBlob.arrayBuffer();
    const embeddedImage = await outDoc.embedJpg(jpegBytes);
    const newPage = outDoc.addPage([origViewport.width, origViewport.height]);
    newPage.drawImage(embeddedImage, {
      x: 0,
      y: 0,
      width: origViewport.width,
      height: origViewport.height,
    });

    page.cleanup();
    onProgress?.(0.05 + (pageNum / totalPages) * 0.9, 'process');
  }

  throwIfAborted(signal);
  const outBytes = await outDoc.save();
  onProgress?.(1, 'process');

  const copy = new Uint8Array(outBytes.byteLength);
  copy.set(outBytes);
  const blob = new Blob([copy.buffer], { type: 'application/pdf' });

  return {
    blob,
    filename: buildCompressedFilename(file.name),
    originalBytes: file.size,
    outputBytes: blob.size,
    engineLabel: 'Rasterized',
  };
}
