/** A batch's request and result: its items and options, each item's result, the batch's totals. */
import type { FailureClass } from "../../../infrastructure/runlog/failureClass.js";
import type { DownloadContent, DownloadWithFallbackResult } from "../types.js";
import type { BatchFolderRecord } from "./batchFolder.js";
import type { ArticleType } from "../../../models/articleType.js";
export interface DownloadBatchItem {
    source?: string;
    paperId?: string;
    doi?: string;
    title?: string;
    /** Overrides the batch savePath for this item. */
    savePath?: string;
    /** Going on with a batch (resume.ts): the paper's main text saved earlier, its files go beside it. */
    mainPath?: string;
    /** The journal the paper is named with, when the caller has it (a CNKI search's record): no lookup then. */
    journal?: string;
    /** When it came out ("2026-11-20", "2026-11", "2026"), named with the journal. */
    published?: string;
    /** Its kind, said before the journal in the window (a CNKI record's 期刊, 博士论文…; records.ts). */
    kind?: string;
    /** The search result's kind of paper (article_type), as the caller passed it. */
    article_type?: ArticleType;
}
/**
 * two_phase (default): every item first tries the open stages; the items they
 * miss go through entitled access one after another, starting with the first
 * one missed while the open stages go on with the rest (the browser and the
 * school's login come within seconds, not after the whole open stretch).
 * per_item: each item runs the whole funnel before the next one starts.
 * entitled_only: skip the open stages; every item goes straight to entitled
 * access (testing the institutional route, or a list already known closed).
 */
export type DownloadBatchMode = "two_phase" | "per_item" | "entitled_only";
export interface DownloadBatchOptions {
    items: DownloadBatchItem[];
    savePath?: string;
    useEntitledAccess?: boolean;
    useSciHub?: boolean;
    mode?: DownloadBatchMode;
    /** main (default) / supplements / both / markdown (see DownloadContent). */
    content?: DownloadContent;
    /** Each paper's Markdown too (see ../content/markdown/step.ts); always for content "markdown". */
    fulltext?: boolean;
    /**
     * Another saved school for this batch alone, as the user asked (``paper-search-school
     * schools``); the configured one stays (user, 2026-11-17).
     */
    school?: string;
    /** The batch this one goes on with (resume.ts): its run ledger names it. */
    resumeOf?: string;
    /** The records kept in the batch's folder (batchFolder.ts), set by downloadBatch. */
    folderRecord?: BatchFolderRecord;
}
export interface DownloadBatchItemResult extends Omit<DownloadWithFallbackResult, "status"> {
    index: number;
    paperId: string;
    doi?: string;
    status: "ok" | "error";
    /** The search result's kind of paper, as the caller passed it. */
    articleType?: ArticleType;
}
export interface DownloadBatchResult {
    /** ok: every item succeeded; partial: some did; error: none did. */
    status: "ok" | "partial" | "error";
    mode: DownloadBatchMode;
    /** What was downloaded; "main" unless requested otherwise. */
    content: DownloadContent;
    batchId: string;
    /** two_phase only: items that went on to entitled access. */
    entitledAccessItems?: number;
    total: number;
    succeeded: number;
    failed: number;
    /** Of the failed ones, those the user's stop left undone (not tried, or cut short). */
    stoppedItems?: number;
    /**
     * Of the succeeded ones, those whose PDF came but its first page did not confirm it is this paper (PDF 待核对): kept
     * where its ``review.path`` says, to be looked over (the user, 2026-12-11).
     */
    pdfToReview?: number;
    /** Directory of the local run ledger (run.json, items.jsonl, timeline.log). */
    runLog?: string;
    /** Failed institutional downloads by class (ADR 0012). */
    failureClasses?: Partial<Record<FailureClass, number>>;
    /** two_phase: the user pressed 终止 in the window before every paper was done. */
    stopped?: boolean;
    items: DownloadBatchItemResult[];
}
//# sourceMappingURL=batchTypes.d.ts.map