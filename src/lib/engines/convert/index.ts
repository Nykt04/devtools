import { marked } from 'marked';
import { replaceExt } from '@/lib/file-utils';
import { throwIfAborted, type EngineResult, type ProgressCallback } from '../types';
import {
  blocksToDocx,
  blocksToHtml,
  blocksToMarkdown,
  blocksToPdf,
  blocksToText,
  docxToHtml,
  htmlToBlocks,
  textToBlocks,
  type DocBlock,
} from './blocks';
import {
  detectFormat,
  getFormatInfo,
  getTargetFormats,
  TARGET_FORMATS,
  type FileFormat,
  type FormatCategory,
  type FormatInfo,
} from './formats';
import { convertImageTarget, convertMediaWithFfmpeg } from './media';
import { pdfToBlocks, pdfToImages } from './pdf-reader';
import {
  dataToRows,
  dumpYaml,
  getXlsxSheetNames,
  parseDelimited,
  parseYaml,
  readXlsxSheets,
  rowsToJsonObjects,
  serializeDelimited,
  sheetsToDocBlocks,
  writeXlsxBytes,
  type TableSheet,
} from './tabular';

export {
  detectFormat,
  getFormatInfo,
  getTargetFormats,
  getXlsxSheetNames,
  TARGET_FORMATS,
  type FileFormat,
  type FormatCategory,
  type FormatInfo,
};

export type ConversionFidelity = 'exact' | 'editable';

