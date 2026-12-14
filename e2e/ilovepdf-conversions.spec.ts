import fs from 'node:fs';
import { unzipSync } from 'fflate';
import mammoth from 'mammoth';
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import UPNG from 'upng-js';

async function makeJpegBuffer(page: Page, width = 48, height = 32): Promise<Buffer> {
  const bytes = await page.evaluate(
    async ({ w, h }) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#1d4ed8';
      ctx.fillRect(4, 4, w / 2, h / 2);
      const blob = await new Promise<Blob>((resolve) =>
        c.toBlob((b) => resolve(b!), 'image/jpeg', 0.9),
      );
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    },
    { w: width, h: height },
  );
  return Buffer.from(bytes);
}

function makePngBuffer(width = 32, height = 32): Buffer {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const dark = x < width / 3 && y < height / 2;
      rgba[idx] = dark ? 25 : 240;
      rgba[idx + 1] = dark ? 35 : 240;
      rgba[idx + 2] = dark ? 45 : 240;
      rgba[idx + 3] = 255;
    }
  }
  return Buffer.from(UPNG.encode([rgba.buffer], width, height, 0));
}

function attachGuards(page: Page) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const externalRequests: string[] = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('request', (req) => {
    const url = req.url();
    if (
      !url.startsWith('http://localhost:3000') &&
      !url.startsWith('http://127.0.0.1:3000') &&
      !url.startsWith('data:') &&
      !url.startsWith('blob:')
    ) {
      externalRequests.push(url);
    }
  });

  return { pageErrors, consoleErrors, externalRequests };
}

