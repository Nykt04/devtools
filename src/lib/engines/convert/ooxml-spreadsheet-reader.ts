import { unzipSync } from 'fflate';
import {
  DEFAULT_GRID_BORDER,
  NO_BORDER_EDGE,
  type BorderEdge,
  type CellBorders,
  type DocumentSection,
  type StyledBlock,
  type StyledDocument,
  type StyledTableCell,
  type StyledTableRow,
  type TextAlign,
} from './document-ir';
import {
  attr,
  collectText,
  findChild,
  findChildren,
  findDescendants,
  inspectOfficeContainer,
  parseXml,
  type XmlNode,
} from './ooxml-xml';
import type { PageOrientationOption } from './options';
import { parseChartXml, renderChartDataToPng } from './spreadsheet-chart';
import {
  builtinNumFmt,
  evaluateFormulaFallback,
  formatExcelValue,
  parseCellRef,
  resolveThemeColor,
} from './spreadsheet-format';
import type { TableSheet } from './tabular';

export interface StyledSheetCell {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  displayText: string;
  rawValue: string | number | boolean | Date | null;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  fontFamily?: string;
  fontSizePt?: number;
  colorHex?: string;
  fillHex?: string;
  align?: TextAlign;
  vAlign?: 'top' | 'middle' | 'bottom';
  wrap?: boolean;
  href?: string;
  borders: CellBorders;
}

export interface StyledWorksheet {
  name: string;
  rowCount: number;
  colCount: number;
  colWidthsPt: number[];
  rowHeightsPt: number[];
  cells: StyledSheetCell[];
  plainRows: string[][];
  showGridLines: boolean;
  orientation: 'portrait' | 'landscape';
  fitToPageWidth: boolean;
  frozenRows: number;
  frozenCols: number;
  marginsPt: { top: number; right: number; bottom: number; left: number };
  images: Array<{ bytes: Uint8Array; mime: 'image/png' | 'image/jpeg'; widthPt: number; heightPt: number; alt?: string }>;
}

export interface StyledWorkbook {
  sheets: StyledWorksheet[];
}

interface ParsedStyleTable {
  numFmts: Map<number, string>;
  fonts: Array<{
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strike?: boolean;
    sizePt?: number;
    family?: string;
    colorHex?: string;
  }>;
  fills: Array<string | undefined>;
  borders: CellBorders[];
  xfs: Array<{
    numFmtId: number;
    fontId: number;
    fillId: number;
    borderId: number;
    align?: TextAlign;
    vAlign?: 'top' | 'middle' | 'bottom';
    wrap?: boolean;
  }>;
}

const decoder = new TextDecoder();
const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

function resolveZipPath(baseDir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = `${baseDir}/${target}`.split('/');
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === '.') continue;
    if (p === '..') out.pop();
    else out.push(p);
  }
  return out.join('/');
}

function parseColorNode(node: XmlNode | undefined, themePalette: string[]): string | undefined {
  if (!node) return undefined;
  const rgbRaw = attr(node, 'rgb');
  if (rgbRaw && /^[0-9A-Fa-f]{6,8}$/.test(rgbRaw)) {
    const hex = rgbRaw.length === 8 ? rgbRaw.slice(2) : rgbRaw;
    return hex.toUpperCase();
  }
  const themeRaw = attr(node, 'theme');
  if (themeRaw !== undefined) {
    const idx = Number(themeRaw);
    const tintRaw = attr(node, 'tint');
    const tint = tintRaw !== undefined ? Number(tintRaw) : undefined;
    if (Number.isFinite(idx)) return resolveThemeColor(idx, tint, themePalette);
  }
  return undefined;
}

function parseThemePalette(files: Record<string, Uint8Array>): string[] {
  const raw = files['xl/theme/theme1.xml'];
  if (!raw) return [];
  const root = parseXml(decoder.decode(raw));
  const clrScheme = findDescendants(root, 'clrScheme')[0];
  if (!clrScheme) return [];
  const order = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
  return order.map((tag) => {
    const el = findChild(clrScheme, tag);
    const srgb = el ? findChild(el, 'srgbClr') : undefined;
    const sys = el ? findChild(el, 'sysClr') : undefined;
    return (attr(srgb, 'val') ?? attr(sys, 'lastClr') ?? '000000').toUpperCase();
  });
}

