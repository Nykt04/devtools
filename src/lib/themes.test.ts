import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrastRatio, hexToRgb } from '@/lib/contrast';
import {
  COLOR_THEMES,
  DEFAULT_COLOR_THEME,
  getColorTheme,
  isColorModePreference,
  isColorThemeId,
  type ColorThemeId,
  type ColorThemeTokens,
} from '@/lib/themes';

function extractCssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`));
  return match ? match[1] : '';
}

function readCssVar(block: string, varName: string): string | null {
  const match = block.match(new RegExp(`${varName}\\s*:\\s*([^;]+);`));
  return match ? match[1].trim().toUpperCase() : null;
}

describe('Color themes registry, hue isolation, and WCAG contrast', () => {
  it('validates theme IDs, mode preferences, and exposes all 4 themes with exact labels', () => {
    expect(isColorThemeId('default')).toBe(true);
    expect(isColorThemeId('youtube')).toBe(true);
    expect(isColorThemeId('kathea')).toBe(true);
    expect(isColorThemeId('green')).toBe(true);

    for (const bad of [null, undefined, '', 'dark', 'light', 'pink-green', 'unknown', 'KATHEA']) {
      expect(isColorThemeId(bad)).toBe(false);
    }

    expect(isColorModePreference('light')).toBe(true);
    expect(isColorModePreference('dark')).toBe(true);
    expect(isColorModePreference('system')).toBe(true);
    for (const badMode of [null, undefined, '', 'auto', 'DARK', 'kathea']) {
      expect(isColorModePreference(badMode)).toBe(false);
    }

    const ids = COLOR_THEMES.map((t) => t.id);
    expect(ids).toEqual(['default', 'youtube', 'kathea', 'green']);
    expect(new Set(ids).size).toBe(COLOR_THEMES.length);
    expect(getColorTheme(DEFAULT_COLOR_THEME).id).toBe('default');

    const kathea = getColorTheme('kathea');
    expect(kathea.name).toBe('Kathea Theme');
    expect(kathea.light.accent).toBe('#B43165');
    expect(kathea.light.bg).toBe('#FFF1F7');

    const green = getColorTheme('green');
    expect(green.name).toBe('Green Theme');
  });

  it('enforces zero green in Kathea Theme and zero pink in Green Theme across both modes', () => {
    const kathea = getColorTheme('kathea');
    for (const mode of ['light', 'dark'] as const) {
      for (const [token, hex] of Object.entries(kathea[mode])) {
        const rgb = hexToRgb(hex);
        expect(rgb, `kathea.${mode}.${token} valid hex`).not.toBeNull();
        expect(
          rgb!.g > rgb!.r && rgb!.g > rgb!.b,
          `kathea.${mode}.${token} (${hex}) must not be green`,
        ).toBe(false);
      }
    }

    const green = getColorTheme('green');
    for (const mode of ['light', 'dark'] as const) {
      for (const [token, hex] of Object.entries(green[mode])) {
        const rgb = hexToRgb(hex);
        expect(rgb, `green.${mode}.${token} valid hex`).not.toBeNull();
        expect(
          rgb!.r > rgb!.g && rgb!.b > rgb!.g,
          `green.${mode}.${token} (${hex}) must not be pink/magenta`,
        ).toBe(false);
      }
    }
  });

  it('meets WCAG AA (>= 4.5:1 text, >= 3:1 UI) in all 8 variants and keeps dark mode low-glare', () => {
    for (const theme of COLOR_THEMES) {
      for (const mode of ['light', 'dark'] as const) {
        const tokens: ColorThemeTokens = theme[mode];

        const inkOnBg = contrastRatio(tokens.ink, tokens.bg);
        const inkOnSurface = contrastRatio(tokens.ink, tokens.surface);

        expect(inkOnBg, `${theme.id}.${mode} ink/bg`).toBeGreaterThanOrEqual(4.5);
        expect(inkOnSurface, `${theme.id}.${mode} ink/surface`).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(tokens.muted, tokens.bg),
          `${theme.id}.${mode} muted/bg`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(tokens.muted, tokens.surface),
          `${theme.id}.${mode} muted/surface`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(tokens.accentInk, tokens.accent),
          `${theme.id}.${mode} accentInk/accent`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(tokens.invertInk, tokens.invertBg),
          `${theme.id}.${mode} invertInk/invertBg`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(tokens.destructiveInk, tokens.destructive),
          `${theme.id}.${mode} destructiveInk/destructive`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          contrastRatio(tokens.successInk, tokens.success),
          `${theme.id}.${mode} successInk/success`,
        ).toBeGreaterThanOrEqual(4.5);

        const borderOnSurface = contrastRatio(tokens.border, tokens.surface);
        expect(borderOnSurface, `${theme.id}.${mode} border/surface >= 3:1`).toBeGreaterThanOrEqual(
          3.0,
        );

        if (theme.id !== 'default' || mode === 'dark') {
          expect(
            contrastRatio(tokens.accent, tokens.surface),
            `${theme.id}.${mode} accent/surface`,
          ).toBeGreaterThanOrEqual(4.5);
          expect(
            contrastRatio(tokens.accent, tokens.bg),
            `${theme.id}.${mode} accent/bg`,
          ).toBeGreaterThanOrEqual(4.5);
        }

        if (mode === 'dark') {
          expect(inkOnBg, `${theme.id}.dark ink/bg eye-comfort cap`).toBeLessThanOrEqual(9.5);
          expect(
            inkOnSurface,
            `${theme.id}.dark ink/surface eye-comfort cap`,
          ).toBeLessThanOrEqual(8.2);
          expect(borderOnSurface, `${theme.id}.dark border/surface <= 4:1`).toBeLessThanOrEqual(
            4.0,
          );
        }
      }
    }
  });

  it('keeps globals.css variables in exact sync with COLOR_THEMES across all 8 theme/mode pairs', () => {
    const globalsCss = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');

    const varMap: ReadonlyArray<readonly [keyof ColorThemeTokens, string]> = [
      ['bg', '--nb-bg'],
      ['surface', '--nb-surface'],
      ['ink', '--nb-ink'],
      ['muted', '--nb-muted'],
      ['border', '--nb-border'],
      ['accent', '--nb-accent'],
      ['accentInk', '--nb-accent-ink'],
      ['ring', '--nb-ring'],
      ['invertBg', '--nb-invert-bg'],
      ['invertInk', '--nb-invert-ink'],
      ['shadow', '--nb-shadow'],
      ['destructive', '--nb-destructive'],
      ['destructiveInk', '--nb-destructive-ink'],
      ['success', '--nb-success'],
      ['successInk', '--nb-success-ink'],
      ['logoCubeRight', '--nb-logo-cube-right'],
    ];

    const checks: ReadonlyArray<{
      id: ColorThemeId;
      mode: 'light' | 'dark';
      selector: string;
    }> = [
      { id: 'default', mode: 'light', selector: ":root,\n:root[data-theme='default']" },
      { id: 'default', mode: 'dark', selector: ":root.dark,\n:root[data-theme='default'].dark" },
      { id: 'youtube', mode: 'light', selector: ":root[data-theme='youtube']" },
      { id: 'youtube', mode: 'dark', selector: ":root[data-theme='youtube'].dark" },
      { id: 'kathea', mode: 'light', selector: ":root[data-theme='kathea']" },
      { id: 'kathea', mode: 'dark', selector: ":root[data-theme='kathea'].dark" },
      { id: 'green', mode: 'light', selector: ":root[data-theme='green']" },
      { id: 'green', mode: 'dark', selector: ":root[data-theme='green'].dark" },
    ];

    for (const check of checks) {
      const normalizedCss = globalsCss.replace(/\r\n/g, '\n');
      const block = extractCssBlock(normalizedCss, check.selector);
      expect(block, `Missing CSS selector ${check.selector}`).not.toBe('');
      const tokens = getColorTheme(check.id)[check.mode];
      for (const [key, cssVar] of varMap) {
        expect(readCssVar(block, cssVar), `${check.selector} ${cssVar}`).toBe(
          tokens[key].toUpperCase(),
        );
      }
    }
  });
});
