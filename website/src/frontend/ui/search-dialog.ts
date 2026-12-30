import {
  createDisposeBag,
  type Destroyable,
  type DisposeBag,
} from "../vendor/pretty-aui/core/dom.js";
import {
  bindSearchResultListNavigation,
  createSearchQueryScheduler,
  formatSearchMessage,
} from "../vendor/pretty-aui/core/search-panel.js";

export interface EnhancedSearchResult {
  readonly title: string;
  readonly url: string;
  readonly tags?: readonly string[];
  readonly excerpt?: string;
}

export interface EnhancedSearchLabels {
  readonly prompt?: string;
  readonly noResults?: string;
  readonly topResults?: string;
  readonly limited?: string;
  readonly resultOne?: string;
  readonly resultMany?: string;
}

export interface EnhanceSearchPanelOptions {
  readonly container: HTMLElement;
  readonly input?: HTMLInputElement | null;
  readonly results?: HTMLElement | null;
  readonly status?: HTMLElement | null;
  readonly navigation?: HTMLElement | null;
  readonly debounceMs?: number;
  readonly maxQueryLength?: number;
  readonly labels?: EnhancedSearchLabels;
  readonly onQuery: (query: string, queryId: number) => void;
  readonly onResultRender?: (
    result: EnhancedSearchResult,
    doc: Document,
  ) => HTMLLIElement;
}

export interface EnhancedSearchPanelHandle extends Destroyable {
  readonly latestQueryId: number;
  triggerQuery(debounce?: boolean): void;
  setStatus(message: string): void;
  clearResults(): void;
  applyResults(payload: {
    readonly id: number;
    readonly results: readonly EnhancedSearchResult[];
    readonly total?: number;
    readonly limited?: boolean;
  }): boolean;
  failQuery(id: number, message?: string): boolean;
  reset(): void;
}

const activeEnhancements = /* @__PURE__ */ new WeakMap<
  HTMLElement,
  DisposeBag
>();

function documentBase(doc: Document): URL | null {
  const uri = doc.baseURI;
  try {
    return new URL(uri && uri !== "about:blank" ? uri : "http://localhost/");
  } catch {
    return null;
  }
}