function parseStylesXml(files: Record<string, Uint8Array>, themePalette: string[]): ParsedStyleTable {
  const numFmts = new Map<number, string>();
  const fonts: ParsedStyleTable['fonts'] = [];
  const fills: ParsedStyleTable['fills'] = [];
  const borders: CellBorders[] = [];
  const xfs: ParsedStyleTable['xfs'] = [];

  const raw = files['xl/styles.xml'];
  if (!raw) return { numFmts, fonts, fills, borders, xfs };
  const root = parseXml(decoder.decode(raw));

  const numFmtsNode = findChild(root, 'numFmts');
  if (numFmtsNode) {
    for (const nf of findChildren(numFmtsNode, 'numFmt')) {
      const id = Number(attr(nf, 'numFmtId'));
      const code = attr(nf, 'formatCode');
      if (Number.isFinite(id) && code) numFmts.set(id, code);
    }
  }

  const fontsNode = findChild(root, 'fonts');
  if (fontsNode) {
    for (const f of findChildren(fontsNode, 'font')) {
      const sz = Number(attr(findChild(f, 'sz'), 'val'));
      const fam = attr(findChild(f, 'name'), 'val');
      const colorHex = parseColorNode(findChild(f, 'color'), themePalette);
      fonts.push({
        bold: Boolean(findChild(f, 'b')),
        italic: Boolean(findChild(f, 'i')),
        underline: Boolean(findChild(f, 'u')),
        strike: Boolean(findChild(f, 'strike')),
        sizePt: Number.isFinite(sz) ? sz : undefined,
        family: fam,
        colorHex,
      });
    }
  }

  const fillsNode = findChild(root, 'fills');
  if (fillsNode) {
    for (const fl of findChildren(fillsNode, 'fill')) {
      const pat = findChild(fl, 'patternFill');
      const patType = attr(pat, 'patternType');
      if (pat && patType === 'solid') {
        const fg = parseColorNode(findChild(pat, 'fgColor'), themePalette);
        fills.push(fg && fg !== 'FFFFFF' ? fg : undefined);
      } else {
        fills.push(undefined);
      }
    }
  }

  const mapEdge = (node: XmlNode | undefined): BorderEdge => {
    const style = attr(node, 'style');
    if (!node || !style || style === 'none') return NO_BORDER_EDGE;
    const widthPt = style === 'thick' ? 1.8 : style === 'medium' ? 1.2 : 0.6;
    const colorHex = parseColorNode(findChild(node, 'color'), themePalette) ?? '334155';
    return { style: 'solid', widthPt, colorHex };
  };

  const bordersNode = findChild(root, 'borders');
  if (bordersNode) {
    for (const b of findChildren(bordersNode, 'border')) {
      borders.push({
        top: mapEdge(findChild(b, 'top')),
        bottom: mapEdge(findChild(b, 'bottom')),
        left: mapEdge(findChild(b, 'left')),
        right: mapEdge(findChild(b, 'right')),
      });
    }
  }

  const cellXfs = findChild(root, 'cellXfs');
  if (cellXfs) {
    for (const xf of findChildren(cellXfs, 'xf')) {
      const al = findChild(xf, 'alignment');
      const h = attr(al, 'horizontal');
      const v = attr(al, 'vertical');
      xfs.push({
        numFmtId: Number(attr(xf, 'numFmtId') ?? '0'),
        fontId: Number(attr(xf, 'fontId') ?? '0'),
        fillId: Number(attr(xf, 'fillId') ?? '0'),
        borderId: Number(attr(xf, 'borderId') ?? '0'),
        align:
          h === 'center' ? 'center' : h === 'right' ? 'right' : h === 'justify' ? 'justify' : h === 'left' ? 'left' : undefined,
        vAlign: v === 'center' ? 'middle' : v === 'bottom' ? 'bottom' : v === 'top' ? 'top' : undefined,
        wrap: attr(al, 'wrapText') === '1',
      });
    }
  }

  return { numFmts, fonts, fills, borders, xfs };
}

function parseSharedStrings(files: Record<string, Uint8Array>): string[] {
  const raw = files['xl/sharedStrings.xml'];
  if (!raw) return [];
  const root = parseXml(decoder.decode(raw));
  return findChildren(root, 'si').map((si) =>
    findDescendants(si, 't')
      .map((t) => collectText(t))
      .join(''),
  );
}

function parseRelsMap(
  files: Record<string, Uint8Array>,
  relsPath: string,
  baseDir: string,
): Map<string, { target: string; external: boolean }> {
  const map = new Map<string, { target: string; external: boolean }>();
  const raw = files[relsPath];
  if (!raw) return map;
  const root = parseXml(decoder.decode(raw));
  for (const rel of findChildren(root, 'Relationship')) {
    const id = attr(rel, 'Id');
    const target = attr(rel, 'Target');
    if (!id || !target) continue;
    const external = attr(rel, 'TargetMode') === 'External';
    map.set(id, {
      target: external ? target : resolveZipPath(baseDir, target),
      external,
    });
  }
  return map;
}

