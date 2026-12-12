import axios from 'axios';
import { PaperFactory } from '../models/Paper.js';
import { PaperSource, calendarDate, withSearchInfo, yearRange } from './PaperSource.js';
import { TIMEOUTS, USER_AGENT } from '../config/constants.js';
import { ErrorHandler } from '../infrastructure/http/ErrorHandler.js';
export class OpenReviewSearcher extends PaperSource {
    client;
    constructor() {
        super('openreview', 'https://api.openreview.net');
        this.client = axios.create({
            baseURL: this.baseUrl,
            timeout: TIMEOUTS.DEFAULT,
            headers: {
                Accept: 'application/json',
                'User-Agent': USER_AGENT
            }
        });
    }
    getCapabilities() {
        return {
            search: true,
            download: false,
            fullText: false,
            citations: false,
            requiresApiKey: false,
            supportedOptions: ['maxResults', 'year', 'author', 'journal', 'venue']
        };
    }
    async search(query, options = {}) {
        try {
            const params = {
                term: query,
                // Year, author and venue are checked here on what comes back: ask for a full page then.
                limit: options.year || options.author || options.journal || options.venue ? 100 : Math.min(options.maxResults || 10, 100)
            };
            const response = await ErrorHandler.retryWithBackoff(() => this.client.get('/notes/search', { params }), { context: 'OpenReview note search' });
            const maxResults = options.maxResults || 10;
            const listed = (response.data.notes || [])
                .map(note => this.parseNote(note))
                .filter((paper) => Boolean(paper));
            const papers = listed.filter(paper => this.matchesOptions(paper, options)).slice(0, maxResults);
            // Fewer than asked for because records were left out here: how many it listed, and by what (as OSF says it;
            // OpenReview said "nothing found" after none of its 100 was by the author, 2026-12-12).
            return withSearchInfo(papers, papers.length < maxResults && listed.length > papers.length
                ? { listed: listed.length, ...(OpenReviewSearcher.checkedFor(options) ? { listedMatch: OpenReviewSearcher.checkedFor(options) } : {}) }
                : {});
        }
        catch (error) {
            this.handleHttpError(error, 'search');
        }
    }
    async downloadPdf(_paperId, _options = {}) {
        throw new Error('OpenReview search returns PDF URLs but does not download files directly.');
    }
    async readPaper(_paperId, _options = {}) {
        throw new Error('OpenReview full-text parsing is not supported by this searcher.');
    }
    parseNote(note) {
        const content = note.content || {};
        const title = this.asString(this.contentValue(content, 'title'));
        if (!title)
            return null;
        const authors = this.asStringArray(this.contentValue(content, 'authors'));
        const authorIds = this.asStringArray(this.contentValue(content, 'authorids'));
        const abstract = this.asString(this.contentValue(content, 'abstract'));
        const venue = this.asString(this.contentValue(content, 'venue')) || this.asString(this.contentValue(content, 'venueid'));
        const pdfValue = this.asString(this.contentValue(content, 'pdf'));
        const htmlValue = this.asString(this.contentValue(content, 'html'));
        const doi = this.extractDoi(htmlValue) || this.extractDoi(this.asString(this.contentValue(content, 'doi')));
        const timestamp = note.pdate || note.cdate || note.tcdate || note.tmdate;
        // The day (UTC) it was published or posted, as every source gives a date: not its time of day.
        const publishedDate = timestamp ? calendarDate(new Date(timestamp).toISOString().slice(0, 10)) : null;
        const year = publishedDate?.getUTCFullYear();
        const url = note.forum || note.id ? `https://openreview.net/forum?id=${note.forum || note.id}` : htmlValue;
        return PaperFactory.create({
            paperId: note.id || note.forum || title,
            title: this.cleanText(title),
            authors,
            abstract: this.cleanText(abstract),
            doi,
            publishedDate,
            pdfUrl: this.resolveOpenReviewUrl(pdfValue),
            url,
            source: 'openreview',
            journal: venue || undefined,
            year,
            extra: {
                forum: note.forum || '',
                invitation: note.invitation || note.invitations?.[0] || '',
                domain: note.domain || '',
                signatures: note.signatures || [],
                authorIds,
                html: htmlValue
            }
        });
    }
    matchesOptions(paper, options) {
        if (options.year && paper.year && !this.yearMatches(paper.year, options.year))
            return false;
        if (options.author && !paper.authors.some(author => author.toLowerCase().includes(options.author.toLowerCase())))
            return false;
        const venue = options.venue || options.journal;
        if (venue && !(paper.journal || '').toLowerCase().includes(venue.toLowerCase()))
            return false;
        return true;
    }
    /** `2020`, `2018-2022`, and `2018-` from 2018 on (it was 2018 alone). */
    yearMatches(year, filter) {
        const range = yearRange(filter);
        if (!range)
            return true;
        return year >= range[0] && (range[1] === undefined || year <= range[1]);
    }
    /**
     * What the records it listed were checked for here, besides the author alone (which the report says itself):
     * `by the author and at the venue asked for`, `in the years asked for`.
     */
    static checkedFor(options) {
        const parts = [options.author && 'by the author', options.year && 'in the years', (options.venue || options.journal) && 'at the venue']
            .filter(Boolean);
        if (!parts.length || (parts.length === 1 && options.author))
            return undefined;
        return `${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]} asked for`;
    }
    contentValue(content, key) {
        const value = content[key];
        if (value && typeof value === 'object' && !Array.isArray(value) && 'value' in value) {
            return value.value;
        }
        return value;
    }
    asString(value) {
        if (typeof value === 'string')
            return value;
        if (typeof value === 'number')
            return String(value);
        return '';
    }
    asStringArray(value) {
        if (Array.isArray(value)) {
            return value.map(item => this.asString(item)).filter(Boolean);
        }
        const single = this.asString(value);
        return single ? [single] : [];
    }
    resolveOpenReviewUrl(value) {
        if (!value)
            return '';
        if (/^https?:\/\//i.test(value))
            return value;
        return `https://openreview.net${value.startsWith('/') ? value : `/${value}`}`;
    }
    extractDoi(value) {
        const match = value.match(/10\.\d{4,9}\/[^\s"'<>]+/i);
        return match ? match[0].replace(/[).,;]+$/, '') : '';
    }
}
//# sourceMappingURL=OpenReviewSearcher.js.map