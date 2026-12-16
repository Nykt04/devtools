import { describe, expect, it } from 'vitest';
import {
  buildCssSnippet,
  buildCssVariables,
  contrastRatio,
  findPassingColor,
  formatContrastRatio,
  formatHsl,
  formatOklch,
  formatRgb,
  generatePalette,
  getReadableInk,
  getWcagResults,
  hexToRgb,
  hslToRgb,
  normalizeHex,
  oklchToRgb,
  parseUrlColorPair,
  randomColorPair,
  relativeLuminance,
  rgbToHex,
  rgbToHsl,
  rgbToOklch,
} from '@/lib/contrast';

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('HEX and RGB/HSL conversion', () => {
  it('parses valid 3-digit and 6-digit HEX strings with or without #', () => {
    expect(normalizeHex('#000')).toBe('#000000');
    expect(normalizeHex('fff')).toBe('#FFFFFF');
    expect(normalizeHex('  #1a1a2e  ')).toBe('#1A1A2E');
    expect(normalizeHex('f5f5f5')).toBe('#F5F5F5');

    expect(hexToRgb('#000')).toEqual({ r: 0, g: 0, b: 0 });
    expect(hexToRgb('fff')).toEqual({ r: 255, g: 255, b: 255 });
    expect(hexToRgb('#1a1a2e')).toEqual({ r: 26, g: 26, b: 46 });
    expect(hexToRgb('f5f5f5')).toEqual({ r: 245, g: 245, b: 245 });
  });

  it('rejects invalid HEX strings cleanly', () => {
    for (const invalid of ['', '#', '#12', '#1234', '#12345', '#1234567', '#gggggg', 'rgb(0,0,0)', 'not-a-color']) {
      expect(normalizeHex(invalid)).toBeNull();
      expect(hexToRgb(invalid)).toBeNull();
    }
  });

  it('converts between RGB and HSL accurately and wraps hue', () => {
    expect(rgbToHsl({ r: 0, g: 0, b: 0 })).toEqual({ h: 0, s: 0, l: 0 });
    expect(rgbToHsl({ r: 255, g: 255, b: 255 })).toEqual({ h: 0, s: 0, l: 100 });
    expect(rgbToHsl({ r: 255, g: 0, b: 0 })).toEqual({ h: 0, s: 100, l: 50 });
    expect(rgbToHsl({ r: 0, g: 255, b: 0 })).toEqual({ h: 120, s: 100, l: 50 });
    expect(rgbToHsl({ r: 0, g: 0, b: 255 })).toEqual({ h: 240, s: 100, l: 50 });
    expect(rgbToHsl({ r: 128, g: 128, b: 128 })).toEqual({ h: 0, s: 0, l: 50 });

    expect(hslToRgb({ h: 0, s: 100, l: 50 })).toEqual({ r: 255, g: 0, b: 0 });
    expect(hslToRgb({ h: 120, s: 100, l: 50 })).toEqual({ r: 0, g: 255, b: 0 });
    expect(hslToRgb({ h: 240, s: 100, l: 50 })).toEqual({ r: 0, g: 0, b: 255 });
    expect(hslToRgb({ h: -30, s: 80, l: 50 })).toEqual(hslToRgb({ h: 330, s: 80, l: 50 }));
    expect(hslToRgb({ h: 390, s: 80, l: 50 })).toEqual(hslToRgb({ h: 30, s: 80, l: 50 }));

    const sample = { r: 66, g: 135, b: 245 };
    const roundTrip = hslToRgb(rgbToHsl(sample));
    expect(Math.abs(roundTrip.r - sample.r)).toBeLessThanOrEqual(3);
    expect(Math.abs(roundTrip.g - sample.g)).toBeLessThanOrEqual(3);
    expect(Math.abs(roundTrip.b - sample.b)).toBeLessThanOrEqual(3);

    expect(rgbToHex({ r: 26, g: 26, b: 46 })).toBe('#1A1A2E');
    expect(formatRgb({ r: 26, g: 26, b: 46 })).toBe('rgb(26, 26, 46)');
    expect(formatHsl({ h: 240, s: 28, l: 14 })).toBe('hsl(240, 28%, 14%)');
  });

  it('converts between RGB and OKLCH accurately', () => {
    expect(rgbToOklch({ r: 0, g: 0, b: 0 })).toEqual({ l: 0, c: 0, h: 0 });
    expect(rgbToOklch({ r: 255, g: 255, b: 255 })).toEqual({ l: 1, c: 0, h: 0 });

    const samples = [
      { r: 255, g: 0, b: 0 },
      { r: 0, g: 255, b: 0 },
      { r: 0, g: 0, b: 255 },
      { r: 255, g: 85, b: 0 },
      { r: 26, g: 26, b: 46 },
    ];

    for (const sample of samples) {
      const oklch = rgbToOklch(sample);
      const back = oklchToRgb(oklch);
      expect(Math.abs(back.r - sample.r)).toBeLessThanOrEqual(2);
      expect(Math.abs(back.g - sample.g)).toBeLessThanOrEqual(2);
      expect(Math.abs(back.b - sample.b)).toBeLessThanOrEqual(2);
    }

    expect(formatOklch({ l: 0.652, c: 0.214, h: 35.6 })).toBe('oklch(65.2% 0.214 36)');
  });
});

