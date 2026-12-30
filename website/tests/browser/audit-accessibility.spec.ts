import { observeGraphPaint } from "./graph-paint";
import { expect, test, type Locator } from "@playwright/test";
import { archiveReady } from './archive-helpers';

async function expectFocusIndicator(control: Locator) {
  await control.focus();
  await expect.poll(() => control.evaluate(element => {
    const style = getComputedStyle(element);
    return style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 2;
  })).toBe(true);
}

async function expectFocusContrast(control: Locator) {
  const contrast = await control.evaluate(element => {
    const luminance = (rgb: string) => {
      const [r, g, b] = rgb.match(/\d+/g)!.map(n => Number(n) / 255)
        .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const style = getComputedStyle(element);
    const fill = style.backgroundColor;
    const transparent = "rgba(0, 0, 0, 0)";
    let surrounding = element.parentElement;
    while (surrounding && getComputedStyle(surrounding).backgroundColor === transparent) {
      surrounding = surrounding.parentElement;
    }
    if (!surrounding || fill === transparent) return 1;
    const a = luminance(fill);
    return Math.min(...[style.color, getComputedStyle(surrounding).backgroundColor].map(color => {
      const b = luminance(color);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    }));
  });
  expect(contrast).toBeGreaterThanOrEqual(3);
}

for (const theme of ["minimal", "docs", "kb"]) {
  test('search focus stays distinct in both color schemes for ' + theme, async ({ page }) => {
    await page.goto('/__site__/' + theme + '/');
    await page.keyboard.press("ControlOrMeta+k");
    await expect(page.locator("[data-search-input]")).toBeFocused();
    for (const scheme of ["light", "dark"]) {
      await page.evaluate(value => { document.documentElement.dataset.colorScheme = value; }, scheme);
      await expectFocusContrast(page.locator(".search-box__icon"));
    }
  });
}

test('direct links focus stays distinct in both color schemes', async ({ page, isMobile }) => {
  await page.goto('/__site__/kb/Auto%20Link/');
  if (isMobile) await page.locator('[data-dialog-open="context"]').click();
  const summary = page.locator('.relation-disclosure > summary:visible');
  await summary.press("Enter");
  await expect(summary).toBeFocused();
  for (const scheme of ["light", "dark"]) {
    await page.evaluate(value => { document.documentElement.dataset.colorScheme = value; }, scheme);
    await expectFocusContrast(summary);
  }
});

for (const forcedColors of ['none', 'active'] as const) {
  for (const theme of ['minimal', 'docs']) {
    test(`${theme} keyboard focus remains visible with forced colors ${forcedColors}`, async ({ page }) => {
      await page.emulateMedia({ forcedColors });
      await page.goto(`/__site__/${theme}/`);
      await page.keyboard.press('Tab');
      for (const selector of ['.site-mark', '[data-search-open]', '[data-color-scheme-toggle]', '.note-content a']) {
        await expectFocusIndicator(page.locator(selector).first());
      }
      await page.locator('[data-search-open]').first().press('Enter');
      const input = page.locator('[data-search-input]');
      const icon = page.locator('.search-box__icon');
      await expect(input).toBeFocused();
      const focused = await icon.evaluate(el => getComputedStyle(el).backgroundColor);
      expect(focused).not.toBe("rgba(0, 0, 0, 0)");
      await input.fill('CJK');
      const result = page.locator('[data-search-results] a').first();
      await expect(result).toBeVisible();
      await page.keyboard.press('Tab');
      await expect(result).toBeFocused();
      await expectFocusIndicator(result);
      await expect(icon).not.toHaveCSS("background-color", focused);
    });
  }
  test(`graph, menus and archive controls keep visible keyboard focus with forced colors ${forcedColors}`, async ({ page, isMobile }) => {
    await page.emulateMedia({ forcedColors, reducedMotion: 'reduce' });
    await page.goto('/__site__/minimal-i18n/');
    await page.keyboard.press('Tab');
    await expectFocusIndicator(page.locator('[data-language-switcher] summary'));
    await page.locator('[data-language-switcher] summary').press('Enter');
    await expectFocusIndicator(page.locator('[data-language-switcher] a').last());
    await page.keyboard.press('Escape');
    if (isMobile) await page.getByRole('button', { name: 'Context', exact: true }).click();
    const graph = page.locator('[data-local-graph-section]');
    await expect(graph.locator('[data-graph-view]')).toHaveAttribute('data-graph-ready', 'true');
    await page.keyboard.press('Tab');
    await expectFocusIndicator(graph.locator('[data-graph-open=local]'));
    await expectFocusIndicator(graph.locator('a.aui-graph__node-link[tabindex="0"]'));
    const first = await graph.locator('a.aui-graph__node-link[tabindex="0"]').getAttribute('href');
    await page.keyboard.press('ArrowRight');
    await expect(graph.locator('a.aui-graph__node-link[tabindex="0"]')).toBeFocused();
    expect(await graph.locator('a.aui-graph__node-link[tabindex="0"]').getAttribute('href')).not.toBe(first);
    await expectFocusIndicator(graph.locator('[data-graph-open=global]'));
    await page.goto('/__site__/minimal-archive/');
    await archiveReady(page);
    await page.keyboard.press('Tab');
    await expectFocusIndicator(page.locator('[data-archive-reading-toggle]'));
    await expectFocusIndicator(page.locator('[data-favorite-toggle]').first());
    await expectFocusIndicator(page.locator('[data-archive-export-open]'));
    await page.locator('[data-archive-export-open]').press('Enter');
    await expectFocusIndicator(page.locator('dialog[data-dialog=export] [data-dialog-close]'));
  });
}

test('oversized shared filter selections are bounded and explained', async ({ page }) => {
  const query = new URLSearchParams();
  for (let i = 0; i < 200; i++) query.append('topic', `unknown-${i}`);
  await page.goto('/__site__/minimal-archive/?' + query);
  await archiveReady(page);
  expect(new URL(page.url()).searchParams.getAll('topic')).toHaveLength(16);
  await expect(page.locator('[data-archive-status]')).toContainText('16 values per facet');
});

test('dense graphs retain every title on focus without adding sequential Tab stops', async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await observeGraphPaint(page);
  await page.goto('/__site__/minimal/docs/Getting%20Started/');
  if (isMobile) await page.getByRole('button', { name: 'Context', exact: true }).click();
  await page.locator('[data-graph-open=global]').click();
  const graph = page.locator('dialog[data-dialog=graph-global] [data-graph-dialog-view]');
  await expect(graph).toHaveAttribute('data-graph-ready', 'true');
  await expect(graph.locator('a.aui-graph__node-link[tabindex="0"]')).toHaveCount(1);
  const links = graph.locator('a.aui-graph__node-link');
  const names = await links.evaluateAll(anchors => anchors.map(a => a.getAttribute("title")!).sort());
  const painted = () => graph.locator('canvas').evaluate(el => window.graphPaint(el as HTMLCanvasElement)
    .filter(label => label.alpha > 0).map(label => label.text).sort());
  expect(names.length).toBeGreaterThan(12);
  await expect.poll(painted).toEqual(names);
  const extra = links.last();
  await extra.focus();
  await expect.poll(painted).toEqual(names);
  await expect(extra).toHaveAttribute('href', /\/__site__\/minimal\//);
  await expect(graph.locator('a.aui-graph__node-link[tabindex="0"]')).toHaveCount(1);
});
