import { type Destroyable } from "./dom-base.js";
export declare function getTabbableElements(root: ParentNode, excludeSubtree?: HTMLElement | null): HTMLElement[];
export type FocusTabMode = "trap" | "flow" | "native";
export interface FocusControllerOptions {
    container: HTMLElement;
    mode?: FocusTabMode;
    anchor?: HTMLElement | null;
    opener?: HTMLElement | null;
    initialFocus?: HTMLElement | (() => HTMLElement | null) | "none" | null;
    finalFocus?: HTMLElement | (() => HTMLElement | null) | null;
    restoreFocusOnDestroy?: boolean;
    enforceFocus?: boolean;
    onFlowExit?: () => void;
    onExitOutside?: () => void;
}
export interface FocusController extends Destroyable {
    focusInitial(): void;
    suspend(): void;
    resume(): void;
    deactivate(options?: {
        restoreFocus?: boolean;
    }): void;
}
/**
 * Lightweight non-modal hover/preview flow-Tab binder that avoids bundling modal trap or roving-focus machinery.
 */
export declare function bindFlowFocus(options: {
    readonly container: HTMLElement;
    readonly anchor: HTMLElement;
    readonly onFlowExit: () => void;
}): Destroyable;
export declare function createFocusTrap(options: FocusControllerOptions): FocusController;
export declare function createFocusController(options: FocusControllerOptions): FocusController;
export interface RovingFocusOptions {
    container: HTMLElement;
    itemSelector?: string;
    getItems?: () => readonly HTMLElement[];
    orientation?: "horizontal" | "vertical" | "both";
    loop?: boolean;
    onActiveItemChange?: (item: HTMLElement, index: number) => void;
}
export interface RovingFocusHandle extends Destroyable {
    syncTabStops(preferredActive?: HTMLElement | null): HTMLElement | null;
    focusItem(index: number): HTMLElement | null;
}
export declare function createRovingFocus(options: RovingFocusOptions): RovingFocusHandle;
