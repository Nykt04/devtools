import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';
import mammoth from 'mammoth';
import { expect, test } from '@playwright/test';
import { Document, Packer, PageBreak, Paragraph, TextRun } from 'docx';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import writeXlsxFile from 'write-excel-file/universal-single-thread';
import { normalizeHex } from '../src/lib/contrast';
import { APP_VERSION, RELEASE_STORAGE_KEY } from '../src/lib/release';
import { tools } from '../src/tools/registry';

// 1x1 transparent PNG
const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

test('homepage renders logo and all tool links', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('header svg').first()).toBeVisible();

  const logoButton = page.getByRole('button', { name: 'Animate DevTools logo' });
  await expect(logoButton).toBeVisible();
  await logoButton.click();
  await expect(logoButton.locator('svg')).toHaveAttribute('data-animating', '1');

  const splash = page.getByRole('dialog', { name: 'DevTools logo animation' });
  await expect(splash).toBeVisible();
  await splash.click();
  await expect(splash).not.toBeVisible();

  await logoButton.click();
  await expect(logoButton.locator('svg')).toHaveAttribute('data-animating', '2');
  await expect(splash).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(splash).not.toBeVisible();

  for (const tool of tools) {
    await expect(page.locator(`a[href="/tools/${tool.slug}"]`)).toBeVisible();
  }
});

test('Ctrl+K command palette filters and navigates to PDF Merge', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Control+k');

  const input = page.getByLabel('Search tools input');
  await expect(input).toBeVisible();
  await input.fill('merge');
  await input.press('Enter');

  await expect(page).toHaveURL(/\/tools\/pdf-merge$/);
  await expect(page.getByRole('heading', { name: 'PDF Merge' })).toBeVisible();
});

test('every tool page renders SEO title and meta description', async ({ page }) => {
  for (const tool of tools) {
    await page.goto(`/tools/${tool.slug}`);
    await expect(page).toHaveTitle(new RegExp(tool.seo.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    const desc = await page.locator('meta[name="description"]').getAttribute('content');
    expect(desc).toBe(tool.seo.description);
  }
});

test('universal dropzone hands off PNG to Image Compressor', async ({ page }) => {
  await page.goto('/');

  const fileInput = page.getByLabel('Drop or select any file');
  await fileInput.setInputFiles({
    name: 'sample.png',
    mimeType: 'image/png',
    buffer: Buffer.from(PNG_1X1_BASE64, 'base64'),
  });

  const suggestion = page.getByRole('button', { name: /Image Compressor & Converter/i });
  await expect(suggestion).toBeVisible();
  await suggestion.click();

  await expect(page).toHaveURL(/\/tools\/image-compressor$/);
  await expect(page.getByRole('button', { name: 'Compress Image' })).toBeVisible();
  await expect(page.getByText('sample.png').first()).toBeVisible();

  await page.getByRole('button', { name: 'Compress Image' }).click();
  const downloadLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(downloadLink).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    downloadLink.click(),
  ]);
  expect(download.suggestedFilename()).toBe('sample.webp');
});

test('ZIP tool creates and downloads archive.zip from two text files', async ({ page }) => {
  await page.goto('/tools/zip-compressor');

  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles([
    { name: 'alpha.txt', mimeType: 'text/plain', buffer: Buffer.from('hello alpha') },
    { name: 'beta.txt', mimeType: 'text/plain', buffer: Buffer.from('hello beta') },
  ]);

  await page.getByRole('button', { name: 'Create ZIP', exact: true }).click();

  const downloadLink = page.getByRole('link', { name: 'Download' });
  await expect(downloadLink).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    downloadLink.click(),
  ]);
  expect(download.suggestedFilename()).toBe('archive.zip');
});