test('multi-image JPG/PNG -> PDF with reordering, layout options, scan filter, and merge vs ZIP', async ({
  page,
}) => {
  const guards = attachGuards(page);
  const pngBuf = makePngBuffer(64, 48);

  await page.goto('/tools/file-converter');
  const jpgBuf = await makeJpegBuffer(page, 48, 32);

  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles([
    { name: 'first.png', mimeType: 'image/png', buffer: pngBuf },
    { name: 'second.jpg', mimeType: 'image/jpeg', buffer: jpgBuf },
  ]);

  await expect(page.getByText('Queued files (2)')).toBeVisible();

  // Reorder down then back up
  const queueItems = page.locator('li').filter({
    has: page.getByRole('button', { name: /^Remove / }),
  });
  await expect(queueItems.nth(0)).toContainText('first.png');
  await expect(queueItems.nth(1)).toContainText('second.jpg');

  await page.getByRole('button', { name: 'Move first.png down' }).click();
  await expect(queueItems.nth(0)).toContainText('second.jpg');
  await expect(queueItems.nth(1)).toContainText('first.png');

  await page.getByRole('button', { name: 'Move first.png up' }).click();
  await expect(queueItems.nth(0)).toContainText('first.png');
  await expect(queueItems.nth(1)).toContainText('second.jpg');

  // Configure A4 Landscape Small margin + Document scan filter
  await page.getByLabel('Page size').selectOption('a4');
  await page.getByLabel('Orientation').selectOption('landscape');
  await page.getByLabel('Margin').selectOption('small');
  await page.getByLabel('Scan enhancement').selectOption('document');
  await expect(page.getByRole('button', { name: 'Merge into single PDF' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.getByRole('button', { name: /Convert to PDF \(2 files\)/i }).click();
  const downloadLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(downloadLink).toBeVisible({ timeout: 15000 });

  const [mergedDl] = await Promise.all([page.waitForEvent('download'), downloadLink.click()]);
  expect(mergedDl.suggestedFilename()).toBe('images.pdf');
  const mergedBytes = fs.readFileSync((await mergedDl.path())!);
  expect(mergedBytes.subarray(0, 4).toString('ascii')).toBe('%PDF');
  const mergedDoc = await PDFDocument.load(mergedBytes);
  expect(mergedDoc.getPageCount()).toBe(2);
  expect(mergedDoc.getPage(0).getSize().width).toBeCloseTo(841.89, 1);
  expect(mergedDoc.getPage(0).getSize().height).toBeCloseTo(595.28, 1);

  // Separate PDFs (ZIP) mode
  await page.getByRole('button', { name: /Process another/i }).click();
  await page.locator('input[type="file"]').first().setInputFiles([
    { name: 'first.png', mimeType: 'image/png', buffer: pngBuf },
    { name: 'second.jpg', mimeType: 'image/jpeg', buffer: jpgBuf },
  ]);
  await page.getByRole('button', { name: 'Separate PDFs (ZIP)' }).click();
  await page.getByRole('button', { name: /Convert to PDF \(2 files\)/i }).click();

  const zipLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(zipLink).toBeVisible({ timeout: 15000 });
  const [zipDl] = await Promise.all([page.waitForEvent('download'), zipLink.click()]);
  expect(zipDl.suggestedFilename()).toBe('first-pdfs.zip');
  const zipBytes = new Uint8Array(fs.readFileSync((await zipDl.path())!));
  expect(zipBytes[0]).toBe(0x50);
  expect(zipBytes[1]).toBe(0x4b);
  const entries = unzipSync(zipBytes);
  expect(Object.keys(entries).sort()).toEqual(['first.pdf', 'second.pdf']);
  for (const pdfBytes of Object.values(entries)) {
    expect((await PDFDocument.load(pdfBytes)).getPageCount()).toBe(1);
  }

  expect(guards.pageErrors).toEqual([]);
  expect(guards.consoleErrors).toEqual([]);
  expect(guards.externalRequests).toEqual([]);
});

test('HTML paste -> PDF with R3 URL guard, oneLongPage/viewport/margin, and zero external requests', async ({
  page,
}) => {
  const guards = attachGuards(page);

  await page.goto('/tools/file-converter');
  await page.getByRole('button', { name: /Paste HTML \/ URL/i }).click();

  const textarea = page.getByLabel(/HTML Source or Webpage URL/i);
  await textarea.fill('https://example.com');
  await page.getByRole('button', { name: /Load HTML for PDF/i }).click();
  await expect(page.getByText(/CORS rules \(zero server uploads\)/i)).toBeVisible();
  expect(guards.externalRequests).toEqual([]);

  const htmlWithExternalTrackers = `<!DOCTYPE html>
<html>
  <head>
    <link rel="stylesheet" href="https://leak.invalid/styles.css" />
    <script src="https://leak.invalid/tracker.js"></script>
    <style>
      @import url("https://leak.invalid/font.css");
      body { font-family: sans-serif; background: #ffffff; }
      h1 { color: #1d4ed8; }
      .card { height: 700px; border: 2px solid #0f172a; padding: 16px; margin-bottom: 24px; }
    </style>
  </head>
  <body>
    <h1>Browser-Local HTML</h1>
    <img src="https://leak.invalid/pixel.png" alt="external" />
    <div class="card">Tall block 1</div>
    <div class="card">Tall block 2</div>
    <div class="card">Tall block 3</div>
  </body>
</html>`;

  await textarea.fill(htmlWithExternalTrackers);
  await page.getByRole('button', { name: /Load HTML for PDF/i }).click();

  await expect(page.getByText('webpage.html')).toBeVisible();
  await page.getByRole('button', { name: /Visual Page Snapshot/i }).click();
  await page.getByLabel('Viewport width').selectOption('mobile');
  await page.getByLabel('Margins').selectOption('none');
  await page.getByLabel(/One long page/i).check();

  await page.getByRole('button', { name: /Convert to PDF/i }).click();
  const dlLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(dlLink).toBeVisible({ timeout: 20000 });

  const [dl] = await Promise.all([page.waitForEvent('download'), dlLink.click()]);
  expect(dl.suggestedFilename()).toBe('webpage.pdf');
  const pdfBytes = fs.readFileSync((await dl.path())!);
  expect(pdfBytes.subarray(0, 4).toString('ascii')).toBe('%PDF');
  const doc = await PDFDocument.load(pdfBytes);
  expect(doc.getPageCount()).toBe(1);
  expect(doc.getPage(0).getSize().height).toBeGreaterThan(842);

  expect(guards.pageErrors).toEqual([]);
  expect(guards.consoleErrors).toEqual([]);
  expect(guards.externalRequests).toEqual([]);
});

test('PDF -> PNG supports Pages to Images (High quality) and Extract Embedded Images', async ({
  page,
}) => {
  const guards = attachGuards(page);

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pg = doc.addPage([400, 400]);
  pg.drawText('Embedded Raster Test', { x: 40, y: 340, size: 16, font });
  const embedded = await doc.embedPng(makePngBuffer(32, 32));
  pg.drawImage(embedded, { x: 40, y: 120, width: 140, height: 140 });
  const pdfBuf = Buffer.from(await doc.save());

  await page.goto('/tools/file-converter');
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'raster.pdf',
    mimeType: 'application/pdf',
    buffer: pdfBuf,
  });

  await page.getByRole('button', { name: /^PNG\b/i }).click();
  await page.getByLabel('Image quality').selectOption('high');
  await page.getByRole('button', { name: /Convert to PNG/i }).click();

  const pageImgLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(pageImgLink).toBeVisible({ timeout: 15000 });
  const [pageImgDl] = await Promise.all([page.waitForEvent('download'), pageImgLink.click()]);
  expect(pageImgDl.suggestedFilename()).toBe('raster-page-1.png');
  const pagePngBytes = fs.readFileSync((await pageImgDl.path())!);
  expect(Array.from(pagePngBytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

  await page.getByRole('button', { name: /Process another/i }).click();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'raster.pdf',
    mimeType: 'application/pdf',
    buffer: pdfBuf,
  });

  await page.getByRole('button', { name: /^PNG\b/i }).click();
  await page.getByLabel('Extraction mode').selectOption('extract-images');
  await expect(page.getByLabel('Image quality')).toBeDisabled();
  await page.getByRole('button', { name: /Convert to PNG/i }).click();

  const extractLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(extractLink).toBeVisible({ timeout: 15000 });
  const [extractDl] = await Promise.all([page.waitForEvent('download'), extractLink.click()]);
  expect(extractDl.suggestedFilename()).toBe('raster-image-1.png');
  const extractedBytes = fs.readFileSync((await extractDl.path())!);
  expect(Array.from(extractedBytes.subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);

  expect(guards.pageErrors).toEqual([]);
  expect(guards.consoleErrors).toEqual([]);
  expect(guards.externalRequests).toEqual([]);
});

test('PDF -> PDF/A supports 1b preserve and 2b flatten with R3 conformance notice', async ({
  page,
}) => {
  const guards = attachGuards(page);

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pg = doc.addPage([450, 600]);
  pg.drawText('Archival PDF/A E2E Sample', { x: 40, y: 520, size: 16, font });
  const pdfBuf = Buffer.from(await doc.save());

  await page.goto('/tools/file-converter');
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'archive.pdf',
    mimeType: 'application/pdf',
    buffer: pdfBuf,
  });

  await page.getByRole('button', { name: /PDF\/A/i }).click();
  await expect(page.getByText(/veraPDF regulatory certification/i)).toBeVisible();

  await page.getByLabel('ISO conformance level').selectOption('1b');
  await page.getByLabel('Archival mode').selectOption('preserve');
  await page.getByRole('button', { name: /Convert to PDF\/A/i }).click();

  const dl1bLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(dl1bLink).toBeVisible({ timeout: 15000 });
  const [dl1b] = await Promise.all([page.waitForEvent('download'), dl1bLink.click()]);
  expect(dl1b.suggestedFilename()).toBe('archive-pdfa-1b.pdf');
  const bytes1b = fs.readFileSync((await dl1b.path())!);
  expect(bytes1b.subarray(0, 4).toString('ascii')).toBe('%PDF');
  expect(bytes1b.toString('latin1')).toContain('<pdfaid:part>1</pdfaid:part>');

  await page.getByRole('button', { name: /Process another/i }).click();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'archive.pdf',
    mimeType: 'application/pdf',
    buffer: pdfBuf,
  });

  await page.getByRole('button', { name: /PDF\/A/i }).click();
  await page.getByLabel('ISO conformance level').selectOption('2b');
  await page.getByLabel('Archival mode').selectOption('flatten');
  await page.getByRole('button', { name: /Convert to PDF\/A/i }).click();

  const dl2bLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(dl2bLink).toBeVisible({ timeout: 15000 });
  const [dl2b] = await Promise.all([page.waitForEvent('download'), dl2bLink.click()]);
  expect(dl2b.suggestedFilename()).toBe('archive-pdfa-2b.pdf');
  const bytes2b = fs.readFileSync((await dl2b.path())!);
  expect(bytes2b.subarray(0, 4).toString('ascii')).toBe('%PDF');
  expect(bytes2b.toString('latin1')).toContain('<pdfaid:part>2</pdfaid:part>');
  expect((await PDFDocument.load(bytes2b)).getPageCount()).toBe(1);

  expect(guards.pageErrors).toEqual([]);
  expect(guards.consoleErrors).toEqual([]);
  expect(guards.externalRequests).toEqual([]);
});

