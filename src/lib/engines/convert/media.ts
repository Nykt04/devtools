import { Document, ImageRun, Packer, PageOrientation, Paragraph } from 'docx';
import { PDFDocument } from 'pdf-lib';
import { replaceExt } from '@/lib/file-utils';
import { compressImage, type ImageOutputFormat } from '../image';
import { throwIfAborted, type EngineResult, type ProgressCallback } from '../types';
import { getFfmpeg, resetFfmpeg } from '../video';
import { getFormatInfo, type FileFormat } from './formats';

const IMAGE_FORMAT_TO_MIME: Partial<Record<FileFormat, ImageOutputFormat>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
};

async function rasterizeToPng(
  file: File,
  signal?: AbortSignal,
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  throwIfAborted(signal);
  const bitmap = await createImageBitmap(file);
  try {
    const width = bitmap.width;
    const height = bitmap.height;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context.');
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    const pngBlob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Failed to encode image as PNG.'))),
        'image/png',
      );
    });
    return {
      bytes: new Uint8Array(await pngBlob.arrayBuffer()),
      width,
      height,
    };
  } finally {
    bitmap.close();
  }
}

export async function convertImageTarget(
  file: File,
  source: FileFormat,
  target: FileFormat,
  options: { signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<EngineResult> {
  const { signal, onProgress } = options;
  throwIfAborted(signal);

  const targetMime = IMAGE_FORMAT_TO_MIME[target];
  if (targetMime) {
    const res = await compressImage(file, {
      format: targetMime,
      quality: target === 'png' ? 1 : 0.9,
      signal,
      onProgress,
    });
    return {
      ...res,
      engineLabel: `${source.toUpperCase()} → ${target.toUpperCase()}`,
    };
  }

  if (target === 'pdf') {
    onProgress?.(0.15, 'process');
    const pdfDoc = await PDFDocument.create();
    let embedded;

    if (source === 'png') {
      const bytes = new Uint8Array(await file.arrayBuffer());
      embedded = await pdfDoc.embedPng(bytes);
    } else if (source === 'jpg') {
      const bytes = new Uint8Array(await file.arrayBuffer());
      embedded = await pdfDoc.embedJpg(bytes);
    } else {
      const { bytes } = await rasterizeToPng(file, signal);
      embedded = await pdfDoc.embedPng(bytes);
    }

    throwIfAborted(signal);
    onProgress?.(0.7, 'process');

    // Fit within an A4-bounded page while preserving image aspect ratio
    const maxDim = 841.89;
    const scale = Math.min(1, maxDim / Math.max(embedded.width, embedded.height));
    const pageW = Math.max(72, embedded.width * scale);
    const pageH = Math.max(72, embedded.height * scale);
    const page = pdfDoc.addPage([pageW, pageH]);
    page.drawImage(embedded, { x: 0, y: 0, width: pageW, height: pageH });

    const outBytes = await pdfDoc.save();
    onProgress?.(1, 'process');

    const copy = new Uint8Array(outBytes.byteLength);
    copy.set(outBytes);
    const blob = new Blob([copy.buffer], { type: 'application/pdf' });

    return {
      blob,
      filename: replaceExt(file.name, '.pdf'),
      originalBytes: file.size,
      outputBytes: blob.size,
      engineLabel: `${source.toUpperCase()} → PDF`,
    };
  }

  if (target === 'docx') {
    onProgress?.(0.15, 'process');
    let mime: 'png' | 'jpg';
    let bytes: Uint8Array;
    let width: number;
    let height: number;

    if (source === 'png' || source === 'jpg') {
      mime = source === 'png' ? 'png' : 'jpg';
      const bitmap = await createImageBitmap(file);
      width = bitmap.width;
      height = bitmap.height;
      bitmap.close();
      bytes = new Uint8Array(await file.arrayBuffer());
    } else {
      mime = 'png';
      const rasterized = await rasterizeToPng(file, signal);
      bytes = rasterized.bytes;
      width = rasterized.width;
      height = rasterized.height;
    }

    throwIfAborted(signal);
    onProgress?.(0.6, 'process');

    // Match 1:1 image page aspect ratio bounded to A4 max dimension (841.89pt)
    const maxDimPt = 841.89;
    const widthPt = (width * 72) / 96;
    const heightPt = (height * 72) / 96;
    const scale = Math.min(1, maxDimPt / Math.max(widthPt, heightPt));
    const pageWpt = Math.max(72, widthPt * scale);
    const pageHpt = Math.max(72, heightPt * scale);
    const wTw = Math.round(pageWpt * 20);
    const hTw = Math.round(pageHpt * 20);
    const isLandscape = wTw > hTw;

    const imgWpx = Math.max(1, Math.floor(pageWpt * (96 / 72)) - 1);
    const imgHpx = Math.max(1, Math.floor(pageHpt * (96 / 72)) - 2);

    const outDoc = new Document({
      sections: [
        {
          properties: {
            page: {
              size: isLandscape
                ? { width: hTw, height: wTw, orientation: PageOrientation.LANDSCAPE }
                : { width: wTw, height: hTw, orientation: PageOrientation.PORTRAIT },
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
                  type: mime,
                  data: bytes,
                  transformation: { width: imgWpx, height: imgHpx },
                }),
              ],
            }),
          ],
        },
      ],
    });

    const docxBytes = new Uint8Array(await Packer.toArrayBuffer(outDoc));
    onProgress?.(1, 'process');

    const copy = new Uint8Array(docxBytes.byteLength);
    copy.set(docxBytes);
    const blob = new Blob([copy.buffer], { type: getFormatInfo('docx').mime });

    return {
      blob,
      filename: replaceExt(file.name, '.docx'),
      originalBytes: file.size,
      outputBytes: blob.size,
      engineLabel: `${source.toUpperCase()} → DOCX`,
    };
  }

  throw new Error(`Unsupported image conversion target: ${target}`);
}

