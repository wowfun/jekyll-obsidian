import { createDisposeBag } from "./vendor/pretty-aui/core/dom.js";
import { trackAutoHideScrollbars } from "./vendor/pretty-aui/core/scroll.js";

const SCROLLBAR_IDLE_MS = 1200;
const owners = new WeakMap<Document, () => void>();

export function initialiseAutoHideScrollbars(doc: Document = document): () => void {
  owners.get(doc)?.();
  const bag = createDisposeBag();
  const view = doc.defaultView;
  const root = doc.documentElement;
  if (root.hasAttribute("data-auto-hide-root-scrollbar")) {
    const handle = trackAutoHideScrollbars({ container: root, idleMs: SCROLLBAR_IDLE_MS });
    bag.add(handle);
    if (view) {
      bag.listen(doc, "pointermove", (event) => {
        if (event.clientX >= view.innerWidth - 18) handle.reveal();
      }, { passive: true });
    }
    handle.reveal();
  }
  for (const el of doc.querySelectorAll<HTMLElement>("[data-auto-hide-scrollbar]")) {
    const handle = trackAutoHideScrollbars({ container: el, idleMs: SCROLLBAR_IDLE_MS });
    bag.add(handle);
    bag.listen(el, "focusin", handle.reveal);
    bag.listen(el, "pointermove", handle.reveal, { passive: true });
    handle.reveal();
  }
  const cleanup = () => {
    bag.destroy();
    if (owners.get(doc) === cleanup) owners.delete(doc);
  };
  owners.set(doc, cleanup);
  return cleanup;
}
