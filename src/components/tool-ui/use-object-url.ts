'use client';

import { useMemo, useSyncExternalStore } from 'react';

export interface ObjectUrlEntry {
  file: File;
  url: string;
}

const EMPTY_LIST: ObjectUrlEntry[] = [];

function createObjectUrlStore<T>(
  create: () => { value: T; revoke: () => void },
  fallback: T,
) {
  let snapshot = fallback;
  return {
    subscribe(onStoreChange: () => void) {
      const { value, revoke } = create();
      snapshot = value;
      onStoreChange();
      return () => {
        revoke();
        snapshot = fallback;
      };
    },
    getSnapshot: () => snapshot,
    getServerSnapshot: () => fallback,
  };
}

export function useObjectUrl(blob: Blob | null | undefined): string | null {
  const store = useMemo(
    () =>
      createObjectUrlStore<string | null>(() => {
        if (!blob) return { value: null, revoke: () => undefined };
        const url = URL.createObjectURL(blob);
        return { value: url, revoke: () => URL.revokeObjectURL(url) };
      }, null),
    [blob],
  );

  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
}

export function useObjectUrlList(files: File[]): ObjectUrlEntry[] {
  const store = useMemo(
    () =>
      createObjectUrlStore<ObjectUrlEntry[]>(() => {
        if (files.length === 0) return { value: EMPTY_LIST, revoke: () => undefined };
        const entries = files.map((file) => ({ file, url: URL.createObjectURL(file) }));
        return {
          value: entries,
          revoke: () => {
            for (const entry of entries) {
              URL.revokeObjectURL(entry.url);
            }
          },
        };
      }, EMPTY_LIST),
    [files],
  );

  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
}
