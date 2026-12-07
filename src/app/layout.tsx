import type { Metadata, Viewport } from 'next';
import { Geist_Mono, Space_Grotesk } from 'next/font/google';
import './globals.css';
import { Header } from '@/components/Header';
import { CommandPalette } from '@/components/CommandPalette';
import { LogoSplash } from '@/components/LogoSplash';
import { ReleaseNotice, ReleaseVersionTrigger } from '@/components/ReleaseNotice';
import { BRAND } from '@/lib/brand';

const spaceGrotesk = Space_Grotesk({
  variable: '--font-space-grotesk',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: {
    default: `${BRAND.name} — ${BRAND.tagline}`,
    template: `%s | ${BRAND.name}`,
  },
  description:
    'Compress images, remove backgrounds, shrink videos, merge or compress PDFs, and create ZIP archives 100% locally in your browser. Zero uploads.',
  manifest: '/manifest.webmanifest',
};

export const viewport: Viewport = {
  themeColor: '#FF5500',
};

const THEME_INIT_SCRIPT =
  "try{var t=localStorage.getItem('devtools:theme');if(t==='dark'||(!t&&window.matchMedia('(prefers-color-scheme: dark)').matches)){document.documentElement.classList.add('dark');}}catch(e){}";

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
