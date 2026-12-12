import { z } from "zod";
import {
  CNKI_CONDITION_FIELDS, CNKI_DEGREES, CNKI_FIELDS, CNKI_MAX_CONDITIONS, CNKI_MAX_PAGES, CNKI_OPERATORS, CNKI_TYPES, isCnkiId,
} from "../../infrastructure/school/index.js";

const upper = (value: unknown) => (typeof value === "string" ? value.trim().toUpperCase() : value);
const CnkiConditionSchema = z
  .object({
    field: z.preprocess(upper, z.enum(CNKI_CONDITION_FIELDS)),
    // One value or several, any one of which matches.
    values: z.preprocess((value) => (typeof value === "string" ? [value] : value),
      z.array(z.string().trim().min(1).max(100)).min(1).max(CNKI_MAX_CONDITIONS)),
    op: z.preprocess(upper, z.enum(CNKI_OPERATORS)).optional(),
  })
  .strip();
const year = z.coerce.number().int().min(1900).max(2100).optional();

export const SearchCnkiSchema = z
  .object({
    query: z.string().trim().max(200).optional(),
    field: z.enum(CNKI_FIELDS).optional().default("SU"),
    type: z.enum(CNKI_TYPES).optional().default("all"),
    pages: z.coerce.number().int().min(1).max(CNKI_MAX_PAGES).optional().default(1),
    conditions: z.array(CnkiConditionSchema).min(1).max(CNKI_MAX_CONDITIONS).optional(),
    yearFrom: year,
    yearTo: year,
    degree: z.enum(CNKI_DEGREES).optional(),
  })
  .strip()
  .refine((args) => !!args.query || !!args.conditions?.length, { message: "query or conditions" })
  .refine((args) => !!args.query || args.conditions?.[0]?.op !== "NOT",
    { message: "the first condition cannot be NOT: nothing to leave it out of" })
  .refine((args) => !(args.yearFrom && args.yearTo && args.yearFrom > args.yearTo), { message: "yearFrom after yearTo" })
  .refine((args) => !args.degree || args.type === "all" || args.type === "thesis", { message: "degree is a thesis's: type thesis" });

export const DownloadCnkiSchema = z
  .object({
    items: z
      .array(
        z
          .object({
            id: z.string().trim().refine(isCnkiId, { message: "id: cnki:<export id> as search_cnki gave it" }),
            title: z.string().trim().min(1).max(500),
            doi: z.coerce.string().trim().max(300).optional(),
            journal: z.coerce.string().trim().max(200).optional(),
            published: z.coerce.string().trim().max(40).optional(),
            date: z.coerce.string().trim().max(40).optional(),
            source: z.coerce.string().trim().max(200).optional(),
            // The rest of search_cnki's record, kept in the batch's folder for its Zotero items (cnki/records.ts).
            authors: z.array(z.coerce.string().trim().max(200)).max(200).optional(),
            keywords: z.array(z.coerce.string().trim().max(200)).max(100).optional(),
            issn: z.coerce.string().trim().max(40).optional(),
            year: z.coerce.string().trim().max(10).optional(),
            volume: z.coerce.string().trim().max(40).optional(),
            issue: z.coerce.string().trim().max(40).optional(),
            pages: z.coerce.string().trim().max(60).optional(),
            abstract: z.coerce.string().trim().max(8_000).optional(),
            affiliations: z.coerce.string().trim().max(2_000).optional(),
            reference: z.coerce.string().trim().max(2_000).optional(),
            database: z.coerce.string().trim().max(40).optional(),
            cited: z.coerce.string().trim().max(20).optional(),
            downloads: z.coerce.string().trim().max(20).optional(),
          })
          .strip(),
      )
      .min(1)
      .max(500),
    savePath: z.coerce.string().optional(),
    folderName: z.coerce.string().optional(),
    school: z.coerce.string().optional(),
    // As download_batch's (an AI passes it from habit, and it was refused, WorkBuddy 2026-12-12): CNKI gives the PDF;
    // supplementary files or Markdown asked for are said not to be there (handleDownloadCnki).
    content: z.union([z.string(), z.array(z.string())]).optional(),
  })
  .strip();
