import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { designTools } from '../src/design/registry';
import { tools } from '../src/tools/registry';

async function makeSamplePdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('DevTools Offline PDF Compression Check', { x: 48, y: 760, size: 18, font });
  return Buffer.from(await doc.save());
}

test('serves /sw.js with no-cache + scope headers and valid manifest.webmanifest', async ({
  request,
}) => {
  const swRes = await request.get('/sw.js');
  expect(swRes.status()).toBe(200);
  expect(swRes.headers()['cache-control']).toBe('no-cache, no-store, must-revalidate');
  expect(swRes.headers()['service-worker-allowed']).toBe('/');

  const manifestRes = await request.get('/manifest.webmanifest');
  expect(manifestRes.status()).toBe(200);
  const manifest = await manifestRes.json();

  expect(manifest.name).toBe('DevTools');
  expect(manifest.short_name).toBe('DevTools');
  expect(manifest.start_url).toBe('/');
  expect(manifest.scope).toBe('/');
  expect(manifest.display).toBe('standalone');

  const icons: Array<{ src: string; sizes: string; purpose?: string }> = manifest.icons;
  expect(icons.some((i) => i.sizes === '192x192')).toBe(true);
  expect(icons.some((i) => i.sizes === '512x512')).toBe(true);
  expect(icons.some((i) => i.sizes === '512x512' && i.purpose?.includes('maskable'))).toBe(true);

  for (const icon of icons) {
    const iconRes = await request.get(icon.src);
    expect(iconRes.status(), `Icon ${icon.src} should return 200`).toBe(200);
  }
});

