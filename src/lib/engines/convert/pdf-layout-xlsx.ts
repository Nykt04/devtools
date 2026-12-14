import writeXlsxFile, { type CellObject, type Row, type Sheet } from 'write-excel-file/universal-single-thread';
import { throwIfAborted, type ProgressCallback } from '../types';
import type { OcrLanguage, OcrMode, PdfExcelSheetMode } from './options';
import {
  extractPdfDocumentLayout,
  mergeWrappedLinesRuns,
  type PdfPageLayout,
} from './pdf-layout';
import type { PdfBorderEdge, PdfDetectedTable, PdfTableCell } from './pdf-table-detector';
import { enhanceXlsxPrintAndFreezeXml } from './tabular';

const clamp = (val: number, min: number, max: number): number => Math.max(min, Math.min(max, val));

const normalizeHeaderText = (text: string): string => text.replace(/\s+/g, ' ').trim().toLowerCase();

const tableHeaderSignature = (table: PdfDetectedTable): string[] | null => {
  const row0 = table.cells.filter((c) => c.row === 0);
  if (row0.length === 0 || row0.some((c) => c.rowSpan > 1)) return null;
  row0.sort((a, b) => a.col - b.col);
  return row0.map((c) => normalizeHeaderText(c.lines.map((l) => l.text).join(' ')));
};

function stitchConsecutiveTables(
  entries: Array<{ pageNum: number; table: PdfDetectedTable }>,
): PdfDetectedTable[] {
  if (entries.length === 0) return [];
  const stitched: Array<{ lastPageNum: number; table: PdfDetectedTable }> = [];

  for (const entry of entries) {
    const prev = stitched[stitched.length - 1];
    if (
      prev &&
      entry.pageNum === prev.lastPageNum + 1 &&
      prev.table.colCount === entry.table.colCount &&
      entry.table.rowCount > 1
    ) {
      const prevSig = tableHeaderSignature(prev.table);
      const nextSig = tableHeaderSignature(entry.table);
      if (
        prevSig &&
        nextSig &&
        prevSig.length === nextSig.length &&
        prevSig.some((h) => h.length > 0) &&
        prevSig.every((h, i) => h === nextSig[i])
      ) {
        const rowOffset = prev.table.rowCount - 1;
        const appendedCells = entry.table.cells
          .filter((c) => c.row >= 1)
          .map((c) => ({ ...c, row: c.row + rowOffset }));
        prev.table = {
          ...prev.table,
          rowCount: prev.table.rowCount + entry.table.rowCount - 1,
          cells: [...prev.table.cells, ...appendedCells],
        };
        prev.lastPageNum = entry.pageNum;
        continue;
      }
    }

    stitched.push({
      lastPageNum: entry.pageNum,
      table: { ...entry.table, cells: [...entry.table.cells] },
    });
  }

  return stitched.map((s) => s.table);
}

const stripCommas = (s: string): number => Number(s.replace(/,/g, ''));

