/**
 * 学术论文搜索平台的抽象基类
 * 定义了所有平台搜索器必须实现的核心接口
 */
import { dateSpan, partialDate } from '../models/Paper.js';
import { ErrorHandler } from '../infrastructure/http/ErrorHandler.js';
import { logDebug } from '../utils/Logger.js';
/** `2026-11-12 to 2026-12-12`, `from 2026-11-12 on`, `up to 2026-12-12`; undefined without a window. */
export function dateWindowText(options) {
    const { dateFrom: from, dateTo: to } = options;
    if (from && to)
        return `${from} to ${to}`;
    if (from)
        return `from ${from} on`;
    return to ? `up to ${to}` : undefined;
}
/**
 * The papers first published in the window (`dateFrom`/`dateTo`, both days included), the same for every source:
 * `published_date` is the first appearance; a paper without one is left out. The counts left out go with the list
 * (`outsideWindow`, `undated`), beside what the source said. Without a window, `papers` as they are.
 */
export function inDateWindow(papers, options) {
    if (!options.dateFrom && !options.dateTo)
        return papers;
    let outside = 0;
    let undated = 0;
    let imprecise = 0;
    const kept = papers.filter(paper => {
        const date = paper.publishedDate;
        if (!date || Number.isNaN(date.getTime())) {
            undated += 1;
            return false;
        }
        // A year or a month is all its days (`dateSpan`): kept when it lies inside the window, left out when it lies
        // outside, and counted apart when it runs over an edge (2025 for a window of March and April 2025).
        const { first, last } = dateSpan(date);
        const from = options.dateFrom;
        const to = options.dateTo;
        if ((!from || first >= from) && (!to || last <= to))
            return true;
        if ((to && first > to) || (from && last < from))
            outside += 1;
        else
            imprecise += 1;
        return false;
    });
    return withSearchInfo(kept, { ...searchInfoOf(papers), outsideWindow: outside, undated, ...(imprecise ? { imprecise } : {}) });
}
/**
 * The days a source's own date filter takes, `YYYY-MM-DD`: the date window and the years (`--year`) together, the
 * later start and the earlier end. Crossref takes one filter name given twice as "either", so the two are one range.
 */
export function dayRange(options) {
    const years = yearRange(options.year);
    const starts = [options.dateFrom, years ? `${fourDigits(years[0])}-01-01` : undefined].filter(Boolean);
    const ends = [options.dateTo, years?.[1] !== undefined ? `${fourDigits(years[1])}-12-31` : undefined].filter(Boolean);
    return {
        ...(starts.length ? { from: starts.sort().pop() } : {}),
        ...(ends.length ? { to: ends.sort()[0] } : {}),
    };
}
/** `2020` → [2020, 2020]; `2018-2022` → [2018, 2022]; `2018-` → [2018, undefined]; anything else → undefined. */
export function yearRange(year) {
    const match = (year || '').trim().match(/^(\d{4})(?:\s*-\s*(\d{4})?)?$/);
    if (!match)
        return undefined;
    const from = Number(match[1]);
    if (!(year || '').includes('-'))
        return [from, from];
    return [from, match[2] ? Number(match[2]) : undefined];
}
/** A year as the sources take it, four digits ("0999", not "999"): the years `yearRange` reads are four digits. */
export function fourDigits(year) {
    return String(year).padStart(4, '0');
}
/**
 * Whether a journal is the one asked for, by its name or abbreviation: each word asked for begins a word of it ("Arthritis
 * Rheumatol" is "Arthritis & Rheumatology", not "Arthritis und Rheuma").
 */
export function hasJournal(names, wanted) {
    const words = (text) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const asked = words(wanted || '');
    if (!asked.length)
        return true;
    return names.some(name => {
        const theirs = words(name || '');
        return asked.every(word => theirs.some(their => their.startsWith(word)));
    });
}
/** Whether one of `authors` carries `wanted` (a surname, or a full name in any order). */
export function hasAuthor(authors, wanted) {
    const words = (wanted || '').toLowerCase().split(/[\s,.]+/).filter(word => word.length > 1);
    if (!words.length)
        return true;
    return authors.some(author => {
        const name = author.toLowerCase();
        return words.every(word => name.includes(word));
    });
}
/**
 * Plain words as PubMed and PubMed Central take them in the title or abstract: `large[tiab] AND language[tiab]`.
 * For the newest first: matched anywhere (PubMed Central: the full text) and listed by date, the
 * newest for "large language model medical diagnosis" were nurses' depression and asthma, 409,802
 * matches; in the title or abstract, 397, all on the topic (2026-12-07). A query that already has
 * fields, operators, quotes or brackets is left as it is.
 */
