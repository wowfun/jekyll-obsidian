import { type Destroyable } from "./dom-base.js";
export interface PrependScrollAnchor {
    readonly element: HTMLElement | null;
    readonly offsetFromViewportTop: number;
    readonly scrollHeight: number;
    readonly scrollTop: number;
}
export interface StreamScrollerEdges {
    readonly canScrollUp: boolean;
    readonly canScrollDown: boolean;
}
export interface StreamScrollerOptions {
    viewport: HTMLElement;
    content?: HTMLElement | null;
    thresholdPx?: number;
    initialPinned?: boolean;
    onPinChange?: (pinned: boolean) => void;
    onEdgeChange?: (edges: StreamScrollerEdges) => void;
}
export interface StreamScrollerHandle extends Destroyable {
    isPinned(): boolean;
    canScrollUp(): boolean;
    canScrollDown(): boolean;
    pinToBottom(behavior?: ScrollBehavior): void;
    notifyContentGrew(): void;
    capturePrependAnchor(): PrependScrollAnchor | null;
    restorePrependAnchor(anchor: PrependScrollAnchor | null): void;
}
export declare function createStreamScroller(options: StreamScrollerOptions): StreamScrollerHandle;
export interface AutoHideScrollbarOptions {
    container: HTMLElement;
    idleMs?: number;
}
export declare function trackAutoHideScrollbars(options: AutoHideScrollbarOptions): Destroyable & {
    reveal(): void;
};
