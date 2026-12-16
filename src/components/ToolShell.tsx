import React from 'react';
import Link from 'next/link';
import { ArrowLeft, Lock } from 'lucide-react';
import type { ToolDef } from '@/tools/registry';

interface ToolShellProps {
  tool: ToolDef;
  children: React.ReactNode;
}

export function ToolShell({ tool, children }: ToolShellProps) {
  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: tool.seo.faqs.map((faq) => ({
      '@type': 'Question',
      name: faq.q,
      acceptedAnswer: {
        '@type': 'Answer',
        text: faq.a,
      },
    })),
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6 sm:py-10">
      <div className="mb-6">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-bold text-nb-ink underline decoration-2 underline-offset-4 hover:text-nb-accent"
        >
          <ArrowLeft className="h-4 w-4" />
          All tools
        </Link>
      </div>

      <div className="mb-8 space-y-3">
        <p className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wide text-nb-ink">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          {tool.processingBadge ?? 'Processed locally — files never leave your device'}
        </p>
        <h1 className="text-3xl font-black tracking-tight text-nb-ink sm:text-4xl">
          {tool.name}
        </h1>
        <p className="text-base font-medium text-nb-muted">{tool.tagline}</p>
      </div>

      <div className="nb-card min-w-0 p-4 sm:p-7">{children}</div>

      <section aria-label="Frequently asked questions" className="mt-12 space-y-4">
        <h2 className="text-2xl font-black text-nb-ink">Frequently Asked Questions</h2>
        <div className="space-y-3">
          {tool.seo.faqs.map((faq) => (
            <details key={faq.q} className="nb-card group overflow-hidden">
              <summary className="cursor-pointer list-none px-5 py-3.5 font-extrabold text-nb-ink marker:hidden group-open:border-b-[3px] group-open:border-nb-ink group-open:bg-nb-accent group-open:text-nb-accent-ink">
                <div className="flex items-center justify-between gap-4">
                  <span className="min-w-0 break-words">{faq.q}</span>
                  <span className="shrink-0 text-lg font-black transition-transform group-open:rotate-45">
                    +
                  </span>
                </div>
              </summary>
              <p className="break-words bg-nb-surface px-5 py-4 text-sm font-medium leading-relaxed text-nb-muted">
                {faq.a}
              </p>
            </details>
          ))}
        </div>
      </section>

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
    </div>
  );
}
