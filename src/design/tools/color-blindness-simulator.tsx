'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, Copy, Image as ImageIcon, Plus, RotateCcw, Upload, X } from 'lucide-react';
import { CssCodeBlock } from '@/components/design/CssCodeBlock';
import {
  ToolLayout,
  useDesignToast,
  type ToolOutputAction,
} from '@/components/design/ToolLayout';
import { getDesignTool } from '@/design/registry';
import {
  COLOR_BLINDNESS_MODES,
  applyColorBlindnessToPixels,
  simulateColorBlindnessHex,
  type ColorBlindnessType,
} from '@/lib/design/color-tools';
import { readToolSettings, writeToolSettings } from '@/lib/design/storage';
import {
  copyText,
  downloadBlob,
  getReadableInk,
  normalizeHex,
} from '@/lib/design/utils';

const TOOL_ID = 'color-blindness-simulator';
const DEFAULT_PALETTE = ['#E11D48', '#EA580C', '#EAB308', '#16A34A', '#2563EB', '#9333EA'];
const MAX_CANVAS_EDGE = 960;

type InputMode = 'palette' | 'image';

interface SavedCvdSettings {
  inputMode: InputMode;
  vision: ColorBlindnessType;
  palette: string[];
}

interface DecodedImage {
  name: string;
  width: number;
  height: number;
  imageData: ImageData;
}

function loadInitialSettings(): SavedCvdSettings {
  const saved = readToolSettings<SavedCvdSettings>(TOOL_ID);
  const inputMode: InputMode = saved?.inputMode === 'image' ? 'image' : 'palette';
  const validVision = COLOR_BLINDNESS_MODES.some((m) => m.id === saved?.vision)
    ? (saved?.vision as ColorBlindnessType)
    : 'deuteranopia';
  const savedPalette = Array.isArray(saved?.palette)
    ? saved.palette
        .map((c) => (typeof c === 'string' ? normalizeHex(c) : null))
        .filter((c): c is string => Boolean(c))
    : [];
  return {
    inputMode,
    vision: validVision,
    palette: savedPalette.length >= 2 ? savedPalette.slice(0, 10) : DEFAULT_PALETTE,
  };
}

function decodeImageFile(file: File): Promise<DecodedImage> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, MAX_CANVAS_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
        const width = Math.max(1, Math.round(img.naturalWidth * scale));
        const height = Math.max(1, Math.round(img.naturalHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas 2D context unavailable.');
        ctx.drawImage(img, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);
        resolve({ name: file.name, width, height, imageData });
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Could not decode this image. Please upload a valid PNG, JPEG, WebP, or GIF.'));
    };
    img.src = objectUrl;
  });
}

function createSampleTestImage(): DecodedImage {
  const width = 480;
  const height = 280;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, width, height);

  const bands = ['#DC2626', '#F97316', '#FACC15', '#16A34A', '#0284C7', '#7C3AED'];
  const bandW = width / bands.length;
  bands.forEach((color, idx) => {
    ctx.fillStyle = color;
    ctx.fillRect(idx * bandW, 0, bandW + 1, 145);
  });

  // Status badges row (classic red/amber/green accessibility test)
  const badges = [
    { label: 'ERROR', bg: '#DC2626', x: 24 },
    { label: 'WARNING', bg: '#D97706', x: 174 },
    { label: 'SUCCESS', bg: '#16A34A', x: 324 },
  ];
  ctx.font = 'bold 16px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  badges.forEach((b) => {
    ctx.fillStyle = b.bg;
    ctx.fillRect(b.x, 175, 132, 46);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(b.label, b.x + 66, 198);
  });

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 13px monospace';
  ctx.fillText('Red / Green / Blue UI Chart & Badge Sample', width / 2, 250);

  return {
    name: 'sample-chart.png',
    width,
    height,
    imageData: ctx.getImageData(0, 0, width, height),
  };
}

