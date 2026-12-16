import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DesignToolRenderer } from '@/components/design/DesignToolRenderer';
import { designTools, getDesignTool } from '@/design/registry';
import { BRAND } from '@/lib/brand';

export function generateStaticParams() {
  return designTools.map((tool) => ({ id: tool.id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const tool = getDesignTool(id);
  if (!tool) return {};

  const canonical = `/design/${tool.id}`;
  const title = `${tool.name} — Design Toolkit`;

  return {
    title,
    description: tool.description,
    keywords: tool.keywords,
    alternates: {
      canonical,
    },
    openGraph: {
      title: `${title} | ${BRAND.name}`,
      description: tool.description,
      url: canonical,
      siteName: BRAND.name,
      type: 'website',
    },
  };
}

export default async function DesignToolPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const tool = getDesignTool(id);
  if (!tool) {
    notFound();
  }

  return <DesignToolRenderer toolId={tool.id} />;
}
