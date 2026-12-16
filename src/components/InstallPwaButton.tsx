'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Download, X } from 'lucide-react';
import { BRAND } from '@/lib/brand';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function subscribeStandalone(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const media = window.matchMedia('(display-mode: standalone)');
  media.addEventListener('change', callback);
  window.addEventListener('appinstalled', callback);
  return () => {
    media.removeEventListener('change', callback);
    window.removeEventListener('appinstalled', callback);
  };
}

function getStandaloneSnapshot(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    nav.standalone === true
  );
}

export function InstallPwaButton() {
  const isStandalone = useSyncExternalStore(
    subscribeStandalone,
    getStandaloneSnapshot,
    () => false,
  );
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installedThisSession, setInstalledThisSession] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  useEffect(() => {
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleInstalled = () => {
      setDeferredPrompt(null);
      setInstalledThisSession(true);
      setShowHelp(false);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  useEffect(() => {
    if (!showHelp) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowHelp(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showHelp]);

  if (isStandalone || installedThisSession) {
    return null;
  }

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      if (outcome === 'accepted') {
        setInstalledThisSession(true);
      }
      return;
    }
    setShowHelp(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleInstallClick}
        aria-label="Install App"
        className="nb-btn nb-btn-primary h-10 w-10 !p-0 text-sm leading-none sm:w-auto sm:!px-3.5"
      >
        <Download className="h-4 w-4 shrink-0 text-nb-accent-ink" />
        <span className="hidden sm:inline">Install App</span>
      </button>

      {showHelp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4"
          onClick={() => setShowHelp(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Install ${BRAND.name}`}
            className="nb-card w-full max-w-md space-y-4 p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b-[3px] border-nb-ink pb-3">
              <h2 className="text-lg font-black text-nb-ink">
                Install {BRAND.name}
              </h2>
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                aria-label="Close install dialog"
                className="border-2 border-nb-ink bg-nb-bg p-1 text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <ul className="space-y-2.5 text-sm font-medium text-nb-ink">
              <li className="border-2 border-nb-ink bg-nb-bg px-3.5 py-2.5">
                <span className="font-extrabold">Chrome / Edge / Brave:</span>{' '}
                Click the Install icon on the right side of the address bar, or open the browser menu → <span className="font-extrabold">Install {BRAND.name}</span>.
              </li>
              <li className="border-2 border-nb-ink bg-nb-bg px-3.5 py-2.5">
                <span className="font-extrabold">iOS / Safari:</span>{' '}
                Tap <span className="font-extrabold">Share</span> → <span className="font-extrabold">Add to Home Screen</span>.
              </li>
              <li className="border-2 border-nb-ink bg-nb-bg px-3.5 py-2.5">
                <span className="font-extrabold">Tip:</span>{' '}
                Native one-click install requires a regular browser window on <code className="font-mono font-bold">localhost</code> or HTTPS (embedded preview tabs hide the prompt).
              </li>
            </ul>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowHelp(false)}
                className="nb-btn nb-btn-primary text-sm"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
