import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  PageBreak,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { throwIfAborted } from '../types';

export type InlineRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  fontFamily?: string;
  fontSizePt?: number;
  colorHex?: string;
  href?: string;
};

export type DocBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { type: 'paragraph'; runs: InlineRun[] }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'table'; rows: string[][] }
  | { type: 'code'; text: string }
  | {
      type: 'image';
      bytes: Uint8Array;
      mime: 'image/png' | 'image/jpeg';
      width?: number;
      height?: number;
    }
  | { type: 'pageBreak' };

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  '#39': "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  copy: '©',
  reg: '®',
  trade: '™',
  bull: '•',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z0-9]+);/g, (full, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const cp = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : full;
    }
    if (entity.startsWith('#')) {
      const cp = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 ? String.fromCodePoint(cp) : full;
    }
    return NAMED_ENTITIES[entity] ?? NAMED_ENTITIES[entity.toLowerCase()] ?? full;
  });
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function stripTags(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  );
}

function collapseWhitespace(text: string): string {
  return text.replace(/[ \t\r\n]+/g, ' ').trim();
}

function parseInlineRuns(html: string): InlineRun[] {
  const runs: InlineRun[] = [];
  const tokenRe = /(<br\s*\/?>|<\/?(?:strong|b|em|i|code)\b[^>]*>)/gi;
  let bold = 0;
  let italic = 0;
  let code = 0;
  let lastIndex = 0;

  const pushText = (raw: string) => {
    const cleaned = decodeHtmlEntities(raw.replace(/<[^>]+>/g, '')).replace(/[ \t\r\n]+/g, ' ');
    if (!cleaned) return;
    const prev = runs[runs.length - 1];
    const isBold = bold > 0;
    const isItalic = italic > 0;
    const isCode = code > 0;
    if (prev && !!prev.bold === isBold && !!prev.italic === isItalic && !!prev.code === isCode) {
      prev.text += cleaned;
    } else {
      runs.push({
        text: cleaned,
        ...(isBold ? { bold: true } : {}),
        ...(isItalic ? { italic: true } : {}),
        ...(isCode ? { code: true } : {}),
      });
    }
  };

  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(html)) !== null) {
    if (match.index > lastIndex) {
      pushText(html.slice(lastIndex, match.index));
    }
    const tag = match[1].toLowerCase();
    if (tag.startsWith('<br')) {
      runs.push({ text: '\n' });
    } else if (tag.startsWith('<strong') || tag.startsWith('<b')) {
      bold += 1;
    } else if (tag.startsWith('</strong') || tag.startsWith('</b')) {
      bold = Math.max(0, bold - 1);
    } else if (tag.startsWith('<em') || tag.startsWith('<i')) {
      italic += 1;
    } else if (tag.startsWith('</em') || tag.startsWith('</i')) {
      italic = Math.max(0, italic - 1);
    } else if (tag.startsWith('<code')) {
      code += 1;
    } else if (tag.startsWith('</code')) {
      code = Math.max(0, code - 1);
    }
    lastIndex = tokenRe.lastIndex;
  }

  if (lastIndex < html.length) {
    pushText(html.slice(lastIndex));
  }

  if (runs.length > 0) {
    runs[0].text = runs[0].text.replace(/^\s+/, '');
    runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\s+$/, '');
  }
  return runs.filter((r) => r.text.length > 0);
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(clean, 'base64'));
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

function parseTableBlock(tableHtml: string): string[][] {
  const rows: string[][] = [];
  const rowRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowRe.exec(tableHtml)) !== null) {
    const cells: string[] = [];
    const cellRe = /<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi;
    let cellMatch: RegExpExecArray | null;
    while ((cellMatch = cellRe.exec(rowMatch[1])) !== null) {
      cells.push(collapseWhitespace(stripTags(cellMatch[1])));
    }
    if (cells.length > 0) {
      rows.push(cells);
    }
  }
  return rows;
}

function parseListBlock(listHtml: string, ordered: boolean): DocBlock | null {
  const items: string[] = [];
  const itemRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRe.exec(listHtml)) !== null) {
    const text = collapseWhitespace(stripTags(match[1]));
    if (text) items.push(text);
  }
  return items.length > 0 ? { type: 'list', ordered, items } : null;
}

