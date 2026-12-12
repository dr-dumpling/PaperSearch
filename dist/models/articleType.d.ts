/**
 * One kind of paper for each record (`article_type`), from the types its source gave (`publication_types`), for every
 * search source, in this one place: the searchers hand on their source's own values untouched. A journal listed by
 * PubMed for a week was 42 news items, 6 errata, a review and 31 papers, with nothing in the results to tell them apart
 * (Nature, 2026-12-12); the user then chose which kinds a journal's download keeps by default (references/cli-contract.md).
 * The same kinds name a publisher's page found to have no PDF (`pageKind`: "网站没有 PDF（新闻）").
 */
export type ArticleType = 'research' | 'case_report' | 'review' | 'guideline' | 'letter' | 'editorial' | 'news' | 'correction' | 'retracted' | 'other' | 'unknown';
export declare const ARTICLE_TYPES: readonly ["research", "case_report", "review", "guideline", "letter", "editorial", "news", "correction", "retracted", "other", "unknown"];
/**
 * The kind a record's types make; `approximate`: only a rough one (OpenAlex's "article", a database's "Journal Articles",
 * which are also its news and its commentary); `preprint`: a preprint server's paper or a working paper (`other`).
 */
export interface ArticleKind {
    type: ArticleType;
    approximate?: boolean;
    preprint?: boolean;
}
type Kind = Exclude<ArticleType, 'unknown'>;
/**
 * The kind `types` make, as `source` names them: each source's own table (`TABLES`), else PubMed's and Europe PMC's
 * (`MEDICAL`). A preprint server's paper is `other` (`preprint`). Unknown when the source gives no type, or none that
 * tells (Crossref's journal-article, CNKI's 期刊, PubMed Central, DOAJ, ScienceDirect, Google Scholar).
 */
export declare function articleKind(types: readonly string[] | undefined, source: string): ArticleKind;
/** Each kind in a few words, for a paper's reason ("网站没有 PDF（新闻）"); the window's languages have them all. */
export declare const KIND_LABELS: Readonly<Record<Kind | 'video', string>>;
/**
 * The kind a publisher's page names itself, from its own types ("Nature Video; VideoObject"): `label` its few words,
 * 视频 for a video; undefined when none tells.
 */
export declare function pageKind(raw: string | undefined): {
    type: Kind;
    label: string;
} | undefined;
/**
 * The kind a paper without a PDF is said with: its page's own types (`pageKind`), else the kind of paper the search
 * results gave it (a batch item's article_type); undefined when neither tells.
 */
export declare function noPdfKind(pageTypes?: string, given?: string): {
    label: string;
} | undefined;
/** A paper without a PDF, in a few words with its kind when known: "网站没有 PDF（新闻）"; the reason alone otherwise. */
export declare function withKind(reason: string, kind: {
    label: string;
} | undefined): string;
/** The reason without the kind `withKind` put after it, for counting reasons together ("网站没有 PDF 42"). */
export declare function withoutKind(reason: string): string;
export {};
//# sourceMappingURL=articleType.d.ts.map