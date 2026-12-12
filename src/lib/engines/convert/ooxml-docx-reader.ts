import { unzipSync } from 'fflate';
import {
  DEFAULT_GRID_BORDER,
  NO_BORDER_EDGE,
  type BorderEdge,
  type CellBorders,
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

interface RelEntry {
  target: string;
  external: boolean;
}

interface StyleDef {
  basedOn?: string;
  outlineLvl?: number;
  pPr?: XmlNode;
  rPr?: XmlNode;
}

interface NumberingLevelDef {
  ordered: boolean;
  indentLeftPt: number;
}

const decoder = new TextDecoder();
const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

const twipsToPt = (raw: string | undefined, fallback = 0): number => {
  const n = Number(raw);
  return Number.isFinite(n) ? n / 20 : fallback;
};

const normalizeHex = (raw: string | undefined): string | undefined => {
  if (!raw) return undefined;
  const clean = raw.trim().replace(/^#/, '').toUpperCase();
  if (clean === 'AUTO' || !/^[0-9A-F]{6}$/.test(clean)) return undefined;
  return clean;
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

function parseRels(
  files: Record<string, Uint8Array>,
  relsPath: string,
  baseDir: string,
): Map<string, RelEntry> {
  const map = new Map<string, RelEntry>();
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

function parseStyles(files: Record<string, Uint8Array>): {
  defaultPPr?: XmlNode;
  defaultRPr?: XmlNode;
  styles: Map<string, StyleDef>;
} {
  const styles = new Map<string, StyleDef>();
  const raw = files['word/styles.xml'];
  if (!raw) return { styles };

  const root = parseXml(decoder.decode(raw));
  const docDefaults = findChild(root, 'docDefaults');
  const defaultPPr = docDefaults ? findChild(findChild(docDefaults, 'pPrDefault') ?? docDefaults, 'pPr') : undefined;
  const defaultRPr = docDefaults ? findChild(findChild(docDefaults, 'rPrDefault') ?? docDefaults, 'rPr') : undefined;

  for (const st of findChildren(root, 'style')) {
    const id = attr(st, 'styleId');
    if (!id) continue;
    const basedOn = attr(findChild(st, 'basedOn'), 'val');
    const pPr = findChild(st, 'pPr');
    const rPr = findChild(st, 'rPr');
    const outlineRaw = attr(pPr ? findChild(pPr, 'outlineLvl') : undefined, 'val');
    const outlineLvl = outlineRaw !== undefined ? Number(outlineRaw) : undefined;
    styles.set(id, {
      basedOn,
      outlineLvl: Number.isFinite(outlineLvl) ? outlineLvl : undefined,
      pPr,
      rPr,
    });
  }
  return { defaultPPr, defaultRPr, styles };
}

function resolveStyleChain(
  styleId: string | undefined,
  styles: Map<string, StyleDef>,
): { pPrs: XmlNode[]; rPrs: XmlNode[]; outlineLvl?: number } {
  const chain: StyleDef[] = [];
  const seen = new Set<string>();
  let curId = styleId;
  while (curId && !seen.has(curId)) {
    seen.add(curId);
    const def = styles.get(curId);
    if (!def) break;
    chain.unshift(def);
    curId = def.basedOn;
  }
  let outlineLvl: number | undefined;
  for (const s of chain) {
    if (s.outlineLvl !== undefined) outlineLvl = s.outlineLvl;
  }
  return {
    pPrs: chain.map((s) => s.pPr).filter((x): x is XmlNode => Boolean(x)),
    rPrs: chain.map((s) => s.rPr).filter((x): x is XmlNode => Boolean(x)),
    outlineLvl,
  };
}

function parseNumbering(files: Record<string, Uint8Array>): Map<string, Map<number, NumberingLevelDef>> {
  const result = new Map<string, Map<number, NumberingLevelDef>>();
  const raw = files['word/numbering.xml'];
  if (!raw) return result;

  const root = parseXml(decoder.decode(raw));
  const abstractMap = new Map<string, Map<number, NumberingLevelDef>>();

  for (const abs of findChildren(root, 'abstractNum')) {
    const absId = attr(abs, 'abstractNumId');
    if (!absId) continue;
    const lvlMap = new Map<number, NumberingLevelDef>();
    for (const lvl of findChildren(abs, 'lvl')) {
      const ilvl = Number(attr(lvl, 'ilvl') ?? '0');
      const numFmt = attr(findChild(lvl, 'numFmt'), 'val') ?? 'bullet';
      const ind = findChild(findChild(lvl, 'pPr') ?? lvl, 'ind');
      const leftPt = twipsToPt(attr(ind, 'left'), (ilvl + 1) * 18);
      lvlMap.set(ilvl, {
        ordered: numFmt !== 'bullet' && numFmt !== 'none',
        indentLeftPt: leftPt,
      });
    }
    abstractMap.set(absId, lvlMap);
  }

  for (const num of findChildren(root, 'num')) {
    const numId = attr(num, 'numId');
    const absId = attr(findChild(num, 'abstractNumId'), 'val');
    if (!numId || !absId) continue;
    const base = abstractMap.get(absId);
    if (base) result.set(numId, base);
  }
  return result;
}

function readBoolProp(nodes: (XmlNode | undefined)[], tag: string): boolean | undefined {
  let val: boolean | undefined;
  for (const node of nodes) {
    if (!node) continue;
    const el = findChild(node, tag);
    if (!el) continue;
    const raw = attr(el, 'val');
    val = raw === undefined || (raw !== '0' && raw.toLowerCase() !== 'false');
  }
  return val;
}

function extractRunProps(rPrs: (XmlNode | undefined)[]): Omit<StyledRun, 'text' | 'href'> {
  const bold = readBoolProp(rPrs, 'b');
  const italic = readBoolProp(rPrs, 'i');
  const strike = readBoolProp(rPrs, 'strike') ?? readBoolProp(rPrs, 'dstrike');
  let underline: boolean | undefined;
  let fontSizePt: number | undefined;
  let fontFamily: string | undefined;
  let colorHex: string | undefined;
  let backgroundHex: string | undefined;
  let script: 'super' | 'sub' | undefined;

  for (const rPr of rPrs) {
    if (!rPr) continue;
    const u = findChild(rPr, 'u');
    if (u) {
      const v = attr(u, 'val');
      underline = v !== 'none' && v !== '0';
    }
    const sz = findChild(rPr, 'sz');
    if (sz) {
      const halfPt = Number(attr(sz, 'val'));
      if (Number.isFinite(halfPt) && halfPt > 0) fontSizePt = halfPt / 2;
    }
    const rFonts = findChild(rPr, 'rFonts');
    if (rFonts) {
      const fam = attr(rFonts, 'ascii') ?? attr(rFonts, 'hAnsi') ?? attr(rFonts, 'cs');
      if (fam) fontFamily = fam;
    }
    const color = findChild(rPr, 'color');
    if (color) {
      const hex = normalizeHex(attr(color, 'val'));
      if (hex) colorHex = hex;
    }
    const shd = findChild(rPr, 'shd');
    if (shd) {
      const fill = normalizeHex(attr(shd, 'fill'));
      if (fill) backgroundHex = fill;
    }
    const vert = findChild(rPr, 'vertAlign');
    if (vert) {
      const v = attr(vert, 'val');
      if (v === 'superscript') script = 'super';
      else if (v === 'subscript') script = 'sub';
    }
  }

  return {
    ...(bold ? { bold: true } : {}),
    ...(italic ? { italic: true } : {}),
    ...(underline ? { underline: true } : {}),
    ...(strike ? { strike: true } : {}),
    ...(fontSizePt ? { fontSizePt } : {}),
    ...(fontFamily ? { fontFamily } : {}),
    ...(colorHex ? { colorHex } : {}),
    ...(backgroundHex ? { backgroundHex } : {}),
    ...(script ? { script } : {}),
  };
}

function detectImageMime(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  return null;
}

function extractImagesFromRun(
  runNode: XmlNode,
  rels: Map<string, RelEntry>,
  files: Record<string, Uint8Array>,
): StyledBlock[] {
  const images: StyledBlock[] = [];
  for (const drawing of findChildren(runNode, 'drawing')) {
    const extent = findDescendants(drawing, 'extent')[0];
    const cx = Number(attr(extent, 'cx') ?? '0');
    const cy = Number(attr(extent, 'cy') ?? '0');
    const widthPt = cx > 0 ? cx / 12700 : 240;
    const heightPt = cy > 0 ? cy / 12700 : 160;
    const blip = findDescendants(drawing, 'blip')[0];
    const rId = attr(blip, 'r:embed') ?? attr(blip, 'r:link');
    if (!rId) continue;
    const rel = rels.get(rId);
    if (!rel || rel.external) continue;
    const bytes = files[rel.target];
    if (!bytes) continue;
    const mime = detectImageMime(bytes);
    if (!mime) continue;
    images.push({ type: 'image', bytes, mime, widthPt, heightPt, align: 'center' });
  }
  return images;
}

function parseAlign(pPrs: (XmlNode | undefined)[]): TextAlign | undefined {
  let align: TextAlign | undefined;
  for (const pPr of pPrs) {
    if (!pPr) continue;
    const jc = attr(findChild(pPr, 'jc'), 'val');
    if (jc === 'center') align = 'center';
    else if (jc === 'right' || jc === 'end') align = 'right';
    else if (jc === 'both' || jc === 'distribute') align = 'justify';
    else if (jc === 'left' || jc === 'start') align = 'left';
  }
  return align;
}

function parseParagraph(
  pNode: XmlNode,
  ctx: {
    defaultPPr?: XmlNode;
    defaultRPr?: XmlNode;
    styles: Map<string, StyleDef>;
    numbering: Map<string, Map<number, NumberingLevelDef>>;
    rels: Map<string, RelEntry>;
    files: Record<string, Uint8Array>;
  },
): {
  blocks: StyledBlock[];
  sectPr?: XmlNode;
  listInfo?: { ordered: boolean; level: number; item: StyledListItem };
} {
  const pPr = findChild(pNode, 'pPr');
  const styleId = attr(pPr ? findChild(pPr, 'pStyle') : undefined, 'val');
  const styleChain = resolveStyleChain(styleId, ctx.styles);
  const pPrs = [ctx.defaultPPr, ...styleChain.pPrs, pPr];
  const baseRPrs = [ctx.defaultRPr, ...styleChain.rPrs];

  const sectPr = pPr ? findChild(pPr, 'sectPr') : undefined;
  const pageBreakBefore = readBoolProp(pPrs, 'pageBreakBefore');
  const align = parseAlign(pPrs);

  let indentLeftPt = 0;
  let firstLineIndentPt = 0;
  let spaceBeforePt: number | undefined;
  let spaceAfterPt: number | undefined;
  let lineSpacing: number | undefined;
  let shadingHex: string | undefined;

  for (const node of pPrs) {
    if (!node) continue;
    const ind = findChild(node, 'ind');
    if (ind) {
      const l = attr(ind, 'left') ?? attr(ind, 'start');
      const fl = attr(ind, 'firstLine');
      if (l !== undefined) indentLeftPt = twipsToPt(l, indentLeftPt);
      if (fl !== undefined) firstLineIndentPt = twipsToPt(fl, firstLineIndentPt);
    }
    const sp = findChild(node, 'spacing');
    if (sp) {
      const bef = attr(sp, 'before');
      const aft = attr(sp, 'after');
      const ln = attr(sp, 'line');
      const rule = attr(sp, 'lineRule') ?? 'auto';
      if (bef !== undefined) spaceBeforePt = twipsToPt(bef, 0);
      if (aft !== undefined) spaceAfterPt = twipsToPt(aft, 0);
      if (ln !== undefined && rule === 'auto') {
        const ratio = Number(ln) / 240;
        if (Number.isFinite(ratio) && ratio > 0.7 && ratio < 3) lineSpacing = ratio;
      }
    }
    const shd = findChild(node, 'shd');
    if (shd) {
      const fill = normalizeHex(attr(shd, 'fill'));
      if (fill) shadingHex = fill;
    }
  }

  const runs: StyledRun[] = [];
  const trailingImages: StyledBlock[] = [];
  let hasExplicitPageBreak = false;
  let fieldInstr = '';
  let insideField = false;

  const processRunNode = (rNode: XmlNode, href?: string) => {
    const rStyleId = attr(findChild(findChild(rNode, 'rPr') ?? rNode, 'rStyle'), 'val');
    const rStyleChain = resolveStyleChain(rStyleId, ctx.styles);
    const props = extractRunProps([...baseRPrs, ...rStyleChain.rPrs, findChild(rNode, 'rPr')]);

    for (const child of rNode.children) {
      if (child.localName === 'fldChar') {
        const type = attr(child, 'fldCharType');
        if (type === 'begin') {
          insideField = true;
          fieldInstr = '';
        } else if (type === 'end') {
          if (/\bPAGE\b/i.test(fieldInstr)) runs.push({ text: '{PAGE}', ...props });
          else if (/\bNUMPAGES\b/i.test(fieldInstr)) runs.push({ text: '{NUMPAGES}', ...props });
          insideField = false;
          fieldInstr = '';
        }
      } else if (child.localName === 'instrText') {
        if (insideField) fieldInstr += collectText(child);
      } else if (child.localName === 't' && !insideField) {
        const text = collectText(child);
        if (text) runs.push({ text, ...props, ...(href ? { href } : {}) });
      } else if (child.localName === 'tab') {
        runs.push({ text: '  ', ...props });
      } else if (child.localName === 'br') {
        if (attr(child, 'type') === 'page') hasExplicitPageBreak = true;
        else runs.push({ text: '\n', ...props });
      }
    }
    trailingImages.push(...extractImagesFromRun(rNode, ctx.rels, ctx.files));
  };

  for (const child of pNode.children) {
    if (child.localName === 'r') {
      processRunNode(child);
    } else if (child.localName === 'hyperlink') {
      const rId = attr(child, 'r:id');
      const rel = rId ? ctx.rels.get(rId) : undefined;
      const href = rel?.external ? rel.target : undefined;
      for (const r of findChildren(child, 'r')) {
        processRunNode(r, href);
      }
    } else if (child.localName === 'fldSimple') {
      const instr = attr(child, 'instr') ?? '';
      const props = extractRunProps(baseRPrs);
      if (/\bPAGE\b/i.test(instr)) runs.push({ text: '{PAGE}', ...props });
      else if (/\bNUMPAGES\b/i.test(instr)) runs.push({ text: '{NUMPAGES}', ...props });
      else {
        for (const r of findChildren(child, 'r')) processRunNode(r);
      }
    }
  }

  const blocks: StyledBlock[] = [];
  if (pageBreakBefore) blocks.push({ type: 'pageBreak' });

  // Detect heading by styleId or outlineLvl
  let headingLevel: 1 | 2 | 3 | 4 | 5 | 6 | null = null;
  const headingMatch = styleId?.match(/^Heading([1-6])$/i) ?? styleId?.match(/^Title$/i);
  if (headingMatch) {
    headingLevel = (headingMatch[1] ? Number(headingMatch[1]) : 1) as 1 | 2 | 3 | 4 | 5 | 6;
  } else if (styleChain.outlineLvl !== undefined && styleChain.outlineLvl >= 0 && styleChain.outlineLvl <= 5) {
    headingLevel = (styleChain.outlineLvl + 1) as 1 | 2 | 3 | 4 | 5 | 6;
  }

  const numPr = pPr ? findChild(pPr, 'numPr') : undefined;
  const numId = attr(numPr ? findChild(numPr, 'numId') : undefined, 'val');
  const ilvl = Number(attr(numPr ? findChild(numPr, 'ilvl') : undefined, 'val') ?? '0');

  if (numId && numId !== '0' && !headingLevel && runs.length > 0) {
    const def = ctx.numbering.get(numId)?.get(ilvl);
    return {
      blocks,
      sectPr,
      listInfo: {
        ordered: def?.ordered ?? false,
        level: clamp(ilvl, 0, 3),
        item: {
          ordered: def?.ordered ?? false,
          level: clamp(ilvl, 0, 3),
          runs,
        },
      },
    };
  }

  if (headingLevel && runs.length > 0) {
    blocks.push({
      type: 'heading',
      level: headingLevel,
      runs,
      ...(align ? { align } : {}),
      ...(spaceBeforePt !== undefined ? { spaceBeforePt } : {}),
      ...(spaceAfterPt !== undefined ? { spaceAfterPt } : {}),
    });
  } else if (runs.length > 0 || (trailingImages.length === 0 && !hasExplicitPageBreak && !sectPr)) {
    blocks.push({
      type: 'paragraph',
      runs: runs.length > 0 ? runs : [{ text: '' }],
      ...(align ? { align } : {}),
      ...(indentLeftPt > 0 ? { indentLeftPt } : {}),
      ...(firstLineIndentPt !== 0 ? { firstLineIndentPt } : {}),
      ...(spaceBeforePt !== undefined ? { spaceBeforePt } : {}),
      ...(spaceAfterPt !== undefined ? { spaceAfterPt } : {}),
      ...(lineSpacing !== undefined ? { lineSpacing } : {}),
      ...(shadingHex ? { shadingHex } : {}),
    });
  }

  blocks.push(...trailingImages);
  if (hasExplicitPageBreak) blocks.push({ type: 'pageBreak' });
  return { blocks, sectPr };
}

function parseDocxBorderEdge(node: XmlNode | undefined, fallback: BorderEdge): BorderEdge {
  if (!node) return fallback;
  const val = attr(node, 'val');
  if (val === 'none' || val === 'nil') return NO_BORDER_EDGE;
  const sz = Number(attr(node, 'sz') ?? '4');
  const widthPt = Number.isFinite(sz) && sz > 0 ? clamp(sz / 8, 0.4, 3) : 0.6;
  const colorHex = normalizeHex(attr(node, 'color')) ?? '94A3B8';
  return { style: 'solid', widthPt, colorHex };
}

function parseBorderSet(bordersNode: XmlNode | undefined, fallback: CellBorders): CellBorders {
  if (!bordersNode) return fallback;
  const insideH = findChild(bordersNode, 'insideH');
  const insideV = findChild(bordersNode, 'insideV');
  return {
    top: parseDocxBorderEdge(findChild(bordersNode, 'top') ?? insideH, fallback.top),
    bottom: parseDocxBorderEdge(findChild(bordersNode, 'bottom') ?? insideH, fallback.bottom),
    left: parseDocxBorderEdge(findChild(bordersNode, 'left') ?? findChild(bordersNode, 'start') ?? insideV, fallback.left),
    right: parseDocxBorderEdge(findChild(bordersNode, 'right') ?? findChild(bordersNode, 'end') ?? insideV, fallback.right),
  };
}

function parseTable(
  tblNode: XmlNode,
  ctx: Parameters<typeof parseParagraph>[1],
): StyledBlock | null {
  const tblPr = findChild(tblNode, 'tblPr');
  const tblBordersNode = tblPr ? findChild(tblPr, 'tblBorders') : undefined;
  const defaultBorders: CellBorders = tblBordersNode
    ? parseBorderSet(tblBordersNode, {
        top: DEFAULT_GRID_BORDER,
        bottom: DEFAULT_GRID_BORDER,
        left: DEFAULT_GRID_BORDER,
        right: DEFAULT_GRID_BORDER,
      })
    : {
        top: DEFAULT_GRID_BORDER,
        bottom: DEFAULT_GRID_BORDER,
        left: DEFAULT_GRID_BORDER,
        right: DEFAULT_GRID_BORDER,
      };

  const tblGrid = findChild(tblNode, 'tblGrid');
  let colWidthsPt = tblGrid
    ? findChildren(tblGrid, 'gridCol').map((c) => Math.max(24, twipsToPt(attr(c, 'w'), 72)))
    : [];

  const tblInd = tblPr ? twipsToPt(attr(findChild(tblPr, 'tblInd'), 'w'), 0) : 0;

  interface TempCell {
    row: number;
    col: number;
    colSpan: number;
    rowSpan: number;
    vMergeState: 'none' | 'restart' | 'continue';
    paragraphs: StyledParagraphBlock[];
    fillHex?: string;
    borders: CellBorders;
    vAlign?: 'top' | 'middle' | 'bottom';
    paddingPt?: { top: number; right: number; bottom: number; left: number };
  }

  const trNodes = findChildren(tblNode, 'tr');
  if (trNodes.length === 0) return null;

  const tempRows: { minHeightPt?: number; isHeader: boolean; cantSplit: boolean; cells: TempCell[] }[] = [];
  const activeColRoot = new Map<number, TempCell>();

  for (let rIdx = 0; rIdx < trNodes.length; rIdx++) {
    const tr = trNodes[rIdx];
    const trPr = findChild(tr, 'trPr');
    const isHeader = readBoolProp([trPr], 'tblHeader') === true;
    const cantSplit = readBoolProp([trPr], 'cantSplit') === true;
    const trH = trPr ? findChild(trPr, 'trHeight') : undefined;
    const minHeightPt = trH ? twipsToPt(attr(trH, 'val'), 0) : undefined;

    const rowCells: TempCell[] = [];
    let colCursor = 0;

    for (const tc of findChildren(tr, 'tc')) {
      const tcPr = findChild(tc, 'tcPr');
      const colSpan = Math.max(1, Number(attr(tcPr ? findChild(tcPr, 'gridSpan') : undefined, 'val') ?? '1'));
      const vMergeNode = tcPr ? findChild(tcPr, 'vMerge') : undefined;
      const vMergeVal = vMergeNode ? attr(vMergeNode, 'val') ?? 'continue' : 'none';
      const vMergeState: TempCell['vMergeState'] =
        vMergeVal === 'restart' ? 'restart' : vMergeVal === 'continue' ? 'continue' : 'none';

      if (vMergeState === 'continue') {
        const root = activeColRoot.get(colCursor);
        if (root) {
          root.rowSpan += 1;
        }
        colCursor += colSpan;
        continue;
      }

      const paragraphs: StyledParagraphBlock[] = [];
      for (const p of findChildren(tc, 'p')) {
        const parsed = parseParagraph(p, ctx);
        for (const b of parsed.blocks) {
          if (b.type === 'paragraph') paragraphs.push(b);
          else if (b.type === 'heading') {
            paragraphs.push({ type: 'paragraph', runs: b.runs, align: b.align });
          }
        }
        if (parsed.listInfo) {
          paragraphs.push({
            type: 'paragraph',
            runs: [
              { text: parsed.listInfo.ordered ? '• ' : '• ' },
              ...parsed.listInfo.item.runs,
            ],
          });
        }
      }

      const tcBorders = parseBorderSet(tcPr ? findChild(tcPr, 'tcBorders') : undefined, defaultBorders);
      const fillHex = normalizeHex(attr(tcPr ? findChild(tcPr, 'shd') : undefined, 'fill'));
      const vAlignRaw = attr(tcPr ? findChild(tcPr, 'vAlign') : undefined, 'val');
      const vAlign =
        vAlignRaw === 'center' ? 'middle' : vAlignRaw === 'bottom' ? 'bottom' : 'top';
      const tcMar = tcPr ? findChild(tcPr, 'tcMar') : undefined;
      const paddingPt = tcMar
        ? {
            top: twipsToPt(attr(findChild(tcMar, 'top'), 'w'), 3),
            bottom: twipsToPt(attr(findChild(tcMar, 'bottom'), 'w'), 3),
            left: twipsToPt(attr(findChild(tcMar, 'left') ?? findChild(tcMar, 'start'), 'w'), 5),
            right: twipsToPt(attr(findChild(tcMar, 'right') ?? findChild(tcMar, 'end'), 'w'), 5),
          }
        : undefined;

      const cellObj: TempCell = {
        row: rIdx,
        col: colCursor,
        colSpan,
        rowSpan: 1,
        vMergeState,
        paragraphs: paragraphs.length > 0 ? paragraphs : [{ type: 'paragraph', runs: [{ text: '' }] }],
        fillHex,
        borders: tcBorders,
        vAlign,
        paddingPt,
      };
      rowCells.push(cellObj);
      if (vMergeState === 'restart') {
        for (let dc = 0; dc < colSpan; dc++) activeColRoot.set(colCursor + dc, cellObj);
      } else {
        for (let dc = 0; dc < colSpan; dc++) activeColRoot.delete(colCursor + dc);
      }
      colCursor += colSpan;
    }

    if (colWidthsPt.length === 0 && colCursor > 0) {
      colWidthsPt = Array.from({ length: colCursor }, () => 468 / colCursor);
    }
    tempRows.push({
      minHeightPt: minHeightPt && minHeightPt > 0 ? minHeightPt : undefined,
      isHeader,
      cantSplit,
      cells: rowCells,
    });
  }

  const rows: StyledTableRow[] = tempRows.map((tr) => ({
    minHeightPt: tr.minHeightPt,
    isHeader: tr.isHeader,
    cantSplit: tr.cantSplit,
    cells: tr.cells.map(
      (c): StyledTableCell => ({
        row: c.row,
        col: c.col,
        rowSpan: c.rowSpan,
        colSpan: c.colSpan,
        paragraphs: c.paragraphs,
        fillHex: c.fillHex,
        borders: c.borders,
        vAlign: c.vAlign,
        paddingPt: c.paddingPt,
      }),
    ),
  }));

  const repeatHeaderRows = rows.findIndex((r) => !r.isHeader);
  return {
    type: 'table',
    colWidthsPt,
    rows,
    ...(tblInd > 0 ? { indentLeftPt: tblInd } : {}),
    repeatHeaderRows: repeatHeaderRows > 0 ? repeatHeaderRows : rows[0]?.isHeader ? 1 : 0,
  };
}

function parseHeaderFooterBlocks(
  files: Record<string, Uint8Array>,
  partPath: string | undefined,
  ctx: Omit<Parameters<typeof parseParagraph>[1], 'rels'>,
): StyledParagraphBlock[] | undefined {
  if (!partPath || !files[partPath]) return undefined;
  const relsPath = partPath.replace(/([^/]+)$/, '_rels/$1.rels');
  const rels = parseRels(files, relsPath, 'word');
  const root = parseXml(decoder.decode(files[partPath]));
  const out: StyledParagraphBlock[] = [];
  for (const p of findChildren(root, 'p')) {
    const parsed = parseParagraph(p, { ...ctx, rels });
    for (const b of parsed.blocks) {
      if (b.type === 'paragraph') out.push(b);
    }
  }
  return out.length > 0 ? out : undefined;
}

function buildSectionFromSectPr(
  sectPr: XmlNode | undefined,
  blocks: StyledBlock[],
  files: Record<string, Uint8Array>,
  docRels: Map<string, RelEntry>,
  ctx: Omit<Parameters<typeof parseParagraph>[1], 'rels'>,
): DocumentSection {
  const pgSz = sectPr ? findChild(sectPr, 'pgSz') : undefined;
  let pageW = twipsToPt(attr(pgSz, 'w'), 612);
  let pageH = twipsToPt(attr(pgSz, 'h'), 792);
  const orientAttr = attr(pgSz, 'orient');
  const isLandscape = orientAttr === 'landscape' || pageW > pageH;
  if (isLandscape && pageW < pageH) [pageW, pageH] = [pageH, pageW];

  const pgMar = sectPr ? findChild(sectPr, 'pgMar') : undefined;
  const marginsPt = {
    top: clamp(twipsToPt(attr(pgMar, 'top'), 72), 18, 144),
    right: clamp(twipsToPt(attr(pgMar, 'right'), 72), 18, 144),
    bottom: clamp(twipsToPt(attr(pgMar, 'bottom'), 72), 18, 144),
    left: clamp(twipsToPt(attr(pgMar, 'left'), 72), 18, 144),
  };

  const colsNode = sectPr ? findChild(sectPr, 'cols') : undefined;
  const colNum = Number(attr(colsNode, 'num') ?? '1');
  const colSpace = twipsToPt(attr(colsNode, 'space'), 18);

  const headerRefs = sectPr ? findChildren(sectPr, 'headerReference') : [];
  const headerRef = headerRefs.find((h) => (attr(h, 'type') ?? 'default') === 'default') ?? headerRefs[0];
  const headerRel = headerRef ? docRels.get(attr(headerRef, 'r:id') ?? '') : undefined;

  const footerRefs = sectPr ? findChildren(sectPr, 'footerReference') : [];
  const footerRef = footerRefs.find((f) => (attr(f, 'type') ?? 'default') === 'default') ?? footerRefs[0];
  const footerRel = footerRef ? docRels.get(attr(footerRef, 'r:id') ?? '') : undefined;

  return {
    pageWidthPt: Math.max(144, pageW),
    pageHeightPt: Math.max(144, pageH),
    orientation: isLandscape ? 'landscape' : 'portrait',
    marginsPt,
    ...(colNum === 2 ? { columns: { count: 2, gapPt: clamp(colSpace, 10, 48) } } : {}),
    header: parseHeaderFooterBlocks(files, headerRel?.target, ctx),
    footer: parseHeaderFooterBlocks(files, footerRel?.target, ctx),
    blocks,
  };
}

export async function readDocxToStyledDocument(
  buffer: ArrayBuffer,
  title?: string,
): Promise<StyledDocument> {
  const bytes = new Uint8Array(buffer);
  inspectOfficeContainer(bytes, 'docx');

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('This DOCX file appears corrupted or invalid.');
  }
  const docBytes = files['word/document.xml'];
  if (!docBytes) {
    throw new Error('This DOCX file is missing word/document.xml.');
  }

  const docRels = parseRels(files, 'word/_rels/document.xml.rels', 'word');
  const { defaultPPr, defaultRPr, styles } = parseStyles(files);
  const numbering = parseNumbering(files);
  const sharedCtx = { defaultPPr, defaultRPr, styles, numbering, files };
  const bodyCtx = { ...sharedCtx, rels: docRels };

  const root = parseXml(decoder.decode(docBytes));
  const body = findChild(root, 'body') ?? root;

  const sections: DocumentSection[] = [];
  let currentBlocks: StyledBlock[] = [];
  let pendingList: StyledListItem[] = [];

  const flushList = () => {
    if (pendingList.length === 0) return;
    currentBlocks.push({ type: 'list', items: pendingList });
    pendingList = [];
  };

  for (const child of body.children) {
    if (child.localName === 'p') {
      const parsed = parseParagraph(child, bodyCtx);
      if (parsed.listInfo) {
        if (parsed.blocks.length > 0) {
          flushList();
          currentBlocks.push(...parsed.blocks);
        }
        pendingList.push(parsed.listInfo.item);
      } else {
        flushList();
        currentBlocks.push(...parsed.blocks);
      }
      if (parsed.sectPr) {
        flushList();
        sections.push(buildSectionFromSectPr(parsed.sectPr, currentBlocks, files, docRels, sharedCtx));
        currentBlocks = [];
      }
    } else if (child.localName === 'tbl') {
      flushList();
      const tbl = parseTable(child, bodyCtx);
      if (tbl) currentBlocks.push(tbl);
    }
  }
  flushList();

  const finalSectPr = findChild(body, 'sectPr');
  if (currentBlocks.length > 0 || sections.length === 0) {
    sections.push(buildSectionFromSectPr(finalSectPr, currentBlocks, files, docRels, sharedCtx));
  }

  return { title, sections };
}
