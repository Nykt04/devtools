'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Code2,
  Info,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { FileDrop } from '@/components/tool-ui/FileDrop';
import { ProgressBar } from '@/components/tool-ui/ProgressBar';
import { ResultCard } from '@/components/tool-ui/ResultCard';
import { ErrorBox } from '@/components/tool-ui/ErrorBox';
import { formatToolError } from '@/components/tool-ui/error-message';
import { checkSize, formatBytes } from '@/lib/file-utils';
import { clearHandoff, peekHandoff } from '@/lib/handoff-store';
import type { ConversionFidelity } from '@/lib/engines/convert';
import {
  detectFormat,
  filterTargetsForPreset,
  getCommonTargetFormats,
  getFormatInfo,
  isImageFormat,
  type FileFormat,
} from '@/lib/engines/convert/formats';
import {
  DEFAULT_HTML_TO_PDF_OPTIONS,
  DEFAULT_IMAGE_TO_PDF_OPTIONS,
  DEFAULT_PDF_TO_IMAGE_OPTIONS,
  DEFAULT_PDF_TO_PDFA_OPTIONS,
  OCR_LANGUAGES,
  OCR_LANGUAGE_LABELS,
  type HtmlMediaMode,
  type HtmlToPdfOptions,
  type HtmlViewportPreset,
  type ImageToPdfOptions,
  type MarginPreset,
  type OcrLanguage,
  type OcrMode,
  type PageOrientationOption,
  type PdfALevel,
  type PdfAMode,
  type PdfExcelSheetMode,
  type PdfImageMode,
  type PdfImageQuality,
  type ScanFilterMode,
} from '@/lib/engines/convert/options';
import type { EngineResult, ProcessPhase } from '@/lib/engines/types';
import { getTool, type ConverterPreset } from '@/tools/registry';

const DEFAULT_SLUG = 'file-converter';

const SUPPORTED_GROUPS = [
  {
    title: 'Documents & Archival',
    summary: 'PDF ↔ Word (.docx), PowerPoint (.pptx), PDF/A (1b/2b/3b), Markdown, HTML, TXT',
  },
  {
    title: 'Spreadsheets & Data',
    summary: 'PDF → Excel (.xlsx), Excel (.xlsx/.xls) ↔ CSV, TSV, JSON, YAML, PDF, Word',
  },
  {
    title: 'Images & Scan to PDF',
    summary: 'PNG, JPG, WebP, AVIF, GIF, BMP → PDF (ordered, scan filters), Word, or Image',
  },
  {
    title: 'Audio & Video',
    summary: 'MP4, MOV, WebM, MKV, AVI, MP3, WAV, OGG, M4A, FLAC → GIF / Media',
  },
] as const;

const MULTI_SHEET_TARGETS = new Set<FileFormat>([
  'pdf',
  'docx',
  'html',
  'md',
  'txt',
  'json',
  'yaml',
]);

function supportsFidelityChoice(source: FileFormat, target: FileFormat): boolean {
  if (source === 'pdf' && (target === 'docx' || target === 'html')) return true;
  if ((source === 'docx' || source === 'html') && target === 'pdf') return true;
  return false;
}

function defaultFidelityFor(source: FileFormat, target: FileFormat): ConversionFidelity {
  if (source === 'pdf' && (target === 'docx' || target === 'html')) return 'editable';
  return 'exact';
}

function getLegacyOfficeMessage(filename: string): string | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.doc')) {
    return `Legacy binary .doc files ("${filename}") are not supported in browser-local mode. Open and save as .docx in Word or LibreOffice first.`;
  }
  if (lower.endsWith('.ppt')) {
    return `Legacy binary .ppt files ("${filename}") are not supported in browser-local mode. Open and save as .pptx in PowerPoint or LibreOffice first.`;
  }
  return null;
}

function getUnsupportedFormatMessage(
  file: File,
  toolName: string,
  preset?: ConverterPreset,
): string {
  const legacy = getLegacyOfficeMessage(file.name);
  if (legacy) return legacy;
  if (preset) {
    const expected = preset.sourceFormats.map((f) => getFormatInfo(f).label).join(', ');
    return `"${file.name}" is not supported by ${toolName}. Expected: ${expected}. Use Universal File Converter for other file types.`;
  }
  return `Unsupported format for "${file.name}". Try PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx/.xls), CSV, TSV, JSON, YAML, Markdown, HTML, TXT, image, audio, or video.`;
}

function isFileAllowedByPreset(file: File, preset?: ConverterPreset): boolean {
  const fmt = detectFormat(file);
  if (!fmt) return false;
  if (!preset) return true;
  return preset.sourceFormats.includes(fmt);
}

