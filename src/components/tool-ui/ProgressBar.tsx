'use client';

import type { ProcessPhase } from '@/lib/engines/types';

interface ProgressBarProps {
  progress: number;
  phase?: ProcessPhase;
  onCancel: () => void;
}

export function ProgressBar({
  progress,
  phase = 'process',
  onCancel,
}: ProgressBarProps) {
  const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
  const isDownload = phase === 'download';
  const label = isDownload
    ? 'Downloading local engine (cached for next time)…'
    : 'Processing on your device…';

  return (
    <div className="nb-card space-y-4 p-5">
      <div
        aria-hidden="true"
        className="flex flex-wrap items-center justify-between gap-4 rounded-lg border-[3px] border-black bg-nb-bg px-4 py-4"
      >
        <div className="flex items-center gap-3 pt-1">
          <div
            className="nb-hop h-6 w-6 rounded-md border-[3px] border-black bg-nb-yellow"
            style={{ animationDelay: '0ms' }}
          />
          <div
            className="nb-hop h-6 w-6 rotate-45 rounded-sm border-[3px] border-black bg-nb-indigo"
            style={{ animationDelay: '140ms' }}
          />
          <div
            className="nb-hop h-6 w-6 rounded-full border-[3px] border-black bg-nb-cyan"
            style={{ animationDelay: '280ms' }}
          />
        </div>

        <span
          className={`nb-badge ${isDownload ? 'bg-nb-cyan' : 'bg-nb-yellow'}`}
        >
          <span className="nb-blink inline-block h-2 w-2 bg-black" />
          {isDownload ? 'DOWNLOADING MODEL' : 'PROCESSING LOCALLY'}
        </span>
      </div>

      <div className="flex items-center justify-between gap-4 text-sm">
        <span className="font-extrabold text-black">{label}</span>
        <span className="nb-badge bg-nb-yellow font-mono">{pct}%</span>
      </div>

      <div
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
        className="relative h-5 w-full overflow-hidden rounded-lg border-[3px] border-black bg-white"
      >
        {pct < 100 && (
          <div className="nb-slide absolute inset-y-0 left-0 z-0 w-1/5 border-x-[2px] border-black bg-nb-yellow" />
        )}
        <div
          className={`relative z-10 h-full transition-[width] duration-200 ${
            isDownload ? 'bg-nb-cyan' : 'bg-nb-indigo'
          } ${pct > 0 && pct < 100 ? 'border-r-[3px] border-black' : ''}`}
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={onCancel}
          className="nb-btn nb-btn-secondary !px-3.5 !py-1.5 text-xs"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
