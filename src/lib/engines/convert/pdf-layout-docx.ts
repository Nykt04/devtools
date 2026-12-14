import {
  AlignmentType,
  BorderStyle,
  ColumnBreak,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  HeightRule,
  ImageRun,
  type ISectionOptions,
  LevelFormat,
  Packer,
  PageOrientation,
  Paragraph,
  SectionType,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlignTable,
  WidthType,
} from 'docx';
import { throwIfAborted, type ProgressCallback } from '../types';
import type { InlineRun } from './blocks';
import type { OcrLanguage, OcrMode } from './options';
import {
  detectTextAlignment,
  extractPdfDocumentLayout,
  mergeWrappedLinesRuns,
  type PdfPageLayout,
  type PdfPageSlot,
  type PdfTextBlock,
  type TextAlign,
} from './pdf-layout';
import type { DocFontFamily, TextLine } from './pdf-reader';
import type { PdfBorderEdge, PdfDetectedTable, PdfTableCell } from './pdf-table-detector';

const ORDERED_LIST_REF = 'pdf-ordered-list';

const clamp = (val: number, min: number, max: number): number => Math.max(min, Math.min(max, val));

const toDocxAlignment = (align: TextAlign): (typeof AlignmentType)[keyof typeof AlignmentType] => {
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right') return AlignmentType.RIGHT;
  if (align === 'justify') return AlignmentType.BOTH;
  return AlignmentType.LEFT;
};

const toDocxVerticalAlign = (
  vAlign: PdfTableCell['vAlign'],
): (typeof VerticalAlignTable)[keyof typeof VerticalAlignTable] => {
  if (vAlign === 'middle') return VerticalAlignTable.CENTER;
  if (vAlign === 'bottom') return VerticalAlignTable.BOTTOM;
  return VerticalAlignTable.TOP;
};

const toDocxBorder = (edge: PdfBorderEdge) =>
  edge.style === 'solid'
    ? {
        style: BorderStyle.SINGLE,
        size: clamp(Math.round(edge.widthPt * 8), 2, 24),
        color: edge.colorHex,
      }
    : { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };

function createSingleRun(
  r: InlineRun,
  heightPt: number,
  fontFamily: DocFontFamily,
  forceLinkStyle = false,
): TextRun {
  const halfPts = clamp(Math.round((r.fontSizePt ?? heightPt) * 2), 14, 96);
  const color = r.colorHex ?? (forceLinkStyle ? '2563EB' : undefined);
  return new TextRun({
    text: r.text,
    bold: r.bold,
    italics: r.italic,
    ...(r.underline || forceLinkStyle ? { underline: { type: UnderlineType.SINGLE } } : {}),
    ...(r.strike ? { strike: true } : {}),
    size: halfPts,
    font: r.fontFamily ?? fontFamily,
    ...(color ? { color } : {}),
  });
}

function buildTextRuns(
  runs: InlineRun[],
  heightPt: number,
  fontFamily: DocFontFamily,
): (TextRun | ExternalHyperlink)[] {
  const out: (TextRun | ExternalHyperlink)[] = [];
  let i = 0;
  while (i < runs.length) {
    const r = runs[i];
    if (r.href) {
      const href = r.href;
      const children: TextRun[] = [];
      while (i < runs.length && runs[i].href === href) {
        children.push(createSingleRun(runs[i], heightPt, fontFamily, true));
        i += 1;
      }
      out.push(new ExternalHyperlink({ link: href, children }));
    } else {
      out.push(createSingleRun(r, heightPt, fontFamily));
      i += 1;
    }
  }
  return out;
}

function computeDxaColumnWidths(colWidthsPt: number[], contentWidthPt: number): number[] {
  const totalTw = Math.max(1440, Math.round(contentWidthPt * 20));
  const sumPt = colWidthsPt.reduce((a, b) => a + b, 0) || contentWidthPt;
  const dxa = colWidthsPt.map((w) => Math.max(360, Math.round((w / sumPt) * totalTw)));
  const diff = totalTw - dxa.reduce((a, b) => a + b, 0);
  dxa[dxa.length - 1] = Math.max(360, dxa[dxa.length - 1] + diff);
  return dxa;
}

