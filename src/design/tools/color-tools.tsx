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
  parseHslString,
  parseOklchString,
  parseRgbString,
} from '@/lib/design/color-tools';
import { readToolSettings, writeToolSettings } from '@/lib/design/storage';
import {
  contrastRatio,
  copyText,
  debounce,
  formatHsl,
  formatOklch,
  formatRgb,
  getReadableInk,
  getWcagResults,
  hexToRgb,
  hslToRgb,
  normalizeHex,
  oklchToRgb,
  rgbToHex,
  rgbToHsl,
  rgbToOklch,
} from '@/lib/design/utils';

const TOOL_ID = 'color-tools';
const DEFAULT_HEX = '#FF5500';
const DEBOUNCE_MS = 180;

type FormatField = 'hex' | 'rgb' | 'hsl' | 'oklch';

interface SavedColorToolsSettings {
  hex: string;
}

function deriveInputs(hex: string) {
  const rgb = hexToRgb(hex) ?? { r: 255, g: 85, b: 0 };
  const hsl = rgbToHsl(rgb);
  const oklch = rgbToOklch(rgb);
  return {
    hex,
    rgb: formatRgb(rgb),
    hsl: formatHsl(hsl),
    oklch: formatOklch(oklch),
  };
}

function loadInitialColor(): string {
  const saved = readToolSettings<SavedColorToolsSettings>(TOOL_ID);
  const parsed = saved?.hex ? normalizeHex(saved.hex) : null;
  return parsed ?? DEFAULT_HEX;
}

