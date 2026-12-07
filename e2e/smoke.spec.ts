import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { tools } from '../src/tools/registry';

// 1x1 transparent PNG
const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

test('homepage renders logo and all 6 tool links', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('header svg').first()).toBeVisible();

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
