import type { Metadata, Viewport } from 'next';
import { Geist_Mono, Space_Grotesk } from 'next/font/google';
import './globals.css';
import { Header } from '@/components/Header';
import { CommandPalette } from '@/components/CommandPalette';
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
  themeColor: '#FACC15',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${spaceGrotesk.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-nb-bg text-black">
        <Header />
        <main className="flex-1">{children}</main>
        <footer className="border-t-[3px] border-black bg-white py-6 text-center text-xs font-bold text-black">
          All processing happens locally in your browser.
        </footer>
        <CommandPalette />
      </body>
    </html>
  );
}
