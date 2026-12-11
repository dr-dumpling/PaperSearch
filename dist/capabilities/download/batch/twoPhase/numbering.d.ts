/**
 * A two-phase batch's numbers for a paper: the step its log line says ("机构下载 3/7") and its place in the window
 * ("k / N"). The papers waiting for the batch's end are counted in both, so neither stands still while they wait.
 */
import type { DownloadBatchPosition } from "../../types.js";
/** The counts the numbers are read from. */
export interface BatchCounts {
    /** Open-access papers finished. */
    openSettled: number;
    /** Papers saved through the school's lane. */
    succeeded: number;
    failed: number;
    /** Papers the user's stop left undone: finished, neither saved nor failed. */
    stoppedPapers: number;
    /** Papers waiting for the end: without access so far, lacking only their Markdown or files, 原因不明. */
    withoutAccessYet: number;
    partsYet: number;
    unexplainedYet: number;
    /** Papers of the school lane being downloaded now (several when papers run at once). */
    inFlight: number;
}
/** Papers saved so far, open access and through the school. */
export declare function savedCount(counts: BatchCounts): number;
/** Papers finished so far: saved, failed or left by the stop. */
export declare function doneCount(counts: BatchCounts): number;
/**
 * The school lane's step in its log line: the papers it finished, those waiting for the end, those downloading beside
 * this one (Windows 2026-11-22: every line said 1/7 while papers waited; 并行下载, 2026-11-29: four at once said 2/21).
 */
export declare function schoolStep(counts: BatchCounts): number;
/** The window's position of the next paper finished: one after those done. */
export declare function nextPosition(id: string, total: number, counts: BatchCounts): DownloadBatchPosition;
/**
 * A paper's position for its school visit: after those gone through, the waiting ones counted (the window's "k / N"
 * goes on); the counts are of those finished.
 */
export declare function schoolVisitPosition(id: string, total: number, counts: BatchCounts): DownloadBatchPosition;
//# sourceMappingURL=numbering.d.ts.map