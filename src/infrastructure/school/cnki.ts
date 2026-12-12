/**
 * CNKI (中国知网) through the desktop extension's backend (school/paper_search_school/cnki.py): its search
 * (school_cnki_search) and its articles, named the way that search names them, ``cnki:<export id>``.
 * An article without a DOI has no other name: the backend finds it on CNKI by its title, so a download
 * of one always carries the title (and its DOI when it has one).
 */
import type { SchoolReadiness } from "./types.js";
import { articleKind, type ArticleType } from "../../models/articleType.js";

/** The search's id of a CNKI article: the export id of its row, the same on CNKI's sites and for every reader. */
const CNKI_ID = /^cnki:[A-Za-z0-9_\-!]{16,400}$/;

export function isCnkiId(value: unknown): value is string {
  return typeof value === "string" && CNKI_ID.test(value.trim());
}

/** The search page's fields, by CNKI's codes (主题, 篇关摘, 关键词, 篇名, 全文, 作者, 作者单位, 摘要, 文献来源, DOI). */
export const CNKI_FIELDS = ["SU", "TKA", "KY", "TI", "FT", "AU", "AF", "AB", "LY", "DOI"] as const;
export type CnkiField = (typeof CNKI_FIELDS)[number];
/** The kinds of CNKI's literature a search can keep to (its results' tabs): all (CNKI's 总库, the default), journal
 * 学术期刊, thesis 学位论文 (博士 and 硕士), conference 会议, newspaper 报纸. */
export const CNKI_TYPES = ["all", "journal", "thesis", "conference", "newspaper"] as const;
export type CnkiType = (typeof CNKI_TYPES)[number];
/** Results pages of 20 a search reads at most. */
export const CNKI_MAX_PAGES = 5;
/** A combined search's fields (CNKI's 专业检索): the search page's, and 基金, 通讯作者, 第一作者. */
export const CNKI_CONDITION_FIELDS = [...CNKI_FIELDS, "FU", "RP", "FI"] as const;
export type CnkiConditionField = (typeof CNKI_CONDITION_FIELDS)[number];
/** How a condition joins those before it, in order. */
export const CNKI_OPERATORS = ["AND", "OR", "NOT"] as const;
/** The thesis tab's own tabs: 博士, 硕士. */
export const CNKI_DEGREES = ["doctoral", "master"] as const;
export type CnkiDegree = (typeof CNKI_DEGREES)[number];
/** At most this many conditions, and values in one. */
export const CNKI_MAX_CONDITIONS = 10;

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

export type CnkiSearchOutcome =
  | { kind: "results"; site: "cn"; query: string; field: string; type: CnkiType; expression?: string;
      years?: [number, number]; degree?: CnkiDegree; total?: number; results: CnkiRecord[] }
  /** The search did not end: a verification not passed (cnki_verification_repeated), CNKI's overseas site
   * (cnki_overseas_site: a proxy's global mode; PaperSearch uses the mainland site only), neither Google Chrome nor
   * Microsoft Edge (browser_missing), the results never shown… */
  | { kind: "failed"; reason: string; events?: string[] }
  /** The installed extension has no CNKI search: it needs updating. */
  | { kind: "update_needed" }
  | { kind: "backend_unavailable"; readiness: SchoolReadiness };

const TEXT_FIELDS = ["source", "date", "cited", "downloads", "doi", "journal", "issn", "year", "volume", "issue", "pages",
  "published", "abstract", "affiliations", "reference", "database"] as const;

/**
 * The backend tool's answer (school_cnki_search's MCP result) as a search outcome. When the tool raised, its own
 * words go to the AI in ``events`` (a browser that would not start…), not a bare code (2026-12-07).
 */
export function cnkiToolOutcome(result: unknown): CnkiSearchOutcome {
  const content = (result as { content?: unknown })?.content;
  const block = Array.isArray(content) && content.length === 1 ? content[0] as { type?: unknown; text?: unknown } : undefined;
  const text = block?.type === "text" && typeof block.text === "string" ? block.text : undefined;
  if ((result as { isError?: unknown })?.isError === true) {
    const said = text?.trim().slice(0, 200);
    return { kind: "failed", reason: "cnki_search_failed", ...(said ? { events: [said] } : {}) };
  }
  if (text === undefined) return { kind: "failed", reason: "invalid_search_result" };
  return cnkiSearchOutcome(JSON.parse(text));
}

/** The backend's answer as a search outcome: only the fields above, strings of bounded length. */
export function cnkiSearchOutcome(payload: unknown): CnkiSearchOutcome {
  const answer = (payload ?? {}) as Record<string, unknown>;
  if (answer.success !== true) {
    const reason = typeof answer.reason === "string" && /^[A-Za-z0-9_:. -]{1,120}$/.test(answer.reason) ? answer.reason : "cnki_search_failed";
    const events = Array.isArray(answer.events) ? answer.events.filter((e): e is string => typeof e === "string").map((e) => e.slice(0, 200)) : [];
    return { kind: "failed", reason, ...(events.length ? { events } : {}) };
  }
  const text = (value: unknown, limit = 2_000) => (typeof value === "string" ? value.trim().slice(0, limit) : "");
  const list = (value: unknown) => (Array.isArray(value) ? value.map((v) => text(v, 200)).filter(Boolean).slice(0, 60) : []);
  const results: CnkiRecord[] = [];
  for (const raw of Array.isArray(answer.results) ? answer.results : []) {
    const row = (raw ?? {}) as Record<string, unknown>;
    const id = text(row.id, 420);
    const title = text(row.title, 500);
    if (!isCnkiId(id) || !title) continue;
    const record: CnkiRecord = { id, title };
    const authors = list(row.authors);
    if (authors.length) record.authors = authors;
    const keywords = list(row.keywords);
    if (keywords.length) record.keywords = keywords;
    for (const field of TEXT_FIELDS) {
      const value = text(row[field], field === "abstract" ? 6_000 : 1_000);
      if (value) record[field] = value;
    }
    record.article_type = articleKind([record.database ?? ""], "cnki").type;
    results.push(record);
  }
  const total = typeof answer.total === "number" && Number.isSafeInteger(answer.total) ? answer.total : undefined;
  const expression = text(answer.expression, 1_200);
  const years = Array.isArray(answer.years) && answer.years.length === 2 && answer.years.every((y) => Number.isSafeInteger(y))
    ? answer.years as [number, number] : undefined;
  const degree = (CNKI_DEGREES as readonly string[]).includes(String(answer.degree)) ? answer.degree as CnkiDegree : undefined;
  return {
    kind: "results",
    site: "cn",
    query: text(answer.query, 200),
    field: text(answer.field, 8) || "SU",
    type: (CNKI_TYPES as readonly string[]).includes(String(answer.kind)) ? answer.kind as CnkiType : "all",
    ...(expression ? { expression } : {}),
    ...(years ? { years } : {}),
    ...(degree ? { degree } : {}),
    ...(total !== undefined ? { total } : {}),
    results,
  };
}
