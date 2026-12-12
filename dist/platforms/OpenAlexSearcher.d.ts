import { Paper } from '../models/Paper.js';
import { PaperSource, SearchOptions, DownloadOptions, PlatformCapabilities } from './PaperSource.js';
/**
 * OpenAlex refuses (429) once the day's allowance is spent: without a key 0.1 USD a day at 0.001 a
 * search, about 100 searches; a free key gives ten times that (its `x-ratelimit-*` headers and
 * docs.openalex.org, Authentication, 2026-12-07). Said in words, not as a bare rate limit.
 */
export declare function openAlexAllowanceSpent(error: any): string | undefined;
export declare class OpenAlexSearcher extends PaperSource {
    private readonly client;
    constructor();
    getCapabilities(): PlatformCapabilities;
    search(query: string, options?: SearchOptions): Promise<Paper[]>;
    /**
     * The OpenAlex source (journal) of a name or an abbreviation: the first it finds whose name or abbreviation is it
     * (hasJournal: "Arthritis Rheumatol" is "Arthritis & Rheumatology").
     */
    private sourceFor;
    downloadPdf(_paperId: string, _options?: DownloadOptions): Promise<string>;
    readPaper(_paperId: string, _options?: DownloadOptions): Promise<string>;
    getPaperByDoi(doi: string): Promise<Paper | null>;
    private parseWork;
    private reconstructAbstract;
}
//# sourceMappingURL=OpenAlexSearcher.d.ts.map