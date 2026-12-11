import type { NotPdfKind } from "../../../../../infrastructure/pdf/PdfDownload.js";
export type OaHostPolicy = "http" | "browser" | "excluded" | "preprint";
export declare function oaHostPolicy(url: string): OaHostPolicy;
/** A host whose verification page or web page means "a browser may get it" (PLAIN_FIRST_HOSTS). */
export declare function browserFallsBack(url: string): boolean;
/** An open copy that was not downloaded: its host, why, and what answered instead of a PDF. */
export interface OpenCopyFailure {
    host: string;
    message: string;
    kind?: NotPdfKind;
}
/**
 * The failure code of an open stage whose copies all failed: a verification page (被网站拦截) over a web
 * page or another file instead of a PDF (网站给的不是 PDF); none for other errors (refused, not found, timed out).
 */
export declare function openCopyFailureCode(failures: OpenCopyFailure[]): string | undefined;
//# sourceMappingURL=oaHosts.d.ts.map