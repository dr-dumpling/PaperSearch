/** The arguments of each search source's own tool (search_arxiv …) and of the generic ones (search_dblp …). */
import { z } from 'zod';
export declare const SearchArxivSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    maxResults: z.ZodOptional<z.ZodNumber>;
    category: z.ZodOptional<z.ZodString>;
    author: z.ZodOptional<z.ZodString>;
    year: z.ZodOptional<z.ZodString>;
    sortBy: z.ZodOptional<z.ZodEnum<["relevance", "date", "citations"]>>;
    sortOrder: z.ZodOptional<z.ZodEnum<["asc", "desc"]>>;
}, "strip", z.ZodTypeAny, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    category?: string | undefined;
    sortBy?: "date" | "relevance" | "citations" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    category?: string | undefined;
    sortBy?: "date" | "relevance" | "citations" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    category?: string | undefined;
    sortBy?: "date" | "relevance" | "citations" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    category?: string | undefined;
    sortBy?: "date" | "relevance" | "citations" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchWebOfScienceSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    maxResults: z.ZodOptional<z.ZodNumber>;
    year: z.ZodOptional<z.ZodString>;
    author: z.ZodOptional<z.ZodString>;
    journal: z.ZodOptional<z.ZodString>;
    sortBy: z.ZodOptional<z.ZodEnum<["relevance", "date", "citations", "title", "author", "journal"]>>;
    sortOrder: z.ZodOptional<z.ZodEnum<["asc", "desc"]>>;
}, "strip", z.ZodTypeAny, {
    query: string;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    sortBy?: "journal" | "date" | "title" | "relevance" | "citations" | "author" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    sortBy?: "journal" | "date" | "title" | "relevance" | "citations" | "author" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    sortBy?: "journal" | "date" | "title" | "relevance" | "citations" | "author" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    sortBy?: "journal" | "date" | "title" | "relevance" | "citations" | "author" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchPubMedSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    maxResults: z.ZodOptional<z.ZodNumber>;
    year: z.ZodOptional<z.ZodString>;
    author: z.ZodOptional<z.ZodString>;
    journal: z.ZodOptional<z.ZodString>;
    publicationType: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    sortBy: z.ZodOptional<z.ZodEnum<["relevance", "date"]>>;
}, "strip", z.ZodTypeAny, {
    query: string;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    sortBy?: "date" | "relevance" | undefined;
    publicationType?: string[] | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    sortBy?: "date" | "relevance" | undefined;
    publicationType?: string[] | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    sortBy?: "date" | "relevance" | undefined;
    publicationType?: string[] | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    sortBy?: "date" | "relevance" | undefined;
    publicationType?: string[] | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchBioRxivSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodString;
    maxResults: z.ZodOptional<z.ZodNumber>;
    days: z.ZodOptional<z.ZodNumber>;
    category: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    query: string;
    maxResults?: number | undefined;
    category?: string | undefined;
    days?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    maxResults?: number | undefined;
    category?: string | undefined;
    days?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    maxResults?: number | undefined;
    category?: string | undefined;
    days?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    maxResults?: number | undefined;
    category?: string | undefined;
    days?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchMedRxivSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodString;
    maxResults: z.ZodOptional<z.ZodNumber>;
    days: z.ZodOptional<z.ZodNumber>;
    category: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    query: string;
    maxResults?: number | undefined;
    category?: string | undefined;
    days?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    maxResults?: number | undefined;
    category?: string | undefined;
    days?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    maxResults?: number | undefined;
    category?: string | undefined;
    days?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    maxResults?: number | undefined;
    category?: string | undefined;
    days?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchSemanticScholarSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodString;
    maxResults: z.ZodOptional<z.ZodNumber>;
    year: z.ZodOptional<z.ZodString>;
    fieldsOfStudy: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
}, "strip", z.ZodTypeAny, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    fieldsOfStudy?: string[] | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    fieldsOfStudy?: string[] | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    fieldsOfStudy?: string[] | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    fieldsOfStudy?: string[] | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchIACRSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodString;
    maxResults: z.ZodOptional<z.ZodNumber>;
    fetchDetails: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    query: string;
    maxResults?: number | undefined;
    fetchDetails?: boolean | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    maxResults?: number | undefined;
    fetchDetails?: boolean | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    maxResults?: number | undefined;
    fetchDetails?: boolean | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    maxResults?: number | undefined;
    fetchDetails?: boolean | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchGoogleScholarSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    maxResults: z.ZodOptional<z.ZodNumber>;
    yearLow: z.ZodOptional<z.ZodNumber>;
    yearHigh: z.ZodOptional<z.ZodNumber>;
    author: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    query: string;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
    yearLow?: number | undefined;
    yearHigh?: number | undefined;
}, {
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
    yearLow?: number | undefined;
    yearHigh?: number | undefined;
}>, {
    query: string;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
    yearLow?: number | undefined;
    yearHigh?: number | undefined;
}, {
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
    yearLow?: number | undefined;
    yearHigh?: number | undefined;
}>;
export declare const SearchSciHubSchema: z.ZodObject<{
    doiOrUrl: z.ZodString;
    downloadPdf: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    savePath: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    doiOrUrl: string;
    downloadPdf: boolean;
    savePath?: string | undefined;
}, {
    doiOrUrl: string;
    savePath?: string | undefined;
    downloadPdf?: boolean | undefined;
}>;
export declare const CheckSciHubMirrorsSchema: z.ZodObject<{
    forceCheck: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
}, "strip", z.ZodTypeAny, {
    forceCheck: boolean;
}, {
    forceCheck?: boolean | undefined;
}>;
export declare const SearchScienceDirectSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    maxResults: z.ZodOptional<z.ZodNumber>;
    year: z.ZodOptional<z.ZodString>;
    author: z.ZodOptional<z.ZodString>;
    journal: z.ZodOptional<z.ZodString>;
    openAccess: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    query: string;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    openAccess?: boolean | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    openAccess?: boolean | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    openAccess?: boolean | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    openAccess?: boolean | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchSpringerSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    maxResults: z.ZodOptional<z.ZodNumber>;
    year: z.ZodOptional<z.ZodString>;
    author: z.ZodOptional<z.ZodString>;
    journal: z.ZodOptional<z.ZodString>;
    subject: z.ZodOptional<z.ZodString>;
    openAccess: z.ZodOptional<z.ZodBoolean>;
    type: z.ZodOptional<z.ZodEnum<["Journal", "Book", "Chapter"]>>;
}, "strip", z.ZodTypeAny, {
    query: string;
    type?: "Journal" | "Book" | "Chapter" | undefined;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    openAccess?: boolean | undefined;
    subject?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    type?: "Journal" | "Book" | "Chapter" | undefined;
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    openAccess?: boolean | undefined;
    subject?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    type?: "Journal" | "Book" | "Chapter" | undefined;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    openAccess?: boolean | undefined;
    subject?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    type?: "Journal" | "Book" | "Chapter" | undefined;
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    openAccess?: boolean | undefined;
    subject?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchScopusSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    maxResults: z.ZodOptional<z.ZodNumber>;
    year: z.ZodOptional<z.ZodString>;
    author: z.ZodOptional<z.ZodString>;
    journal: z.ZodOptional<z.ZodString>;
    affiliation: z.ZodOptional<z.ZodString>;
    subject: z.ZodOptional<z.ZodString>;
    openAccess: z.ZodOptional<z.ZodBoolean>;
    documentType: z.ZodOptional<z.ZodEnum<["ar", "cp", "re", "bk", "ch"]>>;
}, "strip", z.ZodTypeAny, {
    query: string;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    openAccess?: boolean | undefined;
    subject?: string | undefined;
    affiliation?: string | undefined;
    documentType?: "ar" | "cp" | "re" | "bk" | "ch" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    openAccess?: boolean | undefined;
    subject?: string | undefined;
    affiliation?: string | undefined;
    documentType?: "ar" | "cp" | "re" | "bk" | "ch" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    openAccess?: boolean | undefined;
    subject?: string | undefined;
    affiliation?: string | undefined;
    documentType?: "ar" | "cp" | "re" | "bk" | "ch" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    openAccess?: boolean | undefined;
    subject?: string | undefined;
    affiliation?: string | undefined;
    documentType?: "ar" | "cp" | "re" | "bk" | "ch" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchCrossrefSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    maxResults: z.ZodOptional<z.ZodNumber>;
    year: z.ZodOptional<z.ZodString>;
    author: z.ZodOptional<z.ZodString>;
    sortBy: z.ZodDefault<z.ZodOptional<z.ZodEnum<["relevance", "date", "citations"]>>>;
    sortOrder: z.ZodDefault<z.ZodOptional<z.ZodEnum<["asc", "desc"]>>>;
    journal: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    query: string;
    sortBy: "date" | "relevance" | "citations";
    sortOrder: "asc" | "desc";
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    sortBy?: "date" | "relevance" | "citations" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    sortBy: "date" | "relevance" | "citations";
    sortOrder: "asc" | "desc";
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    sortBy?: "date" | "relevance" | "citations" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchOpenAlexSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    maxResults: z.ZodOptional<z.ZodNumber>;
    year: z.ZodOptional<z.ZodString>;
    author: z.ZodOptional<z.ZodString>;
    journal: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    query: string;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchUnpaywallSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodString;
    maxResults: z.ZodDefault<z.ZodOptional<z.ZodNumber>>;
}, "strip", z.ZodTypeAny, {
    query: string;
    maxResults: number;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    maxResults?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    maxResults: number;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    maxResults?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchPMCStyleSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    maxResults: z.ZodOptional<z.ZodNumber>;
    year: z.ZodOptional<z.ZodString>;
    author: z.ZodOptional<z.ZodString>;
    journal: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    query: string;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
/** OpenAIRE: words only (it takes no author or journal). */
export declare const SearchOpenAIRESchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodString;
    maxResults: z.ZodOptional<z.ZodNumber>;
    year: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const SearchCoreSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodString;
    maxResults: z.ZodOptional<z.ZodNumber>;
    year: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    query: string;
    year?: string | undefined;
    maxResults?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const GenericPlatformSearchSchema: z.ZodEffects<z.ZodObject<{
    from: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    to: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
    query: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    maxResults: z.ZodOptional<z.ZodNumber>;
    year: z.ZodOptional<z.ZodString>;
    author: z.ZodOptional<z.ZodString>;
    journal: z.ZodOptional<z.ZodString>;
    venue: z.ZodOptional<z.ZodString>;
    articleTitle: z.ZodOptional<z.ZodString>;
    startRecord: z.ZodOptional<z.ZodNumber>;
    sortBy: z.ZodDefault<z.ZodOptional<z.ZodEnum<["relevance", "date", "citations"]>>>;
    sortOrder: z.ZodDefault<z.ZodOptional<z.ZodEnum<["asc", "desc"]>>>;
}, "strip", z.ZodTypeAny, {
    query: string;
    sortBy: "date" | "relevance" | "citations";
    sortOrder: "asc" | "desc";
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    venue?: string | undefined;
    articleTitle?: string | undefined;
    startRecord?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    venue?: string | undefined;
    sortBy?: "date" | "relevance" | "citations" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    articleTitle?: string | undefined;
    startRecord?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>, {
    query: string;
    sortBy: "date" | "relevance" | "citations";
    sortOrder: "asc" | "desc";
    journal?: string | undefined;
    year?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    venue?: string | undefined;
    articleTitle?: string | undefined;
    startRecord?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}, {
    journal?: string | undefined;
    year?: string | undefined;
    query?: string | undefined;
    maxResults?: number | undefined;
    author?: string | undefined;
    venue?: string | undefined;
    sortBy?: "date" | "relevance" | "citations" | undefined;
    sortOrder?: "asc" | "desc" | undefined;
    articleTitle?: string | undefined;
    startRecord?: number | undefined;
    from?: string | undefined;
    to?: string | undefined;
}>;
export declare const GetPlatformStatusSchema: z.ZodObject<{
    validate: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
}, "strip", z.ZodTypeAny, {
    validate: boolean;
}, {
    validate?: boolean | undefined;
}>;
//# sourceMappingURL=sourceSchemas.d.ts.map