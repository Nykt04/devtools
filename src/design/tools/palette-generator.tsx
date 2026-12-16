'use client';

import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { Check, Copy, Shuffle } from 'lucide-react';
import { CssCodeBlock } from '@/components/design/CssCodeBlock';
import {
  ToolLayout,
  useDesignToast,
  type ToolOutputAction,
} from '@/components/design/ToolLayout';
import { getDesignTool } from '@/design/registry';
import {
  buildPaletteCssVariables,
  generateHarmonyPalettes,
  type HarmonySwatch,
  type PaletteHarmony,
} from '@/lib/design/color-tools';
import { readToolSettings, writeToolSettings } from '@/lib/design/storage';
import {
  copyText,
  debounce,
  formatHsl,
  getReadableInk,
  hslToRgb,
  normalizeHex,
  rgbToHex,
} from '@/lib/design/utils';

const TOOL_ID = 'palette-generator';
const DEFAULT_BASE = '#2563EB';
const DEBOUNCE_MS = 180;

const HARMONIES: ReadonlyArray<{ id: PaletteHarmony; label: string; hint: string }> = [
  { id: 'complementary', label: 'Complementary', hint: 'Opposite hue (+180°) with tints & shades' },
  { id: 'analogous', label: 'Analogous', hint: 'Neighboring hues (-30° to +30°)' },
  { id: 'triadic', label: 'Triadic', hint: 'Evenly spaced hues (+120°, +240°) + neutral' },
  { id: 'monochromatic', label: 'Monochromatic', hint: 'Five lightness stops from one hue' },
];

interface SavedPaletteSettings {
  baseHex: string;
  harmony: PaletteHarmony;
}

function loadInitialSettings(): SavedPaletteSettings {
  const saved = readToolSettings<SavedPaletteSettings>(TOOL_ID);
  const parsedHex = saved?.baseHex ? normalizeHex(saved.baseHex) : null;
  const validHarmony = HARMONIES.some((h) => h.id === saved?.harmony)
    ? (saved?.harmony as PaletteHarmony)
    : 'complementary';
  return {
    baseHex: parsedHex ?? DEFAULT_BASE,
    harmony: validHarmony,
  };
}

