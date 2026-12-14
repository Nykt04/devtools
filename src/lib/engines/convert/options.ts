export type PageSizePreset = 'fit' | 'a4' | 'letter' | 'a3' | 'a5';
export type PageOrientationOption = 'auto' | 'portrait' | 'landscape';
export type MarginPreset = 'none' | 'small' | 'big';
export type ScanFilterMode = 'none' | 'document' | 'bw';
export type HtmlViewportPreset = 'desktop-hd' | 'desktop' | 'tablet' | 'mobile';
export type HtmlMediaMode = 'screen' | 'print';
export type OcrMode = 'auto' | 'force' | 'off';
export type OcrLanguage = 'eng' | 'spa' | 'fra' | 'deu' | 'por' | 'ita';
export type PdfImageMode = 'pages' | 'extract-images';
export type PdfImageQuality = 'normal' | 'high';
export type PdfExcelSheetMode = 'auto' | 'single' | 'per-page';
export type PdfALevel = '1b' | '2b' | '3b';
export type PdfAMode = 'preserve' | 'flatten';

export interface ImageToPdfOptions {
  pageSize?: Extract<PageSizePreset, 'fit' | 'a4' | 'letter'>;
  pageOrientation?: PageOrientationOption;
  margin?: MarginPreset;
  mergeIntoSinglePdf?: boolean;
  scanFilter?: ScanFilterMode;
}

export interface HtmlToPdfOptions {
  viewport?: HtmlViewportPreset;
  pageSize?: Extract<PageSizePreset, 'a4' | 'letter' | 'a3' | 'a5'>;
  pageOrientation?: Exclude<PageOrientationOption, 'auto'>;
  margin?: MarginPreset;
  oneLongPage?: boolean;
  mediaMode?: HtmlMediaMode;
}

export interface PdfToImageOptions {
  mode?: PdfImageMode;
  quality?: PdfImageQuality;
}

export interface PdfToPdfAOptions {
  level?: PdfALevel;
  mode?: PdfAMode;
}

export const DEFAULT_IMAGE_TO_PDF_OPTIONS: Required<ImageToPdfOptions> = {
  pageSize: 'fit',
  pageOrientation: 'auto',
  margin: 'none',
  mergeIntoSinglePdf: true,
  scanFilter: 'none',
};

export const DEFAULT_HTML_TO_PDF_OPTIONS: Required<HtmlToPdfOptions> = {
  viewport: 'desktop',
  pageSize: 'a4',
  pageOrientation: 'portrait',
  margin: 'small',
  oneLongPage: false,
  mediaMode: 'screen',
};

export const DEFAULT_PDF_TO_IMAGE_OPTIONS: Required<PdfToImageOptions> = {
  mode: 'pages',
  quality: 'normal',
};

export const DEFAULT_PDF_TO_PDFA_OPTIONS: Required<PdfToPdfAOptions> = {
  level: '2b',
  mode: 'preserve',
};

export const MARGIN_PT: Record<MarginPreset, number> = {
  none: 0,
  small: 20,
  big: 48,
};

export const HTML_VIEWPORT_WIDTH_PX: Record<HtmlViewportPreset, number> = {
  'desktop-hd': 1440,
  desktop: 1280,
  tablet: 768,
  mobile: 375,
};

export const PAGE_SIZE_PT: Record<Exclude<PageSizePreset, 'fit'>, { width: number; height: number }> = {
  a3: { width: 841.89, height: 1190.55 },
  a4: { width: 595.28, height: 841.89 },
  a5: { width: 419.53, height: 595.28 },
  letter: { width: 612, height: 792 },
};

export const OCR_LANGUAGES: readonly OcrLanguage[] = [
  'eng',
  'spa',
  'fra',
  'deu',
  'por',
  'ita',
];

export const OCR_LANGUAGE_LABELS: Record<OcrLanguage, string> = {
  eng: 'English',
  spa: 'Spanish',
  fra: 'French',
  deu: 'German',
  por: 'Portuguese',
  ita: 'Italian',
};

export function resolvePageDimensionsPt(
  size: Exclude<PageSizePreset, 'fit'>,
  orientation: Exclude<PageOrientationOption, 'auto'>,
): { width: number; height: number } {
  const base = PAGE_SIZE_PT[size];
  return orientation === 'landscape'
    ? { width: base.height, height: base.width }
    : { width: base.width, height: base.height };
}
