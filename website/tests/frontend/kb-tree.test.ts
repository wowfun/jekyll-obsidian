import { expect, it } from "vitest";
import { initialiseKbTree } from "../../src/frontend/kb-tree";
import { PAGE_CHANGE_EVENT } from "../../src/frontend/page-navigation-events";

it("groups unique sidebar entries by number or letter and restores the mode on a replaced tree", () => {
  const markup = `<nav class="kb-tree">
    <div class="kb-tree__modes" hidden>
      <button data-kb-mode="categories"></button><button data-kb-mode="dictionary"></button>
    </div>
    <div class="kb-tree__sections"><ul>
      ${["Écho", "notes 12", "10 tools", "中文", "Notes 2", "2 tools", "Écho"].map(name =>
        `<li class="kb-tree__item"><a href="/${name}/">${name}</a></li>`
      ).join("")}
    </ul></div>
  </nav>`;
  document.body.innerHTML = markup;
  initialiseKbTree();
  document.querySelector<HTMLButtonElement>('[data-kb-mode="dictionary"]')!.click();
  const groups = () => [...document.querySelectorAll(".kb-tree__sections:not([hidden]) .kb-tree__group")].map(group =>
    [group.querySelector(".kb-tree__group-head")!.textContent, ...Array.from(group.querySelectorAll("a"), link => link.textContent)]
  );
  const expected = [["0–9", "2 tools", "10 tools"], ["E", "Écho"], ["N", "Notes 2", "notes 12"], ["#", "中文"]];
  expect(groups()).toEqual(expected);
  document.body.innerHTML = markup;
  document.dispatchEvent(new Event(PAGE_CHANGE_EVENT));
  expect(groups()).toEqual(expected);
  document.querySelector<HTMLButtonElement>('[data-kb-mode="categories"]')!.click();
  expect(document.querySelectorAll(".kb-tree__sections:not([hidden]) a")).toHaveLength(7);
});

it("groups non-Latin alphabets and skips the switch when most titles lack an alphabetic initial", () => {
  const mount = (names: string[]) => {
    const links = names.map(title => '<li class="kb-tree__item"><a href="/' + title + '">' + title + '</a></li>');
    document.body.innerHTML = '<nav class="kb-tree"><div class="kb-tree__modes" hidden>' +
      '<button data-kb-mode="dictionary"></button></div><div class="kb-tree__sections"><ul>' +
      links.join("") + '</ul></div></nav>';
    initialiseKbTree();
    return document.querySelector<HTMLButtonElement>("[data-kb-mode]")!;
  };
  mount(["кот", "Книга", "Δelta", "٢ notes"]).click();
  const headings = Array.from(document.querySelectorAll(".kb-tree__group-head"), heading => heading.textContent);
  expect(headings.sort()).toEqual(["0–9", "Δ", "К"]);
  expect(mount(["知识", "笔记", "2"]).parentElement!.hidden).toBe(true);
  expect(mount(["Alpha", "Apple"]).parentElement!.hidden).toBe(true);
  localStorage.clear();
});
