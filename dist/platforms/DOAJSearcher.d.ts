/**
 * DOAJ (Directory of Open Access Journals): articles of open-access journals in every field, 14 million.
 * Public JSON API, no key, 2 requests a second with bursts of 5; article metadata is CC0:
 * https://doaj.org/api/docs. The query is Elasticsearch query syntax in the path; years and an author
 * go into it as fields.
 */
import { Paper } from '../models/Paper.js';
import { SearchOptions } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';
export declare class DOAJSearcher extends MetadataOnlySource {
    protected readonly options: (keyof SearchOptions)[];
    constructor();
    search(query: string, options?: SearchOptions): Promise<Paper[]>;
    private parseArticle;
}
//# sourceMappingURL=DOAJSearcher.d.ts.map