import { unzipSync } from 'fflate';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  StandardFonts,
  concatTransformationMatrix,
  drawObject,
  popGraphicsState,
  pushGraphicsState,
} from 'pdf-lib';
import UPNG from 'upng-js';
import { describe, expect, it } from 'vitest';
import readXlsxFile from 'read-excel-file/universal-single-thread';
import {
  convertBatch,
  convertFile,
  convertImagesToPdf,
  getCommonTargetFormats,
  validateHtmlOrUrlInput,
} from './index';
import { parseHtmlToStyledDocument } from './html-document-parser';
import { imagesToPdf } from './images-to-pdf';
import { readSpreadsheetWorkbook, workbookToStyledDocument } from './ooxml-spreadsheet-reader';
import { pdfToImages } from './pdf-images';
import { pdfToEditableXlsx } from './pdf-layout-xlsx';
import { pdfToPdfA } from './pdf-pdfa';
import { writeXlsxBytes } from './tabular';
import { prepareHtmlForContainer } from './visual-render';

// Valid 1x1 white baseline JPEG (SOF0, 1x1, 8-bit)
const TINY_JPEG_BYTES = Uint8Array.from(
  Buffer.from(
    '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=',
    'base64',
  ),
);

function makeFile(content: string | Uint8Array, name: string, type = ''): File {
  if (typeof content === 'string') {
    return new File([content], name, { type });
  }
  const copy = new Uint8Array(content.byteLength);
  copy.set(content);
  return new File([copy.buffer], name, { type });
}

function makePngBytes(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number] = () => [200, 210, 220, 255],
): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = fill(x, y);
      const idx = (y * width + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = a;
    }
  }
  return new Uint8Array(UPNG.encode([rgba.buffer], width, height, 0));
}

function isPngMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  );
}

