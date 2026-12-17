import { initialiseDialogs, openWebsiteDialog } from "./dialogs";
import { initialiseOutline } from "./outline";
import { initialiseColorScheme } from "./color-scheme";
import { readSiteUrl } from "./urls";
import { initialiseLanguageSwitcher } from "./language-switcher";
import { initialiseRecommendations } from "./recommendations";
import { initialiseComments } from "./comments";
import { initialiseSidebar } from "./sidebar";
import { initialisePriorityNavigation } from "./priority-navigation";
import { initialisePageActions } from "./page-actions";
import { initialisePdfPreviews } from "./pdf-preview";
import { initialiseTweets } from "./tweets";
import { initialiseAnalytics } from "./analytics";
import { initialiseAutoHideScrollbars } from "./scrollbars";
import { initialiseBackToTop } from "./back-to-top";
import { disposeAll } from "./cleanup";
import { BEFORE_PAGE_CHANGE_EVENT, PAGE_CHANGE_EVENT } from "./page-navigation-events";

let pageFeatureGeneration = 0;
let cleanupPageFeatures: () => void = () => {};
let graphModule: Promise<typeof import("./graph")> | null = null;

function initialisePageFeatures(): void {
  const generation = ++pageFeatureGeneration;
  try { cleanupPageFeatures(); } catch (error) { console.error(error); }
  const cleanups: (() => void)[] = [];
  cleanupPageFeatures = () => disposeAll(cleanups);
  try {
    cleanups.push(initialiseDialogs());
    cleanups.push(initialiseAutoHideScrollbars());
    cleanups.push(initialiseOutline());
    cleanups.push(initialiseRecommendations());
    cleanups.push(initialiseComments());
    cleanups.push(initialisePageActions());
    cleanups.push(initialiseBackToTop());
    cleanups.push(initialisePdfPreviews());
    cleanups.push(initialiseTweets());
  } catch (error) {
    try { cleanupPageFeatures(); } catch (cleanupError) { throw new AggregateError([error, cleanupError], "Page feature initialization failed"); }
    throw error;
  }

  if (document.querySelector("[data-paged-archive], [data-filter-page]")) {
    void import("./archive-filters")
      .then(({ initialiseArchiveFilters }) => {
        if (generation === pageFeatureGeneration) cleanups.push(initialiseArchiveFilters());
      })
      .catch(() => {
        if (generation !== pageFeatureGeneration) return;
        const root = document.querySelector<HTMLElement>("[data-paged-archive], [data-filter-page]");
        let status = document.querySelector<HTMLElement>("[data-archive-status]")
          ?? document.querySelector<HTMLElement>("[data-filter-empty]");
        if (!status && root) {
          status = document.createElement("p");
          status.setAttribute("role", "status");
          status.dataset.archiveStatus = "";
          root.append(status);
        }
        if (status) {
          status.textContent = status.dataset.moduleUnavailable || root?.dataset.moduleUnavailable || "Archive controls could not be loaded. Reload the page to try again.";
          status.hidden = false;
        }
      });
  }

  if (document.querySelector("[data-favorites-ui]")) {
    void import("./favorite-controls")
      .then(({ initialiseFavorites }) => {
        if (generation === pageFeatureGeneration) cleanups.push(initialiseFavorites());
      })
      .catch(() => {
        if (generation !== pageFeatureGeneration) return;
        const status = document.querySelector<HTMLElement>("[data-favorite-status]");
        const ui = document.querySelector<HTMLElement>("[data-favorites-ui]");
        if (status) status.textContent = ui?.dataset.moduleUnavailable || "Favorites could not be loaded. Reload the page to try again.";
      });
  }

  // Unavailable enhancements leave the server-rendered content usable.
  const hasMermaid = document.querySelector("pre code.language-mermaid, [data-website-mermaid]");
  const hasMath = document.querySelector("[data-math], [data-math-style], .math-inline, .math-display");
  if (hasMermaid || hasMath || document.querySelector(".note-content pre")) {
    void import("./code-block-copy")
      .then(({ initialiseCodeBlockCopy }) => {
        if (generation === pageFeatureGeneration) cleanups.push(initialiseCodeBlockCopy());
      })
      .catch(() => {});
  }
  if (hasMermaid || document.querySelector(".note-content img[data-website-image]")) {
    void import("./media-viewer")
      .then(({ initialiseImageViewer, initialiseMediaViewerControls }) => {
        if (generation !== pageFeatureGeneration) return;
        cleanups.push(initialiseImageViewer());
        initialiseMediaViewerControls();
      })
      .catch(() => {});
  }
  if (readSiteUrl("preview")) {
    void import("./preview")
      .then(({ initialisePreviews }) => {
        if (generation === pageFeatureGeneration) initialisePreviews();
      })
      .catch(() => {});
  }
  if (hasMermaid) {
    void import("./mermaid")
      .then(({ renderMermaid }) => {
        if (generation === pageFeatureGeneration) return renderMermaid();
      })
      .catch(() => {});
  }
  if (hasMath) {
    void import("./math")
      .then(({ renderMath }) => {
        if (generation === pageFeatureGeneration) return renderMath();
      })
      .catch(() => {});
  }

  if (document.querySelector("[data-local-graph-section]")) graphModule ??= import("./graph");
  if (graphModule) {
    const pending = graphModule;
    void pending
      .then(({ initialiseGraphs }) => {
        if (generation === pageFeatureGeneration) {
          initialiseGraphs();
          delete document.documentElement.dataset.graphError;
        }
      })
      .catch(() => {
        if (graphModule === pending) graphModule = null;
        if (generation === pageFeatureGeneration) document.documentElement.dataset.graphError = "true";
      });
  }
}

