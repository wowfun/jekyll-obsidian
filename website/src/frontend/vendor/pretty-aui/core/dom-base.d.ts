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
export declare function getParentOrShadowHost(node: Node | null | undefined): Element | null;
export declare function getActiveElementInScope(node: Node): Element | null;
/** Keep portals in the trigger's dialog or shadow tree unless the host overrides it. */
export declare function getOverlayRoot(node: Node, host?: ParentNode | null): ParentNode;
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
export declare function trackInputModality(doc?: Document): Destroyable & {
    readonly modality: InputModality;
};
export declare function focusWithoutRing(element: HTMLElement | null | undefined, options?: FocusOptions): void;
export declare function isCoarsePointer(target?: (Window & typeof globalThis) | Node | null): boolean;
/** Drop obsolete siblings first so stable controls keep focus. */
export declare function reconcileChildren(container: HTMLElement, desired: readonly HTMLElement[]): void;
