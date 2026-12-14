import type Tesseract from 'tesseract.js';
import { throwIfAborted, type ProgressCallback } from '../types';
import type { OcrLanguage } from './options';
import type { PositionedSpan } from './pdf-reader';

export interface OcrColumnGutter {
  splitX: number;
  gutterWidth: number;
  bannerBottomY?: number;
}

export interface OcrLayoutResult {
  spans: PositionedSpan[];
  columnSplitXPt?: number;
  gutterWidthPt?: number;
  topBannerBottomYPt?: number;
}

interface CropRegion {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  singleColumn: boolean;
}

interface WordInkMetrics {
  inkW: number;
  inkH: number;
  darkRatio: number;
  centerDarkRatio: number;
}

interface RawOcrLine {
  yPt: number;
  heightPt: number;
  boldDensity: number;
  words: Array<{
    text: string;
    xPt: number;
    widthPt: number;
    bold: boolean;
    italic: boolean;
  }>;
}

const CROP_PAD = 20;
const SYMBOL_BULLET_RE = /^[•◦▪▫●○■□©®°·*@]$/;
const POTENTIAL_BULLET_RE = /^(?:[•◦▪▫●○■□©®°·*oeO@¢]|eo|e®|o®|©o|oo|ee)$/i;

let workerSingleton: Tesseract.Worker | null = null;
let workerPromise: Promise<Tesseract.Worker> | null = null;
let workerLanguage: OcrLanguage | null = null;
let workerGeneration = 0;
let activeProgressCb: ProgressCallback | undefined;

const clamp = (val: number, min: number, max: number): number => Math.max(min, Math.min(max, val));

export function resetOcrWorker(): void {
  workerGeneration += 1;
  if (workerSingleton) {
    try {
      void workerSingleton.terminate();
    } catch {
      // Ignore worker termination errors
    }
  }
  workerSingleton = null;
  workerPromise = null;
  workerLanguage = null;
}

async function getOcrWorker(
  language: OcrLanguage = 'eng',
  onProgress?: ProgressCallback,
  signal?: AbortSignal,
): Promise<Tesseract.Worker> {
  throwIfAborted(signal);
  activeProgressCb = onProgress;

  if (workerLanguage !== null && workerLanguage !== language) {
    resetOcrWorker();
  }

  if (workerSingleton) {
    return workerSingleton;
  }

  if (!workerPromise) {
    const generation = workerGeneration;
    workerLanguage = language;
    workerPromise = (async () => {
      activeProgressCb?.(0.05, 'download');
      const { createWorker } = await import('tesseract.js');
      throwIfAborted(signal);
      if (generation !== workerGeneration) {
        throw new Error('OCR worker was superseded by a language change or reset.');
      }

      const worker = await createWorker(language, undefined, {
        logger: (msg) => {
          if (!activeProgressCb || generation !== workerGeneration) return;
          if (
            msg.status === 'loading tesseract core' ||
            msg.status === 'initializing tesseract' ||
            msg.status === 'loading language traineddata' ||
            msg.status === 'initializing api'
          ) {
            activeProgressCb(Math.max(0.05, Math.min(0.95, msg.progress || 0.25)), 'download');
          } else if (msg.status === 'recognizing text') {
            activeProgressCb(Math.max(0.05, Math.min(0.95, msg.progress || 0.1)), 'process');
          }
        },
      });

      if (signal?.aborted) {
        await worker.terminate().catch(() => undefined);
        throw new DOMException('Operation cancelled.', 'AbortError');
      }

      if (generation !== workerGeneration) {
        await worker.terminate().catch(() => undefined);
        throw new Error('OCR worker was superseded by a language change or reset.');
      }

      workerSingleton = worker;
      activeProgressCb?.(1, 'download');
      return worker;
    })().catch((err) => {
      if (generation === workerGeneration) {
        resetOcrWorker();
      }
      throw err;
    });
  }

  return workerPromise;
}

