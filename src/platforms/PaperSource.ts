/**
 * 学术论文搜索平台的抽象基类
 * 定义了所有平台搜索器必须实现的核心接口
 */

import { Paper } from '../models/Paper.js';
import { sanitizeRequest, maskSensitiveData } from '../infrastructure/security/SecurityUtils.js';
import { ErrorHandler, ApiError } from '../infrastructure/http/ErrorHandler.js';
import { logDebug } from '../utils/Logger.js';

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
export function yearRange(year?: string): [number, number | undefined] | undefined {
  const match = (year || '').trim().match(/^(\d{4})(?:\s*-\s*(\d{4})?)?$/);
  if (!match) return undefined;
  const from = Number(match[1]);
  if (!(year || '').includes('-')) return [from, from];
  return [from, match[2] ? Number(match[2]) : undefined];
}

/** A year as the sources take it, four digits ("0999", not "999"): the years `yearRange` reads are four digits. */
export function fourDigits(year: number): string {
  return String(year).padStart(4, '0');
}

/** Whether one of `authors` carries `wanted` (a surname, or a full name in any order). */
export function hasAuthor(authors: string[], wanted?: string): boolean {
  const words = (wanted || '').toLowerCase().split(/[\s,.]+/).filter(word => word.length > 1);
  if (!words.length) return true;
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
export function inTitleAbstract(query: string): string {
  const text = query.trim();
  if (/\b(AND|OR|NOT)\b|["()[\]]/.test(text)) return text;
  return text.split(/\s+/).filter(Boolean).map(word => `${word}[tiab]`).join(' AND ');
}

/**
 * How many of a source's papers by relevance are ordered by date or citations here: four times the
 * papers asked for, at least 40, at most 100 (one request).
 */
export function relevancePool(maxResults: number): number {
  return Math.min(Math.max(maxResults * 4, 40), 100);
}

/**
 * A relevance list ordered by date (the newest first) or citations (the most cited first); papers
 * without a date go last, and equals keep their relevance order. `ascending`: the oldest or the least cited first.
 */
export function orderPool(papers: Paper[], sortBy: 'date' | 'citations', ascending = false): Paper[] {
  const value = (paper: Paper): number | undefined => sortBy === 'date'
    ? paper.publishedDate?.getTime()
    : paper.citationCount ?? 0;
  return papers
    .map((paper, index) => ({ paper, index, key: value(paper) }))
    .sort((a, b) => {
      if (a.key === undefined || Number.isNaN(a.key)) return b.key === undefined || Number.isNaN(b.key) ? a.index - b.index : 1;
      if (b.key === undefined || Number.isNaN(b.key)) return -1;
      return (ascending ? a.key - b.key : b.key - a.key) || a.index - b.index;
    })
    .map(entry => entry.paper);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function utcDay(year: number, month: number, day: number): Date | null {
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= 31)) return null;
  return new Date(Date.UTC(year, month - 1, day));
}

/**
 * A date as a source writes it, the same on every computer: a calendar day is midnight UTC of that
 * day (`toISOString()` shows that day), and a time without a zone is taken as UTC. JavaScript reads
 * "2021 Nov 23" or "2021-11-23T00:00:00" as local time, which put PubMed Central and CORE papers a
 * day early east of Greenwich (2026-12-08, Mac at UTC+8). "2021", "2021-11", "2021-11-23",
 * "2021/11/23", "2021 Nov 23", "2021 Nov", "2021 Nov-Dec", "23 November, 2021"; a time with a zone
 * ("…T10:00:00Z") is kept as it is.
 */
export function calendarDate(text: string | null | undefined): Date | null {
  const value = String(text ?? '').trim();
  if (!value) return null;
  const numeric = value.match(/^(\d{4})(?:[-/](\d{1,2})(?:[-/](\d{1,2}))?)?$/);
  if (numeric) return utcDay(Number(numeric[1]), Number(numeric[2] || 1), Number(numeric[3] || 1));
  // PubMed and PubMed Central: "2021 Nov 23", "2021 Nov", "2021 Nov-Dec", "2021 Spring".
  const named = value.match(/^(\d{4})\s+([A-Za-z]{3})[A-Za-z]*\.?(?:\s+(\d{1,2})\b)?/);
  if (named) {
    const month = MONTHS.indexOf(named[2].toLowerCase()) + 1;
    return utcDay(Number(named[1]), month || 1, month && named[3] ? Number(named[3]) : 1);
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  if (/\d:\d\d(?::\d\d(?:\.\d+)?)?\s*(?:z|[+-]\d\d:?\d\d|gmt|utc)/i.test(value)) return date;
  // Read as local time: the same day and time, in UTC.
  return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(),
    date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds()));
}

const SEARCH_INFO = new WeakMap<Paper[], SearchInfo>();

/** Keep what the source said about this search with the list of papers it returned. */
export function withSearchInfo(papers: Paper[], info: SearchInfo): Paper[] {
  SEARCH_INFO.set(papers, info);
  return papers;
}

/** What the source said about the search that returned `papers`, if anything. */
export function searchInfoOf(papers: Paper[]): SearchInfo | undefined {
  return SEARCH_INFO.get(papers);
}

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
export abstract class PaperSource {
  protected readonly baseUrl: string;
  protected readonly apiKey?: string;
  protected readonly platformName: string;
  protected readonly errorHandler: ErrorHandler;

  constructor(platformName: string, baseUrl: string, apiKey?: string) {
    this.platformName = platformName;
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.errorHandler = new ErrorHandler(platformName, process.env.NODE_ENV === 'development');
  }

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
  async getPaperByDoi(doi: string): Promise<Paper | null> {
    try {
      const results = await this.search(doi, { maxResults: 1 });
      return results.length > 0 ? results[0] : null;
    } catch (error) {
      logDebug(`Error getting paper by DOI from ${this.platformName}:`, error);
      return null;
    }
  }

  /**
   * 验证API密钥是否有效
   * @returns Promise<boolean> 是否有效
   */
  async validateApiKey(): Promise<boolean> {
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
    } catch (error) {
      return false;
    }
  }

  /**
   * 获取平台名称
   */
  getPlatformName(): string {
    return this.platformName;
  }

  /**
   * 获取基础URL
   */
  getBaseUrl(): string {
    return this.baseUrl;
  }

  /**
   * 是否配置了API密钥
   */
  hasApiKey(): boolean {
    return !!this.apiKey;
  }

  /**
   * 通用的HTTP请求错误处理 - 使用统一ErrorHandler
   */
  protected handleHttpError(error: any, operation: string): never {
    // Delegate to ErrorHandler for unified error handling
    this.errorHandler.handleHttpError(error, operation);
  }

  /**
   * 检查错误是否可重试
   */
  protected isRetryableError(error: any): boolean {
    return ErrorHandler.isRetryable(error);
  }

  /**
   * 获取建议的重试延迟
   */
  protected getRetryDelay(error: any, attempt: number = 1): number {
    return ErrorHandler.getRetryDelay(error, attempt);
  }

  /** A date as the source writes it, the same in every time zone (`calendarDate`). */
  protected parseDate(dateString: string): Date | null {
    return calendarDate(dateString);
  }

  /**
   * 清理和规范化文本
   */
  protected cleanText(text: string): string {
    if (!text) return '';
    
    return text
      .replace(/\s+/g, ' ')
      .replace(/\n+/g, ' ')
      .trim();
  }

  /**
   * 从URL中提取文件名
   */
  protected extractFilename(url: string, paperId: string, extension = 'pdf'): string {
    const urlParts = url.split('/');
    const lastPart = urlParts[urlParts.length - 1];
    
    if (lastPart && lastPart.includes('.')) {
      return lastPart;
    }
    
    return `${paperId}.${extension}`;
  }
}
