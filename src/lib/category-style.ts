import type { ToolCategory } from '@/tools/registry';

export function categoryTileClass(category: ToolCategory): string {
  switch (category) {
    case 'Image':
      return 'bg-nb-cyan text-black';
    case 'Video':
      return 'bg-nb-yellow text-black';
    case 'PDF':
      return 'bg-nb-indigo text-white';
    case 'Files':
      return 'bg-nb-green text-black';
  }
}