test('activates SW, precaches PDF compressor assets, works 100% offline, and never fails navigations', async ({
  page,
  context,
}) => {
  // 1. Visit home online so the service worker registers, precaches, and claims this client
  await page.goto('/', { waitUntil: 'load' });
  const dismissNotice = page.getByRole('button', { name: 'Got it' });
  await dismissNotice.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  if (await dismissNotice.isVisible()) {
    await dismissNotice.click();
  }

  const swInfo = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    if (reg.active && reg.active.state !== 'activated') {
      await new Promise<void>((resolve) => {
        const sw = reg.active!;
        if (sw.state === 'activated') {
          resolve();
          return;
        }
        sw.addEventListener('statechange', () => {
          if (sw.state === 'activated') resolve();
        });
      });
    }
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => {
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
          once: true,
        });
      });
    }
    const cacheNames = await caches.keys();
    const precache = await caches.open('devtools-precache-v3');
    const keys = (await precache.keys()).map((req) => new URL(req.url).pathname);
    return {
      scope: new URL(reg.scope).pathname,
      state: reg.active?.state,
      controlled: Boolean(navigator.serviceWorker.controller),
      cacheNames,
      precachePaths: keys,
    };
  });

  expect(swInfo.scope).toBe('/');
  expect(swInfo.state).toBe('activated');
  expect(swInfo.controlled).toBe(true);
  expect(swInfo.cacheNames).toContain('devtools-precache-v3');
  expect(swInfo.precachePaths).toContain('/');
  expect(swInfo.precachePaths).toContain('/design');
  expect(swInfo.precachePaths).toContain('/offline');
  for (const dt of designTools) {
    expect(swInfo.precachePaths, `Precache missing /design/${dt.id}`).toContain(`/design/${dt.id}`);
  }
  for (const t of tools) {
    expect(swInfo.precachePaths, `Precache missing /tools/${t.slug}`).toContain(`/tools/${t.slug}`);
  }
  expect(swInfo.precachePaths.some((p) => p.includes('pdf.worker.min'))).toBe(true);
  expect(swInfo.precachePaths).toContain('/pdfjs/wasm/openjpeg.wasm');
  expect(swInfo.precachePaths.some((p) => p.startsWith('/pdfjs/cmaps/'))).toBe(true);
  expect(swInfo.precachePaths.some((p) => p.startsWith('/pdfjs/standard_fonts/'))).toBe(true);

  // Scroll home online so Next.js viewport prefetches fire just like on mobile before going offline
  await page.locator('a[href="/design"]').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);

  // 2. Go completely offline (never having visited /design/* or /tools/* online!)
  await context.setOffline(true);

  const externalRequests: string[] = [];
  const failedNonRscRequests: string[] = [];
  page.on('request', (req) => {
    const url = req.url();
    if (/^https?:\/\//.test(url) && !url.startsWith('http://localhost:3000')) {
      externalRequests.push(url);
    }
  });
  page.on('requestfailed', (req) => {
    const isRsc = req.headers()['rsc'] === '1';
    if (!isRsc) {
      failedNonRscRequests.push(`${req.method()} ${req.url()} (${req.failure()?.errorText})`);
    }
  });

  // 2b. Tap Design Toolkit from "/" offline — must NOT bounce back to "/" upload dropzone
  await page.locator('a[href="/design/color-tools"]').first().click();
  await expect(page).toHaveURL(/\/design\/color-tools$/);
  await page.waitForLoadState('load');
  await expect(page.getByRole('heading', { name: 'Color Tools', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'Random Color' }).click();

  // Navigate to /design hub offline (plus verify trailing slash normalization) and open every design tool
  await page.locator('a[href="/design"]').first().click();
  await expect(page).toHaveURL(/\/design$/);
  await page.waitForLoadState('load');
  await expect(page.getByRole('heading', { name: 'Design Toolkit', level: 1 })).toBeVisible();

  await page.goto('/design/', { waitUntil: 'load' });
  await expect(page.getByRole('heading', { name: 'Design Toolkit', level: 1 })).toBeVisible();

  for (const dt of designTools) {
    await page.goto('/design', { waitUntil: 'load' });
    await page.locator(`a[href="/design/${dt.id}"]`).first().click();
    await expect(page).toHaveURL(new RegExp(`/design/${dt.id}(\\?|$)`));
    await page.waitForLoadState('load');
    await expect(page.getByRole('heading', { name: dt.name, level: 1 })).toBeVisible();
  }

  // Exercise canvas-based Design Tools offline (Color Extractor & Color Blindness Simulator)
  await page.getByRole('button', { name: 'Try Sample Image' }).first().click();
  await expect(page.getByText('sample-sunset-poster.png')).toBeVisible();

  await page.goto('/design/color-blindness-simulator', { waitUntil: 'load' });
  await page.getByRole('button', { name: 'Image Mode' }).click();
  await page.getByRole('button', { name: 'Try Sample Image' }).first().click();
  await expect(page.getByText('Loaded: sample-chart.png')).toBeVisible();

  // Exercise non-PDF utilities offline (ZIP creation + CSV -> JSON data conversion)
  await page.goto('/tools/zip-compressor', { waitUntil: 'load' });
  await expect(page.getByRole('heading', { name: 'ZIP & File Compressor', level: 1 })).toBeVisible();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'hello.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('offline zip payload'),
  });
  await page.getByRole('button', { name: 'Create ZIP', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Download', exact: true })).toBeVisible({
    timeout: 15_000,
  });

  await page.goto('/tools/data-converter', { waitUntil: 'load' });
  await expect(
    page.getByRole('heading', { name: 'Spreadsheet & Data Converter', level: 1 }),
  ).toBeVisible();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'sample.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('name,score\nAda,100\n'),
  });
  await page.getByRole('button', { name: /Convert/i }).click();
  await expect(page.getByRole('link', { name: 'Download', exact: true })).toBeVisible({
    timeout: 15_000,
  });

  // 3. Direct offline navigation + hard reload on /tools/pdf-compressor
  await page.goto('/tools/pdf-compressor', { waitUntil: 'load' });
  await expect(page.getByRole('heading', { name: 'PDF Compressor' })).toBeVisible();
  await expect(page.locator('input[type="file"]').first()).toBeAttached();
  await page.reload({ waitUntil: 'load' });
  await expect(page.getByRole('heading', { name: 'PDF Compressor' })).toBeVisible();

  // 4. Run Balanced (PDF.js worker + canvas) and Lossless presets completely offline
  const samplePdf = await makeSamplePdf();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'offline-sample.pdf',
    mimeType: 'application/pdf',
    buffer: samplePdf,
  });

  await page.getByRole('button', { name: 'Compress PDF' }).click();
  const downloadLink = page.getByRole('link', { name: 'Download', exact: true });
  await expect(downloadLink).toBeVisible({ timeout: 20_000 });

  const [balancedDownload] = await Promise.all([
    page.waitForEvent('download'),
    downloadLink.click(),
  ]);
  expect(balancedDownload.suggestedFilename()).toBe('offline-sample-compressed.pdf');
  const balancedPath = await balancedDownload.path();
  expect(balancedPath).not.toBeNull();
  const balancedOut = await PDFDocument.load(fs.readFileSync(balancedPath!));
  expect(balancedOut.getPageCount()).toBe(1);

  await page.getByRole('button', { name: /Process another/i }).click();
  await page.locator('input[type="file"]').first().setInputFiles({
    name: 'offline-lossless.pdf',
    mimeType: 'application/pdf',
    buffer: samplePdf,
  });
  await page.getByLabel(/Compression preset/i).selectOption('lossless');
  await page.getByRole('button', { name: 'Compress PDF' }).click();
  await expect(downloadLink).toBeVisible({ timeout: 20_000 });

  expect(externalRequests).toEqual([]);
  expect(failedNonRscRequests).toEqual([]);

  // 5. Cold offline home -> click PDF Compressor link
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  await page.locator('a[href="/tools/pdf-compressor"]').first().click();
  await expect(page).toHaveURL(/\/tools\/pdf-compressor$/);
  await expect(page.getByRole('heading', { name: 'PDF Compressor' })).toBeVisible();

  // 6. Navigation fallback chain: uncached route -> cached app shell (/) -> /offline
  await page.goto('/uncached-offline-route-check', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'DevTools' })).toBeVisible();

  // Remove cached "/" shell to verify final fallback to /offline
  await page.evaluate(async () => {
    for (const name of ['devtools-precache-v3', 'devtools-pages-v3']) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) {
        if (new URL(req.url).pathname === '/') {
          await cache.delete(req);
        }
      }
    }
  });

  await page.goto('/another-uncached-offline-route', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: /You're offline/i })).toBeVisible();
});
