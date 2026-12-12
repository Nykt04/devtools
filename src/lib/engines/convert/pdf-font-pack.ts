import { StandardFonts, type PDFDocument, type PDFFont } from 'pdf-lib';
import { sanitizeForWinAnsi } from './blocks';

export type CjkScript = 'sc' | 'jp' | 'kr';
export type CjkFontResolver =
  | Uint8Array
  | ((script: CjkScript) => Promise<Uint8Array | null>);

export interface FontStyleKey {
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  fontFamily?: string;
}

const FONT_FILES = {
  regular: 'LiberationSans-Regular.ttf',
  bold: 'LiberationSans-Bold.ttf',
  italic: 'LiberationSans-Italic.ttf',
  boldItalic: 'LiberationSans-BoldItalic.ttf',
} as const;

const CJK_URLS: Record<CjkScript, string> = {
  sc: 'https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/TTF/SimplifiedChinese/NotoSansCJKsc-Regular.ttf',
  jp: 'https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/TTF/Japanese/NotoSansCJKjp-Regular.ttf',
  kr: 'https://cdn.jsdelivr.net/gh/notofonts/noto-cjk@main/Sans/TTF/Korean/NotoSansCJKkr-Regular.ttf',
};

const GLYPH_FALLBACKS: Record<string, string> = {
  '\u00a0': ' ',
  '\u202f': ' ',
  '\u2009': ' ',
  '\u2212': '-',
  '₱': 'PHP ',
  '₹': 'INR ',
  '✓': '[x]',
  '✔': '[x]',
  '✗': '[ ]',
  '✘': '[ ]',
  '★': '*',
  '☆': '*',
  '→': '->',
  '←': '<-',
  '↔': '<->',
  '⇒': '=>',
  '≥': '>=',
  '≤': '<=',
  '≠': '!=',
  '≈': '~=',
  '×': 'x',
  '÷': '/',
  '±': '+/-',
  '•': '-',
  '◦': '-',
  '▪': '-',
};

const WINANSI_EXTRA = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160,
  0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

const liberationCache = new Map<string, Uint8Array>();
const cjkCache = new Map<CjkScript, Uint8Array | null>();

function isPureWinAnsi(text: string): boolean {
  for (const ch of text) {
    if (ch === '\n' || ch === '\r' || ch === '\t') continue;
    const code = ch.codePointAt(0)!;
    if (code >= 0x20 && code <= 0xff) continue;
    if (WINANSI_EXTRA.has(code)) continue;
    return false;
  }
  return true;
}

export function detectCjkScript(text: string): CjkScript | null {
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0xac00 && cp <= 0xd7af) return 'kr';
    if ((cp >= 0x3040 && cp <= 0x30ff) || (cp >= 0x31f0 && cp <= 0x31ff)) return 'jp';
    if ((cp >= 0x4e00 && cp <= 0x9fff) || (cp >= 0x3400 && cp <= 0x4dbf) || (cp >= 0x3000 && cp <= 0x303f)) {
      return 'sc';
    }
  }
  return null;
}

