import { type Destroyable } from "./dom-base.js";
export type LayerDismissReason = "escape" | "backdrop" | "outside-press" | "programmatic";
export interface LayerOptions {
    surface: HTMLElement;
    backdrop?: HTMLElement | null;
    anchors?: readonly (HTMLElement | null | undefined)[];
    modal?: boolean;
    parent?: LayerHandle | null;
    closeOnEscape?: boolean;
    closeOnOutsidePress?: boolean;
    onDismiss: (reason: LayerDismissReason) => void;
}
export interface LayerHandle extends Destroyable {
    readonly id: symbol;
    readonly surface: HTMLElement;
    readonly modal: boolean;
    readonly parent: LayerHandle | null;
    isTopmost(): boolean;
    containsTarget(target: Node | null): boolean;
    dismiss(reason?: LayerDismissReason): void;
}
export declare function registerLayer(options: LayerOptions): LayerHandle;
export declare function getActiveLayerCount(doc?: Document): number;