function parseExcelTypedValue(
  rawText: string,
  isHeaderRow: boolean,
): Pick<CellObject, 'type' | 'value' | 'format' | 'wrap'> {
  const text = rawText.trim();
  const wrap = rawText.includes('\n') || text.length > 32;
  if (!text || isHeaderRow || /^-?0\d+$/.test(text)) {
    return { type: String, value: rawText, ...(wrap ? { wrap: true } : {}) };
  }

  const currencyPos = text.match(/^([+-]?)\s*([$€£¥₱])\s*(\d[\d,]*(?:\.\d+)?)$/);
  if (currencyPos) {
    const sign = currencyPos[1] === '-' ? -1 : 1;
    const val = sign * stripCommas(currencyPos[3]);
    if (Number.isFinite(val)) {
      return { type: Number, value: val, format: `"${currencyPos[2]}"#,##0.00` };
    }
  }

  const currencyNeg = text.match(/^\(([$€£¥₱])\s*(\d[\d,]*(?:\.\d+)?)\)$/);
  if (currencyNeg) {
    const val = -stripCommas(currencyNeg[2]);
    if (Number.isFinite(val)) {
      return { type: Number, value: val, format: `"${currencyNeg[1]}"#,##0.00` };
    }
  }

  const pct = text.match(/^([+-]?\d[\d,]*(?:\.\d+)?)%$/);
  if (pct) {
    const val = stripCommas(pct[1]) / 100;
    if (Number.isFinite(val)) {
      return { type: Number, value: val, format: '0.00%' };
    }
  }

  const negPlain = text.match(/^\((\d[\d,]*(?:\.\d+)?)\)$/);
  if (negPlain) {
    const val = -stripCommas(negPlain[1]);
    if (Number.isFinite(val)) {
      return { type: Number, value: val, format: '#,##0.00' };
    }
  }

  if (/^[+-]?(?:0|[1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)(?:\.\d+)?$/.test(text)) {
    const val = stripCommas(text);
    if (Number.isFinite(val) && Math.abs(val) <= Number.MAX_SAFE_INTEGER) {
      return {
        type: Number,
        value: val,
        format: text.includes('.') ? '#,##0.00' : '#,##0',
      };
    }
  }

  const isoDate = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDate) {
    const y = Number(isoDate[1]);
    const m = Number(isoDate[2]);
    const d = Number(isoDate[3]);
    const date = new Date(Date.UTC(y, m - 1, d));
    if (
      date.getUTCFullYear() === y &&
      date.getUTCMonth() === m - 1 &&
      date.getUTCDate() === d
    ) {
      return { type: Date, value: date, format: 'yyyy-mm-dd' };
    }
  }

  const lower = text.toLowerCase();
  if (lower === 'true' || lower === 'false') {
    return { type: Boolean, value: lower === 'true' };
  }

  return { type: String, value: rawText, ...(wrap ? { wrap: true } : {}) };
}

const mapBorderSide = (
  edge: PdfBorderEdge,
): { style: 'thin' | 'medium'; color: string } | null => {
  if (edge.style !== 'solid') return null;
  return {
    style: edge.widthPt >= 1.5 ? 'medium' : 'thin',
    color: `#${edge.colorHex}`,
  };
};

function buildStyledExcelCell(cell: PdfTableCell, isHeaderRow: boolean): CellObject {
  const rawText = cell.lines.map((l) => l.text).join('\n').trim();
  const typed = parseExcelTypedValue(rawText, isHeaderRow);
  const firstLine = cell.lines[0];
  const allRuns = cell.lines.flatMap((l) => l.runs);
  const isBold = isHeaderRow || (allRuns.length > 0 && allRuns.every((r) => !!r.bold));
  const isItalic = allRuns.length > 0 && allRuns.every((r) => !!r.italic);
  const textColorHex = allRuns.find((r) => r.colorHex)?.colorHex;

  const top = mapBorderSide(cell.borders.top);
  const bottom = mapBorderSide(cell.borders.bottom);
  const left = mapBorderSide(cell.borders.left);
  const right = mapBorderSide(cell.borders.right);

  return {
    ...typed,
    ...(firstLine ? { fontFamily: firstLine.fontFamily } : {}),
    ...(firstLine ? { fontSize: Math.round(clamp(firstLine.height, 8, 28)) } : {}),
    ...(isBold ? { fontWeight: 'bold' as const } : {}),
    ...(isItalic ? { fontStyle: 'italic' as const } : {}),
    ...(textColorHex ? { textColor: `#${textColorHex}` } : {}),
    ...(cell.fillHex ? { backgroundColor: `#${cell.fillHex}` } : {}),
    align: cell.align,
    alignVertical: cell.vAlign === 'middle' ? 'center' : cell.vAlign,
    ...(cell.colSpan > 1 ? { columnSpan: cell.colSpan } : {}),
    ...(cell.rowSpan > 1 ? { rowSpan: cell.rowSpan } : {}),
    ...(top ? { topBorderStyle: top.style, topBorderColor: top.color } : {}),
    ...(bottom ? { bottomBorderStyle: bottom.style, bottomBorderColor: bottom.color } : {}),
    ...(left ? { leftBorderStyle: left.style, leftBorderColor: left.color } : {}),
    ...(right ? { rightBorderStyle: right.style, rightBorderColor: right.color } : {}),
  } as CellObject;
}

interface BuiltSheetEntry {
  sheet: Sheet<Uint8Array>;
  meta: {
    orientation: 'portrait' | 'landscape';
    freezeHeader: boolean;
    rowHeightsPt?: number[];
  };
}

