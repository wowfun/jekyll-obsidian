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
export declare function setCssVar(element: HTMLElement, property: string, value: string | null | undefined): void;
export declare const setInlineStyle: typeof setCssVar;
export declare function isComposingKeyEvent(event: KeyboardEvent): boolean;
export declare function prefersReducedMotion(doc: Document): boolean;
export declare function isHtmlElement(node: unknown): node is HTMLElement;
export declare function isElementVisible(element: HTMLElement): boolean;
export declare function getEffectiveDirection(element: HTMLElement): "ltr" | "rtl";
export type InputModality = "keyboard" | "pointer";
export declare function trackInputModality(doc?: Document): Destroyable & {
    readonly modality: InputModality;
};
export declare function focusWithoutRing(element: HTMLElement | null | undefined, options?: FocusOptions): void;
export declare function isCoarsePointer(target?: (Window & typeof globalThis) | Node | null): boolean;
/** Drop obsolete siblings first so stable controls keep focus. */
export declare function reconcileChildren(container: HTMLElement, desired: readonly HTMLElement[]): void;
