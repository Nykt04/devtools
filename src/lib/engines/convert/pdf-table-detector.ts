import type { PdfFilledRect, PdfLineSegment, PdfPageGeometry } from './pdf-geometry';
import {
  estimateBodyHeight,
  groupItemsIntoLines,
  type PositionedSpan,
  type TextLine,
} from './pdf-reader';

export interface PdfBorderEdge {
  style: 'solid' | 'none';
  colorHex: string;
  widthPt: number;
}

export interface PdfTableCell {
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  lines: TextLine[];
  fillHex?: string;
  align: 'left' | 'center' | 'right';
  vAlign: 'top' | 'middle' | 'bottom';
  borders: {
    top: PdfBorderEdge;
    bottom: PdfBorderEdge;
    left: PdfBorderEdge;
    right: PdfBorderEdge;
  };
}

export interface PdfDetectedTable {
  kind: 'lattice' | 'stream';
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  rowCount: number;
  colCount: number;
  colWidthsPt: number[];
  rowHeightsPt: number[];
  cells: PdfTableCell[];
}

export interface TableDetectionResult {
  tables: PdfDetectedTable[];
  remainingSpans: PositionedSpan[];
  multiColumnBodyLines: TextLine[];
}

const NONE_BORDER: PdfBorderEdge = { style: 'none', colorHex: 'FFFFFF', widthPt: 0 };

const clusterCoords = (values: number[], tol: number): number[] => {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const clusters: number[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const cur = clusters[clusters.length - 1];
    if (sorted[i] - cur[cur.length - 1] <= tol) {
      cur.push(sorted[i]);
    } else {
      clusters.push([sorted[i]]);
    }
  }
  return clusters.map((c) => c.reduce((s, v) => s + v, 0) / c.length);
};

const mergeCollinearSegments = (segments: PdfLineSegment[], orientation: 'h' | 'v'): PdfLineSegment[] => {
  const filtered = segments.filter((s) => s.orientation === orientation);
  if (filtered.length === 0) return [];

  const coords = filtered.map((s) => (orientation === 'h' ? s.y0 : s.x0));
  const anchors = clusterCoords(coords, 2.5);
  const buckets = new Map<number, PdfLineSegment[]>();

  for (const seg of filtered) {
    const pos = orientation === 'h' ? seg.y0 : seg.x0;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < anchors.length; i++) {
      const d = Math.abs(anchors[i] - pos);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const list = buckets.get(bestIdx) ?? [];
    list.push(seg);
    buckets.set(bestIdx, list);
  }

  const merged: PdfLineSegment[] = [];
  for (const [anchorIdx, list] of buckets) {
    const anchorPos = anchors[anchorIdx];
    const sorted = [...list].sort((a, b) =>
      orientation === 'h' ? a.x0 - b.x0 : a.y0 - b.y0,
    );
    let cur: PdfLineSegment = {
      ...sorted[0],
      ...(orientation === 'h' ? { y0: anchorPos, y1: anchorPos } : { x0: anchorPos, x1: anchorPos }),
    };

    for (let i = 1; i < sorted.length; i++) {
      const next = sorted[i];
      const curEnd = orientation === 'h' ? cur.x1 : cur.y1;
      const nextStart = orientation === 'h' ? next.x0 : next.y0;
      const nextEnd = orientation === 'h' ? next.x1 : next.y1;
      if (nextStart <= curEnd + 2.5) {
        if (orientation === 'h') cur.x1 = Math.max(cur.x1, nextEnd);
        else cur.y1 = Math.max(cur.y1, nextEnd);
        if (cur.virtual && !next.virtual) {
          cur.virtual = false;
          cur.colorHex = next.colorHex;
          cur.strokeWidth = next.strokeWidth;
        }
      } else {
        merged.push(cur);
        cur = {
          ...next,
          ...(orientation === 'h' ? { y0: anchorPos, y1: anchorPos } : { x0: anchorPos, x1: anchorPos }),
        };
      }
    }
    merged.push(cur);
  }
  return merged;
};

