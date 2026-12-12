import { zip } from 'fflate';
import { replaceExt } from '@/lib/file-utils';
import { throwIfAborted, type EngineResult, type ProgressCallback } from '../types';
import type { DocBlock, InlineRun } from './blocks';
import { loadPdfJs, openPdfDocument } from './pdfjs-loader';

export { loadPdfJs };

export type DocFontFamily = string;
export type PdfPointNormalizer = (x: number, y: number) => { x: number; y: number };

export interface PositionedSpan {
  text: string;
  x: number;
  y: number;
  height: number;
  width: number;
  bold: boolean;
  italic: boolean;
  underline?: boolean;
  strike?: boolean;
  fontFamily: DocFontFamily;
  colorHex?: string;
  href?: string;
}

export interface LineCell {
  x: number;
  endX: number;
  text: string;
  runs: InlineRun[];
  height: number;
  fontFamily: DocFontFamily;
}

export interface TextLine {
  y: number;
  height: number;
  startX: number;
  endX: number;
  text: string;
  runs: InlineRun[];
  cells: LineCell[];
  fontFamily: DocFontFamily;
}

export function createPdfPointNormalizer(
  view: readonly number[] | undefined,
  rotate = 0,
): PdfPointNormalizer {
  const vx0 = view?.[0] ?? 0;
  const vy0 = view?.[1] ?? 0;
  const vx1 = view?.[2] ?? 595.28;
  const vy1 = view?.[3] ?? 841.89;
  const normRot = ((rotate % 360) + 360) % 360;

  return (rawX: number, rawY: number) => {
    if (normRot === 90) {
      return { x: rawY - vy0, y: vx1 - rawX };
    }
    if (normRot === 180) {
      return { x: vx1 - rawX, y: vy1 - rawY };
    }
    if (normRot === 270) {
      return { x: vy1 - rawY, y: rawX - vx0 };
    }
    return { x: rawX - vx0, y: rawY - vy0 };
  };
}

function appendRun(
  runs: InlineRun[],
  text: string,
  bold: boolean,
  italic: boolean,
  colorHex?: string,
  extra?: {
    underline?: boolean;
    strike?: boolean;
    fontFamily?: string;
    fontSizePt?: number;
    href?: string;
  },
): void {
  if (!text) return;
  const prev = runs[runs.length - 1];
  const roundedSize = extra?.fontSizePt ? Math.round(extra.fontSizePt * 2) / 2 : undefined;
  if (
    prev &&
    !!prev.bold === bold &&
    !!prev.italic === italic &&
    !!prev.underline === !!extra?.underline &&
    !!prev.strike === !!extra?.strike &&
    (prev.colorHex ?? undefined) === (colorHex ?? undefined) &&
    (prev.fontFamily ?? undefined) === (extra?.fontFamily ?? undefined) &&
    (prev.fontSizePt ?? undefined) === roundedSize &&
    (prev.href ?? undefined) === (extra?.href ?? undefined)
  ) {
    prev.text += text;
  } else {
    runs.push({
      text,
      ...(bold ? { bold: true } : {}),
      ...(italic ? { italic: true } : {}),
      ...(extra?.underline ? { underline: true } : {}),
      ...(extra?.strike ? { strike: true } : {}),
      ...(extra?.fontFamily ? { fontFamily: extra.fontFamily } : {}),
      ...(roundedSize ? { fontSizePt: roundedSize } : {}),
      ...(colorHex ? { colorHex } : {}),
      ...(extra?.href ? { href: extra.href } : {}),
    });
  }
}

const FONT_FAMILY_MAP: ReadonlyArray<readonly [RegExp, string]> = [
  [/arial/i, 'Arial'],
  [/helvetica/i, 'Helvetica'],
  [/times/i, 'Times New Roman'],
  [/georgia/i, 'Georgia'],
  [/garamond/i, 'Garamond'],
  [/cambria/i, 'Cambria'],
  [/calibri/i, 'Calibri'],
  [/verdana/i, 'Verdana'],
  [/tahoma/i, 'Tahoma'],
  [/trebuchet/i, 'Trebuchet MS'],
  [/consolas/i, 'Consolas'],
  [/courier|mono|menlo/i, 'Courier New'],
];