function preprocessCanvasForOcr(source: HTMLCanvasElement): HTMLCanvasElement {
  if (typeof document === 'undefined') return source;
  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d');
  if (!ctx) return source;

  ctx.drawImage(source, 0, 0);
  const img = ctx.getImageData(0, 0, out.width, out.height);
  const data = img.data;
  const hist = new Uint32Array(256);
  const pixelCount = out.width * out.height;

  for (let i = 0; i < data.length; i += 4) {
    const lum = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    hist[lum] += 1;
  }

  const lowTarget = Math.floor(pixelCount * 0.02);
  const highTarget = Math.floor(pixelCount * 0.98);
  let acc = 0;
  let low = 0;
  let high = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc <= lowTarget) low = v;
    if (acc >= highTarget) {
      high = v;
      break;
    }
  }

  const alreadyCrisp = low <= 20 && high >= 235;
  const range = Math.max(16, high - low);

  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    let byte: number;
    if (alreadyCrisp) {
      byte = Math.round(clamp(lum, 0, 255));
    } else {
      const stretched = clamp(((lum - low) / range) * 255, 0, 255);
      const val = stretched < 160 ? Math.max(0, stretched * 0.88) : Math.min(255, stretched * 1.04);
      byte = Math.round(val);
    }
    data[i] = byte;
    data[i + 1] = byte;
    data[i + 2] = byte;
  }

  ctx.putImageData(img, 0, 0);
  return out;
}

function scanGutterInBand(
  rgba: Uint8ClampedArray,
  width: number,
  yStart: number,
  yEnd: number,
): { splitX: number; gutterWidth: number } | null {
  const bandH = Math.max(1, yEnd - yStart);
  const colInk = new Uint32Array(width);
  let leftTotalInk = 0;
  let rightTotalInk = 0;
  const midGuess = Math.floor(width / 2);

  for (let y = yStart; y < yEnd; y++) {
    const rowOff = y * width * 4;
    for (let x = 0; x < width; x++) {
      const i = rowOff + x * 4;
      const lum = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
      if (lum < 210) {
        colInk[x] += 1;
        if (x < midGuess) leftTotalInk += 1;
        else rightTotalInk += 1;
      }
    }
  }

  const minBandInk = Math.max(20, Math.floor((leftTotalInk + rightTotalInk) * 0.12));
  if (leftTotalInk < minBandInk || rightTotalInk < minBandInk) return null;

  const xMin = Math.floor(width * 0.35);
  const xMax = Math.floor(width * 0.65);
  const maxInkPerCol = Math.max(2, Math.floor(bandH * 0.002));
  const minGutterW = Math.max(14, Math.floor(width * 0.015));

  let bestStart = -1;
  let bestLen = 0;
  let runStart = -1;

  for (let x = xMin; x <= xMax; x++) {
    if (colInk[x] <= maxInkPerCol) {
      if (runStart < 0) runStart = x;
    } else {
      if (runStart >= 0 && x - runStart > bestLen) {
        bestStart = runStart;
        bestLen = x - runStart;
      }
      runStart = -1;
    }
  }
  if (runStart >= 0 && xMax + 1 - runStart > bestLen) {
    bestStart = runStart;
    bestLen = xMax + 1 - runStart;
  }

  if (bestStart < 0 || bestLen < minGutterW) return null;

  const splitX = bestStart + Math.floor(bestLen / 2);
  let leftRows = 0;
  let rightRows = 0;
  let firstLeftRow = yEnd;
  let lastLeftRow = yStart - 1;
  let firstRightRow = yEnd;
  let lastRightRow = yStart - 1;

  for (let y = yStart; y < yEnd; y++) {
    const rowOff = y * width * 4;
    let hasL = false;
    let hasR = false;
    for (let x = 0; x < bestStart; x += 2) {
      const i = rowOff + x * 4;
      if (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2] < 210) {
        hasL = true;
        break;
      }
    }
    for (let x = bestStart + bestLen; x < width; x += 2) {
      const i = rowOff + x * 4;
      if (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2] < 210) {
        hasR = true;
        break;
      }
    }
    if (hasL) {
      leftRows += 1;
      if (y < firstLeftRow) firstLeftRow = y;
      if (y > lastLeftRow) lastLeftRow = y;
    }
    if (hasR) {
      rightRows += 1;
      if (y < firstRightRow) firstRightRow = y;
      if (y > lastRightRow) lastRightRow = y;
    }
  }

  const minVerticalSpan = Math.floor(bandH * 0.15);
  const leftSpan = lastLeftRow - firstLeftRow;
  const rightSpan = lastRightRow - firstRightRow;
  if (leftRows < 4 || rightRows < 4 || leftSpan < minVerticalSpan || rightSpan < minVerticalSpan) {
    return null;
  }

  return { splitX, gutterWidth: bestLen };
}

