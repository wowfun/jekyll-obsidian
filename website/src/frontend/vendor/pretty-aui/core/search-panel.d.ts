import { observeElementHeight, type Destroyable, type ElementHeightObserver } from "./dom-base.js";
import { fuzzyMatchText, type FuzzyHighlightRange, type FuzzyMatchResult } from "./fuzzy.js";
export type SearchPanelHighlightRange = FuzzyHighlightRange;
export type { ElementHeightObserver, FuzzyMatchResult };
export { fuzzyMatchText, observeElementHeight };
export interface SearchPanelItem {
    readonly id: string;
    readonly label: string;
    readonly aliases?: readonly string[];
    readonly detail?: string;
    readonly keywords?: readonly string[];
    readonly badge?: string;
    readonly url?: string;
    readonly meta?: unknown;
}
export interface SearchPanelMatch {
    readonly item: SearchPanelItem;
    readonly score: number;
    readonly labelRanges: readonly SearchPanelHighlightRange[];
    readonly matchedAlias?: string;
    readonly aliasRanges?: readonly SearchPanelHighlightRange[];
}
export interface FilterSearchPanelOptions {
    readonly limit?: number;
}
export interface SearchQuerySchedulerOptions {
    readonly debounceMs?: number;
    readonly maxQueryLength?: number;
    readonly execute: (query: string, queryId: number) => void;
    readonly onClear?: () => void;
}
export interface SearchQueryScheduler extends Destroyable {
    readonly latestQueryId: number;
    schedule(rawQuery: string, debounce?: boolean): number;
    complete(queryId: number): boolean;
    fail(queryId: number): boolean;
    reset(): void;
}
export interface BindSearchResultListNavigationOptions {
    readonly selector: string;
}
/**
 * Filters and ranks `items` against `query` across path/label, path basename, aliases, and
 * keywords, hoisting query normalization once and returning highlight ranges ready for DOM rendering.
 */
export declare function filterSearchPanelItems(items: readonly SearchPanelItem[], query: string, options?: FilterSearchPanelOptions): SearchPanelMatch[];
/**
 * Steps the active option index with wrap-around semantics (`-1` when `count <= 0`).
 */
export declare function stepSearchPanelIndex(currentIndex: number, count: number, delta: number): number;
/**
 * Replaces `{key}` placeholders in localized status templates without interpreting HTML.
 */
export declare function formatSearchMessage(template: string, values: Readonly<Record<string, string | number>>): string;
/**
 * Coordinates debounced, single-in-flight async search queries (such as Web Worker or IPC
 * backends) while dropping stale out-of-order responses and queries cleared by the user.
 */
export declare function createSearchQueryScheduler(options: SearchQuerySchedulerOptions): SearchQueryScheduler;
/**
 * Binds IME-safe, unmodified `ArrowDown`/`ArrowUp` focus traversal across visible interactive
 * links or items inside an existing search dialog or panel container.
 */
export declare function bindSearchResultListNavigation(container: HTMLElement, options: BindSearchResultListNavigationOptions): Destroyable;
