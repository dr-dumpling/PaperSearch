import type { SchoolInvocationOutcome } from "./types.js";
export declare class SchoolToolResultError extends Error {
    readonly code: "cache_clear_failed" | "invalid_download_result";
    readonly detail: string;
    /** ``detail``: the tool's own error text, when it answered with one (errorDetail). */
    constructor(code: "cache_clear_failed" | "invalid_download_result", detail?: string);
}
/**
 * An error's text for the paper's record: one line of at most 300 characters, each word in it that holds an address,
 * a path or a credential-like name given as "…". A call that failed kept no reason before (Windows, 2026-12-08: a
 * paper's supplementary files failed in 0.8 s, its record saying invalid_download_result alone).
 */
export declare function errorDetail(text: string): string;
export declare function normalizeCacheClearResult(result: unknown): void;
export declare function normalizeDownloadResult(result: unknown, identifier: string, outputDir?: string, diagnosticsDir?: string): SchoolInvocationOutcome;
//# sourceMappingURL=SchoolResultNormalizer.d.ts.map