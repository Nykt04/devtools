import type { Metadata } from 'next';
import { DesignHub } from '@/components/design/DesignHub';
import { BRAND } from '@/lib/brand';

export const metadata: Metadata = {
  title: 'Design Toolkit — 100% Client-Side UI Design Utilities',
  description:
    'Free browser-based UI design tools including WCAG Contrast Checker, color converters, CSS generators, typography calculators, and SVG utilities. Zero uploads, zero sign-up.',
  alternates: {
    canonical: '/design',
  },
  openGraph: {
    title: `Design Toolkit | ${BRAND.name}`,
    description:
      'Browser-based UI design utilities that run 100% client-side with instant previews.',
    url: '/design',
    siteName: BRAND.name,
    type: 'website',
  },
};

export default function DesignToolkitPage() {
  return <DesignHub />;
}
