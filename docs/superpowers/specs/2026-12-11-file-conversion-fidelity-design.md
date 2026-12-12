# High-Fidelity Browser-Local File Conversion Pipeline — Design Specification

## 1. Intent & Why
Users converting documents and spreadsheets in DevTools (`PDF <-> DOCX`, `PDF <-> XLSX`, `XLSX/XLS -> PDF`, `PDF <-> PPTX`, `HTML/Markdown <-> PDF/DOCX`, `CSV <-> XLSX`, `PDF <-> Images`) previously received non-selectable JPEG-sliced PDFs, stripped Excel styles/merges/formulas/number-formats, lost hyperlinks/underlines, unrotated `/Rotate` PDF coordinates, and Word overflow pages. This architecture restores visual and structural fidelity across all supported formats while keeping DevTools **100% browser-local** (zero server uploads, static edge deployment, offline PWA).

## 2. Goals, Non-Goals & Anti-Goals
- **Goals**:
  1. True vector, selectable, Unicode-safe `-> PDF` output (`DOCX`, `XLSX/XLS`, `PPTX`, `HTML`, `Markdown`, `TXT -> PDF`) with embedded TrueType fonts, running headers/footers + `{PAGE}`/`{NUMPAGES}` numbering, clickable `/Link` annotations, repeated table headers across page breaks, and mixed portrait/landscape sections.
  2. High-fidelity `XLSX` (+ legacy `.xls`) ingestion preserving evaluated formula values (cached `<v>` + lightweight formula evaluator fallback), ECMA-376 number/currency/percent/date formats, merged cells, borders, fills, fonts, alignments, column widths, row heights, gridlines, print areas, fit-all-columns scaling, and embedded images / cached-series chart rendering.
  3. High-fidelity `PDF -> Editable` (`DOCX`, `XLSX`, `PPTX`, `HTML`, `Markdown`) routed through a unified `extractPdfDocumentLayout` engine supporting `/Rotate` & `CropBox` transforms, `standardFontDataUrl` + `cMapUrl`, hyperlinks, vector underlines/strikethroughs, per-run font size/family, `justify` alignment, exact table widths/indents/row heights, calibrated DOCX page-height budgets, and XLSX print/freeze-pane XML metadata.
  4. Bidirectional `PPTX` (`PDF -> PPTX`, `PPTX -> PDF/DOCX/HTML/MD/TXT`) and legacy `.xls` input support.
  5. Recursive HTML/Markdown AST parser replacing regex `htmlToBlocks`, preserving nested containers, inline styles, links, underlines, nested lists, and `colspan`/`rowspan` tables.
  6. Edge-case resilience: distinct password-protected vs. corrupted file errors (PDF `PasswordException` and OLE2 `EncryptionInfo` detection), Unicode/CJK scripts, and `tesseract.js` OCR for scanned PDFs.
- **Non-Goals**: Server-side uploads, Docker/Gotenberg, native LibreOffice binaries, ~80 MB LibreOffice WASM / `COOP`+`COEP` headers, or legacy binary `.doc`/`.ppt` parsers.
- **Anti-Goals**: Defaulting `-> PDF` to rasterized JPEGs; increasing initial page bundle size; breaking existing Playwright E2E selectors/flows.

## 3. Constraints
- 100% client-side execution under Next.js 16.5 App Router + Webpack (`next build --webpack` for `@serwist/next`), with client Webpack fallbacks for `node:*` imports in `pptxgenjs`.
- Every core conversion path must run deterministically in Node (`vitest`, `environment: 'node'`) without live network calls.

## 4. Approaches Considered
1. **Approach A — Targeted OOXML + Vector-PDF Pipeline on Current Stack *(Selected)***: Direct OOXML parsing (`fflate` + cross-env XML parser), `pdf-lib` + `@cantoo/fontkit` vector PDF renderer, upgraded `pdf-layout`, and lazy-loaded `pptxgenjs` + `@e965/xlsx`. Picked for <1s startup, true vector PDFs, mobile memory safety, and zero `COOP`/`COEP` friction.
2. **Approach B — LibreOffice WASM Worker**: Rejected (~76–85 MB download, ~250 MB+ mobile RAM spikes, `COOP`/`COEP` requirement, and does not produce editable reflowable `PDF -> DOCX/XLSX`).
3. **Approach C — Hidden iframe `window.print()`**: Rejected (breaks one-click `Blob` downloads, size reporting, mobile browsers, and headless testing).

## 5. Architecture & Key Engineering Calls
1. **Font Engine (`@cantoo/fontkit@^2.0.12`)**: Drop-in replacement for unmaintained `@pdf-lib/fontkit@1.1.1` (fixes composite glyph and `ToUnicode` subsetting bugs). Bundled `LiberationSans-*.ttf` weights embed with `{ subset: false }` for lossless round-trip extraction; per-script Noto Sans `.ttf` (`SC`/`JP`/`KR`) fetches on demand and caches offline only when CJK glyphs appear, with a custom font loader hook for offline Vitest.
2. **Spreadsheet Dependency (`@e965/xlsx@^0.20.3`) & `.xls` Scope**: Avoids `xlsx@0.18.5` npmjs CVEs. OOXML `.xlsx` gets full visual styling (borders, fills, fonts, print areas, drawings, cached-series charts); legacy `.xls` preserves structural fidelity (evaluated values, ECMA number/date formats, formulas, merges, column widths, row heights).
3. **Conversion Mode Defaults**: `1:1 Exact Layout` (`fidelity: 'exact'`) outputs selectable vector PDFs across all `-> PDF` targets. `DOCX -> PDF` and `HTML -> PDF` keep `Visual Page Snapshot (Image)` (`snapshot`) as the secondary option; `PDF -> HTML` defaults to `editable` layout with `snapshot` secondary.
4. **PWA & PDF.js Static Assets**: `scripts/copy-pdf-assets.mjs` copies `pdfjs-dist/standard_fonts` into gitignored `public/pdfjs/standard_fonts/`. `next.config.ts` excludes `!pdfjs/**` from initial `/` precache and normalizes Windows backslash manifest URLs; `src/app/sw.ts` caches `.ttf`, `.otf`, `.pfb`, and `.bcmap` lazily via `CacheFirst`.
