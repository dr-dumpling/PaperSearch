export type { SemanticSnippetResult } from '../../platforms/SemanticScholarSearcher.js';
export interface SemanticSnippetSearchArgs {
    query: string;
    limit?: number;
    year?: string;
    fieldsOfStudy?: string | string[];
    paperIds?: string | string[];
    authors?: string | string[];
    venue?: string | string[];
    minCitationCount?: number;
    publicationDateOrYear?: string;
    fields?: string | string[];
}
/** Where a snippet came from: Sciverse's full-text index or Semantic Scholar's snippet index. */
export type SnippetProvider = 'sciverse' | 'semantic';
/** One snippet from either source: the passage, the paper it is in, and one line to cite it by. */
export interface SnippetResult {
    provider: SnippetProvider;
    score: number | null;
    paper: {
        title: string;
        authors: string[];
        url: string;
        doi: string | null;
        pmid: string | null;
        year: number | null;
        journal: string | null;
        /** found: DOI, year and journal looked up; not_found: no record; lookup_failed: the lookup itself failed */
        metadataStatus: 'found' | 'not_found' | 'lookup_failed';
        corpusId?: string;
        /** Sciverse's id of the full text the passage is in. */
        docId?: string;
        openAccessInfo?: Record<string, unknown>;
    };
    snippet: {
        text: string;
        snippetKind: string;
        section: string;
        snippetOffset?: Record<string, unknown>;
        annotations?: Record<string, unknown>;
    };
    text: string;
    /** First author et al., year, journal · section or page · DOI · licence */
    source: string;
}
export interface SnippetSearchArgs {
    query: string;
    limit?: number;
    year?: string;
    /** sciverse, semantic or all; by default every source whose key is set. */
    sources?: string | string[];
}
//# sourceMappingURL=types.d.ts.map