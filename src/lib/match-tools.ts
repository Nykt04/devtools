import { getCommonTargetFormats } from '@/lib/engines/convert/formats';
import { tools, type ToolDef } from '@/tools/registry';

export interface FileLike {
  name: string;
  type: string;
}

function getExt(name: string): string {
  const idx = name.lastIndexOf('.');
  if (idx <= 0 || idx === name.length - 1) return '';
  return name.slice(idx).toLowerCase();
}

function fileMatchesTool(file: FileLike, tool: ToolDef): boolean {
  const mime = (file.type || '').toLowerCase();
  const ext = getExt(file.name);

  if (tool.accept.mimeTypes.includes('*/*') || tool.accept.extensions.includes('*')) {
    return true;
  }

  if (mime) {
    for (const allowed of tool.accept.mimeTypes) {
      const target = allowed.toLowerCase();
      if (target === mime) return true;
      if (target.endsWith('/*')) {
        const prefix = target.slice(0, -1); // e.g. "image/"
        if (mime.startsWith(prefix)) return true;
      }
    }
  }

  if (ext && tool.accept.extensions.includes(ext)) {
    return true;
  }

  return false;
}

function isPdfFile(file: FileLike): boolean {
  return file.type.toLowerCase() === 'application/pdf' || getExt(file.name) === '.pdf';
}

export function matchTools(files: FileLike[]): ToolDef[] {
  if (files.length === 0) return [];

  const matched = tools.filter((tool) => {
    if (files.length > 1 && !tool.multiple) return false;
    if (!files.every((file) => fileMatchesTool(file, tool))) return false;
    if (files.length > 1 && tool.slug === 'file-converter') {
      return getCommonTargetFormats(files).length > 0;
    }
    return true;
  });

  const allPdfs = files.length > 1 && files.every(isPdfFile);

  return matched.sort((a, b) => {
    if (allPdfs) {
      if (a.slug === 'pdf-merge') return -1;
      if (b.slug === 'pdf-merge') return 1;
    }
    const aCatchAll = a.accept.mimeTypes.includes('*/*');
    const bCatchAll = b.accept.mimeTypes.includes('*/*');
    if (aCatchAll !== bCatchAll) return aCatchAll ? 1 : -1;
    return 0;
  });
}
