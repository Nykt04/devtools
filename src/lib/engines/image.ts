import { replaceExt } from '@/lib/file-utils';
import { throwIfAborted, type EngineResult, type ProgressCallback } from './types';

export type ImageOutputFormat = 'image/jpeg' | 'image/webp' | 'image/avif' | 'image/png';

export interface ImageCompressOptions {
  format: ImageOutputFormat;
  quality: number; // 0..1
  maxWidth?: number;
  maxHeight?: number;
  signal?: AbortSignal;
  onProgress?: ProgressCallback;
}

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/png': '.png',
};

function computeTargetDimensions(
  srcWidth: number,
  srcHeight: number,
  maxWidth?: number,
  maxHeight?: number,
): { width: number; height: number } {
  let scale = 1;
  if (maxWidth && maxWidth > 0 && srcWidth > maxWidth) {
    scale = Math.min(scale, maxWidth / srcWidth);
  }
  if (maxHeight && maxHeight > 0 && srcHeight > maxHeight) {
    scale = Math.min(scale, maxHeight / srcHeight);
  }
  return {
    width: Math.max(1, Math.round(srcWidth * scale)),
    height: Math.max(1, Math.round(srcHeight * scale)),
  };
}

export async function compressImage(
  file: File,
  options: ImageCompressOptions,
): Promise<EngineResult> {
  const { format, quality, maxWidth, maxHeight, signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.1, 'process');

  const bitmap = await createImageBitmap(file);
  try {
    throwIfAborted(signal);
    const { width, height } = computeTargetDimensions(
      bitmap.width,
      bitmap.height,
      maxWidth,
      maxHeight,
    );

    const useOffscreen = typeof OffscreenCanvas !== 'undefined';
    const canvas = useOffscreen
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement('canvas'), { width, height });

    const ctx = canvas.getContext('2d') as
      | CanvasRenderingContext2D
      | OffscreenCanvasRenderingContext2D
      | null;
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context.');
    }

    ctx.drawImage(bitmap, 0, 0, width, height);
    onProgress?.(0.45, 'process');
    throwIfAborted(signal);

    let blob: Blob;
    let fellBack = false;

    if (format === 'image/png') {
      const imageData = ctx.getImageData(0, 0, width, height);
      const upngMod = await import('upng-js');
      const UPNG = upngMod.default ?? upngMod;
      throwIfAborted(signal);

      const colors = quality < 1 ? 256 : 0;
      const rgbaBuffer = imageData.data.buffer.slice(
        imageData.data.byteOffset,
        imageData.data.byteOffset + imageData.data.byteLength,
      );
      const encoded: ArrayBuffer = UPNG.encode([rgbaBuffer], width, height, colors);
      blob = new Blob([encoded], { type: 'image/png' });
    } else if (useOffscreen && canvas instanceof OffscreenCanvas) {
      blob = await canvas.convertToBlob({ type: format, quality });
    } else {
      const htmlCanvas = canvas as HTMLCanvasElement;
      blob = await new Promise<Blob>((resolve, reject) => {
        htmlCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode image.'))),
          format,
          quality,
        );
      });
    }

    throwIfAborted(signal);
    onProgress?.(0.95, 'process');

    const actualType = blob.type || format;
    if (actualType !== format) {
      fellBack = true;
    }

    const outExt = MIME_TO_EXT[actualType] ?? MIME_TO_EXT[format] ?? '.jpg';
    const filename = replaceExt(file.name, outExt);

    onProgress?.(1, 'process');
    return {
      blob,
      filename,
      originalBytes: file.size,
      outputBytes: blob.size,
      fellBack,
    };
  } finally {
    bitmap.close();
  }
}
