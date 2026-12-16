import type { ComponentType } from 'react';

export type DesignToolCategory =
  | 'Color'
  | 'CSS'
  | 'Typography & Layout'
  | 'SVG & Assets';

export const DESIGN_CATEGORIES: readonly DesignToolCategory[] = [
  'Color',
  'CSS',
  'Typography & Layout',
  'SVG & Assets',
];

export interface DesignToolDef {
  id: string;
  name: string;
  description: string;
  category: DesignToolCategory;
  icon: string;
  acceptsUploads?: boolean;
  keywords?: string[];
  component: () => Promise<{ default: ComponentType }>;
}

export const designTools: DesignToolDef[] = [
  {
    id: 'color-tools',
    name: 'Color Tools',
    description:
      'Pick and convert colors live between HEX, RGB, HSL, and OKLCH with one-click copy and lightness scales.',
    category: 'Color',
    icon: 'Pipette',
    keywords: ['color picker', 'hex', 'rgb', 'hsl', 'oklch', 'convert color', 'css tokens'],
    component: () => import('./tools/color-tools'),
  },
  {
    id: 'palette-generator',
    name: 'Palette Generator',
    description:
      'Generate complementary, analogous, triadic, and monochromatic palettes from a base color and export CSS variables.',
    category: 'Color',
    icon: 'SwatchBook',
    keywords: ['palette', 'complementary', 'analogous', 'triadic', 'monochromatic', 'css variables'],
    component: () => import('./tools/palette-generator'),
  },
  {
    id: 'contrast-checker',
    name: 'Contrast Checker',
    description:
      'Check WCAG AA/AAA contrast ratios, randomize HSL harmony palettes, and auto-fix failing color pairs live.',
    category: 'Color',
    icon: 'Contrast',
    keywords: [
      'contrast',
      'wcag',
      'accessibility',
      'a11y',
      'aa',
      'aaa',
      'palette',
      'hex',
      'rgb',
      'hsl',
      'color',
    ],
    component: () => import('./tools/contrast-checker'),
  },
  {
    id: 'color-blindness-simulator',
    name: 'Color Blindness Simulator',
    description:
      'Preview palettes or uploaded images under protanopia, deuteranopia, tritanopia, and achromatopsia locally on canvas.',
    category: 'Color',
    icon: 'Eye',
    acceptsUploads: true,
    keywords: [
      'color blindness',
      'cvd',
      'protanopia',
      'deuteranopia',
      'tritanopia',
      'achromatopsia',
      'accessibility',
    ],
    component: () => import('./tools/color-blindness-simulator'),
  },
  {
    id: 'color-extractor',
    name: 'Color Extractor',
    description:
      'Upload an image to extract dominant colors via median-cut quantization on a downscaled canvas and export CSS tokens.',
    category: 'Color',
    icon: 'Image',
    acceptsUploads: true,
    keywords: ['extract colors', 'dominant colors', 'image palette', 'median cut', 'eyedropper'],
    component: () => import('./tools/color-extractor'),
  },
];

export function getDesignTool(id: string): DesignToolDef | undefined {
  return designTools.find((tool) => tool.id === id);
}