function isZipMagic(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

describe('Images → PDF (imagesToPdf / convertImagesToPdf / convertFile)', () => {
  it('merges PNG + JPG with fit/a4/letter, portrait/landscape, and margin options', async () => {
    const widePng = makePngBytes(120, 60, (x) => (x < 30 ? [20, 20, 20, 255] : [245, 245, 245, 255]));
    const pngFile = makeFile(widePng, 'scan.png', 'image/png');
    const jpgFile = makeFile(TINY_JPEG_BYTES, 'photo.jpg', 'image/jpeg');

    const fitRes = await convertImagesToPdf([pngFile, jpgFile], {
      imageToPdf: { pageSize: 'fit', pageOrientation: 'auto', margin: 'none', mergeIntoSinglePdf: true },
    });
    expect(fitRes.filename).toBe('images.pdf');
    const fitDoc = await PDFDocument.load(await fitRes.blob.arrayBuffer());
    expect(fitDoc.getPageCount()).toBe(2);
    expect(fitDoc.getPage(0).getSize().width).toBeCloseTo(120, 1);
    expect(fitDoc.getPage(0).getSize().height).toBeCloseTo(60, 1);

    const a4Portrait = await imagesToPdf([pngFile, jpgFile], {
      imageToPdf: { pageSize: 'a4', pageOrientation: 'portrait', margin: 'small' },
    });
    const a4Doc = await PDFDocument.load(await a4Portrait.blob.arrayBuffer());
    expect(a4Doc.getPageCount()).toBe(2);
    expect(a4Doc.getPage(0).getSize().width).toBeCloseTo(595.28, 1);
    expect(a4Doc.getPage(0).getSize().height).toBeCloseTo(841.89, 1);

    const letterLandscape = await imagesToPdf([pngFile], {
      imageToPdf: { pageSize: 'letter', pageOrientation: 'landscape', margin: 'big' },
    });
    expect(letterLandscape.filename).toBe('scan.pdf');
    const letterDoc = await PDFDocument.load(await letterLandscape.blob.arrayBuffer());
    expect(letterDoc.getPage(0).getSize().width).toBeCloseTo(792, 1);
    expect(letterDoc.getPage(0).getSize().height).toBeCloseTo(612, 1);
  });

  it('outputs separate deduplicated PDFs in a ZIP when mergeIntoSinglePdf is false', async () => {
    const png1 = makeFile(makePngBytes(40, 40), 'page.png', 'image/png');
    const png2 = makeFile(makePngBytes(50, 30), 'page.png', 'image/png');

    const res = await convertBatch([png1, png2], {
      target: 'pdf',
      imageToPdf: { mergeIntoSinglePdf: false, pageSize: 'a4', margin: 'small' },
    });
    expect(res.filename).toBe('page-pdfs.zip');
    const zipBytes = new Uint8Array(await res.blob.arrayBuffer());
    expect(isZipMagic(zipBytes)).toBe(true);

    const entries = unzipSync(zipBytes);
    expect(Object.keys(entries).sort()).toEqual(['page (1).pdf', 'page.pdf']);
    for (const pdfBytes of Object.values(entries)) {
      const doc = await PDFDocument.load(pdfBytes);
      expect(doc.getPageCount()).toBe(1);
    }
  });

  it('applies document and bw scan filters to PNG in Node via convertFile', async () => {
    const docPng = makePngBytes(40, 40, (x) => (x < 10 ? [15, 25, 40, 255] : [235, 235, 230, 255]));
    const docFile = makeFile(docPng, 'receipt.png', 'image/png');

    for (const scanFilter of ['document', 'bw'] as const) {
      const res = await convertFile(docFile, {
        target: 'pdf',
        imageToPdf: { scanFilter, pageSize: 'a4', margin: 'none' },
      });
      expect(res.filename).toBe('receipt.pdf');
      const pdfDoc = await PDFDocument.load(await res.blob.arrayBuffer());
      expect(pdfDoc.getPageCount()).toBe(1);
    }
  });

  it('rejects 0-byte and corrupted image files', async () => {
    await expect(convertFile(makeFile(new Uint8Array(0), 'empty.png', 'image/png'), { target: 'pdf' }))
      .rejects.toThrow(/empty \(0 bytes\)/i);

    await expect(
      convertFile(makeFile(new Uint8Array([1, 2, 3, 4, 5]), 'bad.png', 'image/png'), { target: 'pdf' }),
    ).rejects.toThrow(/corrupted or cannot be decoded/i);

    await expect(
      imagesToPdf([makeFile(new Uint8Array([9, 8, 7]), 'bad.jpg', 'image/jpeg')]),
    ).rejects.toThrow(/corrupted or cannot be decoded/i);
  });
});

describe('PDF → PDF/A (pdfToPdfA / convertFile target pdfa)', () => {
  async function buildPdfWithScriptsAttachmentAndAnnot(): Promise<ArrayBuffer> {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([595, 842]);
    page.drawText('Archival Document', { x: 50, y: 760, size: 16, font });

    // Attach an embedded file + /AF
    await doc.attach(new TextEncoder().encode('attachment body'), 'notes.txt', {
      mimeType: 'text/plain',
      description: 'Sample attachment',
    });

    // Add forbidden /JS, /JavaScript, /AA, JS /OpenAction, and /RichMedia annotation
    const jsActionRef = doc.context.register(
      doc.context.obj({ S: 'JavaScript', JS: 'app.alert("hi")' }),
    );
    doc.catalog.set(PDFName.of('JS'), jsActionRef);
    doc.catalog.set(PDFName.of('JavaScript'), jsActionRef);
    doc.catalog.set(PDFName.of('AA'), doc.context.obj({ WC: jsActionRef }));
    doc.catalog.set(PDFName.of('OpenAction'), jsActionRef);

    const richAnnot = doc.context.register(
      doc.context.obj({
        Type: 'Annot',
        Subtype: 'RichMedia',
        Rect: [50, 50, 150, 100],
      }),
    );
    const annots = PDFArray.withContext(doc.context);
    annots.push(richAnnot);
    page.node.set(PDFName.of('Annots'), annots);

    const bytes = await doc.save({ useObjectStreams: false });
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer;
  }

  it('produces valid PDF/A-1b, 2b, and 3b with XMP, OutputIntent, trailer ID, and level rules', async () => {
    const inputBuf = await buildPdfWithScriptsAttachmentAndAnnot();

    for (const level of ['1b', '2b', '3b'] as const) {
      const res = await convertFile(makeFile(new Uint8Array(inputBuf), 'contract.pdf', 'application/pdf'), {
        target: 'pdfa',
        pdfToPdfA: { level, mode: 'preserve' },
      });
      expect(res.filename).toBe(`contract-pdfa-${level}.pdf`);

      const outBytes = new Uint8Array(await res.blob.arrayBuffer());
      const rawText = new TextDecoder('latin1').decode(outBytes);
      const part = level === '1b' ? '1' : level === '2b' ? '2' : '3';

      expect(rawText).toContain(`<pdfaid:part>${part}</pdfaid:part>`);
      expect(rawText).toContain('<pdfaid:conformance>B</pdfaid:conformance>');

      if (level === '1b') {
        expect(rawText).not.toContain('/Type /ObjStm');
      }

      const loaded = await PDFDocument.load(outBytes);
      expect(loaded.getPageCount()).toBe(1);

      const { catalog, context } = loaded;
      expect(catalog.has(PDFName.of('JS'))).toBe(false);
      expect(catalog.has(PDFName.of('JavaScript'))).toBe(false);
      expect(catalog.has(PDFName.of('AA'))).toBe(false);
      expect(catalog.has(PDFName.of('OpenAction'))).toBe(false);

      const outputIntents = context.lookupMaybe(catalog.get(PDFName.of('OutputIntents')), PDFArray);
      expect(outputIntents).toBeDefined();
      expect(outputIntents!.size()).toBeGreaterThanOrEqual(1);
      const firstIntent = context.lookupMaybe(outputIntents!.get(0), PDFDict);
      expect(firstIntent?.get(PDFName.of('S'))).toBe(PDFName.of('GTS_PDFA1'));

      const metadataStream = context.lookup(catalog.get(PDFName.of('Metadata')));
      expect(metadataStream).toBeInstanceOf(PDFRawStream);

      expect(context.trailerInfo.ID).toBeInstanceOf(PDFArray);
      expect((context.trailerInfo.ID as PDFArray).size()).toBeGreaterThanOrEqual(2);

      // Multimedia annotation stripped
      const page0Annots = loaded.getPage(0).node.get(PDFName.of('Annots'));
      expect(page0Annots).toBeUndefined();

      // Attachment rules: 1b/2b strip EmbeddedFiles + AF; 3b preserves them
      const namesDict = context.lookupMaybe(catalog.get(PDFName.of('Names')), PDFDict);
      if (level === '3b') {
        expect(namesDict?.has(PDFName.of('EmbeddedFiles'))).toBe(true);
      } else {
        expect(namesDict?.has(PDFName.of('EmbeddedFiles')) ?? false).toBe(false);
        expect(catalog.has(PDFName.of('AF'))).toBe(false);
      }
    }
  });

  it('rejects 0-byte, corrupted, and encrypted PDFs cleanly', async () => {
    await expect(pdfToPdfA(new ArrayBuffer(0), 'empty.pdf')).rejects.toThrow(/empty \(0 bytes\)/i);

    await expect(
      pdfToPdfA(new Uint8Array([1, 2, 3, 4, 5]).buffer, 'corrupt.pdf'),
    ).rejects.toThrow(/corrupted/i);

    // Construct a minimal PDF with /Encrypt in trailer to trigger EncryptedPDFError
    const plain = await PDFDocument.create();
    plain.addPage();
    plain.context.trailerInfo.Encrypt = plain.context.obj({
      Filter: 'Standard',
      V: 2,
      R: 3,
      O: '0'.repeat(32),
      U: '0'.repeat(32),
      P: -4,
    });
    const encryptedBytes = await plain.save({ useObjectStreams: false });
    const encCopy = new Uint8Array(encryptedBytes.byteLength);
    encCopy.set(encryptedBytes);

    await expect(pdfToPdfA(encCopy.buffer, 'locked.pdf')).rejects.toThrow(/password-protected/i);
  });
});

describe('PDF → Images (pdfToImages extract-images mode)', () => {
  it('extracts >16 embedded RGB/grayscale images including a full-page raster without caps', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);

    // 1 full-page (100% coverage) RGB PNG
    const fullPagePng = makePngBytes(64, 64, () => [240, 120, 60, 255]);
    const fullImg = await doc.embedPng(fullPagePng);
    page.drawImage(fullImg, { x: 0, y: 0, width: 595, height: 842 });

    // 16 additional RGB PNGs + 1 genuine 1-channel DeviceGray image -> total 18 (> 16 cap)
    const smallPng = makePngBytes(24, 24, (x) => (x < 12 ? [30, 30, 30, 255] : [210, 210, 210, 255]));
    const smallImg = await doc.embedPng(smallPng);
    for (let i = 0; i < 16; i++) {
      page.drawImage(smallImg, {
        x: 20 + (i % 5) * 90,
        y: 60 + Math.floor(i / 5) * 90,
        width: 48,
        height: 48,
      });
    }
    const grayPixels = new Uint8Array(16 * 16).fill(140);
    const grayStream = doc.context.flateStream(grayPixels, {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 16,
      Height: 16,
      ColorSpace: 'DeviceGray',
      BitsPerComponent: 8,
    });
    const grayRef = doc.context.register(grayStream);
    page.node.setXObject(PDFName.of('GrayImg'), grayRef);
    const { pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = await import('pdf-lib');
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(48, 0, 0, 48, 380, 330),
      drawObject('GrayImg'),
      popGraphicsState(),
    );

    const pdfBytes = await doc.save();
    const res = await pdfToImages(makeFile(pdfBytes, 'gallery.pdf', 'application/pdf'), 'png', {
      mode: 'extract-images',
    });
    expect(res.filename).toBe('gallery-images.zip');
    expect(res.engineLabel).toContain('18 images');

    const entries = unzipSync(new Uint8Array(await res.blob.arrayBuffer()));
    const names = Object.keys(entries);
    expect(names).toHaveLength(18);
    for (const imgBytes of Object.values(entries)) {
      expect(isPngMagic(imgBytes)).toBe(true);
    }
  });

  it('extracts a single embedded image directly without zipping', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([400, 400]);
    const embedded = await doc.embedPng(makePngBytes(32, 32));
    page.drawImage(embedded, { x: 40, y: 40, width: 120, height: 120 });

    const res = await convertFile(makeFile(await doc.save(), 'single-pic.pdf', 'application/pdf'), {
      target: 'png',
      pdfToImage: { mode: 'extract-images' },
    });
    expect(res.filename).toBe('single-pic-image-1.png');
    expect(isPngMagic(new Uint8Array(await res.blob.arrayBuffer()))).toBe(true);
  });

  it('throws actionable error when PDF has 0 embedded raster images', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([400, 400]);
    page.drawText('Vector text only, no raster images', { x: 40, y: 320, size: 12, font });

    await expect(
      pdfToImages(makeFile(await doc.save(), 'text-only.pdf', 'application/pdf'), 'png', {
        mode: 'extract-images',
      }),
    ).rejects.toThrow("No embedded raster images were found in this PDF. Try 'Pages to Images' mode instead.");
  });
});

