import { throwIfAborted, type ProgressCallback } from '../types';
import type { InlineRun } from './blocks';
import type { OcrLanguage, OcrMode } from './options';
import {
  DEFAULT_GRID_BORDER,
  inlineRunsToStyledRuns,
  type DocumentSection,
  type StyledBlock,
  type StyledDocument,
  type StyledListItem,
  type StyledTableCell,
  type StyledTableRow,
  type TextAlign,
} from './document-ir';
import {
  attachHyperlinksToSpans,
  attachTextColors,
  extractPageGeometry,
  extractPageHyperlinks,
  extractTextDecorationsFromLines,
  materializeEmbeddedImages,
  type ExtractedPdfImage,
  type PdfPageGeometry,
} from './pdf-geometry';
import {
  createPdfPointNormalizer,
  estimateBodyHeight,
  extractSpansFromTextContent,
  groupItemsIntoLines,
  type PositionedSpan,
  type TextLine,
} from './pdf-reader';
import { openPdfDocument } from './pdfjs-loader';
import { detectPageTables, type PdfDetectedTable } from './pdf-table-detector';

export type { TextAlign };

export interface PdfTextBlock {
  kind: 'heading' | 'paragraph' | 'listItem';
  y: number;
  bottomY: number;
  sortY: number;
  lines: TextLine[];
  align: TextAlign;
  headingLevel?: 1 | 2;
  ordered?: boolean;
  listLevel?: number;
  indentPt?: number;
  lineSpacingRatio?: number;
}

export type PdfPageSlot =
  | { kind: 'table'; y: number; bottomY: number; sortY: number; table: PdfDetectedTable }
  | { kind: 'text'; y: number; bottomY: number; sortY: number; block: PdfTextBlock }
  | { kind: 'image'; y: number; bottomY: number; sortY: number; image: ExtractedPdfImage };

export interface PdfTwoColumnLayout {
  count: 2;
  spacePt: number;
  topSlots: PdfPageSlot[];
  leftSlots: PdfPageSlot[];
  rightSlots: PdfPageSlot[];
}

export interface PdfPageLayout {
  pageNum: number;
  pageW: number;
  pageH: number;
  marginsPt: { top: number; right: number; bottom: number; left: number };
  headerLine?: TextLine;
  footerLine?: TextLine;
  slots: PdfPageSlot[];
  columnLayout?: PdfTwoColumnLayout;
  fallbackSnapshotJpeg?: Uint8Array;
}

export interface PdfDocumentLayout {
  pages: PdfPageLayout[];
}

interface RawExtractedPage {
  pageNum: number;
  pageW: number;
  pageH: number;
  spans: PositionedSpan[];
  geometry: PdfPageGeometry;
  extractedImages: ExtractedPdfImage[];
  columnSplitXPt?: number;
  gutterWidthPt?: number;
  topBannerBottomYPt?: number;
  fallbackSnapshotJpeg?: Uint8Array;
}

const UNORDERED_LIST_RE = /^(?:[•◦▪▫●○■□–—-]\s+|\*\s+)(.+)$/;
const ORDERED_LIST_RE = /^(\d{1,3})\.\s+(.+)$/;
const NEW_BLOCK_STARTER_RE =
  /^(?:\d+(?:[–-]\d+)?\.\s|\d+\s*[–—-]\s|N\/A\s*[–—-]\s|Rating scale:|Response format:|Note:|Required$|Screening instruction:|PART\s+[IVX]+\b)/i;
const COMPOUND_HYPHEN_PREFIX_RE =
  /\b(?:non|self|multi|step|well|pre|post|co|re|anti|sub|mid|long|short|two|three|cross|end|full|half|open|high|low|user|based|age|time|dead)-$/i;

const clamp = (val: number, min: number, max: number): number => Math.max(min, Math.min(max, val));

const normalizeHeaderFooter = (text: string): string =>
  text.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().toLowerCase();

const canvasToJpegBytes = (canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (!b) {
          reject(new Error('Failed to encode PDF page image.'));
          return;
        }
        b.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
      },
      'image/jpeg',
      quality,
    );
  });

export const detectTextAlignment = (
  startX: number,
  endX: number,
  contentLeftPt: number,
  contentRightPt: number,
): TextAlign => {
  if (Math.abs(startX - contentLeftPt) <= 8) return 'left';
  const contentWidth = Math.max(80, contentRightPt - contentLeftPt);
  const lineWidth = Math.max(1, endX - startX);
  const lineCenter = (startX + endX) / 2;
  const pageCenter = (contentLeftPt + contentRightPt) / 2;

  if (
    startX - contentLeftPt > 12 &&
    lineWidth < contentWidth * 0.85 &&
    Math.abs(lineCenter - pageCenter) <= 20
  ) {
    return 'center';
  }
  if (
    lineWidth < contentWidth * 0.65 &&
    Math.abs(contentRightPt - endX) <= 18 &&
    startX - contentLeftPt > contentWidth * 0.35
  ) {
    return 'right';
  }
  return 'left';
};

const pushMergedRun = (out: InlineRun[], next: InlineRun): void => {
  if (!next.text) return;
  const prev = out[out.length - 1];
  if (
    prev &&
    !!prev.bold === !!next.bold &&
    !!prev.italic === !!next.italic &&
    !!prev.underline === !!next.underline &&
    !!prev.strike === !!next.strike &&
    !!prev.code === !!next.code &&
    (prev.colorHex ?? undefined) === (next.colorHex ?? undefined) &&
    (prev.fontFamily ?? undefined) === (next.fontFamily ?? undefined) &&
    (prev.fontSizePt ?? undefined) === (next.fontSizePt ?? undefined) &&
    (prev.href ?? undefined) === (next.href ?? undefined)
  ) {
    prev.text += next.text;
  } else {
    out.push({ ...next });
  }
};

