import type { ZoteroClient } from "./ZoteroClient.js";
export type ZoteroItemData = Record<string, unknown> & {
    itemType: string;
    title: string;
};
/** A work as Crossref's API gives it, or as doi.org gives it in CSL JSON (the same fields, single or in lists). */
export declare function itemFromWork(work: Record<string, unknown>, doi: string): ZoteroItemData;
/** PubMed's summary of an article, for a paper with a PMID and no DOI. */
export declare function itemFromPubMed(summary: Record<string, unknown>, pmid: string): ZoteroItemData;
export interface PaperIds {
    doi?: string;
    pmid?: string;
    title?: string;
}
export type MetadataSource = (ids: PaperIds) => Promise<ZoteroItemData | undefined>;
/** The record of a paper from its DOI or PMID; undefined when neither registry has it (or the network does not answer). */
export declare const paperMetadata: MetadataSource;
/** What is known without a registry: the identifiers and the title the download recorded. */
export declare function bareItem(ids: PaperIds): ZoteroItemData;
/** The fields this Zotero has for an item type (asked once a type). */
export declare function fieldsOf(client: ZoteroClient, type: string): Promise<Set<string>>;
/**
 * The item with only the fields this Zotero has for its type: empty ones dropped, a DOI or PMID
 * the type has no field for kept as a line of Extra (where Zotero itself reads them from).
 */
export declare function fitted(client: ZoteroClient, item: ZoteroItemData): Promise<ZoteroItemData>;
//# sourceMappingURL=itemData.d.ts.map