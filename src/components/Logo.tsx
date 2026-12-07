import React from 'react';

interface LogoProps {
  size?: number;
  className?: string;
}

export function Logo({ size = 36, className = '' }: LogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="8"
        y="8"
        width="496"
        height="496"
        rx="104"
        fill="#0F172A"
        stroke="#000000"
        strokeWidth="16"
      />
      <path
        d="M256 96L400 179V245L348 215V196L256 143L164 196V215L112 245V179L256 96Z"
        fill="#6366F1"
      />
      <path
        d="M256 416L112 333V267L164 297V316L256 369L348 316V297L400 267V333L256 416Z"
        fill="#06B6D4"
      />
      {/* Isometric center cube */}
      <path d="M256 184L318 220L256 256L194 220L256 184Z" fill="#FFFFFF" />
      <path d="M194 220L256 256V328L194 292V220Z" fill="#A5B4FC" />
      <path d="M318 220L256 256V328L318 292V220Z" fill="#CFFAFE" />
    </svg>
  );
}
