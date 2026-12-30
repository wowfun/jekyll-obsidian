// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function globalGraph(title: string): Response {
  return Response.json({
    schema_version: 1,
    nodes: [{ id: "a", title, url: "/a/", degree: 0 }],
    edges: [],
  });
}

function graphMarkup(): string {
  return `
    <meta name="website:graph" content="/assets/website/graph.v1.json">
    <section data-local-graph-section>
      <button data-graph-open="global">Global</button>
      <button data-graph-open="local">Local</button>
      <div data-graph-view data-graph-unavailable="局部图不可用" data-graph-summary="{notes} 篇笔记 · {relations} 条关系" data-graph-mode="compact" data-current-note-id="a"><p data-graph-status></p></div>
      <template data-local-graph-data>
        <i data-graph-node data-node-id="a" data-node-title="Alpha" data-node-url="/a/" data-node-degree="1"></i>
        <i data-graph-node data-node-id="b" data-node-title="Beta" data-node-url="/b/" data-node-degree="9"></i>
        <i data-graph-edge data-edge-source="a" data-edge-target="b" data-edge-kind="link" data-edge-count="1"></i>
      </template>
    </section>
    <dialog data-dialog="graph-global"><button data-dialog-close>Close</button><div data-graph-dialog-view="global" data-graph-mode="global" data-current-note-id="a" data-graph-summary="Notes {notes} · Connections {relations}"><p data-graph-status></p></div></dialog>
    <dialog data-dialog="graph-local"><button data-dialog-close>Close</button><div data-graph-dialog-view="local" data-graph-mode="expanded" data-current-note-id="a"><p data-graph-status></p></div></dialog>
  `;
}

