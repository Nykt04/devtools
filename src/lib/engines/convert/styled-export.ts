import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  HeadingLevel,
  HeightRule,
  ImageRun,
  type ISectionOptions,
  LevelFormat,
  Packer,
  PageBreak,
  PageNumber,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  VerticalAlignTable,
  WidthType,
} from 'docx';
import { throwIfAborted } from '../types';
import { escapeHtml } from './blocks';
import type {
  BorderEdge,
  DocumentSection,
  StyledDocument,
  StyledParagraphBlock,
  StyledRun,
  StyledTableBlock,
  TextAlign,
} from './document-ir';

const ORDERED_LIST_REF = 'styled-ordered-list';

const clamp = (v: number, min: number, max: number): number => Math.max(min, Math.min(max, v));

const bytesToBase64 = (bytes: Uint8Array): string => {
  if (typeof btoa === 'function') {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }
  return Buffer.from(bytes).toString('base64');
};

const toDocxAlign = (align?: TextAlign): (typeof AlignmentType)[keyof typeof AlignmentType] => {
  if (align === 'center') return AlignmentType.CENTER;
  if (align === 'right') return AlignmentType.RIGHT;
  if (align === 'justify') return AlignmentType.BOTH;
  return AlignmentType.LEFT;
};

const toDocxBorder = (edge: BorderEdge) =>
  edge.style === 'solid'
    ? {
        style: BorderStyle.SINGLE,
        size: clamp(Math.round(edge.widthPt * 8), 2, 24),
        color: edge.colorHex,
      }
    : { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };

function createTextRun(run: StyledRun, defaultSizePt = 11, allowPageTokens = false): TextRun {
  if (allowPageTokens && run.text === '{PAGE}') {
    return new TextRun({
      children: [PageNumber.CURRENT],
      bold: run.bold,
      italics: run.italic,
      font: run.fontFamily,
      size: Math.round((run.fontSizePt ?? defaultSizePt) * 2),
      ...(run.colorHex ? { color: run.colorHex } : {}),
    });
  }
  if (allowPageTokens && run.text === '{NUMPAGES}') {
    return new TextRun({
      children: [PageNumber.TOTAL_PAGES],
      bold: run.bold,
      italics: run.italic,
      font: run.fontFamily,
      size: Math.round((run.fontSizePt ?? defaultSizePt) * 2),
      ...(run.colorHex ? { color: run.colorHex } : {}),
    });
  }
  if (run.text === '\n') return new TextRun({ break: 1 });
  return new TextRun({
    text: run.text,
    bold: run.bold,
    italics: run.italic,
    ...(run.underline ? { underline: { type: UnderlineType.SINGLE } } : {}),
    ...(run.strike ? { strike: true } : {}),
    font: run.code ? 'Courier New' : run.fontFamily,
    size: clamp(Math.round((run.fontSizePt ?? defaultSizePt) * 2), 12, 144),
    ...(run.colorHex ? { color: run.colorHex } : {}),
    ...(run.backgroundHex ? { shading: { type: ShadingType.CLEAR, fill: run.backgroundHex } } : {}),
    ...(run.script === 'super' ? { superScript: true } : {}),
    ...(run.script === 'sub' ? { subScript: true } : {}),
  });
}

function buildDocxParagraphChildren(
  runs: StyledRun[],
  defaultSizePt = 11,
  allowPageTokens = false,
): (TextRun | ExternalHyperlink)[] {
  const out: (TextRun | ExternalHyperlink)[] = [];
  let i = 0;

  while (i < runs.length) {
    const run = runs[i];
    if (allowPageTokens && /\{(?:PAGE|NUMPAGES)\}/.test(run.text)) {
      const parts = run.text.split(/(\{PAGE\}|\{NUMPAGES\})/g).filter(Boolean);
      for (const part of parts) {
        out.push(createTextRun({ ...run, text: part }, defaultSizePt, true));
      }
      i += 1;
      continue;
    }

    if (run.href) {
      const href = run.href;
      const linkRuns: TextRun[] = [];
      while (i < runs.length && runs[i].href === href) {
        linkRuns.push(
          createTextRun(
            { ...runs[i], underline: runs[i].underline ?? true, colorHex: runs[i].colorHex ?? '2563EB' },
            defaultSizePt,
            false,
          ),
        );
        i += 1;
      }
      out.push(new ExternalHyperlink({ link: href, children: linkRuns }));
      continue;
    }

    out.push(createTextRun(run, defaultSizePt, false));
    i += 1;
  }

  return out.length > 0 ? out : [new TextRun({ text: '' })];
}

