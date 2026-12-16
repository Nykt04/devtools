'use client';

import { useState } from 'react';
import { triggerLogoSplash } from '@/components/LogoSplash';

interface LogoProps {
  size?: number;
  className?: string;
  asButton?: boolean;
}

export function Logo({ size = 36, className = '', asButton = false }: LogoProps) {
  const [runId, setRunId] = useState(0);
  const replay = () => {
    setRunId((n) => n + 1);
    triggerLogoSplash();
  };
  const animating = runId > 0;

  const svg = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={asButton ? className : `cursor-pointer ${className}`.trim()}
      onClick={asButton ? undefined : replay}
      data-animating={animating ? String(runId) : undefined}
      aria-hidden={asButton ? true : undefined}
    >
      <g key={runId}>
        <rect
          x="8"
          y="8"
          width="496"
          height="496"
          fill="#000000"
          stroke="var(--nb-border)"
          strokeWidth="16"
          className={animating ? 'nb-logo-frame' : undefined}
        />
        <path
          d="M256 96L400 179V245L348 215V196L256 143L164 196V215L112 245V179L256 96Z"
          fill="var(--nb-accent)"
          className={animating ? 'nb-logo-top' : undefined}
        />
        <path
          d="M256 416L112 333V267L164 297V316L256 369L348 316V297L400 267V333L256 416Z"
          fill="#FFFFFF"
          className={animating ? 'nb-logo-bottom' : undefined}
        />
        {/* Isometric center cube */}
        <g className={animating ? 'nb-logo-cube' : undefined}>
          <path d="M256 184L318 220L256 256L194 220L256 184Z" fill="#FFFFFF" />
          <path d="M194 220L256 256V328L194 292V220Z" fill="var(--nb-accent)" />
          <path d="M318 220L256 256V328L318 292V220Z" fill="var(--nb-logo-cube-right)" />
        </g>
      </g>
    </svg>
  );

  if (asButton) {
    return (
      <button
        type="button"
        onClick={replay}
        aria-label="Animate DevTools logo"
        className="cursor-pointer border-0 bg-transparent p-0 focus-visible:outline-[3px] focus-visible:outline-offset-4 focus-visible:outline-nb-accent"
      >
        {svg}
      </button>
    );
  }

  return svg;
}
