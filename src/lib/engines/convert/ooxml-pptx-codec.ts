import { unzipSync } from 'fflate';
import { throwIfAborted, type ProgressCallback } from '../types';
import type { OcrLanguage, OcrMode } from './options';
import {
  DEFAULT_GRID_BORDER,
  inlineRunsToStyledRuns,
  type DocumentSection,
  type StyledBlock,
  type StyledDocument,
  type StyledListItem,
  type StyledParagraphBlock,
  type StyledRun,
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
import { extractPdfDocumentLayout, mergeWrappedLinesRuns, type PdfPageSlot } from './pdf-layout';

const decoder = new TextDecoder();
const emuToPt = (raw: string | undefined, fallback = 0): number => {
  const n = Number(raw);
  return Number.isFinite(n) ? n / 12700 : fallback;
};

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

function parseSlideRels(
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

function parseColorFromSolidFill(node: XmlNode | undefined): string | undefined {
  if (!node) return undefined;
  const solid = findChild(node, 'solidFill');
  if (!solid) return undefined;
  const srgb = findChild(solid, 'srgbClr');
  const hex = attr(srgb, 'val');
  return hex && /^[0-9A-Fa-f]{6}$/.test(hex) ? hex.toUpperCase() : undefined;
}

function parsePptxParagraph(
  pNode: XmlNode,
  rels: Map<string, { target: string; external: boolean }>,
): { paragraph?: StyledParagraphBlock; listItem?: StyledListItem } {
  const pPr = findChild(pNode, 'pPr');
  const algn = attr(pPr, 'algn');
  const align: TextAlign =
    algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : algn === 'just' ? 'justify' : 'left';
  const lvl = Number(attr(pPr, 'lvl') ?? '0') || 0;
  const hasBullet = Boolean(pPr && (findChild(pPr, 'buChar') || findChild(pPr, 'buAutoNum')));
  const isOrdered = Boolean(pPr && findChild(pPr, 'buAutoNum'));

  const runs: StyledRun[] = [];
  for (const child of pNode.children) {
    if (child.localName !== 'r' && child.localName !== 'fld') continue;
    const rPr = findChild(child, 'rPr');
    const szRaw = Number(attr(rPr, 'sz'));
    const fontSizePt = Number.isFinite(szRaw) && szRaw > 0 ? szRaw / 100 : 14;
    const bold = attr(rPr, 'b') === '1';
    const italic = attr(rPr, 'i') === '1';
    const uVal = attr(rPr, 'u');
    const underline = Boolean(uVal && uVal !== 'none');
    const strikeVal = attr(rPr, 'strike');
    const strike = Boolean(strikeVal && strikeVal !== 'noStrike');
    const colorHex = parseColorFromSolidFill(rPr);
    const latin = rPr ? findChild(rPr, 'latin') : undefined;
    const fontFamily = attr(latin, 'typeface');
    const hlink = rPr ? findChild(rPr, 'hlinkClick') : undefined;
    const hrId = attr(hlink, 'r:id');
    const hRel = hrId ? rels.get(hrId) : undefined;
    const href = hRel?.external ? hRel.target : undefined;

    const text = collectText(findChild(child, 't') ?? child);
    if (!text) continue;
    runs.push({
      text,
      ...(bold ? { bold: true } : {}),
      ...(italic ? { italic: true } : {}),
      ...(underline ? { underline: true } : {}),
      ...(strike ? { strike: true } : {}),
      fontSizePt,
      ...(fontFamily ? { fontFamily } : {}),
      ...(colorHex ? { colorHex } : {}),
      ...(href ? { href } : {}),
    });
  }

  if (runs.length === 0) return {};
  if (hasBullet) {
    return { listItem: { level: Math.min(3, lvl), ordered: isOrdered, runs } };
  }
  return { paragraph: { type: 'paragraph', align, runs, spaceAfterPt: 4 } };
}

function parsePptxTable(
  tblNode: XmlNode,
  rels: Map<string, { target: string; external: boolean }>,
): StyledBlock | null {
  const grid = findChild(tblNode, 'tblGrid');
  const colWidthsPt = grid
    ? findChildren(grid, 'gridCol').map((gc) => Math.max(24, emuToPt(attr(gc, 'w'), 90)))
    : [];
  const trNodes = findChildren(tblNode, 'tr');
  if (trNodes.length === 0) return null;

  const rows: StyledTableRow[] = [];
  for (let rIdx = 0; rIdx < trNodes.length; rIdx++) {
    const tr = trNodes[rIdx];
    const minHeightPt = Math.max(16, emuToPt(attr(tr, 'h'), 20));
    const rowCells: StyledTableCell[] = [];
    const tcNodes = findChildren(tr, 'tc');

    for (let cIdx = 0; cIdx < tcNodes.length; cIdx++) {
      const tc = tcNodes[cIdx];
      if (attr(tc, 'hMerge') === '1' || attr(tc, 'vMerge') === '1') continue;
      const colSpan = Math.max(1, Number(attr(tc, 'gridSpan') ?? '1') || 1);
      const rowSpan = Math.max(1, Number(attr(tc, 'rowSpan') ?? '1') || 1);
      const tcPr = findChild(tc, 'tcPr');
      const fillHex = parseColorFromSolidFill(tcPr);

      const paragraphs: StyledParagraphBlock[] = [];
      const txBody = findChild(tc, 'txBody');
      if (txBody) {
        for (const p of findChildren(txBody, 'p')) {
          const parsed = parsePptxParagraph(p, rels);
          if (parsed.paragraph) paragraphs.push(parsed.paragraph);
          else if (parsed.listItem) {
            paragraphs.push({ type: 'paragraph', runs: [{ text: '• ' }, ...parsed.listItem.runs] });
          }
        }
      }

      rowCells.push({
        row: rIdx,
        col: cIdx,
        rowSpan,
        colSpan,
        fillHex,
        vAlign: 'middle',
        borders: {
          top: DEFAULT_GRID_BORDER,
          bottom: DEFAULT_GRID_BORDER,
          left: DEFAULT_GRID_BORDER,
          right: DEFAULT_GRID_BORDER,
        },
        paragraphs: paragraphs.length > 0 ? paragraphs : [{ type: 'paragraph', runs: [{ text: '' }] }],
      });
    }

    if (colWidthsPt.length === 0 && tcNodes.length > 0) {
      for (let i = 0; i < tcNodes.length; i++) colWidthsPt.push(560 / tcNodes.length);
    }
    rows.push({ cells: rowCells, minHeightPt, isHeader: rIdx === 0, cantSplit: true });
  }

  return { type: 'table', colWidthsPt, rows, repeatHeaderRows: 1 };
}

export async function readPptxToStyledDocument(
  buffer: ArrayBuffer,
  title?: string,
): Promise<StyledDocument> {
  const bytes = new Uint8Array(buffer);
  inspectOfficeContainer(bytes, 'pptx');

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('This PPTX file appears corrupted or invalid.');
  }

  const presBytes = files['ppt/presentation.xml'];
  if (!presBytes) {
    throw new Error('This PPTX file is missing ppt/presentation.xml.');
  }
  const presRoot = parseXml(decoder.decode(presBytes));
  const presRels = parseSlideRels(files, 'ppt/_rels/presentation.xml.rels', 'ppt');

  const sldSz = findChild(presRoot, 'sldSz');
  const slideW = Math.max(240, emuToPt(attr(sldSz, 'cx'), 720));
  const slideH = Math.max(180, emuToPt(attr(sldSz, 'cy'), 540));

  const sldIdLst = findChild(presRoot, 'sldIdLst');
  const slidePaths = sldIdLst
    ? findChildren(sldIdLst, 'sldId')
        .map((idNode) => presRels.get(attr(idNode, 'r:id') ?? '')?.target)
        .filter((p): p is string => Boolean(p && files[p]))
    : Object.keys(files)
        .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
        .sort();

  const sections: DocumentSection[] = [];
  for (const slidePath of slidePaths) {
    const slideDir = slidePath.slice(0, slidePath.lastIndexOf('/'));
    const slideFile = slidePath.slice(slidePath.lastIndexOf('/') + 1);
    const rels = parseSlideRels(files, `${slideDir}/_rels/${slideFile}.rels`, slideDir);
    const slideRoot = parseXml(decoder.decode(files[slidePath]));
    const spTree = findDescendants(slideRoot, 'spTree')[0];

    interface PositionedBlock {
      y: number;
      x: number;
      blocks: StyledBlock[];
    }
    const items: PositionedBlock[] = [];

    const visitShapeTree = (container: XmlNode) => {
      for (const child of container.children) {
        if (child.localName === 'grpSp') {
          visitShapeTree(child);
          continue;
        }
        const xfrm = findDescendants(child, 'xfrm')[0];
        const off = xfrm ? findChild(xfrm, 'off') : undefined;
        const ext = xfrm ? findChild(xfrm, 'ext') : undefined;
        const x = emuToPt(attr(off, 'x'), 0);
        const y = emuToPt(attr(off, 'y'), 0);
        const w = emuToPt(attr(ext, 'cx'), 240);
        const h = emuToPt(attr(ext, 'cy'), 160);

        if (child.localName === 'sp') {
          const txBody = findChild(child, 'txBody');
          if (!txBody) continue;
          const nvSpPr = findChild(child, 'nvSpPr');
          const ph = nvSpPr ? findDescendants(nvSpPr, 'ph')[0] : undefined;
          const phType = attr(ph, 'type');
          const isTitle = phType === 'title' || phType === 'ctrTitle';

          const shapeBlocks: StyledBlock[] = [];
          let pendingList: StyledListItem[] = [];
          const flushList = () => {
            if (pendingList.length > 0) {
              shapeBlocks.push({ type: 'list', items: pendingList });
              pendingList = [];
            }
          };

          for (const p of findChildren(txBody, 'p')) {
            const parsed = parsePptxParagraph(p, rels);
            if (parsed.listItem) {
              pendingList.push(parsed.listItem);
            } else if (parsed.paragraph) {
              flushList();
              if (isTitle) {
                shapeBlocks.push({
                  type: 'heading',
                  level: 1,
                  runs: parsed.paragraph.runs.map((r) => ({ ...r, bold: true })),
                  align: parsed.paragraph.align,
                });
              } else {
                shapeBlocks.push(parsed.paragraph);
              }
            }
          }
          flushList();
          if (shapeBlocks.length > 0) items.push({ y, x, blocks: shapeBlocks });
        } else if (child.localName === 'pic') {
          const blip = findDescendants(child, 'blip')[0];
          const rId = attr(blip, 'r:embed') ?? attr(blip, 'r:link');
          const rel = rId ? rels.get(rId) : undefined;
          if (!rel || !files[rel.target]) continue;
          const imgBytes = files[rel.target];
          const mime =
            imgBytes[0] === 0xff && imgBytes[1] === 0xd8
              ? 'image/jpeg'
              : imgBytes[0] === 0x89 && imgBytes[1] === 0x50
                ? 'image/png'
                : null;
          if (mime) {
            items.push({
              y,
              x,
              blocks: [{ type: 'image', bytes: imgBytes, mime, widthPt: w, heightPt: h, align: 'center' }],
            });
          }
        } else if (child.localName === 'graphicFrame') {
          const tbl = findDescendants(child, 'tbl')[0];
          if (tbl) {
            const parsedTbl = parsePptxTable(tbl, rels);
            if (parsedTbl) items.push({ y, x, blocks: [parsedTbl] });
          }
        }
      }
    };

    if (spTree) visitShapeTree(spTree);
    items.sort((a, b) => (Math.abs(a.y - b.y) > 8 ? a.y - b.y : a.x - b.x));

    sections.push({
      pageWidthPt: slideW,
      pageHeightPt: slideH,
      orientation: slideW > slideH ? 'landscape' : 'portrait',
      marginsPt: { top: 36, right: 36, bottom: 36, left: 36 },
      blocks: items.flatMap((i) => i.blocks),
    });
  }

  return { title, sections };
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }
  return Buffer.from(bytes).toString('base64');
}

