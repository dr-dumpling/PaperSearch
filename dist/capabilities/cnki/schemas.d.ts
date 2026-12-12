import { z } from "zod";
export declare const SearchCnkiSchema: z.ZodEffects<z.ZodEffects<z.ZodEffects<z.ZodEffects<z.ZodObject<{
    query: z.ZodOptional<z.ZodString>;
    field: z.ZodDefault<z.ZodOptional<z.ZodEnum<["SU", "TKA", "KY", "TI", "FT", "AU", "AF", "AB", "LY", "DOI"]>>>;
    type: z.ZodDefault<z.ZodOptional<z.ZodEnum<["all", "journal", "thesis", "conference", "newspaper"]>>>;
    pages: z.ZodDefault<z.ZodOptional<z.ZodNumber>>;
    conditions: z.ZodOptional<z.ZodArray<z.ZodObject<{
        field: z.ZodEffects<z.ZodEnum<["SU", "TKA", "KY", "TI", "FT", "AU", "AF", "AB", "LY", "DOI", "FU", "RP", "FI"]>, "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI", unknown>;
        values: z.ZodEffects<z.ZodArray<z.ZodString, "many">, string[], unknown>;
        op: z.ZodOptional<z.ZodEffects<z.ZodEnum<["AND", "OR", "NOT"]>, "AND" | "OR" | "NOT", unknown>>;
    }, "strip", z.ZodTypeAny, {
        values: string[];
        field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI";
        op?: "AND" | "OR" | "NOT" | undefined;
    }, {
        values?: unknown;
        field?: unknown;
        op?: unknown;
    }>, "many">>;
    yearFrom: z.ZodOptional<z.ZodNumber>;
    yearTo: z.ZodOptional<z.ZodNumber>;
    degree: z.ZodOptional<z.ZodEnum<["doctoral", "master"]>>;
}, "strip", z.ZodTypeAny, {
    type: "conference" | "thesis" | "all" | "journal" | "newspaper";
    pages: number;
    field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI";
    query?: string | undefined;
    degree?: "doctoral" | "master" | undefined;
    conditions?: {
        values: string[];
        field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI";
        op?: "AND" | "OR" | "NOT" | undefined;
    }[] | undefined;
    yearFrom?: number | undefined;
    yearTo?: number | undefined;
}, {
    type?: "conference" | "thesis" | "all" | "journal" | "newspaper" | undefined;
    pages?: number | undefined;
    query?: string | undefined;
    field?: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | undefined;
    degree?: "doctoral" | "master" | undefined;
    conditions?: {
        values?: unknown;
        field?: unknown;
        op?: unknown;
    }[] | undefined;
    yearFrom?: number | undefined;
    yearTo?: number | undefined;
}>, {
    type: "conference" | "thesis" | "all" | "journal" | "newspaper";
    pages: number;
    field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI";
    query?: string | undefined;
    degree?: "doctoral" | "master" | undefined;
    conditions?: {
        values: string[];
        field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI";
        op?: "AND" | "OR" | "NOT" | undefined;
    }[] | undefined;
    yearFrom?: number | undefined;
    yearTo?: number | undefined;
}, {
    type?: "conference" | "thesis" | "all" | "journal" | "newspaper" | undefined;
    pages?: number | undefined;
    query?: string | undefined;
    field?: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | undefined;
    degree?: "doctoral" | "master" | undefined;
    conditions?: {
        values?: unknown;
        field?: unknown;
        op?: unknown;
    }[] | undefined;
    yearFrom?: number | undefined;
    yearTo?: number | undefined;
}>, {
    type: "conference" | "thesis" | "all" | "journal" | "newspaper";
    pages: number;
    field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI";
    query?: string | undefined;
    degree?: "doctoral" | "master" | undefined;
    conditions?: {
        values: string[];
        field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI";
        op?: "AND" | "OR" | "NOT" | undefined;
    }[] | undefined;
    yearFrom?: number | undefined;
    yearTo?: number | undefined;
}, {
    type?: "conference" | "thesis" | "all" | "journal" | "newspaper" | undefined;
    pages?: number | undefined;
    query?: string | undefined;
    field?: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | undefined;
    degree?: "doctoral" | "master" | undefined;
    conditions?: {
        values?: unknown;
        field?: unknown;
        op?: unknown;
    }[] | undefined;
    yearFrom?: number | undefined;
    yearTo?: number | undefined;
}>, {
    type: "conference" | "thesis" | "all" | "journal" | "newspaper";
    pages: number;
    field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI";
    query?: string | undefined;
    degree?: "doctoral" | "master" | undefined;
    conditions?: {
        values: string[];
        field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI";
        op?: "AND" | "OR" | "NOT" | undefined;
    }[] | undefined;
    yearFrom?: number | undefined;
    yearTo?: number | undefined;
}, {
    type?: "conference" | "thesis" | "all" | "journal" | "newspaper" | undefined;
    pages?: number | undefined;
    query?: string | undefined;
    field?: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | undefined;
    degree?: "doctoral" | "master" | undefined;
    conditions?: {
        values?: unknown;
        field?: unknown;
        op?: unknown;
    }[] | undefined;
    yearFrom?: number | undefined;
    yearTo?: number | undefined;
}>, {
    type: "conference" | "thesis" | "all" | "journal" | "newspaper";
    pages: number;
    field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI";
    query?: string | undefined;
    degree?: "doctoral" | "master" | undefined;
    conditions?: {
        values: string[];
        field: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | "FU" | "RP" | "FI";
        op?: "AND" | "OR" | "NOT" | undefined;
    }[] | undefined;
    yearFrom?: number | undefined;
    yearTo?: number | undefined;
}, {
    type?: "conference" | "thesis" | "all" | "journal" | "newspaper" | undefined;
    pages?: number | undefined;
    query?: string | undefined;
    field?: "SU" | "TKA" | "KY" | "TI" | "FT" | "AU" | "AF" | "AB" | "LY" | "DOI" | undefined;
    degree?: "doctoral" | "master" | undefined;
    conditions?: {
        values?: unknown;
        field?: unknown;
        op?: unknown;
    }[] | undefined;
    yearFrom?: number | undefined;
    yearTo?: number | undefined;
}>;
export declare const DownloadCnkiSchema: z.ZodObject<{
    items: z.ZodArray<z.ZodObject<{
        id: z.ZodEffects<z.ZodString, string, string>;
        title: z.ZodString;
        doi: z.ZodOptional<z.ZodString>;
        journal: z.ZodOptional<z.ZodString>;
        published: z.ZodOptional<z.ZodString>;
        date: z.ZodOptional<z.ZodString>;
        source: z.ZodOptional<z.ZodString>;
        authors: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
        keywords: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
        issn: z.ZodOptional<z.ZodString>;
        year: z.ZodOptional<z.ZodString>;
        volume: z.ZodOptional<z.ZodString>;
        issue: z.ZodOptional<z.ZodString>;
        pages: z.ZodOptional<z.ZodString>;
        abstract: z.ZodOptional<z.ZodString>;
        affiliations: z.ZodOptional<z.ZodString>;
        reference: z.ZodOptional<z.ZodString>;
        database: z.ZodOptional<z.ZodString>;
        cited: z.ZodOptional<z.ZodString>;
        downloads: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        id: string;
        title: string;
        source?: string | undefined;
        abstract?: string | undefined;
        database?: string | undefined;
        issue?: string | undefined;
        journal?: string | undefined;
        date?: string | undefined;
        cited?: string | undefined;
        downloads?: string | undefined;
        doi?: string | undefined;
        issn?: string | undefined;
        year?: string | undefined;
        volume?: string | undefined;
        pages?: string | undefined;
        published?: string | undefined;
        affiliations?: string | undefined;
        reference?: string | undefined;
        authors?: string[] | undefined;
        keywords?: string[] | undefined;
    }, {
        id: string;
        title: string;
        source?: string | undefined;
        abstract?: string | undefined;
        database?: string | undefined;
        issue?: string | undefined;
        journal?: string | undefined;
        date?: string | undefined;
        cited?: string | undefined;
        downloads?: string | undefined;
        doi?: string | undefined;
        issn?: string | undefined;
        year?: string | undefined;
        volume?: string | undefined;
        pages?: string | undefined;
        published?: string | undefined;
        affiliations?: string | undefined;
        reference?: string | undefined;
        authors?: string[] | undefined;
        keywords?: string[] | undefined;
    }>, "many">;
    savePath: z.ZodOptional<z.ZodString>;
    folderName: z.ZodOptional<z.ZodString>;
    school: z.ZodOptional<z.ZodString>;
    content: z.ZodOptional<z.ZodUnion<[z.ZodString, z.ZodArray<z.ZodString, "many">]>>;
}, "strip", z.ZodTypeAny, {
    items: {
        id: string;
        title: string;
        source?: string | undefined;
        abstract?: string | undefined;
        database?: string | undefined;
        issue?: string | undefined;
        journal?: string | undefined;
        date?: string | undefined;
        cited?: string | undefined;
        downloads?: string | undefined;
        doi?: string | undefined;
        issn?: string | undefined;
        year?: string | undefined;
        volume?: string | undefined;
        pages?: string | undefined;
        published?: string | undefined;
        affiliations?: string | undefined;
        reference?: string | undefined;
        authors?: string[] | undefined;
        keywords?: string[] | undefined;
    }[];
    school?: string | undefined;
    content?: string | string[] | undefined;
    savePath?: string | undefined;
    folderName?: string | undefined;
}, {
    items: {
        id: string;
        title: string;
        source?: string | undefined;
        abstract?: string | undefined;
        database?: string | undefined;
        issue?: string | undefined;
        journal?: string | undefined;
        date?: string | undefined;
        cited?: string | undefined;
        downloads?: string | undefined;
        doi?: string | undefined;
        issn?: string | undefined;
        year?: string | undefined;
        volume?: string | undefined;
        pages?: string | undefined;
        published?: string | undefined;
        affiliations?: string | undefined;
        reference?: string | undefined;
        authors?: string[] | undefined;
        keywords?: string[] | undefined;
    }[];
    school?: string | undefined;
    content?: string | string[] | undefined;
    savePath?: string | undefined;
    folderName?: string | undefined;
}>;
//# sourceMappingURL=schemas.d.ts.map