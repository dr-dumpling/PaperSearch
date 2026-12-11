import { Paper } from '../models/Paper.js';
import { PaperSource, SearchOptions, DownloadOptions, PlatformCapabilities } from './PaperSource.js';
export declare function coreQuery(query: string): string;
/**
 * CORE has no year parameter (a `year` was ignored until 2026-12-07): the years go into the
 * query as a required clause. Its words are any-of (2026-12-07: three words and one year matched
 * 158,411 works), and words in brackets matched nothing, so the query is kept as it is.
 */
export declare function coreYears(q: string, year?: string): string;
export declare class CORESearcher extends PaperSource {
    private readonly client;
    constructor(apiKey?: string);
    getCapabilities(): PlatformCapabilities;
    search(query: string, options?: SearchOptions): Promise<Paper[]>;
    downloadPdf(paperId: string, options?: DownloadOptions): Promise<string>;
    readPaper(paperId: string, options?: DownloadOptions): Promise<string>;
    private getDetails;
    private requestWithRetry;
    private parseWork;
    private findPdfUrl;
    private nameList;
}
//# sourceMappingURL=CORESearcher.d.ts.map