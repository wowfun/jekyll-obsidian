import { type Destroyable } from "../core/dom.js";
export interface PreviewCatalogEntry {
    readonly id: string;
    readonly title: string;
    readonly url: string;
    readonly preview: string;
    readonly description?: string | null;
    readonly tags?: readonly string[];
}
export type PreviewCatalog = ReadonlyMap<string, PreviewCatalogEntry> | Readonly<Record<string, PreviewCatalogEntry>>;
export declare const DEFAULT_PREVIEW_MAX_RESPONSE_BYTES = 1048576;
export declare const DEFAULT_PREVIEW_MAX_NODES = 2000;
export declare const DEFAULT_PREVIEW_CACHE_MAX_ENTRIES = 20;
export declare const DEFAULT_PREVIEW_CACHE_MAX_TOTAL_NODES = 12000;
export declare const DEFAULT_PREVIEW_MAX_STACK_DEPTH = 4;
export interface SanitizePreviewOptions {
    doc?: Document;
    catalog?: PreviewCatalog;
    baseUrl?: string;
    catalogBaseUrl?: string;
    contentSelector?: string;
    metadataSelector?: string;
    maxNodes?: number;
    preserveLeadingBlocks?: boolean;
}
export interface SanitizedPreviewResult {
    readonly fragment: DocumentFragment;
    readonly nodeCount: number;
    readonly truncated: boolean;
    readonly metadataOmitted: boolean;
}
export declare function sanitizePreviewFragment(html: string, options?: SanitizePreviewOptions): SanitizedPreviewResult;
export declare function readBoundedHtmlResponse(response: Response, options?: {
    maxBytes?: number;
    baseUrl?: string;
    signal?: AbortSignal;
}): Promise<string>;
export declare function bindWheelBoundaryContainment(el: HTMLElement): Destroyable;
export interface PreviewCardMountContext {
    readonly entry: PreviewCatalogEntry;
    readonly depth: number;
    readonly anchor: HTMLElement;
}
export interface MountedPreviewCard {
    readonly surface: HTMLElement;
    readonly scrollBody?: HTMLElement | null;
    setBodyFragment(fragment: DocumentFragment, truncated: boolean): void;
    setBodyError(): void;
    focusFirstControl?(): void;
    destroy?(): void;
}
export interface HoverPreviewControllerOptions {
    root?: Document | ShadowRoot | HTMLElement;
    baseUrl?: string;
    anchorSelector?: string;
    contentSelector?: string;
    metadataSelector?: string;
    loadCatalog: (signal: AbortSignal) => Promise<PreviewCatalog>;
    fetchHtml?: (url: string, signal: AbortSignal) => Promise<Response>;
    mountCard: (context: PreviewCardMountContext) => MountedPreviewCard;
    hoverDelayMs?: number;
    hideGraceMs?: number;
    maxStackDepth?: number;
    maxResponseBytes?: number;
    maxPreviewNodes?: number;
    cacheMaxEntries?: number;
    cacheMaxTotalNodes?: number;
}
export interface HoverPreviewController extends Destroyable {
    readonly depth: number;
    openForAnchor(anchor: HTMLElement, options?: {
        expandBody?: boolean;
        focusInside?: boolean;
    }): Promise<void>;
    closeFromDepth(depth?: number): void;
    clearCache(): void;
}
export declare function createHoverPreviewController(options: HoverPreviewControllerOptions): HoverPreviewController;
