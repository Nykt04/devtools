import UPNG from 'upng-js';
import { attr, collectText, findChild, findDescendants, parseXml, type XmlNode } from './ooxml-xml';

export interface ParsedChartData {
  kind: 'bar' | 'line' | 'pie';
  title?: string;
  categories: string[];
  series: Array<{ name: string; values: number[]; colorHex: string }>;
}

const CHART_COLORS = ['2563EB', '10B981', 'F59E0B', 'EF4444', '8B5CF6', '06B6D4'];

function readCachedStrings(node: XmlNode | undefined): string[] {
  if (!node) return [];
  const pts = findDescendants(node, 'pt');
  const out: string[] = [];
  for (const pt of pts) {
    const idx = Number(attr(pt, 'idx') ?? out.length);
    const v = collectText(findChild(pt, 'v') ?? pt).trim();
    out[idx] = v;
  }
  return out;
}

function readCachedNumbers(node: XmlNode | undefined): number[] {
  if (!node) return [];
  const pts = findDescendants(node, 'pt');
  const out: number[] = [];
  for (const pt of pts) {
    const idx = Number(attr(pt, 'idx') ?? out.length);
    const v = Number(collectText(findChild(pt, 'v') ?? pt).trim());
    out[idx] = Number.isFinite(v) ? v : 0;
  }
  return out;
}

export function parseChartXml(xml: string): ParsedChartData | null {
  const root = parseXml(xml);
  const titleNode = findDescendants(root, 'title')[0];
  const title = titleNode
    ? findDescendants(titleNode, 't')
        .map((t) => collectText(t))
        .join('')
        .trim() || undefined
    : undefined;

  const isPie = findDescendants(root, 'pieChart').length > 0 || findDescendants(root, 'pie3DChart').length > 0;
  const isLine = findDescendants(root, 'lineChart').length > 0 || findDescendants(root, 'areaChart').length > 0;
  const kind: ParsedChartData['kind'] = isPie ? 'pie' : isLine ? 'line' : 'bar';

  const serNodes = findDescendants(root, 'ser');
  if (serNodes.length === 0) return null;

  let categories: string[] = [];
  const series: ParsedChartData['series'] = [];

  serNodes.forEach((ser, sIdx) => {
    const tx = findChild(ser, 'tx');
    const name = tx
      ? findDescendants(tx, 'v')
          .map((v) => collectText(v))
          .join('')
          .trim() || `Series ${sIdx + 1}`
      : `Series ${sIdx + 1}`;
    const catNode = findChild(ser, 'cat') ?? findChild(ser, 'xVal');
    if (categories.length === 0 && catNode) {
      categories = readCachedStrings(catNode);
    }
    const valNode = findChild(ser, 'val') ?? findChild(ser, 'yVal');
    const values = readCachedNumbers(valNode);
    if (values.length > 0) {
      series.push({
        name,
        values,
        colorHex: CHART_COLORS[sIdx % CHART_COLORS.length],
      });
    }
  });

  if (series.length === 0) return null;
  return { kind, title, categories, series };
}

function hexToRgba(hex: string): [number, number, number, number] {
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
    255,
  ];
}

function fillRect(
  rgba: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  color: [number, number, number, number],
): void {
  const sx = Math.max(0, Math.floor(x0));
  const sy = Math.max(0, Math.floor(y0));
  const ex = Math.min(w, Math.ceil(x0 + rw));
  const ey = Math.min(h, Math.ceil(y0 + rh));
  for (let y = sy; y < ey; y++) {
    for (let x = sx; x < ex; x++) {
      const i = (y * w + x) * 4;
      rgba[i] = color[0];
      rgba[i + 1] = color[1];
      rgba[i + 2] = color[2];
      rgba[i + 3] = color[3];
    }
  }
}

function drawThickLine(
  rgba: Uint8Array,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  thickness: number,
  color: [number, number, number, number],
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  const r = Math.max(1, Math.floor(thickness / 2));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const cx = x0 + (x1 - x0) * t;
    const cy = y0 + (y1 - y0) * t;
    fillRect(rgba, w, h, cx - r, cy - r, r * 2 + 1, r * 2 + 1, color);
  }
}