function buildTableGrid(table: PdfDetectedTable): {
  grid: Row[];
  maxCharsByCol: number[];
} {
  const grid: Row[] = Array.from({ length: Math.max(1, table.rowCount) }, () =>
    Array.from({ length: Math.max(1, table.colCount) }, () => null),
  );
  const maxCharsByCol = Array.from({ length: table.colCount }, () => 8);

  for (const cell of table.cells) {
    if (cell.row < 0 || cell.row >= table.rowCount || cell.col < 0 || cell.col >= table.colCount) {
      continue;
    }
    // Keep overshadowed slots null so write-excel-file does not throw on merged spans
    grid[cell.row][cell.col] = buildStyledExcelCell(cell, cell.row === 0);

    if (cell.colSpan === 1) {
      const longest = cell.lines.reduce((m, l) => Math.max(m, l.text.length), 0);
      maxCharsByCol[cell.col] = Math.max(maxCharsByCol[cell.col], longest);
    }
  }

  return { grid, maxCharsByCol };
}

function tableToSheetEntry(table: PdfDetectedTable, name: string): BuiltSheetEntry {
  const { grid, maxCharsByCol } = buildTableGrid(table);
  const columns = Array.from({ length: table.colCount }, (_, c) => {
    const ptWidth = table.colWidthsPt[c] ?? 60;
    const width = Math.round(clamp(Math.max(ptWidth / 5.5, maxCharsByCol[c] + 3), 10, 52));
    return { width };
  });
  const orientation = table.colCount > 6 ? ('landscape' as const) : ('portrait' as const);

  return {
    sheet: {
      sheet: name,
      data: grid,
      columns,
      ...(orientation === 'landscape' ? { orientation: 'landscape' as const } : {}),
    },
    meta: {
      orientation,
      freezeHeader: table.rowCount > 1,
      rowHeightsPt: table.rowHeightsPt,
    },
  };
}

function mergeTablesToSheetEntry(tables: PdfDetectedTable[], name: string): BuiltSheetEntry {
  if (tables.length === 1) {
    return tableToSheetEntry(tables[0], name);
  }

  const maxColCount = Math.max(1, ...tables.map((t) => t.colCount));
  const combinedGrid: Row[] = [];
  const combinedRowHeights: number[] = [];
  const colWidths = Array.from({ length: maxColCount }, () => 10);

  let prevHeaderSig: string[] | null = null;

  for (let tIdx = 0; tIdx < tables.length; tIdx++) {
    const table = tables[tIdx];
    const sig = tableHeaderSignature(table);
    const matchesPrevHeader = Boolean(
      prevHeaderSig &&
        sig &&
        prevHeaderSig.length === sig.length &&
        sig.some((h) => h.length > 0) &&
        prevHeaderSig.every((h, i) => h === sig[i]),
    );

    if (tIdx > 0 && !matchesPrevHeader) {
      combinedGrid.push(Array.from({ length: maxColCount }, () => null));
      combinedRowHeights.push(18);
    }

    const { grid, maxCharsByCol } = buildTableGrid(table);
    for (let c = 0; c < table.colCount; c++) {
      const ptWidth = table.colWidthsPt[c] ?? 60;
      const width = Math.round(clamp(Math.max(ptWidth / 5.5, maxCharsByCol[c] + 3), 10, 52));
      colWidths[c] = Math.max(colWidths[c], width);
    }

    const startRow = matchesPrevHeader && table.rowCount > 1 ? 1 : 0;
    for (let r = startRow; r < grid.length; r++) {
      const paddedRow: Row = [...grid[r]];
      while (paddedRow.length < maxColCount) {
        paddedRow.push(null);
      }
      combinedGrid.push(paddedRow);
      combinedRowHeights.push(table.rowHeightsPt?.[r] ?? 18);
    }

    prevHeaderSig = sig;
  }

  if (combinedGrid.length === 0) {
    combinedGrid.push(Array.from({ length: maxColCount }, () => null));
    combinedRowHeights.push(18);
  }

  const columns = colWidths.map((width) => ({ width }));
  const orientation = maxColCount > 6 ? ('landscape' as const) : ('portrait' as const);

  return {
    sheet: {
      sheet: name,
      data: combinedGrid,
      columns,
      ...(orientation === 'landscape' ? { orientation: 'landscape' as const } : {}),
    },
    meta: {
      orientation,
      freezeHeader: tables[0].rowCount > 1,
      rowHeightsPt: combinedRowHeights,
    },
  };
}

