import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import mammoth from 'mammoth';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import readXlsxFile from 'read-excel-file/universal-single-thread';
import { convertFile, detectFormat, getTargetFormats } from './index';
import { blocksToDocx, htmlToBlocks, sanitizeForWinAnsi } from './blocks';
import { detectColumnGutterFromPixels, normalizeOcrPipeAndBullets } from './ocr';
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

  it('preserves merged cells, shading, borders, text color, and wrapped lines in PDF -> DOCX', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const page = pdfDoc.addPage([595, 842]);

    // Shaded merged header across columns 0..1 and column 2
    page.drawRectangle({
      x: 50,
      y: 740,
      width: 450,
      height: 30,
      color: rgb(226 / 255, 232 / 255, 240 / 255), // #E2E8F0
    });

    // Horizontal borders (skip col 0 between row 1 and row 2 for rowSpan=2)
    page.drawLine({ start: { x: 50, y: 770 }, end: { x: 500, y: 770 }, thickness: 1 });
    page.drawLine({ start: { x: 50, y: 740 }, end: { x: 500, y: 740 }, thickness: 1 });
    page.drawLine({ start: { x: 170, y: 700 }, end: { x: 500, y: 700 }, thickness: 1 });
    page.drawLine({ start: { x: 50, y: 665 }, end: { x: 500, y: 665 }, thickness: 1 });

    // Vertical borders (skip row 0 at x=170 for colSpan=2)
    page.drawLine({ start: { x: 50, y: 665 }, end: { x: 50, y: 770 }, thickness: 1 });
    page.drawLine({ start: { x: 170, y: 665 }, end: { x: 170, y: 740 }, thickness: 1 });
    page.drawLine({ start: { x: 350, y: 665 }, end: { x: 350, y: 770 }, thickness: 1 });
    page.drawLine({ start: { x: 500, y: 665 }, end: { x: 500, y: 770 }, thickness: 1 });

    page.drawText('Quarterly Summary', { x: 130, y: 750, size: 11, font: fontBold });
    page.drawText('Amount', { x: 430, y: 750, size: 11, font: fontBold });

    page.drawText('North', { x: 60, y: 710, size: 11, font });
    page.drawText('Enterprise plan', {
      x: 180,
      y: 724,
      size: 10,
      font,
      color: rgb(29 / 255, 78 / 255, 216 / 255), // #1D4ED8
    });
    page.drawText('annual renewal', {
      x: 180,
      y: 710,
      size: 10,
      font,
      color: rgb(29 / 255, 78 / 255, 216 / 255),
    });
    page.drawText('$1,250.50', { x: 430, y: 716, size: 10, font });

    page.drawText('Support add-on', { x: 180, y: 678, size: 10, font });
    page.drawText('12.5%', { x: 445, y: 678, size: 10, font });

    const pdfFile = makeFile(await pdfDoc.save(), 'merged-table.pdf', 'application/pdf');
    const res = await convertFile(pdfFile, { target: 'docx' });
    const entries = unzipSync(new Uint8Array(await res.blob.arrayBuffer()));
    const docXml = new TextDecoder().decode(entries['word/document.xml']);

    expect(docXml).toContain('<w:gridSpan w:val="2"');
    expect(docXml).toContain('<w:vMerge w:val="restart"');
    expect(docXml).toContain('<w:vMerge w:val="continue"');
    expect(docXml).toContain('w:fill="E2E8F0"');
    expect(docXml).toContain('w:val="1D4ED8"');
    expect(docXml).toContain('Enterprise plan');
    expect(docXml).toContain('annual renewal');
    // Exactly 3 table rows (wrapped cell did not split into a 4th row)
    expect(docXml.match(/<w:tr\b/g)?.length).toBe(3);
  });

  it('converts vector PDF table with merges, shading, and typed values -> XLSX', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const page = pdfDoc.addPage([595, 842]);

    page.drawRectangle({
      x: 40,
      y: 740,
      width: 500,
      height: 28,
      color: rgb(226 / 255, 232 / 255, 240 / 255), // #E2E8F0
    });

    // 4-column grid: 40, 140, 260, 400, 540; 3 rows: 768, 740, 710, 680
    page.drawLine({ start: { x: 40, y: 768 }, end: { x: 540, y: 768 }, thickness: 1 });
    page.drawLine({ start: { x: 40, y: 740 }, end: { x: 540, y: 740 }, thickness: 1 });
    page.drawLine({ start: { x: 40, y: 710 }, end: { x: 540, y: 710 }, thickness: 1 });
    page.drawLine({ start: { x: 40, y: 680 }, end: { x: 540, y: 680 }, thickness: 1 });

    page.drawLine({ start: { x: 40, y: 680 }, end: { x: 40, y: 768 }, thickness: 1 });
    // Skip x=140 in header row -> A1:B1 merged
    page.drawLine({ start: { x: 140, y: 680 }, end: { x: 140, y: 740 }, thickness: 1 });
    page.drawLine({ start: { x: 260, y: 680 }, end: { x: 260, y: 768 }, thickness: 1 });
    page.drawLine({ start: { x: 400, y: 680 }, end: { x: 400, y: 768 }, thickness: 1 });
    page.drawLine({ start: { x: 540, y: 680 }, end: { x: 540, y: 768 }, thickness: 1 });

    page.drawText('Account & Date', { x: 85, y: 749, size: 10, font: fontBold });
    page.drawText('Amount', { x: 310, y: 749, size: 10, font: fontBold });
    page.drawText('Share', { x: 455, y: 749, size: 10, font: fontBold });

    page.drawText('00123', { x: 50, y: 720, size: 10, font });
    page.drawText('2026-03-15', { x: 150, y: 720, size: 10, font });
    page.drawText('$1,250.50', { x: 320, y: 720, size: 10, font });
    page.drawText('12.5%', { x: 470, y: 720, size: 10, font });

    page.drawText('00456', { x: 50, y: 690, size: 10, font });
    page.drawText('2026-04-01', { x: 150, y: 690, size: 10, font });
    page.drawText('(450.25)', { x: 330, y: 690, size: 10, font });
    page.drawText('87.5%', { x: 470, y: 690, size: 10, font });

    const pdfFile = makeFile(await pdfDoc.save(), 'ledger.pdf', 'application/pdf');
    const res = await convertFile(pdfFile, { target: 'xlsx' });
    expect(res.filename).toBe('ledger.xlsx');
    expect(res.engineLabel).toBe('PDF → XLSX (Editable)');

    const buf = await res.blob.arrayBuffer();
    const entries = unzipSync(new Uint8Array(buf));
    const sheetXml = new TextDecoder().decode(entries['xl/worksheets/sheet1.xml']);
    const stylesXml = new TextDecoder().decode(entries['xl/styles.xml']);

    expect(sheetXml).toContain('<mergeCells');
    expect(sheetXml).toContain('ref="A1:B1"');
    expect(stylesXml).toContain('E2E8F0');

    const sheets = await readXlsxFile(buf);
    expect(sheets[0].data[1][0]).toBe('00123');
    expect(sheets[0].data[1][1]).toBeInstanceOf(Date);
    expect((sheets[0].data[1][1] as Date).toISOString().slice(0, 10)).toBe('2026-03-15');
    expect(sheets[0].data[1][2]).toBe(1250.5);
    expect(sheets[0].data[1][3]).toBeCloseTo(0.125, 4);
    expect(sheets[0].data[2][2]).toBe(-450.25);
  });

  it('extracts repeated headers/footers, native lists, and 2-column prose without fake tables in DOCX', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

    for (let p = 1; p <= 2; p++) {
      const page = pdfDoc.addPage([595, 842]);
      page.drawText(`ACME Annual Report - Page ${p}`, { x: 50, y: 800, size: 9, font });
      page.drawText(`Confidential - ${p}`, { x: 50, y: 30, size: 9, font });

      if (p === 1) {
        page.drawText('- First bullet item in report', { x: 50, y: 740, size: 11, font });
        page.drawText('1. First numbered step in workflow', { x: 50, y: 720, size: 11, font });

        // 4 lines of wide 2-column prose
        const rows = [670, 654, 638, 622];
        for (let r = 0; r < rows.length; r++) {
          page.drawText(`Left column paragraph line ${r + 1} with plenty of prose words.`, {
            x: 50,
            y: rows[r],
            size: 10,
            font,
          });
          page.drawText(`Right column paragraph line ${r + 1} with plenty of prose words.`, {
            x: 315,
            y: rows[r],
            size: 10,
            font,
          });
        }
      } else {
        page.drawText('Continuation paragraph on second page.', { x: 50, y: 740, size: 11, font });
      }
    }

    const pdfFile = makeFile(await pdfDoc.save(), 'report-multi.pdf', 'application/pdf');
    const res = await convertFile(pdfFile, { target: 'docx' });
    const entries = unzipSync(new Uint8Array(await res.blob.arrayBuffer()));
    const docXml = new TextDecoder().decode(entries['word/document.xml']);

    expect(entries['word/header1.xml']).toBeDefined();
    expect(entries['word/footer1.xml']).toBeDefined();
    expect(docXml).toContain('<w:numPr>');
    expect(docXml).not.toContain('<w:tbl>');
  });

  it('stitches multi-page PDF tables with matching headers into a single XLSX sheet', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

    const drawPageTable = (page: ReturnType<typeof pdfDoc.addPage>, item: string, qty: string, total: string) => {
      page.drawText('Item', { x: 50, y: 740, size: 11, font });
      page.drawText('Qty', { x: 250, y: 740, size: 11, font });
      page.drawText('Total', { x: 400, y: 740, size: 11, font });

      page.drawText(item, { x: 50, y: 716, size: 11, font });
      page.drawText(qty, { x: 250, y: 716, size: 11, font });
      page.drawText(total, { x: 400, y: 716, size: 11, font });
    };

    drawPageTable(pdfDoc.addPage([595, 842]), 'Widget', '2', '$40.00');
    drawPageTable(pdfDoc.addPage([595, 842]), 'Gadget', '3', '$75.00');

    const pdfFile = makeFile(await pdfDoc.save(), 'stitched.pdf', 'application/pdf');
    const res = await convertFile(pdfFile, { target: 'xlsx' });
    const sheets = await readXlsxFile(await res.blob.arrayBuffer());

    expect(sheets).toHaveLength(1);
    expect(sheets[0].data).toEqual([
      ['Item', 'Qty', 'Total'],
      ['Widget', 2, 40],
      ['Gadget', 3, 75],
    ]);
  });

  it('converts 2-column survey PDF to native 2-column DOCX with de-hyphenation and preserved question numbers', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const page = pdfDoc.addPage([595, 842]);

    // Left column (x = 60..275): multi-line heading, hyphenated wrap, compound hyphen, question 1 + bullets
    page.drawText('ACCESSIBILITY-AWARE', { x: 60, y: 760, size: 15, font: fontBold });
    page.drawText('INDOOR FACILITY FINDER', { x: 60, y: 740, size: 15, font: fontBold });

    page.drawText('We are conducting a study on an indoor fa-', { x: 60, y: 700, size: 10, font });
    page.drawText('cility finder system and you may skip non-', { x: 60, y: 686, size: 10, font });
    page.drawText('screening questions anytime.', { x: 60, y: 672, size: 10, font });

    page.drawText('1. Do you agree to participate?', { x: 60, y: 635, size: 10, font: fontBold });
    page.drawText('• Yes', { x: 75, y: 615, size: 10, font });
    page.drawText('• No', { x: 75, y: 600, size: 10, font });
    page.drawText('2. Are you 18 years old or above?', { x: 60, y: 565, size: 10, font: fontBold });
    page.drawText('• Yes', { x: 75, y: 545, size: 10, font });
    page.drawText('• No', { x: 75, y: 530, size: 10, font });

    // Right column (x = 320..535): mid-sequence survey questions 8 & 15 (must NOT restart at 1.)
    page.drawText('Rating scale:', { x: 320, y: 760, size: 10, font: fontBold });
    page.drawText('1 - Never', { x: 320, y: 742, size: 10, font });
    page.drawText('2 - Rarely', { x: 320, y: 728, size: 10, font });
    page.drawText('8. I had difficulty locating my room.', { x: 320, y: 700, size: 10, font: fontBold });
    page.drawText('9. I found the layout confusing.', { x: 320, y: 675, size: 10, font: fontBold });
    page.drawText('15. Finding a destination by name.', { x: 320, y: 635, size: 10, font: fontBold });
    page.drawText('16. Selecting specific preferences.', { x: 320, y: 610, size: 10, font: fontBold });
    page.drawText('17. Viewing key amenities.', { x: 320, y: 585, size: 10, font: fontBold });
    page.drawText('18. Viewing total walking time.', { x: 320, y: 560, size: 10, font: fontBold });

    const pdfFile = makeFile(await pdfDoc.save(), 'survey-2col.pdf', 'application/pdf');
    const res = await convertFile(pdfFile, { target: 'docx' });
    const entries = unzipSync(new Uint8Array(await res.blob.arrayBuffer()));
    const docXml = new TextDecoder().decode(entries['word/document.xml']);

    expect(docXml).toContain('w:num="2"');
    expect(docXml).toContain('<w:br w:type="column"/>');
    expect(docXml).not.toContain('<w:tbl>');
    expect(docXml).toContain('indoor facility finder system');
    expect(docXml).toContain('non-screening questions');
    expect(docXml).toContain('8. I had difficulty locating my room.');
    expect(docXml).toContain('15. Finding a destination by name.');
    expect(docXml).not.toContain('1 - Never 2 - Rarely');
    // Multi-line heading merged into one paragraph
    expect(docXml.match(/<w:pStyle w:val="Heading[12]"\/>/g)?.length).toBe(1);
  });

  it('detects 2-column vertical pixel gutters and normalizes OCR pipes and bullets', () => {
    const width = 400;
    const height = 400;
    const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
    // Paint text-like ink blocks in left (x=30..170) and right (x=230..370), leaving clear gutter x=171..229
    for (let y = 40; y < 340; y += 20) {
      for (let x = 30; x < 170; x++) {
        const idx = (y * width + x) * 4;
        rgba[idx] = 20;
        rgba[idx + 1] = 20;
        rgba[idx + 2] = 20;
      }
      for (let x = 230; x < 370; x++) {
        const idx = (y * width + x) * 4;
        rgba[idx] = 20;
        rgba[idx + 1] = 20;
        rgba[idx + 2] = 20;
      }
    }

    const gutter = detectColumnGutterFromPixels(rgba, width, height);
    expect(gutter).not.toBeNull();
    expect(gutter!.splitX).toBeGreaterThanOrEqual(185);
    expect(gutter!.splitX).toBeLessThanOrEqual(215);
    expect(gutter!.gutterWidth).toBeGreaterThanOrEqual(50);

    expect(normalizeOcrPipeAndBullets(['8.', '|', 'had', 'difficulty'])).toEqual([
      '8.',
      'I',
      'had',
      'difficulty',
    ]);
    expect(normalizeOcrPipeAndBullets(['®', 'Yes'], true)).toEqual(['•', 'Yes']);
    expect(normalizeOcrPipeAndBullets(['PART', '|.', 'CONSENT'])).toEqual([
      'PART',
      'I.',
      'CONSENT',
    ]);
    expect(normalizeOcrPipeAndBullets(['PART', 'Il.', 'MOBILITY'])).toEqual([
      'PART',
      'II.',
      'MOBILITY',
    ]);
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
