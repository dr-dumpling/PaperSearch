/** The arguments of each search source's own tool (search_arxiv …) and of the generic ones (search_dblp …). */
import { z } from 'zod';
import { HARD_CORE_MAX_RESULTS_CAP, getCoreMaxResultsCap } from '../../config/ResultCaps.js';
import { SortBySchema, SortOrderSchema } from './schemas.js';
export const SearchArxivSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(50).optional().default(10),
    category: z.string().optional(),
    author: z.string().optional(),
    year: z.string().optional(),
    sortBy: SortBySchema.optional(),
    sortOrder: SortOrderSchema.optional()
})
    .strip();
export const SearchWebOfScienceSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(50).optional().default(10),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    sortBy: z
        .enum(['relevance', 'date', 'citations', 'title', 'author', 'journal'])
        .optional(),
    sortOrder: SortOrderSchema.optional()
})
    .strip();
export const SearchPubMedSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(100).optional().default(10),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    publicationType: z.array(z.string()).optional(),
    sortBy: z.enum(['relevance', 'date']).optional()
})
    .strip();
export const SearchBioRxivSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(100).optional().default(10),
    days: z.number().int().min(1).max(3650).optional(),
    category: z.string().optional()
})
    .strip();
export const SearchMedRxivSchema = SearchBioRxivSchema;
export const SearchSemanticScholarSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(100).optional().default(10),
    year: z.string().optional(),
    fieldsOfStudy: z.array(z.string()).optional()
})
    .strip();
export const SearchIACRSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(50).optional().default(10),
    fetchDetails: z.boolean().optional()
})
    .strip();
export const SearchGoogleScholarSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(20).optional().default(10),
    yearLow: z.number().int().optional(),
    yearHigh: z.number().int().optional(),
    author: z.string().optional()
})
    .strip();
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
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(100).optional().default(10),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    openAccess: z.boolean().optional()
})
    .strip();
export const SearchSpringerSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(100).optional().default(10),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    subject: z.string().optional(),
    openAccess: z.boolean().optional(),
    type: z.enum(['Journal', 'Book', 'Chapter']).optional()
})
    .strip();
export const SearchScopusSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(25).optional().default(10),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    affiliation: z.string().optional(),
    subject: z.string().optional(),
    openAccess: z.boolean().optional(),
    documentType: z.enum(['ar', 'cp', 're', 'bk', 'ch']).optional()
})
    .strip();
export const SearchCrossrefSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(100).optional().default(10),
    year: z.string().optional(),
    author: z.string().optional(),
    sortBy: SortBySchema.optional().default('relevance'),
    sortOrder: SortOrderSchema.optional().default('desc')
})
    .strip();
export const SearchOpenAlexSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(100).optional().default(10),
    year: z.string().optional()
})
    .strip();
export const SearchUnpaywallSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(1).optional().default(1)
})
    .strip();
export const SearchPMCStyleSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(100).optional().default(10),
    year: z.string().optional()
})
    .strip();
export const SearchCoreSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).optional().default(10),
    year: z.string().optional()
})
    .strip()
    .superRefine((value, ctx) => {
    assertCoreMaxResults(value.maxResults, ctx);
});
export const GenericPlatformSearchSchema = z
    .object({
    query: z.string().min(1),
    maxResults: z.number().int().min(1).max(100).optional().default(10),
    year: z.string().optional(),
    author: z.string().optional(),
    journal: z.string().optional(),
    venue: z.string().optional(),
    articleTitle: z.string().optional(),
    startRecord: z.number().int().min(1).optional(),
    sortBy: SortBySchema.optional().default('relevance'),
    sortOrder: SortOrderSchema.optional().default('desc')
})
    .strip();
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
            message: `CORE maxResults must be less than or equal to ${cap}. Configure CORE_MAX_RESULTS_CAP up to ${HARD_CORE_MAX_RESULTS_CAP} to raise this limit.`,
            path: ['maxResults']
        });
    }
}
//# sourceMappingURL=sourceSchemas.js.map