'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { FileDrop } from '@/components/tool-ui/FileDrop';
import { ProgressBar } from '@/components/tool-ui/ProgressBar';
import { ResultCard } from '@/components/tool-ui/ResultCard';
import { ErrorBox } from '@/components/tool-ui/ErrorBox';
import { formatToolError } from '@/components/tool-ui/error-message';
import { formatBytes } from '@/lib/file-utils';
import { clearHandoff, peekHandoff } from '@/lib/handoff-store';
import type { VideoPreset } from '@/lib/engines/video';
import type { EngineResult, ProcessPhase } from '@/lib/engines/types';
import { getTool } from '@/tools/registry';

const SLUG = 'video-compressor';

export default function VideoCompressorTool() {
  const tool = getTool(SLUG)!;
  const [file, setFile] = useState<File | null>(() => peekHandoff(SLUG)[0] ?? null);
  const [preset, setPreset] = useState<VideoPreset>('medium');
  const [maxHeight, setMaxHeight] = useState<string>('');
  const [lowRamNotice] = useState<boolean>(() => {
    const nav = navigator as Navigator & { deviceMemory?: number };
    return typeof nav.deviceMemory === 'number' && nav.deviceMemory < 4;
  });
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<ProcessPhase>('download');
  const [result, setResult] = useState<EngineResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    clearHandoff(SLUG);
    return () => abortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!file) return;
    void import('@/lib/engines/video').then((m) => m.warmVideoEngine());
  }, [file]);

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
    setPhase('download');

    try {
      const { compressVideo } = await import('@/lib/engines/video');
      const parsedHeight = maxHeight
        ? (Number(maxHeight) as 1080 | 720 | 480)
        : undefined;
      const out = await compressVideo(file, {
        preset,
        maxHeight: parsedHeight,
        signal: controller.signal,
        onProgress: (p, ph) => {
          setProgress(p);
          if (ph) setPhase(ph);
        },
      });
      setResult(out);
    } catch (err) {
      const msg = formatToolError(err, true);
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
          <video
            src={url}
            controls
            className="mx-auto max-h-80 w-full border-[3px] border-nb-ink bg-black"
          />
        )}
      />
    );
  }

  return (
    <div className="space-y-5">
      {lowRamNotice && (
        <div className="nb-alert-warn flex items-start gap-2.5 px-4 py-3 text-xs font-bold">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-nb-ink" />
          <span>
            Low device memory detected (&lt;4 GB RAM). Large video compressions may be slow or run out of tab memory—keep clips short or select 720p/480p.
          </span>
        </div>
      )}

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

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="min-w-0 space-y-1.5 text-sm">
              <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                Quality preset
              </span>
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value as VideoPreset)}
                disabled={running}
                className="nb-input w-full"
              >
                <option value="high">High quality (CRF 23)</option>
                <option value="medium">Balanced (CRF 28)</option>
                <option value="small">Smallest file (CRF 32)</option>
              </select>
            </label>

            <label className="min-w-0 space-y-1.5 text-sm">
              <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                Max resolution
              </span>
              <select
                value={maxHeight}
                onChange={(e) => setMaxHeight(e.target.value)}
                disabled={running}
                className="nb-input w-full"
              >
                <option value="">Keep original</option>
                <option value="1080">1080p</option>
                <option value="720">720p</option>
                <option value="480">480p</option>
              </select>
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
              Compress Video
            </button>
          )}
        </div>
      )}

      {error && <ErrorBox message={error} onReset={reset} />}
    </div>
  );
}
