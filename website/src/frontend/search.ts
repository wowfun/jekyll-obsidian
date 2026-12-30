import { requireSiteUrl } from "./urls";
import type { SearchWorkerRequest, SearchWorkerResponse } from "./search-protocol";
import { enhanceSearchPanel } from "./ui/search-dialog";

interface SearchSession {
  worker: Worker;
  ready: Promise<void>;
  dispose: () => void;
}

const sessions = new WeakMap<HTMLDialogElement, SearchSession>();
const initializations = new WeakMap<HTMLDialogElement, Promise<void>>();
const retryHandlers = new WeakMap<HTMLDialogElement, () => void>();

function createSession(onFailure: () => void, listeners: AbortController): SearchSession {
  const worker = new Worker(requireSiteUrl("search-worker"), { type: "module" });
  let resolveReady: (() => void) | undefined;
  let rejectReady: ((error: Error) => void) | undefined;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const fail = (error: Error) => { clearTimeout(timer); rejectReady?.(error); onFailure(); };
  const timer = setTimeout(() => fail(new Error("Search worker initialization timed out")), 15_000);
  const onMessage = (event: MessageEvent<SearchWorkerResponse>) => {
    if (event.data.type === "ready") { clearTimeout(timer); resolveReady?.(); }
    if (event.data.type === "error") fail(new Error(event.data.message));
  };
  const onError = () => fail(new Error("Search worker failed"));
  worker.addEventListener("message", onMessage);
  worker.addEventListener("error", onError);
  worker.addEventListener("messageerror", onError);
  return { worker, ready, dispose() {
    listeners.abort();
    clearTimeout(timer);
    rejectReady?.(new DOMException("Search session disposed", "AbortError"));
    worker.removeEventListener("message", onMessage);
    worker.removeEventListener("error", onError);
    worker.removeEventListener("messageerror", onError);
    worker.terminate();
  } };
}

export function disposeSearch(dialog: HTMLDialogElement): void {
  const session = sessions.get(dialog);
  sessions.delete(dialog);
  initializations.delete(dialog);
  session?.dispose();
  const retry = retryHandlers.get(dialog);
  if (retry) dialog.querySelector("[data-search-input]")?.removeEventListener("input", retry);
  retryHandlers.delete(dialog);
  delete dialog.dataset.searchReady;
}

export function activateSearch(dialog: HTMLDialogElement): Promise<void> {
  const pending = initializations.get(dialog);
  if (pending) return pending;
  const retry = retryHandlers.get(dialog);
  if (retry) {
    dialog.querySelector("[data-search-input]")?.removeEventListener("input", retry);
    retryHandlers.delete(dialog);
  }
  const initialization = initialiseSearch(dialog).catch((error: unknown) => {
    if (initializations.get(dialog) === initialization) initializations.delete(dialog);
    throw error;
  });
  initializations.set(dialog, initialization);
  return initialization;
}

async function initialiseSearch(dialog: HTMLDialogElement): Promise<void> {
  const input = dialog.querySelector<HTMLInputElement>("[data-search-input]");
  const results = dialog.querySelector<HTMLElement>("[data-search-results]");
  const status = dialog.querySelector<HTMLElement>("[data-search-status]");
  if (!input || !results || !status) {
    throw new Error("Search dialog is missing its input, results, or status element");
  }

  status.textContent = dialog.dataset.searchLoading || "Loading notebook index…";
  const listeners = new AbortController();
  let session: SearchSession | undefined;
  const fail = () => {
    if (session && sessions.get(dialog) !== session) return;
    session?.dispose();
    sessions.delete(dialog);
    initializations.delete(dialog);
    delete dialog.dataset.searchReady;
    results.replaceChildren();
    status.textContent = dialog.dataset.searchRetry || "Search is unavailable. Edit your query to try again.";
    const retry = () => { void activateSearch(dialog).catch(() => {}); };
    retryHandlers.set(dialog, retry);
    input.addEventListener("input", retry, { once: true });
  };
  try { session = createSession(fail, listeners); }
  catch (error) { fail(); throw error; }
  sessions.set(dialog, session);
  try {
    session.worker.postMessage({ type: "init", url: requireSiteUrl("search") } satisfies SearchWorkerRequest);
    await session.ready;
  } catch (error) {
    fail();
    // postMessage can throw before the readiness promise is awaited.
    await session.ready.catch(() => {});
    throw error;
  }
  if (sessions.get(dialog) !== session) return;
  const active = session;
  dialog.dataset.searchReady = "true";

  const panel = enhanceSearchPanel({
    container: dialog,
    input,
    results,
    status,
    onQuery(queryText, queryId) {
      try {
        active.worker.postMessage({
          type: "query",
          id: queryId,
          query: queryText,
        } satisfies SearchWorkerRequest);
      } catch {
        fail();
      }
    },
  });

  listeners.signal.addEventListener("abort", () => panel.destroy(), { once: true });

  active.worker.addEventListener(
    "message",
    (event: MessageEvent<SearchWorkerResponse>) => {
      const message = event.data;
      if (message.type !== "results") return;
      panel.applyResults({
        id: message.id,
        results: message.results,
        ...(message.total === undefined ? {} : { total: message.total }),
        ...(message.limited === undefined ? {} : { limited: message.limited }),
      });
    },
    { signal: listeners.signal },
  );

  panel.triggerQuery(false);
}