export default function PaletteGeneratorTool() {
  const toolMeta = getDesignTool(TOOL_ID) ?? {
    id: TOOL_ID,
    name: 'Palette Generator',
    description:
      'Generate complementary, analogous, triadic, and monochromatic palettes from any base color and export CSS variables.',
    category: 'Color' as const,
  };

  const showToast = useDesignToast();
  const [initial] = useState(loadInitialSettings);
  const [baseHex, setBaseHex] = useState<string>(initial.baseHex);
  const [hexInput, setHexInput] = useState<string>(initial.baseHex);
  const [hexError, setHexError] = useState<string | null>(null);
  const [harmony, setHarmony] = useState<PaletteHarmony>(initial.harmony);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const pickerId = useId();
  const hexId = useId();
  const errorId = useId();

  const debouncedValidate = useMemo(
    () =>
      debounce((raw: string) => {
        const parsed = normalizeHex(raw);
        if (parsed) {
          setBaseHex(parsed);
          setHexError(null);
        } else {
          setHexError('Invalid HEX — use #RGB or #RRGGBB (e.g. #2563EB).');
        }
      }, DEBOUNCE_MS),
    [],
  );

  useEffect(() => () => debouncedValidate.cancel(), [debouncedValidate]);

  useEffect(() => {
    writeToolSettings<SavedPaletteSettings>(TOOL_ID, { baseHex, harmony });
  }, [baseHex, harmony]);

  const applyBaseImmediate = useCallback(
    (nextHex: string) => {
      const normalized = normalizeHex(nextHex);
      if (!normalized) return;
      debouncedValidate.cancel();
      setBaseHex(normalized);
      setHexInput(normalized);
      setHexError(null);
    },
    [debouncedValidate],
  );

  const handleRandomBase = () => {
    const h = Math.floor(Math.random() * 360);
    const s = 45 + Math.floor(Math.random() * 45);
    const l = 38 + Math.floor(Math.random() * 24);
    applyBaseImmediate(rgbToHex(hslToRgb({ h, s, l })));
  };

  const palettes = useMemo(() => generateHarmonyPalettes(baseHex)!, [baseHex]);
  const activeSwatches = palettes[harmony];

  const cssVariables = useMemo(
    () => buildPaletteCssVariables(harmony, activeSwatches),
    [activeSwatches, harmony],
  );

  const allCssVariables = useMemo(() => {
    const lines = HARMONIES.flatMap((h) => [
      `  /* ${h.label} */`,
      ...palettes[h.id].map(
        (swatch, idx) => `  --${h.id}-${idx + 1}: ${swatch.hex};`,
      ),
    ]);
    return `:root {\n${lines.join('\n')}\n}`;
  }, [palettes]);

  const handleCopySwatch = async (swatch: HarmonySwatch) => {
    const ok = await copyText(swatch.hex);
    if (!ok) return;
    setCopiedId(swatch.id);
    showToast(`Copied ${swatch.hex} (${swatch.label})`);
    setTimeout(() => setCopiedId(null), 1400);
  };

  const outputActions: ToolOutputAction[] = [
    {
      id: 'copy-active-css',
      label: `Copy ${harmony} CSS`,
      kind: 'copy',
      getValue: () => cssVariables,
      toastMessage: `Copied ${harmony} CSS variables`,
    },
    {
      id: 'copy-all-css',
      label: 'Copy all 4 palettes CSS',
      kind: 'copy',
      getValue: () => allCssVariables,
      toastMessage: 'Copied all 4 harmony palettes',
    },
    {
      id: 'copy-json',
      label: 'Copy JSON',
      kind: 'copy',
      getValue: () =>
        JSON.stringify(
          Object.fromEntries(
            HARMONIES.map((h) => [h.id, palettes[h.id].map((s) => s.hex)]),
          ),
          null,
          2,
        ),
      toastMessage: 'Copied palette JSON',
    },
    {
      id: 'download-css',
      label: 'Download CSS',
      kind: 'download',
      getValue: () => `${allCssVariables}\n`,
      filename: `palette-${baseHex.slice(1).toLowerCase()}.css`,
      mimeType: 'text/css;charset=utf-8',
    },
  ];

  const headerActions = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" onClick={handleRandomBase} className="nb-btn nb-btn-primary text-sm">
        <Shuffle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Random Base Color</span>
      </button>
      <span className="text-xs font-bold text-nb-muted">Click any swatch to copy its HEX</span>
    </div>
  );

  const inputs = (
    <div className="space-y-4">
      <div className="space-y-3 border-[3px] border-nb-ink bg-nb-bg p-3.5">
        <span className="block text-xs font-extrabold uppercase tracking-wider text-nb-ink">
          Base Color
        </span>
        <div className="flex items-stretch gap-2.5">
          <label
            htmlFor={pickerId}
            className="relative flex h-11 w-12 shrink-0 cursor-pointer items-center justify-center overflow-hidden border-[3px] border-nb-ink transition-colors duration-200 focus-within:outline-[3px] focus-within:outline-offset-2 focus-within:outline-nb-accent"
            style={{ backgroundColor: baseHex }}
          >
            <span className="sr-only">Pick base color</span>
            <input
              id={pickerId}
              type="color"
              value={baseHex}
              onChange={(e) => applyBaseImmediate(e.target.value)}
              className="h-full w-full cursor-pointer opacity-0"
            />
          </label>
          <div className="min-w-0 flex-1">
            <label htmlFor={hexId} className="sr-only">
              Base color HEX
            </label>
            <input
              id={hexId}
              type="text"
              value={hexInput}
              onChange={(e) => {
                setHexInput(e.target.value);
                debouncedValidate(e.target.value);
              }}
              onBlur={(e) => {
                debouncedValidate.cancel();
                const parsed = normalizeHex(e.target.value);
                if (parsed) applyBaseImmediate(parsed);
                else setHexError('Invalid HEX — use #RGB or #RRGGBB.');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  debouncedValidate.cancel();
                  const parsed = normalizeHex(e.currentTarget.value);
                  if (parsed) applyBaseImmediate(parsed);
                  else setHexError('Invalid HEX — use #RGB or #RRGGBB.');
                }
              }}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={hexError ? 'true' : 'false'}
              aria-describedby={hexError ? errorId : undefined}
              className="nb-input h-11 w-full font-mono text-sm uppercase"
            />
          </div>
        </div>
        {hexError && (
          <p
            id={errorId}
            role="alert"
            className="border-2 border-nb-ink bg-nb-destructive px-2.5 py-1 text-xs font-bold text-nb-destructive-ink"
          >
            {hexError}
          </p>
        )}
      </div>

      <div className="space-y-2 border-[3px] border-nb-ink bg-nb-bg p-3.5">
        <span className="block text-xs font-extrabold uppercase tracking-wider text-nb-ink">
          Active Harmony
        </span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="group" aria-label="Palette harmonies">
          {HARMONIES.map((item) => {
            const active = harmony === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setHarmony(item.id)}
                aria-pressed={active}
                className={`cursor-pointer border-2 border-nb-ink p-2.5 text-left transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent ${
                  active
                    ? 'bg-nb-accent text-nb-accent-ink shadow-[2px_2px_0_0_var(--nb-shadow)]'
                    : 'bg-nb-surface text-nb-ink hover:bg-nb-bg'
                }`}
              >
                <span className="block text-xs font-black uppercase">{item.label}</span>
                <span
                  className={`mt-0.5 block text-[11px] font-semibold ${
                    active ? 'text-nb-accent-ink/85' : 'text-nb-muted'
                  }`}
                >
                  {item.hint}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  const preview = (
    <section aria-label="Selected palette swatches" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-extrabold uppercase tracking-wider text-nb-ink">
          {HARMONIES.find((h) => h.id === harmony)?.label} Palette
        </h2>
        <span className="font-mono text-[11px] font-bold text-nb-muted">5 swatches</span>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-5">
        {activeSwatches.map((swatch) => {
          const ink = getReadableInk(swatch.hex);
          const isCopied = copiedId === swatch.id;
          return (
            <button
              key={swatch.id}
              type="button"
              onClick={() => void handleCopySwatch(swatch)}
              aria-label={`Copy ${swatch.label} ${swatch.hex}`}
              className="flex min-h-24 cursor-pointer flex-col justify-between border-[3px] border-nb-ink p-2.5 text-left shadow-[3px_3px_0_0_var(--nb-shadow)] transition-colors duration-300 hover:-translate-x-0.5 hover:-translate-y-0.5 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent motion-reduce:transition-none sm:min-h-36"
              style={{ backgroundColor: swatch.hex, color: ink }}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="text-[10px] font-extrabold uppercase opacity-90">
                  {swatch.label}
                </span>
                {isCopied ? (
                  <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Copy className="h-3 w-3 shrink-0 opacity-80" aria-hidden="true" />
                )}
              </div>
              <div>
                <span className="block font-mono text-xs font-black">{swatch.hex}</span>
                <span className="block font-mono text-[10px] font-bold opacity-85">
                  {formatHsl(swatch.hsl)}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );

  const extraSections = (
    <section
      aria-label="All harmony palettes overview"
      className="space-y-4 border-t-[3px] border-nb-ink pt-5"
    >
      <h2 className="text-sm font-black uppercase tracking-wider text-nb-ink">
        All Harmonies at a Glance
      </h2>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {HARMONIES.map((item) => (
          <div
            key={item.id}
            className="space-y-2 border-[3px] border-nb-ink bg-nb-bg p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-black uppercase text-nb-ink">{item.label}</span>
              <button
                type="button"
                onClick={() => setHarmony(item.id)}
                className="cursor-pointer font-mono text-[11px] font-extrabold text-nb-ink underline decoration-2 underline-offset-2 hover:text-nb-accent"
              >
                Export CSS
              </button>
            </div>
            <div className="grid grid-cols-5 border-2 border-nb-ink">
              {palettes[item.id].map((swatch) => {
                const ink = getReadableInk(swatch.hex);
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    onClick={() => void handleCopySwatch(swatch)}
                    title={`Copy ${swatch.hex}`}
                    aria-label={`Copy ${item.label} ${swatch.label} ${swatch.hex}`}
                    className="flex h-12 cursor-pointer items-end justify-center p-1 font-mono text-[9px] font-black transition-colors duration-300 motion-reduce:transition-none"
                    style={{ backgroundColor: swatch.hex, color: ink }}
                  >
                    <span className="truncate">{swatch.hex}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );

  return (
    <ToolLayout
      tool={toolMeta}
      headerActions={headerActions}
      inputs={inputs}
      preview={preview}
      output={<CssCodeBlock title={`${harmony} CSS Variables`} code={cssVariables} />}
      outputActions={outputActions}
      extraSections={extraSections}
    />
  );
}
