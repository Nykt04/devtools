import { Document, ImageRun, Packer, PageOrientation, Paragraph } from 'docx';
import { PDFDocument } from 'pdf-lib';
import { throwIfAborted, type ProgressCallback } from '../types';
import { escapeHtml } from './blocks';
import { loadPdfJs } from './pdf-reader';

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (!b) {
          reject(new Error('Failed to encode canvas image.'));
          return;
        }
        b.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)), reject);
      },
      'image/jpeg',
      quality,
    );
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    let bin = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(bin);
  }
  return Buffer.from(bytes).toString('base64');
}

function makeIsolatedHost(widthPx?: number): {
  host: HTMLDivElement;
  cleanup: () => void;
} {
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-10000px';
  host.style.top = '0';
  host.style.zIndex = '-1';
  host.style.pointerEvents = 'none';
  host.style.background = '#ffffff';
  host.style.color = '#111827';
  host.style.colorScheme = 'light';
  if (widthPx) {
    host.style.width = `${widthPx}px`;
  }
  document.body.appendChild(host);
  return {
    host,
    cleanup: () => {
      if (host.parentNode) {
        host.parentNode.removeChild(host);
      }
    },
  };
}

async function settleFontsAndLayout(): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready,
      new Promise<void>((resolve) => setTimeout(resolve, 1500)),
    ]);
  }
  await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
}

export async function pdfToExactDocx(
  buffer: ArrayBuffer,
  options: { signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<Uint8Array> {
  const { signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.05, 'process');

  const pdfjs = await loadPdfJs();
  let doc: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;
  } catch {
    throw new Error('This PDF is password-protected or corrupted.');
  }

  const totalPages = doc.numPages;
  if (totalPages === 0) {
    await doc.destroy().catch(() => undefined);
    throw new Error('This PDF has no pages to convert.');
  }

  const scale = totalPages <= 15 ? 2.0 : totalPages <= 40 ? 1.6 : 1.3;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    await doc.destroy().catch(() => undefined);
    throw new Error('Could not initialize 2D canvas context.');
  }

  const sections: {
    properties: {
      page: {
        size: {
          width: number;
          height: number;
          orientation: (typeof PageOrientation)[keyof typeof PageOrientation];
        };
        margin: {
          top: number;
          right: number;
          bottom: number;
          left: number;
          header: number;
          footer: number;
          gutter: number;
        };
      };
    };
    children: Paragraph[];
  }[] = [];

  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      throwIfAborted(signal);
      const page = await doc.getPage(pageNum);
      try {
        const origViewport = page.getViewport({ scale: 1 });
        const renderViewport = page.getViewport({ scale });

        canvas.width = Math.max(1, Math.floor(renderViewport.width));
        canvas.height = Math.max(1, Math.floor(renderViewport.height));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvas, canvasContext: ctx, viewport: renderViewport }).promise;
        throwIfAborted(signal);

        const jpegBytes = await canvasToJpegBytes(canvas, 0.9);
        const wTw = Math.max(1440, Math.round(origViewport.width * 20));
        const hTw = Math.max(1440, Math.round(origViewport.height * 20));
        const isLandscape = wTw > hTw;

        // Subtract 1-2px from 96-DPI size so Word keeps the trailing paragraph mark on the same page
        const imgW = Math.max(1, Math.floor(origViewport.width * (96 / 72)) - 1);
        const imgH = Math.max(1, Math.floor(origViewport.height * (96 / 72)) - 2);

        sections.push({
          properties: {
            page: {
              // docx createPageSize swaps width and height when orientation is LANDSCAPE
              size: isLandscape
                ? { width: hTw, height: wTw, orientation: PageOrientation.LANDSCAPE }
                : { width: wTw, height: hTw, orientation: PageOrientation.PORTRAIT },
              margin: {
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                header: 0,
                footer: 0,
                gutter: 0,
              },
            },
          },
          children: [
            new Paragraph({
              spacing: { before: 0, after: 0 },
              children: [
                new ImageRun({
                  type: 'jpg',
                  data: jpegBytes,
                  transformation: { width: imgW, height: imgH },
                }),
              ],
            }),
          ],
        });
      } finally {
        page.cleanup();
      }

      onProgress?.(0.05 + (pageNum / totalPages) * 0.85, 'process');
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }

  throwIfAborted(signal);
  const outDoc = new Document({ sections });
  const arrayBuffer = await Packer.toArrayBuffer(outDoc);
  onProgress?.(1, 'process');
  return new Uint8Array(arrayBuffer);
}

