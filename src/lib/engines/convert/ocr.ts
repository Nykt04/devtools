import type Tesseract from 'tesseract.js';
import { throwIfAborted, type ProgressCallback } from '../types';
import type { PositionedSpan } from './pdf-reader';

let workerSingleton: Tesseract.Worker | null = null;
let workerPromise: Promise<Tesseract.Worker> | null = null;
let activeProgressCb: ProgressCallback | undefined;

export function resetOcrWorker(): void {
  if (workerSingleton) {
    try {
      void workerSingleton.terminate();
    } catch {
      // Ignore worker termination errors
    }
  }
  workerSingleton = null;
  workerPromise = null;
}

async function getOcrWorker(
  onProgress?: ProgressCallback,
  signal?: AbortSignal,
): Promise<Tesseract.Worker> {
  throwIfAborted(signal);
  activeProgressCb = onProgress;

  if (workerSingleton) {
    return workerSingleton;
  }

  if (!workerPromise) {
    workerPromise = (async () => {
      activeProgressCb?.(0.05, 'download');
      const { createWorker } = await import('tesseract.js');
      throwIfAborted(signal);

      const worker = await createWorker('eng', undefined, {
        logger: (msg) => {
          if (!activeProgressCb) return;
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

      workerSingleton = worker;
      activeProgressCb?.(1, 'download');
      return worker;
    })().catch((err) => {
      resetOcrWorker();
      throw err;
    });
  }

  return workerPromise;
}

export async function ocrCanvasToSpans(
  canvas: HTMLCanvasElement,
  pageHeightPt: number,
  renderScale: number,
  options: { signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<PositionedSpan[]> {
  const { signal, onProgress } = options;
  throwIfAborted(signal);

  const handleAbort = () => {
    resetOcrWorker();
  };
  signal?.addEventListener('abort', handleAbort, { once: true });

  try {
    const worker = await getOcrWorker(onProgress, signal);
    throwIfAborted(signal);

    activeProgressCb = onProgress;
    const { data } = await worker.recognize(canvas, {}, { blocks: true });
    throwIfAborted(signal);

    const spans: PositionedSpan[] = [];
    for (const block of data.blocks ?? []) {
      for (const para of block.paragraphs ?? []) {
        for (const line of para.lines ?? []) {
          for (const word of line.words ?? []) {
            const text = (word.text ?? '').trim();
            if (!text) continue;
            if (word.confidence < 20 && !/[a-zA-Z0-9]/.test(text)) continue;

            const { x0, y0, x1, y1 } = word.bbox;
            const fontRaw = word.font_name ?? '';
            spans.push({
              text,
              x: x0 / renderScale,
              y: pageHeightPt - y1 / renderScale,
              width: Math.max(1, (x1 - x0) / renderScale),
              height: Math.max(8, (y1 - y0) / renderScale),
              bold: /bold|black|heavy|demi|semibold/i.test(fontRaw),
              italic: /italic|oblique/i.test(fontRaw),
              fontFamily: 'Calibri',
            });
          }
        }
      }
    }

    return spans;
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
