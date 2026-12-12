/**
 * NCBI's E-utilities allow 3 requests a second from one address without a key, 10 with one, across
 * every database (https://www.ncbi.nlm.nih.gov/books/NBK25497/). PubMed and PubMed Central searched
 * at once went over it and PubMed Central was refused (2026-12-07, the `medicine` group): keyless
 * requests of both now share this pace; PubMed with its key keeps its own 10 a second.
 */
import { RateLimiter } from '../infrastructure/rate-limit/RateLimiter.js';
export declare const ncbiKeylessPace: RateLimiter;
/** An element's text, also when it has attributes ({_: text, $: {…}}). */
export declare const textOf: (value: unknown) => string;
/** The time an NCBI date spans: EFetch's {Year, Month, Day} or ESummary's "2026 Dec 11", "2026 Dec", "2026". */
export interface NcbiSpan {
    start: Date;
    end: Date;
    exact: 'day' | 'month' | 'year';
}
export declare function ncbiSpan(value: unknown): NcbiSpan | undefined;
/**
 * When a paper first came out, of its electronic (online) date and its issue's: the one that ends
 * first, so a day inside the issue's month is taken over the month (online 2026-12-05 in the "2026 Dec"
 * issue: the 5th), and online in May before a December issue is May. Crossref (`published`), OpenAlex
 * and Europe PMC (`firstPublicationDate`) give this date too. Before 2026-12-12 PubMed and PubMed
 * Central gave the issue's, and papers online for months counted as new in "the last 30 days".
 */
export declare function firstOut(dates: unknown[]): NcbiSpan | undefined;
/** A span as a paper's file name dates it: "2026-05", or "2026" for a year alone. */
export declare function spanMonth(span: NcbiSpan | undefined): string | undefined;
//# sourceMappingURL=ncbiShared.d.ts.map