export default function ColorBlindnessSimulatorTool() {
  const toolMeta = getDesignTool(TOOL_ID) ?? {
    id: TOOL_ID,
    name: 'Color Blindness Simulator',
    description:
      'Preview uploaded images or color palettes under protanopia, deuteranopia, tritanopia, and achromatopsia using canvas color matrices.',
    category: 'Color' as const,
    acceptsUploads: true,
  };

  const showToast = useDesignToast();
  const [initial] = useState(loadInitialSettings);
  const [inputMode, setInputMode] = useState<InputMode>(initial.inputMode);
  const [vision, setVision] = useState<ColorBlindnessType>(initial.vision);
  const [palette, setPalette] = useState<string[]>(initial.palette);
  const [newColorInput, setNewColorInput] = useState('#14B8A6');
  const [paletteError, setPaletteError] = useState<string | null>(null);
  const [decodedImage, setDecodedImage] = useState<DecodedImage | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [copiedHex, setCopiedHex] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const originalCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const simulatedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const addHexId = useId();
  const uploadInputId = useId();

  useEffect(() => {
    writeToolSettings<SavedCvdSettings>(TOOL_ID, { inputMode, vision, palette });
  }, [inputMode, palette, vision]);

  // Render original and simulated canvases whenever image or selected vision mode changes
  useEffect(() => {
    if (inputMode !== 'image' || !decodedImage) return;
    const origCanvas = originalCanvasRef.current;
    const simCanvas = simulatedCanvasRef.current;
    if (!origCanvas || !simCanvas) return;

    origCanvas.width = decodedImage.width;
    origCanvas.height = decodedImage.height;
    const origCtx = origCanvas.getContext('2d');
    origCtx?.putImageData(decodedImage.imageData, 0, 0);

    simCanvas.width = decodedImage.width;
    simCanvas.height = decodedImage.height;
    const simCtx = simCanvas.getContext('2d');
    if (simCtx) {
      const out = simCtx.createImageData(decodedImage.width, decodedImage.height);
      applyColorBlindnessToPixels(decodedImage.imageData.data, out.data, vision);
      simCtx.putImageData(out, 0, 0);
    }
  }, [decodedImage, inputMode, vision]);

  const handleImageFiles = useCallback(async (files: FileList | File[]) => {
    const file = files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setUploadError('Unsupported file type. Please choose an image (PNG, JPEG, WebP, GIF, or SVG).');
      return;
    }
    try {
      setUploadError(null);
      const decoded = await decodeImageFile(file);
      setDecodedImage(decoded);
      setInputMode('image');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to load image.');
    }
  }, []);

  const handleAddColor = () => {
    if (palette.length >= 10) {
      setPaletteError('Maximum of 10 palette colors reached.');
      return;
    }
    const parsed = normalizeHex(newColorInput);
    if (!parsed) {
      setPaletteError('Enter a valid HEX color (#RGB or #RRGGBB).');
      return;
    }
    setPaletteError(null);
    setPalette((prev) => [...prev, parsed]);
  };

  const handleCopyHex = async (hex: string) => {
    const ok = await copyText(hex);
    if (!ok) return;
    setCopiedHex(hex);
    showToast(`Copied ${hex}`);
    setTimeout(() => setCopiedHex(null), 1400);
  };

  const handleDownloadSimulatedPng = async () => {
    const canvas = simulatedCanvasRef.current;
    if (!canvas || !decodedImage) return;
    await new Promise<void>((resolve) => {
      canvas.toBlob((blob) => {
        if (blob) {
          const baseName = decodedImage.name.replace(/\.[^.]+$/, '');
          downloadBlob(blob, `${baseName}-${vision}.png`);
        }
        resolve();
      }, 'image/png');
    });
  };

  const activeModeInfo =
    COLOR_BLINDNESS_MODES.find((m) => m.id === vision) ?? COLOR_BLINDNESS_MODES[0];

  const simulatedPalette = useMemo(
    () =>
      palette.map((hex) => ({
        original: hex,
        simulated: simulateColorBlindnessHex(hex, vision) ?? hex,
      })),
    [palette, vision],
  );

  const cssOutput = useMemo(() => {
    const lines = simulatedPalette.map(
      (item, idx) =>
        `  --cvd-${vision}-${idx + 1}: ${item.simulated}; /* original ${item.original} */`,
    );
    return `:root {\n${lines.join('\n')}\n}`;
  }, [simulatedPalette, vision]);

  const outputActions: ToolOutputAction[] =
    inputMode === 'image' && decodedImage
      ? [
          {
            id: 'download-png',
            label: `Download ${activeModeInfo.label} PNG`,
            kind: 'download',
            onAction: handleDownloadSimulatedPng,
            toastMessage: `Downloaded ${vision} simulation PNG`,
          },
        ]
      : [
          {
            id: 'copy-cvd-css',
            label: 'Copy simulated CSS',
            kind: 'copy',
            getValue: () => cssOutput,
            toastMessage: 'Copied simulated palette CSS',
          },
          {
            id: 'download-cvd-css',
            label: 'Download CSS',
            kind: 'download',
            getValue: () => `${cssOutput}\n`,
            filename: `palette-${vision}.css`,
            mimeType: 'text/css;charset=utf-8',
          },
        ];

  const headerActions = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Simulation input mode">
        <button
          type="button"
          onClick={() => setInputMode('palette')}
          aria-pressed={inputMode === 'palette'}
          className={`nb-btn !px-3.5 !py-1.5 text-xs ${
            inputMode === 'palette' ? 'nb-btn-primary' : 'nb-btn-secondary'
          }`}
        >
          Palette Mode
        </button>
        <button
          type="button"
          onClick={() => setInputMode('image')}
          aria-pressed={inputMode === 'image'}
          className={`nb-btn !px-3.5 !py-1.5 text-xs ${
            inputMode === 'image' ? 'nb-btn-primary' : 'nb-btn-secondary'
          }`}
        >
          <ImageIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Image Mode</span>
        </button>
      </div>
      <span className="nb-tag font-mono text-[11px]">{activeModeInfo.label}</span>
    </div>
  );

  const inputs = (
    <div className="space-y-4">
      {/* Vision deficiency selector */}
      <div className="space-y-2.5 border-[3px] border-nb-ink bg-nb-bg p-3.5">
        <span className="block text-xs font-extrabold uppercase tracking-wider text-nb-ink">
          Vision Type
        </span>
        <div className="grid grid-cols-1 gap-2" role="group" aria-label="Color vision modes">
          {COLOR_BLINDNESS_MODES.map((mode) => {
            const active = vision === mode.id;
            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => setVision(mode.id)}
                aria-pressed={active}
                className={`cursor-pointer border-2 border-nb-ink p-2.5 text-left transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-nb-accent ${
                  active
                    ? 'bg-nb-accent text-black shadow-[2px_2px_0_0_var(--nb-ink)]'
                    : 'bg-nb-surface text-nb-ink hover:bg-nb-bg'
                }`}
              >
                <span className="block text-xs font-black uppercase">{mode.label}</span>
                <span
                  className={`mt-0.5 block text-[11px] font-semibold ${
                    active ? 'text-black/80' : 'text-nb-muted'
                  }`}
                >
                  {mode.summary}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {inputMode === 'palette' ? (
        <div className="space-y-3 border-[3px] border-nb-ink bg-nb-bg p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-extrabold uppercase tracking-wider text-nb-ink">
              Test Palette ({palette.length}/10)
            </span>
            <button
              type="button"
              onClick={() => {
                setPalette(DEFAULT_PALETTE);
                setPaletteError(null);
              }}
              className="inline-flex cursor-pointer items-center gap-1 font-mono text-[11px] font-extrabold text-nb-ink underline decoration-2 underline-offset-2 hover:text-nb-accent"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Reset
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {palette.map((color, index) => (
              <div
                key={`${color}-${index}`}
                className="inline-flex items-center gap-1.5 border-2 border-nb-ink bg-nb-surface p-1"
              >
                <label className="relative h-6 w-6 shrink-0 cursor-pointer border border-nb-ink" style={{ backgroundColor: color }}>
                  <span className="sr-only">Edit swatch {index + 1}</span>
                  <input
                    type="color"
                    value={color}
                    onChange={(e) => {
                      const nextHex = normalizeHex(e.target.value);
                      if (!nextHex) return;
                      setPalette((prev) => prev.map((c, i) => (i === index ? nextHex : c)));
                    }}
                    className="h-full w-full cursor-pointer opacity-0"
                  />
                </label>
                <span className="font-mono text-[11px] font-bold text-nb-ink">{color}</span>
                {palette.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setPalette((prev) => prev.filter((_, i) => i !== index))}
                    aria-label={`Remove ${color}`}
                    className="cursor-pointer p-0.5 text-nb-ink hover:text-nb-accent"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor={addHexId} className="sr-only">
              Add HEX color to palette
            </label>
            <input
              id={addHexId}
              type="text"
              value={newColorInput}
              onChange={(e) => setNewColorInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAddColor();
              }}
              placeholder="#14B8A6"
              className="nb-input h-9 flex-1 font-mono text-xs uppercase"
            />
            <button
              type="button"
              onClick={handleAddColor}
              className="nb-btn nb-btn-secondary !px-3 !py-1.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add
            </button>
          </div>
          {paletteError && (
            <p
              role="alert"
              className="border-2 border-nb-ink bg-rose-700 px-2.5 py-1 text-xs font-bold text-white dark:bg-rose-400 dark:text-black"
            >
              {paletteError}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-3 border-[3px] border-nb-ink bg-nb-bg p-3.5">
          <span className="block text-xs font-extrabold uppercase tracking-wider text-nb-ink">
            Upload Image
          </span>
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
                void handleImageFiles(e.dataTransfer.files);
              }
            }}
            className={`space-y-3 border-[3px] border-dashed border-nb-ink p-4 text-center transition-colors ${
              dragOver ? 'bg-nb-accent/25' : 'bg-nb-surface'
            }`}
          >
            <input
              ref={fileInputRef}
              id={uploadInputId}
              type="file"
              accept="image/*"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void handleImageFiles(e.target.files);
                }
                e.target.value = '';
              }}
              className="sr-only"
            />
            <p className="text-xs font-bold text-nb-ink">
              Drop a PNG, JPEG, WebP, or GIF here to simulate locally on canvas.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="nb-btn nb-btn-primary !px-3 !py-1.5 text-xs"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                Select Image
              </button>
              <button
                type="button"
                onClick={() => {
                  setUploadError(null);
                  setDecodedImage(createSampleTestImage());
                }}
                className="nb-btn nb-btn-secondary !px-3 !py-1.5 text-xs"
              >
                Try Sample Image
              </button>
            </div>
            {decodedImage && (
              <p className="font-mono text-[11px] font-bold text-nb-muted">
                Loaded: {decodedImage.name} ({decodedImage.width}×{decodedImage.height})
              </p>
            )}
          </div>
          {uploadError && (
            <p
              role="alert"
              className="border-2 border-nb-ink bg-rose-700 px-2.5 py-1 text-xs font-bold text-white dark:bg-rose-400 dark:text-black"
            >
              {uploadError}
            </p>
          )}
        </div>
      )}
    </div>
  );

  const preview = (
    <section aria-label="Color blindness live simulation" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-extrabold uppercase tracking-wider text-nb-ink">
          Live Comparison — {activeModeInfo.label}
        </h2>
      </div>

      {inputMode === 'palette' ? (
        <div className="space-y-3 border-[3px] border-nb-ink bg-nb-surface p-4 shadow-[4px_4px_0_0_var(--nb-ink)]">
          <div className="space-y-1.5">
            <span className="font-mono text-[11px] font-extrabold uppercase text-nb-muted">
              Original Palette
            </span>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {simulatedPalette.map((item, idx) => {
                const ink = getReadableInk(item.original);
                return (
                  <div
                    key={`orig-${idx}`}
                    className="flex h-14 items-end justify-between border-2 border-nb-ink p-2 font-mono text-xs font-black"
                    style={{ backgroundColor: item.original, color: ink }}
                  >
                    <span>{item.original}</span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="font-mono text-[11px] font-extrabold uppercase text-nb-ink">
              Simulated ({activeModeInfo.label}) — click to copy
            </span>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
              {simulatedPalette.map((item, idx) => {
                const ink = getReadableInk(item.simulated);
                const copied = copiedHex === item.simulated;
                return (
                  <button
                    key={`sim-${idx}`}
                    type="button"
                    onClick={() => void handleCopyHex(item.simulated)}
                    aria-label={`Copy simulated color ${item.simulated}`}
                    className="flex h-14 cursor-pointer items-end justify-between border-2 border-nb-ink p-2 font-mono text-xs font-black transition-colors duration-300 motion-reduce:transition-none"
                    style={{ backgroundColor: item.simulated, color: ink }}
                  >
                    <span>{item.simulated}</span>
                    {copied ? (
                      <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 shrink-0 opacity-80" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : decodedImage ? (
        <div className="space-y-3 border-[3px] border-nb-ink bg-nb-surface p-4 shadow-[4px_4px_0_0_var(--nb-ink)]">
          <div className="space-y-1">
            <span className="font-mono text-[11px] font-extrabold uppercase text-nb-muted">
              Original Image
            </span>
            <canvas
              ref={originalCanvasRef}
              aria-label="Original uploaded image"
              className="h-auto w-full border-2 border-nb-ink bg-nb-bg"
            />
          </div>
          <div className="space-y-1">
            <span className="font-mono text-[11px] font-extrabold uppercase text-nb-ink">
              Simulated ({activeModeInfo.label})
            </span>
            <canvas
              ref={simulatedCanvasRef}
              aria-label={`Simulated image under ${activeModeInfo.label}`}
              className="h-auto w-full border-2 border-nb-ink bg-nb-bg"
            />
          </div>
        </div>
      ) : (
        <div className="flex min-h-56 flex-col items-center justify-center gap-3 border-[3px] border-dashed border-nb-ink bg-nb-bg p-6 text-center">
          <ImageIcon className="h-8 w-8 text-nb-muted" aria-hidden="true" />
          <p className="text-sm font-bold text-nb-ink">
            Upload an image or click &ldquo;Try Sample Image&rdquo; to preview canvas CVD filters.
          </p>
          <button
            type="button"
            onClick={() => {
              setUploadError(null);
              setDecodedImage(createSampleTestImage());
            }}
            className="nb-btn nb-btn-primary text-xs"
          >
            Load Sample Test Chart
          </button>
        </div>
      )}
    </section>
  );

  const extraSections =
    inputMode === 'palette' ? (
      <section
        aria-label="All vision types side by side"
        className="space-y-3 border-t-[3px] border-nb-ink pt-5"
      >
        <h2 className="text-sm font-black uppercase tracking-wider text-nb-ink">
          All Vision Deficiencies Overview
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {COLOR_BLINDNESS_MODES.filter((m) => m.id !== 'normal').map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => setVision(mode.id)}
              className={`cursor-pointer space-y-2 border-[3px] border-nb-ink p-3 text-left transition-colors ${
                vision === mode.id ? 'bg-nb-accent/20' : 'bg-nb-bg hover:bg-nb-surface'
              }`}
            >
              <span className="block text-xs font-black uppercase text-nb-ink">
                {mode.label}
              </span>
              <div className="flex h-8 overflow-hidden border-2 border-nb-ink">
                {palette.map((hex, idx) => (
                  <span
                    key={`${mode.id}-${idx}`}
                    className="flex-1"
                    style={{ backgroundColor: simulateColorBlindnessHex(hex, mode.id) ?? hex }}
                  />
                ))}
              </div>
            </button>
          ))}
        </div>
      </section>
    ) : null;

  return (
    <ToolLayout
      tool={toolMeta}
      headerActions={headerActions}
      inputs={inputs}
      preview={preview}
      output={
        inputMode === 'palette' ? (
          <CssCodeBlock title={`${activeModeInfo.label} Palette CSS`} code={cssOutput} />
        ) : undefined
      }
      outputActions={outputActions}
      extraSections={extraSections}
    />
  );
}
