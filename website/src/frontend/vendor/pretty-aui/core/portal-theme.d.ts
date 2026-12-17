import { type Destroyable } from "./dom-base.js";
export type EffectiveTheme = "light" | "dark";
export declare function resolveEffectiveTheme(node: Node | null | undefined, ignoreResolvedOn?: Element): EffectiveTheme;
export declare function runWithSelfThemeMutation(doc: Document, target: Element, fn: () => void): void;
export declare function observeThemeAncestors(root: Element, onChange: () => void, options?: {
    readonly includeSelf?: boolean;
    readonly ignoreSelfOwnedMutations?: boolean;
    readonly exclude?: ReadonlySet<Element>;
}): Destroyable;
export declare function syncPortalTheme(sourceEl: HTMLElement, portalEl: HTMLElement, companionPortalEl?: HTMLElement | null): Destroyable;
