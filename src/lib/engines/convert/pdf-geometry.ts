import UPNG from 'upng-js';
import type { PdfPointNormalizer, PositionedSpan } from './pdf-reader';

export interface PdfHyperlinkRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  url: string;
}

export interface PdfLineSegment {
  orientation: 'h' | 'v';
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  strokeWidth: number;
  colorHex: string;
  virtual?: boolean;
}

export interface PdfFilledRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  fillHex: string;
}

export interface PdfTextColorSample {
  x: number;
  y: number;
  colorHex: string;
}

export interface PdfImagePlacement {
  objName: string;
  x: number;
  y: number; // top Y in PDF points
  widthPt: number;
  heightPt: number;
  areaRatio: number;
}

export interface ExtractedPdfImage {
  x: number;
  y: number; // top Y in PDF points
  widthPt: number;
  heightPt: number;
  bytes: Uint8Array;
}

export interface PdfPageGeometry {
  lines: PdfLineSegment[];
  fills: PdfFilledRect[];
  textColors: PdfTextColorSample[];
  images: PdfImagePlacement[];
  maxRasterCoverage: number;
}

type Matrix6 = [number, number, number, number, number, number];

interface GraphicsState {
  ctm: Matrix6;
  fillHex: string | null;
  strokeHex: string | null;
  lineWidth: number;
}

interface SubpathPoint {
  x: number;
  y: number;
}

interface Subpath {
  points: SubpathPoint[];
  closed: boolean;
}

const IDENTITY_MATRIX: Matrix6 = [1, 0, 0, 1, 0, 0];
const DRAW_MOVE_TO = 0;
const DRAW_LINE_TO = 1;
const DRAW_CURVE_TO = 2;
const DRAW_QUAD_TO = 3;
const DRAW_CLOSE_PATH = 4;

const clamp = (val: number, min: number, max: number): number => Math.max(min, Math.min(max, val));

const mulMatrix = (m1: Matrix6, m2: Matrix6): Matrix6 => [
  m1[0] * m2[0] + m1[2] * m2[1],
  m1[1] * m2[0] + m1[3] * m2[1],
  m1[0] * m2[2] + m1[2] * m2[3],
  m1[1] * m2[2] + m1[3] * m2[3],
  m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
  m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
];

const applyMatrix = (m: Matrix6, x: number, y: number): SubpathPoint => ({
  x: m[0] * x + m[2] * y + m[4],
  y: m[1] * x + m[3] * y + m[5],
});

const toMatrix6 = (raw: unknown): Matrix6 | null => {
  if (!raw || typeof raw !== 'object' || !('length' in raw)) return null;
  const arr = raw as ArrayLike<number>;
  if (arr.length < 6) return null;
  return [
    Number(arr[0]) || 0,
    Number(arr[1]) || 0,
    Number(arr[2]) || 0,
    Number(arr[3]) || 0,
    Number(arr[4]) || 0,
    Number(arr[5]) || 0,
  ];
};

const toHexByte = (n: number): string => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0').toUpperCase();

const parseRgbHex = (args: unknown[]): string | null => {
  const first = args[0];
  if (typeof first === 'string') {
    const clean = first.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{6}$/.test(clean)) return clean.toUpperCase();
    if (/^[0-9a-fA-F]{3}$/.test(clean)) {
      return clean
        .split('')
        .map((c) => `${c}${c}`)
        .join('')
        .toUpperCase();
    }
    return null;
  }
  if (args.length >= 3 && typeof args[0] === 'number' && typeof args[1] === 'number' && typeof args[2] === 'number') {
    const scale = args[0] <= 1 && args[1] <= 1 && args[2] <= 1 ? 255 : 1;
    return `${toHexByte(args[0] * scale)}${toHexByte(args[1] * scale)}${toHexByte(args[2] * scale)}`;
  }
  return null;
};

const parseGrayHex = (args: unknown[]): string | null => {
  if (typeof args[0] !== 'number') return null;
  const g = args[0] <= 1 ? args[0] * 255 : args[0];
  const byte = toHexByte(g);
  return `${byte}${byte}${byte}`;
};

