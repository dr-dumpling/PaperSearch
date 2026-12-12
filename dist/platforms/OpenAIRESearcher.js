import axios from 'axios';
import * as xml2js from 'xml2js';
import { PaperFactory } from '../models/Paper.js';
import { PaperSource, withSearchInfo, yearRange } from './PaperSource.js';
import { TIMEOUTS, USER_AGENT } from '../config/constants.js';
export class OpenAIRESearcher extends PaperSource {
    client;
    // Anonymous: OpenAIRE's key only raised its rate limit, and its token lasted an hour (the user, 2026-12-11: "key
    // 去掉就行，不然太麻烦"); an OPENAIRE_API_KEY left in the environment is not read.
    constructor() {
        super('openaire', 'https://api.openaire.eu');
        this.client = axios.create({
            baseURL: this.baseUrl,
            timeout: TIMEOUTS.DEFAULT,
            headers: {
                Accept: 'application/xml,text/xml;q=0.9,*/*;q=0.8',
                'User-Agent': USER_AGENT
            },
            responseType: 'text',
            validateStatus: status => status < 500 || [500, 502, 503, 504].includes(status)
        });
    }
    getCapabilities() {
        return {
            search: true,
            download: false,
            fullText: false,
            citations: false,
            requiresApiKey: false,
            supportedOptions: ['maxResults', 'year']
        };
    }
    async search(query, options = {}) {
        try {
            const years = yearRange(options.year);
            const maxResults = Math.min(options.maxResults || 10, 100);
            // The years are checked here on more of its list: its publications search answers 500 to any date parameter
            // (fromDateAccepted, toDateAccepted, 2026-12-12), so none is sent.
            const xml = await this.searchXml(query, years ? Math.min(Math.max(maxResults * 4, 40), 100) : maxResults);
            const trimmed = (xml || '').trim();
            if (!trimmed) {
                throw new Error('Empty XML response received from OpenAIRE');
            }
            if (!trimmed.startsWith('<')) {
                const preview = trimmed.slice(0, 120).replace(/\s+/g, ' ');
                throw new Error(`Invalid XML response received (expected markup, got: "${preview}...")`);
            }
            const parsed = await xml2js.parseStringPromise(trimmed, {
                explicitArray: false,
                explicitCharkey: true,
                attrkey: '$',
                charkey: '_',
                mergeAttrs: false
            });
            const resultNodes = this.collectNodes(parsed, 'result');
            const papers = [];
            let listed = 0;
            for (const node of resultNodes) {
                const paper = this.parseResult(node);
                if (!paper)
                    continue;
                listed += 1;
                // A record without a year, or outside the years, is left out.
                if (years && (!paper.year || paper.year < years[0] || (years[1] !== undefined && paper.year > years[1])))
                    continue;
                if (papers.length < maxResults)
                    papers.push(paper);
            }
            // Fewer than asked for because records were left out here: how many it listed, and by what.
            return withSearchInfo(papers, years && papers.length < maxResults && listed > papers.length
                ? { listed, listedMatch: 'in the years asked for' } : {});
        }
        catch (error) {
            this.handleHttpError(error, 'search');
        }
    }
    async downloadPdf(_paperId, _options = {}) {
        throw new Error('OpenAIRE does not provide direct downloads in this CLI. Use pdf_url with download_with_fallback.');
    }
    async readPaper(_paperId, _options = {}) {
        throw new Error('OpenAIRE is a discovery source; direct full-text reading is not supported.');
    }
    async searchXml(query, maxResults) {
        const profiles = [
            { page: 1, userAgent: USER_AGENT },
            { page: 0, userAgent: USER_AGENT },
            { page: 1, userAgent: 'Mozilla/5.0' }
        ];
        let lastError;
        for (const profile of profiles) {
            for (let attempt = 0; attempt < 3; attempt += 1) {
                try {
                    // A DOI in keywords is a syntax error (HTTP 409); it has its own parameter.
                    const doi = query.match(/^\s*(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,9}\/\S+)\s*$/i)?.[1];
                    // Publications: /search/researchProducts answers 405 to every request since OpenAIRE moved its graph API
                    // (2026-12-12); the publications search of the same API still answers, in the same format.
                    const response = await this.client.get('/search/publications', {
                        params: doi
                            ? { doi, page: profile.page, size: maxResults }
                            : { keywords: query.replace(/\//g, ' '), page: profile.page, size: maxResults },
                        headers: { 'User-Agent': profile.userAgent }
                    });
                    if ([403, 429, 500, 502, 503, 504].includes(response.status)) {
                        await new Promise(resolve => setTimeout(resolve, Math.min(8000, 1000 * 2 ** attempt)));
                        continue;
                    }
                    if (response.status >= 400) {
                        throw new Error(`OpenAIRE request failed with HTTP ${response.status}`);
                    }
                    return String(response.data || '');
                }
                catch (error) {
                    lastError = error;
                }
            }
        }
        throw lastError instanceof Error ? lastError : new Error('OpenAIRE request failed');
    }
    parseResult(node) {
        const flat = this.flattenStrings(node);
        const title = this.firstTextForKeys(node, ['title', 'maintitle']) || this.first(flat, []);
        if (!title)
            return null;
        const doi = this.extractDoi(flat.join(' '));
        const urls = flat.filter(value => /^https?:\/\//i.test(value));
        const pdfUrl = urls.find(url => url.toLowerCase().includes('pdf')) || '';
        const dateText = this.firstTextForKeys(node, ['publicationdate', 'dateofacceptance', 'date']) ||
            flat.find(value => /\b(19|20)\d{2}(-\d{2}-\d{2})?\b/.test(value)) ||
            '';
        const publishedDate = dateText ? this.parseDate(dateText.match(/\b(19|20)\d{2}(-\d{2}-\d{2})?\b/)?.[0] || '') : null;
        const objId = this.firstTextForKeys(node, ['objidentifier', 'originalid', 'pid']) || `openaire_${Math.abs(this.hash(title))}`;
        return PaperFactory.create({
            paperId: objId,
            title: this.cleanText(title),
            authors: this.textsForKeys(node, ['creator', 'person']).slice(0, 20),
            abstract: this.firstTextForKeys(node, ['description', 'abstract']) || this.collectLikelyAbstract(flat),
            doi,
            publishedDate,
            pdfUrl,
            url: urls[0] || (doi ? `https://doi.org/${doi}` : ''),
            source: 'openaire',
            year: publishedDate?.getUTCFullYear(),
            publicationTypes: [...new Set(this.collectNodes(node, 'instancetype').map(each => String(each?.$?.classname || '')).filter(Boolean))],
            extra: {
                openAccess: flat.some(value => /open access|openaire/i.test(value)),
                sourceHint: 'openaire'
            }
        });
    }
    collectNodes(value, keyName) {
        const out = [];
        const walk = (node, key = '') => {
            if (!node || typeof node !== 'object')
                return;
            if (key.toLowerCase() === keyName.toLowerCase())
                out.push(node);
            for (const [childKey, childValue] of Object.entries(node)) {
                if (Array.isArray(childValue)) {
                    childValue.forEach(item => walk(item, childKey));
                }
                else {
                    walk(childValue, childKey);
                }
            }
        };
        walk(value);
        return out;
    }
    flattenStrings(value) {
        const out = [];
        const walk = (node) => {
            if (typeof node === 'string') {
                const cleaned = this.cleanText(node);
                if (cleaned)
                    out.push(cleaned);
                return;
            }
            if (!node || typeof node !== 'object')
                return;
            for (const [childKey, childValue] of Object.entries(node)) {
                if (childKey === '$')
                    continue;
                if (Array.isArray(childValue))
                    childValue.forEach(walk);
                else
                    walk(childValue);
            }
        };
        walk(value);
        return [...new Set(out)];
    }
    first(values, hints) {
        if (hints.length === 0)
            return values[0] || '';
        return values.find(value => hints.some(hint => value.toLowerCase().includes(hint))) || values[0] || '';
    }
    textsForKeys(value, keys) {
        const wanted = new Set(keys.map(key => key.toLowerCase()));
        const out = [];
        const walk = (node, key = '') => {
            if (!node || typeof node !== 'object')
                return;
            const normalizedKey = key.toLowerCase();
            if (wanted.has(normalizedKey)) {
                const text = this.nodeText(node);
                if (text)
                    out.push(text);
            }
            for (const [childKey, childValue] of Object.entries(node)) {
                if (childKey === '$')
                    continue;
                if (Array.isArray(childValue))
                    childValue.forEach(item => walk(item, childKey));
                else
                    walk(childValue, childKey);
            }
        };
        walk(value);
        return [...new Set(out)];
    }
    firstTextForKeys(value, keys) {
        return this.textsForKeys(value, keys)[0] || '';
    }
    nodeText(value) {
        if (typeof value === 'string')
            return this.cleanText(value);
        if (!value || typeof value !== 'object')
            return '';
        if (typeof value._ === 'string')
            return this.cleanText(value._);
        return '';
    }
    collectLikelyAbstract(values) {
        return values.find(value => value.length > 120 && !value.startsWith('http')) || '';
    }
    extractDoi(value) {
        return value.match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i)?.[0] || '';
    }
    hash(value) {
        let hash = 0;
        for (let i = 0; i < value.length; i += 1)
            hash = ((hash << 5) - hash + value.charCodeAt(i)) | 0;
        return hash;
    }
}
//# sourceMappingURL=OpenAIRESearcher.js.map