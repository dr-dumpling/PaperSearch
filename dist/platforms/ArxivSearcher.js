/**
 * arXiv API集成模块
 * 基于arXiv API v1.1实现论文搜索和下载功能
 */
import axios from 'axios';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as xml2js from 'xml2js';
import * as cheerio from 'cheerio';
import { sanitizeDoi } from '../infrastructure/security/SecurityUtils.js';
import { normalizeArxivId, publishedDoi } from '../infrastructure/arxiv.js';
import { downloadPdfFromUrl, safeFilename } from '../infrastructure/pdf/PdfDownload.js';
import { PaperFactory } from '../models/Paper.js';
import { PaperSource, dayRange, withSearchInfo } from './PaperSource.js';
import { TIMEOUTS, USER_AGENT } from '../config/constants.js';
import { logDebug } from '../utils/Logger.js';
import { RateLimiter } from '../infrastructure/rate-limit/RateLimiter.js';
import { ErrorHandler } from '../infrastructure/http/ErrorHandler.js';
import { RequestCache } from '../infrastructure/cache/RequestCache.js';
const ARXIV_MAX_RESULTS = 25;
const ARXIV_SEARCH_TIMEOUT_MS = 10000;
const ARXIV_EXPORT_API_INTERVAL_MS = 3000;
const ARXIV_EXPORT_API_COOLDOWN_MS = 30000;
const ARXIV_RATE_LIMIT_LOCK_STALE_MS = 10000;
const ARXIV_RATE_LIMIT_LOCK_POLL_MS = 100;
export class ArxivSearcher extends PaperSource {
    rateLimiter;
    cache;
    constructor() {
        super('arxiv', 'https://export.arxiv.org/api');
        // arXiv rate limit: 1 request per 3 seconds (0.33 req/s)
        this.rateLimiter = new RateLimiter({
            requestsPerSecond: 0.33,
            burstCapacity: 1
        });
        this.cache = new RequestCache({
            maxSize: 100,
            ttlMs: 3600000 // 1 hour
        });
    }
    getCapabilities() {
        return {
            search: true,
            download: true,
            fullText: false,
            citations: false, // arXiv本身不提供被引统计
            requiresApiKey: false,
            supportedOptions: ['maxResults', 'year', 'author', 'category', 'sortBy', 'sortOrder']
        };
    }
    /**
     * 搜索arXiv论文
     */
    async search(query, options = {}) {
        try {
            const customOptions = options;
            const forceRefresh = customOptions.forceRefresh === true;
            // Check cache first
            if (!forceRefresh) {
                const cacheKey = this.cache.generateKey('arxiv', query, options);
                const cached = this.cache.get(cacheKey);
                if (cached) {
                    return cached;
                }
            }
            const searchQuery = this.buildSearchQuery(query, options);
            const url = `${this.baseUrl}/query`;
            // Map sortOrder: arXiv API requires 'ascending' or 'descending'
            const sortOrderMap = {
                'asc': 'ascending',
                'desc': 'descending',
                'ascending': 'ascending',
                'descending': 'descending'
            };
            const maxResults = this.normalizeMaxResults(options.maxResults);
            const params = {
                search_query: searchQuery,
                start: 0,
                max_results: maxResults,
                sortBy: this.mapSortField(options.sortBy || 'relevance'),
                sortOrder: sortOrderMap[options.sortOrder || 'desc'] || 'descending'
            };
            logDebug(`arXiv API Request: GET ${url}`);
            logDebug('arXiv Request params:', params);
            const papers = await this.searchViaExportApi(url, params, query, options);
            const limitedPapers = papers.slice(0, maxResults);
            logDebug(`arXiv Parsed ${limitedPapers.length} papers`);
            // Cache results
            const cacheKey = this.cache.generateKey('arxiv', query, options);
            this.cache.set(cacheKey, limitedPapers);
            return limitedPapers;
        }
        catch (error) {
            logDebug('arXiv Search Error:', error.message);
            this.handleHttpError(error, 'search');
        }
    }
    async searchViaExportApi(url, params, originalQuery, options) {
        try {
            await this.rateLimiter.waitForPermission();
            await this.waitForGlobalExportApiSlot();
            const response = await this.fetchSearchPage(url, params);
            logDebug(`arXiv API Response: ${response.status} ${response.statusText}, Data length: ${response.data?.length || 0}`);
            return await this.parseSearchResponse(response.data);
        }
        catch (apiError) {
            if (this.isRateLimitError(apiError)) {
                await this.markGlobalExportApiCooldown();
            }
            if (!this.shouldUseWebFallback(apiError)) {
                throw apiError;
            }
            logDebug(`arXiv Export API failed (${apiError.message}); trying web search fallback`);
            try {
                return await this.searchViaWebFallback(originalQuery, options, params.max_results);
            }
            catch (fallbackError) {
                logDebug(`arXiv web fallback failed: ${fallbackError.message}`);
                throw apiError;
            }
        }
    }
    async fetchSearchPage(url, params) {
        try {
            return await ErrorHandler.retryWithBackoff(() => axios.get(url, {
                params,
                timeout: ARXIV_SEARCH_TIMEOUT_MS,
                headers: { 'User-Agent': USER_AGENT }
            }), {
                context: 'arXiv search',
                maxRetries: 0
            });
        }
        catch (error) {
            if (this.isTimeoutError(error)) {
                throw new Error(`arXiv search timed out after ${ARXIV_SEARCH_TIMEOUT_MS}ms. Try a narrower query or smaller maxResults if this persists.`);
            }
            throw error;
        }
    }
    normalizeMaxResults(maxResults) {
        if (!Number.isFinite(maxResults)) {
            return 10;
        }
        return Math.max(1, Math.min(ARXIV_MAX_RESULTS, Math.floor(maxResults)));
    }
    isTimeoutError(error) {
        return (error?.code === 'ECONNABORTED' ||
            error?.code === 'ETIMEDOUT' ||
            /timeout|timed out/i.test(error?.message || ''));
    }
    shouldUseWebFallback(error) {
        const status = error?.response?.status || error?.status;
        return this.isTimeoutError(error) || [429, 500, 502, 503, 504].includes(status);
    }
    isRateLimitError(error) {
        return (error?.response?.status || error?.status) === 429;
    }
    async waitForGlobalExportApiSlot() {
        await this.withArxivRateLimitLock(async () => {
            const paths = this.getArxivRateLimitPaths();
            const state = this.readArxivRateLimitState(paths.statePath);
            const now = Date.now();
            if (state.cooldownUntil && state.cooldownUntil > now) {
                throw this.createArxivCooldownError(state.cooldownUntil - now);
            }
            const waitMs = Math.max(0, (state.lastRequestAt || 0) + ARXIV_EXPORT_API_INTERVAL_MS - now);
            if (waitMs > 0) {
                await this.sleep(waitMs);
            }
            const lastRequestAt = Date.now();
            const nextState = { ...state, lastRequestAt };
            if (nextState.cooldownUntil && nextState.cooldownUntil <= lastRequestAt) {
                delete nextState.cooldownUntil;
            }
            this.writeArxivRateLimitState(paths.statePath, nextState);
        });
    }
    async markGlobalExportApiCooldown() {
        await this.withArxivRateLimitLock(async () => {
            const paths = this.getArxivRateLimitPaths();
            const state = this.readArxivRateLimitState(paths.statePath);
            this.writeArxivRateLimitState(paths.statePath, {
                ...state,
                cooldownUntil: Date.now() + ARXIV_EXPORT_API_COOLDOWN_MS
            });
        });
    }
    async withArxivRateLimitLock(operation) {
        const paths = this.getArxivRateLimitPaths();
        fs.mkdirSync(paths.dir, { recursive: true });
        const fd = await this.acquireArxivRateLimitLock(paths.lockPath);
        try {
            return await operation();
        }
        finally {
            fs.closeSync(fd);
            fs.rmSync(paths.lockPath, { force: true });
        }
    }
    async acquireArxivRateLimitLock(lockPath) {
        while (true) {
            try {
                return fs.openSync(lockPath, 'wx');
            }
            catch (error) {
                if (error?.code !== 'EEXIST') {
                    throw error;
                }
                this.removeStaleArxivRateLimitLock(lockPath);
                await this.sleep(ARXIV_RATE_LIMIT_LOCK_POLL_MS);
            }
        }
    }
    removeStaleArxivRateLimitLock(lockPath) {
        try {
            const stats = fs.statSync(lockPath);
            if (Date.now() - stats.mtimeMs > ARXIV_RATE_LIMIT_LOCK_STALE_MS) {
                fs.rmSync(lockPath, { force: true });
            }
        }
        catch {
            // Another process may have released the lock between stat and remove.
        }
    }
    getArxivRateLimitPaths() {
        const dir = process.env.PAPER_SEARCH_CACHE_DIR || path.join(os.homedir(), '.cache', 'paper-search');
        return {
            dir,
            statePath: path.join(dir, 'arxiv-rate-limit.json'),
            lockPath: path.join(dir, 'arxiv-rate-limit.lock')
        };
    }
    readArxivRateLimitState(statePath) {
        try {
            if (!fs.existsSync(statePath)) {
                return {};
            }
            const parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
            return {
                lastRequestAt: typeof parsed.lastRequestAt === 'number' ? parsed.lastRequestAt : undefined,
                cooldownUntil: typeof parsed.cooldownUntil === 'number' ? parsed.cooldownUntil : undefined
            };
        }
        catch {
            return {};
        }
    }
    writeArxivRateLimitState(statePath, state) {
        fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
    }
    createArxivCooldownError(waitMs) {
        const error = new Error(`arXiv Export API is cooling down for ${Math.ceil(waitMs / 1000)}s after a rate-limit response.`);
        error.status = 429;
        return error;
    }
    sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
    async searchViaWebFallback(query, options, maxResults) {
        // The site's advanced search takes the author and the days (of the first version) as the API does: the simple one
        // took neither, and a year or a date window gave this month's papers (2026-12-12). A category it cannot take.
        const days = dayRange(options);
        const advanced = Boolean(options.author || days.from || days.to);
        const params = advanced
            ? {
                advanced: '',
                'terms-0-operator': 'AND',
                'terms-0-term': query,
                'terms-0-field': 'all',
                ...(options.author ? { 'terms-1-operator': 'AND', 'terms-1-term': options.author, 'terms-1-field': 'author' } : {}),
                'classification-include_cross_list': 'include',
                ...(days.from || days.to
                    ? { 'date-filter_by': 'date_range', 'date-from_date': days.from ?? '', 'date-to_date': days.to ?? '', 'date-date_type': 'submitted_date_first' }
                    : { 'date-filter_by': 'all_dates' }),
                abstracts: 'show',
                size: this.webFallbackPageSize(maxResults)
            }
            : {
                query,
                searchtype: 'all',
                abstracts: 'show',
                size: this.webFallbackPageSize(maxResults)
            };
        const order = this.mapWebSortOrder(options);
        if (order) {
            params.order = order;
        }
        const response = await ErrorHandler.retryWithBackoff(() => axios.get(advanced ? 'https://arxiv.org/search/advanced' : 'https://arxiv.org/search/', {
            params,
            timeout: TIMEOUTS.DEFAULT,
            headers: { 'User-Agent': USER_AGENT }
        }), {
            context: 'arXiv web fallback',
            maxRetries: 1,
            initialDelayMs: 5000,
            maxDelayMs: 15000
        });
        const papers = this.parseWebSearchResponse(response.data).slice(0, maxResults);
        return options.category ? withSearchInfo(papers, { notApplied: ['category'] }) : papers;
    }
    parseWebSearchResponse(htmlData) {
        const $ = cheerio.load(htmlData);
        const papers = [];
        $('li.arxiv-result').each((_, element) => {
            const item = $(element);
            const absHref = item.find('p.list-title a[href*="/abs/"]').first().attr('href') || '';
            const paperId = normalizeArxivId(absHref);
            if (!paperId) {
                return;
            }
            const title = this.cleanText(item.find('p.title').first().text());
            const authors = item
                .find('p.authors a')
                .map((_, author) => this.cleanText($(author).text()))
                .get()
                .filter(Boolean);
            const abstractNode = item.find('.abstract-full').first().clone();
            abstractNode.find('a').remove();
            const shortAbstractNode = item.find('.abstract-short').first().clone();
            shortAbstractNode.find('a').remove();
            const abstract = this.cleanText(abstractNode.text() || shortAbstractNode.text()).replace(/\s*(Less|More)$/i, '');
            const categories = item
                .find('.tags .tag')
                .map((_, tag) => this.cleanText($(tag).text()))
                .get()
                .filter(Boolean);
            const submittedText = item.find('p.is-size-7').first().text().match(/Submitted\s+([^;]+);?/i)?.[1]?.trim();
            const publishedDate = submittedText ? this.parseDate(submittedText) : null;
            const year = publishedDate?.getUTCFullYear();
            const doi = publishedDoi(item.find('a[href*="doi.org/"]').first().attr('href'));
            const journalRef = this.cleanText(item.find('.journal-ref').text());
            papers.push(PaperFactory.create({
                paperId,
                doi,
                title,
                authors,
                abstract,
                publishedDate: publishedDate && !Number.isNaN(publishedDate.getTime()) ? publishedDate : null,
                pdfUrl: `https://arxiv.org/pdf/${paperId}`,
                url: `https://arxiv.org/abs/${paperId}`,
                source: 'arxiv',
                categories,
                year,
                extra: {
                    arxivId: paperId,
                    version: 'preprint',
                    publishedDoi: doi,
                    journalRef,
                    fallback: 'arxiv_web_search'
                }
            }));
        });
        return papers;
    }
    /**
     * 下载PDF文件
     */
    async downloadPdf(paperId, options = {}) {
        const id = normalizeArxivId(paperId);
        if (!id)
            throw new Error('Invalid arXiv identifier');
        await this.rateLimiter.waitForPermission();
        return downloadPdfFromUrl(`https://arxiv.org/pdf/${id}`, options.savePath || './downloads', `arxiv_${safeFilename(id)}`, { allowPreprint: true });
    }
    async readPaper() {
        throw new Error('arXiv full-text extraction is not supported; use PDF download.');
    }
    async getPaperByDoi(value) {
        const id = normalizeArxivId(value);
        const doi = publishedDoi(value);
        if (!id && !doi)
            return null;
        // arXiv's DOI index preserves letter case even though DOI identity does not.
        // Normalize only for matching; send the supplied spelling to the index.
        const queryDoi = doi ? sanitizeDoi(value) : undefined;
        if (queryDoi && !queryDoi.valid)
            return null;
        const key = this.cache.generateKey('arxiv_lookup', id || doi, { doiSpelling: queryDoi?.sanitized });
        const cached = this.cache.get(key);
        if (cached)
            return cached[0] || null;
        await this.rateLimiter.waitForPermission();
        await this.waitForGlobalExportApiSlot();
        // Exact ID lookup and DOI equality below prevent a fuzzy match becoming
        // evidence that a preprint is the requested published article.
        const response = await axios.get(`${this.baseUrl}/query`, {
            params: id ? { id_list: id } : { search_query: `all:"${queryDoi.sanitized}"`, max_results: 10 },
            timeout: ARXIV_SEARCH_TIMEOUT_MS, headers: { 'User-Agent': USER_AGENT }
        });
        const papers = await this.parseSearchResponse(response.data);
        const paper = papers.find(p => id
            ? (/(?:v\d+)$/.test(id) ? p.paperId === id : p.paperId.replace(/v\d+$/, '') === id)
            : publishedDoi(p.doi) === doi) || null;
        this.cache.set(key, paper ? [paper] : []);
        return paper;
    }
    /**
     * 构建搜索查询
     */
    buildSearchQuery(query, options) {
        // Without words, the author alone (2026-12-12).
        let searchQuery = [
            this.normalizeSearchQuery(query),
            ...(options.author ? [`au:"${options.author}"`] : []),
            ...(options.category ? [`cat:${options.category}`] : [])
        ].filter(Boolean).join(' AND ');
        // The years and the date window as one range of days (dayRange), searched by the first version's submission: the
        // window used to be applied only to the top papers by relevance, and kept none of them (2026-12-12).
        const days = dayRange(options);
        if (days.from || days.to) {
            const at = (day, time) => (day ? `${day.replace(/-/g, '')}${time}` : '*');
            searchQuery += ` AND submittedDate:[${at(days.from, '0000')} TO ${at(days.to, '2359')}]`;
        }
        return searchQuery;
    }
    normalizeSearchQuery(query) {
        const trimmed = query.trim();
        if (!trimmed || this.hasArxivQuerySyntax(trimmed)) {
            return trimmed;
        }
        return trimmed
            .split(/\s+/)
            .filter(Boolean)
            .map(term => `all:${this.escapeArxivTerm(term)}`)
            .join(' AND ');
    }
    hasArxivQuerySyntax(query) {
        return /\b(all|ti|au|abs|co|jr|cat|rn|id):/i.test(query) || /\b(AND|OR|ANDNOT)\b/i.test(query);
    }
    escapeArxivTerm(term) {
        const escaped = term.replace(/"/g, '\\"');
        return /[\s()]/.test(escaped) ? `"${escaped}"` : escaped;
    }
    webFallbackPageSize(maxResults) {
        if (maxResults <= 25)
            return 25;
        if (maxResults <= 50)
            return 50;
        return 100;
    }
    mapWebSortOrder(options) {
        if (options.sortBy === 'date') {
            return options.sortOrder === 'asc' ? 'announced_date_first' : '-announced_date_first';
        }
        return undefined;
    }
    /**
     * 映射排序字段
     */
    mapSortField(sortBy) {
        const fieldMap = {
            'relevance': 'relevance',
            'date': 'submittedDate',
            // arXiv has no citation order: relevance, not the date it used to give (2026-12-07).
            'citations': 'relevance'
        };
        return fieldMap[sortBy] || 'relevance';
    }
    /**
     * 解析搜索响应
     */
    async parseSearchResponse(xmlData) {
        try {
            const trimmed = (xmlData || '').trim();
            if (!trimmed) {
                throw new Error('Empty XML response received from arXiv');
            }
            if (!trimmed.startsWith('<')) {
                const preview = trimmed.slice(0, 120).replace(/\s+/g, ' ');
                throw new Error(`Invalid XML response received (expected markup, got: "${preview}...")`);
            }
            const parser = new xml2js.Parser();
            const result = await parser.parseStringPromise(trimmed);
            if (!result?.feed)
                throw new Error('Missing Atom feed');
            if (!result.feed.entry)
                return [];
            const entries = Array.isArray(result.feed.entry)
                ? result.feed.entry
                : [result.feed.entry];
            return entries.map(entry => this.parseArxivEntry(entry))
                .filter(paper => paper !== null);
        }
        catch (error) {
            throw new Error(`Invalid arXiv response: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    /**
     * 解析单个arXiv条目
     */
    parseArxivEntry(entry) {
        try {
            // 提取论文ID
            const arxivUrl = entry.id[0];
            const paperId = normalizeArxivId(arxivUrl);
            if (!paperId)
                return null;
            // 提取标题
            const title = entry.title[0];
            // 提取作者
            const authorData = entry.author;
            const authors = Array.isArray(authorData)
                ? authorData.map(a => a.name[0])
                : [authorData.name[0]];
            // 提取摘要
            const abstract = entry.summary[0];
            // 提取日期
            // The day (UTC) of the first and the latest version, as every source gives a date: not its time of day.
            const publishedDate = this.parseDate(String(entry.published[0]).slice(0, 10));
            const updatedDate = this.parseDate(String(entry.updated[0]).slice(0, 10));
            // 提取DOI
            const doi = publishedDoi(entry['arxiv:doi']?.[0]) || '';
            const journalRef = entry['arxiv:journal_ref']?.[0] || '';
            // 提取分类
            const primaryCategory = entry['arxiv:primary_category']?.[0]?.$?.term || '';
            const categories = entry.category?.map(cat => cat.$.term) || [primaryCategory];
            // 提取链接
            const pdfUrl = `https://arxiv.org/pdf/${paperId}`;
            // 提取年份
            const year = publishedDate?.getUTCFullYear();
            return PaperFactory.create({
                paperId: paperId,
                title: this.cleanText(title),
                authors: authors,
                abstract: this.cleanText(abstract),
                doi: doi,
                publishedDate: publishedDate,
                pdfUrl: pdfUrl,
                url: `https://arxiv.org/abs/${paperId}`,
                source: 'arxiv',
                updatedDate: updatedDate || undefined,
                categories: categories,
                keywords: [], // arXiv通常不提供关键词
                citationCount: 0, // arXiv本身不提供被引统计
                year: year,
                extra: {
                    primaryCategory: primaryCategory,
                    version: 'preprint',
                    publishedDoi: doi || undefined,
                    journalRef,
                    arxivId: paperId
                }
            });
        }
        catch (error) {
            logDebug('Error parsing arXiv entry:', error);
            return null;
        }
    }
}
//# sourceMappingURL=ArxivSearcher.js.map