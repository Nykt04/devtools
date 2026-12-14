import { Document, ImageRun, Packer, PageOrientation, Paragraph } from 'docx';
import { PDFDocument } from 'pdf-lib';
import { throwIfAborted, type ProgressCallback } from '../types';
import { escapeHtml } from './blocks';
import {
  DEFAULT_HTML_TO_PDF_OPTIONS,
  HTML_VIEWPORT_WIDTH_PX,
  MARGIN_PT,
  resolvePageDimensionsPt,
  type HtmlMediaMode,
  type HtmlToPdfOptions,
} from './options';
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

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  colon: ':',
  sol: '/',
  tab: '\t',
  newline: '\n',
};

function decodeHtmlAttrEntities(raw: string): string {
  return raw.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (full, body: string, offset: number, src: string) => {
    const hasSemi = full.endsWith(';');
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const cp = Number.parseInt(body.slice(2), 16);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        return String.fromCodePoint(cp);
      }
      return full;
    }
    if (body.startsWith('#')) {
      const cp = Number.parseInt(body.slice(1), 10);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        return String.fromCodePoint(cp);
      }
      return full;
    }
    // Named entities without semicolon only decode in attribute values when not followed by alnum/=
    if (!hasSemi) {
      const nextCh = src[offset + full.length] ?? '';
      if (/[a-z0-9=]/i.test(nextCh)) return full;
    }
    const mapped = NAMED_HTML_ENTITIES[body.toLowerCase()];
    return mapped ?? full;
  });
}

function decodeCssEscapes(raw: string): string {
  return raw.replace(/\\([0-9a-f]{1,6})\s?|\\(.)/gi, (_full, hex: string | undefined, ch: string | undefined) => {
    if (hex) {
      const cp = Number.parseInt(hex, 16);
      if (Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff) {
        return String.fromCodePoint(cp);
      }
      return '';
    }
    return ch ?? '';
  });
}

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function isExternalResourceUrl(raw: string): boolean {
  const decoded = decodeCssEscapes(decodeHtmlAttrEntities(raw));
  const cleaned = decoded.replace(/[\u0000-\u0020]+/g, '').trim().toLowerCase();
  if (!cleaned) return false;
  if (cleaned.startsWith('data:') || cleaned.startsWith('blob:') || cleaned.startsWith('#')) {
    return false;
  }
  return (
    cleaned.startsWith('http:') ||
    cleaned.startsWith('https:') ||
    cleaned.startsWith('//') ||
    cleaned.startsWith('\\\\') ||
    cleaned.startsWith('javascript:') ||
    cleaned.startsWith('vbscript:')
  );
}