function parsePrintAreaBounds(
  formula: string | undefined,
): { r0: number; c0: number; r1: number; c1: number } | null {
  if (!formula) return null;
  const firstArea = formula.split(',')[0];
  const bang = firstArea.lastIndexOf('!');
  const rangePart = bang >= 0 ? firstArea.slice(bang + 1) : firstArea;
  const [startStr, endStr] = rangePart.split(':');
  const a = parseCellRef(startStr ?? '');
  const b = parseCellRef(endStr ?? startStr ?? '');
  if (!a || !b) return null;
  return {
    r0: Math.min(a.row, b.row),
    c0: Math.min(a.col, b.col),
    r1: Math.max(a.row, b.row),
    c1: Math.max(a.col, b.col),
  };
}

function extractSheetImagesAndCharts(
  files: Record<string, Uint8Array>,
  sheetRoot: XmlNode,
  sheetRels: Map<string, { target: string; external: boolean }>,
): StyledWorksheet['images'] {
  const out: StyledWorksheet['images'] = [];
  for (const drawingEl of findChildren(sheetRoot, 'drawing')) {
    const rId = attr(drawingEl, 'r:id');
    const rel = rId ? sheetRels.get(rId) : undefined;
    if (!rel || !files[rel.target]) continue;

    const drawingPath = rel.target;
    const drawingDir = drawingPath.includes('/') ? drawingPath.slice(0, drawingPath.lastIndexOf('/')) : '';
    const drawingFile = drawingPath.slice(drawingPath.lastIndexOf('/') + 1);
    const drawingRels = parseRelsMap(
      files,
      `${drawingDir}/_rels/${drawingFile}.rels`,
      drawingDir,
    );
    const drawingRoot = parseXml(decoder.decode(files[drawingPath]));

    for (const blip of findDescendants(drawingRoot, 'blip')) {
      const imgId = attr(blip, 'r:embed') ?? attr(blip, 'r:link');
      const imgRel = imgId ? drawingRels.get(imgId) : undefined;
      if (!imgRel || !files[imgRel.target]) continue;
      const bytes = files[imgRel.target];
      const mime =
        bytes[0] === 0xff && bytes[1] === 0xd8
          ? 'image/jpeg'
          : bytes[0] === 0x89 && bytes[1] === 0x50
            ? 'image/png'
            : null;
      if (mime) out.push({ bytes, mime, widthPt: 420, heightPt: 250 });
    }

    for (const chartEl of findDescendants(drawingRoot, 'chart')) {
      const cId = attr(chartEl, 'r:id');
      const cRel = cId ? drawingRels.get(cId) : undefined;
      if (!cRel || !files[cRel.target]) continue;
      const parsed = parseChartXml(decoder.decode(files[cRel.target]));
      if (!parsed) continue;
      const pngBytes = renderChartDataToPng(parsed);
      out.push({
        bytes: pngBytes,
        mime: 'image/png',
        widthPt: 460,
        heightPt: 260,
        alt: parsed.title ?? 'Spreadsheet chart',
      });
    }
  }
  return out;
}

interface SpreadsheetLayoutOverrides {
  pageOrientation?: PageOrientationOption;
  fitToWidth?: boolean;
}