test('PDF Merge combines two PDFs and downloads merged.pdf', async ({ page }) => {
  const makePdf = async () => {
    const doc = await PDFDocument.create();
    doc.addPage();
    return Buffer.from(await doc.save());
  };

  const [pdf1, pdf2] = await Promise.all([makePdf(), makePdf()]);

  await page.goto('/tools/pdf-merge');

  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles([
    { name: 'first.pdf', mimeType: 'application/pdf', buffer: pdf1 },
    { name: 'second.pdf', mimeType: 'application/pdf', buffer: pdf2 },
  ]);

  await page.getByRole('button', { name: /Merge 2 PDFs/i }).click();

  const downloadLink = page.getByRole('link', { name: 'Download' });
  await expect(downloadLink).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    downloadLink.click(),
  ]);
  expect(download.suggestedFilename()).toBe('merged.pdf');
});

test('file converter converts CSV to XLSX and downloads data.xlsx', async ({ page }) => {
  await page.goto('/tools/file-converter');

  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles({
    name: 'data.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Name,Role\nAlice,Engineer\nBob,Designer'),
  });

  await expect(page.getByRole('button', { name: /Convert to Excel \(\.xlsx\)/i })).toBeVisible();
  await page.getByRole('button', { name: /Convert to Excel \(\.xlsx\)/i }).click();

  const downloadLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(downloadLink).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    downloadLink.click(),
  ]);
  expect(download.suggestedFilename()).toBe('data.xlsx');
  expect(await download.failure()).toBeNull();
});

test('universal dropzone hands off Markdown to File Converter and downloads PDF', async ({
  page,
}) => {
  await page.goto('/');

  await page.getByLabel('Drop or select any file').setInputFiles({
    name: 'notes.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# Local Notes\n\nConverted in browser.'),
  });

  const suggestion = page.getByRole('button', { name: /Universal File Converter/i });
  await expect(suggestion).toBeVisible();
  await suggestion.click();

  await expect(page).toHaveURL(/\/tools\/file-converter$/);
  await page.getByRole('button', { name: /Convert to PDF/i }).click();

  const downloadLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(downloadLink).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    downloadLink.click(),
  ]);
  expect(download.suggestedFilename()).toBe('notes.pdf');
  expect(await download.failure()).toBeNull();
});

test('file converter converts PDF to Word (.docx) and downloads sample.docx', async ({
  page,
}) => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pg = doc.addPage();
  pg.drawText('Hello PDF to Word', { x: 50, y: 720, size: 18, font });
  const pdfBuf = Buffer.from(await doc.save());

  await page.goto('/tools/file-converter');

  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles({
    name: 'sample.pdf',
    mimeType: 'application/pdf',
    buffer: pdfBuf,
  });

  await expect(page.getByRole('button', { name: /Editable 1:1 Word/i })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByLabel(/Enable local OCR for scanned PDF pages/i)).toBeChecked();
  await expect(page.getByRole('button', { name: /Convert to Word \(\.docx\)/i })).toBeVisible();
  await page.getByRole('button', { name: /Convert to Word \(\.docx\)/i }).click();

  const downloadLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(downloadLink).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    downloadLink.click(),
  ]);
  expect(download.suggestedFilename()).toBe('sample.docx');
  expect(await download.failure()).toBeNull();
  const dlPath = await download.path();
  expect(dlPath).not.toBeNull();
  expect(fs.statSync(dlPath!).size).toBeGreaterThan(1000);
  const extracted = await mammoth.extractRawText({ buffer: fs.readFileSync(dlPath!) });
  expect(extracted.value).toContain('Hello PDF to Word');
});

