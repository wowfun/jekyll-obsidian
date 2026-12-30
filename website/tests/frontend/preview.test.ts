// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface NoteFixture {
  id: string;
  title: string;
  url: string;
  description?: string | null;
  preview?: string;
}

function catalog(notes: NoteFixture[]): string {
  return JSON.stringify({
    schema_version: 1,
    notes: notes.map((note) => ({
      id: note.id,
      title: note.title,
      url: note.url,
      aliases: [],
      tags: ["linked"],
      description: note.description ?? null,
      preview: note.preview ?? "Catalog preview",
      updated: null,
      content_type: "page",
      published_at: null
    }))
  });
}

function anchor(id: string): HTMLAnchorElement {
  const element = document.createElement("a");
  element.className = "website-link";
  element.dataset.noteId = id;
  element.href = `/${id}/`;
  element.textContent = id;
  document.body.append(element);
  return element;
}

function expand(link: HTMLAnchorElement) {
  link.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, altKey: true, key: "ArrowDown" }));
}

describe("note previews", () => {
  beforeEach(() => {
    vi.resetModules();
    document.head.replaceChildren();
    document.body.replaceChildren();
    document.head.insertAdjacentHTML("beforeend", '<meta name="website:preview" content="/assets/website/catalog.v1.json">');
  });

  afterEach(() => {
    document.body.classList.remove("theme-kb");
    window.dispatchEvent(new Event("pagehide"));
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("shows catalog metadata first, then a sanitized, read-only note body", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes("catalog.v1.json")) {
        return new Response(catalog([{ id: "safe.md", title: "Safe note", url: "/safe/", description: "A useful summary." }]), { status: 200 });
      }
      return new Response(`<!doctype html><main><div class="note-content">
        <h1>Safe note</h1><h2>Repeated heading</h2><p>First paragraph.</p><h2>Details</h2>
        <p><a href="/danger" onclick="alert(1)">Plain link text</a></p>
        <table><tbody><tr><th scope="col">Key</th><td>Value</td></tr></tbody></table>
        <pre><code class="language-js evil">const safe = true;</code></pre>
        <script>alert(1)</script><iframe src="/active"></iframe><form><input value="secret"></form><video src="movie.mp4"></video>
      </div></main>`, { status: 200, headers: { "Content-Type": "text/html" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const link = anchor("safe.md");
    const { initialisePreviews } = await import("../../src/frontend/preview");
    initialisePreviews();

    expand(link);
    await vi.waitFor(() => expect(document.querySelector("[data-preview-body-ready]")).not.toBeNull());

    const preview = document.querySelector<HTMLElement>("[data-note-preview]")!;
    expect(preview.querySelector(".aui-hover-preview__title")?.textContent).toBe("Safe note");
    expect(preview.querySelector(".aui-hover-preview__title-link")?.getAttribute("href")).toBe("/safe/");
    expect(preview.querySelector(".aui-hover-preview__description")?.textContent).toBe("A useful summary.");
    expect(preview.querySelector(".aui-hover-preview__body")?.textContent).toContain("First paragraph.");
    expect(preview.querySelector("h1")).toBeNull();
    expect(preview.textContent).not.toContain("Repeated heading");
    expect(preview.querySelector(".aui-hover-preview__body a, script, iframe, form, input, video")).toBeNull();
    expect(preview.textContent).toContain("Plain link text");
    expect(preview.querySelector("table code")).toBeNull();
    expect(preview.querySelector("table")).not.toBeNull();
    expect(preview.querySelector("pre code")?.className).toBe("language-js");

    link.focus();
    expand(link);
    await vi.waitFor(() => expect(document.activeElement).toBe(preview.querySelector('a')));
    const titleLink = preview.querySelector<HTMLAnchorElement>(".aui-hover-preview__title-link")!;
    expect(document.activeElement).toBe(titleLink);
    titleLink.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Tab" }));
    expect(document.activeElement).toBe(preview.querySelector(".aui-hover-preview__body"));
  });

  it("keeps custom KB fields read-only and rebuilds only verified category links", async () => {
    document.body.classList.add("theme-kb");
    document.body.insertAdjacentHTML("beforeend", '<template data-property-icon="list"><svg></svg></template>');
    vi.stubGlobal("fetch", async (url: string) => {
      if (String(url).includes("catalog.v1.json")) {
        return new Response(catalog([
          { id: "note", title: "Note", url: "/note/", description: "Example" },
          { id: "topic", title: "Topic", url: "/topic/" }
        ]));
      }
      return new Response(`<header class="kb-entry-header"><dl data-note-properties>
        <div><dt>description</dt><dd>Example</dd></div>
        <div><dt data-property-kind="list">sources</dt><dd><span>[]</span></dd></div>
        <div><dt data-property-kind="list">categories</dt><dd><ul><li><a href="/topic/" data-note-id="topic">Topic</a></li></ul></dd></div>
        <div><dt>owner</dt><dd><a href="/wrong/" data-note-id="topic">Jane</a><button>Remove</button></dd></div>
        </dl></header><div class="note-content"><p>First paragraph</p></div>`);
    });
    const link = anchor("note");
    const { initialisePreviews } = await import("../../src/frontend/preview");
    initialisePreviews();
    expand(link);
    await vi.waitFor(() => expect(document.querySelector("[data-preview-body-ready]")).not.toBeNull());
    const card = document.querySelector("[data-note-preview]")!;
    expect(card.querySelector(".aui-hover-preview__description")).toBeNull();
    expect(card.querySelector('[data-property-name="sources"] dt svg')).not.toBeNull();
    expect(card.querySelector('[data-property-name="sources"] dd')?.textContent).toBe("[]");
    expect(card.querySelector('[data-property-name="owner"] dd')?.textContent).toBe("Jane");
    expect(card.querySelector("[data-note-properties] button")).toBeNull();
    expect(card.querySelectorAll("[data-note-properties] a")).toHaveLength(1);
    expect(card.querySelector('[data-property-name="categories"] a')?.getAttribute("href")).toBe("/topic/");
  });

  it("releases the catalog on navigation and marks truncated bodies, including cache hits", async () => {
    document.querySelector<HTMLMetaElement>('[name="website:preview"]')!.dataset.truncatedLabel = "点击标题阅读全文。";
    let catalogs = 0;
    let bodies = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      if (String(url).includes("catalog.v1.json")) {
        catalogs++;
        return new Response(catalog([{id: "long", title: "Long", url: "/long/"}]));
      }
      bodies++;
      return new Response('<div class="note-content">' + "<p>Text</p>".repeat(1100) + "</div>");
    });
    const { initialisePreviews } = await import("../../src/frontend/preview");
    const link = anchor("long");
    const close = initialisePreviews();
    for (let i = 0; i < 2; i++) {
      expand(link);
      await vi.waitFor(() => expect(document.querySelector("[data-preview-body-ready]")?.lastElementChild?.textContent).toBe("点击标题阅读全文。"));
      document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));
      await vi.waitFor(() => expect(document.querySelector("[data-note-preview]")).toBeNull());
    }
    expect([catalogs, bodies]).toEqual([1, 1]);
    close();
    initialisePreviews();
    expand(link);
    await vi.waitFor(() => expect(document.querySelector("[data-preview-body-ready]")).not.toBeNull());
    expect([catalogs, bodies]).toEqual([2, 2]);
  });

  it("caches successful page requests and ignores stale page responses", async () => {
    let resolveAlpha: ((response: Response) => void) | undefined;
    const alphaResponse = new Promise<Response>((resolve) => { resolveAlpha = resolve; });
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("catalog.v1.json")) {
        return Promise.resolve(new Response(catalog([
          { id: "a.md", title: "Alpha", url: "/a/" },
          { id: "b.md", title: "Beta", url: "/b/" }
        ]), { status: 200 }));
      }
      if (url.endsWith("/a/")) return alphaResponse;
      return Promise.resolve(new Response('<div class="note-content"><p>Beta body.</p></div>', { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const alpha = anchor("a.md");
    const beta = anchor("b.md");
    const { initialisePreviews } = await import("../../src/frontend/preview");
    initialisePreviews();

    expand(alpha);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/a/", expect.any(Object)));
    const alphaSignal = (fetchMock.mock.calls.find(([url]) => url === '/a/') as unknown as [string, RequestInit])[1].signal!;
    expand(beta);
    expect(alphaSignal.aborted).toBe(true);
    await vi.waitFor(() => expect(document.querySelector("[data-note-preview]")?.textContent).toContain("Beta body."));
    resolveAlpha?.(new Response('<div class="note-content"><p>Alpha body.</p></div>', { status: 200 }));
    await Promise.resolve();
    await Promise.resolve();
    expect(document.querySelector("[data-note-preview]")?.textContent).toContain("Beta body.");
    expect(document.querySelector("[data-note-preview]")?.textContent).not.toContain("Alpha body.");

    beta.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 120));
    expand(alpha);
    await vi.waitFor(() => expect(document.querySelector("[data-note-preview]")?.textContent).toContain("Alpha body."));
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/a/"))).toHaveLength(2);
  });

  it("stays open across the anchor and card, contains wheel events, and leaves touch clicks alone", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).includes("catalog")
      ? new Response(catalog([{ id: "safe.md", title: "Safe", url: "/safe/" }]), { status: 200 })
      : new Response('<div class="note-content"><p>Body.</p></div>', { status: 200 })));
    const link = anchor("safe.md");
    const { initialisePreviews } = await import("../../src/frontend/preview");
    initialisePreviews();
    link.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    await new Promise((resolve) => setTimeout(resolve, 150));
    link.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: document.body }));
    await new Promise((resolve) => setTimeout(resolve, 180));
    expect(document.querySelector("[data-note-preview]")).toBeNull();
    link.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(document.querySelector("[data-note-preview]")).toBeNull();
    await vi.waitFor(() => expect(document.querySelector("[data-note-preview]")).not.toBeNull());
    const preview = document.querySelector<HTMLElement>("[data-note-preview]")!;
    link.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: preview }));
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(document.querySelector("[data-note-preview]")).toBe(preview);

    const outerWheel = vi.fn();
    document.addEventListener("wheel", outerWheel, { once: true });
    const body = preview.querySelector<HTMLElement>(".aui-hover-preview__body")!;
    Object.defineProperties(body, {
      clientHeight: { configurable: true, value: 200 },
      scrollHeight: { configurable: true, value: 1_000 }
    });
    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 300 });
    body.dispatchEvent(wheel);
    expect(outerWheel).not.toHaveBeenCalled();
    expect(wheel.defaultPrevented).toBe(true);
    expect(body.scrollTop).toBe(300);

    body.scrollTop = 800;
    const boundary = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100 });
    body.dispatchEvent(boundary);
    expect(boundary.defaultPrevented).toBe(false);
    expect(outerWheel).toHaveBeenCalledOnce();

    const touchClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(touchClick);
    expect(touchClick.defaultPrevented).toBe(false);
  });

  it("keeps ordinary keyboard focus on the page and only fetches bodies after explicit expansion", async () => {
    const fetchMock = vi.fn(async () => new Response(catalog([{ id: 'a.md', title: 'A', url: '/a/' }])));
    vi.stubGlobal('fetch', fetchMock);
    const link = anchor('a.md');
    const { initialisePreviews } = await import('../../src/frontend/preview');
    initialisePreviews(); link.focus();
    await vi.waitFor(() => expect(document.querySelector('[data-note-preview]')).not.toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    link.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    expect(document.querySelector('[data-note-preview]')).toBeNull();
  });

  it("shows the summary when keyboard focus precedes lazy feature initialization", async () => {
    const fetchMock = vi.fn(async () => new Response(catalog([{id:"a.md", title:"A", url:"/a/"}])));
    vi.stubGlobal("fetch", fetchMock);
    const link = anchor("a.md");
    link.focus();
    const { initialisePreviews } = await import("../../src/frontend/preview");
    initialisePreviews();
    await vi.waitFor(() => expect(document.querySelector(".aui-hover-preview__title")?.textContent).toBe("A"));
    expect(document.activeElement).toBe(link);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("keeps the catalog and body cache usable after tabbing out of an expanded preview", async () => {
    let catalogSignal: AbortSignal | undefined;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
      if (String(input).includes('catalog')) {
        catalogSignal = options?.signal as AbortSignal;
        return new Response(catalog([{ id: 'a.md', title: 'A', url: '/a/' }]));
      }
      return new Response('<div class="note-content"><p>Body</p></div>');
    });
    vi.stubGlobal('fetch', fetchMock);
    const link = anchor('a.md');
    const { initialisePreviews } = await import('../../src/frontend/preview');
    initialisePreviews(); expand(link);
    await vi.waitFor(() => expect(document.querySelector('[data-preview-body-ready]')).not.toBeNull());
    const body = document.querySelector<HTMLElement>('.aui-hover-preview__body')!;
    body.focus();
    body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.querySelector('[data-note-preview]')).toBeNull();
    expect(catalogSignal?.aborted).toBe(false);
    expand(link);
    await vi.waitFor(() => expect(document.querySelector('[data-preview-body-ready]')).not.toBeNull());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("aborts a pending catalog download when the page controller is disposed", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', vi.fn((_input: RequestInfo | URL, options?: RequestInit) => {
      signal = options?.signal as AbortSignal;
      return new Promise<Response>((_resolve, reject) => signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }));
    }));
    const link = anchor('a.md');
    const { initialisePreviews } = await import('../../src/frontend/preview');
    initialisePreviews(); link.focus();
    await vi.waitFor(() => expect(signal).toBeDefined());
    window.dispatchEvent(new Event('pagehide'));
    expect(signal!.aborted).toBe(true);
    await Promise.resolve();
    expect(document.querySelector('[data-note-preview]')).toBeNull();
  });

  it.each([['entry count', 25, 1], ['sanitized node count', 15, 500]] as const)("evicts by %s and clears cached bodies on navigation", async (_name, count, paragraphs) => {
    const notes = Array.from({ length: count }, (_, id) => ({ id: `${id}.md`, title: String(id), url: `/${id}/` }));
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => new Response(String(input).includes('catalog')
      ? catalog(notes) : `<div class="note-content">${'<p>a</p>'.repeat(paragraphs)}</div>`));
    vi.stubGlobal('fetch', fetchMock);
    const links = notes.map(note => anchor(note.id));
    const { initialisePreviews } = await import('../../src/frontend/preview');
    initialisePreviews();
    for (const link of links) {
      expand(link);
      await vi.waitFor(() => expect(document.querySelector('.aui-hover-preview__title')?.textContent).toBe(link.dataset.noteId!.replace('.md', '')));
      await vi.waitFor(() => expect(document.querySelector('[data-preview-body-ready]')).not.toBeNull());
    }
    expand(links[0]!);
    await vi.waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url === '/0/')).toHaveLength(2));
    await vi.waitFor(() => expect(document.querySelector('[data-preview-body-ready]')).not.toBeNull());
    initialisePreviews(); expand(links[0]!);
    await vi.waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url === '/0/')).toHaveLength(3));
  });

  it("retries a failed body request", async () => {
    let attempts = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('catalog')) return new Response(catalog([{ id: 'a.md', title: 'A', url: '/a/' }]));
      return ++attempts === 1 ? new Response('', { status: 503 }) : new Response('<div class="note-content"><p>Recovered</p></div>');
    }));
    const link = anchor('a.md');
    const { initialisePreviews } = await import('../../src/frontend/preview');
    initialisePreviews(); expand(link);
    await vi.waitFor(() => expect(document.querySelector('[data-preview-body-error]')).not.toBeNull());
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expand(link);
    await vi.waitFor(() => expect(document.querySelector('[data-preview-body-ready]')?.textContent).toBe('Recovered'));
  });

  it("keeps the preview controller live across a persisted pagehide", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => String(input).includes("catalog")
      ? new Response(catalog([{ id: "safe.md", title: "Safe", url: "/safe/" }]), { status: 200 })
      : new Response('<div class="note-content"><p>Body.</p></div>', { status: 200 })));
    const link = anchor("safe.md");
    const { initialisePreviews } = await import("../../src/frontend/preview");
    initialisePreviews();
    link.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    await vi.waitFor(() => expect(document.querySelector("[data-note-preview]")).not.toBeNull());
    const preview = document.querySelector<HTMLElement>("[data-note-preview]")!;

    const pagehide = new Event("pagehide");
    Object.defineProperty(pagehide, "persisted", { value: true });
    window.dispatchEvent(pagehide);
    const pageshow = new Event("pageshow");
    Object.defineProperty(pageshow, "persisted", { value: true });
    window.dispatchEvent(pageshow);

    expect(preview.isConnected).toBe(true);
    link.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    expect(document.querySelector("[data-note-preview]")).toBe(preview);
  });
});
