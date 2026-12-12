import {
  PDFArray,
  PDFDocument,
  PDFName,
  PDFString,
  rgb,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from 'pdf-lib';
import { throwIfAborted, type ProgressCallback } from '../types';
import type {
  BorderEdge,
  DocumentSection,
  StyledDocument,
  StyledParagraphBlock,
  StyledRun,
  StyledTableBlock,
  StyledTableCell,
  TextAlign,
} from './document-ir';
import { PdfFontPack, type CjkFontResolver } from './pdf-font-pack';

interface RenderToken {
  text: string;
  font: PDFFont;
  fontSize: number;
  width: number;
  isSpace: boolean;
  isNewline: boolean;
  colorRgb: ReturnType<typeof rgb>;
  backgroundRgb?: ReturnType<typeof rgb>;
  underline?: boolean;
  strike?: boolean;
  href?: string;
  yShift: number;
}

interface WrappedLine {
  tokens: RenderToken[];
  textWidth: number;
  spaceCount: number;
  maxFontSize: number;
  endsWithNewline: boolean;
}

const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

function parseHexRgb(hex: string | undefined, fallback: [number, number, number]): ReturnType<typeof rgb> {
  if (!hex) return rgb(fallback[0], fallback[1], fallback[2]);
  const clean = hex.replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return rgb(fallback[0], fallback[1], fallback[2]);
  return rgb(
    Number.parseInt(clean.slice(0, 2), 16) / 255,
    Number.parseInt(clean.slice(2, 4), 16) / 255,
    Number.parseInt(clean.slice(4, 6), 16) / 255,
  );
}

function addLinkAnnotation(
  pdfDoc: PDFDocument,
  page: PDFPage,
  rect: [number, number, number, number],
  href: string,
): void {
  const annot = pdfDoc.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: rect,
    Border: [0, 0, 0],
    A: {
      Type: 'Action',
      S: 'URI',
      URI: PDFString.of(href),
    },
  });
  const ref = pdfDoc.context.register(annot);
  const existing = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
  if (existing) {
    existing.push(ref);
  } else {
    page.node.set(PDFName.of('Annots'), pdfDoc.context.obj([ref]));
  }
}

async function tokenizeRuns(
  runs: StyledRun[],
  fontPack: PdfFontPack,
  defaultSizePt: number,
  scale = 1,
  pageVars?: { page: number; numPages: number },
): Promise<RenderToken[]> {
  const tokens: RenderToken[] = [];

  for (const run of runs) {
    let raw = run.text;
    if (pageVars) {
      raw = raw
        .replace(/\{PAGE\}/g, String(pageVars.page))
        .replace(/\{NUMPAGES\}/g, String(pageVars.numPages));
    }
    const baseSize = (run.fontSizePt ?? defaultSizePt) * scale;
    const isSubOrSuper = run.script === 'super' || run.script === 'sub';
    const fontSize = Math.max(5.5, isSubOrSuper ? baseSize * 0.7 : baseSize);
    const yShift =
      run.script === 'super'
        ? baseSize * 0.32
        : run.script === 'sub'
          ? -baseSize * 0.16
          : 0;

    const { font, text } = await fontPack.resolveFontAndText(raw, {
      bold: run.bold,
      italic: run.italic,
      code: run.code,
      fontFamily: run.fontFamily,
    });
    const colorRgb = parseHexRgb(
      run.colorHex ?? (run.href ? '2563EB' : undefined),
      [0.09, 0.11, 0.15],
    );
    const backgroundRgb = run.backgroundHex ? parseHexRgb(run.backgroundHex, [1, 1, 0.8]) : undefined;
    const parts = text.split(/(\n|[ \t]+)/);

    for (const part of parts) {
      if (!part) continue;
      if (part === '\n') {
        tokens.push({
          text: '',
          font,
          fontSize,
          width: 0,
          isSpace: false,
          isNewline: true,
          colorRgb,
          yShift: 0,
        });
        continue;
      }
      const isSpace = /^[ \t]+$/.test(part);
      const normalized = isSpace ? ' ' : part;
      const width = font.widthOfTextAtSize(normalized, fontSize);
      tokens.push({
        text: normalized,
        font,
        fontSize,
        width,
        isSpace,
        isNewline: false,
        colorRgb,
        backgroundRgb,
        underline: run.underline ?? Boolean(run.href),
        strike: run.strike,
        href: run.href,
        yShift,
      });
    }
  }
  return tokens;
}

