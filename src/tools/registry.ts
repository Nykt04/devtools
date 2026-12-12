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
    tagline: 'Convert PDF, Word, PowerPoint, Excel, CSV, JSON, Markdown, images, audio & video locally.',
    icon: 'ArrowLeftRight',
    keywords: [
      'convert',
      'file converter',
      'pdf to word',
      'pdf to excel',
      'pdf to pptx',
      'pptx to pdf',
      'powerpoint',
      'pdf to xlsx',
      'word to pdf',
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
      'pdf to png',
      'pdf to jpg',
      'image to pdf',
      'mp4 to mp3',
      'audio converter',
      'video converter',
      'gif',
    ],
    accept: {
      mimeTypes: ALL_SUPPORTED_MIMES,
      extensions: ALL_SUPPORTED_EXTENSIONS,
    },
    multiple: false,
    seo: {
      title: 'Free Universal File Converter — PDF, Word, Excel & Media in Browser',
      description:
        'Convert PDF to Word, Word to PDF, Excel to CSV/JSON/PDF, Markdown, images, audio, and video 100% locally in your browser with zero uploads.',
      faqs: [
        {
          q: 'Are my documents and spreadsheets uploaded to a server?',
          a: 'No. Every conversion — PDF, Word (.docx), Excel (.xlsx), CSV, JSON, Markdown, images, audio, and video — runs strictly inside your browser memory. Nothing ever leaves your device.',
        },
        {
          q: 'Which document and spreadsheet conversions are supported?',
          a: 'Convert PDF ↔ Word (.docx), PDF ↔ PowerPoint (.pptx), PDF → Excel (.xlsx)/TXT/Markdown/HTML/PNG/JPEG/WebP, Word (.docx) → PDF/HTML/Markdown/TXT, PowerPoint (.pptx) → PDF/Word/HTML/Markdown/TXT, Excel (.xlsx/.xls) ↔ CSV/TSV/JSON/YAML/HTML/Markdown/PDF/Word, and Markdown/HTML/TXT ↔ PDF/Word.',
        },
        {
          q: 'Why are legacy .doc or .ppt files not accepted?',
          a: 'DevTools supports modern Office Open XML formats (.docx, .xlsx, .pptx) and legacy .xls spreadsheets cleanly in pure browser JavaScript without server-side LibreOffice binaries. Save legacy .doc/.ppt files as .docx/.pptx first to convert them.',
        },
        {
          q: 'How does multi-page PDF to PNG/JPEG/WebP export work?',
          a: 'Single-page PDFs download directly as an image file, while multi-page PDFs automatically package every rendered page (page-1, page-2, …) into a single ZIP archive.',
        },
      ],
    },
    maxRecommendedMB: { warn: 50, block: 150 },
  },
];

export function getTool(slug: string): ToolDef | undefined {
  return tools.find((t) => t.slug === slug);
}
