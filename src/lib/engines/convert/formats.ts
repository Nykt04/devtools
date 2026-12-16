export type FileFormat =
  | 'pdf'
  | 'pdfa'
  | 'docx'
  | 'pptx'
  | 'xlsx'
  | 'xls'
  | 'csv'
  | 'tsv'
  | 'json'
  | 'yaml'
  | 'md'
  | 'html'
  | 'txt'
  | 'png'
  | 'jpg'
  | 'webp'
  | 'avif'
  | 'gif'
  | 'bmp'
  | 'mp4'
  | 'mov'
  | 'webm'
  | 'mkv'
  | 'avi'
  | 'mp3'
  | 'wav'
  | 'ogg'
  | 'm4a'
  | 'flac';

export type FormatCategory = 'Document' | 'Spreadsheet & Data' | 'Image' | 'Audio & Video';

export interface FormatInfo {
  id: FileFormat;
  label: string;
  ext: string;
  mime: string;
  category: FormatCategory;
  shortDesc: string;
}

export const FORMAT_INFO: Record<FileFormat, FormatInfo> = {
  pdf: {
    id: 'pdf',
    label: 'PDF',
    ext: '.pdf',
    mime: 'application/pdf',
    category: 'Document',
    shortDesc: 'Portable Document Format',
  },
  pdfa: {
    id: 'pdfa',
    label: 'PDF/A',
    ext: '.pdf',
    mime: 'application/pdf',
    category: 'Document',
    shortDesc: 'Archival ISO PDF/A',
  },
  docx: {
    id: 'docx',
    label: 'Word (.docx)',
    ext: '.docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    category: 'Document',
    shortDesc: 'Microsoft Word document',
  },
  pptx: {
    id: 'pptx',
    label: 'PowerPoint (.pptx)',
    ext: '.pptx',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    category: 'Document',
    shortDesc: 'Microsoft PowerPoint deck',
  },
  xlsx: {
    id: 'xlsx',
    label: 'Excel (.xlsx)',
    ext: '.xlsx',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    category: 'Spreadsheet & Data',
    shortDesc: 'Microsoft Excel workbook',
  },
  xls: {
    id: 'xls',
    label: 'Excel 97-2003 (.xls)',
    ext: '.xls',
    mime: 'application/vnd.ms-excel',
    category: 'Spreadsheet & Data',
    shortDesc: 'Legacy Excel workbook',
  },
  csv: {
    id: 'csv',
    label: 'CSV',
    ext: '.csv',
    mime: 'text/csv',
    category: 'Spreadsheet & Data',
    shortDesc: 'Comma-separated values',
  },
  tsv: {
    id: 'tsv',
    label: 'TSV',
    ext: '.tsv',
    mime: 'text/tab-separated-values',
    category: 'Spreadsheet & Data',
    shortDesc: 'Tab-separated values',
  },
  json: {
    id: 'json',
    label: 'JSON',
    ext: '.json',
    mime: 'application/json',
    category: 'Spreadsheet & Data',
    shortDesc: 'Structured JSON data',
  },
  yaml: {
    id: 'yaml',
    label: 'YAML',
    ext: '.yaml',
    mime: 'text/yaml',
    category: 'Spreadsheet & Data',
    shortDesc: 'Human-readable config/data',
  },
  md: {
    id: 'md',
    label: 'Markdown',
    ext: '.md',
    mime: 'text/markdown',
    category: 'Document',
    shortDesc: 'Plain text with formatting',
  },
  html: {
    id: 'html',
    label: 'HTML',
    ext: '.html',
    mime: 'text/html',
    category: 'Document',
    shortDesc: 'Standalone web document',
  },
  txt: {
    id: 'txt',
    label: 'Plain Text',
    ext: '.txt',
    mime: 'text/plain',
    category: 'Document',
    shortDesc: 'Unformatted UTF-8 text',
  },
  png: {
    id: 'png',
    label: 'PNG',
    ext: '.png',
    mime: 'image/png',
    category: 'Image',
    shortDesc: 'Lossless raster image',
  },
  jpg: {
    id: 'jpg',
    label: 'JPEG',
    ext: '.jpg',
    mime: 'image/jpeg',
    category: 'Image',
    shortDesc: 'Compact photo format',
  },
  webp: {
    id: 'webp',
    label: 'WebP',
    ext: '.webp',
    mime: 'image/webp',
    category: 'Image',
    shortDesc: 'Modern web image',
  },
  avif: {
    id: 'avif',
    label: 'AVIF',
    ext: '.avif',
    mime: 'image/avif',
    category: 'Image',
    shortDesc: 'High-efficiency image',
  },
  gif: {
    id: 'gif',
    label: 'GIF',
    ext: '.gif',
    mime: 'image/gif',
    category: 'Image',
    shortDesc: 'Animated GIF image',
  },
  bmp: {
    id: 'bmp',
    label: 'BMP',
    ext: '.bmp',
    mime: 'image/bmp',
    category: 'Image',
    shortDesc: 'Bitmap image',
  },
  mp4: {
    id: 'mp4',
    label: 'MP4',
    ext: '.mp4',
    mime: 'video/mp4',
    category: 'Audio & Video',
    shortDesc: 'H.264 / AAC video',
  },
  mov: {
    id: 'mov',
    label: 'MOV',
    ext: '.mov',
    mime: 'video/quicktime',
    category: 'Audio & Video',
    shortDesc: 'QuickTime video',
  },
  webm: {
    id: 'webm',
    label: 'WebM',
    ext: '.webm',
    mime: 'video/webm',
    category: 'Audio & Video',
    shortDesc: 'VP8 / Vorbis web video',
  },
  mkv: {
    id: 'mkv',
    label: 'MKV',
    ext: '.mkv',
    mime: 'video/x-matroska',
    category: 'Audio & Video',
    shortDesc: 'Matroska video',
  },
  avi: {
    id: 'avi',
    label: 'AVI',
    ext: '.avi',
    mime: 'video/x-msvideo',
    category: 'Audio & Video',
    shortDesc: 'AVI video container',
  },
  mp3: {
    id: 'mp3',
    label: 'MP3',
    ext: '.mp3',
    mime: 'audio/mpeg',
    category: 'Audio & Video',
    shortDesc: 'Universal compressed audio',
  },
  wav: {
    id: 'wav',
    label: 'WAV',
    ext: '.wav',
    mime: 'audio/wav',
    category: 'Audio & Video',
    shortDesc: 'Uncompressed PCM audio',
  },
  ogg: {
    id: 'ogg',
    label: 'OGG',
    ext: '.ogg',
    mime: 'audio/ogg',
    category: 'Audio & Video',
    shortDesc: 'Ogg Vorbis audio',
  },
  m4a: {
    id: 'm4a',
    label: 'M4A',
    ext: '.m4a',
    mime: 'audio/mp4',
    category: 'Audio & Video',
    shortDesc: 'AAC audio container',
  },
  flac: {
    id: 'flac',
    label: 'FLAC',
    ext: '.flac',
    mime: 'audio/flac',
    category: 'Audio & Video',
    shortDesc: 'Lossless audio',
  },
};

