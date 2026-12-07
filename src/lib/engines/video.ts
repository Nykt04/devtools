import type { FFmpeg } from '@ffmpeg/ffmpeg';
import { replaceExt } from '@/lib/file-utils';
import { throwIfAborted, type EngineResult, type ProgressCallback } from './types';

export type VideoPreset = 'high' | 'medium' | 'small';

export interface VideoCompressOptions {
  preset: VideoPreset;
  maxHeight?: 1080 | 720 | 480;
  signal?: AbortSignal;
  onProgress?: ProgressCallback;
}

const FFMPEG_CORE_VERSION = '0.12.10';
const CORE_BASE_URL = `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${FFMPEG_CORE_VERSION}/dist/umd`;

const PRESET_CRF: Record<VideoPreset, string> = {
  high: '23',
  medium: '28',
  small: '32',
};

const AUDIO_COPY_EXTS = new Set(['.mp4', '.m4v', '.mov']);

let ffmpegSingleton: FFmpeg | null = null;
let loadPromise: Promise<FFmpeg> | null = null;

export function supportsWebCodecs(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoDecoder !== 'undefined'
  );
}

export function resetFfmpeg(): void {
  if (ffmpegSingleton) {
    try {
      ffmpegSingleton.terminate();
    } catch {
      // Ignore termination errors
    }
  }
  ffmpegSingleton = null;
  loadPromise = null;
}

export async function getFfmpeg(
  onProgress?: ProgressCallback,
  signal?: AbortSignal,
): Promise<FFmpeg> {
  throwIfAborted(signal);

  if (ffmpegSingleton?.loaded) {
    return ffmpegSingleton;
  }

  if (!loadPromise) {
    loadPromise = (async () => {
      onProgress?.(0.05, 'download');
      const [{ FFmpeg }, { toBlobURL }] = await Promise.all([
        import('@ffmpeg/ffmpeg'),
        import('@ffmpeg/util'),
      ]);

      throwIfAborted(signal);
      onProgress?.(0.25, 'download');

      const [coreURL, wasmURL] = await Promise.all([
        toBlobURL(`${CORE_BASE_URL}/ffmpeg-core.js`, 'text/javascript'),
        toBlobURL(`${CORE_BASE_URL}/ffmpeg-core.wasm`, 'application/wasm'),
      ]);

      throwIfAborted(signal);
      onProgress?.(0.75, 'download');

      const instance = new FFmpeg();
      await instance.load({ coreURL, wasmURL });

      if (signal?.aborted) {
        instance.terminate();
        throw new DOMException('Operation cancelled.', 'AbortError');
      }

      ffmpegSingleton = instance;
      onProgress?.(1, 'download');
      return instance;
    })().catch((err) => {
      resetFfmpeg();
      throw err;
    });
  }

  return loadPromise;
}

export function warmVideoEngine(): void {
  if (!supportsWebCodecs()) {
    void getFfmpeg().catch(() => undefined);
  }
}

async function compressWithWebCodecs(
  file: File,
  options: VideoCompressOptions,
): Promise<EngineResult | null> {
  const { preset, maxHeight, signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.02, 'process');

  const {
    Input,
    Output,
    Conversion,
    ALL_FORMATS,
    BlobSource,
    Mp4OutputFormat,
    BufferTarget,
    QUALITY_HIGH,
    QUALITY_MEDIUM,
    QUALITY_LOW,
    ConversionCanceledError,
  } = await import('mediabunny');

  throwIfAborted(signal);

  const qualityMap = {
    high: QUALITY_HIGH,
    medium: QUALITY_MEDIUM,
    small: QUALITY_LOW,
  } as const;

  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(file),
  });

  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    throwIfAborted(signal);

    const targetHeight =
      maxHeight && videoTrack && videoTrack.displayHeight > maxHeight
        ? maxHeight
        : undefined;

    const target = new BufferTarget();
    const output = new Output({
      format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
      target,
    });

    const conversion = await Conversion.init({
      input,
      output,
      showWarnings: false,
      video: {
        codec: 'avc',
        quality: qualityMap[preset],
        forceTranscode: true,
        ...(targetHeight ? { height: targetHeight } : {}),
      },
      audio: {
        codec: 'aac',
        quality: QUALITY_MEDIUM,
      },
    });

    throwIfAborted(signal);

    if (!conversion.isValid) {
      return null;
    }

    conversion.onProgress = (progress: number) => {
      onProgress?.(Math.min(0.99, Math.max(0.02, progress)), 'process');
    };

    const handleAbort = () => {
      void conversion.cancel();
    };
    signal?.addEventListener('abort', handleAbort, { once: true });

    try {
      await conversion.execute();
    } catch (err) {
      if (signal?.aborted || err instanceof ConversionCanceledError) {
        throw new DOMException('Operation cancelled.', 'AbortError');
      }
      throw err;
    } finally {
      signal?.removeEventListener('abort', handleAbort);
    }

    throwIfAborted(signal);

    if (!target.buffer) {
      return null;
    }

    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    onProgress?.(1, 'process');

    return {
      blob,
      filename: replaceExt(file.name, '.mp4').replace(/\.mp4$/i, '-compressed.mp4'),
      originalBytes: file.size,
      outputBytes: blob.size,
      engineLabel: 'Hardware GPU',
    };
  } finally {
    input.dispose();
  }
}

