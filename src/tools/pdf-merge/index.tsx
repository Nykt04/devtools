'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { FileDrop } from '@/components/tool-ui/FileDrop';
import { ProgressBar } from '@/components/tool-ui/ProgressBar';
import { ResultCard } from '@/components/tool-ui/ResultCard';
import { ErrorBox } from '@/components/tool-ui/ErrorBox';
import { formatToolError } from '@/components/tool-ui/error-message';
import { formatBytes } from '@/lib/file-utils';
import { clearHandoff, peekHandoff } from '@/lib/handoff-store';
import type { EngineResult, ProcessPhase } from '@/lib/engines/types';
import { getTool } from '@/tools/registry';

const SLUG = 'pdf-merge';

export default function PdfMergeTool() {
  const tool = getTool(SLUG)!;
  const addInputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>(() => peekHandoff(SLUG));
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
    setFiles([]);
    setResult(null);
    setError(null);
    setRunning(false);
    setProgress(0);
  };

  const moveFile = (idx: number, delta: -1 | 1) => {
    setFiles((prev) => {
      const next = [...prev];
      const target = idx + delta;
      if (target < 0 || target >= next.length) return prev;
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  };

  const removeFile = (idx: number) => {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleRun = async () => {
    if (files.length < 2) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError(null);
    setResult(null);
    setProgress(0);
    setPhase('process');

    try {
      const { mergePdfs } = await import('@/lib/engines/pdf');
      const out = await mergePdfs(files, {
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
        showSizeWarning={false}
        onReset={reset}
      />
    );
  }

  return (
    <div className="space-y-5">
      {files.length === 0 ? (
        <FileDrop
          tool={tool}
          onFiles={(incoming) => {
            setFiles(incoming);
            setError(null);
          }}
        />
      ) : (
        <div className="space-y-4">
          <ul className="space-y-2.5">
            {files.map((file, idx) => (
              <li
                key={`${file.name}-${idx}`}
                className="flex items-center justify-between gap-3 border-[3px] border-nb-ink bg-nb-surface px-4 py-2.5 text-sm shadow-[3px_3px_0_0_var(--nb-shadow)]"
              >
                <div className="min-w-0 flex-1">
                  <span
                    className="block truncate font-extrabold text-nb-ink"
                    title={file.name}
                  >
                    <span className="mr-2 font-mono text-xs font-bold text-nb-muted">
                      {idx + 1}.
                    </span>
                    {file.name}
                  </span>
                  <span className="text-xs font-semibold text-nb-muted">
                    ({formatBytes(file.size)})
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => moveFile(idx, -1)}
                    disabled={running || idx === 0}
                    aria-label={`Move ${file.name} up`}
                    className="border-2 border-nb-ink bg-nb-surface p-1.5 text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink disabled:opacity-30"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveFile(idx, 1)}
                    disabled={running || idx === files.length - 1}
                    aria-label={`Move ${file.name} down`}
                    className="border-2 border-nb-ink bg-nb-surface p-1.5 text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink disabled:opacity-30"
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeFile(idx)}
                    disabled={running}
                    aria-label={`Remove ${file.name}`}
                    className="border-2 border-nb-ink bg-nb-surface p-1.5 text-nb-ink hover:bg-nb-invert-bg hover:text-nb-invert-ink disabled:opacity-30"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>

          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={addInputRef}
              type="file"
              accept=".pdf,application/pdf"
              multiple
              className="sr-only"
              onChange={(e) => {
                if (e.target.files) {
                  const more = Array.from(e.target.files);
                  setFiles((prev) => [...prev, ...more]);
                }
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => addInputRef.current?.click()}
              disabled={running}
              className="nb-btn nb-btn-secondary text-sm"
            >
              <Plus className="h-4 w-4" />
              Add more PDFs
            </button>

            {!running && (
              <button
                type="button"
                onClick={handleRun}
                disabled={files.length < 2}
                className="nb-btn nb-btn-primary text-sm"
              >
                Merge {files.length} PDFs
              </button>
            )}
          </div>

          {files.length === 1 && (
            <p className="text-xs font-bold text-nb-muted">Add at least one more PDF file to merge.</p>
          )}

          {running && (
            <ProgressBar
              progress={progress}
              phase={phase}
              onCancel={() => abortRef.current?.abort()}
            />
          )}
        </div>
      )}

      {error && <ErrorBox message={error} onReset={reset} />}
    </div>
  );
}