test('PDF -> Word (OCR mode & Spanish language) and PDF -> Excel (per-page sheet mode)', async ({
  page,
}) => {
  const guards = attachGuards(page);

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);

  const p1 = doc.addPage([595, 842]);
  p1.drawText('Item', { x: 50, y: 740, size: 11, font });
  p1.drawText('Qty', { x: 260, y: 740, size: 11, font });
  p1.drawText('Pen', { x: 50, y: 716, size: 11, font });
  p1.drawText('4', { x: 260, y: 716, size: 11, font });

  const p2 = doc.addPage([595, 842]);
  p2.drawText('Region', { x: 50, y: 740, size: 11, font });
  p2.drawText('Revenue', { x: 260, y: 740, size: 11, font });
  p2.drawText('North', { x: 50, y: 716, size: 11, font });
  p2.drawText('$500.00', { x: 260, y: 716, size: 11, font });

  const pdfBuf = Buffer.from(await doc.save());

  await page.goto('/tools/file-converter');
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'tables.pdf',
    mimeType: 'application/pdf',
    buffer: pdfBuf,
  });

  await expect(page.getByLabel('OCR mode')).toHaveValue('auto');
  await page.getByLabel('OCR language').selectOption('spa');
  await expect(page.getByLabel('OCR language')).toHaveValue('spa');

  await page.getByLabel('OCR mode').selectOption('off');
  await expect(page.getByLabel('OCR language')).toBeDisabled();
  await page.getByLabel('OCR mode').selectOption('auto');

  await page.getByRole('button', { name: /Convert to Word \(\.docx\)/i }).click();
  const docxLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(docxLink).toBeVisible({ timeout: 15000 });
  const [docxDl] = await Promise.all([page.waitForEvent('download'), docxLink.click()]);
  expect(docxDl.suggestedFilename()).toBe('tables.docx');
  const docxBytes = fs.readFileSync((await docxDl.path())!);
  expect(docxBytes[0]).toBe(0x50);
  expect(docxBytes[1]).toBe(0x4b);
  const extracted = await mammoth.extractRawText({ buffer: docxBytes });
  expect(extracted.value).toContain('Pen');
  expect(extracted.value).toContain('North');

  // PDF -> Excel with per-page sheet mode
  await page.getByRole('button', { name: /Process another/i }).click();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'tables.pdf',
    mimeType: 'application/pdf',
    buffer: pdfBuf,
  });

  await page.getByRole('button', { name: /Excel \(\.xlsx\)/i }).click();
  await page.getByLabel('Excel sheet layout').selectOption('per-page');
  await page.getByRole('button', { name: /Convert to Excel \(\.xlsx\)/i }).click();

  const xlsxLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(xlsxLink).toBeVisible({ timeout: 15000 });
  const [xlsxDl] = await Promise.all([page.waitForEvent('download'), xlsxLink.click()]);
  expect(xlsxDl.suggestedFilename()).toBe('tables.xlsx');
  const xlsxBytes = new Uint8Array(fs.readFileSync((await xlsxDl.path())!));
  expect(xlsxBytes[0]).toBe(0x50);
  expect(xlsxBytes[1]).toBe(0x4b);
  const xlsxEntries = unzipSync(xlsxBytes);
  expect(xlsxEntries['xl/worksheets/sheet1.xml']).toBeDefined();
  expect(xlsxEntries['xl/worksheets/sheet2.xml']).toBeDefined();

  expect(guards.pageErrors).toEqual([]);
  expect(guards.consoleErrors).toEqual([]);
  expect(guards.externalRequests).toEqual([]);
});

