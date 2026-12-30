import { test, expect, type Locator } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function expectCompactProperties(list: Locator) {
  const rows = await list.locator("dt").evaluateAll(keys => keys.map(key => {
    const label = document.createRange();
    label.selectNodeContents(key.lastChild!);
    const value = key.nextElementSibling!.getBoundingClientRect();
    return { left: value.left, lines: label.getClientRects().length, gap: value.left - label.getBoundingClientRect().right };
  }));
  expect(rows.every(row => row.left === rows[0]!.left && row.lines === 1)).toBe(true);
  const gap = Math.min(...rows.map(row => row.gap));
  expect(gap).toBeGreaterThan(4);
  expect(gap).toBeLessThan(14);
}

test("kb search fills the header and closes on a backdrop click", async ({ page, isMobile }) => {
  await page.goto("/__site__/kb/");
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.locator('dialog[data-dialog="search"]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleName("Search this site");
  await expect(dialog.locator("h2, [data-search-navigation], [data-dialog-close]")).toHaveCount(0);
  const box = dialog.locator(".search-box");
  const input = box.locator("[data-search-input]");
  await expect(input).toBeFocused();
  await expect(dialog.locator(".search-box__icon")).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  const field = (await box.boundingBox())!;
  const panel = (await dialog.boundingBox())!;
  expect(field.x - panel.x).toBeCloseTo(panel.x + panel.width - field.x - field.width, 1);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await input.fill("Auto Link");
  await expect(dialog.locator("[data-search-results] a").first()).toContainText("Auto Link");
  if (isMobile) await page.touchscreen.tap(5, 5);
  else await page.mouse.click(5, 5);
  await expect(dialog).toBeHidden();
});

test("kb desktop sidebars have compact, even spacing on both sides", async ({ page, isMobile }) => {
  test.skip(isMobile, "Mobile moves the sidebar into Browse");
  await page.goto("/__site__/kb/Auto%20Link/");
  const layout = await page.evaluate(() => {
    const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const shell = rect(".kb-shell");
    const left = rect(".kb-sidebar");
    const main = rect(".kb-main");
    const right = rect(".kb-context");
    return {
      rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
      topGap: main.top - rect(".site-header").bottom,
      gaps: [left.left - shell.left, main.left - left.right, right.left - main.right, shell.right - right.right],
      headerOffset: rect(".site-mark").left - left.left,
    };
  });
  for (const gap of layout.gaps) expect(gap).toBeCloseTo(layout.rem, 1);
  expect(layout.topGap).toBeCloseTo(0.75 * layout.rem, 1);
  expect(layout.headerOffset).toBeCloseTo(0, 1);
});

test("kb direct links keep the graph width and indicate keyboard focus without a frame", async ({ page, isMobile }) => {
  await page.goto("/__site__/kb/Auto%20Link/");
  if (isMobile) await page.locator('[data-dialog-open="context"]').click();
  else await expect(page.locator(".kb-sidebar")).toHaveCSS("scrollbar-gutter", "stable");
  const panel = page.locator(isMobile ? '[data-dialog="context"] .website-dialog__body' : ".kb-context");
  const graph = panel.locator(".graph-view--compact");
  await expect(graph.locator("canvas")).toBeVisible();
  await expect(panel).toHaveCSS("scrollbar-gutter", "stable");
  await expect(panel.locator(".local-graph details")).toHaveCount(0);
  // Let Direct links push the panel just past its scrolling threshold.
  await panel.evaluate(el => { el.style.maxBlockSize = `${el.scrollHeight + 1}px`; });
  const { x, width } = (await graph.boundingBox())!;
  const summary = panel.locator(".relation-disclosure > summary");
  expect((await summary.boundingBox())!.x).toBeCloseTo(x, 1);
  expect(await panel.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
  const idle = await summary.evaluate(el => getComputedStyle(el).backgroundColor);
  await summary.press("Enter");
  await expect(summary).toBeFocused();
  expect((await panel.locator(".relation-disclosure a").first().boundingBox())!.x).toBeCloseTo(x, 1);
  await expect(summary).not.toHaveCSS("background-color", idle);
  expect(await panel.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  expect((await graph.boundingBox())!.width).toBe(width);
  await summary.press("Space");
  expect((await graph.boundingBox())!.width).toBe(width);
});

test("kb backlinks preview the linked note and its properties", async ({ page, isMobile }) => {
  test.skip(isMobile, "Touch follows the link without hovering");
  await page.goto("/__site__/kb/Core%20Concept/");
  const backlink = page.locator('.kb-context [aria-labelledby^="backlinks-title-"] a').first();
  const graph = page.locator(".kb-context .graph-view--compact");
  const heading = page.locator('.kb-context [aria-labelledby^="backlinks-title-"] h2');
  const left = (await graph.boundingBox())!.x;
  for (const element of [heading, backlink]) expect((await element.boundingBox())!.x).toBeCloseTo(left, 1);
  await backlink.hover();
  const card = page.locator("[data-note-preview]");
  await expect(card.locator(".aui-hover-preview__title-link")).toHaveText("Auto Link");
  await expect(card.locator("[data-preview-body-ready] [data-note-properties] dt")).toHaveText([
    "aliases", "description", "categories"
  ]);
  await expect(card).toBeInViewport({ ratio: 0.99 });
});

test("kb dictionary mode follows the active note and survives reloads", async ({ page, isMobile }) => {
  await page.goto("/__site__/kb/");
  const openTree = async () => {
    if (isMobile) await page.locator('[data-dialog-open="browse"]').click();
  };
  await openTree();
  const tree = page.locator(".kb-tree");
  const categories = tree.getByRole("button", { name: "Categories" });
  const dictionary = tree.getByRole("button", { name: "A–Z" });
  const visible = tree.locator(".kb-tree__sections:visible");
  await expect(categories).toHaveAttribute("aria-pressed", "true");
  await dictionary.click();
  await expect(visible.locator(".kb-tree__group-head")).toHaveText(["A", "C", "S"]);
  await expect(visible.locator("a")).toHaveText(["Auto Link", "Core Concept", "Synthetic Clippings"]);
  await visible.getByRole("link", { name: "Auto Link" }).click();
  await expect(page.locator("h1.note-title")).toHaveText("Auto Link");
  await openTree();
  await expect(visible.locator('[aria-current="page"]')).toHaveText("Auto Link");
  await page.reload();
  await openTree();
  await expect(dictionary).toHaveAttribute("aria-pressed", "true");
  await categories.click();
  await expect(visible.locator(".kb-tree__group-head")).toHaveText(["Core Concept", "Concepts", "Corpus notes"]);
  await expect(visible.locator('[aria-current="page"]')).toHaveText("Auto Link");
});

test("kb navigation fits its labels on desktop and moves into Browse on mobile", async ({ page, isMobile }) => {
  await page.goto("/__site__/kb/Auto%20Link/");
  const sidebar = page.locator(".kb-sidebar");
  if (isMobile) {
    await expect(sidebar).toBeHidden();
    await page.locator('[data-dialog-open="browse"]').click();
    await expect(page.locator('[data-dialog="browse"] .kb-tree')).toBeVisible();
    return;
  }

  for (const width of [1440, 960]) {
    await page.setViewportSize({ width, height: 900 });
    const sizes = await sidebar.evaluate((nav) => {
      const link = nav.querySelector(".kb-tree__item > a")!;
      const title = link.textContent;
      const initial = nav.clientWidth;
      link.textContent = "Concept".repeat(24);
      const expanded = nav.clientWidth;
      const scroll = nav.scrollWidth;
      link.textContent = title;
      return { initial, expanded, scroll };
    });
    expect(sizes.expanded).toBeGreaterThan(sizes.initial);
    expect(sizes.expanded).toBeLessThanOrEqual(Math.ceil(width * 0.22));
    expect(sizes.scroll).toBe(sizes.expanded);
  }
});

test("kb hover preview includes published properties above the note body", async ({ page, isMobile }) => {
  test.skip(isMobile, "Touch does not open hover previews");
  await page.goto("/__site__/kb/");
  const link = page.locator('.kb-ledger__link[data-note-id="Auto Link.md"]').first();
  await link.hover();
  const card = page.locator("[data-note-preview]").first();
  const body = card.locator("[data-preview-body-ready]");
  const properties = body.locator("[data-note-properties]");
  await expect(properties.locator("dt")).toHaveText(["aliases", "description", "categories"]);
  await expect(properties.locator("dt svg")).toHaveCount(3);
  await expectCompactProperties(properties);
  await expect(properties.locator('[data-property-name="aliases"] li')).toHaveText("Virtual Link");
  await expect(properties.locator('[data-property-name="description"] dd')).toHaveText(
    "Deterministic first-mention concept linker."
  );
  await expect(properties.locator('[data-property-name="categories"] a')).toHaveAttribute("data-note-id", "Core Concept.md");
  await expect(properties.locator("button")).toHaveCount(0);
  await expect(card.locator(".aui-hover-preview__description")).toHaveCount(0);
  await expect(body.locator(":scope > p").first()).toBeVisible();
});

for (const mode of ["inline", "dialog"]) {
  test(`kb ${mode} graph fits the canvas between the filter and the status`, async ({ page }) => {
    await page.goto("/__site__/kb/");
    await expect(page.locator("[data-global-graph-view] canvas")).toBeVisible();
    if (mode === "dialog") await page.locator('[data-graph-open="global"]').click();
    const graph = page.locator(mode === "dialog" ? "dialog [data-global-graph-view]" : "[data-global-graph-view]");
    await expect(page.locator("canvas")).toHaveCount(1);
    await graph.locator("[data-graph-search]").fill("Auto");
    const bounds = await graph.evaluate(async view => {
      const height = view.clientHeight;
      // Canvas resolution updates must not change the next frame's layout.
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      const canvas = view.querySelector("canvas")!.getBoundingClientRect();
      const status = view.querySelector("[data-graph-status]")!.getBoundingClientRect();
      const toolbar = view.querySelector("[data-graph-toolbar]")!.getBoundingClientRect();
      return {
        growth: view.clientHeight - height,
        above: canvas.top - toolbar.bottom,
        below: status.top - canvas.bottom,
        overflow: status.bottom - view.parentElement!.getBoundingClientRect().bottom,
      };
    });
    expect(bounds.growth).toBe(0);
    expect(bounds.above).toBeGreaterThanOrEqual(0);
    expect(bounds.below).toBeGreaterThanOrEqual(0);
    expect(bounds.overflow).toBeLessThanOrEqual(0);
  });
}

test("Escape clears a graph filter before closing the full graph", async ({ page }) => {
  await page.goto("/__site__/kb/");
  await expect(page.locator("[data-global-graph-view] canvas")).toBeVisible();
  const opener = page.locator('[data-graph-open="global"]');
  await page.locator("[data-global-graph-view] [data-graph-search]").fill("Auto");
  await opener.click();
  const dialog = page.locator('dialog[data-dialog="graph-global"]');
  const filter = dialog.locator("[data-graph-search]");
  await expect(filter).toHaveValue("Auto");
  await filter.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(filter).toHaveValue("");
  await filter.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await expect(page.locator(".kb-atlas [data-global-graph-view] canvas")).toBeVisible();
});

test("kb theme renders accessible concept atlas, searchable standalone global graph, and virtual autolinks", async ({
  page,
}) => {
  await page.goto("/__site__/kb/");
  await expect(page.locator("body")).toHaveClass(/theme-kb/);
  await expect(page.locator("h1.kb-atlas__title")).toHaveText("CogNexus Atlas");

  // Standalone home global graph mounts without a local-graph section
  const standaloneGraph = page.locator("[data-global-graph-view]");
  await expect(standaloneGraph.locator("canvas")).toBeVisible();
  const searchInput = standaloneGraph.locator("[data-graph-search]");
  await expect(searchInput).toBeVisible();
  await searchInput.fill("Auto");
  await expect(standaloneGraph.locator("[data-graph-search-count]")).toHaveText(/^1 of \d+ notes$/);

  const homeAxe = await new AxeBuilder({ page }).analyze();
  expect(homeAxe.violations).toEqual([]);

  await page.locator('.kb-ledger__link[data-note-id="Auto Link.md"]').first().click();
  await expect(page.locator("h1.note-title")).toHaveText("Auto Link");
  const properties = page.locator("[data-note-properties]");
  await expect(properties.locator("dt")).toHaveText(["aliases", "description", "categories"]);
  await expect(properties.locator("dt svg")).toHaveCount(3);
  await expectCompactProperties(properties);
  await expect(properties.locator('[data-property-name="description"] dd')).toContainText(
    "Deterministic first-mention concept linker."
  );
  await expect(properties.locator('[data-property-name="categories"] a')).toHaveText("Core Concept");
  await expect(properties.locator('[data-property-name="aliases"] li')).toHaveText("Virtual Link");
  await expect(properties.locator("button")).toHaveCount(0);
  await page.locator(".kb-main").focus();
  await expect(page.locator(".kb-main")).toHaveCSS("outline-style", "none");

  const conceptAxe = await new AxeBuilder({ page }).analyze();
  expect(conceptAxe.violations).toEqual([]);

  // Corpus clippings receive virtual autolinks without inflating corpus title into the lexicon
  await page.goto("/__site__/kb/Synthetic%20Clippings/");
  const virtualLink = page.locator('.note-content a[data-autolink="true"]');
  await expect(virtualLink).toHaveText("Virtual Link");
  await expect(virtualLink).toHaveAttribute("data-note-id", "Auto Link.md");
});
