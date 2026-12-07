export type ProcessPhase = 'download' | 'process';

export type ProgressCallback = (progress: number, phase?: ProcessPhase) => void;

export interface EngineResult {
  blob: Blob;
  filename: string;
  originalBytes: number;
  outputBytes: number;
  fellBack?: boolean;
  engineLabel?: string;
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Operation cancelled.', 'AbortError');
  }
}
