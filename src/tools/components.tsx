'use client';

import type { ComponentType } from 'react';
import dynamic from 'next/dynamic';
import { getTool } from '@/tools/registry';

function ToolLoadingSpinner() {
  return (
    <div className="flex items-center justify-center py-14 text-sm font-bold text-nb-ink">
      <div className="h-5 w-5 animate-spin border-[3px] border-nb-ink border-t-transparent" />
      <span className="ml-3">Loading tool workspace…</span>
    </div>
  );
}

const FileConverterWorkspace = dynamic<{ slug?: string }>(() => import('./file-converter'), {
  ssr: false,
  loading: () => <ToolLoadingSpinner />,
});

export const toolComponents: Record<string, ComponentType> = {
  'image-compressor': dynamic(() => import('./image-compressor'), {
    ssr: false,
    loading: () => <ToolLoadingSpinner />,
  }),
  'background-remover': dynamic(() => import('./background-remover'), {
    ssr: false,
    loading: () => <ToolLoadingSpinner />,
  }),
  'video-compressor': dynamic(() => import('./video-compressor'), {
    ssr: false,
    loading: () => <ToolLoadingSpinner />,
  }),
  'pdf-compressor': dynamic(() => import('./pdf-compressor'), {
    ssr: false,
    loading: () => <ToolLoadingSpinner />,
  }),
  'pdf-merge': dynamic(() => import('./pdf-merge'), {
    ssr: false,
    loading: () => <ToolLoadingSpinner />,
  }),
  'unlock-pdf': dynamic(() => import('./unlock-pdf'), {
    ssr: false,
    loading: () => <ToolLoadingSpinner />,
  }),
  'zip-compressor': dynamic(() => import('./zip-compressor'), {
    ssr: false,
    loading: () => <ToolLoadingSpinner />,
  }),
};

export function ToolWorkspace({ slug }: { slug: string }) {
  const tool = getTool(slug);
  if (slug === 'file-converter' || tool?.converterPreset) {
    return <FileConverterWorkspace slug={slug} />;
  }
  const Component = toolComponents[slug];
  if (!Component) return null;
  return <Component />;
}
