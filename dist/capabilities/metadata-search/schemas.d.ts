import { z } from 'zod';
export declare const SortBySchema: z.ZodEnum<["relevance", "date", "citations"]>;
export declare const SortOrderSchema: z.ZodEnum<["asc", "desc"]>;
export declare const SearchPapersSchema: z.ZodEffects<z.ZodObject<{
    query: z.ZodString;
    platform: z.ZodDefault<z.ZodOptional<z.ZodUnion<[z.ZodEffects<z.ZodString, string, string>, z.ZodLiteral<"all">]>>>;
    sources: z.ZodOptional<z.ZodString>;
    maxResults: z.ZodDefault<z.ZodOptional<z.ZodNumber>>;
    year: z.ZodOptional<z.ZodString>;
    author: z.ZodOptional<z.ZodString>;
    journal: z.ZodOptional<z.ZodString>;
    category: z.ZodOptional<z.ZodString>;
    days: z.ZodOptional<z.ZodNumber>;
    fetchDetails: z.ZodOptional<z.ZodBoolean>;
    fieldsOfStudy: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    sortBy: z.ZodDefault<z.ZodOptional<z.ZodEnum<["relevance", "date", "citations"]>>>;
    sortOrder: z.ZodDefault<z.ZodOptional<z.ZodEnum<["asc", "desc"]>>>;
}, "strip", z.ZodTypeAny, {
    platform: string;
    query: string;
    maxResults: number;
    sortBy: "date" | "relevance" | "citations";
    sortOrder: "asc" | "desc";
    journal?: string | undefined;
    year?: string | undefined;
    author?: string | undefined;
    category?: string | undefined;
    days?: number | undefined;
    fetchDetails?: boolean | undefined;
    fieldsOfStudy?: string[] | undefined;
    sources?: string | undefined;
}, {
    query: string;
    platform?: string | undefined;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    category?: string | undefined;
    sortBy?: "date" | "relevance" | "citations" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    days?: number | undefined;
    fetchDetails?: boolean | undefined;
    fieldsOfStudy?: string[] | undefined;
    sources?: string | undefined;
}>, {
    platform: string;
    query: string;
    maxResults: number;
    sortBy: "date" | "relevance" | "citations";
    sortOrder: "asc" | "desc";
    journal?: string | undefined;
    year?: string | undefined;
    author?: string | undefined;
    category?: string | undefined;
    days?: number | undefined;
    fetchDetails?: boolean | undefined;
    fieldsOfStudy?: string[] | undefined;
    sources?: string | undefined;
}, {
    query: string;
    platform?: string | undefined;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    category?: string | undefined;
    sortBy?: "date" | "relevance" | "citations" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    days?: number | undefined;
    fetchDetails?: boolean | undefined;
    fieldsOfStudy?: string[] | undefined;
    sources?: string | undefined;
}>;
export declare const GetPaperByDoiSchema: z.ZodEffects<z.ZodObject<{
    doi: z.ZodOptional<z.ZodString>;
    dois: z.ZodOptional<z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], unknown>>;
    platform: z.ZodDefault<z.ZodOptional<z.ZodEnum<["arxiv", "webofscience", "pubmed", "crossref", "openalex", "unpaywall", "pmc", "europepmc", "core", "all", "auto"]>>>;
}, "strip", z.ZodTypeAny, {
    platform: "all" | "arxiv" | "europepmc" | "core" | "crossref" | "openalex" | "pmc" | "pubmed" | "unpaywall" | "webofscience" | "auto";
    doi?: string | undefined;
    dois?: string[] | undefined;
}, {
    platform?: "all" | "arxiv" | "europepmc" | "core" | "crossref" | "openalex" | "pmc" | "pubmed" | "unpaywall" | "webofscience" | "auto" | undefined;
    doi?: string | undefined;
    dois?: unknown;
}>, {
    platform: "all" | "arxiv" | "europepmc" | "core" | "crossref" | "openalex" | "pmc" | "pubmed" | "unpaywall" | "webofscience" | "auto";
    doi?: string | undefined;
    dois?: string[] | undefined;
}, {
    platform?: "all" | "arxiv" | "europepmc" | "core" | "crossref" | "openalex" | "pmc" | "pubmed" | "unpaywall" | "webofscience" | "auto" | undefined;
    doi?: string | undefined;
    dois?: unknown;
}>;
//# sourceMappingURL=schemas.d.ts.map