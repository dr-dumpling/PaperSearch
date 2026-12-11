import { type SchoolBatchResults } from "../../../../infrastructure/school/index.js";
import type { DownloadBatchItemResult, DownloadBatchResult } from "../../batch/batchTypes.js";
/**
 * The reason a paper whose main text was saved still lacks supplementary files:
 * its first file not saved, a real failure before "no rule for this site".
 * A paper without its main text is told by its main text's reason instead.
 */
export declare function supplementShortfall(item: DownloadBatchItemResult): string | undefined;
/**
 * The files were one part of what a paper was asked for: beside its PDF (content "both"), or beside its Markdown in a
 * batch of the files (a paper saved for its Markdown lacks the files it was asked for too, wintest44 s5a).
 */
export declare function filesAPart(item: Pick<DownloadBatchItemResult, "markdown">, content: DownloadBatchResult["content"]): boolean;
/** Supplementary files a saved paper is missing (``filesAPart``): the class and the reason in a few words. */
export declare function supplementsMissing(item: DownloadBatchItemResult, content: DownloadBatchResult["content"]): Pick<SchoolBatchResults["supplement_failures"][number], "cls" | "reason"> | undefined;
//# sourceMappingURL=shortfall.d.ts.map