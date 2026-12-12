import type { DocBlock, InlineRun } from './blocks';

export type TextAlign = 'left' | 'center' | 'right' | 'justify';

export interface StyledRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  fontFamily?: string;
  fontSizePt?: number;
  colorHex?: string;
  backgroundHex?: string;
  href?: string;
  script?: 'super' | 'sub';
}

export interface BorderEdge {
  style: 'solid' | 'none';
  widthPt: number;
  colorHex: string;
}

export interface CellBorders {
  top: BorderEdge;
  bottom: BorderEdge;
  left: BorderEdge;
  right: BorderEdge;
}

export const NO_BORDER_EDGE: BorderEdge = { style: 'none', widthPt: 0, colorHex: 'FFFFFF' };
export const DEFAULT_GRID_BORDER: BorderEdge = { style: 'solid', widthPt: 0.5, colorHex: 'CBD5E1' };

export interface StyledParagraphBlock {
  type: 'paragraph';
  runs: StyledRun[];
  align?: TextAlign;
  indentLeftPt?: number;
  firstLineIndentPt?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  lineSpacing?: number;
  shadingHex?: string;
  keepWithNext?: boolean;
}

export interface StyledHeadingBlock {
  type: 'heading';
  level: 1 | 2 | 3 | 4 | 5 | 6;
  runs: StyledRun[];
  align?: TextAlign;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
}

export interface StyledListItem {
  runs: StyledRun[];
  level: number;
  ordered: boolean;
  markerText?: string;
}

export interface StyledListBlock {
  type: 'list';
  items: StyledListItem[];
  spaceBeforePt?: number;
  spaceAfterPt?: number;
}

export interface StyledTableCell {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  paragraphs: StyledParagraphBlock[];
  fillHex?: string;
  borders: CellBorders;
  align?: TextAlign;
  vAlign?: 'top' | 'middle' | 'bottom';
  paddingPt?: { top: number; right: number; bottom: number; left: number };
}

export interface StyledTableRow {
  cells: StyledTableCell[];
  minHeightPt?: number;
  isHeader?: boolean;
  cantSplit?: boolean;
}

export interface StyledTableBlock {
  type: 'table';
  colWidthsPt: number[];
  rows: StyledTableRow[];
  indentLeftPt?: number;
  align?: 'left' | 'center' | 'right';
  repeatHeaderRows?: number;
  fitToPageWidth?: 'auto' | 'always';
  frozenCols?: number;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
}

export interface StyledCodeBlock {
  type: 'code';
  text: string;
  language?: string;
}

export interface StyledImageBlock {
  type: 'image';
  bytes: Uint8Array;
  mime: 'image/png' | 'image/jpeg';
  widthPt: number;
  heightPt: number;
  align?: 'left' | 'center' | 'right';
  alt?: string;
}

export interface StyledPageBreakBlock {
  type: 'pageBreak';
}

export type StyledBlock =
  | StyledParagraphBlock
  | StyledHeadingBlock
  | StyledListBlock
  | StyledTableBlock
  | StyledCodeBlock
  | StyledImageBlock
  | StyledPageBreakBlock;

export interface DocumentSection {
  pageWidthPt: number;
  pageHeightPt: number;
  orientation: 'portrait' | 'landscape';
  marginsPt: { top: number; right: number; bottom: number; left: number };
  columns?: { count: 1 | 2; gapPt: number };
  header?: StyledParagraphBlock[];
  footer?: StyledParagraphBlock[];
  blocks: StyledBlock[];
}

export interface StyledDocument {
  title?: string;
  sections: DocumentSection[];
}

export function inlineRunsToStyledRuns(runs: InlineRun[], defaultSizePt?: number): StyledRun[] {
  return runs.map((r) => ({
    text: r.text,
    ...(r.bold ? { bold: true } : {}),
    ...(r.italic ? { italic: true } : {}),
    ...(r.underline ? { underline: true } : {}),
    ...(r.strike ? { strike: true } : {}),
    ...(r.code ? { code: true } : {}),
    ...(r.fontFamily ? { fontFamily: r.fontFamily } : {}),
    ...(r.fontSizePt ?? defaultSizePt ? { fontSizePt: r.fontSizePt ?? defaultSizePt } : {}),
    ...(r.colorHex ? { colorHex: r.colorHex } : {}),
    ...(r.href ? { href: r.href } : {}),
  }));
}

