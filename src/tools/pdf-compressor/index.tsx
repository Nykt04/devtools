'use client';

import { useEffect, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { FileDrop } from '@/components/tool-ui/FileDrop';
import { ProgressBar } from '@/components/tool-ui/ProgressBar';
import { ResultCard } from '@/components/tool-ui/ResultCard';
import { ErrorBox } from '@/components/tool-ui/ErrorBox';
import { formatToolError } from '@/components/tool-ui/error-message';
import { formatBytes } from '@/lib/file-utils';
import { clearHandoff, peekHandoff } from '@/lib/handoff-store';
import type { PdfCompressPreset } from '@/lib/engines/pdf';
import type { EngineResult, ProcessPhase } from '@/lib/engines/types';
import { getTool } from '@/tools/registry';

const SLUG = 'pdf-compressor';

export default function PdfCompressorTool() {
  const tool = getTool(SLUG)!;
  const [file, setFile] = useState<File | null>(() => peekHandoff(SLUG)[0] ?? null);
  const [preset, setPreset] = useState<PdfCompressPreset>('balanced');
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
      const { compressPdf } = await import('@/lib/engines/pdf');
      const out = await compressPdf(file, {
        preset,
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

          <div className="space-y-2.5">
            <label className="block space-y-1.5 text-sm">
              <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                Compression preset
              </span>
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value as PdfCompressPreset)}
                disabled={running}
                className="nb-input w-full max-w-sm"
              >
                <option value="lossless">Fast Lossless (instant, keeps selectable text)</option>
                <option value="balanced">Balanced (1.5× render, 70% JPEG)</option>
                <option value="strong">Strong (1.0× render, 50% JPEG)</option>
              </select>
            </label>
            <div className="nb-alert-warn flex items-center gap-2 px-3.5 py-2.5 text-xs font-bold">
              <Info className="h-4 w-4 shrink-0 text-nb-ink" />
              <span>
                Fast Lossless preserves selectable text; Balanced and Strong convert pages to images for higher size savings.
              </span>
            </div>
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
              Compress PDF
            </button>
          )}
        </div>
      )}

      {error && <ErrorBox message={error} onReset={reset} />}
    </div>
  );
}
