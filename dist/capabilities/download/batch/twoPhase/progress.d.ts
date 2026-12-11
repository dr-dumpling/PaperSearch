/** The progress window: its counts, lanes and lists, one report after another so that the counts never go back. */
import type { SchoolBatchLater, SchoolBatchUpdate, SchoolHeldPublisher, SchoolHourlyHold } from "../../../../infrastructure/school/index.js";
import { type BatchState } from "./state.js";
/** Every source that needs no browser: open access, publisher APIs, Sci-Hub when on (the guide's 开放下载). */
export declare const OPEN_CHANNEL = "\u5F00\u653E\u4E0B\u8F7D";
export declare const HOLD_WAIT_PHASE = "\u5176\u4ED6\u7BC7\u76EE\u5DF2\u5B8C\u6210\uFF0C\u7B49\u4F60\u56DE\u6765\u70B9\u201C\u767B\u5F55\u5E76\u7EE7\u7EED\u201D";
/** A time of day as the batch's lines say it ("01:05"). */
export declare const clockTime: (at: number) => string;
export declare const lanes: (state: BatchState) => string;
export declare const reportProgress: (state: BatchState, current: string) => Promise<unknown>;
/**
 * After a paper, or a paper's part, through the school: the window's counts as they are now, whatever ran beside it (the
 * open lane, the other windows). The backend counts none of a batch's papers itself: it counted a paper the batch held
 * for another school, then the paper's Markdown as another, and the next paper's counts took them back (Windows,
 * 2026-12-10: 5/18, 4/18, 5/18). Not once every paper is done: the batch's end says that.
 */
export declare const reportCounts: (state: BatchState) => Promise<unknown>;
export declare const sendPapers: (state: BatchState, last?: boolean) => Promise<unknown>;
export declare const settle: (state: BatchState, offset: number, waiting?: "school") => void;
/** The papers held for a later try now. */
export declare const later: (state: BatchState) => SchoolBatchLater;
/** A report to the window with them (``later``). */
export declare const withLater: <T extends SchoolBatchUpdate>(state: BatchState, update: T) => T;
/** The window told of papers held for a later try, or back from it, when no report has said so; none once all are done. */
export declare const reportLater: (state: BatchState) => Promise<unknown>;
/** The held publishers waiting for the user (登录并继续), not those blocked. */
export declare const heldList: (state: BatchState) => SchoolHeldPublisher[];
/** The window's line and button for the held publishers (none: cleared). */
export declare const reportHeld: (state: BatchState, waiting?: boolean) => Promise<unknown>;
/** The window's line while blocked publishers' papers wait: when they are tried again, how many. */
export declare const reportBlocked: (state: BatchState) => Promise<unknown>;
/**
 * The window's line while the batch waits for publishers' hourly limits (``holds``, the first to go first): ``current``,
 * the paper waiting in place (one after another), else none. The answer brings a stop pressed in the window (终止).
 */
export declare const reportHourly: (state: BatchState, holds: SchoolHourlyHold[], current?: string) => Promise<unknown>;
/** The window's line while the network is lost, while the window is open (a large batch, or the school's lane begun). */
export declare const networkNotice: (state: BatchState, phase: string) => Promise<unknown>;
//# sourceMappingURL=progress.d.ts.map