const segmentsIntersect = (h: PdfLineSegment, v: PdfLineSegment, tol = 3): boolean =>
  v.x0 >= h.x0 - tol && v.x0 <= h.x1 + tol && h.y0 >= v.y0 - tol && h.y0 <= v.y1 + tol;

const findConnectedComponents = (
  hLines: PdfLineSegment[],
  vLines: PdfLineSegment[],
): Array<{ h: PdfLineSegment[]; v: PdfLineSegment[] }> => {
  const visitedH = new Array<boolean>(hLines.length).fill(false);
  const visitedV = new Array<boolean>(vLines.length).fill(false);
  const components: Array<{ h: PdfLineSegment[]; v: PdfLineSegment[] }> = [];

  for (let startH = 0; startH < hLines.length; startH++) {
    if (visitedH[startH]) continue;
    const compH: PdfLineSegment[] = [];
    const compV: PdfLineSegment[] = [];
    const queue: Array<{ type: 'h' | 'v'; idx: number }> = [{ type: 'h', idx: startH }];
    visitedH[startH] = true;

    while (queue.length > 0) {
      const item = queue.shift()!;
      if (item.type === 'h') {
        const seg = hLines[item.idx];
        compH.push(seg);
        for (let vi = 0; vi < vLines.length; vi++) {
          if (!visitedV[vi] && segmentsIntersect(seg, vLines[vi])) {
            visitedV[vi] = true;
            queue.push({ type: 'v', idx: vi });
          }
        }
      } else {
        const seg = vLines[item.idx];
        compV.push(seg);
        for (let hi = 0; hi < hLines.length; hi++) {
          if (!visitedH[hi] && segmentsIntersect(hLines[hi], seg)) {
            visitedH[hi] = true;
            queue.push({ type: 'h', idx: hi });
          }
        }
      }
    }

    if (compH.length >= 2 && compV.length >= 2) {
      components.push({ h: compH, v: compV });
    }
  }
  return components;
};

const buildVirtualEdgesFromFills = (fills: PdfFilledRect[]): PdfLineSegment[] => {
  const nonWhite = fills.filter((f) => f.fillHex !== 'FFFFFF' && f.x1 - f.x0 >= 12 && f.y1 - f.y0 >= 8);
  const virtuals: PdfLineSegment[] = [];
  for (const f of nonWhite) {
    virtuals.push(
      { orientation: 'h', x0: f.x0, y0: f.y0, x1: f.x1, y1: f.y0, strokeWidth: 0, colorHex: 'FFFFFF', virtual: true },
      { orientation: 'h', x0: f.x0, y0: f.y1, x1: f.x1, y1: f.y1, strokeWidth: 0, colorHex: 'FFFFFF', virtual: true },
      { orientation: 'v', x0: f.x0, y0: f.y0, x1: f.x0, y1: f.y1, strokeWidth: 0, colorHex: 'FFFFFF', virtual: true },
      { orientation: 'v', x0: f.x1, y0: f.y0, x1: f.x1, y1: f.y1, strokeWidth: 0, colorHex: 'FFFFFF', virtual: true },
    );
  }
  return virtuals;
};

const findCoveringRealLine = (
  lines: PdfLineSegment[],
  pos: number,
  rangeStart: number,
  rangeEnd: number,
  orientation: 'h' | 'v',
): PdfLineSegment | null => {
  const span = Math.max(1, rangeEnd - rangeStart);
  let covered = 0;
  let best: PdfLineSegment | null = null;
  for (const line of lines) {
    if (line.virtual || line.orientation !== orientation) continue;
    const linePos = orientation === 'h' ? line.y0 : line.x0;
    if (Math.abs(linePos - pos) > 2.5) continue;
    const segStart = orientation === 'h' ? line.x0 : line.y0;
    const segEnd = orientation === 'h' ? line.x1 : line.y1;
    const overlap = Math.min(rangeEnd, segEnd) - Math.max(rangeStart, segStart);
    if (overlap > 0) {
      covered += overlap;
      best = line;
    }
  }
  return covered / span >= 0.55 ? best : null;
};

