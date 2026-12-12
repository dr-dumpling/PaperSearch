/**
 * PubMed E-utilities API集成模块
 * 支持无API密钥的免费使用（3 req/s）和有API密钥的增强使用（10 req/s）
 */
import axios from 'axios';
import * as xml2js from 'xml2js';
import { PaperFactory, partialDate } from '../models/Paper.js';
import { PaperSource, withSearchInfo, newestWords, NEWEST_POOL, yearRange, fourDigits, orderPool } from './PaperSource.js';
import { RateLimiter } from '../infrastructure/rate-limit/RateLimiter.js';
import { ncbiKeylessPace, firstOut, spanMonth, textOf } from './ncbiShared.js';
import { ErrorHandler } from '../infrastructure/http/ErrorHandler.js';
import { TIMEOUTS, USER_AGENT } from '../config/constants.js';
import { logDebug } from '../utils/Logger.js';
const listOf = (value) => (value === undefined ? [] : Array.isArray(value) ? value : [value]);
/** When the paper first came out: its electronic date (ArticleDate) or its issue's, whichever was first. */
function pubmedFirstOut(articleData) {
    const online = listOf(articleData?.ArticleDate).filter((date) => !date?.$?.DateType || date.$.DateType === 'Electronic');
    return firstOut([...online, articleData?.Journal?.JournalIssue?.PubDate]);
}
/** NLM's abbreviation of the journal ("Sci Transl Med"). */
function nlmAbbreviation(medlineCitation, articleData) {
    return textOf(medlineCitation?.MedlineJournalInfo?.MedlineTA) || textOf(articleData?.Journal?.ISOAbbreviation) || undefined;
}
function pubmedIssns(articleData) {
    return listOf(articleData?.Journal?.ISSN).map(textOf).filter((issn) => /^\d{4}-\d{3}[\dX]$/i.test(issn));
}
/**
 * The years as PubMed's query takes them: `2020` one year, `2018-2022` a range, `2018-` from 2018 on (to 3000), and
 * `-2022` up to 2022 (from 1900), a form only PubMed reads. Anything else adds nothing.
 */
export function pubmedYears(year) {
    const range = yearRange(year);
    if (range) {
        const [from, to] = range;
        return ` AND ${from === to ? fourDigits(from) : `${fourDigits(from)}:${to === undefined ? 3000 : fourDigits(to)}`}[Publication Date]`;
    }
    const upTo = /^-(\d{4})$/.exec(year || '');
    return upTo ? ` AND 1900:${upTo[1]}[Publication Date]` : '';
}
/**
 * The date window as PubMed's query takes it: entered in PubMed (`[edat]`) or published online (`[epdat]`) in it. Not
 * the publication date (`[dp]`), which also matches the print issue's date and let months-old papers in a new issue
 * crowd out the window (2026-12-12); the papers are kept to their first appearance afterwards (`inDateWindow`).
 */