export function initialiseWebsite(): void {
  document.documentElement.classList.remove("no-js");
  document.documentElement.classList.add("js");

  initialiseColorScheme();
  initialiseLanguageSwitcher();
  initialisePriorityNavigation();
  initialiseSidebar();
  initialiseAnalytics();
  initialisePageFeatures();
  document.addEventListener(PAGE_CHANGE_EVENT, initialisePageFeatures);
  document.addEventListener(BEFORE_PAGE_CHANGE_EVENT, () => {
    // Dispose against the old DOM, even if the commit fails before page-change.
    pageFeatureGeneration += 1;
    try { cleanupPageFeatures(); } catch (error) { console.error(error); }
  });

  if (document.querySelector("[data-site-navigation], [data-docs-navigation]")) {
    void import("./page-navigation")
      .then(({ initialisePageNavigation }) => initialisePageNavigation())
      .catch(() => {
        document.documentElement.dataset.pageNavigationError = "true";
      });
  }

  if (readSiteUrl("search")) {
    let searchPromise: Promise<typeof import("./search")> | null = null;
    let cleanupSearch = () => {};
    document.addEventListener(BEFORE_PAGE_CHANGE_EVENT, () => {
      cleanupSearch();
      cleanupSearch = () => {};
    });
    const openSearch = async (opener?: HTMLElement | null) => {
      const dialog = openWebsiteDialog("search", opener);
      if (!dialog) return;
      const pending = searchPromise ??= import("./search");
      const status = dialog.querySelector<HTMLElement>("[data-search-status]");
      try {
        const search = await pending;
        if (!dialog.isConnected) return;
        cleanupSearch = () => search.disposeSearch(dialog);
        // Worker failures render their own retry state inside the dialog.
        await search.activateSearch(dialog).catch(() => {});
      } catch {
        if (searchPromise === pending) searchPromise = null;
        if (status) status.textContent = dialog.dataset.searchUnavailable || "Search could not be loaded. Reload the page and try again.";
      }
    };

    document.addEventListener("click", (event) => {
      const target = event.target;
      const trigger = target instanceof Element ? target.closest<HTMLElement>("[data-search-open]") : null;
      if (!trigger) return;
      event.preventDefault();
      void openSearch(trigger);
    });

    document.addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLocaleLowerCase("und") === "k") {
        event.preventDefault();
        void openSearch();
      }
    });
  }

}
