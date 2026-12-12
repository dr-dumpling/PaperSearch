/**
 * 统一的学术论文数据模型
 * 支持多个学术平台的标准化数据格式
 */
import { type ArticleType } from './articleType.js';
/** How much of a date the source gave: a year, a month, or the day. */
export type DatePrecision = 'year' | 'month' | 'day';
/**
 * A date as precise as the source gave it: `partialDate(2024)` stands for the year 2024 (held as its first day and
 * marked so), `partialDate(2024, 3)` for March 2024, with a day for that day (midnight UTC). A year or a month is never
 * shown or filtered as if it were its first day: EconBiz, ERIC and SSRN papers known only by year showed as published
 * on the 1st of January, and a date window kept or left them out by that day (2026-12-12).
 */
export declare function partialDate(year: number, month?: number, day?: number): Date | null;
/** Mark `date` as standing for its whole year or month (it is that period's first day). */
export declare function withPrecision(date: Date, precision: DatePrecision): Date;
/** How much of `date` is known: `day` unless it was made as a year or a month (`partialDate`). */
export declare function datePrecision(date: Date | null | undefined): DatePrecision;
/** `2024`, `2024-03`, or the day as `2024-03-14T00:00:00.000Z`: a date written as precisely as it is known. */
export declare function dateText(date: Date | null | undefined): string;
/**
 * The first and last day a date may be (`YYYY-MM-DD`): a year's or a month's first and last day, or the day twice.
 */
export declare function dateSpan(date: Date): {
    first: string;
    last: string;
};
export interface Paper {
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
export declare class PaperFactory {
    /**
     * 创建Paper对象
     */
    static create(data: Partial<Paper> & Required<Pick<Paper, 'paperId' | 'title' | 'source'>>): Paper;
    /** The kind of paper its source's types make (`articleKind`), as a paper's fields. */
    static kindOf(types: string[] | undefined, source: string): Pick<Paper, 'articleType' | 'articleTypeApproximate' | 'preprint'>;
    /**
     * 将Paper对象转换为字典格式（用于序列化）
     */
    static toDict(paper: Paper): Record<string, any>;
    /**
     * 验证Paper对象是否有效
     */
    static validate(paper: Paper): boolean;
}
//# sourceMappingURL=Paper.d.ts.map