export function defaultFidelityFor(
  source: FileFormat,
  target: FileFormat,
): ConversionFidelity {
  if (source === 'pdf' && (target === 'docx' || target === 'xlsx')) return 'editable';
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

async function renderBlocksToTarget(
  blocks: DocBlock[],
  file: File,
  source: FileFormat,
  target: FileFormat,
  options: { fidelity?: ConversionFidelity; signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<EngineResult> {
  const { fidelity = 'exact', signal, onProgress } = options;
  const title = fileStem(file.name);
  switch (target) {
    case 'pdf': {
      const hasWideTable = blocks.some(
        (b) => b.type === 'table' && b.rows.some((r) => r.length > 5),
      );
      if (
        fidelity === 'exact' &&
        typeof document !== 'undefined' &&
        (source === 'md' ||
          source === 'html' ||
          source === 'xlsx' ||
          source === 'csv' ||
          source === 'tsv')
      ) {
        const { htmlStringToExactPdf } = await import('./visual-render');
        const html = blocksToHtml(blocks, title);
        const bytes = await htmlStringToExactPdf(html, {
          landscape: hasWideTable,
          signal,
          onProgress,
        });
        return makeBlobResult(file, source, target, bytes, `${source.toUpperCase()} → PDF (1:1)`);
      }
      return makeBlobResult(file, source, target, await blocksToPdf(blocks, { signal }));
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

  if (target === 'docx') {
    if (fidelity === 'exact' && typeof document !== 'undefined') {
      const { pdfToExactDocx } = await import('./visual-render');
      const bytes = await pdfToExactDocx(buffer, { signal, onProgress });
      return makeBlobResult(file, 'pdf', 'docx', bytes, 'PDF → DOCX (Snapshot)');
    }
    const { pdfToEditableDocx } = await import('./pdf-layout-docx');
    const bytes = await pdfToEditableDocx(buffer, { ocr, signal, onProgress });
    return makeBlobResult(file, 'pdf', 'docx', bytes, 'PDF → DOCX (Editable)');
  }

  if (target === 'html' && fidelity === 'exact' && typeof document !== 'undefined') {
    const { pdfToExactHtml } = await import('./visual-render');
    const html = await pdfToExactHtml(buffer, fileStem(file.name), { signal, onProgress });
    return makeBlobResult(file, 'pdf', 'html', html, 'PDF → HTML (1:1)');
  }

  const blocks = await pdfToBlocks(buffer, { ocr, signal, onProgress });
  onProgress?.(0.92, 'process');
  const result = await renderBlocksToTarget(blocks, file, 'pdf', target, { fidelity, signal });
  onProgress?.(1, 'process');
  return result;
}

async function convertDocxSource(
  file: File,
  target: FileFormat,
  options: ConvertOptions,
): Promise<EngineResult> {
  const { fidelity = 'exact', signal, onProgress } = options;
  onProgress?.(0.15, 'process');
  const buffer = await file.arrayBuffer();
  throwIfAborted(signal);

  if (target === 'pdf' && fidelity === 'exact' && typeof document !== 'undefined') {
    try {
      const { docxBufferToExactPdf } = await import('./visual-render');
      const bytes = await docxBufferToExactPdf(buffer, { signal, onProgress });
      return makeBlobResult(file, 'docx', 'pdf', bytes, 'DOCX → PDF (1:1)');
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      // Fall back to structured HTML -> PDF if docx-preview/domToCanvas fails
    }
  }

  const html = await docxToHtml(buffer);
  throwIfAborted(signal);
  onProgress?.(0.55, 'process');

  const blocks = htmlToBlocks(html);
  const result = await renderBlocksToTarget(blocks, file, 'docx', target, { fidelity, signal });
  onProgress?.(1, 'process');
  return result;
}

async function convertTabularSource(
  file: File,
  source: 'xlsx' | 'csv' | 'tsv' | 'json' | 'yaml',
  target: FileFormat,
  options: ConvertOptions,
): Promise<EngineResult> {
  const { fidelity = 'exact', sheetName, signal, onProgress } = options;
  onProgress?.(0.15, 'process');

  let rawData: unknown;
  let sheets: TableSheet[] = [];

  if (source === 'xlsx') {
    const buffer = await file.arrayBuffer();
    throwIfAborted(signal);
    sheets = await readXlsxSheets(buffer, sheetName);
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

  const blocks = sheetsToDocBlocks(sheets);
  const res = await renderBlocksToTarget(blocks, file, source, target, {
    fidelity,
    signal,
    onProgress,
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
  const { fidelity = 'exact', signal, onProgress } = options;
  onProgress?.(0.15, 'process');
  const text = await file.text();
  throwIfAborted(signal);

  if (
    source === 'html' &&
    target === 'pdf' &&
    fidelity === 'exact' &&
    typeof document !== 'undefined' &&
    /<[a-z][\s\S]*>/i.test(text)
  ) {
    const { htmlStringToExactPdf } = await import('./visual-render');
    const bytes = await htmlStringToExactPdf(text, { signal, onProgress });
    return makeBlobResult(file, 'html', 'pdf', bytes, 'HTML → PDF (1:1)');
  }

  let blocks: DocBlock[];
  if (source === 'md') {
    const renderedHtml = await marked.parse(text, { gfm: true, breaks: false, async: true });
    blocks = htmlToBlocks(renderedHtml);
  } else if (source === 'html') {
    blocks = htmlToBlocks(text);
  } else {
    blocks = textToBlocks(text);
  }

  onProgress?.(0.55, 'process');
  const res = await renderBlocksToTarget(blocks, file, source, target, {
    fidelity,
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
      `Unsupported file format for "${file.name}". Drop a PDF, Word (.docx), Excel (.xlsx), CSV, JSON, YAML, Markdown, HTML, TXT, image, audio, or video file.`,
    );
  }

  const allowedTargets = TARGET_FORMATS[source];
  if (!allowedTargets.includes(target)) {
    throw new Error(
      `Converting ${source.toUpperCase()} to ${target.toUpperCase()} is not supported.`,
    );
  }

  if (source === 'pdf') {
    return convertPdfSource(file, target, options);
  }
  if (source === 'docx') {
    return convertDocxSource(file, target, options);
  }
  if (
    source === 'xlsx' ||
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
