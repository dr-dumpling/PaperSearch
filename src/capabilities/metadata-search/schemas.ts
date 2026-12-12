import { z } from 'zod';
import { HARD_CORE_MAX_RESULTS_CAP, getCoreMaxResultsCap } from '../../config/ResultCaps.js';
import { isKnownSearchPlatform } from '../../registry/platformMetadata.js';

export const SortBySchema = z.enum(['relevance', 'date', 'citations']);
export const SortOrderSchema = z.enum(['asc', 'desc']);
const SearchPlatformSchema = z
  .string()
  .min(1)
  .refine(value => value === 'all' || isKnownSearchPlatform(value), {
    message: 'Unsupported search platform'
  });

function assertCoreMaxResults(value: number, ctx: z.RefinementCtx): void {
  const cap = getCoreMaxResultsCap();
  if (value > cap) {
    ctx.addIssue({
      code: z.ZodIssueCode.too_big,
      maximum: cap,
      type: 'number',
      inclusive: true,
      message: `Number must be less than or equal to ${cap}`,
      path: ['maxResults']
    });
  }
}

/** A day of a date window: `YYYY-MM-DD`, a real calendar day. */
const DaySchema = z.string().trim().refine(value => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const day = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return day.toISOString().slice(0, 10) === value;
}, { message: 'must be a day written YYYY-MM-DD, such as 2026-11-12' });

/**
 * The date window of every search tool, search_papers and each source's own (search_pubmed …): `from`, `to`, days
 * `YYYY-MM-DD`, either alone; kept to by `PaperSource.inDateWindow` (handler.ts `searchInWindow`).
 */
export const DATE_WINDOW = { from: DaySchema.optional(), to: DaySchema.optional() };

/** A window that ends before it starts is refused. */
export function assertDateWindow(value: { from?: string; to?: string }, ctx: z.RefinementCtx): void {
  if (value.from && value.to && value.from > value.to) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `the date window starts (${value.from}) after it ends (${value.to})`, path: ['from'] });
  }
}

/**
 * A search needs words, or a journal or an author whose papers it lists (2026-12-12: an AI made up a word to list a
 * journal's month, and the word narrowed it).
 */
export function assertWordsOrScope(value: { query?: string; author?: string; journal?: string; venue?: string }, ctx: z.RefinementCtx): void {
  if (!value.query?.trim() && !value.author?.trim() && !value.journal?.trim() && !value.venue?.trim()) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'give search words, or a journal or an author to list the papers of', path: ['query'] });
  }
}

/** Search words; "" (or none) with a journal or an author lists their papers. */
export const QUERY_OR_SCOPE = z.string().optional().default('');

export const SearchPapersSchema = z
  .object({
    query: QUERY_OR_SCOPE,
    platform: z
      .union([SearchPlatformSchema, z.literal('all')])
      .optional()
      .default('crossref'),
    sources: z.string().optional(),
    // 10 for words, 100 for a listing with none (defaultMaxResults).
    maxResults: z.number().int().min(1).max(HARD_CORE_MAX_RESULTS_CAP).optional(),
    year: z.string().optional(),
    ...DATE_WINDOW,
    author: z.string().optional(),
    journal: z.string().optional(),
    category: z.string().optional(),
    days: z.number().int().min(1).max(3650).optional(),
    fetchDetails: z.boolean().optional(),
    fieldsOfStudy: z.array(z.string()).optional(),
    sortBy: SortBySchema.optional().default('relevance'),
    sortOrder: SortOrderSchema.optional().default('desc')
  })
  .strip()
  .superRefine((value, ctx) => {
    assertDateWindow(value, ctx);
    assertWordsOrScope(value, ctx);
    if (!value.sources && value.platform === 'core') {
      assertCoreMaxResults(value.maxResults ?? 10, ctx);
      return;
    }
    if ((value.maxResults ?? 0) > 100) {
      ctx.addIssue({
        code: z.ZodIssueCode.too_big,
        maximum: 100,
        type: 'number',
        inclusive: true,
        message: 'Number must be less than or equal to 100',
        path: ['maxResults']
      });
    }
  });

export const GetPaperByDoiSchema = z
  .object({
    doi: z.coerce.string().min(1).optional(),
    // Several DOIs in one call: a list, or one string with commas, semicolons or spaces between them.
    dois: z
      .preprocess(
        value => (typeof value === 'string' ? value.split(/[\s,;]+/).filter(Boolean) : value),
        z.array(z.coerce.string().min(1)).min(1).max(100)
      )
      .optional(),
    platform: z
      .enum([
        'arxiv',
        'webofscience',
        'pubmed',
        'crossref',
        'openalex',
        'unpaywall',
        'pmc',
        'europepmc',
        'core',
        'all',
        'auto'
      ])
      .optional()
      .default('auto')
  })
  .strip()
  .refine(args => !!args.doi || !!args.dois?.length, { message: 'Give a DOI in doi, or several in dois.' });