describe('PDF → Excel (pdfToEditableXlsx sheet modes)', () => {
  async function buildTwoPageDifferentTablesPdf(): Promise<ArrayBuffer> {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);

    const p1 = doc.addPage([595, 842]);
    p1.drawText('Item', { x: 50, y: 740, size: 11, font });
    p1.drawText('Qty', { x: 260, y: 740, size: 11, font });
    p1.drawText('Pen', { x: 50, y: 716, size: 11, font });
    p1.drawText('4', { x: 260, y: 716, size: 11, font });

    const p2 = doc.addPage([595, 842]);
    p2.drawText('Region', { x: 50, y: 740, size: 11, font });
    p2.drawText('Q1', { x: 220, y: 740, size: 11, font });
    p2.drawText('Q2', { x: 380, y: 740, size: 11, font });
    p2.drawText('West', { x: 50, y: 716, size: 11, font });
    p2.drawText('100', { x: 220, y: 716, size: 11, font });
    p2.drawText('200', { x: 380, y: 716, size: 11, font });

    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer;
  }

  it('supports single-sheet merging and per-page sheet splitting', async () => {
    const buf = await buildTwoPageDifferentTablesPdf();

    const singleBytes = await pdfToEditableXlsx(buf.slice(0), { excelSheetMode: 'single' });
    const singleSheets = await readXlsxFile(singleBytes.buffer as ArrayBuffer);
    expect(singleSheets).toHaveLength(1);
    expect(singleSheets[0].sheet).toBe('Sheet1');
    const flatSingle = singleSheets[0].data.flat().map(String);
    expect(flatSingle).toContain('Item');
    expect(flatSingle).toContain('West');

    const perPageBytes = await pdfToEditableXlsx(buf.slice(0), { excelSheetMode: 'per-page' });
    const perPageSheets = await readXlsxFile(perPageBytes.buffer as ArrayBuffer);
    expect(perPageSheets).toHaveLength(2);
    expect(perPageSheets.map((s) => s.sheet)).toEqual(['Page 1', 'Page 2']);
    expect(perPageSheets[0].data.flat().map(String)).toContain('Pen');
    expect(perPageSheets[1].data.flat().map(String)).toContain('West');
  });
});