export const TARGET_FORMATS: Record<FileFormat, FileFormat[]> = {
  pdf: ['docx', 'xlsx', 'pptx', 'pdfa', 'txt', 'md', 'html', 'png', 'jpg', 'webp'],
  pdfa: [],
  docx: ['pdf', 'html', 'md', 'txt'],
  pptx: ['pdf', 'docx', 'html', 'md', 'txt'],
  xlsx: ['csv', 'tsv', 'json', 'yaml', 'html', 'md', 'pdf', 'docx', 'txt'],
  xls: ['xlsx', 'pdf', 'csv', 'tsv', 'json', 'yaml', 'html', 'md', 'docx', 'txt'],
  csv: ['xlsx', 'json', 'tsv', 'yaml', 'html', 'md', 'pdf', 'docx'],
  tsv: ['xlsx', 'csv', 'json', 'yaml', 'html', 'md', 'pdf', 'docx'],
  json: ['yaml', 'xlsx', 'csv', 'tsv', 'html', 'md', 'pdf', 'docx', 'txt'],
  yaml: ['json', 'xlsx', 'csv', 'tsv', 'txt'],
  md: ['pdf', 'docx', 'html', 'txt'],
  html: ['pdf', 'docx', 'md', 'txt'],
  txt: ['pdf', 'docx', 'html', 'md'],
  png: ['pdf', 'docx', 'jpg', 'webp', 'avif'],
  jpg: ['pdf', 'docx', 'png', 'webp', 'avif'],
  webp: ['pdf', 'docx', 'png', 'jpg', 'avif'],
  avif: ['pdf', 'docx', 'png', 'jpg', 'webp'],
  gif: ['pdf', 'docx', 'png', 'jpg', 'webp'],
  bmp: ['pdf', 'docx', 'png', 'jpg', 'webp'],
  mp4: ['webm', 'mp3', 'wav', 'gif'],
  mov: ['mp4', 'webm', 'mp3', 'wav', 'gif'],
  webm: ['mp4', 'mp3', 'wav', 'gif'],
  mkv: ['mp4', 'webm', 'mp3', 'wav', 'gif'],
  avi: ['mp4', 'webm', 'mp3', 'wav', 'gif'],
  mp3: ['wav', 'ogg', 'm4a'],
  wav: ['mp3', 'ogg', 'm4a'],
  ogg: ['mp3', 'wav', 'm4a'],
  m4a: ['mp3', 'wav', 'ogg'],
  flac: ['mp3', 'wav', 'ogg', 'm4a'],
};

