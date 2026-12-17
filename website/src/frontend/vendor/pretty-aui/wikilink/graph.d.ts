import { type Destroyable } from "../core/dom.js";
export type GraphMode = "compact" | "expanded" | "global";
export type GraphEdgeKind = "link" | "embed";
export interface GraphNodeInput {
    readonly id: string;
    readonly title: string;
    readonly url: string;
    readonly degree?: number;
}
export interface GraphEdgeInput {
    readonly source: string;
    readonly target: string;
    readonly kind: GraphEdgeKind;
    readonly count?: number;
}
export interface GraphPayloadInput {
    readonly currentId?: string;
    readonly current_id?: string;
    readonly truncated?: boolean;
    readonly totalNodes?: number;
    readonly totalEdges?: number;
    readonly total_nodes?: number;
    readonly total_edges?: number;
    readonly nodes: readonly GraphNodeInput[];
    readonly edges: readonly GraphEdgeInput[];
}
export declare const LOCAL_GRAPH_MAX_NODES = 32;
export declare const LOCAL_GRAPH_MAX_EDGES = 64;
export declare const GLOBAL_GRAPH_MAX_NODES = 250;
export declare const GLOBAL_GRAPH_MAX_EDGES = 1000;
export declare const MAX_CELL_COMPARISONS = 24;
export declare const MAX_SIMULATION_TICKS = 180;
export declare const GRAPH_HIT_PADDING_PX = 4;
export declare function computeGraphScreenRadius(worldRadius: number, scale: number): number;
export type ValidatedGraphOutcome = {
    readonly status: "ready";
    readonly currentId: string | null;
    readonly nodes: readonly GraphNodeRecord[];
    readonly edges: readonly GraphEdgeRecord[];
} | {
    readonly status: "truncated";
    readonly totalNodes: number;
    readonly totalEdges: number;
};
export interface GraphNodeRecord {
    readonly index: number;
    readonly id: string;
    readonly title: string;
    readonly url: string;
    readonly degree: number;
}
export interface GraphEdgeRecord {
    readonly sourceIndex: number;
    readonly targetIndex: number;
    readonly kind: GraphEdgeKind;
    readonly count: number;
}
export declare function validateGraphPayload(payload: GraphPayloadInput, scope: "local" | "global"): ValidatedGraphOutcome;
export declare function parseLocalGraphTemplate(template: HTMLTemplateElement, currentId: string): ValidatedGraphOutcome;
export declare function computeGraphNodeRadius(degree: number, mode: GraphMode): number;
export interface ForceGraphEngineOptions {
    nodes: readonly GraphNodeRecord[];
    edges: readonly GraphEdgeRecord[];
    currentId?: string | null;
    mode?: GraphMode;
    width: number;
    height: number;
    reducedMotion?: boolean;
}
export interface GraphTransform {
    x: number;
    y: number;
    scale: number;
}
export interface ForceGraphEngine {
    readonly mode: GraphMode;
    readonly nodes: readonly GraphNodeRecord[];
    readonly edges: readonly GraphEdgeRecord[];
    readonly currentIndex: number;
    readonly x: Float32Array;
    readonly y: Float32Array;
    readonly vx: Float32Array;
    readonly vy: Float32Array;
    readonly radius: Float32Array;
    readonly labelSide: Int8Array;
    readonly edgeSrc: Uint16Array;
    readonly edgeDst: Uint16Array;
    readonly edgeKind: Uint8Array;
    readonly edgeStrokeWidth: Float32Array;
    readonly transform: GraphTransform;
    readonly tickCount: number;
    readonly alpha: number;
    width: number;
    height: number;
    setLabelMetrics(widths: readonly number[], height?: number): void;
    resetLayout(nextWidth: number, nextHeight: number): void;
    step(): boolean;
    settleStatic(maxSteps?: number): void;
    reheat(targetAlpha?: number): void;
    resize(nextWidth: number, nextHeight: number): void;
    hitTest(screenX: number, screenY: number, extraRadius?: number): number;
    worldToScreenX(wx: number): number;
    worldToScreenY(wy: number): number;
    screenToWorldX(sx: number): number;
    screenToWorldY(sy: number): number;
    zoomAt(screenX: number, screenY: number, factor: number): void;
    panBy(dx: number, dy: number): void;
    resetTransform(): void;
    shouldConsumeWheel(modifiers: {
        ctrlKey: boolean;
        metaKey: boolean;
    }): boolean;
    pinNode(index: number, worldX: number, worldY: number): void;
    unpinNode(index: number): void;
    isNeighbor(indexA: number, indexB: number): boolean;
}
export declare function createForceGraphEngine(options: ForceGraphEngineOptions): ForceGraphEngine;
export interface GraphActivityObserverOptions {
    container: HTMLElement;
    mode?: GraphMode;
    reducedMotion?: boolean;
    onStateChange: (paused: boolean, reducedMotion: boolean) => void;
}
export declare function observeGraphActivity(options: GraphActivityObserverOptions): Destroyable;
