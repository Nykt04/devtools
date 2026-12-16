'use client';

import type { ComponentType } from 'react';
import dynamic from 'next/dynamic';

function ToolLoadingSpinner() {
  return (
    <div className="flex items-center justify-center py-14 text-sm font-bold text-nb-ink">
      <div className="h-5 w-5 animate-spin border-[3px] border-nb-ink border-t-transparent" />
      <span className="ml-3">Loading tool workspace…</span>
    </div>
  );
}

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
  'file-converter': dynamic(() => import('./file-converter'), {
    ssr: false,
    loading: () => <ToolLoadingSpinner />,
  }),
};

export function ToolWorkspace({ slug }: { slug: string }) {
  const Component = toolComponents[slug];
  if (!Component) return null;
  return <Component />;
}
