/**
 * OSTI.gov: the US Department of Energy's records (energy, engineering, physical sciences; journal
 * articles and technical reports, 5.18 million). Public JSON API, no key: https://www.osti.gov/api/v1/docs
 * Every word must match; the total is the `X-Total-Count` header.
 */
import { Paper } from '../models/Paper.js';
import { SearchOptions } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';
export declare class OSTISearcher extends MetadataOnlySource {
    protected readonly options: (keyof SearchOptions)[];
    constructor();
    search(query: string, options?: SearchOptions): Promise<Paper[]>;
    private parseRecord;
}
//# sourceMappingURL=OSTISearcher.d.ts.map