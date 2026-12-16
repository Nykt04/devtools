'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Home, Menu, Palette, Search, Upload, Wrench, X } from 'lucide-react';
import { Logo } from '@/components/Logo';
import { InstallPwaButton } from '@/components/InstallPwaButton';
import { ThemeToggle } from '@/components/ThemeToggle';
import { openReleaseNotice } from '@/components/ReleaseNotice';
import { ToolIcon } from '@/components/ToolIcon';
import { BRAND } from '@/lib/brand';
import { APP_VERSION } from '@/lib/release';
import { tools } from '@/tools/registry';

export function Header() {
  const [menuOpen, setMenuOpen] = useState(false);

  const openPalette = () => {
    setMenuOpen(false);
    window.dispatchEvent(new CustomEvent('open-command-palette'));
  };

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen]);

  return (
    <>
      <header className="sticky top-0 z-40 border-b-[3px] border-nb-ink bg-nb-surface">
        <div className="mx-auto flex h-16 max-w-6xl min-w-0 items-center justify-between gap-2 px-3 sm:px-6">
          <Link
            href="/"
            className="flex min-w-0 items-center gap-2 text-nb-ink transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5"
          >
            <Logo size={32} className="shrink-0" />
            <span className="truncate text-lg font-black tracking-tight sm:text-xl">
              {BRAND.name}
            </span>
          </Link>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <Link
              href="/design"
              className="nb-btn nb-btn-secondary !px-2.5 !py-1.5 text-sm sm:!px-3"
            >
              <Palette className="h-4 w-4 text-nb-ink" />
              <span className="hidden md:inline">Design</span>
            </Link>
            <ThemeToggle />
            <InstallPwaButton />
            <button
              type="button"
              onClick={openPalette}
              className="nb-btn nb-btn-secondary !px-2.5 !py-1.5 text-sm sm:!px-3"
              aria-label="Search tools"
            >
              <Search className="h-4 w-4 text-nb-ink" />
              <span className="hidden sm:inline">Search tools</span>
              <kbd className="hidden border-2 border-nb-ink bg-nb-bg px-1.5 py-0.5 font-mono text-xs font-bold text-nb-ink sm:inline">
                ⌘K
              </kbd>
            </button>
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              className="nb-btn nb-btn-secondary !px-2.5 !py-1.5 text-sm"
            >
              {menuOpen ? (
                <X className="h-4 w-4 text-nb-ink" />
              ) : (
                <Menu className="h-4 w-4 text-nb-ink" />
              )}
              <span className="hidden md:inline">Menu</span>
            </button>
          </div>
        </div>
      </header>

      {menuOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-end bg-black/50 p-3 pt-20 sm:p-6 sm:pt-20"
          onClick={() => setMenuOpen(false)}
        >
          <nav
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            className="nb-card max-h-[80vh] w-full max-w-sm space-y-4 overflow-y-auto p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b-[3px] border-nb-ink pb-3">
              <div className="flex items-center gap-2">
                <span className="text-base font-black text-nb-ink">Menu</span>
                <span className="nb-tag !bg-nb-accent font-mono text-[11px] !text-black">
                  v{APP_VERSION}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                aria-label="Close navigation menu"
                className="border-2 border-nb-ink bg-nb-bg p-1 text-nb-ink hover:bg-nb-accent hover:text-black"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <Link
                href="/"
                onClick={() => setMenuOpen(false)}
                className="nb-btn nb-btn-secondary !px-2 !py-2 text-xs"
              >
                <Home className="h-3.5 w-3.5" />
                Home
              </Link>
              <Link
                href="/design"
                onClick={() => setMenuOpen(false)}
                className="nb-btn nb-btn-secondary !px-2 !py-2 text-xs"
              >
                <Palette className="h-3.5 w-3.5" />
                Design
              </Link>
              <Link
                href="/#dropzone"
                onClick={() => setMenuOpen(false)}
                className="nb-btn nb-btn-secondary !px-2 !py-2 text-xs"
              >
                <Upload className="h-3.5 w-3.5" />
                Drop
              </Link>
              <Link
                href="/#tools"
                onClick={() => setMenuOpen(false)}
                className="nb-btn nb-btn-secondary !px-2 !py-2 text-xs"
              >
                <Wrench className="h-3.5 w-3.5" />
                Tools
              </Link>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-extrabold uppercase tracking-wider text-nb-ink">
                All Utilities
              </p>
              <ul className="space-y-2">
                {tools.map((tool) => (
                  <li key={tool.slug}>
                    <Link
                      href={`/tools/${tool.slug}`}
                      onClick={() => setMenuOpen(false)}
                      className="group flex items-center gap-2.5 border-2 border-nb-ink bg-nb-bg px-3 py-2 text-sm font-extrabold text-nb-ink transition-colors hover:bg-nb-accent hover:text-black"
                    >
                      <span className="nb-tile h-7 w-7 shrink-0 bg-nb-surface text-nb-ink">
                        <ToolIcon name={tool.icon} className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0 truncate">{tool.name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="border-t-[3px] border-nb-ink pt-3">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  openReleaseNotice();
                }}
                className="nb-btn nb-btn-primary w-full text-xs"
              >
                What&apos;s New (v{APP_VERSION})
              </button>
            </div>
          </nav>
        </div>
      )}
    </>
  );
}
