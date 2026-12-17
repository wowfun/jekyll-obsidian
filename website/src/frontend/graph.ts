import {
  parseLocalGraphTemplate,
  validateGraphPayload,
  type ValidatedGraphOutcome,
} from "./vendor/pretty-aui/wikilink/graph.js";
import { fetchJson, parseGraphPayload } from "./data";
import { openWebsiteDialog } from "./dialogs";
import { mountRelationshipGraph } from "./ui/relationship-graph";
import { requireSiteUrl } from "./urls";

const documentController = Symbol.for("jekyll-obsidian.graph-controller");

function withCurrentId(outcome: ValidatedGraphOutcome, currentId: string): ValidatedGraphOutcome {
  if (outcome.status !== "ready") return outcome;
  const resolved = outcome.nodes.some((node) => node.id === currentId) ? currentId : null;
  return resolved === outcome.currentId ? outcome : { ...outcome, currentId: resolved };
}

export function initialiseGraphs(): () => void {
  const controlledDocument = document as Document & { [documentController]?: () => void };
  controlledDocument[documentController]?.();

  const section = document.querySelector<HTMLElement>("[data-local-graph-section]");
  if (!section) return () => {};
  const compact = section.querySelector<HTMLElement>("[data-graph-view]");
  const template = section.querySelector<HTMLTemplateElement>("template[data-local-graph-data]");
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
      labels: {
        ...(d.graphTitle && { title: d.graphTitle }),
        ...(d.graphDescription && { description: d.graphDescription }),
        ...(d.graphSummary && { summary: d.graphSummary }),
        ...(d.graphNodeLabel && { nodeAria: d.graphNodeLabel }),
        ...(d.graphTooLarge && { truncated: d.graphTooLarge }),
        ...(d.graphUnavailable && { unavailable: d.graphUnavailable }),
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
  async function openGlobal(dialog: HTMLDialogElement, view: HTMLElement) {
    pending?.abort();
    const request = new AbortController();
    pending = request;
    clear(view);
    try {
      const url = requireSiteUrl("graph");
      if (cached?.url !== url) {
        const payload = await fetchJson(url, request.signal, 524_288);
        if (request.signal.aborted || !dialog.open) return;
        cached = { url, outcome: validateGraphPayload(parseGraphPayload(payload), "global") };
      }
      render(view, withCurrentId(cached.outcome, currentId));
    } catch {
      if (!request.signal.aborted && dialog.open) showFailure(view);
    } finally {
      if (pending === request) pending = undefined;
    }
  }

  const handleOpen = (event: Event) => {
    const opener = event.currentTarget;
    if (!(opener instanceof HTMLElement)) return;
    const requested = opener.dataset.graphOpen;
    if (requested !== "local" && requested !== "global") return;
    event.preventDefault();
    const dialog = openWebsiteDialog(requested === "global" ? "graph-global" : "graph-local", opener);
    const view = dialog?.querySelector<HTMLElement>(`[data-graph-dialog-view="${requested}"]`);
    if (!dialog || !view) return;
    if (requested === "global") void openGlobal(dialog, view);
    else if (local) render(view, local);
  };
  const openers = [...section.querySelectorAll<HTMLElement>("[data-graph-open]")];
  for (const opener of openers) {
    if (opener.dataset.graphOpen === "local" && local?.status !== "ready") {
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
    if (dialog.dataset.dialog === "graph-global") pending?.abort();
    const view = dialog.querySelector<HTMLElement>("[data-graph-dialog-view]");
    if (view) clear(view);
  }
  for (const dialog of dialogs) dialog.addEventListener("close", handleClose);

  function cleanup() {
    if (controlledDocument[documentController] !== cleanup) return;
    delete controlledDocument[documentController];
    pending?.abort();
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