describe('HTML → PDF (parseHtmlToStyledDocument, validateHtmlOrUrlInput, prepareHtmlForContainer)', () => {
  it('honors pageSize, pageOrientation, margin, viewport, mediaMode, and oneLongPage', () => {
    const html = `<!DOCTYPE html><html><head><style>
      @media print { .note { color: #dc2626; } }
      @media screen { .note { color: #2563eb; } }
    </style></head><body>
      <p class="note">Media check</p>
      <table><tr><th style="width:200px">A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>
    </body></html>`;

    const a3Print = parseHtmlToStyledDocument(html, {
      htmlToPdf: {
        pageSize: 'a3',
        pageOrientation: 'landscape',
        margin: 'none',
        viewport: 'desktop-hd',
        mediaMode: 'print',
        oneLongPage: false,
      },
    });
    expect(a3Print.sections[0].pageWidthPt).toBeCloseTo(1190.55, 1);
    expect(a3Print.sections[0].pageHeightPt).toBeCloseTo(841.89, 1);
    expect(a3Print.sections[0].marginsPt).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    const firstParaPrint = a3Print.sections[0].blocks.find((b) => b.type === 'paragraph');
    expect(firstParaPrint?.type === 'paragraph' && firstParaPrint.runs[0].colorHex).toBe('DC2626');

    const a5LongMobile = parseHtmlToStyledDocument(html, {
      htmlToPdf: {
        pageSize: 'a5',
        pageOrientation: 'portrait',
        margin: 'big',
        viewport: 'mobile',
        mediaMode: 'screen',
        oneLongPage: true,
      },
    });
    expect(a5LongMobile.sections[0].pageWidthPt).toBeCloseTo(419.53, 1);
    expect(a5LongMobile.sections[0].pageHeightPt).toBe(14400);
    expect(a5LongMobile.sections[0].marginsPt).toEqual({ top: 48, right: 48, bottom: 48, left: 48 });
    const firstParaScreen = a5LongMobile.sections[0].blocks.find((b) => b.type === 'paragraph');
    expect(firstParaScreen?.type === 'paragraph' && firstParaScreen.runs[0].colorHex).toBe('2563EB');

    const letterDoc = parseHtmlToStyledDocument(html, {
      htmlToPdf: { pageSize: 'letter', pageOrientation: 'portrait', margin: 'small' },
    });
    expect(letterDoc.sections[0].pageWidthPt).toBe(612);
    expect(letterDoc.sections[0].pageHeightPt).toBe(792);
    expect(letterDoc.sections[0].marginsPt).toEqual({ top: 20, right: 20, bottom: 20, left: 20 });
  });

  it('rejects empty inputs and explicit/bare URLs under R3 while accepting valid HTML', () => {
    for (const bad of ['', '   ', 'https://example.com', 'http://example.com/a', '//example.com', 'www.example.com', 'example.com/page']) {
      expect(() => validateHtmlOrUrlInput(bad)).toThrow();
    }
    expect(() => validateHtmlOrUrlInput('https://example.com')).toThrow(/CORS|zero server uploads/i);
    expect(validateHtmlOrUrlInput('<h1>Local</h1>')).toEqual({ kind: 'html', html: '<h1>Local</h1>' });
  });

  it('strips external http(s) and // resources in prepareHtmlForContainer while keeping data: and <a href>', () => {
    const dirtyHtml = `<!DOCTYPE html><html><head>
      <link rel="stylesheet" href="https://leak.invalid/app.css" />
      <script src="https://leak.invalid/evil.js"></script>
      <style>
        @import url("https://leak.invalid/font.css");
        .hero { background-image: url("https://leak.invalid/bg.png"); }
        .local { background-image: url("data:image/png;base64,AA=="); }
      </style>
    </head><body>
      <img src="https://leak.invalid/pixel.png" srcset="https://leak.invalid/a.png 1x, data:image/png;base64,AA== 2x" />
      <img src="data:image/png;base64,AA==" onclick="fetch('https://leak.invalid')" />
      <a href="https://example.com/docs">Docs</a>
    </body></html>`;

    const prepared = prepareHtmlForContainer(dirtyHtml, { mediaMode: 'screen', viewportPx: 1280 });
    expect(prepared.styles).not.toContain('https://leak.invalid');
    expect(prepared.styles).toContain('data:image/png;base64,AA==');
    expect(prepared.bodyHtml).not.toContain('leak.invalid');
    expect(prepared.bodyHtml).not.toContain('<script');
    expect(prepared.bodyHtml).not.toContain('onclick');
    expect(prepared.bodyHtml).toContain('data:image/png;base64,AA==');
    expect(prepared.bodyHtml).toContain('href="https://example.com/docs"');
  });
});

