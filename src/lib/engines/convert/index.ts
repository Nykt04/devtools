import { zipSync } from 'fflate';
import { marked } from 'marked';
import { dedupeName, replaceExt } from '@/lib/file-utils';
import { throwIfAborted, type EngineResult, type ProgressCallback } from '../types';
import {
  blocksToDocx,
  blocksToHtml,
  blocksToMarkdown,
  blocksToText,
  docxToHtml,
  textToBlocks,
  type DocBlock,
} from './blocks';
import { docBlocksToStyledDocument, type StyledDocument } from './document-ir';
import {
  detectFormat,
  getCommonTargetFormats,
  getFormatInfo,
  getTargetFormats,
  IMAGE_FORMATS,
  isImageFormat,
  TARGET_FORMATS,
  type FileFormat,
  type FormatCategory,
  type FormatInfo,
} from './formats';
import { parseHtmlToStyledDocument } from './html-document-parser';
import { imagesToPdf } from './images-to-pdf';
import { convertImageTarget, convertMediaWithFfmpeg } from './media';
import { readDocxToStyledDocument } from './ooxml-docx-reader';
import { pdfLayoutToPptx, readPptxToStyledDocument } from './ooxml-pptx-codec';
import {
  getSpreadsheetSheetNames,
  readSpreadsheetWorkbook,
  workbookToStyledDocument,
  workbookToTableSheets,
} from './ooxml-spreadsheet-reader';
import {
  DEFAULT_HTML_TO_PDF_OPTIONS,
  DEFAULT_IMAGE_TO_PDF_OPTIONS,
  DEFAULT_PDF_TO_IMAGE_OPTIONS,
  DEFAULT_PDF_TO_PDFA_OPTIONS,
  HTML_VIEWPORT_WIDTH_PX,
  MARGIN_PT,
  OCR_LANGUAGE_LABELS,
  OCR_LANGUAGES,
  PAGE_SIZE_PT,
  resolvePageDimensionsPt,
  type HtmlMediaMode,
  type HtmlToPdfOptions,
  type HtmlViewportPreset,
  type ImageToPdfOptions,
  type MarginPreset,
  type OcrLanguage,
  type OcrMode,
  type PageOrientationOption,
  type PageSizePreset,
  type PdfALevel,
  type PdfAMode,
  type PdfExcelSheetMode,
  type PdfImageMode,
  type PdfImageQuality,
  type PdfToImageOptions,
  type PdfToPdfAOptions,
  type ScanFilterMode,
} from './options';
import { extractPdfDocumentLayout, pdfDocumentLayoutToStyledDocument } from './pdf-layout';
import { pdfToPdfA } from './pdf-pdfa';
import { pdfToBlocks, pdfToImages } from './pdf-reader';
import {
  styledDocumentToDocx,
  styledDocumentToHtml,
  styledDocumentToMarkdown,
  styledDocumentToText,
} from './styled-export';
import {
  dataToRows,
  dumpYaml,
  getXlsxSheetNames,
  parseDelimited,
  parseYaml,
  rowsToJsonObjects,
  serializeDelimited,
  writeXlsxBytes,
  type TableSheet,
} from './tabular';
import { renderStyledDocumentToPdf } from './vector-pdf-renderer';

export {
  DEFAULT_HTML_TO_PDF_OPTIONS,
  DEFAULT_IMAGE_TO_PDF_OPTIONS,
  DEFAULT_PDF_TO_IMAGE_OPTIONS,
  DEFAULT_PDF_TO_PDFA_OPTIONS,
  detectFormat,
  getCommonTargetFormats,
  getFormatInfo,
  getSpreadsheetSheetNames,
  getTargetFormats,
  getXlsxSheetNames,
  HTML_VIEWPORT_WIDTH_PX,
  IMAGE_FORMATS,
  isImageFormat,
  MARGIN_PT,
  OCR_LANGUAGE_LABELS,
  OCR_LANGUAGES,
  PAGE_SIZE_PT,
  resolvePageDimensionsPt,
  TARGET_FORMATS,
  type FileFormat,
  type FormatCategory,
  type FormatInfo,
  type HtmlMediaMode,
  type HtmlToPdfOptions,
  type HtmlViewportPreset,
  type ImageToPdfOptions,
  type MarginPreset,
  type OcrLanguage,
  type OcrMode,
  type PageOrientationOption,
  type PageSizePreset,
  type PdfALevel,
  type PdfAMode,
  type PdfExcelSheetMode,
  type PdfImageMode,
  type PdfImageQuality,
  type PdfToImageOptions,
  type PdfToPdfAOptions,
  type ScanFilterMode,
};

