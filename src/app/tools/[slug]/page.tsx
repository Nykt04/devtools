import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ToolShell } from '@/components/ToolShell';
import { ToolWorkspace } from '@/tools/components';
import { getTool, tools } from '@/tools/registry';

export function generateStaticParams() {
  return tools.map((tool) => ({ slug: tool.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const tool = getTool(slug);
  if (!tool) return {};

  const canonical = `/tools/${tool.slug}`;

  return {
    title: tool.seo.title,
    description: tool.seo.description,
    alternates: {
      canonical,
    },
    openGraph: {
      title: tool.seo.title,
      description: tool.seo.description,
      url: canonical,
      type: 'website',
    },
  };
}

export default async function ToolPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const tool = getTool(slug);
  if (!tool) {
    notFound();
  }

  return (
    <ToolShell tool={tool}>
      <ToolWorkspace slug={tool.slug} />
    </ToolShell>
  );
}
