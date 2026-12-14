# iLovePDF File Conversion Parity & System Revision Architecture

## 1. Purpose & Scope

This document presents the reverse-engineered inspection of [iLovePDF](https://www.ilovepdf.com/) file conversion capabilities, an audit of the existing DevTools conversion subsystem in `c:\SaaS-Projects\DevTools`, a detailed gap analysis, and the production architecture for bringing full conversion feature parity and workflow/quality upgrades to DevTools under a strict **100% browser-local execution** constraint.

### Scope Boundaries

- **In Scope (File Conversion Features & Workflow/Quality Revisions)**:
  - **Convert to PDF**: Word (`.docx`) to PDF, Excel (`.xlsx`/`.xls`) to PDF, PowerPoint (`.pptx`) to PDF, Images (`JPG`/`PNG`/`WebP`/`AVIF`/`GIF`/`BMP`) & Scan to PDF, HTML (`.html`/`.htm` files and pasted HTML/CSS) to PDF, plus existing Markdown/TXT/CSV/TSV/JSON to PDF paths.
  - **Convert from PDF**: PDF to Word (`.docx`), PDF to Excel (`.xlsx`), PDF to PowerPoint (`.pptx`), PDF to Images (`.jpg`/`.png`/`.webp`), PDF to PDF/A (`.pdfa` archival `.pdf`), plus existing PDF to HTML/Markdown/TXT paths.
  - **Per-Conversion Options & Batch Workflows**: Multi-file upload, compatibility gating, ordered queue management, batch ZIP packaging, scan contrast filtering, HTML viewport/page/margin/media controls, PDF image extraction vs page rendering, PDF/A-1b/2b/3b export, multi-language OCR controls, and Excel sheet layout controls.
- **Out of Scope**:
  - Broader non-conversion PDF utilities (split, rotate, organize, watermark, page numbers, unlock/protect, sign, redact, repair).
  - Existing standalone tools (`pdf-merge`, `pdf-compressor`, `image-compressor`, `background-remover`, `video-compressor`, `zip-compressor`) remain intact and unencumbered.

---

## 2. Reverse-Engineered iLovePDF Conversion Matrix vs. DevTools Audit

### 2.1 Conversion Pairs & Per-Conversion Options

| iLovePDF Tool | Format Pair(s) | iLovePDF Options & Workflow | Existing DevTools Implementation | Gap Analysis & Required Revision |
|---|---|---|---|---|
| **Word to PDF** | `.doc`, `.docx` → `.pdf` | Automatic layout, font, table, and image preservation; multi-file batch upload. | `ooxml-docx-reader.ts` → `vector-pdf-renderer.ts` (`1:1 Exact Layout`) + `visual-render.ts` (`docxBufferToExactPdf` snapshot toggle). Legacy `.doc` is rejected cleanly by `inspectOfficeContainer`. | **Minor gap**: `file-converter` is locked to single-file (`multiple: false`). Enable batch conversion and surface the browser-local `.doc` limitation clearly in the UI. |
| **Excel to PDF** | `.xls`, `.xlsx` → `.pdf` | Automatic spreadsheet-to-PDF conversion; page setup handling; batch upload. | `ooxml-spreadsheet-reader.ts` → `vector-pdf-renderer.ts` with sheet selector, formula fallback evaluation, merged cells, charts, and worksheet print areas. | **Moderate gap**: Worksheet orientation/fit-to-width are read solely from workbook XML. Add explicit PDF layout overrides (`excelPageOrientation: 'auto' \| 'portrait' \| 'landscape'`, `excelFitToWidth: boolean`) and batch support. |
| **PowerPoint to PDF** | `.ppt`, `.pptx` → `.pdf` | Slide-to-PDF conversion preserving slide layout, text, shapes, and tables; batch upload. | `ooxml-pptx-codec.ts` (`readPptxToStyledDocument`) → `vector-pdf-renderer.ts`. Legacy `.ppt` rejected cleanly. | **Minor gap**: Add multi-file batch conversion and clear `.ppt` browser-local notice in UI. |
| **JPG to PDF** (+ **Scan to PDF**) | `.jpg`, `.jpeg`, `.png`, `.webp`, `.avif`, `.gif`, `.bmp` → `.pdf` | Multi-image upload & drag/order reordering; **Orientation** (`Portrait` / `Landscape` / `Auto`); **Page size** (`Fit` / `A4` / `US Letter`); **Margins** (`No margin` / `Small` / `Big`); **Merge all images in one PDF file** vs separate PDFs; **Scan to PDF** enhancement filter. | `media.ts` (`convertImageTarget`) handles **single image only** (`multiple: false`); hardcodes fit-to-A4-bounded page size (`maxDim = 841.89`); no orientation, page size preset, margin, multi-image merge, queue reordering, or scan filter. | **Major gap**: Build dedicated `images-to-pdf.ts` engine supporting ordered multi-image queues, `pageSize` (`fit`/`a4`/`letter`), `pageOrientation` (`auto`/`portrait`/`landscape`), `margin` (`none`/`small`/`big`), `mergeIntoSinglePdf` (single PDF vs ZIP of individual PDFs), and `scanFilter` (`none`/`document`/`bw`). |
| **HTML to PDF** | `.html`, `.htm`, pasted HTML, URL → `.pdf` | URL or HTML input; **Screen size / Viewport** (`Desktop HD` 1440px, `Desktop` 1280px, `Tablet` 768px, `Mobile` 375px); **Page size** (`A3`, `A4`, `A5`, `US Letter`); **Orientation** (`Portrait` / `Landscape`); **Margins** (`No margin` / `Small` / `Big`); **One long page**; CSS `@media` (`Screen` vs `Print`). | `convertMarkupOrTextSource` accepts `.html`/`.htm` file only; offers `1:1 Exact Layout` (`html-document-parser.ts`) vs `Visual Page Snapshot` (`htmlStringToExactPdf` in `visual-render.ts`); hardcodes 794px width, A4 portrait, and 48pt margins; no paste/URL input, no `oneLongPage`, no media mode, and no external resource URL sanitization in snapshot mode. | **Major gap**: Add HTML paste + URL guard (`validateHtmlOrUrlInput`) rejecting external URLs cleanly under R3; wire `HtmlToPdfOptions` (`viewport`, `pageSize`, `pageOrientation`, `margin`, `oneLongPage`, `mediaMode`) through both `exact` and `snapshot` engines; strip external `http(s)://` and `//` resource URLs in `prepareHtmlForContainer` to prevent outbound requests and tainted canvases. |
| **PDF to Word** | `.pdf` → `.docx` | **No OCR** (digital text extraction) vs **OCR** (scanned PDFs) + **OCR language** selector; preserves layout, columns, tables, and embedded images. | `pdf-layout-docx.ts` (`Editable` mode) + `visual-render.ts` (`Snapshot` mode) + `ocr.ts` with boolean `ocrEnabled` hardcoded to `'eng'`. | **Moderate gap**: Replace binary-only OCR control with `ocrMode: 'auto' \| 'force' \| 'off'` (retaining `ocr?: boolean` backwards compatibility) and `ocrLanguage` (`eng`, `spa`, `fra`, `deu`, `por`, `ita`) with worker reset on language change. |
| **PDF to Excel** | `.pdf` → `.xlsx` | **One sheet** (merge tables/pages) vs **Multiple sheets** (per table/page); **No OCR** vs **OCR** + language. | `pdf-layout-xlsx.ts` (`pdfToEditableXlsx`) extracts tables and automatically stitches consecutive matching-header tables across pages; no user choice for One Sheet vs Multiple Sheets; English-only OCR. | **Moderate gap**: Add `excelSheetMode: 'auto' \| 'single' \| 'per-page'` (`auto` preserves cross-page stitching, `single` combines onto `Sheet1`, `per-page` emits `Page 1..N`) plus `ocrMode` and `ocrLanguage` pass-through. |
| **PDF to PowerPoint** | `.pdf` → `.pptx` | Editable slides preserving text formatting, tables, hyperlinks, and images; OCR support. | `ooxml-pptx-codec.ts` (`pdfLayoutToPptx`) via `pptxgenjs` with English-only OCR fallback. | **Minor gap**: Forward `ocrMode` and `ocrLanguage` in `pdfLayoutToPptx` and enable batch conversion. |
| **PDF to JPG** (+ PNG/WebP) | `.pdf` → `.jpg`, `.png`, `.webp` | **Page to JPG** (render every page) vs **Extract images** (pull embedded raster images); **Image quality** (`Normal` vs `High` DPI); single file or ZIP for multiple outputs. | `pdf-reader.ts` (`pdfToImages`) renders pages only at fixed `scale: 2.0` and quality `0.92`; no embedded image extraction mode; no quality/DPI selector. | **Major gap**: Implement `pdf-images.ts` (re-exported from `pdf-reader.ts`) with `mode: 'pages' \| 'extract-images'` (walking `page.getOperatorList()` for `paintImageXObject`, `paintJpegXObject`, and `paintFormXObjectBegin`/`End` without full-page `>= 0.85` skips or 16-image caps, decoding 1/3/4-channel pixels via Canvas in browser or `upng-js` in Node) and `quality: 'normal' \| 'high'`. |
| **PDF to PDF/A** | `.pdf` → archival `.pdf` (`pdfa` target) | Conformance levels: **PDF/A-1b**, **PDF/A-2b**, **PDF/A-3b** for long-term archival compliance. | **Not implemented.** | **Major gap**: Implement `pdf-pdfa.ts` supporting `1b`/`2b`/`3b`, bundled static sRGB ICC profile, uncompressed XMP `pdfaid` `/Metadata`, trailer `/ID`, active-content stripping (`/JS`, `/JavaScript`, `/AA`, JS `/OpenAction`, multimedia annotations), level-specific `useObjectStreams` & `/EmbeddedFiles` handling, and `'preserve'` vs `'flatten'` mode. |

---

## 3. Planned System Revisions (Workflow, UX & Engine Architecture)

### 3.1 Multi-File Upload, Compatibility Gating & Batch Execution

Previously, `file-converter` was configured with `multiple: false` (`src/tools/registry.ts`) and read only `peekHandoff(SLUG)[0]` (`src/tools/file-converter/index.tsx`). The revised architecture transforms `file-converter` into a full multi-file conversion workspace:

1. **Format Compatibility Intersection (`formats.ts`)**:
   - `getCommonTargetFormats(files)` computes the ordered intersection of `TARGET_FORMATS[detectFormat(file)]` across all queued files.
   - Returns `[]` if `files` is empty, any file has an unknown format, or the files share no common target format (e.g., `[clip.mp4, report.pdf]`).
2. **Homepage Router (`match-tools.ts`)**:
   - `tools` updates `file-converter` to `multiple: true`.
   - For `files.length > 1`, `matchTools` keeps `file-converter` eligible **only when `getCommonTargetFormats(files).length > 0`**, preventing nonsensical matches on mixed incompatible drops.
   - When all dropped files are PDFs (`files.length > 1 && files.every(isPdfFile)`), `pdf-merge` continues to rank `#1` ahead of `file-converter` (which remains available for batch PDF conversions such as PDF → PDF/A, PDF → DOCX, or PDF → JPG).
3. **Interactive Queue & Batch Runner (`index.ts`, `file-converter/index.tsx`)**:
   - Consumes the full `peekHandoff(SLUG)` file array on mount.
   - Users can add more files (blocking additions that yield zero common target formats with a clear inline error), reorder files up/down (critical for `JPG → PDF` page ordering), or remove individual files.
   - `convertBatch(files, options)` routes:
     - `files.length === 1` → `convertFile(files[0], options)` (direct single-file output).
     - All files satisfy `isImageFormat(src)` and `target === 'pdf'` → `convertImagesToPdf(files, options)` (single merged PDF or ZIP of separate PDFs depending on `mergeIntoSinglePdf`).
     - Multi-file general batch → sequential execution with `setTimeout(0)` cooperative UI yielding between items, `AbortSignal` cancellation checks, progress scaling `[i / N, (i + 1) / N]`, per-file error prefixing (`${file.name}: ...`), filename deduplication via `dedupeName`, and single `converted-${target}.zip` archive output via `fflate`.

### 3.2 HTML Paste & URL Policy (`validateHtmlOrUrlInput`)

To mirror iLovePDF's HTML-to-PDF workflow while obeying R3:

- Empty-state mode switch in `file-converter`: **Upload Files** vs **Paste HTML / URL**.
- `validateHtmlOrUrlInput(raw)` rejects empty inputs and any explicit or bare URL (`https://...`, `http://...`, `//...`, `www.example.com`, `example.com/path` without HTML `<` tags) with an actionable explanation of browser CORS and zero-upload guarantees, instructing the user to save the page (`Ctrl+S`) or paste its HTML source.
- Valid pasted HTML is wrapped in a synthetic `File([html], 'pasted.html', { type: 'text/html' })` and processed identically to uploaded `.html` files.

### 3.3 Shared Contracts (`src/lib/engines/convert/formats.ts` & `options.ts`)

1. **`formats.ts`**:
   - Adds `'pdfa'` to `FileFormat`, `FORMAT_INFO.pdfa` (`label: 'PDF/A'`, `ext: '.pdf'`, `mime: 'application/pdf'`, `shortDesc: 'Archival ISO PDF/A'`), `TARGET_FORMATS.pdf` (`[..., 'pdfa', ...]`), and `TARGET_FORMATS.pdfa = []` (output-only target).
   - Exports `IMAGE_FORMATS`, `isImageFormat`, and `getCommonTargetFormats`.
2. **`options.ts`**:
   - Centralizes strongly-typed option unions, interfaces (`ImageToPdfOptions`, `HtmlToPdfOptions`, `PdfToImageOptions`, `PdfToPdfAOptions`), defaults (`DEFAULT_*`), and layout constants (`MARGIN_PT`, `HTML_VIEWPORT_WIDTH_PX`, `PAGE_SIZE_PT`, `OCR_LANGUAGES`, `OCR_LANGUAGE_LABELS`, `resolvePageDimensionsPt`).
3. **`index.ts`**:
   - Extends `ConvertOptions` with `ocrMode`, `ocrLanguage`, `excelSheetMode`, `excelPageOrientation`, `excelFitToWidth`, `imageToPdf`, `htmlToPdf`, `pdfToImage`, and `pdfToPdfA`, and exports `convertImagesToPdf`, `convertBatch`, and `validateHtmlOrUrlInput`.

### 3.4 Preserved Compatibility & UI Invariants

- `src/tools/registry.ts` maintains exactly 7 tools (`tools.length === 7`) so navigation, command palette, SEO metadata checks, and `core.test.ts` remain green.
- `FORMAT_INFO.pdfa` avoids matching `/PDF Portable Document Format/i` so existing E2E selectors for standard PDF targets remain unambiguous.
- `file-converter/index.tsx` retains existing button labels/accessibility roles (`Editable 1:1 Word`, `1:1 Exact Layout`, `Enable local OCR for scanned PDF pages` checked by default, `Convert to ...`) and enforces `min-w-0 flex-1 truncate` on queued file rows for zero horizontal overflow at `375x812`.

---

## 4. R3: 100% Browser-Local Execution Boundaries & Technical Limitations

All parsing, OCR, rendering, and serialization execute strictly inside browser memory with **zero user file uploads** to any remote server. Pure client-side execution introduces five hard technical boundaries that are explicitly handled and surfaced in DevTools:

1. **External URLs & Remote Assets in HTML → PDF**:
   - **Boundary**: Browsers enforce Same-Origin Policy / CORS; client-side fetching of arbitrary external pages (`https://...`) fails for most sites and violates zero-outbound-data isolation. Even inside local HTML files, external `<script src>`, `<link href>`, `<img src>`, or CSS `url(...)` references would trigger outbound network requests or taint HTML5 canvases.
   - **Mitigation**: `validateHtmlOrUrlInput` rejects URLs locally with instructions to save (`Ctrl+S`) or paste HTML source. In `visual-render.ts` (`prepareHtmlForContainer`), all external `http(s)://` and `//` resource URLs (`<script>`, `<link>`, `<iframe>`, `<object>`, `<embed>`, `<video>`, `<audio>`, `<source>`, `<track>`, `img[src/srcset]`, CSS `@import`/`url(...)`, and `on*` handlers) are stripped or neutralized prior to DOM mounting, preserving `data:`, `blob:`, and `<a href>` hyperlinks.

2. **Legacy Binary Office Containers (`.doc`, `.ppt`)**:
   - **Boundary**: Pre-OOXML OLE2 binary `.doc` and `.ppt` formats require complex native binary parsers or server-side LibreOffice instances unavailable in lean browser JavaScript (unlike `.xls`, which is supported via `@e965/xlsx`).
   - **Mitigation**: Container inspection (`inspectOfficeContainer`) and format validation cleanly reject `.doc` and `.ppt` files with a clear explanation directing users to re-save as `.docx` or `.pptx`.

3. **Pure-JS PDF/A Conformance Limits**:
   - **Boundary**: Pure JavaScript (`pdf-lib`) cannot recover missing proprietary desktop fonts from arbitrary third-party PDFs or re-distill CMYK/device color spaces via Ghostscript/veraPDF, nor may the engine fetch `.icc` profiles from external CDNs at runtime.
   - **Mitigation**: `pdf-pdfa.ts` embeds a static IEC 61966-2-1 sRGB ICC v2 profile byte array directly in code. It offers:
     - **Preserve Vectors + PDF/A Metadata** (`preserve`): embeds the sRGB `/OutputIntents` (`GTS_PDFA1`), writes uncompressed XMP `pdfaid` `/Metadata`, guarantees trailer `/ID`, strips interactive scripts/actions/multimedia (`/JS`, `/JavaScript`, `/AA`, `/RichMedia`, etc.), and enforces level rules (`useObjectStreams: false` + `/EmbeddedFiles`/`/AF` removal for `1b`; `useObjectStreams: true` with attachment removal for `2b` and retention for `3b`).
     - **Flatten to Self-Contained sRGB** (`flatten`, browser-only): rasterizes pages to sRGB canvas images inside a font-free PDF/A container.
     - UI surfaces a clear notice that strict regulatory veraPDF certification may require desktop/server verification when source documents contain unembedded fonts.

4. **OCR Runtime & Language Pack Downloads**:
   - **Boundary**: Multi-language OCR requires Tesseract.js (~15 MB WASM runtime plus per-language `.traineddata.gz` models). Bundling all language models upfront would bloat the initial PWA payload.
   - **Mitigation**: Models load on demand only when OCR runs and are cached offline by Serwist (`CacheFirst`). English (`eng`) remains the default so standard flows incur no extra language downloads, and `ocr.ts` tracks `workerLanguage` and resets the cached worker whenever the user switches languages (`eng`, `spa`, `fra`, `deu`, `por`, `ita`).

5. **Client Memory, Canvas Dimensions & Cooperative Responsiveness**:
   - **Boundary**: High-DPI rendering (`scale` up to `3.5` or long-page HTML captures) and large batches share tab RAM and browser canvas dimension caps (typically 8,192–16,384 px).
   - **Mitigation**: Canvas dimensions are bounded (`MAX_CANVAS_DIM = 8192`, `MAX_PDF_PAGE_HEIGHT = 14400` pt), oversized long-page HTML captures tile cleanly onto a single PDF page without exceeding canvas limits, batch execution yields (`setTimeout(0)`) between files, and `AbortSignal` cancels active work cleanly.

---

## 5. Disjoint Milestone Plan & Verification Strategy

| Milestone | Scope | Owned Files | Primary Verification |
|---|---|---|---|
| **M1: Architecture Doc & Shared Contracts** | Write inspection/gap analysis/architecture doc; add `pdfa`, `IMAGE_FORMATS`, `isImageFormat`, `getCommonTargetFormats` to `formats.ts`; create `options.ts`. | `docs/ilovepdf-conversion-architecture.md`, `src/lib/engines/convert/formats.ts`, `src/lib/engines/convert/options.ts` | `npx tsc --noEmit` |
| **M2: PDF-From Conversion Engines** | `pdf-pdfa.ts`, `pdf-images.ts` (`pages` & `extract-images`), `ocr.ts` language switching, `ocrMode`/`ocrLanguage` in `pdf-layout.ts`/`pdf-reader.ts`/`pdf-layout-docx.ts`/`ooxml-pptx-codec.ts`, `excelSheetMode` in `pdf-layout-xlsx.ts`. | `pdf-pdfa.ts`, `pdf-images.ts`, `ocr.ts`, `pdf-layout.ts`, `pdf-layout-xlsx.ts`, `pdf-layout-docx.ts`, `ooxml-pptx-codec.ts`, `pdf-reader.ts` | Type-check & engine module checks |
| **M3: To-PDF Conversion Engines** | `images-to-pdf.ts`, `media.ts` (`imageToPdf` forwarding & error wrapping), `html-document-parser.ts` & `visual-render.ts` (`HtmlToPdfOptions` + external URL stripping), `ooxml-spreadsheet-reader.ts` (orientation/fit overrides). | `images-to-pdf.ts`, `media.ts`, `html-document-parser.ts`, `visual-render.ts`, `ooxml-spreadsheet-reader.ts` | Type-check & PDF output checks |
| **M4: Router, Batch Engine & Registry** | Wire M1–M3 in `convert/index.ts` (`convertBatch`, `convertImagesToPdf`, empty-file & `validateHtmlOrUrlInput`); update `registry.ts`, `match-tools.ts`, and `core.test.ts`. | `convert/index.ts`, `src/tools/registry.ts`, `src/lib/match-tools.ts`, `src/lib/core.test.ts` | `npm test` (existing + updated tests pass) |
| **M5: File Converter UI/UX Upgrade** | Upgrade `file-converter/index.tsx` for multi-file queues, HTML paste/URL mode, per-conversion option panels, R3 notices, and mobile layout safety. | `src/tools/file-converter/index.tsx` | `npm run lint` & `npm run build` |
| **M6: Parity Unit & E2E Test Suite** | Comprehensive Vitest unit/integration tests (`ilovepdf-parity.test.ts`) and Playwright Chromium E2E tests (`e2e/ilovepdf-conversions.spec.ts`) asserting zero console/page errors and zero outbound file-data requests. | `src/lib/engines/convert/ilovepdf-parity.test.ts`, `e2e/ilovepdf-conversions.spec.ts` | `npm test`, `npm run lint`, `npm run build`, `npm run e2e` |

### Verification Criteria

- **Static & Type Safety**: `npx tsc --noEmit` and `npm run lint` pass with zero errors.
- **Unit & Integration (`npm test`)**: Every new/revised engine path, option combination, batch/intersection helper, and error condition (empty 0-byte files, encrypted/corrupt inputs, external URLs, PDFs with zero embedded images) produces valid output or actionable error messages.
- **End-to-End & Privacy (`npm run e2e`)**: Real Chromium tests verify UI workflows, downloads, mobile `375x812` layout integrity, zero `pageerror`/`console.error`, and zero outbound network requests carrying user file data.
