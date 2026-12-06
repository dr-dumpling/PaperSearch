import { z } from "zod";
const list = z.preprocess((value) => (typeof value === "string" ? value.split(/[\s,;，；]+/).filter(Boolean) : value), z.array(z.string().min(1)));
export const ZoteroItemsSchema = z.object({
    collection: z.string().min(1).optional(),
    subcollections: z.boolean().optional(),
    query: z.string().min(1).optional(),
    fulltext: z.boolean().optional(),
    tag: z.string().min(1).optional(),
    dois: list.optional(),
    pmids: list.optional(),
    missingPdf: z.boolean().optional(),
    trash: z.boolean().optional(),
    savedSearch: z.string().min(1).optional(),
    collections: z.boolean().optional(),
    limit: z.number().int().min(1).max(5000).optional(),
}).strip();
export const ZoteroSaveSchema = z.object({
    folder: z.string().min(1).optional(),
    dois: list.optional(),
    pmids: list.optional(),
    papers: z.array(z.object({
        doi: z.string().optional(), pmid: z.string().optional(), title: z.string().optional(), year: z.string().optional(),
        pdf: z.string().optional(),
        supplements: z.array(z.union([z.string(), z.object({ file: z.string(), label: z.string().optional() })])).optional(),
        // A CNKI article: search_cnki's result for it, which makes its item.
        cnki: z.object({ id: z.string(), title: z.string() }).passthrough().optional(),
    })).optional(),
    collection: z.string().min(1).optional(),
    tags: list.optional(),
    supplements: z.boolean().optional(),
    existingPdf: z.enum(["skip", "add"]).optional(),
    metrics: z.boolean().optional(),
    dryRun: z.boolean().optional(),
}).strip();
export const ZoteroEditSchema = z.object({
    action: z.enum(["update", "tag", "note", "collect", "uncollect", "trash", "restore", "metrics", "create_collection", "rename_collection", "move_collection"]),
    items: list.optional(),
    item: z.string().min(1).optional(),
    fields: z.record(z.string(), z.union([z.string(), z.number()]).transform(String)).optional(),
    add: list.optional(),
    remove: list.optional(),
    text: z.string().optional(),
    collection: z.string().min(1).optional(),
    name: z.string().optional(),
    parent: z.string().optional(),
    dryRun: z.boolean().optional(),
}).strip();
export const ZoteroItemSchema = z.object({
    item: z.string().min(1),
    fulltext: z.boolean().optional(),
    maxChars: z.number().int().min(100).max(1_000_000).optional(),
}).strip();
export const ZoteroDuplicatesSchema = z.object({
    collection: z.string().min(1).optional(),
}).strip();
export const ZoteroExportSchema = z.object({
    items: list.optional(),
    collection: z.string().min(1).optional(),
    format: z.string().min(1).default("bibtex"),
    style: z.string().min(1).optional(),
    output: z.string().min(1).optional(),
}).strip();
//# sourceMappingURL=schemas.js.map