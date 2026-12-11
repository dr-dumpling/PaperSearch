import type { Searchers } from "../../registry/searchers.js";
import { downloadWithFallback } from "./content/pdf/OpenAccessFallbackService.js";
import type { SchoolBackend } from "../../infrastructure/school/index.js";
import { type DownloadWithFallbackOptions } from "./types.js";
import type { DownloadBatchOptions } from "./batch/batchTypes.js";
/**
 * The folder of this download (runDownloadFolder). A caller's own serial batch, several calls with one batch id,
 * keeps the folder its first call got: remembered for two days in the run ledger's batch-folders.json. With the
 * ledger turned off every call gets its own folder.
 */
export declare function downloadRunFolder(savePath?: string, batchId?: string, now?: Date): string;
/**
 * Where a batch's own files go (its run records, the window's folder): this run's folder, or, when every paper
 * has a folder of its own (the user's grouping by topic, 2026-11-11), the folder they all sit in. Such papers
 * are saved where they were told; no run folder holds only the run records.
 */
export declare function batchSaveFolder(options: DownloadBatchOptions & {
    folderName?: string;
}, now?: Date): string;
export declare function handleDownloadPaper(args: {
    paperId: string;
    platform: string;
    savePath?: string;
    useEntitledAccess?: boolean;
    /** main (default) or markdown: the Markdown alone (its full-text package; no PDF in its place). */
    content?: DownloadWithFallbackOptions["content"];
    fulltext?: boolean;
}, searchers: Searchers, schoolBackend?: SchoolBackend): Promise<{
    content: {
        type: "text";
        text: string;
    }[];
}>;
export declare function handleDownloadWithFallback(args: Parameters<typeof downloadWithFallback>[1], searchers: Searchers, schoolBackend?: SchoolBackend): Promise<{
    content: {
        type: "text";
        text: string;
    }[];
}>;
export declare function handleDownloadBatch(args: DownloadBatchOptions & {
    resume?: string;
    folderName?: string;
    markdownAgain?: "possibly_short";
}, searchers: Searchers, schoolBackend?: SchoolBackend, 
/** Its folder when the caller has put something there first (download_cnki's records). */
folder?: string): Promise<{
    content: {
        type: "text";
        text: string;
    }[];
}>;
//# sourceMappingURL=handler.d.ts.map