import {
  DisposeBag,
  getOwnerDocument,
  getOwnerWindow,
  isComposingKeyEvent,
  observeThemeAncestors,
  prefersReducedMotion,
  resolveEffectiveTheme,
  setInlineStyle,
  type Destroyable,
} from "../vendor/pretty-aui/core/dom.js";
import { createRovingFocus } from "../vendor/pretty-aui/core/focus.js";
import {
  GRAPH_HIT_PADDING_PX,
  computeGraphScreenRadius,
  createForceGraphEngine,
  observeGraphActivity,
  parseLocalGraphTemplate,
  validateGraphPayload,
  type GraphMode,
  type GraphPayloadInput,
  type ValidatedGraphOutcome,
} from "../vendor/pretty-aui/wikilink/graph.js";

export interface RelationshipGraphLabels {
  readonly title?: string;
  readonly description?: string;
  readonly summary?: string;
  readonly partialSummary?: string;
  readonly nodeAria?: string;
  readonly statsOnly?: string;
  readonly statsOnlyUnknown?: string;
  readonly truncated?: string;
  readonly unavailable?: string;
  readonly searchPlaceholder?: string;
  readonly searchAriaLabel?: string;
  readonly searchCount?: string;
}

export interface GraphSearchResult {
  readonly query: string;
  readonly matchCount: number;
  readonly primaryId: string | null;
}

export interface MountRelationshipGraphOptions {
  readonly container: HTMLElement;
  readonly payload?: GraphPayloadInput;
  readonly outcome?: ValidatedGraphOutcome;
  readonly template?: HTMLTemplateElement | null;
  readonly currentId?: string;
  readonly scope?: "local" | "global";
  readonly mode?: GraphMode;
  readonly searchable?: boolean;
  readonly labels?: RelationshipGraphLabels;
  readonly reducedMotion?: boolean;
  readonly stageClassName?: string;
  readonly applyRootClass?: boolean;
  readonly onNavigate?: (
    url: string,
    nodeId: string,
    event: MouseEvent,
  ) => void;
}

export interface MountedRelationshipGraph extends Destroyable {
  readonly status: "complete" | "partial" | "stats_only" | "error";
  readonly partial: boolean;
  readonly scale: number;
  readonly paused: boolean;
  readonly disposed: boolean;
  setSearchQuery(
    query: string,
    options?: { center?: boolean; focusLink?: boolean },
  ): GraphSearchResult;
  focusNode(
    nodeId: string | null,
    options?: { center?: boolean; focusLink?: boolean },
  ): boolean;
  redraw(): void;
}

interface CachedPalette {
  readonly fg: string;
  readonly muted: string;
  readonly accent: string;
  readonly node: string;
  readonly edge: string;
  readonly embed: string;
  readonly surface: string;
  readonly fontFamily: string;
}

const mounts = new WeakMap<HTMLElement, DisposeBag>();
const docDescCounters = /* @__PURE__ */ new WeakMap<Document, number>();

function nextDescriptionIdFor(doc: Document): number {
  const next = (docDescCounters.get(doc) ?? 0) + 1;
  docDescCounters.set(doc, next);
  return next;
}