function splitLongToken(token: RenderToken, maxWidth: number): RenderToken[] {
  if (token.width <= maxWidth || token.text.length <= 1) return [token];
  const chunks: RenderToken[] = [];
  let acc = '';
  for (const ch of token.text) {
    const w = token.font.widthOfTextAtSize(acc + ch, token.fontSize);
    if (w > maxWidth && acc) {
      chunks.push({ ...token, text: acc, width: token.font.widthOfTextAtSize(acc, token.fontSize) });
      acc = ch;
    } else {
      acc += ch;
    }
  }
  if (acc) {
    chunks.push({ ...token, text: acc, width: token.font.widthOfTextAtSize(acc, token.fontSize) });
  }
  return chunks;
}

function wrapTokens(tokens: RenderToken[], maxWidth: number): WrappedLine[] {
  const safeMax = Math.max(16, maxWidth);
  const lines: WrappedLine[] = [];
  let cur: RenderToken[] = [];
  let curW = 0;

  const pushLine = (endsWithNewline: boolean) => {
    while (cur.length > 0 && cur[cur.length - 1].isSpace) {
      curW -= cur.pop()!.width;
    }
    const maxFontSize = cur.reduce((m, t) => Math.max(m, t.fontSize), 9);
    const spaceCount = cur.filter((t) => t.isSpace).length;
    lines.push({
      tokens: cur,
      textWidth: Math.max(0, curW),
      spaceCount,
      maxFontSize,
      endsWithNewline,
    });
    cur = [];
    curW = 0;
  };

  for (const rawTok of tokens) {
    if (rawTok.isNewline) {
      pushLine(true);
      continue;
    }
    if (rawTok.isSpace && cur.length === 0) continue;

    const pieces =
      !rawTok.isSpace && rawTok.width > safeMax ? splitLongToken(rawTok, safeMax) : [rawTok];

    for (const tok of pieces) {
      if (tok.isSpace && cur.length === 0) continue;
      if (!tok.isSpace && cur.length > 0 && curW + tok.width > safeMax) {
        pushLine(false);
      }
      cur.push(tok);
      curW += tok.width;
    }
  }

  if (cur.length > 0 || lines.length === 0) {
    pushLine(true);
  }
  return lines;
}

