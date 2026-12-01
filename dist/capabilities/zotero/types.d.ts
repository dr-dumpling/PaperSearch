/** A thing of the library as Zotero's interface gives it (an item, a collection, a saved search). */
export interface ZoteroObject {
    key: string;
    version: number;
    data: Record<string, any>;
    meta?: {
        creatorSummary?: string;
        parsedDate?: string;
        numChildren?: number;
        numItems?: number;
        numCollections?: number;
    };
    /** attachment (a regular item's): the attachment Zotero opens first for it, and that file's type. */
    links?: Record<string, {
        href?: string;
        type?: string;
        attachmentType?: string;
    } | undefined>;
}
export interface ZoteroCollection {
    key: string;
    name: string;
    /** "parent/child": what tells two collections of one name apart. */
    path: string;
    parent?: string;
    /** The items directly in it. */
    items: number;
}
/** One item as a listing shows it. */
export interface ZoteroItemSummary {
    key: string;
    itemType: string;
    title: string;
    firstAuthor: string;
    year: string;
    journal: string;
    doi: string;
    pmid: string;
    /** The paths of the collections it is in. */
    collections: string[];
    tags: string[];
    /** It has a PDF among its attachments. */
    pdf: boolean;
    /** Its attachments and notes, how many (the item's own count: listing them takes Zotero long). */
    children: number;
}
export interface ZoteroAttachment {
    key: string;
    title: string;
    /** imported_file, imported_url (stored in Zotero), linked_file, linked_url. */
    linkMode: string;
    contentType?: string;
    filename?: string;
    /** Where the file is on this computer. */
    path?: string;
    url?: string;
    md5?: string;
}
/** One item in full: the listing's line with its attachments and notes themselves. */
export interface ZoteroItemDetails extends ZoteroItemSummary {
    /** Every field Zotero has for it. */
    fields: Record<string, unknown>;
    attachments: ZoteroAttachment[];
    notes: Array<{
        key: string;
        text: string;
    }>;
    annotations: Array<{
        key: string;
        attachment: string;
        type: string;
        text?: string;
        comment?: string;
        color?: string;
        page?: string;
    }>;
    /** The text Zotero indexed for its PDF, when asked for. */
    fulltext?: {
        attachment: string;
        chars: number;
        text: string;
        truncated?: boolean;
    };
}
export interface ZoteroDuplicateGroup {
    by: "doi" | "title";
    /** The DOI, or the title, they share. */
    value: string;
    /** Oldest first. */
    items: Array<ZoteroItemSummary & {
        dateAdded: string;
    }>;
}
//# sourceMappingURL=types.d.ts.map