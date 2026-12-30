export interface Destroyable {
    destroy(): void;
}
export type Cleanup = (() => void) | Destroyable;
export interface DisposeBag extends Destroyable {
    readonly isDestroyed: boolean;
    add(cleanup: Cleanup | null | undefined): void;
    listen<K extends keyof (GlobalEventHandlersEventMap & WindowEventMap)>(target: EventTarget, type: K, listener: (event: (GlobalEventHandlersEventMap & WindowEventMap)[K]) => void, options?: boolean | AddEventListenerOptions): () => void;
    listen(target: EventTarget, type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): () => void;
}
export declare function createDisposeBag(): DisposeBag;
export declare const DisposeBag: {
    new (): DisposeBag;
};
export declare function getOwnerDocument(node: Node | null | undefined): Document;
export declare function getOwnerWindow(node: Node | null | undefined): Window & typeof globalThis;
export declare function isShadowRoot(node: Node | null | undefined): node is ShadowRoot;
export declare function shadowRootsOf(node: Node | null | undefined): Generator<ShadowRoot, void, undefined>;
export declare function getParentOrShadowHost(node: Node | null | undefined): Element | null;
export declare function composedContains(ancestor: Node, descendant: Node | null | undefined): boolean;
/**
 * Active element within `node`'s own root tree (`ShadowRoot` or `Document`),
 * falling back to `ownerDocument.activeElement` without descending into nested shadow roots.
 */
export declare function getActiveElementInScope(node: Node): Element | null;
/** Keep non-top-layer portals in the trigger's dialog or shadow tree unless the host overrides it. */
export declare function getOverlayRoot(node: Node, overlayParent?: ParentNode | null): ParentNode;
/** Keep top-layer native `<dialog>` elements in the opener's shadow root or document body without nesting inside another `<dialog>`. */
export declare function getDialogRoot(node: Node, overlayParent?: ParentNode | null): ParentNode;
/** @internal Registers an active modal surface (native `<dialog>` or modal layer) in document stack order. */
export declare function trackModalSurface(surface: HTMLElement): () => void;
/**
 * Returns true when an active modal surface in `node`'s document blocks `node`
 * (i.e. a modal is open and `node` is not inside the topmost connected modal).
 */
export declare function hasBlockingModal(node: Node): boolean;
export declare function setCssVar(element: HTMLElement, property: string, value: string | null | undefined): void;
export declare const setInlineStyle: typeof setCssVar;
export declare function isComposingKeyEvent(event: KeyboardEvent): boolean;
export declare function prefersReducedMotion(doc: Document): boolean;
export declare function isHtmlElement(node: unknown): node is HTMLElement;
export declare function isElementVisible(element: HTMLElement): boolean;
export declare function getEffectiveDirection(element: HTMLElement): "ltr" | "rtl";
export type InputModality = "keyboard" | "pointer";
export declare function isModifierOnlyKey(key: string): boolean;
export interface ElementHeightObserver extends Destroyable {
    scheduleMeasure(): void;
    measureNow(): void;
}
/**
 * Observes `element`'s rendered CSS height and reports deduplicated integer pixel height updates
 * for adaptive floating windows. Coalesces bursts via `requestAnimationFrame` and only falls back
 * to `scrollHeight`/`offsetHeight` when `getBoundingClientRect().height` is unavailable (`0`).
 */
export declare function observeElementHeight(element: HTMLElement, onHeightChange: (height: number) => void): ElementHeightObserver;
export declare function trackInputModality(scope?: Node): Destroyable & {
    readonly modality: InputModality;
};
export declare function focusWithoutRing(element: HTMLElement | null | undefined, options?: FocusOptions): void;
export declare function isCoarsePointer(target?: (Window & typeof globalThis) | Node | null): boolean;
/** Drop obsolete siblings first so stable controls keep focus. */
export declare function reconcileChildren(container: HTMLElement, desired: readonly HTMLElement[]): void;
