/** A two-phase batch's end: the held publishers, 原因不明 once more, the other schools, the figures, the stop's marks and the summary. */
import { type SchoolBackend, type SchoolTurn } from "../../../../infrastructure/school/index.js";
import type { DownloadBatchItemResult, DownloadBatchResult } from "../batchTypes.js";
import { type BatchState } from "./state.js";
/** How often a batch waiting for the user to go on with held publishers asks its window. */
export declare const HOLD_POLL_MS = 3000;
/** A paper's school stage once more, with another saved school when given; merged into its result. */
export declare const visitAgain: (state: BatchState, offset: number, school?: SchoolTurn, lane?: SchoolBackend) => Promise<DownloadBatchItemResult>;
/** Not visited again at the batch's end: its publisher's site still blocks (``giveUp``). */
export declare const visitable: (state: BatchState, offset: number) => boolean;
/** An open-access paper's Markdown or files done, at the end: its PDF stood all along. */
export declare const partsSettled: (state: BatchState, offset: number) => Promise<void>;
/** A paper waiting for its Markdown or files (``partsYet``) with ``school``: those alone, its PDF standing. */
export declare const partsWithSchool: (state: BatchState, offset: number, school: SchoolTurn, lane?: SchoolBackend) => Promise<void>;
export declare const withSchool: (state: BatchState, offset: number, school: SchoolTurn, lane?: SchoolBackend) => Promise<void>;
/** The held publishers wait for the user (登录并继续, 终止), those blocked by their site for their pause; then go on. */
export declare function waitForHeld(state: BatchState): Promise<void>;
/** 原因不明 once more, with the default school, before any other school; then those still waiting fail. */
export declare function retryUnexplained(state: BatchState): Promise<void>;
/** The papers without access, and those lacking only their Markdown or files, with each other saved school in turn. */
export declare function toOtherSchools(state: BatchState): Promise<void>;
/** The figures once more, the stop's marks, every paper as it ended, the run record closed: the batch's result. */
export declare function finishBatch(state: BatchState): Promise<DownloadBatchResult>;
//# sourceMappingURL=endOfBatch.d.ts.map