// shortcut: renders chart bars/lines/pies from cached XML series values without rasterized axis text labels, upgrade with bitmap/opentype glyph labels if axis typography is required
export function renderChartDataToPng(chart: ParsedChartData): Uint8Array {
  const w = 640;
  const h = 360;
  const rgba = new Uint8Array(w * h * 4);
  fillRect(rgba, w, h, 0, 0, w, h, [255, 255, 255, 255]);
  // Border
  fillRect(rgba, w, h, 0, 0, w, 2, [226, 232, 240, 255]);
  fillRect(rgba, w, h, 0, h - 2, w, 2, [226, 232, 240, 255]);
  fillRect(rgba, w, h, 0, 0, 2, h, [226, 232, 240, 255]);
  fillRect(rgba, w, h, w - 2, 0, 2, h, [226, 232, 240, 255]);

  const padL = 56;
  const padR = 28;
  const padT = 36;
  const padB = 48;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  if (chart.kind === 'pie') {
    const vals = chart.series[0].values.map((v) => Math.max(0, v));
    const sum = vals.reduce((s, v) => s + v, 0) || 1;
    const cx = w / 2;
    const cy = h / 2;
    const rad = Math.min(plotW, plotH) * 0.42;
    const angles: number[] = [0];
    let acc = 0;
    for (const v of vals) {
      acc += (v / sum) * Math.PI * 2;
      angles.push(acc);
    }
    for (let y = Math.floor(cy - rad); y <= Math.ceil(cy + rad); y++) {
      for (let x = Math.floor(cx - rad); x <= Math.ceil(cx + rad); x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > rad * rad) continue;
        let ang = Math.atan2(dy, dx);
        if (ang < 0) ang += Math.PI * 2;
        let sliceIdx = 0;
        for (let k = 0; k < vals.length; k++) {
          if (ang >= angles[k] && ang <= angles[k + 1]) {
            sliceIdx = k;
            break;
          }
        }
        const col = hexToRgba(CHART_COLORS[sliceIdx % CHART_COLORS.length]);
        const i = (y * w + x) * 4;
        rgba[i] = col[0];
        rgba[i + 1] = col[1];
        rgba[i + 2] = col[2];
        rgba[i + 3] = 255;
      }
    }
    const encoded = UPNG.encode([rgba.buffer], w, h, 0);
    return new Uint8Array(encoded);
  }

  // Gridlines & axes
  for (let g = 0; g <= 4; g++) {
    const gy = padT + (plotH * g) / 4;
    fillRect(rgba, w, h, padL, gy, plotW, 1, [226, 232, 240, 255]);
  }
  fillRect(rgba, w, h, padL, padT, 2, plotH, [100, 116, 139, 255]);
  fillRect(rgba, w, h, padL, padT + plotH, plotW, 2, [100, 116, 139, 255]);

  const allVals = chart.series.flatMap((s) => s.values);
  const maxV = Math.max(1, ...allVals, 0);
  const minV = Math.min(0, ...allVals);
  const spanV = Math.max(1e-6, maxV - minV);
  const pointCount = Math.max(1, ...chart.series.map((s) => s.values.length));
  const zeroY = padT + plotH * (maxV / spanV);

  if (chart.kind === 'line') {
    chart.series.forEach((s) => {
      const col = hexToRgba(s.colorHex);
      for (let i = 0; i < s.values.length; i++) {
        const x = padL + ((i + 0.5) / pointCount) * plotW;
        const y = padT + ((maxV - s.values[i]) / spanV) * plotH;
        fillRect(rgba, w, h, x - 4, y - 4, 8, 8, col);
        if (i > 0) {
          const px = padL + ((i - 0.5) / pointCount) * plotW;
          const py = padT + ((maxV - s.values[i - 1]) / spanV) * plotH;
          drawThickLine(rgba, w, h, px, py, x, y, 3, col);
        }
      }
    });
  } else {
    const groupW = plotW / pointCount;
    const barW = Math.max(4, (groupW * 0.72) / chart.series.length);
    const gap = (groupW - barW * chart.series.length) / 2;
    for (let i = 0; i < pointCount; i++) {
      chart.series.forEach((s, sIdx) => {
        const v = s.values[i] ?? 0;
        const yVal = padT + ((maxV - v) / spanV) * plotH;
        const top = Math.min(yVal, zeroY);
        const barH = Math.max(2, Math.abs(zeroY - yVal));
        const bx = padL + i * groupW + gap + sIdx * barW;
        fillRect(rgba, w, h, bx, top, Math.max(2, barW - 2), barH, hexToRgba(s.colorHex));
      });
    }
  }

  const encoded = UPNG.encode([rgba.buffer], w, h, 0);
  return new Uint8Array(encoded);
}