test('file converter converts Word (.docx) to 1:1 PDF even with dark mode enabled', async ({
  page,
}) => {
  const docxDoc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            children: [new TextRun({ text: 'Financial Summary', bold: true, size: 32 })],
          }),
          new Paragraph({
            children: [new TextRun({ text: 'Rendered 1:1 locally in browser.' })],
          }),
        ],
      },
    ],
  });
  const docxBuf = Buffer.from(await Packer.toArrayBuffer(docxDoc));

  await page.goto('/tools/file-converter');
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);

  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles({
    name: 'memo.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: docxBuf,
  });

  await expect(page.getByRole('button', { name: /1:1 Exact Layout/i })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: /Convert to PDF/i }).click();

  const downloadLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(downloadLink).toBeVisible({ timeout: 15000 });

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    downloadLink.click(),
  ]);
  expect(download.suggestedFilename()).toBe('memo.pdf');
  expect(await download.failure()).toBeNull();

  const dlPath = await download.path();
  expect(dlPath).not.toBeNull();
  const outPdf = await PDFDocument.load(fs.readFileSync(dlPath!));
  expect(outPdf.getPageCount()).toBeGreaterThanOrEqual(1);
});

test('file converter paginates flowing multi-page Word (.docx) without PageBreak to 1:1 PDF', async ({
  page,
}) => {
  const paragraphs = Array.from({ length: 90 }, (_, idx) =>
    new Paragraph({
      children: [
        new TextRun({
          text: `Paragraph ${idx + 1}: Flowing content that should paginate cleanly across multiple PDF pages without explicit page breaks.`,
        }),
      ],
    }),
  );
  const docxDoc = new Document({ sections: [{ children: paragraphs }] });
  const docxBuf = Buffer.from(await Packer.toArrayBuffer(docxDoc));

  await page.goto('/tools/file-converter');
  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles({
    name: 'flowing.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: docxBuf,
  });

  await expect(page.getByRole('button', { name: /1:1 Exact Layout/i })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: /Convert to PDF/i }).click();

  const downloadLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(downloadLink).toBeVisible({ timeout: 20000 });

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    downloadLink.click(),
  ]);
  expect(download.suggestedFilename()).toBe('flowing.pdf');
  expect(await download.failure()).toBeNull();

  const dlPath = await download.path();
  expect(dlPath).not.toBeNull();
  const outPdf = await PDFDocument.load(fs.readFileSync(dlPath!));
  expect(outPdf.getPageCount()).toBeGreaterThanOrEqual(2);
  for (const pdfPage of outPdf.getPages()) {
    const { width, height } = pdfPage.getSize();
    expect(width).toBeGreaterThan(400);
    expect(height).toBeLessThanOrEqual(950);
    expect(height / width).toBeLessThanOrEqual(1.8);
  }
});

test('file converter converts Word (.docx) with explicit PageBreak to multi-page 1:1 PDF', async ({
  page,
}) => {
  const docxDoc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            children: [new TextRun({ text: 'First page section content', bold: true })],
          }),
          new Paragraph({ children: [new PageBreak()] }),
          new Paragraph({
            children: [new TextRun({ text: 'Second page section content', bold: true })],
          }),
        ],
      },
    ],
  });
  const docxBuf = Buffer.from(await Packer.toArrayBuffer(docxDoc));

  await page.goto('/tools/file-converter');
  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles({
    name: 'explicit-break.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: docxBuf,
  });

  await expect(page.getByRole('button', { name: /1:1 Exact Layout/i })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: /Convert to PDF/i }).click();

  const downloadLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(downloadLink).toBeVisible({ timeout: 20000 });

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    downloadLink.click(),
  ]);
  expect(download.suggestedFilename()).toBe('explicit-break.pdf');
  expect(await download.failure()).toBeNull();

  const dlPath = await download.path();
  expect(dlPath).not.toBeNull();
  const outPdf = await PDFDocument.load(fs.readFileSync(dlPath!));
  expect(outPdf.getPageCount()).toBe(2);
  for (const pdfPage of outPdf.getPages()) {
    const { width, height } = pdfPage.getSize();
    expect(width).toBeGreaterThan(400);
    expect(height).toBeLessThanOrEqual(950);
    expect(height / width).toBeLessThanOrEqual(1.8);
  }
});

