import { replaceExt } from '@/lib/file-utils';
import { throwIfAborted, type EngineResult, type ProgressCallback } from './types';

export type BackgroundModel = 'isnet_quint8' | 'isnet_fp16';

export interface BackgroundRemoveOptions {
  model?: BackgroundModel;
  signal?: AbortSignal;
  onProgress?: ProgressCallback;
}

function supportsWebGpu(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}

export function preloadBackgroundModel(model: BackgroundModel = 'isnet_quint8'): void {
  const device = supportsWebGpu() ? 'gpu' : 'cpu';
  void import('@imgly/background-removal')
    .then(({ preload }) =>
      preload({
        model,
        device,
        proxyToWorker: true,
      }),
    )
    .catch(() => undefined);
}

export async function removeImageBackground(
  file: File,
  options: BackgroundRemoveOptions = {},
): Promise<EngineResult> {
  const { model = 'isnet_quint8', signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.05, 'download');

  const { removeBackground } = await import('@imgly/background-removal');
  throwIfAborted(signal);

  const runWithDevice = (device: 'gpu' | 'cpu') =>
    removeBackground(file, {
      model,
      device,
      proxyToWorker: true,
      output: { format: 'image/png' },
      progress: (key: string, current: number, total: number) => {
        if (signal?.aborted) return;
        const ratio = total > 0 ? Math.max(0, Math.min(1, current / total)) : 0;
        const phase = key.startsWith('fetch') ? 'download' : 'process';
        onProgress?.(ratio, phase);
      },
    });

  const hasWebGpu = supportsWebGpu();
  let usedGpu = hasWebGpu;
  let blob: Blob;

  if (hasWebGpu) {
    try {
      blob = await runWithDevice('gpu');
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw err;
      }
      usedGpu = false;
      blob = await runWithDevice('cpu');
    }
  } else {
    blob = await runWithDevice('cpu');
  }

  throwIfAborted(signal);
  onProgress?.(1, 'process');

  const baseName = replaceExt(file.name, '');
  const filename = `${baseName}-no-bg.png`;

  return {
    blob,
    filename,
    originalBytes: file.size,
    outputBytes: blob.size,
    engineLabel: usedGpu ? 'WebGPU AI' : 'WASM AI',
  };
}
