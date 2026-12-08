import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import mammoth from 'mammoth';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import readXlsxFile from 'read-excel-file/universal-single-thread';
import { convertFile, detectFormat, getTargetFormats } from './index';
import { blocksToDocx, htmlToBlocks, sanitizeForWinAnsi } from './blocks';
import { pdfToBlocks } from './pdf-reader';
import { writeXlsxBytes } from './tabular';
import { computeDocxPageMetrics } from './visual-render';

function makeFile(content: string | Uint8Array, name: string, type = ''): File {
  if (typeof content === 'string') {
    return new File([content], name, { type });
  }
  const copy = new Uint8Array(content.byteLength);
  copy.set(content);
  return new File([copy.buffer], name, { type });
}

describe('format detection', () => {
  it('detects normalized aliases and missing MIME types', () => {
    expect(detectFormat({ name: 'PHOTO.JPEG', type: '' })).toBe('jpg');
    expect(detectFormat({ name: 'config.yml', type: '' })).toBe('yaml');
    expect(detectFormat({ name: 'page.htm', type: '' })).toBe('html');
    expect(detectFormat({ name: 'README.markdown', type: '' })).toBe('md');
    expect(detectFormat({ name: 'unknown.bin', type: 'application/octet-stream' })).toBeNull();
  });

  it('returns target formats for key document and spreadsheet types', () => {
    const pdfTargets = getTargetFormats('pdf').map((t) => t.id);
    expect(pdfTargets).toContain('docx');
    expect(pdfTargets).toContain('png');

    const xlsxTargets = getTargetFormats('xlsx').map((t) => t.id);
    expect(xlsxTargets).toContain('csv');
    expect(xlsxTargets).toContain('pdf');
    expect(xlsxTargets).toContain('docx');
  });
});

describe('Word (.docx) conversions', () => {
  it('converts a real .docx to PDF, HTML, Markdown, and TXT', async () => {
    const docxBytes = await blocksToDocx([
      { type: 'heading', level: 1, text: 'Quarterly Report' },
      { type: 'paragraph', runs: [{ text: 'Revenue grew by ' }, { text: '24%', bold: true }] },
      { type: 'list', ordered: false, items: ['Alpha', 'Beta'] },
      {
        type: 'table',
        rows: [
          ['Region', 'Sales'],
          ['North', '120'],
        ],
      },
    ]);
    const docxFile = makeFile(docxBytes, 'report.docx');

    const pdfRes = await convertFile(docxFile, { target: 'pdf' });
    expect(pdfRes.filename).toBe('report.pdf');
    const pdfDoc = await PDFDocument.load(await pdfRes.blob.arrayBuffer());
    expect(pdfDoc.getPageCount()).toBeGreaterThanOrEqual(1);

    const mdRes = await convertFile(docxFile, { target: 'md' });
    const mdText = await mdRes.blob.text();
    expect(mdText).toContain('# Quarterly Report');
    expect(mdText).toContain('Revenue grew by');
    expect(mdText).toContain('Region');

    const htmlRes = await convertFile(docxFile, { target: 'html' });
    const htmlText = await htmlRes.blob.text();
    expect(htmlText).toContain('<h1>Quarterly Report</h1>');
    expect(htmlText).toContain('<table>');

    const txtRes = await convertFile(docxFile, { target: 'txt' });
    const txtText = await txtRes.blob.text();
    expect(txtText).toContain('Quarterly Report');
    expect(txtText).toContain('Alpha');
  });
});

