import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DESIGN_CATEGORIES, designTools, getDesignTool } from '@/design/registry';
import {
  readFavoriteTools,
  readRecentTools,
  readToolSettings,
  recordRecentTool,
  toggleFavoriteTool,
  writeToolSettings,
} from '@/lib/design/storage';
import { debounce } from '@/lib/design/utils';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe('designTools registry', () => {
  it('registers unique tools with required metadata and lazy component loaders', () => {
    expect(designTools.length).toBeGreaterThanOrEqual(1);
    const ids = new Set(designTools.map((t) => t.id));
    expect(ids.size).toBe(designTools.length);

    for (const tool of designTools) {
      expect(tool.id.length).toBeGreaterThan(0);
      expect(tool.name.length).toBeGreaterThan(0);
      expect(tool.description.length).toBeGreaterThan(10);
      expect(DESIGN_CATEGORIES).toContain(tool.category);
      expect(typeof tool.icon).toBe('string');
      expect(typeof tool.component).toBe('function');
      expect(getDesignTool(tool.id)).toBe(tool);
    }

    expect(getDesignTool('contrast-checker')?.name).toBe('Contrast Checker');
    expect(getDesignTool('nonexistent-tool')).toBeUndefined();
  });
});

describe('debounce helper', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('invokes once with latest arguments after delay and supports cancel', () => {
    const spy = vi.fn();
    const fn = debounce(spy, 150);

    fn('first');
    vi.advanceTimersByTime(100);
    fn('second');
    vi.advanceTimersByTime(149);
    expect(spy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith('second');

    fn('canceled');
    fn.cancel();
    vi.advanceTimersByTime(200);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('design toolkit localStorage helpers', () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    const storage = createMemoryStorage();
    const listeners = new Map<string, Set<EventListener>>();
    const mockWindow = {
      localStorage: storage,
      addEventListener(type: string, listener: EventListener) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(listener);
      },
      removeEventListener(type: string, listener: EventListener) {
        listeners.get(type)?.delete(listener);
      },
      dispatchEvent(event: Event) {
        listeners.get(event.type)?.forEach((cb) => cb(event));
        return true;
      },
    };
    Object.defineProperty(globalThis, 'window', {
      value: mockWindow,
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true,
    });
  });

  it('tracks recent tools with deduplication and max cap', () => {
    expect(readRecentTools()).toEqual([]);
    recordRecentTool('a', 3);
    recordRecentTool('b', 3);
    recordRecentTool('c', 3);
    recordRecentTool('d', 3);
    expect(readRecentTools()).toEqual(['d', 'c', 'b']);

    recordRecentTool('b', 3);
    expect(readRecentTools()).toEqual(['b', 'd', 'c']);
  });

  it('toggles favorites and persists per-tool settings', () => {
    expect(readFavoriteTools()).toEqual([]);
    toggleFavoriteTool('contrast-checker');
    expect(readFavoriteTools()).toEqual(['contrast-checker']);
    toggleFavoriteTool('contrast-checker');
    expect(readFavoriteTools()).toEqual([]);

    writeToolSettings('contrast-checker', { fg: '#112233', bg: '#FFFFFF' });
    expect(readToolSettings<{ fg: string; bg: string }>('contrast-checker')).toEqual({
      fg: '#112233',
      bg: '#FFFFFF',
    });
  });
});