export type ConversionFidelity = 'exact' | 'editable' | 'snapshot';

export function defaultFidelityFor(
  source: FileFormat,
  target: FileFormat,
): ConversionFidelity {
  if (
    source === 'pdf' &&
    (target === 'docx' ||
      target === 'xlsx' ||
      target === 'pptx' ||
      target === 'html' ||
      target === 'md' ||
      target === 'txt')
  ) {
    return 'editable';
  }
  return 'exact';
}

export interface ConvertOptions {
  target: FileFormat;
  fidelity?: ConversionFidelity;
  ocr?: boolean;
  ocrMode?: OcrMode;
  ocrLanguage?: OcrLanguage;
  sheetName?: string;
  excelSheetMode?: PdfExcelSheetMode;
  excelPageOrientation?: PageOrientationOption;
  excelFitToWidth?: boolean;
  imageToPdf?: ImageToPdfOptions;
  htmlToPdf?: HtmlToPdfOptions;
  pdfToImage?: PdfToImageOptions;
  pdfToPdfA?: PdfToPdfAOptions;
  signal?: AbortSignal;
  onProgress?: ProgressCallback;
}

function makeBlobResult(
  file: File,
  source: FileFormat,
  target: FileFormat,
  data: Uint8Array | string,
  engineLabel?: string,
): EngineResult {
  const targetInfo = getFormatInfo(target);
  let blob: Blob;
  if (typeof data === 'string') {
    blob = new Blob([data], { type: `${targetInfo.mime};charset=utf-8` });
  } else {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    blob = new Blob([copy.buffer], { type: targetInfo.mime });
  }

  return {
    blob,
    filename: replaceExt(file.name, targetInfo.ext),
    originalBytes: file.size,
    outputBytes: blob.size,
    engineLabel: engineLabel ?? `${source.toUpperCase()} → ${target.toUpperCase()}`,
  };
}

