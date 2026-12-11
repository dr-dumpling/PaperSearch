/**
 * HAL (France's open archive): every field, strong in the humanities, social sciences and engineering;
 * 4.8 million records, many without a DOI. Public Solr API, no key; metadata is CC0:
 * https://api.archives-ouvertes.fr/docs/search. Every word must match.
 */
import { Paper } from '../models/Paper.js';
import { SearchOptions } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';
export declare class HALSearcher extends MetadataOnlySource {
    protected readonly options: (keyof SearchOptions)[];
    constructor();
    search(query: string, options?: SearchOptions): Promise<Paper[]>;
    private parseDoc;
}
//# sourceMappingURL=HALSearcher.d.ts.map