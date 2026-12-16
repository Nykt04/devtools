import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { APP_VERSION, RELEASE_STORAGE_KEY } from '../src/lib/release';

async function openMenuWithManyItems(page: Page, targetCount = 105) {
  await page.addInitScript(
    ({ key, version }) => {
      window.localStorage.setItem(key, version);
    },
    { key: RELEASE_STORAGE_KEY, version: APP_VERSION },
  );

  await page.goto('/');
  await page.getByRole('button', { name: 'Open menu' }).click();

  const navMenu = page.getByRole('dialog', { name: 'Navigation menu' });
  await expect(navMenu).toBeVisible();

  // Clone existing list items in-place so the real layout is stressed with >= 100 utilities
  const totalCount = await page.evaluate((count) => {
    const listRegion = document.querySelector<HTMLElement>('[aria-label="All utilities"]');
    const ul = listRegion?.querySelector('ul');
    if (!ul) return 0;
    const originals = Array.from(ul.children) as HTMLLIElement[];
    let idx = originals.length;
    while (ul.children.length < count) {
      const template = originals[idx % originals.length];
      const clone = template.cloneNode(true) as HTMLLIElement;
      const link = clone.querySelector('a');
      if (link) {
        link.setAttribute('href', `/tools/utility-extra-${idx + 1}`);
        const label = link.querySelector('span:last-child');
        if (label) label.textContent = `Utility Item ${idx + 1}`;
      }
      ul.appendChild(clone);
      idx++;
    }
    return ul.children.length;
  }, targetCount);

  expect(totalCount).toBe(targetCount);
  return navMenu;
}