export function detectFontStyle(
  fontName: string | undefined,
  styles: Record<string, { fontFamily?: string }> | undefined,
): { bold: boolean; italic: boolean; fontFamily: DocFontFamily } {
  const familyStr = fontName && styles?.[fontName]?.fontFamily ? styles[fontName].fontFamily : '';
  const strippedFont = (fontName ?? '').replace(/^[A-Z]{6}\+/, '');
  const raw = `${strippedFont} ${familyStr}`;

  let fontFamily = 'Calibri';
  const matched = FONT_FAMILY_MAP.find(([pattern]) => pattern.test(raw));
  if (matched) {
    fontFamily = matched[1];
  } else if (/serif/i.test(raw) && !/sans/i.test(raw)) {
    fontFamily = 'Times New Roman';
  }

  return {
    bold: /bold|black|heavy|demi|semibold|medi/i.test(raw),
    italic: /italic|oblique/i.test(raw),
    fontFamily,
  };
}

export function extractSpansFromTextContent(
  textContent: {
    items: unknown[];
    styles?: Record<string, { fontFamily?: string }>;
  },
  normalizer?: PdfPointNormalizer,
): PositionedSpan[] {
  const spans: PositionedSpan[] = [];
  const styles = textContent.styles;

  for (const raw of textContent.items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as {
      str?: string;
      transform?: number[];
      width?: number;
      height?: number;
      fontName?: string;
    };
    if (typeof item.str !== 'string' || !item.transform) continue;
    const text = item.str;
    // Skip synthetic whitespace-only items emitted by pdfjs between distant columns
    if (!text.trim()) continue;

    const rawX = item.transform[4] ?? 0;
    const rawY = item.transform[5] ?? 0;
    const height = Math.max(
      6,
      Math.abs(item.height || Math.hypot(item.transform[2] ?? 0, item.transform[3] ?? 0) || 11),
    );
    const rawW = Math.max(0, item.width ?? 0);
    const { bold, italic, fontFamily } = detectFontStyle(item.fontName, styles);

    let x = rawX;
    let y = rawY;
    let width = rawW;
    if (normalizer) {
      const a = item.transform[0] ?? 1;
      const b = item.transform[1] ?? 0;
      const dirLen = Math.hypot(a, b) || 1;
      const endRawX = rawX + (a / dirLen) * rawW;
      const endRawY = rawY + (b / dirLen) * rawW;
      const p0 = normalizer(rawX, rawY);
      const p1 = normalizer(endRawX, endRawY);
      x = Math.min(p0.x, p1.x);
      y = p0.y;
      width = Math.max(0, Math.abs(p1.x - p0.x) || rawW);
    }

    spans.push({ text, x, y, height, width, bold, italic, fontFamily });
  }

  return spans;
}

