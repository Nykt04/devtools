'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Copy,
  History,
  Lock,
  Palette,
  Shuffle,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import { CssCodeBlock } from '@/components/design/CssCodeBlock';
import {
  ToolLayout,
  useDesignToast,
  type ToolOutputAction,
} from '@/components/design/ToolLayout';
import { getDesignTool } from '@/design/registry';
import { readToolSettings, writeToolSettings } from '@/lib/design/storage';
import {
  buildCssSnippet,
  buildCssVariables,
  contrastRatio,
  copyText,
  debounce,
  findPassingColor,
  formatContrastRatio,
  formatHsl,
  formatRgb,
  generatePalette,
  getReadableInk,
  getWcagResults,
  hexToRgb,
  normalizeHex,
  randomColorPair,
  rgbToHex,
  rgbToHsl,
  type HslColor,
  type PassingColorSuggestion,
  type RandomMode,
  type RgbColor,
  type WcagLevel,
} from '@/lib/design/utils';

const TOOL_ID = 'contrast-checker';
const DEFAULT_FG = '#1A1A2E';
const DEFAULT_BG = '#F5F5F5';
const MAX_HISTORY = 10;
const HEX_DEBOUNCE_MS = 200;

interface SavedContrastSettings {
  fg: string;
  bg: string;
  lockedFg: boolean;
  lockedBg: boolean;
  paletteBaseHsl: HslColor;
}

interface HistoryEntry {
  id: string;
  fg: string;
  bg: string;
  baseHsl: HslColor;
  mode: RandomMode;
  ratio: number;
}

const MODE_LABELS: Record<RandomMode, string> = {
  'light-bg': 'Light BG',
  'dark-bg': 'Dark BG',
  'fully-random': 'Wild Pair',
};

let nextHistoryId = 1;

function createHistoryId(): string {
  nextHistoryId += 1;
  return `pair-${nextHistoryId}`;
}

function isValidHsl(value: unknown): value is HslColor {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.h === 'number' &&
    typeof candidate.s === 'number' &&
    typeof candidate.l === 'number' &&
    Number.isFinite(candidate.h) &&
    Number.isFinite(candidate.s) &&
    Number.isFinite(candidate.l)
  );
}

function deriveStarterBase(fgHex: string): HslColor {
  const fgRgb = hexToRgb(fgHex) ?? { r: 26, g: 26, b: 46 };
  const baseHsl = rgbToHsl(fgRgb);
  if (baseHsl.s === 0) return { h: 22, s: 70, l: 50 };
  return {
    h: baseHsl.h,
    s: Math.max(baseHsl.s, 35),
    l: Math.min(70, Math.max(30, baseHsl.l)),
  };
}

function loadInitialState(): SavedContrastSettings {
  const saved = readToolSettings<SavedContrastSettings>(TOOL_ID);
  const savedFg = saved?.fg ? normalizeHex(saved.fg) : null;
  const savedBg = saved?.bg ? normalizeHex(saved.bg) : null;

  let urlFg: string | null = null;
  let urlBg: string | null = null;
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const rawFg = params.get('fg');
    const rawBg = params.get('bg');
    urlFg = rawFg ? normalizeHex(rawFg) : null;
    urlBg = rawBg ? normalizeHex(rawBg) : null;
  }

  const fg = urlFg ?? savedFg ?? DEFAULT_FG;
  const bg = urlBg ?? savedBg ?? DEFAULT_BG;
  const hasUrlOverride = Boolean(urlFg || urlBg);
  const paletteBaseHsl =
    !hasUrlOverride && isValidHsl(saved?.paletteBaseHsl)
      ? saved.paletteBaseHsl
      : deriveStarterBase(fg);

  return {
    fg,
    bg,
    lockedFg: Boolean(saved?.lockedFg),
    lockedBg: Boolean(saved?.lockedBg),
    paletteBaseHsl,
  };
}

function badgeClassForLevel(level: WcagLevel): string {
  if (level === 'AAA' || level === 'AA') {
    return 'border-2 border-nb-ink bg-emerald-700 text-white dark:bg-emerald-400 dark:text-black';
  }
  if (level === 'AA Large') {
    return 'border-2 border-nb-ink bg-amber-300 text-black';
  }
  return 'border-2 border-nb-ink bg-rose-700 text-white dark:bg-rose-400 dark:text-black';
}

