'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Copy, Image as ImageIcon, Sparkles, Upload } from 'lucide-react';
import { CssCodeBlock } from '@/components/design/CssCodeBlock';
import {
  ToolLayout,
  useDesignToast,
  type ToolOutputAction,
} from '@/components/design/ToolLayout';
import { getDesignTool } from '@/design/registry';
import {
  extractDominantColorsFromPixels,
  type ExtractedColor,
} from '@/lib/design/color-tools';
import { readToolSettings, writeToolSettings } from '@/lib/design/storage';
import {
  copyText,
  debounce,
  formatHsl,
  formatRgb,
  getReadableInk,
} from '@/lib/design/utils';

const TOOL_ID = 'color-extractor';
const MAX_SAMPLE_EDGE = 200;

interface SavedExtractorSettings {
  colorCount: number;
}

interface LoadedArtwork {
  name: string;
  previewUrl: string;
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
}

function loadInitialCount(): number {
  const saved = readToolSettings<SavedExtractorSettings>(TOOL_ID);
  const count = typeof saved?.colorCount === 'number' ? saved.colorCount : 6;
  return Math.min(10, Math.max(3, Math.round(count)));
}

function decodeToSampledPixels(file: File): Promise<LoadedArtwork> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      try {
        const previewScale = Math.min(1, 720 / Math.max(img.naturalWidth, img.naturalHeight));
        const previewCanvas = document.createElement('canvas');
        previewCanvas.width = Math.max(1, Math.round(img.naturalWidth * previewScale));
        previewCanvas.height = Math.max(1, Math.round(img.naturalHeight * previewScale));
        const pCtx = previewCanvas.getContext('2d');
        pCtx?.drawImage(img, 0, 0, previewCanvas.width, previewCanvas.height);
        const previewUrl = previewCanvas.toDataURL('image/png');

        const sampleScale = Math.min(
          1,
          MAX_SAMPLE_EDGE / Math.max(img.naturalWidth, img.naturalHeight),
        );
        const sw = Math.max(1, Math.round(img.naturalWidth * sampleScale));
        const sh = Math.max(1, Math.round(img.naturalHeight * sampleScale));
        const sampleCanvas = document.createElement('canvas');
        sampleCanvas.width = sw;
        sampleCanvas.height = sh;
        const sCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
        if (!sCtx) throw new Error('Canvas 2D context unavailable.');
        sCtx.drawImage(img, 0, 0, sw, sh);
        const pixels = sCtx.getImageData(0, 0, sw, sh).data;

        resolve({
          name: file.name,
          previewUrl,
          width: img.naturalWidth,
          height: img.naturalHeight,
          pixels,
        });
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not read this image. Please upload a valid PNG, JPEG, WebP, or GIF.'));
    };
    img.src = objectUrl;
  });
}

