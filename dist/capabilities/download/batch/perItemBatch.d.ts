import type { SchoolBackend } from "../../../infrastructure/school/index.js";
import type { Searchers } from "../../../registry/searchers.js";
import type { DownloadTier } from "../content/pdf/DownloadTier.js";
import type { DownloadBatchOptions, DownloadBatchResult } from "./batchTypes.js";
/** per_item: each item runs the whole funnel before the next one starts; those waiting for the end go on there. */
export declare function downloadPerItem(searchers: Searchers, options: DownloadBatchOptions, backend: SchoolBackend | undefined, log: (line: string) => void, createTiers: (backend?: SchoolBackend) => DownloadTier[], pause: (ms: number) => Promise<void>, online: () => Promise<boolean>): Promise<DownloadBatchResult>;
//# sourceMappingURL=perItemBatch.d.ts.map