function buildFfmpegArgs(inputName: string, outputName: string, target: FileFormat): string[] {
  switch (target) {
    case 'mp4':
      return [
        '-i',
        inputName,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        '23',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        outputName,
      ];
    case 'webm':
      return [
        '-i',
        inputName,
        '-c:v',
        'libvpx',
        '-b:v',
        '1M',
        '-c:a',
        'libvorbis',
        outputName,
      ];
    case 'gif':
      return [
        '-i',
        inputName,
        '-vf',
        'fps=10,scale=480:-1:flags=lanczos',
        outputName,
      ];
    case 'mp3':
      return ['-i', inputName, '-vn', '-c:a', 'libmp3lame', '-q:a', '2', outputName];
    case 'wav':
      return ['-i', inputName, '-vn', '-c:a', 'pcm_s16le', outputName];
    case 'ogg':
      return ['-i', inputName, '-vn', '-c:a', 'libvorbis', '-q:a', '4', outputName];
    case 'm4a':
      return ['-i', inputName, '-vn', '-c:a', 'aac', '-b:a', '192k', outputName];
    default:
      throw new Error(`Unsupported media target format: ${target}`);
  }
}

export async function convertMediaWithFfmpeg(
  file: File,
  source: FileFormat,
  target: FileFormat,
  options: { signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<EngineResult> {
  const { signal, onProgress } = options;
  throwIfAborted(signal);

  const ffmpeg = await getFfmpeg(onProgress, signal);
  throwIfAborted(signal);

  const sourceExt = getFormatInfo(source).ext;
  const targetInfo = getFormatInfo(target);
  const inputName = `convert_in${sourceExt}`;
  const outputName = `convert_out${targetInfo.ext}`;

  const handleProgress = ({ progress }: { progress: number }) => {
    onProgress?.(Math.max(0, Math.min(0.99, progress)), 'process');
  };

  const handleAbort = () => {
    resetFfmpeg();
  };

  signal?.addEventListener('abort', handleAbort, { once: true });
  ffmpeg.on('progress', handleProgress);

  try {
    onProgress?.(0.05, 'process');
    const { fetchFile } = await import('@ffmpeg/util');
    const data = await fetchFile(file);
    throwIfAborted(signal);

    await ffmpeg.writeFile(inputName, data);
    throwIfAborted(signal);

    const args = buildFfmpegArgs(inputName, outputName, target);
    const exitCode = await ffmpeg.exec(args, undefined, { signal });
    throwIfAborted(signal);

    if (exitCode !== 0) {
      throw new Error(
        `Conversion from ${source.toUpperCase()} to ${target.toUpperCase()} failed. The media stream may use an unsupported codec.`,
      );
    }

    const raw = await ffmpeg.readFile(outputName);
    throwIfAborted(signal);

    const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: targetInfo.mime });

    onProgress?.(1, 'process');
    return {
      blob,
      filename: replaceExt(file.name, targetInfo.ext),
      originalBytes: file.size,
      outputBytes: blob.size,
      engineLabel: `${source.toUpperCase()} → ${target.toUpperCase()}`,
    };
  } catch (err) {
    if (signal?.aborted) {
      resetFfmpeg();
      throw new DOMException('Operation cancelled.', 'AbortError');
    }
    throw err;
  } finally {
    signal?.removeEventListener('abort', handleAbort);
    ffmpeg.off('progress', handleProgress);
    if (ffmpeg.loaded) {
      await ffmpeg.deleteFile(inputName).catch(() => undefined);
      await ffmpeg.deleteFile(outputName).catch(() => undefined);
    }
  }
}
