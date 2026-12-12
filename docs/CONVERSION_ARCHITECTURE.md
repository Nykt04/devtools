# DevTools File Conversion Architecture

## 1. Root Causes Diagnosed & Fixed

1. **Rasterized `-> PDF` Output (`visual-render.ts`)**: `DOCX`, `XLSX`, `HTML`, and `Markdown` conversions to PDF previously rendered offscreen DOM nodes via `modern-screenshot` into JPEG bitmaps and sliced tall canvases, destroying selectable text, hyperlinks, vector borders, and embedded fonts while risking split table rows.
2. **WinAnsi-Only `pdf-lib` Renderer (`blocks.ts`)**: Fallback `blocksToPdf` embedded only `StandardFonts.Helvetica`/`Courier`, forcing Unicode characters (Cyrillic, Greek, accented scripts, CJK, currency/math symbols) to `?` or ASCII stubs.
3. **Lossy Spreadsheet Ingestion (`tabular.ts`)**: `read-excel-file` stripped ECMA-376 cell styles, number/currency/date formats, merged cells, column widths, row heights, print areas, formulas, gridlines, and charts, while `.xls` and `.pptx` formats were unsupported.
4. **PDF.js Missing Font & CMap Configuration (`pdf-reader.ts` / `pdf-layout.ts`)**: Omitting `standardFontDataUrl` and `cMapUrl` produced Standard-14 width warnings and degraded non-Latin/CID-font PDF extraction.
5. **Unnormalized PDF Geometry & Missing Decorations (`pdf-layout.ts`, `pdf-geometry.ts`)**: Rotated (`/Rotate 90/180/270`) and non-zero `CropBox` PDFs were unaligned; `/Link` annotations, vector underlines/strikethroughs, justified paragraphs, narrow table widths/indents, and DOCX vertical-spacing budgets were dropped (causing single-page spillover).
6. **Regex HTML Parser (`blocks.ts`)**: `htmlToBlocks` broke on nested containers (`<div><section>...`), inline CSS styles, `<a>`/`<u>`/`<s>`, nested lists, and `colspan`/`rowspan` tables.

---

## 2. Conversion Architecture & Engine Routing

All conversions execute **100% client-side** inside the browser (with identical deterministic execution in Node Vitest) and share a single typed intermediate model:

| Conversion Path | Engine / Codec Pipeline | Key Fidelity Features |
|---|---|---|
| `DOCX -> PDF` | `ooxml-docx-reader.ts` → `vector-pdf-renderer.ts` | Mixed portrait/landscape sections, margins, 2-col flow, styles inheritance, nested lists, `/Link` URIs, merged/shaded/bordered tables with repeated headers, running headers/footers with `{PAGE}`/`{NUMPAGES}` |
| `XLSX / XLS -> PDF` | `ooxml-spreadsheet-reader.ts` → `vector-pdf-renderer.ts` | Evaluated formulas (`<v>` + fallback evaluator), ECMA-376 number/currency/date formats, theme/tint fills, borders, merges, print areas, frozen-row repetition, fit-all-columns scaling (or column-boundary tiling), embedded images & cached-series chart PNGs |
| `PPTX -> PDF / DOCX / HTML / MD / TXT` | `ooxml-pptx-codec.ts` → `vector-pdf-renderer.ts` / `styled-export.ts` | Exact slide dimensions (`p:sldSz`), shapes sorted by coordinates, formatted text/lists/links, native `a:tbl` tables, embedded slide media |
| `HTML / MD -> PDF / DOCX` | `marked` + `html-document-parser.ts` → `vector-pdf-renderer.ts` / `styled-export.ts` | Recursive HTML tree traversal, CSS/inline style cascade, nested lists, `colspan`/`rowspan` tables, hyperlinks, Unicode vector PDFs |
| `TXT -> PDF / DOCX / HTML / MD` | `textToBlocks` → `docBlocksToStyledDocument` → `vector-pdf-renderer.ts` | Embedded TrueType `LiberationSans` preserves UTF-8 & Unicode glyphs without WinAnsi `?` loss |
| `PDF -> DOCX` | `pdfjs-loader.ts` → `pdf-layout.ts` → `pdf-layout-docx.ts` | `/Rotate` & `CropBox` transform normalization, `/Link` `ExternalHyperlink`, underlines/strikethroughs, `justify` alignment, exact narrow table widths/indents/row heights, spillover-safe vertical spacing, OCR fallback |
| `PDF -> XLSX` | `pdf-layout.ts` → `pdf-layout-xlsx.ts` → `enhanceXlsxPrintAndFreezeXml` | Lattice & stream tables, merged cells, borders/fills, typed numbers/currencies/dates, multi-page header stitching, ECMA-376 `fitToPage`/`fitToWidth="1"` & frozen header panes |
| `PDF -> PPTX` | `pdf-layout.ts` → `ooxml-pptx-codec.ts` (`pptxgenjs`) | Matching slide dimensions, positioned text boxes with links/bullets/styles, native merged tables, extracted images |
| `PDF -> HTML / MD` | `pdf-layout.ts` (`pdfDocumentLayoutToStyledDocument`) → `styled-export.ts` | Preserves 2-column reading order, merged tables, hyperlinks, lists, and embedded images |
| `XLSX / XLS ↔ CSV / TSV / JSON / YAML` | `ooxml-spreadsheet-reader.ts` + `tabular.ts` | UTF-8 serialization, typed numeric/boolean/date cells, `fitToPage` & frozen header XML |

