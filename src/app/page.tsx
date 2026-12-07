import Link from 'next/link';
import { Lock, Sparkles } from 'lucide-react';
import { Logo } from '@/components/Logo';
import { ToolIcon } from '@/components/ToolIcon';
import { categoryTileClass } from '@/lib/category-style';
import { UniversalDropzone } from '@/components/UniversalDropzone';
import { BRAND } from '@/lib/brand';
import { tools, type ToolCategory } from '@/tools/registry';

const CATEGORIES: ToolCategory[] = ['Image', 'Video', 'PDF', 'Files'];

export default function HomePage() {
  return (
    <div className="mx-auto max-w-6xl space-y-14 px-4 py-12 sm:px-6 sm:py-16">
      <section className="mx-auto max-w-3xl space-y-5 text-center">
        <div className="flex justify-center">
          <Logo size={72} />
        </div>

        <div className="flex justify-center">
          <span className="nb-badge">
            <Lock className="h-3.5 w-3.5" />
            100% Browser-Local • Zero Uploads • Works Offline
          </span>
        </div>

        <h1 className="text-5xl font-black tracking-tight text-black sm:text-6xl">
          {BRAND.name}
        </h1>
        <p className="mx-auto max-w-xl text-base font-medium text-black sm:text-lg">
          {BRAND.tagline}. Compress media, remove backgrounds, and manage PDFs or ZIPs with instant results.
        </p>
      </section>

      <UniversalDropzone />

      <section aria-label="All tools" className="space-y-10">
        <div className="flex items-center justify-between border-b-[3px] border-black pb-3">
          <h2 className="flex items-center gap-2 text-xl font-black text-black">
            <Sparkles className="h-5 w-5 text-nb-indigo" />
            All Utilities
          </h2>
          <span className="nb-badge bg-white">{tools.length} tools ready</span>
        </div>

        <div className="space-y-9">
          {CATEGORIES.map((category) => {
            const group = tools.filter((t) => t.category === category);
            if (group.length === 0) return null;

            return (
              <div key={category} className="space-y-3.5">
                <h3 className="text-sm font-extrabold uppercase tracking-wider text-black">
                  {category}
                </h3>
                <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                  {group.map((tool) => (
                    <Link
                      key={tool.slug}
                      href={`/tools/${tool.slug}`}
                      className="nb-card nb-card-hover group flex flex-col justify-between p-5"
                    >
                      <div>
                        <div
                          className={`nb-tile mb-4 h-11 w-11 ${categoryTileClass(tool.category)}`}
                        >
                          <ToolIcon name={tool.icon} className="h-5 w-5" />
                        </div>
                        <h4 className="text-lg font-extrabold text-black">
                          {tool.name}
                        </h4>
                        <p className="mt-1.5 text-sm font-medium leading-relaxed text-neutral-700">
                          {tool.tagline}
                        </p>
                      </div>
                      <span className="mt-4 inline-flex items-center text-xs font-extrabold uppercase tracking-wide text-black underline decoration-2 underline-offset-4 group-hover:text-nb-indigo">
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
    </div>
  );
}
