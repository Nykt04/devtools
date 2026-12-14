import { zip } from 'fflate';
import UPNG from 'upng-js';
import { dedupeName } from '@/lib/file-utils';
import { throwIfAborted, type EngineResult, type ProgressCallback } from '../types';
import {
  DEFAULT_PDF_TO_IMAGE_OPTIONS,
  type PdfToImageOptions,
} from './options';
import { openPdfDocument } from './pdfjs-loader';

type ImageTargetFormat = 'png' | 'jpg' | 'webp';
type Matrix6 = [number, number, number, number, number, number];

const MAX_CANVAS_DIM = 8192;
const MIN_IMAGE_DIM_PT = 8;
const IDENTITY_MATRIX: Matrix6 = [1, 0, 0, 1, 0, 0];

const MIME_MAP: Record<ImageTargetFormat, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

interface PdfImageObj {
  width?: number;
  height?: number;
  bitmap?: ImageBitmap;
  data?: Uint8ClampedArray | Uint8Array;
}

interface ObjStore {
  has: (name: string) => boolean;
  get: (name: string, cb?: (obj: unknown) => void) => unknown;
}

function fileStem(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

const mulMatrix = (m1: Matrix6, m2: Matrix6): Matrix6 => [
  m1[0] * m2[0] + m1[2] * m2[1],
  m1[1] * m2[0] + m1[3] * m2[1],
  m1[0] * m2[2] + m1[2] * m2[3],
  m1[1] * m2[2] + m1[3] * m2[3],
  m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
  m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
];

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

function canvasToBytes(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode PDF page image.'));
          return;
        }
        blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
      },
      mime,
      quality,
    );
  });
}