export function mergeWrappedLinesRuns(lines: TextLine[]): InlineRun[] {
  if (lines.length === 0) return [];
  const out: InlineRun[] = [];
  for (const r of lines[0].runs) pushMergedRun(out, r);

  for (let i = 1; i < lines.length; i++) {
    const prevText = lines[i - 1].text.trimEnd();
    const nextText = lines[i].text.trimStart();
    const hyphenWrap = /[a-z]{2,}-$/i.test(prevText) && /^[a-z]/.test(nextText);

    if (hyphenWrap && out.length > 0) {
      if (!COMPOUND_HYPHEN_PREFIX_RE.test(prevText)) {
        const last = out[out.length - 1];
        if (last.text.endsWith('-')) {
          last.text = last.text.slice(0, -1);
        } else {
          const trimmed = last.text.replace(/\s+$/, '');
          if (trimmed.endsWith('-')) last.text = trimmed.slice(0, -1);
        }
      }
      // For compound hyphens (e.g. "non-" + "screening"), keep '-' and join without space
    } else {
      pushMergedRun(out, { text: ' ' });
    }

    for (const r of lines[i].runs) {
      pushMergedRun(out, r);
    }
  }

  return out.filter((r) => r.text.length > 0);
}

const stripLeadingMarkerFromRuns = (runs: InlineRun[], strippedText: string): InlineRun[] => {
  const fullText = runs.map((r) => r.text).join('');
  const offset = fullText.length - strippedText.length;
  if (offset <= 0) return runs;

  let remaining = offset;
  const out: InlineRun[] = [];
  for (const r of runs) {
    if (remaining >= r.text.length) {
      remaining -= r.text.length;
      continue;
    }
    if (remaining > 0) {
      out.push({ ...r, text: r.text.slice(remaining).trimStart() });
      remaining = 0;
    } else {
      out.push(r);
    }
  }
  return out.filter((r) => r.text.length > 0);
};

interface ParsedListLine {
  ordered: boolean;
  orderNumber?: number;
  text: string;
  runs: InlineRun[];
  listLevel: number;
  indentPt: number;
}

const parseListLine = (line: TextLine, contentLeftPt: number): ParsedListLine | null => {
  const indentPt = Math.max(0, line.startX - contentLeftPt);
  const unordered = line.text.match(UNORDERED_LIST_RE);
  if (unordered) {
    const stripped = unordered[1].trim();
    return {
      ordered: false,
      text: stripped,
      runs: stripLeadingMarkerFromRuns(line.runs, stripped),
      listLevel: Math.min(3, Math.floor(indentPt / 18)),
      indentPt,
    };
  }
  const ordered = line.text.match(ORDERED_LIST_RE);
  if (ordered) {
    const num = Number.parseInt(ordered[1], 10);
    const stripped = ordered[2].trim();
    return {
      ordered: true,
      orderNumber: num,
      text: stripped,
      runs: stripLeadingMarkerFromRuns(line.runs, stripped),
      listLevel: Math.min(3, Math.floor(indentPt / 18)),
      indentPt,
    };
  }
  return null;
};

const isRunningHeaderCandidate = (lines: TextLine[], pageH: number): boolean => {
  const top = lines[0];
  if (!top || top.y + top.height < pageH * 0.9 || top.text.length > 140) return false;
  const second = lines[1];
  // Do not mistake a repeated multi-page table header row for a running page header
  if (second && top.cells.length >= 2 && second.cells.length >= 2 && top.y - second.y <= top.height * 3.0) {
    return false;
  }
  return true;
};

const isRunningFooterCandidate = (lines: TextLine[], pageH: number): boolean => {
  const bottom = lines[lines.length - 1];
  return Boolean(bottom && lines.length > 1 && bottom.y <= pageH * 0.1 && bottom.text.length <= 140);
};

function detectRepeatedHeadersAndFooters(rawPages: RawExtractedPage[]): {
  headerKey: string | null;
  footerKey: string | null;
} {
  if (rawPages.length < 2) return { headerKey: null, footerKey: null };

  const headerCounts = new Map<string, number>();
  const footerCounts = new Map<string, number>();

  for (const page of rawPages) {
    if (page.spans.length === 0) continue;
    const lines = groupItemsIntoLines(page.spans);
    if (lines.length === 0) continue;

    if (isRunningHeaderCandidate(lines, page.pageH)) {
      const key = normalizeHeaderFooter(lines[0].text);
      if (key) headerCounts.set(key, (headerCounts.get(key) ?? 0) + 1);
    }

    if (isRunningFooterCandidate(lines, page.pageH)) {
      const key = normalizeHeaderFooter(lines[lines.length - 1].text);
      if (key) footerCounts.set(key, (footerCounts.get(key) ?? 0) + 1);
    }
  }

  const threshold = Math.max(2, Math.ceil(rawPages.length * 0.6));
  const pickTopKey = (counts: Map<string, number>): string | null => {
    let bestKey: string | null = null;
    let bestCount = 0;
    for (const [k, count] of counts) {
      if (count >= threshold && count > bestCount) {
        bestKey = k;
        bestCount = count;
      }
    }
    return bestKey;
  };

  return {
    headerKey: pickTopKey(headerCounts),
    footerKey: pickTopKey(footerCounts),
  };
}

