import type { NextConfig } from 'next';
import withSerwistInit from '@serwist/next';

const withSerwist = withSerwistInit({
  swSrc: 'src/app/sw.ts',
  swDest: 'public/sw.js',
  disable: process.env.NODE_ENV === 'development',
});

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  webpack(config) {
    // pdfjs-dist/build/pdf.mjs declares `var __webpack_exports__`, which collides with Next.js Webpack 5 factories
    config.resolve.alias = {
      ...config.resolve.alias,
      'pdfjs-dist$': 'pdfjs-dist/build/pdf.min.mjs',
      'pdfjs-dist/build/pdf.mjs$': 'pdfjs-dist/build/pdf.min.mjs',
    };
    return config;
  },
};

export default withSerwist(nextConfig);