async function loadLiberationFontBytes(filename: string): Promise<Uint8Array> {
  const cached = liberationCache.get(filename);
  if (cached) return cached;

  let bytes: Uint8Array;
  if (typeof window !== 'undefined') {
    const res = await fetch(`/pdfjs/standard_fonts/${filename}`);
    if (!res.ok) {
      throw new Error(`Failed to load PDF font asset: ${filename}`);
    }
    bytes = new Uint8Array(await res.arrayBuffer());
  } else {
    const fs = await import(/* webpackIgnore: true */ 'node:fs/promises');
    const path = await import(/* webpackIgnore: true */ 'node:path');
    const filePath = path.resolve(process.cwd(), 'node_modules/pdfjs-dist/standard_fonts', filename);
    const buf = await fs.readFile(filePath);
    bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  liberationCache.set(filename, bytes);
  return bytes;
}

async function defaultFetchCjkFont(script: CjkScript): Promise<Uint8Array | null> {
  if (cjkCache.has(script)) return cjkCache.get(script) ?? null;
  if (typeof fetch !== 'function' || typeof window === 'undefined') {
    cjkCache.set(script, null);
    return null;
  }
  try {
    const res = await fetch(CJK_URLS[script]);
    if (!res.ok) {
      cjkCache.set(script, null);
      return null;
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    cjkCache.set(script, bytes);
    return bytes;
  } catch {
    cjkCache.set(script, null);
    return null;
  }
}

export class PdfFontPack {
  private readonly charSets = new WeakMap<PDFFont, Set<number>>();
  private readonly cjkFonts = new Map<CjkScript, PDFFont | null>();

  private constructor(
    private readonly pdfDoc: PDFDocument,
    private readonly sansRegular: PDFFont,
    private readonly sansBold: PDFFont,
    private readonly sansItalic: PDFFont,
    private readonly sansBoldItalic: PDFFont,
    private readonly monoRegular: PDFFont,
    private readonly monoBold: PDFFont,
    private readonly serifRegular: PDFFont,
    private readonly serifBold: PDFFont,
    private readonly serifItalic: PDFFont,
    private readonly serifBoldItalic: PDFFont,
    private readonly cjkResolver?: CjkFontResolver,
  ) {}

  static async create(pdfDoc: PDFDocument, cjkResolver?: CjkFontResolver): Promise<PdfFontPack> {
    const fk = await import('@cantoo/fontkit');
    const rawKit = (typeof fk.create === 'function' ? fk : fk.default) as {
      create: (buf: Uint8Array) => { createSubset?: () => Record<string, unknown> };
    };
    const fontkitAdapter = {
      ...rawKit,
      create: (buf: Uint8Array) => {
        const font = rawKit.create(buf);
        if (typeof font.createSubset === 'function') {
          const origCreateSubset = font.createSubset.bind(font);
          font.createSubset = () => {
            const sub = origCreateSubset() as {
              encode?: () => Uint8Array;
              encodeStream?: () => unknown;
            };
            if (typeof sub.encodeStream !== 'function' && typeof sub.encode === 'function') {
              sub.encodeStream = () => {
                const listeners: Record<string, Array<(arg?: unknown) => void>> = {};
                const emitter = {
                  on(ev: string, fn: (arg?: unknown) => void) {
                    (listeners[ev] ??= []).push(fn);
                    return emitter;
                  },
                };
                queueMicrotask(() => {
                  try {
                    const out = sub.encode!();
                    for (const fn of listeners.data ?? []) fn(out);
                    for (const fn of listeners.end ?? []) fn();
                  } catch (err) {
                    for (const fn of listeners.error ?? []) fn(err);
                  }
                });
                return emitter;
              };
            }
            return sub;
          };
        }
        return font;
      },
    };
    pdfDoc.registerFontkit(fontkitAdapter as unknown as Parameters<PDFDocument['registerFontkit']>[0]);

    const [regB, boldB, italB, boldItalB] = await Promise.all([
      loadLiberationFontBytes(FONT_FILES.regular),
      loadLiberationFontBytes(FONT_FILES.bold),
      loadLiberationFontBytes(FONT_FILES.italic),
      loadLiberationFontBytes(FONT_FILES.boldItalic),
    ]);

    const [
      sansRegular,
      sansBold,
      sansItalic,
      sansBoldItalic,
      monoRegular,
      monoBold,
      serifRegular,
      serifBold,
      serifItalic,
      serifBoldItalic,
    ] = await Promise.all([
      pdfDoc.embedFont(regB, { subset: false }),
      pdfDoc.embedFont(boldB, { subset: false }),
      pdfDoc.embedFont(italB, { subset: false }),
      pdfDoc.embedFont(boldItalB, { subset: false }),
      pdfDoc.embedFont(StandardFonts.Courier),
      pdfDoc.embedFont(StandardFonts.CourierBold),
      pdfDoc.embedFont(StandardFonts.TimesRoman),
      pdfDoc.embedFont(StandardFonts.TimesRomanBold),
      pdfDoc.embedFont(StandardFonts.TimesRomanItalic),
      pdfDoc.embedFont(StandardFonts.TimesRomanBoldItalic),
    ]);

    return new PdfFontPack(
      pdfDoc,
      sansRegular,
      sansBold,
      sansItalic,
      sansBoldItalic,
      monoRegular,
      monoBold,
      serifRegular,
      serifBold,
      serifItalic,
      serifBoldItalic,
      cjkResolver,
    );
  }

  private getCharSet(font: PDFFont): Set<number> {
    let set = this.charSets.get(font);
    if (!set) {
      set = new Set(font.getCharacterSet());
      this.charSets.set(font, set);
    }
    return set;
  }

  private async getCjkFont(script: CjkScript): Promise<PDFFont | null> {
    if (this.cjkFonts.has(script)) return this.cjkFonts.get(script) ?? null;

    let bytes: Uint8Array | null = null;
    if (this.cjkResolver instanceof Uint8Array) {
      bytes = this.cjkResolver;
    } else if (typeof this.cjkResolver === 'function') {
      bytes = await this.cjkResolver(script);
    } else {
      bytes = await defaultFetchCjkFont(script);
    }

    if (!bytes || bytes.length === 0) {
      this.cjkFonts.set(script, null);
      return null;
    }
    try {
      const embedded = await this.pdfDoc.embedFont(bytes, { subset: true });
      this.cjkFonts.set(script, embedded);
      return embedded;
    } catch {
      this.cjkFonts.set(script, null);
      return null;
    }
  }

  async resolveFontAndText(
    rawText: string,
    style: FontStyleKey,
  ): Promise<{ font: PDFFont; text: string }> {
    const cjkScript = detectCjkScript(rawText);
    if (cjkScript) {
      const cjkFont = await this.getCjkFont(cjkScript);
      if (cjkFont) {
        return {
          font: cjkFont,
          text: this.sanitizeForFont(rawText, cjkFont),
        };
      }
    }

    const fam = style.fontFamily ?? '';
    const isMono = style.code || /courier|consolas|mono|menlo/i.test(fam);
    const isSerif = /times|georgia|garamond|cambria|serif/i.test(fam) && !/sans/i.test(fam);
    const pureWinAnsi = isPureWinAnsi(rawText);

    if (isMono && pureWinAnsi) {
      return {
        font: style.bold ? this.monoBold : this.monoRegular,
        text: sanitizeForWinAnsi(rawText),
      };
    }
    if (isSerif && pureWinAnsi) {
      const font =
        style.bold && style.italic
          ? this.serifBoldItalic
          : style.bold
            ? this.serifBold
            : style.italic
              ? this.serifItalic
              : this.serifRegular;
      return { font, text: sanitizeForWinAnsi(rawText) };
    }

    const sans =
      style.bold && style.italic
        ? this.sansBoldItalic
        : style.bold
          ? this.sansBold
          : style.italic
            ? this.sansItalic
            : this.sansRegular;
    return {
      font: sans,
      text: this.sanitizeForFont(rawText, sans),
    };
  }

  private sanitizeForFont(rawText: string, font: PDFFont): string {
    const supported = this.getCharSet(font);
    let out = '';
    for (const ch of rawText) {
      const cp = ch.codePointAt(0)!;
      if (ch === '\r') continue;
      if (ch === '\t') {
        out += '  ';
        continue;
      }
      if (
        (cp >= 0x200b && cp <= 0x200f) ||
        cp === 0xfeff ||
        (cp < 0x20 && ch !== '\n')
      ) {
        continue;
      }
      if (ch === '\n' || supported.has(cp)) {
        out += ch;
        continue;
      }
      if (GLYPH_FALLBACKS[ch] !== undefined) {
        out += GLYPH_FALLBACKS[ch];
        continue;
      }
      const decomposed = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
      let mapped = '';
      for (const d of decomposed) {
        if (supported.has(d.codePointAt(0)!)) mapped += d;
      }
      out += mapped || '?';
    }
    return out;
  }
}