/**
 * The newest papers by when they first came out (published_date) are read among at most this many of a source's matches
 * in its own date order (PubMed and PubMed Central): its order is when a record was added or its issue's date, and the
 * newest by first appearance were past the cut (2026-12-12: 9 of the 14 papers Arthritis & Rheumatology put online in
 * the last 30 days were not among "the newest 100").
 */
export const NEWEST_POOL = 1000;
/**
 * The words of a search for the newest first: in the title or abstract (`inTitleAbstract`), unless a journal or an author
 * already narrows it. "Arthritis" with the journal Arthritis & Rheumatology matched the journal's name, and in the
 * title or abstract left out 9 of its 14 newest papers (2026-12-12).
 */
export function newestWords(query, options, inTitleOrAbstract = inTitleAbstract) {
    return options.journal?.trim() || options.author?.trim() ? query.trim() : inTitleOrAbstract(query);
}
export function inTitleAbstract(query) {
    const text = query.trim();
    if (/\b(AND|OR|NOT)\b|["()[\]]/.test(text))
        return text;
    return text.split(/\s+/).filter(Boolean).map(word => `${word}[tiab]`).join(' AND ');
}
/**
 * How many of a source's papers by relevance are ordered by date or citations here: four times the
 * papers asked for, at least 40, at most 100 (one request).
 */
export function relevancePool(maxResults) {
    return Math.min(Math.max(maxResults * 4, 40), 100);
}
/**
 * A relevance list ordered by date (the newest first) or citations (the most cited first); papers
 * without a date go last, and equals keep their relevance order. `ascending`: the oldest or the least cited first.
 */
export function orderPool(papers, sortBy, ascending = false) {
    const value = (paper) => sortBy === 'date'
        ? paper.publishedDate?.getTime()
        : paper.citationCount ?? 0;
    return papers
        .map((paper, index) => ({ paper, index, key: value(paper) }))
        .sort((a, b) => {
        if (a.key === undefined || Number.isNaN(a.key))
            return b.key === undefined || Number.isNaN(b.key) ? a.index - b.index : 1;
        if (b.key === undefined || Number.isNaN(b.key))
            return -1;
        return (ascending ? a.key - b.key : b.key - a.key) || a.index - b.index;
    })
        .map(entry => entry.paper);
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** A year, a month or a day as written; a month or day out of range is no date. */
function calendarPart(year, month, day) {
    if (month !== undefined && !(month >= 1 && month <= 12))
        return null;
    if (day !== undefined && !(day >= 1 && day <= 31))
        return null;
    return partialDate(year, month, day);
}
/**
 * A date as a source writes it, the same on every computer: a calendar day is midnight UTC of that
 * day (`toISOString()` shows that day), and a time without a zone is taken as UTC. JavaScript reads
 * "2021 Nov 23" or "2021-11-23T00:00:00" as local time, which put PubMed Central and CORE papers a
 * day early east of Greenwich (2026-12-08, Mac at UTC+8). "2021", "2021-11", "2021-11-23",
 * "2021/11/23", "2021 Nov 23", "2021 Nov", "2021 Nov-Dec", "23 November, 2021"; a time with a zone
 * ("…T10:00:00Z") is kept as it is.
 */
export function calendarDate(text) {
    const value = String(text ?? '').trim();
    if (!value)
        return null;
    // A year or a month alone stays a year or a month (`partialDate`), not its first day.
    const numeric = value.match(/^(\d{4})(?:[-/](\d{1,2})(?:[-/](\d{1,2}))?)?$/);
    if (numeric)
        return calendarPart(Number(numeric[1]), numeric[2] ? Number(numeric[2]) : undefined, numeric[3] ? Number(numeric[3]) : undefined);
    // PubMed and PubMed Central: "2021 Nov 23", "2021 Nov", "2021 Nov-Dec", "2021 Spring".
    const named = value.match(/^(\d{4})\s+([A-Za-z]{3})[A-Za-z]*\.?(?:\s+(\d{1,2})\b)?/);
    if (named) {
        const month = MONTHS.indexOf(named[2].toLowerCase()) + 1;
        return calendarPart(Number(named[1]), month || undefined, month && named[3] ? Number(named[3]) : undefined);
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime()))
        return null;
    if (/\d:\d\d(?::\d\d(?:\.\d+)?)?\s*(?:z|[+-]\d\d:?\d\d|gmt|utc)/i.test(value))
        return date;
    // Read as local time: the same day and time, in UTC.
    return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()));
}
const SEARCH_INFO = new WeakMap();
/** Keep what the source said about this search with the list of papers it returned. */
export function withSearchInfo(papers, info) {
    SEARCH_INFO.set(papers, info);
    return papers;
}
/** What the source said about the search that returned `papers`, if anything. */
export function searchInfoOf(papers) {
    return SEARCH_INFO.get(papers);
}
/**
 * 抽象基类：论文搜索平台
 */