function extractImagesFromSegment(segment: string): DocBlock[] {
  const blocks: DocBlock[] = [];
  const imgRe = /<img\b[^>]*\bsrc=["']data:(image\/(?:png|jpeg|jpg));base64,([^"']+)["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = imgRe.exec(segment)) !== null) {
    const rawMime = match[1].toLowerCase();
    const mime: 'image/png' | 'image/jpeg' =
      rawMime === 'image/png' ? 'image/png' : 'image/jpeg';
    try {
      const bytes = base64ToBytes(match[2]);
      if (bytes.length > 0) {
        blocks.push({ type: 'image', bytes, mime });
      }
    } catch {
      // Ignore malformed data URI image
    }
  }
  return blocks;
}

export function htmlToBlocks(html: string): DocBlock[] {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  const blocks: DocBlock[] = [];
  const blockRe =
    /(<h([1-6])\b[^>]*>[\s\S]*?<\/h\2>|<pre\b[^>]*>[\s\S]*?<\/pre>|<table\b[^>]*>[\s\S]*?<\/table>|<ul\b[^>]*>[\s\S]*?<\/ul>|<ol\b[^>]*>[\s\S]*?<\/ol>|<(?:p|blockquote|div)\b[^>]*>[\s\S]*?<\/(?:p|blockquote|div)>|<hr\b[^>]*\/?>|<img\b[^>]*>)/gi;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const pushLooseText = (raw: string) => {
    const text = collapseWhitespace(stripTags(raw));
    if (text) {
      blocks.push({ type: 'paragraph', runs: [{ text }] });
    }
  };

  while ((match = blockRe.exec(cleaned)) !== null) {
    if (match.index > lastIndex) {
      pushLooseText(cleaned.slice(lastIndex, match.index));
    }

    const fragment = match[0];
    const lower = fragment.toLowerCase();

    if (lower.startsWith('<h')) {
      const level = Number(match[2]) as 1 | 2 | 3 | 4 | 5 | 6;
      const inner = fragment.replace(/^<h[1-6]\b[^>]*>|<\/h[1-6]>$/gi, '');
      const text = collapseWhitespace(stripTags(inner));
      if (text) blocks.push({ type: 'heading', level, text });
    } else if (lower.startsWith('<pre')) {
      const inner = fragment
        .replace(/^<pre\b[^>]*>|<\/pre>$/gi, '')
        .replace(/^<code\b[^>]*>|<\/code>$/gi, '');
      const text = decodeHtmlEntities(inner.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ''))
        .replace(/^\n+|\n+$/g, '');
      if (text) blocks.push({ type: 'code', text });
    } else if (lower.startsWith('<table')) {
      const rows = parseTableBlock(fragment);
      if (rows.length > 0) blocks.push({ type: 'table', rows });
    } else if (lower.startsWith('<ul')) {
      const list = parseListBlock(fragment, false);
      if (list) blocks.push(list);
    } else if (lower.startsWith('<ol')) {
      const list = parseListBlock(fragment, true);
      if (list) blocks.push(list);
    } else if (lower.startsWith('<hr')) {
      blocks.push({ type: 'paragraph', runs: [{ text: '---' }] });
    } else if (lower.startsWith('<img')) {
      blocks.push(...extractImagesFromSegment(fragment));
    } else {
      const images = extractImagesFromSegment(fragment);
      const inner = fragment.replace(
        /^<(?:p|blockquote|div)\b[^>]*>|<\/(?:p|blockquote|div)>$/gi,
        '',
      );
      // If a <div> wraps nested block elements, recurse into it
      if (lower.startsWith('<div') && /<(?:h[1-6]|p|ul|ol|table|pre|blockquote)\b/i.test(inner)) {
        blocks.push(...htmlToBlocks(inner));
      } else {
        const runs = parseInlineRuns(inner);
        if (runs.length > 0) {
          blocks.push({ type: 'paragraph', runs });
        }
        blocks.push(...images);
      }
    }

    lastIndex = blockRe.lastIndex;
  }

  if (lastIndex < cleaned.length) {
    pushLooseText(cleaned.slice(lastIndex));
  }

  return blocks;
}