test('batch conversion produces ZIP and incompatible/empty inputs show clear errors', async ({
  page,
}) => {
  const guards = attachGuards(page);

  await page.goto('/tools/file-converter');
  await page.locator('input[type="file"]').first().setInputFiles([
    { name: 'alpha.md', mimeType: 'text/markdown', buffer: Buffer.from('# Alpha') },
    { name: 'beta.md', mimeType: 'text/markdown', buffer: Buffer.from('# Beta') },
  ]);

  await page.getByRole('button', { name: /Convert to PDF \(2 files\)/i }).click();
  const zipLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(zipLink).toBeVisible({ timeout: 15000 });
  const [zipDl] = await Promise.all([page.waitForEvent('download'), zipLink.click()]);
  expect(zipDl.suggestedFilename()).toBe('converted-pdf.zip');
  const zipBytes = new Uint8Array(fs.readFileSync((await zipDl.path())!));
  const entries = unzipSync(zipBytes);
  expect(Object.keys(entries).sort()).toEqual(['alpha.pdf', 'beta.pdf']);

  // Incompatible queue addition error
  await page.getByRole('button', { name: /Process another/i }).click();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'alpha.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Alpha'),
  });
  await page.getByLabel('Add more files to queue').setInputFiles({
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.from('mp4'),
  });
  await expect(page.getByText(/do not share a compatible output format/i)).toBeVisible();
  expect(guards.consoleErrors).toEqual([]);

  // Empty 0-byte file error
  await page.getByRole('button', { name: /Change file/i }).click();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'empty.txt',
    mimeType: 'text/plain',
    buffer: Buffer.alloc(0),
  });
  await page.getByRole('button', { name: /Convert to PDF/i }).click();
  await expect(page.getByText(/This file is empty \(0 bytes\)/i)).toBeVisible();

  expect(guards.pageErrors).toEqual([]);
  expect(
    guards.consoleErrors.filter((msg) => !msg.includes('[file-converter]')),
  ).toEqual([]);
  expect(guards.externalRequests).toEqual([]);
});
