/**
 * 补充材料缺了哪些、为什么：批量结束时窗口和清单上“补充材料没下全”的原因。
 */
import { classifyFailureCode } from "../../../../infrastructure/runlog/failureClass.js";
import { supplementShortReason, type SchoolBatchResults } from "../../../../infrastructure/school/index.js";
import type { DownloadBatchItemResult, DownloadBatchResult } from "../../batch/batchTypes.js";

/** Supplement outcomes that are no shortfall: the user or the batch ended them. */
const NOT_A_SHORTFALL = new Set(["batch_stopped", "user_skipped", "cancelled"]);

/**
 * The reason a paper whose main text was saved still lacks supplementary files:
 * its first file not saved, a real failure before "no rule for this site".
 * A paper without its main text is told by its main text's reason instead.
 */
export function supplementShortfall(item: DownloadBatchItemResult): string | undefined {
  if (item.status !== "ok") return undefined;
  const missed = (item.supplements ?? []).filter((file) =>
    file.status !== "saved" && file.reason && !NOT_A_SHORTFALL.has(file.reason));
  return (missed.find((file) => file.reason !== "supplements_not_supported") ?? missed[0])?.reason;
}

/**
 * The files were one part of what a paper was asked for: beside its PDF (content "both"), or beside its Markdown in a
 * batch of the files (a paper saved for its Markdown lacks the files it was asked for too, wintest44 s5a).
 */
export function filesAPart(item: Pick<DownloadBatchItemResult, "markdown">, content: DownloadBatchResult["content"]): boolean {
  return content === "both" || (content === "supplements" && !!item.markdown);
}

/** Supplementary files a saved paper is missing (``filesAPart``): the class and the reason in a few words. */
export function supplementsMissing(
  item: DownloadBatchItemResult,
  content: DownloadBatchResult["content"],
): Pick<SchoolBatchResults["supplement_failures"][number], "cls" | "reason"> | undefined {
  const shortfall = filesAPart(item, content) ? supplementShortfall(item) : undefined;
  return shortfall ? { cls: classifyFailureCode(shortfall), reason: supplementShortReason(shortfall) } : undefined;
}
