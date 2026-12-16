'use client';

import { useEffect, useState } from 'react';
import { BRAND } from '@/lib/brand';
import { APP_VERSION } from '@/lib/release';

export const OPEN_LOGO_SPLASH_EVENT = 'play-logo-intro';

export function triggerLogoSplash(): void {
  window.dispatchEvent(new CustomEvent(OPEN_LOGO_SPLASH_EVENT));
}

export function LogoSplash() {
  const [splashId, setSplashId] = useState(0);
  const [exiting, setExiting] = useState(false);

  const dismiss = () => {
    setSplashId(0);
    setExiting(false);
  };

  useEffect(() => {
    const handlePlay = () => {
      setExiting(false);
      setSplashId((n) => n + 1);
    };
    window.addEventListener(OPEN_LOGO_SPLASH_EVENT, handlePlay);
    return () => window.removeEventListener(OPEN_LOGO_SPLASH_EVENT, handlePlay);
  }, []);

  useEffect(() => {
    if (splashId === 0) return;

    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const fadeDelay = reducedMotion ? 450 : 1300;
    const hideDelay = reducedMotion ? 600 : 1520;

    const fadeTimer = window.setTimeout(() => setExiting(true), fadeDelay);
    const hideTimer = window.setTimeout(() => {
      setSplashId(0);
      setExiting(false);
    }, hideDelay);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSplashId(0);
        setExiting(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(hideTimer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [splashId]);

  if (splashId === 0) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="DevTools logo animation"
      onClick={dismiss}
      className={`fixed inset-0 z-50 flex cursor-pointer flex-col items-center justify-center border-[6px] border-nb-ink bg-nb-bg px-6 ${
        exiting ? 'nb-splash-exit' : ''
      }`}
    >
      <svg
        key={splashId}
        viewBox="0 0 512 512"
        fill="none"
        overflow="visible"
        xmlns="http://www.w3.org/2000/svg"
        className="h-52 w-52 shadow-[10px_10px_0_0_var(--nb-accent)] sm:h-72 sm:w-72"
        aria-hidden="true"
      >
        <rect
          x="8"
          y="8"
          width="496"
          height="496"
          fill="#000000"
          stroke="var(--nb-border)"
          strokeWidth="16"
          className="nb-splash-frame"
        />
        <path
          d="M256 96L400 179V245L348 215V196L256 143L164 196V215L112 245V179L256 96Z"
          fill="var(--nb-accent)"
          className="nb-splash-top"
        />
        <path
          d="M256 416L112 333V267L164 297V316L256 369L348 316V297L400 267V333L256 416Z"
          fill="#FFFFFF"
          className="nb-splash-bottom"
        />
        <g className="nb-splash-cube">
          <path d="M256 184L318 220L256 256L194 220L256 184Z" fill="#FFFFFF" />
          <path d="M194 220L256 256V328L194 292V220Z" fill="var(--nb-accent)" />
          <path d="M318 220L256 256V328L318 292V220Z" fill="var(--nb-logo-cube-right)" />
        </g>
      </svg>

      <div className="nb-splash-title mt-8 text-center">
        <div className="text-4xl font-black tracking-tight text-nb-ink sm:text-5xl">
          {BRAND.name}
        </div>
        <div className="mt-2 font-mono text-xs font-bold uppercase tracking-widest text-nb-ink">
          v{APP_VERSION}
        </div>
      </div>

      <p className="mt-8 font-mono text-xs font-bold uppercase tracking-wider text-nb-muted">
        Click anywhere or press Esc to skip
      </p>
    </div>
  );
}