export async function pdfToExactHtml(
  buffer: ArrayBuffer,
  title: string,
  options: { signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<string> {
  const { signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.05, 'process');

  const pdfjs = await loadPdfJs();
  let doc: Awaited<ReturnType<typeof pdfjs.getDocument>['promise']>;
  try {
    doc = await pdfjs.getDocument({ data: new Uint8Array(buffer) }).promise;
  } catch {
    throw new Error('This PDF is password-protected or corrupted.');
  }

  const totalPages = doc.numPages;
  if (totalPages === 0) {
    await doc.destroy().catch(() => undefined);
    throw new Error('This PDF has no pages to convert.');
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    await doc.destroy().catch(() => undefined);
    throw new Error('Could not initialize 2D canvas context.');
  }

  const pageTags: string[] = [];
  try {
    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      throwIfAborted(signal);
      const page = await doc.getPage(pageNum);
      try {
        const origViewport = page.getViewport({ scale: 1 });
        const renderViewport = page.getViewport({ scale: 1.75 });

        canvas.width = Math.max(1, Math.floor(renderViewport.width));
        canvas.height = Math.max(1, Math.floor(renderViewport.height));
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvas, canvasContext: ctx, viewport: renderViewport }).promise;
        throwIfAborted(signal);

        const jpegBytes = await canvasToJpegBytes(canvas, 0.88);
        const b64 = bytesToBase64(jpegBytes);
        const maxPx = Math.round(origViewport.width * (96 / 72));
        pageTags.push(
          `<div class="pdf-page" style="max-width:${maxPx}px;aspect-ratio:${origViewport.width} / ${origViewport.height};"><img src="data:image/jpeg;base64,${b64}" alt="Page ${pageNum}" /></div>`,
        );
      } finally {
        page.cleanup();
      }
      onProgress?.(0.05 + (pageNum / totalPages) * 0.9, 'process');
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }

  onProgress?.(1, 'process');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  body { background: #e5e7eb; margin: 0; padding: 24px 12px; font-family: system-ui, sans-serif; }
  .pdf-page { margin: 0 auto 20px; background: #fff; box-shadow: 0 4px 18px rgba(0,0,0,0.16); overflow: hidden; }
  .pdf-page img { display: block; width: 100%; height: 100%; object-fit: contain; }
  @media print { body { background: #fff; padding: 0; } .pdf-page { box-shadow: none; margin: 0 auto; page-break-after: always; } }
</style>
</head>
<body>
${pageTags.join('\n')}
</body>
</html>`;
}

export interface DocxPageMetrics {
  pageW: number;
  actualPageH: number;
  nominalPageH: number;
  marginTopPt: number;
  marginBottomPt: number;
  needsSlicing: boolean;
}

const A4_ASPECT_RATIO = 841.89 / 595.28;
const PX_TO_PT = 72 / 96;

/** Compute nominal vs actual page geometry and safe vertical margins for DOCX pagination. */
export function computeDocxPageMetrics(input: {
  cssWidthPx: number;
  cssHeightPx: number;
  minHeightPx?: number;
  paddingTopPx?: number;
  paddingBottomPx?: number;
}): DocxPageMetrics {
  const safeCssW =
    Number.isFinite(input.cssWidthPx) && input.cssWidthPx > 0 ? input.cssWidthPx : 794;
  const safeCssH =
    Number.isFinite(input.cssHeightPx) && input.cssHeightPx > 0 ? input.cssHeightPx : 1123;
  const pageW = Math.max(72, safeCssW * PX_TO_PT);
  const actualPageH = Math.max(72, safeCssH * PX_TO_PT);

  const hasMinHeight =
    input.minHeightPx !== undefined &&
    Number.isFinite(input.minHeightPx) &&
    input.minHeightPx > 0;
  const nominalPageH = hasMinHeight
    ? Math.max(72, input.minHeightPx! * PX_TO_PT)
    : pageW * A4_ASPECT_RATIO;

  const rawTopPt =
    input.paddingTopPx !== undefined && Number.isFinite(input.paddingTopPx)
      ? Math.max(0, input.paddingTopPx * PX_TO_PT)
      : 0;
  const rawBottomPt =
    input.paddingBottomPx !== undefined && Number.isFinite(input.paddingBottomPx)
      ? Math.max(0, input.paddingBottomPx * PX_TO_PT)
      : 0;

  // Clamp vertical margins so sliced pages always keep a positive content region
  const minContentH = Math.max(36, nominalPageH * 0.25);
  const maxMarginTotal = Math.max(0, nominalPageH - minContentH);
  const rawTotal = rawTopPt + rawBottomPt;
  const scale = rawTotal > maxMarginTotal && rawTotal > 0 ? maxMarginTotal / rawTotal : 1;

  return {
    pageW,
    actualPageH,
    nominalPageH,
    marginTopPt: rawTopPt * scale,
    marginBottomPt: rawBottomPt * scale,
    needsSlicing: actualPageH > nominalPageH + 4,
  };
}

export async function docxBufferToExactPdf(
  buffer: ArrayBuffer,
  options: { signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<Uint8Array> {
  const { signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.1, 'process');

  const [{ renderAsync }, { domToCanvas }] = await Promise.all([
    import('docx-preview'),
    import('modern-screenshot'),
  ]);
  throwIfAborted(signal);

  const { host, cleanup } = makeIsolatedHost();
  const styleContainer = document.createElement('div');
  const bodyContainer = document.createElement('div');
  bodyContainer.style.background = '#ffffff';
  bodyContainer.style.color = '#111827';
  host.appendChild(styleContainer);
  host.appendChild(bodyContainer);

  try {
    await renderAsync(buffer, bodyContainer, styleContainer, {
      inWrapper: false,
      ignoreWidth: false,
      ignoreHeight: false,
      ignoreLastRenderedPageBreak: false,
      breakPages: true,
      useBase64URL: true,
      renderHeaders: true,
      renderFooters: true,
    });
    throwIfAborted(signal);
    await settleFontsAndLayout();
    throwIfAborted(signal);

    onProgress?.(0.4, 'process');

    const sectionNodes = Array.from(
      bodyContainer.querySelectorAll<HTMLElement>('section.docx'),
    );
    if (sectionNodes.length === 0) {
      bodyContainer.style.width = '794px';
    }
    const pageEls: HTMLElement[] =
      sectionNodes.length > 0 ? sectionNodes : [bodyContainer];

    const pdfDoc = await PDFDocument.create();
    for (let i = 0; i < pageEls.length; i++) {
      throwIfAborted(signal);
      const el = pageEls[i];
      let rect = el.getBoundingClientRect();
      if (rect.width <= 0) {
        el.style.width = '794px';
        rect = el.getBoundingClientRect();
      }
      const computed = getComputedStyle(el);
      const captured = await domToCanvas(el, {
        scale: 2,
        backgroundColor: '#ffffff',
      });
      throwIfAborted(signal);

      const metrics = computeDocxPageMetrics({
        cssWidthPx: rect.width > 0 ? rect.width : captured.width / 2,
        cssHeightPx: rect.height > 0 ? rect.height : captured.height / 2,
        minHeightPx: parseFloat(computed.minHeight),
        paddingTopPx: parseFloat(computed.paddingTop),
        paddingBottomPx: parseFloat(computed.paddingBottom),
      });

      if (!metrics.needsSlicing) {
        const jpegBytes = await canvasToJpegBytes(captured, 0.92);
        const embedded = await pdfDoc.embedJpg(jpegBytes);
        const page = pdfDoc.addPage([metrics.pageW, metrics.actualPageH]);
        page.drawImage(embedded, {
          x: 0,
          y: 0,
          width: metrics.pageW,
          height: metrics.actualPageH,
        });
      } else {
        await appendSlicedCanvasPages(pdfDoc, captured, {
          pageWidthPt: metrics.pageW,
          pageHeightPt: metrics.nominalPageH,
          firstPageTopMarginPt: 0,
          pageTopMarginPt: metrics.marginTopPt,
          pageBottomMarginPt: metrics.marginBottomPt,
          signal,
          onSliceProgress: (fraction) => {
            onProgress?.(0.4 + ((i + fraction) / pageEls.length) * 0.55, 'process');
          },
        });
      }

      onProgress?.(0.4 + ((i + 1) / pageEls.length) * 0.55, 'process');
    }

    throwIfAborted(signal);
    const outBytes = await pdfDoc.save();
    onProgress?.(1, 'process');
    return outBytes;
  } finally {
    cleanup();
  }
}

function prepareHtmlForContainer(html: string): { styles: string; bodyHtml: string } {
  const withoutScripts = html.replace(
    /<(script|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi,
    '',
  );
  const styleParts: string[] = [];
  const styleRe = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
  let m: RegExpExecArray | null;
  while ((m = styleRe.exec(withoutScripts)) !== null) {
    // Scope body/html selectors to the isolated root so document styles don't leak
    const scoped = m[1]
      .replace(/\bbody\b/gi, '.dt-html-root')
      .replace(/\bhtml\b/gi, '.dt-html-root');
    styleParts.push(scoped);
  }

  const bodyMatch = withoutScripts.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const bodyHtml = bodyMatch
    ? bodyMatch[1]
    : withoutScripts
        .replace(/<!DOCTYPE[^>]*>/gi, '')
        .replace(/<\/?(?:html|head)\b[^>]*>/gi, '')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<(?:meta|title|link)\b[^>]*\/?>/gi, '');

  return { styles: styleParts.join('\n'), bodyHtml };
}

function findCleanBreakY(
  ctx: CanvasRenderingContext2D,
  width: number,
  nominalY: number,
  minY: number,
): number {
  const scanLimit = Math.min(180, Math.max(0, nominalY - minY));
  for (let offset = 0; offset <= scanLimit; offset++) {
    const y = nominalY - offset;
    if (y < 0) break;
    const row = ctx.getImageData(0, y, width, 1).data;
    let allWhite = true;
    for (let x = 0; x < row.length; x += 4) {
      if (row[x] < 248 || row[x + 1] < 248 || row[x + 2] < 248) {
        allWhite = false;
        break;
      }
    }
    if (allWhite) return y;
  }
  return nominalY;
}

function isCanvasRegionWhite(
  ctx: CanvasRenderingContext2D,
  width: number,
  startY: number,
  endY: number,
): boolean {
  const height = endY - startY;
  if (height <= 0 || width <= 0) return true;
  const data = ctx.getImageData(0, startY, width, height).data;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] < 248 || data[i + 1] < 248 || data[i + 2] < 248) {
      return false;
    }
  }
  return true;
}

/** Slice a tall rendered canvas into fixed-size PDF pages without splitting text lines. */
async function appendSlicedCanvasPages(
  pdfDoc: PDFDocument,
  fullCanvas: HTMLCanvasElement,
  options: {
    pageWidthPt: number;
    pageHeightPt: number;
    firstPageTopMarginPt?: number;
    pageTopMarginPt?: number;
    pageBottomMarginPt?: number;
    signal?: AbortSignal;
    onSliceProgress?: (fraction: number) => void;
  },
): Promise<void> {
  const {
    pageWidthPt,
    pageHeightPt,
    firstPageTopMarginPt = 0,
    pageTopMarginPt = 0,
    pageBottomMarginPt = 0,
    signal,
    onSliceProgress,
  } = options;

  const fullCtx = fullCanvas.getContext('2d');
  const totalW = fullCanvas.width;
  const totalH = fullCanvas.height;

  const sliceCanvas = document.createElement('canvas');
  sliceCanvas.width = totalW;
  const sliceCtx = sliceCanvas.getContext('2d');
  if (!sliceCtx) {
    throw new Error('Could not initialize slice 2D canvas context.');
  }

  const trailingBlankMaxPx =
    pageBottomMarginPt > 0
      ? Math.ceil(totalW * (pageBottomMarginPt / pageWidthPt)) + 8
      : 0;

  let offsetY = 0;
  let pageIndex = 0;

  while (offsetY < totalH) {
    throwIfAborted(signal);

    // Avoid emitting a blank trailing page caused only by bottom padding
    if (
      pageIndex > 0 &&
      trailingBlankMaxPx > 0 &&
      totalH - offsetY <= trailingBlankMaxPx &&
      fullCtx &&
      isCanvasRegionWhite(fullCtx, totalW, offsetY, totalH)
    ) {
      break;
    }

    const topMarginPt = pageIndex === 0 ? firstPageTopMarginPt : pageTopMarginPt;
    const contentHeightPt = Math.max(36, pageHeightPt - topMarginPt - pageBottomMarginPt);
    const nominalSliceH = Math.max(
      2,
      Math.floor(totalW * (contentHeightPt / pageWidthPt)),
    );

    let endY = Math.min(totalH, offsetY + nominalSliceH);
    if (endY < totalH && fullCtx) {
      endY = findCleanBreakY(
        fullCtx,
        totalW,
        endY,
        offsetY + Math.floor(nominalSliceH * 0.5),
      );
    }
    const sliceH = Math.max(1, endY - offsetY);

    sliceCanvas.height = sliceH;
    sliceCtx.fillStyle = '#ffffff';
    sliceCtx.fillRect(0, 0, totalW, sliceH);
    sliceCtx.drawImage(fullCanvas, 0, offsetY, totalW, sliceH, 0, 0, totalW, sliceH);

    const jpegBytes = await canvasToJpegBytes(sliceCanvas, 0.92);
    const embedded = await pdfDoc.embedJpg(jpegBytes);
    const drawnHeightPt = pageWidthPt * (sliceH / totalW);

    const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
    page.drawImage(embedded, {
      x: 0,
      y: pageHeightPt - topMarginPt - drawnHeightPt,
      width: pageWidthPt,
      height: drawnHeightPt,
    });

    offsetY = endY;
    pageIndex++;
    onSliceProgress?.(Math.min(1, offsetY / totalH));
  }
}

export async function htmlStringToExactPdf(
  html: string,
  options: { landscape?: boolean; signal?: AbortSignal; onProgress?: ProgressCallback } = {},
): Promise<Uint8Array> {
  const { landscape = false, signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.15, 'process');

  const { domToCanvas } = await import('modern-screenshot');
  throwIfAborted(signal);

  const cssWidthPx = landscape ? 1123 : 794;
  const pageWidthPt = landscape ? 841.89 : 595.28;
  const pageHeightPt = landscape ? 595.28 : 841.89;

  const { host, cleanup } = makeIsolatedHost(cssWidthPx);
  const root = document.createElement('div');
  root.className = 'dt-html-root';
  root.style.width = `${cssWidthPx}px`;
  root.style.padding = '48px';
  root.style.boxSizing = 'border-box';
  root.style.background = '#ffffff';
  root.style.color = '#111827';
  root.style.fontFamily = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  root.style.lineHeight = '1.6';

  const { styles, bodyHtml } = prepareHtmlForContainer(html);
  if (styles.trim()) {
    const styleEl = document.createElement('style');
    styleEl.textContent = styles;
    host.appendChild(styleEl);
  }
  root.innerHTML = bodyHtml;
  host.appendChild(root);

  try {
    await settleFontsAndLayout();
    throwIfAborted(signal);
    onProgress?.(0.45, 'process');

    const fullCanvas = await domToCanvas(root, {
      scale: 2,
      backgroundColor: '#ffffff',
    });
    throwIfAborted(signal);

    const pdfDoc = await PDFDocument.create();
    await appendSlicedCanvasPages(pdfDoc, fullCanvas, {
      pageWidthPt,
      pageHeightPt,
      signal,
      onSliceProgress: (fraction) => {
        onProgress?.(0.45 + fraction * 0.5, 'process');
      },
    });

    throwIfAborted(signal);
    const outBytes = await pdfDoc.save();
    onProgress?.(1, 'process');
    return outBytes;
  } finally {
    cleanup();
  }
}
