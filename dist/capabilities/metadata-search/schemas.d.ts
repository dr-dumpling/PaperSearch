import { z } from 'zod';
export declare const SortBySchema: z.ZodEnum<["relevance", "date", "citations"]>;
export declare const SortOrderSchema: z.ZodEnum<["asc", "desc"]>;
/**
 * The date window of every search tool, search_papers and each source's own (search_pubmed …): `from`, `to`, days
 * `YYYY-MM-DD`, either alone; kept to by `PaperSource.inDateWindow` (handler.ts `searchInWindow`).
 */
export declare const DATE_WINDOW: {
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
};
/** A window that ends before it starts is refused. */
export declare function assertDateWindow(value: {
    from?: string;
    to?: string;
}, ctx: z.RefinementCtx): void;
/**
 * A search needs words, or a journal or an author whose papers it lists (2026-12-12: an AI made up a word to list a
 * journal's month, and the word narrowed it).
 */
export declare function assertWordsOrScope(value: {
    query?: string;
    author?: string;
    journal?: string;
    venue?: string;
}, ctx: z.RefinementCtx): void;
/** Search words; "" (or none) with a journal or an author lists their papers. */
export declare const QUERY_OR_SCOPE: z.ZodDefault<z.ZodOptional<z.ZodString>>;
export declare const SearchPapersSchema: z.ZodEffects<z.ZodObject<{
    author: z.ZodOptional<z.ZodString>;
    journal: z.ZodOptional<z.ZodString>;
    category: z.ZodOptional<z.ZodString>;
    days: z.ZodOptional<z.ZodNumber>;
    fetchDetails: z.ZodOptional<z.ZodBoolean>;
    fieldsOfStudy: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    sortBy: z.ZodDefault<z.ZodOptional<z.ZodEnum<["relevance", "date", "citations"]>>>;
    sortOrder: z.ZodDefault<z.ZodOptional<z.ZodEnum<["asc", "desc"]>>>;
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    platform: z.ZodDefault<z.ZodOptional<z.ZodUnion<[z.ZodEffects<z.ZodString, string, string>, z.ZodLiteral<"all">]>>>;
    sources: z.ZodOptional<z.ZodString>;
    maxResults: z.ZodOptional<z.ZodNumber>;
    year: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    platform: string;
    query: string;
    sortBy: "date" | "relevance" | "citations";
    sortOrder: "asc" | "desc";
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    category?: string | undefined;
    days?: number | undefined;
    fetchDetails?: boolean | undefined;
    fieldsOfStudy?: string[] | undefined;
    from?: string | undefined;
    to?: string | undefined;
    sources?: string | undefined;
}, {
    platform?: string | undefined;
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    category?: string | undefined;
    sortBy?: "date" | "relevance" | "citations" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    days?: number | undefined;
    fetchDetails?: boolean | undefined;
    fieldsOfStudy?: string[] | undefined;
    from?: string | undefined;
    to?: string | undefined;
    sources?: string | undefined;
}>, {
    platform: string;
    query: string;
    sortBy: "date" | "relevance" | "citations";
    sortOrder: "asc" | "desc";
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    category?: string | undefined;
    days?: number | undefined;
    fetchDetails?: boolean | undefined;
    fieldsOfStudy?: string[] | undefined;
    from?: string | undefined;
    to?: string | undefined;
    sources?: string | undefined;
}, {
    platform?: string | undefined;
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    category?: string | undefined;
    sortBy?: "date" | "relevance" | "citations" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    days?: number | undefined;
    fetchDetails?: boolean | undefined;
    fieldsOfStudy?: string[] | undefined;
    from?: string | undefined;
    to?: string | undefined;
    sources?: string | undefined;
}>;
export declare const GetPaperByDoiSchema: z.ZodEffects<z.ZodObject<{
    doi: z.ZodOptional<z.ZodString>;
    dois: z.ZodOptional<z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], unknown>>;
    platform: z.ZodDefault<z.ZodOptional<z.ZodEnum<["arxiv", "webofscience", "pubmed", "crossref", "openalex", "unpaywall", "pmc", "europepmc", "core", "all", "auto"]>>>;
}, "strip", z.ZodTypeAny, {
    platform: "openalex" | "crossref" | "unpaywall" | "webofscience" | "core" | "arxiv" | "all" | "europepmc" | "pmc" | "pubmed" | "auto";
    doi?: string | undefined;
    dois?: string[] | undefined;
}, {
    platform?: "openalex" | "crossref" | "unpaywall" | "webofscience" | "core" | "arxiv" | "all" | "europepmc" | "pmc" | "pubmed" | "auto" | undefined;
    doi?: string | undefined;
    dois?: unknown;
}>, {
    platform: "openalex" | "crossref" | "unpaywall" | "webofscience" | "core" | "arxiv" | "all" | "europepmc" | "pmc" | "pubmed" | "auto";
    doi?: string | undefined;
    dois?: string[] | undefined;
}, {
    platform?: "openalex" | "crossref" | "unpaywall" | "webofscience" | "core" | "arxiv" | "all" | "europepmc" | "pmc" | "pubmed" | "auto" | undefined;
    doi?: string | undefined;
    dois?: unknown;
}>;
//# sourceMappingURL=schemas.d.ts.map