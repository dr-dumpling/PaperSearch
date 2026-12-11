/**
 * EconBiz (ZBW, German National Library of Economics): economics and business, with working papers;
 * 10.5 million records. Public JSON API, no key, no quota at present; not to be used to copy the
 * index at large: https://api.econbiz.de/doc. Every word must match; years and a person go into the query.
 */
import { Paper } from '../models/Paper.js';
import { SearchOptions } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';
export declare class EconBizSearcher extends MetadataOnlySource {
    protected readonly options: (keyof SearchOptions)[];
    constructor();
    search(query: string, options?: SearchOptions): Promise<Paper[]>;
    private parseHit;
}
//# sourceMappingURL=EconBizSearcher.d.ts.map