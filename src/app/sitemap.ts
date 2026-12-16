import type { MetadataRoute } from 'next';
import { designTools } from '@/design/registry';
import { getSiteUrl } from '@/lib/brand';
import { tools } from '@/tools/registry';

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = getSiteUrl();
  const lastModified = new Date();

  return [
    {
      url: `${baseUrl}/`,
      lastModified,
      changeFrequency: 'weekly',
      priority: 1,
    },
    ...tools.map((tool) => ({
      url: `${baseUrl}/tools/${tool.slug}`,
      lastModified,
      changeFrequency: 'weekly' as const,
      priority: 0.9,
    })),
    {
      url: `${baseUrl}/design`,
      lastModified,
      changeFrequency: 'weekly' as const,
      priority: 0.95,
    },
    ...designTools.map((tool) => ({
      url: `${baseUrl}/design/${tool.id}`,
      lastModified,
      changeFrequency: 'weekly' as const,
      priority: 0.9,
    })),
  ];
}