export function groupItemsIntoLines(spansInput: PositionedSpan[]): TextLine[] {
  if (spansInput.length === 0) return [];
  const spans = [...spansInput];

  // Sort top-to-bottom (descending Y), then left-to-right (ascending X)
  spans.sort((a, b) => {
    if (Math.abs(b.y - a.y) > Math.min(a.height, b.height) * 0.5) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  const groups: PositionedSpan[][] = [];
  for (const span of spans) {
    const lastGroup = groups[groups.length - 1];
    if (!lastGroup) {
      groups.push([span]);
      continue;
    }
    const ref = lastGroup[0];
    if (Math.abs(span.y - ref.y) <= Math.max(ref.height, span.height) * 0.6) {
      lastGroup.push(span);
    } else {
      groups.push([span]);
    }
  }

  const lines: TextLine[] = [];
  for (const group of groups) {
    group.sort((a, b) => a.x - b.x);
    const cells: LineCell[] = [];
    let currentCell: LineCell | null = null;
    let maxHeight = 0;

    for (const span of group) {
      maxHeight = Math.max(maxHeight, span.height);
      const trimmedSpan = span.text.replace(/\s+/g, ' ');
      if (!trimmedSpan.trim() && !currentCell) continue;

      if (!currentCell) {
        currentCell = {
          x: span.x,
          endX: span.x + span.width,
          text: trimmedSpan.trimStart(),
          runs: [],
          height: span.height,
          fontFamily: span.fontFamily,
        };
        appendRun(
          currentCell.runs,
          trimmedSpan.trimStart(),
          span.bold,
          span.italic,
          span.colorHex,
          {
            underline: span.underline,
            strike: span.strike,
            fontFamily: span.fontFamily,
            fontSizePt: span.height,
            href: span.href,
          },
        );
        continue;
      }

      const gap = span.x - currentCell.endX;
      if (gap > span.height * 1.5 && trimmedSpan.trim().length > 0) {
        currentCell.text = currentCell.text.trim();
        if (currentCell.text) cells.push(currentCell);
        currentCell = {
          x: span.x,
          endX: span.x + span.width,
          text: trimmedSpan.trimStart(),
          runs: [],
          height: span.height,
          fontFamily: span.fontFamily,
        };
        appendRun(
          currentCell.runs,
          trimmedSpan.trimStart(),
          span.bold,
          span.italic,
          span.colorHex,
          {
            underline: span.underline,
            strike: span.strike,
            fontFamily: span.fontFamily,
            fontSizePt: span.height,
            href: span.href,
          },
        );
      } else {
        const needsSpace =
          currentCell.text.length > 0 &&
          !currentCell.text.endsWith(' ') &&
          !trimmedSpan.startsWith(' ') &&
          gap > span.height * 0.25;
        const piece = (needsSpace ? ' ' : '') + trimmedSpan;
        currentCell.text += piece;
        appendRun(currentCell.runs, piece, span.bold, span.italic, span.colorHex, {
          underline: span.underline,
          strike: span.strike,
          fontFamily: span.fontFamily,
          fontSizePt: span.height,
          href: span.href,
        });
        currentCell.endX = Math.max(currentCell.endX, span.x + span.width);
        currentCell.height = Math.max(currentCell.height, span.height);
      }
    }

    if (currentCell) {
      currentCell.text = currentCell.text.trim();
      if (currentCell.text) cells.push(currentCell);
    }

    if (cells.length === 0) continue;

    const fullRuns: InlineRun[] = [];
    for (let i = 0; i < cells.length; i++) {
      if (i > 0) appendRun(fullRuns, ' ', false, false);
      for (const r of cells[i].runs) {
        appendRun(fullRuns, r.text, !!r.bold, !!r.italic, r.colorHex, {
          underline: r.underline,
          strike: r.strike,
          fontFamily: r.fontFamily,
          fontSizePt: r.fontSizePt,
          href: r.href,
        });
      }
    }
    const text = cells.map((c) => c.text).join(' ').replace(/\s+/g, ' ').trim();
    if (text) {
      lines.push({
        y: group[0].y,
        height: maxHeight,
        startX: cells[0].x,
        endX: cells[cells.length - 1].endX,
        text,
        runs: fullRuns,
        cells,
        fontFamily: cells[0].fontFamily,
      });
    }
  }

  return lines;
}

export function buildTableRowsFromLines(tableLines: TextLine[]): string[][] {
  const anchors: number[] = [];
  const allCells = tableLines.flatMap((l) => l.cells).sort((a, b) => a.x - b.x);
  for (const cell of allCells) {
    const existing = anchors.find((ax) => Math.abs(ax - cell.x) <= 28);
    if (existing === undefined) {
      anchors.push(cell.x);
    }
  }
  anchors.sort((a, b) => a - b);

  const colCount = Math.max(2, anchors.length);
  return tableLines.map((line) => {
    const row = Array.from({ length: colCount }, () => '');
    for (const cell of line.cells) {
      let bestCol = 0;
      let bestDist = Infinity;
      for (let c = 0; c < anchors.length; c++) {
        const dist = Math.abs(anchors[c] - cell.x);
        if (dist < bestDist) {
          bestDist = dist;
          bestCol = c;
        }
      }
      row[bestCol] = row[bestCol] ? `${row[bestCol]} ${cell.text}` : cell.text;
    }
    return row;
  });
}

export function estimateBodyHeight(lines: TextLine[]): number {
  if (lines.length === 0) return 11;
  // Weight by character count so a short title never outweighs body text
  const buckets = new Map<number, number>();
  for (const line of lines) {
    const rounded = Math.round(line.height * 2) / 2;
    buckets.set(rounded, (buckets.get(rounded) ?? 0) + line.text.length);
  }
  let bestHeight = lines[0].height;
  let bestWeight = -1;
  for (const [h, weight] of buckets) {
    if (weight > bestWeight || (weight === bestWeight && h < bestHeight)) {
      bestWeight = weight;
      bestHeight = h;
    }
  }
  return bestHeight;
}

export async function pdfToBlocks(
  buffer: ArrayBuffer,
  options: { ocr?: boolean; signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<DocBlock[]> {
  const { ocr = true, signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.05, 'process');

  const { doc } = await openPdfDocument(buffer);

  const totalPages = doc.numPages;
  const blocks: DocBlock[] = [];
  let scanCanvas: HTMLCanvasElement | null = null;
  let scanCtx: CanvasRenderingContext2D | null = null;

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      throwIfAborted(signal);
      const page = await doc.getPage(pageNum);
      try {
        const normalizer = createPdfPointNormalizer(page.view, page.rotate);
        const textContent = await page.getTextContent();
        const spans = extractSpansFromTextContent(
          textContent as { items: unknown[]; styles?: Record<string, { fontFamily?: string }> },
          normalizer,
        );
        let lines = groupItemsIntoLines(spans);

        if (lines.length === 0 && typeof document !== 'undefined') {
          // Scanned or image-only PDF page: render once, run local OCR if enabled
          const origViewport = page.getViewport({ scale: 1 });
          const renderScale = 2.0;
          const viewport = page.getViewport({ scale: renderScale });
          if (!scanCanvas) {
            scanCanvas = document.createElement('canvas');
            scanCtx = scanCanvas.getContext('2d');
          }
          if (scanCanvas && scanCtx) {
            scanCanvas.width = Math.max(1, Math.floor(viewport.width));
            scanCanvas.height = Math.max(1, Math.floor(viewport.height));
            scanCtx.fillStyle = '#ffffff';
            scanCtx.fillRect(0, 0, scanCanvas.width, scanCanvas.height);
            await page.render({ canvas: scanCanvas, canvasContext: scanCtx, viewport }).promise;
            throwIfAborted(signal);

            if (ocr) {
              const { ocrCanvasToSpans } = await import('./ocr');
              const ocrSpans = await ocrCanvasToSpans(
                scanCanvas,
                origViewport.height,
                renderScale,
                { signal, onProgress },
              );
              lines = groupItemsIntoLines(ocrSpans);
            }

            if (lines.length === 0) {
              const canvasRef = scanCanvas;
              const jpegBlob = await new Promise<Blob>((resolve, reject) => {
                canvasRef.toBlob(
                  (b) => (b ? resolve(b) : reject(new Error('Failed to render scanned PDF page.'))),
                  'image/jpeg',
                  0.85,
                );
              });
              const bytes = new Uint8Array(await jpegBlob.arrayBuffer());
              blocks.push({
                type: 'image',
                bytes,
                mime: 'image/jpeg',
                width: scanCanvas.width,
                height: scanCanvas.height,
              });
            }
          }
        }

        if (lines.length > 0) {
          const bodyHeight = estimateBodyHeight(lines);
          const minX = Math.min(...lines.map((l) => l.startX));
          const maxX = Math.max(...lines.map((l) => l.endX));
          const spanWidth = Math.max(120, maxX - minX);

          let paragraphRuns: InlineRun[] = [];

          const flushParagraph = () => {
            if (paragraphRuns.length === 0) return;
            blocks.push({ type: 'paragraph', runs: paragraphRuns });
            paragraphRuns = [];
          };

          let i = 0;
          while (i < lines.length) {
            const line = lines[i];

            if (line.height >= bodyHeight * 1.32 && line.text.length <= 160) {
              flushParagraph();
              const level: 1 | 2 = line.height >= bodyHeight * 1.65 ? 1 : 2;
              blocks.push({ type: 'heading', level, text: line.text });
              i += 1;
              continue;
            }

            if (line.cells.length >= 2) {
              // Check for >= 2 consecutive multi-column lines -> table block
              let endIdx = i;
              while (
                endIdx < lines.length &&
                lines[endIdx].cells.length >= 2 &&
                lines[endIdx].height < bodyHeight * 1.32
              ) {
                endIdx += 1;
              }
              if (endIdx - i >= 2) {
                flushParagraph();
                blocks.push({
                  type: 'table',
                  rows: buildTableRowsFromLines(lines.slice(i, endIdx)),
                });
                i = endIdx;
                continue;
              }
            }

            const prev = i > 0 ? lines[i - 1] : null;
            const prevMergedIntoPara =
              paragraphRuns.length > 0 &&
              prev !== null &&
              prev.endX - minX >= spanWidth * 0.75 &&
              prev.y - line.y <= bodyHeight * 1.55;

            if (!prevMergedIntoPara) {
              flushParagraph();
            } else {
              appendRun(paragraphRuns, ' ', false, false);
            }

            for (const r of line.runs) {
              appendRun(paragraphRuns, r.text, !!r.bold, !!r.italic, r.colorHex);
            }
            i += 1;
          }

          flushParagraph();
        }

        if (pageNum < totalPages) {
          blocks.push({ type: 'pageBreak' });
        }
      } finally {
        page.cleanup();
      }

      onProgress?.(0.05 + (pageNum / totalPages) * 0.85, 'process');
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }

  return blocks;
}

export async function pdfToImages(
  file: File,
  format: 'png' | 'jpg' | 'webp',
  options: { signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<EngineResult> {
  const { signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.05, 'process');

  const buffer = await file.arrayBuffer();
  throwIfAborted(signal);

  const { doc } = await openPdfDocument(buffer);

  const mimeMap = {
    png: 'image/png',
    jpg: 'image/jpeg',
    webp: 'image/webp',
  } as const;
  const targetMime = mimeMap[format];
  const ext = `.${format}`;
  const totalPages = doc.numPages;

  if (totalPages === 0) {
    throw new Error('This PDF has no pages to convert.');
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context.');
  }

  const pageBlobs: Blob[] = [];
  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      throwIfAborted(signal);
      const page = await doc.getPage(pageNum);
      try {
        const viewport = page.getViewport({ scale: 2.0 });

        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvas, canvasContext: ctx, viewport }).promise;
        throwIfAborted(signal);

        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Failed to encode PDF page image.'))),
            targetMime,
            0.92,
          );
        });

        pageBlobs.push(blob);
      } finally {
        page.cleanup();
      }
      onProgress?.(0.05 + (pageNum / totalPages) * 0.85, 'process');
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }

  if (pageBlobs.length === 1) {
    onProgress?.(1, 'process');
    return {
      blob: pageBlobs[0],
      filename: replaceExt(file.name, ext),
      originalBytes: file.size,
      outputBytes: pageBlobs[0].size,
      engineLabel: `PDF → ${format.toUpperCase()}`,
    };
  }

  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  for (let i = 0; i < pageBlobs.length; i++) {
    throwIfAborted(signal);
    const bytes = new Uint8Array(await pageBlobs[i].arrayBuffer());
    entries[`page-${i + 1}${ext}`] = [bytes, { level: 0 }];
  }

  const zipped = await new Promise<Uint8Array>((resolve, reject) => {
    zip(entries, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });

  throwIfAborted(signal);
  onProgress?.(1, 'process');

  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  const zipBlob = new Blob([copy.buffer], { type: 'application/zip' });
  const zipName = replaceExt(file.name, '.zip').replace(/\.zip$/i, '-pages.zip');

  return {
    blob: zipBlob,
    filename: zipName,
    originalBytes: file.size,
    outputBytes: zipBlob.size,
    engineLabel: `PDF → ZIP (${pageBlobs.length} pages)`,
  };
}
