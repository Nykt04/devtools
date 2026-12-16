import {
  ALL_SUPPORTED_EXTENSIONS,
  ALL_SUPPORTED_MIMES,
} from '@/lib/engines/convert/formats';

export type ToolCategory = 'Image' | 'Video' | 'PDF' | 'Files';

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
    category: 'Video',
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
    category: 'Files',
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
    category: 'Files',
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
];

export function getTool(slug: string): ToolDef | undefined {
  return tools.find((t) => t.slug === slug);
}
