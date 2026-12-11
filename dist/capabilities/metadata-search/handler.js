import { normalizeArxivId } from '../../infrastructure/arxiv.js';
import { TIMEOUTS } from '../../config/constants.js';
import { PaperFactory } from '../../models/Paper.js';
import { logDebug } from '../../utils/Logger.js';
import { withTimeout } from '../../infrastructure/security/SecurityUtils.js';
import { getDoiLookupSources, getPlatformMetadata, resolvePlatformId } from '../../registry/platformMetadata.js';
import { dedupePapers, describeSourceSearch, searchMultipleSources, summarizeSourceSearch } from './MultiSourceSearchService.js';
/**
 * The first line of the answer is its message, and the command line takes the first `[` or `{`
 * in the text as the start of the data: the line keeps none (PubMed's query, `"knee"[MeSH Terms]`,
 * made the answer unreadable there). The query a source ran is in `source_details`.
 */
function messageLine(text) {
    return text.replace(/[[{]/g, '(').replace(/[\]}]/g, ')');
}
/** The first line of a search of several sources: how many papers, how many sources, what to look at. */
function multiSourceHeadline(result) {
    const failed = result.failed_sources.length;
    return `Found ${result.total} papers across ${result.sources_used.length - failed} source(s)`
        + (failed ? `; ${failed} could not be searched` : '')
        + (result.truncated ? '; some sources have more' : '')
        + '. Report it by `summary`, line by line.';
}
/** `PubMed: 215 matches; took the top 10 by relevance.` for the first line of a one-source search. */
function oneSourceLine(source, papers, options) {
    return messageLine(`${summarizeSourceSearch(source, describeSourceSearch(source, papers, options), options.author)}.`);
}
function jsonTextResponse(text) {
    return {
        content: [
            {
                type: 'text',
                text
            }
        ]
    };
}
function normalizeDoi(value) {
    return value
        .trim()
        .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
        .toLowerCase();
}
function paperMatchesDoi(paper, doi) {
    const id = normalizeArxivId(doi);
    if (id && paper.source === 'arxiv') {
        const found = normalizeArxivId(paper.paperId);
        return !!found && (/v\d+$/.test(id) ? found === id : found.replace(/v\d+$/, '') === id);
    }
    return normalizeDoi(paper.doi || '') === normalizeDoi(doi);
}
export async function handleGenericSearch(platform, args, searchers) {
    const resolvedPlatform = resolvePlatformId(platform);
    const searcher = searchers[resolvedPlatform];
    if (!searcher) {
        throw new Error(`Unsupported platform: ${platform}`);
    }
    const { query, ...searchOptions } = args;
    const results = await searcher.search(query, searchOptions);
    const displayName = getPlatformMetadata(platform)?.displayName || platform;
    const line = oneSourceLine(resolvedPlatform, results, searchOptions);
    return jsonTextResponse(`Found ${results.length} ${displayName} papers. ${line}\n\n${JSON.stringify(dedupePapers(results).map((paper) => PaperFactory.toDict(paper)), null, 2)}`);
}
export async function handleSearchPapers(args, searchers) {
    const { query, platform, sources, maxResults, year, author, journal, category, days, fetchDetails, fieldsOfStudy, sortBy, sortOrder } = args;
    const results = [];
    const searchOptions = {
        maxResults,
        year,
        author,
        journal,
        category,
        days,
        fetchDetails,
        fieldsOfStudy,
        sortBy,
        sortOrder
    };
    if (platform === 'all' || sources) {
        const result = await searchMultipleSources(searchers, query, platform === 'all' ? sources || 'all' : sources, searchOptions);
        return jsonTextResponse(`${multiSourceHeadline(result)}\n${messageLine(result.summary)}\n\n${JSON.stringify(result, null, 2)}`);
    }
    else {
        const resolvedPlatform = resolvePlatformId(platform);
        const searcher = searchers[resolvedPlatform];
        if (!searcher) {
            throw new Error(`Unsupported platform: ${platform}`);
        }
        const platformResults = await searcher.search(query, searchOptions);
        // The same paper twice in one source's list (OpenAIRE, CORE: two records of one work) is shown once.
        results.push(...dedupePapers(platformResults).map((paper) => PaperFactory.toDict(paper)));
        const line = oneSourceLine(resolvedPlatform, platformResults, searchOptions);
        return jsonTextResponse(`Found ${results.length} papers. ${line}\n\n${JSON.stringify(results, null, 2)}`);
    }
}
/** At most this many DOIs are looked up at the same time; each source keeps its own rate limit. */
const DOI_LOOKUP_CONCURRENCY = 5;
/** Ask ``sources`` for ``doi`` at the same time; the matching papers, in the order of ``sources``. */
async function lookupFrom(sources, doi, searchers, lookup) {
    const settled = await Promise.allSettled(sources.map(source => withTimeout(searchers[source].getPaperByDoi(doi), TIMEOUTS.SOURCE_TASK, `${source} DOI lookup timed out after ${TIMEOUTS.SOURCE_TASK}ms`)));
    const found = [];
    settled.forEach((result, i) => {
        const source = sources[i];
        lookup.sourcesUsed.push(source);
        lookup.sourceResults[source] = 0;
        if (result.status === 'rejected') {
            lookup.errors[source] = result.reason?.message || String(result.reason);
            lookup.failedSources.push(source);
            logDebug(`Error getting paper by DOI from ${source}:`, result.reason);
            return;
        }
        lookup.answered += 1;
        const paper = result.value;
        if (!paper)
            return;
        if (!paperMatchesDoi(paper, doi)) {
            lookup.errors[source] = `Returned DOI ${paper.doi || '(missing)'} did not match requested DOI ${doi}`;
            lookup.failedSources.push(source);
            return;
        }
        lookup.sourceResults[source] = 1;
        found.push(paper);
    });
    return found;
}
/**
 * One DOI. ``auto`` (the default): Crossref, where DOIs are registered, then the
 * other sources only when it does not know the DOI, the first match kept; waiting
 * on all of them made each DOI take as long as the slowest (Windows 2026-11-11:
 * about 7 s a DOI, Europe PMC alone 2-13 s). ``all``: every source, each copy kept.
 */