function parseXlsxWorkbook(
  files: Record<string, Uint8Array>,
  sheetName?: string,
  layoutOverrides?: SpreadsheetLayoutOverrides,
): StyledWorkbook {
  const wbBytes = files['xl/workbook.xml'];
  if (!wbBytes) throw new Error('This XLSX file is missing xl/workbook.xml.');
  const wbRoot = parseXml(decoder.decode(wbBytes));
  const wbRels = parseRelsMap(files, 'xl/_rels/workbook.xml.rels', 'xl');
  const wbPr = findChild(wbRoot, 'workbookPr');
  const date1904 = attr(wbPr, 'date1904') === '1';

  const printAreas = new Map<string, ReturnType<typeof parsePrintAreaBounds>>();
  const defNames = findChild(wbRoot, 'definedNames');
  if (defNames) {
    for (const dn of findChildren(defNames, 'definedName')) {
      if (attr(dn, 'name') === '_xlnm.Print_Area') {
        const idx = Number(attr(dn, 'localSheetId') ?? '0');
        printAreas.set(String(idx), parsePrintAreaBounds(collectText(dn)));
      }
    }
  }

  const themePalette = parseThemePalette(files);
  const styles = parseStylesXml(files, themePalette);
  const sst = parseSharedStrings(files);

  const sheetsNode = findChild(wbRoot, 'sheets');
  const sheetNodes = sheetsNode ? findChildren(sheetsNode, 'sheet') : [];
  const sheets: StyledWorksheet[] = [];

  for (let sIdx = 0; sIdx < sheetNodes.length; sIdx++) {
    const sNode = sheetNodes[sIdx];
    const name = attr(sNode, 'name') ?? `Sheet${sIdx + 1}`;
    const state = attr(sNode, 'state');
    if (sheetName && sheetName !== '__all__' && name !== sheetName) continue;
    if (!sheetName && state === 'hidden') continue;

    const rId = attr(sNode, 'r:id');
    const rel = rId ? wbRels.get(rId) : undefined;
    if (!rel || !files[rel.target]) continue;

    const sheetPath = rel.target;
    const sheetDir = sheetPath.includes('/') ? sheetPath.slice(0, sheetPath.lastIndexOf('/')) : '';
    const sheetFile = sheetPath.slice(sheetPath.lastIndexOf('/') + 1);
    const sheetRels = parseRelsMap(files, `${sheetDir}/_rels/${sheetFile}.rels`, sheetDir);
    const sRoot = parseXml(decoder.decode(files[sheetPath]));

    const sheetView = findDescendants(sRoot, 'sheetView')[0];
    const showGridLines = attr(sheetView, 'showGridLines') !== '0';
    const pane = sheetView ? findChild(sheetView, 'pane') : undefined;
    const frozenCols = Number(attr(pane, 'xSplit') ?? '0') || 0;
    const frozenRows = Number(attr(pane, 'ySplit') ?? '0') || 0;

    const pageSetUpPr = findDescendants(sRoot, 'pageSetUpPr')[0];
    const fitToPage = attr(pageSetUpPr, 'fitToPage') === '1';
    const pageSetup = findChild(sRoot, 'pageSetup');
    const explicitOrient = attr(pageSetup, 'orientation');
    const fitToWidth = Number(attr(pageSetup, 'fitToWidth') ?? '0');

    const pmNode = findChild(sRoot, 'pageMargins');
    const marginsPt = {
      top: clamp(Number(attr(pmNode, 'top') ?? '0.5') * 72, 18, 90),
      right: clamp(Number(attr(pmNode, 'right') ?? '0.4') * 72, 18, 90),
      bottom: clamp(Number(attr(pmNode, 'bottom') ?? '0.5') * 72, 18, 90),
      left: clamp(Number(attr(pmNode, 'left') ?? '0.4') * 72, 18, 90),
    };

    const hiddenCols = new Set<number>();
    const rawColWidths = new Map<number, number>();
    const colsNode = findChild(sRoot, 'cols');
    if (colsNode) {
      for (const col of findChildren(colsNode, 'col')) {
        const minC = Number(attr(col, 'min') ?? '1') - 1;
        const maxC = Number(attr(col, 'max') ?? '1') - 1;
        const wChars = Number(attr(col, 'width') ?? '10');
        const hidden = attr(col, 'hidden') === '1';
        for (let c = minC; c <= Math.min(maxC, minC + 100); c++) {
          if (hidden) hiddenCols.add(c);
          if (Number.isFinite(wChars) && wChars > 0) rawColWidths.set(c, clamp(wChars * 5.4, 28, 260));
        }
      }
    }

    const hyperlinkMap = new Map<string, string>();
    const hlNode = findChild(sRoot, 'hyperlinks');
    if (hlNode) {
      for (const hl of findChildren(hlNode, 'hyperlink')) {
        const ref = attr(hl, 'ref');
        const hrId = attr(hl, 'r:id');
        const hRel = hrId ? sheetRels.get(hrId) : undefined;
        if (ref && hRel?.external) hyperlinkMap.set(ref, hRel.target);
      }
    }

    interface RawCellEntry {
      r: number;
      c: number;
      typeAttr?: string;
      styleIdx: number;
      rawText?: string;
      formula?: string;
    }

    const rawCells = new Map<string, RawCellEntry>();
    const rowHeightMap = new Map<number, number>();
    const hiddenRows = new Set<number>();
    let maxRow = 0;
    let maxCol = 0;

    const sheetData = findChild(sRoot, 'sheetData');
    if (sheetData) {
      for (const rowNode of findChildren(sheetData, 'row')) {
        const rIdx = Number(attr(rowNode, 'r') ?? '1') - 1;
        if (attr(rowNode, 'hidden') === '1') hiddenRows.add(rIdx);
        const ht = Number(attr(rowNode, 'ht'));
        if (Number.isFinite(ht) && ht > 0) rowHeightMap.set(rIdx, ht);

        for (const cNode of findChildren(rowNode, 'c')) {
          const ref = attr(cNode, 'r');
          const pos = ref ? parseCellRef(ref) : null;
          if (!pos) continue;
          const typeAttr = attr(cNode, 't');
          const styleIdx = Number(attr(cNode, 's') ?? '0');
          const fNode = findChild(cNode, 'f');
          const vNode = findChild(cNode, 'v');
          const isNode = findChild(cNode, 'is');
          const rawText = isNode
            ? findDescendants(isNode, 't')
                .map((t) => collectText(t))
                .join('')
            : vNode
              ? collectText(vNode)
              : undefined;

          rawCells.set(`${pos.row}:${pos.col}`, {
            r: pos.row,
            c: pos.col,
            typeAttr,
            styleIdx,
            rawText,
            formula: fNode ? collectText(fNode) : undefined,
          });
          maxRow = Math.max(maxRow, pos.row);
          maxCol = Math.max(maxCol, pos.col);
        }
      }
    }

    const printArea = printAreas.get(String(sIdx));
    const rStart = printArea ? printArea.r0 : 0;
    const cStart = printArea ? printArea.c0 : 0;
    const rEnd = printArea ? Math.min(maxRow, printArea.r1) : maxRow;
    const cEnd = printArea ? Math.min(maxCol, printArea.c1) : maxCol;

    const evalCache = new Map<string, number | string | null>();
    const resolveRawVal = (r: number, c: number, depth = 0): number | string | boolean | null => {
      const key = `${r}:${c}`;
      if (evalCache.has(key)) return evalCache.get(key) ?? null;
      const entry = rawCells.get(key);
      if (!entry) return null;
      if (entry.typeAttr === 's') {
        return sst[Number(entry.rawText ?? '')] ?? '';
      }
      if (entry.typeAttr === 'inlineStr' || entry.typeAttr === 'str' || entry.typeAttr === 'e') {
        return entry.rawText ?? '';
      }
      if (entry.typeAttr === 'b') {
        return entry.rawText === '1';
      }
      if (entry.rawText !== undefined && entry.rawText !== '') {
        const n = Number(entry.rawText);
        if (Number.isFinite(n)) {
          evalCache.set(key, n);
          return n;
        }
        return entry.rawText;
      }
      if (entry.formula && depth < 12) {
        const computed = evaluateFormulaFallback(
          entry.formula,
          (rr, cc) => {
            const v = resolveRawVal(rr, cc, depth + 1);
            return typeof v === 'boolean' ? (v ? 1 : 0) : v;
          },
          depth + 1,
        );
        evalCache.set(key, computed);
        return computed;
      }
      return null;
    };

    const activeRows: number[] = [];
    for (let r = rStart; r <= rEnd; r++) if (!hiddenRows.has(r)) activeRows.push(r);
    const activeCols: number[] = [];
    for (let c = cStart; c <= cEnd; c++) if (!hiddenCols.has(c)) activeCols.push(c);

    if (activeRows.length === 0) activeRows.push(0);
    if (activeCols.length === 0) activeCols.push(0);

    const rowMap = new Map<number, number>();
    activeRows.forEach((origR, idx) => rowMap.set(origR, idx));
    const colMap = new Map<number, number>();
    activeCols.forEach((origC, idx) => colMap.set(origC, idx));

    const mergesNode = findChild(sRoot, 'mergeCells');
    const mergeSpanMap = new Map<string, { rowSpan: number; colSpan: number }>();
    const shadowed = new Set<string>();
    if (mergesNode) {
      for (const mc of findChildren(mergesNode, 'mergeCell')) {
        const [sRef, eRef] = (attr(mc, 'ref') ?? '').split(':');
        const a = parseCellRef(sRef ?? '');
        const b = parseCellRef(eRef ?? '');
        if (!a || !b) continue;
        const rr0 = rowMap.get(a.row);
        const cc0 = colMap.get(a.col);
        const rr1 = rowMap.get(b.row);
        const cc1 = colMap.get(b.col);
        if (rr0 === undefined || cc0 === undefined || rr1 === undefined || cc1 === undefined) continue;
        const rowSpan = Math.max(1, rr1 - rr0 + 1);
        const colSpan = Math.max(1, cc1 - cc0 + 1);
        mergeSpanMap.set(`${rr0}:${cc0}`, { rowSpan, colSpan });
        const endR = rr0 + rowSpan;
        const endC = cc0 + colSpan;
        for (let rr: number = rr0; rr < endR; rr++) {
          for (let cc: number = cc0; cc < endC; cc++) {
            if (rr !== rr0 || cc !== cc0) shadowed.add(`${rr}:${cc}`);
          }
        }
      }
    }

    const plainRows: string[][] = Array.from({ length: activeRows.length }, () =>
      Array.from({ length: activeCols.length }, () => ''),
    );
    const cells: StyledSheetCell[] = [];
    const autoWidths = Array.from({ length: activeCols.length }, () => 36);

    const defaultGridBorders: CellBorders = showGridLines
      ? { top: DEFAULT_GRID_BORDER, bottom: DEFAULT_GRID_BORDER, left: DEFAULT_GRID_BORDER, right: DEFAULT_GRID_BORDER }
      : { top: NO_BORDER_EDGE, bottom: NO_BORDER_EDGE, left: NO_BORDER_EDGE, right: NO_BORDER_EDGE };

    for (let r = 0; r < activeRows.length; r++) {
      const origR = activeRows[r];
      for (let c = 0; c < activeCols.length; c++) {
        const origC = activeCols[c];
        const entry = rawCells.get(`${origR}:${origC}`);
        const xf = entry ? styles.xfs[entry.styleIdx] : undefined;
        const font = xf ? styles.fonts[xf.fontId] : undefined;
        const fillHex = xf ? styles.fills[xf.fillId] : undefined;
        const customBorder = xf ? styles.borders[xf.borderId] : undefined;
        const numFmt = xf ? styles.numFmts.get(xf.numFmtId) ?? builtinNumFmt(xf.numFmtId) : 'General';
        const rawVal = entry ? resolveRawVal(origR, origC) : null;
        const displayText = formatExcelValue(rawVal, numFmt, date1904);

        plainRows[r][c] = displayText;
        if (!rawColWidths.has(origC)) {
          autoWidths[c] = Math.max(autoWidths[c], clamp(displayText.length * 5.6 + 14, 38, 220));
        }

        if (shadowed.has(`${r}:${c}`)) continue;
        const span = mergeSpanMap.get(`${r}:${c}`) ?? { rowSpan: 1, colSpan: 1 };
        const align: TextAlign =
          xf?.align ?? (typeof rawVal === 'number' ? 'right' : typeof rawVal === 'boolean' ? 'center' : 'left');

        const borders: CellBorders = customBorder
          ? {
              top: customBorder.top.style === 'solid' ? customBorder.top : defaultGridBorders.top,
              bottom: customBorder.bottom.style === 'solid' ? customBorder.bottom : defaultGridBorders.bottom,
              left: customBorder.left.style === 'solid' ? customBorder.left : defaultGridBorders.left,
              right: customBorder.right.style === 'solid' ? customBorder.right : defaultGridBorders.right,
            }
          : defaultGridBorders;

        const refStr = `${String.fromCharCode(65 + (origC % 26))}${origR + 1}`;
        cells.push({
          row: r,
          col: c,
          rowSpan: span.rowSpan,
          colSpan: span.colSpan,
          displayText,
          rawValue: rawVal,
          bold: font?.bold,
          italic: font?.italic,
          underline: font?.underline,
          strike: font?.strike,
          fontFamily: font?.family,
          fontSizePt: font?.sizePt,
          colorHex: font?.colorHex,
          fillHex,
          align,
          vAlign: xf?.vAlign ?? 'middle',
          wrap: xf?.wrap,
          href: hyperlinkMap.get(refStr),
          borders,
        });
      }
    }

    const colWidthsPt = activeCols.map((origC, idx) => rawColWidths.get(origC) ?? autoWidths[idx]);
    const rowHeightsPt = activeRows.map((origR) => rowHeightMap.get(origR) ?? 18);
    const totalW = colWidthsPt.reduce((s, w) => s + w, 0);
    const derivedOrientation: 'portrait' | 'landscape' =
      explicitOrient === 'landscape'
        ? 'landscape'
        : explicitOrient === 'portrait'
          ? 'portrait'
          : totalW > 480 || activeCols.length > 5
            ? 'landscape'
            : 'portrait';
    const orientation: 'portrait' | 'landscape' =
      layoutOverrides?.pageOrientation === 'portrait' ||
      layoutOverrides?.pageOrientation === 'landscape'
        ? layoutOverrides.pageOrientation
        : derivedOrientation;

    const derivedFitToPageWidth = fitToPage ? fitToWidth !== 0 : activeCols.length <= 12;

    sheets.push({
      name,
      rowCount: activeRows.length,
      colCount: activeCols.length,
      colWidthsPt,
      rowHeightsPt,
      cells,
      plainRows,
      showGridLines,
      orientation,
      fitToPageWidth:
        layoutOverrides?.fitToWidth !== undefined
          ? layoutOverrides.fitToWidth
          : derivedFitToPageWidth,
      frozenRows,
      frozenCols,
      marginsPt,
      images: extractSheetImagesAndCharts(files, sRoot, sheetRels),
    });
  }

  return { sheets };
}

