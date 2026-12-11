import type { Searchers } from '../../registry/searchers.js';
import { Paper } from '../../models/Paper.js';
import { SearchOptions } from '../../platforms/PaperSource.js';
import type { MultiSourceSearchResult, SourceSearchDetail } from './types.js';
export type { MultiSourceSearchResult, SourceSearchDetail } from './types.js';
/**
 * Which sources a search goes to: `search`, and `notConfigured`, those that need a key nobody has set
 * (not asked, reported "no API key set"). `all`, `no-key` and the subject groups (`engineering`, ...)
 * expand to their sources; a source named by itself is always tried when it needs only an optional key.
 */
export interface SourceSelection {
    search: string[];
    notConfigured: string[];
}
export declare function selectSources(sources: string | undefined, searchers: Searchers, env?: NodeJS.ProcessEnv): SourceSelection;
/** Every source a search names, in order, whether or not its key is set. */
export declare function parseSourceList(sources: string | undefined, searchers: Searchers): string[];
export declare function searchMultipleSources(searchers: Searchers, query: string, sources: string, options: SearchOptions, sourceTimeoutMs?: number, env?: NodeJS.ProcessEnv): Promise<MultiSourceSearchResult>;
/**
 * The limits given that a source did not apply: those it does not take (the registry's
 * `supportedOptions`), and those it says it could not apply this time (`notApplied`: DBLP and a
 * range of years). They were dropped without a word before 2026-12-08 (OpenAlex and Europe PMC
 * took no author, and their papers were anyone's).
 */
export declare function limitsNotApplied(source: string, options: SearchOptions, notApplied?: (keyof SearchOptions)[]): string[];
/**
 * One source's part in a search. Its total is reported only when the registry says the
 * source counts every match (`hitCount: 'exact'`) and the source gave one; a relevance list
 * (`ranked`) or a source without a total says only whether it came back full.
 */
export declare function describeSourceSearch(source: string, papers: Paper[], options?: SearchOptions): SourceSearchDetail;
/**
 * The report of a search of several sources (user, 2026-12-07, twice): the total after merging first;
 * one line per source, how many it matched and which it took; the sources that could not be searched
 * and why; and, when some source has more, that each gave its first N and more can be fetched. No
 * notes that defend the numbers, and no word on sources without their key (said only when asked).
 */
export declare function summarizeSearch(searched: string[], details: Record<string, SourceSearchDetail>, merged: number, perSource?: number, author?: string): string;
/** Why a source failed, in a few words: timed out, rate limited, a bot check, or its own message. */
export declare function failureReason(source: string, error: string): string;
/**
 * One source's line: `PubMed: 215 matches; took the top 10 by relevance`, `Crossref: took the top 10
 * by relevance`, `OSTI.gov: 2241 matches; took the newest 10`. Then, when it gave fewer than asked
 * because records were left out, how many it listed (`only 2 of the first 150 records it listed are
 * by the author asked for`), and the limits it did not apply (`author limit not applied`).
 */
export declare function summarizeSourceSearch(source: string, detail: SourceSearchDetail, author?: string): string;
export declare function dedupePapers(papers: Paper[]): Paper[];
//# sourceMappingURL=MultiSourceSearchService.d.ts.map