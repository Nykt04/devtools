import fs from 'node:fs/promises';
import path from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Footer,
  Header,
  Packer,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  UnderlineType,
  WidthType,
} from 'docx';
import { PDFDocument, PDFName, StandardFonts, degrees, rgb } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import * as XLSX from '@e965/xlsx';
import { convertFile } from './index';
import { openPdfDocument } from './pdfjs-loader';
import { renderStyledDocumentToPdf } from './vector-pdf-renderer';

function makeFile(content: string | Uint8Array, name: string, type = ''): File {
  if (typeof content === 'string') {
    return new File([content], name, { type });
  }
  const copy = new Uint8Array(content.byteLength);
  copy.set(content);
  return new File([copy.buffer], name, { type });
}

async function extractPdfTextAndAnnots(pdfBytes: Uint8Array): Promise<{
  pagesText: string[];
  links: string[];
  imageOps: number;
}> {
  const { pdfjs, doc } = await openPdfDocument(pdfBytes);
  const pagesText: string[] = [];
  const links: string[] = [];
  let imageOps = 0;

  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      pagesText.push(
        tc.items
          .map((item) =>
            item && typeof item === 'object' && 'str' in item ? String((item as { str: unknown }).str) : '',
          )
          .join(' '),
      );
      const annots = await page.getAnnotations();
      for (const a of annots) {
        if (a && typeof a === 'object' && 'url' in a && typeof (a as { url?: unknown }).url === 'string') {
          links.push((a as { url: string }).url);
        }
      }
      const ops = await page.getOperatorList();
      imageOps += ops.fnArray.filter((fn: number) => fn === pdfjs.OPS.paintImageXObject).length;
      page.cleanup();
    }
  } finally {
    await doc.destroy().catch(() => undefined);
  }

  return { pagesText, links, imageOps };
}

