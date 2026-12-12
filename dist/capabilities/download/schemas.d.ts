import { z } from "zod";
import type { DownloadContent } from "./types.js";
export declare const DownloadPaperSchema: z.ZodEffects<z.ZodObject<{
    paperId: z.ZodString;
    platform: z.ZodEffects<z.ZodString, string, string>;
    savePath: z.ZodOptional<z.ZodString>;
    useEntitledAccess: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    content: z.ZodOptional<z.ZodUnion<[z.ZodString, z.ZodArray<z.ZodString, "many">]>>;
    markdown: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
}, "strip", z.ZodTypeAny, {
    platform: string;
    markdown: boolean;
    paperId: string;
    useEntitledAccess: boolean;
    content?: string | string[] | undefined;
    savePath?: string | undefined;
}, {
    platform: string;
    paperId: string;
    markdown?: boolean | undefined;
    content?: string | string[] | undefined;
    savePath?: string | undefined;
    useEntitledAccess?: boolean | undefined;
}>, Omit<{
    platform: string;
    markdown: boolean;
    paperId: string;
    useEntitledAccess: boolean;
    content?: string | string[] | undefined;
    savePath?: string | undefined;
}, "markdown" | "content"> & {
    content: DownloadContent;
    fulltext: boolean;
}, {
    platform: string;
    paperId: string;
    markdown?: boolean | undefined;
    content?: string | string[] | undefined;
    savePath?: string | undefined;
    useEntitledAccess?: boolean | undefined;
}>;
export declare const DownloadWithFallbackSchema: z.ZodEffects<z.ZodObject<{
    source: z.ZodString;
    paperId: z.ZodString;
    doi: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    title: z.ZodDefault<z.ZodOptional<z.ZodString>>;
    savePath: z.ZodOptional<z.ZodString>;
    useEntitledAccess: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    useSciHub: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    content: z.ZodOptional<z.ZodUnion<[z.ZodString, z.ZodArray<z.ZodString, "many">]>>;
    markdown: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    batch: z.ZodOptional<z.ZodEffects<z.ZodEffects<z.ZodObject<{
        id: z.ZodString;
        index: z.ZodNumber;
        total: z.ZodNumber;
        done: z.ZodOptional<z.ZodNumber>;
        succeeded: z.ZodOptional<z.ZodNumber>;
        failed: z.ZodOptional<z.ZodNumber>;
    }, "strip", z.ZodTypeAny, {
        id: string;
        total: number;
        index: number;
        failed?: number | undefined;
        done?: number | undefined;
        succeeded?: number | undefined;
    }, {
        id: string;
        total: number;
        index: number;
        failed?: number | undefined;
        done?: number | undefined;
        succeeded?: number | undefined;
    }>, {
        id: string;
        total: number;
        index: number;
        failed?: number | undefined;
        done?: number | undefined;
        succeeded?: number | undefined;
    }, {
        id: string;
        total: number;
        index: number;
        failed?: number | undefined;
        done?: number | undefined;
        succeeded?: number | undefined;
    }>, {
        done: number;
        succeeded: number;
        failed: number;
        id: string;
        total: number;
        index: number;
    }, {
        id: string;
        total: number;
        index: number;
        failed?: number | undefined;
        done?: number | undefined;
        succeeded?: number | undefined;
    }>>;
}, "strip", z.ZodTypeAny, {
    source: string;
    doi: string;
    title: string;
    markdown: boolean;
    paperId: string;
    useEntitledAccess: boolean;
    useSciHub: boolean;
    content?: string | string[] | undefined;
    savePath?: string | undefined;
    batch?: {
        done: number;
        succeeded: number;
        failed: number;
        id: string;
        total: number;
        index: number;
    } | undefined;
}, {
    source: string;
    paperId: string;
    doi?: string | undefined;
    title?: string | undefined;
    markdown?: boolean | undefined;
    content?: string | string[] | undefined;
    savePath?: string | undefined;
    batch?: {
        id: string;
        total: number;
        index: number;
        failed?: number | undefined;
        done?: number | undefined;
        succeeded?: number | undefined;
    } | undefined;
    useEntitledAccess?: boolean | undefined;
    useSciHub?: boolean | undefined;
}>, Omit<{
    source: string;
    doi: string;
    title: string;
    markdown: boolean;
    paperId: string;
    useEntitledAccess: boolean;
    useSciHub: boolean;
    content?: string | string[] | undefined;
    savePath?: string | undefined;
    batch?: {
        done: number;
        succeeded: number;
        failed: number;
        id: string;
        total: number;
        index: number;
    } | undefined;
}, "markdown" | "content"> & {
    content: DownloadContent;
    fulltext: boolean;
}, {
    source: string;
    paperId: string;
    doi?: string | undefined;
    title?: string | undefined;
    markdown?: boolean | undefined;
    content?: string | string[] | undefined;
    savePath?: string | undefined;
    batch?: {
        id: string;
        total: number;
        index: number;
        failed?: number | undefined;
        done?: number | undefined;
        succeeded?: number | undefined;
    } | undefined;
    useEntitledAccess?: boolean | undefined;
    useSciHub?: boolean | undefined;
}>;
export declare const DownloadBatchSchema: z.ZodEffects<z.ZodEffects<z.ZodObject<{
    items: z.ZodDefault<z.ZodOptional<z.ZodArray<z.ZodEffects<z.ZodObject<{
        source: z.ZodOptional<z.ZodString>;
        paperId: z.ZodOptional<z.ZodString>;
        doi: z.ZodOptional<z.ZodString>;
        title: z.ZodOptional<z.ZodString>;
        savePath: z.ZodOptional<z.ZodString>;
        article_type: z.ZodCatch<z.ZodOptional<z.ZodEnum<["research", "case_report", "review", "guideline", "letter", "editorial", "news", "correction", "retracted", "other", "unknown"]>>>;
    }, "strip", z.ZodTypeAny, {
        source?: string | undefined;
        doi?: string | undefined;
        title?: string | undefined;
        paperId?: string | undefined;
        article_type?: "other" | "unknown" | "research" | "case_report" | "review" | "guideline" | "letter" | "editorial" | "news" | "correction" | "retracted" | undefined;
        savePath?: string | undefined;
    }, {
        source?: string | undefined;
        doi?: string | undefined;
        title?: string | undefined;
        paperId?: string | undefined;
        article_type?: unknown;
        savePath?: string | undefined;
    }>, {
        source?: string | undefined;
        doi?: string | undefined;
        title?: string | undefined;
        paperId?: string | undefined;
        article_type?: "other" | "unknown" | "research" | "case_report" | "review" | "guideline" | "letter" | "editorial" | "news" | "correction" | "retracted" | undefined;
        savePath?: string | undefined;
    }, {
        source?: string | undefined;
        doi?: string | undefined;
        title?: string | undefined;
        paperId?: string | undefined;
        article_type?: unknown;
        savePath?: string | undefined;
    }>, "many">>>;
    resume: z.ZodOptional<z.ZodString>;
    markdownAgain: z.ZodOptional<z.ZodEnum<["possibly_short"]>>;
    savePath: z.ZodOptional<z.ZodString>;
    folderName: z.ZodOptional<z.ZodString>;
    school: z.ZodOptional<z.ZodString>;
    useEntitledAccess: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    useSciHub: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    content: z.ZodOptional<z.ZodUnion<[z.ZodString, z.ZodArray<z.ZodString, "many">]>>;
    markdown: z.ZodDefault<z.ZodOptional<z.ZodBoolean>>;
    mode: z.ZodOptional<z.ZodEnum<["two_phase", "per_item", "entitled_only"]>>;
}, "strip", z.ZodTypeAny, {
    markdown: boolean;
    items: {
        source?: string | undefined;
        doi?: string | undefined;
        title?: string | undefined;
        paperId?: string | undefined;
        article_type?: "other" | "unknown" | "research" | "case_report" | "review" | "guideline" | "letter" | "editorial" | "news" | "correction" | "retracted" | undefined;
        savePath?: string | undefined;
    }[];
    useEntitledAccess: boolean;
    useSciHub: boolean;
    mode?: "two_phase" | "per_item" | "entitled_only" | undefined;
    resume?: string | undefined;
    school?: string | undefined;
    content?: string | string[] | undefined;
    savePath?: string | undefined;
    folderName?: string | undefined;
    markdownAgain?: "possibly_short" | undefined;
}, {
    mode?: "two_phase" | "per_item" | "entitled_only" | undefined;
    resume?: string | undefined;
    school?: string | undefined;
    markdown?: boolean | undefined;
    content?: string | string[] | undefined;
    items?: {
        source?: string | undefined;
        doi?: string | undefined;
        title?: string | undefined;
        paperId?: string | undefined;
        article_type?: unknown;
        savePath?: string | undefined;
    }[] | undefined;
    savePath?: string | undefined;
    useEntitledAccess?: boolean | undefined;
    useSciHub?: boolean | undefined;
    folderName?: string | undefined;
    markdownAgain?: "possibly_short" | undefined;
}>, {
    markdown: boolean;
    items: {
        source?: string | undefined;
        doi?: string | undefined;
        title?: string | undefined;
        paperId?: string | undefined;
        article_type?: "other" | "unknown" | "research" | "case_report" | "review" | "guideline" | "letter" | "editorial" | "news" | "correction" | "retracted" | undefined;
        savePath?: string | undefined;
    }[];
    useEntitledAccess: boolean;
    useSciHub: boolean;
    mode?: "two_phase" | "per_item" | "entitled_only" | undefined;
    resume?: string | undefined;
    school?: string | undefined;
    content?: string | string[] | undefined;
    savePath?: string | undefined;
    folderName?: string | undefined;
    markdownAgain?: "possibly_short" | undefined;
}, {
    mode?: "two_phase" | "per_item" | "entitled_only" | undefined;
    resume?: string | undefined;
    school?: string | undefined;
    markdown?: boolean | undefined;
    content?: string | string[] | undefined;
    items?: {
        source?: string | undefined;
        doi?: string | undefined;
        title?: string | undefined;
        paperId?: string | undefined;
        article_type?: unknown;
        savePath?: string | undefined;
    }[] | undefined;
    savePath?: string | undefined;
    useEntitledAccess?: boolean | undefined;
    useSciHub?: boolean | undefined;
    folderName?: string | undefined;
    markdownAgain?: "possibly_short" | undefined;
}>, Omit<{
    markdown: boolean;
    items: {
        source?: string | undefined;
        doi?: string | undefined;
        title?: string | undefined;
        paperId?: string | undefined;
        article_type?: "other" | "unknown" | "research" | "case_report" | "review" | "guideline" | "letter" | "editorial" | "news" | "correction" | "retracted" | undefined;
        savePath?: string | undefined;
    }[];
    useEntitledAccess: boolean;
    useSciHub: boolean;
    mode?: "two_phase" | "per_item" | "entitled_only" | undefined;
    resume?: string | undefined;
    school?: string | undefined;
    content?: string | string[] | undefined;
    savePath?: string | undefined;
    folderName?: string | undefined;
    markdownAgain?: "possibly_short" | undefined;
}, "markdown" | "content"> & {
    content: DownloadContent;
    fulltext: boolean;
}, {
    mode?: "two_phase" | "per_item" | "entitled_only" | undefined;
    resume?: string | undefined;
    school?: string | undefined;
    markdown?: boolean | undefined;
    content?: string | string[] | undefined;
    items?: {
        source?: string | undefined;
        doi?: string | undefined;
        title?: string | undefined;
        paperId?: string | undefined;
        article_type?: unknown;
        savePath?: string | undefined;
    }[] | undefined;
    savePath?: string | undefined;
    useEntitledAccess?: boolean | undefined;
    useSciHub?: boolean | undefined;
    folderName?: string | undefined;
    markdownAgain?: "possibly_short" | undefined;
}>;
//# sourceMappingURL=schemas.d.ts.map