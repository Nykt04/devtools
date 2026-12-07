import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { throwIfAborted, type ProgressCallback } from '../types';
import {
  estimateBodyHeight,
  extractSpansFromTextContent,
  groupItemsIntoLines,
  loadPdfJs,
  type DocFontFamily,
  type LineCell,
  type PositionedSpan,
  type TextLine,
} from './pdf-reader';

interface ExtractedPdfImage {
  x: number;
  y: number; // top Y in PDF points
  widthPt: number;
  heightPt: number;
  bytes: Uint8Array;
}

type Matrix6 = [number, number, number, number, number, number];

function mulMatrix(m1: Matrix6, m2: Matrix6): Matrix6 {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function isNumericText(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return /^[+-]?[$€£¥₱]?\s*\d[\d,]*(?:\.\d+)?%?$/.test(t);
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => {
      if (!b) {
        reject(new Error('Failed to encode extracted image.'));
        return;
      }
      b.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
    }, 'image/png');
  });
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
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
}

interface PdfImageObj {
  width?: number;
  height?: number;
  bitmap?: ImageBitmap;
  data?: Uint8ClampedArray | Uint8Array;
  kind?: number;
}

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
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
): Promise<Uint8Array | null> {
  if (imgObj.bitmap && imgObj.bitmap.width > 0 && imgObj.bitmap.height > 0) {
    canvas.width = imgObj.bitmap.width;
    canvas.height = imgObj.bitmap.height;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(imgObj.bitmap, 0, 0);
    return canvasToPngBytes(canvas);
  }

  if (imgObj.data && imgObj.width && imgObj.height) {
    const w = imgObj.width;
    const h = imgObj.height;
    const totalPixels = w * h;
    if (totalPixels <= 0) return null;

    let rgba: Uint8ClampedArray<ArrayBuffer>;
    if (imgObj.data.length === totalPixels * 4) {
      rgba = new Uint8ClampedArray(totalPixels * 4);
      rgba.set(imgObj.data);
    } else if (imgObj.data.length === totalPixels * 3) {
      rgba = new Uint8ClampedArray(totalPixels * 4);
      for (let s = 0, d = 0; s < imgObj.data.length; s += 3, d += 4) {
        rgba[d] = imgObj.data[s];
        rgba[d + 1] = imgObj.data[s + 1];
        rgba[d + 2] = imgObj.data[s + 2];
        rgba[d + 3] = 255;
      }
    } else {
      return null;
    }

    canvas.width = w;
    canvas.height = h;
    ctx.putImageData(new ImageData(rgba, w, h), 0, 0);
    return canvasToPngBytes(canvas);
  }

  return null;
}

async function extractEmbeddedImages(
  page: {
    getOperatorList: () => Promise<{ fnArray: number[]; argsArray: unknown[] }>;
    objs: { has: (name: string) => boolean; get: (name: string, cb?: (obj: unknown) => void) => unknown };
  },
  ops: { save: number; restore: number; transform: number; paintImageXObject: number },
  pageW: number,
  pageH: number,
): Promise<ExtractedPdfImage[]> {
  if (typeof document === 'undefined') return [];

  const opList = await page.getOperatorList().catch(() => null);
  if (!opList) return [];

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  const stack: Matrix6[] = [];
  let ctm: Matrix6 = [1, 0, 0, 1, 0, 0];
  const images: ExtractedPdfImage[] = [];

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const args = opList.argsArray[i];

    if (fn === ops.save) {
      stack.push([...ctm]);
    } else if (fn === ops.restore) {
      ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0];
    } else if (fn === ops.transform && Array.isArray(args) && args.length >= 6) {
      const m: Matrix6 = [
        Number(args[0]) || 0,
        Number(args[1]) || 0,
        Number(args[2]) || 0,
        Number(args[3]) || 0,
        Number(args[4]) || 0,
        Number(args[5]) || 0,
      ];
      ctm = mulMatrix(ctm, m);
    } else if (fn === ops.paintImageXObject && Array.isArray(args) && typeof args[0] === 'string') {
      if (images.length >= 8) continue;

      const wPt = Math.hypot(ctm[0], ctm[1]);
      const hPt = Math.hypot(ctm[2], ctm[3]);
      if (wPt < 20 || hPt < 20) continue;
      if (wPt >= pageW * 0.85 && hPt >= pageH * 0.85) continue;

      const imgObj = await resolvePageObj(page.objs, args[0]);
      if (!imgObj) continue;

      const pngBytes = await pdfImageObjToPng(imgObj, canvas, ctx);
      if (!pngBytes) continue;

      const x = Math.min(ctm[4], ctm[4] + ctm[0]);
      const topY = Math.max(ctm[5], ctm[5] + ctm[3]);
      images.push({
        x: clamp(x, 0, pageW),
        y: clamp(topY, 0, pageH),
        widthPt: wPt,
        heightPt: hPt,
        bytes: pngBytes,
      });
    }
  }

  return images;
}

