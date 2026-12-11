import { handleSemanticSnippets, handleSnippets } from './handler.js';
import { SearchSemanticSnippetsSchema, SearchSnippetsSchema } from './schemas.js';
export const SEARCH_SEMANTIC_SNIPPETS_TOOL = {
    name: 'search_semantic_snippets',
    description: 'Search Semantic Scholar Open Access snippet index for text excerpts from titles, abstracts, and body text. Requires SEMANTIC_SCHOLAR_API_KEY.',
    inputSchema: {
        type: 'object',
        properties: {
            query: { type: 'string', description: 'Natural-language query for text snippets' },
            limit: {
                type: 'number',
                minimum: 1,
                maximum: 1000,
                description: 'Maximum number of snippet results to return. Default: 5'
            },
            year: { type: 'string', description: 'Publication year filter, e.g. "2020-2024"' },
            fieldsOfStudy: {
                anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
                description: 'Field-of-study filter, e.g. "Medicine" or ["Medicine","Biology"]'
            },
            paperIds: {
                anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
                description: 'Optional paper IDs to restrict results to, comma-separated or array'
            },
            authors: {
                anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
                description: 'Optional author-name filter, comma-separated or array'
            },
            venue: {
                anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
                description: 'Optional venue filter, comma-separated or array'
            },
            minCitationCount: {
                type: 'number',
                minimum: 0,
                description: 'Only return snippets from papers with at least this many citations'
            },
            publicationDateOrYear: {
                type: 'string',
                description: 'Publication date/year range, e.g. "2020-01-01:2024-12-31"'
            },
            fields: {
                anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
                description: 'Optional Semantic Scholar snippet fields to return'
            }
        },
        required: ['query']
    }
};
export const SEARCH_SNIPPETS_TOOL = {
    name: 'search_snippets',
    description: "Find passages in papers' body text that answer a question (methods, parameters, settings, wording), each with its paper and a line to cite it. " +
        'Sources, every field, asked at once and listed separately, Sciverse first: Sciverse (full texts; needs SCIVERSE_API_TOKEN, recommended) ' +
        'and Semantic Scholar (open-access papers; needs SEMANTIC_SCHOLAR_API_KEY). Either key is enough; with neither the tool says which to get.',
    inputSchema: {
        type: 'object',
        properties: {
            query: { type: 'string', description: 'The question in natural language' },
            sources: {
                anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
                description: 'sciverse, semantic or all. Default: every source whose key is set'
            },
            limit: { type: 'number', minimum: 1, maximum: 50, description: 'Snippets per source. Default: 5' },
            year: { type: 'string', description: 'Publication years: "2020", "2018-2022" or "2018-"' }
        },
        required: ['query']
    }
};
export const BODY_SNIPPET_SEARCH_TOOLS = [SEARCH_SEMANTIC_SNIPPETS_TOOL, SEARCH_SNIPPETS_TOOL];
/** The body-snippet tools, each with its arguments and handler (core/tools.ts collects them). */
export const BODY_SNIPPET_SEARCH_TOOL_DEFINITIONS = {
    search_semantic_snippets: {
        tool: SEARCH_SEMANTIC_SNIPPETS_TOOL,
        schema: SearchSemanticSnippetsSchema,
        handle: async (args, searchers) => handleSemanticSnippets(args, searchers),
    },
    search_snippets: { tool: SEARCH_SNIPPETS_TOOL, schema: SearchSnippetsSchema, handle: async (args, searchers) => handleSnippets(args, searchers) },
};
//# sourceMappingURL=tools.js.map