test('file converter converts XLSX to selectable vector PDF and PDF to editable PPTX', async ({
  page,
}) => {
  const xlsxArrayBuf = await writeXlsxFile([
    [
      { type: String, value: 'Region', fontWeight: 'bold' },
      { type: String, value: 'Revenue', fontWeight: 'bold' },
    ],
    [
      { type: String, value: 'North' },
      { type: Number, value: 1250.5, format: '$#,##0.00' },
    ],
  ]).toArrayBuffer();
  const xlsxBuf = Buffer.from(xlsxArrayBuf);

  await page.goto('/tools/file-converter');
  const fileInput = page.locator('input[type="file"]').first();
  await fileInput.setInputFiles({
    name: 'budget.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: xlsxBuf,
  });

  await page.getByRole('button', { name: /PDF Portable Document Format/i }).click();
  await page.getByRole('button', { name: /Convert to PDF/i }).click();

  const pdfDownloadLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(pdfDownloadLink).toBeVisible({ timeout: 20000 });
  const [pdfDl] = await Promise.all([page.waitForEvent('download'), pdfDownloadLink.click()]);
  expect(pdfDl.suggestedFilename()).toBe('budget.pdf');
  const pdfPath = await pdfDl.path();
  expect(pdfPath).not.toBeNull();
  const pdfBytes = fs.readFileSync(pdfPath!);
  expect((await PDFDocument.load(pdfBytes)).getPageCount()).toBe(1);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const parsedPdf = await pdfjs.getDocument({
    data: new Uint8Array(pdfBytes),
    standardFontDataUrl: `${path.resolve('node_modules/pdfjs-dist/standard_fonts').replace(/\\/g, '/')}/`,
  }).promise;
  const parsedPage = await parsedPdf.getPage(1);
  const tc = await parsedPage.getTextContent();
  const extractedPdfText = tc.items
    .map((item) => (item && typeof item === 'object' && 'str' in item ? String((item as { str: unknown }).str) : ''))
    .join(' ');
  await parsedPdf.destroy();
  expect(extractedPdfText).toContain('Region');
  expect(extractedPdfText).toContain('North');
  expect(extractedPdfText).toContain('$1,250.50');

  // Convert PDF -> PPTX
  await page.getByRole('button', { name: /Process another/i }).click();
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const pg = doc.addPage([720, 540]);
  pg.drawText('Quarterly Deck', { x: 60, y: 440, size: 22, font });
  const pdfInBuf = Buffer.from(await doc.save());

  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'slides.pdf',
    mimeType: 'application/pdf',
    buffer: pdfInBuf,
  });
  await page.getByRole('button', { name: /PowerPoint/i }).click();
  await page.getByRole('button', { name: /Convert to PowerPoint/i }).click();

  const pptxLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(pptxLink).toBeVisible({ timeout: 20000 });
  const [pptxDl] = await Promise.all([page.waitForEvent('download'), pptxLink.click()]);
  expect(pptxDl.suggestedFilename()).toBe('slides.pptx');
  const pptxPath = await pptxDl.path();
  expect(pptxPath).not.toBeNull();
  const pptxFiles = unzipSync(new Uint8Array(fs.readFileSync(pptxPath!)));
  expect(new TextDecoder().decode(pptxFiles['ppt/slides/slide1.xml'])).toContain('Quarterly Deck');
});

test('Install App button opens and closes the PWA install guide dialog', async ({ page }) => {
  await page.goto('/');

  const installBtn = page.getByRole('button', { name: 'Install App' });
  await expect(installBtn).toBeVisible();
  await installBtn.click();

  const dialog = page.getByRole('dialog', { name: 'Install DevTools' });
  await expect(dialog).toBeVisible();

  await dialog.getByRole('button', { name: 'Got it' }).click();
  await expect(dialog).not.toBeVisible();
});

