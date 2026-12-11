import { apiKeyHint } from '../../config/apiKeySignup.js';
import { searchSciverse, sciversePost } from './sciverse.js';
export async function searchBodySnippets(searchers, args) {
    return searchers.semantic.searchSnippets(args);
}
export const SNIPPET_SOURCE_NAMES = {
    sciverse: 'Sciverse',
    semantic: 'Semantic Scholar'
};
/** The key each source needs. */
export const SNIPPET_SOURCE_KEYS = {
    sciverse: 'SCIVERSE_API_TOKEN',
    semantic: 'SEMANTIC_SCHOLAR_API_KEY'
};
/** In the order they are asked and listed. */
const SOURCES = ['sciverse', 'semantic'];
function listOf(value) {
    const items = Array.isArray(value) ? value : String(value || '').split(',');
    return items.map(item => item.trim().toLowerCase()).filter(Boolean);
}
/**
 * Which snippet sources to ask. Both cover every field and each needs its key: by default every source whose key is
 * set, Sciverse first; named ones (sources) when asked. With no key at all the search cannot run, and says which key
 * to get (Sciverse's first: a token is easy to get).
 */
export function planSnippetSources(args, keys) {
    const asked = listOf(args.sources).filter(source => source !== 'auto');
    const wanted = new Set(asked.length
        ? asked.flatMap((source) => {
            if (source === 'all')
                return SOURCES;
            if (source === 'sciverse')
                return ['sciverse'];
            if (source === 'semantic' || source === 'semantic_scholar')
                return ['semantic'];
            throw new Error(`Unknown snippet source "${source}"; use sciverse, semantic or all.`);
        })
        : SOURCES);
    const named = SOURCES.filter(source => wanted.has(source));
    const plan = {
        use: named.filter(source => keys[source]),
        unkeyed: asked.length ? named.filter(source => !keys[source]) : []
    };
    if (!plan.use.length) {
        const needed = asked.length ? named : SOURCES;
        const which = needed.map(source => `${SNIPPET_SOURCE_NAMES[source]} (${SNIPPET_SOURCE_KEYS[source]})`).join(' or ');
        throw new Error(`Body snippet search needs an API key: ${which}.` +
            (needed.includes('sciverse') ? ' Sciverse is recommended: every field, and its token is easy to get.' : '') +
            ` ${apiKeyHint(SNIPPET_SOURCE_KEYS[needed[0]])}`);
    }
    return plan;
}
/** Sciverse with the token the configuration gives (the environment, or the saved settings loaded into it). */
function configuredSciverse() {
    return { token: process.env.SCIVERSE_API_TOKEN?.trim() || '', post: sciversePost };
}
/** Snippets from the planned sources at once, each source's own best first, Sciverse's ahead. */
export async function searchSnippets(searchers, args, sciverse = configuredSciverse()) {
    const plan = planSnippetSources(args, { sciverse: !!sciverse.token, semantic: searchers.semantic.hasApiKey() });
    const limit = args.limit ?? 5;
    const settled = await Promise.allSettled(plan.use.map(async (provider) => provider === 'semantic'
        ? (await searchers.semantic.searchSnippets({ query: args.query, limit, year: args.year })).map(result => ({
            provider: 'semantic',
            ...result
        }))
        : searchSciverse({ query: args.query, limit, year: args.year }, sciverse)));
    const outcome = { results: [], counts: [], failures: [] };
    const seen = new Set();
    settled.forEach((result, index) => {
        const provider = plan.use[index];
        if (result.status === 'rejected') {
            outcome.failures.push({ provider, reason: String(result.reason?.message || result.reason) });
            return;
        }
        let count = 0;
        for (const snippet of result.value) {
            const key = snippet.text.toLowerCase().replace(/\s+/g, ' ').slice(0, 200);
            if (seen.has(key))
                continue;
            seen.add(key);
            outcome.results.push(snippet);
            count += 1;
        }
        outcome.counts.push({ provider, count });
    });
    for (const provider of plan.unkeyed) {
        outcome.failures.push({ provider, reason: `needs ${SNIPPET_SOURCE_KEYS[provider]}. ${apiKeyHint(SNIPPET_SOURCE_KEYS[provider])}` });
    }
    if (!outcome.counts.length) {
        throw new Error(outcome.failures.map(failure => `${SNIPPET_SOURCE_NAMES[failure.provider]}: ${failure.reason}`).join('; '));
    }
    return outcome;
}
//# sourceMappingURL=service.js.map