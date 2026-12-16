export {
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
  type HslColor,
  type OklchColor,
  type PaletteSwatch,
  type PassingColorSuggestion,
  type RandomMode,
  type RandomPairOptions,
  type RandomPairResult,
  type RgbColor,
  type WcagLevel,
  type WcagResults,
} from '@/lib/contrast';

export async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand when Clipboard API is restricted
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function downloadBlob(blob: Blob, filename: string): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(
  content: string,
  filename: string,
  mimeType = 'text/plain;charset=utf-8',
): void {
  downloadBlob(new Blob([content], { type: mimeType }), filename);
}

export interface DebouncedFn<Args extends unknown[]> {
  (...args: Args): void;
  cancel: () => void;
}

export function debounce<Args extends unknown[]>(
  fn: (...args: Args) => void,
  delayMs: number,
): DebouncedFn<Args> {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const debounced = ((...args: Args) => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, delayMs);
  }) as DebouncedFn<Args>;

  debounced.cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return debounced;
}