function drawWrappedLine(
  pdfDoc: PDFDocument,
  page: PDFPage,
  line: WrappedLine,
  boxX: number,
  boxWidth: number,
  baselineY: number,
  align: TextAlign,
  isLastLine: boolean,
): void {
  let startX = boxX;
  let extraPerSpace = 0;

  if (align === 'center') {
    startX = boxX + Math.max(0, (boxWidth - line.textWidth) / 2);
  } else if (align === 'right') {
    startX = boxX + Math.max(0, boxWidth - line.textWidth);
  } else if (
    align === 'justify' &&
    !isLastLine &&
    !line.endsWithNewline &&
    line.spaceCount >= 2 &&
    line.textWidth > boxWidth * 0.58
  ) {
    const slack = boxWidth - line.textWidth;
    if (slack > 0 && slack <= boxWidth * 0.35) {
      extraPerSpace = slack / line.spaceCount;
    }
  }

  let cursorX = startX;
  for (const tok of line.tokens) {
    const advance = tok.width + (tok.isSpace ? extraPerSpace : 0);
    if (!tok.isSpace && tok.text) {
      if (tok.backgroundRgb) {
        page.drawRectangle({
          x: cursorX,
          y: baselineY - tok.fontSize * 0.2,
          width: tok.width,
          height: tok.fontSize * 1.15,
          color: tok.backgroundRgb,
        });
      }
      const drawY = baselineY + tok.yShift;
      page.drawText(tok.text, {
        x: cursorX,
        y: drawY,
        size: tok.fontSize,
        font: tok.font,
        color: tok.colorRgb,
      });
      if (tok.underline) {
        page.drawLine({
          start: { x: cursorX, y: drawY - tok.fontSize * 0.14 },
          end: { x: cursorX + tok.width, y: drawY - tok.fontSize * 0.14 },
          thickness: Math.max(0.5, tok.fontSize * 0.06),
          color: tok.colorRgb,
        });
      }
      if (tok.strike) {
        page.drawLine({
          start: { x: cursorX, y: drawY + tok.fontSize * 0.28 },
          end: { x: cursorX + tok.width, y: drawY + tok.fontSize * 0.28 },
          thickness: Math.max(0.5, tok.fontSize * 0.06),
          color: tok.colorRgb,
        });
      }
      if (tok.href) {
        addLinkAnnotation(
          pdfDoc,
          page,
          [cursorX, drawY - 2, cursorX + tok.width, drawY + tok.fontSize],
          tok.href,
        );
      }
    }
    cursorX += advance;
  }
}

interface LayoutCursor {
  pages: PDFPage[];
  page: PDFPage;
  colIdx: number;
  cursorY: number;
  colCount: 1 | 2;
  colWidth: number;
  colGap: number;
  margins: DocumentSection['marginsPt'];
  pageW: number;
  pageH: number;
}

function createSectionCursor(pdfDoc: PDFDocument, sec: DocumentSection): LayoutCursor {
  const page = pdfDoc.addPage([sec.pageWidthPt, sec.pageHeightPt]);
  const colCount = sec.columns?.count ?? 1;
  const colGap = sec.columns?.gapPt ?? 18;
  const usableW = Math.max(80, sec.pageWidthPt - sec.marginsPt.left - sec.marginsPt.right);
  const colWidth = colCount === 2 ? Math.max(60, (usableW - colGap) / 2) : usableW;
  return {
    pages: [page],
    page,
    colIdx: 0,
    cursorY: sec.pageHeightPt - sec.marginsPt.top,
    colCount,
    colWidth,
    colGap,
    margins: sec.marginsPt,
    pageW: sec.pageWidthPt,
    pageH: sec.pageHeightPt,
  };
}

function advanceColumnOrPage(pdfDoc: PDFDocument, cur: LayoutCursor): void {
  if (cur.colCount === 2 && cur.colIdx === 0) {
    cur.colIdx = 1;
    cur.cursorY = cur.pageH - cur.margins.top;
    return;
  }
  const page = pdfDoc.addPage([cur.pageW, cur.pageH]);
  cur.pages.push(page);
  cur.page = page;
  cur.colIdx = 0;
  cur.cursorY = cur.pageH - cur.margins.top;
}

function columnLeftX(cur: LayoutCursor): number {
  return cur.margins.left + cur.colIdx * (cur.colWidth + cur.colGap);
}

function ensureVerticalSpace(pdfDoc: PDFDocument, cur: LayoutCursor, neededPt: number): void {
  if (cur.cursorY - neededPt < cur.margins.bottom) {
    advanceColumnOrPage(pdfDoc, cur);
  }
}

interface PreparedCell {
  cell: StyledTableCell;
  paragraphs: Array<{ lines: WrappedLine[]; align: TextAlign; lineHeight: number }>;
  contentHeight: number;
}