function geometrySpansAcrossSplit(
  geometry: PdfPageGeometry,
  splitXPt: number,
  topBannerBottomYPt?: number,
): boolean {
  for (const l of geometry.lines) {
    const midY = (l.y0 + l.y1) / 2;
    if (topBannerBottomYPt !== undefined && midY > topBannerBottomYPt) continue;
    const minX = Math.min(l.x0, l.x1);
    const maxX = Math.max(l.x0, l.x1);
    if (l.orientation === 'h' && minX < splitXPt - 4 && maxX > splitXPt + 4) {
      return true;
    }
  }
  for (const f of geometry.fills) {
    const midY = (f.y0 + f.y1) / 2;
    if (topBannerBottomYPt !== undefined && midY > topBannerBottomYPt) continue;
    const minX = Math.min(f.x0, f.x1);
    const maxX = Math.max(f.x0, f.x1);
    if (minX < splitXPt - 4 && maxX > splitXPt + 4) {
      return true;
    }
  }
  return false;
}

function filterGeometryForRegion(
  geometry: PdfPageGeometry,
  predicate: (cx: number, cy: number) => boolean,
): PdfPageGeometry {
  return {
    ...geometry,
    lines: geometry.lines.filter((l) => predicate((l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2)),
    fills: geometry.fills.filter((f) => predicate((f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2)),
  };
}

function detectSpanColumnSplit(
  spans: PositionedSpan[],
  pageW: number,
  pageH: number,
): { splitXPt: number; gutterWidthPt: number; topBannerBottomYPt?: number } | null {
  if (spans.length < 16 || pageW < 240) return null;

  const numRatio =
    spans.filter((s) => /^[+-]?[$€£¥₱]?\s*\(?\d[\d,]*(?:\.\d+)?%?\)?$/.test(s.text.trim())).length /
    spans.length;
  if (numRatio >= 0.3) return null;

  const xStart = Math.floor(pageW * 0.35);
  const xEnd = Math.ceil(pageW * 0.65);
  const counts = new Uint16Array(Math.ceil(pageW) + 1);

  for (const s of spans) {
    const sx = clamp(Math.floor(s.x), 0, counts.length - 1);
    const ex = clamp(Math.ceil(s.x + s.width), sx, counts.length - 1);
    for (let x = sx; x <= ex; x++) counts[x] += 1;
  }

  const findBand = (maxCrossings: number): { start: number; len: number } | null => {
    let bestStart = -1;
    let bestLen = 0;
    let runStart = -1;
    for (let x = xStart; x <= xEnd; x++) {
      if (counts[x] <= maxCrossings) {
        if (runStart < 0) runStart = x;
      } else {
        if (runStart >= 0 && x - runStart > bestLen) {
          bestStart = runStart;
          bestLen = x - runStart;
        }
        runStart = -1;
      }
    }
    if (runStart >= 0 && xEnd + 1 - runStart > bestLen) {
      bestStart = runStart;
      bestLen = xEnd + 1 - runStart;
    }
    return bestStart >= 0 && bestLen >= 10 ? { start: bestStart, len: bestLen } : null;
  };

  const fullBand = findBand(1);
  let splitXPt: number;
  let gutterWidthPt: number;
  let topBannerBottomYPt: number | undefined;

  if (fullBand) {
    splitXPt = fullBand.start + fullBand.len / 2;
    gutterWidthPt = fullBand.len;
  } else {
    // Check for a top full-width banner above a clean 2-column body
    const lowerSpans = spans.filter((s) => s.y <= pageH * 0.72);
    if (lowerSpans.length < 12) return null;
    const lowerCounts = new Uint16Array(Math.ceil(pageW) + 1);
    for (const s of lowerSpans) {
      const sx = clamp(Math.floor(s.x), 0, lowerCounts.length - 1);
      const ex = clamp(Math.ceil(s.x + s.width), sx, lowerCounts.length - 1);
      for (let x = sx; x <= ex; x++) lowerCounts[x] += 1;
    }
    let bestStart = -1;
    let bestLen = 0;
    let runStart = -1;
    for (let x = xStart; x <= xEnd; x++) {
      if (lowerCounts[x] <= 1) {
        if (runStart < 0) runStart = x;
      } else {
        if (runStart >= 0 && x - runStart > bestLen) {
          bestStart = runStart;
          bestLen = x - runStart;
        }
        runStart = -1;
      }
    }
    if (runStart >= 0 && xEnd + 1 - runStart > bestLen) {
      bestStart = runStart;
      bestLen = xEnd + 1 - runStart;
    }
    if (bestStart < 0 || bestLen < 10) return null;

    splitXPt = bestStart + bestLen / 2;
    gutterWidthPt = bestLen;
    const crossingTop = spans.filter(
      (s) => s.y > pageH * 0.72 && s.x < splitXPt && s.x + s.width > splitXPt,
    );
    if (crossingTop.length === 0) return null;
    topBannerBottomYPt = Math.min(...crossingTop.map((s) => s.y)) - 4;
  }

  const bodySpans = topBannerBottomYPt !== undefined ? spans.filter((s) => s.y <= topBannerBottomYPt) : spans;
  const leftSpans = bodySpans.filter((s) => s.x + s.width / 2 < splitXPt);
  const rightSpans = bodySpans.filter((s) => s.x + s.width / 2 >= splitXPt);
  if (
    leftSpans.length < Math.max(4, bodySpans.length * 0.15) ||
    rightSpans.length < Math.max(4, bodySpans.length * 0.15)
  ) {
    return null;
  }

  const leftLines = groupItemsIntoLines(leftSpans);
  const rightLines = groupItemsIntoLines(rightSpans);
  if (leftLines.length < 4 || rightLines.length < 4) return null;

  const leftSpanY = leftLines[0].y - leftLines[leftLines.length - 1].y;
  const rightSpanY = rightLines[0].y - rightLines[rightLines.length - 1].y;
  const rightMaxX = Math.max(...rightSpans.map((s) => s.x + s.width));
  const rightWidth = rightMaxX - splitXPt;

  if (leftSpanY < pageH * 0.2 || rightSpanY < pageH * 0.2 || rightWidth < pageW * 0.22) {
    return null;
  }

  return { splitXPt, gutterWidthPt, topBannerBottomYPt };
}

function buildTextBlocks(
  lines: TextLine[],
  contentLeftPt: number,
  contentRightPt: number,
): PdfTextBlock[] {
  if (lines.length === 0) return [];
  const bodyHeight = estimateBodyHeight(lines);
  const contentWidthPt = Math.max(100, contentRightPt - contentLeftPt);
  const blocks: PdfTextBlock[] = [];
  let prevSortY = Infinity;
  let activeOrderNum: number | null = null;
  let i = 0;

  while (i < lines.length) {
    const first = lines[i];
    const align = detectTextAlignment(first.startX, first.endX, contentLeftPt, contentRightPt);
    const isHeading = first.height >= bodyHeight * 1.32 && first.text.length <= 160;
    const listInfo = !isHeading ? parseListLine(first, contentLeftPt) : null;

    if (isHeading) {
      activeOrderNum = null;
      const headingLevel: 1 | 2 = first.height >= bodyHeight * 1.65 ? 1 : 2;
      const headingLines: TextLine[] = [first];
      let last = first;

      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (next.y > last.y) break;
        const nextIsHeading = next.height >= bodyHeight * 1.32 && next.text.length <= 160;
        const nextLevel: 1 | 2 = next.height >= bodyHeight * 1.65 ? 1 : 2;
        const nextAlign = detectTextAlignment(next.startX, next.endX, contentLeftPt, contentRightPt);
        if (
          nextIsHeading &&
          nextLevel === headingLevel &&
          nextAlign === align &&
          last.y - next.y <= first.height * 1.75
        ) {
          headingLines.push(next);
          last = next;
          i += 1;
        } else {
          break;
        }
      }

      const sortY = Math.min(first.y, prevSortY - 0.01);
      prevSortY = sortY;
      blocks.push({
        kind: 'heading',
        y: first.y,
        bottomY: last.y,
        sortY,
        lines: headingLines,
        align,
        headingLevel,
      });
      i += 1;
      continue;
    }

    let isNativeListItem = false;
    if (listInfo) {
      if (!listInfo.ordered) {
        isNativeListItem = true;
        activeOrderNum = null;
      } else {
        const n = listInfo.orderNumber ?? 0;
        if (n === 1) {
          const nextInfo = i + 1 < lines.length ? parseListLine(lines[i + 1], contentLeftPt) : null;
          if (nextInfo?.ordered && nextInfo.orderNumber === 2) {
            isNativeListItem = true;
            activeOrderNum = 2;
          } else {
            activeOrderNum = null;
          }
        } else if (activeOrderNum !== null && n === activeOrderNum) {
          isNativeListItem = true;
          activeOrderNum = n + 1;
        } else {
          activeOrderNum = null;
        }
      }
    } else {
      activeOrderNum = null;
    }

    if (isNativeListItem && listInfo) {
      const firstListLine: TextLine = {
        ...first,
        text: listInfo.text,
        runs: listInfo.runs,
      };
      const itemLines: TextLine[] = [firstListLine];
      let last = first;

      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (next.y > last.y) break;
        const nextIsHeading = next.height >= bodyHeight * 1.32 && next.text.length <= 160;
        const nextIsList = parseListLine(next, contentLeftPt) !== null;
        const tightGap = last.y - next.y <= bodyHeight * 1.55;
        const similarSize = Math.abs(next.height - first.height) <= 1.5;
        const alignedWithItem = next.startX >= first.startX - 4;
        const fullReach =
          last.endX - contentLeftPt >= contentWidthPt * 0.62 ||
          /[a-z]{2,}-$/i.test(last.text.trimEnd());

        if (
          !nextIsHeading &&
          !nextIsList &&
          tightGap &&
          similarSize &&
          alignedWithItem &&
          fullReach &&
          !NEW_BLOCK_STARTER_RE.test(next.text.trimStart())
        ) {
          itemLines.push(next);
          last = next;
          i += 1;
        } else {
          break;
        }
      }

      const sortY = Math.min(first.y, prevSortY - 0.01);
      prevSortY = sortY;
      blocks.push({
        kind: 'listItem',
        y: first.y,
        bottomY: last.y,
        sortY,
        lines: itemLines,
        align: 'left',
        ordered: listInfo.ordered,
        listLevel: listInfo.listLevel,
        indentPt: listInfo.indentPt,
      });
      i += 1;
      continue;
    }

    const grouped: TextLine[] = [first];
    let last = first;
    while (i + 1 < lines.length) {
      const next = lines[i + 1];
      if (next.y > last.y) break;
      const nextIsHeading = next.height >= bodyHeight * 1.32 && next.text.length <= 160;
      const nextList = parseListLine(next, contentLeftPt);
      const nextStartsList = nextList !== null && !nextList.ordered;
      const nextAlign = detectTextAlignment(next.startX, next.endX, contentLeftPt, contentRightPt);
      const tightGap = last.y - next.y <= bodyHeight * 1.55;
      const similarSize = Math.abs(next.height - last.height) <= 1.5;
      const fullWidthReach =
        last.endX - contentLeftPt >= contentWidthPt * 0.68 ||
        /[a-z]{2,}-$/i.test(last.text.trimEnd());
      const twoColReach =
        last.endX - last.startX >= contentWidthPt * 0.28 &&
        Math.abs(next.startX - last.startX) <= 10;
      const nextStartsNewBlock = NEW_BLOCK_STARTER_RE.test(next.text.trimStart());

      if (
        !nextIsHeading &&
        !nextStartsList &&
        !nextStartsNewBlock &&
        nextAlign === align &&
        tightGap &&
        similarSize &&
        (fullWidthReach || twoColReach)
      ) {
        grouped.push(next);
        last = next;
        i += 1;
      } else {
        break;
      }
    }

    let lineSpacingRatio: number | undefined;
    if (grouped.length > 1) {
      let gapSum = 0;
      for (let g = 1; g < grouped.length; g++) {
        gapSum += Math.max(0, grouped[g - 1].y - grouped[g].y);
      }
      const avgGap = gapSum / (grouped.length - 1);
      lineSpacingRatio = clamp(avgGap / Math.max(8, first.height), 1.0, 2.2);
    }

    const indentPt =
      align === 'left' && first.startX - contentLeftPt > 10
        ? first.startX - contentLeftPt
        : undefined;
    let finalAlign = align;
    if (align === 'left' && grouped.length >= 2) {
      const nonFinal = grouped.slice(0, -1);
      const allSpanFull = nonFinal.every(
        (gl) =>
          Math.abs(gl.startX - contentLeftPt) <= 8 &&
          Math.abs(contentRightPt - gl.endX) <= 14 &&
          gl.endX - gl.startX > contentWidthPt * 0.72,
      );
      if (allSpanFull) finalAlign = 'justify';
    }
    const sortY = Math.min(first.y, prevSortY - 0.01);
    prevSortY = sortY;

    blocks.push({
      kind: 'paragraph',
      y: first.y,
      bottomY: last.y,
      sortY,
      lines: grouped,
      align: finalAlign,
      indentPt,
      lineSpacingRatio,
    });
    i += 1;
  }

  return blocks;
}