export default function ColorToolsPage() {
  const toolMeta = getDesignTool(TOOL_ID) ?? {
    id: TOOL_ID,
    name: 'Color Tools',
    description:
      'Pick and convert colors live between HEX, RGB, HSL, and OKLCH with one-click copy and tint/shade ramps.',
    category: 'Color' as const,
  };

  const showToast = useDesignToast();
  const [initialHex] = useState(loadInitialColor);
  const [hex, setHex] = useState<string>(initialHex);
  const [fields, setFields] = useState(() => deriveInputs(initialHex));
  const [errors, setErrors] = useState<Partial<Record<FormatField, string>>>({});
  const [copiedField, setCopiedField] = useState<FormatField | null>(null);

  const pickerId = useId();
  const hexId = useId();
  const rgbId = useId();
  const hslId = useId();
  const oklchId = useId();

  const applyResolvedHex = useCallback((nextHex: string, keepField?: FormatField) => {
    const normalized = normalizeHex(nextHex);
    if (!normalized) return;
    const derived = deriveInputs(normalized);
    setHex(normalized);
    setFields((prev) => (keepField ? { ...derived, [keepField]: prev[keepField] } : derived));
    setErrors({});
  }, []);

  const debouncedParsers = useMemo(
    () => ({
      hex: debounce((raw: string) => {
        const parsed = normalizeHex(raw);
        if (parsed) {
          applyResolvedHex(parsed, 'hex');
        } else {
          setErrors((prev) => ({
            ...prev,
            hex: 'Invalid HEX — use #RGB or #RRGGBB (e.g. #FF5500).',
          }));
        }
      }, DEBOUNCE_MS),
      rgb: debounce((raw: string) => {
        const parsed = parseRgbString(raw);
        if (parsed) {
          applyResolvedHex(rgbToHex(parsed), 'rgb');
        } else {
          setErrors((prev) => ({
            ...prev,
            rgb: 'Invalid RGB — use rgb(255, 85, 0) with 0–255 channels.',
          }));
        }
      }, DEBOUNCE_MS),
      hsl: debounce((raw: string) => {
        const parsed = parseHslString(raw);
        if (parsed) {
          applyResolvedHex(rgbToHex(hslToRgb(parsed)), 'hsl');
        } else {
          setErrors((prev) => ({
            ...prev,
            hsl: 'Invalid HSL — use hsl(20, 100%, 50%) with S/L in 0–100%.',
          }));
        }
      }, DEBOUNCE_MS),
      oklch: debounce((raw: string) => {
        const parsed = parseOklchString(raw);
        if (parsed) {
          applyResolvedHex(rgbToHex(oklchToRgb(parsed)), 'oklch');
        } else {
          setErrors((prev) => ({
            ...prev,
            oklch: 'Invalid OKLCH — use oklch(65.2% 0.214 36).',
          }));
        }
      }, DEBOUNCE_MS),
    }),
    [applyResolvedHex],
  );

  const cancelAllDebounces = useCallback(() => {
    debouncedParsers.hex.cancel();
    debouncedParsers.rgb.cancel();
    debouncedParsers.hsl.cancel();
    debouncedParsers.oklch.cancel();
  }, [debouncedParsers]);

  useEffect(() => cancelAllDebounces, [cancelAllDebounces]);

  useEffect(() => {
    writeToolSettings<SavedColorToolsSettings>(TOOL_ID, { hex });
  }, [hex]);

  const handleImmediateHex = (nextHex: string) => {
    cancelAllDebounces();
    applyResolvedHex(nextHex);
  };

  const handleFieldChange = (field: FormatField, raw: string) => {
    setFields((prev) => ({ ...prev, [field]: raw }));
    debouncedParsers[field](raw);
  };

  const handleFieldCommit = (field: FormatField, raw: string) => {
    debouncedParsers[field].cancel();
    if (field === 'hex') {
      const parsed = normalizeHex(raw);
      if (parsed) applyResolvedHex(parsed);
      else setErrors((prev) => ({ ...prev, hex: 'Invalid HEX — use #RGB or #RRGGBB.' }));
    } else if (field === 'rgb') {
      const parsed = parseRgbString(raw);
      if (parsed) applyResolvedHex(rgbToHex(parsed));
      else setErrors((prev) => ({ ...prev, rgb: 'Invalid RGB — use rgb(255, 85, 0).' }));
    } else if (field === 'hsl') {
      const parsed = parseHslString(raw);
      if (parsed) applyResolvedHex(rgbToHex(hslToRgb(parsed)));
      else setErrors((prev) => ({ ...prev, hsl: 'Invalid HSL — use hsl(20, 100%, 50%).' }));
    } else {
      const parsed = parseOklchString(raw);
      if (parsed) applyResolvedHex(rgbToHex(oklchToRgb(parsed)));
      else setErrors((prev) => ({ ...prev, oklch: 'Invalid OKLCH — use oklch(65.2% 0.214 36).' }));
    }
  };

  const handleRandom = () => {
    const h = Math.floor(Math.random() * 360);
    const s = 45 + Math.floor(Math.random() * 50);
    const l = 30 + Math.floor(Math.random() * 45);
    handleImmediateHex(rgbToHex(hslToRgb({ h, s, l })));
  };

  const handleCopyFormat = async (field: FormatField, value: string, label: string) => {
    const ok = await copyText(value);
    if (!ok) return;
    setCopiedField(field);
    showToast(`Copied ${label}: ${value}`);
    setTimeout(() => setCopiedField(null), 1500);
  };

  const rgb = useMemo(() => hexToRgb(hex) ?? { r: 255, g: 85, b: 0 }, [hex]);
  const hsl = useMemo(() => rgbToHsl(rgb), [rgb]);
  const oklch = useMemo(() => rgbToOklch(rgb), [rgb]);

  const formatted = useMemo(
    () => ({
      hex,
      rgb: formatRgb(rgb),
      hsl: formatHsl(hsl),
      oklch: formatOklch(oklch),
    }),
    [hex, hsl, oklch, rgb],
  );

  const ink = useMemo(() => getReadableInk(hex), [hex]);
  const whiteContrast = useMemo(() => contrastRatio(hex, '#FFFFFF'), [hex]);
  const blackContrast = useMemo(() => contrastRatio(hex, '#000000'), [hex]);

  const scaleSwatches = useMemo(
    () =>
      [92, 78, 64, 50, 36, 22, 12].map((lightness) => {
        const swatchHex = rgbToHex(hslToRgb({ h: hsl.h, s: hsl.s, l: lightness }));
        return { lightness, hex: swatchHex, ink: getReadableInk(swatchHex) };
      }),
    [hsl.h, hsl.s],
  );

  const cssCode = useMemo(
    () =>
      `:root {\n  --color-hex: ${formatted.hex};\n  --color-rgb: ${formatted.rgb};\n  --color-hsl: ${formatted.hsl};\n  --color-oklch: ${formatted.oklch};\n}`,
    [formatted],
  );

  const outputActions: ToolOutputAction[] = [
    {
      id: 'copy-css',
      label: 'Copy CSS tokens',
      kind: 'copy',
      getValue: () => cssCode,
      toastMessage: 'Copied CSS color tokens',
    },
    {
      id: 'copy-oklch',
      label: 'Copy OKLCH',
      kind: 'copy',
      getValue: () => formatted.oklch,
      toastMessage: `Copied ${formatted.oklch}`,
    },
    {
      id: 'download-css',
      label: 'Download CSS',
      kind: 'download',
      getValue: () => `${cssCode}\n`,
      filename: `color-${hex.slice(1).toLowerCase()}.css`,
      mimeType: 'text/css;charset=utf-8',
    },
  ];

  const formatRows: Array<{
    key: FormatField;
    id: string;
    label: string;
    placeholder: string;
    canonical: string;
  }> = [
    { key: 'hex', id: hexId, label: 'HEX', placeholder: '#FF5500', canonical: formatted.hex },
    { key: 'rgb', id: rgbId, label: 'RGB', placeholder: 'rgb(255, 85, 0)', canonical: formatted.rgb },
    { key: 'hsl', id: hslId, label: 'HSL', placeholder: 'hsl(20, 100%, 50%)', canonical: formatted.hsl },
    {
      key: 'oklch',
      id: oklchId,
      label: 'OKLCH',
      placeholder: 'oklch(65.2% 0.214 36)',
      canonical: formatted.oklch,
    },
  ];

  const headerActions = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <button type="button" onClick={handleRandom} className="nb-btn nb-btn-primary text-sm">
        <Shuffle className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Random Color</span>
      </button>
      <span className="nb-tag font-mono text-xs">{formatted.oklch}</span>
    </div>
  );

  const inputs = (
    <div className="space-y-4">
      <div className="flex items-center gap-3 border-[3px] border-nb-ink bg-nb-bg p-3.5">
        <label
          htmlFor={pickerId}
          className="relative flex h-14 w-16 shrink-0 cursor-pointer items-center justify-center overflow-hidden border-[3px] border-nb-ink transition-colors duration-200 focus-within:outline-[3px] focus-within:outline-offset-2 focus-within:outline-nb-accent"
          style={{ backgroundColor: hex }}
        >
          <span className="sr-only">Pick color</span>
          <input
            id={pickerId}
            type="color"
            value={hex}
            onChange={(e) => handleImmediateHex(e.target.value)}
            className="h-full w-full cursor-pointer opacity-0"
          />
        </label>
        <div className="min-w-0">
          <p className="text-xs font-extrabold uppercase tracking-wider text-nb-muted">
            Selected Color
          </p>
          <p className="font-mono text-xl font-black text-nb-ink">{hex}</p>
        </div>
      </div>

      <div className="space-y-3">
        {formatRows.map((row) => {
          const error = errors[row.key];
          const errId = `${row.id}-error`;
          return (
            <div key={row.key} className="space-y-1.5 border-[3px] border-nb-ink bg-nb-bg p-3">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={row.id}
                  className="font-mono text-xs font-extrabold uppercase tracking-wider text-nb-ink"
                >
                  {row.label}
                </label>
                <button
                  type="button"
                  onClick={() => void handleCopyFormat(row.key, row.canonical, row.label)}
                  className="inline-flex cursor-pointer items-center gap-1 border-2 border-nb-ink bg-nb-surface px-2 py-0.5 font-mono text-[11px] font-extrabold text-nb-ink transition-colors hover:bg-nb-accent hover:text-black focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
                >
                  {copiedField === row.key ? (
                    <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  <span>{copiedField === row.key ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <input
                id={row.id}
                type="text"
                value={fields[row.key]}
                onChange={(e) => handleFieldChange(row.key, e.target.value)}
                onBlur={(e) => handleFieldCommit(row.key, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleFieldCommit(row.key, e.currentTarget.value);
                }}
                placeholder={row.placeholder}
                spellCheck={false}
                autoComplete="off"
                aria-invalid={error ? 'true' : 'false'}
                aria-describedby={error ? errId : undefined}
                className="nb-input w-full font-mono text-sm"
              />
              {error && (
                <p
                  id={errId}
                  role="alert"
                  className="border-2 border-nb-ink bg-rose-700 px-2 py-1 text-xs font-bold text-white dark:bg-rose-400 dark:text-black"
                >
                  {error}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  const preview = (
    <section aria-label="Color preview" className="space-y-4">
      <div
        className="flex min-h-40 flex-col justify-between border-[3px] border-nb-ink p-5 shadow-[4px_4px_0_0_var(--nb-ink)] transition-colors duration-300 motion-reduce:transition-none"
        style={{ backgroundColor: hex, color: ink }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs font-bold">
          <span>{formatted.hex}</span>
          <span>{formatted.oklch}</span>
        </div>
        <div className="space-y-1">
          <p className="text-2xl font-black tracking-tight">Live Swatch Preview</p>
          <p className="font-mono text-xs font-bold opacity-90">
            vs White: {whiteContrast.toFixed(2)}:1 ({getWcagResults(whiteContrast).bestBadge}) • vs
            Black: {blackContrast.toFixed(2)}:1 ({getWcagResults(blackContrast).bestBadge})
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-extrabold uppercase tracking-wider text-nb-ink">
          Lightness Scale (click any stop to pick)
        </p>
        <div className="grid grid-cols-7 border-[3px] border-nb-ink">
          {scaleSwatches.map((stop) => (
            <button
              key={stop.lightness}
              type="button"
              onClick={() => handleImmediateHex(stop.hex)}
              title={`Select ${stop.hex} (L=${stop.lightness}%)`}
              aria-label={`Select color ${stop.hex}`}
              className="flex h-16 cursor-pointer flex-col items-center justify-end p-1 font-mono text-[10px] font-extrabold transition-transform hover:scale-y-105 focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
              style={{ backgroundColor: stop.hex, color: stop.ink }}
            >
              <span>{stop.lightness}%</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );

  return (
    <ToolLayout
      tool={toolMeta}
      headerActions={headerActions}
      inputs={inputs}
      preview={preview}
      output={<CssCodeBlock title="CSS Color Tokens" code={cssCode} />}
      outputActions={outputActions}
    />
  );
}
