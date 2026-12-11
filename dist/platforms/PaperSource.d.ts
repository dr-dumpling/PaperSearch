/**
 * 学术论文搜索平台的抽象基类
 * 定义了所有平台搜索器必须实现的核心接口
 */
import { Paper } from '../models/Paper.js';
import { ErrorHandler } from '../infrastructure/http/ErrorHandler.js';
export interface SearchOptions {
    /** 最大结果数量 */
    maxResults?: number;
    /** 年份过滤 */
    year?: string;
    /** 作者过滤 */
    author?: string;
    /** 期刊过滤 */
    journal?: string;
    /** 会议或平台 venue 过滤 */
    venue?: string;
    /** 学科分类过滤 */
    category?: string;
    /** 排序方式 */
    sortBy?: 'relevance' | 'date' | 'citations';
    /** 排序顺序 */
    sortOrder?: 'asc' | 'desc';
    /** 搜索天数范围 (bioRxiv/medRxiv) */
    days?: number;
    /** 是否获取详细信息 (IACR) */
    fetchDetails?: boolean;
    /** 研究领域过滤 (Semantic Scholar) */
    fieldsOfStudy?: string[];
    /** 开放获取过滤 (Springer/ScienceDirect/Scopus) */
    openAccess?: boolean;
    /** 主题过滤 (Springer/Scopus) */
    subject?: string;
    /** 出版物类型过滤 (Springer) */
    type?: 'Journal' | 'Book' | 'Chapter';
    /** 机构过滤 (Scopus) */
    affiliation?: string;
    /** 文档类型过滤 (Scopus) */
    documentType?: 'ar' | 'cp' | 're' | 'bk' | 'ch';
    /** 出版物类型 (PubMed) */
    publicationType?: string[];
    /** 文章标题过滤 (IEEE Xplore) */
    articleTitle?: string;
    /** 起始记录位置 (IEEE Xplore) */
    startRecord?: number;
}
/**
 * What a source said about one search besides its papers. It is kept beside the
 * returned list (`withSearchInfo`, `searchInfoOf`), so `search()` still returns a
 * plain `Paper[]`.
 */
export interface SearchInfo {
    /** How many records the source matched in all; absent when the source does not say. */
    hits?: number;
    /** The query as the source ran it, when the source reports it (PubMed's query translation). */
    queryRun?: string;
    /** Records the source listed for this search that could not be read, so are not among the papers. */
    unread?: number;
    /**
     * Records the source listed for this search, given when it returned fewer papers than asked for
     * because records were left out after they came back (not papers, or not by the author asked for).
     */
    listed?: number;
    /**
     * The papers are the newest or the most cited of the source's top `pool` by relevance, ordered
     * here (`orderPool`): Crossref's own order by date or citations takes any record with any one of
     * the words, and drifted off the topic.
     */
    pool?: number;
    /** Limits given that the source could not apply to this search, though it takes them at other times. */
    notApplied?: (keyof SearchOptions)[];
    /**
     * The order this search's papers are in when it is not the source's usual one nor the one asked
     * for: `oldest`, the first posted since `since` (bioRxiv browsing its postings by date).
     */
    order?: 'oldest';
    /** With `order: 'oldest'`: the first day of the postings listed (`2026-12-01`). */
    since?: string;
}
/** `2020` → [2020, 2020]; `2018-2022` → [2018, 2022]; `2018-` → [2018, undefined]; anything else → undefined. */
export declare function yearRange(year?: string): [number, number | undefined] | undefined;
/** A year as the sources take it, four digits ("0999", not "999"): the years `yearRange` reads are four digits. */
export declare function fourDigits(year: number): string;
/** Whether one of `authors` carries `wanted` (a surname, or a full name in any order). */
export declare function hasAuthor(authors: string[], wanted?: string): boolean;
/**
 * Plain words as PubMed and PubMed Central take them in the title or abstract: `large[tiab] AND language[tiab]`.
 * For the newest first: matched anywhere (PubMed Central: the full text) and listed by date, the
 * newest for "large language model medical diagnosis" were nurses' depression and asthma, 409,802
 * matches; in the title or abstract, 397, all on the topic (2026-12-07). A query that already has
 * fields, operators, quotes or brackets is left as it is.
 */
export declare function inTitleAbstract(query: string): string;
/**
 * How many of a source's papers by relevance are ordered by date or citations here: four times the
 * papers asked for, at least 40, at most 100 (one request).
 */
