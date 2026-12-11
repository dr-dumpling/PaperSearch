import { type SchoolBackend } from "../../../infrastructure/school/index.js";
import type { Searchers } from "../../../registry/searchers.js";
import type { DownloadTier } from "../content/pdf/DownloadTier.js";
import type { DownloadBatchPosition, DownloadWithFallbackOptions, DownloadWithFallbackResult } from "../types.js";
import type { DownloadBatchOptions, DownloadBatchResult } from "./batchTypes.js";
/**
 * One item of a caller's own serial batch: reported with the batch's totals after it, wherever it came from, so the
 * window shows "k / N" for the whole batch (the backend counts none itself); the last one ends the window.
 */
export declare function downloadBatchItem(searchers: Searchers, options: DownloadWithFallbackOptions & {
    batch: DownloadBatchPosition;
}, tiers: DownloadTier[], backend?: SchoolBackend): Promise<DownloadWithFallbackResult>;
/** The user pressed 终止 in the batch's window (papers not reached, or still paused, show it). */
export declare function batchStopped(result: DownloadBatchResult): boolean;
/** Download a list serially; one batch id ties it to one progress window. */
export declare function downloadBatch(searchers: Searchers, options: DownloadBatchOptions, backend?: SchoolBackend, log?: (line: string) => void, createTiers?: (backend?: SchoolBackend) => DownloadTier[], pause?: (ms: number) => Promise<void>, online?: () => Promise<boolean>, now?: () => number): Promise<DownloadBatchResult>;
//# sourceMappingURL=batch.d.ts.map