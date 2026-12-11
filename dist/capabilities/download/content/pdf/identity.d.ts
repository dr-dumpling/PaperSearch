import type { PdfIdentityStatus } from "../../../../infrastructure/pdf/PdfIdentity.js";
import { type OutputLayout } from "../../outputLayout.js";
import type { DownloadWithFallbackResult, SupplementFile } from "../../types.js";
import type { DownloadTierResult } from "./DownloadTier.js";
/**
 * The error result for a saved PDF that is not verifiably this article; null when
 * verified, or when a scan without text came from a URL naming the DOI ("source").
 */
export declare function identityRejection(identity: PdfIdentityStatus, path: string): DownloadTierResult | null;
/**
 * A funnel's end with no PDF confirmed: one its first page did not confirm (PDF 待核对) saved all the same, where a
 * confirmed one would go under the paper's name (its supplementary files saved: in the paper's folder), as the user
 * decided (2026-12-11: it counts as saved, so not only in the run's diagnostics, which go after 30 days); the copy there
 * stays as ``review.path``. Undefined when there is none, or its file is gone.
 */
export declare function savedToCheck(reviews: Array<DownloadWithFallbackResult["review"]>, layout: OutputLayout, supplements: SupplementFile[] | undefined): {
    path: string;
    review: NonNullable<DownloadWithFallbackResult["review"]>;
} | undefined;
//# sourceMappingURL=identity.d.ts.map