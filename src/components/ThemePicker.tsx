'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Monitor, Moon, Palette, Sun } from 'lucide-react';
import {
  applyColorMode,
  applyColorTheme,
  COLOR_THEMES,
  DEFAULT_COLOR_THEME,
  getActiveColorTheme,
  getColorModePreference,
  syncSystemColorMode,
  syncThemeColorMeta,
  THEME_CHANGE_EVENT,
  type ColorModePreference,
  type ColorThemeId,
} from '@/lib/themes';

const MODE_OPTIONS: ReadonlyArray<{
  id: ColorModePreference;
  label: string;
  Icon: typeof Sun;
}> = [
  { id: 'light', label: 'Light', Icon: Sun },
  { id: 'dark', label: 'Dark', Icon: Moon },
  { id: 'system', label: 'System', Icon: Monitor },
];

function subscribeTheme(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(THEME_CHANGE_EVENT, callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, callback);
    window.removeEventListener('storage', callback);
  };
}

function getDarkSnapshot(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.classList.contains('dark');
}

export function ThemePicker() {
  const activeTheme = useSyncExternalStore(
    subscribeTheme,
    getActiveColorTheme,
    () => DEFAULT_COLOR_THEME,
  );
  const modePref = useSyncExternalStore(
    subscribeTheme,
    getColorModePreference,
    () => 'system' as ColorModePreference,
  );
  const isDark = useSyncExternalStore(subscribeTheme, getDarkSnapshot, () => false);

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const groupRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    syncThemeColorMeta(getActiveColorTheme(), getDarkSnapshot());
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onSchemeChange = () => syncSystemColorMode();
    mq.addEventListener('change', onSchemeChange);
    return () => mq.removeEventListener('change', onSchemeChange);
  }, []);

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) {
      triggerRef.current?.focus();
    }
  }, []);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        closeMenu(false);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeMenu(true);
      }
    };

    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, closeMenu]);

  const handleSelect = (id: ColorThemeId) => {
    applyColorTheme(id);
    closeMenu(true);
  };

  const handleGroupKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      e.key !== 'ArrowDown' &&
      e.key !== 'ArrowUp' &&
      e.key !== 'Home' &&
      e.key !== 'End'
    ) {
      return;
    }

    const group = groupRef.current;
    if (!group) return;
    const radios = Array.from(group.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    if (radios.length === 0) return;

    e.preventDefault();
    const activeIndex = radios.findIndex((el) => el === document.activeElement);

    let nextIndex: number;
    if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = radios.length - 1;
    } else if (e.key === 'ArrowDown') {
      nextIndex = activeIndex < 0 ? 0 : (activeIndex + 1) % radios.length;
    } else {
      nextIndex = activeIndex <= 0 ? radios.length - 1 : activeIndex - 1;
    }

    radios[nextIndex]?.focus();
  };

  return (
    <div ref={containerRef} className="relative flex items-center">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label="Color theme"
        aria-expanded={open}
        aria-haspopup="true"
        className="nb-btn nb-btn-secondary h-10 w-10 !p-0 text-sm leading-none sm:w-auto sm:!px-2.5"
      >
        <Palette className="h-4 w-4 shrink-0 text-nb-ink" aria-hidden="true" />
        <span
          className="hidden h-3 w-3 shrink-0 border-2 border-nb-ink bg-nb-accent sm:inline-block"
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          data-theme-popover="true"
          className="nb-card fixed inset-x-3 top-[4.5rem] z-50 mx-auto max-h-[calc(100vh-5.5rem)] w-auto max-w-72 overflow-y-auto p-2.5 sm:absolute sm:left-0 sm:right-auto sm:top-full sm:mx-0 sm:mt-2 sm:w-72"
        >
          <div className="mb-2.5 space-y-1.5 border-b-2 border-nb-ink pb-2.5">
            <span className="block text-[11px] font-extrabold uppercase tracking-wider text-nb-ink">
              Mode
            </span>
            <div
              role="group"
              aria-label="Color mode"
              className="grid w-full grid-cols-3 border-2 border-nb-ink bg-nb-bg"
            >
              {MODE_OPTIONS.map(({ id, label, Icon }, index) => {
                const active = modePref === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => applyColorMode(id)}
                    className={`inline-flex cursor-pointer items-center justify-center gap-1 px-1.5 py-1.5 font-mono text-[10px] font-extrabold uppercase transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-ring ${
                      index > 0 ? 'border-l-2 border-nb-ink' : ''
                    } ${
                      active
                        ? 'bg-nb-accent text-nb-accent-ink'
                        : 'text-nb-ink hover:bg-nb-surface'
                    }`}
                  >
                    <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <span className="mb-1.5 block text-[11px] font-extrabold uppercase tracking-wider text-nb-ink">
            Color Theme
          </span>
          <div
            ref={groupRef}
            role="radiogroup"
            aria-label="Color theme options"
            onKeyDown={handleGroupKeyDown}
            className="space-y-1.5"
          >
            {COLOR_THEMES.map((theme) => {
              const isActive = activeTheme === theme.id;
              const swatches = isDark ? theme.preview.dark : theme.preview.light;

              return (
                <button
                  key={theme.id}
                  type="button"
                  role="radio"
                  aria-checked={isActive}
                  onClick={() => handleSelect(theme.id)}
                  className={`group flex w-full cursor-pointer items-center gap-2.5 border-2 border-nb-ink px-2.5 py-2 text-left transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-ring ${
                    isActive
                      ? 'bg-nb-accent text-nb-accent-ink shadow-[2px_2px_0_0_var(--nb-shadow)]'
                      : 'bg-nb-bg text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink'
                  }`}
                >
                  <span
                    className="grid h-7 w-9 shrink-0 grid-cols-3 overflow-hidden border-2 border-nb-ink"
                    aria-hidden="true"
                  >
                    <span style={{ backgroundColor: swatches[0] }} />
                    <span style={{ backgroundColor: swatches[1] }} />
                    <span style={{ backgroundColor: swatches[2] }} />
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-extrabold leading-tight">
                      {theme.name}
                    </span>
                    <span
                      className={`block truncate text-[11px] font-semibold leading-tight ${
                        isActive
                          ? 'text-nb-accent-ink/85'
                          : 'text-nb-muted group-hover:text-nb-accent-ink/85'
                      }`}
                    >
                      {theme.description}
                    </span>
                  </span>

                  {isActive && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