export function detectColumnGutterFromPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): OcrColumnGutter | null {
  if (width < 200 || height < 200) return null;
  const full = scanGutterInBand(rgba, width, Math.floor(height * 0.04), Math.floor(height * 0.96));
  if (full) return full;

  const lowerStart = Math.floor(height * 0.30);
  const lower = scanGutterInBand(rgba, width, lowerStart, Math.floor(height * 0.96));
  if (!lower) return null;

  const x0 = Math.max(0, lower.splitX - Math.floor(lower.gutterWidth / 2));
  const x1 = Math.min(width, lower.splitX + Math.floor(lower.gutterWidth / 2));
  let lastBannerRow = -1;
  for (let y = Math.floor(height * 0.02); y <= lowerStart + 10; y++) {
    const rowOff = y * width * 4;
    for (let x = x0; x < x1; x++) {
      const i = rowOff + x * 4;
      if (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2] < 210) {
        lastBannerRow = y;
        break;
      }
    }
  }
  if (lastBannerRow <= 0 || lastBannerRow >= lowerStart) return null;

  return {
    ...lower,
    bannerBottomY: Math.min(height, lastBannerRow + 8),
  };
}

function measureWordInk(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  bbox: { x0: number; y0: number; x1: number; y1: number },
  lumThreshold = 175,
): WordInkMetrics {
  const bx0 = clamp(Math.floor(bbox.x0), 0, width - 1);
  const by0 = clamp(Math.floor(bbox.y0), 0, height - 1);
  const bx1 = clamp(Math.ceil(bbox.x1), bx0 + 1, width);
  const by1 = clamp(Math.ceil(bbox.y1), by0 + 1, height);

  let minX = bx1;
  let minY = by1;
  let maxX = bx0 - 1;
  let maxY = by0 - 1;
  let darkCount = 0;

  for (let y = by0; y < by1; y++) {
    const rowOff = y * width * 4;
    for (let x = bx0; x < bx1; x++) {
      const i = rowOff + x * 4;
      if (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2] < lumThreshold) {
        darkCount += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (darkCount === 0 || maxX < minX || maxY < minY) {
    return { inkW: 0, inkH: 0, darkRatio: 0, centerDarkRatio: 0 };
  }

  const inkW = maxX - minX + 1;
  const inkH = maxY - minY + 1;
  const darkRatio = darkCount / Math.max(1, inkW * inkH);

  const cx0 = minX + Math.floor(inkW * 0.3);
  const cx1 = Math.max(cx0 + 1, minX + Math.ceil(inkW * 0.7));
  const cy0 = minY + Math.floor(inkH * 0.3);
  const cy1 = Math.max(cy0 + 1, minY + Math.ceil(inkH * 0.7));
  let centerDark = 0;
  for (let y = cy0; y < cy1; y++) {
    const rowOff = y * width * 4;
    for (let x = cx0; x < cx1; x++) {
      const i = rowOff + x * 4;
      if (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2] < lumThreshold) {
        centerDark += 1;
      }
    }
  }
  const centerDarkRatio = centerDark / Math.max(1, (cx1 - cx0) * (cy1 - cy0));

  return { inkW, inkH, darkRatio, centerDarkRatio };
}

export function normalizeOcrPipeAndBullets(tokens: string[], forceFirstBullet = false): string[] {
  const normalized = tokens.map((raw, idx) => {
    const t = raw.trim();
    if (idx === 0 && forceFirstBullet) return '•';
    if (t === '|') {
      const prev = idx > 0 ? tokens[idx - 1].trim() : '';
      const next = idx + 1 < tokens.length ? tokens[idx + 1].trim() : '';
      if (/^[a-z]/.test(next) || /^\d+\.$/.test(prev) || /^[a-z]+$/.test(prev)) {
        return 'I';
      }
    }
    return t;
  });

  if (
    normalized.length >= 2 &&
    /^PART$/i.test(normalized[0]) &&
    /^[|Il1i!]{1,3}\.?$/.test(normalized[1])
  ) {
    const hasDot = normalized[1].endsWith('.');
    const count = normalized[1].replace(/\./g, '').length;
    normalized[1] = `${'I'.repeat(count)}${hasDot ? '.' : ''}`;
  }

  return normalized;
}

function createPaddedCropCanvas(
  source: HTMLCanvasElement,
  region: CropRegion,
): { canvas: HTMLCanvasElement; rgba: Uint8ClampedArray } | null {
  const w = Math.max(1, region.x1 - region.x0);
  const h = Math.max(1, region.y1 - region.y0);
  const crop = document.createElement('canvas');
  crop.width = w + CROP_PAD * 2;
  crop.height = h + CROP_PAD * 2;
  const ctx = crop.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, crop.width, crop.height);
  ctx.drawImage(source, region.x0, region.y0, w, h, CROP_PAD, CROP_PAD, w, h);
  const rgba = ctx.getImageData(0, 0, crop.width, crop.height).data;
  return { canvas: crop, rgba };
}