describe('WCAG luminance, contrast ratio, and results', () => {
  it('computes relative luminance for extremes and linear/gamma branches', () => {
    expect(relativeLuminance({ r: 0, g: 0, b: 0 })).toBe(0);
    expect(relativeLuminance({ r: 255, g: 255, b: 255 })).toBeCloseTo(1, 6);
    // c = 10/255 ≈ 0.039215 <= 0.03928 uses linear branch c / 12.92
    const linearVal = (10 / 255) / 12.92;
    expect(relativeLuminance({ r: 10, g: 10, b: 10 })).toBeCloseTo(linearVal, 8);
    // c = 11/255 ≈ 0.043137 > 0.03928 uses gamma branch
    const gammaVal = ((11 / 255 + 0.055) / 1.055) ** 2.4;
    expect(relativeLuminance({ r: 11, g: 11, b: 11 })).toBeCloseTo(gammaVal, 8);
  });

  it('computes known WCAG contrast ratios accurately', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
    expect(contrastRatio('#767676', '#FFFFFF')).toBeCloseTo(4.54, 2);
    expect(contrastRatio('#767676', '#FFFFFF')).toBeGreaterThanOrEqual(4.5);

    // Symmetry check
    expect(contrastRatio('#1A1A2E', '#F5F5F5')).toBeCloseTo(
      contrastRatio('#F5F5F5', '#1A1A2E'),
      8,
    );
    expect(formatContrastRatio(7.523)).toBe('7.52 : 1');
    expect(getReadableInk('#000000')).toBe('#FFFFFF');
    expect(getReadableInk('#FFFFFF')).toBe('#000000');
  });

  it('throws on invalid HEX input to contrastRatio', () => {
    expect(() => contrastRatio('bad-hex', '#FFFFFF')).toThrow(/Invalid HEX/);
    expect(() => contrastRatio('#000000', '#12345')).toThrow(/Invalid HEX/);
  });

  it('evaluates WCAG AA/AAA thresholds correctly', () => {
    expect(getWcagResults(2.99)).toEqual({
      normalAA: false,
      normalAAA: false,
      largeAA: false,
      largeAAA: false,
      uiAA: false,
      bestBadge: 'Fail',
    });

    expect(getWcagResults(3.0)).toEqual({
      normalAA: false,
      normalAAA: false,
      largeAA: true,
      largeAAA: false,
      uiAA: true,
      bestBadge: 'AA Large',
    });

    expect(getWcagResults(4.49)).toEqual({
      normalAA: false,
      normalAAA: false,
      largeAA: true,
      largeAAA: false,
      uiAA: true,
      bestBadge: 'AA Large',
    });

    expect(getWcagResults(4.5)).toEqual({
      normalAA: true,
      normalAAA: false,
      largeAA: true,
      largeAAA: true,
      uiAA: true,
      bestBadge: 'AA',
    });

    expect(getWcagResults(6.99).normalAAA).toBe(false);
    expect(getWcagResults(7.0)).toEqual({
      normalAA: true,
      normalAAA: true,
      largeAA: true,
      largeAAA: true,
      uiAA: true,
      bestBadge: 'AAA',
    });

    const grayOnWhite = getWcagResults(contrastRatio('#767676', '#FFFFFF'));
    expect(grayOnWhite.normalAA).toBe(true);
    expect(grayOnWhite.normalAAA).toBe(false);
  });
});