function buildTextRuns(
  runs: { text: string; bold?: boolean; italic?: boolean }[],
  heightPt: number,
  fontFamily: DocFontFamily,
): TextRun[] {
  const halfPts = clamp(Math.round(heightPt * 2), 14, 96);
  return runs.map(
    (r) =>
      new TextRun({
        text: r.text,
        bold: r.bold,
        italics: r.italic,
        size: halfPts,
        font: fontFamily,
      }),
  );
}

function detectAlignment(
  startX: number,
  endX: number,
  contentLeftPt: number,
  contentRightPt: number,
): (typeof AlignmentType)[keyof typeof AlignmentType] {
  const contentWidth = Math.max(80, contentRightPt - contentLeftPt);
  const lineWidth = Math.max(1, endX - startX);
  const lineCenter = (startX + endX) / 2;
  const pageCenter = (contentLeftPt + contentRightPt) / 2;

  if (lineWidth < contentWidth * 0.85 && Math.abs(lineCenter - pageCenter) <= 20) {
    return AlignmentType.CENTER;
  }
  if (
    lineWidth < contentWidth * 0.65 &&
    Math.abs(contentRightPt - endX) <= 18 &&
    startX - contentLeftPt > contentWidth * 0.35
  ) {
    return AlignmentType.RIGHT;
  }
  return AlignmentType.LEFT;
}

function computeDxaColumnWidths(anchors: number[], contentWidthPt: number): number[] {
  const totalTw = Math.max(1440, Math.round(contentWidthPt * 20));
  if (anchors.length <= 1) return [totalTw];

  const widthsPt: number[] = [];
  for (let i = 0; i < anchors.length; i++) {
    const start = i === 0 ? anchors[0] : anchors[i];
    const next = i < anchors.length - 1 ? anchors[i + 1] : anchors[0] + contentWidthPt;
    widthsPt.push(Math.max(24, next - start));
  }
  const sumPt = widthsPt.reduce((a, b) => a + b, 0) || contentWidthPt;
  const dxa = widthsPt.map((w) => Math.max(360, Math.round((w / sumPt) * totalTw)));
  const diff = totalTw - dxa.reduce((a, b) => a + b, 0);
  dxa[dxa.length - 1] = Math.max(360, dxa[dxa.length - 1] + diff);
  return dxa;
}