export function pubmedDates(options) {
    if (!options.dateFrom && !options.dateTo)
        return '';
    const day = (value, open) => (value ? value.replace(/-/g, '/') : open);
    const range = `${day(options.dateFrom, '1000/01/01')}:${day(options.dateTo, '3000/12/31')}`;
    return ` AND (${range}[edat] OR ${range}[epdat])`;
}
export class PubMedSearcher extends PaperSource {
    baseApiUrl;
    rateLimiter;
    retMax = 20; // 每次批量获取的最大数量
    constructor(apiKey) {
        super('pubmed', 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils', apiKey);
        this.baseApiUrl = this.baseUrl;
        // With a key, 10 a second of its own; without one, NCBI's 3 a second shared with PubMed Central (ncbiShared.ts).
        this.rateLimiter = apiKey
            ? new RateLimiter({ requestsPerSecond: 10, burstCapacity: 10, debug: process.env.NODE_ENV === 'development' })
            : ncbiKeylessPace;
    }
    getCapabilities() {
        return {
            search: true,
            download: false, // PubMed不提供直接PDF下载
            fullText: false, // 只有摘要，不是全文
            citations: false, // 基础版本不提供被引统计
            requiresApiKey: false, // 无API密钥也可以使用，但有限制
            supportedOptions: ['maxResults', 'year', 'author', 'journal', 'sortBy']
        };
    }
    /**
     * 搜索PubMed文献
     */
    async search(query, options = {}) {
        try {
            logDebug(`PubMed Search Starting: query="${query}"`, options);
            // 第一步：使用ESearch获取PMID列表
            // The newest first: among up to NEWEST_POOL of its matches in the order PubMed added them, the newest by when they
            // first came out (their summaries' dates), not the first N it added (newestPmids).
            const newest = options.sortBy === 'date';
            const listed = await this.searchPMIDs(query, options, newest ? NEWEST_POOL : undefined);
            const { hits, queryRun } = listed;
            const pmids = newest ? await this.newestPmids(listed.pmids, options.maxResults || 10) : listed.pmids;
            const info = {
                ...(hits === undefined ? {} : { hits }), ...(queryRun ? { queryRun } : {}),
                ...(newest && hits !== undefined && hits > listed.pmids.length ? { pool: listed.pmids.length, poolBy: 'added to it most recently' } : {})
            };
            if (pmids.length === 0) {
                return withSearchInfo([], info);
            }
            // 第二步：批量获取详细信息
            const papers = [];
            for (let i = 0; i < pmids.length; i += this.retMax) {
                const batch = pmids.slice(i, i + this.retMax);
                const batchPapers = await this.fetchPaperDetails(batch);
                papers.push(...batchPapers);
            }
            // Newest first by the date shown (published_date): PubMed added a few a day or more after they came out.
            const ordered = options.sortBy === 'date' ? orderPool(papers, 'date') : papers;
            // Records PubMed listed that neither EFetch nor ESummary gave back are counted, not dropped unseen.
            return withSearchInfo(ordered, { ...info, ...(papers.length < pmids.length ? { unread: pmids.length - papers.length } : {}) });
        }
        catch (error) {
            logDebug('PubMed Search Error:', error.message);
            this.handleHttpError(error, 'search');
        }
    }
    /**
     * 搜索获取PMID列表
     */
    async searchPMIDs(query, options, retmax) {
        await this.rateLimiter.waitForPermission();
        const searchQuery = this.buildSearchQuery(query, options);
        const params = {
            db: 'pubmed',
            term: searchQuery,
            retmax: String(retmax ?? (options.maxResults || 10)),
            retmode: 'xml',
            sort: this.mapSortField(options.sortBy || 'relevance')
        };
        // 添加API密钥（如果有）
        if (this.apiKey) {
            params.api_key = this.apiKey;
        }
        const url = `${this.baseApiUrl}/esearch.fcgi`;
        logDebug(`PubMed ESearch Request: GET ${url}`);
        logDebug('PubMed ESearch params:', params);
        const response = await ErrorHandler.retryWithBackoff(() => axios.get(url, {
            params,
            timeout: TIMEOUTS.DEFAULT,
            headers: { 'User-Agent': USER_AGENT }
        }), { context: 'PubMed ESearch' });
        logDebug(`PubMed ESearch Response: ${response.status} ${response.statusText}`);
        logDebug('PubMed ESearch Response data:', response.data.substring(0, 500));
        const result = await this.parseXmlResponse(response.data);
        let pmids = result.eSearchResult.IdList?.Id || [];
        // 处理单个ID vs ID数组
        if (typeof pmids === 'string') {
            pmids = [pmids];
        }
        logDebug(`PubMed Found ${pmids.length} PMIDs:`, pmids.slice(0, 5));
        // How many PubMed matched in all, and the query as PubMed ran it (its automatic term mapping).
        const count = Number.parseInt(String(result.eSearchResult.Count ?? ''), 10);
        const translation = result.eSearchResult.QueryTranslation;
        return {
            pmids,
            ...(Number.isFinite(count) ? { hits: count } : {}),
            ...(typeof translation === 'string' && translation.trim() ? { queryRun: translation.trim() } : {})
        };
    }
    /**
     * 获取论文详细信息
     */
    async fetchPaperDetails(pmids) {
        await this.rateLimiter.waitForPermission();
        const params = {
            db: 'pubmed',
            id: pmids.join(','),
            retmode: 'xml'
        };
        // 添加API密钥（如果有）
        if (this.apiKey) {
            params.api_key = this.apiKey;
        }
        const url = `${this.baseApiUrl}/efetch.fcgi`;
        const response = await ErrorHandler.retryWithBackoff(() => axios.get(url, {
            params,
            timeout: TIMEOUTS.DEFAULT,
            headers: { 'User-Agent': USER_AGENT }
        }), { context: 'PubMed EFetch' });
        const result = await this.parseXmlResponse(response.data);
        const parsed = this.parsePubMedArticles(listOf(result.PubmedArticleSet?.PubmedArticle));
        // A record EFetch's article parser cannot take (a book or a report, PubmedBookArticle; or
        // anything else it fails on) still comes back, from ESummary: before 2026-12-07 such
        // records were left out of the results without a word.
        const found = new Set(parsed.map(paper => paper.paperId));
        const missing = pmids.filter(pmid => !found.has(pmid));
        const summaries = missing.length ? await this.fetchSummaries(missing) : [];
        const byId = new Map([...parsed, ...summaries].map(paper => [paper.paperId, paper]));
        return pmids.map(pmid => byId.get(pmid)).filter((paper) => !!paper);
    }
    /**
     * The `count` newest of `pmids` by when they first came out (ESummary's online and issue dates, firstOut), read 200
     * at a time; equals keep PubMed's order, and undated ones go last.
     */
    async newestPmids(pmids, count) {
        if (pmids.length <= 1)
            return pmids;
        const dated = [];
        for (let i = 0; i < pmids.length; i += 200) {
            const found = await this.summariesByPmid(pmids.slice(i, i + 200));
            dated.push(...pmids.slice(i, i + 200).map(pmid => found.get(pmid)).filter((paper) => !!paper));
        }
        return orderPool(dated, 'date').slice(0, count).map(paper => paper.paperId);
    }
    /** Records from ESummary: title, authors, journal or book, date, DOI and PMCID. */
    async fetchSummaries(pmids) {
        try {
            const found = await this.summariesByPmid(pmids);
            return pmids.map(pmid => found.get(pmid)).filter((paper) => !!paper);
        }
        catch (error) {
            logDebug('PubMed ESummary Error:', error?.message);
            return [];
        }
    }
    /** ESummary records by PMID; throws when the request fails. */
    async summariesByPmid(pmids) {
        const found = new Map();
        if (!pmids.length)
            return found;
        await this.rateLimiter.waitForPermission();
        const response = await ErrorHandler.retryWithBackoff(() => axios.get(`${this.baseApiUrl}/esummary.fcgi`, {
            params: { db: 'pubmed', id: pmids.join(','), retmode: 'json', ...(this.apiKey ? { api_key: this.apiKey } : {}) },
            timeout: TIMEOUTS.DEFAULT,
            headers: { 'User-Agent': USER_AGENT }
        }), { context: 'PubMed ESummary' });
        const result = response.data?.result || {};
        for (const pmid of pmids) {
            const paper = this.parseSummary(result[pmid]);
            if (paper)
                found.set(pmid, paper);
        }
        return found;
    }
    parseSummary(summary) {
        // A whole book or report has its name in booktitle and an empty title.
        const title = String(summary?.title || summary?.booktitle || "").trim();
        if (!summary?.uid || !title)
            return null;
        const ids = listOf(summary.articleids);
        const idOf = (type) => ids.find(id => id.idtype === type)?.value || '';
        const pmc = idOf('pmc');
        const year = Number(String(summary.pubdate || '').match(/\d{4}/)?.[0]);
        const firstOutSpan = firstOut([summary.epubdate, summary.pubdate]);
        return PaperFactory.create({
            paperId: String(summary.uid),
            title: this.cleanText(title),
            authors: listOf(summary.authors).map((author) => String(author?.name || '')).filter(Boolean),
            abstract: '',
            doi: idOf('doi'),
            publishedDate: firstOutSpan?.start ?? (Number.isFinite(year) ? partialDate(year) : null),
            pdfUrl: pmc ? `https://www.ncbi.nlm.nih.gov/pmc/articles/${pmc}/pdf/` : '',
            url: `https://pubmed.ncbi.nlm.nih.gov/${summary.uid}/`,
            source: 'pubmed',
            journal: String(summary.fulljournalname || summary.source || (summary.title ? summary.booktitle : '') || summary.publishername || ''),
            volume: summary.volume || undefined,
            issue: summary.issue || undefined,
            pages: summary.pages || undefined,
            year: Number.isFinite(year) ? year : undefined,
            publicationTypes: listOf(summary.pubtype).map(String),
            extra: { pmid: String(summary.uid), pmc: pmc || undefined }
        });
    }
    /**
     * 构建搜索查询
     */
    buildSearchQuery(query, options) {
        // The newest first are matched in the title or abstract unless a journal or an author narrows them (newestWords);
        // relevance keeps PubMed's own mapping. Without words, the journal or the author alone (2026-12-12).
        const words = (options.sortBy === 'date' ? newestWords(query, options) : query).trim();
        const limits = [
            ...(options.author ? [`${options.author}[Author]`] : []),
            ...(options.journal ? [`"${options.journal}"[Journal]`] : [])
        ];
        let searchQuery = [...(words ? [words] : []), ...limits].join(' AND ');
        // 添加年份过滤
        searchQuery += pubmedYears(options.year);
        searchQuery += pubmedDates(options);
        // 添加文献类型过滤
        if (options.publicationType && options.publicationType.length > 0) {
            const typeQuery = options.publicationType
                .map(type => `"${type}"[Publication Type]`)
                .join(' OR ');
            searchQuery += ` AND (${typeQuery})`;
        }
        return searchQuery;
    }
    /**
     * 映射排序字段
     */
    mapSortField(sortBy) {
        const fieldMap = {
            'relevance': 'relevance',
            // PubMed's "most recent" (when the record was added) follows when papers came out online; its
            // publication date order puts a paper online in May among its December issue's (2026-12-12).
            'date': 'most recent',
            'citations': 'relevance' // PubMed不直接支持按被引排序
        };
        return fieldMap[sortBy] || 'relevance';
    }
    /**
     * 解析XML响应
     */
    async parseXmlResponse(xmlData) {
        const trimmed = (xmlData || '').trim();
        if (!trimmed) {
            throw new Error('Empty XML response received from PubMed');
        }
        if (!trimmed.startsWith('<')) {
            const preview = trimmed.slice(0, 120).replace(/\s+/g, ' ');
            throw new Error(`Invalid XML response received (expected markup, got: "${preview}...")`);
        }
        // A title or abstract's own markup (S1P<sub>1</sub>, CD4<sup>+</sup>, <i>gene</i>) stays its
        // text: parsed as elements it made the title an object, the record failed and was left out
        // of the results without a word (10.1136/ard-2024-226547, 2026-11-16). PubMed's own
        // elements are capitalised; these lower-case ones are only ever this markup.
        const text = trimmed.replace(/<(\/?)(b|i|u|sup|sub)>/g, '&lt;$1$2&gt;');
        const parser = new xml2js.Parser({
            explicitArray: false, // 简化数组处理
            mergeAttrs: false,
            normalize: true,
            normalizeTags: false,
            trim: true
        });
        logDebug('PubMed XML Parsing - Data preview:', xmlData.substring(0, 200));
        const result = await parser.parseStringPromise(text);
        logDebug('PubMed XML Parsed result structure:', JSON.stringify(result, null, 2).substring(0, 1000));
        return result;
    }
    /**
     * 解析PubMed文章列表
     */
    parsePubMedArticles(articles) {
        return articles.map(article => this.parsePubMedArticle(article))
            .filter(paper => paper !== null);
    }
    /**
     * 解析单个PubMed文章
     */
    parsePubMedArticle(article) {
        try {
            const medlineCitation = article.MedlineCitation;
            const articleData = medlineCitation.Article;
            const pubmedData = article.PubmedData;
            // 提取PMID
            const pmid = medlineCitation.PMID._;
            // 提取标题
            const title = articleData.ArticleTitle || 'No title available';
            // 提取作者
            const authors = this.extractAuthors(listOf(articleData.AuthorList?.Author));
            // 提取摘要
            const abstract = this.extractAbstract(articleData.Abstract);
            // 提取期刊信息
            const journal = articleData.Journal.Title || articleData.Journal.ISOAbbreviation || '';
            // published_date: when the paper first came out (online or in its issue); the year stays its issue's.
            const issueDate = this.extractPublishedDate(articleData.Journal.JournalIssue.PubDate);
            const firstOutSpan = pubmedFirstOut(articleData);
            const publishedDate = firstOutSpan?.start ?? issueDate;
            // 提取DOI和其他ID
            // A record with one identifier (often an older one without a DOI) has an object here, not a
            // list: spreading it threw, and the record was left out of the results (until 2026-12-07).
            const { doi, pmc } = this.extractArticleIds([
                ...listOf(articleData.ArticleIdList?.ArticleId),
                ...listOf(pubmedData?.ArticleIdList?.ArticleId)
            ]);
            // 提取页码
            const pages = articleData.Pagination?.MedlinePgn || '';
            // 构建URL
            const url = `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
            const pdfUrl = pmc ? `https://www.ncbi.nlm.nih.gov/pmc/articles/${pmc}/pdf/` : '';
            return PaperFactory.create({
                paperId: pmid,
                title: this.cleanText(title),
                authors: authors,
                abstract: this.cleanText(abstract),
                doi: doi,
                publishedDate: publishedDate,
                pdfUrl: pdfUrl,
                url: url,
                source: 'pubmed',
                journal: journal,
                volume: articleData.Journal.JournalIssue.Volume || undefined,
                issue: articleData.Journal.JournalIssue.Issue || undefined,
                pages: pages || undefined,
                year: (issueDate ?? publishedDate)?.getUTCFullYear(),
                publicationTypes: listOf(articleData.PublicationTypeList?.PublicationType).map(textOf).filter(Boolean),
                extra: {
                    pmid: pmid,
                    pmc: pmc || undefined,
                    ...(nlmAbbreviation(medlineCitation, articleData) ? { journalAbbreviation: nlmAbbreviation(medlineCitation, articleData) } : {}),
                    ...(spanMonth(firstOutSpan) ? { issued: spanMonth(firstOutSpan) } : {}),
                    ...(pubmedIssns(articleData).length ? { issn: pubmedIssns(articleData) } : {}),
                }
            });
        }
        catch (error) {
            logDebug('Error parsing PubMed article:', error);
            return null;
        }
    }
    /**
     * 提取作者信息
     */
    extractAuthors(authorList) {
        if (!Array.isArray(authorList)) {
            return [];
        }
        // A name with attributes (<CollectiveName Investigators="ID…">) is parsed as {_: text, $: {…}}:
        // kept as that object it reached the results, and the search across sources failed on it (43059603, 2026-12-12).
        return authorList.map(author => {
            const collectiveName = textOf(author?.CollectiveName);
            if (collectiveName) {
                return collectiveName;
            }
            const lastName = textOf(author?.LastName);
            const foreName = textOf(author?.ForeName) || textOf(author?.Initials);
            if (lastName && foreName) {
                return `${lastName}, ${foreName}`;
            }
            else if (lastName) {
                return lastName;
            }
            else if (foreName) {
                return foreName;
            }
            return 'Unknown Author';
        }).filter(name => name && name !== 'Unknown Author');
    }
    /**
     * 提取摘要
     */
    extractAbstract(abstractData) {
        if (!abstractData) {
            return '';
        }
        // Plain text, or one part per label (BACKGROUND, METHODS, …) given as {_: text, $: {Label}}.
        return listOf(abstractData.AbstractText)
            .map((part) => {
            const text = textOf(part);
            const label = typeof part === 'object' ? String(part?.$?.Label || '').trim() : '';
            return label && text ? `${label}: ${text}` : text;
        })
            .filter(Boolean)
            .join(' ');
    }
    /**
     * 提取发布日期
     */
    extractPublishedDate(pubDate) {
        if (!pubDate) {
            return null;
        }
        const year = pubDate.Year;
        const month = pubDate.Month;
        const day = pubDate.Day;
        if (year) {
            // That day at midnight UTC: local time showed it a day early east of Greenwich (34812863,
            // 2021 Nov 23, as 2021-11-22 on a Mac at UTC+8; the 1st of January as the 31st of December).
            // A year or a month alone stays one (partialDate).
            return partialDate(parseInt(year, 10), month ? this.parseMonth(month) : undefined, day ? parseInt(day, 10) : undefined);
        }
        return null;
    }
    /**
     * 解析月份（支持英文和数字）
     */
    parseMonth(month) {
        const monthMap = {
            'Jan': 1, 'Feb': 2, 'Mar': 3, 'Apr': 4, 'May': 5, 'Jun': 6,
            'Jul': 7, 'Aug': 8, 'Sep': 9, 'Oct': 10, 'Nov': 11, 'Dec': 12,
            'January': 1, 'February': 2, 'March': 3, 'April': 4, 'June': 6,
            'July': 7, 'August': 8, 'September': 9, 'October': 10, 'November': 11, 'December': 12
        };
        const mapped = monthMap[month];
        if (mapped) {
            return mapped;
        }
        const num = parseInt(month, 10);
        return (num >= 1 && num <= 12) ? num : 1;
    }
    /**
     * 提取文章ID（DOI、PMC等）
     */
    extractArticleIds(articleIds) {
        let doi = '';
        let pmc = '';
        if (Array.isArray(articleIds)) {
            for (const id of articleIds) {
                const idType = id.$?.IdType?.toLowerCase();
                const value = id._;
                if (idType === 'doi' && !doi) {
                    doi = value;
                }
                else if (idType === 'pmc' && !pmc) {
                    pmc = value;
                }
            }
        }
        return { doi, pmc };
    }
    /**
     * PubMed通常不支持直接PDF下载
     */
    async downloadPdf(paperId, options) {
        // 尝试获取PMC链接
        const paper = await this.getPaperByPmid(paperId);
        if (paper?.extra?.pmc) {
            const pmcUrl = `https://www.ncbi.nlm.nih.gov/pmc/articles/${paper.extra.pmc}/pdf/`;
            throw new Error(`PubMed paper may be available as PDF at PMC: ${pmcUrl}. Direct download not supported through this API.`);
        }
        throw new Error('PubMed does not support direct PDF download. Please access the paper through the publisher or PMC.');
    }
    /**
     * PubMed不提供全文内容
     */
    async readPaper(paperId, options) {
        throw new Error('PubMed does not provide full-text content. Only abstracts and metadata are available.');
    }
    /**
     * 根据PMID获取论文信息
     */
    async getPaperByPmid(pmid) {
        try {
            const papers = await this.fetchPaperDetails([pmid]);
            return papers.length > 0 ? papers[0] : null;
        }
        catch (error) {
            logDebug('Error getting paper by PMID:', error);
            return null;
        }
    }
    /**
     * NLM's abbreviation of the journal with one of these ISSNs ("Sci Transl Med"), from the
     * NLM Catalog; ``undefined`` when it has none. Names downloaded files (outputLayout.ts).
     */
    async journalAbbreviation(issns) {
        const valid = issns.filter((issn) => /^\d{4}-\d{3}[\dX]$/i.test(issn)).slice(0, 4);
        if (!valid.length)
            return undefined;
        const key = this.apiKey ? { api_key: this.apiKey } : {};
        const ask = async (endpoint, params) => {
            await this.rateLimiter.waitForPermission();
            const response = await axios.get(`${this.baseApiUrl}/${endpoint}`, {
                params: { ...params, retmode: 'json', ...key }, timeout: TIMEOUTS.DEFAULT, headers: { 'User-Agent': USER_AGENT },
            });
            return response.data;
        };
        const found = await ask('esearch.fcgi', { db: 'nlmcatalog', term: valid.map((issn) => `${issn}[issn]`).join(' OR '), retmax: '5' });
        const ids = found?.esearchresult?.idlist ?? [];
        if (!ids.length)
            return undefined;
        const summary = (await ask('esummary.fcgi', { db: 'nlmcatalog', id: ids.join(',') }))?.result ?? {};
        // The journal's own record, among editions sharing its ISSN ("N Engl J Med Overseas Ed"):
        // the one listing the ISSN, indexed for MEDLINE now.
        const asked = new Set(valid.map((issn) => issn.toUpperCase()));
        const ranked = (summary.uids ?? ids).map((id) => summary[id] ?? {}).map((record) => ({
            abbreviation: textOf(record.medlineta) || textOf(record.isoabbreviation),
            rank: (listOf(record.issnlist).some((entry) => asked.has(textOf(entry?.issn).toUpperCase())) ? 2 : 0)
                + (textOf(record.currentindexingstatus) === 'Y' ? 1 : 0),
        })).filter((record) => record.abbreviation);
        ranked.sort((a, b) => b.rank - a.rank);
        return ranked[0]?.abbreviation || undefined;
    }
    /**
     * 根据DOI获取论文信息
     */
    async getPaperByDoi(doi) {
        try {
            const results = await this.search(`"${doi}"[DOI]`, { maxResults: 1 });
            return results.length > 0 ? results[0] : null;
        }
        catch (error) {
            logDebug('Error getting paper by DOI from PubMed:', error);
            return null;
        }
    }
    /**
     * 获取速率限制器状态
     */
    getRateLimiterStatus() {
        return this.rateLimiter.getStatus();
    }
    /**
     * 验证API密钥（如果提供）
     */
    async validateApiKey() {
        if (!this.apiKey) {
            return true; // 无API密钥时总是有效（使用免费限制）
        }
        try {
            await this.search('test', { maxResults: 1 });
            return true;
        }
        catch (error) {
            // API密钥无效通常返回400或403错误
            if (error.response?.status === 400 || error.response?.status === 403) {
                return false;
            }
            // 其他错误可能是网络问题，认为密钥可能有效
            return true;
        }
    }
}
//# sourceMappingURL=PubMedSearcher.js.map