function buildStyledParagraph(
  p: StyledParagraphBlock,
  allowPageTokens = false,
): Paragraph {
  return new Paragraph({
    alignment: toDocxAlign(p.align),
    ...(p.indentLeftPt || p.firstLineIndentPt
      ? {
          indent: {
            ...(p.indentLeftPt ? { left: Math.round(p.indentLeftPt * 20) } : {}),
            ...(p.firstLineIndentPt ? { firstLine: Math.round(p.firstLineIndentPt * 20) } : {}),
          },
        }
      : {}),
    spacing: {
      before: Math.round((p.spaceBeforePt ?? 0) * 20),
      after: Math.round((p.spaceAfterPt ?? 6) * 20),
      ...(p.lineSpacing && p.lineSpacing > 1 ? { line: Math.round(p.lineSpacing * 240) } : {}),
    },
    ...(p.shadingHex ? { shading: { type: ShadingType.CLEAR, fill: p.shadingHex } } : {}),
    children: buildDocxParagraphChildren(p.runs, 11, allowPageTokens),
  });
}

function buildStyledTable(table: StyledTableBlock, contentWidthPt: number): Table {
  const rawWidths = table.colWidthsPt.length > 0 ? table.colWidthsPt : [contentWidthPt];
  const rawTotal = rawWidths.reduce((s, w) => s + w, 0) || contentWidthPt;
  const targetTotalPt = Math.min(contentWidthPt, rawTotal);
  const scale = targetTotalPt / rawTotal;
  const colWidthsDxa = rawWidths.map((w) => Math.max(360, Math.round(w * scale * 20)));

  const rows = table.rows.map((row, rIdx) => {
    const sorted = [...row.cells].sort((a, b) => a.col - b.col);
    const isHeader = row.isHeader ?? (table.repeatHeaderRows ? rIdx < table.repeatHeaderRows : false);
    return new TableRow({
      tableHeader: isHeader,
      cantSplit: row.cantSplit ?? true,
      ...(row.minHeightPt
        ? { height: { value: Math.max(240, Math.round(row.minHeightPt * 20)), rule: HeightRule.ATLEAST } }
        : {}),
      children: sorted.map((cell) => {
        const spanDxa = colWidthsDxa
          .slice(cell.col, cell.col + cell.colSpan)
          .reduce((s, w) => s + w, 0);
        const pad = cell.paddingPt ?? { top: 3, right: 5, bottom: 3, left: 5 };
        return new TableCell({
          width: { size: Math.max(360, spanDxa), type: WidthType.DXA },
          ...(cell.colSpan > 1 ? { columnSpan: cell.colSpan } : {}),
          ...(cell.rowSpan > 1 ? { rowSpan: cell.rowSpan } : {}),
          ...(cell.fillHex ? { shading: { type: ShadingType.CLEAR, fill: cell.fillHex } } : {}),
          verticalAlign:
            cell.vAlign === 'middle'
              ? VerticalAlignTable.CENTER
              : cell.vAlign === 'bottom'
                ? VerticalAlignTable.BOTTOM
                : VerticalAlignTable.TOP,
          borders: {
            top: toDocxBorder(cell.borders.top),
            bottom: toDocxBorder(cell.borders.bottom),
            left: toDocxBorder(cell.borders.left),
            right: toDocxBorder(cell.borders.right),
          },
          margins: {
            top: Math.round(pad.top * 20),
            bottom: Math.round(pad.bottom * 20),
            left: Math.round(pad.left * 20),
            right: Math.round(pad.right * 20),
          },
          children:
            cell.paragraphs.length > 0
              ? cell.paragraphs.map((p, idx) =>
                  buildStyledParagraph({
                    ...p,
                    spaceBeforePt: p.spaceBeforePt ?? 0,
                    spaceAfterPt: p.spaceAfterPt ?? (idx < cell.paragraphs.length - 1 ? 2 : 0),
                  }),
                )
              : [new Paragraph({ spacing: { before: 0, after: 0 }, children: [new TextRun({ text: '' })] })],
        });
      }),
    });
  });

  return new Table({
    width: { size: colWidthsDxa.reduce((s, w) => s + w, 0), type: WidthType.DXA },
    columnWidths: colWidthsDxa,
    ...(table.indentLeftPt && table.indentLeftPt > 4
      ? { indent: { size: Math.round(table.indentLeftPt * 20), type: WidthType.DXA } }
      : {}),
    rows,
  });
}

