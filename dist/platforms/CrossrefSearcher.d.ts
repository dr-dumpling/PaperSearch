/**
 * Crossref API Integration
 *
 * Crossref is a DOI registration agency providing free access to scholarly metadata.
 * No API key required, but providing email (mailto parameter) is recommended for polite pool access.
 *
 * Documentation: https://api.crossref.org/
 */
import { Paper } from '../models/Paper.js';
import { PaperSource, SearchOptions, DownloadOptions, PlatformCapabilities } from './PaperSource.js';
/**
 * When the paper first came out, "2024-09" ("2024" without a month): Crossref's
 * ``issued``, the earlier of its online and print dates (a paper's file name).
 */
export declare function issuedMonth(issued: {
    'date-parts'?: unknown[][];
} | undefined): string | undefined;
export declare class CrossrefSearcher extends PaperSource {
    private client;
    private mailto;
    private readonly cache;
    constructor(mailto?: string);
    getCapabilities(): PlatformCapabilities;
    /**
     * Clean and validate DOI format
     * @param doi Raw DOI string (may include URL prefixes)
     * @returns Cleaned DOI or null if invalid
     */
    private cleanAndValidateDoi;
    search(query: string, options?: SearchOptions): Promise<Paper[]>;
    /**
     * A search with Crossref filters of the caller's besides the years (`prefix:10.2139` for one
     * publisher's DOIs: the publisher routes, CrossrefPrefixSearcher).
     */
    searchFiltered(query: string, options?: SearchOptions, extraFilters?: string[]): Promise<Paper[]>;
    getPaperByDoi(doi: string): Promise<Paper | null>;
    getCitations(doi: string): Promise<Paper[]>;
    getReferences(doi: string): Promise<Paper[]>;
    downloadPdf(paperId: string, options?: DownloadOptions): Promise<string>;
    readPaper(paperId: string, options?: DownloadOptions): Promise<string>;
    private parseSearchResponse;
    private parsePaper;
    private extractReferenceDois;
}
//# sourceMappingURL=CrossrefSearcher.d.ts.map