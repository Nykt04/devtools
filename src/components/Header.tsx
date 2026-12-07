'use client';

import Link from 'next/link';
import { Search } from 'lucide-react';
import { Logo } from '@/components/Logo';
import { InstallPwaButton } from '@/components/InstallPwaButton';
import { BRAND } from '@/lib/brand';

export function Header() {
  const openPalette = () => {
    window.dispatchEvent(new CustomEvent('open-command-palette'));
  };

  return (
    <header className="sticky top-0 z-40 border-b-[3px] border-black bg-nb-yellow">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2.5 text-black transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5"
        >
          <Logo size={36} />
          <span className="text-xl font-black tracking-tight">{BRAND.name}</span>
        </Link>

        <div className="flex items-center gap-2.5">
          <InstallPwaButton />
          <button
            type="button"
            onClick={openPalette}
            className="nb-btn nb-btn-secondary !px-3 !py-1.5 text-sm"
            aria-label="Search tools"
          >
            <Search className="h-4 w-4 text-black" />
            <span className="hidden sm:inline">Search tools</span>
            <kbd className="rounded border-2 border-black bg-nb-bg px-1.5 py-0.5 font-mono text-xs font-bold text-black">
              ⌘K
            </kbd>
          </button>
        </div>
      </div>
    </header>
  );
}