async function compressWithFfmpeg(
  file: File,
  options: VideoCompressOptions,
): Promise<EngineResult> {
  const { preset, maxHeight, signal, onProgress } = options;
  throwIfAborted(signal);

  const ffmpeg = await getFfmpeg(onProgress, signal);
  throwIfAborted(signal);

  const extMatch = file.name.match(/\.[a-zA-Z0-9]+$/);
  const ext = extMatch ? extMatch[0].toLowerCase() : '.mp4';
  const inputName = `input${ext}`;
  const outputName = 'out.mp4';

  const handleProgress = ({ progress }: { progress: number }) => {
    const clamped = Math.max(0, Math.min(0.99, progress));
    onProgress?.(clamped, 'process');
  };

  const handleAbort = () => {
    resetFfmpeg();
  };

  signal?.addEventListener('abort', handleAbort, { once: true });
  ffmpeg.on('progress', handleProgress);

  try {
    onProgress?.(0.02, 'process');
    const { fetchFile } = await import('@ffmpeg/util');
    const data = await fetchFile(file);
    throwIfAborted(signal);

    await ffmpeg.writeFile(inputName, data);
    throwIfAborted(signal);

    const buildArgs = (copyAudio: boolean): string[] => {
      const args = [
        '-i',
        inputName,
        '-c:v',
        'libx264',
        '-crf',
        PRESET_CRF[preset],
        '-preset',
        'ultrafast',
      ];
      if (maxHeight) {
        args.push('-vf', `scale=-2:'min(${maxHeight},ih)'`);
      }
      if (copyAudio) {
        args.push('-c:a', 'copy');
      } else {
        args.push('-c:a', 'aac', '-b:a', '128k');
      }
      args.push('-movflags', '+faststart', outputName);
      return args;
    };

    const tryCopyAudio = AUDIO_COPY_EXTS.has(ext);
    let exitCode = await ffmpeg.exec(buildArgs(tryCopyAudio), undefined, { signal });
    throwIfAborted(signal);

    if (exitCode !== 0 && tryCopyAudio) {
      exitCode = await ffmpeg.exec(buildArgs(false), undefined, { signal });
      throwIfAborted(signal);
    }

    if (exitCode !== 0) {
      throw new Error('Video compression failed. The video codec or file may be unsupported.');
    }

    const raw = await ffmpeg.readFile(outputName);
    throwIfAborted(signal);

    const bytes = typeof raw === 'string' ? new TextEncoder().encode(raw) : raw;
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: 'video/mp4' });

    onProgress?.(1, 'process');
    return {
      blob,
      filename: replaceExt(file.name, '.mp4').replace(/\.mp4$/i, '-compressed.mp4'),
      originalBytes: file.size,
      outputBytes: blob.size,
      engineLabel: 'FFmpeg WASM',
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
    if (ffmpegSingleton?.loaded) {
      await ffmpegSingleton.deleteFile(inputName).catch(() => undefined);
      await ffmpegSingleton.deleteFile(outputName).catch(() => undefined);
    }
  }
}

export async function compressVideo(
  file: File,
  options: VideoCompressOptions,
): Promise<EngineResult> {
  throwIfAborted(options.signal);

  if (supportsWebCodecs()) {
    try {
      const gpuResult = await compressWithWebCodecs(file, options);
      if (gpuResult) {
        return gpuResult;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      // Fall back seamlessly to FFmpeg WASM if WebCodecs cannot decode/encode this container/codec
    }
  }

  return compressWithFfmpeg(file, options);
}