describe("interactive graphs", () => {
  it("includes the current note in arrow navigation with one graph Tab stop", async () => {
    const { initialiseGraphs } = await import('../../src/frontend/graph');
    initialiseGraphs();
    const view = document.querySelector('[data-graph-view]')!;
    expect(view.querySelectorAll('.aui-graph__node-link[tabindex="0"]')).toHaveLength(1);
    expect(view.querySelector<HTMLElement>('[aria-current="page"]')?.tabIndex).toBe(-1);
    expect(view.querySelector('[role="group"][aria-current="page"]')?.getAttribute('aria-label')).toMatch(/Alpha/);
    const link = view.querySelector<HTMLAnchorElement>('a.aui-graph__node-link:not([aria-current])')!;
    expect(link.getAttribute('href')).toBe('/b/');
    expect(link.draggable).toBe(false);
    link.focus();
    link.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(document.activeElement).toBe(view.querySelector('[aria-current="page"]'));
    expect(view.querySelectorAll('[tabindex="0"]')).toHaveLength(1);
    // Native modified click is NOT intercepted by drag suppression
    const ctrlClick = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    link.dispatchEvent(ctrlClick);
    expect(ctrlClick.defaultPrevented).toBe(false);
  });

  it("rejects oversized embedded local graphs before creating a canvas or simulations", async () => {
    const template = document.querySelector<HTMLTemplateElement>('[data-local-graph-data]')!;
    for (let i = 0; i < 1_000; i++) template.content.append(template.content.firstElementChild!.cloneNode(true));
    const { initialiseGraphs } = await import('../../src/frontend/graph');
    initialiseGraphs();
    expect(document.querySelector('[data-graph-view] canvas')).toBeNull();
    expect(document.querySelector('[data-graph-view] [data-graph-status]')?.textContent).toBe("局部图不可用");
    expect(document.querySelector('[data-graph-view]')?.getAttribute('data-graph-bounded-fallback')).toBe('true');
  });
  let disposeDialogs: () => void;
  beforeEach(async () => {
    vi.resetModules();
    document.body.innerHTML = graphMarkup();
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 320 });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 240 });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    });
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    HTMLDialogElement.prototype.close = function close() {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
    // Cold dependency transforms are setup; rendering retains its normal
    // five-second budget. Import after mocks and resetModules for isolation.
    disposeDialogs = (await import("../../src/frontend/dialogs")).initialiseDialogs();
    await import("../../src/frontend/graph");
  }, 60000);

  afterEach(() => {
    window.dispatchEvent(new Event("pagehide"));
    disposeDialogs();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("pauses hidden or offscreen simulations and paints the focused title last", async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
    let intersect!: (entries: Array<{ isIntersecting: boolean }>) => void;
    const disconnect = vi.fn();
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof intersect) { intersect = callback; }
      observe() {} disconnect = disconnect;
    });
    const fillText = vi.fn();
    const noop = () => {};
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
      fillText, setTransform: noop, clearRect: noop, save: noop, restore: noop,
      setLineDash: noop, beginPath: noop, moveTo: noop, lineTo: noop, stroke: noop,
      arc: noop, fill: noop, strokeText: noop,
    } as unknown as CanvasRenderingContext2D);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const { initialiseGraphs } = await import('../../src/frontend/graph');
    initialiseGraphs();
    const view = document.querySelector<HTMLElement>('[data-graph-view]')!;
    expect(view.dataset.graphPaused).toBe('true');
    intersect([{ isIntersecting: true }]);
    expect(view.dataset.graphPaused).toBe('false');
    fillText.mockClear();
    view.querySelector<HTMLAnchorElement>('a[data-roving-item]')!.focus();
    await vi.waitFor(() => expect(fillText.mock.calls.slice(-2).map(call => call[0])).toEqual(['Alpha', 'Beta']));
    hidden.mockReturnValue(true); document.dispatchEvent(new Event('visibilitychange'));
    expect(view.dataset.graphPaused).toBe('true');
    hidden.mockReturnValue(false); document.dispatchEvent(new Event('visibilitychange'));
    expect(view.dataset.graphPaused).toBe('false');
    intersect([{ isIntersecting: false }]);
    expect(view.dataset.graphPaused).toBe('true');
    window.dispatchEvent(new Event('pagehide'));
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("renders local data immediately, keeps the current note centred, and exposes global degree to keyboard users", async () => {
    const { initialiseGraphs } = await import("../../src/frontend/graph");
    initialiseGraphs();

    const view = document.querySelector<HTMLElement>("[data-graph-view]")!;
    const nodes = [...view.querySelectorAll<HTMLElement>(".aui-graph__node-link")];
    expect(nodes).toHaveLength(2);
    expect(nodes[0]?.getAttribute("aria-current")).toBe("page");
    expect(nodes[0]?.style.left).toBe("160px");
    expect(nodes[0]?.style.top).toBe("120px");
    expect(nodes[1]?.getAttribute("aria-label")).toMatch(/Beta.*9/);
    expect(Number(view.dataset.graphScale)).toBe(1);
  });

  it("opens the expanded local graph without fetching global data", async () => {
    const fetchMock = vi.spyOn(window, "fetch");
    const { initialiseGraphs } = await import("../../src/frontend/graph");
    initialiseGraphs();
    document.querySelector<HTMLElement>('[data-graph-open="local"]')!.click();
    await Promise.resolve();

    expect(document.querySelector<HTMLDialogElement>('[data-dialog="graph-local"]')!.open).toBe(true);
    expect(document.querySelectorAll('[data-graph-dialog-view="local"] .aui-graph__node-link')).toHaveLength(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads the complete graph once across repeated dialog opens", async () => {
    const fetchMock = vi.spyOn(window, "fetch").mockResolvedValue(new Response(JSON.stringify({
      schema_version: 1,
      nodes: [
        { id: "a", title: "Alpha", url: "/a/", degree: 1 },
        { id: "b", title: "Beta", url: "/b/", degree: 1 }
      ],
      edges: [{ source: "a", target: "b", kind: "link", count: 1 }]
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const { initialiseGraphs } = await import("../../src/frontend/graph");
    initialiseGraphs();

    document.querySelector<HTMLElement>('[data-graph-open="global"]')!.click();
    await vi.waitFor(() => expect(document.querySelectorAll('[data-graph-dialog-view="global"] .aui-graph__node-link')).toHaveLength(2));
    document.querySelector<HTMLDialogElement>('[data-dialog="graph-global"]')!.close();
    document.querySelector<HTMLElement>('[data-graph-open="global"]')!.click();
    await vi.waitFor(() => expect(document.querySelectorAll('[data-graph-dialog-view="global"] .aui-graph__node-link')).toHaveLength(2));

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("aborts obsolete requests and ignores late responses after reopening or navigation", async () => {
    const requests: { signal: AbortSignal; resolve: (response: Response) => void }[] = [];
    vi.spyOn(window, "fetch").mockImplementation((_url, options) => new Promise((resolve) => {
      requests.push({ signal: options!.signal!, resolve });
    }));
    const { initialiseGraphs } = await import("../../src/frontend/graph");
    const dispose = initialiseGraphs();
    const opener = document.querySelector<HTMLElement>('[data-graph-open="global"]')!;
    const dialog = document.querySelector<HTMLDialogElement>('[data-dialog="graph-global"]')!;
    const view = dialog.querySelector<HTMLElement>("[data-graph-dialog-view]")!;
    opener.click();
    dialog.close();
    expect(requests[0]!.signal.aborted).toBe(true);
    opener.click();
    requests[1]!.resolve(globalGraph("New"));
    await vi.waitFor(() => expect(view.querySelector("[title=New]")).not.toBeNull());
    requests[0]!.resolve(globalGraph("Stale"));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(view.querySelector("[title=Stale]")).toBeNull();
    expect(view.querySelectorAll("canvas")).toHaveLength(1);
    dialog.close();
    document.querySelector<HTMLMetaElement>('[name="website:graph"]')!.content = "/zh/graph.json";
    opener.click();
    dispose();
    expect(requests[2]!.signal.aborted).toBe(true);
    requests[2]!.resolve(globalGraph("Disposed"));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(view.querySelector("canvas")).toBeNull();
  });

  it("keeps a malformed local graph separate from global loading, retries and page caches", async () => {
    const fetchMock = vi.spyOn(window, "fetch")
      .mockResolvedValueOnce(globalGraph("English"))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(globalGraph("Chinese"))
      .mockResolvedValueOnce(globalGraph("Updated"));
    const { initialiseGraphs } = await import("../../src/frontend/graph");
    initialiseGraphs();
    const compact = document.querySelector<HTMLElement>("[data-graph-view]")!;
    expect(compact.querySelector("canvas")).not.toBeNull();
    document.querySelector<HTMLTemplateElement>("template")!.content.querySelector("[data-graph-edge]")!
      .setAttribute("data-edge-target", "missing");
    compact.dataset.graphUnavailable = "局部图不可用";
    initialiseGraphs();
    expect(compact.textContent).toBe("局部图不可用");
    expect(compact.querySelector("canvas")).toBeNull();
    expect(document.querySelector<HTMLElement>('[data-graph-open="local"]')!.hidden).toBe(true);
    const opener = document.querySelector<HTMLElement>('[data-graph-open="global"]')!;
    const dialog = document.querySelector<HTMLDialogElement>('[data-dialog="graph-global"]')!;
    const view = dialog.querySelector<HTMLElement>("[data-graph-dialog-view]")!;
    view.dataset.graphUnavailable = "加载失败";
    view.querySelector("p")!.textContent = "加载中";
    opener.click();
    await vi.waitFor(() => expect(view.querySelector("[title=English]")).not.toBeNull());
    dialog.close();
    document.querySelector<HTMLMetaElement>('[name="website:graph"]')!.content = "/zh/graph.json";
    opener.click();
    await vi.waitFor(() => expect(view.textContent).toBe("加载失败"));
    expect(view.querySelector("canvas")).toBeNull();
    expect(view.dataset.graphReady).toBeUndefined();
    dialog.close();
    opener.click();
    expect(view.textContent).toBe("加载中");
    await vi.waitFor(() => expect(view.querySelector("[title=Chinese]")).not.toBeNull());
    expect(view.dataset.graphError).toBeUndefined();
    dialog.close();
    initialiseGraphs();
    opener.click();
    await vi.waitFor(() => expect(view.querySelector("[title=Updated]")).not.toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("keeps the new graph live when an earlier close event arrives after reopening", async () => {
    const { initialiseGraphs } = await import("../../src/frontend/graph");
    const { closeWebsiteDialog } = await import("../../src/frontend/dialogs");
    initialiseGraphs();
    const opener = document.querySelector<HTMLElement>('[data-graph-open="local"]')!;
    const dialog = document.querySelector<HTMLDialogElement>('[data-dialog="graph-local"]')!;
    dialog.close = () => {
      dialog.open = false;
      queueMicrotask(() => dialog.dispatchEvent(new Event("close")));
    };
    opener.click();
    closeWebsiteDialog("graph-local");
    opener.click();
    await Promise.resolve();

    const view = dialog.querySelector<HTMLElement>("[data-graph-dialog-view]")!;
    expect(dialog.open).toBe(true);
    expect(view.querySelector("canvas")).not.toBeNull();
    view.querySelector("canvas")!.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }));
    expect(Number(view.dataset.graphScale)).toBeGreaterThan(1);
  });

  it("rejects a global graph over 512 KiB even when the JSON and node count are valid", async () => {
    const body = JSON.stringify({ schema_version: 1, nodes: [], edges: [] }).padEnd(524_289);
    vi.spyOn(window, "fetch").mockResolvedValue(new Response(body));
    const { initialiseGraphs } = await import("../../src/frontend/graph");
    initialiseGraphs();
    document.querySelector<HTMLElement>('[data-graph-open="global"]')!.click();
    const view = document.querySelector<HTMLElement>('[data-graph-dialog-view="global"]')!;
    await vi.waitFor(() => expect(view.dataset.graphError).toBe("true"));
    expect(view.querySelector("canvas")).toBeNull();
  });

  it("uses a bounded fallback for an oversized complete graph", async () => {
    const nodes = Array.from({ length: 251 }, (_, index) => ({
      id: `node-${index}`,
      title: `Node ${index}`,
      url: `/node-${index}/`,
      degree: 0
    }));
    vi.spyOn(window, "fetch").mockResolvedValue(new Response(JSON.stringify({
      schema_version: 1,
      nodes,
      edges: []
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    const { initialiseGraphs } = await import("../../src/frontend/graph");
    initialiseGraphs();

    document.querySelector<HTMLElement>('[data-graph-open="global"]')!.click();
    const view = document.querySelector<HTMLElement>('[data-graph-dialog-view="global"]')!;
    await vi.waitFor(() => expect(view.querySelector("[data-graph-status]")?.textContent)
      .toBe("Notes 251 · Connections 0"));

    expect(view.querySelector("[data-graph-canvas]")).toBeNull();
    expect(view.querySelectorAll(".aui-graph__node-link")).toHaveLength(0);
  });

  it("keeps graph controllers live across a persisted pagehide", async () => {
    const { initialiseGraphs } = await import("../../src/frontend/graph");
    initialiseGraphs();
    const compact = document.querySelector<HTMLElement>("[data-graph-view]")!;
    const pagehide = new Event("pagehide");
    Object.defineProperty(pagehide, "persisted", { value: true });
    window.dispatchEvent(pagehide);
    const pageshow = new Event("pageshow");
    Object.defineProperty(pageshow, "persisted", { value: true });
    window.dispatchEvent(pageshow);

    expect(compact.querySelector("canvas")).not.toBeNull();
    document.querySelector<HTMLElement>('[data-graph-open="local"]')!.click();
    expect(document.querySelector<HTMLDialogElement>('[data-dialog="graph-local"]')!.open).toBe(true);
  });

  it.each(["ctrlKey", "metaKey"])("requires %s or the other modifier to zoom a compact graph", async (modifier) => {
    const { initialiseGraphs } = await import("../../src/frontend/graph");
    initialiseGraphs();
    const view = document.querySelector<HTMLElement>("[data-graph-view]")!;
    const svg = view.querySelector<HTMLCanvasElement>("canvas")!;
    const ordinary = new WheelEvent("wheel", { deltaY: -120, bubbles: true, cancelable: true });
    svg.dispatchEvent(ordinary);
    expect(ordinary.defaultPrevented).toBe(false);
    expect(Number(view.dataset.graphScale)).toBe(1);
    const modified = new WheelEvent("wheel", { [modifier]: true, deltaY: -120, bubbles: true, cancelable: true });
    // happy-dom's WheelEvent currently extends UIEvent and drops modifiers.
    Object.defineProperty(modified, modifier, { value: true });
    svg.dispatchEvent(modified);
    expect(modified.defaultPrevented).toBe(true);
    expect(Number(view.dataset.graphScale)).toBeGreaterThan(1);
  });

  it.each(['canvas', 'a.aui-graph__node-link:not([aria-current])'])("lets compact touch gestures over %s scroll the page", async (selector) => {
    vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(1);
    const { initialiseGraphs } = await import("../../src/frontend/graph");
    initialiseGraphs();
    const target = document.querySelector<HTMLElement>('[data-graph-view]')!.querySelector(selector)!;
    const touch = (type: string, y: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      const point = { identifier: 0, clientX: 100, clientY: y, pageX: 100, pageY: y, target };
      Object.defineProperties(event, { touches: { value: [point] }, changedTouches: { value: [point] }, view: { value: window } });
      target.dispatchEvent(event);
      return event;
    };
    touch('touchstart', 150);
    expect(touch('touchmove', 80).defaultPrevented).toBe(false);
  });

  it("zooms on wheel without scrolling the page and disposes dialog simulations", async () => {
    const { initialiseGraphs } = await import("../../src/frontend/graph");
    initialiseGraphs();
    document.querySelector<HTMLElement>('[data-graph-open="local"]')!.click();
    const view = document.querySelector<HTMLElement>('[data-graph-dialog-view="local"]')!;
    const svg = view.querySelector<HTMLCanvasElement>("canvas")!;
    const wheel = new WheelEvent("wheel", { deltaY: -120, clientX: 100, clientY: 100, bubbles: true, cancelable: true });
    svg.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(Number(view.dataset.graphScale)).toBeGreaterThan(1);

    document.querySelector<HTMLDialogElement>('[data-dialog="graph-local"]')!.close();
    expect(view.querySelector("[data-graph-stage]")).toBeNull();
    expect(view.dataset.graphReady).toBeUndefined();
    expect(view.dataset.graphScale).toBeUndefined();
  });

  it("reports invalid local data without disabling the global graph", async () => {
    document.querySelector<HTMLTemplateElement>("[data-local-graph-data]")?.content
      .querySelector("[data-graph-edge]")?.setAttribute("data-edge-target", "missing");
    const { initialiseGraphs } = await import("../../src/frontend/graph");
    initialiseGraphs();

    const view = document.querySelector<HTMLElement>("[data-graph-view]")!;
    expect(view.dataset.graphError).toBe("true");
    expect(view.querySelector("[data-graph-status]")?.textContent).toBe("局部图不可用");
    expect(document.querySelector<HTMLElement>('[data-graph-open="global"]')!.hidden).toBe(false);
  });

  it("mounts standalone kb global graph views without a local-graph section and renders partial backbone subgraphs", async () => {
    document.body.innerHTML = `
      <meta name="website:graph" content="/assets/website/graph.v1.json">
      <div data-global-graph-view data-graph-mode="global" data-graph-searchable="true"><p data-graph-status>Loading</p></div>
    `;
    vi.spyOn(window, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          schema_version: 1,
          status: "partial",
          total_nodes: 380,
          total_edges: 910,
          nodes: [
            { id: "CogNexus.md", title: "CogNexus", url: "/CogNexus/", degree: 4 },
            { id: "Auto Link.md", title: "Auto Link", url: "/Auto%20Link/", degree: 2 }
          ],
          edges: [{ source: "CogNexus.md", target: "Auto Link.md", kind: "link", count: 1 }]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const { initialiseGraphs } = await import("../../src/frontend/graph");
    const dispose = initialiseGraphs();
    const standalone = document.querySelector<HTMLElement>("[data-global-graph-view]")!;
    await vi.waitFor(() => expect(standalone.querySelector("canvas")).not.toBeNull());
    expect(standalone.dataset.graphPartial).toBe("true");
    expect(standalone.querySelector("[data-graph-status]")?.textContent).toContain("Showing 2 of 380 notes");
    expect(standalone.querySelector("[data-graph-search]")).not.toBeNull();
    dispose();
  });

  it("moves the same loading atlas graph into the dialog and restores its localized filter", async () => {
    document.body.innerHTML = `
      <meta name="website:graph" content="/assets/website/graph.v1.json">
      <button data-graph-open="global">Open full screen</button>
      <div data-dialog-movable="graph-global" data-global-graph-view data-graph-mode="global" data-graph-searchable="true"
           data-graph-search-aria="在关系图中筛选概念"
           data-graph-search-count="{matches} / {total} 篇笔记">
        <p data-graph-status>Loading</p>
      </div>
      <dialog data-dialog="graph-global">
        <div data-dialog-content></div>
      </dialog>
    `;
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.spyOn(window, "fetch").mockImplementation(
      () => new Promise<Response>((resolve) => { resolveFetch = resolve; })
    );

    const { initialiseGraphs } = await import("../../src/frontend/graph");
    const dispose = initialiseGraphs();
    // Standalone mount started fetching; clicking "Open full screen" concurrently must reuse the in-flight request.
    document.querySelector<HTMLElement>('[data-graph-open="global"]')!.click();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch(
      new Response(
        JSON.stringify({
          schema_version: 1,
          nodes: [
            { id: "a", title: "Alpha", url: "/a/", degree: 1 },
            { id: "b", title: "Beta", url: "/b/", degree: 1 }
          ],
          edges: [{ source: "a", target: "b", kind: "link", count: 1 }]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const standalone = document.querySelector<HTMLElement>("[data-global-graph-view]")!;
    await vi.waitFor(() => expect(standalone.querySelector("canvas")).not.toBeNull());
    expect(document.querySelector('dialog[open] [data-global-graph-view]')).toBe(standalone);
    expect(document.querySelectorAll("canvas")).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const input = standalone.querySelector<HTMLInputElement>("[data-graph-search]")!;
    expect(input.getAttribute("aria-label")).toBe("在关系图中筛选概念");
    input.value = "Alpha";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(standalone.querySelector("[data-graph-search-count]")?.textContent).toBe("1 / 2 篇笔记");
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: true }));
    expect(input.value).toBe("Alpha");
    expect(document.querySelector("dialog")!.open).toBe(true);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(input.value).toBe("");
    expect(document.querySelector("dialog")!.open).toBe(true);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(document.querySelector("dialog")!.open).toBe(false);
    expect(standalone.parentElement).toBe(document.body);
    dispose();
  });
});