function buildRegionSlots(
  regionSpans: PositionedSpan[],
  regionImages: ExtractedPdfImage[],
  geometry: PdfPageGeometry,
  regionLeftPt: number,
  regionRightPt: number,
): PdfPageSlot[] {
  const widthPt = Math.max(100, regionRightPt - regionLeftPt);
  const { tables, multiColumnBodyLines } = detectPageTables(regionSpans, geometry, widthPt);
  const textBlocks = buildTextBlocks(multiColumnBodyLines, regionLeftPt, regionRightPt);

  const slots: PdfPageSlot[] = [
    ...tables.map((table) => ({
      kind: 'table' as const,
      y: table.y1,
      bottomY: table.y0,
      sortY: table.y1,
      table,
    })),
    ...regionImages.map((image) => ({
      kind: 'image' as const,
      y: image.y,
      bottomY: image.y - image.heightPt,
      sortY: image.y,
      image,
    })),
    ...textBlocks.map((block) => ({
      kind: 'text' as const,
      y: block.y,
      bottomY: block.bottomY,
      sortY: block.sortY,
      block,
    })),
  ];

  slots.sort((a, b) => b.sortY - a.sortY);
  return slots;
}

export async function extractPdfDocumentLayout(
  buffer: ArrayBuffer,
  options: {
    ocr?: boolean;
    ocrMode?: OcrMode;
    ocrLanguage?: OcrLanguage;
    signal?: AbortSignal;
    onProgress?: ProgressCallback;
  } = {},
): Promise<PdfDocumentLayout> {
  const { ocr = true, ocrMode, ocrLanguage = 'eng', signal, onProgress } = options;
  const effectiveOcrMode: OcrMode = ocrMode ?? (ocr === false ? 'off' : 'auto');
  throwIfAborted(signal);
  onProgress?.(0.05, 'process');

  const { pdfjs, doc } = await openPdfDocument(buffer);

  const totalPages = doc.numPages;
  if (totalPages === 0) {
    await doc.destroy().catch(() => undefined);
    throw new Error('This PDF has no pages to convert.');
  }

  let scanCanvas: HTMLCanvasElement | null = null;
  let scanCtx: CanvasRenderingContext2D | null = null;
  const rawPages: RawExtractedPage[] = [];

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      throwIfAborted(signal);
      const page = await doc.getPage(pageNum);

      try {
        const origViewport = page.getViewport({ scale: 1 });
        const pageW = origViewport.width;
        const pageH = origViewport.height;
        const normalizer = createPdfPointNormalizer(page.view, page.rotate);

        const [textContent, rawGeometry, hyperlinks] = await Promise.all([
          page.getTextContent(),
          extractPageGeometry(page, pdfjs.OPS, pageW, pageH, normalizer),
          extractPageHyperlinks(page, normalizer),
        ]);

        let spans = extractSpansFromTextContent(
          textContent as { items: unknown[]; styles?: Record<string, { fontFamily?: string }> },
          normalizer,
        );
        spans = attachTextColors(spans, rawGeometry.textColors);
        spans = attachHyperlinksToSpans(spans, hyperlinks);
        const decorated = extractTextDecorationsFromLines(spans, rawGeometry.lines);
        spans = decorated.spans;
        const geometry: PdfPageGeometry = { ...rawGeometry, lines: decorated.remainingLines };

        const extractedImages =
          spans.length > 0 ? await materializeEmbeddedImages(page, geometry.images) : [];

        const alnumChars = spans.reduce(
          (sum, s) => sum + s.text.replace(/[^a-zA-Z0-9]/g, '').length,
          0,
        );
        const needsOcrFallback =
          alnumChars === 0 ||
          (alnumChars < 25 && geometry.maxRasterCoverage >= 0.15) ||
          (geometry.maxRasterCoverage >= 0.45 && alnumChars < 80);

        let columnSplitXPt: number | undefined;
        let gutterWidthPt: number | undefined;
        let topBannerBottomYPt: number | undefined;
        let fallbackSnapshotJpeg: Uint8Array | undefined;

        const shouldRenderCanvas =
          (effectiveOcrMode === 'force' || needsOcrFallback) && typeof document !== 'undefined';

        if (shouldRenderCanvas) {
          const maxDim = Math.max(1, pageW, pageH);
          const renderScale = Math.min(3.5, Math.max(2.8, 2000 / Math.max(1, pageW)), 8192 / maxDim);
          const viewport = page.getViewport({ scale: renderScale });
          if (!scanCanvas) {
            scanCanvas = document.createElement('canvas');
            scanCtx = scanCanvas.getContext('2d');
          }
          if (scanCanvas && scanCtx) {
            scanCanvas.width = Math.max(1, Math.min(8192, Math.floor(viewport.width)));
            scanCanvas.height = Math.max(1, Math.min(8192, Math.floor(viewport.height)));
            scanCtx.fillStyle = '#ffffff';
            scanCtx.fillRect(0, 0, scanCanvas.width, scanCanvas.height);
            await page.render({ canvas: scanCanvas, canvasContext: scanCtx, viewport }).promise;
            throwIfAborted(signal);

            if (effectiveOcrMode === 'force') {
              const { ocrCanvasToLayout } = await import('./ocr');
              const ocrRes = await ocrCanvasToLayout(scanCanvas, pageH, renderScale, {
                language: ocrLanguage,
                signal,
                onProgress,
              });
              spans = ocrRes.spans;
              columnSplitXPt = ocrRes.columnSplitXPt;
              gutterWidthPt = ocrRes.gutterWidthPt;
              topBannerBottomYPt = ocrRes.topBannerBottomYPt;
            } else if (effectiveOcrMode === 'auto' && needsOcrFallback) {
              const { ocrCanvasToLayout } = await import('./ocr');
              const ocrRes = await ocrCanvasToLayout(scanCanvas, pageH, renderScale, {
                language: ocrLanguage,
                signal,
                onProgress,
              });
              if (ocrRes.spans.length > spans.length) {
                spans = ocrRes.spans;
                columnSplitXPt = ocrRes.columnSplitXPt;
                gutterWidthPt = ocrRes.gutterWidthPt;
                topBannerBottomYPt = ocrRes.topBannerBottomYPt;
              }
            }

            if (spans.length === 0) {
              fallbackSnapshotJpeg = await canvasToJpegBytes(scanCanvas, 0.9);
            }
          }
        }

        rawPages.push({
          pageNum,
          pageW,
          pageH,
          spans,
          geometry,
          extractedImages,
          columnSplitXPt,
          gutterWidthPt,
          topBannerBottomYPt,
          fallbackSnapshotJpeg,
        });
      } finally {
        page.cleanup();
      }

      onProgress?.(0.05 + (pageNum / totalPages) * 0.7, 'process');
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }

  const { headerKey, footerKey } = detectRepeatedHeadersAndFooters(rawPages);
  const pages: PdfPageLayout[] = [];

  for (let idx = 0; idx < rawPages.length; idx++) {
    throwIfAborted(signal);
    const raw = rawPages[idx];

    if (raw.fallbackSnapshotJpeg && raw.spans.length === 0) {
      pages.push({
        pageNum: raw.pageNum,
        pageW: raw.pageW,
        pageH: raw.pageH,
        marginsPt: { top: 0, right: 0, bottom: 0, left: 0 },
        slots: [],
        fallbackSnapshotJpeg: raw.fallbackSnapshotJpeg,
      });
      continue;
    }

    let bodySpans = raw.spans;
    let headerLine: TextLine | undefined;
    let footerLine: TextLine | undefined;

    if ((headerKey || footerKey) && bodySpans.length > 0) {
      const initialLines = groupItemsIntoLines(bodySpans);
      const top = initialLines[0];
      const bottom = initialLines[initialLines.length - 1];

      if (
        headerKey &&
        isRunningHeaderCandidate(initialLines, raw.pageH) &&
        normalizeHeaderFooter(top.text) === headerKey
      ) {
        headerLine = top;
        bodySpans = bodySpans.filter((s) => Math.abs(s.y - top.y) > top.height * 0.6);
      }
      if (
        footerKey &&
        isRunningFooterCandidate(initialLines, raw.pageH) &&
        normalizeHeaderFooter(bottom.text) === footerKey
      ) {
        footerLine = bottom;
        bodySpans = bodySpans.filter((s) => Math.abs(s.y - bottom.y) > bottom.height * 0.6);
      }
    }

    const linesForBounds = groupItemsIntoLines(bodySpans);
    if (
      linesForBounds.length === 0 &&
      raw.extractedImages.length === 0 &&
      raw.geometry.lines.length === 0
    ) {
      pages.push({
        pageNum: raw.pageNum,
        pageW: raw.pageW,
        pageH: raw.pageH,
        marginsPt: { top: 36, right: 36, bottom: 36, left: 36 },
        headerLine,
        footerLine,
        slots: [],
      });
      continue;
    }

    const allLefts = [
      ...linesForBounds.map((l) => l.startX),
      ...raw.extractedImages.map((img) => img.x),
    ];
    const allRights = [
      ...linesForBounds.map((l) => l.endX),
      ...raw.extractedImages.map((img) => img.x + img.widthPt),
    ];
    const allTops = [
      ...linesForBounds.map((l) => l.y + l.height),
      ...raw.extractedImages.map((img) => img.y),
    ];
    const allBottoms = [
      ...linesForBounds.map((l) => l.y),
      ...raw.extractedImages.map((img) => img.y - img.heightPt),
    ];

    const minX = allLefts.length > 0 ? Math.min(...allLefts) : 36;
    const maxX = allRights.length > 0 ? Math.max(...allRights) : raw.pageW - 36;
    const maxY = allTops.length > 0 ? Math.max(...allTops) : raw.pageH - 36;
    const minY = allBottoms.length > 0 ? Math.min(...allBottoms) : 36;

    const leftPt = clamp(minX, 18, 72);
    const rightPt = clamp(raw.pageW - maxX, 18, 72);
    const topPt = clamp(raw.pageH - maxY, 18, 72);
    const bottomPt = clamp(minY, 18, 72);
    const contentLeftPt = leftPt;
    const contentRightPt = raw.pageW - rightPt;

    let splitInfo: { splitXPt: number; gutterWidthPt: number; topBannerBottomYPt?: number } | null =
      raw.columnSplitXPt !== undefined
        ? {
            splitXPt: raw.columnSplitXPt,
            gutterWidthPt: raw.gutterWidthPt ?? 16,
            topBannerBottomYPt: raw.topBannerBottomYPt,
          }
        : null;

    if (!splitInfo) {
      const candidate = detectSpanColumnSplit(bodySpans, raw.pageW, raw.pageH);
      if (
        candidate &&
        !geometrySpansAcrossSplit(raw.geometry, candidate.splitXPt, candidate.topBannerBottomYPt)
      ) {
        splitInfo = candidate;
      }
    }

    if (splitInfo) {
      const { splitXPt, gutterWidthPt, topBannerBottomYPt } = splitInfo;
      const topSpans =
        topBannerBottomYPt !== undefined ? bodySpans.filter((s) => s.y > topBannerBottomYPt) : [];
      const colSpans =
        topBannerBottomYPt !== undefined ? bodySpans.filter((s) => s.y <= topBannerBottomYPt) : bodySpans;
      const leftSpans = colSpans.filter((s) => s.x + s.width / 2 < splitXPt);
      const rightSpans = colSpans.filter((s) => s.x + s.width / 2 >= splitXPt);

      const topImages =
        topBannerBottomYPt !== undefined
          ? raw.extractedImages.filter((img) => img.y > topBannerBottomYPt)
          : [];
      const colImages =
        topBannerBottomYPt !== undefined
          ? raw.extractedImages.filter((img) => img.y <= topBannerBottomYPt)
          : raw.extractedImages;
      const leftImages = colImages.filter((img) => img.x + img.widthPt / 2 < splitXPt);
      const rightImages = colImages.filter((img) => img.x + img.widthPt / 2 >= splitXPt);

      const topGeometry =
        topBannerBottomYPt !== undefined
          ? filterGeometryForRegion(raw.geometry, (_cx, cy) => cy > topBannerBottomYPt)
          : { ...raw.geometry, lines: [], fills: [] };
      const leftGeometry = filterGeometryForRegion(
        raw.geometry,
        (cx, cy) => (topBannerBottomYPt === undefined || cy <= topBannerBottomYPt) && cx < splitXPt,
      );
      const rightGeometry = filterGeometryForRegion(
        raw.geometry,
        (cx, cy) => (topBannerBottomYPt === undefined || cy <= topBannerBottomYPt) && cx >= splitXPt,
      );

      const leftColRightPt = Math.max(contentLeftPt + 100, splitXPt - gutterWidthPt / 2);
      const rightColLeftPt = Math.min(contentRightPt - 100, splitXPt + gutterWidthPt / 2);

      const topSlots =
        topSpans.length > 0 || topImages.length > 0
          ? buildRegionSlots(topSpans, topImages, topGeometry, contentLeftPt, contentRightPt)
          : [];
      const leftSlots = buildRegionSlots(
        leftSpans,
        leftImages,
        leftGeometry,
        contentLeftPt,
        leftColRightPt,
      );
      const rightSlots = buildRegionSlots(
        rightSpans,
        rightImages,
        rightGeometry,
        rightColLeftPt,
        contentRightPt,
      );

      pages.push({
        pageNum: raw.pageNum,
        pageW: raw.pageW,
        pageH: raw.pageH,
        marginsPt: { top: topPt, right: rightPt, bottom: bottomPt, left: leftPt },
        headerLine,
        footerLine,
        slots: [...topSlots, ...leftSlots, ...rightSlots],
        columnLayout: {
          count: 2,
          spacePt: clamp(gutterWidthPt, 12, 36),
          topSlots,
          leftSlots,
          rightSlots,
        },
      });
      continue;
    }

    const slots = buildRegionSlots(
      bodySpans,
      raw.extractedImages,
      raw.geometry,
      contentLeftPt,
      contentRightPt,
    );

    pages.push({
      pageNum: raw.pageNum,
      pageW: raw.pageW,
      pageH: raw.pageH,
      marginsPt: { top: topPt, right: rightPt, bottom: bottomPt, left: leftPt },
      headerLine,
      footerLine,
      slots,
    });
  }

  onProgress?.(0.85, 'process');
  return { pages };
}