test.describe('Utilities menu sidebar & mobile sheet', () => {
  test('uses pure CSS svh units with vh fallback, never dvh, and enables viewport-fit=cover', async ({
    page,
  }) => {
    const globalsCss = readFileSync(resolve(process.cwd(), 'src/app/globals.css'), 'utf8');
    expect(globalsCss).not.toMatch(/\bdvh\b/);
    expect(globalsCss).toContain('height: 100vh;');
    expect(globalsCss).toContain('height: 100svh;');
    expect(globalsCss).toContain('max-height: 85vh;');
    expect(globalsCss).toContain('max-height: 85svh;');
    expect(globalsCss).toContain('max-height: 35vh;');
    expect(globalsCss).toContain('max-height: 35svh;');
    expect(globalsCss).toContain('env(safe-area-inset-bottom');
    expect(globalsCss).toContain('overscroll-behavior: contain');
    expect(globalsCss).toContain('scrollbar-gutter: stable');

    await page.goto('/');
    const viewportContent = await page
      .locator('meta[name="viewport"]')
      .getAttribute('content');
    expect(viewportContent).toContain('viewport-fit=cover');
  });

  test('desktop sidebar with 105 items: only All utilities scrolls, What\'s new stays pinned, scroll preserved on collapse, keyboard nav works', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const navMenu = await openMenuWithManyItems(page, 105);

    const whatsNew = navMenu.getByRole('region', { name: "What's new" });
    const listRegion = navMenu.getByRole('region', { name: 'All utilities' });
    await expect(whatsNew).toBeVisible();
    await expect(listRegion).toBeVisible();

    // Fixed viewport height (100svh = 800px) and menu itself never scrolls
    const initialMetrics = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>('nav[aria-label="Navigation menu"]')!;
      const wn = document.querySelector<HTMLElement>('[aria-label="What\'s new"]')!;
      const list = document.querySelector<HTMLElement>('[aria-label="All utilities"]')!;
      const heading = list.querySelector<HTMLElement>('.utilities-list-heading')!;
      const navStyle = getComputedStyle(nav);
      const listStyle = getComputedStyle(list);
      const headingStyle = getComputedStyle(heading);
      return {
        navHeight: Math.round(nav.getBoundingClientRect().height),
        navOverflowY: navStyle.overflowY,
        navScrollable: nav.scrollHeight > nav.clientHeight + 1,
        listOverflowY: listStyle.overflowY,
        listOverscrollY: listStyle.overscrollBehaviorY,
        listScrollbarGutter: listStyle.scrollbarGutter,
        listScrollHeight: list.scrollHeight,
        listClientHeight: list.clientHeight,
        headingPosition: headingStyle.position,
        headingScrolled: heading.dataset.scrolled,
        whatsNewRect: wn.getBoundingClientRect().toJSON(),
        listRect: list.getBoundingClientRect().toJSON(),
      };
    });

    expect(initialMetrics.navHeight).toBe(800);
    expect(initialMetrics.navOverflowY).toBe('hidden');
    expect(initialMetrics.navScrollable).toBe(false);
    expect(initialMetrics.listOverflowY).toBe('auto');
    expect(initialMetrics.listOverscrollY).toBe('contain');
    expect(initialMetrics.listScrollbarGutter).toBe('stable');
    expect(initialMetrics.listScrollHeight).toBeGreaterThan(initialMetrics.listClientHeight * 4);
    expect(initialMetrics.headingPosition).toBe('sticky');
    expect(initialMetrics.headingScrolled).toBe('false');
    // "What's new" sits pinned at the bottom below the scrolling list, collapsed by default
    expect(initialMetrics.whatsNewRect.top).toBeGreaterThanOrEqual(
      initialMetrics.listRect.bottom - 1,
    );
    await expect(whatsNew).toHaveAttribute('data-open', 'false');
    const initialBodyHeight = await page.evaluate(
      () =>
        Math.round(
          document.getElementById('utilities-whats-new-body')!.getBoundingClientRect().height,
        ),
    );
    expect(initialBodyHeight).toBe(0);

    // Scroll deep into the 105-item list
    await page.evaluate(() => {
      const list = document.querySelector<HTMLElement>('[aria-label="All utilities"]')!;
      list.scrollTop = 1800;
      list.dispatchEvent(new Event('scroll'));
    });

    const stickyHeading = listRegion.locator('.utilities-list-heading');
    await expect(stickyHeading).toHaveAttribute('data-scrolled', 'true');

    const afterScroll = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>('nav[aria-label="Navigation menu"]')!;
      const wn = document.querySelector<HTMLElement>('[aria-label="What\'s new"]')!;
      const list = document.querySelector<HTMLElement>('[aria-label="All utilities"]')!;
      const heading = list.querySelector<HTMLElement>('.utilities-list-heading')!;

      return {
        navScrollTop: nav.scrollTop,
        windowScrollY: window.scrollY,
        listScrollTop: list.scrollTop,
        whatsNewRect: wn.getBoundingClientRect().toJSON(),
        headingTop: Math.round(heading.getBoundingClientRect().top),
        listTop: Math.round(list.getBoundingClientRect().top),
      };
    });

    expect(afterScroll.listScrollTop).toBe(1800);
    expect(afterScroll.navScrollTop).toBe(0);
    expect(afterScroll.windowScrollY).toBe(0);
    // "What's new" did not move a single pixel
    expect(Math.round(afterScroll.whatsNewRect.top)).toBe(
      Math.round(initialMetrics.whatsNewRect.top),
    );
    expect(Math.round(afterScroll.whatsNewRect.bottom)).toBe(
      Math.round(initialMetrics.whatsNewRect.bottom),
    );
    // Sticky "All Utilities" heading stayed pinned to top of scroll container
    expect(afterScroll.headingTop).toBe(afterScroll.listTop);

    // Click "What's New" to reveal contents, then click again to collapse; scroll position preserved
    const whatsNewToggle = whatsNew.getByRole('button', {
      name: new RegExp(`What's New \\(v${APP_VERSION.replaceAll('.', '\\.')}\\)`, 'i'),
    });
    await whatsNewToggle.click();
    await expect(whatsNew).toHaveAttribute('data-open', 'true');
    await page.waitForTimeout(250);
    const expandedBodyHeight = await page.evaluate(
      () =>
        Math.round(
          document.getElementById('utilities-whats-new-body')!.getBoundingClientRect().height,
        ),
    );
    expect(expandedBodyHeight).toBeGreaterThan(40);
    expect(await listRegion.evaluate((el) => el.scrollTop)).toBe(1800);

    await whatsNewToggle.click();
    await expect(whatsNew).toHaveAttribute('data-open', 'false');
    await page.waitForTimeout(250);
    const collapsedBodyHeight = await page.evaluate(
      () =>
        Math.round(
          document.getElementById('utilities-whats-new-body')!.getBoundingClientRect().height,
        ),
    );
    expect(collapsedBodyHeight).toBe(0);
    expect(await listRegion.evaluate((el) => el.scrollTop)).toBe(1800);

    // Keyboard accessibility: list is focusable (tabindex="0") and arrow keys move through items
    await expect(listRegion).toHaveAttribute('tabindex', '0');
    await listRegion.focus();
    await page.keyboard.press('ArrowDown');
    const firstFocusedHref = await page.evaluate(
      () => document.activeElement?.getAttribute('href') ?? '',
    );
    expect(firstFocusedHref).toMatch(/^\/tools\//);

    await page.keyboard.press('ArrowDown');
    const secondFocusedHref = await page.evaluate(
      () => document.activeElement?.getAttribute('href') ?? '',
    );
    expect(secondFocusedHref).not.toBe(firstFocusedHref);

    await page.keyboard.press('ArrowUp');
    const backToFirstHref = await page.evaluate(
      () => document.activeElement?.getAttribute('href') ?? '',
    );
    expect(backToFirstHref).toBe(firstFocusedHref);

    await page.keyboard.press('End');
    const lastFocusedText = await page.evaluate(
      () => document.activeElement?.textContent?.trim() ?? '',
    );
    expect(lastFocusedText).toBe('Utility Item 105');

    // Option B (overlay): switching data-whats-new-layout floats What's new at bottom with list bottom padding
    await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>('nav[aria-label="Navigation menu"]')!;
      nav.dataset.whatsNewLayout = 'overlay';
    });
    const overlayMetrics = await page.evaluate(() => {
      const wn = document.querySelector<HTMLElement>('[aria-label="What\'s new"]')!;
      const list = document.querySelector<HTMLElement>('[aria-label="All utilities"]')!;
      return {
        whatsNewPosition: getComputedStyle(wn).position,
        whatsNewZIndex: Number(getComputedStyle(wn).zIndex),
        listPaddingBottom: parseFloat(getComputedStyle(list).paddingBottom),
      };
    });
    expect(overlayMetrics.whatsNewPosition).toBe('absolute');
    expect(overlayMetrics.whatsNewZIndex).toBeGreaterThanOrEqual(20);
    expect(overlayMetrics.listPaddingBottom).toBeGreaterThanOrEqual(60);
  });

  test('mobile bottom sheet with 105 items: sized with 85svh, What\'s new stays visible, zero horizontal overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    const navMenu = await openMenuWithManyItems(page, 105);

    const whatsNew = navMenu.getByRole('region', { name: "What's new" });
    await expect(whatsNew).toBeVisible();

    const mobileMetrics = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>('nav[aria-label="Navigation menu"]')!;
      const wn = document.querySelector<HTMLElement>('[aria-label="What\'s new"]')!;
      const list = document.querySelector<HTMLElement>('[aria-label="All utilities"]')!;
      const beforeWn = wn.getBoundingClientRect().toJSON();

      list.scrollTop = list.scrollHeight;
      list.dispatchEvent(new Event('scroll'));

      const afterWn = wn.getBoundingClientRect().toJSON();
      return {
        navHeight: Math.round(nav.getBoundingClientRect().height),
        expectedHeight: Math.round(667 * 0.85),
        navOverflowY: getComputedStyle(nav).overflowY,
        navScrollTop: nav.scrollTop,
        listScrollTop: list.scrollTop,
        beforeWnTop: Math.round(beforeWn.top),
        afterWnTop: Math.round(afterWn.top),
        afterWnHeight: Math.round(afterWn.height),
        horizontalOverflow:
          document.documentElement.scrollWidth > document.documentElement.clientWidth,
      };
    });

    expect(Math.abs(mobileMetrics.navHeight - mobileMetrics.expectedHeight)).toBeLessThanOrEqual(
      1,
    );
    expect(mobileMetrics.navOverflowY).toBe('hidden');
    expect(mobileMetrics.navScrollTop).toBe(0);
    expect(mobileMetrics.listScrollTop).toBeGreaterThan(2000);
    expect(mobileMetrics.afterWnTop).toBe(mobileMetrics.beforeWnTop);
    expect(mobileMetrics.afterWnHeight).toBeGreaterThan(0);
    expect(mobileMetrics.horizontalOverflow).toBe(false);

    // Reduced motion disables collapse transitions
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const transitionDuration = await page.evaluate(() => {
      const body = document.querySelector<HTMLElement>('.utilities-whats-new-collapse')!;
      return getComputedStyle(body).transitionDuration;
    });
    expect(transitionDuration).toBe('0s');
  });
});