function toSafeHref(rawUrl: string, base: URL | null): string | null {
  if (!base) return null;
  // Reject any ASCII control characters (newlines/tabs/NULs that URL parsers silently strip).
  if (/[\u0000-\u001f\u007f]/.test(rawUrl)) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  // Reject protocol-relative URLs (e.g. "//evil.example/path") outright.
  if (trimmed.startsWith("//")) return null;

  const isExplicitHttp = /^https?:\/\//i.test(trimmed);
  try {
    const parsed = isExplicitHttp ? new URL(trimmed) : new URL(trimmed, base);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    // Dot-segment removal can leave a path that becomes a network reference in href.
    if (
      !isExplicitHttp &&
      (parsed.origin !== base.origin || parsed.pathname.startsWith("//"))
    ) {
      return null;
    }
    return isExplicitHttp
      ? parsed.href
      : `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return null;
  }
}

function renderDefaultEnhancedResult(
  result: EnhancedSearchResult,
  doc: Document,
  base: URL | null,
): HTMLLIElement {
  const item = doc.createElement("li");
  item.className = "aui-search-dialog__result";
  const safeHref = toSafeHref(result.url, base);
  let wrapper: HTMLElement;
  if (safeHref) {
    const link = doc.createElement("a");
    link.href = safeHref;
    wrapper = link;
  } else {
    wrapper = doc.createElement("div");
  }
  wrapper.className = "aui-search-dialog__result-link";

  const title = doc.createElement("strong");
  title.className = "aui-search-dialog__result-title";
  title.textContent = result.title;
  wrapper.append(title);

  if (result.tags && result.tags.length > 0) {
    const meta = doc.createElement("span");
    meta.className = "aui-search-dialog__result-meta";
    meta.textContent = result.tags.slice(0, 3).join(" · ");
    wrapper.append(meta);
  }

  if (result.excerpt) {
    const excerpt = doc.createElement("span");
    excerpt.className = "aui-search-dialog__result-excerpt";
    excerpt.textContent = result.excerpt;
    wrapper.append(excerpt);
  }

  item.append(wrapper);
  return item;
}

/**
 * Progressively enhances an existing server-rendered search dialog/panel (such as
 * `jekyll-obsidian`'s `<dialog data-dialog="search">`) with debounced single-in-flight async
 * querying, stale-response dropping, navigation filtering, safe DOM result rendering, localized
 * status messages, and IME-safe arrow-key link traversal.
 */
export function enhanceSearchPanel(
  options: EnhanceSearchPanelOptions,
): EnhancedSearchPanelHandle {
  const { container } = options;
  const doc = container.ownerDocument;
  const input =
    options.input ??
    container.querySelector<HTMLInputElement>("[data-search-input]");
  const results =
    options.results ??
    container.querySelector<HTMLElement>("[data-search-results]");
  const status =
    options.status ??
    container.querySelector<HTMLElement>("[data-search-status]");
  const navigation =
    options.navigation ??
    container.querySelector<HTMLElement>("[data-search-navigation]");

  if (!input || !results || !status) {
    throw new Error(
      "Search panel is missing its input, results, or status element",
    );
  }

  activeEnhancements.get(container)?.destroy();
  const bag = createDisposeBag();
  activeEnhancements.set(container, bag);

  const navigationEntries = navigation
    ? Array.from(
        navigation.querySelectorAll<HTMLElement>("[data-navigation-id]"),
      ).map((item) => ({
        item,
        originalHidden: item.hidden,
        foldedText:
          item.textContent?.normalize("NFKC").toLocaleLowerCase() ?? "",
      }))
    : [];
  const originalNavHidden = navigation?.hidden ?? false;

  bag.add(() => {
    if (activeEnhancements.get(container) === bag) {
      activeEnhancements.delete(container);
    }
    if (navigation) {
      navigation.hidden = originalNavHidden;
      for (const entry of navigationEntries) {
        entry.item.hidden = entry.originalHidden;
      }
    }
  });

  const readLabel = (
    override: string | undefined,
    datasetKey: string,
    fallback: string,
  ): string => {
    const fromData = container.dataset[datasetKey];
    return override || fromData || fallback;
  };

  let latestDispatchedQuery = "";
  let imeComposing = false;

  const filterNavigation = (rawValue: string): void => {
    if (!navigation) return;
    const folded = rawValue.trim().normalize("NFKC").toLocaleLowerCase();
    if (!folded) {
      for (const entry of navigationEntries) {
        entry.item.hidden = entry.originalHidden;
      }
      navigation.hidden = originalNavHidden;
      return;
    }
    let visibleCount = 0;
    for (const entry of navigationEntries) {
      entry.item.hidden =
        entry.originalHidden || !entry.foldedText.includes(folded);
      if (!entry.item.hidden) visibleCount += 1;
    }
    navigation.hidden = visibleCount === 0;
  };

  const scheduler = createSearchQueryScheduler({
    debounceMs: options.debounceMs ?? 120,
    maxQueryLength: options.maxQueryLength ?? 256,
    execute(query, queryId) {
      latestDispatchedQuery = query;
      options.onQuery(query, queryId);
    },
    onClear() {
      latestDispatchedQuery = "";
      results.replaceChildren();
      status.textContent = readLabel(
        options.labels?.prompt,
        "searchPrompt",
        "Type a title, tag, or phrase.",
      );
    },
  });
  bag.add(scheduler);

  const triggerQuery = (debounce = false): void => {
    if (bag.isDestroyed) return;
    filterNavigation(input.value);
    scheduler.schedule(input.value, debounce);
  };

  bag.listen(input, "compositionstart", () => {
    imeComposing = true;
  });

  bag.listen(input, "compositionend", () => {
    imeComposing = false;
    triggerQuery(true);
  });

  bag.listen(input, "input", (ev: Event) => {
    if (imeComposing || (ev as InputEvent).isComposing) return;
    triggerQuery(true);
  });

  bag.add(
    bindSearchResultListNavigation(container, {
      selector:
        "[data-search-navigation] a[href], [data-search-results] a[href]",
    }),
  );

  return {
    get latestQueryId() {
      return scheduler.latestQueryId;
    },
    triggerQuery,
    setStatus(message: string) {
      if (bag.isDestroyed) return;
      status.textContent = message;
    },
    clearResults() {
      if (bag.isDestroyed) return;
      results.replaceChildren();
    },
    applyResults(payload) {
      if (bag.isDestroyed) return false;
      const isLatest = scheduler.complete(payload.id);
      if (!isLatest) return false;
      const resolvedQuery = latestDispatchedQuery;
      const customRender = options.onResultRender;
      const base =
        customRender || !payload.results.length ? null : documentBase(doc);
      results.replaceChildren(
        ...payload.results.map((entry) =>
          customRender
            ? customRender(entry, doc)
            : renderDefaultEnhancedResult(entry, doc, base),
        ),
      );
      const total = payload.total ?? payload.results.length;
      let baseText: string;
      if (payload.results.length === 0) {
        baseText = formatSearchMessage(
          readLabel(
            options.labels?.noResults,
            "searchNoResults",
            "No notes found for “{query}”.",
          ),
          { query: resolvedQuery },
        );
      } else if (total > payload.results.length) {
        baseText = formatSearchMessage(
          readLabel(
            options.labels?.topResults,
            "searchTopResults",
            "Showing {count} of {total} matches.",
          ),
          { count: payload.results.length, total },
        );
      } else if (payload.results.length === 1) {
        baseText = formatSearchMessage(
          readLabel(
            options.labels?.resultOne,
            "searchResultOne",
            "{count} note found.",
          ),
          { count: payload.results.length, total },
        );
      } else {
        baseText = formatSearchMessage(
          readLabel(
            options.labels?.resultMany,
            "searchResultMany",
            "{count} notes found.",
          ),
          { count: payload.results.length, total },
        );
      }
      status.textContent = payload.limited
        ? `${baseText} ${readLabel(
            options.labels?.limited,
            "searchLimited",
            "Some notes or text are outside the search index.",
          )}`
        : baseText;
      return true;
    },
    failQuery(id, message) {
      if (bag.isDestroyed) return false;
      const isLatest = scheduler.fail(id);
      if (isLatest && message !== undefined) {
        status.textContent = message;
      }
      return isLatest;
    },
    reset() {
      if (bag.isDestroyed) return;
      latestDispatchedQuery = "";
      scheduler.reset();
    },
    destroy() {
      latestDispatchedQuery = "";
      bag.destroy();
    },
  };
}
