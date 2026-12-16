export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface HslColor {
  h: number;
  s: number;
  l: number;
}

export interface OklchColor {
  l: number;
  c: number;
  h: number;
}

export type WcagLevel = 'AAA' | 'AA' | 'AA Large' | 'Fail';

export interface WcagResults {
  normalAA: boolean;
  normalAAA: boolean;
  largeAA: boolean;
  largeAAA: boolean;
  uiAA: boolean;
  bestBadge: WcagLevel;
}

export interface PaletteSwatch {
  id: string;
  label: string;
  hex: string;
  rgb: RgbColor;
  hsl: HslColor;
}

export type RandomMode = 'light-bg' | 'dark-bg' | 'fully-random';

export interface RandomPairOptions {
  lockedFg?: string | null;
  lockedBg?: string | null;
  mode?: RandomMode;
  rng?: () => number;
}

export interface RandomPairResult {
  fg: string;
  bg: string;
  baseHsl: HslColor;
  mode: RandomMode;
  palette: PaletteSwatch[];
}

export interface PassingColorSuggestion {
  hex: string;
  ratio: number;
  hsl: HslColor;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function wrapHue(hue: number): number {
  const wrapped = ((hue % 360) + 360) % 360;
  return wrapped === 0 ? 0 : wrapped;
}

function randInt(min: number, max: number, rng: () => number): number {
  const sample = clamp(rng(), 0, 0.999999999999);
  return Math.floor(sample * (max - min + 1)) + min;
}

export function normalizeHex(input: string): string | null {
  const cleaned = input.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const expanded = cleaned
      .split('')
      .map((ch) => ch + ch)
      .join('');
    return `#${expanded.toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }
  return null;
}

export function hexToRgb(hex: string): RgbColor | null {
  const normalized = normalizeHex(hex);
  if (!normalized) return null;
  const raw = normalized.slice(1);
  return {
    r: Number.parseInt(raw.slice(0, 2), 16),
    g: Number.parseInt(raw.slice(2, 4), 16),
    b: Number.parseInt(raw.slice(4, 6), 16),
  };
}

export function rgbToHex(rgb: RgbColor): string {
  const toHex = (channel: number) =>
    Math.round(clamp(channel, 0, 255))
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`;
}

export function rgbToHsl(rgb: RgbColor): HslColor {
  const r = clamp(rgb.r, 0, 255) / 255;
  const g = clamp(rgb.g, 0, 255) / 255;
  const b = clamp(rgb.b, 0, 255) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;

  let h = 0;
  let s = 0;

  if (delta !== 0) {
    s = delta / (1 - Math.abs(2 * l - 1));
    if (max === r) {
      h = 60 * (((g - b) / delta) % 6);
    } else if (max === g) {
      h = 60 * ((b - r) / delta + 2);
    } else {
      h = 60 * ((r - g) / delta + 4);
    }
  }

  return {
    h: wrapHue(Math.round(h)),
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

export function hslToRgb(hsl: HslColor): RgbColor {
  const h = wrapHue(hsl.h);
  const s = clamp(hsl.s, 0, 100) / 100;
  const l = clamp(hsl.l, 0, 100) / 100;

  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (h < 60) {
    [r1, g1, b1] = [c, x, 0];
  } else if (h < 120) {
    [r1, g1, b1] = [x, c, 0];
  } else if (h < 180) {
    [r1, g1, b1] = [0, c, x];
  } else if (h < 240) {
    [r1, g1, b1] = [0, x, c];
  } else if (h < 300) {
    [r1, g1, b1] = [x, 0, c];
  } else {
    [r1, g1, b1] = [c, 0, x];
  }

  return {
    r: Math.round(clamp((r1 + m) * 255, 0, 255)),
    g: Math.round(clamp((g1 + m) * 255, 0, 255)),
    b: Math.round(clamp((b1 + m) * 255, 0, 255)),
  };
}

function linearizeChannel(value: number): number {
  const c = clamp(value, 0, 255) / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(rgb: RgbColor): number {
  const r = linearizeChannel(rgb.r);
  const g = linearizeChannel(rgb.g);
  const b = linearizeChannel(rgb.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function resolveRgb(color: string | RgbColor): RgbColor {
  if (typeof color === 'string') {
    const parsed = hexToRgb(color);
    if (!parsed) {
      throw new Error(`Invalid HEX color: "${color}"`);
    }
    return parsed;
  }
  return color;
}

export function contrastRatio(fg: string | RgbColor, bg: string | RgbColor): number {
  const l1 = relativeLuminance(resolveRgb(fg));
  const l2 = relativeLuminance(resolveRgb(bg));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function getWcagResults(ratio: number): WcagResults {
  const normalAA = ratio >= 4.5;
  const normalAAA = ratio >= 7;
  const largeAA = ratio >= 3;
  const largeAAA = ratio >= 4.5;
  const uiAA = ratio >= 3;

  const bestBadge: WcagLevel = normalAAA
    ? 'AAA'
    : normalAA
      ? 'AA'
      : largeAA
        ? 'AA Large'
        : 'Fail';

  return {
    normalAA,
    normalAAA,
    largeAA,
    largeAAA,
    uiAA,
    bestBadge,
  };
}

export function generatePalette(base: HslColor): PaletteSwatch[] {
  const h = wrapHue(Math.round(base.h));
  const s = Math.round(clamp(base.s, 0, 100));
  const l = Math.round(clamp(base.l, 0, 100));

  const specs: Array<{ id: string; label: string; hsl: HslColor }> = [
    { id: 'base', label: 'Base', hsl: { h, s, l } },
    { id: 'complementary', label: 'Complementary', hsl: { h: wrapHue(h + 180), s, l } },
    { id: 'analogous-plus', label: 'Analogous +30°', hsl: { h: wrapHue(h + 30), s, l } },
    { id: 'analogous-minus', label: 'Analogous -30°', hsl: { h: wrapHue(h + 330), s, l } },
    { id: 'triadic', label: 'Triadic +120°', hsl: { h: wrapHue(h + 120), s, l } },
    {
      id: 'neutral-tint',
      label: 'Neutral Tint',
      hsl: {
        h,
        s: Math.max(8, Math.min(18, Math.round(s * 0.2))),
        l: l > 75 ? 18 : 93,
      },
    },
  ];

  return specs.map((spec) => {
    const rgb = hslToRgb(spec.hsl);
    return {
      id: spec.id,
      label: spec.label,
      hsl: spec.hsl,
      rgb,
      hex: rgbToHex(rgb),
    };
  });
}

const RANDOM_MODES: readonly RandomMode[] = ['light-bg', 'dark-bg', 'fully-random'];

export function randomColorPair(options: RandomPairOptions = {}): RandomPairResult {
  const rng = options.rng ?? Math.random;
  const baseHue = randInt(0, 359, rng);
  const baseSat = randInt(30, 90, rng);
  const mode = options.mode ?? RANDOM_MODES[randInt(0, RANDOM_MODES.length - 1, rng)];

  let baseL: number;
  let genFgHsl: HslColor;
  let genBgHsl: HslColor;

  if (mode === 'light-bg') {
    baseL = randInt(35, 55, rng);
    genBgHsl = {
      h: baseHue,
      s: randInt(25, 65, rng),
      l: randInt(88, 97, rng),
    };
    genFgHsl = {
      h: wrapHue(baseHue + randInt(-25, 25, rng)),
      s: randInt(30, 80, rng),
      l: randInt(10, 26, rng),
    };
  } else if (mode === 'dark-bg') {
    baseL = randInt(45, 65, rng);
    genBgHsl = {
      h: baseHue,
      s: randInt(30, 75, rng),
      l: randInt(8, 20, rng),
    };
    genFgHsl = {
      h: wrapHue(baseHue + randInt(-25, 25, rng)),
      s: randInt(25, 75, rng),
      l: randInt(84, 96, rng),
    };
  } else {
    baseL = randInt(20, 80, rng);
    genBgHsl = { h: baseHue, s: baseSat, l: baseL };
    genFgHsl = {
      h: randInt(0, 359, rng),
      s: randInt(30, 90, rng),
      l: randInt(15, 85, rng),
    };
  }

  const genFg = rgbToHex(hslToRgb(genFgHsl));
  const genBg = rgbToHex(hslToRgb(genBgHsl));

  const fg = (options.lockedFg ? normalizeHex(options.lockedFg) : null) ?? genFg;
  const bg = (options.lockedBg ? normalizeHex(options.lockedBg) : null) ?? genBg;

  const baseHsl: HslColor = { h: baseHue, s: baseSat, l: baseL };
  const palette = generatePalette(baseHsl);

  return { fg, bg, baseHsl, mode, palette };
}

export function findPassingColor(
  fgHex: string,
  bgHex: string,
  targetRatio = 4.5,
  step = 1,
): PassingColorSuggestion | null {
  const fgRgb = hexToRgb(fgHex);
  const bgRgb = hexToRgb(bgHex);
  if (!fgRgb || !bgRgb || step <= 0) return null;

  const currentRatio = contrastRatio(fgRgb, bgRgb);
  if (currentRatio >= targetRatio) {
    return {
      hex: rgbToHex(fgRgb),
      ratio: currentRatio,
      hsl: rgbToHsl(fgRgb),
    };
  }

  const baseHsl = rgbToHsl(fgRgb);

  for (let delta = step; delta <= 100 + step; delta += step) {
    const darkerL = Math.max(0, baseHsl.l - delta);
    const lighterL = Math.min(100, baseHsl.l + delta);
    const levels = darkerL === lighterL ? [darkerL] : [darkerL, lighterL];
    const passing: PassingColorSuggestion[] = [];

    for (const candidateL of levels) {
      const candidateRgb = hslToRgb({ h: baseHsl.h, s: baseHsl.s, l: candidateL });
      const ratio = contrastRatio(candidateRgb, bgRgb);
      if (ratio >= targetRatio) {
        passing.push({
          hex: rgbToHex(candidateRgb),
          ratio,
          hsl: rgbToHsl(candidateRgb),
        });
      }
    }

    if (passing.length > 0) {
      passing.sort((a, b) => b.ratio - a.ratio);
      return passing[0];
    }

    if (darkerL === 0 && lighterL === 100) break;
  }

  return null;
}

export function formatRgb(rgb: RgbColor): string {
  return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
}

export function formatHsl(hsl: HslColor): string {
  return `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`;
}

function srgbToLinear(value: number): number {
  const c = clamp(value, 0, 255) / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value: number): number {
  const clamped = clamp(value, 0, 1);
  const encoded =
    clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055;
  return Math.round(clamp(encoded * 255, 0, 255));
}

export function rgbToOklch(rgb: RgbColor): OklchColor {
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);

  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bLab = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  const C = Math.hypot(a, bLab);
  const H = C < 1e-6 ? 0 : wrapHue((Math.atan2(bLab, a) * 180) / Math.PI);

  return {
    l: Math.round(clamp(L, 0, 1) * 10000) / 10000,
    c: Math.round(Math.max(0, C) * 10000) / 10000,
    h: Math.round(H * 100) / 100,
  };
}

export function oklchToRgb(oklch: OklchColor): RgbColor {
  const L = clamp(oklch.l, 0, 1);
  const C = Math.max(0, oklch.c);
  const rad = (wrapHue(oklch.h) * Math.PI) / 180;
  const a = C * Math.cos(rad);
  const b = C * Math.sin(rad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return {
    r: linearToSrgb(r),
    g: linearToSrgb(g),
    b: linearToSrgb(bLin),
  };
}

export function formatOklch(oklch: OklchColor): string {
  return `oklch(${(clamp(oklch.l, 0, 1) * 100).toFixed(1)}% ${Math.max(0, oklch.c).toFixed(3)} ${Math.round(wrapHue(oklch.h))})`;
}

export function formatContrastRatio(ratio: number): string {
  return `${ratio.toFixed(2)} : 1`;
}

export function getReadableInk(bgHex: string): '#000000' | '#FFFFFF' {
  const bgRgb = hexToRgb(bgHex);
  if (!bgRgb) return '#000000';
  const blackRatio = contrastRatio({ r: 0, g: 0, b: 0 }, bgRgb);
  const whiteRatio = contrastRatio({ r: 255, g: 255, b: 255 }, bgRgb);
  return blackRatio >= whiteRatio ? '#000000' : '#FFFFFF';
}

export function buildCssVariables(fg: string, bg: string): string {
  return `:root {\n  --color-foreground: ${fg};\n  --color-background: ${bg};\n}`;
}

export function buildCssSnippet(fg: string, bg: string): string {
  return `color: ${fg};\nbackground-color: ${bg};`;
}

export function parseUrlColorPair(
  search: string,
  fallbackFg = '#1A1A2E',
  fallbackBg = '#F5F5F5',
): { fg: string; bg: string } {
  const params = new URLSearchParams(search);
  const rawFg = params.get('fg');
  const rawBg = params.get('bg');
  return {
    fg: (rawFg ? normalizeHex(rawFg) : null) ?? fallbackFg,
    bg: (rawBg ? normalizeHex(rawBg) : null) ?? fallbackBg,
  };
}
