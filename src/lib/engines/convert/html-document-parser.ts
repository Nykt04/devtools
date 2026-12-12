import { decodeHtmlEntities } from './blocks';
import {
  DEFAULT_GRID_BORDER,
  type DocumentSection,
  type StyledBlock,
  type StyledDocument,
  type StyledListItem,
  type StyledRun,
  type StyledTableCell,
  type StyledTableRow,
  type TextAlign,
} from './document-ir';

interface HtmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
  text?: string;
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_][\w:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    attrs[m[1].toLowerCase()] = decodeHtmlEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

function tokenizeHtmlToTree(html: string): HtmlNode {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|noscript|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  const root: HtmlNode = { tag: 'root', attrs: {}, children: [] };
  const stack: HtmlNode[] = [root];
  let pos = 0;

  while (pos < cleaned.length) {
    const lt = cleaned.indexOf('<', pos);
    if (lt < 0) {
      const t = decodeHtmlEntities(cleaned.slice(pos));
      if (t) stack[stack.length - 1].children.push({ tag: '#text', attrs: {}, children: [], text: t });
      break;
    }
    if (lt > pos) {
      const t = decodeHtmlEntities(cleaned.slice(pos, lt));
      if (t) stack[stack.length - 1].children.push({ tag: '#text', attrs: {}, children: [], text: t });
    }
    if (cleaned.startsWith('<!', lt)) {
      const gt = cleaned.indexOf('>', lt + 2);
      pos = gt >= 0 ? gt + 1 : cleaned.length;
      continue;
    }
    const gt = cleaned.indexOf('>', lt + 1);
    if (gt < 0) break;

    const inside = cleaned.slice(lt + 1, gt).trim();
    pos = gt + 1;
    if (!inside) continue;

    if (inside.startsWith('/')) {
      const closeTag = inside.slice(1).trim().toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === closeTag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const selfClose = inside.endsWith('/');
    const body = selfClose ? inside.slice(0, -1).trimEnd() : inside;
    const sp = body.search(/\s/);
    const tag = (sp >= 0 ? body.slice(0, sp) : body).toLowerCase();
    const attrs = sp >= 0 ? parseAttrs(body.slice(sp + 1)) : {};
    const node: HtmlNode = { tag, attrs, children: [] };
    stack[stack.length - 1].children.push(node);

    if (!selfClose && !VOID_TAGS.has(tag)) {
      stack.push(node);
    }
  }
  return root;
}

function parseColorToHex(val: string | undefined): string | undefined {
  if (!val) return undefined;
  const v = val.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(v)) return v.slice(1).toUpperCase();
  if (/^#[0-9a-f]{3}$/.test(v)) {
    return v
      .slice(1)
      .split('')
      .map((c) => `${c}${c}`)
      .join('')
      .toUpperCase();
  }
  const rgbMatch = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (rgbMatch) {
    return [rgbMatch[1], rgbMatch[2], rgbMatch[3]]
      .map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0').toUpperCase())
      .join('');
  }
  return undefined;
}

function parseInlineCss(styleStr: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!styleStr) return out;
  for (const part of styleStr.split(';')) {
    const colon = part.indexOf(':');
    if (colon <= 0) continue;
    out[part.slice(0, colon).trim().toLowerCase()] = part.slice(colon + 1).trim();
  }
  return out;
}

function extractCssRules(root: HtmlNode): Map<string, Record<string, string>> {
  const rules = new Map<string, Record<string, string>>();
  const collectStyles = (node: HtmlNode) => {
    if (node.tag === 'style') {
      const css = node.children.map((c) => c.text ?? '').join('');
      const re = /([^{}]+)\{([^{}]+)\}/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(css)) !== null) {
        const decls = parseInlineCss(m[2]);
        for (const sel of m[1].split(',')) {
          const s = sel.trim().toLowerCase();
          if (s) rules.set(s, { ...(rules.get(s) ?? {}), ...decls });
        }
      }
      return;
    }
    node.children.forEach(collectStyles);
  };
  collectStyles(root);
  return rules;
}

function getComputedCss(node: HtmlNode, rules: Map<string, Record<string, string>>): Record<string, string> {
  const merged: Record<string, string> = { ...(rules.get(node.tag) ?? {}) };
  const classes = (node.attrs.class ?? '').split(/\s+/).filter(Boolean);
  for (const cls of classes) {
    Object.assign(merged, rules.get(`.${cls.toLowerCase()}`) ?? {});
  }
  Object.assign(merged, parseInlineCss(node.attrs.style));
  return merged;
}

function parseFontSizePt(val: string | undefined): number | undefined {
  if (!val) return undefined;
  const pt = val.match(/^([\d.]+)pt$/i);
  if (pt) return Number(pt[1]);
  const px = val.match(/^([\d.]+)px$/i);
  if (px) return Number(px[1]) * 0.75;
  return undefined;
}