async function prepareTableCells(
  table: StyledTableBlock,
  colWidths: number[],
  fontPack: PdfFontPack,
  scale: number,
): Promise<PreparedCell[][]> {
  const padScale = Math.max(0.55, scale);
  const preparedRows: PreparedCell[][] = [];

  for (const row of table.rows) {
    const rowCells: PreparedCell[] = [];
    for (const cell of row.cells) {
      const spanW = colWidths.slice(cell.col, cell.col + cell.colSpan).reduce((s, w) => s + w, 0);
      const padL = (cell.paddingPt?.left ?? 4) * padScale;
      const padR = (cell.paddingPt?.right ?? 4) * padScale;
      const padT = (cell.paddingPt?.top ?? 3) * padScale;
      const padB = (cell.paddingPt?.bottom ?? 3) * padScale;
      const innerW = Math.max(8, spanW - padL - padR);

      const paraOut: Array<{ lines: WrappedLine[]; align: TextAlign; lineHeight: number }> = [];
      let contentH = padT + padB;

      for (const p of cell.paragraphs) {
        const tokens = await tokenizeRuns(p.runs, fontPack, 9.5, scale);
        const lines = wrapTokens(tokens, innerW);
        const maxFs = lines.reduce((m, l) => Math.max(m, l.maxFontSize), 8 * scale);
        const lh = maxFs * 1.32;
        paraOut.push({ lines, align: p.align ?? cell.align ?? 'left', lineHeight: lh });
        contentH += Math.max(1, lines.length) * lh;
      }

      rowCells.push({ cell, paragraphs: paraOut, contentHeight: Math.max(contentH, 14 * scale) });
    }
    preparedRows.push(rowCells);
  }
  return preparedRows;
}

function computeRowHeights(
  table: StyledTableBlock,
  preparedRows: PreparedCell[][],
  scale: number,
): number[] {
  const rowCount = preparedRows.length;
  const heights = preparedRows.map((cells, rIdx) => {
    const minH = (table.rows[rIdx]?.minHeightPt ?? 0) * scale;
    const singleMax = cells
      .filter((c) => c.cell.rowSpan === 1)
      .reduce((m, c) => Math.max(m, c.contentHeight), 14 * scale);
    return Math.max(minH, singleMax);
  });

  for (let r = 0; r < rowCount; r++) {
    for (const pc of preparedRows[r]) {
      if (pc.cell.rowSpan <= 1) continue;
      const endR = Math.min(rowCount, r + pc.cell.rowSpan);
      let spanSum = 0;
      for (let rr = r; rr < endR; rr++) spanSum += heights[rr];
      if (pc.contentHeight > spanSum) {
        const extra = (pc.contentHeight - spanSum) / Math.max(1, endR - r);
        for (let rr = r; rr < endR; rr++) heights[rr] += extra;
      }
    }
  }
  return heights;
}

function drawBorderEdge(
  page: PDFPage,
  edge: BorderEdge,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  scale: number,
): void {
  if (edge.style !== 'solid' || edge.widthPt <= 0) return;
  page.drawLine({
    start: { x: x0, y: y0 },
    end: { x: x1, y: y1 },
    thickness: Math.max(0.35, edge.widthPt * scale),
    color: parseHexRgb(edge.colorHex, [0.75, 0.78, 0.82]),
  });
}

