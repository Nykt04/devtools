# DevTools — Design Specification

## Brand Identity & Visual Direction

- **Project Name**: `DevTools` (placeholder name; swap via central brand config if a custom domain/name is chosen later)
- **Logo Reference**: [devtools-logo.jpg](./assets/devtools-logo.jpg)
- **Mark Concept**: Minimalist faceted hexagon/cube modular mark inside a rounded squircle container.
- **Color Palette**:
  - Deep Slate Container: `#0F172A`
  - Electric Indigo Accent: `#6366F1`
  - Cyan-Teal Accent: `#06B6D4`
- **Implementation Plan for Assets**: Author a crisp inline SVG React component from this mark for the header/hero, plus `192×192` and `512×512` PWA manifest icons and a `32×32` favicon during implementation.

---

## Understanding Summary

- **What is being built**: A privacy-first, Jellykit-inspired web utility hub (`Next.js App Router + TypeScript + Tailwind CSS`) launching with a focused 6-tool MVP:
  1. **Image Compressor / Converter**
  2. **Background Remover**
  3. **Video Compressor**
  4. **PDF Compressor**
  5. **PDF Merge**
  6. **ZIP / File Compressor**
- **Core UX**:
  - Homepage **Universal File Dropzone** (drop any supported file -> auto-detects type and suggests matching tools).
  - **`Cmd+K` / `Ctrl+K` Command Palette** for instant tool search and keyboard navigation.
  - Dedicated **static SEO-friendly route** (`/tools/[slug]`) per tool.
  - **Offline-ready PWA** (installable app shell + runtime-cached tool engines).
- **Why it exists**: Capture organic search traffic with fast, zero-signup, private utilities at near-$0 hosting cost, while leaving room for future monetization.
- **Who it is for**: General web users, creators, and developers who want quick file/media transformations without installing desktop software or uploading private files to remote servers.
- **Key constraints**:
  - **100% browser-local processing** (JS, Canvas, WASM, WebGPU) — zero file bytes leave the user's device.
  - Static/SSR-friendly architecture deployed to **Vercel** or **Cloudflare Pages**.
  - Clean registry pattern so adding future tools is self-contained and low-friction.
- **Explicit non-goals (v1)**:
  - No user accounts or authentication.
  - No backend file uploads, cloud storage, or server-side processing.
  - No payment/freemium gating in v1.
  - No generic batch-queue mode across single-file tools (multi-file input is scoped only to tools where it is inherent: **PDF Merge** and **ZIP / File Compressor**).
  - No 500-tool catalog bloat at launch.

---

## Assumptions & Non-Functional Requirements

- **Performance**: Core routes stay fast for SEO/LCP by lazy-loading heavy runtimes (FFmpeg WASM, ONNX background removal model, PDF/ZIP engines) only when the user opens/runs that tool. Long operations report progress and support cancellation. Soft/hard file-size caps protect browser memory.
- **Scale**: Static/edge hosting on Vercel or Cloudflare Pages scales to high traffic with minimal cost; heavy WASM/ONNX binaries are fetched once and cached in the browser.
- **Security & Privacy**: Zero file data leaves the user's device; no telemetry on file contents or filenames; no authentication attack surface in v1.
- **Reliability & Compatibility**: Targets modern desktop browsers (Chrome, Edge, Firefox, Safari) with responsive mobile layouts (including clear low-RAM notices for heavy video/AI tasks). PWA caches the app shell and previously used tools for offline operation.
- **Maintenance & Ownership**: Solo-developer friendly — adding a new tool requires one self-contained tool module and one `toolRegistry` entry without touching global routing, sitemap, or search plumbing.

---

## Decision Log

| # | Decision | Alternatives Considered | Rationale |
|---|----------|-------------------------|-----------|
| 1 | Public free SEO-driven web app | Paid SaaS from day 1; personal portfolio; internal company hub | Maximizes organic search growth and user adoption while keeping future monetization options open. |
| 2 | 100% browser-local processing | Hybrid (local + server for video/AI); backend-first processing | Eliminates server compute/storage bills (~$0 hosting) and provides an authentic zero-upload privacy guarantee. |
| 3 | Focused 6-tool media & file MVP | Ultra-lean 3-tool MVP; broad 15–20 tool launch | High search volume across images, video, PDF, and ZIP while exercising every core engine pattern without launch bloat. |
| 4 | Core UX: Universal Dropzone + `Cmd+K` + Offline PWA; defer generic batch queue | Full multi-file batch queue across all tools; basic link directory | Delivers signature Jellykit-style instant utility UX without adding complex queue state for single-file tools in v1. |
| 5 | **Option A**: Registry-driven single Next.js App Router app + lazy client islands | Option B: Multi-threaded COOP/COEP + external R2 asset CDN; Option C: Turborepo monorepo | Simplest deployment, avoids COOP/COEP conflicts with future third-party embeds/ads, and avoids premature monorepo overhead (YAGNI). |
| 6 | Browser engine stack: Canvas + `upng-js`, `@imgly/background-removal`, `@ffmpeg/ffmpeg` (single-threaded), `pdf-lib` + `pdfjs-dist`, `fflate`, `@serwist/next` | Squoosh/mozjpeg WASM; multi-threaded FFmpeg WASM; IndexedDB job history | Minimizes bundle weight and cross-origin header friction while covering all 6 tools reliably in standard browser contexts. |
| 7 | Brand mark: Minimalist faceted hexagon/cube in `#0F172A`, `#6366F1`, `#06B6D4` | Text-only wordmark; multi-color icon pack | High contrast at both hero scale and 32px favicon size; easily authored as a crisp inline SVG. |

