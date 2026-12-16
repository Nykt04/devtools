import {
  hexToRgb,
  hslToRgb,
  normalizeHex,
  rgbToHex,
  rgbToHsl,
  type HslColor,
  type OklchColor,
  type RgbColor,
} from '@/lib/contrast';

export type PaletteHarmony =
  | 'complementary'
  | 'analogous'
  | 'triadic'
  | 'monochromatic';

export interface HarmonySwatch {
  id: string;
  label: string;
  hex: string;
  rgb: RgbColor;
  hsl: HslColor;
}

export type ColorBlindnessType =
  | 'normal'
  | 'protanopia'
  | 'deuteranopia'
  | 'tritanopia'
  | 'achromatopsia';

export interface ColorBlindnessInfo {
  id: ColorBlindnessType;
  label: string;
  summary: string;
}

export interface ExtractedColor {
  hex: string;
  rgb: RgbColor;
  hsl: HslColor;
  percentage: number;
}

export const COLOR_BLINDNESS_MODES: readonly ColorBlindnessInfo[] = [
  {
    id: 'normal',
    label: 'Normal Vision',
    summary: 'Unmodified full-spectrum sRGB colors.',
  },
  {
    id: 'protanopia',
    label: 'Protanopia',
    summary: 'Red-blind (missing L-cones); reds darken and shift toward olive/yellow.',
  },
  {
    id: 'deuteranopia',
    label: 'Deuteranopia',
    summary: 'Green-blind (missing M-cones); red and green hues collapse together.',
  },
  {
    id: 'tritanopia',
    label: 'Tritanopia',
    summary: 'Blue-blind (missing S-cones); blues appear teal and yellows shift pink/gray.',
  },
  {
    id: 'achromatopsia',
    label: 'Achromatopsia',
    summary: 'Complete color blindness; perception relies strictly on luminance.',
  },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function wrapHue(hue: number): number {
  const wrapped = ((hue % 360) + 360) % 360;
  return wrapped === 0 ? 0 : wrapped;
}

// Format parsers for bidirectional Color Tools editing
export function parseRgbString(input: string): RgbColor | null {
  const trimmed = input.trim();
  const match = trimmed.match(
    /^(?:rgb\(\s*)?(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*\)?$/i,
  );
  if (!match) return null;
  const r = Number(match[1]);
  const g = Number(match[2]);
  const b = Number(match[3]);
  if (r > 255 || g > 255 || b > 255) return null;
  return { r, g, b };
}

export function parseHslString(input: string): HslColor | null {
  const trimmed = input.trim();
  const match = trimmed.match(
    /^(?:hsl\(\s*)?(-?\d+(?:\.\d+)?)\s*(?:deg)?\s*[,\s]\s*(\d+(?:\.\d+)?)%?\s*[,\s]\s*(\d+(?:\.\d+)?)%?\s*\)?$/i,
  );
  if (!match) return null;
  const h = Number(match[1]);
  const s = Number(match[2]);
  const l = Number(match[3]);
  if (!Number.isFinite(h) || s < 0 || s > 100 || l < 0 || l > 100) return null;
  return {
    h: Math.round(wrapHue(h)),
    s: Math.round(s),
    l: Math.round(l),
  };
}

export function parseOklchString(input: string): OklchColor | null {
  const trimmed = input.trim();
  const match = trimmed.match(
    /^(?:oklch\(\s*)?(\d+(?:\.\d+)?)(%?)\s*[,\s]\s*(\d+(?:\.\d+)?)\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*(?:deg)?\s*\)?$/i,
  );
  if (!match) return null;
  const rawL = Number(match[1]);
  const isPercent = match[2] === '%';
  const l = isPercent ? rawL / 100 : rawL;
  const c = Number(match[3]);
  const h = Number(match[4]);
  if (
    !Number.isFinite(l) ||
    !Number.isFinite(c) ||
    !Number.isFinite(h) ||
    l < 0 ||
    l > 1 ||
    c < 0 ||
    c > 0.5
  ) {
    return null;
  }
  return {
    l: Math.round(l * 10000) / 10000,
    c: Math.round(c * 10000) / 10000,
    h: Math.round(wrapHue(h) * 100) / 100,
  };
}

// Harmony Palette Generator
function makeSwatch(id: string, label: string, hsl: HslColor): HarmonySwatch {
  const normalized: HslColor = {
    h: wrapHue(Math.round(hsl.h)),
    s: Math.round(clamp(hsl.s, 0, 100)),
    l: Math.round(clamp(hsl.l, 0, 100)),
  };
  const rgb = hslToRgb(normalized);
  return {
    id,
    label,
    hsl: normalized,
    rgb,
    hex: rgbToHex(rgb),
  };
}

export function generateHarmonyPalettes(
  baseHex: string,
): Record<PaletteHarmony, HarmonySwatch[]> | null {
  const rgb = hexToRgb(baseHex);
  if (!rgb) return null;
  const base = rgbToHsl(rgb);
  const { h, s, l } = base;
  const richSat = Math.max(s, 25);

  return {
    complementary: [
      makeSwatch('comp-1', 'Base Tint', { h, s: Math.max(15, s - 15), l: Math.min(92, l + 28) }),
      makeSwatch('comp-2', 'Base', base),
      makeSwatch('comp-3', 'Base Shade', { h, s: Math.min(100, s + 5), l: Math.max(14, l - 22) }),
      makeSwatch('comp-4', 'Complement', { h: h + 180, s: richSat, l }),
      makeSwatch('comp-5', 'Complement Tint', {
        h: h + 180,
        s: Math.max(15, richSat - 15),
        l: Math.min(92, l + 26),
      }),
    ],
    analogous: [
      makeSwatch('ana-1', '-30°', { h: h - 30, s: richSat, l }),
      makeSwatch('ana-2', '-15°', { h: h - 15, s: richSat, l }),
      makeSwatch('ana-3', 'Base', base),
      makeSwatch('ana-4', '+15°', { h: h + 15, s: richSat, l }),
      makeSwatch('ana-5', '+30°', { h: h + 30, s: richSat, l }),
    ],
    triadic: [
      makeSwatch('tri-1', 'Base', base),
      makeSwatch('tri-2', 'Base Light', { h, s: Math.max(15, s - 15), l: Math.min(90, l + 24) }),
      makeSwatch('tri-3', '+120°', { h: h + 120, s: richSat, l }),
      makeSwatch('tri-4', '+240°', { h: h + 240, s: richSat, l }),
      makeSwatch('tri-5', 'Neutral', { h, s: Math.min(16, Math.max(6, Math.round(s * 0.2))), l: l > 65 ? 20 : 92 }),
    ],
    monochromatic: [
      makeSwatch('mono-1', '900 (Dark)', { h, s: Math.min(100, s + 6), l: 16 }),
      makeSwatch('mono-2', '700', { h, s: Math.min(100, s + 3), l: 32 }),
      makeSwatch('mono-3', '500 (Base)', base),
      makeSwatch('mono-4', '300', { h, s: Math.max(10, s - 8), l: 70 }),
      makeSwatch('mono-5', '100 (Tint)', { h, s: Math.max(10, s - 14), l: 88 }),
    ],
  };
}

export function buildPaletteCssVariables(
  prefix: string,
  swatches: HarmonySwatch[],
): string {
  const safePrefix = prefix.toLowerCase().replace(/[^a-z0-9-]+/g, '-');
  const lines = swatches.map(
    (swatch, idx) => `  --${safePrefix}-${idx + 1}: ${swatch.hex}; /* ${swatch.label} */`,
  );
  return `:root {\n${lines.join('\n')}\n}`;
}

// Machado (2009) linear sRGB CVD 3x3 simulation matrices (severity = 1.0)
type Matrix3x3 = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
  readonly [number, number, number],
];

const CVD_MATRICES: Record<Exclude<ColorBlindnessType, 'normal'>, Matrix3x3> = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
  achromatopsia: [
    [0.2126, 0.7152, 0.0722],
    [0.2126, 0.7152, 0.0722],
    [0.2126, 0.7152, 0.0722],
  ],
};

