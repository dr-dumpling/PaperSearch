/**
 * 统一的学术论文数据模型
 * 支持多个学术平台的标准化数据格式
 */

import { plainText } from './plainText.js';
import { articleKind, type ArticleType } from './articleType.js';

/** How much of a date the source gave: a year, a month, or the day. */
export type DatePrecision = 'year' | 'month' | 'day';

const PRECISION = new WeakMap<Date, DatePrecision>();

/**
 * A date as precise as the source gave it: `partialDate(2024)` stands for the year 2024 (held as its first day and
 * marked so), `partialDate(2024, 3)` for March 2024, with a day for that day (midnight UTC). A year or a month is never
 * shown or filtered as if it were its first day: EconBiz, ERIC and SSRN papers known only by year showed as published
 * on the 1st of January, and a date window kept or left them out by that day (2026-12-12).
 */
export function partialDate(year: number, month?: number, day?: number): Date | null {
  if (!Number.isInteger(year) || year <= 0) return null;
  const knownMonth = Number.isInteger(month) && month! >= 1 && month! <= 12 ? month! : undefined;
  const knownDay = knownMonth && Number.isInteger(day) && day! >= 1 && day! <= 31 ? day! : undefined;
  const date = new Date(Date.UTC(year, (knownMonth || 1) - 1, knownDay || 1));
  if (!knownDay) PRECISION.set(date, knownMonth ? 'month' : 'year');
  return date;
}

/** Mark `date` as standing for its whole year or month (it is that period's first day). */
export function withPrecision(date: Date, precision: DatePrecision): Date {
  if (precision === 'day') PRECISION.delete(date);
  else PRECISION.set(date, precision);
  return date;
}

/** How much of `date` is known: `day` unless it was made as a year or a month (`partialDate`). */
export function datePrecision(date: Date | null | undefined): DatePrecision {
  return (date && PRECISION.get(date)) || 'day';
}

/** `2024`, `2024-03`, or the day as `2024-03-14T00:00:00.000Z`: a date written as precisely as it is known. */
export function dateText(date: Date | null | undefined): string {
  if (!date || Number.isNaN(date.getTime())) return '';
  const precision = datePrecision(date);
  const iso = date.toISOString();
  return precision === 'year' ? iso.slice(0, 4) : precision === 'month' ? iso.slice(0, 7) : iso;
}

/**
 * The first and last day a date may be (`YYYY-MM-DD`): a year's or a month's first and last day, or the day twice.
 */
export function dateSpan(date: Date): { first: string; last: string } {
  const precision = datePrecision(date);
  const first = date.toISOString().slice(0, 10);
  if (precision === 'day') return { first, last: first };
  const end = precision === 'year'
    ? new Date(Date.UTC(date.getUTCFullYear(), 11, 31))
    : new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  return { first, last: end.toISOString().slice(0, 10) };
}

/**
 * A first-publication date after today is an issue still to come (Scopus's cover date 2027-12-01, Europe PMC's print
 * date 2027-01-01 for papers already out, 2026-12-12): not when the paper came out, so not known. A day of grace
 * covers the time zones.
 */
function notAhead(date: Date | null | undefined, now: number = Date.now()): Date | null {
  if (!date || Number.isNaN(date.getTime())) return null;
  return date.getTime() > now + 24 * 60 * 60 * 1000 ? null : date;
}

export interface Paper {
  // === 核心字段 ===
  /** 唯一标识符 (如 PMID, DOI) */
  paperId: string;
  
  /** 论文标题 */
  title: string;
  
  /** 作者列表 */
  authors: string[];
  
  /** 摘要 */
  abstract: string;
  
  /** DOI (数字对象标识符) */
  doi: string;
  
  /** 发布日期 */
  publishedDate: Date | null;
  
  /** PDF直接下载链接 */
  pdfUrl: string;
  
  /** 论文页面URL */
  url: string;
  
  /** 来源平台 (如 'pubmed', 'webofscience') */
  source: string;

  // === 可选字段 ===
  /** 最后更新日期 */
  updatedDate?: Date;
  
  /** 学科分类 */
  categories?: string[];
  