---

## Final Design

### 1. Architecture & Folder Structure

```text
src/
├── app/
│   ├── layout.tsx              # App shell, DevTools SVG logo, Cmd+K provider, PWA manifest
│   ├── page.tsx              # Homepage: Universal Dropzone + categorized tool grid
│   ├── sitemap.ts              # Auto-generated from toolRegistry
│   └── tools/[slug]/page.tsx   # Static SEO page per tool (generateStaticParams)
├── components/                 # Shared UI: Header, UniversalDropzone, CommandPalette, ToolShell
├── lib/
│   ├── handoff-store.ts        # Ephemeral in-memory dropped-file handoff (zero disk/server I/O)
│   └── engines/                # Lazy-loaded browser processors (image, bg-remove, video, pdf, zip)
└── tools/
    ├── registry.ts             # Single source of truth for all tools
    └── <tool-slug>/index.tsx   # Self-contained client workspace per tool
```

### 2. Single Source of Truth (`toolRegistry`)

Every tool registers one typed descriptor in `src/tools/registry.ts`:
- `slug`: URL identifier (`/tools/[slug]`)
- `name`: Display name
- `category`: Grouping for homepage grid & search
- `tagline`: Concise action summary
- `icon`: Tool icon identifier
- `keywords`: Search terms for `Cmd+K`
- `accept`: `{ mimeTypes: string[], extensions: string[] }`
- `multiple`: `boolean` (`true` only for `pdf-merge` and `zip-compressor`)
- `seo`: `{ title, description, faqs }`
- `maxRecommendedMB`: Soft/hard browser memory guardrails
- `loadComponent`: `() => import('./<slug>')`

From this single registry, Next.js statically pre-renders `/tools/[slug]` via `generateStaticParams`, generates `sitemap.xml`, populates `CommandPalette`, and routes files dropped on `UniversalDropzone` to matching tools.

### 3. Shared UI Components

- **`UniversalDropzone` (Homepage)**: Accepts drag-and-drop or file picker input, inspects MIME types and file extensions (plus single vs. multiple file count), and surfaces matching tools from `toolRegistry` (e.g., dropping a `.png` suggests *Image Compressor*, *Background Remover*, and *ZIP Compressor*; dropping multiple `.pdf` files prioritizes *PDF Merge*).
- **`CommandPalette` (`Cmd+K` / `Ctrl+K`)**: Lightweight modal with instant filtering across tool names, descriptions, and keywords, supporting full keyboard navigation (`↑` / `↓` / `Enter` / `Esc`).
- **`ToolShell`**: Shared workspace wrapper for `/tools/[slug]` — displays title, "Processed locally in your browser" badge, tool dropzone/controls, progress + cancel bar, before-vs-after size diff, download button, and below-the-fold SEO FAQ content.

### 4. Tool Engines (Lazy-Loaded Client Islands)

All engines are loaded dynamically via `import()` only when their tool is active:

1. **Image Compressor / Converter**: Native browser `Canvas` + `createImageBitmap` for JPEG/WebP/AVIF/PNG resize and format conversion, paired with `upng-js` for true lossy PNG quantization.
2. **Background Remover**: `@imgly/background-removal` (browser-local ONNX/WebGPU with WASM fallback, auto-cached after first download, outputs transparent PNG).
3. **Video Compressor**: `@ffmpeg/ffmpeg` + `@ffmpeg/core` (single-threaded WASM — avoids COOP/COEP header requirements; quality/resolution presets, live progress reporting, and cancellation via `ffmpeg.terminate()`).
4. **PDF Compressor**: `pdf-lib` + `pdfjs-dist` with selectable compression presets that re-encode page bitmaps/images and rebuild the PDF, reporting exact percentage saved. *(Note: UI clearly labels that strong rasterized compression trades text selectability for higher size reduction.)*
5. **PDF Merge**: Reuses `pdf-lib` — multi-file drop, drag/button page-order reordering, and instant client-side PDF merge.
6. **ZIP / File Compressor**: `fflate` (~8 KB, fast async ZIP archive creation and extraction across multiple files/folders).

