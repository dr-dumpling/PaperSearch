import type { Searchers } from '../../registry/searchers.js';
import { type Paper } from '../../models/Paper.js';
import { PaperSource, type SearchOptions } from '../../platforms/PaperSource.js';
/** `PubMed: 215 matches; took the top 10 by relevance.` for the first line of a one-source search. */
export declare function oneSourceLine(source: string, papers: Paper[], options: SearchOptions): string;
/** `from`/`to` (YYYY-MM-DD) as the searchers take them (`SearchOptions.dateFrom`/`dateTo`), for every search tool. */
export declare function dateWindowOf(args: {
    from?: string;
    to?: string;
}): Pick<SearchOptions, 'dateFrom' | 'dateTo'>;
/**
 * One source's search kept to the date window, the same for search_papers and each source's own tool (search_pubmed …):
 * the source narrows its own query where it can (`dateFrom`/`dateTo`), and only papers first published in the window
 * are kept (`inDateWindow`). `note`: with a window, the line saying what was kept and left out.
 */
export declare function searchInWindow(source: string, searcher: PaperSource, query: string, given: SearchOptions): Promise<{
    papers: Paper[];
    note: string;
}>;
export declare function handleGenericSearch(platform: string, args: any, searchers: Searchers): Promise<{
    content: {
        type: "text";
        text: string;
    }[];
}>;
export declare function handleSearchPapers(args: any, searchers: Searchers): Promise<{
    content: {
        type: "text";
        text: string;
    }[];
}>;
/**
 * ``get_paper_by_doi``: one DOI (``doi``) or many (``dois``) in one call. The answer
 * has one shape whatever the platform (user, 2026-11-11): every paper in ``papers``;
 * ``not_found`` for DOIs the sources answered for without the paper, ``lookup_failed``
 * for DOIs no source could answer for; ``warnings`` for sources that failed. One DOI
 * also gets its ``doi`` and per-source ``source_results``, ``errors``, ``failed_sources``.
 */
export declare function handleGetPaperByDoi(args: {
    doi?: string;
    dois?: string[];
    platform?: string;
}, searchers: Searchers): Promise<{
    content: {
        type: "text";
        text: string;
    }[];
}>;
//# sourceMappingURL=handler.d.ts.map