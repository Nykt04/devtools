import type { ToolDef } from '@/tools/registry';

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export function dedupeName(name: string, used: Set<string>): string {
  const clean = name || 'file';
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }

  const dotIdx = clean.lastIndexOf('.');
  const hasExt = dotIdx > 0 && dotIdx < clean.length - 1;
  const stem = hasExt ? clean.slice(0, dotIdx) : clean;
  const ext = hasExt ? clean.slice(dotIdx) : '';

  let counter = 1;
  while (true) {
    const candidate = `${stem} (${counter})${ext}`;
    if (!used.has(candidate)) {
      used.add(candidate);
      return candidate;
    }
    counter += 1;
  }
}

export function replaceExt(name: string, ext: string): string {
  const normalizedExt = ext.startsWith('.') ? ext : `.${ext}`;
  const dotIdx = name.lastIndexOf('.');
  const stem = dotIdx > 0 ? name.slice(0, dotIdx) : name;
  return `${stem}${normalizedExt}`;
}

export function checkSize(file: { size: number }, tool: ToolDef): 'ok' | 'warn' | 'block' {
  const mb = file.size / (1024 * 1024);
  if (mb > tool.maxRecommendedMB.block) return 'block';
  if (mb > tool.maxRecommendedMB.warn) return 'warn';
  return 'ok';
}