async function renderTableBand(
  pdfDoc: PDFDocument,
  cur: LayoutCursor,
  table: StyledTableBlock,
  bandCols: number[],
  bandWidths: number[],
  preparedRows: PreparedCell[][],
  rowHeights: number[],
  scale: number,
  startX: number,
  signal?: AbortSignal,
): Promise<void> {
  const colSet = new Set(bandCols);
  const colPositions: number[] = [];
  let accX = startX;
  for (const w of bandWidths) {
    colPositions.push(accX);
    accX += w;
  }
  const colToBandIdx = new Map<number, number>();
  bandCols.forEach((origCol, bIdx) => colToBandIdx.set(origCol, bIdx));

  const repeatCount = clamp(table.repeatHeaderRows ?? 0, 0, Math.min(3, preparedRows.length));
  const padScale = Math.max(0.55, scale);

  const drawRow = (rIdx: number, topY: number) => {
    const rowH = rowHeights[rIdx];
    for (const pc of preparedRows[rIdx]) {
      const c = pc.cell;
      if (!colSet.has(c.col)) continue;
      const bStart = colToBandIdx.get(c.col)!;
      let spanW = 0;
      for (let dc = 0; dc < c.colSpan; dc++) {
        const bi = colToBandIdx.get(c.col + dc);
        if (bi !== undefined) spanW += bandWidths[bi];
      }
      if (spanW <= 0) continue;

      let totalCellH = 0;
      const maxSpanR = Math.min(rowHeights.length, rIdx + c.rowSpan);
      for (let rr = rIdx; rr < maxSpanR; rr++) totalCellH += rowHeights[rr];

      const x0 = colPositions[bStart];
      const yBottom = topY - totalCellH;

      if (c.fillHex) {
        cur.page.drawRectangle({
          x: x0,
          y: yBottom,
          width: spanW,
          height: totalCellH,
          color: parseHexRgb(c.fillHex, [1, 1, 1]),
        });
      }

      const padT = (c.paddingPt?.top ?? 3) * padScale;
      const padB = (c.paddingPt?.bottom ?? 3) * padScale;
      const padL = (c.paddingPt?.left ?? 4) * padScale;
      const padR = (c.paddingPt?.right ?? 4) * padScale;
      const totalTextH = pc.paragraphs.reduce(
        (sum, p) => sum + p.lines.length * p.lineHeight,
        0,
      );
      let textTopY = topY - padT;
      if (c.vAlign === 'middle') {
        textTopY = topY - Math.max(padT, (totalCellH - totalTextH) / 2);
      } else if (c.vAlign === 'bottom') {
        textTopY = yBottom + padB + totalTextH;
      }

      let py = textTopY;
      for (const p of pc.paragraphs) {
        for (let lIdx = 0; lIdx < p.lines.length; lIdx++) {
          const line = p.lines[lIdx];
          const baselineY = py - line.maxFontSize;
          if (baselineY >= yBottom - 2) {
            drawWrappedLine(
              pdfDoc,
              cur.page,
              line,
              x0 + padL,
              Math.max(8, spanW - padL - padR),
              baselineY,
              p.align,
              lIdx === p.lines.length - 1,
            );
          }
          py -= p.lineHeight;
        }
      }

      drawBorderEdge(cur.page, c.borders.top, x0, topY, x0 + spanW, topY, scale);
      drawBorderEdge(cur.page, c.borders.bottom, x0, yBottom, x0 + spanW, yBottom, scale);
      drawBorderEdge(cur.page, c.borders.left, x0, yBottom, x0, topY, scale);
      drawBorderEdge(cur.page, c.borders.right, x0 + spanW, yBottom, x0 + spanW, topY, scale);
    }
    return topY - rowH;
  };

  let r = 0;
  while (r < preparedRows.length) {
    throwIfAborted(signal);
    const maxSpanInRow = preparedRows[r].reduce((m, pc) => Math.max(m, pc.cell.rowSpan), 1);
    const groupEnd = Math.min(preparedRows.length, r + maxSpanInRow);
    let groupH = 0;
    for (let rr = r; rr < groupEnd; rr++) groupH += rowHeights[rr];

    if (cur.cursorY - groupH < cur.margins.bottom) {
      advanceColumnOrPage(pdfDoc, cur);
      if (r >= repeatCount && repeatCount > 0) {
        for (let hr = 0; hr < repeatCount; hr++) {
          if (cur.cursorY - rowHeights[hr] < cur.margins.bottom) break;
          cur.cursorY = drawRow(hr, cur.cursorY);
        }
      }
    }

    for (let rr = r; rr < groupEnd; rr++) {
      cur.cursorY = drawRow(rr, cur.cursorY);
    }
    r = groupEnd;
  }
}