test('mobile viewport 375x812 has no horizontal overflow with long unspaced filenames', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });

  const assertNoOverflow = async () => {
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(fits).toBe(true);
  };

  const longPngName =
    'extremely_long_unspaced_filename_for_mobile_375px_layout_regression_check_across_homepage_and_tools_2026_final_v1.png';

  await page.goto('/');
  await assertNoOverflow();

  await page.getByLabel('Drop or select any file').setInputFiles({
    name: longPngName,
    mimeType: 'image/png',
    buffer: Buffer.from(PNG_1X1_BASE64, 'base64'),
  });

  const suggestion = page.getByRole('button', { name: /Image Compressor & Converter/i });
  await expect(suggestion).toBeVisible();
  await assertNoOverflow();

  const suggestionBox = await suggestion.boundingBox();
  expect(suggestionBox).not.toBeNull();
  expect(suggestionBox!.x).toBeGreaterThanOrEqual(0);
  expect(suggestionBox!.x + suggestionBox!.width).toBeLessThanOrEqual(375);

  await suggestion.click();
  await expect(page).toHaveURL(/\/tools\/image-compressor$/);
  await expect(page.getByRole('button', { name: 'Compress Image' })).toBeVisible();
  await assertNoOverflow();

  await page.getByRole('button', { name: 'Compress Image' }).click();
  await expect(page.getByRole('link', { name: 'Download', exact: true })).toBeVisible();
  await assertNoOverflow();

  await page.goto('/tools/video-compressor');
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'extremely_long_unspaced_video_filename_for_mobile_375px_layout_regression_check_across_video_compressor_2026.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.from('fake-mp4'),
  });
  await expect(page.getByRole('button', { name: 'Compress Video' })).toBeVisible();
  await assertNoOverflow();

  await page.goto('/tools/pdf-compressor');
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'extremely_long_unspaced_pdf_filename_for_mobile_375px_layout_regression_check_across_pdf_compressor_2026.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4'),
  });
  await expect(page.getByRole('button', { name: 'Compress PDF' })).toBeVisible();
  await assertNoOverflow();

  await page.goto('/tools/file-converter');
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'extremely_long_unspaced_docx_filename_for_mobile_375px_layout_regression_check_across_file_converter_2026.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    buffer: Buffer.from('placeholder-docx'),
  });
  await expect(page.getByRole('button', { name: /Convert to PDF/i })).toBeVisible();
  await assertNoOverflow();

  await page.goto('/');
  await page.getByRole('button', { name: 'Open menu' }).click();
  const navMenu = page.getByRole('dialog', { name: 'Navigation menu' });
  await expect(navMenu).toBeVisible();
  await assertNoOverflow();
});