const parseCmykHex = (args: unknown[]): string | null => {
  if (args.length < 4) return null;
  const [c, m, y, k] = args.map((v) => clamp(Number(v) || 0, 0, 1));
  const r = 255 * (1 - c) * (1 - k);
  const g = 255 * (1 - m) * (1 - k);
  const b = 255 * (1 - y) * (1 - k);
  return `${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
};

export const isNearWhiteHex = (hex: string): boolean => {
  if (!/^[0-9A-F]{6}$/i.test(hex)) return false;
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  return r >= 250 && g >= 250 && b >= 250;
};

const decodeSubpaths = (pathData: ArrayLike<number>, ctm: Matrix6): Subpath[] => {
  const subpaths: Subpath[] = [];
  let current: Subpath | null = null;
  let i = 0;

  while (i < pathData.length) {
    const op = pathData[i++];
    if (op === DRAW_MOVE_TO) {
      if (current && current.points.length > 0) subpaths.push(current);
      current = { points: [applyMatrix(ctm, pathData[i++] ?? 0, pathData[i++] ?? 0)], closed: false };
    } else if (op === DRAW_LINE_TO) {
      if (!current) current = { points: [], closed: false };
      current.points.push(applyMatrix(ctm, pathData[i++] ?? 0, pathData[i++] ?? 0));
    } else if (op === DRAW_CURVE_TO) {
      i += 4;
      if (!current) current = { points: [], closed: false };
      current.points.push(applyMatrix(ctm, pathData[i++] ?? 0, pathData[i++] ?? 0));
    } else if (op === DRAW_QUAD_TO) {
      i += 2;
      if (!current) current = { points: [], closed: false };
      current.points.push(applyMatrix(ctm, pathData[i++] ?? 0, pathData[i++] ?? 0));
    } else if (op === DRAW_CLOSE_PATH) {
      if (current) {
        current.closed = true;
        subpaths.push(current);
        current = null;
      }
    } else {
      break;
    }
  }
  if (current && current.points.length > 0) subpaths.push(current);
  return subpaths;
};

const extractAxisAlignedRect = (subpath: Subpath): { x0: number; y0: number; x1: number; y1: number } | null => {
  const pts = subpath.points;
  if (pts.length < 4 || pts.length > 5) return null;
  const xs = pts.slice(0, 4).map((p) => p.x);
  const ys = pts.slice(0, 4).map((p) => p.y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);

  // Every corner must lie near one of the 4 bounding box edges
  const tol = 0.75;
  for (let k = 0; k < 4; k++) {
    const nearX = Math.abs(pts[k].x - x0) <= tol || Math.abs(pts[k].x - x1) <= tol;
    const nearY = Math.abs(pts[k].y - y0) <= tol || Math.abs(pts[k].y - y1) <= tol;
    if (!nearX || !nearY) return null;
  }
  return { x0, y0, x1, y1 };
};

const emitStrokedSubpath = (
  subpath: Subpath,
  strokeWidth: number,
  colorHex: string,
  lines: PdfLineSegment[],
): void => {
  const pts = subpath.points;
  if (pts.length < 2) return;
  const count = subpath.closed ? pts.length : pts.length - 1;

  for (let k = 0; k < count; k++) {
    const a = pts[k];
    const b = pts[(k + 1) % pts.length];
    const dx = Math.abs(a.x - b.x);
    const dy = Math.abs(a.y - b.y);
    if (dy <= 0.75 && dx >= 4) {
      lines.push({
        orientation: 'h',
        x0: Math.min(a.x, b.x),
        x1: Math.max(a.x, b.x),
        y0: (a.y + b.y) / 2,
        y1: (a.y + b.y) / 2,
        strokeWidth,
        colorHex,
      });
    } else if (dx <= 0.75 && dy >= 4) {
      lines.push({
        orientation: 'v',
        x0: (a.x + b.x) / 2,
        x1: (a.x + b.x) / 2,
        y0: Math.min(a.y, b.y),
        y1: Math.max(a.y, b.y),
        strokeWidth,
        colorHex,
      });
    }
  }
};

const emitFilledSubpath = (
  subpath: Subpath,
  fillHex: string,
  pageArea: number,
  lines: PdfLineSegment[],
  fills: PdfFilledRect[],
): void => {
  const rect = extractAxisAlignedRect(subpath);
  if (!rect) return;
  const w = rect.x1 - rect.x0;
  const h = rect.y1 - rect.y0;

  if (w <= 3 && h >= 5) {
    lines.push({
      orientation: 'v',
      x0: (rect.x0 + rect.x1) / 2,
      x1: (rect.x0 + rect.x1) / 2,
      y0: rect.y0,
      y1: rect.y1,
      strokeWidth: Math.max(0.5, w),
      colorHex: fillHex,
    });
    return;
  }
  if (h <= 3 && w >= 5) {
    lines.push({
      orientation: 'h',
      x0: rect.x0,
      x1: rect.x1,
      y0: (rect.y0 + rect.y1) / 2,
      y1: (rect.y0 + rect.y1) / 2,
      strokeWidth: Math.max(0.5, h),
      colorHex: fillHex,
    });
    return;
  }
  if (w > 3 && h > 3) {
    const areaRatio = pageArea > 0 ? (w * h) / pageArea : 0;
    if (areaRatio >= 0.9 && isNearWhiteHex(fillHex)) return;
    fills.push({ x0: rect.x0, y0: rect.y0, x1: rect.x1, y1: rect.y1, fillHex });
  }
};

export interface PdfOpsTable {
  save: number;
  restore: number;
  transform: number;
  setLineWidth: number;
  setGState?: number;
  setFillRGBColor: number;
  setStrokeRGBColor: number;
  setFillGray: number;
  setStrokeGray: number;
  setFillCMYKColor: number;
  setStrokeCMYKColor: number;
  setFillTransparent: number;
  setStrokeTransparent: number;
  beginText: number;
  endText: number;
  setTextMatrix: number;
  moveText: number;
  setLeadingMoveText: number;
  setLeading: number;
  nextLine: number;
  showText: number;
  showSpacedText: number;
  nextLineShowText: number;
  nextLineSetSpacingShowText: number;
  constructPath: number;
  rectangle: number;
  stroke: number;
  closeStroke: number;
  fill: number;
  eoFill: number;
  fillStroke: number;
  eoFillStroke: number;
  closeFillStroke: number;
  closeEOFillStroke: number;
  paintImageXObject: number;
  paintFormXObjectBegin: number;
  paintFormXObjectEnd: number;
}

export async function extractPageGeometry(
  page: { getOperatorList: () => Promise<{ fnArray: number[]; argsArray: unknown[] }> },
  ops: PdfOpsTable,
  pageW: number,
  pageH: number,
  normalizer?: PdfPointNormalizer,
): Promise<PdfPageGeometry> {
  const opList = await page.getOperatorList().catch(() => null);
  if (!opList) {
    return { lines: [], fills: [], textColors: [], images: [], maxRasterCoverage: 0 };
  }

  const lines: PdfLineSegment[] = [];
  const fills: PdfFilledRect[] = [];
  const textColors: PdfTextColorSample[] = [];
  const images: PdfImagePlacement[] = [];
  let maxRasterCoverage = 0;
  const pageArea = Math.max(1, pageW * pageH);

  const stack: GraphicsState[] = [];
  let state: GraphicsState = {
    ctm: [...IDENTITY_MATRIX],
    fillHex: '000000',
    strokeHex: '000000',
    lineWidth: 1,
  };

  let textMatrix: Matrix6 = [...IDENTITY_MATRIX];
  let lineX = 0;
  let lineY = 0;
  let leading = 0;

  const strokedPaintOps = new Set([
    ops.stroke,
    ops.closeStroke,
    ops.fillStroke,
    ops.eoFillStroke,
    ops.closeFillStroke,
    ops.closeEOFillStroke,
  ]);
  const filledPaintOps = new Set([
    ops.fill,
    ops.eoFill,
    ops.fillStroke,
    ops.eoFillStroke,
    ops.closeFillStroke,
    ops.closeEOFillStroke,
  ]);
  const textShowOps = new Set([
    ops.showText,
    ops.showSpacedText,
    ops.nextLineShowText,
    ops.nextLineSetSpacingShowText,
  ]);

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const rawArgs = opList.argsArray[i];
    const args: unknown[] = Array.isArray(rawArgs) ? rawArgs : [];

    if (fn === ops.save) {
      stack.push({ ...state, ctm: [...state.ctm] });
    } else if (fn === ops.restore) {
      state = stack.pop() ?? { ...state, ctm: [...IDENTITY_MATRIX] };
    } else if (fn === ops.paintFormXObjectBegin) {
      stack.push({ ...state, ctm: [...state.ctm] });
      const m = toMatrix6(args[0]);
      if (m) state.ctm = mulMatrix(state.ctm, m);
    } else if (fn === ops.paintFormXObjectEnd) {
      state = stack.pop() ?? { ...state, ctm: [...IDENTITY_MATRIX] };
    } else if (fn === ops.transform) {
      const m = toMatrix6(args);
      if (m) state.ctm = mulMatrix(state.ctm, m);
    } else if (fn === ops.setLineWidth && typeof args[0] === 'number') {
      state.lineWidth = Math.max(0.25, args[0]);
    } else if (ops.setGState && fn === ops.setGState && Array.isArray(args[0])) {
      for (const entry of args[0] as unknown[]) {
        if (Array.isArray(entry) && entry[0] === 'LW' && typeof entry[1] === 'number') {
          state.lineWidth = Math.max(0.25, entry[1]);
        }
      }
    } else if (fn === ops.setFillRGBColor) {
      state.fillHex = parseRgbHex(args);
    } else if (fn === ops.setStrokeRGBColor) {
      state.strokeHex = parseRgbHex(args);
    } else if (fn === ops.setFillGray) {
      state.fillHex = parseGrayHex(args);
    } else if (fn === ops.setStrokeGray) {
      state.strokeHex = parseGrayHex(args);
    } else if (fn === ops.setFillCMYKColor) {
      state.fillHex = parseCmykHex(args);
    } else if (fn === ops.setStrokeCMYKColor) {
      state.strokeHex = parseCmykHex(args);
    } else if (fn === ops.setFillTransparent) {
      state.fillHex = null;
    } else if (fn === ops.setStrokeTransparent) {
      state.strokeHex = null;
    } else if (fn === ops.beginText) {
      textMatrix = [...IDENTITY_MATRIX];
      lineX = 0;
      lineY = 0;
    } else if (fn === ops.endText) {
      textMatrix = [...IDENTITY_MATRIX];
      lineX = 0;
      lineY = 0;
    } else if (fn === ops.setTextMatrix) {
      const m = toMatrix6(args[0]) ?? toMatrix6(args);
      if (m) {
        textMatrix = m;
        lineX = 0;
        lineY = 0;
      }
    } else if (fn === ops.moveText) {
      lineX += Number(args[0]) || 0;
      lineY += Number(args[1]) || 0;
    } else if (fn === ops.setLeadingMoveText) {
      const ty = Number(args[1]) || 0;
      leading = -ty;
      lineX += Number(args[0]) || 0;
      lineY += ty;
    } else if (fn === ops.setLeading) {
      leading = -(Number(args[0]) || 0);
    } else if (fn === ops.nextLine) {
      lineY += leading;
    } else if (textShowOps.has(fn)) {
      if (fn === ops.nextLineShowText || fn === ops.nextLineSetSpacingShowText) {
        lineY += leading;
      }
      if (state.fillHex) {
        const rawPt = applyMatrix(state.ctm, textMatrix[0] * lineX + textMatrix[2] * lineY + textMatrix[4], textMatrix[1] * lineX + textMatrix[3] * lineY + textMatrix[5]);
        const pt = normalizer ? normalizer(rawPt.x, rawPt.y) : rawPt;
        textColors.push({ x: pt.x, y: pt.y, colorHex: state.fillHex });
      }
    } else if (fn === ops.constructPath) {
      const paintOp = Number(args[0]);
      const rawArr = Array.isArray(args[1]) ? args[1][0] : null;
      if (!rawArr || typeof rawArr !== 'object' || !('length' in rawArr)) continue;
      const subpaths = decodeSubpaths(rawArr as ArrayLike<number>, state.ctm).map((sp) =>
        normalizer
          ? {
              ...sp,
              points: sp.points.map((p) => normalizer(p.x, p.y)),
            }
          : sp,
      );
      const scale = Math.max(0.5, (Math.hypot(state.ctm[0], state.ctm[1]) + Math.hypot(state.ctm[2], state.ctm[3])) / 2);

      for (const sp of subpaths) {
        if (filledPaintOps.has(paintOp) && state.fillHex) {
          emitFilledSubpath(sp, state.fillHex, pageArea, lines, fills);
        }
        if (strokedPaintOps.has(paintOp) && state.strokeHex) {
          emitStrokedSubpath(sp, state.lineWidth * scale, state.strokeHex, lines);
        }
      }
    } else if (fn === ops.paintImageXObject && typeof args[0] === 'string') {
      const p0 = applyMatrix(state.ctm, 0, 0);
      const p1 = applyMatrix(state.ctm, 1, 1);
      const n0 = normalizer ? normalizer(p0.x, p0.y) : p0;
      const n1 = normalizer ? normalizer(p1.x, p1.y) : p1;
      const wPt = Math.abs(n1.x - n0.x) || Math.hypot(state.ctm[0], state.ctm[1]);
      const hPt = Math.abs(n1.y - n0.y) || Math.hypot(state.ctm[2], state.ctm[3]);
      const areaRatio = (wPt * hPt) / pageArea;
      maxRasterCoverage = Math.max(maxRasterCoverage, areaRatio);

      if (images.length >= 16 || wPt < 20 || hPt < 20) continue;
      if (wPt >= pageW * 0.85 && hPt >= pageH * 0.85) continue;

      const x = Math.min(n0.x, n1.x);
      const topY = Math.max(n0.y, n1.y);
      images.push({
        objName: args[0],
        x: clamp(x, 0, pageW),
        y: clamp(topY, 0, pageH),
        widthPt: wPt,
        heightPt: hPt,
        areaRatio,
      });
    }
  }

  return { lines, fills, textColors, images, maxRasterCoverage };
}

export function attachTextColors(
  spans: PositionedSpan[],
  samples: PdfTextColorSample[],
): PositionedSpan[] {
  if (spans.length === 0 || samples.length === 0) return spans;
  return spans.map((span) => {
    let bestColor: string | undefined;
    let bestScore = Infinity;
    for (const s of samples) {
      const dy = Math.abs(s.y - span.y);
      const dx = Math.abs(s.x - span.x);
      if (dy <= 4 && dx <= 12) {
        const score = dy * 3 + dx;
        if (score < bestScore) {
          bestScore = score;
          bestColor = s.colorHex;
        }
      }
    }
    if (!bestColor || bestColor === '000000') return span;
    return { ...span, colorHex: bestColor };
  });
}

interface PdfImageObj {
  width?: number;
  height?: number;
  bitmap?: ImageBitmap;
  data?: Uint8ClampedArray | Uint8Array;
}

const canvasToPngBytes = (canvas: HTMLCanvasElement): Promise<Uint8Array> =>
  new Promise((resolve, reject) => {
    canvas.toBlob((b) => {
      if (!b) {
        reject(new Error('Failed to encode extracted image.'));
        return;
      }
      b.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
    }, 'image/png');
  });

async function resolvePageObj(
  objs: { has: (name: string) => boolean; get: (name: string, cb?: (obj: unknown) => void) => unknown },
  name: string,
): Promise<PdfImageObj | null> {
  try {
    if (objs.has(name)) {
      return (objs.get(name) as PdfImageObj) ?? null;
    }
    return await new Promise<PdfImageObj | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 250);
      try {
        objs.get(name, (obj) => {
          clearTimeout(timer);
          resolve((obj as PdfImageObj) ?? null);
        });
      } catch {
        clearTimeout(timer);
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

async function pdfImageObjToPng(
  imgObj: PdfImageObj,
  canvas: HTMLCanvasElement | null,
  ctx: CanvasRenderingContext2D | null,
): Promise<Uint8Array | null> {
  if (imgObj.bitmap && imgObj.bitmap.width > 0 && imgObj.bitmap.height > 0 && canvas && ctx) {
    canvas.width = imgObj.bitmap.width;
    canvas.height = imgObj.bitmap.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(imgObj.bitmap, 0, 0);
    return canvasToPngBytes(canvas);
  }
  if (!imgObj.data || !imgObj.width || !imgObj.height) return null;

  const w = imgObj.width;
  const h = imgObj.height;
  const totalPixels = w * h;
  if (totalPixels <= 0) return null;

  const rgba = new Uint8ClampedArray(totalPixels * 4);
  if (imgObj.data.length === totalPixels * 4) {
    rgba.set(imgObj.data);
  } else if (imgObj.data.length === totalPixels * 3) {
    for (let s = 0, d = 0; s < imgObj.data.length; s += 3, d += 4) {
      rgba[d] = imgObj.data[s];
      rgba[d + 1] = imgObj.data[s + 1];
      rgba[d + 2] = imgObj.data[s + 2];
      rgba[d + 3] = 255;
    }
  } else {
    return null;
  }

  if (canvas && ctx) {
    canvas.width = w;
    canvas.height = h;
    ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
    return canvasToPngBytes(canvas);
  }
  return new Uint8Array(UPNG.encode([rgba.buffer], w, h, 0));
}

export async function materializeEmbeddedImages(
  page: {
    objs: { has: (name: string) => boolean; get: (name: string, cb?: (obj: unknown) => void) => unknown };
  },
  placements: PdfImagePlacement[],
): Promise<ExtractedPdfImage[]> {
  if (placements.length === 0) return [];
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  const ctx = canvas ? canvas.getContext('2d') : null;

  const images: ExtractedPdfImage[] = [];
  for (const item of placements) {
    const imgObj = await resolvePageObj(page.objs, item.objName);
    if (!imgObj) continue;
    const bytes = await pdfImageObjToPng(imgObj, canvas, ctx);
    if (!bytes) continue;
    images.push({
      x: item.x,
      y: item.y,
      widthPt: item.widthPt,
      heightPt: item.heightPt,
      bytes,
    });
  }
  return images;
}

export async function extractPageHyperlinks(
  page: { getAnnotations?: () => Promise<unknown[]> },
  normalizer?: PdfPointNormalizer,
): Promise<PdfHyperlinkRect[]> {
  if (typeof page.getAnnotations !== 'function') return [];
  const annots = await page.getAnnotations().catch(() => []);
  const links: PdfHyperlinkRect[] = [];
  for (const raw of annots) {
    if (!raw || typeof raw !== 'object') continue;
    const a = raw as { subtype?: string; url?: string; unsafeUrl?: string; rect?: number[] };
    if (a.subtype !== 'Link') continue;
    const url = a.url ?? a.unsafeUrl;
    if (!url || !Array.isArray(a.rect) || a.rect.length < 4) continue;
    const p0 = normalizer ? normalizer(a.rect[0], a.rect[1]) : { x: a.rect[0], y: a.rect[1] };
    const p1 = normalizer ? normalizer(a.rect[2], a.rect[3]) : { x: a.rect[2], y: a.rect[3] };
    links.push({
      x0: Math.min(p0.x, p1.x),
      y0: Math.min(p0.y, p1.y),
      x1: Math.max(p0.x, p1.x),
      y1: Math.max(p0.y, p1.y),
      url,
    });
  }
  return links;
}

export function attachHyperlinksToSpans(
  spans: PositionedSpan[],
  links: PdfHyperlinkRect[],
): PositionedSpan[] {
  if (spans.length === 0 || links.length === 0) return spans;
  return spans.map((s) => {
    const cx = s.x + s.width / 2;
    const cy = s.y + s.height * 0.4;
    const match = links.find(
      (l) => cx >= l.x0 - 2 && cx <= l.x1 + 2 && cy >= l.y0 - 2 && cy <= l.y1 + 2,
    );
    return match ? { ...s, href: match.url } : s;
  });
}

export function extractTextDecorationsFromLines(
  spans: PositionedSpan[],
  lines: PdfLineSegment[],
): { spans: PositionedSpan[]; remainingLines: PdfLineSegment[] } {
  if (spans.length === 0 || lines.length === 0) {
    return { spans, remainingLines: lines };
  }
  const consumed = new Set<number>();
  const updated = spans.map((span) => {
    if (span.width < 4) return span;
    let underline = span.underline;
    let strike = span.strike;

    lines.forEach((seg, idx) => {
      if (seg.orientation !== 'h' || seg.virtual || seg.strokeWidth > 2.4) return;
      const overlap = Math.min(span.x + span.width, seg.x1) - Math.max(span.x, seg.x0);
      if (overlap < Math.min(span.width, seg.x1 - seg.x0) * 0.6) return;
      const segY = seg.y0;
      if (segY >= span.y - span.height * 0.35 && segY <= span.y + 1.5) {
        underline = true;
        consumed.add(idx);
      } else if (segY >= span.y + span.height * 0.2 && segY <= span.y + span.height * 0.55) {
        strike = true;
        consumed.add(idx);
      }
    });

    return underline || strike ? { ...span, underline, strike } : span;
  });

  return {
    spans: updated,
    remainingLines: lines.filter((_, idx) => !consumed.has(idx)),
  };
}