export async function pdfLayoutToPptx(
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

  const PptxGenMod = await import('pptxgenjs');
  const PptxGenJS = (PptxGenMod.default ?? PptxGenMod) as typeof import('pptxgenjs').default;
  const pres = new PptxGenJS();

  const firstPage = layout.pages[0];
  const slideWIn = (firstPage?.pageW ?? 720) / 72;
  const slideHIn = (firstPage?.pageH ?? 540) / 72;
  pres.defineLayout({ name: 'PDF_MATCH', width: slideWIn, height: slideHIn });
  pres.layout = 'PDF_MATCH';

  for (const page of layout.pages) {
    throwIfAborted(signal);
    const slide = pres.addSlide();
    const pageH = page.pageH;

    if (page.fallbackSnapshotJpeg) {
      slide.addImage({
        data: `image/jpeg;base64,${bytesToBase64(page.fallbackSnapshotJpeg)}`,
        x: 0,
        y: 0,
        w: slideWIn,
        h: slideHIn,
      });
      continue;
    }

    const addSlot = (slot: PdfPageSlot, boxLeftPt: number, boxWidthPt: number) => {
      if (slot.kind === 'image') {
        const img = slot.image;
        slide.addImage({
          data: `image/png;base64,${bytesToBase64(img.bytes)}`,
          x: img.x / 72,
          y: Math.max(0, (pageH - img.y) / 72),
          w: Math.max(0.2, img.widthPt / 72),
          h: Math.max(0.2, img.heightPt / 72),
        });
        return;
      }

      if (slot.kind === 'table') {
        const tbl = slot.table;
        const rowsByIdx = Array.from({ length: tbl.rowCount }, () => [] as typeof tbl.cells);
        for (const c of tbl.cells) {
          if (c.row >= 0 && c.row < tbl.rowCount) rowsByIdx[c.row].push(c);
        }
        const tableRows = rowsByIdx.map((rCells) =>
          rCells
            .sort((a, b) => a.col - b.col)
            .map((cell) => {
              const runs = cell.lines.flatMap((l, lIdx) => {
                const styled = inlineRunsToStyledRuns(l.runs, l.height);
                return lIdx < cell.lines.length - 1
                  ? [...styled, { text: '\n', fontSizePt: l.height }]
                  : styled;
              });
              const text = runs.map((r) => r.text).join('');
              const firstRun = runs[0];
              return {
                text,
                options: {
                  colspan: cell.colSpan > 1 ? cell.colSpan : undefined,
                  rowspan: cell.rowSpan > 1 ? cell.rowSpan : undefined,
                  fill: cell.fillHex ? { color: cell.fillHex } : undefined,
                  color: firstRun?.colorHex ?? '111827',
                  bold: firstRun?.bold,
                  fontSize: Math.max(7, Math.round(firstRun?.fontSizePt ?? 10)),
                  fontFace: firstRun?.fontFamily ?? 'Calibri',
                  align: cell.align,
                  valign: cell.vAlign,
                  border: {
                    type: cell.borders.bottom.style === 'solid' ? ('solid' as const) : ('none' as const),
                    pt: Math.max(0.5, cell.borders.bottom.widthPt),
                    color: cell.borders.bottom.colorHex,
                  },
                },
              };
            }),
        );
        slide.addTable(tableRows, {
          x: tbl.x0 / 72,
          y: Math.max(0, (pageH - tbl.y1) / 72),
          w: Math.max(1, (tbl.x1 - tbl.x0) / 72),
          colW: tbl.colWidthsPt.map((w) => Math.max(0.25, w / 72)),
        });
        return;
      }

      const block = slot.block;
      const runs = mergeWrappedLinesRuns(block.lines);
      const firstLine = block.lines[0];
      const textProps = runs.map((r) => ({
        text: r.text,
        options: {
          bold: r.bold || block.kind === 'heading',
          italic: r.italic,
          underline: r.underline ? { style: 'sng' as const } : undefined,
          fontFace: r.fontFamily ?? firstLine?.fontFamily ?? 'Calibri',
          fontSize: Math.max(7, Math.round(r.fontSizePt ?? firstLine?.height ?? 11)),
          color: r.colorHex ?? (r.href ? '2563EB' : '111827'),
          ...(r.href ? { hyperlink: { url: r.href } } : {}),
        },
      }));
      const xIn = Math.max(0.1, (boxLeftPt + (block.indentPt ?? 0)) / 72);
      const topY = block.y + (firstLine?.height ?? 12);
      const yIn = Math.max(0, (pageH - topY) / 72);
      const wIn = Math.max(0.8, (boxWidthPt - (block.indentPt ?? 0)) / 72);
      const hIn = Math.max(0.25, (topY - block.bottomY + (firstLine?.height ?? 12) * 0.6) / 72);

      slide.addText(textProps, {
        x: xIn,
        y: yIn,
        w: wIn,
        h: hIn,
        align: block.align,
        valign: 'top',
        margin: 2,
        ...(block.kind === 'listItem' ? { bullet: block.ordered ? { type: 'number' as const } : true } : {}),
      });
    };

    const contentLeft = page.marginsPt.left;
    const contentWidth = Math.max(120, page.pageW - page.marginsPt.left - page.marginsPt.right);
    if (page.columnLayout) {
      const colW = (contentWidth - page.columnLayout.spacePt) / 2;
      for (const s of page.columnLayout.topSlots) addSlot(s, contentLeft, contentWidth);
      for (const s of page.columnLayout.leftSlots) addSlot(s, contentLeft, colW);
      for (const s of page.columnLayout.rightSlots) addSlot(s, contentLeft + colW + page.columnLayout.spacePt, colW);
    } else {
      for (const s of page.slots) addSlot(s, contentLeft, contentWidth);
    }
  }

  throwIfAborted(signal);
  const out = await pres.write({ outputType: 'uint8array' });
  onProgress?.(1, 'process');
  return out instanceof Uint8Array ? out : new Uint8Array(out as ArrayBuffer);
}