describe('Excel → PDF layout overrides', () => {
  it('honors excelPageOrientation and excelFitToWidth in workbookToStyledDocument and convertFile', async () => {
    const xlsxBytes = await writeXlsxBytes([
      {
        name: 'Metrics',
        rows: [
          ['Col1', 'Col2', 'Col3'],
          ['A', 'B', 'C'],
        ],
      },
    ]);

    const copy = new Uint8Array(xlsxBytes.byteLength);
    copy.set(xlsxBytes);
    const wb = await readSpreadsheetWorkbook(copy.buffer, {
      formatHint: 'xlsx',
      pageOrientation: 'landscape',
      fitToWidth: false,
    });
    const styled = workbookToStyledDocument(wb, {
      pageOrientation: 'landscape',
      fitToWidth: false,
    });
    expect(styled.sections[0].orientation).toBe('landscape');
    expect(styled.sections[0].pageWidthPt).toBeCloseTo(841.89, 1);
    const tbl = styled.sections[0].blocks.find((b) => b.type === 'table');
    expect(tbl?.type === 'table' && tbl.fitToPageWidth).toBe('auto');

    const pdfRes = await convertFile(makeFile(xlsxBytes, 'metrics.xlsx'), {
      target: 'pdf',
      excelPageOrientation: 'portrait',
      excelFitToWidth: true,
    });
    const pdfDoc = await PDFDocument.load(await pdfRes.blob.arrayBuffer());
    expect(pdfDoc.getPageCount()).toBe(1);
    expect(pdfDoc.getPage(0).getSize().height).toBeGreaterThan(pdfDoc.getPage(0).getSize().width);
  });
});

