import { marked } from 'marked';
import { replaceExt } from '@/lib/file-utils';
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
  getFormatInfo,
  getTargetFormats,
  TARGET_FORMATS,
  type FileFormat,
  type FormatCategory,
  type FormatInfo,
} from './formats';
import { parseHtmlToStyledDocument } from './html-document-parser';
import { convertImageTarget, convertMediaWithFfmpeg } from './media';
import { readDocxToStyledDocument } from './ooxml-docx-reader';
import { pdfLayoutToPptx, readPptxToStyledDocument } from './ooxml-pptx-codec';
import {
  getSpreadsheetSheetNames,
  readSpreadsheetWorkbook,
  workbookToStyledDocument,
  workbookToTableSheets,
} from './ooxml-spreadsheet-reader';
import { extractPdfDocumentLayout, pdfDocumentLayoutToStyledDocument } from './pdf-layout';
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
  detectFormat,
  getFormatInfo,
  getSpreadsheetSheetNames,
  getTargetFormats,
  getXlsxSheetNames,
  TARGET_FORMATS,
  type FileFormat,
  type FormatCategory,
  type FormatInfo,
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
  sheetName?: string;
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
    signal,
    onProgress,
  } = options;

  if (target === 'png' || target === 'jpg' || target === 'webp') {
    return pdfToImages(file, target, { signal, onProgress });
  }

  const buffer = await file.arrayBuffer();
  throwIfAborted(signal);

  if (target === 'xlsx') {
    const { pdfToEditableXlsx } = await import('./pdf-layout-xlsx');
    const bytes = await pdfToEditableXlsx(buffer, { ocr, signal, onProgress });
    return makeBlobResult(file, 'pdf', 'xlsx', bytes, 'PDF → XLSX (Editable)');
  }

  if (target === 'pptx') {
    const bytes = await pdfLayoutToPptx(buffer, { ocr, signal, onProgress });
    return makeBlobResult(file, 'pdf', 'pptx', bytes, 'PDF → PPTX (Editable)');
  }

  if (target === 'docx') {
    if ((fidelity === 'snapshot' || fidelity === 'exact') && typeof document !== 'undefined') {
      const { pdfToExactDocx } = await import('./visual-render');
      const bytes = await pdfToExactDocx(buffer, { signal, onProgress });
      return makeBlobResult(file, 'pdf', 'docx', bytes, 'PDF → DOCX (Snapshot)');
    }
    const { pdfToEditableDocx } = await import('./pdf-layout-docx');
    const bytes = await pdfToEditableDocx(buffer, { ocr, signal, onProgress });
    return makeBlobResult(file, 'pdf', 'docx', bytes, 'PDF → DOCX (Editable)');
  }

  if (target === 'html') {
    if (fidelity === 'snapshot' && typeof document !== 'undefined') {
      const { pdfToExactHtml } = await import('./visual-render');
      const html = await pdfToExactHtml(buffer, fileStem(file.name), { signal, onProgress });
      return makeBlobResult(file, 'pdf', 'html', html, 'PDF → HTML (Snapshot)');
    }
    const layout = await extractPdfDocumentLayout(buffer, { ocr, signal, onProgress });
    const styled = pdfDocumentLayoutToStyledDocument(layout, fileStem(file.name));
    onProgress?.(1, 'process');
    return makeBlobResult(file, 'pdf', 'html', styledDocumentToHtml(styled), 'PDF → HTML (Editable)');
  }

  if (target === 'md') {
    const layout = await extractPdfDocumentLayout(buffer, { ocr, signal, onProgress });
    const styled = pdfDocumentLayoutToStyledDocument(layout, fileStem(file.name));
    onProgress?.(1, 'process');
    return makeBlobResult(file, 'pdf', 'md', styledDocumentToMarkdown(styled), 'PDF → MD (Editable)');
  }

  const blocks = await pdfToBlocks(buffer, { ocr, signal, onProgress });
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
      onProgress,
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
    return renderStyledDocumentToTarget(styled, file, 'docx', target, { signal, onProgress });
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
    onProgress,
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
    const workbook = await readSpreadsheetWorkbook(buffer, {
      sheetName,
      formatHint: source,
    });
    throwIfAborted(signal);

    if (
      target === 'pdf' ||
      target === 'docx' ||
      target === 'html' ||
      target === 'md' ||
      target === 'txt'
    ) {
      const styled = workbookToStyledDocument(workbook, fileStem(file.name));
      const res = await renderStyledDocumentToTarget(styled, file, source, target, {
        signal,
        onProgress,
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
  const res = await renderBlocksToTarget(blocks, file, source, target, { signal, onProgress });
  onProgress?.(1, 'process');
  return res;
}

async function convertMarkupOrTextSource(
  file: File,
  source: 'md' | 'html' | 'txt',
  target: FileFormat,
  options: ConvertOptions,
): Promise<EngineResult> {
  const { fidelity = 'exact', signal, onProgress } = options;
  onProgress?.(0.15, 'process');
  const text = await file.text();
  throwIfAborted(signal);

  if (
    source === 'html' &&
    target === 'pdf' &&
    fidelity === 'snapshot' &&
    typeof document !== 'undefined' &&
    /<[a-z][\s\S]*>/i.test(text)
  ) {
    const { htmlStringToExactPdf } = await import('./visual-render');
    const bytes = await htmlStringToExactPdf(text, { signal, onProgress });
    return makeBlobResult(file, 'html', 'pdf', bytes, 'HTML → PDF (Snapshot)');
  }

  if (source === 'txt') {
    const blocks = textToBlocks(text);
    onProgress?.(0.55, 'process');
    const res = await renderBlocksToTarget(blocks, file, source, target, { signal, onProgress });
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

  const styled = parseHtmlToStyledDocument(html, { title: fileStem(file.name) });
  onProgress?.(0.55, 'process');
  const res = await renderStyledDocumentToTarget(styled, file, source, target, {
    signal,
    onProgress,
  });
  onProgress?.(1, 'process');
  return res;
}

export async function convertFile(file: File, options: ConvertOptions): Promise<EngineResult> {
  const { target, signal } = options;
  throwIfAborted(signal);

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

  if (source === 'pdf') return convertPdfSource(file, target, options);
  if (source === 'docx') return convertDocxSource(file, target, options);
  if (source === 'pptx') return convertPptxSource(file, target, options);
  if (
    source === 'xlsx' ||
    source === 'xls' ||
    source === 'csv' ||
    source === 'tsv' ||
    source === 'json' ||
    source === 'yaml'
  ) {
    return convertTabularSource(file, source, target, options);
  }
  if (source === 'md' || source === 'html' || source === 'txt') {
    return convertMarkupOrTextSource(file, source, target, options);
  }

  const info = getFormatInfo(source);
  if (info.category === 'Image') {
    return convertImageTarget(file, source, target, options);
  }

  return convertMediaWithFfmpeg(file, source, target, options);
}