describe('PDF to Word and text conversions', () => {
  it('converts a real PDF with text to .docx, .txt, and .md', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const page = pdfDoc.addPage([595, 842]);
    page.drawText('Project Proposal Summary', { x: 50, y: 760, size: 22, font });
    page.drawText('This document stays completely local in the browser.', {
      x: 50,
      y: 720,
      size: 12,
      font,
    });
    const pdfBytes = await pdfDoc.save();
    const pdfFile = makeFile(pdfBytes, 'proposal.pdf', 'application/pdf');

    const docxRes = await convertFile(pdfFile, { target: 'docx' });
    expect(docxRes.filename).toBe('proposal.docx');
    expect(docxRes.engineLabel).toBe('PDF → DOCX (Editable)');
    const extracted = await mammoth.extractRawText({
      buffer: Buffer.from(await docxRes.blob.arrayBuffer()),
    });
    expect(extracted.value).toContain('Project Proposal Summary');
    expect(extracted.value).toContain('completely local in the browser');

    const txtRes = await convertFile(pdfFile, { target: 'txt' });
    expect(await txtRes.blob.text()).toContain('Project Proposal Summary');

    const mdRes = await convertFile(pdfFile, { target: 'md' });
    expect(await mdRes.blob.text()).toContain('# Project Proposal Summary');
  }, 15_000);

  it('reconstructs multi-column PDF rows into a real table block', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const page = pdfDoc.addPage([595, 842]);
    // Header row + two data rows with wide horizontal column gaps
    page.drawText('Account', { x: 50, y: 740, size: 11, font });
    page.drawText('Q1', { x: 260, y: 740, size: 11, font });
    page.drawText('Q2', { x: 400, y: 740, size: 11, font });

    page.drawText('Revenue', { x: 50, y: 718, size: 11, font });
    page.drawText('1,200.00', { x: 260, y: 718, size: 11, font });
    page.drawText('1,450.50', { x: 400, y: 718, size: 11, font });

    page.drawText('Expenses', { x: 50, y: 696, size: 11, font });
    page.drawText('400.00', { x: 260, y: 696, size: 11, font });
    page.drawText('450.00', { x: 400, y: 696, size: 11, font });

    const saved = await pdfDoc.save();
    const copy = new Uint8Array(saved.byteLength);
    copy.set(saved);
    const blocks = await pdfToBlocks(copy.buffer);
    const tableBlock = blocks.find((b) => b.type === 'table');
    expect(tableBlock).toBeDefined();
    if (tableBlock?.type === 'table') {
      expect(tableBlock.rows).toEqual([
        ['Account', 'Q1', 'Q2'],
        ['Revenue', '1,200.00', '1,450.50'],
        ['Expenses', '400.00', '450.00'],
      ]);
    }
  });

  it('converts landscape multi-column PDF -> editable DOCX with real table and landscape section', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const page = pdfDoc.addPage([842, 595]);
    page.drawText('Account', { x: 60, y: 500, size: 11, font });
    page.drawText('Q1', { x: 300, y: 500, size: 11, font });
    page.drawText('Q2', { x: 520, y: 500, size: 11, font });

    page.drawText('Revenue', { x: 60, y: 478, size: 11, font });
    page.drawText('1,200.00', { x: 300, y: 478, size: 11, font });
    page.drawText('1,450.50', { x: 520, y: 478, size: 11, font });

    const pdfFile = makeFile(await pdfDoc.save(), 'landscape.pdf', 'application/pdf');
    const res = await convertFile(pdfFile, { target: 'docx' });
    const buf = Buffer.from(await res.blob.arrayBuffer());

    const htmlOut = await mammoth.convertToHtml({ buffer: buf });
    expect(htmlOut.value).toContain('<table>');
    expect(htmlOut.value).toContain('Account');
    expect(htmlOut.value).toContain('Revenue');
    expect(htmlOut.value).toContain('1,200.00');

    const entries = unzipSync(new Uint8Array(buf));
    const docXml = new TextDecoder().decode(entries['word/document.xml']);
    expect(docXml).toContain('w:orient="landscape"');
  });
});

