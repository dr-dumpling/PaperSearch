import { type CnkiRecord } from "../../infrastructure/school/index.js";
export declare const CNKI_RECORDS_FILE = "cnki-records.json";
/** The folder's CNKI records by id; none when it has no file (or one that cannot be read). */
export declare function readCnkiRecords(folder: string): Map<string, CnkiRecord>;
/** Adds ``records`` to the folder's file (an article given again replaces its record). */
export declare function writeCnkiRecords(folder: string, records: CnkiRecord[]): void;
/** CNKI's citation count of the article (its results' 被引, empty for none yet); undefined when not a number. */
export declare function cnkiCited(record: CnkiRecord): number | undefined;
/** Its kind as the window says it, from CNKI's 来源库: 期刊, 博士论文, 硕士论文, 会议论文, 报纸; others as CNKI names them. */
export declare function kindLabel(record: CnkiRecord | undefined): string;
/** Its journal and date for the paper's name, and its kind for the window (download_batch's item fields). */
export declare function namingOf(record: CnkiRecord | undefined): {
    journal?: string;
    published?: string;
    kind?: string;
};
/**
 * The Zotero item a CNKI record makes: a journal article, or a thesis (硕士、博士: its university the results' source).
 * Authors as single-field names (Chinese names are not split into first and last), its keywords as automatic tags.
 * No library catalog: that field may be the one the user chose for the impact factor (zotero/metrics.ts).
 */
export declare function cnkiItemData(record: CnkiRecord): Record<string, unknown> & {
    itemType: string;
    title: string;
};
//# sourceMappingURL=records.d.ts.map