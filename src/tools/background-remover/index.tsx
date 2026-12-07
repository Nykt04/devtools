'use client';

import { useEffect, useRef, useState } from 'react';
import { FileDrop } from '@/components/tool-ui/FileDrop';
import { ProgressBar } from '@/components/tool-ui/ProgressBar';
import { ResultCard } from '@/components/tool-ui/ResultCard';
import { ErrorBox } from '@/components/tool-ui/ErrorBox';
import { formatToolError } from '@/components/tool-ui/error-message';
import { formatBytes } from '@/lib/file-utils';
import { clearHandoff, peekHandoff } from '@/lib/handoff-store';
import type { BackgroundModel } from '@/lib/engines/background';
import type { EngineResult, ProcessPhase } from '@/lib/engines/types';
import { getTool } from '@/tools/registry';

const SLUG = 'background-remover';

export default function BackgroundRemoverTool() {
  const tool = getTool(SLUG)!;
  const [file, setFile] = useState<File | null>(() => peekHandoff(SLUG)[0] ?? null);
  const [model, setModel] = useState<BackgroundModel>('isnet_quint8');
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
    void import('@/lib/engines/background').then((m) =>
      m.preloadBackgroundModel(model),
    );
  }, [file, model]);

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
      const { removeImageBackground } = await import('@/lib/engines/background');
      const out = await removeImageBackground(file, {
        model,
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
        showSizeWarning={false}
        onReset={reset}
        preview={(url) => (
          <div className="checkerboard-bg overflow-hidden border-[3px] border-nb-ink p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={result.filename}
              className="mx-auto max-h-80 object-contain"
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

          <label className="block max-w-sm space-y-1.5 text-sm">
            <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
              Model speed / quality
            </span>
            <select
              value={model}
              onChange={(e) => setModel(e.target.value as BackgroundModel)}
              disabled={running}
              className="nb-input w-full"
            >
              <option value="isnet_quint8">Fast — Quantized (~4× faster)</option>
              <option value="isnet_fp16">High quality — FP16</option>
            </select>
          </label>

          <p className="text-xs font-semibold text-nb-muted">
            First run downloads the selected local AI model and caches it in your browser for future and offline use.
          </p>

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
              Remove Background
            </button>
          )}
        </div>
      )}

      {error && <ErrorBox message={error} onReset={reset} />}
    </div>
  );
}
