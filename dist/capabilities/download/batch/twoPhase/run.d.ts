/** A two-phase batch run: its state made, its two lanes, its end. */
import type { SchoolBackend } from "../../../../infrastructure/school/index.js";
import type { Searchers } from "../../../../registry/searchers.js";
import type { DownloadTier } from "../../content/pdf/DownloadTier.js";
import type { DownloadBatchOptions, DownloadBatchResult } from "../batchTypes.js";
/**
 * two_phase (and entitled_only): the open-access lane and the browser's lane at once, then the batch's end
 * (endOfBatch.ts). Every step works on one BatchState (state.ts).
 */
export declare function downloadTwoPhase(searchers: Searchers, options: DownloadBatchOptions, backend: SchoolBackend | undefined, log: (line: string) => void, createTiers: (backend?: SchoolBackend) => DownloadTier[], mode?: "two_phase" | "entitled_only", pause?: (ms: number) => Promise<void>, online?: () => Promise<boolean>, now?: () => number): Promise<DownloadBatchResult>;
//# sourceMappingURL=run.d.ts.map