function getContextualNotice(
  sources: FileFormat[],
  target: FileFormat,
  fidelity: ConversionFidelity,
  pdfImageMode: PdfImageMode,
): string | null {
  if (sources.length === 0) return null;
  const first = sources[0];
  const allSame = sources.every((s) => s === first);
  const allImages = sources.every((s) => isImageFormat(s));

  if (sources.some((s) => getFormatInfo(s).category === 'Audio & Video')) {
    return 'First media conversion downloads the local FFmpeg engine (~30 MB), cached automatically for offline reuse.';
  }
  if (allImages && target === 'pdf') {
    return 'Images convert 100% locally in your selected order. Use Up/Down controls to adjust PDF page sequence or switch to Separate PDFs (ZIP).';
  }
  if (allSame && first === 'pdf' && (target === 'png' || target === 'jpg' || target === 'webp')) {
    return pdfImageMode === 'extract-images'
      ? 'Extracts original embedded raster images from the PDF. Single images download directly; multiple images export as a ZIP archive.'
      : 'Renders each PDF page to an image. Single-page PDFs download directly; multi-page PDFs export as a ZIP archive.';
  }
  if (allSame && first === 'pdf' && target === 'pdfa') {
    return 'Browser-local PDF/A adds ISO XMP (pdfaid) metadata, a bundled static sRGB ICC profile, trailer ID, and strips scripts/multimedia. Note: strict veraPDF regulatory certification for third-party proprietary fonts may require desktop validation.';
  }
  if (allSame && first === 'pdf' && target === 'xlsx') {
    return 'Extracts PDF tables into an editable Excel workbook with merged cells, borders, cell shading, fit-to-width print setup, and typed numbers, currencies, percentages, and dates.';
  }
  if (allSame && first === 'pdf' && target === 'pptx') {
    return 'Reconstructs each PDF page as an editable PowerPoint slide preserving text formatting, tables, hyperlinks, and embedded images.';
  }
  if (allSame && first === 'pdf' && target === 'docx') {
    return fidelity === 'editable'
      ? 'Builds an editable Word document preserving page size, fonts, alignment, links, tables, and embedded images. Scanned pages can use local browser OCR (~15 MB on first use, cached offline).'
      : 'Embeds each PDF page as a high-res image inside Word — pixel-identical layout, but text is not editable.';
  }
  if (allSame && first === 'pdf' && target === 'html') {
    return fidelity === 'editable'
      ? 'Reconstructs semantic HTML with multi-column layout, merged tables, hyperlinks, and embedded images.'
      : 'Embeds each PDF page as a high-res image inside HTML — pixel-identical layout, but text is not editable.';
  }
  if (allSame && supportsFidelityChoice(first, target)) {
    const legacyNote =
      first === 'docx'
        ? ' (Note: legacy binary .doc files must be saved as .docx before converting locally.)'
        : '';
    return fidelity === 'exact'
      ? `1:1 Exact Layout exports a selectable vector PDF preserving page geometry, embedded Unicode fonts, links, headers/footers, and table pagination.${legacyNote}`
      : `Visual Page Snapshot renders pages as high-resolution images inside PDF — useful for complex CSS Grid or floating WordArt layouts.${legacyNote}`;
  }
  if (sources.some((s) => s === 'docx' || s === 'pptx')) {
    return 'Browser-local Office conversion supports modern .docx and .pptx files; legacy binary .doc/.ppt files must be saved as .docx/.pptx first.';
  }
  return null;
}

