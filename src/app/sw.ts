import { defaultCache } from '@serwist/next/worker';
import {
  CacheFirst,
  ExpirationPlugin,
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
};

const engineAssetsRule = {
  matcher: ({ url, request }: { url: URL; request: Request }) => {
    const isEngineHost =
      url.hostname === 'cdn.jsdelivr.net' || url.hostname.endsWith('img.ly');
    const isEngineFile =
      url.pathname.endsWith('.wasm') ||
      url.pathname.endsWith('.onnx') ||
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

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [engineAssetsRule, ...defaultCache],
});

serwist.addEventListeners();