const HEADING_MAP = {
  1: HeadingLevel.HEADING_1,
  2: HeadingLevel.HEADING_2,
  3: HeadingLevel.HEADING_3,
  4: HeadingLevel.HEADING_4,
  5: HeadingLevel.HEADING_5,
  6: HeadingLevel.HEADING_6,
} as const;

function buildDocxSection(section: DocumentSection): ISectionOptions {
  const wTw = Math.max(1440, Math.round(section.pageWidthPt * 20));
  const hTw = Math.max(1440, Math.round(section.pageHeightPt * 20));
  const isLandscape = section.orientation === 'landscape' || wTw > hTw;
  const contentWidthPt = Math.max(
    120,
    section.pageWidthPt - section.marginsPt.left - section.marginsPt.right,
  );
  const children: (Paragraph | Table)[] = [];

  for (const block of section.blocks) {
    switch (block.type) {
      case 'heading':
        children.push(
          new Paragraph({
            heading: HEADING_MAP[block.level],
            alignment: toDocxAlign(block.align),
            spacing: {
              before: Math.round((block.spaceBeforePt ?? 10) * 20),
              after: Math.round((block.spaceAfterPt ?? 4) * 20),
            },
            children: buildDocxParagraphChildren(block.runs, 14),
          }),
        );
        break;
      case 'paragraph':
        children.push(buildStyledParagraph(block));
        break;
      case 'list':
        for (const item of block.items) {
          const level = clamp(item.level, 0, 3);
          children.push(
            new Paragraph({
              spacing: { after: 60 },
              ...(item.ordered
                ? { numbering: { reference: ORDERED_LIST_REF, level } }
                : { bullet: { level } }),
              children: buildDocxParagraphChildren(item.runs, 11),
            }),
          );
        }
        break;
      case 'table':
        children.push(buildStyledTable(block, contentWidthPt));
        children.push(new Paragraph({ spacing: { before: 0, after: 80 }, children: [] }));
        break;
      case 'code':
        children.push(
          new Paragraph({
            spacing: { before: 80, after: 100 },
            shading: { type: ShadingType.CLEAR, fill: 'F3F4F6' },
            children: block.text.split('\n').flatMap((line, idx) =>
              idx === 0
                ? [new TextRun({ text: line, font: 'Courier New', size: 19 })]
                : [new TextRun({ break: 1 }), new TextRun({ text: line, font: 'Courier New', size: 19 })],
            ),
          }),
        );
        break;
      case 'image': {
        const maxWpx = Math.round(contentWidthPt * (96 / 72));
        const rawWpx = Math.max(1, Math.round(block.widthPt * (96 / 72)));
        const rawHpx = Math.max(1, Math.round(block.heightPt * (96 / 72)));
        const scale = Math.min(1, maxWpx / rawWpx);
        children.push(
          new Paragraph({
            alignment: toDocxAlign(block.align),
            spacing: { before: 80, after: 100 },
            children: [
              new ImageRun({
                type: block.mime === 'image/png' ? 'png' : 'jpg',
                data: block.bytes,
                transformation: {
                  width: Math.max(1, Math.round(rawWpx * scale)),
                  height: Math.max(1, Math.round(rawHpx * scale)),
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

  return {
    properties: {
      page: {
        size: isLandscape
          ? { width: hTw, height: wTw, orientation: PageOrientation.LANDSCAPE }
          : { width: wTw, height: hTw, orientation: PageOrientation.PORTRAIT },
        margin: {
          top: Math.round(section.marginsPt.top * 20),
          right: Math.round(section.marginsPt.right * 20),
          bottom: Math.round(section.marginsPt.bottom * 20),
          left: Math.round(section.marginsPt.left * 20),
          header: 360,
          footer: 360,
          gutter: 0,
        },
      },
      ...(section.columns && section.columns.count === 2
        ? { column: { count: 2, space: Math.round(section.columns.gapPt * 20), equalWidth: true } }
        : {}),
    },
    ...(section.header && section.header.length > 0
      ? {
          headers: {
            default: new Header({
              children: section.header.map((p) => buildStyledParagraph(p, true)),
            }),
          },
        }
      : {}),
    ...(section.footer && section.footer.length > 0
      ? {
          footers: {
            default: new Footer({
              children: section.footer.map((p) => buildStyledParagraph(p, true)),
            }),
          },
        }
      : {}),
    children: children.length > 0 ? children : [new Paragraph({ children: [new TextRun({ text: '' })] })],
  };
}

export async function styledDocumentToDocx(
  doc: StyledDocument,
  options: { signal?: AbortSignal } = {},
): Promise<Uint8Array> {
  throwIfAborted(options.signal);
  const numberingLevels = [0, 1, 2, 3].map((level) => ({
    level,
    format: LevelFormat.DECIMAL,
    text: `%${level + 1}.`,
    alignment: AlignmentType.LEFT,
    style: { paragraph: { indent: { left: 360 * (level + 1), hanging: 360 } } },
  }));

  const outDoc = new Document({
    numbering: { config: [{ reference: ORDERED_LIST_REF, levels: numberingLevels }] },
    sections: doc.sections.map(buildDocxSection),
  });
  throwIfAborted(options.signal);
  return new Uint8Array(await Packer.toArrayBuffer(outDoc));
}

function styledRunsToHtml(runs: StyledRun[]): string {
  return runs
    .map((r) => {
      if (r.text === '\n') return '<br />';
      let out = escapeHtml(r.text);
      const styles: string[] = [];
      if (r.colorHex) styles.push(`color:#${r.colorHex}`);
      if (r.backgroundHex) styles.push(`background:#${r.backgroundHex}`);
      if (r.fontSizePt) styles.push(`font-size:${r.fontSizePt}pt`);
      if (r.fontFamily) styles.push(`font-family:${escapeHtml(r.fontFamily)}`);
      if (r.code) out = `<code>${out}</code>`;
      if (r.bold) out = `<strong>${out}</strong>`;
      if (r.italic) out = `<em>${out}</em>`;
      if (r.underline) out = `<u>${out}</u>`;
      if (r.strike) out = `<s>${out}</s>`;
      if (r.script === 'super') out = `<sup>${out}</sup>`;
      if (r.script === 'sub') out = `<sub>${out}</sub>`;
      if (styles.length > 0) out = `<span style="${styles.join(';')}">${out}</span>`;
      if (r.href) out = `<a href="${escapeHtml(r.href)}">${out}</a>`;
      return out;
    })
    .join('');
}

export function styledDocumentToHtml(doc: StyledDocument): string {
  const parts: string[] = [];
  for (let sIdx = 0; sIdx < doc.sections.length; sIdx++) {
    const sec = doc.sections[sIdx];
    if (sIdx > 0) parts.push('<hr style="page-break-after:always;" />');
    for (const block of sec.blocks) {
      switch (block.type) {
        case 'heading': {
          const align = block.align && block.align !== 'left' ? ` style="text-align:${block.align}"` : '';
          const cleanRuns = block.runs.map((r) => ({
            ...r,
            bold: undefined,
            fontSizePt: undefined,
            colorHex: r.colorHex === '2E74B5' || r.colorHex === '2F5496' ? undefined : r.colorHex,
          }));
          parts.push(`<h${block.level}${align}>${styledRunsToHtml(cleanRuns)}</h${block.level}>`);
          break;
        }
        case 'paragraph': {
          const styles: string[] = [];
          if (block.align && block.align !== 'left') styles.push(`text-align:${block.align}`);
          if (block.indentLeftPt) styles.push(`margin-left:${block.indentLeftPt.toFixed(1)}pt`);
          if (block.shadingHex) styles.push(`background:#${block.shadingHex};padding:6px 10px`);
          const styleAttr = styles.length > 0 ? ` style="${styles.join(';')}"` : '';
          parts.push(`<p${styleAttr}>${styledRunsToHtml(block.runs)}</p>`);
          break;
        }
        case 'list': {
          const tag = block.items[0]?.ordered ? 'ol' : 'ul';
          const items = block.items
            .map(
              (item) =>
                `  <li style="margin-left:${item.level * 18}px">${styledRunsToHtml(item.runs)}</li>`,
            )
            .join('\n');
          parts.push(`<${tag}>\n${items}\n</${tag}>`);
          break;
        }
        case 'table': {
          const totalW = block.colWidthsPt.reduce((s, w) => s + w, 0) || 1;
          const colgroup = `<colgroup>${block.colWidthsPt
            .map((w) => `<col style="width:${((w / totalW) * 100).toFixed(2)}%" />`)
            .join('')}</colgroup>`;
          const rowsHtml = block.rows
            .map((row, rIdx) => {
              const cellsHtml = [...row.cells]
                .sort((a, b) => a.col - b.col)
                .map((cell) => {
                  const tag = row.isHeader || (rIdx === 0 && (block.repeatHeaderRows ?? 0) > 0) ? 'th' : 'td';
                  const spanAttrs = `${cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : ''}${cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : ''}`;
                  const styles: string[] = [];
                  if (cell.fillHex) styles.push(`background:#${cell.fillHex}`);
                  if (cell.align && cell.align !== 'left') styles.push(`text-align:${cell.align}`);
                  if (cell.vAlign) styles.push(`vertical-align:${cell.vAlign}`);
                  const styleAttr = styles.length > 0 ? ` style="${styles.join(';')}"` : '';
                  const inner = cell.paragraphs.map((p) => styledRunsToHtml(p.runs)).join('<br />');
                  return `<${tag}${spanAttrs}${styleAttr}>${inner}</${tag}>`;
                })
                .join('');
              return `<tr>${cellsHtml}</tr>`;
            })
            .join('\n');
          parts.push(`<table>${colgroup}<tbody>\n${rowsHtml}\n</tbody></table>`);
          break;
        }
        case 'code':
          parts.push(`<pre><code>${escapeHtml(block.text)}</code></pre>`);
          break;
        case 'image': {
          const b64 = bytesToBase64(block.bytes);
          parts.push(
            `<p><img src="data:${block.mime};base64,${b64}" alt="${escapeHtml(block.alt ?? 'Embedded image')}" style="max-width:100%;height:auto;" /></p>`,
          );
          break;
        }
        case 'pageBreak':
          parts.push('<hr style="page-break-after:always;" />');
          break;
      }
    }
  }

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(doc.title || 'Converted Document')}</title>
<style>
  body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; line-height: 1.6; max-width: 960px; margin: 2rem auto; padding: 0 1.25rem; color: #111827; }
  h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin-top: 1.4em; }
  table { border-collapse: collapse; width: 100%; margin: 1.25rem 0; font-size: 0.9rem; table-layout: fixed; }
  th, td { border: 1px solid #d1d5db; padding: 0.45rem 0.65rem; text-align: left; word-wrap: break-word; }
  th { background: #f3f4f6; font-weight: 700; }
  pre { background: #f3f4f6; padding: 0.9rem 1rem; overflow-x: auto; border-radius: 6px; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
</style>
</head>
<body>
${parts.join('\n')}
</body>
</html>`;
}

function styledRunsToMarkdown(runs: StyledRun[]): string {
  return runs
    .map((r) => {
      if (r.text === '\n') return '\n';
      let out = r.text;
      if (r.code) out = `\`${out}\``;
      else if (r.bold && r.italic) out = `***${out}***`;
      else if (r.bold) out = `**${out}**`;
      else if (r.italic) out = `*${out}*`;
      if (r.strike) out = `~~${out}~~`;
      if (r.href) out = `[${out}](${r.href})`;
      return out;
    })
    .join('');
}

export function styledDocumentToMarkdown(doc: StyledDocument): string {
  const parts: string[] = [];
  for (let sIdx = 0; sIdx < doc.sections.length; sIdx++) {
    if (sIdx > 0) parts.push('---');
    for (const block of doc.sections[sIdx].blocks) {
      switch (block.type) {
        case 'heading': {
          const cleanRuns = block.runs.map((r) => ({ ...r, bold: undefined }));
          parts.push(`${'#'.repeat(block.level)} ${styledRunsToMarkdown(cleanRuns)}`);
          break;
        }
        case 'paragraph':
          parts.push(styledRunsToMarkdown(block.runs));
          break;
        case 'list':
          parts.push(
            block.items
              .map((item, idx) => {
                const indent = '  '.repeat(item.level);
                const marker = item.ordered ? `${idx + 1}.` : '-';
                return `${indent}${marker} ${styledRunsToMarkdown(item.runs)}`;
              })
              .join('\n'),
          );
          break;
        case 'table': {
          if (block.rows.length === 0) break;
          const colCount = block.colWidthsPt.length || 1;
          const grid = block.rows.map((row) => {
            const arr = Array.from({ length: colCount }, () => '');
            for (const c of row.cells) {
              arr[c.col] = c.paragraphs
                .map((p) => styledRunsToMarkdown(p.runs))
                .join(' ')
                .replace(/\|/g, '\\|')
                .replace(/\n/g, ' ');
            }
            return arr;
          });
          const header = grid[0];
          const sep = Array.from({ length: colCount }, () => '---');
          parts.push(
            [
              `| ${header.join(' | ')} |`,
              `| ${sep.join(' | ')} |`,
              ...grid.slice(1).map((r) => `| ${r.join(' | ')} |`),
            ].join('\n'),
          );
          break;
        }
        case 'code':
          parts.push(`\`\`\`\n${block.text}\n\`\`\``);
          break;
        case 'image':
          parts.push(`![${block.alt ?? 'Embedded image'}]()`);
          break;
        case 'pageBreak':
          parts.push('---');
          break;
      }
    }
  }
  return parts.filter(Boolean).join('\n\n');
}

export function styledDocumentToText(doc: StyledDocument): string {
  const parts: string[] = [];
  for (const sec of doc.sections) {
    for (const block of sec.blocks) {
      switch (block.type) {
        case 'heading':
        case 'paragraph':
          parts.push(block.runs.map((r) => r.text).join(''));
          break;
        case 'list':
          parts.push(
            block.items
              .map((item, i) => `${item.ordered ? `${i + 1}.` : '-'} ${item.runs.map((r) => r.text).join('')}`)
              .join('\n'),
          );
          break;
        case 'table':
          parts.push(
            block.rows
              .map((r) =>
                [...r.cells]
                  .sort((a, b) => a.col - b.col)
                  .map((c) => c.paragraphs.map((p) => p.runs.map((x) => x.text).join('')).join(' '))
                  .join('\t'),
              )
              .join('\n'),
          );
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
  }
  return parts.filter(Boolean).join('\n\n');
}