export class PaperSource {
    baseUrl;
    apiKey;
    platformName;
    errorHandler;
    constructor(platformName, baseUrl, apiKey) {
        this.platformName = platformName;
        this.baseUrl = baseUrl;
        this.apiKey = apiKey;
        this.errorHandler = new ErrorHandler(platformName, process.env.NODE_ENV === 'development');
    }
    /**
     * 根据DOI获取论文信息
     * @param doi DOI标识符
     * @returns Promise<Paper | null> 论文信息或null
     */
    async getPaperByDoi(doi) {
        try {
            const results = await this.search(doi, { maxResults: 1 });
            return results.length > 0 ? results[0] : null;
        }
        catch (error) {
            logDebug(`Error getting paper by DOI from ${this.platformName}:`, error);
            return null;
        }
    }
    /**
     * 验证API密钥是否有效
     * @returns Promise<boolean> 是否有效
     */
    async validateApiKey() {
        if (!this.getCapabilities().requiresApiKey) {
            return true;
        }
        if (!this.apiKey) {
            return false;
        }
        try {
            // 尝试一个简单的搜索来验证密钥
            await this.search('test', { maxResults: 1 });
            return true;
        }
        catch (error) {
            return false;
        }
    }
    /**
     * 获取平台名称
     */
    getPlatformName() {
        return this.platformName;
    }
    /**
     * 获取基础URL
     */
    getBaseUrl() {
        return this.baseUrl;
    }
    /**
     * 是否配置了API密钥
     */
    hasApiKey() {
        return !!this.apiKey;
    }
    /**
     * 通用的HTTP请求错误处理 - 使用统一ErrorHandler
     */
    handleHttpError(error, operation) {
        // Delegate to ErrorHandler for unified error handling
        this.errorHandler.handleHttpError(error, operation);
    }
    /**
     * 检查错误是否可重试
     */
    isRetryableError(error) {
        return ErrorHandler.isRetryable(error);
    }
    /**
     * 获取建议的重试延迟
     */
    getRetryDelay(error, attempt = 1) {
        return ErrorHandler.getRetryDelay(error, attempt);
    }
    /** A date as the source writes it, the same in every time zone (`calendarDate`). */
    parseDate(dateString) {
        return calendarDate(dateString);
    }
    /**
     * 清理和规范化文本
     */
    cleanText(text) {
        if (!text)
            return '';
        return text
            .replace(/\s+/g, ' ')
            .replace(/\n+/g, ' ')
            .trim();
    }
    /**
     * 从URL中提取文件名
     */
    extractFilename(url, paperId, extension = 'pdf') {
        const urlParts = url.split('/');
        const lastPart = urlParts[urlParts.length - 1];
        if (lastPart && lastPart.includes('.')) {
            return lastPart;
        }
        return `${paperId}.${extension}`;
    }
}
//# sourceMappingURL=PaperSource.js.map