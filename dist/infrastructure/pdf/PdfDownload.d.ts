export interface PdfDownloadOptions {
    /** Only the final preprint tier may fetch arXiv PDFs. */
    allowPreprint?: boolean;
    headers?: Record<string, string>;
    /** Overall request timeout; defaults to TIMEOUTS.DOWNLOAD. */
    timeoutMs?: number;
    /** Stops the download and removes the partial file; defaults to the running stage's (stageSignal.ts). */
    signal?: AbortSignal;
}
/**
 * What answered instead of a PDF. "verification": a bot check (Cloudflare, Imperva, AWS WAF, a
 * proof-of-work page), which a browser may pass; "web_page": an ordinary page (a record or landing
 * page, a viewer wrapping the PDF, a dead link's "not found" page); "empty": nothing at all. Until
 * 2026-12-07 every HTML answer was called a challenge page: of 13 such open-access copies only 7
 * were bot checks. "other_file": a file of another kind (a Word document a
 * repository gave for its record, 2026-12-09), which declares no PDF to read either.
 */
export type NotPdfKind = "verification" | "web_page" | "other_file" | "empty";
export declare class PdfNotReturnedError extends Error {
    readonly kind: NotPdfKind;
    constructor(kind: NotPdfKind, message: string);
}
/** The request for the PDF failed: the server's HTTP status when it answered (a 5xx; a 4xx is read as a page). */
export declare class PdfRequestError extends Error {
    readonly status?: number | undefined;
    constructor(message: string, status?: number | undefined);
}
export declare function isVerificationPage(snippet: string, headers?: Record<string, unknown>): boolean;
export declare function safeFilename(value: string, fallback?: string): string;
export declare function isPdfBuffer(buffer: Buffer, contentType?: string): boolean;
/**
 * Validate a completed PDF using the same strong boundary applied to delegated
 * downloads: plausible size, an exact `%PDF-` header, and a trailing `%%EOF`
 * marker. This validates bytes on disk rather than trusting a URL or response
 * content type.
 */
export declare function isValidPdfFile(filePath: string, minBytes?: number): boolean;
/** A PDF from ``pdfUrl`` into ``savePath``, within its site's limit of requests at once (hostGate.ts). */
export declare function downloadPdfFromUrl(pdfUrl: string, savePath: string, filenameHint: string, options?: PdfDownloadOptions): Promise<string>;
//# sourceMappingURL=PdfDownload.d.ts.map