describe('Batch conversions, format compatibility, and edge errors', () => {
  it('batches multiple HTML files with colliding names into a deduplicated ZIP', async () => {
    const f1 = makeFile('<h1>First</h1>', 'doc.html', 'text/html');
    const f2 = makeFile('<h1>Second</h1>', 'doc.html', 'text/html');

    const res = await convertBatch([f1, f2], { target: 'pdf' });
    expect(res.filename).toBe('converted-pdf.zip');
    const entries = unzipSync(new Uint8Array(await res.blob.arrayBuffer()));
    expect(Object.keys(entries).sort()).toEqual(['doc (1).pdf', 'doc.pdf']);

    for (const pdfBytes of Object.values(entries)) {
      const pdfDoc = await PDFDocument.load(pdfBytes);
      expect(pdfDoc.getPageCount()).toBe(1);
    }
  });

  it('rejects empty batch, incompatible multi-file selection, legacy .doc/.ppt, and corrupt ZIPs', async () => {
    await expect(convertBatch([], { target: 'pdf' })).rejects.toThrow(/Select at least one file/i);

    const incompatible = [
      { name: 'clip.mp4', type: 'video/mp4' },
      { name: 'doc.pdf', type: 'application/pdf' },
    ];
    expect(getCommonTargetFormats(incompatible)).toEqual([]);

    await expect(
      convertBatch(
        [makeFile('v', 'clip.mp4', 'video/mp4'), makeFile('%PDF-1.4', 'doc.pdf', 'application/pdf')],
        { target: 'pdf' },
      ),
    ).rejects.toThrow(/do not share a compatible target format/i);

    await expect(convertFile(makeFile(new Uint8Array(0), 'empty.txt', 'text/plain'), { target: 'pdf' }))
      .rejects.toThrow(/empty \(0 bytes\)/i);

    await expect(convertFile(makeFile('legacy', 'old.doc'), { target: 'pdf' })).rejects.toThrow(
      /Unsupported file format/i,
    );
    await expect(convertFile(makeFile('legacy', 'old.ppt'), { target: 'pdf' })).rejects.toThrow(
      /Unsupported file format/i,
    );
    await expect(
      convertFile(makeFile(new Uint8Array([0x50, 0x4b, 0xff, 0x00]), 'broken.xlsx'), { target: 'pdf' }),
    ).rejects.toThrow(/corrupted or invalid/i);
  });

  it('regression: pdfToPdfA preserves non-JS destination array /OpenAction without throwing', async () => {
    const doc = await PDFDocument.create();
    const p1 = doc.addPage([400, 400]);
    const p2 = doc.addPage([400, 400]);
    doc.catalog.set(PDFName.of('OpenAction'), doc.context.obj([p2.ref, PDFName.of('Fit')]));
    p1.drawText('Page 1', { x: 20, y: 360, size: 12 });

    const inBytes = await doc.save({ useObjectStreams: false });
    const res = await pdfToPdfA(inBytes.slice().buffer, 'goto-openaction.pdf', {
      level: '2b',
      mode: 'preserve',
    });
    const loaded = await PDFDocument.load(new Uint8Array(await res.blob.arrayBuffer()));
    expect(loaded.getPageCount()).toBe(2);
    expect(loaded.catalog.has(PDFName.of('OpenAction'))).toBe(true);
  });

  it('regression: prepareHtmlForContainer strips <style> inside <body> and entity-encoded/quoted-> external URLs', () => {
    const bodyStyleHtml = `<!DOCTYPE html><html><body>
      <style>@import "//leak.invalid/in-body.css"; .x { background: url("https://leak.invalid/in-body.png"); }</style>
      <img src="&#104;ttps://leak.invalid/entity.png" />
      <img src="&#x2f;&#x2f;leak.invalid/proto.png" />
      <div style="background: url(&quot;https://leak.invalid/style-entity.png&quot;)">x</div>
      <img title="1 > 0" src="https://leak.invalid/gt-attr.png" />
    </body></html>`;

    const prepared = prepareHtmlForContainer(bodyStyleHtml, { mediaMode: 'screen', viewportPx: 1280 });
    expect(prepared.styles).not.toContain('leak.invalid');
    expect(prepared.bodyHtml).not.toContain('leak.invalid');
  });

  it('regression: pdfToImages extract-images keeps rotated >=8pt images (e.g. 44deg 60x60pt)', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([500, 500]);
    const rotPng = await doc.embedPng(makePngBytes(16, 16, () => [0, 200, 50, 255]));
    page.node.setXObject(PDFName.of('Rot44'), rotPng.ref);

    const rad44 = (44 * Math.PI) / 180;
    const c44 = Math.cos(rad44) * 60;
    const s44 = Math.sin(rad44) * 60;
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(c44, s44, -s44, c44, 200, 200),
      drawObject('Rot44'),
      popGraphicsState(),
    );

    const res = await pdfToImages(makeFile(await doc.save(), 'rotated.pdf', 'application/pdf'), 'png', {
      mode: 'extract-images',
    });
    expect(res.filename).toBe('rotated-image-1.png');
    expect(isPngMagic(new Uint8Array(await res.blob.arrayBuffer()))).toBe(true);
  });

  it('regression: convertFile and convertBatch emit monotonically non-decreasing progress (0..1)', async () => {
    const f1 = makeFile('<h1>One</h1>', 'one.html', 'text/html');
    const f2 = makeFile('<h1>Two</h1>', 'two.html', 'text/html');

    const singleProgress: number[] = [];
    await convertFile(f1, { target: 'pdf', onProgress: (p) => singleProgress.push(p) });
    for (let i = 1; i < singleProgress.length; i++) {
      expect(singleProgress[i]).toBeGreaterThanOrEqual(singleProgress[i - 1]);
    }
    expect(singleProgress[singleProgress.length - 1]).toBe(1);

    const batchProgress: number[] = [];
    await convertBatch([f1, f2], { target: 'pdf', onProgress: (p) => batchProgress.push(p) });
    for (let i = 1; i < batchProgress.length; i++) {
      expect(batchProgress[i]).toBeGreaterThanOrEqual(batchProgress[i - 1]);
    }
    expect(batchProgress[batchProgress.length - 1]).toBe(1);
  });
});