function createSampleArtwork(): LoadedArtwork {
  const width = 320;
  const height = 200;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

  // Layered sunset poster artwork with distinct dominant tones
  ctx.fillStyle = '#1E1B4B';
  ctx.fillRect(0, 0, width, 70);
  ctx.fillStyle = '#DB2777';
  ctx.fillRect(0, 70, width, 45);
  ctx.fillStyle = '#F97316';
  ctx.fillRect(0, 115, width, 35);
  ctx.fillStyle = '#FDE047';
  ctx.beginPath();
  ctx.arc(160, 125, 42, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0F766E';
  ctx.fillRect(0, 150, width, 50);
  ctx.fillStyle = '#E2E8F0';
  ctx.fillRect(34, 165, 252, 16);

  return {
    name: 'sample-sunset-poster.png',
    previewUrl: canvas.toDataURL('image/png'),
    width,
    height,
    pixels: ctx.getImageData(0, 0, width, height).data,
  };
}

export default function ColorExtractorTool() {
  const toolMeta = getDesignTool(TOOL_ID) ?? {
    id: TOOL_ID,
    name: 'Color Extractor',
    description:
      'Upload any image to extract dominant colors locally using median-cut quantization on a downscaled canvas.',
    category: 'Color' as const,
    acceptsUploads: true,
  };

  const showToast = useDesignToast();
  const [initialCount] = useState(loadInitialCount);
  const [sliderCount, setSliderCount] = useState<number>(initialCount);
  const [appliedCount, setAppliedCount] = useState<number>(initialCount);
  const [artwork, setArtwork] = useState<LoadedArtwork | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [copiedHex, setCopiedHex] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const countSliderId = useId();
  const uploadInputId = useId();

  const debouncedSetCount = useMemo(
    () => debounce((next: number) => setAppliedCount(next), 120),
    [],
  );

  useEffect(() => () => debouncedSetCount.cancel(), [debouncedSetCount]);

  useEffect(() => {
    writeToolSettings<SavedExtractorSettings>(TOOL_ID, { colorCount: appliedCount });
  }, [appliedCount]);

  const handleFiles = useCallback(async (files: FileList | File[]) => {
    const file = files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Unsupported file type. Upload a PNG, JPEG, WebP, GIF, BMP, or SVG image.');
      return;
    }
    try {
      setError(null);
      const loaded = await decodeToSampledPixels(file);
      setArtwork(loaded);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to decode image.');
    }
  }, []);

  const extracted: ExtractedColor[] = useMemo(() => {
    if (!artwork) return [];
    return extractDominantColorsFromPixels(artwork.pixels, appliedCount);
  }, [appliedCount, artwork]);

  const cssCode = useMemo(() => {
    if (extracted.length === 0) {
      return ':root {\n  /* Upload an image to extract dominant colors */\n}';
    }
    const lines = extracted.map(
      (color, idx) => `  --extracted-${idx + 1}: ${color.hex}; /* ${color.percentage}% */`,
    );
    return `:root {\n${lines.join('\n')}\n}`;
  }, [extracted]);

  const handleCopyHex = async (hex: string) => {
    const ok = await copyText(hex);
    if (!ok) return;
    setCopiedHex(hex);
    showToast(`Copied ${hex}`);
    setTimeout(() => setCopiedHex(null), 1400);
  };

  const outputActions: ToolOutputAction[] = extracted.length
    ? [
        {
          id: 'copy-css',
          label: 'Copy CSS variables',
          kind: 'copy',
          getValue: () => cssCode,
          toastMessage: 'Copied extracted CSS variables',
        },
        {
          id: 'copy-hex-list',
          label: 'Copy HEX list',
          kind: 'copy',
          getValue: () => extracted.map((c) => c.hex).join(', '),
          toastMessage: 'Copied HEX color list',
        },
        {
          id: 'copy-json',
          label: 'Copy JSON',
          kind: 'copy',
          getValue: () => JSON.stringify(extracted, null, 2),
          toastMessage: 'Copied extracted palette JSON',
        },
        {
          id: 'download-css',
          label: 'Download CSS',
          kind: 'download',
          getValue: () => `${cssCode}\n`,
          filename: 'extracted-palette.css',
          mimeType: 'text/css;charset=utf-8',
        },
      ]
    : [];

  const inputs = (
    <div className="space-y-4">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files.length > 0) {
            void handleFiles(e.dataTransfer.files);
          }
        }}
        className={`space-y-3 border-[3px] border-dashed border-nb-ink p-5 text-center transition-colors ${
          dragOver ? 'bg-nb-accent/25' : 'bg-nb-bg'
        }`}
      >
        <input
          ref={fileInputRef}
          id={uploadInputId}
          type="file"
          accept="image/*"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              void handleFiles(e.target.files);
            }
            e.target.value = '';
          }}
          className="sr-only"
        />
        <ImageIcon className="mx-auto h-7 w-7 text-nb-ink" aria-hidden="true" />
        <p className="text-xs font-bold text-nb-ink">
          Drag &amp; drop an image here, or choose a file from your device.
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="nb-btn nb-btn-primary !px-3.5 !py-1.5 text-xs"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            Select Image
          </button>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setArtwork(createSampleArtwork());
            }}
            className="nb-btn nb-btn-secondary !px-3.5 !py-1.5 text-xs"
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Try Sample Image
          </button>
        </div>
        {artwork && (
          <p className="font-mono text-[11px] font-bold text-nb-muted">
            {artwork.name} • {artwork.width}×{artwork.height}px
          </p>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="border-2 border-nb-ink bg-rose-700 px-3 py-2 text-xs font-bold text-white dark:bg-rose-400 dark:text-black"
        >
          {error}
        </p>
      )}

      <div className="space-y-2 border-[3px] border-nb-ink bg-nb-bg p-3.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={countSliderId}
            className="text-xs font-extrabold uppercase tracking-wider text-nb-ink"
          >
            Dominant Colors
          </label>
          <span className="nb-tag font-mono text-xs">{sliderCount} colors</span>
        </div>
        <input
          id={countSliderId}
          type="range"
          min={3}
          max={10}
          value={sliderCount}
          onChange={(e) => {
            const val = Number(e.target.value);
            setSliderCount(val);
            debouncedSetCount(val);
          }}
          className="h-2 w-full cursor-pointer accent-nb-accent focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
        />
        <div className="flex justify-between font-mono text-[10px] font-bold text-nb-muted">
          <span>3</span>
          <span>6</span>
          <span>10</span>
        </div>
      </div>
    </div>
  );

  const preview = (
    <section aria-label="Extracted palette preview" className="space-y-3">
      <h2 className="text-xs font-extrabold uppercase tracking-wider text-nb-ink">
        Image &amp; Dominant Colors
      </h2>

      {artwork ? (
        <div className="space-y-3 border-[3px] border-nb-ink bg-nb-surface p-4 shadow-[4px_4px_0_0_var(--nb-ink)]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={artwork.previewUrl}
            alt={`Uploaded image ${artwork.name}`}
            className="max-h-60 w-full border-2 border-nb-ink object-contain bg-nb-bg"
          />

          {extracted.length > 0 ? (
            <>
              {/* Proportional color bar */}
              <div
                aria-label="Color distribution bar"
                className="flex h-6 w-full overflow-hidden border-2 border-nb-ink"
              >
                {extracted.map((color) => (
                  <span
                    key={`bar-${color.hex}`}
                    title={`${color.hex} (${color.percentage}%)`}
                    style={{
                      backgroundColor: color.hex,
                      width: `${Math.max(color.percentage, 3)}%`,
                    }}
                  />
                ))}
              </div>

              {/* Extracted swatch cards */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {extracted.map((color) => {
                  const ink = getReadableInk(color.hex);
                  const copied = copiedHex === color.hex;
                  return (
                    <div
                      key={color.hex}
                      className="flex items-center justify-between gap-2 border-2 border-nb-ink p-2.5"
                      style={{ backgroundColor: color.hex, color: ink }}
                    >
                      <div className="min-w-0">
                        <span className="block font-mono text-sm font-black">{color.hex}</span>
                        <span className="block truncate font-mono text-[10px] font-bold opacity-90">
                          {color.percentage}% • {formatRgb(color.rgb)}
                        </span>
                        <span className="block truncate font-mono text-[10px] font-bold opacity-85">
                          {formatHsl(color.hsl)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCopyHex(color.hex)}
                        aria-label={`Copy ${color.hex}`}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 border-2 px-2 py-1 font-mono text-[11px] font-extrabold focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent"
                        style={{ borderColor: ink, color: ink }}
                      >
                        {copied ? (
                          <Check className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3 w-3" aria-hidden="true" />
                        )}
                        <span>{copied ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <p className="text-xs font-bold text-nb-muted">
              No opaque pixels found in this image.
            </p>
          )}
        </div>
      ) : (
        <div className="flex min-h-56 flex-col items-center justify-center gap-3 border-[3px] border-dashed border-nb-ink bg-nb-bg p-6 text-center">
          <Sparkles className="h-8 w-8 text-nb-muted" aria-hidden="true" />
          <p className="text-sm font-bold text-nb-ink">
            Upload an image to extract its dominant palette locally via median-cut quantization.
          </p>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setArtwork(createSampleArtwork());
            }}
            className="nb-btn nb-btn-primary text-xs"
          >
            Try Sample Image
          </button>
        </div>
      )}
    </section>
  );

  return (
    <ToolLayout
      tool={toolMeta}
      inputs={inputs}
      preview={preview}
      output={<CssCodeBlock title="Extracted CSS Variables" code={cssCode} />}
      outputActions={outputActions}
    />
  );
}
