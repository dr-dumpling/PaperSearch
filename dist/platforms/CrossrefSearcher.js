/**
 * Crossref API Integration
 *
 * Crossref is a DOI registration agency providing free access to scholarly metadata.
 * No API key required, but providing email (mailto parameter) is recommended for polite pool access.
 *
 * Documentation: https://api.crossref.org/
 */
import axios from 'axios';
import { PaperFactory, partialDate } from '../models/Paper.js';
import { PaperSource, yearRange, dayRange, hasAuthor, hasJournal, withSearchInfo, relevancePool, orderPool } from './PaperSource.js';
import { sanitizeDoi, withTimeout } from '../infrastructure/security/SecurityUtils.js';
import { API_ENDPOINTS, DEFAULT_MAILTO, TIMEOUTS, USER_AGENT } from '../config/constants.js';
import { logDebug } from '../utils/Logger.js';
import { plainText } from '../models/plainText.js';
import { withCrossref } from './crossrefShared.js';
import { ErrorHandler } from '../infrastructure/http/ErrorHandler.js';
import { RequestCache } from '../infrastructure/cache/RequestCache.js';
/**
 * When the paper first came out, "2024-09" ("2024" without a month): Crossref's
 * ``issued``, the earlier of its online and print dates (a paper's file name).
 */
export function issuedMonth(issued) {
    const [year, month] = issued?.['date-parts']?.[0] ?? [];
    if (typeof year !== 'number' || !Number.isInteger(year) || year < 1000)
        return undefined;
    return typeof month === 'number' && month >= 1 && month <= 12 ? `${year}-${String(month).padStart(2, '0')}` : String(year);
}
/** Crossref record types that a search lists but are not papers (2026-12-07: peer reviews among the top ten). */
const NOT_PAPERS = new Set(['peer-review', 'component', 'grant']);
/**
 * Every other Crossref record type (its `/types`, 30 in all, 2026-12-08), asked for by name: Crossref
 * has no filter that leaves a type out, and one filter name given several times means any of them.
 * Left out after fetching, the figures and peer reviews took most of a page ("perovskite solar cell
 * stability": 13 of the first 15), and five papers asked for came back as two (2026-12-08).
 */