export function mountRelationshipGraph(
  options: MountRelationshipGraphOptions,
): MountedRelationshipGraph {
  const { container } = options;
  const doc = getOwnerDocument(container);
  const win = getOwnerWindow(container);
  mounts.get(container)?.destroy();
  const bag = new DisposeBag();
  mounts.set(container, bag);

  const makeInactiveResult = (
    status: "error" | "stats_only",
  ): MountedRelationshipGraph => ({
    status,
    partial: false,
    get scale() {
      return 1;
    },
    get paused() {
      return true;
    },
    get disposed() {
      return bag.isDestroyed;
    },
    setSearchQuery: (query: string) => ({
      query: query.trim(),
      matchCount: 0,
      primaryId: null,
    }),
    focusNode: () => false,
    redraw: () => undefined,
    destroy: () => bag.destroy(),
  });

  const hadGraphModeAttr = container.dataset["graphMode"] !== undefined;
  const previousGraphMode = container.dataset["graphMode"];
  const mode: GraphMode =
    options.mode ??
    (container.dataset["graphMode"] === "expanded" ||
    container.dataset["graphMode"] === "global"
      ? container.dataset["graphMode"]
      : "compact");
  const scope = options.scope ?? (mode === "global" ? "global" : "local");
  if (options.applyRootClass !== false) {
    container.classList.add("aui-root");
  }
  container.classList.add("aui-graph");
  container.dataset["graphMode"] = mode;

  const originalStatus = container.querySelector<HTMLElement>(
    "[data-graph-status]",
  );
  const statusText = originalStatus?.textContent ?? "";
  const statusEl =
    originalStatus ??
    (() => {
      const p = doc.createElement("p");
      p.className = "aui-graph__status";
      p.dataset["graphStatus"] = "";
      container.appendChild(p);
      return p;
    })();

  bag.add(() => {
    mounts.delete(container);
    if (originalStatus) originalStatus.textContent = statusText;
    else statusEl.remove();
    if (hadGraphModeAttr && previousGraphMode !== undefined) {
      container.dataset["graphMode"] = previousGraphMode;
    } else {
      delete container.dataset["graphMode"];
    }
    delete container.dataset["graphReady"];
    delete container.dataset["graphPartial"];
    delete container.dataset["graphHasToolbar"];
    delete container.dataset["graphError"];
    delete container.dataset["graphBoundedFallback"];
    delete container.dataset["graphScale"];
    delete container.dataset["graphPaused"];
  });

  let outcome: ValidatedGraphOutcome;
  try {
    if (options.outcome) {
      outcome = options.outcome;
    } else if (options.payload) {
      outcome = validateGraphPayload(options.payload, scope);
    } else {
      const tpl =
        options.template ??
        container.querySelector<HTMLTemplateElement>(
          "template[data-local-graph-data]",
        );
      const currentId =
        options.currentId ?? container.dataset["currentNoteId"] ?? "";
      if (!tpl || !currentId) {
        throw new TypeError("Missing graph payload or template");
      }
      outcome = parseLocalGraphTemplate(tpl, currentId);
    }
  } catch {
    container.dataset["graphError"] = "true";
    statusEl.textContent =
      options.labels?.unavailable ??
      "The interactive graph could not be loaded.";
    return makeInactiveResult("error");
  }

  const formatTemplate = (
    template: string,
    values: Readonly<Record<string, string | number>>,
  ): string =>
    template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key: string) =>
      Object.prototype.hasOwnProperty.call(values, key)
        ? String(values[key])
        : match,
    );

  if (outcome.status === "stats_only") {
    container.dataset["graphBoundedFallback"] = "true";
    container.dataset["graphReady"] = "fallback";
    const configuredTemplate =
      options.labels?.statsOnly ?? options.labels?.truncated;
    if (outcome.totalNodes !== null && outcome.totalEdges !== null) {
      statusEl.textContent = formatTemplate(
        configuredTemplate ??
          "Graph too large to display. Notes {notes} · Connections {relations}",
        { notes: outcome.totalNodes, relations: outcome.totalEdges },
      );
    } else if (options.labels?.statsOnlyUnknown) {
      statusEl.textContent = options.labels.statsOnlyUnknown;
    } else if (
      configuredTemplate &&
      !configuredTemplate.includes("{notes}") &&
      !configuredTemplate.includes("{relations}")
    ) {
      statusEl.textContent = configuredTemplate;
    } else {
      statusEl.textContent = "Graph too large to display.";
    }
    return makeInactiveResult("stats_only");
  }

  const isPartial = outcome.status === "partial";
  if (isPartial) {
    container.dataset["graphPartial"] = "true";
  }

  const existingSearchInput = container.querySelector<HTMLInputElement>(
    "[data-graph-search]",
  );
  const enableSearchToolbar =
    !existingSearchInput &&
    (options.searchable === true ||
      container.dataset["graphSearchable"] === "true");
  let toolbarEl: HTMLDivElement | null = null;
  let searchInputEl: HTMLInputElement | null = existingSearchInput;
  const existingSearchCountEl = container.querySelector<HTMLSpanElement>(
    "[data-graph-search-count]",
  );
  const originalSearchCountText = existingSearchCountEl?.textContent ?? "";
  const originalSearchCountHidden = existingSearchCountEl?.hidden ?? false;
  let searchCountEl: HTMLSpanElement | null = existingSearchCountEl;
  let searchLiveEl: HTMLSpanElement | null = null;
  let searchLiveTimer: ReturnType<typeof setTimeout> | undefined;
  bag.add(() => {
    if (searchLiveTimer !== undefined) {
      clearTimeout(searchLiveTimer);
      searchLiveTimer = undefined;
    }
  });

  if (existingSearchCountEl) {
    bag.add(() => {
      existingSearchCountEl.textContent = originalSearchCountText;
      existingSearchCountEl.hidden = originalSearchCountHidden;
    });
  }

  if (enableSearchToolbar) {
    toolbarEl = doc.createElement("div");
    toolbarEl.className = "aui-graph__toolbar";
    toolbarEl.dataset["graphToolbar"] = "";
    const inp = doc.createElement("input");
    inp.type = "search";
    inp.className = "aui-graph__search";
    inp.dataset["graphSearch"] = "";
    inp.autocomplete = "off";
    inp.spellcheck = false;
    const searchLabel =
      options.labels?.searchAriaLabel ??
      options.labels?.searchPlaceholder ??
      "Filter concepts in graph";
    inp.setAttribute("aria-label", searchLabel);
    inp.placeholder = options.labels?.searchPlaceholder ?? "Filter concepts…";
    const cnt = doc.createElement("span");
    cnt.className = "aui-graph__search-count";
    cnt.dataset["graphSearchCount"] = "";
    cnt.setAttribute("aria-hidden", "true");
    cnt.hidden = true;
    const live = doc.createElement("span");
    live.className = "visually-hidden aui-sr-only";
    live.dataset["graphSearchLive"] = "";
    live.setAttribute("aria-live", "polite");
    live.setAttribute("aria-atomic", "true");
    toolbarEl.append(inp, cnt, live);
    searchInputEl = inp;
    searchCountEl = cnt;
    searchLiveEl = live;
    container.dataset["graphHasToolbar"] = "true";
  }

  const stage = doc.createElement("div");
  stage.dataset["graphStage"] = "";
  stage.dataset["graphCanvas"] = "";
  stage.className = options.stageClassName
    ? `aui-graph__stage ${options.stageClassName}`
    : "aui-graph__stage";

  const canvas = doc.createElement("canvas");
  canvas.className = "aui-graph__canvas";
  canvas.setAttribute("aria-hidden", "true");

  const overlay = doc.createElement("div");
  overlay.className = "aui-graph__overlay";
  overlay.setAttribute("role", "group");
  overlay.setAttribute(
    "aria-label",
    options.labels?.title ?? "Note relationship graph",
  );
  const descriptionText =
    options.labels?.description ?? container.dataset["graphDescription"];
  if (descriptionText) {
    const descEl = doc.createElement("span");
    descEl.id = `aui-graph-desc-${nextDescriptionIdFor(doc)}`;
    descEl.className = "visually-hidden aui-sr-only";
    descEl.textContent = descriptionText;
    overlay.setAttribute("aria-describedby", descEl.id);
    overlay.appendChild(descEl);
  }

  // A localized summary can wrap and change the available height. Measure the final layout.
  if (isPartial) {
    statusEl.textContent = formatTemplate(
      options.labels?.partialSummary ??
        "Showing {shownNodes} of {totalNodes} notes · {shownRelations} of {totalRelations} connections",
      {
        shownNodes: outcome.nodes.length,
        totalNodes: outcome.totalNodes,
        shownRelations: outcome.edges.length,
        totalRelations: outcome.totalEdges,
        notes: outcome.nodes.length,
        relations: outcome.edges.length,
      },
    );
  } else {
    statusEl.textContent = formatTemplate(
      options.labels?.summary ?? "Notes {notes} · Connections {relations}",
      { notes: outcome.nodes.length, relations: outcome.edges.length },
    );
  }

  stage.append(canvas, overlay);
  if (toolbarEl) {
    container.prepend(toolbarEl, stage);
    bag.add(() => toolbarEl?.remove());
  } else {
    container.prepend(stage);
  }
  bag.add(() => stage.remove());

  let needsInitialLayout = stage.clientWidth === 0 || stage.clientHeight === 0;
  const width = stage.clientWidth || (mode === "compact" ? 220 : 640);
  const height = stage.clientHeight || (mode === "compact" ? 210 : 440);
  let reduced = options.reducedMotion ?? prefersReducedMotion(doc);

  const engine = createForceGraphEngine({
    nodes: outcome.nodes,
    edges: outcome.edges,
    currentId: outcome.currentId,
    mode,
    width,
    height,
    reducedMotion: reduced,
  });

  // Build interactive native link overlay with roving focus
  const isLocal = mode !== "global";
  const linkEls: HTMLElement[] = [];
  const nodeIndexByEl = new WeakMap<Element, number>();
  const nodeAriaTpl =
    options.labels?.nodeAria ?? "{title}, connections {count}";
  let firstLink = true;
  let hoveredIndex = -1;
  let focusedIndex = -1;
  let pointerIndex = -1;
  let justDraggedNode = -1;

  for (const node of engine.nodes) {
    const isCurrentLocal = isLocal && node.id === outcome.currentId;
    const el = doc.createElement(isCurrentLocal ? "span" : "a");
    el.dataset["rovingItem"] = "";
    if (isCurrentLocal) {
      el.setAttribute("role", "group");
      el.tabIndex = -1;
    }
    el.className = "aui-graph__node-link";
    el.title = node.title;
    el.setAttribute(
      "aria-label",
      nodeAriaTpl
        .replace("{count}", String(node.degree))
        .replace("{title}", () => node.title),
    );
    if (node.id === outcome.currentId) {
      el.setAttribute("aria-current", "page");
    }
    if (el instanceof win.HTMLAnchorElement) {
      el.tabIndex = firstLink ? 0 : -1;
      firstLink = false;
      el.href = node.url;
      el.draggable = false;
    }
    nodeIndexByEl.set(el, node.index);
    linkEls.push(el);
    overlay.appendChild(el);
  }

  bag.listen(overlay, "click", (ev: MouseEvent) => {
    const target =
      ev.target instanceof Element
        ? ev.target.closest(".aui-graph__node-link")
        : null;
    if (!target) return;
    const idx = nodeIndexByEl.get(target);
    if (idx === undefined) return;
    if (justDraggedNode === idx) {
      ev.preventDefault();
      justDraggedNode = -1;
      return;
    }
    if (options.onNavigate) {
      const node = engine.nodes[idx];
      if (node && !(isLocal && idx === engine.currentIndex)) {
        ev.preventDefault();
        options.onNavigate(node.url, node.id, ev);
      }
    }
  });

  bag.listen(overlay, "focusin", (ev: FocusEvent) => {
    const target =
      ev.target instanceof Element
        ? ev.target.closest(".aui-graph__node-link")
        : null;
    const idx = target ? nodeIndexByEl.get(target) : undefined;
    if (idx !== undefined) {
      focusedIndex = idx;
      setHighlight(idx);
    }
  });

  bag.listen(overlay, "focusout", () => {
    focusedIndex = -1;
    setHighlight(pointerIndex);
  });

  bag.add(
    createRovingFocus({
      container: overlay,
      orientation: "both",
    }),
  );

  let rafId: number | null = null;
  let simulate = false;
  const entranceDuration = 400;
  let entranceElapsed =
    reduced || typeof win.requestAnimationFrame !== "function"
      ? entranceDuration
      : 0;
  let lastEntranceFrame: number | null = null;
  const nodeDim = new Float32Array(engine.nodes.length);
  const edgeDim = new Float32Array(engine.edges.length);
  let fadeStart = 0;
  let fadeEnd = 0;
  let zoom: {
    x: number;
    y: number;
    from: number;
    to: number;
    start: number;
  } | null = null;
  let activityPaused = false;
  let palette: CachedPalette | null = null;
  let colorProbe: HTMLSpanElement | null = null;

  const ensureColorProbe = (): HTMLSpanElement => {
    if (!colorProbe || !colorProbe.isConnected) {
      colorProbe = doc.createElement("span");
      colorProbe.hidden = true;
      colorProbe.setAttribute("aria-hidden", "true");
      container.appendChild(colorProbe);
      bag.add(() => {
        colorProbe?.remove();
        colorProbe = null;
      });
    }
    return colorProbe;
  };

  const splitLightDark = (
    rawValue: string,
  ): readonly [light: string, dark: string] | null => {
    const trimmed = rawValue.trim();
    if (
      !trimmed.toLowerCase().startsWith("light-dark(") ||
      !trimmed.endsWith(")")
    ) {
      return null;
    }
    const inner = trimmed.slice("light-dark(".length, -1);
    let depth = 0;
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i]!;
      if (ch === "(") depth += 1;
      else if (ch === ")") depth -= 1;
      else if (ch === "," && depth === 0) {
        const light = inner.slice(0, i).trim();
        const dark = inner.slice(i + 1).trim();
        if (light && dark) return [light, dark];
        return null;
      }
    }
    return null;
  };

  const forcedColors = win.matchMedia?.("(forced-colors: active)");
  const readPalette = (): CachedPalette => {
    const styles = win.getComputedStyle(container);
    const prop = (name: string) => styles.getPropertyValue(name).trim();
    const fontFamily =
      prop("--aui-font-family-sans") || styles.fontFamily || "sans-serif";
    if (forcedColors?.matches) {
      return {
        fg: "CanvasText",
        muted: "CanvasText",
        accent: "Highlight",
        node: "LinkText",
        edge: "GrayText",
        embed: "LinkText",
        surface: "Canvas",
        fontFamily,
      };
    }

    const probe = ensureColorProbe();
    const isDark = resolveEffectiveTheme(container) === "dark";

    const resolveCanvasColor = (
      tokenNames: readonly string[],
      lightFallback: string,
      darkFallback: string,
    ): string => {
      const fallback = isDark ? darkFallback : lightFallback;
      const cssExpr = tokenNames.reduceRight(
        (acc, token) => `var(${token}, ${acc})`,
        fallback,
      );
      setInlineStyle(probe, "color", "");
      setInlineStyle(probe, "color", cssExpr);
      const computed = win.getComputedStyle(probe).color.trim();
      if (
        computed &&
        !computed.includes("light-dark(") &&
        !computed.includes("var(")
      ) {
        return computed;
      }
      for (const token of tokenNames) {
        const raw = prop(token);
        if (!raw) continue;
        const pair = splitLightDark(raw);
        if (pair) return isDark ? pair[1] : pair[0];
        if (!raw.includes("var(")) return raw;
      }
      return fallback;
    };

    const fg = resolveCanvasColor(["--aui-ink-primary"], "#0b0e14", "#f1f5f9");
    const muted = resolveCanvasColor(
      ["--aui-ink-tertiary"],
      "#526072",
      "#94a3b8",
    );
    const accent = resolveCanvasColor(
      ["--aui-graph-accent", "--aui-accent-brand"],
      "#7c3aed",
      "#c4b5fd",
    );
    const node = resolveCanvasColor(
      ["--aui-graph-node", "--aui-ink-secondary"],
      "#475569",
      "#e4e8e8",
    );
    const edge = resolveCanvasColor(
      ["--aui-graph-edge", "--aui-border-l3"],
      "#64748b",
      "#94a3b8",
    );
    const embed = resolveCanvasColor(
      ["--aui-graph-embed"],
      "#0f766e",
      "#2dd4bf",
    );
    const surface = resolveCanvasColor(
      ["--aui-graph-surface", "--aui-surface-layer-1", "--aui-surface-base"],
      "#ffffff",
      "#0b0e14",
    );
    return { fg, muted, accent, node, edge, embed, surface, fontFamily };
  };

  const getPalette = (): CachedPalette => {
    palette ??= readPalette();
    return palette;
  };

  const syncCanvasResolution = (): CanvasRenderingContext2D | null => {
    const dpr = Math.min(2, win.devicePixelRatio || 1);
    const targetW = Math.max(1, Math.round(engine.width * dpr));
    const targetH = Math.max(1, Math.round(engine.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx =
      typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    return ctx;
  };

  const nCount = engine.nodes.length;
  const screenX = new Float32Array(nCount);
  const screenY = new Float32Array(nCount);
  const baseScreenR = new Float32Array(nCount);
  const screenR = new Float32Array(nCount);
  const searchMatches = new Uint8Array(nCount);
  let normalizedTitles: string[] | null = null;
  let normalizedIds: string[] | null = null;
  const ensureSearchIndex = (): void => {
    if (normalizedTitles && normalizedIds) return;
    normalizedTitles = engine.nodes.map((n) =>
      n.title.normalize("NFC").toLowerCase(),
    );
    normalizedIds = engine.nodes.map((n) =>
      n.id.normalize("NFC").toLowerCase(),
    );
  };
  let hasActiveSearch = false;
  let searchMatchCount = 0;
  let searchPrimaryIndex = -1;
  let lastSearchRawQuery = "";
  let pinnedFocusIndex = -1;
  const titleWidths = new Array<number>(nCount).fill(0);
  const activeWidths: number[] = [];
  const acceptedTitles = new Uint16Array(nCount);
  const titlePriority = engine.nodes
    .map((_, i) => i)
    .sort(
      (a, b) =>
        Number(b === engine.currentIndex) - Number(a === engine.currentIndex) ||
        engine.nodes[b]!.degree - engine.nodes[a]!.degree ||
        a - b,
    );
  const lastLeft = new Int32Array(nCount);
  const lastTop = new Int32Array(nCount);
  const lastSize = new Int32Array(nCount);
  lastLeft.fill(-99999);
  lastTop.fill(-99999);

  const projectScreenGeometry = (entrance: number): void => {
    const scale = engine.transform.scale;
    const entranceScale = 0.35 + 0.65 * entrance;
    for (let i = 0; i < nCount; i += 1) {
      const baseR = computeGraphScreenRadius(engine.radius[i]!, scale);
      screenX[i] = engine.worldToScreenX(engine.x[i]!);
      screenY[i] = engine.worldToScreenY(engine.y[i]!);
      baseScreenR[i] = baseR;
      screenR[i] = baseR * entranceScale;
    }
  };

  const syncOverlayPositions = (): void => {
    for (let i = 0; i < linkEls.length; i += 1) {
      const el = linkEls[i]!;
      const sx = Math.round(screenX[i]!);
      const sy = Math.round(screenY[i]!);
      const size = Math.max(
        1,
        Math.round((baseScreenR[i]! + GRAPH_HIT_PADDING_PX) * 2),
      );
      if (lastLeft[i] !== sx) {
        lastLeft[i] = sx;
        setInlineStyle(el, "left", `${sx}px`);
      }
      if (lastTop[i] !== sy) {
        lastTop[i] = sy;
        setInlineStyle(el, "top", `${sy}px`);
      }
      if (lastSize[i] !== size) {
        lastSize[i] = size;
        setInlineStyle(el, "width", `${size}px`);
        setInlineStyle(el, "height", `${size}px`);
      }
    }
  };
  const getEffectiveFocusIndex = (): number => {
    if (hoveredIndex >= 0) return hoveredIndex;
    if (pinnedFocusIndex >= 0) return pinnedFocusIndex;
    if (hasActiveSearch && searchPrimaryIndex >= 0) return searchPrimaryIndex;
    return -1;
  };

  const triggerHighlightTransition = (): void => {
    fadeStart = win.performance.now();
    fadeEnd = fadeStart + 140;
    if (activityPaused || reduced) advanceHighlight(fadeEnd);
    scheduleDraw();
  };

  function setHighlight(index: number): void {
    if (index === hoveredIndex) return;
    hoveredIndex = index;
    triggerHighlightTransition();
  }

  const centerCameraOnIndex = (idx: number): void => {
    if (idx < 0 || idx >= nCount) return;
    zoom = null;
    const sx = engine.worldToScreenX(engine.x[idx]!);
    const sy = engine.worldToScreenY(engine.y[idx]!);
    engine.panBy(engine.width / 2 - sx, engine.height / 2 - sy);
  };

  const setSearchQuery = (
    rawQuery: string,
    searchOpts?: { center?: boolean; focusLink?: boolean },
  ): GraphSearchResult => {
    lastSearchRawQuery = rawQuery;
    const trimmed = rawQuery.trim();
    if (searchInputEl && searchInputEl.value !== rawQuery) {
      searchInputEl.value = rawQuery;
    }
    const norm = trimmed.normalize("NFC").toLowerCase();
    searchMatchCount = 0;
    searchPrimaryIndex = -1;
    hasActiveSearch = norm.length > 0;
    if (hasActiveSearch) {
      ensureSearchIndex();
      pinnedFocusIndex = -1;
    }
    let bestRank = 99;
    let bestDeg = -1;
    for (let i = 0; i < nCount; i += 1) {
      let rank = 99;
      if (hasActiveSearch) {
        const nt = normalizedTitles![i]!;
        const ni = normalizedIds![i]!;
        if (nt === norm || ni === norm) rank = 0;
        else if (nt.startsWith(norm)) rank = 1;
        else if (ni.startsWith(norm)) rank = 2;
        else if (nt.includes(norm)) rank = 3;
        else if (ni.includes(norm)) rank = 4;
      }
      const nextFlag = rank < 99 ? 1 : 0;
      if (searchMatches[i] !== nextFlag) {
        searchMatches[i] = nextFlag;
        const el = linkEls[i]!;
        if (nextFlag === 1) {
          el.dataset["searchMatch"] = "true";
        } else {
          delete el.dataset["searchMatch"];
        }
      }
      if (!nextFlag) continue;
      searchMatchCount += 1;
      const deg = engine.nodes[i]!.degree;
      if (rank < bestRank || (rank === bestRank && deg > bestDeg)) {
        bestRank = rank;
        bestDeg = deg;
        searchPrimaryIndex = i;
      }
    }

    const countText = hasActiveSearch
      ? formatTemplate(
          options.labels?.searchCount ?? "{matches} of {total} notes",
          { matches: searchMatchCount, total: nCount },
        )
      : "";

    if (searchCountEl) {
      searchCountEl.hidden = !hasActiveSearch;
      searchCountEl.textContent = countText;
    }

    if (searchLiveEl) {
      if (searchLiveTimer !== undefined) {
        clearTimeout(searchLiveTimer);
        searchLiveTimer = undefined;
      }
      if (!hasActiveSearch) {
        searchLiveEl.textContent = "";
      } else {
        const liveTarget = searchLiveEl;
        searchLiveTimer = setTimeout(() => {
          searchLiveTimer = undefined;
          if (!bag.isDestroyed) {
            liveTarget.textContent = countText;
          }
        }, 250);
      }
    }

    if (searchOpts?.center && searchPrimaryIndex >= 0) {
      centerCameraOnIndex(searchPrimaryIndex);
    }
    if (searchOpts?.focusLink && searchPrimaryIndex >= 0) {
      linkEls[searchPrimaryIndex]?.focus({ preventScroll: true });
    }
    triggerHighlightTransition();
    return {
      query: trimmed,
      matchCount: searchMatchCount,
      primaryId:
        searchPrimaryIndex >= 0
          ? (engine.nodes[searchPrimaryIndex]?.id ?? null)
          : null,
    };
  };

  const focusNode = (
    nodeId: string | null,
    focusOpts?: { center?: boolean; focusLink?: boolean },
  ): boolean => {
    if (!nodeId) {
      pinnedFocusIndex = -1;
      triggerHighlightTransition();
      return false;
    }
    const idx = engine.nodes.findIndex((n) => n.id === nodeId);
    if (idx < 0) return false;
    pinnedFocusIndex = idx;
    if (focusOpts?.center) {
      centerCameraOnIndex(idx);
    }
    if (focusOpts?.focusLink) {
      linkEls[idx]?.focus({ preventScroll: true });
    }
    triggerHighlightTransition();
    return true;
  };

  if (searchInputEl) {
    bag.listen(searchInputEl, "input", () => {
      setSearchQuery(searchInputEl.value);
    });
    bag.listen(searchInputEl, "keydown", (ev: KeyboardEvent) => {
      if (isComposingKeyEvent(ev)) return;
      if (ev.key === "Enter") {
        ev.preventDefault();
        if (searchInputEl.value === lastSearchRawQuery) {
          if (searchPrimaryIndex >= 0) {
            centerCameraOnIndex(searchPrimaryIndex);
            linkEls[searchPrimaryIndex]?.focus({ preventScroll: true });
            triggerHighlightTransition();
          }
        } else {
          setSearchQuery(searchInputEl.value, {
            center: true,
            focusLink: true,
          });
        }
      } else if (ev.key === "Escape" && searchInputEl.value.length > 0) {
        ev.preventDefault();
        ev.stopPropagation();
        searchInputEl.value = "";
        setSearchQuery("");
      }
    });
  }

  bag.listen(container, "keydown", (ev: KeyboardEvent) => {
    if (isComposingKeyEvent(ev)) return;
    if (ev.key === "Escape" && pinnedFocusIndex >= 0) {
      ev.preventDefault();
      ev.stopPropagation();
      pinnedFocusIndex = -1;
      triggerHighlightTransition();
    }
  });

  const isNodeDimmed = (nodeIdx: number, activeIdx: number): boolean => {
    if (hasActiveSearch) {
      if (searchMatchCount === 0) return true;
      return (
        searchMatches[nodeIdx] !== 1 &&
        !(activeIdx >= 0 && engine.isNeighbor(activeIdx, nodeIdx))
      );
    }
    return activeIdx >= 0 && !engine.isNeighbor(activeIdx, nodeIdx);
  };

  const isEdgeDimmed = (u: number, v: number, activeIdx: number): boolean => {
    if (hasActiveSearch) {
      if (searchMatchCount === 0) return true;
      const betweenMatches = searchMatches[u] === 1 && searchMatches[v] === 1;
      const incidentToActive =
        activeIdx >= 0 && (u === activeIdx || v === activeIdx);
      return !betweenMatches && !incidentToActive;
    }
    return activeIdx >= 0 && u !== activeIdx && v !== activeIdx;
  };

  function advanceHighlight(now: number): void {
    if (!fadeEnd) return;
    // Interpolate from the last painted state so rapid pointer changes stay continuous.
    const t =
      now >= fadeEnd
        ? 1
        : Math.max(0, (now - fadeStart) / (fadeEnd - fadeStart));
    const activeIdx = getEffectiveFocusIndex();
    const zeroMatchSearch = hasActiveSearch && searchMatchCount === 0;
    for (let i = 0; i < nodeDim.length; i++) {
      const target = zeroMatchSearch
        ? 0.82
        : Number(isNodeDimmed(i, activeIdx));
      nodeDim[i] = nodeDim[i]! + (target - nodeDim[i]!) * t;
    }
    for (let i = 0; i < edgeDim.length; i++) {
      const u = engine.edgeSrc[i]!;
      const v = engine.edgeDst[i]!;
      const target = zeroMatchSearch
        ? 0.85
        : Number(isEdgeDimmed(u, v, activeIdx));
      edgeDim[i] = edgeDim[i]! + (target - edgeDim[i]!) * t;
    }
    fadeStart = now;
    if (t === 1) fadeEnd = 0;
  }

  let measuredFont = "";
  const draw = (): void => {
    const entrance = 1 - (1 - entranceElapsed / entranceDuration) ** 2;
    const ctx = syncCanvasResolution();
    if (!ctx) {
      projectScreenGeometry(entrance);
      syncOverlayPositions();
      return;
    }

    const pal = getPalette();
    const opacity = 0.15 + 0.85 * entrance;
    const fontSize = mode === "compact" ? 11 : 12;
    const activeFontSize = fontSize + 3;
    const baseFont = `${fontSize}px ${pal.fontFamily}`;
    const activeFont = `600 ${activeFontSize}px ${pal.fontFamily}`;
    if (measuredFont !== baseFont && typeof ctx.measureText === "function") {
      ctx.font = baseFont;
      for (let i = 0; i < nCount; i++) {
        titleWidths[i] = ctx.measureText(engine.nodes[i]!.title).width;
      }
      engine.setLabelMetrics(titleWidths, activeFontSize);
      activeWidths.length = 0;
      measuredFont = baseFont;
    }
    projectScreenGeometry(entrance);
    const viewW = engine.width;
    const viewH = engine.height;

    ctx.clearRect(0, 0, viewW, viewH);

    // Paint unrelated edges first so highlighted connections remain visible.
    const activeIndex = getEffectiveFocusIndex();
    const eCount = engine.edges.length;
    const drawEdgePass = (kind: number, dimmedPass: boolean) => {
      ctx.save();
      const incident = activeIndex >= 0 && !dimmedPass;
      const alpha = incident ? 0.95 : kind === 1 ? 0.85 : 0.52;
      ctx.strokeStyle = incident
        ? pal.accent
        : kind === 1
          ? pal.embed
          : pal.edge;
      if (kind === 1) ctx.setLineDash([4, 4]);
      let batchAlpha = -1;
      let batchWidth = -1;
      let hasPath = false;
      for (let e = 0; e < eCount; e += 1) {
        if (engine.edgeKind[e] !== kind) continue;
        const u = engine.edgeSrc[e]!;
        const v = engine.edgeDst[e]!;
        if (isEdgeDimmed(u, v, activeIndex) !== dimmedPass) continue;
        const ux = screenX[u]!;
        const uy = screenY[u]!;
        const vx = screenX[v]!;
        const vy = screenY[v]!;
        const nextWidth = engine.edgeStrokeWidth[e]!;
        if (
          (ux < -nextWidth && vx < -nextWidth) ||
          (ux > viewW + nextWidth && vx > viewW + nextWidth) ||
          (uy < -nextWidth && vy < -nextWidth) ||
          (uy > viewH + nextWidth && vy > viewH + nextWidth)
        ) {
          continue;
        }
        const nextAlpha = opacity * (alpha + (0.1 - alpha) * edgeDim[e]!);
        if (
          !hasPath ||
          Math.abs(nextAlpha - batchAlpha) > 1e-4 ||
          nextWidth !== batchWidth
        ) {
          if (hasPath) ctx.stroke();
          ctx.beginPath();
          ctx.globalAlpha = nextAlpha;
          ctx.lineWidth = nextWidth;
          batchAlpha = nextAlpha;
          batchWidth = nextWidth;
          hasPath = true;
        }
        ctx.moveTo(ux, uy);
        ctx.lineTo(vx, vy);
      }
      if (hasPath) ctx.stroke();
      ctx.restore();
    };
    if (activeIndex >= 0 || hasActiveSearch) {
      drawEdgePass(0, true);
      drawEdgePass(1, true);
    }
    if (!(hasActiveSearch && searchMatchCount === 0)) {
      drawEdgePass(0, false);
      drawEdgePass(1, false);
    }

    // Batch visible discs of matching opacity, then paint accented discs on top.
    const isNodeAccented = (idx: number): boolean =>
      idx === activeIndex || (hasActiveSearch && searchMatches[idx] === 1);
    const hasAccentedNodes =
      activeIndex >= 0 || (hasActiveSearch && searchMatchCount > 0);

    const drawNodePass = (accentPass: boolean) => {
      ctx.save();
      let batchAlpha = -1;
      let hasArc = false;
      ctx.fillStyle = accentPass ? pal.accent : pal.node;
      for (let i = 0; i < nCount; i += 1) {
        const isAccent = isNodeAccented(i);
        if (isAccent !== accentPass) continue;
        const sx = screenX[i]!;
        const sy = screenY[i]!;
        const r = screenR[i]!;
        if (sx + r < 0 || sx - r > viewW || sy + r < 0 || sy - r > viewH) {
          continue;
        }
        const alpha = opacity * (1 - 0.78 * nodeDim[i]!);
        if (!hasArc || alpha !== batchAlpha) {
          if (hasArc) ctx.fill();
          ctx.beginPath();
          ctx.globalAlpha = batchAlpha = alpha;
          hasArc = true;
        }
        ctx.moveTo(sx + r, sy);
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
      }
      if (hasArc) ctx.fill();
      ctx.restore();
    };
    drawNodePass(false);
    if (hasAccentedNodes) drawNodePass(true);

    ctx.save();
    ctx.textBaseline = "top";
    ctx.textAlign = "center";
    ctx.strokeStyle = pal.surface;
    ctx.lineWidth = 2;
    ctx.lineJoin = "round";
    // Text stays the same size while zooming. Check the final screen positions,
    // reserving the active title first even though it paints last.
    let count = 0;
    const top = (i: number) => screenY[i]! + screenR[i]! + 3;
    ctx.font = activeFont;
    const activeWidth =
      activeIndex >= 0 && measuredFont
        ? (activeWidths[activeIndex] ??= ctx.measureText(
            engine.nodes[activeIndex]!.title,
          ).width)
        : 0;
    const reserve = (i: number, w: number, h: number): boolean => {
      const x = screenX[i]!;
      const y = top(i);
      if (y > viewH || y + h < 0 || x + w / 2 < 0 || x - w / 2 > viewW)
        return false;
      for (let k = 0; k < count; k++) {
        const other = acceptedTitles[k]!;
        const active = other === activeIndex;
        const otherY = top(other);
        if (
          y >= otherY + (active ? activeFontSize : fontSize) + 1 ||
          otherY >= y + h + 1
        )
          continue;
        const otherW = active ? activeWidth : titleWidths[other]!;
        if (Math.abs(screenX[other]! - x) < (w + otherW) / 2 + 2) return false;
      }
      acceptedTitles[count++] = i;
      return true;
    };
    const showActive =
      activeIndex >= 0 && reserve(activeIndex, activeWidth, activeFontSize);
    ctx.font = baseFont;
    ctx.fillStyle = pal.muted;
    const drawTitleFor = (i: number): void => {
      if (i === activeIndex || !reserve(i, titleWidths[i]!, fontSize)) return;
      const tx = screenX[i]!;
      const ty = top(i);
      const title = engine.nodes[i]!.title;
      ctx.globalAlpha = opacity * (1 - 0.78 * nodeDim[i]!);
      ctx.strokeText(title, tx, ty);
      ctx.fillText(title, tx, ty);
    };
    if (hasActiveSearch && searchMatchCount > 0) {
      for (const i of titlePriority) {
        if (searchMatches[i] === 1) drawTitleFor(i);
      }
    }
    for (const i of titlePriority) {
      if (hasActiveSearch && searchMatches[i] === 1) continue;
      drawTitleFor(i);
    }
    if (showActive) {
      const tx = screenX[activeIndex]!;
      const ty = top(activeIndex);
      const title = engine.nodes[activeIndex]!.title;
      ctx.globalAlpha = opacity;
      ctx.font = activeFont;
      ctx.strokeText(title, tx, ty);
      ctx.fillStyle = pal.fg;
      ctx.fillText(title, tx, ty);
    }
    ctx.restore();
    syncOverlayPositions();
  };

  function scheduleDraw(): void {
    if (bag.isDestroyed || rafId !== null) return;
    if (typeof win.requestAnimationFrame !== "function") {
      advanceHighlight(fadeEnd);
      draw();
      return;
    }
    rafId = win.requestAnimationFrame((now) => {
      rafId = null;
      if (
        !activityPaused &&
        !needsInitialLayout &&
        entranceElapsed < entranceDuration
      ) {
        if (lastEntranceFrame !== null) {
          entranceElapsed = Math.min(
            entranceDuration,
            entranceElapsed + now - lastEntranceFrame,
          );
        }
        lastEntranceFrame = now;
      }
      if (simulate && !activityPaused) simulate = engine.step();
      advanceHighlight(now);
      if (zoom) {
        const t = Math.min(1, Math.max(0, (now - zoom.start) / 250));
        const eased = 1 - (1 - t) ** 3;
        const scale = zoom.from * (zoom.to / zoom.from) ** eased;
        engine.zoomAt(zoom.x, zoom.y, scale / engine.transform.scale);
        syncScaleAttr();
        if (t === 1) zoom = null;
      }
      draw();
      if (
        !activityPaused &&
        (simulate ||
          fadeEnd ||
          zoom ||
          (!needsInitialLayout && entranceElapsed < entranceDuration))
      )
        scheduleDraw();
    });
  }

  const cancelRaf = (): void => {
    if (rafId !== null) win.cancelAnimationFrame(rafId);
    rafId = null;
    simulate = false;
    lastEntranceFrame = null;
    zoom = null;
    advanceHighlight(fadeEnd);
  };

  const ensureLoop = (): void => {
    if (activityPaused || reduced || bag.isDestroyed) return;
    simulate = true;
    scheduleDraw();
  };

  bag.add(cancelRaf);

  const syncScaleAttr = () => {
    const scale = String(Math.round(engine.transform.scale * 100) / 100);
    if (container.dataset["graphScale"] !== scale)
      container.dataset["graphScale"] = scale;
  };

  // Pointer drag, hover, pan, and wheel zoom with real native <a> links
  let dragState: {
    pointerId: number;
    nodeIndex: number;
    startX: number;
    startY: number;
    moved: boolean;
    stageLeft: number;
    stageTop: number;
  } | null = null;

  const stageCoords = (ev: MouseEvent): [number, number] => {
    const rect = stage.getBoundingClientRect();
    return [ev.clientX - rect.left, ev.clientY - rect.top];
  };

  const touches = new Map<number, [number, number]>();
  let pinchDistance = 0;
  const pinch = () => {
    const [a, b] = [...touches.values()];
    if (!a || !b) return 0;
    const distance = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (pinchDistance && distance) {
      engine.zoomAt(
        (a[0] + b[0]) / 2,
        (a[1] + b[1]) / 2,
        distance / pinchDistance,
      );
      syncScaleAttr();
      scheduleDraw();
    }
    return distance;
  };

  const hitNodeIndex = (ev: MouseEvent, sx: number, sy: number): number => {
    if (ev.target instanceof Element) {
      const link = ev.target.closest(".aui-graph__node-link");
      if (link) {
        const idx = nodeIndexByEl.get(link);
        if (idx !== undefined) return idx;
      }
    }
    return engine.hitTest(sx, sy);
  };

  bag.listen(stage, "pointermove", (ev: PointerEvent) => {
    if (dragState && dragState.pointerId === ev.pointerId) {
      const sx = ev.clientX - dragState.stageLeft;
      const sy = ev.clientY - dragState.stageTop;
      const dx = sx - dragState.startX;
      const dy = sy - dragState.startY;
      if (!dragState.moved && Math.hypot(dx, dy) > 4) {
        dragState.moved = true;
      }
      if (!dragState.moved) return;
      if (dragState.nodeIndex !== -1) {
        engine.pinNode(
          dragState.nodeIndex,
          engine.screenToWorldX(sx),
          engine.screenToWorldY(sy),
        );
        engine.reheat(0.25);
        if (reduced) {
          draw();
        } else {
          ensureLoop();
        }
      } else if (mode !== "compact" || ev.pointerType === "mouse") {
        engine.panBy(dx, dy);
        dragState.startX = sx;
        dragState.startY = sy;
        scheduleDraw();
      }
      return;
    }

    const [sx, sy] = stageCoords(ev);
    if (touches.has(ev.pointerId)) {
      touches.set(ev.pointerId, [sx, sy]);
      if (touches.size === 2) {
        pinchDistance = pinch();
        return;
      }
    }

    pointerIndex = hitNodeIndex(ev, sx, sy);
    setHighlight(pointerIndex >= 0 ? pointerIndex : focusedIndex);
  });

  bag.listen(stage, "pointerleave", () => {
    pointerIndex = -1;
    if (!dragState) setHighlight(focusedIndex);
  });

  function zoomBy(x: number, y: number, factor: number): void {
    const from = engine.transform.scale;
    const to = Math.max(0.45, Math.min(3, (zoom?.to ?? from) * factor));
    if (
      activityPaused ||
      reduced ||
      typeof win.requestAnimationFrame !== "function"
    ) {
      engine.zoomAt(x, y, to / from);
      syncScaleAttr();
    } else {
      zoom = { x, y, from, to, start: win.performance.now() };
    }
    scheduleDraw();
  }

  bag.listen(stage, "dblclick", (ev: MouseEvent) => {
    if (ev.button || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const [x, y] = stageCoords(ev);
    if (hitNodeIndex(ev, x, y) !== -1) return;
    ev.preventDefault();
    zoomBy(x, y, ev.shiftKey ? 0.5 : 2);
  });
  bag.listen(overlay, "keydown", (ev: KeyboardEvent) => {
    if (
      ev.ctrlKey ||
      ev.metaKey ||
      ev.altKey ||
      ev.isComposing ||
      focusedIndex < 0
    )
      return;
    if (ev.key !== "+" && ev.key !== "=" && ev.key !== "-") return;
    ev.preventDefault();
    zoomBy(
      screenX[focusedIndex]!,
      screenY[focusedIndex]!,
      ev.key === "-" ? 0.5 : 2,
    );
  });

  bag.listen(stage, "pointerdown", (ev: PointerEvent) => {
    // Preserve native right-click context menu, middle-click, and modifier-click on <a> links
    if (
      ev.button !== 0 ||
      ev.ctrlKey ||
      ev.metaKey ||
      ev.altKey ||
      ev.shiftKey
    ) {
      return;
    }
    const rect = stage.getBoundingClientRect();
    const sx = ev.clientX - rect.left;
    const sy = ev.clientY - rect.top;
    zoom = null;
    justDraggedNode = -1;
    if (pinnedFocusIndex >= 0) {
      pinnedFocusIndex = -1;
      triggerHighlightTransition();
    }
    if (mode !== "compact" && ev.pointerType === "touch") {
      touches.set(ev.pointerId, [sx, sy]);
      if (touches.size > 1) {
        finishDrag(false);
        pinchDistance = pinch();
        return;
      }
    }
    const hit = hitNodeIndex(ev, sx, sy);
    // On compact graphs only the current note takes a touch drag away from page scrolling.
    if (
      mode === "compact" &&
      ev.pointerType === "touch" &&
      (hit < 0 || hit !== engine.currentIndex || !ev.isPrimary)
    )
      return;
    if (dragState) return;
    // Capture the actual link so a stationary press still produces a native click.
    const target = ev.target instanceof win.Element ? ev.target : stage;
    try {
      target.setPointerCapture?.(ev.pointerId);
    } catch {
      // A pointer can already be inactive. Window listeners also cover uncaptured releases.
    }
    dragState = {
      pointerId: ev.pointerId,
      nodeIndex: hit,
      startX: sx,
      startY: sy,
      moved: false,
      stageLeft: rect.left,
      stageTop: rect.top,
    };
  });

  let dragClearTimer: ReturnType<typeof setTimeout> | undefined;
  bag.add(() => {
    if (dragClearTimer !== undefined) clearTimeout(dragClearTimer);
  });

  function finishDrag(suppressClick: boolean) {
    const ended = dragState;
    dragState = null;
    if (!ended?.moved || ended.nodeIndex === -1) return;
    engine.unpinNode(ended.nodeIndex);
    if (suppressClick) {
      justDraggedNode = ended.nodeIndex;
      if (dragClearTimer !== undefined) clearTimeout(dragClearTimer);
      dragClearTimer = setTimeout(() => {
        dragClearTimer = undefined;
        justDraggedNode = -1;
      }, 0);
    }
    draw();
  }
  const endPointer = (ev: PointerEvent) => {
    if (touches.delete(ev.pointerId)) pinchDistance = 0;
    if (dragState?.pointerId === ev.pointerId)
      finishDrag(ev.type === "pointerup");
  };
  bag.listen(stage, "lostpointercapture", endPointer);
  bag.listen(win, "pointercancel", endPointer, true);
  bag.listen(win, "pointerup", endPointer, true);
  bag.listen(win, "blur", () => {
    touches.clear();
    pinchDistance = 0;
    pointerIndex = -1;
    finishDrag(false);
    setHighlight(focusedIndex);
  });

  // Refresh cached palette when theme attributes or system color scheme change via core's shared document hub
  const refreshTheme = () => {
    palette = null;
    scheduleDraw();
  };
  bag.add(
    observeThemeAncestors(container, refreshTheme, { includeSelf: true }),
  );
  if (typeof forcedColors?.addEventListener === "function")
    bag.listen(forcedColors, "change", refreshTheme);

  bag.listen(
    stage,
    "wheel",
    (ev: WheelEvent) => {
      if (
        !engine.shouldConsumeWheel({
          ctrlKey: ev.ctrlKey,
          metaKey: ev.metaKey,
        })
      ) {
        return;
      }
      ev.preventDefault();
      const [sx, sy] = stageCoords(ev);
      zoom = null;
      const unit =
        ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? engine.height : 1;
      const factor = 2 ** Math.max(-1, Math.min(1, (-ev.deltaY * unit) / 500));
      engine.zoomAt(sx, sy, factor);
      syncScaleAttr();
      scheduleDraw();
    },
    { passive: false },
  );

  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => {
      const nextW = stage.clientWidth;
      const nextH = stage.clientHeight;
      if (nextW > 0 && nextH > 0) {
        if (needsInitialLayout) {
          needsInitialLayout = false;
          engine.resetLayout(nextW, nextH);
          draw();
          ensureLoop();
        } else if (
          Math.abs(nextW - engine.width) >= 1 ||
          Math.abs(nextH - engine.height) >= 1
        ) {
          engine.resize(nextW, nextH);
          draw();
        }
      }
    });
    ro.observe(stage);
    bag.add(() => ro.disconnect());
  }

  void doc.fonts?.ready.then(() => {
    if (bag.isDestroyed) return;
    measuredFont = "";
    if (!activityPaused || reduced) draw();
  });

  bag.add(
    observeGraphActivity({
      container,
      mode,
      ...(options.reducedMotion !== undefined && {
        reducedMotion: options.reducedMotion,
      }),
      onStateChange: (paused, reduceMotion) => {
        const finishEntrance = reduceMotion && !reduced;
        reduced = reduceMotion;
        activityPaused = paused;
        if (paused) {
          cancelRaf();
          if (finishEntrance) {
            entranceElapsed = entranceDuration;
            draw();
          }
        } else {
          ensureLoop();
        }
      },
    }),
  );

  container.dataset["graphReady"] = "true";
  syncScaleAttr();

  draw();
  ensureLoop();

  return {
    status: outcome.status,
    partial: isPartial,
    get scale() {
      return Math.round(engine.transform.scale * 100) / 100;
    },
    get paused() {
      return activityPaused;
    },
    get disposed() {
      return bag.isDestroyed;
    },
    setSearchQuery,
    focusNode,
    redraw: () => {
      palette = null;
      draw();
    },
    destroy: () => bag.destroy(),
  };
}
