export const THEME_PALETTE_STORAGE_KEY = 'devtools:palette';
export const THEME_MODE_STORAGE_KEY = 'devtools:theme';
export const THEME_CHANGE_EVENT = 'devtools-theme-change';

export type ColorThemeId = 'default' | 'youtube' | 'kathea' | 'green';
export type ColorModePreference = 'light' | 'dark' | 'system';

export const DEFAULT_COLOR_THEME: ColorThemeId = 'default';

export interface ColorThemeTokens {
  bg: string;
  surface: string;
  ink: string;
  muted: string;
  border: string;
  accent: string;
  accentInk: string;
  ring: string;
  invertBg: string;
  invertInk: string;
  shadow: string;
  destructive: string;
  destructiveInk: string;
  success: string;
  successInk: string;
  logoCubeRight: string;
  themeColor: string;
}

export interface ColorThemeDefinition {
  id: ColorThemeId;
  name: string;
  description: string;
  light: ColorThemeTokens;
  dark: ColorThemeTokens;
  preview: {
    light: [string, string, string];
    dark: [string, string, string];
  };
}

export const COLOR_THEMES: readonly ColorThemeDefinition[] = [
  {
    id: 'default',
    name: 'Default',
    description: 'Cream & Safety Orange',
    light: {
      bg: '#FFF8E7',
      surface: '#FFFFFF',
      ink: '#000000',
      muted: '#404040',
      border: '#000000',
      accent: '#FF5500',
      accentInk: '#000000',
      ring: '#FF5500',
      invertBg: '#000000',
      invertInk: '#FFFFFF',
      shadow: '#000000',
      destructive: '#B91C1C',
      destructiveInk: '#FFFFFF',
      success: '#157A4A',
      successInk: '#FFFFFF',
      logoCubeRight: '#FFF8E7',
      themeColor: '#FF5500',
    },
    dark: {
      bg: '#2D2B29',
      surface: '#383532',
      ink: '#CFC9BE',
      muted: '#B6AFA4',
      border: '#888279',
      accent: '#E88354',
      accentInk: '#241F1C',
      ring: '#E88354',
      invertBg: '#CFC9BE',
      invertInk: '#2D2B29',
      shadow: '#1E1C1A',
      destructive: '#F08A8A',
      destructiveInk: '#261818',
      success: '#84DBA9',
      successInk: '#1B2A22',
      logoCubeRight: '#FFF8E7',
      themeColor: '#2D2B29',
    },
    preview: {
      light: ['#FFF8E7', '#FF5500', '#000000'],
      dark: ['#2D2B29', '#E88354', '#CFC9BE'],
    },
  },
  {
    id: 'youtube',
    name: 'YouTube',
    description: 'YouTube Red, White & Ink',
    light: {
      bg: '#F9F9F9',
      surface: '#FFFFFF',
      ink: '#0F0F0F',
      muted: '#606060',
      border: '#0F0F0F',
      accent: '#CC0000',
      accentInk: '#FFFFFF',
      ring: '#CC0000',
      invertBg: '#0F0F0F',
      invertInk: '#FFFFFF',
      shadow: '#0F0F0F',
      destructive: '#B91C1C',
      destructiveInk: '#FFFFFF',
      success: '#157A4A',
      successInk: '#FFFFFF',
      logoCubeRight: '#E5E5E5',
      themeColor: '#CC0000',
    },
    dark: {
      bg: '#2B2B30',
      surface: '#36363D',
      ink: '#CCCED6',
      muted: '#B2B4C2',
      border: '#828494',
      accent: '#F27E7E',
      accentInk: '#241B1C',
      ring: '#F27E7E',
      invertBg: '#CCCED6',
      invertInk: '#2B2B30',
      shadow: '#1B1B20',
      destructive: '#F28B82',
      destructiveInk: '#241818',
      success: '#84DBA9',
      successInk: '#1B2A22',
      logoCubeRight: '#E5E5E5',
      themeColor: '#2B2B30',
    },
    preview: {
      light: ['#F9F9F9', '#CC0000', '#0F0F0F'],
      dark: ['#2B2B30', '#F27E7E', '#CCCED6'],
    },
  },
  {
    id: 'kathea',
    name: 'Kathea Theme',
    description: 'Shades of Pink',
    light: {
      bg: '#FFF1F7',
      surface: '#FFF9FC',
      ink: '#471029',
      muted: '#7A3152',
      border: '#471029',
      accent: '#B43165',
      accentInk: '#FFFFFF',
      ring: '#B43165',
      invertBg: '#591434',
      invertInk: '#FFF1F7',
      shadow: '#471029',
      destructive: '#9E1B32',
      destructiveInk: '#FFFFFF',
      success: '#B43165',
      successInk: '#FFFFFF',
      logoCubeRight: '#F7A8CB',
      themeColor: '#B43165',
    },
    dark: {
      bg: '#362931',
      surface: '#42333C',
      ink: '#E2CBD7',
      muted: '#CBAAC0',
      border: '#9C7D91',
      accent: '#F297C0',
      accentInk: '#2B1D25',
      ring: '#F297C0',
      invertBg: '#E2CBD7',
      invertInk: '#362931',
      shadow: '#241A20',
      destructive: '#F08A9B',
      destructiveInk: '#2B181C',
      success: '#F297C0',
      successInk: '#2B1D25',
      logoCubeRight: '#F7A8CB',
      themeColor: '#362931',
    },
    preview: {
      light: ['#FFF1F7', '#B43165', '#471029'],
      dark: ['#362931', '#F297C0', '#E2CBD7'],
    },
  },
  {
    id: 'green',
    name: 'Green Theme',
    description: 'Shades of Green',
    light: {
      bg: '#ECF7EF',
      surface: '#F7FCF8',
      ink: '#103522',
      muted: '#2D5E43',
      border: '#103522',
      accent: '#157A4A',
      accentInk: '#FFFFFF',
      ring: '#157A4A',
      invertBg: '#12422B',
      invertInk: '#ECF7EF',
      shadow: '#103522',
      destructive: '#9A3412',
      destructiveInk: '#FFFFFF',
      success: '#157A4A',
      successInk: '#FFFFFF',
      logoCubeRight: '#86EFAC',
      themeColor: '#157A4A',
    },
    dark: {
      bg: '#28352E',
      surface: '#33433B',
      ink: '#C9DDD1',
      muted: '#AEC7B8',
      border: '#769685',
      accent: '#84DBA9',
      accentInk: '#1B2A22',
      ring: '#84DBA9',
      invertBg: '#C9DDD1',
      invertInk: '#28352E',
      shadow: '#19231E',
      destructive: '#F0A47A',
      destructiveInk: '#241914',
      success: '#84DBA9',
      successInk: '#1B2A22',
      logoCubeRight: '#86EFAC',
      themeColor: '#28352E',
    },
    preview: {
      light: ['#ECF7EF', '#157A4A', '#103522'],
      dark: ['#28352E', '#84DBA9', '#C9DDD1'],
    },
  },
] as const;