function fileStem(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function createMonotonicProgress(onProgress?: ProgressCallback): ProgressCallback | undefined {
  if (!onProgress) return undefined;
  let highWater = 0;
  return (progress, phase) => {
    const clamped = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : highWater;
    if (clamped < highWater) return;
    highWater = clamped;
    onProgress(highWater, phase);
  };
}

function scaleProgress(
  onProgress: ProgressCallback | undefined,
  start: number,
  end: number,
): ProgressCallback | undefined {
  if (!onProgress) return undefined;
  return (progress, phase) => {
    const clamped = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
    onProgress(start + clamped * (end - start), phase);
  };
}

async function renderStyledDocumentToTarget(
  doc: StyledDocument,
  file: File,
  source: FileFormat,
  target: FileFormat,
  options: { signal?: AbortSignal; onProgress?: ProgressCallback; label?: string } = {},
): Promise<EngineResult> {
  const { signal, onProgress, label } = options;
  switch (target) {
    case 'pdf': {
      const bytes = await renderStyledDocumentToPdf(doc, { signal, onProgress });
      return makeBlobResult(file, source, target, bytes, label ?? `${source.toUpperCase()} → PDF (Vector)`);
    }
    case 'docx': {
      const bytes = await styledDocumentToDocx(doc, { signal });
      return makeBlobResult(file, source, target, bytes, label);
    }
    case 'html':
      return makeBlobResult(file, source, target, styledDocumentToHtml(doc), label);
    case 'md':
      return makeBlobResult(file, source, target, styledDocumentToMarkdown(doc), label);
    case 'txt':
      return makeBlobResult(file, source, target, styledDocumentToText(doc), label);
    default:
      throw new Error(`Cannot render document to ${target.toUpperCase()}.`);
  }
}

async function renderBlocksToTarget(
  blocks: DocBlock[],
  file: File,
  source: FileFormat,
  target: FileFormat,
  options: { signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<EngineResult> {
  const { signal, onProgress } = options;
  const title = fileStem(file.name);
  switch (target) {
    case 'pdf': {
      const styled = docBlocksToStyledDocument(blocks, { title });
      const bytes = await renderStyledDocumentToPdf(styled, { signal, onProgress });
      return makeBlobResult(file, source, target, bytes, `${source.toUpperCase()} → PDF (Vector)`);
    }
    case 'docx':
      return makeBlobResult(file, source, target, await blocksToDocx(blocks, { signal }));
    case 'html':
      return makeBlobResult(file, source, target, blocksToHtml(blocks, title));
    case 'md':
      return makeBlobResult(file, source, target, blocksToMarkdown(blocks));
    case 'txt':
      return makeBlobResult(file, source, target, blocksToText(blocks));
    default:
      throw new Error(`Cannot render document blocks to ${target.toUpperCase()}.`);
  }
}

async function convertPdfSource(
  file: File,
  target: FileFormat,
  options: ConvertOptions,
): Promise<EngineResult> {
  const {
    fidelity = defaultFidelityFor('pdf', target),
    ocr = true,
    ocrMode,
    ocrLanguage,
    excelSheetMode,
    pdfToImage,
    pdfToPdfA: pdfToPdfAOptions,
    signal,
    onProgress,
  } = options;

  if (target === 'png' || target === 'jpg' || target === 'webp') {
    return pdfToImages(file, target, { ...pdfToImage, signal, onProgress });
  }

  const buffer = await file.arrayBuffer();
  throwIfAborted(signal);

  if (target === 'pdfa') {
    return pdfToPdfA(buffer, file.name, { ...pdfToPdfAOptions, signal, onProgress });
  }

  if (target === 'xlsx') {
    const { pdfToEditableXlsx } = await import('./pdf-layout-xlsx');
    const bytes = await pdfToEditableXlsx(buffer, {
      ocr,
      ocrMode,
      ocrLanguage,
      excelSheetMode,
      signal,
      onProgress,
    });
    return makeBlobResult(file, 'pdf', 'xlsx', bytes, 'PDF → XLSX (Editable)');
  }

  if (target === 'pptx') {
    const bytes = await pdfLayoutToPptx(buffer, {
      ocr,
      ocrMode,
      ocrLanguage,
      signal,
      onProgress,
    });
    return makeBlobResult(file, 'pdf', 'pptx', bytes, 'PDF → PPTX (Editable)');
  }

  if (target === 'docx') {
    if ((fidelity === 'snapshot' || fidelity === 'exact') && typeof document !== 'undefined') {
      const { pdfToExactDocx } = await import('./visual-render');
      const bytes = await pdfToExactDocx(buffer, { signal, onProgress });
      return makeBlobResult(file, 'pdf', 'docx', bytes, 'PDF → DOCX (Snapshot)');
    }
    const { pdfToEditableDocx } = await import('./pdf-layout-docx');
    const bytes = await pdfToEditableDocx(buffer, {
      ocr,
      ocrMode,
      ocrLanguage,
      signal,
      onProgress,
    });
    return makeBlobResult(file, 'pdf', 'docx', bytes, 'PDF → DOCX (Editable)');
  }

  if (target === 'html') {
    if (fidelity === 'snapshot' && typeof document !== 'undefined') {
      const { pdfToExactHtml } = await import('./visual-render');
      const html = await pdfToExactHtml(buffer, fileStem(file.name), { signal, onProgress });
      return makeBlobResult(file, 'pdf', 'html', html, 'PDF → HTML (Snapshot)');
    }
    const layout = await extractPdfDocumentLayout(buffer, {
      ocr,
      ocrMode,
      ocrLanguage,
      signal,
      onProgress,
    });
    const styled = pdfDocumentLayoutToStyledDocument(layout, fileStem(file.name));
    onProgress?.(1, 'process');
    return makeBlobResult(file, 'pdf', 'html', styledDocumentToHtml(styled), 'PDF → HTML (Editable)');
  }

  if (target === 'md') {
    const layout = await extractPdfDocumentLayout(buffer, {
      ocr,
      ocrMode,
      ocrLanguage,
      signal,
      onProgress,
    });
    const styled = pdfDocumentLayoutToStyledDocument(layout, fileStem(file.name));
    onProgress?.(1, 'process');
    return makeBlobResult(file, 'pdf', 'md', styledDocumentToMarkdown(styled), 'PDF → MD (Editable)');
  }

  const blocks = await pdfToBlocks(buffer, {
    ocr,
    ocrMode,
    ocrLanguage,
    signal,
    onProgress,
  });
  onProgress?.(0.92, 'process');
  const result = await renderBlocksToTarget(blocks, file, 'pdf', target, { signal });
  onProgress?.(1, 'process');
  return result;
}

async function convertDocxSource(
  file: File,
  target: FileFormat,
  options: ConvertOptions,
): Promise<EngineResult> {
  const { fidelity = 'exact', signal, onProgress } = options;
  onProgress?.(0.1, 'process');
  const buffer = await file.arrayBuffer();
  throwIfAborted(signal);

  if (target === 'pdf' && fidelity === 'snapshot' && typeof document !== 'undefined') {
    const { docxBufferToExactPdf } = await import('./visual-render');
    const bytes = await docxBufferToExactPdf(buffer, { signal, onProgress });
    return makeBlobResult(file, 'docx', 'pdf', bytes, 'DOCX → PDF (Snapshot)');
  }

  try {
    const styled = await readDocxToStyledDocument(buffer, fileStem(file.name));
    throwIfAborted(signal);
    const res = await renderStyledDocumentToTarget(styled, file, 'docx', target, {
      signal,
      onProgress: scaleProgress(onProgress, 0.15, 0.98),
      label: target === 'pdf' ? 'DOCX → PDF (1:1 Vector)' : undefined,
    });
    onProgress?.(1, 'process');
    return res;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    if (err instanceof Error && /password-protected|corrupted|Legacy binary/i.test(err.message)) {
      throw err;
    }
    const html = await docxToHtml(buffer);
    throwIfAborted(signal);
    const styled = parseHtmlToStyledDocument(html, { title: fileStem(file.name) });
    const res = await renderStyledDocumentToTarget(styled, file, 'docx', target, {
      signal,
      onProgress: scaleProgress(onProgress, 0.15, 0.98),
    });
    onProgress?.(1, 'process');
    return res;
  }
}

async function convertPptxSource(
  file: File,
  target: FileFormat,
  options: ConvertOptions,
): Promise<EngineResult> {
  const { signal, onProgress } = options;
  onProgress?.(0.1, 'process');
  const buffer = await file.arrayBuffer();
  throwIfAborted(signal);

  const styled = await readPptxToStyledDocument(buffer, fileStem(file.name));
  throwIfAborted(signal);
  const res = await renderStyledDocumentToTarget(styled, file, 'pptx', target, {
    signal,
    onProgress: scaleProgress(onProgress, 0.15, 0.98),
    label: target === 'pdf' ? 'PPTX → PDF (Vector)' : undefined,
  });
  onProgress?.(1, 'process');
  return res;
}

async function convertTabularSource(
  file: File,
  source: 'xlsx' | 'xls' | 'csv' | 'tsv' | 'json' | 'yaml',
  target: FileFormat,
  options: ConvertOptions,
): Promise<EngineResult> {
  const { sheetName, signal, onProgress } = options;
  onProgress?.(0.15, 'process');

  let rawData: unknown;
  let sheets: TableSheet[] = [];

  if (source === 'xlsx' || source === 'xls') {
    const buffer = await file.arrayBuffer();
    throwIfAborted(signal);
    const pdfLayoutOverrides =
      target === 'pdf'
        ? {
            pageOrientation: options.excelPageOrientation,
            fitToWidth: options.excelFitToWidth,
          }
        : undefined;
    const workbook = await readSpreadsheetWorkbook(buffer, {
      sheetName,
      formatHint: source,
      ...pdfLayoutOverrides,
    });
    throwIfAborted(signal);

    if (
      target === 'pdf' ||
      target === 'docx' ||
      target === 'html' ||
      target === 'md' ||
      target === 'txt'
    ) {
      const styled = workbookToStyledDocument(workbook, {
        title: fileStem(file.name),
        ...pdfLayoutOverrides,
      });
      const res = await renderStyledDocumentToTarget(styled, file, source, target, {
        signal,
        onProgress: scaleProgress(onProgress, 0.25, 0.98),
        label: target === 'pdf' ? `${source.toUpperCase()} → PDF (1:1 Vector)` : undefined,
      });
      onProgress?.(1, 'process');
      return res;
    }

    sheets = workbookToTableSheets(workbook);
  } else {
    const text = await file.text();
    throwIfAborted(signal);

    if (source === 'csv' || source === 'tsv') {
      const rows = parseDelimited(text, source === 'csv' ? ',' : '\t');
      sheets = [{ name: 'Sheet1', rows }];
    } else if (source === 'json') {
      try {
        rawData = JSON.parse(text);
      } catch {
        throw new Error('Invalid JSON file. Check syntax and try again.');
      }
      sheets = [{ name: 'Sheet1', rows: dataToRows(rawData) }];
    } else {
      try {
        rawData = parseYaml(text);
      } catch {
        throw new Error('Invalid YAML file. Check indentation and syntax.');
      }
      sheets = [{ name: 'Sheet1', rows: dataToRows(rawData) }];
    }
  }

  onProgress?.(0.55, 'process');
  throwIfAborted(signal);

  const primaryRows = sheets[0]?.rows ?? [];

  if (target === 'xlsx') {
    const bytes = await writeXlsxBytes(sheets);
    onProgress?.(1, 'process');
    return makeBlobResult(file, source, target, bytes);
  }

  if (target === 'csv' || target === 'tsv') {
    const delim = target === 'csv' ? ',' : '\t';
    const serialized = serializeDelimited(primaryRows, delim);
    onProgress?.(1, 'process');
    return makeBlobResult(file, source, target, serialized);
  }

  if (target === 'json') {
    const payload =
      rawData !== undefined
        ? rawData
        : sheets.length > 1
          ? Object.fromEntries(sheets.map((s) => [s.name, rowsToJsonObjects(s.rows)]))
          : rowsToJsonObjects(primaryRows);
    onProgress?.(1, 'process');
    return makeBlobResult(file, source, target, JSON.stringify(payload, null, 2));
  }

  if (target === 'yaml') {
    const payload =
      rawData !== undefined
        ? rawData
        : sheets.length > 1
          ? Object.fromEntries(sheets.map((s) => [s.name, rowsToJsonObjects(s.rows)]))
          : rowsToJsonObjects(primaryRows);
    onProgress?.(1, 'process');
    return makeBlobResult(file, source, target, dumpYaml(payload));
  }

  const blocks: DocBlock[] = [];
  const multi = sheets.length > 1;
  for (const sheet of sheets) {
    if (multi && sheet.name) blocks.push({ type: 'heading', level: 2, text: sheet.name });
    if (sheet.rows.length > 0) blocks.push({ type: 'table', rows: sheet.rows });
  }
  const res = await renderBlocksToTarget(blocks, file, source, target, {
    signal,
    onProgress: scaleProgress(onProgress, 0.55, 0.98),
  });
  onProgress?.(1, 'process');
  return res;
}

async function convertMarkupOrTextSource(
  file: File,
  source: 'md' | 'html' | 'txt',
  target: FileFormat,
  options: ConvertOptions,
): Promise<EngineResult> {
  const { fidelity = 'exact', htmlToPdf, signal, onProgress } = options;
  onProgress?.(0.15, 'process');
  const text = await file.text();
  throwIfAborted(signal);

  if (source === 'html' && target === 'pdf' && !text.trim()) {
    throw new Error('This HTML input is empty and has no content to convert.');
  }

  if (
    source === 'html' &&
    target === 'pdf' &&
    fidelity === 'snapshot' &&
    typeof document !== 'undefined' &&
    /<[a-z][\s\S]*>/i.test(text)
  ) {
    const { htmlStringToExactPdf } = await import('./visual-render');
    const bytes = await htmlStringToExactPdf(text, {
      htmlToPdf,
      fileName: fileStem(file.name),
      signal,
      onProgress: scaleProgress(onProgress, 0.15, 1),
    });
    return makeBlobResult(file, 'html', 'pdf', bytes, 'HTML → PDF (Snapshot)');
  }

  if (source === 'txt') {
    const blocks = textToBlocks(text);
    onProgress?.(0.55, 'process');
    const res = await renderBlocksToTarget(blocks, file, source, target, {
      signal,
      onProgress: scaleProgress(onProgress, 0.55, 0.98),
    });
    onProgress?.(1, 'process');
    return res;
  }

  const html =
    source === 'md'
      ? await marked.parse(text, { gfm: true, breaks: false, async: true })
      : text;

  if (source === 'md' && target === 'html') {
    const styled = parseHtmlToStyledDocument(html, { title: fileStem(file.name) });
    onProgress?.(1, 'process');
    return makeBlobResult(file, 'md', 'html', styledDocumentToHtml(styled));
  }

  const styled = parseHtmlToStyledDocument(html, {
    title: fileStem(file.name),
    ...(source === 'html' && target === 'pdf' && htmlToPdf ? { htmlToPdf } : {}),
  });
  onProgress?.(0.55, 'process');
  const res = await renderStyledDocumentToTarget(styled, file, source, target, {
    signal,
    onProgress: scaleProgress(onProgress, 0.55, 0.98),
  });
  onProgress?.(1, 'process');
  return res;
}

export function validateHtmlOrUrlInput(raw: string): { kind: 'html'; html: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Paste HTML source code to convert to PDF.');
  }

  const looksLikeExplicitUrl = /^(?:https?|ftp):\/\//i.test(trimmed) || /^\/\//.test(trimmed);
  const looksLikeBareUrl =
    !trimmed.includes('<') &&
    !/\s/.test(trimmed) &&
    /^(?:www\.[^\s/]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#][^\s]*)?|localhost(?::\d+)?(?:[/?#][^\s]*)?)$/i.test(
      trimmed,
    );

  if (looksLikeExplicitUrl || looksLikeBareUrl) {
    throw new Error(
      'Direct conversion of external URLs is blocked by browser privacy & CORS rules (zero server uploads). Save the webpage as .html or paste its HTML source instead.',
    );
  }

  return { kind: 'html', html: raw };
}

export async function convertFile(file: File, options: ConvertOptions): Promise<EngineResult> {
  const { target, signal } = options;
  throwIfAborted(signal);

  if (file.size === 0) {
    throw new Error('This file is empty (0 bytes) and has no content to convert.');
  }

  const source = detectFormat(file);
  if (!source) {
    throw new Error(
      `Unsupported file format for "${file.name}". Drop a PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx/.xls), CSV, JSON, YAML, Markdown, HTML, TXT, image, audio, or video file.`,
    );
  }

  const allowedTargets = TARGET_FORMATS[source];
  if (!allowedTargets.includes(target)) {
    throw new Error(
      `Converting ${source.toUpperCase()} to ${target.toUpperCase()} is not supported.`,
    );
  }

  const safeOptions: ConvertOptions = {
    ...options,
    onProgress: createMonotonicProgress(options.onProgress),
  };

  if (source === 'pdf') return convertPdfSource(file, target, safeOptions);
  if (source === 'docx') return convertDocxSource(file, target, safeOptions);
  if (source === 'pptx') return convertPptxSource(file, target, safeOptions);
  if (
    source === 'xlsx' ||
    source === 'xls' ||
    source === 'csv' ||
    source === 'tsv' ||
    source === 'json' ||
    source === 'yaml'
  ) {
    return convertTabularSource(file, source, target, safeOptions);
  }
  if (source === 'md' || source === 'html' || source === 'txt') {
    return convertMarkupOrTextSource(file, source, target, safeOptions);
  }

  const info = getFormatInfo(source);
  if (info.category === 'Image') {
    return convertImageTarget(file, source, target, {
      imageToPdf: safeOptions.imageToPdf,
      signal: safeOptions.signal,
      onProgress: safeOptions.onProgress,
    });
  }

  return convertMediaWithFfmpeg(file, source, target, safeOptions);
}

export async function convertImagesToPdf(
  files: File[],
  options: {
    imageToPdf?: ImageToPdfOptions;
    signal?: AbortSignal;
    onProgress?: ProgressCallback;
  } = {},
): Promise<EngineResult> {
  return imagesToPdf(files, {
    ...options,
    onProgress: createMonotonicProgress(options.onProgress),
  });
}

export async function convertBatch(files: File[], options: ConvertOptions): Promise<EngineResult> {
  throwIfAborted(options.signal);

  if (files.length === 0) {
    throw new Error('Select at least one file to convert.');
  }

  const onProgress = createMonotonicProgress(options.onProgress);

  if (files.length === 1) {
    return convertFile(files[0], { ...options, onProgress });
  }

  const allImages = files.every((file) => {
    const fmt = detectFormat(file);
    return fmt !== null && isImageFormat(fmt);
  });

  if (allImages && options.target === 'pdf') {
    return convertImagesToPdf(files, {
      imageToPdf: options.imageToPdf,
      signal: options.signal,
      onProgress,
    });
  }

  const commonTargets = getCommonTargetFormats(files);
  if (!commonTargets.some((f) => f.id === options.target)) {
    throw new Error(
      commonTargets.length === 0
        ? 'The selected files do not share a compatible target format.'
        : `Converting all selected files to ${options.target.toUpperCase()} is not supported.`,
    );
  }

  const usedNames = new Set<string>();
  const zipEntries: Record<string, Uint8Array> = {};
  let totalOriginalBytes = 0;

  for (let i = 0; i < files.length; i++) {
    throwIfAborted(options.signal);
    if (i > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      throwIfAborted(options.signal);
    }

    const file = files[i];
    totalOriginalBytes += file.size;

    const startFrac = i / files.length;
    const spanFrac = 1 / files.length;
    const itemProgress = scaleProgress(onProgress, startFrac, startFrac + spanFrac);

    let res: EngineResult;
    try {
      res = await convertFile(file, {
        ...options,
        onProgress: itemProgress,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err ?? 'Conversion failed.');
      throw new Error(`${file.name}: ${msg}`);
    }

    throwIfAborted(options.signal);
    const entryName = dedupeName(res.filename, usedNames);
    zipEntries[entryName] = new Uint8Array(await res.blob.arrayBuffer());
    onProgress?.((i + 1) / files.length, 'process');
  }

  throwIfAborted(options.signal);
  const zipped = zipSync(zipEntries, { level: 1 });
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  const blob = new Blob([copy.buffer], { type: 'application/zip' });
  onProgress?.(1, 'process');

  return {
    blob,
    filename: `converted-${options.target}.zip`,
    originalBytes: totalOriginalBytes,
    outputBytes: blob.size,
    engineLabel: `Batch → ${options.target.toUpperCase()} ZIP (${files.length})`,
  };
}
