import { expect, test } from "@playwright/test";
import { graphGeometry, observeGraphPaint } from "./graph-paint";

for (const theme of ["minimal", "docs"]) {
  test(`${theme} draws the local and full graph and retains accessible note links`, async ({page}) => {
    const errors: string[] = [];
    page.on("pageerror", err => errors.push(err.message));
    await page.emulateMedia({reducedMotion: "reduce", colorScheme: theme === "docs" ? "dark" : "light"});
    await observeGraphPaint(page);
    await page.goto(`/__site__/${theme}/docs/Getting%20Started/`);
    if (await page.locator("[data-context-panel]").isHidden()) {
      await page.getByRole("button", {name: "Context"}).click();
    }
    const view = page.locator("[data-local-graph-section] [data-graph-view]");
    await expect(view).toHaveAttribute("data-graph-ready", "true");
    const canvas = view.locator("canvas");
    await expect(canvas).toBeVisible();
    expect(await canvas.evaluate(el => {
      if (!(el instanceof HTMLCanvasElement)) throw new Error("Expected a graph canvas");
      const pixels = el.getContext("2d")!.getImageData(0, 0, el.width, el.height).data;
      return pixels.some((value, i) => i % 4 === 3 && value !== 0);
    })).toBe(true);
    await expect(view.locator('a[tabindex="0"]')).toHaveCount(1);
    expect(await graphGeometry(view)).toMatchObject({clippedTitles: [], overlappingTitles: [], allBelowNodes: true});
    await page.getByRole("button", {name:"Open full graph"}).click();
    const full = page.locator('dialog[data-dialog="graph-global"]');
    await expect(full.locator("canvas")).toBeVisible();
    await expect(full.locator('a[tabindex="0"]')).toHaveCount(1);
    const expanded = full.locator("[data-graph-dialog-view]");
    expect(await graphGeometry(expanded)).toMatchObject({clippedTitles: [], overlappingTitles: [], allBelowNodes: true});
    await page.keyboard.press("Escape");
    await expect(full).not.toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("crowded graph keeps every link and reveals a hidden title on focus", async ({page, isMobile}) => {
  await page.emulateMedia({reducedMotion: "reduce"});
  await observeGraphPaint(page);
  await page.goto("/__site__/minimal/docs/Getting%20Started/");
  if (isMobile) await page.getByRole("button", {name: "Context"}).tap();
  await page.getByRole("button", {name: "Open full graph"}).click();
  const view = page.locator('[data-graph-dialog-view="global"]');
  await expect(view).toHaveAttribute("data-graph-ready", "true");
  const nodes = view.locator(".aui-graph__node-link");
  const count = await nodes.count();
  await view.locator("canvas").evaluate(canvas => {
    const box = canvas.getBoundingClientRect();
    for (let step = 0; step < 3; step++) {
      canvas.dispatchEvent(new WheelEvent("wheel", {deltaY: 500, bubbles: true, cancelable: true,
        clientX: box.x + box.width / 2, clientY: box.y + box.height / 2}));
    }
  });
  await expect.poll(async () => (await graphGeometry(view)).count).toBeLessThan(count);
  const hidden = await view.evaluate(el => {
    const titles = window.graphPaint(el.querySelector("canvas")!).map(label => label.text);
    return [...el.querySelectorAll<HTMLElement>(".aui-graph__node-link")].findIndex(node => !titles.includes(node.title));
  });
  expect(hidden).toBeGreaterThanOrEqual(0);
  const target = nodes.nth(hidden);
  await target.focus();
  await expect.poll(() => target.evaluate(node => {
    const canvas = node.closest("[data-graph-dialog-view]")!.querySelector("canvas")!;
    return window.graphPaint(canvas).at(-1)?.text;
  })).toBe(await target.getAttribute("title"));
  await expect(nodes).toHaveCount(count);
  expect((await graphGeometry(view)).overlappingTitles).toEqual([]);
});

test("four catalog-verified previews close one level per Escape", async ({page, isMobile}) => {
  test.skip(isMobile, "The nested keyboard interaction uses a desktop keyboard.");
  await page.goto("/__site__/minimal/docs/Getting%20Started/");
  const first = page.locator(".note-content .website-link[data-note-id]").first();
  const id = await first.getAttribute("data-note-id");
  const catalogUrl = await page.locator('meta[name="website:preview"]').getAttribute("content");
  const catalog = await (await page.request.get(catalogUrl!)).json() as {notes:{id:string;url:string}[]};
  const chain = [catalog.notes.find(note => note.id === id)!, ...catalog.notes.filter(note => note.id !== id).slice(0,4)];
  expect(chain).toHaveLength(5);
  for (let i = 0; i < 4; i++) {
    const next = chain[i+1]!;
    await page.route(new URL(chain[i]!.url, page.url()).href, route =>
      route.fulfill({contentType:"text/html",body:`<div class="note-content"><p><a href="${next.url}" data-note-id="${next.id}">Next note</a></p></div>`}));
  }
  let anchor = first;
  const cards = page.locator("[data-note-preview]");
  for (let depth = 0; depth < 4; depth++) {
    await anchor.press("Alt+ArrowDown");
    await expect(cards).toHaveCount(depth + 1);
    anchor = cards.nth(depth).locator("[data-preview-body-ready] a").first();
    await expect(anchor).toBeAttached();
  }
  await anchor.press("Alt+ArrowDown");
  await expect(cards).toHaveCount(4);
  for (let count = 3; count >= 0; count--) {
    await page.keyboard.press("Escape");
    await expect(cards).toHaveCount(count);
  }
});

test("an expanded preview in a modal dismisses before its dialog", async ({page, isMobile}) => {
  test.skip(isMobile, "Keyboard preview interaction");
  await page.goto("/__site__/minimal/docs/Getting%20Started/");
  const anchor = page.locator(".note-content .website-link[data-note-id]").first();
  await anchor.evaluate(link => {
    const dialog = document.createElement("dialog");
    dialog.dataset.dialog = "browse";
    dialog.id = "preview-test-dialog";
    dialog.append(link.cloneNode(true));
    document.body.prepend(dialog);
    const opener = document.createElement("button");
    opener.dataset.dialogOpen = "browse";
    document.body.append(opener);
    opener.click();
  });
  const dialog = page.locator("#preview-test-dialog");
  await dialog.locator(".website-link").press("Alt+ArrowDown");
  await expect(dialog.locator("[data-preview-body-ready]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog.locator("[data-note-preview]")).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("graph releases outside the stage and after losing capture, even with reduced motion", async ({ page, isMobile }) => {
  test.skip(isMobile, "Mouse capture across the graph boundary");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/__site__/minimal/docs/Getting%20Started/");
  const view = page.locator("[data-graph-view]");
  await expect(view).toHaveAttribute("data-graph-ready", "true");
  const stage = view.locator("[data-graph-stage]");
  await stage.scrollIntoViewIfNeeded();
  const box = (await stage.boundingBox())!;
  const current = view.locator('[aria-current="page"]');
  const link = view.locator("a.aui-graph__node-link").first();
  const position = (node: typeof link) => node.evaluate(el => [el.style.left, el.style.top].join(","));
  const begin = async (node: typeof link) => {
    const bounds = (await node.boundingBox())!;
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
  };

  const initial = await position(current);
  await begin(current);
  await page.mouse.move(box.x - 50, box.y + 40);
  await page.mouse.up();
  const released = await position(current);
  expect(released).not.toBe(initial);
  await page.mouse.move(box.x + 60, box.y + 90);
  expect(await position(current)).toBe(released);

  await link.evaluate(el => el.addEventListener("gotpointercapture", event => {
    el.releasePointerCapture((event as PointerEvent).pointerId);
  }, { once: true }));
  await begin(link);
  await page.mouse.move(box.x + 80, box.y + 100);
  const lost = await position(link);
  await page.mouse.move(box.x + 130, box.y + 60);
  expect(await position(link)).toBe(lost);
  await page.mouse.up();
  await expect(page).toHaveURL(/Getting%20Started/);

  await begin(link);
  await page.mouse.move(box.x + 40, box.y + 140);
  await page.mouse.up();
  const dropped = await position(link);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(() => position(link)).not.toBe(dropped);
  expect(await position(current)).toBe(released);
});

test("the current note follows a drag and stays at the drop position", async ({ page, context, isMobile }) => {
  await page.goto("/__site__/minimal/docs/Getting%20Started/?graph-motion=on");
  if (isMobile) await page.getByRole("button", { name: "Context" }).tap();
  const compact = page.locator("[data-local-graph-section]:visible");
  const dragCurrentNote = async (view: import("@playwright/test").Locator) => {
    const current = view.locator('.aui-graph__node-link[aria-current="page"]');
    await current.scrollIntoViewIfNeeded();
    const bounds = (await current.boundingBox())!;
    const start = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const end = { x: start.x + 38, y: start.y - 23 };
    if (isMobile) {
      const client = await context.newCDPSession(page);
      try {
        await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] });
        await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] });
        await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      } finally {
        await client.detach();
      }
    } else {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 4 });
      await page.mouse.up();
    }
    await expect.poll(async () => {
      const box = await current.boundingBox();
      return box && Math.hypot(box.x + box.width / 2 - end.x, box.y + box.height / 2 - end.y);
    }).toBeLessThan(2);
    await expect(page).toHaveURL(/graph-motion=on$/);
  };
  await dragCurrentNote(compact);
  for (const [open, mode] of [["Expand local graph", "local"], ["Open full graph", "global"]] as const) {
    await compact.getByRole("button", { name: open }).click();
    const dialog = page.locator(`dialog[data-dialog="graph-${mode}"]`);
    await dragCurrentNote(dialog);
    await dialog.getByRole("button", { name: mode === "local" ? "Close local graph" : "Close full graph" }).click();
    await expect(compact.getByRole("button", { name: open })).toBeFocused();
  }
});