async function renderTableBlock(
  pdfDoc: PDFDocument,
  cur: LayoutCursor,
  table: StyledTableBlock,
  fontPack: PdfFontPack,
  signal?: AbortSignal,
): Promise<void> {
  if (table.rows.length === 0 || table.colWidthsPt.length === 0) return;

  const indent = Math.min(cur.colWidth * 0.4, table.indentLeftPt ?? 0);
  const availW = Math.max(60, cur.colWidth - indent);
  const naturalW = table.colWidthsPt.reduce((s, w) => s + w, 0) || availW;
  const rawScale = availW / naturalW;
  const startX = columnLeftX(cur) + indent;

  if (rawScale >= 0.52 || table.fitToPageWidth === 'always' || table.colWidthsPt.length <= 2) {
    const scale = Math.min(1, rawScale);
    const colWidths = table.colWidthsPt.map((w) => w * scale);
    const prepared = await prepareTableCells(table, colWidths, fontPack, scale);
    const rowHeights = computeRowHeights(table, prepared, scale);
    await renderTableBand(
      pdfDoc,
      cur,
      table,
      table.colWidthsPt.map((_, i) => i),
      colWidths,
      prepared,
      rowHeights,
      scale,
      startX,
      signal,
    );
    cur.cursorY -= table.spaceAfterPt ?? 8;
    return;
  }

  // Split ultra-wide tables cleanly along column boundaries, repeating frozen columns
  const frozenCount = clamp(table.frozenCols ?? 1, 0, Math.min(2, table.colWidthsPt.length - 1));
  const frozenCols = Array.from({ length: frozenCount }, (_, i) => i);
  const bands: number[][] = [];
  let c = frozenCount;
  while (c < table.colWidthsPt.length) {
    const band = [...frozenCols];
    let bandW = frozenCols.reduce((s, fi) => s + table.colWidthsPt[fi], 0);
    while (c < table.colWidthsPt.length) {
      const nextW = table.colWidthsPt[c];
      if (band.length > frozenCols.length && (bandW + nextW) * 0.6 > availW) break;
      band.push(c);
      bandW += nextW;
      c += 1;
    }
    bands.push(band);
  }

  for (let bIdx = 0; bIdx < bands.length; bIdx++) {
    if (bIdx > 0) advanceColumnOrPage(pdfDoc, cur);
    const bandCols = bands[bIdx];
    const bandNaturalW = bandCols.reduce((s, idx) => s + table.colWidthsPt[idx], 0) || availW;
    const bandScale = Math.min(1, availW / bandNaturalW);
    const bandWidths = bandCols.map((idx) => table.colWidthsPt[idx] * bandScale);
    const fullWidths = table.colWidthsPt.map((w) => w * bandScale);
    const prepared = await prepareTableCells(table, fullWidths, fontPack, bandScale);
    const rowHeights = computeRowHeights(table, prepared, bandScale);
    await renderTableBand(
      pdfDoc,
      cur,
      table,
      bandCols,
      bandWidths,
      prepared,
      rowHeights,
      bandScale,
      startX,
      signal,
    );
  }
  cur.cursorY -= table.spaceAfterPt ?? 8;
}

async function stampHeaderOrFooter(
  pdfDoc: PDFDocument,
  page: PDFPage,
  blocks: StyledParagraphBlock[],
  fontPack: PdfFontPack,
  sec: DocumentSection,
  isHeader: boolean,
  pageNum: number,
  numPages: number,
): Promise<void> {
  const usableW = Math.max(80, sec.pageWidthPt - sec.marginsPt.left - sec.marginsPt.right);
  let y = isHeader
    ? sec.pageHeightPt - Math.max(18, sec.marginsPt.top * 0.45)
    : Math.max(20, sec.marginsPt.bottom * 0.55);

  for (const p of blocks) {
    const tokens = await tokenizeRuns(p.runs, fontPack, 9, 1, { page: pageNum, numPages });
    const lines = wrapTokens(tokens, usableW);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      drawWrappedLine(
        pdfDoc,
        page,
        line,
        sec.marginsPt.left,
        usableW,
        y - line.maxFontSize,
        p.align ?? 'left',
        i === lines.length - 1,
      );
      y -= line.maxFontSize * 1.25;
    }
  }
}