// shortcut: legacy BIFF8 .xls extracts values, number formats, formulas, and merges without cell borders/fills, upgrade with a BIFF8 XF/PALETTE record parser if legacy .xls visual styling is required
async function parseLegacyXlsWorkbook(
  bytes: Uint8Array,
  sheetName?: string,
  layoutOverrides?: SpreadsheetLayoutOverrides,
): Promise<StyledWorkbook> {
  const XLSX = await import('@e965/xlsx');
  const wb = XLSX.read(bytes, { type: 'array', cellNF: true, cellFormula: true, raw: false });
  const targetNames =
    sheetName && sheetName !== '__all__'
      ? wb.SheetNames.filter((n) => n === sheetName)
      : wb.SheetNames;

  const sheets: StyledWorksheet[] = [];
  for (const name of targetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : { s: { r: 0, c: 0 }, e: { r: 0, c: 0 } };
    const rowCount = Math.max(1, range.e.r - range.s.r + 1);
    const colCount = Math.max(1, range.e.c - range.s.c + 1);
    const merges = ws['!merges'] ?? [];
    const mergeMap = new Map<string, { rowSpan: number; colSpan: number }>();
    const shadowed = new Set<string>();

    for (const m of merges) {
      const r0 = m.s.r - range.s.r;
      const c0 = m.s.c - range.s.c;
      const rowSpan = Math.max(1, m.e.r - m.s.r + 1);
      const colSpan = Math.max(1, m.e.c - m.s.c + 1);
      mergeMap.set(`${r0}:${c0}`, { rowSpan, colSpan });
      for (let rr = r0; rr < r0 + rowSpan; rr++) {
        for (let cc = c0; cc < c0 + colSpan; cc++) {
          if (rr !== r0 || cc !== c0) shadowed.add(`${rr}:${cc}`);
        }
      }
    }

    const plainRows: string[][] = Array.from({ length: rowCount }, () =>
      Array.from({ length: colCount }, () => ''),
    );
    const cells: StyledSheetCell[] = [];
    const colWidthsPt = Array.from({ length: colCount }, (_, cIdx) => {
      const wch = ws['!cols']?.[cIdx]?.wch;
      return wch ? clamp(wch * 5.4, 32, 240) : 52;
    });
    const rowHeightsPt = Array.from({ length: rowCount }, (_, rIdx) => {
      const hpt = ws['!rows']?.[rIdx]?.hpt;
      return hpt ? clamp(hpt, 14, 120) : 18;
    });
    const gridBorders: CellBorders = {
      top: DEFAULT_GRID_BORDER,
      bottom: DEFAULT_GRID_BORDER,
      left: DEFAULT_GRID_BORDER,
      right: DEFAULT_GRID_BORDER,
    };

    for (let r = 0; r < rowCount; r++) {
      for (let c = 0; c < colCount; c++) {
        const addr = XLSX.utils.encode_cell({ r: range.s.r + r, c: range.s.c + c });
        const cell = ws[addr];
        const formatted = cell
          ? cell.w ?? formatExcelValue(cell.v ?? null, cell.z ?? 'General')
          : '';
        plainRows[r][c] = formatted;
        colWidthsPt[c] = Math.max(colWidthsPt[c], clamp(formatted.length * 5.5 + 14, 36, 220));
        if (shadowed.has(`${r}:${c}`)) continue;
        const span = mergeMap.get(`${r}:${c}`) ?? { rowSpan: 1, colSpan: 1 };
        const isNum = cell?.t === 'n';
        cells.push({
          row: r,
          col: c,
          rowSpan: span.rowSpan,
          colSpan: span.colSpan,
          displayText: formatted,
          rawValue: cell?.v ?? null,
          bold: r === 0,
          align: isNum ? 'right' : 'left',
          vAlign: 'middle',
          borders: gridBorders,
        });
      }
    }

    const derivedOrientation: 'portrait' | 'landscape' =
      colCount > 5 ? 'landscape' : 'portrait';
    const orientation: 'portrait' | 'landscape' =
      layoutOverrides?.pageOrientation === 'portrait' ||
      layoutOverrides?.pageOrientation === 'landscape'
        ? layoutOverrides.pageOrientation
        : derivedOrientation;

    sheets.push({
      name,
      rowCount,
      colCount,
      colWidthsPt,
      rowHeightsPt,
      cells,
      plainRows,
      showGridLines: true,
      orientation,
      fitToPageWidth:
        layoutOverrides?.fitToWidth !== undefined ? layoutOverrides.fitToWidth : colCount <= 12,
      frozenRows: 1,
      frozenCols: 0,
      marginsPt: { top: 36, right: 28, bottom: 36, left: 28 },
      images: [],
    });
  }

  return { sheets };
}

