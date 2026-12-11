/**
 * Sciverse (sciverse.space): passages of papers' full texts in every field that answer a question, ranked by meaning,
 * each with its paper. Needs SCIVERSE_API_TOKEN (a token from https://sciverse.space/tokens). Its hits carry no DOI, and
 * their title, authors and venue in lower case: one meta-search call by the hits' doc_id looks up each paper's record.
 * https://sciverse.space/docs/sciverse/api/agentic-search
 */
import axios from 'axios';
import { apiKeyHint } from '../../config/apiKeySignup.js';
import { TIMEOUTS, USER_AGENT } from '../../config/constants.js';
import { ErrorHandler } from '../../infrastructure/http/ErrorHandler.js';
import { RateLimiter } from '../../infrastructure/rate-limit/RateLimiter.js';
import { yearRange } from '../../platforms/PaperSource.js';
export const SCIVERSE_API = 'https://api.sciverse.space';
// The documented default: 30 requests a minute per account (one search makes two).
const limiter = new RateLimiter({ requestsPerSecond: 0.5, burstCapacity: 4 });
export const sciversePost = async (path, body, token) => {
    await limiter.waitForPermission();
    return ErrorHandler.retryWithBackoff(() => axios.post(`${SCIVERSE_API}${path}`, body, {
        headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/json',
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
        },
        // A search takes 3.5 to 4 seconds (measured 2026-12-08).
        timeout: TIMEOUTS.DEFAULT,
        validateStatus: status => status < 500
    }), { context: `Sciverse ${path}` });
};
/** Why Sciverse refused, in words the user can act on. */
function refusal(status, data) {
    if (status === 401) {
        return new Error(`Sciverse did not accept the token (HTTP 401): check SCIVERSE_API_TOKEN. ${apiKeyHint('SCIVERSE_API_TOKEN')}`);
    }
    if (status === 429) {
        return new Error("Sciverse: this token reached its per-minute limit or its day's quota (HTTP 429); try again in a minute, or tomorrow if the day's quota is used up.");
    }
    const said = [data?.message, data?.error, data?.code].find(text => typeof text === 'string' && text.length <= 120);
    return new Error(`Sciverse answered HTTP ${status}${said ? ` (${said})` : ''}`);
}
/** No passage matched: Sciverse says so with a 400 EMPTY_RESULT. */
function emptyResult(status, data) {
    return status === 400 && /EMPTY_RESULT/.test(JSON.stringify(data ?? ''));
}
function authorNames(author) {
    return (Array.isArray(author) ? author : [])
        .map(entry => (typeof entry === 'string' ? entry : entry?.name || '').trim())
        .filter(Boolean);
}
function sourceLine(paper, section) {
    const first = paper.authors[0];
    const who = first ? (paper.authors.length > 1 ? `${first} et al.` : first) : '';
    const head = [who, paper.year ? String(paper.year) : '', paper.journal || ''].filter(Boolean).join(', ');
    return [head || paper.title, section, paper.doi ? `DOI ${paper.doi}` : ''].filter(Boolean).join(' · ');
}
/** The record's fields asked for; with a token that may not read some of them (403), the DOI and title alone. */
const RECORD_FIELDS = [['doc_id', 'doi', 'title', 'author', 'publication_venue_name_unified'], ['doc_id', 'doi', 'title']];
/**
 * Each paper's record by its doc_id, from one meta-search call (two when the token may not read the authors or venue);
 * undefined when the lookup itself failed: the passages stand, their DOI marked as not looked up.
 */
async function recordsByDocId(docIds, deps) {
    if (!docIds.length)
        return new Map();
    try {
        for (const [attempt, fields] of RECORD_FIELDS.entries()) {
            const response = await deps.post('/meta-search', {
                filters: [{ field: 'doc_id', operator: 'FILTER_OP_IN', value: docIds }],
                fields,
                page_size: Math.min(200, docIds.length * 2)
            }, deps.token);
            if (response.status === 403 && attempt < RECORD_FIELDS.length - 1)
                continue;
            if (response.status >= 400 || !Array.isArray(response.data?.results))
                return undefined;
            const found = new Map();
            for (const record of response.data.results) {
                if (!record?.doc_id || found.has(record.doc_id))
                    continue;
                found.set(record.doc_id, {
                    doi: typeof record.doi === 'string' ? record.doi.trim() : '',
                    title: typeof record.title === 'string' ? record.title.trim() : '',
                    authors: authorNames(record.author),
                    venue: typeof record.publication_venue_name_unified === 'string' ? record.publication_venue_name_unified.trim() : ''
                });
            }
            return found;
        }
    }
    catch {
        return undefined;
    }
    return undefined;
}
/**
 * Sciverse's passages for the question, best first, at most `limit`, each with its paper: its record's DOI, title,
 * authors and venue (the hit's own, in lower case, when there is no record), the year from the hit. A year filter goes to Sciverse; it lets passages without a year
 * through (its filters are soft), so a passage whose year falls outside is left out here too.
 */
export async function searchSciverse(args, deps) {
    const limit = args.limit ?? 5;
    const range = yearRange(args.year);
    const filters = range
        ? { publication_published_year: { gte: range[0], ...(range[1] === undefined ? {} : { lte: range[1] }) } }
        : {};
    const response = await deps.post('/agentic-search', { query: args.query, top_k: limit, filters }, deps.token);
    if (emptyResult(response.status, response.data))
        return [];
    if (response.status >= 400)
        throw refusal(response.status, response.data);
    const hits = Array.isArray(response.data?.hits) ? response.data.hits : [];
    const kept = hits
        .filter(hit => {
        if (!String(hit.chunk || '').trim())
            return false;
        const year = hit.publication_published_year;
        return !range || typeof year !== 'number' || (year >= range[0] && (range[1] === undefined || year <= range[1]));
    })
        .slice(0, limit);
    const records = await recordsByDocId([...new Set(kept.map(hit => hit.doc_id).filter((id) => !!id))], deps);
    return kept.map(hit => {
        const record = hit.doc_id ? records?.get(hit.doc_id) : undefined;
        const doi = record?.doi || null;
        const text = String(hit.chunk).trim();
        // page_no counts from 0 (a passage on a paper's first page says 0, seen 2026-12-08): shown from 1, as printed.
        const section = typeof hit.page_no === 'number' ? `p. ${hit.page_no + 1}` : '';
        const paper = {
            title: record?.title || String(hit.title || '').trim(),
            authors: record?.authors.length ? record.authors : authorNames(hit.author),
            url: doi ? `https://doi.org/${doi}` : '',
            doi,
            pmid: null,
            year: typeof hit.publication_published_year === 'number' ? hit.publication_published_year : null,
            journal: record?.venue || hit.publication_venue_name_unified?.trim() || null,
            metadataStatus: doi ? 'found' : records ? 'not_found' : 'lookup_failed',
            ...(hit.doc_id ? { docId: hit.doc_id } : {})
        };
        return {
            provider: 'sciverse',
            score: typeof hit.score === 'number' ? hit.score : null,
            paper,
            snippet: {
                text,
                snippetKind: 'body',
                section,
                snippetOffset: { ...(typeof hit.offset === 'number' ? { start: hit.offset } : {}), ...(hit.source_type ? { sourceType: hit.source_type } : {}) }
            },
            text,
            source: sourceLine(paper, section)
        };
    });
}
//# sourceMappingURL=sciverse.js.map