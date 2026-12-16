'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ChevronDown,
  ChevronUp,
  Home,
  Menu,
  Palette,
  Search,
  Sparkles,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { Logo } from '@/components/Logo';
import { InstallPwaButton } from '@/components/InstallPwaButton';
import { ThemePicker } from '@/components/ThemePicker';
import { ThemeToggle } from '@/components/ThemeToggle';
import { openReleaseNotice } from '@/components/ReleaseNotice';
import { ToolIcon } from '@/components/ToolIcon';
import { BRAND } from '@/lib/brand';
import { APP_VERSION, RELEASE_NOTES, RELEASE_TITLE } from '@/lib/release';
import { tools } from '@/tools/registry';

export type WhatsNewLayout = 'pinned' | 'overlay';

// Option A ('pinned', default) vs Option B ('overlay')
export const DEFAULT_WHATS_NEW_LAYOUT: WhatsNewLayout = 'pinned';

export function Header({
  whatsNewLayout = DEFAULT_WHATS_NEW_LAYOUT,
}: {
  whatsNewLayout?: WhatsNewLayout;
} = {}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [isListScrolled, setIsListScrolled] = useState(false);
  const [isScrolling, setIsScrolling] = useState(false);

  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const menuBodyRef = useRef<HTMLDivElement>(null);
  const whatsNewRef = useRef<HTMLElement>(null);
  const listScrollRef = useRef<HTMLDivElement>(null);
  const scrollIdleTimerRef = useRef<number | null>(null);

  const isOverlay = whatsNewLayout === 'overlay';

  const clearScrollTimer = useCallback(() => {
    if (scrollIdleTimerRef.current !== null) {
      window.clearTimeout(scrollIdleTimerRef.current);
      scrollIdleTimerRef.current = null;
    }
  }, []);

  const closeMenu = useCallback(
    (restoreFocus = false) => {
      clearScrollTimer();
      setIsListScrolled(false);
      setIsScrolling(false);
      setWhatsNewOpen(false);
      setMenuOpen(false);
      if (restoreFocus) {
        menuButtonRef.current?.focus();
      }
    },
    [clearScrollTimer],
  );

  const openPalette = () => {
    closeMenu(false);
    window.dispatchEvent(new CustomEvent('open-command-palette'));
  };

  useEffect(() => {
    return () => clearScrollTimer();
  }, [clearScrollTimer]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [menuOpen, closeMenu]);

  // Option B (overlay): sync list bottom padding to the floating panel height without window resize listeners
  useEffect(() => {
    if (!menuOpen || !isOverlay) return;
    const panel = whatsNewRef.current;
    const body = menuBodyRef.current;
    if (!panel || !body || typeof ResizeObserver === 'undefined') return;

    const syncOffset = () => {
      const height = Math.ceil(panel.getBoundingClientRect().height);
      if (height > 0) {
        body.style.setProperty('--whats-new-overlay-offset', `${height + 24}px`);
      }
    };

    syncOffset();
    const observer = new ResizeObserver(syncOffset);
    observer.observe(panel);
    return () => {
      observer.disconnect();
      body.style.removeProperty('--whats-new-overlay-offset');
    };
  }, [menuOpen, isOverlay]);

  const handleListScroll = () => {
    const el = listScrollRef.current;
    if (!el) return;
    const scrolled = el.scrollTop > 2;
    setIsListScrolled((prev) => (prev === scrolled ? prev : scrolled));
    setIsScrolling(true);
    clearScrollTimer();
    scrollIdleTimerRef.current = window.setTimeout(() => {
      setIsScrolling(false);
      scrollIdleTimerRef.current = null;
    }, 700);
  };

  const handleListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      e.key !== 'ArrowDown' &&
      e.key !== 'ArrowUp' &&
      e.key !== 'Home' &&
      e.key !== 'End'
    ) {
      return;
    }
    const container = listScrollRef.current;
    if (!container) return;
    const links = Array.from(
      container.querySelectorAll<HTMLAnchorElement>('a[data-utility-item="true"]'),
    );
    if (links.length === 0) return;

    e.preventDefault();
    const activeIndex = links.findIndex((el) => el === document.activeElement);

    let nextIndex: number;
    if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = links.length - 1;
    } else if (e.key === 'ArrowDown') {
      nextIndex = activeIndex < 0 ? 0 : Math.min(activeIndex + 1, links.length - 1);
    } else {
      nextIndex = activeIndex <= 0 ? 0 : activeIndex - 1;
    }

    const target = links[nextIndex];
    target.focus();
    target.scrollIntoView({ block: 'nearest' });
  };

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
            <ThemePicker />
            <ThemeToggle />
            <InstallPwaButton />
            <button
              type="button"
              onClick={openPalette}
              className="nb-btn nb-btn-secondary h-10 w-10 !p-0 text-sm leading-none sm:w-auto sm:!px-3.5"
              aria-label="Search tools"
            >
              <Search className="h-4 w-4 shrink-0 text-nb-ink" />
              <span className="hidden sm:inline">Search tools</span>
              <kbd className="hidden h-5 items-center border-2 border-nb-ink bg-nb-bg px-1.5 font-mono text-[11px] font-bold leading-none text-nb-ink sm:inline-flex">
                ⌘K
              </kbd>
            </button>
            <button
              ref={menuButtonRef}
              type="button"
              onClick={() => (menuOpen ? closeMenu(false) : setMenuOpen(true))}
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              className="nb-btn nb-btn-secondary h-10 w-10 !p-0 text-sm leading-none md:w-auto md:!px-3.5"
            >
              {menuOpen ? (
                <X className="h-4 w-4 shrink-0 text-nb-ink" />
              ) : (
                <Menu className="h-4 w-4 shrink-0 text-nb-ink" />
              )}
              <span className="hidden md:inline">Menu</span>
            </button>
          </div>
        </div>
      </header>

      {menuOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-stretch sm:justify-end"
          onClick={() => closeMenu(true)}
        >
          <nav
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            data-whats-new-layout={whatsNewLayout}
            data-whats-new-open={whatsNewOpen ? 'true' : 'false'}
            className="utilities-menu"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="utilities-menu-chrome space-y-3 border-b-[3px] border-nb-ink bg-nb-surface px-4 py-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="text-base font-black text-nb-ink">Menu</span>
                  <span className="nb-tag !bg-nb-accent font-mono text-[11px] !text-nb-accent-ink">
                    v{APP_VERSION}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => closeMenu(true)}
                  aria-label="Close navigation menu"
                  className="shrink-0 cursor-pointer border-2 border-nb-ink bg-nb-bg p-1 text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                <Link
                  href="/"
                  onClick={() => closeMenu(false)}
                  className="nb-btn nb-btn-secondary flex-col !gap-1 !px-1.5 !py-1.5 text-[11px] sm:flex-row sm:text-xs"
                >
                  <Home className="h-3.5 w-3.5 shrink-0" />
                  Home
                </Link>
                <Link
                  href="/design"
                  onClick={() => closeMenu(false)}
                  className="nb-btn nb-btn-secondary flex-col !gap-1 !px-1.5 !py-1.5 text-[11px] sm:flex-row sm:text-xs"
                >
                  <Palette className="h-3.5 w-3.5 shrink-0" />
                  Design
                </Link>
                <Link
                  href="/#dropzone"
                  onClick={() => closeMenu(false)}
                  className="nb-btn nb-btn-secondary flex-col !gap-1 !px-1.5 !py-1.5 text-[11px] sm:flex-row sm:text-xs"
                >
                  <Upload className="h-3.5 w-3.5 shrink-0" />
                  Drop
                </Link>
                <Link
                  href="/#tools"
                  onClick={() => closeMenu(false)}
                  className="nb-btn nb-btn-secondary flex-col !gap-1 !px-1.5 !py-1.5 text-[11px] sm:flex-row sm:text-xs"
                >
                  <Wrench className="h-3.5 w-3.5 shrink-0" />
                  Tools
                </Link>
              </div>
            </div>

            <div ref={menuBodyRef} className="utilities-menu-body">
              <div
                ref={listScrollRef}
                role="region"
                tabIndex={0}
                aria-label="All utilities"
                onScroll={handleListScroll}
                onKeyDown={handleListKeyDown}
                data-scrolling={isScrolling ? 'true' : 'false'}
                className="utilities-list-scroll utilities-scroll-area"
              >
                <div
                  className="utilities-list-heading"
                  data-scrolled={isListScrolled ? 'true' : 'false'}
                >
                  <span className="text-xs font-extrabold uppercase tracking-wider text-nb-ink">
                    All Utilities
                  </span>
                  <span className="nb-tag !px-1.5 !py-0.5 font-mono text-[11px]">
                    {tools.length}
                  </span>
                </div>

                <ul className="space-y-2 px-4 pt-2">
                  {tools.map((tool) => (
                    <li key={tool.slug}>
                      <Link
                        href={`/tools/${tool.slug}`}
                        data-utility-item="true"
                        onClick={() => closeMenu(false)}
                        className="group flex items-center gap-2.5 border-2 border-nb-ink bg-nb-bg px-3 py-2 text-sm font-extrabold text-nb-ink transition-colors hover:bg-nb-accent hover:text-nb-accent-ink focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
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

              <section
                ref={whatsNewRef}
                role="region"
                aria-label="What's new"
                data-open={whatsNewOpen ? 'true' : 'false'}
                className="utilities-whats-new"
              >
                <div
                  id="utilities-whats-new-body"
                  className="utilities-whats-new-collapse"
                  aria-hidden={!whatsNewOpen}
                >
                  <div className="utilities-whats-new-inner">
                    <div className="utilities-whats-new-scroll utilities-scroll-area border-b-2 border-nb-ink bg-nb-surface px-4 py-3">
                      <p className="mb-1.5 text-[11px] font-extrabold uppercase tracking-wide text-nb-muted">
                        {RELEASE_TITLE}
                      </p>
                      <ul className="list-disc space-y-1.5 pl-4 text-xs font-semibold leading-snug text-nb-ink">
                        {RELEASE_NOTES.map((note) => (
                          <li key={note}>{note}</li>
                        ))}
                      </ul>
                      <div className="mt-2.5 flex justify-end">
                        <button
                          type="button"
                          tabIndex={whatsNewOpen ? 0 : -1}
                          onClick={() => {
                            closeMenu(false);
                            openReleaseNotice();
                          }}
                          className="cursor-pointer font-mono text-[11px] font-bold text-nb-ink underline decoration-2 underline-offset-2 hover:text-nb-accent focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
                        >
                          See full release notice
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="px-4 py-2.5">
                  <button
                    type="button"
                    onClick={() => setWhatsNewOpen((prev) => !prev)}
                    aria-expanded={whatsNewOpen}
                    aria-controls="utilities-whats-new-body"
                    aria-label={
                      whatsNewOpen
                        ? `Hide What's New (v${APP_VERSION})`
                        : `What's New (v${APP_VERSION})`
                    }
                    className="nb-btn nb-btn-primary w-full justify-between !px-3 !py-2 text-xs"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">What&apos;s New (v{APP_VERSION})</span>
                    </span>
                    {whatsNewOpen ? (
                      <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </section>
            </div>
          </nav>
        </div>
      )}
    </>
  );
}