export async function readSpreadsheetWorkbook(
  buffer: ArrayBuffer,
  options: {
    sheetName?: string;
    formatHint?: 'xlsx' | 'xls';
    pageOrientation?: PageOrientationOption;
    fitToWidth?: boolean;
  } = {},
): Promise<StyledWorkbook> {
  const bytes = new Uint8Array(buffer);
  const kind = inspectOfficeContainer(bytes, options.formatHint ?? 'xlsx');
  const layoutOverrides: SpreadsheetLayoutOverrides = {
    pageOrientation: options.pageOrientation,
    fitToWidth: options.fitToWidth,
  };
  if (kind === 'ole2') {
    return parseLegacyXlsWorkbook(bytes, options.sheetName, layoutOverrides);
  }
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('This XLSX file appears corrupted or invalid.');
  }
  return parseXlsxWorkbook(files, options.sheetName, layoutOverrides);
}

export async function getSpreadsheetSheetNames(
  file: File,
  formatHint?: 'xlsx' | 'xls',
): Promise<string[]> {
  const wb = await readSpreadsheetWorkbook(await file.arrayBuffer(), { formatHint });
  return wb.sheets.map((s) => s.name);
}

export function workbookToTableSheets(wb: StyledWorkbook): TableSheet[] {
  return wb.sheets.map((s) => ({ name: s.name, rows: s.plainRows }));
}

