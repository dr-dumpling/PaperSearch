import type { SchoolBackend } from "../../../infrastructure/school/index.js";
import type { Searchers } from "../../../registry/searchers.js";
import type { DownloadTier } from "../content/pdf/DownloadTier.js";
import type { DownloadBatchOptions, DownloadBatchResult } from "./batchTypes.js";
/**
 * content "supplements" or "markdown": every item, one after another, without the main
 * text's stages: its supplementary files, its Markdown (the full-text package, no PDF in
 * its place: user, 2026-11-16), or both (user, 2026-11-14).
 */
export declare function downloadSerialBatch(options: DownloadBatchOptions, backend: SchoolBackend | undefined, log: (line: string) => void, searchers: Searchers, createTiers: (backend?: SchoolBackend) => DownloadTier[], pause: (ms: number) => Promise<void>, online: () => Promise<boolean>): Promise<DownloadBatchResult>;
//# sourceMappingURL=serialBatch.d.ts.map