import { Paper } from '../models/Paper.js';
import { PaperSource, SearchOptions, DownloadOptions, PlatformCapabilities } from './PaperSource.js';
export declare class PMCSearcher extends PaperSource {
    private readonly client;
    private readonly tool;
    private readonly email;
    constructor();
    getCapabilities(): PlatformCapabilities;
    search(query: string, options?: SearchOptions): Promise<Paper[]>;
    /** One E-utilities request at NCBI's keyless pace, tried again on a 429, a 5xx or a timeout. */
    private static ncbi;
    downloadPdf(paperId: string, options?: DownloadOptions): Promise<string>;
    readPaper(paperId: string, options?: DownloadOptions): Promise<string>;
    private parseSummary;
    private findArticleId;
    private resolveViaEuropePmc;
    private isEuropePmcRenderUrl;
    private normalizePmcId;
}
//# sourceMappingURL=PMCSearcher.d.ts.map