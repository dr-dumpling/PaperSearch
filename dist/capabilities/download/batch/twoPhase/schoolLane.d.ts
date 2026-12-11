/** The browser's lane, one paper after another: each paper's school visit and where it goes then. */
import type { SchoolBackend } from "../../../../infrastructure/school/index.js";
import { type BatchState } from "./state.js";
/**
 * One paper's school visit (``offset``, not an open-access paper's browser part: ``finishOpenItem``), its Markdown,
 * and where it ends: saved, failed, held with its publisher, waiting for the end. ``lane``: a window of a batch whose
 * papers run at once (并行下载): its backend names the window, and a paper its publisher's hour holds goes back
 * (``lane.limited``) instead of waiting.
 */
export declare const runOne: (state: BatchState, offset: number, lane?: {
    backend: SchoolBackend | undefined;
    limited: (offset: number, waitSec: number, publisher?: string) => void;
}, first?: SchoolBackend) => Promise<void>;
export declare const runEntitled: (state: BatchState, ...args: Parameters<typeof runOne> extends [BatchState, ...infer Rest] ? Rest : never) => Promise<void>;
/**
 * ``first``: the lane's first paper goes through it (window 0, the batch not knowing yet whether it runs papers at
 * once), ``taken`` told which paper that is.
 */
export declare const entitledLane: (state: BatchState, first?: SchoolBackend, taken?: (offset: number) => void) => Promise<void>;
//# sourceMappingURL=schoolLane.d.ts.map