import type { NextConfig } from 'next';
import withSerwistInit from '@serwist/next';

const withSerwist = withSerwistInit({
  swSrc: 'src/app/sw.ts',
  swDest: 'public/sw.js',
  disable: process.env.NODE_ENV === 'development',
  globPublicPatterns: ['**/*', '!pdfjs/**'],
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
