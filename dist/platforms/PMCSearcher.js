import axios from 'axios';
import { PaperFactory } from '../models/Paper.js';
import { PaperSource, withSearchInfo, yearRange, newestWords, NEWEST_POOL, dayRange, orderPool } from './PaperSource.js';
import { ncbiKeylessPace, firstOut } from './ncbiShared.js';
import { ErrorHandler } from '../infrastructure/http/ErrorHandler.js';
import { TIMEOUTS, USER_AGENT } from '../config/constants.js';
import { downloadPdfFromUrl, safeFilename } from '../infrastructure/pdf/PdfDownload.js';
import { downloadPmcPdf } from './pmcCloud.js';
import { PDFExtractor } from '../infrastructure/pdf/PDFExtractor.js';
export class PMCSearcher extends PaperSource {
    client;
    tool = process.env.NCBI_TOOL || 'papersearch';
    email = process.env.NCBI_EMAIL || process.env.CROSSREF_MAILTO || 'papersearch@example.com';
    constructor() {
        super('pmc', 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils');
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
            download: true,
            fullText: true,
            citations: false,
            requiresApiKey: false,
            supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy']
        };
    }
    async search(query, options = {}) {
        try {
            // `2018-2022` was sent as `2018-2022[pdat]`, which matches nothing; PMC wants `2018:2022[pdat]`.
            const years = yearRange(options.year);
            // The newest first are matched in the title or abstract, not the full text, unless a journal or an author narrows
            // them (newestWords). Without words, the journal or the author alone (2026-12-12).
            const newest = options.sortBy === 'date';
            const words = [
                (newest ? newestWords(query, options) : query).trim(),
                ...(options.author ? [`${options.author}[author]`] : []),
                ...(options.journal ? [`"${options.journal}"[journal]`] : [])
            ].filter(Boolean).join(' AND ');
            // A date window (with the years, one range of days) by its publication or electronic publication date, as
            // PubMed's: it was applied only to the top papers by relevance and kept none (2026-12-12).
            const days = options.dateFrom || options.dateTo ? dayRange(options) : undefined;
            const span = days ? `${(days.from ?? '1000-01-01').replace(/-/g, '/')}:${(days.to ?? '3000-12-31').replace(/-/g, '/')}` : '';
            const term = days ? `(${words}) AND (${span}[pdat] OR ${span}[epdat])`
                : years ? `(${words}) AND ${years[0]}:${years[1] ?? 3000}[pdat]` : words;
            // NCBI refuses (429) when PubMed and PubMed Central together go over its pace: tried again, as PubMed does.
            const searchResponse = await PMCSearcher.ncbi(() => this.client.get('/esearch.fcgi', {
                params: {
                    db: 'pmc',
                    term,
                    // The newest first: among up to NEWEST_POOL in PMC's issue-date order, the newest by first appearance (below).
                    retmax: newest ? NEWEST_POOL : options.maxResults || 10,
                    retmode: 'json',
                    // Without it PMC lists the newest matches of its full texts first, mostly unrelated papers.
                    sort: options.sortBy === 'date' ? 'pub_date' : 'relevance',
                    tool: this.tool,
                    email: this.email
                }
            }));
            const found = searchResponse.data?.esearchresult || {};
            const ids = found.idlist || [];
            // How many PMC matched in all, and the query as PMC ran it.
            const count = Number.parseInt(String(found.count ?? ''), 10);
            const translation = typeof found.querytranslation === 'string' ? found.querytranslation.trim() : '';
            const info = {
                ...(Number.isFinite(count) ? { hits: count } : {}), ...(translation ? { queryRun: translation } : {}),
                ...(newest && Number.isFinite(count) && count > ids.length ? { pool: ids.length, poolBy: 'first by its issue date' } : {})
            };
            if (ids.length === 0)
                return withSearchInfo([], info);
            // Their summaries, 200 at a time.
            const papers = [];
            for (let i = 0; i < ids.length; i += 200) {
                const batch = ids.slice(i, i + 200);
                const summaryResponse = await PMCSearcher.ncbi(() => this.client.get('/esummary.fcgi', {
                    params: { db: 'pmc', id: batch.join(','), retmode: 'json', tool: this.tool, email: this.email }
                }));
                const result = summaryResponse.data?.result || {};
                papers.push(...batch.map(id => this.parseSummary(result[id])).filter(Boolean));
            }
            // Newest first by the date shown (published_date, first online), as PubMed's: PMC orders by its issue date.
            return withSearchInfo(newest ? orderPool(papers, 'date').slice(0, options.maxResults || 10) : papers, info);
        }
        catch (error) {
            this.handleHttpError(error, 'search');
        }
    }
    /** One E-utilities request at NCBI's keyless pace, tried again on a 429, a 5xx or a timeout. */
    static ncbi(request) {
        return ErrorHandler.retryWithBackoff(async () => {
            await ncbiKeylessPace.waitForPermission();
            return request();
        }, { maxRetries: 2, initialDelayMs: 1000, context: 'PubMed Central search' });
    }
    async downloadPdf(paperId, options = {}) {
        const pmcid = this.normalizePmcId(paperId);
        const savePath = options.savePath || './downloads';
        const errors = [];
        // NCBI's own channels first (pmcCloud.ts): the PMC Article Datasets bucket, checked by its MD5, then Europe
        // PMC's PDF service. The OA Web Service this asked before (oa.fcgi) was retired in August 2026 (NLM Technical
        // Bulletin, 2026-02-17) and answered 404 for every article; the PMC site's own /pdf/ link needs a browser.
        try {
            const found = await downloadPmcPdf(pmcid, savePath, TIMEOUTS.DEFAULT);
            if (found)
                return found.path;
            errors.push('no PDF in the PMC Article Datasets or from Europe PMC');
        }
        catch (error) {
            errors.push(error?.message || String(error));
        }
        // Then the full-text links Europe PMC lists, often the publisher's own PDF.
        for (const pdfUrl of await this.resolveViaEuropePmc(pmcid)) {
            try {
                return await downloadPdfFromUrl(pdfUrl, savePath, `pmc_${safeFilename(pmcid)}`);
            }
            catch (error) {
                errors.push(`${pdfUrl}: ${error?.message || String(error)}`);
            }
        }
        throw new Error(`PMC paper ${pmcid}: no PDF could be downloaded. ${errors.join(' | ')}`);
    }
    async readPaper(paperId, options = {}) {
        const pdfPath = await this.downloadPdf(paperId, options);
        const result = await new PDFExtractor().extractFromFile(pdfPath);
        return result.text || `PDF downloaded to ${pdfPath}, but no text could be extracted.`;
    }
    parseSummary(item) {
        if (!item?.uid || !item.title)
            return null;
        const pmcid = this.findArticleId(item, 'pmc') || this.findArticleId(item, 'pmcid') || `PMC${item.uid}`;
        const normalizedPmcid = this.normalizePmcId(pmcid);
        const doi = this.findArticleId(item, 'doi');
        const journal = item.fulljournalname || item.source || '';
        const issueDate = item.pubdate ? this.parseDate(item.pubdate) : null;
        // When the paper first came out, online or in its issue (as PubMed); the year stays its issue's.
        const publishedDate = firstOut([item.epubdate, item.pubdate])?.start ?? issueDate;
        // The year, as the other sources give it: of the date, or the year written in it ("Winter 2021").
        const year = issueDate?.getUTCFullYear() ?? (Number(item.pubdate?.match(/\b(?:1[5-9]|20)\d{2}\b/)?.[0]) || undefined);
        return PaperFactory.create({
            paperId: normalizedPmcid,
            title: this.cleanText(item.title),
            authors: (item.authors || []).map(author => author.name || '').filter(Boolean),
            abstract: '',
            doi,
            publishedDate,
            year,
            pdfUrl: `https://www.ncbi.nlm.nih.gov/pmc/articles/${normalizedPmcid}/pdf/`,
            url: `https://www.ncbi.nlm.nih.gov/pmc/articles/${normalizedPmcid}/`,
            source: 'pmc',
            journal,
            categories: journal ? [journal] : []
        });
    }
    findArticleId(item, idType) {
        const article = (item.articleids || []).find(id => id.idtype?.toLowerCase() === idType.toLowerCase());
        return article?.value || '';
    }
    async resolveViaEuropePmc(pmcid) {
        try {
            const response = await axios.get('https://www.ebi.ac.uk/europepmc/webservices/rest/search', {
                params: {
                    query: pmcid,
                    format: 'json',
                    resultType: 'core',
                    pageSize: 1
                },
                timeout: TIMEOUTS.DEFAULT,
                headers: {
                    Accept: 'application/json',
                    'User-Agent': USER_AGENT
                }
            });
            const item = response.data?.resultList?.result?.[0];
            const urls = item?.fullTextUrlList?.fullTextUrl;
            const list = Array.isArray(urls) ? urls : urls ? [urls] : [];
            const direct = list.filter((entry) => (String(entry?.documentStyle || '').toLowerCase() === 'pdf' &&
                entry?.url &&
                !this.isEuropePmcRenderUrl(entry.url) &&
                !String(entry.url).startsWith('ftp://'))).map((entry) => entry.url);
            const render = list.filter((entry) => (String(entry?.documentStyle || '').toLowerCase() === 'pdf' &&
                entry?.url &&
                this.isEuropePmcRenderUrl(entry.url))).map((entry) => entry.url);
            return [...new Set([...direct, ...render])];
        }
        catch {
            return [];
        }
    }
    isEuropePmcRenderUrl(url) {
        return /europepmc\.org\/articles\/[^?]+\?pdf=render/i.test(url);
    }
    normalizePmcId(value) {
        const cleaned = value.replace(/^PMCID:/i, '').trim();
        return cleaned.toUpperCase().startsWith('PMC') ? cleaned : `PMC${cleaned}`;
    }
}
//# sourceMappingURL=PMCSearcher.js.map