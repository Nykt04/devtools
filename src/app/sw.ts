import {
  CacheFirst,
  CacheableResponsePlugin,
  ExpirationPlugin,
  NetworkOnly,
  Serwist,
  StaleWhileRevalidate,
  type PrecacheEntry,
  type SerwistGlobalConfig,
} from 'serwist';

interface SwExtendableEvent extends Event {
  waitUntil: (promise: Promise<unknown>) => void;
}

interface SwFetchEvent extends SwExtendableEvent {
  request: Request;
  respondWith: (response: Response | Promise<Response>) => void;
}

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: WorkerGlobalScope & {
  location: Location;
  skipWaiting: () => Promise<void>;
  addEventListener: {
    (type: 'activate', listener: (event: SwExtendableEvent) => void): void;
    (type: 'fetch', listener: (event: SwFetchEvent) => void): void;
  };
};

const CACHE_VERSION = 'v3';
const CACHE_NAMES = {
  precache: `devtools-precache-${CACHE_VERSION}`,
  pages: `devtools-pages-${CACHE_VERSION}`,
  rsc: `devtools-rsc-${CACHE_VERSION}`,
  static: `devtools-static-${CACHE_VERSION}`,
  engines: `devtools-engines-${CACHE_VERSION}`,
} as const;

const ACTIVE_CACHES = new Set<string>(Object.values(CACHE_NAMES));
const NETWORK_TIMEOUT_MS = 3500;
const STATIC_ASSET_RE =
  /\.(?:js|mjs|css|wasm|bcmap|pfb|ttf|otf|woff|woff2|icc|png|jpg|jpeg|svg|ico|webp)$/i;

const OFFLINE_FALLBACK_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline | DevTools</title><style>body{font-family:system-ui,sans-serif;background:#FFF8E7;color:#000;padding:2rem;text-align:center}@media(prefers-color-scheme:dark){body{background:#2D2B29;color:#CFC9BE}a{color:#E88354}}</style></head><body><h1>You&apos;re offline</h1><p>This page is not cached yet. <a href="/tools/pdf-compressor">Open PDF Compressor</a> or <a href="/">go home</a>.</p></body></html>';

const apiRule = {
  matcher: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
    sameOrigin && url.pathname.startsWith('/api/'),
  handler: new NetworkOnly(),
};

const staticAssetsRule = {
  matcher: ({
    url,
    request,
    sameOrigin,
  }: {
    url: URL;
    request: Request;
    sameOrigin: boolean;
  }) =>
    sameOrigin &&
    !url.pathname.startsWith('/api/') &&
    (url.pathname.startsWith('/_next/static/') ||
      url.pathname.startsWith('/pdfjs/') ||
      url.pathname.startsWith('/icons/') ||
      url.pathname === '/manifest.webmanifest' ||
      STATIC_ASSET_RE.test(url.pathname) ||
      request.destination === 'script' ||
      request.destination === 'style' ||
      request.destination === 'font' ||
      request.destination === 'image' ||
      request.destination === 'worker' ||
      request.destination === 'manifest'),
  handler: new StaleWhileRevalidate({
    cacheName: CACHE_NAMES.static,
    plugins: [
      new CacheableResponsePlugin({ statuses: [200] }),
      new ExpirationPlugin({
        maxEntries: 300,
        maxAgeSeconds: 30 * 24 * 60 * 60,
        maxAgeFrom: 'last-used',
      }),
    ],
  }),
};

// Optional third-party engine weights (FFmpeg WASM, Background Removal, OCR) — never used by PDF Compressor
const engineAssetsRule = {
  matcher: ({ url }: { url: URL }) =>
    url.hostname === 'cdn.jsdelivr.net' ||
    url.hostname === 'staticimgly.com' ||
    url.hostname.endsWith('.staticimgly.com') ||
    url.hostname.endsWith('img.ly') ||
    url.hostname === 'tessdata.projectnaptha.com',
  handler: new CacheFirst({
    cacheName: CACHE_NAMES.engines,
    plugins: [
      new CacheableResponsePlugin({ statuses: [0, 200] }),
      new ExpirationPlugin({
        maxEntries: 50,
        maxAgeSeconds: 60 * 24 * 60 * 60,
        maxAgeFrom: 'last-used',
      }),
    ],
  }),
};

const serwist = new Serwist({
  cacheId: 'devtools',
  precacheEntries: self.__SW_MANIFEST,
  precacheOptions: {
    cacheName: CACHE_NAMES.precache,
    cleanupOutdatedCaches: true,
    matchOptions: { ignoreVary: true },
  },
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: false,
  runtimeCaching: [apiRule, staticAssetsRule, engineAssetsRule],
});

async function fetchWithTimeout(request: Request, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(request, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function normalizePathname(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

async function matchPrecachedPage(pathname: string): Promise<Response | undefined> {
  const cacheKey = serwist.getPrecacheKeyForUrl(pathname);
  if (!cacheKey) return undefined;
  const cache = await caches.open(CACHE_NAMES.precache);
  return cache.match(cacheKey, { ignoreVary: true });
}

async function matchCachedPage(pathname: string): Promise<Response | undefined> {
  const normalized = normalizePathname(pathname);
  // Prefer active precache so precached shells stay aligned with active build chunks
  const precached = await matchPrecachedPage(normalized);
  if (precached) return precached;

  const pagesCache = await caches.open(CACHE_NAMES.pages);
  return pagesCache.match(new Request(normalized), { ignoreVary: true });
}

async function handleNavigation(request: Request, url: URL): Promise<Response> {
  const pathname = normalizePathname(url.pathname);
  try {
    const response = await fetchWithTimeout(request, NETWORK_TIMEOUT_MS);
    if (response.ok) {
      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('text/html')) {
        const pagesCache = await caches.open(CACHE_NAMES.pages);
        await pagesCache.put(new Request(pathname), response.clone());
      }
      return response;
    }
    if (response.status < 500) {
      return response;
    }
  } catch {
    // Offline or timed out — fall through to guaranteed cached fallbacks
  }

  // Fallback chain: cached page -> cached app shell (/) -> cached /offline -> inline HTML
  const cachedPage = await matchCachedPage(pathname);
  if (cachedPage) return cachedPage;

  const cachedShell = await matchCachedPage('/');
  if (cachedShell) return cachedShell;

  const cachedOffline = await matchCachedPage('/offline');
  if (cachedOffline) return cachedOffline;

  return new Response(OFFLINE_FALLBACK_HTML, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

async function handleRscRequest(request: Request): Promise<Response> {
  const cache = await caches.open(CACHE_NAMES.rsc);
  try {
    const response = await fetchWithTimeout(request, NETWORK_TIMEOUT_MS);
    if (response.ok) {
      await cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw err;
  }
}

// Intercept navigation and RSC requests before Serwist's PrecacheRoute so:
// 1. Navigations never reject offline and always fall back cleanly.
// 2. RSC fetches never receive precached HTML instead of an RSC flight stream.
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }

  if (request.mode === 'navigate') {
    event.stopImmediatePropagation();
    event.respondWith(handleNavigation(request, url));
    return;
  }

  if (request.headers.get('RSC') === '1') {
    event.stopImmediatePropagation();
    event.respondWith(handleRscRequest(request));
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => !ACTIVE_CACHES.has(key)).map((key) => caches.delete(key)),
      );
      // Drop pre-deploy runtime HTML/RSC caches so old markup never points at pruned chunks
      await Promise.all([
        caches.delete(CACHE_NAMES.pages),
        caches.delete(CACHE_NAMES.rsc),
      ]);
    })(),
  );
});

serwist.addEventListeners();