function sanitizeCssText(css: string): string {
  // Strip @import rules (including escaped \@import) that could trigger outbound fetches
  const withoutImports = css.replace(/@(?:\\0*69|i)mport\b[\s\S]*?(?:;|$)/gi, '');
  // Neutralize external url(...) references while keeping data:/blob:/#fragment
  return withoutImports.replace(/url\(\s*(['"]?)([\s\S]*?)\1\s*\)/gi, (full, _quote, inner: string) => {
    const trimmed = inner.trim();
    if (!trimmed || isExternalResourceUrl(trimmed)) {
      return 'url("data:,")';
    }
    return full;
  });
}

function matchesVisualMediaCondition(
  header: string,
  mediaMode: HtmlMediaMode,
  viewportPx?: number,
): boolean {
  const cond = header.replace(/^@media\b/i, '').trim().toLowerCase();
  if (!cond) return true;
  const hasPrint = /\bprint\b/.test(cond);
  const hasScreen = /\bscreen\b/.test(cond);
  if (hasPrint && !hasScreen && mediaMode !== 'print') return false;
  if (hasScreen && !hasPrint && mediaMode !== 'screen') return false;

  if (viewportPx !== undefined) {
    for (const m of cond.matchAll(/max-width\s*:\s*([\d.]+)\s*px/g)) {
      if (viewportPx > Number(m[1])) return false;
    }
    for (const m of cond.matchAll(/min-width\s*:\s*([\d.]+)\s*px/g)) {
      if (viewportPx < Number(m[1])) return false;
    }
  }
  return true;
}

function processCssMediaMode(
  css: string,
  mediaMode: HtmlMediaMode,
  viewportPx?: number,
): string {
  const out: string[] = [];
  let i = 0;
  const len = css.length;

  while (i < len) {
    if (css[i] === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end < 0) break;
      out.push(css.slice(i, end + 2));
      i = end + 2;
      continue;
    }

    const segStart = i;
    let quote: string | null = null;
    while (i < len) {
      const ch = css[i];
      if (quote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else {
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '{' || ch === ';') break;
      }
      i++;
    }

    if (i >= len) {
      out.push(css.slice(segStart));
      break;
    }

    if (css[i] === ';') {
      out.push(css.slice(segStart, i + 1));
      i++;
      continue;
    }

    const header = css.slice(segStart, i).trim();
    i++; // skip '{'

    const bodyStart = i;
    let depth = 1;
    quote = null;
    while (i < len && depth > 0) {
      const ch = css[i];
      if (quote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else {
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '{') depth++;
        else if (ch === '}') depth--;
      }
      i++;
    }

    const body = css.slice(bodyStart, depth === 0 ? i - 1 : i);
    if (/^@media\b/i.test(header)) {
      if (matchesVisualMediaCondition(header, mediaMode, viewportPx)) {
        out.push(processCssMediaMode(body, mediaMode, viewportPx));
      }
    } else {
      out.push(`${header} {${body}}`);
    }
  }

  return out.join('\n');
}

function sanitizeTagAttributes(tagName: string, rawAttrs: string): string {
  const isAnchor = tagName === 'a';
  const cleanedParts: string[] = [];
  const attrRe = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;

  while ((m = attrRe.exec(rawAttrs)) !== null) {
    const name = m[1];
    const lower = name.toLowerCase();
    const rawVal = m[2] ?? m[3] ?? m[4];

    // Strip all inline event handlers
    if (lower.startsWith('on')) continue;

    if (rawVal === undefined) {
      cleanedParts.push(name);
      continue;
    }

    const decodedVal = decodeHtmlAttrEntities(rawVal);

    if (lower === 'style') {
      const safeCss = sanitizeCssText(decodedVal);
      cleanedParts.push(`style="${escapeHtmlAttr(safeCss)}"`);
      continue;
    }

    if (lower === 'srcset') {
      const candidates = decodedVal
        .split(',')
        .map((c) => c.trim())
        .filter((c) => {
          const urlPart = c.split(/\s+/)[0] ?? '';
          return urlPart && !isExternalResourceUrl(urlPart);
        });
      if (candidates.length > 0) {
        cleanedParts.push(`srcset="${escapeHtmlAttr(candidates.join(', '))}"`);
      }
      continue;
    }

    if (
      lower === 'src' ||
      lower === 'poster' ||
      lower === 'background' ||
      lower === 'xlink:href' ||
      (lower === 'href' && !isAnchor)
    ) {
      if (isExternalResourceUrl(decodedVal)) {
        continue;
      }
    }

    if (isAnchor && lower === 'href') {
      const norm = decodedVal.replace(/[\u0000-\u0020]+/g, '').trim().toLowerCase();
      if (norm.startsWith('javascript:') || norm.startsWith('vbscript:')) {
        continue;
      }
    }

    cleanedParts.push(`${name}="${escapeHtmlAttr(decodedVal)}"`);
  }

  return cleanedParts.length > 0 ? ` ${cleanedParts.join(' ')}` : '';
}

const BLOCKED_TAGS = new Set([
  'script',
  'noscript',
  'style',
  'iframe',
  'object',
  'embed',
  'video',
  'audio',
  'source',
  'track',
  'link',
  'base',
]);

function sanitizeHtmlMarkup(html: string): string {
  // Remove paired active/external/style elements first; void blocked tags (link/embed/source/track/base)
  // are stripped by the quote-aware tag scanner below so '>' inside quoted attributes never leaves stray text.
  const strippedTags = html.replace(
    /<(script|noscript|style|iframe|object|video|audio)\b(?:"[^"]*"|'[^']*'|[^"'>])*>[\s\S]*?<\/\1>/gi,
    '',
  );

  // Scan tags character-by-character so '>' or '<' inside quoted attribute values never breaks tag matching
  const out: string[] = [];
  let i = 0;
  const len = strippedTags.length;

  while (i < len) {
    const lt = strippedTags.indexOf('<', i);
    if (lt < 0) {
      out.push(strippedTags.slice(i));
      break;
    }
    if (lt > i) {
      out.push(strippedTags.slice(i, lt));
    }

    if (strippedTags.startsWith('<!--', lt)) {
      const endComment = strippedTags.indexOf('-->', lt + 4);
      i = endComment >= 0 ? endComment + 3 : len;
      continue;
    }

    const nextCh = strippedTags[lt + 1] ?? '';
    if (nextCh === '/') {
      const gt = strippedTags.indexOf('>', lt + 2);
      if (gt < 0) {
        out.push(strippedTags.slice(lt));
        break;
      }
      const closeTag = strippedTags.slice(lt + 2, gt).trim().toLowerCase();
      if (!BLOCKED_TAGS.has(closeTag)) {
        out.push(strippedTags.slice(lt, gt + 1));
      }
      i = gt + 1;
      continue;
    }

    if (!/[a-zA-Z]/.test(nextCh)) {
      out.push('<');
      i = lt + 1;
      continue;
    }

    let j = lt + 1;
    while (j < len && /[a-zA-Z0-9:-]/.test(strippedTags[j])) j++;
    const tag = strippedTags.slice(lt + 1, j);
    const lowerTag = tag.toLowerCase();

    const attrsStart = j;
    let quote: string | null = null;
    while (j < len) {
      const ch = strippedTags[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else {
        if (ch === '"' || ch === "'") quote = ch;
        else if (ch === '>') break;
      }
      j++;
    }

    if (j >= len) {
      out.push(strippedTags.slice(lt));
      break;
    }

    if (BLOCKED_TAGS.has(lowerTag)) {
      i = j + 1;
      continue;
    }

    let rawAttrs = strippedTags.slice(attrsStart, j);
    let selfClose = '';
    const trimmedRight = rawAttrs.replace(/\s+$/, '');
    if (trimmedRight.endsWith('/')) {
      selfClose = '/';
      rawAttrs = trimmedRight.slice(0, -1);
    }

    const safeAttrs = rawAttrs.trim() ? sanitizeTagAttributes(lowerTag, rawAttrs) : '';
    out.push(`<${tag}${safeAttrs}${selfClose}>`);
    i = j + 1;
  }

  return out.join('');
}

export function prepareHtmlForContainer(
  html: string,
  options: { mediaMode?: HtmlMediaMode; viewportPx?: number } = {},
): { styles: string; bodyHtml: string } {
  const mediaMode = options.mediaMode ?? 'screen';
  const withoutScripts = html.replace(
    /<(script|noscript|iframe|object|video|audio)\b(?:"[^"]*"|'[^']*'|[^"'>])*>[\s\S]*?<\/\1>/gi,
    '',
  );

  const styleParts: string[] = [];
  const styleRe = /<style\b(?:"[^"]*"|'[^']*'|[^"'>])*>([\s\S]*?)<\/style>/gi;
  let m: RegExpExecArray | null;
  while ((m = styleRe.exec(withoutScripts)) !== null) {
    const mediaFiltered = processCssMediaMode(m[1], mediaMode, options.viewportPx);
    const sanitizedCss = sanitizeCssText(mediaFiltered);
    // Scope body/html selectors to the isolated root so document styles don't leak
    const scoped = sanitizedCss
      .replace(/\bbody\b/gi, '.dt-html-root')
      .replace(/\bhtml\b/gi, '.dt-html-root');
    styleParts.push(scoped);
  }

  const bodyMatch = withoutScripts.match(/<body\b(?:"[^"]*"|'[^']*'|[^"'>])*>([\s\S]*?)<\/body>/i);
  const rawBodyHtml = (bodyMatch
    ? bodyMatch[1]
    : withoutScripts
        .replace(/<!DOCTYPE[^>]*>/gi, '')
        .replace(/<\/?(?:html|head)\b(?:"[^"]*"|'[^']*'|[^"'>])*>/gi, '')
        .replace(/<(?:meta|title)\b(?:"[^"]*"|'[^']*'|[^"'>])*\/?>/gi, '')
  ).replace(/<style\b(?:"[^"]*"|'[^']*'|[^"'>])*>[\s\S]*?<\/style>/gi, '');

  return {
    styles: styleParts.join('\n'),
    bodyHtml: sanitizeHtmlMarkup(rawBodyHtml),
  };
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

const MAX_SINGLE_PAGE_STRIP_PX = 4096;
const MAX_PDF_PAGE_HEIGHT_PT = 14400;

async function appendOneLongCanvasPage(
  pdfDoc: PDFDocument,
  fullCanvas: HTMLCanvasElement,
  options: {
    pageWidthPt: number;
    marginTopPt: number;
    marginBottomPt: number;
    signal?: AbortSignal;
    onProgress?: (fraction: number) => void;
  },
): Promise<void> {
  const { pageWidthPt, marginTopPt, marginBottomPt, signal, onProgress } = options;
  const totalW = Math.max(1, fullCanvas.width);
  const totalH = Math.max(1, fullCanvas.height);

  const drawnHeightPt = pageWidthPt * (totalH / totalW);
  const pageHeightPt = Math.max(
    72,
    Math.min(MAX_PDF_PAGE_HEIGHT_PT, drawnHeightPt + marginTopPt + marginBottomPt),
  );
  const page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);

  const stripCanvas = document.createElement('canvas');
  stripCanvas.width = totalW;
  const stripCtx = stripCanvas.getContext('2d');
  if (!stripCtx) {
    throw new Error('Could not initialize strip 2D canvas context.');
  }

  let offsetY = 0;
  let cursorPtY = pageHeightPt - marginTopPt;

  while (offsetY < totalH && cursorPtY > marginBottomPt) {
    throwIfAborted(signal);
    const stripH = Math.min(MAX_SINGLE_PAGE_STRIP_PX, totalH - offsetY);
    const stripHeightPt = pageWidthPt * (stripH / totalW);

    stripCanvas.height = stripH;
    stripCtx.fillStyle = '#ffffff';
    stripCtx.fillRect(0, 0, totalW, stripH);
    stripCtx.drawImage(fullCanvas, 0, offsetY, totalW, stripH, 0, 0, totalW, stripH);

    const jpegBytes = await canvasToJpegBytes(stripCanvas, 0.92);
    const embedded = await pdfDoc.embedJpg(jpegBytes);
    page.drawImage(embedded, {
      x: 0,
      y: cursorPtY - stripHeightPt,
      width: pageWidthPt,
      height: stripHeightPt,
    });

    cursorPtY -= stripHeightPt;
    offsetY += stripH;
    onProgress?.(Math.min(1, offsetY / totalH));
  }
}

export async function htmlStringToExactPdf(
  html: string,
  options: {
    landscape?: boolean;
    htmlToPdf?: HtmlToPdfOptions;
    fileName?: string;
    signal?: AbortSignal;
    onProgress?: ProgressCallback;
  } = {},
): Promise<Uint8Array> {
  const { landscape = false, htmlToPdf, fileName, signal, onProgress } = options;
  throwIfAborted(signal);
  onProgress?.(0.15, 'process');

  const { domToCanvas } = await import('modern-screenshot');
  throwIfAborted(signal);

  const hasHtmlToPdf = htmlToPdf !== undefined;
  const mediaMode = htmlToPdf?.mediaMode ?? DEFAULT_HTML_TO_PDF_OPTIONS.mediaMode;
  const cssWidthPx = hasHtmlToPdf
    ? HTML_VIEWPORT_WIDTH_PX[htmlToPdf.viewport ?? DEFAULT_HTML_TO_PDF_OPTIONS.viewport]
    : landscape
      ? 1123
      : 794;

  let pageWidthPt: number;
  let pageHeightPt: number;
  let marginPt = 0;

  if (hasHtmlToPdf) {
    const pageSize = htmlToPdf.pageSize ?? DEFAULT_HTML_TO_PDF_OPTIONS.pageSize;
    const orientation =
      htmlToPdf.pageOrientation ??
      (landscape ? 'landscape' : DEFAULT_HTML_TO_PDF_OPTIONS.pageOrientation);
    const dims = resolvePageDimensionsPt(pageSize, orientation);
    pageWidthPt = dims.width;
    pageHeightPt = dims.height;
    marginPt = MARGIN_PT[htmlToPdf.margin ?? DEFAULT_HTML_TO_PDF_OPTIONS.margin];
  } else {
    pageWidthPt = landscape ? 841.89 : 595.28;
    pageHeightPt = landscape ? 595.28 : 841.89;
  }

  const { host, cleanup } = makeIsolatedHost(cssWidthPx);
  const root = document.createElement('div');
  root.className = 'dt-html-root';
  root.style.width = `${cssWidthPx}px`;
  if (hasHtmlToPdf) {
    const horizPadPx = Math.round((marginPt / pageWidthPt) * cssWidthPx);
    root.style.padding = `0px ${horizPadPx}px`;
  } else {
    root.style.padding = '48px';
  }
  root.style.boxSizing = 'border-box';
  root.style.background = '#ffffff';
  root.style.color = '#111827';
  root.style.fontFamily = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  root.style.lineHeight = '1.6';

  const { styles, bodyHtml } = prepareHtmlForContainer(html, {
    mediaMode,
    viewportPx: cssWidthPx,
  });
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
    if (fileName) {
      pdfDoc.setTitle(fileName);
    }

    if (htmlToPdf?.oneLongPage) {
      await appendOneLongCanvasPage(pdfDoc, fullCanvas, {
        pageWidthPt,
        marginTopPt: marginPt,
        marginBottomPt: marginPt,
        signal,
        onProgress: (fraction) => {
          onProgress?.(0.45 + fraction * 0.5, 'process');
        },
      });
    } else {
      await appendSlicedCanvasPages(pdfDoc, fullCanvas, {
        pageWidthPt,
        pageHeightPt,
        firstPageTopMarginPt: marginPt,
        pageTopMarginPt: marginPt,
        pageBottomMarginPt: marginPt,
        signal,
        onSliceProgress: (fraction) => {
          onProgress?.(0.45 + fraction * 0.5, 'process');
        },
      });
    }

    throwIfAborted(signal);
    const outBytes = await pdfDoc.save();
    onProgress?.(1, 'process');
    return outBytes;
  } finally {
    cleanup();
  }
}
