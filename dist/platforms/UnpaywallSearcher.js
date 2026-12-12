import axios from 'axios';
import { PaperFactory } from '../models/Paper.js';
import { PaperSource } from './PaperSource.js';
import { TIMEOUTS, USER_AGENT } from '../config/constants.js';
import { sanitizeDoi } from '../infrastructure/security/SecurityUtils.js';
export class UnpaywallSearcher extends PaperSource {
    client;
    email;
    constructor(email) {
        const configuredEmail = email || process.env.PAPER_SEARCH_UNPAYWALL_EMAIL || process.env.UNPAYWALL_EMAIL || '';
        super('unpaywall', 'https://api.unpaywall.org/v2', configuredEmail);
        this.email = configuredEmail.trim();
        this.client = axios.create({
            baseURL: this.baseUrl,
            timeout: TIMEOUTS.DEFAULT,
            headers: {
                Accept: 'application/json',
                'User-Agent': `${USER_AGENT} (https://github.com/dr-dumpling/PaperSearch)`
            },
            validateStatus: status => status < 500
        });
    }
    getCapabilities() {
        return {
            search: true,
            download: false,
            fullText: false,
            citations: false,
            requiresApiKey: true,
            supportedOptions: ['maxResults']
        };
    }
    hasApiKey() {
        return Boolean(this.email);
    }
    async search(query, _options = {}) {
        const doi = this.extractDoi(query);
        // Said, not an empty list (2026-12-12): words were never searched, and Unpaywall retired its search by title on
        // 2026-09-18.
        if (!doi)
            throw new Error('unpaywall: it looks a paper up by its DOI and has no search by words (retired on 2026-09-18); give a DOI, or search OpenAlex');
        if (!this.email)
            throw new Error('unpaywall: an email address is needed to look up a DOI (UNPAYWALL_EMAIL)');
        const paper = await this.getPaperByDoi(doi);
        return paper ? [paper] : [];
    }
    async getPaperByDoi(doi) {
        if (!this.email)
            return null;
        const cleanDoi = this.extractDoi(doi);
        if (!cleanDoi)
            return null;
        const record = await this.fetchRecord(cleanDoi, 'getPaperByDoi');
        return record ? this.parseRecord(record, cleanDoi) : null;
    }
    /**
     * Every OA location's PDF URL, published version first, then accepted and
     * submitted; within a version, repositories before the publisher. Unpaywall's
     * own best location prefers publisher copies, which often refuse plain HTTP.
     */
    async resolvePdfCandidates(doi) {
        if (!this.email)
            return [];
        const cleanDoi = this.extractDoi(doi);
        if (!cleanDoi)
            return [];
        const record = await this.fetchRecord(cleanDoi, 'resolvePdfCandidates');
        const versionRank = { publishedVersion: 0, acceptedVersion: 1, submittedVersion: 2 };
        const seen = new Set();
        // A location with only its page (url, no url_for_pdf) is an open copy too: 13 of the 270-paper
        // test's misses were such Crossref journal articles (2026-12-07); its page is read for the PDF.
        // Not a doi.org link: that is the DOI itself, leading to the publisher's page, which the open
        // stages do not read by plain request (doi_landing; Wiley answered 403, none gave a PDF).
        return (record?.oa_locations || [])
            .map((location) => location.url_for_pdf
            ? { url: location.url_for_pdf, hostType: location.host_type || '', version: location.version || '' }
            : location.url && !isDoiLink(location.url)
                ? { url: location.url, hostType: location.host_type || '', version: location.version || '', page: true } : null)
            .filter((candidate) => !!candidate && !seen.has(candidate.url) && !!seen.add(candidate.url))
            .sort((a, b) => (versionRank[a.version] ?? 3) - (versionRank[b.version] ?? 3) ||
            Number(!!a.page) - Number(!!b.page) ||
            Number(a.hostType !== 'repository') - Number(b.hostType !== 'repository'));
    }
    async fetchRecord(cleanDoi, operation) {
        try {
            const response = await this.client.get(`/${encodeURIComponent(cleanDoi)}`, {
                params: { email: this.email }
            });
            if (response.status === 404 || response.status === 422)
                return null;
            if (response.status >= 400) {
                throw new Error(`Unpaywall request failed with HTTP ${response.status}`);
            }
            return response.data;
        }
        catch (error) {
            this.handleHttpError(error, operation);
        }
    }
    async downloadPdf(_paperId, _options = {}) {
        throw new Error('Unpaywall does not host PDFs. Use returned pdf_url with download_with_fallback.');
    }
    async readPaper(_paperId, _options = {}) {
        throw new Error('Unpaywall provides OA metadata only; it does not provide full text.');
    }
    parseRecord(record, doi) {
        const best = record.best_oa_location || {};
        const pdfUrl = best.url_for_pdf || best.url || this.firstLocationUrl(record.oa_locations || []);
        const authors = (record.z_authors || [])
            .map(author => `${author.given || ''} ${author.family || ''}`.trim())
            .filter(Boolean);
        return PaperFactory.create({
            paperId: `unpaywall:${doi}`,
            title: record.title || doi,
            authors,
            abstract: '',
            doi: record.doi || doi,
            publishedDate: record.published_date ? this.parseDate(record.published_date) : null,
            pdfUrl: pdfUrl || '',
            url: best.url || record.doi_url || `https://doi.org/${doi}`,
            source: 'unpaywall',
            journal: record.journal_name || '',
            publicationTypes: record.genre ? [record.genre] : [],
            extra: {
                isOpenAccess: Boolean(record.is_oa),
                oaStatus: record.oa_status || '',
                publisher: record.publisher || '',
                hostType: best.host_type || '',
                license: best.license || '',
                version: best.version || ''
            }
        });
    }
    firstLocationUrl(locations) {
        for (const location of locations) {
            const candidate = location.url_for_pdf || location.url || '';
            if (candidate)
                return candidate;
        }
        return '';
    }
    extractDoi(value) {
        const candidate = value.match(/10\.\d{4,9}\/[-._;()/:A-Z0-9]+/i)?.[0] || value;
        const result = sanitizeDoi(candidate);
        return result.valid ? result.sanitized : '';
    }
}
/** A link to doi.org (or dx.doi.org): the DOI itself, not a copy's own page. */
function isDoiLink(url) {
    try {
        return /^(?:dx\.)?doi\.org$/i.test(new URL(url).hostname);
    }
    catch {
        return false;
    }
}
//# sourceMappingURL=UnpaywallSearcher.js.map