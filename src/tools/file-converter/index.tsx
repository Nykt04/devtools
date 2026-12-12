'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Info } from 'lucide-react';
import { FileDrop } from '@/components/tool-ui/FileDrop';
import { ProgressBar } from '@/components/tool-ui/ProgressBar';
import { ResultCard } from '@/components/tool-ui/ResultCard';
import { ErrorBox } from '@/components/tool-ui/ErrorBox';
import { formatToolError } from '@/components/tool-ui/error-message';
import { formatBytes } from '@/lib/file-utils';
import { clearHandoff, peekHandoff } from '@/lib/handoff-store';
import type { ConversionFidelity } from '@/lib/engines/convert';
import {
  detectFormat,
  getFormatInfo,
  getTargetFormats,
  type FileFormat,
} from '@/lib/engines/convert/formats';
import type { EngineResult, ProcessPhase } from '@/lib/engines/types';
import { getTool } from '@/tools/registry';

const SLUG = 'file-converter';

const SUPPORTED_GROUPS = [
  {
    title: 'Documents',
    summary: 'PDF ↔ Word (.docx), PowerPoint (.pptx), Markdown, HTML, TXT',
  },
  {
    title: 'Spreadsheets & Data',
    summary: 'PDF → Excel (.xlsx), Excel (.xlsx/.xls) ↔ CSV, TSV, JSON, YAML, PDF, Word',
  },
  {
    title: 'Images',
    summary: 'PNG, JPG, WebP, AVIF, GIF, BMP → PDF, Word, or Image',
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

function getContextualNotice(
  source: FileFormat,
  target: FileFormat,
  fidelity: ConversionFidelity,
): string | null {
  const srcInfo = getFormatInfo(source);
  if (srcInfo.category === 'Audio & Video') {
    return 'First media conversion downloads the local FFmpeg engine (~30 MB), cached automatically for offline reuse.';
  }
  if (source === 'pdf' && (target === 'png' || target === 'jpg' || target === 'webp')) {
    return 'Single-page PDFs download directly as an image; multi-page PDFs export as a ZIP archive containing every page.';
  }
  if (source === 'pdf' && target === 'xlsx') {
    return 'Extracts PDF tables into an editable Excel workbook with merged cells, borders, cell shading, fit-to-width print setup, and typed numbers, currencies, percentages, and dates. Scanned pages use local browser OCR automatically.';
  }
  if (source === 'pdf' && target === 'pptx') {
    return 'Reconstructs each PDF page as an editable PowerPoint slide preserving text formatting, tables, hyperlinks, and embedded images.';
  }
  if (source === 'pdf' && target === 'docx') {
    return fidelity === 'editable'
      ? 'Builds an editable Word document preserving page size, fonts, alignment, links, tables, and embedded images. Scanned pages automatically use local browser OCR (~15 MB on first use, cached offline).'
      : 'Embeds each PDF page as a high-res image inside Word — pixel-identical layout, but text is not editable.';
  }
  if (source === 'pdf' && target === 'html') {
    return fidelity === 'editable'
      ? 'Reconstructs semantic HTML with multi-column layout, merged tables, hyperlinks, and embedded images.'
      : 'Embeds each PDF page as a high-res image inside HTML — pixel-identical layout, but text is not editable.';
  }
  if (supportsFidelityChoice(source, target)) {
    return fidelity === 'exact'
      ? '1:1 Exact Layout exports a selectable vector PDF preserving page geometry, embedded Unicode fonts, links, headers/footers, and table pagination.'
      : 'Visual Page Snapshot renders pages as high-resolution images inside PDF — useful for complex CSS Grid or floating WordArt layouts.';
  }
  return null;
}

export default function FileConverterTool() {
  const tool = getTool(SLUG)!;
  const [file, setFile] = useState<File | null>(() => peekHandoff(SLUG)[0] ?? null);
  const [target, setTarget] = useState<FileFormat | null>(() => {
    const initial = peekHandoff(SLUG)[0];
    if (!initial) return null;
    const src = detectFormat(initial);
    return src ? getTargetFormats(src)[0]?.id ?? null : null;
  });
  const [sheetNames, setSheetNames] = useState<string[]>([]);
  const [selectedSheet, setSelectedSheet] = useState<string>('__all__');
  const [fidelityOverride, setFidelityOverride] = useState<ConversionFidelity | null>(null);
  const [ocrEnabled, setOcrEnabled] = useState(true);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState<ProcessPhase>('process');
  const [result, setResult] = useState<EngineResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const sourceFormat = useMemo(() => (file ? detectFormat(file) : null), [file]);
  const targetOptions = useMemo(
    () => (sourceFormat ? getTargetFormats(sourceFormat) : []),
    [sourceFormat],
  );
  const activeTarget = useMemo(() => {
    if (!sourceFormat || targetOptions.length === 0) return null;
    if (target && targetOptions.some((t) => t.id === target)) return target;
    return targetOptions[0].id;
  }, [sourceFormat, target, targetOptions]);

  useEffect(() => {
    clearHandoff(SLUG);
    return () => abortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!file || (sourceFormat !== 'xlsx' && sourceFormat !== 'xls')) return;
    let cancelled = false;

    (async () => {
      try {
        const { getSpreadsheetSheetNames } = await import('@/lib/engines/convert');
        const names = await getSpreadsheetSheetNames(file, sourceFormat);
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
  }, [file, sourceFormat]);

  const reset = () => {
    abortRef.current?.abort();
    setFile(null);
    setTarget(null);
    setFidelityOverride(null);
    setSheetNames([]);
    setSelectedSheet('__all__');
    setResult(null);
    setError(null);
    setRunning(false);
    setProgress(0);
  };

  const handleSelectFile = (incoming: File) => {
    setFile(incoming);
    setFidelityOverride(null);
    setSheetNames([]);
    setSelectedSheet('__all__');
    setResult(null);
    const detected = detectFormat(incoming);
    if (!detected) {
      setTarget(null);
      setError(
        `Unsupported format for "${incoming.name}". Try PDF, Word (.docx), PowerPoint (.pptx), Excel (.xlsx/.xls), CSV, TSV, JSON, YAML, Markdown, HTML, TXT, image, audio, or video.`,
      );
      return;
    }
    setError(null);
    setTarget(getTargetFormats(detected)[0]?.id ?? null);
  };

  const handleRun = async () => {
    if (!file || !sourceFormat || !activeTarget) return;
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError(null);
    setResult(null);
    setProgress(0);
    setPhase('process');

    const effectiveSheet =
      (sourceFormat === 'xlsx' || sourceFormat === 'xls') && sheetNames.length > 1
        ? MULTI_SHEET_TARGETS.has(activeTarget)
          ? selectedSheet
          : selectedSheet === '__all__'
            ? sheetNames[0]
            : selectedSheet
        : undefined;

    try {
      const { convertFile } = await import('@/lib/engines/convert');
      const out = await convertFile(file, {
        target: activeTarget,
        fidelity: effectiveFidelity,
        ocr: ocrEnabled,
        sheetName: effectiveSheet,
        signal: controller.signal,
        onProgress: (p, ph) => {
          setProgress(p);
          if (ph) setPhase(ph);
        },
      });
      setResult(out);
    } catch (err) {
      const msg = formatToolError(err, sourceFormat ? getFormatInfo(sourceFormat).category === 'Audio & Video' : false);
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
        originalFile={file ?? undefined}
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

  const sourceInfo = sourceFormat ? getFormatInfo(sourceFormat) : null;
  const activeTargetInfo = activeTarget ? getFormatInfo(activeTarget) : null;
  const effectiveFidelity: ConversionFidelity =
    fidelityOverride ??
    (sourceFormat && activeTarget ? defaultFidelityFor(sourceFormat, activeTarget) : 'exact');
  const showFidelityToggle =
    sourceFormat !== null &&
    activeTarget !== null &&
    supportsFidelityChoice(sourceFormat, activeTarget);
  const showOcrToggle =
    sourceFormat === 'pdf' &&
    (activeTarget === 'txt' ||
      activeTarget === 'md' ||
      activeTarget === 'xlsx' ||
      activeTarget === 'pptx' ||
      ((activeTarget === 'docx' || activeTarget === 'html') &&
        effectiveFidelity === 'editable'));
  const notice =
    sourceFormat && activeTarget
      ? getContextualNotice(sourceFormat, activeTarget, effectiveFidelity)
      : null;
  const supportsAllSheets = activeTarget ? MULTI_SHEET_TARGETS.has(activeTarget) : true;

  return (
    <div className="space-y-5">
      {!file ? (
        <div className="space-y-5">
          <FileDrop
            tool={tool}
            onFiles={(files) => {
              if (files[0]) handleSelectFile(files[0]);
            }}
          />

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
        </div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-[3px] border-nb-ink bg-nb-bg px-4 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 truncate font-extrabold text-nb-ink" title={file.name}>
                  {file.name}
                </span>
                {sourceInfo && (
                  <span className="nb-tag shrink-0 !bg-nb-accent font-mono text-[11px] !text-black">
                    {sourceInfo.label}
                  </span>
                )}
              </div>
              <span className="text-xs font-semibold text-nb-muted">
                ({formatBytes(file.size)})
              </span>
            </div>
            <button
              type="button"
              onClick={reset}
              disabled={running}
              className="shrink-0 font-bold text-nb-ink underline decoration-2 underline-offset-2 hover:text-nb-accent disabled:opacity-50"
            >
              Change file
            </button>
          </div>

          {sourceFormat && targetOptions.length > 0 && (
            <>
              {(sourceFormat === 'xlsx' || sourceFormat === 'xls') && sheetNames.length > 1 && (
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
                            ? 'bg-nb-accent text-black shadow-[3px_3px_0_0_var(--nb-ink)]'
                            : 'bg-nb-surface text-nb-ink hover:bg-nb-bg'
                        }`}
                      >
                        <span className="font-mono text-sm font-black uppercase">
                          {opt.label}
                        </span>
                        <span
                          className={`mt-0.5 w-full truncate text-xs font-medium ${
                            selected ? 'text-black/80' : 'text-nb-muted'
                          }`}
                        >
                          {opt.shortDesc}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {showFidelityToggle && (
                <div className="space-y-2">
                  <span className="block text-xs font-extrabold uppercase tracking-wide text-nb-ink">
                    Conversion mode
                  </span>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {(sourceFormat === 'pdf'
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
                              ? 'bg-nb-accent text-black shadow-[3px_3px_0_0_var(--nb-ink)]'
                              : 'bg-nb-surface text-nb-ink hover:bg-nb-bg'
                          }`}
                        >
                          <span className="text-xs font-black uppercase">{modeOpt.label}</span>
                          <span
                            className={`mt-0.5 w-full truncate text-xs font-medium ${
                              active ? 'text-black/80' : 'text-nb-muted'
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

              {showOcrToggle && (
                <label className="flex cursor-pointer items-center gap-2.5 border-[3px] border-nb-ink bg-nb-bg px-3.5 py-2.5 text-xs font-bold text-nb-ink">
                  <input
                    type="checkbox"
                    checked={ocrEnabled}
                    onChange={(e) => setOcrEnabled(e.target.checked)}
                    disabled={running}
                    className="h-4 w-4 accent-nb-accent"
                  />
                  <span>Enable local OCR for scanned PDF pages (English)</span>
                </label>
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