function slotsToStyledBlocks(slots: PdfPageSlot[]): StyledBlock[] {
  const blocks: StyledBlock[] = [];
  let pendingList: StyledListItem[] = [];

  const flushList = () => {
    if (pendingList.length > 0) {
      blocks.push({ type: 'list', items: pendingList });
      pendingList = [];
    }
  };

  for (const slot of slots) {
    if (slot.kind === 'image') {
      flushList();
      blocks.push({
        type: 'image',
        bytes: slot.image.bytes,
        mime: 'image/png',
        widthPt: slot.image.widthPt,
        heightPt: slot.image.heightPt,
        align: 'center',
      });
      continue;
    }

    if (slot.kind === 'table') {
      flushList();
      const tbl = slot.table;
      const rowsByIdx = Array.from({ length: tbl.rowCount }, () => [] as typeof tbl.cells);
      for (const c of tbl.cells) {
        if (c.row >= 0 && c.row < tbl.rowCount) rowsByIdx[c.row].push(c);
      }
      const rows: StyledTableRow[] = rowsByIdx.map((rCells, rIdx) => ({
        isHeader: rIdx === 0,
        minHeightPt: tbl.rowHeightsPt?.[rIdx],
        cantSplit: true,
        cells: rCells
          .sort((a, b) => a.col - b.col)
          .map(
            (cell): StyledTableCell => ({
              row: cell.row,
              col: cell.col,
              rowSpan: cell.rowSpan,
              colSpan: cell.colSpan,
              fillHex: cell.fillHex,
              align: cell.align,
              vAlign: cell.vAlign,
              borders: {
                top:
                  cell.borders.top.style === 'solid'
                    ? cell.borders.top
                    : tbl.kind === 'stream'
                      ? DEFAULT_GRID_BORDER
                      : { style: 'none', widthPt: 0, colorHex: 'FFFFFF' },
                bottom:
                  cell.borders.bottom.style === 'solid'
                    ? cell.borders.bottom
                    : tbl.kind === 'stream'
                      ? DEFAULT_GRID_BORDER
                      : { style: 'none', widthPt: 0, colorHex: 'FFFFFF' },
                left:
                  cell.borders.left.style === 'solid'
                    ? cell.borders.left
                    : tbl.kind === 'stream'
                      ? DEFAULT_GRID_BORDER
                      : { style: 'none', widthPt: 0, colorHex: 'FFFFFF' },
                right:
                  cell.borders.right.style === 'solid'
                    ? cell.borders.right
                    : tbl.kind === 'stream'
                      ? DEFAULT_GRID_BORDER
                      : { style: 'none', widthPt: 0, colorHex: 'FFFFFF' },
              },
              paragraphs:
                cell.lines.length > 0
                  ? cell.lines.map((l) => ({
                      type: 'paragraph',
                      align: cell.align,
                      runs: inlineRunsToStyledRuns(l.runs, l.height),
                    }))
                  : [{ type: 'paragraph', align: cell.align, runs: [{ text: '' }] }],
            }),
          ),
      }));
      blocks.push({
        type: 'table',
        colWidthsPt: tbl.colWidthsPt,
        rows,
        repeatHeaderRows: 1,
      });
      continue;
    }

    const b = slot.block;
    const runs = inlineRunsToStyledRuns(mergeWrappedLinesRuns(b.lines), b.lines[0]?.height);
    if (b.kind === 'listItem') {
      pendingList.push({
        ordered: Boolean(b.ordered),
        level: b.listLevel ?? 0,
        runs,
      });
    } else if (b.kind === 'heading') {
      flushList();
      blocks.push({
        type: 'heading',
        level: b.headingLevel ?? 2,
        runs,
        align: b.align,
      });
    } else {
      flushList();
      blocks.push({
        type: 'paragraph',
        runs,
        align: b.align,
        indentLeftPt: b.indentPt,
        lineSpacing: b.lineSpacingRatio,
      });
    }
  }
  flushList();
  return blocks;
}