describe('Excel and tabular conversions', () => {
  it('converts .xlsx to CSV, JSON, YAML, PDF, and DOCX', async () => {
    const xlsxBytes = await writeXlsxBytes([
      {
        name: 'Sales',
        rows: [
          ['Item', 'Qty', 'Note'],
          ['Widget', '10', 'Ready'],
          ['Gadget', '5', 'Pending'],
        ],
      },
    ]);
    const xlsxFile = makeFile(xlsxBytes, 'sales.xlsx');

    const csvRes = await convertFile(xlsxFile, { target: 'csv' });
    expect(csvRes.filename).toBe('sales.csv');
    const csvText = await csvRes.blob.text();
    expect(csvText).toContain('Item,Qty,Note');
    expect(csvText).toContain('Widget,10,Ready');

    const jsonRes = await convertFile(xlsxFile, { target: 'json' });
    const parsedJson = JSON.parse(await jsonRes.blob.text());
    expect(parsedJson).toEqual([
      { Item: 'Widget', Qty: '10', Note: 'Ready' },
      { Item: 'Gadget', Qty: '5', Note: 'Pending' },
    ]);

    const yamlRes = await convertFile(xlsxFile, { target: 'yaml' });
    expect(await yamlRes.blob.text()).toContain('Item: Widget');

    const pdfRes = await convertFile(xlsxFile, { target: 'pdf' });
    const pdfDoc = await PDFDocument.load(await pdfRes.blob.arrayBuffer());
    expect(pdfDoc.getPageCount()).toBe(1);

    const docxRes = await convertFile(xlsxFile, { target: 'docx' });
    const extracted = await mammoth.extractRawText({
      buffer: Buffer.from(await docxRes.blob.arrayBuffer()),
    });
    expect(extracted.value).toContain('Widget');
  });

  it('converts CSV with quoted commas and Unicode to XLSX and PDF safely', async () => {
    const csv = 'Name,Quote,Status\r\n"Doe, Jane","He said ""hi"" → ok","✓ Done"';
    const csvFile = makeFile(csv, 'people.csv', 'text/csv');

    const xlsxRes = await convertFile(csvFile, { target: 'xlsx' });
    expect(xlsxRes.filename).toBe('people.xlsx');
    const sheets = await readXlsxFile(await xlsxRes.blob.arrayBuffer());
    expect(sheets[0].data[1]).toEqual(['Doe, Jane', 'He said "hi" → ok', '✓ Done']);

    const pdfRes = await convertFile(csvFile, { target: 'pdf' });
    const pdfDoc = await PDFDocument.load(await pdfRes.blob.arrayBuffer());
    expect(pdfDoc.getPageCount()).toBe(1);
  });

  it('preserves numeric types and leading-zero IDs when converting CSV -> XLSX', async () => {
    const csv = 'Code,Qty,Amount,Active\n00123,10,1250.5,true';
    const csvFile = makeFile(csv, 'typed.csv', 'text/csv');

    const xlsxRes = await convertFile(csvFile, { target: 'xlsx' });
    const sheets = await readXlsxFile(await xlsxRes.blob.arrayBuffer());
    expect(sheets[0].data[1]).toEqual(['00123', 10, 1250.5, true]);
  });

  it('converts JSON <-> YAML cleanly', async () => {
    const jsonFile = makeFile(
      JSON.stringify([{ id: 1, name: 'Alpha' }, { id: 2, name: 'Beta' }]),
      'items.json',
      'application/json',
    );
    const yamlRes = await convertFile(jsonFile, { target: 'yaml' });
    expect(yamlRes.filename).toBe('items.yaml');

    const yamlFile = makeFile(await yamlRes.blob.text(), 'items.yaml');
    const backToJson = await convertFile(yamlFile, { target: 'json' });
    expect(JSON.parse(await backToJson.blob.text())).toEqual([
      { id: 1, name: 'Alpha' },
      { id: 2, name: 'Beta' },
    ]);
  });
});