const EXT_ALIAS: Record<string, FileFormat> = {
  '.pdf': 'pdf',
  '.docx': 'docx',
  '.pptx': 'pptx',
  '.xlsx': 'xlsx',
  '.xls': 'xls',
  '.csv': 'csv',
  '.tsv': 'tsv',
  '.json': 'json',
  '.yaml': 'yaml',
  '.yml': 'yaml',
  '.md': 'md',
  '.markdown': 'md',
  '.html': 'html',
  '.htm': 'html',
  '.txt': 'txt',
  '.png': 'png',
  '.jpg': 'jpg',
  '.jpeg': 'jpg',
  '.webp': 'webp',
  '.avif': 'avif',
  '.gif': 'gif',
  '.bmp': 'bmp',
  '.mp4': 'mp4',
  '.m4v': 'mp4',
  '.mov': 'mov',
  '.webm': 'webm',
  '.mkv': 'mkv',
  '.avi': 'avi',
  '.mp3': 'mp3',
  '.wav': 'wav',
  '.ogg': 'ogg',
  '.m4a': 'm4a',
  '.flac': 'flac',
};

const MIME_ALIAS: Record<string, FileFormat> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-excel': 'xls',
  'text/csv': 'csv',
  'text/tab-separated-values': 'tsv',
  'application/json': 'json',
  'text/json': 'json',
  'text/yaml': 'yaml',
  'application/x-yaml': 'yaml',
  'application/yaml': 'yaml',
  'text/markdown': 'md',
  'text/x-markdown': 'md',
  'text/html': 'html',
  'text/plain': 'txt',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'video/avi': 'avi',
  'video/x-msvideo': 'avi',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/flac': 'flac',
};

export const ALL_SUPPORTED_EXTENSIONS: string[] = Object.keys(EXT_ALIAS);
export const ALL_SUPPORTED_MIMES: string[] = Object.keys(MIME_ALIAS);

export function detectFormat(file: { name: string; type: string }): FileFormat | null {
  const name = file.name || '';
  const dotIdx = name.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < name.length - 1) {
    const ext = name.slice(dotIdx).toLowerCase();
    if (EXT_ALIAS[ext]) return EXT_ALIAS[ext];
  }
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  if (mime && MIME_ALIAS[mime]) return MIME_ALIAS[mime];
  return null;
}

export const IMAGE_FORMATS: readonly FileFormat[] = [
  'png',
  'jpg',
  'webp',
  'avif',
  'gif',
  'bmp',
];

const IMAGE_FORMAT_SET = new Set<FileFormat>(IMAGE_FORMATS);

export function isImageFormat(fmt: FileFormat): boolean {
  return IMAGE_FORMAT_SET.has(fmt);
}

export function getFormatInfo(format: FileFormat): FormatInfo {
  return FORMAT_INFO[format];
}

export function getTargetFormats(source: FileFormat): FormatInfo[] {
  return TARGET_FORMATS[source].map((id) => FORMAT_INFO[id]);
}

export function getCommonTargetFormats(
  files: ReadonlyArray<{ name: string; type: string }>,
): FormatInfo[] {
  if (files.length === 0) return [];

  const firstSource = detectFormat(files[0]);
  if (!firstSource) return [];

  let common = [...TARGET_FORMATS[firstSource]];
  if (common.length === 0) return [];

  for (let i = 1; i < files.length; i++) {
    const src = detectFormat(files[i]);
    if (!src) return [];
    const allowed = new Set<FileFormat>(TARGET_FORMATS[src]);
    common = common.filter((id) => allowed.has(id));
    if (common.length === 0) return [];
  }

  return common.map((id) => FORMAT_INFO[id]);
}

export function acceptForFormats(formats: readonly FileFormat[]): {
  mimeTypes: string[];
  extensions: string[];
} {
  const allowed = new Set<FileFormat>(formats);
  const extensions = Object.entries(EXT_ALIAS)
    .filter(([, fmt]) => allowed.has(fmt))
    .map(([ext]) => ext);
  const mimeTypes = Object.entries(MIME_ALIAS)
    .filter(([, fmt]) => allowed.has(fmt))
    .map(([mime]) => mime);
  return { mimeTypes, extensions };
}

export function filterTargetsForPreset(
  common: readonly FormatInfo[],
  allowedTargets?: readonly FileFormat[],
): FormatInfo[] {
  if (!allowedTargets || allowedTargets.length === 0) {
    return [...common];
  }
  const byId = new Map(common.map((info) => [info.id, info]));
  return allowedTargets
    .map((id) => byId.get(id))
    .filter((info): info is FormatInfo => Boolean(info));
}