export declare function relevancePool(maxResults: number): number;
/**
 * A relevance list ordered by date (the newest first) or citations (the most cited first); papers
 * without a date go last, and equals keep their relevance order. `ascending`: the oldest or the least cited first.
 */
export declare function orderPool(papers: Paper[], sortBy: 'date' | 'citations', ascending?: boolean): Paper[];
/**
 * A date as a source writes it, the same on every computer: a calendar day is midnight UTC of that
 * day (`toISOString()` shows that day), and a time without a zone is taken as UTC. JavaScript reads
 * "2021 Nov 23" or "2021-11-23T00:00:00" as local time, which put PubMed Central and CORE papers a
 * day early east of Greenwich (2026-12-08, Mac at UTC+8). "2021", "2021-11", "2021-11-23",
 * "2021/11/23", "2021 Nov 23", "2021 Nov", "2021 Nov-Dec", "23 November, 2021"; a time with a zone
 * ("…T10:00:00Z") is kept as it is.
 */
export declare function calendarDate(text: string | null | undefined): Date | null;
/** Keep what the source said about this search with the list of papers it returned. */
export declare function withSearchInfo(papers: Paper[], info: SearchInfo): Paper[];
/** What the source said about the search that returned `papers`, if anything. */
export declare function searchInfoOf(papers: Paper[]): SearchInfo | undefined;
export interface DownloadOptions {
    /** 保存路径 */
    savePath?: string;
    /** 是否覆盖现有文件 */
    overwrite?: boolean;
}
export interface PlatformCapabilities {
    /** 是否支持搜索 */
    search: boolean;
    /** 是否支持PDF下载 */
    download: boolean;
    /** 是否支持全文提取 */
    fullText: boolean;
    /** 是否支持被引统计 */
    citations: boolean;
    /** 是否需要API密钥 */
    requiresApiKey: boolean;
    /** 支持的搜索选项 */
    supportedOptions: (keyof SearchOptions)[];
}
/**
 * 抽象基类：论文搜索平台
 */
export declare abstract class PaperSource {
    protected readonly baseUrl: string;
    protected readonly apiKey?: string;
    protected readonly platformName: string;
    protected readonly errorHandler: ErrorHandler;
    constructor(platformName: string, baseUrl: string, apiKey?: string);
    /**
     * 获取平台能力描述
     */
    abstract getCapabilities(): PlatformCapabilities;
    /**
     * 搜索论文
     * @param query 搜索查询字符串
     * @param options 搜索选项
     * @returns Promise<Paper[]> 论文列表
     */
    abstract search(query: string, options?: SearchOptions): Promise<Paper[]>;
    /**
     * 下载PDF文件
     * @param paperId 论文ID
     * @param options 下载选项
     * @returns Promise<string> 下载文件的路径
     */
    abstract downloadPdf(paperId: string, options?: DownloadOptions): Promise<string>;
    /**
     * 读取论文全文内容
     * @param paperId 论文ID
     * @param options 下载选项（如果需要先下载）
     * @returns Promise<string> 论文全文内容
     */
    abstract readPaper(paperId: string, options?: DownloadOptions): Promise<string>;
    /**
     * 根据DOI获取论文信息
     * @param doi DOI标识符
     * @returns Promise<Paper | null> 论文信息或null
     */
    getPaperByDoi(doi: string): Promise<Paper | null>;
    /**
     * 验证API密钥是否有效
     * @returns Promise<boolean> 是否有效
     */
    validateApiKey(): Promise<boolean>;
    /**
     * 获取平台名称
     */
    getPlatformName(): string;
    /**
     * 获取基础URL
     */
    getBaseUrl(): string;
    /**
     * 是否配置了API密钥
     */
    hasApiKey(): boolean;
    /**
     * 通用的HTTP请求错误处理 - 使用统一ErrorHandler
     */
    protected handleHttpError(error: any, operation: string): never;
    /**
     * 检查错误是否可重试
     */
    protected isRetryableError(error: any): boolean;
    /**
     * 获取建议的重试延迟
     */
    protected getRetryDelay(error: any, attempt?: number): number;
    /** A date as the source writes it, the same in every time zone (`calendarDate`). */
    protected parseDate(dateString: string): Date | null;
    /**
     * 清理和规范化文本
     */
    protected cleanText(text: string): string;
    /**
     * 从URL中提取文件名
     */
    protected extractFilename(url: string, paperId: string, extension?: string): string;
}
//# sourceMappingURL=PaperSource.d.ts.map