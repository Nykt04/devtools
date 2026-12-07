'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { FileDrop } from '@/components/tool-ui/FileDrop';
import { ProgressBar } from '@/components/tool-ui/ProgressBar';
import { ResultCard } from '@/components/tool-ui/ResultCard';
import { ErrorBox } from '@/components/tool-ui/ErrorBox';
import { formatToolError } from '@/components/tool-ui/error-message';
import { formatBytes } from '@/lib/file-utils';
import { clearHandoff, peekHandoff } from '@/lib/handoff-store';
import type { EngineResult, ProcessPhase } from '@/lib/engines/types';
import { getTool } from '@/tools/registry';

const SLUG = 'zip-compressor';
type ZipMode = 'create' | 'extract';

function ExtractedFilesList({
  files,
  onReset,
}: {
  files: File[];
  onReset: () => void;
}) {
  const entries = useMemo(
    () =>
      files.map((f) => ({
        file: f,
        url: URL.createObjectURL(f),
      })),
    [files],
  );

  useEffect(() => {
    return () => {
      for (const entry of entries) {
        URL.revokeObjectURL(entry.url);
      }
    };
  }, [entries]);

  return (
    <div className="nb-card space-y-4 p-5">
      <div className="flex items-center justify-between border-b-[2px] border-nb-ink pb-3">
        <span className="text-sm font-extrabold text-nb-ink">
          Extracted {entries.length} {entries.length === 1 ? 'file' : 'files'}
        </span>
        <button
          type="button"
          onClick={onReset}
          className="nb-btn nb-btn-secondary !px-3 !py-1.5 text-xs"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Extract another
        </button>
      </div>

      {entries.length === 0 ? (
        <p className="text-sm font-semibold text-nb-muted">This ZIP archive is empty.</p>
      ) : (
        <ul className="max-h-80 space-y-2.5 overflow-y-auto">
          {entries.map(({ file, url }, i) => (
            <li
              key={`${file.name}-${i}`}
              className="flex items-center justify-between gap-3 border-[3px] border-nb-ink bg-nb-bg px-3.5 py-2 text-sm"
            >
              <div className="min-w-0 flex-1">
                <span className="block truncate font-extrabold text-nb-ink" title={file.name}>
                  {file.name}
                </span>
                <span className="text-xs font-semibold text-nb-muted">
                  {formatBytes(file.size)}
                </span>
              </div>
              <a
                href={url}
                download={file.name.split('/').pop() || file.name}
                className="nb-btn nb-btn-primary shrink-0 !px-3 !py-1.5 text-xs"
              >
                <Download className="h-3.5 w-3.5" />
                Save
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ZipCompressorTool() {
  const tool = getTool(SLUG)!;
  const addInputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<ZipMode>(() => {
    const handed = peekHandoff(SLUG);
    return handed.length === 1 && handed[0].name.toLowerCase().endsWith('.zip')
      ? 'extract'
      : 'create';
  });
  const [files, setFiles] = useState<File[]>(() => peekHandoff(SLUG));
  const [level, setLevel] = useState<1 | 6 | 9>(6);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<ProcessPhase>('process');
  const [zipResult, setZipResult] = useState<EngineResult | null>(null);
  const [extractedFiles, setExtractedFiles] = useState<File[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    clearHandoff(SLUG);
    return () => abortRef.current?.abort();
  }, []);

  const reset = () => {
    abortRef.current?.abort();
    setFiles([]);
    setZipResult(null);
    setExtractedFiles(null);
    setError(null);
    setRunning(false);
    setProgress(0);
  };

  const switchMode = (nextMode: ZipMode) => {
    if (nextMode === mode) return;
    reset();
    setMode(nextMode);
  };

  const handleRun = async () => {
    if (files.length === 0) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError(null);
    setZipResult(null);
    setExtractedFiles(null);
    setProgress(0);
    setPhase('process');

    try {
      if (mode === 'create') {
        const { zipFiles } = await import('@/lib/engines/zip');
        const out = await zipFiles(files, {
          level,
          signal: controller.signal,
          onProgress: (p, ph) => {
            setProgress(p);
            if (ph) setPhase(ph);
          },
        });
        setZipResult(out);
      } else {
        const { unzipFile } = await import('@/lib/engines/zip');
        const out = await unzipFile(files[0], {
          signal: controller.signal,
          onProgress: (p, ph) => {
            setProgress(p);
            if (ph) setPhase(ph);
          },
        });
        setExtractedFiles(out);
      }
    } catch (err) {
      const msg = formatToolError(err, false);
      if (msg) setError(msg);
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  if (zipResult) {
    return (
      <ResultCard
        result={zipResult}
        showSizeWarning={false}
        onReset={reset}
      />
    );
  }

  if (extractedFiles) {
    return <ExtractedFilesList files={extractedFiles} onReset={reset} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          onClick={() => switchMode('create')}
          disabled={running}
          className={`nb-btn !px-4 !py-1.5 text-xs ${
            mode === 'create' ? 'nb-btn-primary' : 'nb-btn-secondary'
          }`}
        >
          Create ZIP from files
        </button>
        <button
          type="button"
          onClick={() => switchMode('extract')}
          disabled={running}
          className={`nb-btn !px-4 !py-1.5 text-xs ${
            mode === 'extract' ? 'nb-btn-primary' : 'nb-btn-secondary'
          }`}
        >
          Extract a .zip
        </button>
      </div>

      {files.length === 0 ? (
        <FileDrop
          tool={tool}
          acceptOverride={mode === 'extract' ? '.zip,application/zip' : undefined}
          multipleOverride={mode === 'create'}
          label={
            mode === 'extract'
              ? 'Drop a .zip archive here to inspect & extract'
              : 'Drop any files here to bundle into archive.zip'
          }
          onFiles={(incoming) => {
            setFiles(incoming);
            setError(null);
          }}
        />
      ) : (
        <div className="space-y-4">
          <ul className="max-h-60 space-y-2.5 overflow-y-auto">
            {files.map((file, idx) => (
              <li
                key={`${file.name}-${idx}`}
                className="flex items-center justify-between gap-3 border-[3px] border-nb-ink bg-nb-surface px-4 py-2.5 text-sm shadow-[3px_3px_0_0_var(--nb-ink)]"
              >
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
                  onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                  disabled={running}
                  aria-label={`Remove ${file.name}`}
                  className="shrink-0 border-2 border-nb-ink bg-nb-surface p-1.5 text-nb-ink hover:bg-nb-invert-bg hover:text-nb-invert-ink disabled:opacity-30"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>

          {mode === 'create' && (
            <label className="block max-w-xs space-y-1.5 text-sm">
              <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                Compression level
              </span>
              <select
                value={level}
                onChange={(e) => setLevel(Number(e.target.value) as 1 | 6 | 9)}
                disabled={running}
                className="nb-input w-full"
              >
                <option value={1}>Fast (Level 1)</option>
                <option value={6}>Balanced (Level 6)</option>
                <option value={9}>Maximum (Level 9)</option>
              </select>
            </label>
          )}

          <div className="flex flex-wrap items-center gap-3">
            {mode === 'create' && (
              <>
                <input
                  ref={addInputRef}
                  type="file"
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
                  Add more files
                </button>
              </>
            )}

            {!running && (
              <button
                type="button"
                onClick={handleRun}
                className="nb-btn nb-btn-primary text-sm"
              >
                {mode === 'create' ? 'Create ZIP' : 'Extract ZIP'}
              </button>
            )}
          </div>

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