const PAPER_TYPES = [
    'journal-article', 'proceedings-article', 'posted-content', 'book-chapter', 'book-section', 'book-part',
    'book', 'monograph', 'edited-book', 'reference-book', 'reference-entry', 'book-track', 'book-set',
    'book-series', 'report', 'report-component', 'report-series', 'dissertation', 'standard', 'dataset',
    'database', 'journal', 'journal-volume', 'journal-issue', 'proceedings', 'proceedings-series', 'other'
];
/** At most this many requests for one search, the next only within this many ms of the first (45 s in all for Crossref in a search of several sources). */
const CROSSREF_MAX_REQUESTS = 3;
const CROSSREF_PAGING_MS = 20000;
export class CrossrefSearcher extends PaperSource {
    client;
    mailto;
    cache;
    constructor(mailto) {
        super('crossref', 'https://api.crossref.org/works', undefined);
        this.mailto = mailto || process.env.CROSSREF_MAILTO || DEFAULT_MAILTO;
        this.client = axios.create({
            baseURL: this.baseUrl,
            timeout: TIMEOUTS.DEFAULT,
            headers: {
                'Accept': 'application/json',
                'User-Agent': `${USER_AGENT} (mailto:${this.mailto})`
            }
        });
        this.cache = new RequestCache({
            maxSize: 100,
            ttlMs: 3600000 // 1 hour
        });
    }
    getCapabilities() {
        return {
            search: true,
            download: false,
            fullText: false,
            citations: true,
            requiresApiKey: false,
            supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy', 'sortOrder']
        };
    }
    /**
     * Clean and validate DOI format
     * @param doi Raw DOI string (may include URL prefixes)
     * @returns Cleaned DOI or null if invalid
     */
    cleanAndValidateDoi(doi) {
        const result = sanitizeDoi(doi);
        return result.valid ? result.sanitized : null;
    }
    async search(query, options = {}) {
        return this.searchFiltered(query, options);
    }
    /**
     * A search with Crossref filters of the caller's besides the years (`prefix:10.2139` for one
     * publisher's DOIs: the publisher routes, CrossrefPrefixSearcher).
     */
    async searchFiltered(query, options = {}, extraFilters = []) {
        const customOptions = options;
        const forceRefresh = customOptions.forceRefresh === true;
        const cacheKey = this.cache.generateKey('crossref', query, { ...options, extraFilters });
        // Check cache first
        if (!forceRefresh) {
            const cached = this.cache.get(cacheKey);
            if (cached) {
                return cached;
            }
        }
        const maxResults = Math.min(options.maxResults || 10, 1000);
        // The newest or the most cited of the top papers by relevance, ordered here: Crossref's own
        // order by date or citations takes any record with any one of the words, and the newest for
        // "sarcopenia resistance training" were a VR robot prototype and vocational schooling (2026-12-08).
        const ordered = options.sortBy === 'date' || options.sortBy === 'citations' ? options.sortBy : undefined;
        const wanted = ordered ? relevancePool(maxResults) : maxResults;
        // An author is a field query, which only weighs the ranking: the papers without that author are
        // left out below, so more rows are asked for (the filter was not sent before 2026-12-07).
        // A journal is a field query too (`query.container-title`): records of other journals are left out below.
        const rows = options.author || options.journal ? Math.min(Math.max(wanted * 3, 50), 1000) : wanted;
        const params = {
            // Without words, the journal or the author alone (2026-12-12).
            ...(query.trim() ? { query } : {}),
            rows,
            mailto: this.mailto,
            ...(options.author ? { 'query.author': options.author } : {}),
            ...(options.journal ? { 'query.container-title': options.journal } : {}),
            sort: 'relevance',
            order: !ordered && options.sortOrder === 'asc' ? 'asc' : 'desc'
        };
        // Build filters: the caller's, the years, and the record types that are papers.
        const filters = [...extraFilters];
        // A date window (with the years, one range): Crossref's pub-date is the earliest of print and online.
        const days = options.dateFrom || options.dateTo ? dayRange(options) : undefined;
        if (days) {
            if (days.from)
                filters.push(`from-pub-date:${days.from}`);
            if (days.to)
                filters.push(`until-pub-date:${days.to}`);
        }
        else if (options.year) {
            // One year is that year only (it used to mean "from that year on"); `2018-` is open-ended.
            const years = yearRange(options.year);
            if (years) {
                filters.push(`from-pub-date:${years[0]}`);
                if (years[1])
                    filters.push(`until-pub-date:${years[1]}`);
            }
        }
        // The newest first put records dated 2117, 2108, ... (wrong dates) and issues still to come at the
        // top (2026-12-07): nothing later than today, unless the years asked for end earlier.
        if (options.sortBy === 'date' && !filters.some(filter => filter.startsWith('until-pub-date:'))) {
            filters.push(`until-pub-date:${new Date().toISOString().slice(0, 10)}`);
        }
        filters.push(...PAPER_TYPES.map(type => `type:${type}`));
        params.filter = filters.join(',');
        try {
            const kept = [];
            const seen = new Set();
            let listed = 0;
            let total;
            const started = Date.now();
            // Further pages while papers by the author asked for are still short, within a few requests.
            for (let request = 0; request < CROSSREF_MAX_REQUESTS && (request === 0 || Date.now() - started < CROSSREF_PAGING_MS); request += 1) {
                // Refused (429) when another search on this computer is asking Crossref too: wait as it says,
                // or 2, 4, 8, 16 seconds, within the 45 s a search of several sources gives it.
                const response = await ErrorHandler.retryWithBackoff(() => withCrossref(() => this.client.get('', { params: { ...params, ...(listed ? { offset: listed } : {}) } })), { context: 'Crossref search', maxRetries: 4, respectRetryAfter: true, maxDelayMs: 16000 });
                if (response.status !== 200 || !Array.isArray(response.data?.message?.items)) {
                    throw new Error(`Crossref answered HTTP ${response.status} without a list of works`);
                }
                const items = response.data.message.items;
                // Crossref's total counts any one word: never reported, but it says whether there is more.
                const count = Number(response.data.message['total-results']);
                if (Number.isFinite(count))
                    total = count;
                listed += items.length;
                for (const paper of this.parseSearchResponse(response.data)) {
                    const key = (paper.doi || paper.paperId).toLowerCase();
                    if (seen.has(key) || !hasAuthor(paper.authors, options.author)
                        || !hasJournal([paper.journal, paper.extra?.journalAbbreviation], options.journal))
                        continue;
                    seen.add(key);
                    kept.push(paper);
                }
                if (kept.length >= wanted || items.length < rows)
                    break;
            }
            const found = kept.slice(0, wanted);
            const papers = withSearchInfo(ordered ? orderPool(found, ordered, options.sortOrder === 'asc').slice(0, maxResults) : found, {
                ...(total !== undefined ? { hits: total } : {}),
                ...(ordered ? { pool: found.length } : {}),
                // Fewer than asked for because records were left out, not because Crossref had no more.
                ...(found.length < maxResults && listed > found.length
                    ? { listed, ...(options.journal ? { listedMatch: `${options.author ? 'by the author and ' : ''}in the journal asked for` } : {}) } : {})
            });
            // Cache results
            this.cache.set(cacheKey, papers);
            return papers;
        }
        catch (error) {
            this.handleHttpError(error, 'search');
        }
    }
    async getPaperByDoi(doi) {
        const cleanDoi = this.cleanAndValidateDoi(doi);
        if (!cleanDoi) {
            return null;
        }
        try {
            // Encode DOI for URL path (DOIs can contain special characters like /)
            const encodedDoi = encodeURIComponent(cleanDoi);
            const response = await ErrorHandler.retryWithBackoff(() => withCrossref(() => this.client.get(`/${encodedDoi}`, { params: { mailto: this.mailto } })), { context: 'Crossref getPaperByDoi' });
            if (response.status === 200 && response.data?.message) {
                const paper = this.parsePaper(response.data.message);
                // Extract references
                if (paper) {
                    const references = this.extractReferenceDois(response.data.message);
                    paper.references = references;
                }
                return paper;
            }
            return null;
        }
        catch (error) {
            // 404 means not found
            if (error?.response?.status === 404) {
                return null;
            }
            this.handleHttpError(error, 'getPaperByDoi');
            return null;
        }
    }
    async getCitations(doi) {
        // Crossref API doesn't directly provide citations
        // Use OpenCitations COCI API as supplement
        const cleanDoi = this.cleanAndValidateDoi(doi);
        if (!cleanDoi) {
            return [];
        }
        try {
            // Encode DOI for URL path
            const encodedDoi = encodeURIComponent(cleanDoi);
            // Wrap with timeout for additional protection
            const response = await withTimeout(axios.get(`${API_ENDPOINTS.OPENCITATIONS}/citations/${encodedDoi}`, { timeout: TIMEOUTS.DEFAULT }), TIMEOUTS.DEFAULT + TIMEOUTS.BUFFER, 'OpenCitations API request timed out');
            if (response.status !== 200) {
                return [];
            }
            const citingDois = [];
            for (const item of response.data || []) {
                if (item.citing) {
                    citingDois.push(item.citing);
                }
            }
            if (citingDois.length === 0) {
                return [];
            }
            // Fetch citing papers (limit to 50)
            const papers = [];
            for (const citingDoi of citingDois.slice(0, 50)) {
                try {
                    const paper = await this.getPaperByDoi(citingDoi);
                    if (paper) {
                        papers.push(paper);
                    }
                }
                catch (error) {
                    // Skip failed DOIs
                }
            }
            return papers;
        }
        catch (error) {
            this.handleHttpError(error, 'getCitations');
        }
    }
    async getReferences(doi) {
        try {
            const paper = await this.getPaperByDoi(doi);
            if (!paper || !paper.references || paper.references.length === 0) {
                return [];
            }
            // Fetch reference papers (limit to 50)
            const papers = [];
            for (const refDoi of paper.references.slice(0, 50)) {
                try {
                    const refPaper = await this.getPaperByDoi(refDoi);
                    if (refPaper) {
                        papers.push(refPaper);
                    }
                }
                catch (error) {
                    // Skip failed DOIs
                }
            }
            return papers;
        }
        catch (error) {
            this.handleHttpError(error, 'getReferences');
        }
    }
    async downloadPdf(paperId, options) {
        throw new Error('Crossref does not support direct PDF download');
    }
    async readPaper(paperId, options) {
        throw new Error('Crossref does not support full text extraction');
    }
    parseSearchResponse(data) {
        const papers = [];
        const items = data.message?.items || [];
        for (const item of items) {
            // Not papers: a review report of a paper ("Review for …") and a figure's or table's DOI.
            if (NOT_PAPERS.has(String(item?.type || '')))
                continue;
            const paper = this.parsePaper(item);
            if (paper) {
                papers.push(paper);
            }
        }
        return papers;
    }
    parsePaper(data) {
        try {
            const doi = data.DOI || '';
            // Extract title
            const titleList = data.title || [];
            const title = plainText(titleList[0] || '') || 'No title';
            // Extract authors
            const authors = [];
            for (const author of data.author || []) {
                const given = author.given || '';
                const family = author.family || '';
                const fullName = `${given} ${family}`.trim();
                if (fullName) {
                    authors.push(fullName);
                }
            }
            // Extract abstract - may contain HTML tags
            let abstract = data.abstract || '';
            if (abstract) {
                // Remove HTML tags
                abstract = abstract.replace(/<[^>]+>/g, '');
            }
            // Extract publication date
            let publishedDate = null;
            let year;
            // The earliest of the print and online dates (`published`, `issued`), as Crossref's own
            // date filter counts it; the print date first made a 2020 paper show as 2026.
            const dateData = data['published'] ||
                data['issued'] ||
                data['published-online'] ||
                data['published-print'] ||
                data['created'];
            if (dateData && dateData['date-parts']?.[0]) {
                const dateParts = dateData['date-parts'][0];
                if (dateParts.length > 0 && typeof dateParts[0] === 'number') {
                    year = dateParts[0];
                    // UTC: no slip into the day before; a year or a month alone stays one (SSRN's are years).
                    publishedDate = partialDate(year, dateParts[1], dateParts[2]);
                }
            }
            // Extract journal name
            const containerTitleList = data['container-title'] || [];
            const journal = plainText(containerTitleList[0] || '') || undefined;
            // The publisher's short title of it ("Nat Med", "Int. J. Neur. Syst."; some give the full name).
            const journalAbbreviation = plainText(data['short-container-title']?.[0] || '') || undefined;
            // Extract publisher
            const publisher = data.publisher || '';
            // Extract citation count
            const citationCount = data['is-referenced-by-count'] || 0;
            // Extract URL
            const url = data.URL || (doi ? `https://doi.org/${doi}` : '');
            // Extract pages, volume, issue
            const pages = data.page || undefined;
            const volume = data.volume || undefined;
            const issue = data.issue || undefined;
            // Document type
            const docType = data.type || '';
            return PaperFactory.create({
                paperId: doi,
                title: title,
                authors: authors,
                abstract: abstract,
                source: 'crossref',
                publishedDate: publishedDate,
                year: year,
                journal: journal,
                doi: doi,
                url: url,
                pdfUrl: '',
                volume: volume,
                issue: issue,
                pages: pages,
                citationCount: citationCount,
                // journal-article is a paper, a news item or an editorial alike: its kind stays unknown (articleKind).
                publicationTypes: docType ? [docType] : [],
                extra: {
                    publisher: publisher,
                    type: docType,
                    issn: data.ISSN || [],
                    ...(journalAbbreviation ? { journalAbbreviation } : {}),
                    ...(issuedMonth(data.issued) ? { issued: issuedMonth(data.issued) } : {}),
                    isbn: data.ISBN || [],
                    subjects: data.subject || []
                }
            });
        }
        catch (error) {
            logDebug('Error parsing Crossref paper:', error.message);
            return null;
        }
    }
    extractReferenceDois(data) {
        const references = [];
        const referenceData = data.reference || [];
        for (const ref of referenceData) {
            const doi = ref.DOI;
            if (doi) {
                references.push(doi);
            }
        }
        return references;
    }
}
//# sourceMappingURL=CrossrefSearcher.js.map