test('version notice shows on open, dismisses persistently, and reopens from menu', async ({
  page,
}) => {
  await page.goto('/');

  const notice = page.getByRole('region', { name: /Release notice v1\.1\.0/i });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Hardware GPU video compression');

  await notice.getByRole('button', { name: 'Got it' }).click();
  await expect(notice).not.toBeVisible();

  await page.reload();
  await expect(notice).not.toBeVisible();

  await page.getByRole('button', { name: 'Open menu' }).click();
  const navMenu = page.getByRole('dialog', { name: 'Navigation menu' });
  await expect(navMenu).toBeVisible();

  await navMenu.getByRole('button', { name: /What's New \(v1\.1\.0\)/i }).click();
  await expect(notice).toBeVisible();
});

test('dark mode toggle updates html class, persists across reload, and toggles back', async ({
  page,
}) => {
  await page.goto('/');

  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);

  const lightBtn = page.getByRole('button', { name: 'Switch to light mode' });
  await expect(lightBtn).toBeVisible();

  await page.reload();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  await expect(page.getByRole('button', { name: 'Switch to light mode' })).toBeVisible();

  await page.getByRole('button', { name: 'Switch to light mode' }).click();
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  await expect(page.getByRole('button', { name: 'Switch to dark mode' })).toBeVisible();
});

test('color theme picker switches between YouTube, Kathea Theme, Green Theme, and Default with Light/Dark/System modes, syncs theme-color, and fits 375px mobile', async ({
  page,
}) => {
  await page.addInitScript(
    ({ key, version }) => {
      window.localStorage.setItem(key, version);
    },
    { key: RELEASE_STORAGE_KEY, version: APP_VERSION },
  );
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');

  const getToken = async (name: string) => {
    const raw = await page.evaluate((varName) =>
      getComputedStyle(document.documentElement).getPropertyValue(varName).trim(),
    name);
    return normalizeHex(raw) ?? raw.toUpperCase();
  };

  const getMetaThemeColor = async () => {
    const raw = await page.evaluate(
      () => document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content ?? '',
    );
    return normalizeHex(raw) ?? raw.toUpperCase();
  };

  // Version/local banner was removed from homepage hero
  await expect(
    page.getByText('100% Local in Your Browser • Zero Uploads • Offline PWA'),
  ).toHaveCount(0);

  // All visible navbar buttons share the exact same height (40px) and top/bottom alignment
  const assertUniformNavbarButtonHeights = async () => {
    await expect
      .poll(async () => {
        const metrics = await page.evaluate(() => {
          const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('header button'));
          const visible = buttons
            .map((btn) => ({ btn, rect: btn.getBoundingClientRect() }))
            .filter(({ rect }) => rect.width > 0 && rect.height > 0);
          const kbdEl = document.querySelector<HTMLElement>('header button kbd');
          const kbdRect = kbdEl?.getBoundingClientRect();
          const kbdBtnRect = kbdEl?.closest('button')?.getBoundingClientRect();
          return {
            rects: visible.map(({ rect }) => ({
              top: rect.top,
              bottom: rect.bottom,
              height: rect.height,
            })),
            kbd:
              kbdRect && kbdBtnRect && kbdRect.width > 0 && kbdRect.height > 0
                ? {
                    height: kbdRect.height,
                    centerDiff: Math.abs(
                      kbdRect.top + kbdRect.height / 2 - (kbdBtnRect.top + kbdBtnRect.height / 2),
                    ),
                  }
                : null,
          };
        });
        if (metrics.rects.length < 4) return 'too-few-buttons';
        const first = metrics.rects[0];
        for (const r of metrics.rects) {
          if (Math.round(r.height) !== 40) return `height:${r.height}`;
          if (Math.abs(r.top - first.top) > 0.5) return `top-diff:${Math.abs(r.top - first.top)}`;
          if (Math.abs(r.bottom - first.bottom) > 0.5) {
            return `bottom-diff:${Math.abs(r.bottom - first.bottom)}`;
          }
        }
        if (metrics.kbd) {
          if (metrics.kbd.height > 22) return `kbd-height:${metrics.kbd.height}`;
          if (metrics.kbd.centerDiff > 1) return `kbd-center:${metrics.kbd.centerDiff}`;
        }
        return 'ok';
      })
      .toBe('ok');
  };
  await assertUniformNavbarButtonHeights();

  // Switch to YouTube (Light)
  await page.getByRole('button', { name: 'Color theme' }).click();
  await page.getByRole('radio', { name: /YouTube/i }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'youtube');
  expect(await getToken('--nb-accent')).toBe('#CC0000');
  expect(await getMetaThemeColor()).toBe('#CC0000');

  // Persists across reload with pre-paint theme-color
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'youtube');
  expect(await getToken('--nb-accent')).toBe('#CC0000');
  expect(await getMetaThemeColor()).toBe('#CC0000');

  // Toggle dark mode with YouTube active (softer low-contrast dark mode)
  await page.getByRole('button', { name: 'Switch to dark mode' }).click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  expect(await getToken('--nb-accent')).toBe('#F27E7E');
  expect(await getToken('--nb-bg')).toBe('#2B2B30');
  expect(await getMetaThemeColor()).toBe('#2B2B30');

  // Switch to Kathea Theme (Dark -> Light using popover mode toggle)
  await page.getByRole('button', { name: 'Color theme' }).click();
  const modeGroup = page.getByRole('group', { name: 'Color mode' });
  await expect(modeGroup).toBeVisible();
  await page.getByRole('radio', { name: /Kathea Theme/i }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'kathea');
  expect(await getToken('--nb-accent')).toBe('#F297C0');
  expect(await getToken('--nb-bg')).toBe('#362931');
  expect(await getMetaThemeColor()).toBe('#362931');

  await page.getByRole('button', { name: 'Color theme' }).click();
  await modeGroup.getByRole('button', { name: 'Light' }).click();
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  expect(await getToken('--nb-accent')).toBe('#B43165');
  expect(await getToken('--nb-bg')).toBe('#FFF1F7');
  expect(await getMetaThemeColor()).toBe('#B43165');

  // Switch to Green Theme (Light -> Dark -> System)
  await page.getByRole('radio', { name: /Green Theme/i }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'green');
  expect(await getToken('--nb-accent')).toBe('#157A4A');
  expect(await getToken('--nb-bg')).toBe('#ECF7EF');
  expect(await getMetaThemeColor()).toBe('#157A4A');

  await page.getByRole('button', { name: 'Color theme' }).click();
  await page.getByRole('group', { name: 'Color mode' }).getByRole('button', { name: 'Dark' }).click();
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  expect(await getToken('--nb-accent')).toBe('#84DBA9');
  expect(await getToken('--nb-bg')).toBe('#28352E');
  expect(await getMetaThemeColor()).toBe('#28352E');

  // System mode tracks OS prefers-color-scheme live and persists across reload
  await page.getByRole('group', { name: 'Color mode' }).getByRole('button', { name: 'System' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'system');
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  expect(await getMetaThemeColor()).toBe('#157A4A');

  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  expect(await getToken('--nb-bg')).toBe('#28352E');
  expect(await getMetaThemeColor()).toBe('#28352E');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'green');
  await expect(page.locator('html')).toHaveAttribute('data-color-mode', 'system');
  await expect(page.locator('html')).toHaveClass(/\bdark\b/);
  expect(await getMetaThemeColor()).toBe('#28352E');

  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).not.toHaveClass(/\bdark\b/);
  expect(await getMetaThemeColor()).toBe('#157A4A');

  // Theme popover stays completely inside viewport bounds (left, right, top, bottom) across narrow, tablet, and desktop screens
  const assertPopoverFitsViewport = async (width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await page.mouse.move(0, 0);
    await assertUniformNavbarButtonHeights();
    await page.getByRole('button', { name: 'Color theme' }).click();
    const popover = page.locator('[data-theme-popover="true"]');
    await expect(popover).toBeVisible();
    const bounds = await page.evaluate(() => {
      const el = document.querySelector<HTMLElement>('[data-theme-popover="true"]');
      const rect = el!.getBoundingClientRect();
      return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
      };
    });
    expect(bounds.left, `${width}x${height} popover left`).toBeGreaterThanOrEqual(4);
    expect(bounds.right, `${width}x${height} popover right`).toBeLessThanOrEqual(
      bounds.innerWidth - 4,
    );
    expect(bounds.top, `${width}x${height} popover top`).toBeGreaterThanOrEqual(0);
    expect(bounds.bottom, `${width}x${height} popover bottom`).toBeLessThanOrEqual(
      bounds.innerHeight,
    );
    expect(bounds.scrollWidth, `${width}x${height} no horizontal scroll`).toBeLessThanOrEqual(
      bounds.innerWidth,
    );
    await page.keyboard.press('Escape');
    await expect(popover).toHaveCount(0);
  };

  await assertPopoverFitsViewport(320, 568);
  await assertPopoverFitsViewport(375, 812);
  await assertPopoverFitsViewport(640, 800);
  await assertPopoverFitsViewport(768, 1024);
  await assertPopoverFitsViewport(1280, 720);

  // Switch back to Default
  await page.getByRole('button', { name: 'Color theme' }).click();
  await page.getByRole('radio', { name: /Default/i }).click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
  expect(await getToken('--nb-accent')).toBe('#FF5500');
  expect(await getMetaThemeColor()).toBe('#FF5500');
});