const findDominantFill = (
  fills: PdfFilledRect[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): string | undefined => {
  const cellArea = Math.max(1, (x1 - x0) * (y1 - y0));
  let bestHex: string | undefined;
  let bestRatio = 0;
  for (const f of fills) {
    if (f.fillHex === 'FFFFFF') continue;
    const ow = Math.min(x1, f.x1) - Math.max(x0, f.x0);
    const oh = Math.min(y1, f.y1) - Math.max(y0, f.y0);
    if (ow <= 0 || oh <= 0) continue;
    const ratio = (ow * oh) / cellArea;
    if (ratio >= 0.5 && ratio > bestRatio) {
      bestRatio = ratio;
      bestHex = f.fillHex;
    }
  }
  return bestHex;
};

const toBorderEdge = (line: PdfLineSegment | null): PdfBorderEdge =>
  line
    ? { style: 'solid', colorHex: line.colorHex, widthPt: Math.max(0.5, line.strokeWidth) }
    : NONE_BORDER;

const inferCellAlign = (
  lines: TextLine[],
  x0: number,
  x1: number,
): 'left' | 'center' | 'right' => {
  if (lines.length === 0) return 'left';
  const cellW = Math.max(12, x1 - x0);
  const textLeft = Math.min(...lines.map((l) => l.startX));
  const textRight = Math.max(...lines.map((l) => l.endX));
  const textW = textRight - textLeft;
  const leftGap = Math.max(0, textLeft - x0);
  const rightGap = Math.max(0, x1 - textRight);

  if (textW < cellW * 0.82 && leftGap > 4 && rightGap > 4 && Math.abs(leftGap - rightGap) <= cellW * 0.18) {
    return 'center';
  }
  if (rightGap <= 16 && leftGap > rightGap * 2.2 && leftGap > 10) {
    return 'right';
  }
  return 'left';
};

const inferCellVerticalAlign = (
  lines: TextLine[],
  y0: number,
  y1: number,
): 'top' | 'middle' | 'bottom' => {
  if (lines.length === 0) return 'top';
  const cellH = Math.max(8, y1 - y0);
  const textTop = Math.max(...lines.map((l) => l.y + l.height));
  const textBottom = Math.min(...lines.map((l) => l.y));
  const topGap = Math.max(0, y1 - textTop);
  const bottomGap = Math.max(0, textBottom - y0);
  if (topGap > 3 && bottomGap > 3 && Math.abs(topGap - bottomGap) <= cellH * 0.22) {
    return 'middle';
  }
  if (bottomGap <= 6 && topGap > bottomGap * 2.2) {
    return 'bottom';
  }
  return 'top';
};

function solveLatticeComponent(
  comp: { h: PdfLineSegment[]; v: PdfLineSegment[] },
  fills: PdfFilledRect[],
  spans: PositionedSpan[],
): { table: PdfDetectedTable; claimedIndices: Set<number> } | null {
  let xs = clusterCoords(comp.v.map((l) => l.x0), 2.5).sort((a, b) => a - b);
  let ysDesc = clusterCoords(comp.h.map((l) => l.y0), 2.5).sort((a, b) => b - a);

  // Drop sub-pixel/sliver grid coordinates
  xs = xs.filter((x, i) => i === 0 || x - xs[i - 1] >= 4);
  ysDesc = ysDesc.filter((y, i) => i === 0 || ysDesc[i - 1] - y >= 6);
  if (xs.length < 3 || ysDesc.length < 2) return null;

  // Prune redundant interior grid lines that have zero walls across the whole table
  xs = xs.filter((x, c) => {
    if (c === 0 || c === xs.length - 1) return true;
    return ysDesc.slice(0, -1).some((yTop, r) =>
      findCoveringRealLine(comp.v, x, ysDesc[r + 1], yTop, 'v') !== null,
    );
  });
  ysDesc = ysDesc.filter((y, r) => {
    if (r === 0 || r === ysDesc.length - 1) return true;
    return xs.slice(0, -1).some((xLeft, c) =>
      findCoveringRealLine(comp.h, y, xLeft, xs[c + 1], 'h') !== null,
    );
  });

  const colCount = xs.length - 1;
  const rowCount = ysDesc.length - 1;
  if (colCount < 2 || rowCount < 1) return null;

  const elemFills: (string | undefined)[][] = Array.from({ length: rowCount }, (_, r) =>
    Array.from({ length: colCount }, (_, c) =>
      findDominantFill(fills, xs[c], ysDesc[r + 1], xs[c + 1], ysDesc[r]),
    ),
  );

  const hasVWall = (r: number, cBoundary: number): boolean => {
    if (cBoundary <= 0 || cBoundary >= colCount) return true;
    if (findCoveringRealLine(comp.v, xs[cBoundary], ysDesc[r + 1], ysDesc[r], 'v')) return true;
    return (elemFills[r][cBoundary - 1] ?? '') !== (elemFills[r][cBoundary] ?? '');
  };

  const hasHWall = (rBoundary: number, c: number): boolean => {
    if (rBoundary <= 0 || rBoundary >= rowCount) return true;
    if (findCoveringRealLine(comp.h, ysDesc[rBoundary], xs[c], xs[c + 1], 'h')) return true;
    return (elemFills[rBoundary - 1][c] ?? '') !== (elemFills[rBoundary][c] ?? '');
  };

  const visited: boolean[][] = Array.from({ length: rowCount }, () =>
    Array.from({ length: colCount }, () => false),
  );

  interface RawSlot {
    row: number;
    col: number;
    rowSpan: number;
    colSpan: number;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    fillHex?: string;
  }
  const rawSlots: RawSlot[] = [];

  for (let r = 0; r < rowCount; r++) {
    for (let c = 0; c < colCount; c++) {
      if (visited[r][c]) continue;
      let colSpan = 1;
      while (c + colSpan < colCount && !visited[r][c + colSpan] && !hasVWall(r, c + colSpan)) {
        colSpan += 1;
      }

      let rowSpan = 1;
      while (r + rowSpan < rowCount) {
        let canExpand = true;
        for (let cc = c; cc < c + colSpan; cc++) {
          if (visited[r + rowSpan][cc] || hasHWall(r + rowSpan, cc)) {
            canExpand = false;
            break;
          }
        }
        if (canExpand && colSpan > 1) {
          for (let cc = c + 1; cc < c + colSpan; cc++) {
            if (hasVWall(r + rowSpan, cc)) {
              canExpand = false;
              break;
            }
          }
        }
        if (!canExpand) break;
        rowSpan += 1;
      }

      for (let rr = r; rr < r + rowSpan; rr++) {
        for (let cc = c; cc < c + colSpan; cc++) {
          visited[rr][cc] = true;
        }
      }

      rawSlots.push({
        row: r,
        col: c,
        rowSpan,
        colSpan,
        x0: xs[c],
        y0: ysDesc[r + rowSpan],
        x1: xs[c + colSpan],
        y1: ysDesc[r],
        fillHex: elemFills[r][c],
      });
    }
  }

  const tableX0 = xs[0];
  const tableX1 = xs[xs.length - 1];
  const tableY0 = ysDesc[ysDesc.length - 1];
  const tableY1 = ysDesc[0];

  const claimedIndices = new Set<number>();
  const spansByCell = new Map<number, PositionedSpan[]>();

  spans.forEach((span, sIdx) => {
    const cx = span.x + span.width / 2;
    const cy = span.y + span.height / 2;
    if (cx < tableX0 - 2 || cx > tableX1 + 2 || cy < tableY0 - 2 || cy > tableY1 + 2) return;

    let bestSlot = -1;
    let bestArea = Infinity;
    for (let i = 0; i < rawSlots.length; i++) {
      const slot = rawSlots[i];
      if (cx >= slot.x0 - 2 && cx <= slot.x1 + 2 && cy >= slot.y0 - 2 && cy <= slot.y1 + 2) {
        const area = (slot.x1 - slot.x0) * (slot.y1 - slot.y0);
        if (area < bestArea) {
          bestArea = area;
          bestSlot = i;
        }
      }
    }
    if (bestSlot >= 0) {
      claimedIndices.add(sIdx);
      const list = spansByCell.get(bestSlot) ?? [];
      list.push(span);
      spansByCell.set(bestSlot, list);
    }
  });

  if (claimedIndices.size === 0) return null;
  if (rowCount === 1) {
    const populatedCols = rawSlots.filter((_, idx) => (spansByCell.get(idx)?.length ?? 0) > 0).length;
    if (populatedCols < 2) return null;
  }

  const cells: PdfTableCell[] = rawSlots.map((slot, idx) => {
    const cellSpans = spansByCell.get(idx) ?? [];
    const lines = groupItemsIntoLines(cellSpans);
    return {
      row: slot.row,
      col: slot.col,
      rowSpan: slot.rowSpan,
      colSpan: slot.colSpan,
      x0: slot.x0,
      y0: slot.y0,
      x1: slot.x1,
      y1: slot.y1,
      lines,
      fillHex: slot.fillHex,
      align: inferCellAlign(lines, slot.x0, slot.x1),
      vAlign: inferCellVerticalAlign(lines, slot.y0, slot.y1),
      borders: {
        top: toBorderEdge(findCoveringRealLine(comp.h, slot.y1, slot.x0, slot.x1, 'h')),
        bottom: toBorderEdge(findCoveringRealLine(comp.h, slot.y0, slot.x0, slot.x1, 'h')),
        left: toBorderEdge(findCoveringRealLine(comp.v, slot.x0, slot.y0, slot.y1, 'v')),
        right: toBorderEdge(findCoveringRealLine(comp.v, slot.x1, slot.y0, slot.y1, 'v')),
      },
    };
  });

  const colWidthsPt = xs.slice(0, -1).map((x, idx) => Math.max(8, xs[idx + 1] - x));
  const rowHeightsPt = ysDesc.slice(0, -1).map((yTop, idx) => Math.max(10, yTop - ysDesc[idx + 1]));
  return {
    table: {
      kind: 'lattice',
      x0: tableX0,
      y0: tableY0,
      x1: tableX1,
      y1: tableY1,
      rowCount,
      colCount,
      colWidthsPt,
      rowHeightsPt,
      cells,
    },
    claimedIndices,
  };
}

const isNumericLike = (text: string): boolean =>
  /^[+-]?[$€£¥₱]?\s*\(?\d[\d,]*(?:\.\d+)?%?\)?$/.test(text.trim());

const looksLikeTwoColumnProse = (group: TextLine[], contentWidthPt: number): boolean => {
  if (group.length < 4) return false;
  const twoCellLines = group.filter((l) => l.cells.length === 2);
  if (twoCellLines.length < group.length * 0.8) return false;

  const leftStarts = twoCellLines.map((l) => l.cells[0].x);
  const rightStarts = twoCellLines.map((l) => l.cells[1].x);
  const minLeft = Math.min(...leftStarts);
  const maxLeft = Math.max(...leftStarts);
  const minRight = Math.min(...rightStarts);
  const maxRight = Math.max(...rightStarts);
  const consistentTwoCols = maxLeft - minLeft <= 22 && maxRight - minRight <= 22;
  if (!consistentTwoCols) return false;

  const leftWidth = Math.max(...twoCellLines.map((l) => l.cells[0].endX - l.cells[0].x));
  const rightWidth = Math.max(...twoCellLines.map((l) => l.cells[1].endX - l.cells[1].x));
  if (leftWidth < contentWidthPt * 0.28 || rightWidth < contentWidthPt * 0.28) return false;

  const allCells = twoCellLines.flatMap((l) => l.cells);
  const avgLen = allCells.reduce((s, c) => s + c.text.length, 0) / allCells.length;
  const numRatio = allCells.filter((c) => isNumericLike(c.text)).length / allCells.length;
  return avgLen >= 22 && numRatio < 0.2;
};

const lineToSingleCellTextLine = (line: TextLine, cellIdx: number): TextLine => {
  const cell = line.cells[cellIdx];
  return {
    y: line.y,
    height: cell.height,
    startX: cell.x,
    endX: cell.endX,
    text: cell.text,
    runs: cell.runs,
    cells: [cell],
    fontFamily: cell.fontFamily,
  };
};

function buildStreamTable(
  group: TextLine[],
  bodyHeight: number,
  hLines: PdfLineSegment[],
  fills: PdfFilledRect[],
  contentWidthPt: number,
): PdfDetectedTable {
  const allCells = group.flatMap((l) => l.cells).sort((a, b) => a.x - b.x);
  const anchors: number[] = [];
  for (const cell of allCells) {
    if (anchors.find((ax) => Math.abs(ax - cell.x) <= 22) === undefined) {
      anchors.push(cell.x);
    }
  }
  anchors.sort((a, b) => a - b);
  const colCount = Math.max(2, anchors.length);

  const assignCol = (x: number): number => {
    let best = 0;
    let bestDist = Infinity;
    for (let c = 0; c < anchors.length; c++) {
      const dist = Math.abs(anchors[c] - x);
      if (dist < bestDist) {
        bestDist = dist;
        best = c;
      }
    }
    return best;
  };

  interface StreamRow {
    y: number;
    height: number;
    cols: TextLine[][];
  }
  const streamRows: StreamRow[] = [];

  for (const line of group) {
    const buckets: TextLine[][] = Array.from({ length: colCount }, () => []);
    for (const cell of line.cells) {
      const colIdx = assignCol(cell.x);
      buckets[colIdx].push({
        y: line.y,
        height: cell.height,
        startX: cell.x,
        endX: cell.endX,
        text: cell.text,
        runs: cell.runs,
        cells: [cell],
        fontFamily: cell.fontFamily,
      });
    }

    const populatedCols = buckets
      .map((b, idx) => (b.length > 0 ? idx : -1))
      .filter((idx) => idx >= 0);

    const prevRow = streamRows[streamRows.length - 1];
    const prevPopulated = prevRow
      ? prevRow.cols.filter((c) => c.length > 0).length
      : 0;

    // Merge wrapped single-column continuation line into the previous multi-column row
    if (
      prevRow &&
      prevPopulated >= 2 &&
      populatedCols.length === 1 &&
      !isNumericLike(buckets[populatedCols[0]][0].text) &&
      prevRow.y - line.y <= bodyHeight * 1.45
    ) {
      prevRow.cols[populatedCols[0]].push(...buckets[populatedCols[0]]);
      prevRow.y = line.y;
      continue;
    }

    streamRows.push({ y: line.y, height: line.height, cols: buckets });
  }

  const x0 = Math.min(...group.map((l) => l.startX));
  const x1 = Math.max(...group.map((l) => l.endX));
  const y1 = Math.max(...group.map((l) => l.y + l.height));
  const y0 = Math.min(...group.map((l) => l.y));

  const colWidthsPt = anchors.map((ax, idx) =>
    idx < anchors.length - 1 ? Math.max(24, anchors[idx + 1] - ax) : Math.max(24, x0 + contentWidthPt - ax),
  );

  const cells: PdfTableCell[] = [];
  for (let r = 0; r < streamRows.length; r++) {
    const sr = streamRows[r];
    const rowTop = sr.cols.flat().length > 0 ? Math.max(...sr.cols.flat().map((l) => l.y + l.height)) : sr.y + sr.height;
    const rowBottom = sr.y;
    const rowFill = findDominantFill(fills, x0, rowBottom - 2, x1, rowTop + 2);
    const topRule = findCoveringRealLine(hLines, rowTop + 2, x0, x1, 'h');
    const bottomRule = findCoveringRealLine(hLines, rowBottom - 2, x0, x1, 'h');

    for (let c = 0; c < colCount; c++) {
      const colLines = sr.cols[c];
      const cellX0 = anchors[c];
      const cellX1 = c < colCount - 1 ? anchors[c + 1] : Math.max(x1, cellX0 + colWidthsPt[c]);
      const combinedText = colLines.map((l) => l.text).join(' ');
      const align =
        (r > 0 && isNumericLike(combinedText)) ||
        (c === colCount - 1 && colLines.length > 0 && Math.abs(x1 - colLines[0].endX) <= 18)
          ? 'right'
          : 'left';

      cells.push({
        row: r,
        col: c,
        rowSpan: 1,
        colSpan: 1,
        x0: cellX0,
        y0: rowBottom,
        x1: cellX1,
        y1: rowTop,
        lines: colLines,
        fillHex: rowFill,
        align,
        vAlign: 'top',
        borders: {
          top: toBorderEdge(topRule),
          bottom: toBorderEdge(bottomRule),
          left: NONE_BORDER,
          right: NONE_BORDER,
        },
      });
    }
  }

  const rowHeightsPt = streamRows.map((sr, rIdx) => {
    const rowCells = cells.filter((c) => c.row === rIdx);
    const top = rowCells.length > 0 ? Math.max(...rowCells.map((c) => c.y1)) : sr.y + sr.height;
    const bot = rowCells.length > 0 ? Math.min(...rowCells.map((c) => c.y0)) : sr.y;
    return Math.max(12, top - bot + 4);
  });

  return {
    kind: 'stream',
    x0,
    y0,
    x1,
    y1,
    rowCount: streamRows.length,
    colCount,
    colWidthsPt,
    rowHeightsPt,
    cells,
  };
}

// shortcut: stream table detection uses X-anchor clustering and 2-column prose heuristics; upgrade to an on-device ONNX layout model if complex 3-column academic or heavily nested borderless layouts are required
export function detectPageTables(
  spans: PositionedSpan[],
  geometry: PdfPageGeometry,
  contentWidthPt: number,
): TableDetectionResult {
  const virtualEdges = buildVirtualEdgesFromFills(geometry.fills);
  const allHLines = mergeCollinearSegments([...geometry.lines, ...virtualEdges], 'h');
  const allVLines = mergeCollinearSegments([...geometry.lines, ...virtualEdges], 'v');

  const components = findConnectedComponents(allHLines, allVLines);
  const latticeTables: PdfDetectedTable[] = [];
  const claimedSet = new Set<number>();

  for (const comp of components) {
    const unclaimedSpans = spans.map((s, idx) => ({ s, idx })).filter(({ idx }) => !claimedSet.has(idx));
    const solved = solveLatticeComponent(
      comp,
      geometry.fills,
      unclaimedSpans.map((u) => u.s),
    );
    if (!solved) continue;
    latticeTables.push(solved.table);
    for (const localIdx of solved.claimedIndices) {
      claimedSet.add(unclaimedSpans[localIdx].idx);
    }
  }

  const remainingSpans = spans.filter((_, idx) => !claimedSet.has(idx));
  const lines = groupItemsIntoLines(remainingSpans);
  const bodyHeight = estimateBodyHeight(lines);
  const realHLines = mergeCollinearSegments(geometry.lines, 'h');

  const streamTables: PdfDetectedTable[] = [];
  const bodyLines: TextLine[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.cells.length >= 2 && line.height < bodyHeight * 1.32) {
      let endIdx = i;
      while (
        endIdx < lines.length &&
        lines[endIdx].cells.length >= 2 &&
        lines[endIdx].height < bodyHeight * 1.32 &&
        (endIdx === i || lines[endIdx - 1].y - lines[endIdx].y <= bodyHeight * 3.2)
      ) {
        endIdx += 1;
      }

      const group = lines.slice(i, endIdx);
      if (group.length >= 2) {
        if (looksLikeTwoColumnProse(group, contentWidthPt)) {
          const leftCol = group.map((l) => lineToSingleCellTextLine(l, 0));
          const rightCol = group
            .filter((l) => l.cells.length > 1)
            .map((l) => lineToSingleCellTextLine(l, 1));
          bodyLines.push(...leftCol, ...rightCol);
        } else {
          streamTables.push(buildStreamTable(group, bodyHeight, realHLines, geometry.fills, contentWidthPt));
        }
        i = endIdx;
        continue;
      }
    }
    bodyLines.push(line);
    i += 1;
  }

  const allTables = [...latticeTables, ...streamTables].sort((a, b) => b.y1 - a.y1);
  return {
    tables: allTables,
    remainingSpans,
    multiColumnBodyLines: bodyLines,
  };
}
