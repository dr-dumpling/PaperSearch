/**
 * What the keyword sources added on 2026-12-07 (OSTI, EconBiz, ERIC, DOAJ, HAL, OSF) have in common:
 * a public JSON search without a key, metadata only (a PDF found among the links is handed on as
 * `pdfUrl`; the download funnel fetches it), and a total for every search.
 */
import { AxiosInstance } from 'axios';
import { type Paper } from '../models/Paper.js';
import { DownloadOptions, PaperSource, PlatformCapabilities, SearchOptions } from './PaperSource.js';
export declare abstract class MetadataOnlySource extends PaperSource {
    protected readonly client: AxiosInstance;
    constructor(platformName: string, baseUrl: string, timeoutMs?: number);
    protected abstract readonly options: (keyof SearchOptions)[];
    getCapabilities(): PlatformCapabilities;
    abstract search(query: string, options?: SearchOptions): Promise<Paper[]>;
    downloadPdf(_paperId: string, _options?: DownloadOptions): Promise<string>;
    readPaper(_paperId: string, _options?: DownloadOptions): Promise<string>;
    /** One GET, tried again on a timeout or a 5xx. */
    protected getJson<T = any>(path: string, params: Record<string, unknown>, context: string): Promise<{
        data: T;
        headers: Record<string, any>;
    }>;
    /** The years asked for, an open end filled with this year: `2018-` → [2018, 2026]. */
    protected static years(year?: string): [number, number] | undefined;
    /**
     * Words joined by AND for a search engine that would match any one of them (ERIC): left as
     * they are when the query already says how to combine them (AND, OR, NOT, quotes, brackets, a field).
     */
    static allWords(query: string): string;
    /** "Wu, Mian [Univ. of Memphis]" and "Xiao, Jie (ORCID:0000000255205439)" → "Wu, Mian", "Xiao, Jie". */
    protected static personName(name: unknown): string;
    /** A month written as a number or a name ("3", "03", "March"); undefined for none. */
    protected static monthOf(value: unknown): number | undefined;
    /** A year, a month or a day, as precise as the record gives it (partialDate: a year is not its 1st of January). */
    protected static date(year?: number, month?: number, day?: number): Date | null;
}
//# sourceMappingURL=MetadataOnlySource.d.ts.map