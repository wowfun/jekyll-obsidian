import { type Destroyable } from "./dom-base.js";
import type { LayerDismissReason } from "./layers.js";
/** @internal Shared template hydration + movable-content placeholder manager for dialog binders. */
export declare function createDialogContentSlot(doc: Document, host: HTMLElement, template?: HTMLTemplateElement | null, movableContent?: HTMLElement | null): {
    mount(): void;
    restore(): void;
};
export type OverlayCloseReason = LayerDismissReason | "close-button" | "trigger-toggle" | "selection" | "tab-exit";
export interface DialogBehaviorHandle extends Destroyable {
    readonly isOpen: boolean;
    open(opener?: HTMLElement | null): void;
    close(reason?: OverlayCloseReason): void;
    restoreMovableContent(): void;
}
export interface NativeDialogBehaviorOptions {
    /** When supplied, move the dialog to this parent just before opening. */
    resolveMountHost?: (opener?: HTMLElement | null) => ParentNode;
    dialog: HTMLDialogElement;
    contentHost?: HTMLElement | null;
    template?: HTMLTemplateElement | null;
    movableContent?: HTMLElement | null;
    triggers?: readonly HTMLElement[];
    closeButtons?: readonly HTMLElement[];
    modal?: boolean;
    closeOnEscape?: boolean;
    closeOnBackdrop?: boolean;
    initialFocus?: HTMLElement | (() => HTMLElement | null) | "none" | null;
    onOpenChange?: (open: boolean, reason?: OverlayCloseReason) => void;
}
/**
 * Lightweight native `<dialog>` binder leveraging browser top-layer modal focus trapping
 * while coordinating nested layer Escape, press+release backdrop dismissal, portal theme mirroring, and movable content restoration.
 * Imports only `./dom-base.js` and `./portal-theme.js` so native-dialog hosts do not pull in positioning, focus-trap, layer, or scroll-lock code.
 */
export declare function bindNativeDialog(options: NativeDialogBehaviorOptions): DialogBehaviorHandle;
