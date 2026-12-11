/** A batch's papers as requests, run-record entries and results, and the batch's summary of them. */
import { type RunItem, RunLedger } from "../../../infrastructure/runlog/RunLedger.js";
import { type SchoolBackend } from "../../../infrastructure/school/index.js";
import type { DownloadBatchPosition, DownloadWithFallbackOptions, DownloadWithFallbackResult } from "../types.js";
import { failure } from "./batchSummary.js";
import type { DownloadBatchItem, DownloadBatchItemResult, DownloadBatchMode, DownloadBatchOptions, DownloadBatchResult } from "./batchTypes.js";
export declare const AWAY_NOTICE = "[\u6279\u91CF] \u8FD9\u4E00\u7BC7\u7B49\u4F60\u767B\u5F55\u6216\u9A8C\u8BC1\u5DF2\u5230\u65F6\u9650\uFF1B\u540E\u9762\u7684\u7BC7\u76EE\u9047\u5230\u767B\u5F55\u6216\u9A8C\u8BC1\u53EA\u7B49 60 \u79D2\uFF0C\u4F60\u5728\u767B\u5F55\u9875\u5F00\u59CB\u8F93\u5165\u5C31\u7167\u5E38\u7B49";
export declare const STOP_NOTICE = "[\u6279\u91CF] \u5DF2\u5728\u8FDB\u5EA6\u7A97\u53E3\u7EC8\u6B62\u4EFB\u52A1\uFF0C\u5269\u4E0B\u7684\u7BC7\u76EE\u4E0D\u518D\u4E0B\u8F7D";
/** An item's own journal and date as the paper's naming metadata (``outputMetadata``); undefined without a journal. */
export declare function itemMetadata(item: DownloadBatchItem): DownloadWithFallbackOptions["outputMetadata"];
export declare function itemOptions(item: DownloadBatchItem, options: DownloadBatchOptions): DownloadWithFallbackOptions & {
    doi: string;
};
/**
 * A paper of a batch run one after another finished: the window's counts after it (``options.batch``: its position, the
 * counts before it). The backend counts none of a batch's papers itself, also those it downloaded: they come with
 * their counts, and the batch may hold one for a later try or ask for its Markdown next (Windows, 2026-12-10: counted
 * there, the counts went back). ``end``: the last one ends the window (a caller's own serial batch); a batch of
 * download_batch ends with its results alone (reportBatchResults), its last paper's counts with them: an end here
 * too showed the finished card twice, and ended a 接着下's window before its last batch (Windows, 2026-12-10).
 */
export declare function reportBatchItem(options: DownloadWithFallbackOptions & {
    batch: DownloadBatchPosition;
}, result: DownloadWithFallbackResult, backend?: SchoolBackend, end?: boolean): Promise<void>;
export declare function runItem(index: number, request: DownloadWithFallbackOptions): RunItem;
/**
 * A failed paper's class and reason, as the failed list names them (batchSummary.failure);
 * undefined for a saved paper or one the stop left undone. Every failed paper is in a class: a
 * batch of the Markdown alone counted only those whose step ended in an error, "失败 6" beside
 * classes of 1 (AHA, 2026-11-17).
 */
export declare function failedAs(item: DownloadBatchItemResult, content?: DownloadBatchResult["content"]): ReturnType<typeof failure> | undefined;
/**
 * A batch's paper into its run record, as the batch counts it: one the user's stop left undone (``stoppedItem``) says so,
 * its notes no longer saying the batch goes on with it (``stoppedNote``), and the batch folder's list writes 已终止 for
 * it (Windows, 2026-12-10: 失败 · 达到每小时下载上限 for the paper waiting for its hour, 失败 with no reason for those not
 * reached).
 */
export declare function recordItem(ledger: RunLedger | null | undefined, item: RunItem, result: DownloadWithFallbackResult): void;
/** Request options that report each stage of ``item`` to the ledger. */
export declare function recorded<T extends DownloadWithFallbackOptions>(request: T, ledger: RunLedger | null, item: RunItem): T;
/**
 * A batch's end (user, 2026-11-23): the papers whose Markdown was saved without figures that did not download get
 * those figures once more (figuresOnceMore); still missing, the Markdown stays saved with them marked in it. Each
 * paper's record waits for this, to say how it ended.
 */
export declare function figuresAtTheEnd(papers: Array<{
    result: DownloadWithFallbackResult;
    request: DownloadWithFallbackOptions;
}>, log: (line: string) => void, ledger: RunLedger | null): Promise<void>;
export declare function openLedger(mode: string, batchId: string, options: DownloadBatchOptions, log: (line: string) => void): RunLedger | null;
export declare function itemResult(result: DownloadWithFallbackResult, index: number, options: DownloadWithFallbackOptions & {
    doi: string;
}): DownloadBatchItemResult;
export declare function summary(mode: DownloadBatchMode, batchId: string, items: DownloadBatchItemResult[], extra?: Partial<DownloadBatchResult>): DownloadBatchResult;
/** An item a lane could not finish: the error stands as its result; the other lane goes on. */
export declare function laneError(stage: string, error: unknown): DownloadWithFallbackResult;
//# sourceMappingURL=batchItems.d.ts.map