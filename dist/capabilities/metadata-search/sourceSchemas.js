/** The arguments of each search source's own tool (search_arxiv …) and of the generic ones (search_dblp …). */
import { z } from 'zod';
import { HARD_CORE_MAX_RESULTS_CAP, getCoreMaxResultsCap } from '../../config/ResultCaps.js';
import { DATE_WINDOW, QUERY_OR_SCOPE, SortBySchema, SortOrderSchema, assertDateWindow, assertWordsOrScope } from './schemas.js';
export const SearchArxivSchema = z
    .object({
    query: QUERY_OR_SCOPE,
    maxResults: z.number().int().min(1).max(50).optional(),
    category: z.string().optional(),
    author: z.string().optional(),
    year: z.string().optional(),
    sortBy: SortBySchema.optional(),
    sortOrder: SortOrderSchema.optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine((value, ctx) => {
    assertDateWindow(value, ctx);
    assertWordsOrScope(value, ctx);
});
export const SearchWebOfScienceSchema = z
    .object({
    query: QUERY_OR_SCOPE,
    maxResults: z.number().int().min(1).max(50).optional(),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    sortBy: z
        .enum(['relevance', 'date', 'citations', 'title', 'author', 'journal'])
        .optional(),
    sortOrder: SortOrderSchema.optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine((value, ctx) => {
    assertDateWindow(value, ctx);
    assertWordsOrScope(value, ctx);
});
export const SearchPubMedSchema = z
    .object({
    query: QUERY_OR_SCOPE,
    maxResults: z.number().int().min(1).max(100).optional(),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    publicationType: z.array(z.string()).optional(),
    sortBy: z.enum(['relevance', 'date']).optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine((value, ctx) => {
    assertDateWindow(value, ctx);
    assertWordsOrScope(value, ctx);
});
export const SearchBioRxivSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(100).optional(),
    days: z.number().int().min(1).max(3650).optional(),
    category: z.string().optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine(assertDateWindow);
export const SearchMedRxivSchema = SearchBioRxivSchema;
export const SearchSemanticScholarSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(100).optional(),
    year: z.string().optional(),
    fieldsOfStudy: z.array(z.string()).optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine(assertDateWindow);
export const SearchIACRSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(50).optional(),
    fetchDetails: z.boolean().optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine(assertDateWindow);
export const SearchGoogleScholarSchema = z
    .object({
    query: QUERY_OR_SCOPE,
    maxResults: z.number().int().min(1).max(20).optional(),
    yearLow: z.number().int().optional(),
    yearHigh: z.number().int().optional(),
    author: z.string().optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine((value, ctx) => {
    assertDateWindow(value, ctx);
    assertWordsOrScope(value, ctx);
});
export const SearchSciHubSchema = z
    .object({
    doiOrUrl: z.coerce.string().min(1),
    downloadPdf: z.boolean().optional().default(false),
    savePath: z.coerce.string().optional()
})
    .strip();
export const CheckSciHubMirrorsSchema = z
    .object({
    forceCheck: z.boolean().optional().default(false)
})
    .strip();
export const SearchScienceDirectSchema = z
    .object({
    query: QUERY_OR_SCOPE,
    maxResults: z.number().int().min(1).max(100).optional(),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    openAccess: z.boolean().optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine((value, ctx) => {
    assertDateWindow(value, ctx);
    assertWordsOrScope(value, ctx);
});
export const SearchSpringerSchema = z
    .object({
    query: QUERY_OR_SCOPE,
    maxResults: z.number().int().min(1).max(100).optional(),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    subject: z.string().optional(),
    openAccess: z.boolean().optional(),
    type: z.enum(['Journal', 'Book', 'Chapter']).optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine((value, ctx) => {
    assertDateWindow(value, ctx);
    assertWordsOrScope(value, ctx);
});
export const SearchScopusSchema = z
    .object({
    query: QUERY_OR_SCOPE,
    maxResults: z.number().int().min(1).max(25).optional(),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    affiliation: z.string().optional(),
    subject: z.string().optional(),
    openAccess: z.boolean().optional(),
    documentType: z.enum(['ar', 'cp', 're', 'bk', 'ch']).optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine((value, ctx) => {
    assertDateWindow(value, ctx);
    assertWordsOrScope(value, ctx);
});
export const SearchCrossrefSchema = z
    .object({
    query: QUERY_OR_SCOPE,
    maxResults: z.number().int().min(1).max(100).optional(),
    year: z.string().optional(),
    author: z.string().optional(),
    sortBy: SortBySchema.optional().default('relevance'),
    sortOrder: SortOrderSchema.optional().default('desc'),
    journal: z.string().optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine((value, ctx) => {
    assertDateWindow(value, ctx);
    assertWordsOrScope(value, ctx);
});
export const SearchOpenAlexSchema = z
    .object({
    query: QUERY_OR_SCOPE,
    maxResults: z.number().int().min(1).max(100).optional(),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine((value, ctx) => {
    assertDateWindow(value, ctx);
    assertWordsOrScope(value, ctx);
});
export const SearchUnpaywallSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(1).optional().default(1),
    ...DATE_WINDOW
})
    .strip()
    .superRefine(assertDateWindow);
export const SearchPMCStyleSchema = z
    .object({
    query: QUERY_OR_SCOPE,
    maxResults: z.number().int().min(1).max(100).optional(),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine((value, ctx) => {
    assertDateWindow(value, ctx);
    assertWordsOrScope(value, ctx);
});
/** OpenAIRE: words only (it takes no author or journal). */
export const SearchOpenAIRESchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(100).optional(),
    year: z.string().optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine((value, ctx) => {
    assertDateWindow(value, ctx);
});
export const SearchCoreSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).optional(),
    year: z.string().optional(),
    ...DATE_WINDOW
})
    .strip()
    .superRefine((value, ctx) => {
    assertCoreMaxResults(value.maxResults ?? 10, ctx);
    assertDateWindow(value, ctx);
});
export const GenericPlatformSearchSchema = z
    .object({
    query: QUERY_OR_SCOPE,
    maxResults: z.number().int().min(1).max(100).optional(),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    venue: z.string().optional(),
    articleTitle: z.string().optional(),
    startRecord: z.number().int().min(1).optional(),
    sortBy: SortBySchema.optional().default('relevance'),
    sortOrder: SortOrderSchema.optional().default('desc'),
    ...DATE_WINDOW
})
    .strip()
    .superRefine((value, ctx) => {
    assertDateWindow(value, ctx);
    assertWordsOrScope(value, ctx);
});
export const GetPlatformStatusSchema = z
    .object({
    validate: z.boolean().optional().default(false)
})
    .strip();
function assertCoreMaxResults(maxResults, ctx) {
    const cap = getCoreMaxResultsCap();
    if (maxResults > cap) {
        ctx.addIssue({
            code: z.ZodIssueCode.too_big,
            maximum: cap,
            type: 'number',
            inclusive: true,
            message: `CORE's limit is set by CORE_MAX_RESULTS_CAP, up to ${HARD_CORE_MAX_RESULTS_CAP}.`,
            path: ['maxResults']
        });
    }
}
//# sourceMappingURL=sourceSchemas.js.map