async function lookupDoi(doi, platform, searchers) {
    const lookup = { doi, papers: [], sourcesUsed: [], sourceResults: {}, errors: {}, failedSources: [], answered: 0 };
    const available = getDoiLookupSources().filter(source => source in searchers);
    let found;
    if (platform === 'all') {
        found = await lookupFrom(available, doi, searchers, lookup);
    }
    else if (platform === 'auto') {
        found = await lookupFrom(available.filter(source => source === 'crossref'), doi, searchers, lookup);
        if (!found.length)
            found = await lookupFrom(available.filter(source => source !== 'crossref'), doi, searchers, lookup);
        found = found.slice(0, 1);
    }
    else {
        const source = resolvePlatformId(platform);
        if (!searchers[source]) {
            throw new Error(`Unsupported platform: ${platform}`);
        }
        found = await lookupFrom([source], doi, searchers, lookup);
    }
    lookup.papers = found.map(paper => PaperFactory.toDict(paper));
    return lookup;
}
async function inPool(items, limit, work) {
    const out = new Array(items.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
            const at = next++;
            out[at] = await work(items[at]);
        }
    }));
    return out;
}
/**
 * ``get_paper_by_doi``: one DOI (``doi``) or many (``dois``) in one call. The answer
 * has one shape whatever the platform (user, 2026-11-11): every paper in ``papers``;
 * ``not_found`` for DOIs the sources answered for without the paper, ``lookup_failed``
 * for DOIs no source could answer for; ``warnings`` for sources that failed. One DOI
 * also gets its ``doi`` and per-source ``source_results``, ``errors``, ``failed_sources``.
 */
export async function handleGetPaperByDoi(args, searchers) {
    const platform = args.platform || 'auto';
    const seen = new Set();
    const dois = [...(args.dois || []), ...(args.doi ? [args.doi] : [])]
        .map(doi => doi.trim())
        .filter(doi => doi && !seen.has(normalizeDoi(doi)) && seen.add(normalizeDoi(doi)));
    if (!dois.length) {
        throw new Error('Give a DOI in doi, or several in dois.');
    }
    const lookups = await inPool(dois, DOI_LOOKUP_CONCURRENCY, doi => lookupDoi(doi, platform, searchers));
    const papers = lookups.flatMap(lookup => lookup.papers);
    const missing = lookups.filter(lookup => !lookup.papers.length);
    const notFound = missing.filter(lookup => lookup.answered > 0).map(lookup => lookup.doi);
    const lookupFailed = missing.filter(lookup => lookup.answered === 0).map(lookup => lookup.doi);
    const found = dois.length - missing.length;
    const one = lookups.length === 1 ? lookups[0] : undefined;
    const data = {
        ...(one ? { doi: one.doi } : {}),
        sources_requested: platform,
        requested: dois.length,
        found,
        not_found: notFound,
        lookup_failed: lookupFailed,
        total: papers.length,
        papers,
        sources_used: [...new Set(lookups.flatMap(lookup => lookup.sourcesUsed))],
        ...(one ? { source_results: one.sourceResults, errors: one.errors, failed_sources: one.failedSources } : {}),
        warnings: lookups.flatMap(lookup => lookup.failedSources.map(source => `${one ? '' : `${lookup.doi} `}${source}: ${lookup.errors[source]}`)),
    };
    // The first line holds no DOI: the CLI reads the JSON from the first bracket on.
    const summary = `DOI lookup: ${found} of ${dois.length} found`
        + (lookupFailed.length ? `, ${lookupFailed.length} could not be checked` : '')
        + (platform === 'all' ? `; ${papers.length} record(s) from ${data.sources_used.length} source(s)` : '')
        + '.';
    return jsonTextResponse(`${summary}\n\n${JSON.stringify(data, null, 2)}`);
}
//# sourceMappingURL=handler.js.map