async function resolveObjFromStore(store: ObjStore, name: string): Promise<PdfImageObj | null> {
  try {
    if (store.has(name)) {
      return (store.get(name) as PdfImageObj) ?? null;
    }
    return await new Promise<PdfImageObj | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 3000);
      try {
        store.get(name, (obj) => {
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

async function resolvePageImageObj(
  page: { objs: ObjStore; commonObjs?: ObjStore },
  name: string,
): Promise<PdfImageObj | null> {
  const fromPage = await resolveObjFromStore(page.objs, name);
  if (fromPage) return fromPage;
  if (page.commonObjs) {
    return resolveObjFromStore(page.commonObjs, name);
  }
  return null;
}

function decodeToRgba(
  imgObj: PdfImageObj,
  compositeOnWhite: boolean,
): { rgba: Uint8ClampedArray; width: number; height: number } | null {
  if (!imgObj.data || !imgObj.width || !imgObj.height) return null;
  const width = imgObj.width;
  const height = imgObj.height;
  const totalPixels = width * height;
  if (totalPixels <= 0) return null;

  const src = imgObj.data;
  const rgba = new Uint8ClampedArray(totalPixels * 4);

  if (src.length === totalPixels * 4) {
    if (!compositeOnWhite) {
      rgba.set(src);
    } else {
      for (let i = 0; i < rgba.length; i += 4) {
        const a = src[i + 3] / 255;
        const inv = 1 - a;
        rgba[i] = Math.round(src[i] * a + 255 * inv);
        rgba[i + 1] = Math.round(src[i + 1] * a + 255 * inv);
        rgba[i + 2] = Math.round(src[i + 2] * a + 255 * inv);
        rgba[i + 3] = 255;
      }
    }
    return { rgba, width, height };
  }

  if (src.length === totalPixels * 3) {
    for (let s = 0, d = 0; s < totalPixels * 3; s += 3, d += 4) {
      rgba[d] = src[s];
      rgba[d + 1] = src[s + 1];
      rgba[d + 2] = src[s + 2];
      rgba[d + 3] = 255;
    }
    return { rgba, width, height };
  }

  if (src.length === totalPixels) {
    for (let s = 0, d = 0; s < totalPixels; s++, d += 4) {
      const g = src[s];
      rgba[d] = g;
      rgba[d + 1] = g;
      rgba[d + 2] = g;
      rgba[d + 3] = 255;
    }
    return { rgba, width, height };
  }

  return null;
}

async function encodePdfImageObj(
  imgObj: PdfImageObj,
  target: ImageTargetFormat,
  encodeQuality: number,
  canvas: HTMLCanvasElement | null,
  ctx: CanvasRenderingContext2D | null,
): Promise<Uint8Array | null> {
  const targetMime = MIME_MAP[target];

  if (imgObj.bitmap && imgObj.bitmap.width > 0 && imgObj.bitmap.height > 0 && canvas && ctx) {
    canvas.width = imgObj.bitmap.width;
    canvas.height = imgObj.bitmap.height;
    if (target === 'jpg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    } else {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(imgObj.bitmap, 0, 0);
    return canvasToBytes(canvas, targetMime, encodeQuality);
  }

  const decoded = decodeToRgba(imgObj, target === 'jpg');
  if (!decoded) return null;

  if (canvas && ctx) {
    canvas.width = decoded.width;
    canvas.height = decoded.height;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(decoded.rgba), decoded.width, decoded.height), 0, 0);
    return canvasToBytes(canvas, targetMime, encodeQuality);
  }

  // Node fallback (no DOM canvas): encode lossless PNG via UPNG
  const ab = new Uint8Array(decoded.rgba).buffer;
  return new Uint8Array(UPNG.encode([ab], decoded.width, decoded.height, 0));
}

async function collectPageEmbeddedImageNames(
  page: {
    getOperatorList: () => Promise<{ fnArray: number[]; argsArray: unknown[] }>;
  },
  ops: {
    save: number;
    restore: number;
    transform: number;
    paintFormXObjectBegin: number;
    paintFormXObjectEnd: number;
    paintImageXObject: number;
    paintJpegXObject?: number;
  },
): Promise<string[]> {
  const opList = await page.getOperatorList().catch(() => null);
  if (!opList) return [];

  const names: string[] = [];
  const stack: Matrix6[] = [];
  let ctm: Matrix6 = [...IDENTITY_MATRIX];

  for (let i = 0; i < opList.fnArray.length; i++) {
    const fn = opList.fnArray[i];
    const rawArgs = opList.argsArray[i];
    const args: unknown[] = Array.isArray(rawArgs) ? rawArgs : [];

    if (fn === ops.save) {
      stack.push([...ctm]);
    } else if (fn === ops.restore) {
      ctm = stack.pop() ?? [...IDENTITY_MATRIX];
    } else if (fn === ops.paintFormXObjectBegin) {
      stack.push([...ctm]);
      const m = toMatrix6(args[0]);
      if (m) ctm = mulMatrix(ctm, m);
    } else if (fn === ops.paintFormXObjectEnd) {
      ctm = stack.pop() ?? [...IDENTITY_MATRIX];
    } else if (fn === ops.transform) {
      const m = toMatrix6(args);
      if (m) ctm = mulMatrix(ctm, m);
    } else if (
      (fn === ops.paintImageXObject ||
        (typeof ops.paintJpegXObject === 'number' && fn === ops.paintJpegXObject)) &&
      typeof args[0] === 'string'
    ) {
      const wPt = Math.hypot(ctm[0], ctm[1]);
      const hPt = Math.hypot(ctm[2], ctm[3]);

      if (wPt < MIN_IMAGE_DIM_PT || hPt < MIN_IMAGE_DIM_PT) {
        continue;
      }
      names.push(args[0]);
    }
  }

  return names;
}

export async function pdfToImages(
  buffer: ArrayBuffer,
  fileName: string,
  target: ImageTargetFormat,
  options?: PdfToImageOptions & { signal?: AbortSignal; onProgress?: ProgressCallback },
): Promise<EngineResult>;
export async function pdfToImages(
  file: File,
  target: ImageTargetFormat,
  options?: PdfToImageOptions & { signal?: AbortSignal; onProgress?: ProgressCallback },
): Promise<EngineResult>;
export async function pdfToImages(
  bufferOrFile: ArrayBuffer | File,
  fileNameOrTarget: string,
  targetOrOptions?:
    | ImageTargetFormat
    | (PdfToImageOptions & { signal?: AbortSignal; onProgress?: ProgressCallback }),
  maybeOptions?: PdfToImageOptions & { signal?: AbortSignal; onProgress?: ProgressCallback },
): Promise<EngineResult> {
  let buffer: ArrayBuffer;
  let fileName: string;
  let target: ImageTargetFormat;
  let options: PdfToImageOptions & { signal?: AbortSignal; onProgress?: ProgressCallback };

  if (typeof File !== 'undefined' && bufferOrFile instanceof File) {
    fileName = bufferOrFile.name;
    target = fileNameOrTarget as ImageTargetFormat;
    options =
      (targetOrOptions as
        | (PdfToImageOptions & { signal?: AbortSignal; onProgress?: ProgressCallback })
        | undefined) ?? {};
    throwIfAborted(options.signal);
    if (bufferOrFile.size === 0) {
      throw new Error('This file is empty (0 bytes) and has no content to convert.');
    }
    buffer = await bufferOrFile.arrayBuffer();
  } else if (
    typeof bufferOrFile === 'object' &&
    bufferOrFile !== null &&
    'arrayBuffer' in bufferOrFile &&
    typeof (bufferOrFile as File).arrayBuffer === 'function'
  ) {
    const fileLike = bufferOrFile as File;
    fileName = fileLike.name;
    target = fileNameOrTarget as ImageTargetFormat;
    options =
      (targetOrOptions as
        | (PdfToImageOptions & { signal?: AbortSignal; onProgress?: ProgressCallback })
        | undefined) ?? {};
    throwIfAborted(options.signal);
    if (fileLike.size === 0) {
      throw new Error('This file is empty (0 bytes) and has no content to convert.');
    }
    buffer = await fileLike.arrayBuffer();
  } else {
    buffer = bufferOrFile as ArrayBuffer;
    fileName = fileNameOrTarget;
    target = targetOrOptions as ImageTargetFormat;
    options = maybeOptions ?? {};
  }

  const {
    mode = DEFAULT_PDF_TO_IMAGE_OPTIONS.mode,
    quality = DEFAULT_PDF_TO_IMAGE_OPTIONS.quality,
    signal,
    onProgress,
  } = options;

  throwIfAborted(signal);
  if (!buffer || buffer.byteLength === 0) {
    throw new Error('This file is empty (0 bytes) and has no content to convert.');
  }

  onProgress?.(0.05, 'process');

  const { pdfjs, doc } = await openPdfDocument(buffer);
  const totalPages = doc.numPages;

  if (totalPages === 0) {
    await doc.destroy().catch(() => undefined);
    throw new Error('This PDF has no pages to convert.');
  }

  const targetMime = MIME_MAP[target];
  const encodeQuality = quality === 'high' ? 0.95 : 0.90;
  const stem = fileStem(fileName);
  const outputBuffers: Uint8Array[] = [];

  try {
    if (mode === 'pages') {
      if (typeof document === 'undefined') {
        throw new Error('Rendering PDF pages to images requires a browser environment.');
      }

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Could not initialize 2D canvas context.');
      }

      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        throwIfAborted(signal);
        const page = await doc.getPage(pageNum);
        try {
          const origViewport = page.getViewport({ scale: 1 });
          const maxPageDim = Math.max(1, origViewport.width, origViewport.height);
          const scale =
            quality === 'high'
              ? Math.min(3.5, MAX_CANVAS_DIM / maxPageDim)
              : Math.min(2.0, MAX_CANVAS_DIM / maxPageDim);
          const viewport = page.getViewport({ scale });

          canvas.width = Math.max(1, Math.min(MAX_CANVAS_DIM, Math.floor(viewport.width)));
          canvas.height = Math.max(1, Math.min(MAX_CANVAS_DIM, Math.floor(viewport.height)));
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);

          await page.render({ canvas, canvasContext: ctx, viewport }).promise;
          throwIfAborted(signal);

          const encoded = await canvasToBytes(canvas, targetMime, encodeQuality);
          outputBuffers.push(encoded);
        } finally {
          page.cleanup();
        }
        onProgress?.(0.05 + (pageNum / totalPages) * 0.85, 'process');
      }
    } else {
      const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
      const ctx = canvas ? canvas.getContext('2d') : null;

      for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
        throwIfAborted(signal);
        const page = await doc.getPage(pageNum);
        try {
          const objNames = await collectPageEmbeddedImageNames(page, pdfjs.OPS);
          for (const objName of objNames) {
            throwIfAborted(signal);
            const imgObj = await resolvePageImageObj(
              page as unknown as { objs: ObjStore; commonObjs?: ObjStore },
              objName,
            );
            if (!imgObj) continue;
            const encoded = await encodePdfImageObj(
              imgObj,
              target,
              encodeQuality,
              canvas,
              ctx,
            );
            if (encoded && encoded.byteLength > 0) {
              outputBuffers.push(encoded);
            }
          }
        } finally {
          page.cleanup();
        }
        onProgress?.(0.05 + (pageNum / totalPages) * 0.85, 'process');
      }

      if (outputBuffers.length === 0) {
        throw new Error(
          "No embedded raster images were found in this PDF. Try 'Pages to Images' mode instead.",
        );
      }
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }

  throwIfAborted(signal);

  if (outputBuffers.length === 1) {
    const single = outputBuffers[0];
    const copy = new Uint8Array(single.byteLength);
    copy.set(single);
    const blob = new Blob([copy.buffer], { type: targetMime });
    const singleName =
      mode === 'extract-images'
        ? `${stem}-image-1.${target}`
        : `${stem}-page-1.${target}`;
    onProgress?.(1, 'process');
    return {
      blob,
      filename: singleName,
      originalBytes: buffer.byteLength,
      outputBytes: blob.size,
      engineLabel: `PDF → ${target.toUpperCase()}`,
    };
  }

  const usedNames = new Set<string>();
  const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
  const itemPrefix = mode === 'extract-images' ? 'image' : 'page';

  for (let i = 0; i < outputBuffers.length; i++) {
    throwIfAborted(signal);
    const entryName = dedupeName(`${itemPrefix}-${i + 1}.${target}`, usedNames);
    entries[entryName] = [outputBuffers[i], { level: 0 }];
  }

  const zipped = await new Promise<Uint8Array>((resolve, reject) => {
    zip(entries, (err, data) => {
      if (err) reject(err);
      else resolve(data);
    });
  });

  throwIfAborted(signal);
  onProgress?.(1, 'process');

  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  const zipBlob = new Blob([copy.buffer], { type: 'application/zip' });

  return {
    blob: zipBlob,
    filename: `${stem}-images.zip`,
    originalBytes: buffer.byteLength,
    outputBytes: zipBlob.size,
    engineLabel: `PDF → ZIP (${outputBuffers.length} ${mode === 'extract-images' ? 'images' : 'pages'})`,
  };
}
