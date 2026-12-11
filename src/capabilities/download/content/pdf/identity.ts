import { existsSync } from "node:fs";
import { join } from "node:path";
import type { PdfIdentityStatus } from "../../../../infrastructure/pdf/PdfIdentity.js";
import { REVIEW_CODES } from "../../../../infrastructure/runlog/failureClass.js";
import { type OutputLayout, placeFile, savedSupplements } from "../../outputLayout.js";
import type { DownloadWithFallbackResult, SupplementFile } from "../../types.js";
import type { DownloadTierResult } from "./DownloadTier.js";

/**
 * The error result for a saved PDF that is not verifiably this article; null when
 * verified, or when a scan without text came from a URL naming the DOI ("source").
 */
export function identityRejection(
  identity: PdfIdentityStatus,
  path: string,
): DownloadTierResult | null {
  if (identity === "verified" || identity === "source") return null;
  const code =
    identity === "mismatch"
      ? "pdf_identity_mismatch"
      : identity === "unreadable"
        ? "invalid_pdf"
        : "pdf_identity_unverified";
  return {
    status: "error",
    code,
    message:
      identity === "mismatch"
        ? "下载文件的论文 DOI 与目标不符，已拦截并保留文件供核查。"
        : identity === "unreadable"
          ? "下载文件无法解析为可读 PDF，已保留文件供核查。"
          // Saved to be looked over when no other way brings a PDF confirmed (PDF 待核对, the user 2026-12-11).
          : "PDF 首页没认出这篇的 DOI 和题名；别的途径都没拿到首页认得出的 PDF 时，这份照常保存，算成功、PDF 待核对，请打开看一眼是不是这篇。",
    review: { path, reason: code },
  };
}

/**
 * A funnel's end with no PDF confirmed: one its first page did not confirm (PDF 待核对) saved all the same, where a
 * confirmed one would go under the paper's name (its supplementary files saved: in the paper's folder), as the user
 * decided (2026-12-11: it counts as saved, so not only in the run's diagnostics, which go after 30 days); the copy there
 * stays as ``review.path``. Undefined when there is none, or its file is gone.
 */
export function savedToCheck(
  reviews: Array<DownloadWithFallbackResult["review"]>,
  layout: OutputLayout,
  supplements: SupplementFile[] | undefined,
): { path: string; review: NonNullable<DownloadWithFallbackResult["review"]> } | undefined {
  const review = reviews.find((each) => !!each && REVIEW_CODES.has(each.reason) && existsSync(each.path));
  if (!review) return undefined;
  const home = savedSupplements({ supplements }) ? layout.paperDir : layout.fileDir;
  return { path: placeFile(review.path, join(home, `${layout.name}.pdf`), layout.paperDir), review: { ...review, saved: true } };
}
