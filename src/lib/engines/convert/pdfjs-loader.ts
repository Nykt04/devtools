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

async function resolvePdfAssetDirs(): Promise<{ standardFontDataUrl: string; cMapUrl: string }> {
  if (typeof window !== 'undefined') {
    return {
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@5.6.205/cmaps/',
    };
  }
  const path = await import(/* webpackIgnore: true */ 'node:path');
  const base = process.cwd();
  return {
    standardFontDataUrl: `${path.resolve(base, 'node_modules/pdfjs-dist/standard_fonts').replace(/\\/g, '/')}/`,
    cMapUrl: `${path.resolve(base, 'node_modules/pdfjs-dist/cmaps').replace(/\\/g, '/')}/`,
  };
}

export async function openPdfDocument(data: ArrayBuffer | Uint8Array) {
  const pdfjs = await loadPdfJs();
  const { standardFontDataUrl, cMapUrl } = await resolvePdfAssetDirs();
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);

  try {
    const doc = await pdfjs.getDocument({
      data: bytes,
      standardFontDataUrl,
      cMapUrl,
      cMapPacked: true,
    }).promise;
    return { pdfjs, doc };
  } catch (err) {
    throw classifyPdfError(err);
  }
}
