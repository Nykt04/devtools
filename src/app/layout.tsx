import type { Metadata, Viewport } from 'next';
import { Geist_Mono, Space_Grotesk } from 'next/font/google';
import './globals.css';
import { Header } from '@/components/Header';
import { CommandPalette } from '@/components/CommandPalette';
import { LogoSplash } from '@/components/LogoSplash';
import { ReleaseNotice, ReleaseVersionTrigger } from '@/components/ReleaseNotice';
import { BRAND, getSiteUrl } from '@/lib/brand';
import { COLOR_THEMES, DEFAULT_COLOR_THEME, getColorTheme } from '@/lib/themes';

const spaceGrotesk = Space_Grotesk({
  variable: '--font-space-grotesk',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

const SITE_DESCRIPTION =
  'Convert PDF to Word, Excel, PowerPoint, JPG, or PDF/A, compress images and videos, remove backgrounds, merge PDFs, and manage ZIPs 100% locally in your browser with zero uploads.';

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  title: {
    default: `${BRAND.name} — ${BRAND.tagline}`,
    template: `%s | ${BRAND.name}`,
  },
  description: SITE_DESCRIPTION,
  keywords: [
    'free online file converter',
    'pdf to word',
    'word to pdf',
    'pdf to excel',
    'pdf to powerpoint',
    'pdf to jpg',
    'pdf to pdf/a',
    'local browser file tools',
    'private file converter',
    'image compressor',
    'background remover',
    'video compressor',
    'pdf merge',
    'pdf compressor',
    'zip compressor',
  ],
  alternates: {
    canonical: '/',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-image-preview': 'large',
      'max-snippet': -1,
    },
  },
  openGraph: {
    type: 'website',
    locale: 'en_US',
    url: '/',
    siteName: BRAND.name,
    title: `${BRAND.name} — ${BRAND.tagline}`,
    description: SITE_DESCRIPTION,
  },
  twitter: {
    card: 'summary_large_image',
    title: `${BRAND.name} — ${BRAND.tagline}`,
    description: SITE_DESCRIPTION,
  },
  manifest: '/manifest.webmanifest',
};

export const viewport: Viewport = {
  themeColor: getColorTheme(DEFAULT_COLOR_THEME).light.themeColor,
  viewportFit: 'cover',
};

const THEME_COLOR_MAP = JSON.stringify(
  Object.fromEntries(COLOR_THEMES.map((t) => [t.id, [t.light.themeColor, t.dark.themeColor]])),
);

const THEME_INIT_SCRIPT =
  "try{var r=document.documentElement,t=localStorage.getItem('devtools:theme'),m=(t==='light'||t==='dark'||t==='system')?t:'system',d=m==='dark'||(m==='system'&&window.matchMedia('(prefers-color-scheme: dark)').matches);r.classList.toggle('dark',d);r.dataset.colorMode=m;var p=localStorage.getItem('devtools:palette'),c=" +
  THEME_COLOR_MAP +
  ",id=(p&&p!=='default'&&c[p])?p:'default';if(id!=='default'){r.dataset.theme=id;}else{delete r.dataset.theme;}var meta=document.querySelector('meta[name=\"theme-color\"]');if(!meta){meta=document.createElement('meta');meta.name='theme-color';document.head.appendChild(meta);}meta.setAttribute('content',c[id][d?1:0]);}catch(e){}";

const DEV_SW_CLEANUP_SCRIPT =
  "try{if('serviceWorker' in navigator){navigator.serviceWorker.getRegistrations().then(function(rs){rs.forEach(function(r){r.unregister();});});}if('caches' in window){caches.delete('next-static-js-assets');caches.delete('static-js-assets');}}catch(e){}";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${spaceGrotesk.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {process.env.NODE_ENV === 'development' && (
          <script dangerouslySetInnerHTML={{ __html: DEV_SW_CLEANUP_SCRIPT }} />
        )}
      </head>
      <body className="flex min-h-full flex-col bg-nb-bg text-nb-ink">
        <Header />
        <main className="flex-1">
          <ReleaseNotice />
          {children}
        </main>
        <footer className="border-t-[3px] border-nb-ink bg-nb-surface px-4 py-6">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-3 text-center text-xs font-bold text-nb-ink">
            <span>All processing happens locally in your browser.</span>
            <ReleaseVersionTrigger />
          </div>
        </footer>
        <CommandPalette />
        <LogoSplash />
      </body>
    </html>
  );
}