export function pdfDocumentLayoutToStyledDocument(
  layout: PdfDocumentLayout,
  title?: string,
): StyledDocument {
  const sections: DocumentSection[] = layout.pages.map((page) => {
    const orderedSlots = page.columnLayout
      ? [
          ...page.columnLayout.topSlots,
          ...page.columnLayout.leftSlots,
          ...page.columnLayout.rightSlots,
        ]
      : page.slots;

    const blocks: StyledBlock[] = page.fallbackSnapshotJpeg
      ? [
          {
            type: 'image',
            bytes: page.fallbackSnapshotJpeg,
            mime: 'image/jpeg',
            widthPt: page.pageW,
            heightPt: page.pageH,
            align: 'center',
          },
        ]
      : slotsToStyledBlocks(orderedSlots);

    return {
      pageWidthPt: page.pageW,
      pageHeightPt: page.pageH,
      orientation: page.pageW > page.pageH ? 'landscape' : 'portrait',
      marginsPt: page.marginsPt,
      ...(page.columnLayout ? { columns: { count: 2, gapPt: page.columnLayout.spacePt } } : {}),
      ...(page.headerLine
        ? {
            header: [
              {
                type: 'paragraph',
                runs: inlineRunsToStyledRuns(page.headerLine.runs, page.headerLine.height),
              },
            ],
          }
        : {}),
      ...(page.footerLine
        ? {
            footer: [
              {
                type: 'paragraph',
                runs: inlineRunsToStyledRuns(page.footerLine.runs, page.footerLine.height),
              },
            ],
          }
        : {}),
      blocks,
    };
  });

  return { title, sections };
}