  /** 关键词 */
  keywords?: string[];
  
  /** 被引次数 */
  citationCount?: number;
  
  /** 参考文献ID/DOI列表 */
  references?: string[];
  
  /** 期刊/会议名称 */
  journal?: string;
  
  /** 卷号 */
  volume?: string;
  
  /** 期号 */
  issue?: string;
  
  /** 页码范围 */
  pages?: string;
  
  /** 年份 */
  year?: number;

  /** The types the source gave the record, as it named them (PubMed's publication types, OpenAlex's type, …). */
  publicationTypes?: string[];

  /** The kind of paper they make (`articleKind`): research, review, letter, news, correction, … or unknown. */
  articleType?: ArticleType;

  /** The kind is only a rough one (OpenAlex's "article" is also its news and its commentary). */
  articleTypeApproximate?: boolean;

  /** A preprint server's paper or a working paper (its kind is `other`). */
  preprint?: boolean;
  
  /** 平台特定的额外元数据 */
  extra?: Record<string, any>;
}

/**
 * Paper工厂类，用于创建和验证Paper对象
 */
export class PaperFactory {
  /**
   * 创建Paper对象
   */
  static create(data: Partial<Paper> & Required<Pick<Paper, 'paperId' | 'title' | 'source'>>): Paper {
    const publicationTypes = (data.publicationTypes || []).map(type => String(type || '').trim()).filter(Boolean);
    return {
      paperId: data.paperId,
      // Titles as plain text, for every source: tags and entities (`<sup>18</sup>F`, `&quot;`) came through from
      // PubMed, Europe PMC, DOAJ, OSTI, ERIC and Crossref deposits (2026-12-12).
      title: plainText(data.title || ''),
      authors: data.authors || [],
      abstract: data.abstract || '',
      doi: data.doi || '',
      publishedDate: notAhead(data.publishedDate),
      pdfUrl: data.pdfUrl || '',
      url: data.url || '',
      source: data.source,
      updatedDate: data.updatedDate,
      categories: data.categories || [],
      keywords: data.keywords || [],
      citationCount: data.citationCount || 0,
      references: data.references || [],
      journal: data.journal,
      volume: data.volume,
      issue: data.issue,
      pages: data.pages,
      year: data.year,
      publicationTypes,
      ...PaperFactory.kindOf(publicationTypes, data.source),
      extra: data.extra || {}
    };
  }

  /** The kind of paper its source's types make (`articleKind`), as a paper's fields. */
  static kindOf(types: string[] | undefined, source: string): Pick<Paper, 'articleType' | 'articleTypeApproximate' | 'preprint'> {
    const kind = articleKind(types, source);
    return { articleType: kind.type, ...(kind.approximate ? { articleTypeApproximate: true } : {}),
      ...(kind.preprint ? { preprint: true } : {}) };
  }

  /**
   * 将Paper对象转换为字典格式（用于序列化）
   */
  static toDict(paper: Paper): Record<string, any> {
    return {
      paper_id: paper.paperId,
      title: paper.title,
      authors: paper.authors.join('; '),
      abstract: paper.abstract,
      doi: paper.doi,
      published_date: dateText(paper.publishedDate),
      pdf_url: paper.pdfUrl,
      url: paper.url,
      source: paper.source,
      updated_date: paper.updatedDate?.toISOString() || '',
      categories: paper.categories?.join('; ') || '',
      keywords: paper.keywords?.join('; ') || '',
      citation_count: paper.citationCount || 0,
      references: paper.references?.join('; ') || '',
      journal: paper.journal || '',
      volume: paper.volume || '',
      issue: paper.issue || '',
      pages: paper.pages || '',
      year: paper.year || null,
      article_type: paper.articleType || 'unknown',
      ...(paper.articleTypeApproximate ? { article_type_approximate: true } : {}),
      ...(paper.preprint ? { preprint: true } : {}),
      publication_types: paper.publicationTypes?.join('; ') || '',
      extra: JSON.stringify(paper.extra || {})
    };
  }

  /**
   * 验证Paper对象是否有效
   */
  static validate(paper: Paper): boolean {
    return !!(paper.paperId && paper.title && paper.source);
  }
}