/**
 * Scopus (Elsevier) Searcher
 *
 * Documentation: https://dev.elsevier.com/documentation/SCOPUSSearchAPI.wadl
 * API Endpoints:
 * - Search API: https://api.elsevier.com/content/search/scopus
 * - Abstract API: https://api.elsevier.com/content/abstract/scopus_id/
 *
 * Required API Key: Yes (X-ELS-APIKey header or apikey parameter)
 * Get API key from: https://dev.elsevier.com/apikey/manage
 *
 * Scopus is the largest abstract and citation database of peer-reviewed literature
 */
import { PaperSource, SearchOptions, DownloadOptions, PlatformCapabilities } from "./PaperSource.js";
import { Paper } from "../models/Paper.js";
/** The years as Scopus's query takes them: `PUBYEAR = 2020`, or the years after one before the range and before one after it. */
/**
 * The issue's date at the precision Scopus shows it: its cover date is the issue's first day, and "December 2027" is
 * that month, "2027" that year, "1 December 2027" the day. Scopus gives no online date; a cover date still to come
 * is no date (PaperFactory.create).
 */
export declare function scopusCoverDate(cover?: string, display?: string): Date | null;
/** The years of a date window (`dayRange`, with `--year`), as Scopus's PUBYEAR takes them: it has no day to search by. */
export declare function scopusWindowYears(options: SearchOptions): string;
export declare function scopusYears(year?: string): string;
export declare class ScopusSearcher extends PaperSource {
    private client;
    private rateLimiter;
    private quotaManager;
    private searchApiKey?;
    private elsevierApiKey?;
    constructor(apiKey?: string, searchApiKey?: string);
    search(query: string, options?: SearchOptions): Promise<Paper[]>;
    private buildSearchParams;
    private parseEntry;
    getAbstract(scopusId: string): Promise<Paper | null>;
    getCapabilities(): PlatformCapabilities;
    downloadPdf(paperId: string, options?: DownloadOptions): Promise<string>;
    readPaper(paperId: string, options?: DownloadOptions): Promise<string>;
    /**
     * 获取参考文献的Scopus ID列表
     */
    getReferenceIds(scopusId: string): Promise<string[]>;
    /**
     * 获取引用文献的Scopus ID列表
     */
    getCitationIds(scopusId: string): Promise<string[]>;
    /**
     * 获取论文详情（包含references和citations ID列表）
     */
    getPaperWithCitations(paperId: string): Promise<Paper | null>;
}
//# sourceMappingURL=ScopusSearcher.d.ts.map