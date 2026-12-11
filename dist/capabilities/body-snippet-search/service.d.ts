import type { Searchers } from '../../registry/searchers.js';
import { type SciverseDeps } from './sciverse.js';
import type { SemanticSnippetResult, SemanticSnippetSearchArgs, SnippetProvider, SnippetResult, SnippetSearchArgs } from './types.js';
export declare function searchBodySnippets(searchers: Searchers, args: SemanticSnippetSearchArgs): Promise<SemanticSnippetResult[]>;
export declare const SNIPPET_SOURCE_NAMES: Record<SnippetProvider, string>;
/** The key each source needs. */
export declare const SNIPPET_SOURCE_KEYS: Record<SnippetProvider, string>;
/** The sources to ask, and those asked for by name whose key is not set (said, not searched). */
export interface SnippetPlan {
    use: SnippetProvider[];
    unkeyed: SnippetProvider[];
}
/**
 * Which snippet sources to ask. Both cover every field and each needs its key: by default every source whose key is
 * set, Sciverse first; named ones (sources) when asked. With no key at all the search cannot run, and says which key
 * to get (Sciverse's first: a token is easy to get).
 */
export declare function planSnippetSources(args: Pick<SnippetSearchArgs, 'sources'>, keys: Record<SnippetProvider, boolean>): SnippetPlan;
export interface SnippetSearchOutcome {
    results: SnippetResult[];
    counts: {
        provider: SnippetProvider;
        count: number;
    }[];
    failures: {
        provider: SnippetProvider;
        reason: string;
    }[];
}
/** Snippets from the planned sources at once, each source's own best first, Sciverse's ahead. */
export declare function searchSnippets(searchers: Searchers, args: SnippetSearchArgs, sciverse?: SciverseDeps): Promise<SnippetSearchOutcome>;
//# sourceMappingURL=service.d.ts.map