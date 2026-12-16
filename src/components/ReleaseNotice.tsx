'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { BRAND } from '@/lib/brand';
import {
  APP_VERSION,
  RELEASE_DATE,
  RELEASE_NOTES,
  RELEASE_STORAGE_KEY,
  RELEASE_TITLE,
} from '@/lib/release';

const CHANGE_EVENT = 'devtools-release-notice-change';
export const OPEN_RELEASE_NOTICE_EVENT = 'open-release-notice';

function subscribeSeenVersion(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener('storage', callback);
  window.addEventListener(CHANGE_EVENT, callback);
  return () => {
    window.removeEventListener('storage', callback);
    window.removeEventListener(CHANGE_EVENT, callback);
  };
}

function getSeenVersionSnapshot(): string | null {
  try {
    return window.localStorage.getItem(RELEASE_STORAGE_KEY);
  } catch {
    return APP_VERSION;
  }
}

export function openReleaseNotice(): void {
  window.dispatchEvent(new CustomEvent(OPEN_RELEASE_NOTICE_EVENT));
}

export function ReleaseVersionTrigger() {
  return (
    <button
      type="button"
      onClick={openReleaseNotice}
      className="cursor-pointer font-mono text-xs font-bold text-nb-ink underline decoration-2 underline-offset-4 hover:text-nb-accent"
      aria-label={`What's new in v${APP_VERSION}`}
    >
      v{APP_VERSION} • What&apos;s new
    </button>
  );
}

export function ReleaseNotice() {
  const seenVersion = useSyncExternalStore(
    subscribeSeenVersion,
    getSeenVersionSnapshot,
    () => APP_VERSION,
  );
  const [forceOpen, setForceOpen] = useState(false);

  useEffect(() => {
    const handleOpen = () => setForceOpen(true);
    window.addEventListener(OPEN_RELEASE_NOTICE_EVENT, handleOpen);
    return () => window.removeEventListener(OPEN_RELEASE_NOTICE_EVENT, handleOpen);
  }, []);

  const visible = forceOpen || seenVersion !== APP_VERSION;

  const dismiss = useCallback(() => {
    try {
      window.localStorage.setItem(RELEASE_STORAGE_KEY, APP_VERSION);
    } catch {
      // Ignore storage write errors in restricted browsing modes
    }
    setForceOpen(false);
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  }, []);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [visible, dismiss]);

  if (!visible) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="release-notice-title"
        className="nb-card max-h-[85vh] w-full max-w-xl min-w-0 space-y-4 overflow-y-auto border-t-[8px] border-t-nb-accent bg-nb-surface p-5 sm:p-6"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <span className="nb-tag shrink-0 !bg-nb-accent font-mono !text-nb-accent-ink">
              v{APP_VERSION}
            </span>
            <h2
              id="release-notice-title"
              className="min-w-0 text-base font-black text-nb-ink sm:text-lg"
            >
              What&apos;s new in {BRAND.name} v{APP_VERSION}
            </h2>
          </div>

          <button
            type="button"
            onClick={dismiss}
            aria-label="Close update notice"
            className="shrink-0 cursor-pointer border-2 border-nb-ink bg-nb-bg p-1.5 text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs font-extrabold uppercase tracking-wide text-nb-muted">
          {RELEASE_TITLE}
        </p>

        <ul className="list-disc space-y-2 pl-5 text-xs font-semibold leading-relaxed text-nb-ink sm:text-sm">
          {RELEASE_NOTES.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t-[2px] border-nb-ink pt-3">
          <span className="font-mono text-xs font-bold text-nb-muted">
            Version {APP_VERSION} • Released {RELEASE_DATE}
          </span>
          <button
            type="button"
            onClick={dismiss}
            className="nb-btn nb-btn-primary !px-4 !py-1.5 text-xs"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