function CompactWcagBadge({ level }: { level: WcagLevel }) {
  const passing = level !== 'Fail';
  const label = level === 'AA Large' ? 'AA+' : level;
  return (
    <span
      className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 font-mono text-[11px] font-extrabold leading-none ${badgeClassForLevel(level)}`}
      title={level === 'AA Large' ? 'Passes AA for Large Text & UI (≥ 3:1)' : undefined}
    >
      {passing ? (
        <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        <X className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span>{label}</span>
    </span>
  );
}

interface ColorInputCardProps {
  title: string;
  color: string;
  inputValue: string;
  error: string | null;
  locked: boolean;
  onToggleLock: () => void;
  onPickerChange: (hex: string) => void;
  onTextChange: (raw: string) => void;
  onTextCommit: (raw: string) => void;
  onRgbChange: (rgb: RgbColor) => void;
}

function ColorInputCard({
  title,
  color,
  inputValue,
  error,
  locked,
  onToggleLock,
  onPickerChange,
  onTextChange,
  onTextCommit,
  onRgbChange,
}: ColorInputCardProps) {
  const baseId = useId();
  const pickerId = `${baseId}-picker`;
  const hexId = `${baseId}-hex`;
  const errorId = `${baseId}-error`;
  const rId = `${baseId}-r`;
  const gId = `${baseId}-g`;
  const bId = `${baseId}-b`;

  const rgb = useMemo(() => hexToRgb(color) ?? { r: 0, g: 0, b: 0 }, [color]);
  const hsl = useMemo(() => rgbToHsl(rgb), [rgb]);

  const channels: Array<{
    key: keyof RgbColor;
    label: string;
    id: string;
    value: number;
  }> = [
    { key: 'r', label: 'R', id: rId, value: rgb.r },
    { key: 'g', label: 'G', id: gId, value: rgb.g },
    { key: 'b', label: 'B', id: bId, value: rgb.b },
  ];

  return (
    <div className="min-w-0 space-y-3 border-[3px] border-nb-ink bg-nb-bg p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-extrabold uppercase tracking-wider text-nb-ink">
          {title}
        </span>
        <button
          type="button"
          onClick={onToggleLock}
          aria-pressed={locked}
          aria-label={locked ? `Unlock ${title.toLowerCase()}` : `Lock ${title.toLowerCase()}`}
          className={`inline-flex cursor-pointer items-center gap-1 border-2 border-nb-ink px-2 py-0.5 text-xs font-extrabold transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent ${
            locked
              ? 'bg-nb-accent text-black'
              : 'bg-nb-surface text-nb-ink hover:bg-nb-accent hover:text-black'
          }`}
        >
          {locked ? (
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <Unlock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{locked ? 'Locked' : 'Lock'}</span>
        </button>
      </div>

      <div className="flex items-stretch gap-2.5">
        <label
          htmlFor={pickerId}
          className="relative flex h-11 w-12 shrink-0 cursor-pointer items-center justify-center overflow-hidden border-[3px] border-nb-ink transition-colors duration-300 focus-within:outline-[3px] focus-within:outline-offset-2 focus-within:outline-nb-accent motion-reduce:transition-none"
          style={{ backgroundColor: color }}
        >
          <span className="sr-only">{title} color picker</span>
          <input
            id={pickerId}
            type="color"
            value={color}
            onChange={(e) => onPickerChange(e.target.value)}
            className="h-full w-full cursor-pointer opacity-0"
          />
        </label>

        <div className="min-w-0 flex-1">
          <label htmlFor={hexId} className="sr-only">
            {title} HEX value
          </label>
          <input
            id={hexId}
            type="text"
            value={inputValue}
            onChange={(e) => onTextChange(e.target.value)}
            onBlur={(e) => onTextCommit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                onTextCommit(e.currentTarget.value);
              }
            }}
            spellCheck={false}
            autoComplete="off"
            placeholder="#1A1A2E"
            aria-invalid={error ? 'true' : 'false'}
            aria-describedby={error ? errorId : undefined}
            className="nb-input h-11 w-full font-mono text-sm uppercase"
          />
        </div>
      </div>

      {error && (
        <p
          id={errorId}
          role="alert"
          className="border-2 border-nb-ink bg-rose-700 px-2.5 py-1 text-xs font-bold text-white dark:bg-rose-400 dark:text-black"
        >
          {error}
        </p>
      )}

      <div className="space-y-2">
        {channels.map((ch) => (
          <div key={ch.key} className="flex items-center gap-2.5">
            <label
              htmlFor={ch.id}
              className="w-4 shrink-0 font-mono text-xs font-extrabold text-nb-ink"
            >
              {ch.label}
            </label>
            <input
              id={ch.id}
              type="range"
              min={0}
              max={255}
              value={ch.value}
              aria-label={`${title} ${ch.label} channel`}
              onChange={(e) =>
                onRgbChange({
                  ...rgb,
                  [ch.key]: Number(e.target.value),
                })
              }
              className="h-2 min-w-0 flex-1 cursor-pointer accent-nb-accent focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
            />
            <span className="w-8 shrink-0 text-right font-mono text-xs font-bold tabular-nums text-nb-ink">
              {ch.value}
            </span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-1.5 border-t-2 border-nb-ink pt-2 font-mono text-[11px] font-bold text-nb-muted">
        <span className="border border-nb-ink bg-nb-surface px-1.5 py-0.5 text-nb-ink">
          {color}
        </span>
        <span className="border border-nb-ink bg-nb-surface px-1.5 py-0.5 text-nb-ink">
          {formatRgb(rgb)}
        </span>
        <span className="border border-nb-ink bg-nb-surface px-1.5 py-0.5 text-nb-ink">
          {formatHsl(hsl)}
        </span>
      </div>
    </div>
  );
}

export default function ContrastCheckerDesignTool() {
  const toolMeta = getDesignTool(TOOL_ID) ?? {
    id: TOOL_ID,
    name: 'Contrast Checker',
    description:
      'Check WCAG AA/AAA contrast ratios, randomize HSL harmony palettes, and auto-fix failing color pairs live.',
    category: 'Color' as const,
  };

  const showToast = useDesignToast();
  const [initial] = useState(loadInitialState);
  const [fg, setFg] = useState<string>(initial.fg);
  const [bg, setBg] = useState<string>(initial.bg);
  const [fgInput, setFgInput] = useState<string>(initial.fg);
  const [bgInput, setBgInput] = useState<string>(initial.bg);
  const [fgError, setFgError] = useState<string | null>(null);
  const [bgError, setBgError] = useState<string | null>(null);
  const [lockedFg, setLockedFg] = useState<boolean>(initial.lockedFg);
  const [lockedBg, setLockedBg] = useState<boolean>(initial.lockedBg);
  const [paletteBaseHsl, setPaletteBaseHsl] = useState<HslColor>(initial.paletteBaseHsl);
  const [lastMode, setLastMode] = useState<RandomMode | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [fixSuggestion, setFixSuggestion] = useState<PassingColorSuggestion | null>(null);
  const [copiedSwatchId, setCopiedSwatchId] = useState<string | null>(null);
  const [sampleInput, setSampleInput] = useState('Accessible label & input');

  const swatchCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sampleInputId = useId();

  const debouncedFgValidate = useMemo(
    () =>
      debounce((raw: string) => {
        const normalized = normalizeHex(raw);
        if (normalized) {
          setFg(normalized);
          setFgError(null);
          setFixSuggestion(null);
        } else {
          setFgError('Invalid HEX. Use #RGB or #RRGGBB (e.g. #1A1A2E).');
        }
      }, HEX_DEBOUNCE_MS),
    [],
  );

  const debouncedBgValidate = useMemo(
    () =>
      debounce((raw: string) => {
        const normalized = normalizeHex(raw);
        if (normalized) {
          setBg(normalized);
          setBgError(null);
          setFixSuggestion(null);
        } else {
          setBgError('Invalid HEX. Use #RGB or #RRGGBB (e.g. #F5F5F5).');
        }
      }, HEX_DEBOUNCE_MS),
    [],
  );

  const cancelPendingDebounces = useCallback(() => {
    debouncedFgValidate.cancel();
    debouncedBgValidate.cancel();
  }, [debouncedBgValidate, debouncedFgValidate]);

  useEffect(() => {
    return () => {
      cancelPendingDebounces();
      if (swatchCopyTimerRef.current) clearTimeout(swatchCopyTimerRef.current);
    };
  }, [cancelPendingDebounces]);

  // Persist last-used settings and sync shareable URL query string
  useEffect(() => {
    writeToolSettings<SavedContrastSettings>(TOOL_ID, {
      fg,
      bg,
      lockedFg,
      lockedBg,
      paletteBaseHsl,
    });
  }, [fg, bg, lockedFg, lockedBg, paletteBaseHsl]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('fg', fg.slice(1).toLowerCase());
    url.searchParams.set('bg', bg.slice(1).toLowerCase());
    window.history.replaceState(null, '', `${url.pathname}?${url.searchParams.toString()}${url.hash}`);
  }, [fg, bg]);

  const applyFgImmediate = useCallback(
    (nextHex: string) => {
      const normalized = normalizeHex(nextHex);
      if (!normalized) return;
      debouncedFgValidate.cancel();
      setFg(normalized);
      setFgInput(normalized);
      setFgError(null);
      setFixSuggestion(null);
    },
    [debouncedFgValidate],
  );

  const applyBgImmediate = useCallback(
    (nextHex: string) => {
      const normalized = normalizeHex(nextHex);
      if (!normalized) return;
      debouncedBgValidate.cancel();
      setBg(normalized);
      setBgInput(normalized);
      setBgError(null);
      setFixSuggestion(null);
    },
    [debouncedBgValidate],
  );

  const handleFgTextChange = (raw: string) => {
    setFgInput(raw);
    debouncedFgValidate(raw);
  };

  const handleFgTextCommit = (raw: string) => {
    debouncedFgValidate.cancel();
    const normalized = normalizeHex(raw);
    if (normalized) {
      setFg(normalized);
      setFgInput(normalized);
      setFgError(null);
      setFixSuggestion(null);
    } else {
      setFgError('Invalid HEX. Use #RGB or #RRGGBB (e.g. #1A1A2E).');
    }
  };

  const handleBgTextChange = (raw: string) => {
    setBgInput(raw);
    debouncedBgValidate(raw);
  };

  const handleBgTextCommit = (raw: string) => {
    debouncedBgValidate.cancel();
    const normalized = normalizeHex(raw);
    if (normalized) {
      setBg(normalized);
      setBgInput(normalized);
      setBgError(null);
      setFixSuggestion(null);
    } else {
      setBgError('Invalid HEX. Use #RGB or #RRGGBB (e.g. #F5F5F5).');
    }
  };

  const bothLocked = lockedFg && lockedBg;

  const handleRandomize = useCallback(() => {
    if (lockedFg && lockedBg) return;
    cancelPendingDebounces();
    const result = randomColorPair({
      lockedFg: lockedFg ? fg : null,
      lockedBg: lockedBg ? bg : null,
    });
    const nextRatio = contrastRatio(result.fg, result.bg);

    setFg(result.fg);
    setBg(result.bg);
    setFgInput(result.fg);
    setBgInput(result.bg);
    setFgError(null);
    setBgError(null);
    setPaletteBaseHsl(result.baseHsl);
    setLastMode(result.mode);
    setFixSuggestion(null);
    setHistory((prev) =>
      [
        {
          id: createHistoryId(),
          fg: result.fg,
          bg: result.bg,
          baseHsl: result.baseHsl,
          mode: result.mode,
          ratio: nextRatio,
        },
        ...prev,
      ].slice(0, MAX_HISTORY),
    );
  }, [bg, cancelPendingDebounces, fg, lockedBg, lockedFg]);

  const handleSwap = useCallback(() => {
    cancelPendingDebounces();
    setFg(bg);
    setBg(fg);
    setFgInput(bg);
    setBgInput(fg);
    setFgError(null);
    setBgError(null);
    setFixSuggestion(null);
  }, [bg, cancelPendingDebounces, fg]);

  const handleRestoreHistory = (entry: HistoryEntry) => {
    cancelPendingDebounces();
    setFg(entry.fg);
    setBg(entry.bg);
    setFgInput(entry.fg);
    setBgInput(entry.bg);
    setFgError(null);
    setBgError(null);
    setPaletteBaseHsl(entry.baseHsl);
    setLastMode(entry.mode);
    setFixSuggestion(null);
  };

  // Global keyboard shortcuts: R = Random, S = Swap (ignored while typing or in dialogs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          target.isContentEditable
        ) {
          return;
        }
      }
      if (document.querySelector('[role="dialog"]')) return;

      const key = e.key.toLowerCase();
      if (key === 'r') {
        e.preventDefault();
        handleRandomize();
      } else if (key === 's') {
        e.preventDefault();
        handleSwap();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRandomize, handleSwap]);

  const ratio = useMemo(() => contrastRatio(fg, bg), [fg, bg]);
  const wcag = useMemo(() => getWcagResults(ratio), [ratio]);
  const palette = useMemo(() => generatePalette(paletteBaseHsl), [paletteBaseHsl]);
  const cssVariables = useMemo(() => buildCssVariables(fg, bg), [fg, bg]);
  const cssSnippet = useMemo(() => buildCssSnippet(fg, bg), [fg, bg]);

  const handleCopySwatch = async (swatchId: string, hex: string) => {
    const ok = await copyText(hex);
    if (!ok) return;
    setCopiedSwatchId(swatchId);
    showToast(`Copied ${hex}`);
    if (swatchCopyTimerRef.current) clearTimeout(swatchCopyTimerRef.current);
    swatchCopyTimerRef.current = setTimeout(() => {
      setCopiedSwatchId(null);
    }, 1500);
  };

  const outputActions: ToolOutputAction[] = [
    {
      id: 'copy-css-vars',
      label: 'Copy CSS variables',
      kind: 'copy',
      getValue: () => cssVariables,
      toastMessage: 'Copied CSS variables',
    },
    {
      id: 'copy-css-snippet',
      label: 'Copy CSS snippet',
      kind: 'copy',
      getValue: () => cssSnippet,
      toastMessage: 'Copied CSS snippet',
    },
    {
      id: 'copy-share-url',
      label: 'Copy shareable URL',
      kind: 'copy',
      getValue: () =>
        typeof window !== 'undefined'
          ? `${window.location.origin}${window.location.pathname}?fg=${fg.slice(1).toLowerCase()}&bg=${bg.slice(1).toLowerCase()}`
          : `?fg=${fg.slice(1).toLowerCase()}&bg=${bg.slice(1).toLowerCase()}`,
      toastMessage: 'Copied shareable URL',
    },
    {
      id: 'download-css',
      label: 'Download CSS',
      kind: 'download',
      getValue: () => `${cssVariables}\n\n.contrast-sample {\n  ${cssSnippet.replace('\n', '\n  ')}\n}\n`,
      filename: 'contrast-colors.css',
      mimeType: 'text/css;charset=utf-8',
      toastMessage: 'Downloaded contrast-colors.css',
    },
  ];

  const wcagChecks = [
    { label: 'Normal text AA', threshold: '≥ 4.5 : 1', pass: wcag.normalAA },
    { label: 'Normal text AAA', threshold: '≥ 7.0 : 1', pass: wcag.normalAAA },
    { label: 'Large text AA', threshold: '≥ 3.0 : 1', pass: wcag.largeAA },
    { label: 'Large text AAA', threshold: '≥ 4.5 : 1', pass: wcag.largeAAA },
    { label: 'UI components / graphics AA', threshold: '≥ 3.0 : 1', pass: wcag.uiAA },
  ];

  const liveAnnouncement = `Contrast ratio ${ratio.toFixed(2)} to 1 (${wcag.bestBadge}). Normal text AA ${wcag.normalAA ? 'pass' : 'fail'}, AAA ${wcag.normalAAA ? 'pass' : 'fail'}. Large text AA ${wcag.largeAA ? 'pass' : 'fail'}, AAA ${wcag.largeAAA ? 'pass' : 'fail'}. UI components AA ${wcag.uiAA ? 'pass' : 'fail'}.`;

  const headerActions = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={handleRandomize}
          disabled={bothLocked}
          title={
            bothLocked
              ? 'Unlock foreground or background to randomize'
              : 'Generate random colors and palette (R)'
          }
          aria-label={
            bothLocked
              ? 'Unlock foreground or background to randomize'
              : 'Randomize colors and palette'
          }
          className="nb-btn nb-btn-primary text-sm"
        >
          <Shuffle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Random</span>
          <kbd className="border-2 border-black bg-white/85 px-1.5 py-0.5 font-mono text-[11px] font-black leading-none text-black">
            R
          </kbd>
        </button>

        <button
          type="button"
          onClick={handleSwap}
          title="Swap foreground and background (S)"
          aria-label="Swap foreground and background colors"
          className="nb-btn nb-btn-secondary text-sm"
        >
          <ArrowLeftRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Swap</span>
          <kbd className="border-2 border-nb-ink bg-nb-bg px-1.5 py-0.5 font-mono text-[11px] font-black leading-none text-nb-ink">
            S
          </kbd>
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {lastMode && (
          <span className="nb-tag font-mono text-[11px] uppercase">
            Mode: {MODE_LABELS[lastMode]}
          </span>
        )}
        {bothLocked && (
          <span className="nb-tag font-mono text-[11px]">
            Both locked — unlock one to randomize
          </span>
        )}
      </div>
    </div>
  );

  const inputsPanel = (
    <>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveAnnouncement}
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-4">
        <ColorInputCard
          title="Foreground (Text)"
          color={fg}
          inputValue={fgInput}
          error={fgError}
          locked={lockedFg}
          onToggleLock={() => setLockedFg((prev) => !prev)}
          onPickerChange={applyFgImmediate}
          onTextChange={handleFgTextChange}
          onTextCommit={handleFgTextCommit}
          onRgbChange={(nextRgb) => applyFgImmediate(rgbToHex(nextRgb))}
        />

        <ColorInputCard
          title="Background"
          color={bg}
          inputValue={bgInput}
          error={bgError}
          locked={lockedBg}
          onToggleLock={() => setLockedBg((prev) => !prev)}
          onPickerChange={applyBgImmediate}
          onTextChange={handleBgTextChange}
          onTextCommit={handleBgTextCommit}
          onRgbChange={(nextRgb) => applyBgImmediate(rgbToHex(nextRgb))}
        />
      </div>

      <section
        aria-label="WCAG contrast results"
        className="min-w-0 space-y-4 border-[3px] border-nb-ink bg-nb-bg p-4"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-2 border-nb-ink pb-3">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-wider text-nb-muted">
              Contrast Ratio
            </p>
            <p className="font-mono text-4xl font-black tracking-tight text-nb-ink sm:text-5xl">
              {formatContrastRatio(ratio)}
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 font-mono text-sm font-black uppercase ${badgeClassForLevel(wcag.bestBadge)}`}
          >
            {wcag.bestBadge !== 'Fail' ? (
              <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <X className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{wcag.bestBadge}</span>
          </span>
        </div>

        <ul className="space-y-2">
          {wcagChecks.map((check) => (
            <li
              key={check.label}
              className="flex flex-wrap items-center justify-between gap-2 border-2 border-nb-ink bg-nb-surface px-3 py-2 text-xs"
            >
              <div className="min-w-0">
                <span className="font-extrabold text-nb-ink">{check.label}</span>
                <span className="ml-2 font-mono font-bold text-nb-muted">
                  ({check.threshold})
                </span>
              </div>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 font-mono text-[11px] font-black uppercase ${
                  check.pass
                    ? 'border-2 border-nb-ink bg-emerald-700 text-white dark:bg-emerald-400 dark:text-black'
                    : 'border-2 border-nb-ink bg-rose-700 text-white dark:bg-rose-400 dark:text-black'
                }`}
              >
                {check.pass ? (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>{check.pass ? 'PASS' : 'FAIL'}</span>
              </span>
            </li>
          ))}
        </ul>

        {!wcag.normalAA && (
          <div className="nb-alert-warn space-y-3 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-bold text-nb-ink">
                Fails WCAG AA normal text (4.5 : 1). Adjust foreground lightness while preserving
                hue?
              </p>
              {!fixSuggestion && (
                <button
                  type="button"
                  onClick={() => setFixSuggestion(findPassingColor(fg, bg, 4.5))}
                  className="nb-btn nb-btn-primary !px-3 !py-1.5 text-xs"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Fix it</span>
                </button>
              )}
            </div>

            {fixSuggestion && (
              <div className="space-y-2.5 border-t-2 border-nb-ink pt-2.5">
                <div className="flex flex-wrap items-center gap-3">
                  <div
                    className="flex h-10 w-16 shrink-0 items-center justify-center border-2 border-nb-ink font-mono text-sm font-black"
                    style={{ backgroundColor: bg, color: fixSuggestion.hex }}
                  >
                    Aa
                  </div>
                  <div className="min-w-0 flex-1 text-xs">
                    <p className="font-extrabold text-nb-ink">
                      Suggested foreground:{' '}
                      <span className="font-mono">{fixSuggestion.hex}</span>
                    </p>
                    <p className="font-mono font-bold text-nb-muted">
                      New ratio: {formatContrastRatio(fixSuggestion.ratio)} (
                      {getWcagResults(fixSuggestion.ratio).bestBadge})
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      applyFgImmediate(fixSuggestion.hex);
                      showToast(`Applied ${fixSuggestion.hex}`);
                    }}
                    className="nb-btn nb-btn-primary !px-3 !py-1.5 text-xs"
                  >
                    <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Apply suggested color</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFixSuggestion(null)}
                    className="nb-btn nb-btn-secondary !px-3 !py-1.5 text-xs"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </>
  );

  const previewPanel = (
    <section aria-label="Live contrast preview" className="min-w-0 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-extrabold uppercase tracking-wider text-nb-ink">
          Live Preview
        </h2>
        <span className="font-mono text-[11px] font-bold text-nb-muted">
          {fg} on {bg}
        </span>
      </div>

      <div
        className="min-w-0 space-y-4 border-[3px] border-nb-ink p-5 shadow-[4px_4px_0_0_var(--nb-ink)] transition-colors duration-300 motion-reduce:transition-none sm:p-6"
        style={{ backgroundColor: bg, color: fg }}
      >
        <div className="space-y-1.5">
          <p className="font-mono text-xs font-bold uppercase tracking-wider opacity-90">
            Large Heading (24px Bold)
          </p>
          <h3 className="text-2xl font-black leading-tight tracking-tight sm:text-3xl">
            Readable contrast builds inclusive interfaces.
          </h3>
        </div>

        <p className="text-[15px] font-medium leading-relaxed">
          Normal body copy (15px) requires at least a 4.5 : 1 contrast ratio for WCAG AA
          compliance and 7.0 : 1 for AAA. Test headings, links, and interactive controls side by
          side as you explore pairs.
        </p>

        <p className="text-xs font-semibold leading-relaxed">
          Small caption text (12px): Subtle labels, timestamps, and footnotes still need clear
          visual contrast so every reader can scan effortlessly.
        </p>

        <div className="space-y-3 pt-1">
          <div className="space-y-1.5">
            <label
              htmlFor={sampleInputId}
              className="block text-xs font-extrabold uppercase tracking-wide"
            >
              Sample Input Field
            </label>
            <input
              id={sampleInputId}
              type="text"
              value={sampleInput}
              onChange={(e) => setSampleInput(e.target.value)}
              className="w-full min-w-0 border-[3px] px-3 py-2 text-sm font-bold outline-none transition-colors duration-300 focus-visible:outline-[3px] focus-visible:outline-offset-2 motion-reduce:transition-none"
              style={{
                backgroundColor: bg,
                color: fg,
                borderColor: fg,
              }}
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="cursor-pointer border-[3px] px-4 py-2 text-sm font-extrabold transition-colors duration-300 focus-visible:outline-[3px] focus-visible:outline-offset-2 motion-reduce:transition-none"
              style={{
                backgroundColor: fg,
                color: bg,
                borderColor: fg,
              }}
            >
              Primary Action
            </button>
            <button
              type="button"
              className="cursor-pointer border-[3px] px-4 py-2 text-sm font-extrabold transition-colors duration-300 focus-visible:outline-[3px] focus-visible:outline-offset-2 motion-reduce:transition-none"
              style={{
                backgroundColor: 'transparent',
                color: fg,
                borderColor: fg,
              }}
            >
              Outline Button
            </button>
          </div>
        </div>
      </div>
    </section>
  );

  const outputPanel = (
    <CssCodeBlock title="CSS Variables" code={cssVariables} />
  );

  const extraSections = (
    <>
      {/* Generated Color Palette */}
      <section
        aria-label="Generated color palette"
        className="min-w-0 space-y-3 border-t-[3px] border-nb-ink pt-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 shrink-0 text-nb-ink" aria-hidden="true" />
            <h2 className="text-sm font-black uppercase tracking-wider text-nb-ink">
              Generated Palette
            </h2>
            <span className="nb-tag font-mono text-[11px]">
              Base {formatHsl(paletteBaseHsl)}
            </span>
          </div>
          <p className="text-xs font-semibold text-nb-muted">
            Click swatch = text • Shift+Click = background
          </p>
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {palette.map((swatch) => {
            const ink = getReadableInk(swatch.hex);
            const vsBgRatio = contrastRatio(swatch.hex, bg);
            const vsFgRatio = contrastRatio(swatch.hex, fg);
            const vsBgWcag = getWcagResults(vsBgRatio);
            const vsFgWcag = getWcagResults(vsFgRatio);

            return (
              <div
                key={swatch.id}
                className="flex min-w-0 flex-col overflow-hidden border-[3px] border-nb-ink bg-nb-surface shadow-[3px_3px_0_0_var(--nb-ink)]"
              >
                <div
                  className="flex items-start justify-between gap-2 border-b-[3px] border-nb-ink p-3 transition-colors duration-300 motion-reduce:transition-none"
                  style={{ backgroundColor: swatch.hex, color: ink }}
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      if (e.shiftKey) {
                        applyBgImmediate(swatch.hex);
                      } else {
                        applyFgImmediate(swatch.hex);
                      }
                    }}
                    title="Click to apply as foreground text, Shift+Click to apply as background"
                    className="min-w-0 flex-1 cursor-pointer text-left focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
                  >
                    <span className="block text-[11px] font-extrabold uppercase tracking-wider opacity-90">
                      {swatch.label}
                    </span>
                    <span className="block font-mono text-base font-black">{swatch.hex}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopySwatch(swatch.id, swatch.hex)}
                    aria-label={`Copy ${swatch.label} hex ${swatch.hex}`}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 border-2 px-2 py-1 font-mono text-[11px] font-extrabold transition-opacity hover:opacity-85 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
                    style={{
                      borderColor: ink,
                      color: ink,
                      backgroundColor: 'transparent',
                    }}
                  >
                    {copiedSwatchId === swatch.id ? (
                      <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3 w-3 shrink-0" aria-hidden="true" />
                    )}
                    <span>{copiedSwatchId === swatch.id ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>

                <div className="flex flex-1 flex-col justify-between gap-2.5 p-3">
                  <div className="space-y-1.5 font-mono text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-nb-muted">
                        vs BG:{' '}
                        <strong className="text-nb-ink">{vsBgRatio.toFixed(2)}:1</strong>
                      </span>
                      <CompactWcagBadge level={vsBgWcag.bestBadge} />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-nb-muted">
                        vs FG:{' '}
                        <strong className="text-nb-ink">{vsFgRatio.toFixed(2)}:1</strong>
                      </span>
                      <CompactWcagBadge level={vsFgWcag.bestBadge} />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => applyFgImmediate(swatch.hex)}
                      className="cursor-pointer border-2 border-nb-ink bg-nb-bg px-2 py-1 text-[11px] font-extrabold text-nb-ink transition-colors hover:bg-nb-accent hover:text-black focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
                    >
                      Use as text
                    </button>
                    <button
                      type="button"
                      onClick={() => applyBgImmediate(swatch.hex)}
                      className="cursor-pointer border-2 border-nb-ink bg-nb-bg px-2 py-1 text-[11px] font-extrabold text-nb-ink transition-colors hover:bg-nb-accent hover:text-black focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
                    >
                      Use as background
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Random History Strip (Last 10) */}
      <section
        aria-label="Recent random color history"
        className="min-w-0 space-y-2.5 border-t-[3px] border-nb-ink pt-5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 shrink-0 text-nb-ink" aria-hidden="true" />
            <h2 className="text-sm font-black uppercase tracking-wider text-nb-ink">
              Random History
            </h2>
            <span className="font-mono text-xs font-bold text-nb-muted">
              ({history.length}/{MAX_HISTORY})
            </span>
          </div>
          {history.length > 0 && (
            <span className="text-xs font-semibold text-nb-muted">
              Click any pair to restore
            </span>
          )}
        </div>

        {history.length === 0 ? (
          <p className="border-2 border-dashed border-nb-ink bg-nb-bg px-3.5 py-3 text-xs font-semibold text-nb-muted">
            Click <strong>Random</strong> (or press{' '}
            <kbd className="border border-nb-ink bg-nb-surface px-1 font-mono text-nb-ink">R</kbd>
            ) to generate random pairs and palettes — your last 10 results appear here.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {history.map((entry) => {
              const entryLevel = getWcagResults(entry.ratio).bestBadge;
              return (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => handleRestoreHistory(entry)}
                  aria-label={`Restore foreground ${entry.fg} on background ${entry.bg}, contrast ${entry.ratio.toFixed(2)} to 1 (${entryLevel})`}
                  className="inline-flex cursor-pointer items-center gap-2 border-2 border-nb-ink bg-nb-bg p-1.5 pr-2.5 text-left transition-transform hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-[3px_3px_0_0_var(--nb-ink)] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
                >
                  <span
                    className="flex h-7 w-9 shrink-0 items-center justify-center border-2 border-nb-ink font-mono text-xs font-black"
                    style={{ backgroundColor: entry.bg, color: entry.fg }}
                  >
                    Aa
                  </span>
                  <span className="font-mono text-[11px] font-extrabold text-nb-ink">
                    {entry.ratio.toFixed(1)}:1
                  </span>
                  <CompactWcagBadge level={entryLevel} />
                </button>
              );
            })}
          </div>
        )}
      </section>
    </>
  );

  return (
    <ToolLayout
      tool={toolMeta}
      headerActions={headerActions}
      inputs={inputsPanel}
      preview={previewPanel}
      output={outputPanel}
      outputActions={outputActions}
      extraSections={extraSections}
    />
  );
}
