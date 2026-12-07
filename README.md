# DevTools

A privacy-first, 100% browser-local file and media utility hub built with Next.js App Router, TypeScript, Tailwind CSS, and Serwist (offline PWA). Files are processed directly in your browser using Canvas, WebAssembly, and on-device AI — nothing is ever uploaded to a server.

## Included Tools

- **Image Compressor & Converter** (`image-compressor`) — Canvas + `upng-js` for JPEG, WebP, AVIF, and quantized PNG
- **Background Remover** (`background-remover`) — On-device AI segmentation via `@imgly/background-removal`
- **Video Compressor** (`video-compressor`) — Single-threaded FFmpeg WASM (`@ffmpeg/ffmpeg`) with MP4/H.264 presets
- **PDF Compressor** (`pdf-compressor`) — Client-side page re-encoding via `pdfjs-dist` + `pdf-lib`
- **PDF Merge** (`pdf-merge`) — Lossless multi-PDF reordering and merging via `pdf-lib`
- **ZIP & File Compressor** (`zip-compressor`) — Fast client-side ZIP creation & extraction via `fflate`

## Scripts

- `npm run dev` — Start local development server
- `npm run build` — Production build (`next build --webpack` for Serwist service worker bundling)
- `npm run start` — Serve production build
- `npm run lint` — Run ESLint
- `npm test` — Run Vitest unit tests
- `npm run e2e` — Run Playwright end-to-end smoke tests

## Deploying to Vercel

1. Push the repository and import it into Vercel.
2. Set `NEXT_PUBLIC_SITE_URL` (e.g., `https://yourdomain.com`) in Environment Variables so `sitemap.xml` and `robots.txt` emit canonical URLs.
3. Keep the default `npm run build` script (`next build --webpack`) so Serwist generates `public/sw.js`.

## Adding a New Tool

1. Add a pure-data `ToolDef` entry to [`src/tools/registry.ts`](./src/tools/registry.ts).
2. Create a client workspace component at `src/tools/<slug>/index.tsx` (consuming initial dropped files with `peekHandoff` / `clearHandoff` and lazily importing its processor from `src/lib/engines/`).
3. Register the dynamic (`ssr: false`) component entry in [`src/tools/components.tsx`](./src/tools/components.tsx).

Routes (`/tools/<slug>`), SEO metadata, FAQ JSON-LD, `sitemap.xml`, `Cmd+K` search, and Homepage Universal Dropzone suggestions derive automatically from `src/tools/registry.ts`.

## Licensing Note

- **`@imgly/background-removal` is licensed under AGPL-3.0.** This is compatible with open-source AGPL distribution; if you deploy DevTools as a closed-source commercial service, obtain a commercial license from IMG.LY or swap the background removal engine isolated in [`src/lib/engines/background.ts`](./src/lib/engines/background.ts).
