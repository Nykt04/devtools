# File Conversion Fidelity Implementation Plan

> **Execution:** Follow this plan task-by-task within the user-authorized scope.

**Goal:** Re-architect DevTools' browser-local conversion pipeline so bidirectional PDF, Word, Excel, PowerPoint, HTML, Markdown, and CSV/TXT conversions preserve vector typography, tables, formulas, pagination, links, and layouts.

**Architecture:** Replace raster DOM slicing and lossy regex/tabular parsers with a rich `StyledDocument` intermediate representation, `pdf-lib` + `@cantoo/fontkit` vector PDF renderer, direct OOXML readers/codecs (`fflate` + cross-env XML parser + lazy `pptxgenjs`/`@e965/xlsx`), and a `/Rotate`/link/decoration-aware `PDF -> Editable` engine.

**Tech Stack:** Next.js 16.5 (Webpack + Serwist PWA), TypeScript, `pdf-lib`, `@cantoo/fontkit`, `pdfjs-dist`, `docx`, `fflate`, `@e965/xlsx`, `pptxgenjs`, `marked`, `upng-js`, `tesseract.js`, Vitest, Playwright.

---

### Task 1: Dependencies, PDF.js Assets & Bundler Config
- **Files:** `package.json`, `.gitignore`, `scripts/copy-pdf-assets.mjs`, `next.config.ts`, `src/app/sw.ts`
- **Verify:** `node scripts/copy-pdf-assets.mjs` populates `public/pdfjs/standard_fonts/LiberationSans-Regular.ttf`.

### Task 2: PDF.js Loader, Office Container Guard & Rich Document IR
- **Files:** `src/lib/engines/convert/pdfjs-loader.ts`, `src/lib/engines/pdf.ts`, `src/lib/engines/convert/document-ir.ts`, `src/lib/engines/convert/styled-export.ts`, `src/lib/engines/convert/ooxml-xml.ts`
- **Verify:** `openPdfDocument` loads with `standardFontDataUrl` + `cMapUrl` without stderr warnings and separates password errors from corrupt PDF errors.

### Task 3: True Vector & Unicode PDF Renderer
- **Files:** `src/lib/engines/convert/pdf-font-pack.ts`, `src/lib/engines/convert/vector-pdf-renderer.ts`
- **Verify:** Renders mixed-orientation sections, Unicode/CJK fonts, `/Link` annotations, running `{PAGE}/{NUMPAGES}` headers/footers, repeated table headers, and fit-all-columns tables.

### Task 4: OOXML & HTML/Markdown Readers/Codecs
- **Files:** `src/lib/engines/convert/ooxml-docx-reader.ts`, `src/lib/engines/convert/spreadsheet-format.ts`, `src/lib/engines/convert/ooxml-spreadsheet-reader.ts`, `src/lib/engines/convert/ooxml-pptx-codec.ts`, `src/lib/engines/convert/html-document-parser.ts`
- **Verify:** Parses `.docx`, `.xlsx`, `.xls`, `.pptx`, and nested HTML into `StyledDocument` and converts `PdfDocumentLayout -> .pptx`.

### Task 5: Upgrade `PDF -> Editable` Engine
- **Files:** `src/lib/engines/convert/pdf-reader.ts`, `src/lib/engines/convert/pdf-geometry.ts`, `src/lib/engines/convert/pdf-table-detector.ts`, `src/lib/engines/convert/pdf-layout.ts`, `src/lib/engines/convert/pdf-layout-docx.ts`, `src/lib/engines/convert/pdf-layout-xlsx.ts`, `src/lib/engines/convert/tabular.ts`
- **Verify:** `/Rotate` & `CropBox` transforms, `/Link` & underline/strike extraction, `justify` alignment, narrow table widths, overflow-free DOCX spacing, and ECMA-376 ordered XLSX `pageSetup` + freeze panes.

### Task 6: Formats Registry, Router & Converter UI
- **Files:** `src/lib/engines/convert/formats.ts`, `src/lib/engines/convert/index.ts`, `src/tools/file-converter/index.tsx`, `src/tools/registry.ts`
- **Verify:** Supports `.pptx` and `.xls`, routes `-> PDF` through `vector-pdf-renderer.ts`, keeps existing E2E labels intact.

### Task 7: Automated Tests, E2E & Architecture Documentation
- **Files:** `src/lib/engines/convert/fidelity.test.ts`, `src/lib/engines/convert/convert.test.ts`, `e2e/smoke.spec.ts`, `docs/CONVERSION_ARCHITECTURE.md`
- **Verify:** `npx vitest run`, `npm run lint`, `npm run build`, `npx playwright test` all exit `0`.
