'use client';

import React, { useEffect, useMemo } from 'react';
import { AlertTriangle, CheckCircle2, Download, RotateCcw } from 'lucide-react';
import type { EngineResult } from '@/lib/engines/types';
import { formatBytes } from '@/lib/file-utils';

interface ResultCardProps {
  result: EngineResult;
  originalFile?: File;
  showSizeWarning?: boolean;
  onReset: () => void;
  preview?: (objectUrl: string) => React.ReactNode;
}

export function ResultCard({
  result,
  originalFile,
  showSizeWarning = true,
  onReset,
  preview,
}: ResultCardProps) {
  const resultUrl = useMemo(() => URL.createObjectURL(result.blob), [result.blob]);
  const originalUrl = useMemo(
    () => (originalFile ? URL.createObjectURL(originalFile) : null),
    [originalFile],
  );

  useEffect(() => {
    return () => {
      URL.revokeObjectURL(resultUrl);
    };
  }, [resultUrl]);

  useEffect(() => {
    return () => {
      if (originalUrl) URL.revokeObjectURL(originalUrl);
    };
  }, [originalUrl]);

  const savedBytes = result.originalBytes - result.outputBytes;
  const savedPct =
    result.originalBytes > 0
      ? Math.round((savedBytes / result.originalBytes) * 100)
      : 0;
  const isLargerOrSame = showSizeWarning && result.outputBytes >= result.originalBytes;

  return (
    <div className="nb-card min-w-0 space-y-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-[2px] border-nb-ink pb-3">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-nb-ink">
          <CheckCircle2 className="h-5 w-5 shrink-0 text-nb-ink" />
          <span
            className="min-w-0 truncate font-extrabold text-nb-ink"
            title={result.filename}
          >
            {result.filename}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {result.engineLabel && (
            <span className="nb-tag !bg-nb-accent font-mono !text-black">{result.engineLabel}</span>
          )}
          <span className="nb-tag bg-nb-surface font-mono">
            {formatBytes(result.originalBytes)} → {formatBytes(result.outputBytes)}
          </span>
          {savedPct > 0 ? (
            <span className="nb-tag !bg-nb-invert-bg font-mono !text-nb-invert-ink">-{savedPct}% saved</span>
          ) : (
            <span className="nb-tag !bg-nb-bg font-mono">
              {savedPct === 0 ? '0% change' : `+${Math.abs(savedPct)}%`}
            </span>
          )}
        </div>
      </div>

      {result.fellBack && (
        <div className="nb-alert-warn flex items-start gap-2.5 px-3.5 py-2.5 text-xs font-bold">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-nb-ink" />
          <span>
            Your browser could not encode the selected format natively, so it fell back to{' '}
            {result.blob.type || 'a compatible image format'}.
          </span>
        </div>
      )}

      {isLargerOrSame && (
        <div className="nb-alert-warn flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 text-xs font-bold">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-nb-ink" />
            <span className="min-w-0 break-words">
              Output is not smaller than the original. Try a lower quality preset or keep the original file.
            </span>
          </div>
          {originalFile && originalUrl && (
            <a
              href={originalUrl}
              download={originalFile.name}
              className="font-extrabold text-nb-ink underline decoration-2 underline-offset-2 hover:text-nb-accent"
            >
              Download original instead
            </a>
          )}
        </div>
      )}

      {preview && <div>{preview(resultUrl)}</div>}

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <a
          href={resultUrl}
          download={result.filename}
          className="nb-btn nb-btn-primary text-sm"
        >
          <Download className="h-4 w-4" />
          Download
        </a>
        <button
          type="button"
          onClick={onReset}
          className="nb-btn nb-btn-secondary text-sm"
        >
          <RotateCcw className="h-4 w-4" />
          Process another
        </button>
      </div>
    </div>
  );
}
