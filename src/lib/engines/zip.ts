import { unzip, zip, type AsyncZippable } from 'fflate';
import { dedupeName } from '@/lib/file-utils';
import { throwIfAborted, type EngineResult, type ProgressCallback } from './types';

export interface ZipOptions {
  level?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  signal?: AbortSignal;
  onProgress?: ProgressCallback;
}

const PRECOMPRESSED_EXTS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.avif',
  '.gif',
  '.mp4',
  '.mov',
  '.webm',
  '.mkv',
  '.mp3',
  '.aac',
  '.m4a',
  '.ogg',
  '.zip',
  '.gz',
  '.bz2',
  '.xz',
  '.7z',
  '.rar',
  '.pdf',
  '.docx',
  '.xlsx',
  '.pptx',
  '.woff2',
]);

function isPrecompressed(filename: string): boolean {
  const dotIdx = filename.lastIndexOf('.');
  if (dotIdx <= 0) return false;
  return PRECOMPRESSED_EXTS.has(filename.slice(dotIdx).toLowerCase());
}

export async function zipFiles(files: File[], options: ZipOptions = {}): Promise<EngineResult> {
  const { level = 6, signal, onProgress } = options;
  if (files.length === 0) {
    throw new Error('Select at least one file to compress.');
  }

  throwIfAborted(signal);
  onProgress?.(0.05, 'process');

  const usedNames = new Set<string>();
  const entries: AsyncZippable = {};
  let originalBytes = 0;

  for (let i = 0; i < files.length; i++) {
    throwIfAborted(signal);
    const file = files[i];
    originalBytes += file.size;
    const uniqueName = dedupeName(file.name, usedNames);
    const buffer = await file.arrayBuffer();
    const entryLevel = isPrecompressed(uniqueName) ? 0 : level;
    entries[uniqueName] = [new Uint8Array(buffer), { level: entryLevel }];
    onProgress?.(0.05 + ((i + 1) / files.length) * 0.55, 'process');
  }

  throwIfAborted(signal);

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
  const blob = new Blob([copy.buffer], { type: 'application/zip' });

  return {
    blob,
    filename: 'archive.zip',
    originalBytes,
    outputBytes: blob.size,
  };
}

export async function unzipFile(
  file: File,
  options: { signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<File[]> {
  const { signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.1, 'process');

  const bytes = new Uint8Array(await file.arrayBuffer());
  throwIfAborted(signal);

  const extracted = await new Promise<Record<string, Uint8Array>>((resolve, reject) => {
    unzip(bytes, (err, data) => {
      if (err) reject(new Error('Invalid or corrupted ZIP archive.'));
      else resolve(data);
    });
  });

  throwIfAborted(signal);
  onProgress?.(0.85, 'process');

  const files: File[] = [];
  for (const [entryPath, content] of Object.entries(extracted)) {
    if (entryPath.endsWith('/')) continue;
    const copy = new Uint8Array(content.byteLength);
    copy.set(content);
    files.push(new File([copy.buffer], entryPath, { type: 'application/octet-stream' }));
  }

  onProgress?.(1, 'process');
  return files;
}
