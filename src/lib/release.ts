export const APP_VERSION = '1.5.1';
export const RELEASE_DATE = '2026-12-16';
export const RELEASE_TITLE = 'Reliable Offline PWA & Self-Hosted PDF Engine';
export const RELEASE_STORAGE_KEY = 'devtools:seen-version';

export const RELEASE_NOTES: string[] = [
  'Rebuilt the production Serwist service worker with versioned caches, automatic old-cache cleanup, stale-while-revalidate static caching, and a never-fail navigation fallback chain (cached page → cached app shell → /offline)',
  'Self-hosted all PDF.js standard fonts, cMaps, WASM decoders, and ICC profiles under /pdfjs/ and precached /, /tools/pdf-compressor, /offline, and the PDF worker so PDF compression runs with zero network calls offline',
  'Added Vercel and Next.js no-cache + Service-Worker-Allowed headers for /sw.js, updated manifest.webmanifest with scope "/" and a 512×512 maskable icon, and added offline Playwright E2E coverage',
];
