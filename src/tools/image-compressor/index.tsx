'use client';

import { useEffect, useRef, useState } from 'react';
import { FileDrop } from '@/components/tool-ui/FileDrop';
import { ProgressBar } from '@/components/tool-ui/ProgressBar';
import { ResultCard } from '@/components/tool-ui/ResultCard';
import { ErrorBox } from '@/components/tool-ui/ErrorBox';
import { formatToolError } from '@/components/tool-ui/error-message';
import { formatBytes } from '@/lib/file-utils';
import { clearHandoff, peekHandoff } from '@/lib/handoff-store';
import type { ImageOutputFormat } from '@/lib/engines/image';
import type { EngineResult, ProcessPhase } from '@/lib/engines/types';
import { getTool } from '@/tools/registry';

const SLUG = 'image-compressor';

export default function ImageCompressorTool() {
  const tool = getTool(SLUG)!;
  const [file, setFile] = useState<File | null>(() => peekHandoff(SLUG)[0] ?? null);
  const [format, setFormat] = useState<ImageOutputFormat>('image/webp');
  const [quality, setQuality] = useState<number>(80);
  const [maxWidth, setMaxWidth] = useState<string>('');
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<ProcessPhase>('process');
  const [result, setResult] = useState<EngineResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    clearHandoff(SLUG);
    return () => abortRef.current?.abort();
  }, []);

  const reset = () => {
    abortRef.current?.abort();
    setFile(null);
    setResult(null);
    setError(null);
    setRunning(false);
    setProgress(0);
  };

  const handleRun = async () => {
    if (!file) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError(null);
    setResult(null);
    setProgress(0);
    setPhase('process');

    try {
      const { compressImage } = await import('@/lib/engines/image');
      const parsedWidth = maxWidth.trim() ? Number(maxWidth) : undefined;
      const out = await compressImage(file, {
        format,
        quality: quality / 100,
        maxWidth: parsedWidth && parsedWidth > 0 ? parsedWidth : undefined,
        signal: controller.signal,
        onProgress: (p, ph) => {
          setProgress(p);
          if (ph) setPhase(ph);
        },
      });
      setResult(out);
    } catch (err) {
      const msg = formatToolError(err, false);
      if (msg) setError(msg);
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  if (result) {
    return (
      <ResultCard
        result={result}
        originalFile={file ?? undefined}
        onReset={reset}
        preview={(url) => (
          <div className="overflow-hidden border-[3px] border-nb-ink bg-nb-bg p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={result.filename}
              className="mx-auto max-h-72 object-contain"
            />
          </div>
        )}
      />
    );
  }

  return (
    <div className="space-y-5">
      {!file ? (
        <FileDrop
          tool={tool}
          onFiles={(files) => {
            setFile(files[0]);
            setError(null);
          }}
        />
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-[3px] border-nb-ink bg-nb-bg px-4 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <span className="block truncate font-extrabold text-nb-ink" title={file.name}>
                {file.name}
              </span>
              <span className="text-xs font-semibold text-nb-muted">
                ({formatBytes(file.size)})
              </span>
            </div>
            <button
              type="button"
              onClick={reset}
              disabled={running}
              className="shrink-0 font-bold text-nb-ink underline decoration-2 underline-offset-2 hover:text-nb-accent disabled:opacity-50"
            >
              Change file
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <label className="min-w-0 space-y-1.5 text-sm">
              <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                Output format
              </span>
              <select
                value={format}
                onChange={(e) => setFormat(e.target.value as ImageOutputFormat)}
                disabled={running}
                className="nb-input w-full"
              >
                <option value="image/webp">WebP (best web compression)</option>
                <option value="image/jpeg">JPEG (universal)</option>
                <option value="image/avif">AVIF (smallest size)</option>
                <option value="image/png">PNG (lossless / quantized)</option>
              </select>
            </label>

            <label className="min-w-0 space-y-1.5 text-sm">
              <span className="flex items-center justify-between text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                <span>Quality</span>
                <span className="font-mono text-nb-ink">{quality}%</span>
              </span>
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={quality}
                onChange={(e) => setQuality(Number(e.target.value))}
                disabled={running}
                className="mt-2.5 w-full accent-nb-accent"
              />
            </label>

            <label className="min-w-0 space-y-1.5 text-sm">
              <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                Max width (px, optional)
              </span>
              <input
                type="number"
                min={1}
                placeholder="Keep original"
                value={maxWidth}
                onChange={(e) => setMaxWidth(e.target.value)}
                disabled={running}
                className="nb-input w-full placeholder-nb-muted"
              />
            </label>
          </div>

          {running ? (
            <ProgressBar
              progress={progress}
              phase={phase}
              onCancel={() => abortRef.current?.abort()}
            />
          ) : (
            <button
              type="button"
              onClick={handleRun}
              className="nb-btn nb-btn-primary text-sm"
            >
              Compress Image
            </button>
          )}
        </div>
      )}

      {error && <ErrorBox message={error} onReset={reset} />}
    </div>
  );
}