describe('Markdown, HTML, and TXT conversions', () => {
  it('converts Markdown to HTML, PDF, and DOCX', async () => {
    const md = '# Hello World\n\nThis is **bold** and `inline`.\n\n- One\n- Two';
    const mdFile = makeFile(md, 'readme.md', 'text/markdown');

    const htmlRes = await convertFile(mdFile, { target: 'html' });
    const html = await htmlRes.blob.text();
    expect(html).toContain('<h1>Hello World</h1>');
    expect(html).toContain('<strong>bold</strong>');

    const pdfRes = await convertFile(mdFile, { target: 'pdf' });
    const pdfDoc = await PDFDocument.load(await pdfRes.blob.arrayBuffer());
    expect(pdfDoc.getPageCount()).toBe(1);

    const docxRes = await convertFile(mdFile, { target: 'docx' });
    const extracted = await mammoth.extractRawText({
      buffer: Buffer.from(await docxRes.blob.arrayBuffer()),
    });
    expect(extracted.value).toContain('Hello World');
  });

  it('strips script tags and decodes HTML entities when converting HTML -> Markdown', async () => {
    const html =
      '<h1>Title &amp; More</h1><script>alert("xss")</script><p>Price: &lt;$10&gt;</p>';
    const blocks = htmlToBlocks(html);
    expect(blocks.some((b) => JSON.stringify(b).includes('alert'))).toBe(false);

    const htmlFile = makeFile(html, 'page.html', 'text/html');
    const mdRes = await convertFile(htmlFile, { target: 'md' });
    const mdText = await mdRes.blob.text();
    expect(mdText).toContain('# Title & More');
    expect(mdText).toContain('Price: <$10>');
    expect(mdText).not.toContain('alert');
  });

  it('sanitizes emojis and arrows in TXT -> PDF without WinAnsi errors', async () => {
    const sample = 'Status → ✓ Passed 🚀\nMath: a ≥ b × c';
    expect(sanitizeForWinAnsi(sample)).toBe('Status -> [x] Passed ?\nMath: a >= b x c');

    const txtFile = makeFile(sample, 'notes.txt', 'text/plain');
    const pdfRes = await convertFile(txtFile, { target: 'pdf' });
    const pdfDoc = await PDFDocument.load(await pdfRes.blob.arrayBuffer());
    expect(pdfDoc.getPageCount()).toBe(1);
  });

  it('computes DOCX pagination metrics, A4 fallback, and clamps extreme margins', () => {
    const single = computeDocxPageMetrics({
      cssWidthPx: 816,
      cssHeightPx: 1058,
      minHeightPx: 1056,
      paddingTopPx: 96,
      paddingBottomPx: 96,
    });
    expect(single.pageW).toBeCloseTo(612, 2);
    expect(single.nominalPageH).toBeCloseTo(792, 2);
    expect(single.needsSlicing).toBe(false);
    expect(single.marginTopPt).toBeCloseTo(72, 2);
    expect(single.marginBottomPt).toBeCloseTo(72, 2);

    const flowing = computeDocxPageMetrics({
      cssWidthPx: 816,
      cssHeightPx: 2200,
      minHeightPx: 1056,
      paddingTopPx: 96,
      paddingBottomPx: 96,
    });
    expect(flowing.needsSlicing).toBe(true);
    expect(flowing.actualPageH).toBeCloseTo(1650, 2);

    const noMinHeight = computeDocxPageMetrics({
      cssWidthPx: 794,
      cssHeightPx: 2400,
      minHeightPx: Number.NaN,
    });
    expect(noMinHeight.nominalPageH).toBeCloseTo(noMinHeight.pageW * (841.89 / 595.28), 2);
    expect(noMinHeight.needsSlicing).toBe(true);

    const extremeMargins = computeDocxPageMetrics({
      cssWidthPx: 816,
      cssHeightPx: 2200,
      minHeightPx: 1056,
      paddingTopPx: 800,
      paddingBottomPx: 800,
    });
    const remainingContent =
      extremeMargins.nominalPageH - extremeMargins.marginTopPt - extremeMargins.marginBottomPt;
    expect(remainingContent).toBeGreaterThan(0);
  });
});
