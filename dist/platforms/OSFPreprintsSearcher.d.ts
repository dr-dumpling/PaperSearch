/**
 * OSF Preprints through SHARE's search (Center for Open Science): SocArXiv, PsyArXiv, EdArXiv,
 * LawArXiv and the other preprint servers hosted on OSF; social sciences, psychology, education, law.
 * Public JSON, no key: https://share.osf.io/trove/docs. Every word must match; it gives the total
 * (very large ones only as "ten thousands and more"). One class serves all of OSF (`osf`) and each
 * server (`socarxiv`, ...), which is a filter on the publisher.
 */
import { Paper } from '../models/Paper.js';
import { SearchOptions } from './PaperSource.js';
import { MetadataOnlySource } from './MetadataOnlySource.js';
/** The OSF preprint servers searched one by one; `osf` is all of them. */
export declare const OSF_SERVERS: Record<string, string>;
export declare class OSFPreprintsSearcher extends MetadataOnlySource {
    private readonly id;
    protected readonly options: (keyof SearchOptions)[];
    private readonly publisher?;
    /** `server`: one of OSF_SERVERS, or none for every OSF preprint. */
    constructor(id?: string);
    search(query: string, options?: SearchOptions): Promise<Paper[]>;
    private parseCard;
}
//# sourceMappingURL=OSFPreprintsSearcher.d.ts.map