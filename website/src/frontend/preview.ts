import {
  createHoverPreviewController,
  type MountedPreviewCard,
  type PreviewCardMountContext,
  type PreviewCatalog,
} from "./vendor/pretty-aui/wikilink/preview.js";
import { fetchJson, parseCatalogPayload } from "./data";
import { requireSiteUrl } from "./urls";

const PREVIEW_ANCHOR_SELECTOR = ".website-link[data-note-id]";
let dispose: (() => void) | undefined;

async function loadCatalog(signal: AbortSignal): Promise<PreviewCatalog> {
  const payload = parseCatalogPayload(await fetchJson(requireSiteUrl("preview"), signal, 8_388_608));
  return new Map(payload.notes.map((note) => [note.id, note]));
}

function mountPreviewCard(ctx: PreviewCardMountContext): MountedPreviewCard {
  const surface = document.createElement("aside");
  surface.className = "aui-root aui-hover-preview";
  surface.dataset.notePreview = "";
  surface.dataset.depth = String(ctx.depth);
  surface.setAttribute("role", "dialog");
  surface.setAttribute("aria-label", ctx.entry.title);

  const header = document.createElement("header");
  header.className = "aui-hover-preview__header";

  const h2 = document.createElement("h2");
  h2.className = "aui-hover-preview__title";
  const titleLink = document.createElement("a");
  titleLink.className = "aui-hover-preview__title-link";
  titleLink.href = ctx.entry.url;
  titleLink.tabIndex = -1;
  titleLink.textContent = ctx.entry.title;
  h2.appendChild(titleLink);
  header.appendChild(h2);

  if (ctx.entry.description) {
    const desc = document.createElement("p");
    desc.className = "aui-hover-preview__description";
    desc.textContent = ctx.entry.description;
    header.appendChild(desc);
  }

  const body = document.createElement("div");
  body.className = "aui-hover-preview__body";
  body.tabIndex = -1;
  const summaryP = document.createElement("p");
  summaryP.textContent = ctx.entry.preview;
  body.appendChild(summaryP);

  titleLink.addEventListener("keydown", (event) => {
    if (event.key === "Tab" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      body.focus({ preventScroll: true });
    }
  });

  surface.append(header, body);
  surface.dataset.open = "true";
  (ctx.anchor.closest("dialog[open]") ?? document.body).appendChild(surface);

  const truncatedLabel = document.querySelector<HTMLElement>('meta[name="website:preview"]')?.dataset.truncatedLabel;
  return {
    surface,
    scrollBody: body,
    setBodyFragment(fragment, truncated) {
      body.replaceChildren(fragment);
      if (truncated && truncatedLabel) {
        const notice = document.createElement("p");
        notice.textContent = truncatedLabel;
        body.append(notice);
      }
      body.dataset.previewBodyReady = "true";
    },
    setBodyError() {
      body.dataset.previewBodyError = "true";
    },
    focusFirstControl() {
      titleLink.tabIndex = 0;
      body.tabIndex = 0;
      titleLink.focus({ preventScroll: true });
    },
    destroy() {
      surface.remove();
    },
  };
}

export function initialisePreviews(): () => void {
  dispose?.();
  const controller = createHoverPreviewController({
    root: document,
    anchorSelector: PREVIEW_ANCHOR_SELECTOR,
    loadCatalog,
    mountCard: mountPreviewCard,
  });
  const focused = document.activeElement;
  if (focused instanceof HTMLAnchorElement && focused.matches(PREVIEW_ANCHOR_SELECTOR)) {
    focused.setAttribute("aria-keyshortcuts", "Alt+ArrowDown");
    void controller.openForAnchor(focused, { expandBody: false });
  }
  function cleanup() {
    controller.destroy();
    if (dispose === cleanup) dispose = undefined;
  }
  dispose = cleanup;
  return cleanup;
}