export async function renderStyledDocumentToPdf(
  doc: StyledDocument,
  options: {
    customCjkFontBytes?: CjkFontResolver;
    signal?: AbortSignal;
    onProgress?: ProgressCallback;
  } = {},
): Promise<Uint8Array> {
  const { customCjkFontBytes, signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.15, 'process');

  const pdfDoc = await PDFDocument.create();
  if (doc.title) pdfDoc.setTitle(doc.title);
  const fontPack = await PdfFontPack.create(pdfDoc, customCjkFontBytes);
  const embeddedImages = new Map<Uint8Array, PDFImage>();

  const sections = doc.sections.length > 0 ? doc.sections : [];
  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    throwIfAborted(signal);
    const sec = sections[sIdx];
    const cur = createSectionCursor(pdfDoc, sec);

    for (const block of sec.blocks) {
      throwIfAborted(signal);
      if (block.type === 'pageBreak') {
        if (cur.cursorY < cur.pageH - cur.margins.top - 2 || cur.colIdx > 0) {
          advanceColumnOrPage(pdfDoc, cur);
        }
        continue;
      }

      if (block.type === 'heading' || block.type === 'paragraph') {
        const defaultSize =
          block.type === 'heading'
            ? ({ 1: 20, 2: 16, 3: 14, 4: 12.5, 5: 11.5, 6: 11 }[block.level] ?? 13)
            : 11;
        const indentLeft = block.type === 'paragraph' ? block.indentLeftPt ?? 0 : 0;
        const boxW = Math.max(40, cur.colWidth - indentLeft);
        const tokens = await tokenizeRuns(block.runs, fontPack, defaultSize);
        const lines = wrapTokens(tokens, boxW);
        const lineSpacing = block.type === 'paragraph' ? block.lineSpacing ?? 1.32 : 1.3;

        cur.cursorY -= block.spaceBeforePt ?? (block.type === 'heading' ? 6 : 0);
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i];
          const lh = line.maxFontSize * lineSpacing;
          ensureVerticalSpace(pdfDoc, cur, lh);
          if (block.type === 'paragraph' && block.shadingHex) {
            cur.page.drawRectangle({
              x: columnLeftX(cur) + indentLeft,
              y: cur.cursorY - lh,
              width: boxW,
              height: lh,
              color: parseHexRgb(block.shadingHex, [0.96, 0.96, 0.98]),
            });
          }
          drawWrappedLine(
            pdfDoc,
            cur.page,
            line,
            columnLeftX(cur) + indentLeft,
            boxW,
            cur.cursorY - line.maxFontSize,
            block.align ?? 'left',
            i === lines.length - 1,
          );
          cur.cursorY -= lh;
        }
        cur.cursorY -= block.spaceAfterPt ?? (block.type === 'heading' ? 5 : 4);
        continue;
      }

      if (block.type === 'list') {
        cur.cursorY -= block.spaceBeforePt ?? 2;
        const counters = new Map<number, number>();
        for (const item of block.items) {
          const indent = (item.level + 1) * 18;
          const boxW = Math.max(40, cur.colWidth - indent);
          let marker = item.markerText;
          if (!marker) {
            if (item.ordered) {
              const next = (counters.get(item.level) ?? 0) + 1;
              counters.set(item.level, next);
              marker = `${next}.`;
            } else {
              marker = '•';
            }
          }
          const { font: mFont, text: mText } = await fontPack.resolveFontAndText(marker, {
            bold: item.ordered,
          });
          const tokens = await tokenizeRuns(item.runs, fontPack, 11);
          const lines = wrapTokens(tokens, boxW);
          for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const lh = line.maxFontSize * 1.35;
            ensureVerticalSpace(pdfDoc, cur, lh);
            if (i === 0) {
              cur.page.drawText(mText, {
                x: columnLeftX(cur) + indent - 13,
                y: cur.cursorY - line.maxFontSize,
                size: line.maxFontSize,
                font: mFont,
                color: rgb(0.1, 0.12, 0.16),
              });
            }
            drawWrappedLine(
              pdfDoc,
              cur.page,
              line,
              columnLeftX(cur) + indent,
              boxW,
              cur.cursorY - line.maxFontSize,
              'left',
              i === lines.length - 1,
            );
            cur.cursorY -= lh;
          }
        }
        cur.cursorY -= block.spaceAfterPt ?? 5;
        continue;
      }

      if (block.type === 'code') {
        const fontSize = 9.5;
        const lh = 13.5;
        const pad = 8;
        const tokens = await tokenizeRuns(
          [{ text: block.text, code: true, fontSizePt: fontSize }],
          fontPack,
          fontSize,
        );
        const lines = wrapTokens(tokens, Math.max(40, cur.colWidth - pad * 2));
        for (const line of lines) {
          ensureVerticalSpace(pdfDoc, cur, lh + 2);
          cur.page.drawRectangle({
            x: columnLeftX(cur),
            y: cur.cursorY - lh,
            width: cur.colWidth,
            height: lh,
            color: rgb(0.95, 0.96, 0.97),
          });
          drawWrappedLine(
            pdfDoc,
            cur.page,
            line,
            columnLeftX(cur) + pad,
            cur.colWidth - pad * 2,
            cur.cursorY - fontSize - 1,
            'left',
            true,
          );
          cur.cursorY -= lh;
        }
        cur.cursorY -= 8;
        continue;
      }

      if (block.type === 'image') {
        let embedded = embeddedImages.get(block.bytes);
        if (!embedded) {
          embedded =
            block.mime === 'image/png'
              ? await pdfDoc.embedPng(block.bytes)
              : await pdfDoc.embedJpg(block.bytes);
          embeddedImages.set(block.bytes, embedded);
        }
        const maxH = Math.max(40, cur.pageH - cur.margins.top - cur.margins.bottom);
        const targetW = block.widthPt > 0 ? block.widthPt : embedded.width * 0.75;
        const targetH = block.heightPt > 0 ? block.heightPt : embedded.height * 0.75;
        const scale = Math.min(1, cur.colWidth / targetW, maxH / targetH);
        const drawW = targetW * scale;
        const drawH = targetH * scale;
        ensureVerticalSpace(pdfDoc, cur, drawH);
        let drawX = columnLeftX(cur);
        if (block.align === 'center') drawX += (cur.colWidth - drawW) / 2;
        else if (block.align === 'right') drawX += cur.colWidth - drawW;

        cur.page.drawImage(embedded, {
          x: drawX,
          y: cur.cursorY - drawH,
          width: drawW,
          height: drawH,
        });
        cur.cursorY -= drawH + 8;
        continue;
      }

      if (block.type === 'table') {
        await renderTableBlock(pdfDoc, cur, block, fontPack, signal);
      }
    }

    const totalSecPages = cur.pages.length;
    for (let pIdx = 0; pIdx < totalSecPages; pIdx++) {
      if (sec.header && sec.header.length > 0) {
        await stampHeaderOrFooter(
          pdfDoc,
          cur.pages[pIdx],
          sec.header,
          fontPack,
          sec,
          true,
          pIdx + 1,
          totalSecPages,
        );
      }
      if (sec.footer && sec.footer.length > 0) {
        await stampHeaderOrFooter(
          pdfDoc,
          cur.pages[pIdx],
          sec.footer,
          fontPack,
          sec,
          false,
          pIdx + 1,
          totalSecPages,
        );
      }
    }
    onProgress?.(0.15 + ((sIdx + 1) / sections.length) * 0.8, 'process');
  }

  if (pdfDoc.getPageCount() === 0) {
    pdfDoc.addPage([595.28, 841.89]);
  }
  throwIfAborted(signal);
  const outBytes = await pdfDoc.save();
  onProgress?.(1, 'process');
  return outBytes;
}
