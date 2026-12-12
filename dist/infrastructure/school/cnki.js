import { articleKind } from "../../models/articleType.js";
/** The search's id of a CNKI article: the export id of its row, the same on CNKI's sites and for every reader. */
const CNKI_ID = /^cnki:[A-Za-z0-9_\-!]{16,400}$/;
export function isCnkiId(value) {
    return typeof value === "string" && CNKI_ID.test(value.trim());
}
/** The search page's fields, by CNKI's codes (主题, 篇关摘, 关键词, 篇名, 全文, 作者, 作者单位, 摘要, 文献来源, DOI). */
export const CNKI_FIELDS = ["SU", "TKA", "KY", "TI", "FT", "AU", "AF", "AB", "LY", "DOI"];
/** The kinds of CNKI's literature a search can keep to (its results' tabs): all (CNKI's 总库, the default), journal
 * 学术期刊, thesis 学位论文 (博士 and 硕士), conference 会议, newspaper 报纸. */
export const CNKI_TYPES = ["all", "journal", "thesis", "conference", "newspaper"];
/** Results pages of 20 a search reads at most. */
export const CNKI_MAX_PAGES = 5;
/** A combined search's fields (CNKI's 专业检索): the search page's, and 基金, 通讯作者, 第一作者. */
export const CNKI_CONDITION_FIELDS = [...CNKI_FIELDS, "FU", "RP", "FI"];
/** How a condition joins those before it, in order. */
export const CNKI_OPERATORS = ["AND", "OR", "NOT"];
/** The thesis tab's own tabs: 博士, 硕士. */
export const CNKI_DEGREES = ["doctoral", "master"];
/** At most this many conditions, and values in one. */
export const CNKI_MAX_CONDITIONS = 10;
const TEXT_FIELDS = ["source", "date", "cited", "downloads", "doi", "journal", "issn", "year", "volume", "issue", "pages",
    "published", "abstract", "affiliations", "reference", "database"];
/**
 * The backend tool's answer (school_cnki_search's MCP result) as a search outcome. When the tool raised, its own
 * words go to the AI in ``events`` (a browser that would not start…), not a bare code (2026-12-07).
 */
export function cnkiToolOutcome(result) {
    const content = result?.content;
    const block = Array.isArray(content) && content.length === 1 ? content[0] : undefined;
    const text = block?.type === "text" && typeof block.text === "string" ? block.text : undefined;
    if (result?.isError === true) {
        const said = text?.trim().slice(0, 200);
        return { kind: "failed", reason: "cnki_search_failed", ...(said ? { events: [said] } : {}) };
    }
    if (text === undefined)
        return { kind: "failed", reason: "invalid_search_result" };
    return cnkiSearchOutcome(JSON.parse(text));
}
/** The backend's answer as a search outcome: only the fields above, strings of bounded length. */
export function cnkiSearchOutcome(payload) {
    const answer = (payload ?? {});
    if (answer.success !== true) {
        const reason = typeof answer.reason === "string" && /^[A-Za-z0-9_:. -]{1,120}$/.test(answer.reason) ? answer.reason : "cnki_search_failed";
        const events = Array.isArray(answer.events) ? answer.events.filter((e) => typeof e === "string").map((e) => e.slice(0, 200)) : [];
        return { kind: "failed", reason, ...(events.length ? { events } : {}) };
    }
    const text = (value, limit = 2_000) => (typeof value === "string" ? value.trim().slice(0, limit) : "");
    const list = (value) => (Array.isArray(value) ? value.map((v) => text(v, 200)).filter(Boolean).slice(0, 60) : []);
    const results = [];
    for (const raw of Array.isArray(answer.results) ? answer.results : []) {
        const row = (raw ?? {});
        const id = text(row.id, 420);
        const title = text(row.title, 500);
        if (!isCnkiId(id) || !title)
            continue;
        const record = { id, title };
        const authors = list(row.authors);
        if (authors.length)
            record.authors = authors;
        const keywords = list(row.keywords);
        if (keywords.length)
            record.keywords = keywords;
        for (const field of TEXT_FIELDS) {
            const value = text(row[field], field === "abstract" ? 6_000 : 1_000);
            if (value)
                record[field] = value;
        }
        record.article_type = articleKind([record.database ?? ""], "cnki").type;
        results.push(record);
    }
    const total = typeof answer.total === "number" && Number.isSafeInteger(answer.total) ? answer.total : undefined;
    const expression = text(answer.expression, 1_200);
    const years = Array.isArray(answer.years) && answer.years.length === 2 && answer.years.every((y) => Number.isSafeInteger(y))
        ? answer.years : undefined;
    const degree = CNKI_DEGREES.includes(String(answer.degree)) ? answer.degree : undefined;
    return {
        kind: "results",
        site: "cn",
        query: text(answer.query, 200),
        field: text(answer.field, 8) || "SU",
        type: CNKI_TYPES.includes(String(answer.kind)) ? answer.kind : "all",
        ...(expression ? { expression } : {}),
        ...(years ? { years } : {}),
        ...(degree ? { degree } : {}),
        ...(total !== undefined ? { total } : {}),
        results,
    };
}
//# sourceMappingURL=cnki.js.map