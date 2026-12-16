import type { Metadata } from 'next';
import Link from 'next/link';
import { WifiOff } from 'lucide-react';

export const metadata: Metadata = {
  title: 'Offline',
  description: 'You are currently offline. Cached local tools remain available.',
  robots: { index: false, follow: false },
};

export default function OfflinePage() {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center px-4 py-16 text-center">
      <div className="nb-card w-full space-y-5 p-8">
        <div className="mx-auto flex h-14 w-14 items-center justify-center border-[3px] border-nb-ink bg-nb-accent text-nb-accent-ink">
          <WifiOff className="h-7 w-7" aria-hidden="true" />
        </div>

        <h1 className="text-2xl font-black tracking-tight text-nb-ink">
          You&apos;re offline
        </h1>

        <p className="text-sm font-medium leading-relaxed text-nb-muted">
          This page hasn&apos;t been cached on your device yet. Reconnect to load
          it, or use precached local tools like PDF Compressor right away.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Link
            href="/tools/pdf-compressor"
            prefetch={false}
            className="nb-btn nb-btn-primary text-sm"
          >
            Open PDF Compressor
          </Link>
          <Link href="/" prefetch={false} className="nb-btn nb-btn-secondary text-sm">
            Back to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