function buildEditableTable(
  tableLines: TextLine[],
  contentWidthPt: number,
  bordered: boolean,
  contentRightPt: number,
): Table {
  const anchors: number[] = [];
  const allCells = tableLines.flatMap((l) => l.cells).sort((a, b) => a.x - b.x);
  for (const cell of allCells) {
    if (anchors.find((ax) => Math.abs(ax - cell.x) <= 28) === undefined) {
      anchors.push(cell.x);
    }
  }
  anchors.sort((a, b) => a - b);

  const colCount = Math.max(2, anchors.length);
  const colWidthsDxa = computeDxaColumnWidths(anchors, contentWidthPt);

  const firstRowBold =
    bordered &&
    tableLines.length > 1 &&
    tableLines[0].cells.some((c) => c.runs.some((r) => r.bold));

  const borderDef = bordered
    ? { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' }
    : { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };

  const tableRows = tableLines.map((line, rowIdx) => {
    const cellSlots: (LineCell | null)[] = Array.from({ length: colCount }, () => null);

    for (const cell of line.cells) {
      let bestCol = 0;
      let bestDist = Infinity;
      for (let c = 0; c < anchors.length; c++) {
        const dist = Math.abs(anchors[c] - cell.x);
        if (dist < bestDist) {
          bestDist = dist;
          bestCol = c;
        }
      }
      const existing = cellSlots[bestCol];
      if (!existing) {
        cellSlots[bestCol] = cell;
      } else {
        existing.text = `${existing.text} ${cell.text}`;
        existing.runs = [...existing.runs, { text: ' ' }, ...cell.runs];
        existing.endX = Math.max(existing.endX, cell.endX);
      }
    }

    return new TableRow({
      tableHeader: bordered && rowIdx === 0,
      children: Array.from({ length: colCount }, (_, cIdx) => {
        const slot = cellSlots[cIdx];
        const cellText = slot?.text ?? '';
        const rightAlign =
          (bordered && rowIdx > 0 && isNumericText(cellText)) ||
          (!bordered && cIdx === colCount - 1 && slot && Math.abs(contentRightPt - slot.endX) <= 18);

        return new TableCell({
          width: { size: colWidthsDxa[cIdx], type: WidthType.DXA },
          shading:
            bordered && rowIdx === 0 && firstRowBold
              ? { type: ShadingType.CLEAR, fill: 'F3F4F6' }
              : undefined,
          borders: {
            top: borderDef,
            bottom: borderDef,
            left: borderDef,
            right: borderDef,
          },
          margins: bordered
            ? { top: 60, bottom: 60, left: 90, right: 90 }
            : { top: 30, bottom: 30, left: 40, right: 40 },
          children: [
            new Paragraph({
              alignment: rightAlign ? AlignmentType.RIGHT : AlignmentType.LEFT,
              spacing: { before: 0, after: 0 },
              children: slot
                ? buildTextRuns(slot.runs, slot.height, slot.fontFamily)
                : [new TextRun({ text: '' })],
            }),
          ],
        });
      }),
    });
  });

  return new Table({
    width: { size: colWidthsDxa.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    columnWidths: colWidthsDxa,
    rows: tableRows,
  });
}

type LayoutSlot =
  | { kind: 'line'; y: number; line: TextLine }
  | { kind: 'table'; y: number; lines: TextLine[]; bordered: boolean }
  | { kind: 'image'; y: number; image: ExtractedPdfImage };

export async function pdfToEditableDocx(
  buffer: ArrayBuffer,
  options: { ocr?: boolean; signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<Uint8Array> {
  const { ocr = true, signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.05, 'process');

  const pdfjs = await loadPdfJs();
  let doc: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;
  } catch {
    throw new Error('This PDF is password-protected or corrupted.');
  }

  const totalPages = doc.numPages;
  if (totalPages === 0) {
    await doc.destroy().catch(() => undefined);
    throw new Error('This PDF has no pages to convert.');
  }

  let scanCanvas: HTMLCanvasElement | null = null;
  let scanCtx: CanvasRenderingContext2D | null = null;

  const sections: {
    properties: {
      page: {
        size: {
          width: number;
          height: number;
          orientation: (typeof PageOrientation)[keyof typeof PageOrientation];
        };
        margin: {
          top: number;
          right: number;
          bottom: number;
          left: number;
          header: number;
          footer: number;
          gutter: number;
        };
      };
    };
    children: (Paragraph | Table)[];
  }[] = [];

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      throwIfAborted(signal);
      const page = await doc.getPage(pageNum);

      try {
        const origViewport = page.getViewport({ scale: 1 });
        const pageW = origViewport.width;
        const pageH = origViewport.height;
        const wTw = Math.max(1440, Math.round(pageW * 20));
        const hTw = Math.max(1440, Math.round(pageH * 20));
        const isLandscape = wTw > hTw;
        const pageSizeProp = isLandscape
          ? { width: hTw, height: wTw, orientation: PageOrientation.LANDSCAPE }
          : { width: wTw, height: hTw, orientation: PageOrientation.PORTRAIT };

        const textContent = await page.getTextContent();
        let spans: PositionedSpan[] = extractSpansFromTextContent(
          textContent as { items: unknown[]; styles?: Record<string, { fontFamily?: string }> },
        );

        const extractedImages =
          spans.length > 0 && typeof document !== 'undefined'
            ? await extractEmbeddedImages(page, pdfjs.OPS, pageW, pageH)
            : [];

        // Scanned / image-only PDF page handling
        if (spans.length === 0 && typeof document !== 'undefined') {
          const renderScale = 2.0;
          const viewport = page.getViewport({ scale: renderScale });
          if (!scanCanvas) {
            scanCanvas = document.createElement('canvas');
            scanCtx = scanCanvas.getContext('2d');
          }
          if (scanCanvas && scanCtx) {
            scanCanvas.width = Math.max(1, Math.floor(viewport.width));
            scanCanvas.height = Math.max(1, Math.floor(viewport.height));
            scanCtx.fillStyle = '#ffffff';
            scanCtx.fillRect(0, 0, scanCanvas.width, scanCanvas.height);
            await page.render({ canvas: scanCanvas, canvasContext: scanCtx, viewport }).promise;
            throwIfAborted(signal);

            if (ocr) {
              const { ocrCanvasToSpans } = await import('./ocr');
              spans = await ocrCanvasToSpans(scanCanvas, pageH, renderScale, {
                signal,
                onProgress,
              });
            }

            if (spans.length === 0) {
              // Pure photo / diagram or OCR disabled: embed 1:1 zero-margin page snapshot
              const jpegBytes = await canvasToJpegBytes(scanCanvas, 0.9);
              const imgW = Math.max(1, Math.floor(pageW * (96 / 72)) - 1);
              const imgH = Math.max(1, Math.floor(pageH * (96 / 72)) - 2);
              sections.push({
                properties: {
                  page: {
                    size: pageSizeProp,
                    margin: {
                      top: 0,
                      right: 0,
                      bottom: 0,
                      left: 0,
                      header: 0,
                      footer: 0,
                      gutter: 0,
                    },
                  },
                },
                children: [
                  new Paragraph({
                    spacing: { before: 0, after: 0 },
                    children: [
                      new ImageRun({
                        type: 'jpg',
                        data: jpegBytes,
                        transformation: { width: imgW, height: imgH },
                      }),
                    ],
                  }),
                ],
              });
              continue;
            }
          }
        }

        const lines = groupItemsIntoLines(spans);
        if (lines.length === 0 && extractedImages.length === 0) {
          sections.push({
            properties: {
              page: {
                size: pageSizeProp,
                margin: {
                  top: 720,
                  right: 720,
                  bottom: 720,
                  left: 720,
                  header: 360,
                  footer: 360,
                  gutter: 0,
                },
              },
            },
            children: [new Paragraph({ children: [new TextRun({ text: '' })] })],
          });
          continue;
        }

        // Measure actual margins from page content bounding box
        const allLefts = [
          ...lines.map((l) => l.startX),
          ...extractedImages.map((img) => img.x),
        ];
        const allRights = [
          ...lines.map((l) => l.endX),
          ...extractedImages.map((img) => img.x + img.widthPt),
        ];
        const allTops = [
          ...lines.map((l) => l.y + l.height),
          ...extractedImages.map((img) => img.y),
        ];
        const allBottoms = [
          ...lines.map((l) => l.y),
          ...extractedImages.map((img) => img.y - img.heightPt),
        ];

        const minX = Math.min(...allLefts);
        const maxX = Math.max(...allRights);
        const maxY = Math.max(...allTops);
        const minY = Math.min(...allBottoms);

        const marginLeftTw = clamp(Math.round(minX * 20), 360, 1440);
        const marginRightTw = clamp(Math.round((pageW - maxX) * 20), 360, 1440);
        const marginTopTw = clamp(Math.round((pageH - maxY) * 20), 360, 1440);
        const marginBottomTw = clamp(Math.round(minY * 20), 360, 1440);

        const contentLeftPt = marginLeftTw / 20;
        const contentRightPt = pageW - marginRightTw / 20;
        const contentWidthPt = Math.max(120, contentRightPt - contentLeftPt);

        // Group consecutive multi-column lines into table slots, single-line multi-column into borderless form rows
        const slots: LayoutSlot[] = [];
        const bodyHeight = estimateBodyHeight(lines);
        let idx = 0;
        while (idx < lines.length) {
          const line = lines[idx];
          if (line.cells.length >= 2 && line.height < bodyHeight * 1.32) {
            let endIdx = idx;
            while (
              endIdx < lines.length &&
              lines[endIdx].cells.length >= 2 &&
              lines[endIdx].height < bodyHeight * 1.32
            ) {
              endIdx += 1;
            }
            const group = lines.slice(idx, endIdx);
            slots.push({
              kind: 'table',
              y: group[0].y,
              lines: group,
              bordered: group.length >= 2,
            });
            idx = endIdx;
            continue;
          }
          slots.push({ kind: 'line', y: line.y, line });
          idx += 1;
        }

        for (const img of extractedImages) {
          slots.push({ kind: 'image', y: img.y, image: img });
        }
        slots.sort((a, b) => b.y - a.y);

        const children: (Paragraph | Table)[] = [];
        let prevBottomY = pageH - marginTopTw / 20;

        let sIdx = 0;
        while (sIdx < slots.length) {
          const slot = slots[sIdx];
          const gapPt = Math.max(0, prevBottomY - (slot.y + (slot.kind === 'line' ? slot.line.height : 0)));
          const spaceBeforeTw = clamp(Math.round(gapPt * 20), 0, 1000);

          if (slot.kind === 'table') {
            children.push(
              buildEditableTable(slot.lines, contentWidthPt, slot.bordered, contentRightPt),
            );
            const lastRow = slot.lines[slot.lines.length - 1];
            prevBottomY = lastRow.y;
            sIdx += 1;
            continue;
          }

          if (slot.kind === 'image') {
            const img = slot.image;
            const maxWpx = Math.round(contentWidthPt * (96 / 72));
            const rawWpx = Math.max(1, Math.round(img.widthPt * (96 / 72)));
            const rawHpx = Math.max(1, Math.round(img.heightPt * (96 / 72)));
            const scale = Math.min(1, maxWpx / rawWpx);
            const align = detectAlignment(
              img.x,
              img.x + img.widthPt,
              contentLeftPt,
              contentRightPt,
            );
            children.push(
              new Paragraph({
                alignment: align,
                spacing: { before: spaceBeforeTw, after: 40 },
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
            prevBottomY = img.y - img.heightPt;
            sIdx += 1;
            continue;
          }

          // Single-column text line: merge into paragraph ONLY if wrapped across full width
          const firstLine = slot.line;
          const align = detectAlignment(
            firstLine.startX,
            firstLine.endX,
            contentLeftPt,
            contentRightPt,
          );
          const isHeading =
            firstLine.height >= bodyHeight * 1.32 && firstLine.text.length <= 160;
          const headingLevel = isHeading
            ? firstLine.height >= bodyHeight * 1.65
              ? HeadingLevel.HEADING_1
              : HeadingLevel.HEADING_2
            : undefined;

          const mergedRuns = [...firstLine.runs];
          let lastLine = firstLine;

          if (!isHeading) {
            while (sIdx + 1 < slots.length && slots[sIdx + 1].kind === 'line') {
              const nextLine = (slots[sIdx + 1] as { kind: 'line'; y: number; line: TextLine }).line;
              const nextAlign = detectAlignment(
                nextLine.startX,
                nextLine.endX,
                contentLeftPt,
                contentRightPt,
              );
              const nextIsHeading =
                nextLine.height >= bodyHeight * 1.32 && nextLine.text.length <= 160;
              const reachesRight =
                lastLine.endX - contentLeftPt >= contentWidthPt * 0.75;
              const tightVerticalGap = lastLine.y - nextLine.y <= bodyHeight * 1.55;
              const similarSize = Math.abs(nextLine.height - lastLine.height) <= 1.5;

              if (
                !nextIsHeading &&
                nextAlign === align &&
                reachesRight &&
                tightVerticalGap &&
                similarSize
              ) {
                mergedRuns.push({ text: ' ' }, ...nextLine.runs);
                lastLine = nextLine;
                sIdx += 1;
              } else {
                break;
              }
            }
          }

          const indentPt =
            align === AlignmentType.LEFT && firstLine.startX - contentLeftPt > 10
              ? Math.round((firstLine.startX - contentLeftPt) * 20)
              : undefined;

          children.push(
            new Paragraph({
              ...(headingLevel ? { heading: headingLevel } : {}),
              alignment: align,
              ...(indentPt ? { indent: { left: indentPt } } : {}),
              spacing: { before: spaceBeforeTw, after: 40 },
              children: buildTextRuns(mergedRuns, firstLine.height, firstLine.fontFamily),
            }),
          );
          prevBottomY = lastLine.y;
          sIdx += 1;
        }

        sections.push({
          properties: {
            page: {
              size: pageSizeProp,
              margin: {
                top: marginTopTw,
                right: marginRightTw,
                bottom: marginBottomTw,
                left: marginLeftTw,
                header: 360,
                footer: 360,
                gutter: 0,
              },
            },
          },
          children:
            children.length > 0
              ? children
              : [new Paragraph({ children: [new TextRun({ text: '' })] })],
        });
      } finally {
        page.cleanup();
      }

      onProgress?.(0.05 + (pageNum / totalPages) * 0.85, 'process');
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }

  throwIfAborted(signal);
  const outDoc = new Document({ sections });
  const arrayBuffer = await Packer.toArrayBuffer(outDoc);
  onProgress?.(1, 'process');
  return new Uint8Array(arrayBuffer);
}