### 5. Data Flow, Memory Hygiene & Offline PWA

1. **Drop / Pick**: User drops file(s) on the homepage `UniversalDropzone` or inside `/tools/[slug]`.
2. **In-Memory Handoff**: From the homepage, `handoffStore` (`src/lib/handoff-store.ts`) holds `File[]` transiently in RAM and navigates via `router.push('/tools/<slug>')`. The target tool consumes and clears `handoffStore` on mount — nothing touches `localStorage`, IndexedDB, cookies, or a server. Refreshing mid-handoff safely falls back to the tool's empty dropzone.
3. **Two-Phase Engine Initialization**:
   - Lightweight engines (Image, PDF Merge, ZIP) execute immediately (<100 ms init).
   - Heavy engines (Video Compressor, Background Remover) display a clear two-phase progress indicator: **Phase 1: Downloading local engine/model (cached for future & offline use)** -> **Phase 2: Processing on your device**.
4. **ObjectURL Cleanup**: Engines return `{ blob, filename, originalBytes, outputBytes }`. Previews and downloads use `URL.createObjectURL(blob)` and explicitly call `URL.revokeObjectURL(...)` on reset, re-run, or unmount to prevent tab memory leaks.
5. **Offline PWA (`@serwist/next`)**:
   - **Precached on install**: App shell, homepage, all 6 static `/tools/[slug]` pages, CSS, and lightweight JS engines (Image, PDF, ZIP work offline immediately after first visit).
   - **Runtime-cached (`CacheFirst`)**: FFmpeg WASM core and ONNX background-removal model assets are cached on first use so subsequent runs are fast and work offline.

### 6. Guardrails, Error Handling & Edge Cases

- **Pre-execution validation**: Validate both MIME type and filename extension (handles OS/browser cases that omit MIME for `.mkv` or `.webp`), and enforce soft warning / hard cap thresholds per tool (e.g., warn >150 MB and block >350 MB on Video Compressor; display low-RAM caution on mobile).
- **Clear failure states**: Catch and translate common failures — password-protected or corrupted PDFs, unsupported video codecs, offline uncached model fetch, or browser out-of-memory errors — with a one-click **Reset / Try another file** button.
- **Honest compression feedback**: If compressed output is larger than the input (e.g., already-optimized JPEG/MP4/ZIP), notify the user clearly and offer the original file or lower-quality preset instead of silently serving a larger file.
- **Clean cancellation**: Every async processor supports cancellation (`AbortController` for Canvas/PDF/ZIP/AI; `ffmpeg.terminate()` + fresh re-init on next run for Video) and immediately revokes temporary `ObjectURL`s.
- **ZIP duplicate filename deduplication**: Auto-rename colliding entries (`photo.png` -> `photo (1).png`) so archives never silently overwrite files.
- **Offline uncached-engine notice**: If the user is offline and opens Video Compressor or Background Remover before ever caching its binary, display *"Connect once to download the local engine (~30–45 MB)"* instead of an opaque network error.
- **Safari Canvas codec fallback**: Avoid `SharedArrayBuffer` dependencies and fall back cleanly to JPEG/PNG if an output MIME (such as AVIF/WebP) is unsupported by the browser's `canvas.toBlob` implementation.

### 7. Testing Strategy

- **Unit tests (Vitest)**:
  - `toolRegistry` schema and slug uniqueness integrity.
  - MIME/extension matcher for `UniversalDropzone`.
  - `handoffStore` set/consume/clear lifecycle.
  - `fflate` ZIP filename deduplication and round-trip compression.
  - `pdf-lib` PDF merge verification.
- **E2E smoke tests (Playwright)**:
  - Homepage render, `Cmd+K` search and navigation, universal dropzone -> tool handoff, SEO `<title>`/meta verification across `/tools/[slug]`, and real file-in/file-out checks for Image, PDF Merge, and ZIP tools.
- **Manual browser verification**:
  - Video Compressor, Background Remover (cold download + cached reload), and PWA offline reload in Chrome/Edge.

---

## Known Risks & Open Trade-offs

- **Single-threaded FFmpeg speed**: Running `@ffmpeg/core` without `COOP`/`COEP` is ~2–3× slower than multi-threaded WASM, traded intentionally for simpler static deployment and compatibility with future monetization scripts.
- **Mobile RAM limits**: Large video files and ONNX background removal (~40–150 MB model) can hit mobile browser tab memory limits; guarded by soft/hard size caps and device warnings.
- **Serwist build pipeline**: `@serwist/next` requires Next.js Webpack mode during production builds if Next.js defaults to Turbopack.
- **Rasterized PDF compression**: Achieving strong size reductions in pure client-side JS/WASM rasterizes PDF pages, trading selectable text for smaller file size (explicitly surfaced in the UI).