*(Optional `Visual Page Snapshot` mode via `visual-render.ts` remains available as a secondary toggle on `DOCX -> PDF`, `HTML -> PDF`, `PDF -> DOCX`, and `PDF -> HTML`.)*

---

## 3. Dependencies & Static Asset Pipeline

- **Runtime npm additions** (all dynamically imported on conversion):
  - `@cantoo/fontkit@^2.0.12`: Registers TrueType/OpenType font embedding on `pdf-lib` without `@pdf-lib/fontkit@1.1.1` composite-glyph/subsetting bugs.
  - `@e965/xlsx@^0.20.3`: Parses legacy binary BIFF8 `.xls` spreadsheets cleanly without `xlsx@0.18.5` CVEs.
  - `pptxgenjs@^4.0.1`: Generates editable `.pptx` slide decks client-side (with `!isServer` `node:` stubbing in `next.config.ts`).
- **Local font & CMap assets (zero system binaries required)**:
  - `scripts/copy-pdf-assets.mjs` (`postinstall`, `predev`, `prebuild`) copies `node_modules/pdfjs-dist/standard_fonts/*` (including `LiberationSans-{Regular,Bold,Italic,BoldItalic}.ttf`) into gitignored `public/pdfjs/standard_fonts/`.
  - `next.config.ts` excludes `!pdfjs/**` from initial Serwist precaching and normalizes backslash manifest URLs; `src/app/sw.ts` lazily caches `/pdfjs/**`, `.ttf`, `.otf`, `.pfb`, and `.bcmap` assets with `CacheFirst` for offline PWA operation.
  - Non-Latin CJK text (`\u3000-\u9FFF`, `\uAC00-\uD7AF`) lazily fetches & caches per-script Noto Sans `.ttf` from jsDelivr on demand.

---

## 4. Known Browser-Local Trade-offs

1. **Legacy `.xls` (BIFF8) Styling**: SheetJS Community Edition extracts values, formulas, ECMA number/date formats, merges, column widths, and row heights for `.xls`, whereas full cell borders, fills, theme colors, print areas, and chart rendering apply to OOXML `.xlsx`.
2. **Excel Charts Without Cached Values**: `<c:chart>` elements render as crisp raster PNGs from cached `<c:strCache>` / `<c:numCache>` values; charts lacking cached XML series data are omitted.
3. **Complex Word Floating Shapes / WordArt**: Vector `DOCX -> PDF` handles inline/flowing text, headings, lists, links, tables, images, headers/footers, and columns; documents relying on complex floating absolute-positioned shapes can switch to the secondary `Visual Page Snapshot (Image)` option.
4. **Offline CJK Fonts**: Initial CJK PDF generation requires one online fetch for the per-script Noto Sans `.ttf` before Serwist caches it offline.
