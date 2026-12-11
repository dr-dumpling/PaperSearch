import type { Searchers } from '../../registry/searchers.js';
import { type SnippetSearchOutcome } from './service.js';
import type { SemanticSnippetSearchArgs, SnippetSearchArgs } from './types.js';
export declare function handleSemanticSnippets(args: SemanticSnippetSearchArgs, searchers: Searchers): Promise<{
    content: {
        type: "text";
        text: string;
    }[];
}>;
/** The first line: how many snippets from how many sources, and where the per-source lines are. */
export declare function snippetHeadline(outcome: SnippetSearchOutcome): string;
/** One line per source: how many it gave, or why it gave none; then what to check before citing. */
export declare function snippetSummary(outcome: SnippetSearchOutcome): string;
export declare function handleSnippets(args: SnippetSearchArgs, searchers: Searchers): Promise<{
    content: {
        type: "text";
        text: string;
    }[];
}>;
//# sourceMappingURL=handler.d.ts.map