import {
  ALL_SUPPORTED_EXTENSIONS,
  ALL_SUPPORTED_MIMES,
  IMAGE_FORMATS,
  acceptForFormats,
  type FileFormat,
} from '@/lib/engines/convert/formats';

export type ToolCategory =
  | 'PDF'
  | 'Convert from PDF'
  | 'Convert to PDF'
  | 'Image'
  | 'Video & Audio'
  | 'Files & Data';

export interface ConverterPreset {
  sourceFormats: readonly FileFormat[];
  targetFormats: readonly FileFormat[];
  allowHtmlPaste?: boolean;
}

export interface ToolFaq {
  q: string;
  a: string;
}

export interface ToolDef {
  slug: string;
  name: string;
  category: ToolCategory;
  tagline: string;
  icon: string;
  keywords: string[];
  accept: {
    mimeTypes: string[];
    extensions: string[];
  };
  multiple: boolean;
  seo: {
    title: string;
    description: string;
    faqs: ToolFaq[];
  };
  maxRecommendedMB: {
    warn: number;
    block: number;
  };
  processingBadge?: string;
  converterPreset?: ConverterPreset;
}

function makeConverterTool(spec: {
  slug: string;
  name: string;
  category: ToolCategory;
  tagline: string;
  icon: string;
  keywords: string[];
  sourceFormats: readonly FileFormat[];
  targetFormats: readonly FileFormat[];
  allowHtmlPaste?: boolean;
  seoTitle: string;
  seoDescription: string;
  faqs: ToolFaq[];
  maxRecommendedMB?: { warn: number; block: number };
}): ToolDef {
  return {
    slug: spec.slug,
    name: spec.name,
    category: spec.category,
    tagline: spec.tagline,
    icon: spec.icon,
    keywords: spec.keywords,
    accept: acceptForFormats(spec.sourceFormats),
    multiple: true,
    seo: {
      title: spec.seoTitle,
      description: spec.seoDescription,
      faqs: spec.faqs,
    },
    maxRecommendedMB: spec.maxRecommendedMB ?? { warn: 50, block: 150 },
    converterPreset: {
      sourceFormats: spec.sourceFormats,
      targetFormats: spec.targetFormats,
      allowHtmlPaste: spec.allowHtmlPaste,
    },
  };
}

