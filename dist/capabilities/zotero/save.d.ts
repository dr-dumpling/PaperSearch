import { ZoteroClient } from "./ZoteroClient.js";
import { type MetadataSource } from "./itemData.js";
import { type MetricSettings, type MetricSources } from "./metrics.js";
import type { ZoteroCollection } from "./types.js";
/** A paper to save, with the files there are for it. */
export interface PaperToSave {
    doi?: string;
    pmid?: string;
    title?: string;
    year?: string;
    /** Its full-text PDF on this computer. */
    pdf?: string;
    /** Its supplementary files. */
    supplements?: Array<{
        file: string;
        label?: string;
    }>;
    /** It comes from a download's records: with no file saved, there is nothing of it to put into Zotero. */
    fromDownload?: boolean;
    /** Its item as made already (a CNKI article's, from its search record): no metadata lookup. */
    record?: Record<string, unknown> & {
        itemType: string;
        title: string;
    };
    /** How many cite it, as its source counts them (CNKI's 被引): its citations, without Crossref. */
    citedBy?: number;
}
export interface SaveOptions {
    /** A download_batch folder: its records say each paper's DOI, PDF and supplementary files. */
    folder?: string;
    dois?: string[];
    pmids?: string[];
    papers?: PaperToSave[];
    /** The collection to put them in: its name, path or key; made when it is not there. */
    collection?: string;
    /** Tags for the items made new. */
    tags?: string[];
    /** Supplementary files too; the user's switch when not given. */
    supplements?: boolean;
    /** An item that already has a PDF: left as it is ("skip"), or given this one too ("add"). */
    existingPdf?: "skip" | "add";
    /** Only what would be done. */
    dryRun?: boolean;
    /** The journal's impact factor and zone and the citations written into empty fields; the user's switch when not given. */
    metrics?: boolean;
    /** Where they go and which zone: the user's choice when not given. */
    metricSettings?: MetricSettings;
    metricSources?: MetricSources;
    metadata?: MetadataSource;
    /** How long after the writes the attachments' names are read again (a renaming plugin acts a moment later). */
    settleMs?: number;
}
/**
 * new: not in the library, made new. add_pdf: there without a PDF, this one added.
 * has_pdf: there with a PDF, left as it is unless existingPdf is "add". add_files: there, and only
 * supplementary files to add. in_library: there, nothing to add. not_downloaded: no file of it was saved.
 */
export type SaveKind = "new" | "add_pdf" | "has_pdf" | "add_files" | "in_library" | "not_downloaded";
export interface SaveRow {
    doi: string;
    pmid?: string;
    title: string;
    kind: SaveKind;
    /** The item it is, or was made. */
    item?: string;
    /** How it was found in the library. */
    foundBy?: "doi" | "pmid" | "title";
    /** Other items of the library that are the same paper. */
    alsoIn?: string[];
    pdf?: string;
    supplements: number;
    /** After the writes: what was done. */
    done?: "created" | "attached" | "left" | "collected" | "failed";
    attached?: Array<{
        key: string;
        title: string;
        filename: string;
    }>;
    /** Where Zotero shows it. */
    link?: string;
    error?: string;
    /** What to tell the user about it. */
    notes?: string[];
    /** The impact factor, zone and citations written: field → value. */
    metrics?: Record<string, string>;
}
export interface SaveResult {
    dryRun: boolean;
    collection?: {
        path: string;
        key?: string;
        created?: boolean;
    };
    counts: Record<SaveKind, number> & {
        papers: number;
        supplementFiles: number;
    };
    /** The counts as the user is told them. */
    summary: string[];
    rows: SaveRow[];
    /** After the writes. */
    written?: {
        created: number;
        attached: number;
        files: number;
        failed: number;
        metrics?: number;
    };
}
/** The papers of a download_batch folder, from its records: each one's PDF and saved supplementary files. */
export declare function papersOfFolder(folder: string): PaperToSave[];
/**
 * The counts as zotero_save's first line says them, all in English (it read "将存进分类…，共 2 篇： 新建 1 篇 … Nothing
 * was written (dryRun).", 2026-12-09): where they go and how many of each kind, by the kinds' own names. ``summary``
 * stays the user's lines, in their words.
 */
export declare function countsLine(result: Pick<SaveResult, "dryRun" | "collection" | "counts">, add: boolean): string;
/** The collection of a path, each level made when it is not there ("parent/child"). */
export declare function ensureCollection(client: ZoteroClient, wanted: string): Promise<{
    collection: ZoteroCollection;
    created: boolean;
}>;
export declare function saveToZotero(client: ZoteroClient, options: SaveOptions): Promise<SaveResult>;
//# sourceMappingURL=save.d.ts.map