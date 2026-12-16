'use client';

import { useSyncExternalStore } from 'react';
import { Moon, Sun } from 'lucide-react';
import {
  applyColorMode,
  THEME_CHANGE_EVENT,
  THEME_MODE_STORAGE_KEY,
} from '@/lib/themes';

export const THEME_STORAGE_KEY = THEME_MODE_STORAGE_KEY;

function subscribeTheme(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(THEME_CHANGE_EVENT, callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, callback);
    window.removeEventListener('storage', callback);
  };
}

function getThemeSnapshot(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('dark');
}

export function ThemeToggle() {
  const isDark = useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    () => false,
  );

  const toggle = () => {
    applyColorMode(document.documentElement.classList.contains('dark') ? 'light' : 'dark');
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
      className="nb-btn nb-btn-secondary h-10 w-10 !p-0 text-sm leading-none"
    >
      {isDark ? (
        <Sun className="h-4 w-4 shrink-0 text-nb-ink" aria-hidden="true" />
      ) : (
        <Moon className="h-4 w-4 shrink-0 text-nb-ink" aria-hidden="true" />
      )}
    </button>
  );
}
