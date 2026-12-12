/**
 * CNKI (中国知网) through the desktop extension's backend (school/paper_search_school/cnki.py): its search
 * (school_cnki_search) and its articles, named the way that search names them, ``cnki:<export id>``.
 * An article without a DOI has no other name: the backend finds it on CNKI by its title, so a download
 * of one always carries the title (and its DOI when it has one).
 */
import type { SchoolReadiness } from "./types.js";
import { type ArticleType } from "../../models/articleType.js";
export declare function isCnkiId(value: unknown): value is string;
/** The search page's fields, by CNKI's codes (主题, 篇关摘, 关键词, 篇名, 全文, 作者, 作者单位, 摘要, 文献来源, DOI). */
export declare const CNKI_FIELDS: readonly ["SU", "TKA", "KY", "TI", "FT", "AU", "AF", "AB", "LY", "DOI"];
export type CnkiField = (typeof CNKI_FIELDS)[number];
/** The kinds of CNKI's literature a search can keep to (its results' tabs): all (CNKI's 总库, the default), journal
 * 学术期刊, thesis 学位论文 (博士 and 硕士), conference 会议, newspaper 报纸. */
export declare const CNKI_TYPES: readonly ["all", "journal", "thesis", "conference", "newspaper"];
export type CnkiType = (typeof CNKI_TYPES)[number];
/** Results pages of 20 a search reads at most. */
export declare const CNKI_MAX_PAGES = 5;
/** A combined search's fields (CNKI's 专业检索): the search page's, and 基金, 通讯作者, 第一作者. */
export declare const CNKI_CONDITION_FIELDS: readonly ["SU", "TKA", "KY", "TI", "FT", "AU", "AF", "AB", "LY", "DOI", "FU", "RP", "FI"];
export type CnkiConditionField = (typeof CNKI_CONDITION_FIELDS)[number];
/** How a condition joins those before it, in order. */
export declare const CNKI_OPERATORS: readonly ["AND", "OR", "NOT"];
/** The thesis tab's own tabs: 博士, 硕士. */
export declare const CNKI_DEGREES: readonly ["doctoral", "master"];
export type CnkiDegree = (typeof CNKI_DEGREES)[number];
/** At most this many conditions, and values in one. */
export declare const CNKI_MAX_CONDITIONS = 10;
/** One condition: a field and its values, any one of which matches; ``op`` joins it to those before it (AND by default). */
export interface CnkiCondition {
    field: CnkiConditionField;
    values: string[];
    op?: (typeof CNKI_OPERATORS)[number];
}
export interface CnkiSearchRequest {
    /** Search words in ``field``; with conditions, the first condition. */
    query?: string;
    field?: CnkiField;
    type?: CnkiType;
    pages?: number;
    /** A combined search (school_cnki_search's conditions, on CNKI's 专业检索 page). */
    conditions?: CnkiCondition[];
    yearFrom?: number;
    yearTo?: number;
    degree?: CnkiDegree;
    diagnosticsDir?: string;
    signal?: AbortSignal;
}
/** One result, as the backend reads it from the results page and the export API. Every field is page text. */
export interface CnkiRecord {
    id: string;
    title: string;
    /** Its kind of paper from CNKI's 来源库 (articleKind: 报纸 news, 学位论文 and 会议 other, 期刊 unknown). */
    article_type?: ArticleType;
    authors?: string[];
    source?: string;
    date?: string;
    cited?: string;
    downloads?: string;
    doi?: string;
    journal?: string;
    issn?: string;
    year?: string;
    volume?: string;
    issue?: string;
    pages?: string;
    published?: string;
    keywords?: string[];
    abstract?: string;
    affiliations?: string;
    reference?: string;
    database?: string;
}
export type CnkiSearchOutcome = {
    kind: "results";
    site: "cn";
    query: string;
    field: string;
    type: CnkiType;
    expression?: string;
    years?: [number, number];
    degree?: CnkiDegree;
    total?: number;
    results: CnkiRecord[];
}
/** The search did not end: a verification not passed (cnki_verification_repeated), CNKI's overseas site
 * (cnki_overseas_site: a proxy's global mode; PaperSearch uses the mainland site only), neither Google Chrome nor
 * Microsoft Edge (browser_missing), the results never shown… */
 | {
    kind: "failed";
    reason: string;
    events?: string[];
}
/** The installed extension has no CNKI search: it needs updating. */
 | {
    kind: "update_needed";
} | {
    kind: "backend_unavailable";
    readiness: SchoolReadiness;
};
/**
 * The backend tool's answer (school_cnki_search's MCP result) as a search outcome. When the tool raised, its own
 * words go to the AI in ``events`` (a browser that would not start…), not a bare code (2026-12-07).
 */
export declare function cnkiToolOutcome(result: unknown): CnkiSearchOutcome;
/** The backend's answer as a search outcome: only the fields above, strings of bounded length. */
export declare function cnkiSearchOutcome(payload: unknown): CnkiSearchOutcome;
//# sourceMappingURL=cnki.d.ts.map