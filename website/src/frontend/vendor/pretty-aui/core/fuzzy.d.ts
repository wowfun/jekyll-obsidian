export interface FuzzyHighlightRange {
    readonly start: number;
    readonly end: number;
}
export interface FuzzyMatchResult {
    readonly score: number;
    readonly ranges: readonly FuzzyHighlightRange[];
}
export interface PreparedFuzzyQuery {
    readonly raw: string;
    readonly norm: string;
    readonly isAscii: boolean;
    readonly chars: readonly string[];
}
/**
 * Normalizes and pre-splits a search query once so batch filtering never repeats normalization.
 */
export declare function prepareFuzzyQuery(rawQuery: string): PreparedFuzzyQuery | null;
/**
 * Matches a pre-prepared query against `text`, skipping highlight range allocation when
 * `scoreOnly` is `true`.
 */
export declare function matchPreparedFuzzy(query: PreparedFuzzyQuery, text: string, scoreOnly?: boolean, rangeOffset?: number): FuzzyMatchResult | null;
/**
 * Scores `rawQuery` against `text` using ranked exact -> prefix -> contiguous substring -> fuzzy
 * subsequence matching, returning exact merged UTF-16 highlight ranges in `text`.
 */
export declare function fuzzyMatchText(rawQuery: string, text: string): FuzzyMatchResult | null;