function quantizeAndBoldOcrLines(lines: RawOcrLine[]): PositionedSpan[] {
  if (lines.length === 0) return [];

  // Stroke-density bold detection across the page
  const densities = lines.map((l) => l.boldDensity).filter((d) => d > 0).sort((a, b) => a - b);
  let boldThreshold = Infinity;
  if (densities.length >= 4) {
    const baseDensity = densities[Math.floor(densities.length * 0.35)];
    const maxDensity = densities[densities.length - 1];
    if (maxDensity >= baseDensity * 1.24) {
      boldThreshold = Math.max(0.27, baseDensity * 1.2);
    }
  }

  // Character-weighted body height quantization to stabilize random OCR height jitter
  const buckets = new Map<number, number>();
  for (const line of lines) {
    const len = line.words.reduce((s, w) => s + w.text.length, 0);
    const rounded = Math.round(line.heightPt * 2) / 2;
    buckets.set(rounded, (buckets.get(rounded) ?? 0) + len);
  }
  let bodyHeight = lines[0].heightPt;
  let bestWeight = -1;
  for (const [h, weight] of buckets) {
    if (weight > bestWeight || (weight === bestWeight && h < bodyHeight)) {
      bestWeight = weight;
      bodyHeight = h;
    }
  }

  const spans: PositionedSpan[] = [];
  for (const line of lines) {
    const snappedH =
      Math.abs(line.heightPt - bodyHeight) <= 1.1
        ? bodyHeight
        : Math.round(line.heightPt * 2) / 2;
    const lineBold = line.boldDensity >= boldThreshold;

    for (const word of line.words) {
      spans.push({
        text: word.text,
        x: word.xPt,
        y: line.yPt,
        width: word.widthPt,
        height: snappedH,
        bold: word.bold || lineBold,
        italic: word.italic,
        fontFamily: 'Calibri',
      });
    }
  }
  return spans;
}

