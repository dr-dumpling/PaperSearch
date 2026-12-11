/**
 * ERIC (US Institute of Education Sciences): education, journal articles and reports; 2.15 million.
 * Public JSON API, no key: https://eric.ed.gov/?api. ERIC matches any one word by itself, so plain
 * words are joined by AND (a query that says how to combine them is left alone).
 */
import { Paper } from '../models/Paper.js';
import { SearchOptions } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';
export declare class ERICSearcher extends MetadataOnlySource {
    protected readonly options: (keyof SearchOptions)[];
    constructor();
    search(query: string, options?: SearchOptions): Promise<Paper[]>;
    private parseDoc;
}
//# sourceMappingURL=ERICSearcher.d.ts.map