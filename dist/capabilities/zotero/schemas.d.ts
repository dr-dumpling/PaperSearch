import { z } from "zod";
export declare const ZoteroItemsSchema: z.ZodObject<{
    collection: z.ZodOptional<z.ZodString>;
    subcollections: z.ZodOptional<z.ZodBoolean>;
    query: z.ZodOptional<z.ZodString>;
    fulltext: z.ZodOptional<z.ZodBoolean>;
    tag: z.ZodOptional<z.ZodString>;
    dois: z.ZodOptional<z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], unknown>>;
    pmids: z.ZodOptional<z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], unknown>>;
    missingPdf: z.ZodOptional<z.ZodBoolean>;
    trash: z.ZodOptional<z.ZodBoolean>;
    savedSearch: z.ZodOptional<z.ZodString>;
    collections: z.ZodOptional<z.ZodBoolean>;
    limit: z.ZodOptional<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    query?: string | undefined;
    tag?: string | undefined;
    trash?: boolean | undefined;
    limit?: number | undefined;
    fulltext?: boolean | undefined;
    dois?: string[] | undefined;
    collection?: string | undefined;
    subcollections?: boolean | undefined;
    pmids?: string[] | undefined;
    missingPdf?: boolean | undefined;
    savedSearch?: string | undefined;
    collections?: boolean | undefined;
}, {
    query?: string | undefined;
    tag?: string | undefined;
    trash?: boolean | undefined;
    limit?: number | undefined;
    fulltext?: boolean | undefined;
    dois?: unknown;
    collection?: string | undefined;
    subcollections?: boolean | undefined;
    pmids?: unknown;
    missingPdf?: boolean | undefined;
    savedSearch?: string | undefined;
    collections?: boolean | undefined;
}>;
export declare const ZoteroSaveSchema: z.ZodObject<{
    folder: z.ZodOptional<z.ZodString>;
    dois: z.ZodOptional<z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], unknown>>;
    pmids: z.ZodOptional<z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], unknown>>;
    papers: z.ZodOptional<z.ZodArray<z.ZodObject<{
        doi: z.ZodOptional<z.ZodString>;
        pmid: z.ZodOptional<z.ZodString>;
        title: z.ZodOptional<z.ZodString>;
        year: z.ZodOptional<z.ZodString>;
        pdf: z.ZodOptional<z.ZodString>;
        supplements: z.ZodOptional<z.ZodArray<z.ZodUnion<[z.ZodString, z.ZodObject<{
            file: z.ZodString;
            label: z.ZodOptional<z.ZodString>;
        }, "strip", z.ZodTypeAny, {
            file: string;
            label?: string | undefined;
        }, {
            file: string;
            label?: string | undefined;
        }>]>, "many">>;
        cnki: z.ZodOptional<z.ZodObject<{
            id: z.ZodString;
            title: z.ZodString;
        }, "passthrough", z.ZodTypeAny, z.objectOutputType<{
            id: z.ZodString;
            title: z.ZodString;
        }, z.ZodTypeAny, "passthrough">, z.objectInputType<{
            id: z.ZodString;
            title: z.ZodString;
        }, z.ZodTypeAny, "passthrough">>>;
    }, "strip", z.ZodTypeAny, {
        title?: string | undefined;
        doi?: string | undefined;
        year?: string | undefined;
        pdf?: string | undefined;
        pmid?: string | undefined;
        supplements?: (string | {
            file: string;
            label?: string | undefined;
        })[] | undefined;
        cnki?: z.objectOutputType<{
            id: z.ZodString;
            title: z.ZodString;
        }, z.ZodTypeAny, "passthrough"> | undefined;
    }, {
        title?: string | undefined;
        doi?: string | undefined;
        year?: string | undefined;
        pdf?: string | undefined;
        pmid?: string | undefined;
        supplements?: (string | {
            file: string;
            label?: string | undefined;
        })[] | undefined;
        cnki?: z.objectInputType<{
            id: z.ZodString;
            title: z.ZodString;
        }, z.ZodTypeAny, "passthrough"> | undefined;
    }>, "many">>;
    collection: z.ZodOptional<z.ZodString>;
    tags: z.ZodOptional<z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], unknown>>;
    supplements: z.ZodOptional<z.ZodBoolean>;
    existingPdf: z.ZodOptional<z.ZodEnum<["skip", "add"]>>;
    metrics: z.ZodOptional<z.ZodBoolean>;
    dryRun: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    metrics?: boolean | undefined;
    supplements?: boolean | undefined;
    folder?: string | undefined;
    papers?: {
        title?: string | undefined;
        doi?: string | undefined;
        year?: string | undefined;
        pdf?: string | undefined;
        pmid?: string | undefined;
        supplements?: (string | {
            file: string;
            label?: string | undefined;
        })[] | undefined;
        cnki?: z.objectOutputType<{
            id: z.ZodString;
            title: z.ZodString;
        }, z.ZodTypeAny, "passthrough"> | undefined;
    }[] | undefined;
    dois?: string[] | undefined;
    collection?: string | undefined;
    pmids?: string[] | undefined;
    tags?: string[] | undefined;
    existingPdf?: "skip" | "add" | undefined;
    dryRun?: boolean | undefined;
}, {
    metrics?: boolean | undefined;
    supplements?: boolean | undefined;
    folder?: string | undefined;
    papers?: {
        title?: string | undefined;
        doi?: string | undefined;
        year?: string | undefined;
        pdf?: string | undefined;
        pmid?: string | undefined;
        supplements?: (string | {
            file: string;
            label?: string | undefined;
        })[] | undefined;
        cnki?: z.objectInputType<{
            id: z.ZodString;
            title: z.ZodString;
        }, z.ZodTypeAny, "passthrough"> | undefined;
    }[] | undefined;
    dois?: unknown;
    collection?: string | undefined;
    pmids?: unknown;
    tags?: unknown;
    existingPdf?: "skip" | "add" | undefined;
    dryRun?: boolean | undefined;
}>;
export declare const ZoteroEditSchema: z.ZodObject<{
    action: z.ZodEnum<["update", "tag", "note", "collect", "uncollect", "trash", "restore", "metrics", "create_collection", "rename_collection", "move_collection"]>;
    items: z.ZodOptional<z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], unknown>>;
    item: z.ZodOptional<z.ZodString>;
    fields: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodEffects<z.ZodUnion<[z.ZodString, z.ZodNumber]>, string, string | number>>>;
    add: z.ZodOptional<z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], unknown>>;
    remove: z.ZodOptional<z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], unknown>>;
    text: z.ZodOptional<z.ZodString>;
    collection: z.ZodOptional<z.ZodString>;
    name: z.ZodOptional<z.ZodString>;
    parent: z.ZodOptional<z.ZodString>;
    dryRun: z.ZodOptional<z.ZodBoolean>;
}, "strip", z.ZodTypeAny, {
    action: "update" | "tag" | "note" | "collect" | "uncollect" | "trash" | "restore" | "metrics" | "create_collection" | "rename_collection" | "move_collection";
    items?: string[] | undefined;
    name?: string | undefined;
    item?: string | undefined;
    add?: string[] | undefined;
    text?: string | undefined;
    fields?: Record<string, string> | undefined;
    parent?: string | undefined;
    collection?: string | undefined;
    dryRun?: boolean | undefined;
    remove?: string[] | undefined;
}, {
    action: "update" | "tag" | "note" | "collect" | "uncollect" | "trash" | "restore" | "metrics" | "create_collection" | "rename_collection" | "move_collection";
    items?: unknown;
    name?: string | undefined;
    item?: string | undefined;
    add?: unknown;
    text?: string | undefined;
    fields?: Record<string, string | number> | undefined;
    parent?: string | undefined;
    collection?: string | undefined;
    dryRun?: boolean | undefined;
    remove?: unknown;
}>;
export declare const ZoteroItemSchema: z.ZodObject<{
    item: z.ZodString;
    fulltext: z.ZodOptional<z.ZodBoolean>;
    maxChars: z.ZodOptional<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    item: string;
    fulltext?: boolean | undefined;
    maxChars?: number | undefined;
}, {
    item: string;
    fulltext?: boolean | undefined;
    maxChars?: number | undefined;
}>;
export declare const ZoteroDuplicatesSchema: z.ZodObject<{
    collection: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    collection?: string | undefined;
}, {
    collection?: string | undefined;
}>;
export declare const ZoteroExportSchema: z.ZodObject<{
    items: z.ZodOptional<z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], unknown>>;
    collection: z.ZodOptional<z.ZodString>;
    format: z.ZodDefault<z.ZodString>;
    style: z.ZodOptional<z.ZodString>;
    output: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    format: string;
    items?: string[] | undefined;
    output?: string | undefined;
    collection?: string | undefined;
    style?: string | undefined;
}, {
    items?: unknown;
    format?: string | undefined;
    output?: string | undefined;
    collection?: string | undefined;
    style?: string | undefined;
}>;
//# sourceMappingURL=schemas.d.ts.map