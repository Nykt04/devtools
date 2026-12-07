'use client';

import { AlertCircle, RotateCcw } from 'lucide-react';

interface ErrorBoxProps {
  message: string;
  onReset: () => void;
}

export function ErrorBox({ message, onReset }: ErrorBoxProps) {
  return (
    <div className="nb-alert-error space-y-3 p-4 text-sm font-bold">
      <div className="flex items-start gap-2.5">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-nb-accent" />
        <p className="min-w-0 break-words leading-relaxed text-nb-invert-ink [overflow-wrap:anywhere]">
          {message}
        </p>
      </div>
      <button
        type="button"
        onClick={onReset}
        className="nb-btn nb-btn-primary !px-3.5 !py-1.5 text-xs"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        Try another file
      </button>
    </div>
  );
}