function buildEditableTable(
  table: PdfDetectedTable,
  contentWidthPt: number,
  regionLeftPt: number,
): Table {
  const actualTableWidthPt = clamp(table.x1 - table.x0, 72, contentWidthPt);
  const colWidthsDxa = computeDxaColumnWidths(table.colWidthsPt, actualTableWidthPt);
  const indentPt = Math.max(0, table.x0 - regionLeftPt);
  const rowsByIndex = Array.from({ length: table.rowCount }, () => [] as PdfTableCell[]);
  for (const cell of table.cells) {
    if (cell.row >= 0 && cell.row < table.rowCount) {
      rowsByIndex[cell.row].push(cell);
    }
  }

  const tableRows = rowsByIndex.map((rowCells, rowIdx) => {
    rowCells.sort((a, b) => a.col - b.col);
    const hasBoldHeader =
      rowIdx === 0 &&
      rowCells.some((c) => c.lines.some((l) => l.runs.some((r) => !!r.bold)));
    const rowHeightPt = table.rowHeightsPt?.[rowIdx];

    return new TableRow({
      tableHeader: rowIdx === 0 && (table.kind === 'lattice' || hasBoldHeader),
      cantSplit: true,
      ...(rowHeightPt && rowHeightPt > 0
        ? { height: { value: Math.max(240, Math.round(rowHeightPt * 20)), rule: HeightRule.ATLEAST } }
        : {}),
      children: rowCells.map((cell) => {
        const spanWidthDxa = colWidthsDxa
          .slice(cell.col, cell.col + cell.colSpan)
          .reduce((sum, w) => sum + w, 0);
        const cellParagraphs =
          cell.lines.length > 0
            ? cell.lines.map(
                (line, lIdx) =>
                  new Paragraph({
                    alignment: toDocxAlignment(cell.align),
                    spacing: { before: 0, after: lIdx < cell.lines.length - 1 ? 20 : 0 },
                    children: buildTextRuns(line.runs, line.height, line.fontFamily),
                  }),
              )
            : [
                new Paragraph({
                  alignment: toDocxAlignment(cell.align),
                  spacing: { before: 0, after: 0 },
                  children: [new TextRun({ text: '' })],
                }),
              ];

        return new TableCell({
          width: { size: Math.max(360, spanWidthDxa), type: WidthType.DXA },
          ...(cell.colSpan > 1 ? { columnSpan: cell.colSpan } : {}),
          ...(cell.rowSpan > 1 ? { rowSpan: cell.rowSpan } : {}),
          ...(cell.fillHex
            ? { shading: { type: ShadingType.CLEAR, fill: cell.fillHex } }
            : {}),
          verticalAlign: toDocxVerticalAlign(cell.vAlign),
          borders: {
            top: toDocxBorder(cell.borders.top),
            bottom: toDocxBorder(cell.borders.bottom),
            left: toDocxBorder(cell.borders.left),
            right: toDocxBorder(cell.borders.right),
          },
          margins:
            table.kind === 'lattice'
              ? { top: 60, bottom: 60, left: 90, right: 90 }
              : { top: 30, bottom: 30, left: 40, right: 40 },
          children: cellParagraphs,
        });
      }),
    });
  });

  return new Table({
    width: { size: colWidthsDxa.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    columnWidths: colWidthsDxa,
    ...(indentPt > 8 ? { indent: { size: Math.round(indentPt * 20), type: WidthType.DXA } } : {}),
    rows: tableRows,
  });
}

function buildTextBlockParagraph(
  block: PdfTextBlock,
  spaceBeforeTw: number,
  spaceAfterTw = 40,
  compactLineSpacing = false,
): Paragraph {
  const first = block.lines[0];
  const mergedRuns = mergeWrappedLinesRuns(block.lines);

  if (block.kind === 'heading') {
    return new Paragraph({
      heading: block.headingLevel === 1 ? HeadingLevel.HEADING_1 : HeadingLevel.HEADING_2,
      alignment: toDocxAlignment(block.align),
      spacing: { before: spaceBeforeTw, after: spaceAfterTw },
      children: buildTextRuns(mergedRuns, first.height, first.fontFamily),
    });
  }

  if (block.kind === 'listItem') {
    const level = block.listLevel ?? 0;
    return new Paragraph({
      spacing: { before: spaceBeforeTw, after: spaceAfterTw },
      ...(block.ordered
        ? { numbering: { reference: ORDERED_LIST_REF, level } }
        : { bullet: { level } }),
      children: buildTextRuns(mergedRuns, first.height, first.fontFamily),
    });
  }

  const indentTw =
    block.indentPt && block.indentPt > 0 ? Math.round(block.indentPt * 20) : undefined;
  const maxRatio = compactLineSpacing ? 1.15 : 2.2;
  const clampedRatio = block.lineSpacingRatio ? Math.min(block.lineSpacingRatio, maxRatio) : undefined;
  const lineTw =
    clampedRatio && clampedRatio > 1.05
      ? Math.round(clampedRatio * 240)
      : undefined;

  return new Paragraph({
    alignment: toDocxAlignment(block.align),
    ...(indentTw ? { indent: { left: indentTw } } : {}),
    spacing: {
      before: spaceBeforeTw,
      after: spaceAfterTw,
      ...(lineTw ? { line: lineTw } : {}),
    },
    children: buildTextRuns(mergedRuns, first.height, first.fontFamily),
  });
}

function buildHeaderOrFooterParagraph(
  line: TextLine,
  contentLeftPt: number,
  contentRightPt: number,
): Paragraph {
  const align = detectTextAlignment(line.startX, line.endX, contentLeftPt, contentRightPt);
  return new Paragraph({
    alignment: toDocxAlignment(align),
    spacing: { before: 0, after: 0 },
    children: buildTextRuns(line.runs, line.height, line.fontFamily),
  });
}

function renderSlotsToDocxChildren(
  slots: PdfPageSlot[],
  startTopY: number,
  regionWidthPt: number,
  regionLeftPt: number,
  regionRightPt: number,
  availableBodyHeightPt = 720,
): (Paragraph | Table)[] {
  let prevY = startTopY;
  const rawGapsTw: number[] = [];
  let estimatedContentTw = 0;

  for (const slot of slots) {
    const topY = slot.kind === 'text' ? slot.y + slot.block.lines[0].height : slot.y;
    const gapPt = Math.max(0, prevY - topY);
    rawGapsTw.push(clamp(Math.round(gapPt * 20), 0, 1000));
    const slotH = Math.max(12, topY - slot.bottomY + (slot.kind === 'text' ? slot.block.lines[0].height : 0));
    estimatedContentTw += Math.round(slotH * 20) + 40;
    prevY = slot.bottomY;
  }

  const totalGapsTw = rawGapsTw.reduce((s, g) => s + g, 0);
  const maxBodyTw = Math.max(2880, Math.round(availableBodyHeightPt * 20 * 0.92));
  const tightPage = estimatedContentTw + totalGapsTw > maxBodyTw;
  const gapScale =
    tightPage && totalGapsTw > 0
      ? clamp((maxBodyTw - estimatedContentTw) / totalGapsTw, 0.15, 1)
      : 1;
  const spaceAfterTw = tightPage ? 20 : 40;

  const children: (Paragraph | Table)[] = [];

  for (let idx = 0; idx < slots.length; idx++) {
    const slot = slots[idx];
    const spaceBeforeTw = Math.round(rawGapsTw[idx] * gapScale);

    if (slot.kind === 'table') {
      children.push(buildEditableTable(slot.table, regionWidthPt, regionLeftPt));
    } else if (slot.kind === 'image') {
      const img = slot.image;
      const maxWpx = Math.round(regionWidthPt * (96 / 72));
      const rawWpx = Math.max(1, Math.round(img.widthPt * (96 / 72)));
      const rawHpx = Math.max(1, Math.round(img.heightPt * (96 / 72)));
      const scale = Math.min(1, maxWpx / rawWpx);
      const align = detectTextAlignment(
        img.x,
        img.x + img.widthPt,
        regionLeftPt,
        regionRightPt,
      );
      children.push(
        new Paragraph({
          alignment: toDocxAlignment(align),
          spacing: { before: spaceBeforeTw, after: spaceAfterTw },
          children: [
            new ImageRun({
              type: 'png',
              data: img.bytes,
              transformation: {
                width: Math.max(1, Math.round(rawWpx * scale)),
                height: Math.max(1, Math.round(rawHpx * scale)),
              },
            }),
          ],
        }),
      );
    } else {
      children.push(buildTextBlockParagraph(slot.block, spaceBeforeTw, spaceAfterTw, tightPage));
    }
  }

  return children;
}

function buildPageSections(page: PdfPageLayout): ISectionOptions[] {
  const wTw = Math.max(1440, Math.round(page.pageW * 20));
  const hTw = Math.max(1440, Math.round(page.pageH * 20));
  const isLandscape = wTw > hTw;
  const pageSizeProp = isLandscape
    ? { width: hTw, height: wTw, orientation: PageOrientation.LANDSCAPE }
    : { width: wTw, height: hTw, orientation: PageOrientation.PORTRAIT };

  if (page.fallbackSnapshotJpeg) {
    const imgW = Math.max(1, Math.floor(page.pageW * (96 / 72)) - 1);
    const imgH = Math.max(1, Math.floor(page.pageH * (96 / 72)) - 2);
    return [
      {
        properties: {
          page: {
            size: pageSizeProp,
            margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0, gutter: 0 },
          },
        },
        children: [
          new Paragraph({
            spacing: { before: 0, after: 0 },
            children: [
              new ImageRun({
                type: 'jpg' as const,
                data: page.fallbackSnapshotJpeg,
                transformation: { width: imgW, height: imgH },
              }),
            ],
          }),
        ],
      },
    ];
  }

  const contentLeftPt = page.marginsPt.left;
  const contentRightPt = page.pageW - page.marginsPt.right;
  const contentWidthPt = Math.max(120, contentRightPt - contentLeftPt);
  const startTopY = page.pageH - page.marginsPt.top;
  const availableBodyHeightPt = Math.max(144, page.pageH - page.marginsPt.top - page.marginsPt.bottom);

  const pageMargins = {
    top: Math.round(page.marginsPt.top * 20),
    right: Math.round(page.marginsPt.right * 20),
    bottom: Math.round(page.marginsPt.bottom * 20),
    left: Math.round(page.marginsPt.left * 20),
    header: 360,
    footer: 360,
    gutter: 0,
  };

  const headersAndFooters = {
    ...(page.headerLine
      ? {
          headers: {
            default: new Header({
              children: [
                buildHeaderOrFooterParagraph(page.headerLine, contentLeftPt, contentRightPt),
              ],
            }),
          },
        }
      : {}),
    ...(page.footerLine
      ? {
          footers: {
            default: new Footer({
              children: [
                buildHeaderOrFooterParagraph(page.footerLine, contentLeftPt, contentRightPt),
              ],
            }),
          },
        }
      : {}),
  };

  if (page.columnLayout) {
    const gutterTw = clamp(Math.round(page.columnLayout.spacePt * 20), 240, 720);
    const colWidthPt = Math.max(100, (contentWidthPt - page.columnLayout.spacePt) / 2);
    const leftColRightPt = contentLeftPt + colWidthPt;
    const rightColLeftPt = contentRightPt - colWidthPt;

    const topChildren = renderSlotsToDocxChildren(
      page.columnLayout.topSlots,
      startTopY,
      contentWidthPt,
      contentLeftPt,
      contentRightPt,
      availableBodyHeightPt,
    );
    const colsTopY =
      page.columnLayout.topSlots.length > 0
        ? page.columnLayout.topSlots[page.columnLayout.topSlots.length - 1].bottomY
        : startTopY;

    const leftChildren = renderSlotsToDocxChildren(
      page.columnLayout.leftSlots,
      colsTopY,
      colWidthPt,
      contentLeftPt,
      leftColRightPt,
      availableBodyHeightPt,
    );
    const rightChildren = renderSlotsToDocxChildren(
      page.columnLayout.rightSlots,
      colsTopY,
      colWidthPt,
      rightColLeftPt,
      contentRightPt,
      availableBodyHeightPt,
    );

    const twoColChildren: (Paragraph | Table)[] = [
      ...leftChildren,
      ...(leftChildren.length > 0 && rightChildren.length > 0
        ? [new Paragraph({ spacing: { before: 0, after: 0 }, children: [new ColumnBreak()] })]
        : []),
      ...rightChildren,
    ];

    if (topChildren.length === 0) {
      return [
        {
          properties: {
            page: { size: pageSizeProp, margin: pageMargins },
            column: { count: 2, space: gutterTw, equalWidth: true },
          },
          ...headersAndFooters,
          children:
            twoColChildren.length > 0
              ? twoColChildren
              : [new Paragraph({ children: [new TextRun({ text: '' })] })],
        },
      ];
    }

    return [
      {
        properties: { page: { size: pageSizeProp, margin: pageMargins } },
        ...headersAndFooters,
        children: topChildren,
      },
      {
        properties: {
          type: SectionType.CONTINUOUS,
          page: { size: pageSizeProp, margin: pageMargins },
          column: { count: 2, space: gutterTw, equalWidth: true },
        },
        children:
          twoColChildren.length > 0
            ? twoColChildren
            : [new Paragraph({ children: [new TextRun({ text: '' })] })],
      },
    ];
  }

  const children = renderSlotsToDocxChildren(
    page.slots,
    startTopY,
    contentWidthPt,
    contentLeftPt,
    contentRightPt,
    availableBodyHeightPt,
  );

  return [
    {
      properties: { page: { size: pageSizeProp, margin: pageMargins } },
      ...headersAndFooters,
      children:
        children.length > 0
          ? children
          : [new Paragraph({ children: [new TextRun({ text: '' })] })],
    },
  ];
}

export async function pdfToEditableDocx(
  buffer: ArrayBuffer,
  options: {
    ocr?: boolean;
    ocrMode?: OcrMode;
    ocrLanguage?: OcrLanguage;
    signal?: AbortSignal;
    onProgress?: ProgressCallback;
  } = {},
): Promise<Uint8Array> {
  const { signal, onProgress } = options;
  const layout = await extractPdfDocumentLayout(buffer, options);
  throwIfAborted(signal);

  const numberingLevels = [0, 1, 2, 3].map((level) => ({
    level,
    format: LevelFormat.DECIMAL,
    text: `%${level + 1}.`,
    alignment: AlignmentType.LEFT,
    style: {
      paragraph: {
        indent: { left: 360 * (level + 1), hanging: 360 },
      },
    },
  }));

  const outDoc = new Document({
    numbering: {
      config: [{ reference: ORDERED_LIST_REF, levels: numberingLevels }],
    },
    sections: layout.pages.flatMap(buildPageSections),
  });

  const arrayBuffer = await Packer.toArrayBuffer(outDoc);
  onProgress?.(1, 'process');
  return new Uint8Array(arrayBuffer);
}