export function textToBlocks(text: string): DocBlock[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const chunks = normalized.split(/\n{2,}/);
  const blocks: DocBlock[] = [];
  for (const chunk of chunks) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    const lines = trimmed.split('\n');
    const runs: InlineRun[] = [];
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) runs.push({ text: '\n' });
      runs.push({ text: lines[i] });
    }
    blocks.push({ type: 'paragraph', runs });
  }
  return blocks;
}

function runsToPlainText(runs: InlineRun[]): string {
  return runs.map((r) => r.text).join('');
}

function runsToMarkdown(runs: InlineRun[]): string {
  return runs
    .map((r) => {
      if (r.text === '\n') return '\n';
      if (r.code) return `\`${r.text}\``;
      if (r.bold && r.italic) return `***${r.text}***`;
      if (r.bold) return `**${r.text}**`;
      if (r.italic) return `*${r.text}*`;
      return r.text;
    })
    .join('');
}

function runsToHtml(runs: InlineRun[]): string {
  return runs
    .map((r) => {
      if (r.text === '\n') return '<br />';
      let out = escapeHtml(r.text);
      if (r.code) out = `<code>${out}</code>`;
      if (r.bold) out = `<strong>${out}</strong>`;
      if (r.italic) out = `<em>${out}</em>`;
      return out;
    })
    .join('');
}

export function blocksToText(blocks: DocBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        parts.push(block.text);
        break;
      case 'paragraph':
        parts.push(runsToPlainText(block.runs));
        break;
      case 'list':
        parts.push(
          block.items
            .map((item, i) => (block.ordered ? `${i + 1}. ${item}` : `- ${item}`))
            .join('\n'),
        );
        break;
      case 'table':
        parts.push(block.rows.map((row) => row.join('\t')).join('\n'));
        break;
      case 'code':
        parts.push(block.text);
        break;
      case 'image':
        parts.push('[Embedded image]');
        break;
      case 'pageBreak':
        break;
    }
  }
  return parts.filter(Boolean).join('\n\n');
}

export function blocksToMarkdown(blocks: DocBlock[]): string {
  const parts: string[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        parts.push(`${'#'.repeat(block.level)} ${block.text}`);
        break;
      case 'paragraph':
        parts.push(runsToMarkdown(block.runs));
        break;
      case 'list':
        parts.push(
          block.items
            .map((item, i) => (block.ordered ? `${i + 1}. ${item}` : `- ${item}`))
            .join('\n'),
        );
        break;
      case 'table': {
        if (block.rows.length === 0) break;
        const colCount = Math.max(...block.rows.map((r) => r.length));
        const padRow = (r: string[]) =>
          Array.from({ length: colCount }, (_, idx) =>
            (r[idx] ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' '),
          );
        const header = padRow(block.rows[0]);
        const sep = Array.from({ length: colCount }, () => '---');
        const body = block.rows.slice(1).map(padRow);
        const lines = [
          `| ${header.join(' | ')} |`,
          `| ${sep.join(' | ')} |`,
          ...body.map((r) => `| ${r.join(' | ')} |`),
        ];
        parts.push(lines.join('\n'));
        break;
      }
      case 'code':
        parts.push(`\`\`\`\n${block.text}\n\`\`\``);
        break;
      case 'image':
        parts.push('![Embedded image]()');
        break;
      case 'pageBreak':
        parts.push('---');
        break;
    }
  }
  return parts.filter(Boolean).join('\n\n');
}

function computeColumnWeights(rows: string[][]): number[] {
  const colCount = Math.max(1, ...rows.map((r) => r.length));
  const rawWeights = Array.from({ length: colCount }, (_, cIdx) => {
    let maxLen = 4;
    for (const row of rows) {
      const len = (row[cIdx] ?? '').length;
      if (len > maxLen) maxLen = len;
    }
    return Math.min(42, Math.max(5, maxLen));
  });
  const total = rawWeights.reduce((acc, w) => acc + w, 0) || colCount;
  return rawWeights.map((w) => w / total);
}

