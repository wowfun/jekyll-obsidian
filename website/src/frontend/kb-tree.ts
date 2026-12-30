import { PAGE_CHANGE_EVENT } from "./page-navigation-events";

type Entry = { item: HTMLLIElement; title: string };
const mounted = new WeakSet<HTMLElement>();

function dictionaryGroups(categories: HTMLElement) {
  const groups = new Map<string, Entry[]>();
  const seen = new Set<string>();
  for (const item of categories.querySelectorAll<HTMLLIElement>(".kb-tree__item")) {
    const link = item.querySelector<HTMLAnchorElement>("a[href]");
    if (!link || seen.has(link.href)) continue;
    seen.add(link.href);
    const title = link.textContent.trim();
    const [initial = ""] = title.normalize("NFKD");
    const key = /\p{Nd}/u.test(initial) ? "0–9"
      : /\p{L}/u.test(initial) && !/\p{Script=Han}/u.test(initial) ? initial.toUpperCase() : "#";
    const entries = groups.get(key) ?? [];
    entries.push({ item, title });
    groups.set(key, entries);
  }
  // A single group, or mostly unclassified titles, adds little to Browse.
  if (groups.size < 2 || (groups.get("#")?.length ?? 0) > seen.size / 2) return;
  return groups;
}

function dictionaryView(groups: Map<string, Entry[]>): HTMLElement {
  const order = new Intl.Collator(document.documentElement.lang || undefined, { numeric: true, sensitivity: "base" });
  const sections = document.createElement("div");
  sections.className = "kb-tree__sections";
  const letters = [...groups.keys()].filter(key => key !== "0–9" && key !== "#").sort(order.compare);
  for (const key of ["0–9", ...letters, "#"]) {
    const entries = groups.get(key);
    if (!entries) continue;
    const group = document.createElement("div");
    group.className = "kb-tree__group";
    const heading = document.createElement("div");
    heading.className = "kb-tree__group-head kb-tree__group-label";
    heading.textContent = key;
    heading.dir = "auto";
    const list = document.createElement("ul");
    list.className = "kb-tree__list";
    entries.sort((a, b) => order.compare(a.title, b.title));
    for (const { item } of entries) list.append(item.cloneNode(true));
    group.append(heading, list);
    sections.append(group);
  }
  return sections;
}

export function initialiseKbTree(): void {
  const home = document.querySelector<HTMLAnchorElement>(".site-mark")?.pathname ?? "/";
  const storageKey = `website:kb-tree:${home}`;
  let mode = "categories";
  try {
    if (localStorage.getItem(storageKey) === "dictionary") mode = "dictionary";
  } catch { /* Storage is optional. */ }

  function mount() {
    const tree = document.querySelector<HTMLElement>(".kb-tree");
    if (!tree || mounted.has(tree)) return;
    const modes = tree.querySelector<HTMLElement>(".kb-tree__modes");
    const categories = tree.querySelector<HTMLElement>(".kb-tree__sections");
    if (!modes || !categories) return;
    mounted.add(tree);
    const groups = dictionaryGroups(categories);
    if (!groups) return;
    const buttons = modes.querySelectorAll<HTMLButtonElement>("[data-kb-mode]");
    let index: HTMLElement | undefined;
    const render = () => {
      const dictionary = mode === "dictionary";
      if (dictionary && !index) {
        index = dictionaryView(groups);
        categories.after(index);
      }
      categories.hidden = dictionary;
      if (index) index.hidden = !dictionary;
      for (const button of buttons) {
        button.setAttribute("aria-pressed", String(button.dataset.kbMode === mode));
      }
    };
    for (const button of buttons) {
      button.addEventListener("click", () => {
        mode = button.dataset.kbMode ?? "categories";
        render();
        try { localStorage.setItem(storageKey, mode); } catch { /* Keep the in-page choice. */ }
      });
    }
    render();
    modes.hidden = false;
  }

  mount();
  document.addEventListener(PAGE_CHANGE_EVENT, mount);
}
