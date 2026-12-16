import { describe, expect, it } from 'vitest';
import {
  COLOR_BLINDNESS_MODES,
  applyColorBlindnessToPixels,
  buildPaletteCssVariables,
  extractDominantColorsFromPixels,
  generateHarmonyPalettes,
  parseHslString,
  parseOklchString,
  parseRgbString,
  simulateColorBlindnessHex,
  simulateColorBlindnessRgb,
} from '@/lib/design/color-tools';

describe('color format string parsers', () => {
  it('parses valid RGB, HSL, and OKLCH strings and rejects invalid ones', () => {
    expect(parseRgbString('rgb(255, 85, 0)')).toEqual({ r: 255, g: 85, b: 0 });
    expect(parseRgbString('26, 26, 46')).toEqual({ r: 26, g: 26, b: 46 });
    expect(parseRgbString('rgb(300, 0, 0)')).toBeNull();
    expect(parseRgbString('bad')).toBeNull();

    expect(parseHslString('hsl(240, 28%, 14%)')).toEqual({ h: 240, s: 28, l: 14 });
    expect(parseHslString('-30, 80%, 50%')).toEqual({ h: 330, s: 80, l: 50 });
    expect(parseHslString('hsl(20, 120%, 50%)')).toBeNull();

    expect(parseOklchString('oklch(65.2% 0.214 36)')).toEqual({
      l: 0.652,
      c: 0.214,
      h: 36,
    });
    expect(parseOklchString('oklch(0.5 0.15 240)')).toEqual({
      l: 0.5,
      c: 0.15,
      h: 240,
    });
    expect(parseOklchString('oklch(150% 0.1 20)')).toBeNull();
    expect(parseOklchString('not-oklch')).toBeNull();
  });
});

describe('harmony palette generation', () => {
  it('generates complementary, analogous, triadic, and monochromatic palettes from a base HEX', () => {
    const palettes = generateHarmonyPalettes('#2563EB');
    expect(palettes).not.toBeNull();
    expect(palettes!.complementary).toHaveLength(5);
    expect(palettes!.analogous).toHaveLength(5);
    expect(palettes!.triadic).toHaveLength(5);
    expect(palettes!.monochromatic).toHaveLength(5);

    const css = buildPaletteCssVariables('triadic', palettes!.triadic);
    expect(css).toContain(':root {');
    expect(css).toContain('--triadic-1:');

    expect(generateHarmonyPalettes('invalid')).toBeNull();
  });
});

describe('color blindness simulation matrices', () => {
  it('preserves black and white across all modes and converts achromatopsia to grayscale', () => {
    for (const mode of COLOR_BLINDNESS_MODES) {
      expect(simulateColorBlindnessHex('#000000', mode.id)).toBe('#000000');
      expect(simulateColorBlindnessHex('#FFFFFF', mode.id)).toBe('#FFFFFF');
    }

    const grayRed = simulateColorBlindnessRgb({ r: 255, g: 0, b: 0 }, 'achromatopsia');
    expect(grayRed.r).toBe(grayRed.g);
    expect(grayRed.g).toBe(grayRed.b);
    expect(grayRed.r).toBeGreaterThan(80);
    expect(grayRed.r).toBeLessThan(160);

    // Protanopia significantly attenuates pure red while preserving normal identity
    expect(simulateColorBlindnessHex('#FF0000', 'normal')).toBe('#FF0000');
    const protanRed = simulateColorBlindnessRgb({ r: 255, g: 0, b: 0 }, 'protanopia');
    expect(protanRed.r).toBeLessThan(180);

    // Invalid HEX returns null
    expect(simulateColorBlindnessHex('nope', 'deuteranopia')).toBeNull();
  });

  it('transforms RGBA pixel buffers while preserving alpha channel', () => {
    const src = new Uint8ClampedArray([
      255, 0, 0, 200,
      0, 255, 0, 128,
    ]);
    const dst = new Uint8ClampedArray(src.length);
    applyColorBlindnessToPixels(src, dst, 'achromatopsia');

    expect(dst[0]).toBe(dst[1]);
    expect(dst[1]).toBe(dst[2]);
    expect(dst[3]).toBe(200);
    expect(dst[4]).toBe(dst[5]);
    expect(dst[5]).toBe(dst[6]);
    expect(dst[7]).toBe(128);
  });
});

describe('dominant color extraction (median cut)', () => {
  it('extracts dominant colors and percentages accurately while ignoring transparent pixels', () => {
    // 60 red pixels, 30 blue pixels, 10 green pixels, plus 20 fully transparent pixels
    const pixelList: number[] = [];
    for (let i = 0; i < 60; i += 1) pixelList.push(220, 38, 38, 255);
    for (let i = 0; i < 30; i += 1) pixelList.push(37, 99, 235, 255);
    for (let i = 0; i < 10; i += 1) pixelList.push(22, 163, 74, 255);
    for (let i = 0; i < 20; i += 1) pixelList.push(0, 0, 0, 0);

    const extracted = extractDominantColorsFromPixels(new Uint8ClampedArray(pixelList), 3);
    expect(extracted).toHaveLength(3);
    expect(extracted[0].hex).toBe('#DC2626');
    expect(extracted[0].percentage).toBeCloseTo(60, 0);
    expect(extracted[1].hex).toBe('#2563EB');
    expect(extracted[1].percentage).toBeCloseTo(30, 0);
    expect(extracted[2].hex).toBe('#16A34A');
    expect(extracted[2].percentage).toBeCloseTo(10, 0);
  });

  it('returns empty array for empty or fully transparent pixel buffers', () => {
    expect(extractDominantColorsFromPixels(new Uint8ClampedArray([]), 6)).toEqual([]);
    expect(extractDominantColorsFromPixels(new Uint8ClampedArray([255, 0, 0, 0, 0, 255, 0, 50]), 6)).toEqual([]);
  });
});