export default function FileConverterTool({ slug = DEFAULT_SLUG }: { slug?: string }) {
  const tool = getTool(slug)!;
  const preset = tool.converterPreset;
  const allowHtmlPaste = !preset || Boolean(preset.allowHtmlPaste);
  const addInputRef = useRef<HTMLInputElement>(null);

  const [initialState] = useState<{
    files: File[];
    target: FileFormat | null;
    error: string | null;
  }>(() => {
    const handed = peekHandoff(slug);
    if (handed.length === 0) {
      return { files: [], target: null, error: null };
    }
    const invalid = handed.find((f) => !isFileAllowedByPreset(f, preset));
    if (invalid) {
      return {
        files: handed.length === 1 ? handed : [],
        target: null,
        error: getUnsupportedFormatMessage(invalid, tool.name, preset),
      };
    }
    const common = filterTargetsForPreset(
      getCommonTargetFormats(handed),
      preset?.targetFormats,
    );
    if (common.length === 0) {
      return {
        files: [],
        target: null,
        error: 'The handed-off files do not share a compatible target format.',
      };
    }
    return { files: handed, target: common[0].id, error: null };
  });

  const [files, setFiles] = useState<File[]>(initialState.files);
  const [target, setTarget] = useState<FileFormat | null>(initialState.target);
  const [emptyMode, setEmptyMode] = useState<'files' | 'html'>('files');
  const [htmlInput, setHtmlInput] = useState('');
  const [htmlError, setHtmlError] = useState<string | null>(null);

  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string>('__all__');
  const [fidelityOverride, setFidelityOverride] = useState<ConversionFidelity | null>(null);

  // PDF OCR & Excel sheet options
  const [ocrMode, setOcrMode] = useState<OcrMode>('auto');
  const [ocrLanguage, setOcrLanguage] = useState<OcrLanguage>('eng');
  const [excelSheetMode, setExcelSheetMode] = useState<PdfExcelSheetMode>('auto');

  // Excel -> PDF options
  const [excelPageOrientation, setExcelPageOrientation] =
    useState<PageOrientationOption>('auto');
  const [excelFitToWidth, setExcelFitToWidth] = useState(true);

  // Images -> PDF options
  const [imgPageSize, setImgPageSize] = useState<
    NonNullable<ImageToPdfOptions['pageSize']>
  >(DEFAULT_IMAGE_TO_PDF_OPTIONS.pageSize);
  const [imgOrientation, setImgOrientation] = useState<PageOrientationOption>(
    DEFAULT_IMAGE_TO_PDF_OPTIONS.pageOrientation,
  );
  const [imgMargin, setImgMargin] = useState<MarginPreset>(
    DEFAULT_IMAGE_TO_PDF_OPTIONS.margin,
  );
  const [imgMerge, setImgMerge] = useState<boolean>(
    DEFAULT_IMAGE_TO_PDF_OPTIONS.mergeIntoSinglePdf,
  );
  const [imgScanFilter, setImgScanFilter] = useState<ScanFilterMode>(
    DEFAULT_IMAGE_TO_PDF_OPTIONS.scanFilter,
  );

  // HTML -> PDF options
  const [htmlViewport, setHtmlViewport] = useState<HtmlViewportPreset>(
    DEFAULT_HTML_TO_PDF_OPTIONS.viewport,
  );
  const [htmlPageSize, setHtmlPageSize] = useState<
    NonNullable<HtmlToPdfOptions['pageSize']>
  >(DEFAULT_HTML_TO_PDF_OPTIONS.pageSize);
  const [htmlOrientation, setHtmlOrientation] = useState<
    NonNullable<HtmlToPdfOptions['pageOrientation']>
  >(DEFAULT_HTML_TO_PDF_OPTIONS.pageOrientation);
  const [htmlMargin, setHtmlMargin] = useState<MarginPreset>(
    DEFAULT_HTML_TO_PDF_OPTIONS.margin,
  );
  const [htmlOneLongPage, setHtmlOneLongPage] = useState<boolean>(
    DEFAULT_HTML_TO_PDF_OPTIONS.oneLongPage,
  );
  const [htmlMediaMode, setHtmlMediaMode] = useState<HtmlMediaMode>(
    DEFAULT_HTML_TO_PDF_OPTIONS.mediaMode,
  );

  // PDF -> Images options
  const [pdfImageMode, setPdfImageMode] = useState<PdfImageMode>(
    DEFAULT_PDF_TO_IMAGE_OPTIONS.mode,
  );
  const [pdfImageQuality, setPdfImageQuality] = useState<PdfImageQuality>(
    DEFAULT_PDF_TO_IMAGE_OPTIONS.quality,
  );

  // PDF -> PDF/A options
  const [pdfALevel, setPdfALevel] = useState<PdfALevel>(
    DEFAULT_PDF_TO_PDFA_OPTIONS.level,
  );
  const [pdfAMode, setPdfAMode] = useState<PdfAMode>(
    DEFAULT_PDF_TO_PDFA_OPTIONS.mode,
  );

  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<ProcessPhase>('process');
  const [result, setResult] = useState<EngineResult | null>(null);
  const [error, setError] = useState<string | null>(initialState.error);
  const [queueError, setQueueError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const detectedFormats = useMemo(
    () => files.map((f) => detectFormat(f)),
    [files],
  );
  const validFormats = useMemo(
    () => detectedFormats.filter((fmt): fmt is FileFormat => fmt !== null),
    [detectedFormats],
  );
  const singleSourceFormat = files.length === 1 ? detectedFormats[0] : null;

  const targetOptions = useMemo(
    () => filterTargetsForPreset(getCommonTargetFormats(files), preset?.targetFormats),
    [files, preset?.targetFormats],
  );

  const activeTarget = useMemo(() => {
    if (targetOptions.length === 0) return null;
    if (target && targetOptions.some((t) => t.id === target)) return target;
    return targetOptions[0].id;
  }, [target, targetOptions]);

  useEffect(() => {
    clearHandoff(slug);
    return () => abortRef.current?.abort();
  }, [slug]);

  useEffect(() => {
    if (
      files.length !== 1 ||
      (singleSourceFormat !== 'xlsx' && singleSourceFormat !== 'xls')
    ) {
      return;
    }
    const targetFile = files[0];
    let cancelled = false;

    (async () => {
      try {
        const { getSpreadsheetSheetNames } = await import('@/lib/engines/convert');
        const names = await getSpreadsheetSheetNames(targetFile, singleSourceFormat);
        if (!cancelled) {
          setSheetNames(names);
          setSelectedSheet('__all__');
        }
      } catch {
        if (!cancelled) {
          setSheetNames([]);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [files, singleSourceFormat]);

  const reset = () => {
    abortRef.current?.abort();
    setFiles([]);
    setTarget(null);
    setFidelityOverride(null);
    setSheetNames([]);
    setSelectedSheet('__all__');
    setResult(null);
    setError(null);
    setQueueError(null);
    setHtmlError(null);
    setRunning(false);
    setProgress(0);
  };

  const handleInitialFiles = (incoming: File[]) => {
    if (incoming.length === 0) return;
    setFidelityOverride(null);
    setSheetNames([]);
    setSelectedSheet('__all__');
    setResult(null);
    setQueueError(null);

    const invalid = incoming.find((f) => !isFileAllowedByPreset(f, preset));
    if (invalid) {
      if (incoming.length === 1) {
        setFiles([invalid]);
      } else {
        setFiles([]);
      }
      setTarget(null);
      setError(getUnsupportedFormatMessage(invalid, tool.name, preset));
      return;
    }

    const common = filterTargetsForPreset(
      getCommonTargetFormats(incoming),
      preset?.targetFormats,
    );
    if (common.length === 0) {
      setFiles([]);
      setTarget(null);
      setError(
        'The selected files do not share a compatible target format. Drop files of the same type or compatible formats.',
      );
      return;
    }

    setError(null);
    setFiles(incoming);
    setTarget(common[0].id);
  };

  const handleAddFiles = (more: File[]) => {
    if (more.length === 0) return;
    setQueueError(null);

    const blocked = more.find((f) => checkSize(f, tool) === 'block');
    if (blocked) {
      setQueueError(
        `${blocked.name} exceeds the ${tool.maxRecommendedMB.block} MB browser memory limit for ${tool.name}.`,
      );
      return;
    }

    const invalid = more.find((f) => !isFileAllowedByPreset(f, preset));
    if (invalid) {
      setQueueError(getUnsupportedFormatMessage(invalid, tool.name, preset));
      return;
    }

    const nextFiles = [...files, ...more];
    const common = filterTargetsForPreset(
      getCommonTargetFormats(nextFiles),
      preset?.targetFormats,
    );
    if (common.length === 0) {
      const names = more.map((f) => f.name).join(', ');
      setQueueError(
        `Cannot add "${names}": these files do not share a compatible output format with your current queue.`,
      );
      return;
    }

    setFiles(nextFiles);
    setError(null);
    setResult(null);
    if (!target || !common.some((opt) => opt.id === target)) {
      setTarget(common[0].id);
      setFidelityOverride(null);
    }
  };

  const moveFile = (idx: number, delta: -1 | 1) => {
    setFiles((prev) => {
      const next = [...prev];
      const swapIdx = idx + delta;
      if (swapIdx < 0 || swapIdx >= next.length) return prev;
      [next[idx], next[swapIdx]] = [next[swapIdx], next[idx]];
      return next;
    });
  };

  const removeFile = (idx: number) => {
    setQueueError(null);
    setFiles((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      if (next.length === 0) {
        setTarget(null);
        setFidelityOverride(null);
        setSheetNames([]);
        setSelectedSheet('__all__');
        setError(null);
      }
      return next;
    });
  };

  const handleLoadHtml = async () => {
    setHtmlError(null);
    try {
      const { validateHtmlOrUrlInput } = await import('@/lib/engines/convert');
      const validated = validateHtmlOrUrlInput(htmlInput);
      const htmlFile = new File([validated.html], 'webpage.html', {
        type: 'text/html',
      });
      setFiles([htmlFile]);
      setTarget('pdf');
      setFidelityOverride(null);
      setSheetNames([]);
      setSelectedSheet('__all__');
      setResult(null);
      setError(null);
      setQueueError(null);
    } catch (err) {
      setHtmlError(
        err instanceof Error ? err.message : 'Enter valid HTML source to convert.',
      );
    }
  };

  const allImages =
    files.length > 0 &&
    detectedFormats.every((fmt) => fmt !== null && isImageFormat(fmt));
  const allPdf =
    files.length > 0 && detectedFormats.every((fmt) => fmt === 'pdf');
  const allHtml =
    files.length > 0 && detectedFormats.every((fmt) => fmt === 'html');
  const allDocx =
    files.length > 0 && detectedFormats.every((fmt) => fmt === 'docx');
  const allExcel =
    files.length > 0 &&
    detectedFormats.every((fmt) => fmt === 'xlsx' || fmt === 'xls');
  const anyMedia = validFormats.some(
    (fmt) => getFormatInfo(fmt).category === 'Audio & Video',
  );

  const fidelitySource: FileFormat | null = allPdf
    ? 'pdf'
    : allDocx
      ? 'docx'
      : allHtml
        ? 'html'
        : singleSourceFormat;

  const effectiveFidelity: ConversionFidelity =
    fidelityOverride ??
    (fidelitySource && activeTarget
      ? defaultFidelityFor(fidelitySource, activeTarget)
      : 'exact');

  const handleRun = async () => {
    if (files.length === 0 || !activeTarget) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError(null);
    setQueueError(null);
    setResult(null);
    setProgress(0);
    setPhase('process');

    const effectiveSheet =
      files.length === 1 &&
      (singleSourceFormat === 'xlsx' || singleSourceFormat === 'xls') &&
      sheetNames.length > 1
        ? MULTI_SHEET_TARGETS.has(activeTarget)
          ? selectedSheet
          : selectedSheet === '__all__'
            ? sheetNames[0]
            : selectedSheet
        : undefined;

    try {
      const { convertBatch } = await import('@/lib/engines/convert');
      const out = await convertBatch(files, {
        target: activeTarget,
        fidelity: effectiveFidelity,
        ocr: ocrMode !== 'off',
        ocrMode,
        ocrLanguage,
        sheetName: effectiveSheet,
        excelSheetMode,
        excelPageOrientation,
        excelFitToWidth,
        imageToPdf: {
          pageSize: imgPageSize,
          pageOrientation: imgOrientation,
          margin: imgMargin,
          mergeIntoSinglePdf: imgMerge,
          scanFilter: imgScanFilter,
        },
        htmlToPdf: {
          viewport: htmlViewport,
          pageSize: htmlPageSize,
          pageOrientation: htmlOrientation,
          margin: htmlMargin,
          oneLongPage: htmlOneLongPage,
          mediaMode: htmlMediaMode,
        },
        pdfToImage: {
          mode: pdfImageMode,
          quality: pdfImageQuality,
        },
        pdfToPdfA: {
          level: pdfALevel,
          mode: pdfAMode,
        },
        signal: controller.signal,
        onProgress: (p, ph) => {
          setProgress(p);
          if (ph) setPhase(ph);
        },
      });
      setResult(out);
    } catch (err) {
      const msg = formatToolError(err, anyMedia);
      if (msg) {
        console.error('[file-converter]', err);
        setError(msg);
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  if (result) {
    const isImageResult = result.blob.type.startsWith('image/');
    return (
      <ResultCard
        result={result}
        originalFile={files.length === 1 ? files[0] : undefined}
        showSizeWarning={false}
        onReset={reset}
        preview={
          isImageResult
            ? (url) => (
                <div className="overflow-hidden border-[3px] border-nb-ink bg-nb-bg p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={url}
                    alt={result.filename}
                    className="mx-auto max-h-72 object-contain"
                  />
                </div>
              )
            : undefined
        }
      />
    );
  }

  const activeTargetInfo = activeTarget ? getFormatInfo(activeTarget) : null;
  const showFidelityToggle =
    fidelitySource !== null &&
    activeTarget !== null &&
    supportsFidelityChoice(fidelitySource, activeTarget);

  const showOcrControls =
    allPdf &&
    (activeTarget === 'txt' ||
      activeTarget === 'md' ||
      activeTarget === 'xlsx' ||
      activeTarget === 'pptx' ||
      ((activeTarget === 'docx' || activeTarget === 'html') &&
        effectiveFidelity === 'editable'));

  const showImageToPdfPanel = allImages && activeTarget === 'pdf';
  const showHtmlToPdfPanel = allHtml && activeTarget === 'pdf';
  const showExcelToPdfPanel = allExcel && activeTarget === 'pdf';
  const showPdfToImagePanel =
    allPdf &&
    (activeTarget === 'png' || activeTarget === 'jpg' || activeTarget === 'webp');
  const showPdfToPdfAPanel = allPdf && activeTarget === 'pdfa';

  const notice =
    validFormats.length === files.length && activeTarget
      ? getContextualNotice(validFormats, activeTarget, effectiveFidelity, pdfImageMode)
      : null;
  const supportsAllSheets = activeTarget ? MULTI_SHEET_TARGETS.has(activeTarget) : true;
  const acceptAttr = [...tool.accept.mimeTypes, ...tool.accept.extensions].join(',');

  return (
    <div className="space-y-5">
      {files.length === 0 ? (
        <div className="space-y-5">
          {allowHtmlPaste && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={emptyMode === 'files'}
                onClick={() => {
                  setEmptyMode('files');
                  setHtmlError(null);
                }}
                className={`nb-btn text-xs ${
                  emptyMode === 'files' ? 'nb-btn-primary' : 'nb-btn-secondary'
                }`}
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Files
              </button>
              <button
                type="button"
                aria-pressed={emptyMode === 'html'}
                onClick={() => {
                  setEmptyMode('html');
                  setError(null);
                }}
                className={`nb-btn text-xs ${
                  emptyMode === 'html' ? 'nb-btn-primary' : 'nb-btn-secondary'
                }`}
              >
                <Code2 className="h-3.5 w-3.5" />
                Paste HTML / URL
              </button>
            </div>
          )}

          {!allowHtmlPaste || emptyMode === 'files' ? (
            <FileDrop
              tool={tool}
              multipleOverride
              onFiles={handleInitialFiles}
            />
          ) : (
            <div className="space-y-3 border-[3px] border-nb-ink bg-nb-bg p-4">
              <label className="block space-y-1.5 text-sm">
                <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                  HTML Source or Webpage URL
                </span>
                <textarea
                  value={htmlInput}
                  onChange={(e) => {
                    setHtmlInput(e.target.value);
                    if (htmlError) setHtmlError(null);
                  }}
                  placeholder={'<!DOCTYPE html>\n<html>\n  <body><h1>Hello PDF</h1></body>\n</html>'}
                  rows={7}
                  className="nb-input w-full font-mono text-xs"
                />
              </label>

              <div className="nb-alert-warn flex items-start gap-2 px-3 py-2 text-xs font-bold">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-nb-ink" />
                <span className="min-w-0 break-words">
                  100% browser-local: external URLs are not fetched for privacy and CORS reasons. Save a webpage as <code>.html</code> or paste its HTML source above. External <code>&lt;script&gt;</code>, <code>&lt;img&gt;</code>, and <code>&lt;link&gt;</code> URLs are stripped locally.
                </span>
              </div>

              {htmlError && (
                <div className="nb-alert-error px-3.5 py-2.5 text-xs font-bold">
                  <p className="min-w-0 break-words leading-relaxed text-nb-invert-ink [overflow-wrap:anywhere]">
                    {htmlError}
                  </p>
                </div>
              )}

              <button
                type="button"
                onClick={handleLoadHtml}
                className="nb-btn nb-btn-primary text-sm"
              >
                Load HTML for PDF
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          )}

          {!preset ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {SUPPORTED_GROUPS.map((group) => (
                <div
                  key={group.title}
                  className="border-[3px] border-nb-ink bg-nb-bg px-4 py-3 text-xs"
                >
                  <div className="font-extrabold uppercase tracking-wide text-nb-ink">
                    {group.title}
                  </div>
                  <p className="mt-1 font-medium text-nb-muted">{group.summary}</p>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs font-semibold text-nb-muted">
              Need a different format pair?{' '}
              <Link
                href="/tools/file-converter"
                className="font-extrabold text-nb-ink underline decoration-2 underline-offset-2 hover:text-nb-accent"
              >
                Open Universal File Converter →
              </Link>
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                Queued files ({files.length})
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={addInputRef}
                  type="file"
                  accept={acceptAttr}
                  multiple
                  className="sr-only"
                  aria-label="Add more files to queue"
                  onChange={(e) => {
                    if (e.target.files) {
                      handleAddFiles(Array.from(e.target.files));
                    }
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => addInputRef.current?.click()}
                  disabled={running}
                  className="nb-btn nb-btn-secondary !px-2.5 !py-1 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add files
                </button>
                <button
                  type="button"
                  onClick={reset}
                  disabled={running}
                  className="font-bold text-xs text-nb-ink underline decoration-2 underline-offset-2 hover:text-nb-accent disabled:opacity-50"
                >
                  {files.length > 1 ? 'Clear files' : 'Change file'}
                </button>
              </div>
            </div>

            <ul className="space-y-2">
              {files.map((queuedFile, idx) => {
                const fmt = detectedFormats[idx];
                const fmtInfo = fmt ? getFormatInfo(fmt) : null;
                return (
                  <li
                    key={`${queuedFile.name}-${queuedFile.size}-${idx}`}
                    className="flex items-center justify-between gap-2 border-[3px] border-nb-ink bg-nb-bg px-3 py-2.5 text-sm"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 font-mono text-xs font-bold text-nb-muted">
                          {idx + 1}.
                        </span>
                        <span
                          className="min-w-0 flex-1 truncate font-extrabold text-nb-ink"
                          title={queuedFile.name}
                        >
                          {queuedFile.name}
                        </span>
                        {fmtInfo && (
                          <span className="nb-tag shrink-0 !bg-nb-accent font-mono text-[11px] !text-nb-accent-ink">
                            {fmtInfo.label}
                          </span>
                        )}
                      </div>
                      <span className="block text-xs font-semibold text-nb-muted">
                        ({formatBytes(queuedFile.size)})
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveFile(idx, -1)}
                        disabled={running || idx === 0}
                        aria-label={`Move ${queuedFile.name} up`}
                        className="border-2 border-nb-ink bg-nb-surface p-1 text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveFile(idx, 1)}
                        disabled={running || idx === files.length - 1}
                        aria-label={`Move ${queuedFile.name} down`}
                        className="border-2 border-nb-ink bg-nb-surface p-1 text-nb-ink hover:bg-nb-accent hover:text-nb-accent-ink disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeFile(idx)}
                        disabled={running}
                        aria-label={`Remove ${queuedFile.name}`}
                        className="border-2 border-nb-ink bg-nb-surface p-1 text-nb-ink hover:bg-nb-invert-bg hover:text-nb-invert-ink disabled:opacity-30"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            {queueError && (
              <div className="nb-alert-error flex items-start justify-between gap-2 px-3.5 py-2.5 text-xs font-bold">
                <p className="min-w-0 flex-1 break-words leading-relaxed text-nb-invert-ink [overflow-wrap:anywhere]">
                  {queueError}
                </p>
                <button
                  type="button"
                  onClick={() => setQueueError(null)}
                  className="shrink-0 underline decoration-2 underline-offset-2 text-nb-invert-ink"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>

          {targetOptions.length > 0 && (
            <>
              {files.length === 1 &&
                (singleSourceFormat === 'xlsx' || singleSourceFormat === 'xls') &&
                sheetNames.length > 1 && (
                  <label className="block max-w-sm space-y-1.5 text-sm">
                    <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                      Excel sheet
                    </span>
                    <select
                      value={
                        !supportsAllSheets && selectedSheet === '__all__'
                          ? sheetNames[0]
                          : selectedSheet
                      }
                      onChange={(e) => setSelectedSheet(e.target.value)}
                      disabled={running}
                      className="nb-input w-full"
                    >
                      {supportsAllSheets && (
                        <option value="__all__">All sheets ({sheetNames.length})</option>
                      )}
                      {sheetNames.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

              {targetOptions.length > 1 ? (
                <div className="space-y-2.5">
                  <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                    Convert to
                  </span>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                    {targetOptions.map((opt) => {
                      const selected = opt.id === activeTarget;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={selected}
                          disabled={running}
                          onClick={() => {
                            setTarget(opt.id);
                            setFidelityOverride(null);
                          }}
                          className={`flex min-w-0 flex-col items-start border-[3px] border-nb-ink px-3.5 py-2.5 text-left transition-colors disabled:opacity-50 ${
                            selected
                              ? 'bg-nb-accent text-nb-accent-ink shadow-[3px_3px_0_0_var(--nb-shadow)]'
                              : 'bg-nb-surface text-nb-ink hover:bg-nb-bg'
                          }`}
                        >
                          <span className="font-mono text-sm font-black uppercase">
                            {opt.label}
                          </span>
                          <span
                            className={`mt-0.5 w-full truncate text-xs font-medium ${
                              selected ? 'text-nb-accent-ink/85' : 'text-nb-muted'
                            }`}
                          >
                            {opt.shortDesc}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                activeTargetInfo && (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-[3px] border-nb-ink bg-nb-bg px-3.5 py-2.5 text-xs">
                    <span className="font-extrabold uppercase tracking-wide text-nb-ink">
                      Output format:{' '}
                      <span className="nb-tag ml-1 !bg-nb-accent font-mono !text-nb-accent-ink">
                        {activeTargetInfo.label}
                      </span>
                    </span>
                    <span className="font-semibold text-nb-muted">
                      {activeTargetInfo.shortDesc}
                    </span>
                  </div>
                )
              )}

              {showFidelityToggle && fidelitySource && (
                <div className="space-y-2">
                  <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                    Conversion mode
                  </span>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {(fidelitySource === 'pdf'
                      ? ([
                          {
                            id: 'editable' as const,
                            label:
                              activeTarget === 'docx'
                                ? 'Editable 1:1 Word (Recommended)'
                                : 'Editable Layout (Recommended)',
                            desc:
                              activeTarget === 'docx'
                                ? 'Preserves layout, tables & text; OCR for scans'
                                : 'Semantic HTML with tables, columns & links',
                          },
                          {
                            id: 'snapshot' as const,
                            label: 'Visual Page Snapshot (Image)',
                            desc:
                              activeTarget === 'docx'
                                ? 'Pixel-identical page image inside Word'
                                : 'Pixel-identical page image inside HTML',
                          },
                        ] as const)
                      : ([
                          {
                            id: 'exact' as const,
                            label: '1:1 Exact Layout',
                            desc: 'Selectable vector PDF with fonts, tables & links',
                          },
                          {
                            id: 'snapshot' as const,
                            label: 'Visual Page Snapshot (Image)',
                            desc: 'Raster page capture for complex CSS/WordArt',
                          },
                        ] as const)
                    ).map((modeOpt) => {
                      const active = effectiveFidelity === modeOpt.id;
                      return (
                        <button
                          key={modeOpt.id}
                          type="button"
                          aria-pressed={active}
                          disabled={running}
                          onClick={() => setFidelityOverride(modeOpt.id)}
                          className={`flex min-w-0 flex-col items-start border-[3px] border-nb-ink px-3.5 py-2 text-left transition-colors disabled:opacity-50 ${
                            active
                              ? 'bg-nb-accent text-nb-accent-ink shadow-[3px_3px_0_0_var(--nb-shadow)]'
                              : 'bg-nb-surface text-nb-ink hover:bg-nb-bg'
                          }`}
                        >
                          <span className="text-xs font-black uppercase">{modeOpt.label}</span>
                          <span
                            className={`mt-0.5 w-full truncate text-xs font-medium ${
                              active ? 'text-nb-accent-ink/85' : 'text-nb-muted'
                            }`}
                          >
                            {modeOpt.desc}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {showImageToPdfPanel && (
                <div className="space-y-3 border-[3px] border-nb-ink bg-nb-bg p-3.5">
                  <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                    Images / Scan to PDF Options
                  </span>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">Page size</span>
                      <select
                        value={imgPageSize}
                        onChange={(e) =>
                          setImgPageSize(
                            e.target.value as NonNullable<ImageToPdfOptions['pageSize']>,
                          )
                        }
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="fit">Fit to image</option>
                        <option value="a4">A4 (210 × 297 mm)</option>
                        <option value="letter">US Letter (8.5 × 11 in)</option>
                      </select>
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">Orientation</span>
                      <select
                        value={imgOrientation}
                        onChange={(e) =>
                          setImgOrientation(e.target.value as PageOrientationOption)
                        }
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="auto">Auto (match image)</option>
                        <option value="portrait">Portrait</option>
                        <option value="landscape">Landscape</option>
                      </select>
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">Margin</span>
                      <select
                        value={imgMargin}
                        onChange={(e) => setImgMargin(e.target.value as MarginPreset)}
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="none">No margin (0 pt)</option>
                        <option value="small">Small (20 pt)</option>
                        <option value="big">Big (48 pt)</option>
                      </select>
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">Scan enhancement</span>
                      <select
                        value={imgScanFilter}
                        onChange={(e) =>
                          setImgScanFilter(e.target.value as ScanFilterMode)
                        }
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="none">Original (None)</option>
                        <option value="document">Document Enhance (Whiteboard/Scan)</option>
                        <option value="bw">Black &amp; White Scan (Binarize)</option>
                      </select>
                    </label>
                  </div>

                  {files.length > 1 && (
                    <div className="space-y-1.5">
                      <span className="block text-xs font-bold text-nb-ink">
                        Multi-image output
                      </span>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          aria-pressed={imgMerge}
                          disabled={running}
                          onClick={() => setImgMerge(true)}
                          className={`nb-btn !px-3 !py-1.5 text-xs ${
                            imgMerge ? 'nb-btn-primary' : 'nb-btn-secondary'
                          }`}
                        >
                          Merge into single PDF
                        </button>
                        <button
                          type="button"
                          aria-pressed={!imgMerge}
                          disabled={running}
                          onClick={() => setImgMerge(false)}
                          className={`nb-btn !px-3 !py-1.5 text-xs ${
                            !imgMerge ? 'nb-btn-primary' : 'nb-btn-secondary'
                          }`}
                        >
                          Separate PDFs (ZIP)
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {showHtmlToPdfPanel && (
                <div className="space-y-3 border-[3px] border-nb-ink bg-nb-bg p-3.5">
                  <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                    HTML to PDF Layout Options
                  </span>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">Viewport width</span>
                      <select
                        value={htmlViewport}
                        onChange={(e) =>
                          setHtmlViewport(e.target.value as HtmlViewportPreset)
                        }
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="desktop-hd">Desktop HD (1440 px)</option>
                        <option value="desktop">Desktop (1280 px)</option>
                        <option value="tablet">Tablet (768 px)</option>
                        <option value="mobile">Mobile (375 px)</option>
                      </select>
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">Page size</span>
                      <select
                        value={htmlPageSize}
                        onChange={(e) =>
                          setHtmlPageSize(
                            e.target.value as NonNullable<HtmlToPdfOptions['pageSize']>,
                          )
                        }
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="a4">A4</option>
                        <option value="letter">US Letter</option>
                        <option value="a3">A3</option>
                        <option value="a5">A5</option>
                      </select>
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">Orientation</span>
                      <select
                        value={htmlOrientation}
                        onChange={(e) =>
                          setHtmlOrientation(
                            e.target.value as NonNullable<
                              HtmlToPdfOptions['pageOrientation']
                            >,
                          )
                        }
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="portrait">Portrait</option>
                        <option value="landscape">Landscape</option>
                      </select>
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">Margins</span>
                      <select
                        value={htmlMargin}
                        onChange={(e) => setHtmlMargin(e.target.value as MarginPreset)}
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="none">No margin (0 pt)</option>
                        <option value="small">Small (20 pt)</option>
                        <option value="big">Big (48 pt)</option>
                      </select>
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">CSS media mode</span>
                      <select
                        value={htmlMediaMode}
                        onChange={(e) =>
                          setHtmlMediaMode(e.target.value as HtmlMediaMode)
                        }
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="screen">Screen CSS</option>
                        <option value="print">Print CSS (@media print)</option>
                      </select>
                    </label>

                    <label className="flex cursor-pointer items-center gap-2 self-end border-2 border-nb-ink bg-nb-surface px-3 py-2 text-xs font-bold text-nb-ink">
                      <input
                        type="checkbox"
                        checked={htmlOneLongPage}
                        onChange={(e) => setHtmlOneLongPage(e.target.checked)}
                        disabled={running}
                        className="h-4 w-4 accent-nb-accent"
                      />
                      <span>One long page (continuous PDF)</span>
                    </label>
                  </div>
                </div>
              )}

              {showExcelToPdfPanel && (
                <div className="space-y-3 border-[3px] border-nb-ink bg-nb-bg p-3.5">
                  <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                    Excel to PDF Options
                  </span>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">Page orientation</span>
                      <select
                        value={excelPageOrientation}
                        onChange={(e) =>
                          setExcelPageOrientation(
                            e.target.value as PageOrientationOption,
                          )
                        }
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="auto">Auto (based on columns)</option>
                        <option value="portrait">Portrait</option>
                        <option value="landscape">Landscape</option>
                      </select>
                    </label>

                    <label className="flex cursor-pointer items-center gap-2 self-end border-2 border-nb-ink bg-nb-surface px-3 py-2 text-xs font-bold text-nb-ink">
                      <input
                        type="checkbox"
                        checked={excelFitToWidth}
                        onChange={(e) => setExcelFitToWidth(e.target.checked)}
                        disabled={running}
                        className="h-4 w-4 accent-nb-accent"
                      />
                      <span>Fit all columns to page width</span>
                    </label>
                  </div>
                </div>
              )}

              {showOcrControls && (
                <div className="space-y-3 border-[3px] border-nb-ink bg-nb-bg p-3.5">
                  <label className="flex cursor-pointer items-center gap-2.5 text-xs font-bold text-nb-ink">
                    <input
                      type="checkbox"
                      checked={ocrMode !== 'off'}
                      onChange={(e) =>
                        setOcrMode(e.target.checked ? 'auto' : 'off')
                      }
                      disabled={running}
                      className="h-4 w-4 accent-nb-accent"
                    />
                    <span>Enable local OCR for scanned PDF pages</span>
                  </label>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">OCR mode</span>
                      <select
                        value={ocrMode}
                        onChange={(e) => setOcrMode(e.target.value as OcrMode)}
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="auto">Auto (scanned pages only)</option>
                        <option value="force">Force OCR (all pages)</option>
                        <option value="off">Off (embedded text only)</option>
                      </select>
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">OCR language</span>
                      <select
                        value={ocrLanguage}
                        onChange={(e) =>
                          setOcrLanguage(e.target.value as OcrLanguage)
                        }
                        disabled={running || ocrMode === 'off'}
                        className="nb-input w-full text-xs disabled:opacity-50"
                      >
                        {OCR_LANGUAGES.map((lang) => (
                          <option key={lang} value={lang}>
                            {OCR_LANGUAGE_LABELS[lang]}
                          </option>
                        ))}
                      </select>
                    </label>

                    {activeTarget === 'xlsx' && (
                      <label className="block space-y-1 text-xs sm:col-span-2">
                        <span className="block font-bold text-nb-ink">
                          Excel sheet layout
                        </span>
                        <select
                          value={excelSheetMode}
                          onChange={(e) =>
                            setExcelSheetMode(e.target.value as PdfExcelSheetMode)
                          }
                          disabled={running}
                          className="nb-input w-full text-xs"
                        >
                          <option value="auto">
                            Auto (stitch matching tables across pages)
                          </option>
                          <option value="single">
                            One sheet (merge all tables/pages)
                          </option>
                          <option value="per-page">
                            Multiple sheets (one sheet per page)
                          </option>
                        </select>
                      </label>
                    )}
                  </div>
                </div>
              )}

              {showPdfToImagePanel && (
                <div className="space-y-3 border-[3px] border-nb-ink bg-nb-bg p-3.5">
                  <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                    PDF to {activeTargetInfo?.label} Options
                  </span>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">Extraction mode</span>
                      <select
                        value={pdfImageMode}
                        onChange={(e) =>
                          setPdfImageMode(e.target.value as PdfImageMode)
                        }
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="pages">Pages to Images (render each page)</option>
                        <option value="extract-images">
                          Extract Embedded Images (original rasters)
                        </option>
                      </select>
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">Image quality</span>
                      <select
                        value={pdfImageQuality}
                        onChange={(e) =>
                          setPdfImageQuality(e.target.value as PdfImageQuality)
                        }
                        disabled={running || pdfImageMode === 'extract-images'}
                        className="nb-input w-full text-xs disabled:opacity-50"
                      >
                        <option value="normal">Normal (fast, ~144 DPI)</option>
                        <option value="high">High (~250–300 DPI)</option>
                      </select>
                    </label>
                  </div>
                </div>
              )}

              {showPdfToPdfAPanel && (
                <div className="space-y-3 border-[3px] border-nb-ink bg-nb-bg p-3.5">
                  <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                    PDF/A Archival Options
                  </span>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">
                        ISO conformance level
                      </span>
                      <select
                        value={pdfALevel}
                        onChange={(e) => setPdfALevel(e.target.value as PdfALevel)}
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="1b">PDF/A-1b (ISO 19005-1)</option>
                        <option value="2b">PDF/A-2b (ISO 19005-2, Recommended)</option>
                        <option value="3b">
                          PDF/A-3b (ISO 19005-3, keeps embedded files)
                        </option>
                      </select>
                    </label>

                    <label className="block space-y-1 text-xs">
                      <span className="block font-bold text-nb-ink">Archival mode</span>
                      <select
                        value={pdfAMode}
                        onChange={(e) => setPdfAMode(e.target.value as PdfAMode)}
                        disabled={running}
                        className="nb-input w-full text-xs"
                      >
                        <option value="preserve">
                          Preserve Vectors + PDF/A Metadata
                        </option>
                        <option value="flatten">
                          Flatten to Self-Contained sRGB
                        </option>
                      </select>
                    </label>
                  </div>
                </div>
              )}

              {notice && (
                <div className="nb-alert-warn flex items-start gap-2 px-3.5 py-2.5 text-xs font-bold">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-nb-ink" />
                  <span className="min-w-0 break-words">{notice}</span>
                </div>
              )}

              {running ? (
                <ProgressBar
                  progress={progress}
                  phase={phase}
                  onCancel={() => abortRef.current?.abort()}
                />
              ) : (
                <button
                  type="button"
                  onClick={handleRun}
                  disabled={!activeTargetInfo}
                  className="nb-btn nb-btn-primary text-sm"
                >
                  Convert to {activeTargetInfo?.label}
                  {files.length > 1 ? ` (${files.length} files)` : ''}
                  <ArrowRight className="h-4 w-4" />
                </button>
              )}
            </>
          )}
        </div>
      )}

      {error && <ErrorBox message={error} onReset={reset} />}
    </div>
  );
}
