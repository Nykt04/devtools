import Link from 'next/link';
import { ArrowDown, Palette } from 'lucide-react';
import { Logo } from '@/components/Logo';
import { ToolIcon } from '@/components/ToolIcon';
import { UniversalDropzone } from '@/components/UniversalDropzone';
import { designTools } from '@/design/registry';
import { BRAND, getSiteUrl } from '@/lib/brand';
import { APP_VERSION } from '@/lib/release';
import { tools, type ToolCategory } from '@/tools/registry';

const CATEGORIES: ToolCategory[] = ['Image', 'Video', 'PDF', 'Files'];

export default function HomePage() {
  const siteUrl = getSiteUrl();
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        name: BRAND.name,
        url: `${siteUrl}/`,
        description: BRAND.tagline,
      },
      {
        '@type': 'SoftwareApplication',
        name: BRAND.name,
        url: `${siteUrl}/`,
        applicationCategory: 'UtilitiesApplication',
        operatingSystem: 'Any',
        browserRequirements: 'Requires a modern web browser with JavaScript enabled.',
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        featureList: tools.map((t) => `${t.name}: ${t.tagline}`),
      },
    ],
  };

  return (
    <div className="mx-auto max-w-6xl space-y-12 px-4 py-10 sm:space-y-14 sm:px-6 sm:py-14">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      <section className="mx-auto max-w-3xl space-y-5 text-center">
        <div className="flex justify-center">
          <Logo size={64} asButton />
        </div>

        <p className="font-mono text-xs font-bold uppercase tracking-wider text-nb-ink">
          v{APP_VERSION} — 100% Local in Your Browser • Zero Uploads • Offline PWA
        </p>

        <h1 className="text-5xl font-black tracking-tight text-nb-ink sm:text-6xl">
          {BRAND.name}
        </h1>
        <p className="mx-auto max-w-xl text-base font-medium text-nb-ink sm:text-lg">
          {BRAND.tagline}. Compress media, remove backgrounds, and convert or manage PDFs, Office docs, data & ZIPs with instant results.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <a href="#dropzone" className="nb-btn nb-btn-primary text-sm">
            Drop a file
            <ArrowDown className="h-4 w-4" />
          </a>
          <a href="#tools" className="nb-btn nb-btn-secondary text-sm">
            Browse {tools.length} tools
          </a>
          <Link href="/design" className="nb-btn nb-btn-secondary text-sm">
            <Palette className="h-4 w-4" />
            Design Toolkit
          </Link>
        </div>
      </section>

      <div id="dropzone" className="scroll-mt-20">
        <UniversalDropzone />
      </div>

      <section id="tools" aria-label="All tools" className="scroll-mt-20 space-y-10">
        <div className="flex items-center justify-between border-b-[3px] border-nb-ink pb-3">
          <h2 className="text-xl font-black text-nb-ink">All Utilities</h2>
          <span className="font-mono text-xs font-bold uppercase text-nb-ink">
            {tools.length} tools
          </span>
        </div>

        <div className="space-y-9">
          {CATEGORIES.map((category) => {
            const group = tools.filter((t) => t.category === category);
            if (group.length === 0) return null;

            return (
              <div key={category} className="space-y-3.5">
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-nb-ink">
                  {category}
                </h3>
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {group.map((tool) => (
                    <Link
                      key={tool.slug}
                      href={`/tools/${tool.slug}`}
                      className="nb-card nb-card-hover group flex min-w-0 flex-col justify-between p-5"
                    >
                      <div>
                        <div className="nb-tile mb-4 h-11 w-11 bg-nb-bg text-nb-ink transition-colors group-hover:bg-nb-accent group-hover:text-black">
                          <ToolIcon name={tool.icon} className="h-5 w-5" />
                        </div>
                        <h4 className="text-lg font-extrabold text-nb-ink">
                          {tool.name}
                        </h4>
                        <p className="mt-1.5 text-sm font-medium leading-relaxed text-nb-muted">
                          {tool.tagline}
                        </p>
                      </div>
                      <span className="mt-4 inline-flex items-center text-xs font-extrabold uppercase tracking-wide text-nb-ink underline decoration-2 underline-offset-4 group-hover:text-nb-accent">
                        Open tool →
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section aria-label="Design Toolkit" className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-[3px] border-nb-ink pb-3">
          <div className="flex items-center gap-2">
            <Palette className="h-5 w-5 text-nb-ink" />
            <h2 className="text-xl font-black text-nb-ink">Design Toolkit</h2>
          </div>
          <Link
            href="/design"
            className="text-xs font-extrabold uppercase tracking-wide text-nb-ink underline decoration-2 underline-offset-4 hover:text-nb-accent"
          >
            Open Design Toolkit →
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {designTools.map((tool) => (
            <Link
              key={tool.id}
              href={`/design/${tool.id}`}
              className="nb-card nb-card-hover group flex min-w-0 flex-col justify-between p-5"
            >
              <div>
                <div className="nb-tile mb-4 h-11 w-11 bg-nb-bg text-nb-ink transition-colors group-hover:bg-nb-accent group-hover:text-black">
                  <ToolIcon name={tool.icon} className="h-5 w-5" />
                </div>
                <h3 className="text-lg font-extrabold text-nb-ink">{tool.name}</h3>
                <p className="mt-1.5 text-sm font-medium leading-relaxed text-nb-muted">
                  {tool.description}
                </p>
              </div>
              <span className="mt-4 inline-flex items-center text-xs font-extrabold uppercase tracking-wide text-nb-ink underline decoration-2 underline-offset-4 group-hover:text-nb-accent">
                Open tool →
              </span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
