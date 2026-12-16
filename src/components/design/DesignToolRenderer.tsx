'use client';

import { Suspense, lazy, useSyncExternalStore, type ComponentType } from 'react';
import { designTools } from '@/design/registry';
import { DesignToastProvider } from '@/components/design/ToolLayout';

const lazyDesignComponents: Record<string, ComponentType> = Object.fromEntries(
  designTools.map((tool) => [tool.id, lazy(tool.component)]),
);

function subscribeNoop(): () => void {
  return () => {};
}

function ToolLoadingState() {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-12 sm:px-6">
      <div className="nb-card flex items-center justify-center py-16 text-sm font-bold text-nb-ink">
        <div className="h-5 w-5 animate-spin border-[3px] border-nb-ink border-t-transparent" />
        <span className="ml-3">Loading design tool…</span>
      </div>
    </div>
  );
}

export function DesignToolRenderer({ toolId }: { toolId: string }) {
  const isClient = useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false,
  );
  const ToolComponent = lazyDesignComponents[toolId];

  if (!ToolComponent) return null;
  if (!isClient) return <ToolLoadingState />;

  return (
    <DesignToastProvider>
      <Suspense fallback={<ToolLoadingState />}>
        <ToolComponent />
      </Suspense>
    </DesignToastProvider>
  );
}