export const tools: ToolDef[] = [
  {
    slug: 'image-compressor',
    name: 'Image Compressor & Converter',
    category: 'Image',
    tagline: 'Shrink and convert PNG, JPEG, WebP, and AVIF images locally.',
    icon: 'ImageDown',
    keywords: ['compress image', 'resize', 'webp', 'avif', 'jpeg', 'png', 'convert', 'optimize'],
    accept: {
      mimeTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif', 'image/bmp'],
      extensions: ['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif', '.bmp'],
    },
    multiple: false,
    seo: {
      title: 'Free Image Compressor & Converter — Private Browser Tool',
      description:
        'Compress and convert PNG, JPEG, WebP, and AVIF images directly in your browser. Zero uploads, instant results, and full quality control.',
      faqs: [
        {
          q: 'Are my images uploaded to a server?',
          a: 'No. All resizing, compression, and format conversion happens 100% locally in your browser using Canvas and WebAssembly. Your files never leave your device.',
        },
        {
          q: 'Which output formats are supported?',
          a: 'You can export as JPEG, WebP, AVIF, or quantized PNG. If your browser does not support encoding a format like AVIF, it safely falls back to a compatible format.',
        },
        {
          q: 'How can I reduce PNG file size without switching formats?',
          a: 'Lower the quality slider while PNG is selected to apply lossy palette quantization, or switch to WebP/AVIF for even smaller files.',
        },
      ],
    },
    maxRecommendedMB: { warn: 50, block: 100 },
  },
  {
    slug: 'background-remover',
    name: 'Background Remover',
    category: 'Image',
    tagline: 'Remove image backgrounds automatically with on-device AI.',
    icon: 'Eraser',
    keywords: ['remove background', 'transparent png', 'cutout', 'ai', 'portrait', 'product photo'],
    accept: {
      mimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
      extensions: ['.png', '.jpg', '.jpeg', '.webp'],
    },
    multiple: false,
    seo: {
      title: 'Free AI Background Remover — 100% In-Browser & Private',
      description:
        'Remove backgrounds from photos and product images directly in your browser using local AI. No sign-up, no watermarks, and files never leave your device.',
      faqs: [
        {
          q: 'Do my photos stay private when removing backgrounds?',
          a: 'Yes. Background segmentation runs completely on your device via WebGPU/WebAssembly. Your photos never leave your device.',
        },
        {
          q: 'Why does the first run take longer?',
          a: 'On first use, your browser downloads the local AI segmentation model (~40 MB) and caches it for instant, offline-ready reuse on future runs.',
        },
        {
          q: 'What format is the downloaded cutout?',
          a: 'Results are exported as a transparent PNG file ready for design tools, presentations, or e-commerce listings.',
        },
      ],
    },
    maxRecommendedMB: { warn: 50, block: 100 },
  },
  {
    slug: 'video-compressor',
    name: 'Video Compressor',
    category: 'Video & Audio',
    tagline: 'Reduce MP4, MOV, and WebM video size with browser-local FFmpeg.',
    icon: 'Video',
    keywords: ['compress video', 'mp4', 'mov', 'webm', 'mkv', 'shrink video', 'ffmpeg'],
    accept: {
      mimeTypes: ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/avi', 'video/*'],
      extensions: ['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v'],
    },
    multiple: false,
    seo: {
      title: 'Free Video Compressor — Compress MP4 & MOV in Your Browser',
      description:
        'Shrink MP4, MOV, WebM, and MKV videos locally using FFmpeg WebAssembly. Choose quality and resolution presets without uploading large files.',
      faqs: [
        {
          q: 'Are my videos uploaded anywhere?',
          a: 'No. Transcoding runs locally inside your browser using FFmpeg WebAssembly, so your videos never leave your device.',
        },
        {
          q: 'Why are large videos limited or slower on mobile?',
          a: 'Browser-local video encoding holds video frames and FFmpeg WASM in tab memory. Keeping files under 150 MB ensures smooth performance without running out of RAM.',
        },
        {
          q: 'What output format do I get?',
          a: 'Compressed videos are encoded as widely compatible H.264 MP4 with AAC audio and fast-start web streaming metadata.',
        },
      ],
    },
    maxRecommendedMB: { warn: 150, block: 350 },
  },
  {
    slug: 'pdf-compressor',
    name: 'PDF Compressor',
    category: 'PDF',
    tagline: 'Shrink oversized PDFs locally with balanced or strong compression.',
    icon: 'FileDown',
    keywords: ['compress pdf', 'shrink pdf', 'reduce pdf size', 'optimize pdf'],
    accept: {
      mimeTypes: ['application/pdf'],
      extensions: ['.pdf'],
    },
    multiple: false,
    seo: {
      title: 'Free PDF Compressor — Reduce PDF Size Locally in Browser',
      description:
        'Compress large PDF documents right in your browser with zero file uploads. Pick balanced or strong compression for instant size savings.',
      faqs: [
        {
          q: 'Are sensitive PDFs safe to compress here?',
          a: 'Yes. Everything runs strictly in your browser memory—invoices, contracts, and personal documents never leave your device.',
        },
        {
          q: 'Does PDF compression affect selectable text?',
          a: 'Strong and balanced browser compression re-encodes PDF pages as optimized JPEG images inside a new PDF, which trades selectable text for major size savings on scanned or image-heavy PDFs.',
        },
        {
          q: 'What happens if my PDF is password-protected?',
          a: 'Encrypted PDFs cannot be processed without unlocking first; you will see a clear error notice and can pick another file.',
        },
      ],
    },
    maxRecommendedMB: { warn: 50, block: 150 },
  },
  {
    slug: 'pdf-merge',
    name: 'PDF Merge',
    category: 'PDF',
    tagline: 'Combine multiple PDF documents and reorder them in seconds.',
    icon: 'Files',
    keywords: ['merge pdf', 'combine pdf', 'join pdf', 'reorder pdf'],
    accept: {
      mimeTypes: ['application/pdf'],
      extensions: ['.pdf'],
    },
    multiple: true,
    seo: {
      title: 'Free PDF Merge — Combine Multiple PDFs Privately Online',
      description:
        'Merge and reorder multiple PDF files directly in your browser. Fast, lossless page merging with zero uploads or watermarks.',
      faqs: [
        {
          q: 'Do my merged PDFs ever touch a cloud server?',
          a: 'Never. Pages are copied and assembled directly in browser memory, so your documents never leave your device.',
        },
        {
          q: 'Can I reorder files before merging?',
          a: 'Yes. Use the up/down controls to arrange your PDFs in the exact sequence you want before downloading the combined document.',
        },
        {
          q: 'Does merging degrade PDF text or vector quality?',
          a: 'No. PDF Merge preserves original vector graphics, fonts, and selectable text losslessly.',
        },
      ],
    },
    maxRecommendedMB: { warn: 50, block: 150 },
  },
  {
    slug: 'unlock-pdf',
    name: 'Unlock PDF',
    category: 'PDF',
    tagline: 'Remove password protection and restrictions from authorized PDF files.',
    icon: 'Unlock',
    keywords: [
      'unlock pdf',
      'remove pdf password',
      'decrypt pdf',
      'pdf password remover',
      'remove pdf restrictions',
      'unprotect pdf',
    ],
    accept: {
      mimeTypes: ['application/pdf'],
      extensions: ['.pdf'],
    },
    multiple: true,
    seo: {
      title: 'Free Unlock PDF — Remove PDF Password Protection Securely',
      description:
        'Remove user passwords and editing or printing restrictions from PDF files you are authorized to open. Supports batch unlocking with ZIP download.',
      faqs: [
        {
          q: 'Can this tool crack or guess a forgotten PDF password?',
          a: 'No. Unlock PDF only removes protection when you provide the correct password (or when a file has owner restrictions only and opens without a password). It does not attempt brute-force or dictionary cracking.',
        },
        {
          q: 'Are my PDF files or passwords stored on the server?',
          a: 'Never. Files are decrypted in isolated memory via HTTPS and deleted immediately once unlocked. Passwords are never logged or stored.',
        },
        {
          q: 'What happens if I upload a PDF with editing restrictions but no open password?',
          a: 'Owner-password-only PDFs are detected automatically and unlocked without requiring a password. Unencrypted PDFs are flagged as not protected and skipped.',
        },
      ],
    },
    maxRecommendedMB: { warn: 50, block: 50 },
    processingBadge: 'Encrypted HTTPS transfer • Files deleted immediately after unlocking',
  },
  {
    slug: 'zip-compressor',
    name: 'ZIP & File Compressor',
    category: 'Files & Data',
    tagline: 'Bundle files into a ZIP archive or extract existing ZIPs locally.',
    icon: 'FileArchive',
    keywords: ['zip', 'unzip', 'compress files', 'archive', 'extract zip', 'bundle'],
    accept: {
      mimeTypes: ['*/*'],
      extensions: ['*'],
    },
    multiple: true,
    seo: {
      title: 'Free ZIP Compressor & Extractor — Local Browser Archive Tool',
      description:
        'Create compressed ZIP archives from multiple files or extract ZIP contents directly in your browser. No uploads, instant download.',
      faqs: [
        {
          q: 'Are my archived files kept private?',
          a: 'Yes. Compression and extraction run locally in your browser using fast WebAssembly/JavaScript—your files never leave your device.',
        },
        {
          q: 'What happens if two files have the same name?',
          a: 'Duplicate filenames are automatically renamed (e.g., photo (1).png) so nothing in your ZIP archive is silently overwritten.',
        },
        {
          q: 'Can I also extract a ZIP file?',
          a: 'Yes. Switch to Extract mode to inspect and download individual files from any standard .zip archive offline.',
        },
      ],
    },
    maxRecommendedMB: { warn: 500, block: 1500 },
  },
  {
    slug: 'file-converter',
    name: 'Universal File Converter',
    category: 'Files & Data',
    tagline:
      'Batch convert PDF, Word, PowerPoint, Excel, HTML, JPG/Scan to PDF, PDF/A, OCR, and media locally.',
    icon: 'ArrowLeftRight',
    keywords: [
      'convert',
      'file converter',
      'batch convert',
      'pdf to word',
      'pdf to excel',
      'pdf to pptx',
      'pdf to powerpoint',
      'pdf to jpg',
      'pdf to png',
      'pdf to pdfa',
      'pdf/a',
      'archival pdf',
      'jpg to pdf',
      'scan to pdf',
      'image to pdf',
      'html to pdf',
      'ocr',
      'word to pdf',
      'excel to pdf',
      'pptx to pdf',
      'powerpoint',
      'pdf to xlsx',
      'docx',
      'pptx',
      'excel',
      'xlsx',
      'xls',
      'csv',
      'tsv',
      'json',
      'yaml',
      'markdown',
      'html',
      'mp4 to mp3',
      'audio converter',
      'video converter',
      'gif',
    ],
    accept: {
      mimeTypes: ALL_SUPPORTED_MIMES,
      extensions: ALL_SUPPORTED_EXTENSIONS,
    },
    multiple: true,
    seo: {
      title: 'Free Universal File Converter — Batch PDF, PDF/A, Office, HTML & Images in Browser',
      description:
        'Batch convert PDF to Word, Excel, PowerPoint, JPG, or archival PDF/A with multi-language OCR, and turn JPG/Scan, Word, Excel, PowerPoint, or HTML into PDF 100% locally in your browser.',
      faqs: [
        {
          q: 'Are my documents, scans, and spreadsheets uploaded to a server?',
          a: 'No. Every conversion — including PDF to Word/Excel/PowerPoint/PDF-A, OCR, JPG/Scan to PDF, HTML to PDF, Office documents, and batch ZIP exports — runs strictly inside your browser memory with zero uploads.',
        },
        {
          q: 'Which document, PDF/A, HTML, and image conversions are supported?',
          a: 'Convert PDF ↔ Word (.docx) and PowerPoint (.pptx), PDF → Excel (.xlsx) with single/per-page sheets, PDF → JPG/PNG/WebP (page render or embedded image extraction), PDF → PDF/A (1b, 2b, 3b), multi-image JPG/Scan → PDF with margins, orientation, and scan filters, HTML file or pasted HTML → PDF with viewport and one-long-page presets, plus Excel/CSV/JSON/YAML/Markdown/media.',
        },
        {
          q: 'How does batch conversion work for multiple files?',
          a: 'Drop multiple compatible files to convert them together. Multiple images can merge into a single PDF or download as a ZIP of separate PDFs; other compatible batches export into one ZIP archive with deduplicated filenames.',
        },
        {
          q: 'Why are legacy .doc/.ppt files and external URLs blocked?',
          a: 'DevTools runs 100% client-side with zero server uploads. Legacy binary .doc/.ppt files require desktop/server parsers (save as .docx/.pptx first), and fetching external URLs is blocked by browser CORS and zero-upload rules (save the page as .html or paste its HTML source instead).',
        },
      ],
    },
    maxRecommendedMB: { warn: 50, block: 150 },
  },
  // Convert from PDF
  makeConverterTool({
    slug: 'pdf-to-word',
    name: 'PDF to Word',
    category: 'Convert from PDF',
    tagline: 'Convert PDFs into editable Word (.docx) documents with optional local OCR.',
    icon: 'FileText',
    keywords: ['pdf to word', 'pdf to docx', 'editable docx', 'ocr pdf', 'convert pdf'],
    sourceFormats: ['pdf'],
    targetFormats: ['docx'],
    seoTitle: 'Free PDF to Word Converter (.docx) — Local Browser Tool with OCR',
    seoDescription:
      'Convert PDF files into editable Word (.docx) documents directly in your browser with multi-language local OCR. Zero uploads and instant download.',
    faqs: [
      {
        q: 'Can I convert scanned PDFs to editable Word?',
        a: 'Yes. Enable Auto or Force OCR to run browser-local Tesseract OCR on scanned pages without uploading files to any server.',
      },
      {
        q: 'What is the difference between Editable and Visual modes?',
        a: 'Editable mode reconstructs selectable text, tables, links, and images in .docx. Visual mode embeds each page as a crisp image for pixel-identical layouts.',
      },
    ],
  }),
  makeConverterTool({
    slug: 'pdf-to-excel',
    name: 'PDF to Excel',
    category: 'Convert from PDF',
    tagline: 'Extract PDF tables into editable Excel (.xlsx) workbooks with single or per-page sheets.',
    icon: 'FileSpreadsheet',
    keywords: ['pdf to excel', 'pdf to xlsx', 'extract pdf table', 'pdf spreadsheet'],
    sourceFormats: ['pdf'],
    targetFormats: ['xlsx'],
    seoTitle: 'Free PDF to Excel Converter (.xlsx) — Extract Tables Locally',
    seoDescription:
      'Turn PDF tables into structured Excel (.xlsx) spreadsheets directly in your browser. Preserves merged cells, borders, numbers, and currencies with zero uploads.',
    faqs: [
      {
        q: 'How are multi-page PDF tables organized in Excel?',
        a: 'Choose Auto to stitch matching tables across pages, One Sheet to merge everything together, or Multiple Sheets to place each PDF page on its own tab.',
      },
      {
        q: 'Are numeric and currency columns kept as real Excel numbers?',
        a: 'Yes. Detected numbers, percentages, currencies, and dates are written as typed spreadsheet values rather than plain text.',
      },
    ],
  }),
  makeConverterTool({
    slug: 'pdf-to-powerpoint',
    name: 'PDF to PowerPoint',
    category: 'Convert from PDF',
    tagline: 'Turn PDF decks into editable PowerPoint (.pptx) slides locally in your browser.',
    icon: 'Presentation',
    keywords: ['pdf to powerpoint', 'pdf to pptx', 'pdf to slides', 'convert pdf deck'],
    sourceFormats: ['pdf'],
    targetFormats: ['pptx'],
    seoTitle: 'Free PDF to PowerPoint Converter (.pptx) — Editable Local Slides',
    seoDescription:
      'Convert PDF presentations into editable PowerPoint (.pptx) slides right in your browser, keeping text, tables, links, and embedded images private.',
    faqs: [
      {
        q: 'Are slides editable in PowerPoint and Google Slides?',
        a: 'Yes. Each PDF page is reconstructed as native PowerPoint text boxes, tables, hyperlinks, and images.',
      },
      {
        q: 'Can I batch convert multiple PDFs to PPTX at once?',
        a: 'Yes. Drop multiple PDF files to convert them together and download the results bundled in a single ZIP archive.',
      },
    ],
  }),
  makeConverterTool({
    slug: 'pdf-to-jpg',
    name: 'PDF to Image',
    category: 'Convert from PDF',
    tagline: 'Render PDF pages to JPG, PNG, or WebP — or extract embedded raster images.',
    icon: 'FileImage',
    keywords: ['pdf to jpg', 'pdf to png', 'pdf to webp', 'pdf to image', 'extract pdf images'],
    sourceFormats: ['pdf'],
    targetFormats: ['jpg', 'png', 'webp'],
    seoTitle: 'Free PDF to JPG, PNG & WebP Converter — Local Page & Image Extractor',
    seoDescription:
      'Convert PDF pages into high-resolution JPG, PNG, or WebP images, or extract original embedded photos locally in your browser with zero uploads.',
    faqs: [
      {
        q: 'What is the difference between Pages to Images and Extract Embedded Images?',
        a: 'Pages to Images renders every full PDF page at normal (~144 DPI) or high (~250–300 DPI) quality. Extract Embedded Images pulls out original raster photos stored inside the PDF.',
      },
      {
        q: 'How do multi-page PDFs download?',
        a: 'Single-page PDFs download directly as an image; multi-page PDFs automatically bundle every exported image into one ZIP archive.',
      },
    ],
  }),
  makeConverterTool({
    slug: 'pdf-to-pdfa',
    name: 'PDF to PDF/A',
    category: 'Convert from PDF',
    tagline: 'Convert PDFs into archival ISO PDF/A (1b, 2b, or 3b) with XMP & sRGB ICC profile.',
    icon: 'FileCheck2',
    keywords: ['pdf to pdfa', 'pdf/a', 'archival pdf', 'iso 19005', 'pdfa-2b'],
    sourceFormats: ['pdf'],
    targetFormats: ['pdfa'],
    seoTitle: 'Free PDF to PDF/A Archival Converter (1b, 2b, 3b) — Local Browser Tool',
    seoDescription:
      'Convert standard PDFs into long-term archival PDF/A-1b, PDF/A-2b, or PDF/A-3b files locally with embedded sRGB ICC profiles and XMP metadata.',
    faqs: [
      {
        q: 'Which PDF/A conformance level should I pick?',
        a: 'PDF/A-2b (ISO 19005-2) is recommended for most modern documents. Pick PDF/A-1b for strict legacy compatibility or PDF/A-3b if keeping embedded files.',
      },
      {
        q: 'When should I use Preserve Vectors vs Flatten?',
        a: 'Preserve Vectors keeps selectable text and vector graphics while injecting PDF/A metadata. Flatten rasterizes pages to self-contained sRGB when problematic fonts exist.',
      },
    ],
  }),
  // Convert to PDF
  makeConverterTool({
    slug: 'word-to-pdf',
    name: 'Word to PDF',
    category: 'Convert to PDF',
    tagline: 'Convert Word (.docx) documents into 1:1 selectable vector PDFs locally.',
    icon: 'FileText',
    keywords: ['word to pdf', 'docx to pdf', 'convert word to pdf', 'microsoft word pdf'],
    sourceFormats: ['docx'],
    targetFormats: ['pdf'],
    seoTitle: 'Free Word to PDF Converter (.docx) — 1:1 Local Browser Conversion',
    seoDescription:
      'Convert Microsoft Word (.docx) files into crisp, selectable PDF documents 100% locally in your browser with headers, tables, links, and pagination preserved.',
    faqs: [
      {
        q: 'Are legacy .doc files supported?',
        a: 'Browser-local conversion supports modern .docx files. Save older binary .doc files as .docx in Word or LibreOffice before converting.',
      },
      {
        q: 'Does Word to PDF preserve selectable text and hyperlinks?',
        a: 'Yes. 1:1 Exact Layout writes real vector text, Unicode fonts, links, headers/footers, and paginated tables directly to PDF.',
      },
    ],
  }),
  makeConverterTool({
    slug: 'excel-to-pdf',
    name: 'Excel to PDF',
    category: 'Convert to PDF',
    tagline: 'Convert Excel (.xlsx & .xls) spreadsheets into fit-to-width vector PDFs.',
    icon: 'FileSpreadsheet',
    keywords: ['excel to pdf', 'xlsx to pdf', 'xls to pdf', 'spreadsheet to pdf'],
    sourceFormats: ['xlsx', 'xls'],
    targetFormats: ['pdf'],
    seoTitle: 'Free Excel to PDF Converter (.xlsx & .xls) — Fit-to-Width Local Export',
    seoDescription:
      'Export Excel (.xlsx and legacy .xls) workbooks to crisp selectable PDF pages in your browser with sheet selection, orientation, and fit-to-width controls.',
    faqs: [
      {
        q: 'Can I export a single sheet or all sheets?',
        a: 'Yes. Multi-sheet workbooks let you pick a specific sheet or export all sheets into one combined PDF.',
      },
      {
        q: 'How do I prevent wide tables from splitting across pages?',
        a: 'Keep Fit-to-width enabled and pick Landscape (or Auto) orientation so wide spreadsheets scale cleanly onto each PDF page.',
      },
    ],
  }),
  makeConverterTool({
    slug: 'powerpoint-to-pdf',
    name: 'PowerPoint to PDF',
    category: 'Convert to PDF',
    tagline: 'Convert PowerPoint (.pptx) slide decks into shareable PDFs locally.',
    icon: 'Presentation',
    keywords: ['powerpoint to pdf', 'pptx to pdf', 'slides to pdf', 'deck to pdf'],
    sourceFormats: ['pptx'],
    targetFormats: ['pdf'],
    seoTitle: 'Free PowerPoint to PDF Converter (.pptx) — Private Browser Tool',
    seoDescription:
      'Convert PowerPoint (.pptx) presentations into PDF files directly in your browser with zero server uploads or watermarks.',
    faqs: [
      {
        q: 'Does PowerPoint to PDF keep slide text selectable?',
        a: 'Yes. Slide text, lists, tables, and embedded images are rendered into a clean, shareable PDF document locally.',
      },
      {
        q: 'Can I convert multiple .pptx decks at once?',
        a: 'Yes. Queue multiple .pptx files to batch convert them into a deduplicated ZIP archive.',
      },
    ],
  }),
  makeConverterTool({
    slug: 'jpg-to-pdf',
    name: 'Image / Scan to PDF',
    category: 'Convert to PDF',
    tagline: 'Combine JPG, PNG, WebP, AVIF, GIF, or BMP scans into an ordered PDF with scan filters.',
    icon: 'FileImage',
    keywords: ['jpg to pdf', 'png to pdf', 'image to pdf', 'scan to pdf', 'photos to pdf'],
    sourceFormats: IMAGE_FORMATS,
    targetFormats: ['pdf'],
    seoTitle: 'Free Image & Scan to PDF Converter (JPG, PNG, WebP) — Local Browser Tool',
    seoDescription:
      'Merge one or more JPG, PNG, WebP, AVIF, GIF, or BMP images into a custom PDF with page reordering, margins, A4/Letter sizing, and document scan filters.',
    faqs: [
      {
        q: 'Can I reorder images before creating the PDF?',
        a: 'Yes. Use the Up/Down controls on the queue to arrange pages in exact order, or switch to Separate PDFs (ZIP) to export one PDF per image.',
      },
      {
        q: 'What do the scan filters do?',
        a: 'Grayscale and High-Contrast B&W Document filters clean up photographed receipts, notes, and whiteboard scans right in your browser.',
      },
    ],
  }),
  makeConverterTool({
    slug: 'html-to-pdf',
    name: 'HTML to PDF',
    category: 'Convert to PDF',
    tagline: 'Convert .html files or pasted HTML source into paginated or one-long-page PDFs.',
    icon: 'FileCode2',
    keywords: ['html to pdf', 'webpage to pdf', 'paste html to pdf', 'convert html'],
    sourceFormats: ['html'],
    targetFormats: ['pdf'],
    allowHtmlPaste: true,
    seoTitle: 'Free HTML to PDF Converter — Upload or Paste HTML Locally',
    seoDescription:
      'Turn local .html files or pasted HTML source into PDF documents with desktop/mobile viewport presets, print media mode, and one-long-page capture.',
    faqs: [
      {
        q: 'Can I paste HTML directly without uploading a file?',
        a: 'Yes. Switch to the Paste HTML / URL tab, paste your HTML markup, and convert straight to PDF.',
      },
      {
        q: 'Why are external URLs not fetched automatically?',
        a: 'DevTools runs 100% client-side with zero server proxies. Save any webpage as .html or paste its source to convert privately.',
      },
    ],
  }),
  // Data & Markdown Converters
  makeConverterTool({
    slug: 'data-converter',
    name: 'Spreadsheet & Data Converter',
    category: 'Files & Data',
    tagline: 'Convert between Excel (.xlsx/.xls), CSV, TSV, JSON, YAML, Markdown, HTML, and PDF.',
    icon: 'Table2',
    keywords: [
      'csv to json',
      'json to csv',
      'csv to xlsx',
      'xlsx to csv',
      'json to yaml',
      'yaml to json',
      'data converter',
      'spreadsheet converter',
    ],
    sourceFormats: ['xlsx', 'xls', 'csv', 'tsv', 'json', 'yaml'],
    targetFormats: ['xlsx', 'csv', 'tsv', 'json', 'yaml', 'html', 'md', 'pdf', 'docx', 'txt'],
    seoTitle: 'Free Spreadsheet & Data Converter (CSV, JSON, YAML, Excel) — Local Tool',
    seoDescription:
      'Convert CSV, TSV, JSON, YAML, and Excel (.xlsx/.xls) files cleanly in your browser with multi-sheet support and batch ZIP exports.',
    faqs: [
      {
        q: 'Which tabular and structured data formats are supported?',
        a: 'Convert freely between Excel (.xlsx/.xls), CSV, TSV, JSON, and YAML, or export tables directly to HTML, Markdown, Word, or PDF.',
      },
      {
        q: 'Is my spreadsheet or config data ever sent to a server?',
        a: 'Never. All parsing and serialization runs strictly in browser memory.',
      },
    ],
  }),
  makeConverterTool({
    slug: 'markdown-converter',
    name: 'Markdown & Text Converter',
    category: 'Files & Data',
    tagline: 'Convert Markdown (.md), Plain Text (.txt), and HTML into PDF, Word, HTML, or Markdown.',
    icon: 'FileText',
    keywords: [
      'markdown to pdf',
      'md to pdf',
      'markdown to docx',
      'markdown to html',
      'html to markdown',
      'txt to pdf',
    ],
    sourceFormats: ['md', 'txt', 'html'],
    targetFormats: ['pdf', 'docx', 'html', 'md', 'txt'],
    allowHtmlPaste: true,
    seoTitle: 'Free Markdown & Text Converter (MD, TXT, HTML to PDF/Word) — Local Tool',
    seoDescription:
      'Convert Markdown, HTML, and plain text files into formatted PDF, Word (.docx), standalone HTML, or clean Markdown right in your browser.',
    faqs: [
      {
        q: 'Does Markdown to PDF preserve headings, lists, and code blocks?',
        a: 'Yes. Markdown is parsed locally into structured headings, paragraphs, tables, lists, and code blocks before exporting to PDF, Word, or HTML.',
      },
      {
        q: 'Can I convert HTML back to Markdown?',
        a: 'Yes. Drop an .html file (or paste HTML) and choose Markdown as the target format.',
      },
    ],
  }),
  // Audio & Video Converter
  makeConverterTool({
    slug: 'media-converter',
    name: 'Audio & Video Converter',
    category: 'Video & Audio',
    tagline: 'Convert MP4, MOV, WebM, MKV, AVI, MP3, WAV, OGG, M4A, FLAC, and Video to GIF locally.',
    icon: 'Clapperboard',
    keywords: [
      'mp4 to mp3',
      'video to gif',
      'mov to mp4',
      'webm to mp4',
      'wav to mp3',
      'flac to mp3',
      'audio converter',
      'video converter',
    ],
    sourceFormats: ['mp4', 'mov', 'webm', 'mkv', 'avi', 'mp3', 'wav', 'ogg', 'm4a', 'flac'],
    targetFormats: ['mp4', 'webm', 'mp3', 'wav', 'ogg', 'm4a', 'gif'],
    maxRecommendedMB: { warn: 150, block: 350 },
    seoTitle: 'Free Audio & Video Converter (MP4, MP3, WAV, GIF) — Local FFmpeg WASM',
    seoDescription:
      'Convert videos and audio files (MP4, MOV, WebM, MKV, AVI, MP3, WAV, OGG, M4A, FLAC) or turn clips into animated GIFs locally via browser FFmpeg.',
    faqs: [
      {
        q: 'Are large video or audio files uploaded anywhere?',
        a: 'No. Conversion runs on your device using FFmpeg WebAssembly (~30 MB downloaded once and cached offline).',
      },
      {
        q: 'Can I extract MP3 or WAV audio from a video?',
        a: 'Yes. Drop any MP4, MOV, WebM, MKV, or AVI clip and choose MP3 or WAV as the target format.',
      },
    ],
  }),
];

export function getTool(slug: string): ToolDef | undefined {
  return tools.find((t) => t.slug === slug);
}