export interface WorkbookToStyledDocumentOptions {
  title?: string;
  pageOrientation?: PageOrientationOption;
  fitToWidth?: boolean;
}

export function workbookToStyledDocument(
  wb: StyledWorkbook,
  titleOrOptions?: string | WorkbookToStyledDocumentOptions,
): StyledDocument {
  const opts: WorkbookToStyledDocumentOptions =
    typeof titleOrOptions === 'string'
      ? { title: titleOrOptions }
      : titleOrOptions ?? {};

  const sections: DocumentSection[] = wb.sheets.map((sheet) => {
    const resolvedOrientation: 'portrait' | 'landscape' =
      opts.pageOrientation === 'portrait' || opts.pageOrientation === 'landscape'
        ? opts.pageOrientation
        : sheet.orientation;
    const isLandscape = resolvedOrientation === 'landscape';
    const pageWidthPt = isLandscape ? 841.89 : 595.28;
    const pageHeightPt = isLandscape ? 595.28 : 841.89;
    const fitToPageWidth =
      opts.fitToWidth !== undefined ? opts.fitToWidth : sheet.fitToPageWidth;

    const cellsByRow: StyledTableCell[][] = Array.from({ length: sheet.rowCount }, () => []);
    for (const sc of sheet.cells) {
      if (sc.row < 0 || sc.row >= sheet.rowCount) continue;
      cellsByRow[sc.row].push({
        row: sc.row,
        col: sc.col,
        rowSpan: sc.rowSpan,
        colSpan: sc.colSpan,
        fillHex: sc.fillHex,
        align: sc.align,
        vAlign: sc.vAlign,
        borders: sc.borders,
        paddingPt: { top: 3, right: 4, bottom: 3, left: 4 },
        paragraphs: [
          {
            type: 'paragraph',
            align: sc.align,
            runs: [
              {
                text: sc.displayText,
                bold: sc.bold,
                italic: sc.italic,
                underline: sc.underline,
                strike: sc.strike,
                fontFamily: sc.fontFamily,
                fontSizePt: sc.fontSizePt ?? 9.5,
                colorHex: sc.colorHex,
                href: sc.href,
              },
            ],
          },
        ],
      });
    }

    const rows: StyledTableRow[] = cellsByRow.map((cells, rIdx) => ({
      cells,
      minHeightPt: sheet.rowHeightsPt[rIdx] ?? 18,
      isHeader: rIdx < Math.max(1, sheet.frozenRows),
      cantSplit: true,
    }));

    const blocks: StyledBlock[] = [];
    if (wb.sheets.length > 1) {
      blocks.push({
        type: 'heading',
        level: 2,
        runs: [{ text: sheet.name, bold: true, fontSizePt: 14 }],
        spaceBeforePt: 0,
        spaceAfterPt: 6,
      });
    }
    if (rows.length > 0 && sheet.colWidthsPt.length > 0) {
      blocks.push({
        type: 'table',
        colWidthsPt: sheet.colWidthsPt,
        rows,
        repeatHeaderRows: Math.max(1, sheet.frozenRows),
        fitToPageWidth: fitToPageWidth ? 'always' : 'auto',
        frozenCols: sheet.frozenCols,
      });
    }
    for (const img of sheet.images) {
      blocks.push({
        type: 'image',
        bytes: img.bytes,
        mime: img.mime,
        widthPt: img.widthPt,
        heightPt: img.heightPt,
        align: 'center',
        alt: img.alt,
      });
    }

    return {
      pageWidthPt,
      pageHeightPt,
      orientation: resolvedOrientation,
      marginsPt: sheet.marginsPt,
      blocks,
    };
  });

  return { title: opts.title, sections };
}
