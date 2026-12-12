/**
 * One publisher's records through Crossref: its DOI prefix as a filter on a Crossref search
 * (ACM `10.1145`, SSRN `10.2139`, NBER `10.3386`, ...). The papers are Crossref's (title, authors,
 * abstract when the publisher deposits one, dates), relabelled with the route and a link to the
 * publisher's own page. The queue and the years are Crossref's (CrossrefSearcher, crossrefShared.ts).
 * Prefixes checked against Crossref's /prefixes on 2026-12-07.
 */
import { Paper } from '../models/Paper.js';
import { DownloadOptions, PaperSource, PlatformCapabilities, SearchOptions } from './PaperSource.js';
import { CrossrefSearcher } from './CrossrefSearcher.js';
export interface CrossrefRoute {
    /** The DOI prefix(es) that are this publisher's. */
    prefixes: string[];
    /** The publisher's page for a DOI; the DOI link when absent. */
    landing?: (doi: string) => string;
}
/** The publisher routes besides ACM (registry ids). */
export declare const CROSSREF_ROUTES: Record<string, CrossrefRoute>;
/**
 * One paper for the versions of a preprint, in the place the first one listed had (2026-12-12: TechRxiv, ChemRxiv,
 * Preprints.org and Research Square listed v1 and v2 as two papers): the latest version's record, first published
 * when its first version was posted, with every version's DOI in `extra.versions`. `merged`: the records merged in.
 */
export declare function mergeVersions(papers: Paper[]): {
    papers: Paper[];
    merged: number;
};
export declare class CrossrefPrefixSearcher extends PaperSource {
    private readonly route;
    private readonly crossref;
    constructor(id: string, route: CrossrefRoute, crossref?: CrossrefSearcher);
    getCapabilities(): PlatformCapabilities;
    search(query: string, options?: SearchOptions): Promise<Paper[]>;
    downloadPdf(_paperId: string, _options?: DownloadOptions): Promise<string>;
    readPaper(_paperId: string, _options?: DownloadOptions): Promise<string>;
    private relabel;
}
//# sourceMappingURL=CrossrefPrefixSearcher.d.ts.map