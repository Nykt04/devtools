import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';
import withSerwistInit from '@serwist/next';

interface PrecacheEntry {
  url: string;
  revision: string | null;
}

const isProd = process.env.NODE_ENV === 'production';

function readRegistryRoutes(relPath: string, key: 'slug' | 'id', prefix: string): string[] {
  const src = fs.readFileSync(path.resolve(relPath), 'utf8');
  const re = new RegExp(`^\\s+${key}:\\s*['"]([a-z0-9-]+)['"]`, 'gm');
  const routes = Array.from(new Set(Array.from(src.matchAll(re), (m) => `${prefix}/${m[1]}`)));
  if (routes.length === 0) {
    throw new Error(`Failed to extract ${key} routes from ${relPath}`);
  }
  return routes;
}

function collectPrecacheEntries(): PrecacheEntry[] {
  const entries: PrecacheEntry[] = [];
  const publicDir = path.resolve('public');

  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, dirent.name);
      if (dirent.isDirectory()) {
        walk(fullPath);
        continue;
      }
      const relPosix = path.relative(publicDir, fullPath).split(path.sep).join('/');
      if (
        /^sw.*\.js(\.map)?$/.test(relPosix) ||
        /^swe-worker.*\.js(\.map)?$/.test(relPosix) ||
        dirent.name.startsWith('LICENSE')
      ) {
        continue;
      }
      const revision = crypto
        .createHash('md5')
        .update(fs.readFileSync(fullPath))
        .digest('hex')
        .slice(0, 16);
      entries.push({ url: `/${relPosix}`, revision });
    }
  };

  walk(publicDir);

  const routeRevision =
    process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 16) ||
    crypto
      .createHash('md5')
      .update(`${fs.readFileSync(path.resolve('package.json'))}:${Date.now()}`)
      .digest('hex')
      .slice(0, 16);

  const appRoutes = [
    '/',
    '/design',
    ...readRegistryRoutes('src/design/registry.ts', 'id', '/design'),
    ...readRegistryRoutes('src/tools/registry.ts', 'slug', '/tools'),
    '/offline',
    '/manifest.webmanifest',
    '/icon.svg',
  ];

  for (const route of appRoutes) {
    entries.push({ url: route, revision: routeRevision });
  }

  return entries;
}

const withSerwist = withSerwistInit({
  swSrc: 'src/app/sw.ts',
  swDest: 'public/sw.js',
  swUrl: '/sw.js',
  scope: '/',
  register: true,
  reloadOnOnline: false,
  cacheOnNavigation: false,
  disable: !isProd,
  additionalPrecacheEntries: isProd ? collectPrecacheEntries() : [],
  manifestTransforms: [
    async (entries) => ({
      manifest: entries.map((e) => ({ ...e, url: e.url.replace(/\\/g, '/') })),
      warnings: [],
    }),
  ],
});

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  serverExternalPackages: ['@neslinesli93/qpdf-wasm'],
  outputFileTracingIncludes: {
    '/api/unlock-pdf': ['./node_modules/@neslinesli93/qpdf-wasm/dist/**/*'],
  },
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/javascript; charset=utf-8',
          },
          {
            key: 'Cache-Control',
            value: 'no-cache, no-store, must-revalidate',
          },
          {
            key: 'Service-Worker-Allowed',
            value: '/',
          },
        ],
      },
    ];
  },
  webpack(config, { isServer, webpack }) {
    // pdfjs-dist/build/pdf.mjs declares `var __webpack_exports__`, which collides with Next.js Webpack 5 factories
    config.resolve.alias = {
      ...config.resolve.alias,
      'pdfjs-dist$': 'pdfjs-dist/build/pdf.min.mjs',
      'pdfjs-dist/build/pdf.mjs$': 'pdfjs-dist/build/pdf.min.mjs',
    };
    if (!isServer) {
      config.plugins.push(
        new webpack.NormalModuleReplacementPlugin(/^node:/, (resource: { request: string }) => {
          resource.request = resource.request.replace(/^node:/, '');
        }),
      );
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        https: false,
        http: false,
        stream: false,
        path: false,
        zlib: false,
      };
    }
    return config;
  },
};

export default withSerwist(nextConfig);
