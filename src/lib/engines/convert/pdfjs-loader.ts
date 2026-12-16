export async function loadPdfJs() {
  if (typeof window !== 'undefined') {
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString();
    return pdfjs;
  }
  // Node fallback for unit tests (Vitest)
  const pdfjs = await import(/* webpackIgnore: true */ 'pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs;
}

export function classifyPdfError(err: unknown): Error {
  const name = err && typeof err === 'object' && 'name' in err ? String((err as { name: unknown }).name) : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (name === 'PasswordException' || /password|encrypted/i.test(msg)) {
    return new Error('This PDF is password-protected. Remove the password and try again.');
  }
  return new Error('This PDF appears corrupted or is not a valid PDF document.');
}

interface PdfAssetDirs {
  standardFontDataUrl: string;
  cMapUrl: string;
  wasmUrl: string;
  iccUrl: string;
}

async function resolvePdfAssetDirs(): Promise<PdfAssetDirs> {
  if (typeof window !== 'undefined') {
    return {
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      cMapUrl: '/pdfjs/cmaps/',
      wasmUrl: '/pdfjs/wasm/',
      iccUrl: '/pdfjs/iccs/',
    };
  }
  const path = await import(/* webpackIgnore: true */ 'node:path');
  const base = process.cwd();
  const toDirUrl = (rel: string) => `${path.resolve(base, rel).replace(/\\/g, '/')}/`;
  return {
    standardFontDataUrl: toDirUrl('node_modules/pdfjs-dist/standard_fonts'),
    cMapUrl: toDirUrl('node_modules/pdfjs-dist/cmaps'),
    wasmUrl: toDirUrl('node_modules/pdfjs-dist/wasm'),
    iccUrl: toDirUrl('node_modules/pdfjs-dist/iccs'),
  };
}

export async function openPdfDocument(data: ArrayBuffer | Uint8Array) {
  const pdfjs = await loadPdfJs();
  const { standardFontDataUrl, cMapUrl, wasmUrl, iccUrl } = await resolvePdfAssetDirs();
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);

  try {
    const doc = await pdfjs.getDocument({
      data: bytes,
      standardFontDataUrl,
      cMapUrl,
      cMapPacked: true,
      wasmUrl,
      iccUrl,
    }).promise;
    return { pdfjs, doc };
  } catch (err) {
    throw classifyPdfError(err);
  }
}
