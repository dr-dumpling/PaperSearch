import type { SnippetResult } from './types.js';
export declare const SCIVERSE_API = "https://api.sciverse.space";
/** One passage as agentic-search returns it; the account's permissions may leave fields out. */
export interface SciverseHit {
    chunk_id?: string;
    chunk?: string;
    doc_id?: string;
    title?: string;
    score?: number;
    source_type?: string;
    offset?: number;
    page_no?: number;
    author?: Array<string | {
        name?: string;
    }>;
    publication_venue_name_unified?: string;
    publication_published_year?: number;
    publication_published_date?: string;
    citation_count?: number;
    primary_topic?: string;
    primary_topic_domain?: string;
}
/** A POST to Sciverse's API with the token: its status and body (5xx retried, then thrown). */
export type SciversePost = (path: string, body: unknown, token: string) => Promise<{
    status: number;
    data: any;
}>;
export interface SciverseDeps {
    token: string;
    post: SciversePost;
}
export interface SciverseArgs {
    query: string;
    limit?: number;
    year?: string;
}
export declare const sciversePost: SciversePost;
/**
 * Sciverse's passages for the question, best first, at most `limit`, each with its paper: its record's DOI, title,
 * authors and venue (the hit's own, in lower case, when there is no record), the year from the hit. A year filter goes to Sciverse; it lets passages without a year
 * through (its filters are soft), so a passage whose year falls outside is left out here too.
 */
export declare function searchSciverse(args: SciverseArgs, deps: SciverseDeps): Promise<SnippetResult[]>;
//# sourceMappingURL=sciverse.d.ts.map