export async function ocrCanvasToLayout(
  canvas: HTMLCanvasElement,
  pageHeightPt: number,
  renderScale: number,
  options: { language?: OcrLanguage; signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<OcrLayoutResult> {
  const { language = 'eng', signal, onProgress } = options;
  throwIfAborted(signal);

  const handleAbort = () => {
    resetOcrWorker();
  };
  signal?.addEventListener('abort', handleAbort, { once: true });

  try {
    const worker = await getOcrWorker(language, onProgress, signal);
    throwIfAborted(signal);
    const { PSM } = await import('tesseract.js');

    activeProgressCb = onProgress;
    const preCanvas = preprocessCanvasForOcr(canvas);
    const preCtx = preCanvas.getContext('2d');
    const preRgba = preCtx ? preCtx.getImageData(0, 0, preCanvas.width, preCanvas.height).data : null;

    const gutter = preRgba
      ? detectColumnGutterFromPixels(preRgba, preCanvas.width, preCanvas.height)
      : null;

    const regions: CropRegion[] = [];
    if (gutter) {
      const bodyTopY = gutter.bannerBottomY ?? 0;
      if (bodyTopY > 0) {
        regions.push({ x0: 0, y0: 0, x1: preCanvas.width, y1: bodyTopY, singleColumn: false });
      }
      regions.push(
        { x0: 0, y0: bodyTopY, x1: gutter.splitX, y1: preCanvas.height, singleColumn: true },
        {
          x0: gutter.splitX,
          y0: bodyTopY,
          x1: preCanvas.width,
          y1: preCanvas.height,
          singleColumn: true,
        },
      );
    } else {
      regions.push({
        x0: 0,
        y0: 0,
        x1: preCanvas.width,
        y1: preCanvas.height,
        singleColumn: false,
      });
    }

    const rawLines: RawOcrLine[] = [];
    for (const region of regions) {
      throwIfAborted(signal);
      const cropped = createPaddedCropCanvas(preCanvas, region);
      if (!cropped) continue;

      await worker.setParameters({
        tessedit_pageseg_mode: region.singleColumn ? PSM.SINGLE_COLUMN : PSM.AUTO,
        user_defined_dpi: '250',
      });
      const { data } = await worker.recognize(cropped.canvas, {}, { blocks: true });
      throwIfAborted(signal);

      for (const block of data.blocks ?? []) {
        for (const para of block.paragraphs ?? []) {
          for (const line of para.lines ?? []) {
            const rawWords = (line.words ?? []).filter((w) => (w.text ?? '').trim().length > 0);
            if (rawWords.length === 0) continue;

            // Pixel-verify bullet glyphs on the first token (even when Tesseract reports low confidence on symbol dots)
            let firstIsBullet = false;
            const firstRaw = rawWords[0].text.trim();
            if (rawWords.length >= 2 && (POTENTIAL_BULLET_RE.test(firstRaw) || rawWords[0].confidence < 45)) {
              const lineHeightPx = Math.max(8, line.bbox.y1 - line.bbox.y0);
              const metrics = measureWordInk(
                cropped.rgba,
                cropped.canvas.width,
                cropped.canvas.height,
                rawWords[0].bbox,
              );
              const aspect = metrics.inkH > 0 ? metrics.inkW / metrics.inkH : 0;
              const isSmallDot =
                metrics.inkH > 0 &&
                metrics.inkH <= lineHeightPx * 0.72 &&
                aspect >= 0.5 &&
                aspect <= 1.8;
              if (
                isSmallDot &&
                ((POTENTIAL_BULLET_RE.test(firstRaw) && SYMBOL_BULLET_RE.test(firstRaw)) ||
                  metrics.centerDarkRatio >= 0.45)
              ) {
                firstIsBullet = true;
              }
            }

            const validWords = rawWords.filter((word, idx) => {
              if (idx === 0 && firstIsBullet) return true;
              const t = word.text.trim();
              return !(word.confidence < 20 && !/[a-zA-Z0-9]/.test(t));
            });
            if (validWords.length === 0) continue;

            const baselineY = line.baseline ? (line.baseline.y0 + line.baseline.y1) / 2 : line.bbox.y1;
            const yPt = pageHeightPt - (region.y0 + baselineY - CROP_PAD) / renderScale;
            const lineHeightPx = Math.max(8, line.bbox.y1 - line.bbox.y0);
            const rowH = line.rowAttributes?.rowHeight;
            const heightPt =
              rowH && rowH > 0
                ? clamp(rowH / renderScale, 7, 48)
                : clamp((lineHeightPx / renderScale) * 0.85, 7, 48);

            const normalizedTexts = normalizeOcrPipeAndBullets(
              validWords.map((w) => w.text),
              firstIsBullet,
            );

            let densitySum = 0;
            let densityCount = 0;
            const lineWords = validWords.map((word, wIdx) => {
              const text = normalizedTexts[wIdx];
              const fontRaw = word.font_name ?? '';
              if (text.length >= 3 && /[a-zA-Z0-9]/.test(text)) {
                const m = measureWordInk(
                  cropped.rgba,
                  cropped.canvas.width,
                  cropped.canvas.height,
                  word.bbox,
                  170,
                );
                if (m.darkRatio > 0) {
                  densitySum += m.darkRatio;
                  densityCount += 1;
                }
              }
              return {
                text,
                xPt: (region.x0 + word.bbox.x0 - CROP_PAD) / renderScale,
                widthPt: Math.max(1, (word.bbox.x1 - word.bbox.x0) / renderScale),
                bold: /bold|black|heavy|demi|semibold/i.test(fontRaw),
                italic: /italic|oblique/i.test(fontRaw),
              };
            });

            rawLines.push({
              yPt,
              heightPt,
              boldDensity: densityCount > 0 ? densitySum / densityCount : 0,
              words: lineWords,
            });
          }
        }
      }
    }

    const spans = quantizeAndBoldOcrLines(rawLines);
    return {
      spans,
      ...(gutter
        ? {
            columnSplitXPt: gutter.splitX / renderScale,
            gutterWidthPt: gutter.gutterWidth / renderScale,
            ...(gutter.bannerBottomY
              ? { topBannerBottomYPt: pageHeightPt - gutter.bannerBottomY / renderScale }
              : {}),
          }
        : {}),
    };
  } catch (err) {
    if (signal?.aborted) {
      resetOcrWorker();
      throw new DOMException('Operation cancelled.', 'AbortError');
    }
    throw err;
  } finally {
    signal?.removeEventListener('abort', handleAbort);
    activeProgressCb = undefined;
  }
}

export async function ocrCanvasToSpans(
  canvas: HTMLCanvasElement,
  pageHeightPt: number,
  renderScale: number,
  options: { language?: OcrLanguage; signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<PositionedSpan[]> {
  const res = await ocrCanvasToLayout(canvas, pageHeightPt, renderScale, options);
  return res.spans;
}