function isNumericCell(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  return /^[+-]?[$€£¥₱]?\s*\d[\d,]*(?:\.\d+)?%?$/.test(t);
}

export function blocksToHtml(blocks: DocBlock[], title: string): string {
  const bodyParts: string[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        bodyParts.push(`<h${block.level}>${escapeHtml(block.text)}</h${block.level}>`);
        break;
      case 'paragraph':
        bodyParts.push(`<p>${runsToHtml(block.runs)}</p>`);
        break;
      case 'list': {
        const tag = block.ordered ? 'ol' : 'ul';
        const items = block.items.map((item) => `  <li>${escapeHtml(item)}</li>`).join('\n');
        bodyParts.push(`<${tag}>\n${items}\n</${tag}>`);
        break;
      }
      case 'table': {
        if (block.rows.length === 0) break;
        const weights = computeColumnWeights(block.rows);
        const [head, ...rest] = block.rows;
        const colgroup = `<colgroup>${weights.map((w) => `<col style="width:${(w * 100).toFixed(2)}%" />`).join('')}</colgroup>`;
        const thead = `<thead><tr>${head.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>`;
        const tbody =
          rest.length > 0
            ? `<tbody>${rest
                .map(
                  (r) =>
                    `<tr>${Array.from({ length: weights.length }, (_, idx) => {
                      const val = r[idx] ?? '';
                      const numClass = isNumericCell(val) ? ' class="num"' : '';
                      return `<td${numClass}>${escapeHtml(val)}</td>`;
                    }).join('')}</tr>`,
                )
                .join('')}</tbody>`
            : '';
        bodyParts.push(`<table>${colgroup}${thead}${tbody}</table>`);
        break;
      }
      case 'code':
        bodyParts.push(`<pre><code>${escapeHtml(block.text)}</code></pre>`);
        break;
      case 'image': {
        const b64 = bytesToBase64(block.bytes);
        bodyParts.push(
          `<p><img src="data:${block.mime};base64,${b64}" alt="Embedded image" style="max-width:100%;height:auto;" /></p>`,
        );
        break;
      }
      case 'pageBreak':
        bodyParts.push('<hr style="page-break-after:always;" />');
        break;
    }
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; line-height: 1.6; max-width: 960px; margin: 2rem auto; padding: 0 1.25rem; color: #111827; }
  h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin-top: 1.5em; }
  table { border-collapse: collapse; width: 100%; margin: 1.25rem 0; font-size: 0.9rem; table-layout: fixed; }
  th, td { border: 1px solid #d1d5db; padding: 0.45rem 0.65rem; text-align: left; word-wrap: break-word; }
  td.num { text-align: right; font-variant-numeric: tabular-nums; }
  th { background: #f3f4f6; font-weight: 700; }
  pre { background: #f3f4f6; padding: 0.9rem 1rem; overflow-x: auto; border-radius: 6px; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
</style>
</head>
<body>
${bodyParts.join('\n')}
</body>
</html>`;
}

// WinAnsi extra Unicode codepoints supported by pdf-lib StandardFonts (CP1252 0x80..0x9F)
const WINANSI_SPECIAL_CODEPOINTS = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6,
  0x2030, 0x0160, 0x2039, 0x0152, 0x017d, 0x2018, 0x2019, 0x201c,
  0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a,
  0x0153, 0x017e, 0x0178,
]);

const UNICODE_REPLACEMENTS: Record<string, string> = {
  '\u00a0': ' ',
  '\u202f': ' ',
  '\u2009': ' ',
  '\u2212': '-',
  '→': '->',
  '←': '<-',
  '↔': '<->',
  '⇒': '=>',
  '✓': '[x]',
  '✔': '[x]',
  '✗': '[ ]',
  '✘': '[ ]',
  '≥': '>=',
  '≤': '<=',
  '≠': '!=',
  '≈': '~=',
  '×': 'x',
  '÷': '/',
  '±': '+/-',
  '°': ' deg',
  '•': '-',
  '◦': '-',
  '▪': '-',
  '★': '*',
  '☆': '*',
};

export function sanitizeForWinAnsi(text: string): string {
  let out = '';
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    // Strip zero-width & control chars (except tab/newline)
    if (
      (code >= 0x200b && code <= 0x200f) ||
      code === 0xfeff ||
      (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d)
    ) {
      continue;
    }
    if (ch === '\t') {
      out += '  ';
      continue;
    }
    if (ch === '\r') continue;
    if (UNICODE_REPLACEMENTS[ch] !== undefined) {
      out += UNICODE_REPLACEMENTS[ch];
      continue;
    }
    if ((code >= 0x20 && code <= 0xff) || WINANSI_SPECIAL_CODEPOINTS.has(code) || ch === '\n') {
      out += ch;
      continue;
    }
    // Try NFKD decomposition (e.g., accented characters or ligatures)
    const decomposed = ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
    let mapped = '';
    for (const d of decomposed) {
      const dc = d.codePointAt(0)!;
      if ((dc >= 0x20 && dc <= 0xff) || WINANSI_SPECIAL_CODEPOINTS.has(dc)) {
        mapped += d;
      }
    }
    out += mapped || '?';
  }
  return out;
}

function wrapTextToWidth(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number,
): string[] {
  const safe = sanitizeForWinAnsi(text);
  const rawLines = safe.split('\n');
  const wrapped: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trimEnd();
    if (!trimmed) {
      wrapped.push('');
      continue;
    }

    const words = trimmed.split(/\s+/);
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) {
          wrapped.push(current);
          current = '';
        }
        // Hard-wrap single long unspaced token if wider than maxWidth
        if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
          let chunk = '';
          for (const ch of word) {
            if (font.widthOfTextAtSize(chunk + ch, fontSize) > maxWidth && chunk) {
              wrapped.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }

    if (current) wrapped.push(current);
  }

  return wrapped;
}

export async function blocksToPdf(
  blocks: DocBlock[],
  options: { landscape?: boolean; signal?: AbortSignal } = {},
): Promise<Uint8Array> {
  const { signal } = options;
  throwIfAborted(signal);

  const hasWideTable = blocks.some(
    (b) => b.type === 'table' && b.rows.some((r) => r.length > 5),
  );
  const landscape = options.landscape ?? hasWideTable;

  const pageWidth = landscape ? 841.89 : 595.28;
  const pageHeight = landscape ? 595.28 : 841.89;
  const margin = 48;
  const contentWidth = pageWidth - margin * 2;

  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
  const fontMono = await pdfDoc.embedFont(StandardFonts.Courier);

  let page: PDFPage = pdfDoc.addPage([pageWidth, pageHeight]);
  let cursorY = pageHeight - margin;

  const newPage = () => {
    page = pdfDoc.addPage([pageWidth, pageHeight]);
    cursorY = pageHeight - margin;
  };

  const ensureSpace = (needed: number) => {
    if (cursorY - needed < margin) {
      newPage();
    }
  };

  for (const block of blocks) {
    throwIfAborted(signal);

    if (block.type === 'pageBreak') {
      if (cursorY < pageHeight - margin) {
        newPage();
      }
      continue;
    }

    if (block.type === 'heading') {
      const sizeMap: Record<number, number> = { 1: 20, 2: 16, 3: 14, 4: 12.5, 5: 11.5, 6: 11 };
      const size = sizeMap[block.level] ?? 13;
      const lineHeight = size * 1.35;
      const lines = wrapTextToWidth(block.text, fontBold, size, contentWidth);
      cursorY -= 6;
      ensureSpace(lineHeight * Math.min(lines.length, 2));
      for (const line of lines) {
        ensureSpace(lineHeight);
        page.drawText(line, {
          x: margin,
          y: cursorY - size,
          size,
          font: fontBold,
          color: rgb(0.08, 0.09, 0.12),
        });
        cursorY -= lineHeight;
      }
      cursorY -= 6;
      continue;
    }

    if (block.type === 'paragraph') {
      const fontSize = 11;
      const lineHeight = 16;
      // Flatten runs while keeping dominant style for single-style paragraphs; wrap line by line
      const hasInlineStyles = block.runs.some((r) => r.bold || r.italic || r.code);
      if (!hasInlineStyles || block.runs.length === 1) {
        const first = block.runs[0];
        const font = first?.code
          ? fontMono
          : first?.bold
            ? fontBold
            : first?.italic
              ? fontItalic
              : fontRegular;
        const text = block.runs.map((r) => r.text).join('');
        const lines = wrapTextToWidth(text, font, fontSize, contentWidth);
        for (const line of lines) {
          ensureSpace(lineHeight);
          if (line) {
            page.drawText(line, {
              x: margin,
              y: cursorY - fontSize,
              size: fontSize,
              font,
              color: rgb(0.12, 0.14, 0.17),
            });
          }
          cursorY -= lineHeight;
        }
      } else {
        // Multi-style inline rendering across wrapped lines
        let lineX = margin;
        ensureSpace(lineHeight);

        const advanceLine = () => {
          cursorY -= lineHeight;
          lineX = margin;
          ensureSpace(lineHeight);
        };

        for (const run of block.runs) {
          if (run.text === '\n') {
            advanceLine();
            continue;
          }
          const font = run.code
            ? fontMono
            : run.bold
              ? fontBold
              : run.italic
                ? fontItalic
                : fontRegular;
          const safe = sanitizeForWinAnsi(run.text);
          const tokens = safe.split(/(\s+)/);
          for (const token of tokens) {
            if (!token) continue;
            const w = font.widthOfTextAtSize(token, fontSize);
            if (lineX > margin && lineX + w > margin + contentWidth && !/^\s+$/.test(token)) {
              advanceLine();
            }
            if (lineX === margin && /^\s+$/.test(token)) continue;
            page.drawText(token, {
              x: lineX,
              y: cursorY - fontSize,
              size: fontSize,
              font,
              color: rgb(0.12, 0.14, 0.17),
            });
            lineX += w;
          }
        }
        cursorY -= lineHeight;
      }
      cursorY -= 6;
      continue;
    }

    if (block.type === 'list') {
      const fontSize = 11;
      const lineHeight = 16;
      const indent = 18;
      for (let i = 0; i < block.items.length; i++) {
        const prefix = block.ordered ? `${i + 1}.` : '-';
        const lines = wrapTextToWidth(
          block.items[i],
          fontRegular,
          fontSize,
          contentWidth - indent,
        );
        for (let li = 0; li < lines.length; li++) {
          ensureSpace(lineHeight);
          if (li === 0) {
            page.drawText(prefix, {
              x: margin + 4,
              y: cursorY - fontSize,
              size: fontSize,
              font: fontBold,
              color: rgb(0.12, 0.14, 0.17),
            });
          }
          page.drawText(lines[li], {
            x: margin + indent,
            y: cursorY - fontSize,
            size: fontSize,
            font: fontRegular,
            color: rgb(0.12, 0.14, 0.17),
          });
          cursorY -= lineHeight;
        }
      }
      cursorY -= 6;
      continue;
    }

    if (block.type === 'code') {
      const fontSize = 9.5;
      const lineHeight = 13.5;
      const padding = 8;
      const lines = wrapTextToWidth(block.text, fontMono, fontSize, contentWidth - padding * 2);
      for (const line of lines) {
        ensureSpace(lineHeight + 4);
        page.drawRectangle({
          x: margin,
          y: cursorY - lineHeight,
          width: contentWidth,
          height: lineHeight,
          color: rgb(0.95, 0.96, 0.97),
        });
        if (line) {
          page.drawText(line, {
            x: margin + padding,
            y: cursorY - fontSize - 2,
            size: fontSize,
            font: fontMono,
            color: rgb(0.15, 0.16, 0.2),
          });
        }
        cursorY -= lineHeight;
      }
      cursorY -= 8;
      continue;
    }

    if (block.type === 'table') {
      if (block.rows.length === 0) continue;
      const weights = computeColumnWeights(block.rows);
      const colCount = weights.length;
      const colWidths = weights.map((w) => contentWidth * w);
      const colOffsets: number[] = [];
      let accX = margin;
      for (const cw of colWidths) {
        colOffsets.push(accX);
        accX += cw;
      }
      const fontSize = colCount > 7 ? 8 : 9.5;
      const cellPad = 5;
      const lineHeight = fontSize * 1.35;

      for (let rowIdx = 0; rowIdx < block.rows.length; rowIdx++) {
        const row = block.rows[rowIdx];
        const isHeader = rowIdx === 0;
        const cellFont = isHeader ? fontBold : fontRegular;
        const wrappedCells = Array.from({ length: colCount }, (_, cIdx) =>
          wrapTextToWidth(
            row[cIdx] ?? '',
            cellFont,
            fontSize,
            Math.max(12, colWidths[cIdx] - cellPad * 2),
          ),
        );
        const maxLines = Math.max(1, ...wrappedCells.map((lines) => lines.length));
        const rowHeight = maxLines * lineHeight + cellPad * 2;

        if (cursorY - rowHeight < margin) {
          newPage();
        }

        const rowBottom = cursorY - rowHeight;
        for (let cIdx = 0; cIdx < colCount; cIdx++) {
          const cellX = colOffsets[cIdx];
          const cw = colWidths[cIdx];
          page.drawRectangle({
            x: cellX,
            y: rowBottom,
            width: cw,
            height: rowHeight,
            color: isHeader ? rgb(0.93, 0.94, 0.96) : rgb(1, 1, 1),
            borderColor: rgb(0.75, 0.78, 0.82),
            borderWidth: 0.6,
          });

          const cellLines = wrappedCells[cIdx];
          const rightAlign = !isHeader && isNumericCell(row[cIdx] ?? '');
          for (let lIdx = 0; lIdx < cellLines.length; lIdx++) {
            const line = cellLines[lIdx];
            if (!line) continue;
            const textW = rightAlign ? cellFont.widthOfTextAtSize(line, fontSize) : 0;
            const textX = rightAlign
              ? Math.max(cellX + cellPad, cellX + cw - cellPad - textW)
              : cellX + cellPad;
            page.drawText(line, {
              x: textX,
              y: cursorY - cellPad - fontSize - lIdx * lineHeight,
              size: fontSize,
              font: cellFont,
              color: rgb(0.1, 0.12, 0.15),
            });
          }
        }
        cursorY = rowBottom;
      }
      cursorY -= 10;
      continue;
    }

    if (block.type === 'image') {
      const embedded =
        block.mime === 'image/png'
          ? await pdfDoc.embedPng(block.bytes)
          : await pdfDoc.embedJpg(block.bytes);
      const maxH = pageHeight - margin * 2;
      const scale = Math.min(1, contentWidth / embedded.width, maxH / embedded.height);
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;

      ensureSpace(drawH);
      page.drawImage(embedded, {
        x: margin + (contentWidth - drawW) / 2,
        y: cursorY - drawH,
        width: drawW,
        height: drawH,
      });
      cursorY -= drawH + 10;
    }
  }

  throwIfAborted(signal);
  return pdfDoc.save();
}

const DOCX_HEADING_MAP = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
  4: HeadingLevel.HEADING_4,
  5: HeadingLevel.HEADING_5,
  6: HeadingLevel.HEADING_6,
} as const;

export async function blocksToDocx(
  blocks: DocBlock[],
  options: { signal?: AbortSignal } = {},
): Promise<Uint8Array> {
  const { signal } = options;
  throwIfAborted(signal);

  const children: (Paragraph | Table)[] = [];

  for (const block of blocks) {
    throwIfAborted(signal);

    switch (block.type) {
      case 'heading':
        children.push(
          new Paragraph({
            heading: DOCX_HEADING_MAP[block.level],
            spacing: { before: 200, after: 100 },
            children: [new TextRun({ text: block.text })],
          }),
        );
        break;

      case 'paragraph':
        children.push(
          new Paragraph({
            spacing: { after: 120 },
            children: block.runs.map((run) =>
              run.text === '\n'
                ? new TextRun({ break: 1 })
                : new TextRun({
                    text: run.text,
                    bold: run.bold,
                    italics: run.italic,
                    font: run.code ? 'Courier New' : undefined,
                  }),
            ),
          }),
        );
        break;

      case 'list':
        block.items.forEach((item, idx) => {
          children.push(
            new Paragraph({
              spacing: { after: 60 },
              indent: { left: 360 },
              ...(block.ordered
                ? {
                    children: [
                      new TextRun({ text: `${idx + 1}. `, bold: true }),
                      new TextRun({ text: item }),
                    ],
                  }
                : {
                    bullet: { level: 0 },
                    children: [new TextRun({ text: item })],
                  }),
            }),
          );
        });
        break;

      case 'code':
        children.push(
          new Paragraph({
            spacing: { before: 100, after: 120 },
            shading: { type: ShadingType.CLEAR, fill: 'F3F4F6' },
            children: block.text.split('\n').flatMap((line, idx) =>
              idx === 0
                ? [new TextRun({ text: line, font: 'Courier New', size: 20 })]
                : [new TextRun({ break: 1 }), new TextRun({ text: line, font: 'Courier New', size: 20 })],
            ),
          }),
        );
        break;

      case 'table': {
        if (block.rows.length === 0) break;
        const weights = computeColumnWeights(block.rows);
        const colCount = weights.length;
        const pctWidths = weights.map((w) => Math.max(5, Math.round(w * 100)));
        const tableRows = block.rows.map(
          (row, rowIdx) =>
            new TableRow({
              tableHeader: rowIdx === 0,
              children: Array.from({ length: colCount }, (_, cIdx) => {
                const cellText = row[cIdx] ?? '';
                const rightAlign = rowIdx > 0 && isNumericCell(cellText);
                return new TableCell({
                  width: { size: pctWidths[cIdx], type: WidthType.PERCENTAGE },
                  shading:
                    rowIdx === 0
                      ? { type: ShadingType.CLEAR, fill: 'E5E7EB' }
                      : undefined,
                  borders: {
                    top: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' },
                    bottom: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' },
                    left: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' },
                    right: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' },
                  },
                  children: [
                    new Paragraph({
                      alignment: rightAlign ? AlignmentType.RIGHT : AlignmentType.LEFT,
                      children: [new TextRun({ text: cellText, bold: rowIdx === 0 })],
                    }),
                  ],
                });
              }),
            }),
        );
        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: tableRows,
          }),
        );
        children.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
        break;
      }

      case 'image': {
        const srcW = block.width && block.width > 0 ? block.width : 500;
        const srcH = block.height && block.height > 0 ? block.height : 350;
        const scale = Math.min(1, 560 / srcW, 720 / srcH);
        children.push(
          new Paragraph({
            spacing: { before: 80, after: 120 },
            children: [
              new ImageRun({
                type: block.mime === 'image/png' ? 'png' : 'jpg',
                data: block.bytes,
                transformation: {
                  width: Math.max(1, Math.round(srcW * scale)),
                  height: Math.max(1, Math.round(srcH * scale)),
                },
              }),
            ],
          }),
        );
        break;
      }

      case 'pageBreak':
        children.push(new Paragraph({ children: [new PageBreak()] }));
        break;
    }
  }

  if (children.length === 0) {
    children.push(new Paragraph({ children: [new TextRun({ text: '' })] }));
  }

  const hasWideTable = blocks.some(
    (b) => b.type === 'table' && b.rows.some((r) => r.length > 5),
  );

  const doc = new Document({
    sections: [
      {
        ...(hasWideTable
          ? {
              properties: {
                page: {
                  // A4 width/height in twips; docx swaps width and height when LANDSCAPE is set
                  size: {
                    width: 11906,
                    height: 16838,
                    orientation: PageOrientation.LANDSCAPE,
                  },
                },
              },
            }
          : {}),
        children,
      },
    ],
  });

  throwIfAborted(signal);
  const arrayBuffer = await Packer.toArrayBuffer(doc);
  return new Uint8Array(arrayBuffer);
}

export async function docxToHtml(buffer: ArrayBuffer): Promise<string> {
  const mammothMod = await import('mammoth');
  const mammoth = 'default' in mammothMod && mammothMod.default ? mammothMod.default : mammothMod;
  const input =
    typeof window === 'undefined' && typeof Buffer !== 'undefined'
      ? { buffer: Buffer.from(buffer) }
      : { arrayBuffer: buffer };
  const { value } = await mammoth.convertToHtml(input);
  return value;
}