export function isColorThemeId(value: string | null | undefined): value is ColorThemeId {
  return (
    value === 'default' ||
    value === 'youtube' ||
    value === 'kathea' ||
    value === 'green'
  );
}

export function isColorModePreference(
  value: string | null | undefined,
): value is ColorModePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function getColorTheme(id: ColorThemeId): ColorThemeDefinition {
  return COLOR_THEMES.find((theme) => theme.id === id) ?? COLOR_THEMES[0];
}

export function resolveSystemDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function getColorModePreference(): ColorModePreference {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.dataset.colorMode;
    if (isColorModePreference(attr)) return attr;
  }
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(THEME_MODE_STORAGE_KEY);
      if (isColorModePreference(stored)) return stored;
    } catch {
      // Ignore storage read errors in restricted browsing modes
    }
  }
  return 'system';
}

export function getEffectiveIsDark(pref?: ColorModePreference): boolean {
  const mode = pref ?? getColorModePreference();
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  return resolveSystemDark();
}

export function syncThemeColorMeta(themeId: ColorThemeId, isDark: boolean): void {
  if (typeof document === 'undefined') return;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    document.head.appendChild(meta);
  }
  const theme = getColorTheme(themeId);
  meta.setAttribute('content', isDark ? theme.dark.themeColor : theme.light.themeColor);
}

export function getActiveColorTheme(): ColorThemeId {
  if (typeof document === 'undefined') return DEFAULT_COLOR_THEME;
  const raw = document.documentElement.dataset.theme;
  return isColorThemeId(raw) ? raw : DEFAULT_COLOR_THEME;
}

export function applyColorMode(mode: ColorModePreference | boolean): void {
  if (typeof document === 'undefined') return;
  const pref: ColorModePreference =
    typeof mode === 'boolean' ? (mode ? 'dark' : 'light') : mode;
  const isDark = getEffectiveIsDark(pref);
  document.documentElement.classList.toggle('dark', isDark);
  document.documentElement.dataset.colorMode = pref;
  try {
    window.localStorage.setItem(THEME_MODE_STORAGE_KEY, pref);
  } catch {
    // Ignore storage write errors in restricted browsing modes
  }
  syncThemeColorMeta(getActiveColorTheme(), isDark);
  window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT));
}

export function syncSystemColorMode(): void {
  if (typeof document === 'undefined') return;
  if (getColorModePreference() !== 'system') return;
  const isDark = resolveSystemDark();
  document.documentElement.classList.toggle('dark', isDark);
  syncThemeColorMeta(getActiveColorTheme(), isDark);
  window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT));
}

export function applyColorTheme(themeId: ColorThemeId): void {
  if (typeof document === 'undefined') return;
  if (themeId === DEFAULT_COLOR_THEME) {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = themeId;
  }
  try {
    window.localStorage.setItem(THEME_PALETTE_STORAGE_KEY, themeId);
  } catch {
    // Ignore storage write errors in restricted browsing modes
  }
  syncThemeColorMeta(themeId, document.documentElement.classList.contains('dark'));
  window.dispatchEvent(new CustomEvent(THEME_CHANGE_EVENT));
}
