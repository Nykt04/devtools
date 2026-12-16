# DevTools

A privacy-first, 100% browser-local file and media utility hub built with Next.js App Router, TypeScript, Tailwind CSS, and Serwist (offline PWA). Files are processed directly in your browser using Canvas, WebAssembly, and on-device AI — nothing is ever uploaded to a server.

## Included Tools

- **Image Compressor & Converter** (`image-compressor`) — Canvas + `upng-js` for JPEG, WebP, AVIF, and quantized PNG
- **Background Remover** (`background-remover`) — On-device AI segmentation via `@imgly/background-removal`
- **Video Compressor** (`video-compressor`) — Single-threaded FFmpeg WASM (`@ffmpeg/ffmpeg`) with MP4/H.264 presets
- **PDF Compressor** (`pdf-compressor`) — Client-side page re-encoding via `pdfjs-dist` + `pdf-lib`
- **PDF Merge** (`pdf-merge`) — Lossless multi-PDF reordering and merging via `pdf-lib`
- **Unlock PDF** (`unlock-pdf`) — Authorized PDF password & restriction removal via `POST /api/unlock-pdf` (`@neslinesli93/qpdf-wasm`) with single-file and ZIP downloads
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

## Unlock PDF — Setup, Dependencies & Testing

- **Decryption engine:** Uses [`@neslinesli93/qpdf-wasm`](https://www.npmjs.com/package/@neslinesli93/qpdf-wasm) (QPDF compiled to WebAssembly) inside `POST /api/unlock-pdf`, so no native `qpdf` or Python installation is required. Run `npm install` and it works out of the box on Windows, macOS, Linux, and Vercel.
- **Security & privacy:**
  - Only decrypts PDFs with the user-supplied password (or owner-password-only PDFs that already open without a password). No brute-force or cracking logic exists.
  - Validates `%PDF-` magic bytes, enforces a 50 MB per-file limit, applies per-IP rate limiting (20 requests/minute), requires HTTPS in production (localhost exempt), never logs or stores passwords, and processes files strictly in isolated per-request memory before unlinking immediately.
- **API contract (`POST /api/unlock-pdf`):** Accepts `multipart/form-data` with fields `file` (PDF) and `password` (string, optional for owner-only PDFs). Returns `200` with `Content-Type: application/pdf` stream on success, or JSON `{ code, error }` on validation/auth failures (`400`, `401`, `403`, `413`, `422`, `429`).
- **How to test with a sample password-protected PDF:**
  1. Run the automated unit & API test suite (which generates real AES-256 user-protected and owner-only PDFs on the fly):
     ```bash
     npx vitest run src/lib/server/pdf-unlock.test.ts
     ```
  2. To generate a local sample PDF (`sample-locked.pdf`, password `secret123`) for manual UI or `curl` testing:
     ```bash
     node -e "const q=require('@neslinesli93/qpdf-wasm'),{PDFDocument}=require('pdf-lib'),fs=require('node:fs');(async()=>{const d=await PDFDocument.create();d.addPage().drawText('Hello Unlocked PDF');const p=await d.save();const m=await q({locateFile:()=>require.resolve('@neslinesli93/qpdf-wasm/dist/qpdf.wasm'),noInitialRun:true});m.FS.writeFile('/in.pdf',p);m.callMain(['--encrypt','secret123','owner123','256','--','/in.pdf','/out.pdf']);fs.writeFileSync('sample-locked.pdf',m.FS.readFile('/out.pdf'));})();"
     ```
  3. Start the dev server (`npm run dev`), visit `http://localhost:3000/tools/unlock-pdf`, upload `sample-locked.pdf`, and unlock it with `secret123` — or test the endpoint directly:
     ```bash
     curl -X POST http://localhost:3000/api/unlock-pdf -F "file=@sample-locked.pdf" -F "password=secret123" --output sample-unlocked.pdf
     ```

## Licensing Note

- **`@imgly/background-removal` is licensed under AGPL-3.0.** This is compatible with open-source AGPL distribution; if you deploy DevTools as a closed-source commercial service, obtain a commercial license from IMG.LY or swap the background removal engine isolated in [`src/lib/engines/background.ts`](./src/lib/engines/background.ts).