function extractPageTextRows(page: PdfPageLayout): Row[] {
  const rows: Row[] = [];
  for (const slot of page.slots) {
    if (slot.kind !== 'text') continue;
    const text = mergeWrappedLinesRuns(slot.block.lines)
      .map((r) => r.text)
      .join('')
      .trim();
    if (!text) continue;
    rows.push([
      {
        type: String,
        value: text,
        ...(slot.block.kind === 'heading' ? { fontWeight: 'bold' as const } : {}),
        wrap: text.length > 48,
      },
    ]);
  }
  return rows;
}

function pageTextToSheetEntry(page: PdfPageLayout, name: string): BuiltSheetEntry {
  const rows = extractPageTextRows(page);
  if (rows.length === 0) {
    rows.push([{ type: String, value: '' }]);
  }
  return {
    sheet: {
      sheet: name,
      data: rows,
      columns: [{ width: 64 }],
    },
    meta: { orientation: 'portrait', freezeHeader: false },
  };
}

export async function pdfToEditableXlsx(
  buffer: ArrayBuffer,
  options: {
    ocr?: boolean;
    ocrMode?: OcrMode;
    ocrLanguage?: OcrLanguage;
    excelSheetMode?: PdfExcelSheetMode;
    signal?: AbortSignal;
    onProgress?: ProgressCallback;
  } = {},
): Promise<Uint8Array> {
  const { excelSheetMode = 'auto', signal, onProgress } = options;
  const layout = await extractPdfDocumentLayout(buffer, options);
  throwIfAborted(signal);

  const tableEntries: Array<{ pageNum: number; table: PdfDetectedTable }> = [];
  for (const page of layout.pages) {
    for (const slot of page.slots) {
      if (slot.kind === 'table') {
        tableEntries.push({ pageNum: page.pageNum, table: slot.table });
      }
    }
  }

  let builtEntries: BuiltSheetEntry[];

  if (excelSheetMode === 'per-page') {
    builtEntries = layout.pages.map((page) => {
      const pageTables = page.slots
        .filter((s): s is Extract<typeof s, { kind: 'table' }> => s.kind === 'table')
        .map((s) => s.table);
      const sheetName = `Page ${page.pageNum}`;
      return pageTables.length > 0
        ? mergeTablesToSheetEntry(pageTables, sheetName)
        : pageTextToSheetEntry(page, sheetName);
    });
  } else if (excelSheetMode === 'single') {
    const stitchedTables = stitchConsecutiveTables(tableEntries);
    if (stitchedTables.length > 0) {
      builtEntries = [mergeTablesToSheetEntry(stitchedTables, 'Sheet1')];
    } else {
      const allRows = layout.pages.flatMap(extractPageTextRows);
      if (allRows.length === 0) {
        allRows.push([{ type: String, value: '' }]);
      }
      builtEntries = [
        {
          sheet: {
            sheet: 'Sheet1',
            data: allRows,
            columns: [{ width: 64 }],
          },
          meta: { orientation: 'portrait', freezeHeader: false },
        },
      ];
    }
  } else {
    const stitchedTables = stitchConsecutiveTables(tableEntries);
    builtEntries =
      stitchedTables.length > 0
        ? stitchedTables.map((t, idx) =>
            tableToSheetEntry(t, stitchedTables.length === 1 ? 'Sheet1' : `Table ${idx + 1}`),
          )
        : layout.pages.map((page) => pageTextToSheetEntry(page, `Page ${page.pageNum}`));
  }

  const sheets = builtEntries.map((e) => e.sheet);
  const sheetMetas = builtEntries.map((e) => e.meta);

  const writer =
    sheets.length === 1
      ? writeXlsxFile(sheets[0].data, {
          sheet: sheets[0].sheet,
          columns: sheets[0].columns,
          orientation: sheets[0].orientation,
        })
      : writeXlsxFile(sheets as unknown as Parameters<typeof writeXlsxFile>[0]);

  const outBuf = await writer.toArrayBuffer();
  const enhanced = enhanceXlsxPrintAndFreezeXml(new Uint8Array(outBuf), sheetMetas);
  onProgress?.(1, 'process');
  return enhanced;
}
