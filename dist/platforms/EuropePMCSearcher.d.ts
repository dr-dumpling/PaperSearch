import { Paper } from '../models/Paper.js';
import { PaperSource, SearchOptions, DownloadOptions, PlatformCapabilities } from './PaperSource.js';
export declare class EuropePMCSearcher extends PaperSource {
    private readonly client;
    constructor();
    getCapabilities(): PlatformCapabilities;
    /** `clauses`: the caller's own, joined with AND (bioRxiv: `SRC:PPR`, `PUBLISHER:"bioRxiv"`). */
    search(query: string, options?: SearchOptions, clauses?: string[]): Promise<Paper[]>;
    /** The date window as Europe PMC's first publication date: `FIRST_PDATE:[2026-11-12 TO 2026-12-12]`, either end open. */
    static dateClause(options: SearchOptions): string | undefined;
    /** `Arthritis Rheumatol` → `JOURNAL:"Arthritis Rheumatol"`: the journal's title or its abbreviation. */
    static journalClause(journal?: string): string | undefined;
    /**
     * The newest or the most cited are matched in the title or abstract, as PubMed's are: ordered by
     * date or citations over every field, which takes in the full text, "sarcopenia resistance
     * training" listed heart disease statistics and pneumonia among 17,089 matches; in the title or
     * abstract, 998, on the topic (2026-12-08). A query with its own fields, operators, quotes or
     * brackets is left as it is.
     */
    static inTitleAbstract(query: string): string;
    /**
     * `Hunter` → `AUTH:"Hunter"`. A surname, "Hunter DJ" or "David J Hunter" all match; "Hunter, David"
     * matched nothing (2026-12-08), so a name written surname first with a comma is turned round.
     */
    static authorClause(author?: string): string | undefined;
    downloadPdf(paperId: string, options?: DownloadOptions): Promise<string>;
    readPaper(paperId: string, options?: DownloadOptions): Promise<string>;
    private parseItem;
    private getDetails;
    private normalizeId;
    private parseAuthors;
    /**
     * When it first came out: a preprint's posting day, a paper's earliest online or print date. The
     * core results have no month or day besides these, and every paper (and every bioRxiv and medRxiv
     * preprint, searched through here) showed as the 1st of January of its year (until 2026-12-08).
     */
    private parsePublicationDate;
    private findPdfUrl;
    private findPdfUrls;
    private isEuropePmcRenderUrl;
    private findLandingUrl;
}
//# sourceMappingURL=EuropePMCSearcher.d.ts.map