function isNumericText(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return /^[+-]?[$€£¥₱₹]?\s*\(?\d[\d,]*(?:\.\d+)?%?\)?$/.test(t);
}

function computeAutoColWidthsPt(rows: string[][], contentWidthPt: number): number[] {
  const colCount = Math.max(1, ...rows.map((r) => r.length));
  const weights = Array.from({ length: colCount }, (_, cIdx) => {
    let maxLen = 4;
    for (const row of rows) {
      maxLen = Math.max(maxLen, (row[cIdx] ?? '').length);
    }
    return Math.min(44, Math.max(6, maxLen));
  });
  const total = weights.reduce((s, w) => s + w, 0) || colCount;
  return weights.map((w) => (w / total) * contentWidthPt);
}

export function docBlocksToStyledDocument(
  blocks: DocBlock[],
  options: { title?: string; landscape?: boolean } = {},
): StyledDocument {
  const hasWideTable = blocks.some(
    (b) => b.type === 'table' && b.rows.some((r) => r.length > 5),
  );
  const landscape = options.landscape ?? hasWideTable;
  const pageWidthPt = landscape ? 841.89 : 595.28;
  const pageHeightPt = landscape ? 595.28 : 841.89;
  const marginsPt = { top: 48, right: 48, bottom: 48, left: 48 };
  const contentWidthPt = pageWidthPt - marginsPt.left - marginsPt.right;

  const styledBlocks: StyledBlock[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case 'heading': {
        const sizeMap: Record<number, number> = { 1: 20, 2: 16, 3: 14, 4: 12.5, 5: 11.5, 6: 11 };
        styledBlocks.push({
          type: 'heading',
          level: block.level,
          runs: [{ text: block.text, bold: true, fontSizePt: sizeMap[block.level] ?? 13 }],
        });
        break;
      }
      case 'paragraph':
        styledBlocks.push({
          type: 'paragraph',
          runs: inlineRunsToStyledRuns(block.runs, 11),
        });
        break;
      case 'list':
        styledBlocks.push({
          type: 'list',
          items: block.items.map((item) => ({
            level: 0,
            ordered: block.ordered,
            runs: [{ text: item, fontSizePt: 11 }],
          })),
        });
        break;
      case 'table': {
        if (block.rows.length === 0) break;
        const colWidthsPt = computeAutoColWidthsPt(block.rows, contentWidthPt);
        const colCount = colWidthsPt.length;
        const rows: StyledTableRow[] = block.rows.map((row, rIdx) => {
          const isHeader = rIdx === 0;
          return {
            isHeader,
            cantSplit: true,
            cells: Array.from({ length: colCount }, (_, cIdx) => {
              const text = row[cIdx] ?? '';
              const align: TextAlign = !isHeader && isNumericText(text) ? 'right' : 'left';
              return {
                row: rIdx,
                col: cIdx,
                rowSpan: 1,
                colSpan: 1,
                align,
                vAlign: 'middle',
                fillHex: isHeader ? 'E5E7EB' : undefined,
                borders: {
                  top: DEFAULT_GRID_BORDER,
                  bottom: DEFAULT_GRID_BORDER,
                  left: DEFAULT_GRID_BORDER,
                  right: DEFAULT_GRID_BORDER,
                },
                paragraphs: [
                  {
                    type: 'paragraph',
                    align,
                    runs: [{ text, bold: isHeader, fontSizePt: colCount > 7 ? 8.5 : 10 }],
                  },
                ],
              };
            }),
          };
        });
        styledBlocks.push({
          type: 'table',
          colWidthsPt,
          rows,
          repeatHeaderRows: 1,
          fitToPageWidth: 'auto',
        });
        break;
      }
      case 'code':
        styledBlocks.push({ type: 'code', text: block.text });
        break;
      case 'image':
        styledBlocks.push({
          type: 'image',
          bytes: block.bytes,
          mime: block.mime,
          widthPt: block.width && block.width > 0 ? block.width * 0.75 : 360,
          heightPt: block.height && block.height > 0 ? block.height * 0.75 : 240,
          align: 'center',
        });
        break;
      case 'pageBreak':
        styledBlocks.push({ type: 'pageBreak' });
        break;
    }
  }

  return {
    title: options.title,
    sections: [
      {
        pageWidthPt,
        pageHeightPt,
        orientation: landscape ? 'landscape' : 'portrait',
        marginsPt,
        blocks: styledBlocks,
      },
    ],
  };
}