function parseAlignCss(css: Record<string, string>, attrAlign?: string): TextAlign | undefined {
  const v = (css['text-align'] ?? attrAlign ?? '').toLowerCase();
  if (v === 'center' || v === 'right' || v === 'left' || v === 'justify') return v;
  return undefined;
}

function applyRunCss(base: Omit<StyledRun, 'text'>, css: Record<string, string>): Omit<StyledRun, 'text'> {
  const next = { ...base };
  const fw = (css['font-weight'] ?? '').toLowerCase();
  if (fw === 'bold' || Number(fw) >= 600) next.bold = true;
  if ((css['font-style'] ?? '').toLowerCase() === 'italic') next.italic = true;
  const td = (css['text-decoration'] ?? '').toLowerCase();
  if (td.includes('underline')) next.underline = true;
  if (td.includes('line-through')) next.strike = true;
  const col = parseColorToHex(css.color);
  if (col) next.colorHex = col;
  const bg = parseColorToHex(css['background-color'] ?? css.background);
  if (bg) next.backgroundHex = bg;
  const fs = parseFontSizePt(css['font-size']);
  if (fs) next.fontSizePt = fs;
  if (css['font-family']) next.fontFamily = css['font-family'].split(',')[0].replace(/["']/g, '').trim();
  return next;
}

function collectInlineRuns(
  nodes: HtmlNode[],
  inherited: Omit<StyledRun, 'text'>,
  rules: Map<string, Record<string, string>>,
  imagesOut: StyledBlock[],
): StyledRun[] {
  const runs: StyledRun[] = [];

  for (const node of nodes) {
    if (node.tag === '#text') {
      const txt = (node.text ?? '').replace(/[ \t\r\n]+/g, ' ');
      if (txt) runs.push({ text: txt, ...inherited });
      continue;
    }
    if (node.tag === 'br') {
      runs.push({ text: '\n', ...inherited });
      continue;
    }
    if (node.tag === 'img') {
      const src = node.attrs.src ?? '';
      const m = src.match(/^data:image\/(png|jpeg|jpg);base64,([\s\S]+)$/i);
      if (m) {
        const clean = m[2].replace(/\s+/g, '');
        const bytes =
          typeof atob === 'function'
            ? Uint8Array.from(atob(clean), (ch) => ch.charCodeAt(0))
            : new Uint8Array(Buffer.from(clean, 'base64'));
        if (bytes.length > 0) {
          imagesOut.push({
            type: 'image',
            bytes,
            mime: m[1].toLowerCase() === 'png' ? 'image/png' : 'image/jpeg',
            widthPt: Number(node.attrs.width) > 0 ? Number(node.attrs.width) * 0.75 : 320,
            heightPt: Number(node.attrs.height) > 0 ? Number(node.attrs.height) * 0.75 : 220,
            align: 'center',
            alt: node.attrs.alt,
          });
        }
      }
      continue;
    }

    const css = getComputedCss(node, rules);
    let next = applyRunCss(inherited, css);
    if (node.tag === 'strong' || node.tag === 'b') next = { ...next, bold: true };
    else if (node.tag === 'em' || node.tag === 'i') next = { ...next, italic: true };
    else if (node.tag === 'u' || node.tag === 'ins') next = { ...next, underline: true };
    else if (node.tag === 's' || node.tag === 'del' || node.tag === 'strike') next = { ...next, strike: true };
    else if (node.tag === 'code') next = { ...next, code: true };
    else if (node.tag === 'mark') next = { ...next, backgroundHex: next.backgroundHex ?? 'FEF08A' };
    else if (node.tag === 'sup') next = { ...next, script: 'super' };
    else if (node.tag === 'sub') next = { ...next, script: 'sub' };
    else if (node.tag === 'a' && node.attrs.href) next = { ...next, href: node.attrs.href };

    runs.push(...collectInlineRuns(node.children, next, rules, imagesOut));
  }

  return runs;
}

function trimRunsWhitespace(runs: StyledRun[]): StyledRun[] {
  const out = runs.map((r) => ({ ...r }));
  if (out.length > 0) out[0].text = out[0].text.replace(/^\s+/, '');
  if (out.length > 0) out[out.length - 1].text = out[out.length - 1].text.replace(/\s+$/, '');
  return out.filter((r) => r.text.length > 0);
}

function parseHtmlList(
  listNode: HtmlNode,
  ordered: boolean,
  level: number,
  rules: Map<string, Record<string, string>>,
  inherited: Omit<StyledRun, 'text'>,
): StyledListItem[] {
  const items: StyledListItem[] = [];
  for (const li of listNode.children) {
    if (li.tag !== 'li') continue;
    const nestedLists = li.children.filter((c) => c.tag === 'ul' || c.tag === 'ol');
    const inlineChildren = li.children.filter((c) => c.tag !== 'ul' && c.tag !== 'ol');
    const runs = trimRunsWhitespace(collectInlineRuns(inlineChildren, inherited, rules, []));
    if (runs.length > 0) {
      items.push({ ordered, level, runs });
    }
    for (const sub of nestedLists) {
      items.push(...parseHtmlList(sub, sub.tag === 'ol', Math.min(3, level + 1), rules, inherited));
    }
  }
  return items;
}

function collectTrNodes(node: HtmlNode): HtmlNode[] {
  const trs: HtmlNode[] = [];
  for (const c of node.children) {
    if (c.tag === 'tr') trs.push(c);
    else if (c.tag === 'thead' || c.tag === 'tbody' || c.tag === 'tfoot') trs.push(...collectTrNodes(c));
  }
  return trs;
}

function parseHtmlTable(
  tableNode: HtmlNode,
  rules: Map<string, Record<string, string>>,
  inherited: Omit<StyledRun, 'text'>,
): StyledBlock | null {
  const trs = collectTrNodes(tableNode);
  if (trs.length === 0) return null;

  const occupied = new Set<string>();
  const rows: StyledTableRow[] = [];
  let maxCols = 1;

  for (let rIdx = 0; rIdx < trs.length; rIdx++) {
    const tr = trs[rIdx];
    const rowCells: StyledTableCell[] = [];
    let colCursor = 0;
    let isHeader = false;

    for (const td of tr.children) {
      if (td.tag !== 'td' && td.tag !== 'th') continue;
      while (occupied.has(`${rIdx}:${colCursor}`)) colCursor += 1;

      const colSpan = Math.max(1, Number(td.attrs.colspan ?? '1') || 1);
      const rowSpan = Math.max(1, Number(td.attrs.rowspan ?? '1') || 1);
      for (let rr = rIdx; rr < rIdx + rowSpan; rr++) {
        for (let cc = colCursor; cc < colCursor + colSpan; cc++) {
          occupied.add(`${rr}:${cc}`);
        }
      }

      const css = getComputedCss(td, rules);
      const cellBase = applyRunCss(
        { ...inherited, ...(td.tag === 'th' ? { bold: true } : {}) },
        css,
      );
      if (td.tag === 'th') isHeader = true;
      const runs = trimRunsWhitespace(collectInlineRuns(td.children, cellBase, rules, []));
      const align = parseAlignCss(css, td.attrs.align);
      const fillHex =
        parseColorToHex(css['background-color'] ?? css.background) ??
        (td.tag === 'th' ? 'F3F4F6' : undefined);

      rowCells.push({
        row: rIdx,
        col: colCursor,
        rowSpan,
        colSpan,
        align,
        vAlign: 'middle',
        fillHex,
        borders: {
          top: DEFAULT_GRID_BORDER,
          bottom: DEFAULT_GRID_BORDER,
          left: DEFAULT_GRID_BORDER,
          right: DEFAULT_GRID_BORDER,
        },
        paragraphs: [
          {
            type: 'paragraph',
            align,
            runs: runs.length > 0 ? runs : [{ text: '' }],
          },
        ],
      });

      colCursor += colSpan;
      maxCols = Math.max(maxCols, colCursor);
    }
    rows.push({ cells: rowCells, isHeader, cantSplit: true });
  }

  const colWidthsPt = Array.from({ length: maxCols }, () => 499 / maxCols);
  const repeatHeaderRows = rows[0]?.isHeader ? 1 : 0;
  return { type: 'table', colWidthsPt, rows, repeatHeaderRows };
}

const BLOCK_TAGS = new Set([
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'section', 'article', 'main',
  'header', 'footer', 'blockquote', 'pre', 'ul', 'ol', 'table', 'hr', 'img',
]);

function walkBlockNodes(
  nodes: HtmlNode[],
  rules: Map<string, Record<string, string>>,
  inherited: Omit<StyledRun, 'text'>,
  out: StyledBlock[],
): void {
  let inlineBuffer: HtmlNode[] = [];

  const flushInline = () => {
    if (inlineBuffer.length === 0) return;
    const imgs: StyledBlock[] = [];
    const runs = trimRunsWhitespace(collectInlineRuns(inlineBuffer, inherited, rules, imgs));
    if (runs.length > 0) out.push({ type: 'paragraph', runs });
    out.push(...imgs);
    inlineBuffer = [];
  };

  for (const node of nodes) {
    if (node.tag === 'head' || node.tag === 'style' || node.tag === 'title' || node.tag === 'meta' || node.tag === 'link') {
      continue;
    }
    if (node.tag === '#text' || !BLOCK_TAGS.has(node.tag)) {
      if (node.tag !== '#text' && node.children.some((c) => BLOCK_TAGS.has(c.tag))) {
        flushInline();
        walkBlockNodes(node.children, rules, inherited, out);
      } else {
        inlineBuffer.push(node);
      }
      continue;
    }

    flushInline();
    const css = getComputedCss(node, rules);
    const nextStyle = applyRunCss(inherited, css);

    if (/^h([1-6])$/.test(node.tag)) {
      const level = Number(node.tag[1]) as 1 | 2 | 3 | 4 | 5 | 6;
      const imgs: StyledBlock[] = [];
      const runs = trimRunsWhitespace(
        collectInlineRuns(node.children, nextStyle, rules, imgs),
      );
      if (runs.length > 0) {
        out.push({ type: 'heading', level, runs, align: parseAlignCss(css, node.attrs.align) });
      }
      out.push(...imgs);
    } else if (node.tag === 'pre') {
      const collectRaw = (n: HtmlNode): string =>
        n.tag === '#text' ? n.text ?? '' : n.tag === 'br' ? '\n' : n.children.map(collectRaw).join('');
      const text = collectRaw(node).replace(/^\n+|\n+$/g, '');
      if (text) out.push({ type: 'code', text });
    } else if (node.tag === 'table') {
      const tbl = parseHtmlTable(node, rules, nextStyle);
      if (tbl) out.push(tbl);
    } else if (node.tag === 'ul' || node.tag === 'ol') {
      const items = parseHtmlList(node, node.tag === 'ol', 0, rules, nextStyle);
      if (items.length > 0) out.push({ type: 'list', items });
    } else if (node.tag === 'hr') {
      if ((css['page-break-after'] ?? '').toLowerCase() === 'always' || (css['break-after'] ?? '').toLowerCase() === 'page') {
        out.push({ type: 'pageBreak' });
      } else {
        out.push({ type: 'paragraph', runs: [{ text: '---' }] });
      }
    } else if (node.tag === 'img') {
      const imgs: StyledBlock[] = [];
      collectInlineRuns([node], nextStyle, rules, imgs);
      out.push(...imgs);
    } else if (node.tag === 'p' || node.tag === 'blockquote') {
      const imgs: StyledBlock[] = [];
      const runs = trimRunsWhitespace(collectInlineRuns(node.children, nextStyle, rules, imgs));
      const shadingHex = parseColorToHex(css['background-color'] ?? css.background);
      if (runs.length > 0) {
        out.push({
          type: 'paragraph',
          runs,
          align: parseAlignCss(css, node.attrs.align),
          ...(node.tag === 'blockquote' ? { indentLeftPt: 20 } : {}),
          ...(shadingHex ? { shadingHex } : {}),
        });
      }
      out.push(...imgs);
    } else {
      // Container tags: div, section, article, main, header, footer
      const hasBlockChild = node.children.some((c) => BLOCK_TAGS.has(c.tag));
      if (hasBlockChild) {
        walkBlockNodes(node.children, rules, nextStyle, out);
      } else {
        const imgs: StyledBlock[] = [];
        const runs = trimRunsWhitespace(collectInlineRuns(node.children, nextStyle, rules, imgs));
        const shadingHex = parseColorToHex(css['background-color'] ?? css.background);
        if (runs.length > 0) {
          out.push({
            type: 'paragraph',
            runs,
            align: parseAlignCss(css, node.attrs.align),
            ...(shadingHex ? { shadingHex } : {}),
          });
        }
        out.push(...imgs);
      }
    }
  }
  flushInline();
}

export function parseHtmlToStyledDocument(
  html: string,
  options: { title?: string } = {},
): StyledDocument {
  const tree = tokenizeHtmlToTree(html);
  const rules = extractCssRules(tree);
  const bodyNode =
    (function findBody(n: HtmlNode): HtmlNode | null {
      if (n.tag === 'body') return n;
      for (const c of n.children) {
        const found = findBody(c);
        if (found) return found;
      }
      return null;
    })(tree) ?? tree;

  const bodyStyle = applyRunCss({}, getComputedCss(bodyNode, rules));
  const blocks: StyledBlock[] = [];
  walkBlockNodes(bodyNode.children, rules, bodyStyle, blocks);

  const hasWideTable = blocks.some(
    (b) => b.type === 'table' && b.colWidthsPt.length > 5,
  );
  const section: DocumentSection = {
    pageWidthPt: hasWideTable ? 841.89 : 595.28,
    pageHeightPt: hasWideTable ? 595.28 : 841.89,
    orientation: hasWideTable ? 'landscape' : 'portrait',
    marginsPt: { top: 48, right: 48, bottom: 48, left: 48 },
    blocks,
  };
  return { title: options.title, sections: [section] };
}
