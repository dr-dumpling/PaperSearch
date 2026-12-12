/**
 * bioRxiv API集成模块
 * 支持bioRxiv和medRxiv预印本论文搜索
 */
import axios from 'axios';
import * as fs from 'fs';
import * as path from 'path';
import { PaperFactory } from '../models/Paper.js';
import { PaperSource, searchInfoOf, withSearchInfo } from './PaperSource.js';
import { EuropePMCSearcher } from './EuropePMCSearcher.js';
import { TIMEOUTS, USER_AGENT } from '../config/constants.js';
import { logDebug } from '../utils/Logger.js';
import { RateLimiter } from '../infrastructure/rate-limit/RateLimiter.js';
import { ErrorHandler } from '../infrastructure/http/ErrorHandler.js';
import { downloadPdfFromUrl, safeFilename } from '../infrastructure/pdf/PdfDownload.js';
export class BioRxivSearcher extends PaperSource {
    serverType;
    rateLimiter;
    constructor(serverType = 'biorxiv') {
        super(serverType, `https://api.biorxiv.org/details/${serverType}`);
        this.serverType = serverType;
        // bioRxiv rate limit: 1 req/s, burst=2
        this.rateLimiter = new RateLimiter({
            requestsPerSecond: 1,
            burstCapacity: 2
        });
    }
    getCapabilities() {
        return {
            search: true,
            download: true,
            fullText: true,
            citations: false,
            requiresApiKey: false,
            supportedOptions: ['maxResults', 'year', 'author', 'days', 'category', 'sortBy']
        };
    }
    /**
     * 搜索bioRxiv/medRxiv论文
     */
    async search(query, options = {}) {
        // Words go through Europe PMC, which holds every bioRxiv and medRxiv preprint and searches
        // them by words, all years. The server's own API only lists postings by date: it was used for
        // words too, a whole phrase matched in the last 30 days' postings page by page, which took
        // minutes and found almost nothing (until 2026-12-07). It stays for browsing recent postings
        // (`days`, `category`, or no words).
        const words = (query || '').trim();
        if (words && words !== '*' && options.days === undefined && !options.category) {
            try {
                return await this.searchThroughEuropePmc(words, options);
            }
            catch (error) {
                this.handleHttpError(error, 'search');
            }
        }
        try {
            // 计算日期范围
            const days = options.days || 30;
            // A date window without days: its days are the postings listed (they are kept to it afterwards, inDateWindow).
            const today = new Date().toISOString().split('T')[0];
            const byWindow = options.days === undefined && Boolean(options.dateFrom);
            const endDate = byWindow && options.dateTo && options.dateTo < today ? options.dateTo : today;
            const startDate = byWindow ? options.dateFrom : new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
            const maxResults = options.maxResults || 10;
            const maxPages = Math.max(1, Math.min(25, Math.ceil(maxResults / 30) + 10));
            const papers = [];
            const seen = new Set();
            let cursor = 0;
            let total;
            let pages = 0;
            while (papers.length < maxResults && pages < maxPages && (total === undefined || cursor < total)) {
                const searchUrl = `${this.baseUrl}/${startDate}/${endDate}/${cursor}`;
                logDebug(`${this.serverType} API Request: GET ${searchUrl}`);
                await this.rateLimiter.waitForPermission();
                const response = await ErrorHandler.retryWithBackoff(() => axios.get(searchUrl, {
                    timeout: TIMEOUTS.DEFAULT,
                    headers: { 'User-Agent': USER_AGENT }
                }), { context: `${this.serverType} search` });
                logDebug(`${this.serverType} API Response: ${response.status} ${response.statusText}`);
                const collection = Array.isArray(response.data?.collection) ? response.data.collection : [];
                const message = Array.isArray(response.data?.messages) ? response.data.messages[0] : undefined;
                const parsedTotal = Number(message?.total);
                if (Number.isFinite(parsedTotal))
                    total = parsedTotal;
                const pagePapers = this.parseSearchResponse(response.data, query, options);
                for (const paper of pagePapers) {
                    const key = paper.doi || paper.paperId || paper.title;
                    if (!seen.has(key)) {
                        seen.add(key);
                        papers.push(paper);
                        if (papers.length >= maxResults)
                            break;
                    }
                }
                if (collection.length === 0)
                    break;
                cursor += collection.length;
                pages += 1;
            }
            logDebug(`${this.serverType} Parsed ${papers.length} papers`);
            // Browsing recent postings takes neither years nor an author; the report says so. The server
            // lists postings oldest first from the first day asked for (checked 2026-12-08), whatever order
            // is asked for: the report says that too, not "the newest" (until 2026-12-08).
            const notApplied = ['year', 'author'].filter(limit => options[limit]);
            return withSearchInfo(papers.slice(0, maxResults), {
                order: 'oldest',
                since: startDate,
                ...(notApplied.length ? { notApplied: [...notApplied] } : {})
            });
        }
        catch (error) {
            logDebug(`${this.serverType} Search Error:`, error.message);
            this.handleHttpError(error, 'search');
        }
    }
    async searchThroughEuropePmc(query, options) {
        const publisher = this.serverType === 'medrxiv' ? 'medRxiv' : 'bioRxiv';
        const found = await new EuropePMCSearcher().search(query, {
            maxResults: options.maxResults,
            year: options.year,
            author: options.author,
            sortBy: options.sortBy,
            dateFrom: options.dateFrom,
            dateTo: options.dateTo
        }, ['SRC:PPR', `PUBLISHER:"${publisher}"`]);
        const site = `https://www.${this.serverType}.org/content`;
        const papers = found.map(paper => ({
            ...paper,
            paperId: paper.doi || paper.paperId,
            source: this.serverType,
            url: paper.doi ? `${site}/${paper.doi}` : paper.url,
            pdfUrl: paper.doi ? `${site}/${paper.doi}.full.pdf` : paper.pdfUrl
        }));
        return withSearchInfo(papers, searchInfoOf(found) ?? {});
    }
    /**
     * 下载PDF文件
     */
    async downloadPdf(paperId, options = {}) {
        const savePath = options.savePath || './downloads';
        const candidates = this.pdfUrlCandidates(paperId);
        let lastError;
        await this.rateLimiter.waitForPermission();
        for (const pdfUrl of candidates) {
            try {
                return await downloadPdfFromUrl(pdfUrl, savePath, `${this.serverType}_${safeFilename(paperId)}`, {
                    headers: {
                        Referer: `https://www.${this.serverType}.org/`,
                        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36'
                    }
                });
            }
            catch (error) {
                lastError = error;
                logDebug(`${this.serverType} PDF candidate failed: ${pdfUrl}`, error?.message || error);
            }
        }
        throw new Error(`${this.serverType} PDF download failed for ${paperId}. ${lastError?.message || String(lastError)}`);
    }
    /**
     * 读取论文全文内容
     */
    async readPaper(paperId, options = {}) {
        try {
            const savePath = options.savePath || './downloads';
            const filePath = path.join(savePath, `${paperId.replace(/\//g, '_')}.pdf`);
            // 如果PDF不存在，先下载
            if (!fs.existsSync(filePath)) {
                await this.downloadPdf(paperId, options);
            }
            return `PDF file downloaded at: ${filePath}. Full text extraction requires additional PDF parsing implementation.`;
        }
        catch (error) {
            this.handleHttpError(error, 'read paper');
        }
    }
    /**
     * 解析搜索响应
     */
    parseSearchResponse(data, query, options) {
        if (!data.collection || !Array.isArray(data.collection)) {
            return [];
        }
        // 如果有查询词，进行文本匹配过滤
        let filteredCollection = data.collection;
        if (query && query !== '*' && query.trim()) {
            const queryLower = query.toLowerCase();
            filteredCollection = data.collection.filter(item => item.title.toLowerCase().includes(queryLower) ||
                item.abstract.toLowerCase().includes(queryLower) ||
                item.authors.toLowerCase().includes(queryLower) ||
                item.category.toLowerCase().includes(queryLower));
        }
        if (options.category && options.category.trim()) {
            const categoryLower = options.category.toLowerCase().replace(/_/g, ' ');
            filteredCollection = filteredCollection.filter(item => item.category.toLowerCase().replace(/_/g, ' ').includes(categoryLower));
        }
        return filteredCollection.map(item => this.parseBioRxivPaper(item))
            .filter(paper => paper !== null);
    }
    pdfUrlCandidates(paperId) {
        const clean = paperId.trim();
        if (/v\d+$/i.test(clean)) {
            return [`https://www.${this.serverType}.org/content/${clean}.full.pdf`];
        }
        return [
            `https://www.${this.serverType}.org/content/${clean}.full.pdf`,
            `https://www.${this.serverType}.org/content/${clean}v1.full.pdf`
        ];
    }
    /**
     * 解析单个bioRxiv论文
     */
    parseBioRxivPaper(item) {
        try {
            // 解析作者
            const authors = item.authors.split(';').map(author => author.trim());
            // 解析日期
            const publishedDate = this.parseDate(item.date);
            const year = publishedDate?.getUTCFullYear();
            // 构建URL
            const paperUrl = `https://www.${this.serverType}.org/content/${item.doi}v${item.version}`;
            const pdfUrl = `https://www.${this.serverType}.org/content/${item.doi}v${item.version}.full.pdf`;
            return PaperFactory.create({
                paperId: item.doi,
                title: this.cleanText(item.title),
                authors: authors,
                abstract: this.cleanText(item.abstract),
                doi: item.doi,
                publishedDate: publishedDate,
                pdfUrl: pdfUrl,
                url: paperUrl,
                source: this.serverType,
                categories: [item.category],
                keywords: [],
                citationCount: 0,
                year: year,
                extra: {
                    version: item.version,
                    type: item.type,
                    license: item.license,
                    server: item.server,
                    corresponding_author: item.author_corresponding,
                    corresponding_institution: item.author_corresponding_institution
                }
            });
        }
        catch (error) {
            logDebug(`Error parsing ${this.serverType} paper:`, error);
            return null;
        }
    }
}
/**
 * medRxiv搜索器 - 继承自BioRxivSearcher
 */
export class MedRxivSearcher extends BioRxivSearcher {
    constructor() {
        super('medrxiv');
    }
}
//# sourceMappingURL=BioRxivSearcher.js.map