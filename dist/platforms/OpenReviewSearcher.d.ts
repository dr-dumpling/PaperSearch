import { Paper } from '../models/Paper.js';
import { DownloadOptions, PaperSource, PlatformCapabilities, SearchOptions } from './PaperSource.js';
export declare class OpenReviewSearcher extends PaperSource {
    private readonly client;
    constructor();
    getCapabilities(): PlatformCapabilities;
    search(query: string, options?: SearchOptions): Promise<Paper[]>;
    downloadPdf(_paperId: string, _options?: DownloadOptions): Promise<string>;
    readPaper(_paperId: string, _options?: DownloadOptions): Promise<string>;
    private parseNote;
    private matchesOptions;
    /** `2020`, `2018-2022`, and `2018-` from 2018 on (it was 2018 alone). */
    private yearMatches;
    /**
     * What the records it listed were checked for here, besides the author alone (which the report says itself):
     * `by the author and at the venue asked for`, `in the years asked for`.
     */
    private static checkedFor;
    private contentValue;
    private asString;
    private asStringArray;
    private resolveOpenReviewUrl;
    private extractDoi;
}
//# sourceMappingURL=OpenReviewSearcher.d.ts.map