// Precomputed sRGB byte -> linear [0..1] lookup table for fast canvas simulation
const SRGB_TO_LINEAR_LUT = Float32Array.from({ length: 256 }, (_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

function linearToByte(value: number): number {
  const clamped = clamp(value, 0, 1);
  const encoded =
    clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055;
  return Math.round(clamp(encoded * 255, 0, 255));
}

export function simulateColorBlindnessRgb(
  rgb: RgbColor,
  mode: ColorBlindnessType,
): RgbColor {
  if (mode === 'normal') {
    return {
      r: Math.round(clamp(rgb.r, 0, 255)),
      g: Math.round(clamp(rgb.g, 0, 255)),
      b: Math.round(clamp(rgb.b, 0, 255)),
    };
  }

  const m = CVD_MATRICES[mode];
  const rl = SRGB_TO_LINEAR_LUT[Math.round(clamp(rgb.r, 0, 255))];
  const gl = SRGB_TO_LINEAR_LUT[Math.round(clamp(rgb.g, 0, 255))];
  const bl = SRGB_TO_LINEAR_LUT[Math.round(clamp(rgb.b, 0, 255))];

  return {
    r: linearToByte(m[0][0] * rl + m[0][1] * gl + m[0][2] * bl),
    g: linearToByte(m[1][0] * rl + m[1][1] * gl + m[1][2] * bl),
    b: linearToByte(m[2][0] * rl + m[2][1] * gl + m[2][2] * bl),
  };
}

export function simulateColorBlindnessHex(
  hex: string,
  mode: ColorBlindnessType,
): string | null {
  const normalized = normalizeHex(hex);
  if (!normalized) return null;
  if (mode === 'normal') return normalized;
  const rgb = hexToRgb(normalized);
  if (!rgb) return null;
  return rgbToHex(simulateColorBlindnessRgb(rgb, mode));
}

export function applyColorBlindnessToPixels(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  mode: ColorBlindnessType,
): void {
  if (mode === 'normal') {
    dst.set(src);
    return;
  }

  const m = CVD_MATRICES[mode];
  const m00 = m[0][0];
  const m01 = m[0][1];
  const m02 = m[0][2];
  const m10 = m[1][0];
  const m11 = m[1][1];
  const m12 = m[1][2];
  const m20 = m[2][0];
  const m21 = m[2][1];
  const m22 = m[2][2];

  for (let i = 0; i < src.length; i += 4) {
    const rl = SRGB_TO_LINEAR_LUT[src[i]];
    const gl = SRGB_TO_LINEAR_LUT[src[i + 1]];
    const bl = SRGB_TO_LINEAR_LUT[src[i + 2]];

    dst[i] = linearToByte(m00 * rl + m01 * gl + m02 * bl);
    dst[i + 1] = linearToByte(m10 * rl + m11 * gl + m12 * bl);
    dst[i + 2] = linearToByte(m20 * rl + m21 * gl + m22 * bl);
    dst[i + 3] = src[i + 3];
  }
}

// Deterministic Median-Cut Dominant Color Extraction
type PixelTuple = [number, number, number];

function channelRange(bucket: PixelTuple[]): { channel: 0 | 1 | 2; range: number } {
  let rMin = 255;
  let rMax = 0;
  let gMin = 255;
  let gMax = 0;
  let bMin = 255;
  let bMax = 0;

  for (let i = 0; i < bucket.length; i += 1) {
    const [r, g, b] = bucket[i];
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    if (g < gMin) gMin = g;
    if (g > gMax) gMax = g;
    if (b < bMin) bMin = b;
    if (b > bMax) bMax = b;
  }

  const rRange = rMax - rMin;
  const gRange = gMax - gMin;
  const bRange = bMax - bMin;

  if (rRange >= gRange && rRange >= bRange) return { channel: 0, range: rRange };
  if (gRange >= rRange && gRange >= bRange) return { channel: 1, range: gRange };
  return { channel: 2, range: bRange };
}

export function extractDominantColorsFromPixels(
  pixels: Uint8ClampedArray,
  count = 6,
): ExtractedColor[] {
  const targetCount = Math.round(clamp(count, 1, 16));
  const totalPixels = Math.floor(pixels.length / 4);
  if (totalPixels === 0) return [];

  // Stride subsample if huge buffer so extraction always stays <10ms
  const stride = Math.max(1, Math.floor(totalPixels / 12000));
  const sampled: PixelTuple[] = [];

  for (let p = 0; p < totalPixels; p += stride) {
    const idx = p * 4;
    if (pixels[idx + 3] < 128) continue;
    sampled.push([pixels[idx], pixels[idx + 1], pixels[idx + 2]]);
  }

  if (sampled.length === 0) return [];

  const buckets: PixelTuple[][] = [sampled];

  while (buckets.length < targetCount) {
    let splitIndex = -1;
    let bestScore = -1;
    let bestChannel: 0 | 1 | 2 = 0;

    for (let i = 0; i < buckets.length; i += 1) {
      const bucket = buckets[i];
      if (bucket.length < 2) continue;
      const { channel, range } = channelRange(bucket);
      if (range === 0) continue;
      // Weight range slightly by log population so tiny outlier clusters don't starve major colors
      const score = range * Math.log2(bucket.length + 1);
      if (score > bestScore) {
        bestScore = score;
        splitIndex = i;
        bestChannel = channel;
      }
    }

    if (splitIndex === -1) break;

    const target = buckets.splice(splitIndex, 1)[0];
    target.sort((a, b) => a[bestChannel] - b[bestChannel]);
    // Prefer splitting cleanly at the largest gap when a single dominant cluster spans the median
    let splitAt = Math.floor(target.length / 2);
    let maxGap = 0;
    let gapIndex = -1;
    for (let i = 1; i < target.length; i += 1) {
      const gap = target[i][bestChannel] - target[i - 1][bestChannel];
      if (gap > maxGap) {
        maxGap = gap;
        gapIndex = i;
      }
    }
    if (gapIndex > 0 && maxGap >= 16) {
      splitAt = gapIndex;
    }
    buckets.push(target.slice(0, splitAt), target.slice(splitAt));
  }

  // Deterministic k-means refinement (4 passes) using median-cut bucket means as initial centroids
  const centroids: PixelTuple[] = buckets
    .filter((b) => b.length > 0)
    .map((bucket) => {
      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      for (let i = 0; i < bucket.length; i += 1) {
        rSum += bucket[i][0];
        gSum += bucket[i][1];
        bSum += bucket[i][2];
      }
      return [
        Math.round(rSum / bucket.length),
        Math.round(gSum / bucket.length),
        Math.round(bSum / bucket.length),
      ] as PixelTuple;
    });

  const k = centroids.length;
  const clusterR = new Float64Array(k);
  const clusterG = new Float64Array(k);
  const clusterB = new Float64Array(k);
  const clusterCount = new Uint32Array(k);

  for (let iter = 0; iter < 4; iter += 1) {
    clusterR.fill(0);
    clusterG.fill(0);
    clusterB.fill(0);
    clusterCount.fill(0);

    for (let i = 0; i < sampled.length; i += 1) {
      const [r, g, b] = sampled[i];
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let c = 0; c < k; c += 1) {
        const dr = r - centroids[c][0];
        const dg = g - centroids[c][1];
        const db = b - centroids[c][2];
        const dist = dr * dr + dg * dg + db * db;
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = c;
        }
      }
      clusterR[bestIdx] += r;
      clusterG[bestIdx] += g;
      clusterB[bestIdx] += b;
      clusterCount[bestIdx] += 1;
    }

    for (let c = 0; c < k; c += 1) {
      if (clusterCount[c] > 0) {
        centroids[c] = [
          Math.round(clusterR[c] / clusterCount[c]),
          Math.round(clusterG[c] / clusterCount[c]),
          Math.round(clusterB[c] / clusterCount[c]),
        ];
      }
    }
  }

  const merged = new Map<string, { rSum: number; gSum: number; bSum: number; count: number }>();

  for (let c = 0; c < k; c += 1) {
    const countInCluster = clusterCount[c];
    if (countInCluster === 0) continue;
    const rgb: RgbColor = {
      r: centroids[c][0],
      g: centroids[c][1],
      b: centroids[c][2],
    };
    const hex = rgbToHex(rgb);
    const prev = merged.get(hex);
    if (prev) {
      prev.rSum += clusterR[c];
      prev.gSum += clusterG[c];
      prev.bSum += clusterB[c];
      prev.count += countInCluster;
    } else {
      merged.set(hex, {
        rSum: clusterR[c],
        gSum: clusterG[c],
        bSum: clusterB[c],
        count: countInCluster,
      });
    }
  }

  const totalSampled = sampled.length;
  return Array.from(merged.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, targetCount)
    .map((entry) => {
      const rgb: RgbColor = {
        r: Math.round(entry.rSum / entry.count),
        g: Math.round(entry.gSum / entry.count),
        b: Math.round(entry.bSum / entry.count),
      };
      return {
        hex: rgbToHex(rgb),
        rgb,
        hsl: rgbToHsl(rgb),
        percentage: Math.round((entry.count / totalSampled) * 1000) / 10,
      };
    });
}
