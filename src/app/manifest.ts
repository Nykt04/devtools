import type { MetadataRoute } from 'next';
import { BRAND } from '@/lib/brand';
import { DEFAULT_COLOR_THEME, getColorTheme } from '@/lib/themes';

export default function manifest(): MetadataRoute.Manifest {
  const defaultTheme = getColorTheme(DEFAULT_COLOR_THEME);

  return {
    id: '/',
    name: BRAND.name,
    short_name: BRAND.name,
    description: BRAND.tagline,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: defaultTheme.light.bg,
    theme_color: defaultTheme.light.themeColor,
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any',
      },
    ],
  };
}