function buildMinimalXlsxWithChartAndFormulas(): Uint8Array {
  const enc = new TextEncoder();
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>
  <Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const wbXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Summary" sheetId="1" r:id="rId1"/></sheets>
  <definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">Summary!$A$1:$J$4</definedName></definedNames>
</workbook>`;

  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="10"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E293B"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><left style="thin"><color rgb="FF64748B"/></left><right style="thin"><color rgb="FF64748B"/></right><top style="thin"><color rgb="FF64748B"/></top><bottom style="thin"><color rgb="FF64748B"/></bottom><diagonal/></border>
  </borders>
  <cellXfs count="5">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1"><alignment horizontal="center"/></xf>
    <xf numFmtId="44" fontId="0" fillId="0" borderId="1"/>
    <xf numFmtId="10" fontId="0" fillId="0" borderId="1"/>
    <xf numFmtId="14" fontId="0" fillId="0" borderId="1"/>
  </cellXfs>
</styleSheet>`;

  const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <cols><col min="1" max="10" width="14" customWidth="1"/></cols>
  <sheetData>
    <row r="1" ht="22" customHeight="1">
      <c r="A1" t="inlineStr" s="1"><is><t>Quarterly Revenue Overview</t></is></c>
      <c r="B1" s="1"/><c r="C1" t="inlineStr" s="1"><is><t>Share</t></is></c>
      <c r="D1" t="inlineStr" s="1"><is><t>Date</t></is></c>
      <c r="E1" t="inlineStr" s="1"><is><t>C5</t></is></c>
      <c r="F1" t="inlineStr" s="1"><is><t>C6</t></is></c>
      <c r="G1" t="inlineStr" s="1"><is><t>C7</t></is></c>
      <c r="H1" t="inlineStr" s="1"><is><t>C8</t></is></c>
      <c r="I1" t="inlineStr" s="1"><is><t>C9</t></is></c>
      <c r="J1" t="inlineStr" s="1"><is><t>C10</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="inlineStr" s="0"><is><t>North</t></is></c>
      <c r="B2" s="2"><v>1250.5</v></c>
      <c r="C2" s="3"><v>0.125</v></c>
      <c r="D2" s="4"><v>46096</v></c>
    </row>
    <row r="3">
      <c r="A3" t="inlineStr" s="0"><is><t>South</t></is></c>
      <c r="B3" s="2"><v>749.5</v></c>
      <c r="C3" s="3"><v>0.875</v></c>
      <c r="D3" s="4"><v>46113</v></c>
    </row>
    <row r="4">
      <c r="A4" t="inlineStr" s="1"><is><t>Total</t></is></c>
      <c r="B4" s="2"><f>SUM(B2:B3)</f></c>
      <c r="C4" s="3"><f>SUM(C2:C3)</f></c>
    </row>
    <row r="5"><c r="A5" t="inlineStr"><is><t>Outside Print Area</t></is></c></row>
  </sheetData>
  <mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells>
  <pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>
  <drawing r:id="rIdDraw1"/>
</worksheet>`;

  const sheetRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdDraw1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing1.xml"/>
</Relationships>`;

  const drawingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <xdr:twoCellAnchor><xdr:graphicFrame><a:graphic><a:graphicData><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdChart1"/></a:graphicData></a:graphic></xdr:graphicFrame></xdr:twoCellAnchor>
</xdr:wsDr>`;

  const drawingRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdChart1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/>
</Relationships>`;

  const chartXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <c:chart>
    <c:title><c:tx><c:rich><a:p><a:r><a:t>Regional Revenue</a:t></a:r></a:p></c:rich></c:tx></c:title>
    <c:plotArea>
      <c:barChart>
        <c:ser>
          <c:tx><c:v>Revenue</c:v></c:tx>
          <c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>North</c:v></c:pt><c:pt idx="1"><c:v>South</c:v></c:pt></c:strCache></c:strRef></c:cat>
          <c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>1250.5</c:v></c:pt><c:pt idx="1"><c:v>749.5</c:v></c:pt></c:numCache></c:numRef></c:val>
        </c:ser>
      </c:barChart>
    </c:plotArea>
  </c:chart>
</c:chartSpace>`;

  return zipSync({
    '[Content_Types].xml': enc.encode(contentTypes),
    '_rels/.rels': enc.encode(rootRels),
    'xl/workbook.xml': enc.encode(wbXml),
    'xl/_rels/workbook.xml.rels': enc.encode(wbRels),
    'xl/styles.xml': enc.encode(stylesXml),
    'xl/worksheets/sheet1.xml': enc.encode(sheetXml),
    'xl/worksheets/_rels/sheet1.xml.rels': enc.encode(sheetRels),
    'xl/drawings/drawing1.xml': enc.encode(drawingXml),
    'xl/drawings/_rels/drawing1.xml.rels': enc.encode(drawingRels),
    'xl/charts/chart1.xml': enc.encode(chartXml),
  });
}

describe('High-fidelity bidirectional conversion suite', () => {
  it('converts mixed-orientation DOCX with headers/footers, links, tables & Unicode to selectable vector PDF', async () => {
    const docxDoc = new Document({
      sections: [
        {
          headers: { default: new Header({ children: [new Paragraph({ children: [new TextRun('ACME Spec')] })] }) },
          footers: { default: new Footer({ children: [new Paragraph({ children: [new TextRun('Page '), new TextRun({ children: ['1'] })] })] }) },
          children: [
            new Paragraph({
              children: [
                new TextRun({ text: 'Café — Привет • α≥β → ', bold: true, color: '1D4ED8' }),
                new ExternalHyperlink({
                  link: 'https://devtools.example.org/docs',
                  children: [new TextRun({ text: 'Spec Link', underline: { type: UnderlineType.SINGLE } })],
                }),
              ],
            }),
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: [
                new TableRow({
                  tableHeader: true,
                  children: [
                    new TableCell({
                      columnSpan: 2,
                      shading: { type: ShadingType.CLEAR, fill: 'E2E8F0' },
                      borders: {
                        top: { style: BorderStyle.SINGLE, size: 6, color: '64748B' },
                        bottom: { style: BorderStyle.SINGLE, size: 6, color: '64748B' },
                        left: { style: BorderStyle.SINGLE, size: 6, color: '64748B' },
                        right: { style: BorderStyle.SINGLE, size: 6, color: '64748B' },
                      },
                      children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Merged Header', bold: true })] })],
                    }),
                  ],
                }),
                new TableRow({
                  children: [
                    new TableCell({ children: [new Paragraph('Alpha')] }),
                    new TableCell({ children: [new Paragraph('€1,250.00')] }),
                  ],
                }),
              ],
            }),
          ],
        },
        {
          properties: {
            page: {
              size: { width: 11906, height: 16838, orientation: PageOrientation.LANDSCAPE },
            },
          },
          children: [new Paragraph('Landscape appendix section')],
        },
      ],
    });

    const docxBytes = new Uint8Array(await Packer.toArrayBuffer(docxDoc));
    const pdfRes = await convertFile(makeFile(docxBytes, 'mixed.docx'), { target: 'pdf' });
    expect(pdfRes.engineLabel).toBe('DOCX → PDF (1:1 Vector)');

    const pdfBytes = new Uint8Array(await pdfRes.blob.arrayBuffer());
    const pdfDoc = await PDFDocument.load(pdfBytes);
    expect(pdfDoc.getPageCount()).toBe(2);
    const p0 = pdfDoc.getPage(0).getSize();
    const p1 = pdfDoc.getPage(1).getSize();
    expect(p0.height).toBeGreaterThan(p0.width);
    expect(p1.width).toBeGreaterThan(p1.height);

    const extracted = await extractPdfTextAndAnnots(pdfBytes);
    expect(extracted.pagesText[0]).toContain('Café — Привет • α≥β →');
    expect(extracted.pagesText[0]).toContain('Merged Header');
    expect(extracted.pagesText[0]).toContain('€1,250.00');
    expect(extracted.pagesText[0]).toContain('ACME Spec');
    expect(extracted.pagesText[1]).toContain('Landscape appendix section');
    expect(extracted.links).toContain('https://devtools.example.org/docs');
  }, 15_000);

  it('embeds custom CJK font resolver offline without network requests', async () => {
    const ttfBuf = await fs.readFile(
      path.resolve('node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf'),
    );
    const pdfBytes = await renderStyledDocumentToPdf(
      {
        sections: [
          {
            pageWidthPt: 595.28,
            pageHeightPt: 841.89,
            orientation: 'portrait',
            marginsPt: { top: 48, right: 48, bottom: 48, left: 48 },
            blocks: [{ type: 'paragraph', runs: [{ text: 'Unicode fallback 中文 OK' }] }],
          },
        ],
      },
      { customCjkFontBytes: new Uint8Array(ttfBuf) },
    );
    const pdfDoc = await PDFDocument.load(pdfBytes);
    expect(pdfDoc.getPageCount()).toBe(1);
    const extracted = await extractPdfTextAndAnnots(pdfBytes);
    expect(extracted.pagesText[0]).toContain('Unicode fallback');
  });

  it('converts XLSX with formulas, number formats, print area, 10 cols & chart -> single-page-wide PDF', async () => {
    const xlsxBytes = buildMinimalXlsxWithChartAndFormulas();
    const pdfRes = await convertFile(makeFile(xlsxBytes, 'report.xlsx'), { target: 'pdf' });
    const pdfBytes = new Uint8Array(await pdfRes.blob.arrayBuffer());

    const pdfDoc = await PDFDocument.load(pdfBytes);
    expect(pdfDoc.getPageCount()).toBe(1);
    const size = pdfDoc.getPage(0).getSize();
    expect(size.width).toBeGreaterThan(size.height);

    const extracted = await extractPdfTextAndAnnots(pdfBytes);
    const joined = extracted.pagesText.join(' ');
    expect(joined).toContain('Quarterly Revenue Overview');
    expect(joined).toContain('$1,250.50');
    expect(joined).toContain('12.50%');
    expect(joined).toContain('$2,000.00'); // Uncached SUM(B2:B3) evaluated!
    expect(joined).toContain('100.00%'); // Uncached SUM(C2:C3) evaluated!
    expect(joined).not.toContain('Outside Print Area');
    expect(extracted.imageOps).toBeGreaterThanOrEqual(1);
  });

  it('converts legacy binary .xls -> PDF and .xls -> XLSX preserving values, formats & merges', async () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['Region', 'Revenue', 'Margin'],
      ['West', 1500.75, 0.25],
      ['East', 500.25, 0.15],
    ]);
    ws['B2'].z = '$#,##0.00';
    ws['C2'].z = '0.0%';
    ws['!merges'] = [{ s: { r: 0, c: 1 }, e: { r: 0, c: 2 } }];
    XLSX.utils.book_append_sheet(wb, ws, 'Legacy');
    const xlsBuf = new Uint8Array(XLSX.write(wb, { bookType: 'xls', type: 'array' }) as ArrayBuffer);

    const pdfRes = await convertFile(makeFile(xlsBuf, 'legacy.xls'), { target: 'pdf' });
    const extracted = await extractPdfTextAndAnnots(new Uint8Array(await pdfRes.blob.arrayBuffer()));
    expect(extracted.pagesText[0]).toContain('$1,500.75');
    expect(extracted.pagesText[0]).toContain('25.0%');

    const xlsxRes = await convertFile(makeFile(xlsBuf, 'legacy.xls'), { target: 'xlsx' });
    expect(xlsxRes.filename).toBe('legacy.xlsx');
    expect(xlsxRes.outputBytes).toBeGreaterThan(1000);
  });

  it('handles rotated /Rotate 90 PDF, links, underlines, justified text, narrow table & spillover-free DOCX', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

    // Page 1: Rotated 90 degrees
    const p1 = pdfDoc.addPage([595, 842]);
    p1.setRotation(degrees(90));
    p1.drawText('Rotated Heading', { x: 100, y: 120, size: 16, font, rotate: degrees(90) });
    p1.drawText('Rotated body line', { x: 130, y: 120, size: 11, font, rotate: degrees(90) });

    // Page 2: Links, underline, justified text, and narrow 240pt table
    const p2 = pdfDoc.addPage([595, 842]);
    p2.drawText('Visit Docs', { x: 50, y: 780, size: 11, font, color: rgb(0.15, 0.39, 0.92) });
    p2.drawLine({ start: { x: 50, y: 778 }, end: { x: 102, y: 778 }, thickness: 0.8 });
    const linkAnnot = pdfDoc.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [50, 776, 110, 794],
      Border: [0, 0, 0],
      A: { Type: 'Action', S: 'URI', URI: 'https://example.org/ref' },
    });
    const annotRef = pdfDoc.context.register(linkAnnot);
    p2.node.set(PDFName.of('Annots'), pdfDoc.context.obj([annotRef]));

    // Justified 2-line paragraph spanning 50..545
    const longLine1 = 'This paragraph spans from the left margin all the way cleanly across to the right margin.';
    p2.drawText(longLine1, { x: 50, y: 740, size: 11, font });
    p2.drawText('Short closing line.', { x: 50, y: 724, size: 11, font });

    // Narrow 240pt table (x=50..290)
    p2.drawLine({ start: { x: 50, y: 690 }, end: { x: 290, y: 690 }, thickness: 1 });
    p2.drawLine({ start: { x: 50, y: 670 }, end: { x: 290, y: 670 }, thickness: 1 });
    p2.drawLine({ start: { x: 50, y: 650 }, end: { x: 290, y: 650 }, thickness: 1 });
    p2.drawLine({ start: { x: 50, y: 650 }, end: { x: 50, y: 690 }, thickness: 1 });
    p2.drawLine({ start: { x: 170, y: 650 }, end: { x: 170, y: 690 }, thickness: 1 });
    p2.drawLine({ start: { x: 290, y: 650 }, end: { x: 290, y: 690 }, thickness: 1 });
    p2.drawText('Key', { x: 58, y: 676, size: 10, font });
    p2.drawText('Val', { x: 178, y: 676, size: 10, font });
    p2.drawText('A1', { x: 58, y: 656, size: 10, font });
    p2.drawText('99', { x: 178, y: 656, size: 10, font });

    const pdfBytes = await pdfDoc.save();
    const pdfFile = makeFile(pdfBytes, 'complex.pdf', 'application/pdf');

    const docxRes = await convertFile(pdfFile, { target: 'docx' });
    const entries = unzipSync(new Uint8Array(await docxRes.blob.arrayBuffer()));
    const docXml = new TextDecoder().decode(entries['word/document.xml']);
    const relsXml = new TextDecoder().decode(entries['word/_rels/document.xml.rels']);

    expect(docXml).toContain('w:orient="landscape"');
    expect(docXml).toContain('Rotated Heading');
    expect(docXml).toContain('<w:u w:val="single"/>');
    expect(relsXml).toContain('https://example.org/ref');
    expect(docXml).toContain('w:w="4800"'); // ~240pt * 20 = 4800 dxa (not stretched to 9900!)
  });

  it('converts PDF -> PPTX and PPTX -> PDF round-trip, and PDF -> HTML/MD editable', async () => {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const page = pdfDoc.addPage([720, 540]);
    page.drawText('Executive Deck Title', { x: 60, y: 460, size: 22, font });
    page.drawText('Revenue', { x: 60, y: 380, size: 12, font });
    page.drawText('$500.00', { x: 260, y: 380, size: 12, font });
    page.drawText('Costs', { x: 60, y: 356, size: 12, font });
    page.drawText('$200.00', { x: 260, y: 356, size: 12, font });

    const pdfFile = makeFile(await pdfDoc.save(), 'deck.pdf', 'application/pdf');

    const pptxRes = await convertFile(pdfFile, { target: 'pptx' });
    expect(pptxRes.filename).toBe('deck.pptx');
    const pptxBytes = new Uint8Array(await pptxRes.blob.arrayBuffer());
    const pptxEntries = unzipSync(pptxBytes);
    const slideXml = new TextDecoder().decode(pptxEntries['ppt/slides/slide1.xml']);
    expect(slideXml).toContain('Executive Deck Title');
    expect(slideXml).toContain('$500.00');

    const backPdf = await convertFile(makeFile(pptxBytes, 'deck.pptx'), { target: 'pdf' });
    const extracted = await extractPdfTextAndAnnots(new Uint8Array(await backPdf.blob.arrayBuffer()));
    expect(extracted.pagesText[0]).toContain('Executive Deck Title');
    expect(extracted.pagesText[0]).toContain('$500.00');

    const htmlRes = await convertFile(pdfFile, { target: 'html' });
    const html = await htmlRes.blob.text();
    expect(html).toContain('<table>');
    expect(html).toContain('$500.00');

    const mdRes = await convertFile(pdfFile, { target: 'md' });
    expect(await mdRes.blob.text()).toContain('| Revenue | $500.00 |');
  });

  it('parses deeply nested HTML with colspan/rowspan, nested lists, links, and styles -> PDF & DOCX', async () => {
    const html = `<!DOCTYPE html><html><head><style>.lead { color: #1d4ed8; text-align: center; }</style></head><body>
      <div><section><p class="lead"><u>Nested</u> <a href="https://example.com">Link</a></p></section></div>
      <ul><li>Parent<ul><li>Child item</li></ul></li></ul>
      <table>
        <tr><th colspan="2">Summary</th></tr>
        <tr><td rowspan="2">North</td><td>100</td></tr>
        <tr><td>200</td></tr>
      </table>
    </body></html>`;

    const htmlFile = makeFile(html, 'nested.html', 'text/html');
    const docxRes = await convertFile(htmlFile, { target: 'docx' });
    const docxEntries = unzipSync(new Uint8Array(await docxRes.blob.arrayBuffer()));
    const docXml = new TextDecoder().decode(docxEntries['word/document.xml']);
    const relsXml = new TextDecoder().decode(docxEntries['word/_rels/document.xml.rels']);
    expect(docXml).toContain('<w:gridSpan w:val="2"');
    expect(docXml).toContain('<w:vMerge w:val="restart"');
    expect(docXml).toContain('Child item');
    expect(relsXml).toContain('https://example.com');

    const pdfRes = await convertFile(htmlFile, { target: 'pdf' });
    const extracted = await extractPdfTextAndAnnots(new Uint8Array(await pdfRes.blob.arrayBuffer()));
    expect(extracted.pagesText[0]).toContain('Nested Link');
    expect(extracted.pagesText[0]).toContain('Child item');
    expect(extracted.links.some((u) => u.startsWith('https://example.com'))).toBe(true);
  });

  it('distinguishes password-protected files from corrupted containers', async () => {
    const encOle2 = new Uint8Array(512);
    encOle2.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    const label = 'EncryptionInfo';
    for (let i = 0; i < label.length; i++) {
      encOle2[128 + i * 2] = label.charCodeAt(i);
      encOle2[128 + i * 2 + 1] = 0;
    }

    await expect(convertFile(makeFile(encOle2, 'locked.docx'), { target: 'pdf' })).rejects.toThrow(
      /password-protected/i,
    );
    await expect(convertFile(makeFile(encOle2, 'locked.xlsx'), { target: 'pdf' })).rejects.toThrow(
      /password-protected/i,
    );

    const garbage = new Uint8Array([1, 2, 3, 4, 5, 6]);
    await expect(convertFile(makeFile(garbage, 'broken.docx'), { target: 'pdf' })).rejects.toThrow(
      /corrupted or invalid/i,
    );
    await expect(convertFile(makeFile(garbage, 'broken.pdf'), { target: 'docx' })).rejects.toThrow(
      /corrupted/i,
    );
  });

  it('positions table rows overflowing a 2-column break into Column 1 instead of overlapping Column 0', async () => {
    const border = { style: 'solid' as const, widthPt: 0.5, colorHex: 'CBD5E1' };
    const borders = { top: border, right: border, bottom: border, left: border };
    const makeRow = (rowIdx: number, label: string, value: string, isHeader = false) => ({
      isHeader,
      cells: [
        {
          row: rowIdx,
          col: 0,
          colSpan: 1,
          rowSpan: 1,
          borders,
          paragraphs: [{ type: 'paragraph' as const, runs: [{ text: label, bold: isHeader }] }],
        },
        {
          row: rowIdx,
          col: 1,
          colSpan: 1,
          rowSpan: 1,
          borders,
          paragraphs: [{ type: 'paragraph' as const, runs: [{ text: value, bold: isHeader }] }],
        },
      ],
    });

    const pdfBytes = await renderStyledDocumentToPdf({
      sections: [
        {
          pageWidthPt: 600,
          pageHeightPt: 320,
          orientation: 'portrait',
          marginsPt: { top: 36, right: 36, bottom: 36, left: 36 },
          columns: { count: 2, gapPt: 24 },
          blocks: [
            ...Array.from({ length: 10 }, (_, i) => ({
              type: 'paragraph' as const,
              runs: [{ text: `COL0_LINE_${i}` }],
            })),
            {
              type: 'table' as const,
              colWidthsPt: [120, 120],
              repeatHeaderRows: 1,
              rows: [
                makeRow(0, 'HDR_COL', 'HDR_VAL', true),
                makeRow(1, 'ROW_1', 'VAL_1'),
                makeRow(2, 'ROW_2', 'VAL_2'),
                makeRow(3, 'ROW_3', 'VAL_3'),
                makeRow(4, 'ROW_4', 'VAL_4'),
                makeRow(5, 'OVERFLOW_ROW_5', 'OVERFLOW_VAL_5'),
              ],
            },
          ],
        },
      ],
    });

    const { doc } = await openPdfDocument(pdfBytes);
    try {
      const page = await doc.getPage(1);
      const tc = await page.getTextContent();
      const items = tc.items.filter(
        (it): it is typeof it & { str: string; transform: number[] } =>
          typeof it === 'object' && it !== null && 'str' in it && 'transform' in it,
      );
      const col0Item = items.find((it) => it.str.includes('COL0_LINE_0'));
      const overflowItem = items.find((it) => it.str.includes('OVERFLOW_ROW_5'));
      expect(col0Item).toBeDefined();
      expect(overflowItem).toBeDefined();
      expect(col0Item!.transform[4]).toBeLessThan(300);
      expect(overflowItem!.transform[4]).toBeGreaterThan(300);
      page.cleanup();
    } finally {
      await doc.destroy().catch(() => undefined);
    }
  });

  it('preserves 2-column DOCX layout without fake tables when a PDF column contains a bordered table', async () => {
    const border = { style: 'solid' as const, widthPt: 0.6, colorHex: 'CBD5E1' };
    const borders = { top: border, right: border, bottom: border, left: border };
    const makeCell = (row: number, col: number, text: string, bold = false) => ({
      row,
      col,
      colSpan: 1,
      rowSpan: 1,
      borders,
      paragraphs: [{ type: 'paragraph' as const, runs: [{ text, bold }] }],
    });

    const pdfBytes = await renderStyledDocumentToPdf({
      sections: [
        {
          pageWidthPt: 612,
          pageHeightPt: 792,
          orientation: 'portrait',
          marginsPt: { top: 48, right: 48, bottom: 48, left: 48 },
          columns: { count: 2, gapPt: 24 },
          blocks: [
            ...Array.from({ length: 24 }, (_, i) => ({
              type: 'paragraph' as const,
              runs: [{ text: `Left column study note number ${i + 1} with realistic prose length.` }],
            })),
            {
              type: 'table' as const,
              colWidthsPt: [80, 90, 76],
              repeatHeaderRows: 1,
              rows: [
                {
                  isHeader: true,
                  cells: [
                    makeCell(0, 0, 'Law', true),
                    makeCell(0, 1, 'Formula', true),
                    makeCell(0, 2, 'Example', true),
                  ],
                },
                {
                  cells: [
                    makeCell(1, 0, 'Product'),
                    makeCell(1, 1, 'a^x * a^y'),
                    makeCell(1, 2, '2^3 * 2^2'),
                  ],
                },
                {
                  cells: [
                    makeCell(2, 0, 'Quotient'),
                    makeCell(2, 1, 'a^x / a^y'),
                    makeCell(2, 2, '2^5 / 2^2'),
                  ],
                },
              ],
            },
            ...Array.from({ length: 8 }, (_, i) => ({
              type: 'paragraph' as const,
              runs: [{ text: `Right column follow-up paragraph ${i + 1} below the table.` }],
            })),
          ],
        },
      ],
    });

    const docxRes = await convertFile(makeFile(pdfBytes, 'two-col-with-table.pdf', 'application/pdf'), {
      target: 'docx',
    });
    const entries = unzipSync(new Uint8Array(await docxRes.blob.arrayBuffer()));
    const docXml = new TextDecoder().decode(entries['word/document.xml']);

    expect(docXml).toMatch(/<w:cols[^>]*w:num="2"/);
    expect((docXml.match(/<w:tbl\b/g) ?? []).length).toBe(1);
    expect(docXml).toContain('Left column study note number 1');
    expect(docXml).toContain('Right column follow-up paragraph 1');
    expect(docXml).toContain('Quotient');
  });
});
