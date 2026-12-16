export const DESIGN_RECENT_KEY = 'devtools:design:recent';
export const DESIGN_FAVORITES_KEY = 'devtools:design:favorites';
export const DESIGN_SETTINGS_PREFIX = 'devtools:design:settings:';
const DESIGN_STORAGE_EVENT = 'devtools-design-storage';

export const EMPTY_IDS: readonly string[] = [];

let cachedRecentRaw: string | null = null;
let cachedRecentList: readonly string[] = EMPTY_IDS;
let cachedFavRaw: string | null = null;
let cachedFavList: readonly string[] = EMPTY_IDS;

function parseStringArray(raw: string | null): readonly string[] {
  if (!raw) return EMPTY_IDS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY_IDS;
    const filtered = parsed.filter((item): item is string => typeof item === 'string');
    return filtered.length === 0 ? EMPTY_IDS : filtered;
  } catch {
    return EMPTY_IDS;
  }
}

function getStorage(): Storage | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

function emitStorageUpdate(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DESIGN_STORAGE_EVENT));
  }
}

export function subscribeDesignStorage(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  window.addEventListener(DESIGN_STORAGE_EVENT, callback);
  window.addEventListener('storage', callback);
  return () => {
    window.removeEventListener(DESIGN_STORAGE_EVENT, callback);
    window.removeEventListener('storage', callback);
  };
}

export function getRecentSnapshot(): readonly string[] {
  const storage = getStorage();
  if (!storage) return EMPTY_IDS;
  try {
    const raw = storage.getItem(DESIGN_RECENT_KEY);
    if (raw === cachedRecentRaw) return cachedRecentList;
    cachedRecentRaw = raw;
    cachedRecentList = parseStringArray(raw);
    return cachedRecentList;
  } catch {
    return EMPTY_IDS;
  }
}

export function getFavoritesSnapshot(): readonly string[] {
  const storage = getStorage();
  if (!storage) return EMPTY_IDS;
  try {
    const raw = storage.getItem(DESIGN_FAVORITES_KEY);
    if (raw === cachedFavRaw) return cachedFavList;
    cachedFavRaw = raw;
    cachedFavList = parseStringArray(raw);
    return cachedFavList;
  } catch {
    return EMPTY_IDS;
  }
}

export function readRecentTools(): string[] {
  return [...getRecentSnapshot()];
}

export function recordRecentTool(id: string, max = 6): string[] {
  const next = [id, ...readRecentTools().filter((item) => item !== id)].slice(0, max);
  const storage = getStorage();
  if (storage) {
    try {
      const serialized = JSON.stringify(next);
      storage.setItem(DESIGN_RECENT_KEY, serialized);
      cachedRecentRaw = serialized;
      cachedRecentList = next;
      emitStorageUpdate();
    } catch {
      // Ignore quota / restricted mode errors
    }
  }
  return next;
}

export function readFavoriteTools(): string[] {
  return [...getFavoritesSnapshot()];
}

export function toggleFavoriteTool(id: string): string[] {
  const current = readFavoriteTools();
  const exists = current.includes(id);
  const next = exists ? current.filter((item) => item !== id) : [id, ...current];
  const storage = getStorage();
  if (storage) {
    try {
      const serialized = JSON.stringify(next);
      storage.setItem(DESIGN_FAVORITES_KEY, serialized);
      cachedFavRaw = serialized;
      cachedFavList = next;
      emitStorageUpdate();
    } catch {
      // Ignore quota / restricted mode errors
    }
  }
  return next;
}

export function readToolSettings<T>(toolId: string): Partial<T> | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(`${DESIGN_SETTINGS_PREFIX}${toolId}`);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<T>) : null;
  } catch {
    return null;
  }
}

export function writeToolSettings<T>(toolId: string, value: T): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(`${DESIGN_SETTINGS_PREFIX}${toolId}`, JSON.stringify(value));
  } catch {
    // Ignore quota / restricted mode errors
  }
}
