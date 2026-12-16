import { defaultCache } from '@serwist/next/worker';
import {
  CacheFirst,
  ExpirationPlugin,
  NetworkOnly,
  Serwist,
  type PrecacheEntry,
  type SerwistGlobalConfig,
} from 'serwist';

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: WorkerGlobalScope & {
  skipWaiting: () => Promise<void>;
  addEventListener: (
    type: 'activate',
    listener: (event: { waitUntil: (promise: Promise<unknown>) => void }) => void,
  ) => void;
};

const devChunksRule = {
  matcher: ({ url }: { url: URL }) => {
    const p = url.pathname;
    return (
      p.startsWith('/_next/static/chunks/_app-pages-browser_') ||
      p === '/_next/static/chunks/webpack.js' ||
      p === '/_next/static/chunks/main-app.js' ||
      p === '/_next/static/chunks/app-pages-internals.js' ||
      p.startsWith('/_next/static/chunks/app/')
    );
  },
  handler: new NetworkOnly(),
};

const engineAssetsRule = {
  matcher: ({ url, request }: { url: URL; request: Request }) => {
    const isEngineHost =
      url.hostname === 'cdn.jsdelivr.net' ||
      url.hostname.endsWith('img.ly') ||
      url.hostname === 'tessdata.projectnaptha.com';
    const isEngineFile =
      url.pathname.startsWith('/pdfjs/') ||
      url.pathname.endsWith('.ttf') ||
      url.pathname.endsWith('.otf') ||
      url.pathname.endsWith('.pfb') ||
      url.pathname.endsWith('.bcmap') ||
      url.pathname.endsWith('.wasm') ||
      url.pathname.endsWith('.onnx') ||
      url.pathname.endsWith('.traineddata.gz') ||
      request.destination === 'worker';
    return isEngineHost || isEngineFile;
  },
  handler: new CacheFirst({
    cacheName: 'engine-assets',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 50,
        maxAgeSeconds: 60 * 24 * 60 * 60, // 60 days
      }),
    ],
  }),
};

const apiRule = {
  matcher: ({ url }: { url: URL }) => url.pathname.startsWith('/api/'),
  handler: new NetworkOnly(),
};

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [apiRule, devChunksRule, engineAssetsRule, ...defaultCache],
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      caches.delete('next-static-js-assets'),
      caches.delete('static-js-assets'),
    ]),
  );
});

serwist.addEventListeners();
