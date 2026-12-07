'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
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
  if (!visible) return null;

  const dismiss = () => {
    try {
      window.localStorage.setItem(RELEASE_STORAGE_KEY, APP_VERSION);
    } catch {
      // Ignore storage write errors in restricted browsing modes
    }
    setForceOpen(false);
    window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-4 sm:px-6">
      <aside
        role="region"
        aria-label={`Release notice v${APP_VERSION}`}
        className="nb-card min-w-0 space-y-3 border-l-[8px] border-l-nb-accent p-4 sm:p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <span className="nb-tag shrink-0 !bg-nb-accent font-mono !text-black">
              v{APP_VERSION}
            </span>
            <h2 className="min-w-0 text-sm font-black text-nb-ink sm:text-base">
              What&apos;s new in {BRAND.name} v{APP_VERSION} — {RELEASE_TITLE}
            </h2>
          </div>

          <button
            type="button"
            onClick={dismiss}
            aria-label="Dismiss version notice"
            className="shrink-0 border-2 border-nb-ink bg-nb-bg p-1 text-nb-ink hover:bg-nb-accent hover:text-black"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <ul className="list-disc space-y-1 pl-5 text-xs font-semibold text-nb-ink sm:text-sm">
          {RELEASE_NOTES.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t-[2px] border-nb-ink pt-2.5">
          <span className="font-mono text-xs font-bold text-nb-ink">
            Released {RELEASE_DATE}
          </span>
          <button
            type="button"
            onClick={dismiss}
            className="nb-btn nb-btn-primary !px-3.5 !py-1.5 text-xs"
          >
            Got it
          </button>
        </div>
      </aside>
    </div>
  );
}
