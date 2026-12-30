import {
  parseLocalGraphTemplate,
  validateGraphPayload,
  type ValidatedGraphOutcome,
} from "./vendor/pretty-aui/wikilink/graph.js";
import { isComposingKeyEvent } from "./vendor/pretty-aui/core/dom.js";
import { fetchJson, parseGraphPayload } from "./data";
import { openWebsiteDialog } from "./dialogs";
import { mountRelationshipGraph } from "./ui/relationship-graph";
import { requireSiteUrl } from "./urls";

const documentController = Symbol.for("jekyll-obsidian.graph-controller");
const GLOBAL_GRAPH_MAX_BYTES = 524_288;

function withCurrentId(outcome: ValidatedGraphOutcome, currentId: string): ValidatedGraphOutcome {
  if (outcome.status === "stats_only") return outcome;
  const resolved = outcome.nodes.some((node) => node.id === currentId) ? currentId : null;
  return resolved === outcome.currentId ? outcome : { ...outcome, currentId: resolved };
}

export function initialiseGraphs(): () => void {
  const controlledDocument = document as Document & { [documentController]?: () => void };
  controlledDocument[documentController]?.();

  const section = document.querySelector<HTMLElement>("[data-local-graph-section]");
  const atlas = document.querySelector<HTMLElement>("[data-global-graph-view]");
  const allOpeners = [...document.querySelectorAll<HTMLElement>("[data-graph-open]")];
  if (!section && !atlas && allOpeners.length === 0) return () => {};

  const compact = section?.querySelector<HTMLElement>("[data-graph-view]") ?? null;
  const template = section?.querySelector<HTMLTemplateElement>("template[data-local-graph-data]") ?? null;
  const currentId = compact?.dataset.currentNoteId ?? "";
  const playMotion = new URLSearchParams(window.location.search).get("graph-motion") === "on";
  const disposers = new Map<HTMLElement, () => void>();
  function clear(view: HTMLElement) {
    disposers.get(view)?.();
    disposers.delete(view);
  }

  function showFailure(view: HTMLElement) {
    clear(view);
    const status = view.querySelector<HTMLElement>("[data-graph-status]");
    const original = status?.textContent ?? "";
    view.dataset.graphError = "true";
    if (status) status.textContent = view.dataset.graphUnavailable ?? "";
    disposers.set(view, () => {
      delete view.dataset.graphError;
      if (status) status.textContent = original;
    });
  }

  function render(container: HTMLElement, outcome: ValidatedGraphOutcome) {
    clear(container);
    const d = container.dataset;
    const graph = mountRelationshipGraph({
      container,
      outcome,
      ...(d.graphSearchable === "true" && { searchable: true }),
      labels: {
        ...(d.graphTitle && { title: d.graphTitle }),
        ...(d.graphDescription && { description: d.graphDescription }),
        ...(d.graphPartialSummary && { partialSummary: d.graphPartialSummary }),
        ...(d.graphSearchPlaceholder && { searchPlaceholder: d.graphSearchPlaceholder }),
        ...(d.graphSearchAria && { searchAriaLabel: d.graphSearchAria }),
        ...(d.graphSearchCount && { searchCount: d.graphSearchCount }),
        ...(d.graphNodeLabel && { nodeAria: d.graphNodeLabel }),
        // The validator can return totals without an interactive graph.
        ...(d.graphSummary && { summary: d.graphSummary, statsOnly: d.graphSummary }),
        ...(d.graphUnavailable && { unavailable: d.graphUnavailable, statsOnlyUnknown: d.graphUnavailable }),
      },
      ...(playMotion && { reducedMotion: false }),
      applyRootClass: false,
    });
    disposers.set(container, graph.destroy);
  }

  let local: ValidatedGraphOutcome | undefined;
  if (compact) {
    try {
      if (!template || !currentId) throw new Error("Missing local graph data");
      local = parseLocalGraphTemplate(template, currentId);
      render(compact, local);
    } catch {
      showFailure(compact);
    }
  }

  let cached: { url: string; outcome: ValidatedGraphOutcome } | undefined;
  let pending: AbortController | undefined;

  // The atlas moves its live graph into the dialog. Note pages mount a
  // temporary graph on demand, so each page has at most one global request.
  async function mountGlobal(view: HTMLElement) {
    pending?.abort();
    const request = new AbortController();
    pending = request;
    clear(view);
    try {
      const url = requireSiteUrl("graph");
      if (cached?.url !== url) {
        const payload = await fetchJson(url, request.signal, GLOBAL_GRAPH_MAX_BYTES);
        request.signal.throwIfAborted();
        cached = { url, outcome: validateGraphPayload(parseGraphPayload(payload), "global") };
      }
      render(view, withCurrentId(cached.outcome, currentId));
    } catch {
      if (!request.signal.aborted) showFailure(view);
    } finally {
      if (pending === request) pending = undefined;
    }
  }
  if (atlas) void mountGlobal(atlas);

  // The native dialog checks defaultPrevented on document capture. Reserve
  // Escape for a populated filter and let the recipe clear it on the input.
  function reserveFilterEscape(event: KeyboardEvent) {
    if (event.key !== "Escape" || isComposingKeyEvent(event)) return;
    const input = event.target;
    if (input instanceof HTMLInputElement && input.matches("[data-graph-search]") && input.value) {
      event.preventDefault();
    }
  }
  window.addEventListener("keydown", reserveFilterEscape, true);

  const handleOpen = (event: Event) => {
    const opener = event.currentTarget;
    if (!(opener instanceof HTMLElement)) return;
    const requested = opener.dataset.graphOpen;
    if (requested !== "local" && requested !== "global") return;
    event.preventDefault();
    const dialog = openWebsiteDialog(requested === "global" ? "graph-global" : "graph-local", opener);
    const view = dialog?.querySelector<HTMLElement>(`[data-graph-dialog-view="${requested}"]`);
    if (requested === "global" && atlas) {
      if (atlas.dataset.graphError) void mountGlobal(atlas);
      return;
    }
    if (!view) return;
    if (requested === "global") void mountGlobal(view);
    else if (local) render(view, local);
  };
  const openers = allOpeners;
  const localInteractive = local?.status === "complete" || local?.status === "partial";
  for (const opener of openers) {
    if (opener.dataset.graphOpen === "local" && !localInteractive) {
      opener.hidden = true;
    } else {
      opener.addEventListener("click", handleOpen);
    }
  }

  const dialogs = document.querySelectorAll<HTMLDialogElement>(
    'dialog[data-dialog="graph-global"], dialog[data-dialog="graph-local"]',
  );
  function handleClose(event: Event) {
    const dialog = event.currentTarget;
    // The native close event can arrive after another showModal().
    if (!(dialog instanceof HTMLDialogElement) || dialog.open) return;
    if (!atlas && dialog.dataset.dialog === "graph-global") pending?.abort();
    const view = dialog.querySelector<HTMLElement>("[data-graph-dialog-view]");
    if (view) clear(view);
  }
  for (const dialog of dialogs) dialog.addEventListener("close", handleClose);

  function cleanup() {
    if (controlledDocument[documentController] !== cleanup) return;
    delete controlledDocument[documentController];
    pending?.abort();
    window.removeEventListener("keydown", reserveFilterEscape, true);
    cached = undefined;
    for (const opener of openers) {
      opener.removeEventListener("click", handleOpen);
      if (opener.dataset.graphOpen === "local") opener.hidden = false;
    }
    for (const dialog of dialogs) dialog.removeEventListener("close", handleClose);
    window.removeEventListener("pagehide", handlePageHide);
    for (const dispose of disposers.values()) dispose();
    disposers.clear();
  }
  function handlePageHide(event: PageTransitionEvent) {
    if (!event.persisted) cleanup();
  }
  controlledDocument[documentController] = cleanup;
  window.addEventListener("pagehide", handlePageHide);
  return cleanup;
}