describe('Palette and random color pair generation', () => {
  it('generates 6 harmony swatches derived from base HSL', () => {
    const palette = generatePalette({ h: 210, s: 70, l: 45 });
    expect(palette).toHaveLength(6);

    const byId = Object.fromEntries(palette.map((s) => [s.id, s]));
    expect(byId['base'].hsl).toEqual({ h: 210, s: 70, l: 45 });
    expect(byId['complementary'].hsl.h).toBe(30);
    expect(byId['analogous-plus'].hsl.h).toBe(240);
    expect(byId['analogous-minus'].hsl.h).toBe(180);
    expect(byId['triadic'].hsl.h).toBe(330);
    expect(byId['neutral-tint'].hsl.h).toBe(210);
    expect(byId['neutral-tint'].hsl.s).toBeLessThanOrEqual(18);

    for (const swatch of palette) {
      expect(swatch.hex).toMatch(/^#[0-9A-F]{6}$/);
    }

    const otherPalette = generatePalette({ h: 45, s: 65, l: 50 });
    expect(otherPalette.map((s) => s.hex)).not.toEqual(palette.map((s) => s.hex));
  });

  it('generates deterministic pairs across all modes and respects locks', () => {
    const light = randomColorPair({ mode: 'light-bg', rng: createSeededRng(42) });
    expect(light.mode).toBe('light-bg');
    expect(light.palette).toHaveLength(6);
    expect(light.palette[0].hsl).toEqual(light.baseHsl);
    expect(relativeLuminance(hexToRgb(light.bg)!)).toBeGreaterThan(
      relativeLuminance(hexToRgb(light.fg)!),
    );

    const dark = randomColorPair({ mode: 'dark-bg', rng: createSeededRng(99) });
    expect(dark.mode).toBe('dark-bg');
    expect(relativeLuminance(hexToRgb(dark.fg)!)).toBeGreaterThan(
      relativeLuminance(hexToRgb(dark.bg)!),
    );

    const wild = randomColorPair({ mode: 'fully-random', rng: createSeededRng(7) });
    expect(wild.mode).toBe('fully-random');
    expect(wild.fg).toMatch(/^#[0-9A-F]{6}$/);
    expect(wild.bg).toMatch(/^#[0-9A-F]{6}$/);

    const lockedFg = randomColorPair({
      lockedFg: '#112233',
      mode: 'dark-bg',
      rng: createSeededRng(123),
    });
    expect(lockedFg.fg).toBe('#112233');

    const lockedBg = randomColorPair({
      lockedBg: '#eeddcc',
      mode: 'light-bg',
      rng: createSeededRng(123),
    });
    expect(lockedBg.bg).toBe('#EEDDCC');
  });
});

describe('findPassingColor ("Fix it") and export helpers', () => {
  it('adjusts foreground lightness in small steps to pass AA while preserving hue', () => {
    const startFg = '#88AADD';
    const bg = '#FFFFFF';
    expect(contrastRatio(startFg, bg)).toBeLessThan(4.5);

    const fixed = findPassingColor(startFg, bg, 4.5);
    expect(fixed).not.toBeNull();
    expect(fixed!.ratio).toBeGreaterThanOrEqual(4.5);

    const startHue = rgbToHsl(hexToRgb(startFg)!).h;
    const fixedHue = fixed!.hsl.h;
    const hueDiff = Math.min(Math.abs(startHue - fixedHue), 360 - Math.abs(startHue - fixedHue));
    expect(hueDiff).toBeLessThanOrEqual(3);
  });

  it('returns the original color when already passing and handles edge cases', () => {
    const alreadyOk = findPassingColor('#1A1A2E', '#F5F5F5', 4.5);
    expect(alreadyOk?.hex).toBe('#1A1A2E');

    // Mid-gray still has a passing AA foreground (reaches pure black or white if needed)
    const onMidGray = findPassingColor('#999999', '#808080', 4.5);
    expect(onMidGray).not.toBeNull();
    expect(onMidGray!.ratio).toBeGreaterThanOrEqual(4.5);

    // Invalid input returns null
    expect(findPassingColor('invalid', '#FFFFFF')).toBeNull();
    expect(findPassingColor('#000000', 'invalid')).toBeNull();

    // AAA (7:1) is unreachable against mid-gray #767676 (max contrast vs black/white is ~4.54/4.62)
    expect(findPassingColor('#888888', '#767676', 7)).toBeNull();
  });

  it('parses URL color params and builds CSS snippets', () => {
    expect(parseUrlColorPair('?fg=1a1a2e&bg=f5f5f5')).toEqual({
      fg: '#1A1A2E',
      bg: '#F5F5F5',
    });
    expect(parseUrlColorPair('?fg=000&bg=fff')).toEqual({
      fg: '#000000',
      bg: '#FFFFFF',
    });
    expect(parseUrlColorPair('?fg=invalid&bg=')).toEqual({
      fg: '#1A1A2E',
      bg: '#F5F5F5',
    });

    expect(buildCssVariables('#1A1A2E', '#F5F5F5')).toContain('--color-foreground: #1A1A2E;');
    expect(buildCssSnippet('#1A1A2E', '#F5F5F5')).toBe(
      'color: #1A1A2E;\nbackground-color: #F5F5F5;',
    );
  });
});
