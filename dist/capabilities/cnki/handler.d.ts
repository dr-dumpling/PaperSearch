import type { Searchers } from "../../registry/searchers.js";
import type { CnkiCondition, CnkiRecord, SchoolBackend } from "../../infrastructure/school/index.js";
/** search_cnki: CNKI's search through the backend (school_cnki_search). */
export declare function handleSearchCnki(args: {
    query?: string;
    field?: string;
    type?: string;
    pages?: number;
    conditions?: CnkiCondition[];
    yearFrom?: number;
    yearTo?: number;
    degree?: string;
}, backend?: SchoolBackend): Promise<{
    content: {
        type: "text";
        text: string;
    }[];
}>;
/**
 * download_cnki: the articles as a batch through the school alone (download_batch's entitled_only), one after another;
 * their search records kept in the batch's folder (cnki/records.ts) for 接着下 and zotero_save.
 */
export declare function handleDownloadCnki(args: {
    items: Array<CnkiRecord & {
        published?: string;
    }>;
    savePath?: string;
    folderName?: string;
    school?: string;
    content?: string | string[];
}, searchers: Searchers, backend?: SchoolBackend): Promise<{
    content: {
        type: "text";
        text: string;
    }[];
}>;
//# sourceMappingURL=handler.d.ts.map