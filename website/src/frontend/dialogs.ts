import { bindNativeDialog, type DialogBehaviorHandle } from "./vendor/pretty-aui/core/native-dialog.js";

export type WebsiteDialogName = "search" | "browse" | "context" | "graph-global" | "graph-local" | "media" | "export";
const handles = new Map<HTMLDialogElement, DialogBehaviorHandle>();
let dispose: (() => void) | undefined;

function dialogFor(name: WebsiteDialogName) {
  return document.querySelector<HTMLDialogElement>(`dialog[data-dialog="${CSS.escape(name)}"]`);
}

function bind(dialog: HTMLDialogElement) {
  const existing = handles.get(dialog);
  if (existing) return existing;
  const rawName = dialog.dataset.dialog;
  const escapedName = rawName ? CSS.escape(rawName) : "";
  const contentHost = dialog.querySelector<HTMLElement>("[data-dialog-content]");
  const handle = bindNativeDialog({
    dialog,
    contentHost,
    template: contentHost && escapedName && dialog.dataset.hydrated !== "true"
      ? document.querySelector<HTMLTemplateElement>(`template[data-dialog-template="${escapedName}"]`) : null,
    movableContent: escapedName
      ? document.querySelector<HTMLElement>(`[data-dialog-movable="${escapedName}"]`) : null,
    onOpenChange(open) {
      if (open) dialog.dataset.hydrated = "true";
      if (!escapedName) return;
      for (const trigger of document.querySelectorAll(`[data-dialog-open="${escapedName}"][aria-expanded]`)) {
        trigger.setAttribute("aria-expanded", String(open));
      }
    },
  });
  handles.set(dialog, handle);
  return handle;
}

export function openWebsiteDialog(
  name: WebsiteDialogName,
  opener?: HTMLElement | null
): HTMLDialogElement | null {
  const dialog = dialogFor(name);
  if (!dialog) return null;
  if (name !== "browse" && document.querySelector(".website-dialog--navigation[open]")) closeWebsiteDialog("browse");
  bind(dialog).open(opener);
  return dialog;
}

export function closeWebsiteDialog(name: WebsiteDialogName): void {
  const dialog = dialogFor(name);
  if (!dialog) return;
  const handle = handles.get(dialog);
  handle?.close();
  if (dialog.open) dialog.close();
}

export function initialiseDialogs(): () => void {
  dispose?.();
  function click(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    const closer = event.target.closest("[data-dialog-close]");
    if (closer) {
      const dialog = closer.closest("dialog");
      if (dialog) bind(dialog).close();
      return;
    }
    const trigger = event.target.closest<HTMLElement>("[data-dialog-open]");
    const name = trigger?.dataset.dialogOpen as WebsiteDialogName | undefined;
    if (name && openWebsiteDialog(name, trigger)) event.preventDefault();
  }
  document.addEventListener("click", click);
  function cleanup() {
    if (dispose !== cleanup) return;
    dispose = undefined;
    document.removeEventListener("click", click);
    for (const handle of handles.values()) handle.destroy();
    handles.clear();
  }
  dispose = cleanup;
  return cleanup;
}