test("a reader can play the graph on a single page with system motion reduced", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop context rail");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await observeGraphPaint(page);
  const url = "/__site__/minimal/docs/Getting%20Started/";
  const graph = page.locator("[data-context-panel] [data-graph-view]");
  await page.goto(url + "?graph-motion=on");
  await expect(graph).toHaveAttribute("data-graph-paused", "false");
  await page.getByRole("button", { name: "Open full graph" }).click();
  const full = page.locator('[data-graph-dialog-view="global"]');
  await expect(full).toHaveAttribute("data-graph-paused", "false");
  expect(await full.evaluate(el => window.firstGraphLabelAlpha(el.querySelector("canvas")!))).toBeLessThan(1);
  await expect.poll(() => full.evaluate(el => window.graphPaint(el.querySelector("canvas")!)[0]?.alpha)).toBe(1);
  expect(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)).toBe(true);
  await page.goto(url);
  await expect(graph).toHaveAttribute("data-graph-paused", "true");
  expect(await graph.evaluate(el => window.firstGraphLabelAlpha(el.querySelector("canvas")!))).toBe(1);
});

test("hover and focus preserve neighbors and dim unrelated notes and edges", async ({ page, isMobile }) => {
  test.skip(isMobile, "Desktop pointer and keyboard interaction");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await observeGraphPaint(page);
  const titles = ["Settings", "A neighbor with a full title longer than forty characters", "Other", "Fourth", "Second neighbor"];
  await page.goto("/__site__/minimal/docs/Getting%20Started/");
  const currentId = await page.locator("[data-local-graph-section] [data-current-note-id]").getAttribute("data-current-note-id");
  const ids = [currentId!, "neighbor", "other", "fourth", "second-neighbor"];
  await page.route("**/graph.v1.json", route => route.fulfill({json:{
    schema_version: 1,
    nodes: titles.map((title, i) => ({ id: ids[i], title, url: "/notes/" + i + "/" })),
    edges: [{source: ids[0], target: ids[1], kind: "link", count: 1},
            {source: ids[2], target: ids[3], kind: "link", count: 1},
            {source: ids[0], target: ids[4], kind: "link", count: 1},
            {source: ids[1], target: ids[4], kind: "link", count: 1}],
  }}));
  await page.getByRole("button", {name:"Open full graph"}).click();
  const view = page.locator('[data-graph-dialog-view="global"]');
  await expect(view).toHaveAttribute("data-graph-ready", "true");
  const read = () => view.evaluate(el => {
    const canvas = el.querySelector("canvas")!;
    const ctx = canvas.getContext("2d")!;
    const labels = window.graphPaint(canvas);
    const rect = canvas.getBoundingClientRect();
    const nodes = [...el.querySelectorAll<HTMLElement>(".aui-graph__node-link")].map(link => {
      const box = link.getBoundingClientRect();
      return [(box.x + box.width / 2 - rect.x) * canvas.width / rect.width,
              (box.y + box.height / 2 - rect.y) * canvas.height / rect.height] as const;
    });
    const sample = (x:number, y:number) => {
      const pixels = ctx.getImageData(Math.round(x) - 2, Math.round(y) - 2, 5, 5).data;
      let best = 0;
      for (let i = 4; i < pixels.length; i += 4) if (pixels[i + 3]! > pixels[best + 3]!) best = i;
      return [...pixels.slice(best, best + 4)];
    };
    const edge = (a:number, b:number) => sample((nodes[a]![0] + nodes[b]![0]) / 2, (nodes[a]![1] + nodes[b]![1]) / 2);
    return {
      titles: labels.map(label => label.text).sort(),
      labelOpacity: Object.fromEntries(labels.map(label => [label.text, label.alpha])),
      activeNode: sample(...nodes[0]!), neighbor: sample(...nodes[1]!), other: sample(...nodes[2]!),
      directEdge: edge(0, 1), unrelatedEdge: edge(2, 3), betweenNeighbors: edge(1, 4)
    };
  });
  const target = view.locator('[title="Settings"]');
  await page.mouse.move(0, 0);
  const rest = await read();
  for (const input of ["hover", "focus"]) {
    if (input === "hover") await target.hover();
    else await target.focus();
    await expect.poll(async () => (await read()).labelOpacity.Other).toBeLessThan(0.3);
    const active = await read();
    expect(active.titles).toEqual([...titles].sort());
    expect(active.labelOpacity[titles[1]!]).toBe(1);
    expect(active.neighbor).toEqual(rest.neighbor);
    expect(active.other[3]).toBeLessThan(rest.other[3]! / 2);
    expect(active.unrelatedEdge[3]).toBeLessThan(rest.unrelatedEdge[3]! / 2);
    expect(active.betweenNeighbors[3]).toBeLessThan(rest.betweenNeighbors[3]! / 2);
    expect(active.directEdge[3]).toBeGreaterThan(rest.directEdge[3]!);
    for (const channel of [0, 1, 2]) {
      expect(Math.abs(active.directEdge[channel]! - active.activeNode[channel]!)).toBeLessThanOrEqual(4);
    }
    if (input === "hover") await page.mouse.move(0, 0);
    else await target.blur();
    await expect.poll(read).toEqual(rest);
  }
});
