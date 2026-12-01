import { ZoteroClient } from "./ZoteroClient.js";
import type { ZoteroCollection, ZoteroDuplicateGroup, ZoteroItemDetails, ZoteroItemSummary, ZoteroObject } from "./types.js";
/** What a quick search or a listing gives at most in a tool's answer, unless more is asked for. */
export declare const DEFAULT_LIMIT = 200;
export declare const normalDoi: (doi: unknown) => string;
/** A title as two spellings of it compare: letters and digits only, lower case. */
export declare const normalTitle: (title: unknown) => string;
/** The DOI of an item: its field, or the line of Extra that item types without the field keep it in. */
export declare const doiOf: (data: Record<string, any>) => string;
/** The PMID: its own field since Zotero 10, a line of Extra before. */
export declare const pmidOf: (data: Record<string, any>) => string;
export declare const yearOf: (item: ZoteroObject) => string;
/**
 * The paper's PDF among an item's attachments: stored in Zotero or linked from disk, not a link to a
 * web page, and not a supplementary file that happens to be a PDF (its title says Supplementary).
 */
export declare const isPdf: (child: ZoteroObject) => boolean;
/** Every collection with its path ("parent/child"). */
export declare function listCollections(client: ZoteroClient): Promise<ZoteroCollection[]>;
/** The collection meant by its key, its path ("parent/child") or its name when only one has it. */
export declare function findCollection(collections: ZoteroCollection[], wanted: string): ZoteroCollection;
/** One item as a listing shows it. pdf: whether it has the paper's PDF (withPdf for many, its children for one). */
export declare function summarize(item: ZoteroObject, pdf: boolean, collectionPaths?: ReadonlyMap<string, string>): ZoteroItemSummary;
export interface ListOptions {
    collection?: string;
    /** The collections inside it too. */
    subcollections?: boolean;
    query?: string;
    /** The query also against every field and the indexed full text, not title, creator and year alone. */
    fulltext?: boolean;
    tag?: string;
    /** Only the items without a PDF. */
    missingPdf?: boolean;
    /** The trash, not the library. */
    trash?: boolean;
    /** A saved search, by its name or key. */
    savedSearch?: string;
    limit?: number;
}
export interface Listing {
    collection?: string;
    /** How many items fit what was asked; ``items`` holds at most ``limit`` of them. */
    count: number;
    truncated?: boolean;
    items: ZoteroItemSummary[];
    /** The DOIs of all of them (not only the ones shown): what a download is asked for. */
    dois: string[];
    /** How many of them have no DOI. */
    withoutDoi: number;
}
/** The items of a collection, a search, a tag, the trash or a saved search; the whole library when nothing is asked. */
export declare function listItems(client: ZoteroClient, options?: ListOptions): Promise<Listing>;
export interface Wanted {
    doi?: string;
    pmid?: string;
    title?: string;
    year?: string;
}
/**
 * The items of the library that are this paper: by DOI, then by PMID, then by title and year
 * (the same title, and the same year when both have one). Every match is listed; the first is
 * the one a save uses.
 */
export declare function findPaper(client: ZoteroClient, wanted: Wanted): Promise<Array<{
    item: ZoteroObject;
    by: "doi" | "pmid" | "title";
}>>;
/** For each DOI and PMID asked, the items that are it; and the ones not in the library. */
export declare function lookup(client: ZoteroClient, ids: {
    dois?: string[];
    pmids?: string[];
}): Promise<{
    found: Array<{
        id: string;
        items: ZoteroItemSummary[];
    }>;
    missing: string[];
}>;
/** The item of a key, a DOI, a PMID or a title; with ``trash``, one in the trash too (to restore it). */
export declare function itemOf(client: ZoteroClient, wanted: string, options?: {
    trash?: boolean;
}): Promise<ZoteroObject>;
export declare function itemDetails(client: ZoteroClient, wanted: string, options?: {
    fulltext?: boolean;
    maxChars?: number;
}): Promise<ZoteroItemDetails>;
/** The items that are one paper more than once: by DOI, then by title and year among the rest. Listed, never merged. */
export declare function findDuplicates(client: ZoteroClient, options?: {
    collection?: string;
}): Promise<{
    collection?: string;
    groups: ZoteroDuplicateGroup[];
}>;
/** The formats Zotero's translators write. */
export declare const EXPORT_FORMATS: readonly ["bibtex", "biblatex", "ris", "csljson", "csv", "mods", "refer", "tei", "rdf_zotero"];
export interface ExportOptions {
    items?: string[];
    collection?: string;
    /** One of EXPORT_FORMATS; "bibliography" (the entries, in a citation style); "citation" (the in-text citations). */
    format: string;
    /** A citation style ("apa", "vancouver", "nature"); Zotero's default when not given. */
    style?: string;
    /** A file to write the result into. */
    output?: string;
}
/** Zotero's own export of items or a collection; a bibliography or citations in a style. */
export declare function exportItems(client: ZoteroClient, options: ExportOptions): Promise<{
    format: string;
    count: number;
    text: string;
    html?: string;
    output?: string;
}>;
//# sourceMappingURL=library.d.ts.map