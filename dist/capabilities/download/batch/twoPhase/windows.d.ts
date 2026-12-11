/** 并行下载: the browser's lane in windows of its own, the first paper while the setting is not known yet, the windows at the end. */
import type { SchoolBackend } from "../../../../infrastructure/school/index.js";
import { type BatchState } from "./state.js";
import { type ParallelSetting } from "../windowPlan.js";
/** How often a batch's first paper, starting the backend, has the batch ask it for 同时下载 (并行下载). */
export declare const PARALLEL_ASK_EVERY_MS = 1000;
export declare const paperKey: (state: BatchState, offset: number) => string;
export declare const notInWindow: (state: BatchState, offset: number) => boolean;
export declare const enterWindow: (state: BatchState, offset: number) => Map<string, number>;
export declare const leaveWindow: (state: BatchState, offset: number) => void;
/**
 * The batch's backend for a paper in window ``window`` (并行下载): its downloads name the window, and whether the batch
 * runs its papers at once (``parallel``: the first paper, before the batch knows, does not say).
 */
export declare const windowBackend: (state: BatchState, window: number, parallel?: boolean) => SchoolBackend | undefined;
/**
 * 并行下载 (user, 2026-11-29): the browser lane with several papers at once, each in a window of its own of the one
 * browser, as many and of which publishers as windowPlan.ts says. A window set free takes the next paper at once;
 * one no longer needed closes. Each paper goes as one after another would (``runEntitled``, ``finishOpenItem``), but
 * one its publisher's hour holds goes back and the window takes another publisher; only when nothing else is left
 * does the batch wait for that hour.
 */
export declare const parallelLane: (state: BatchState, setting: ParallelSetting, publishersOf: Record<string, string>, first?: {
    offset: number;
    run: Promise<void>;
}) => Promise<void>;
export declare const lane: (state: BatchState) => Promise<void>;
/**
 * The batch's end (原因不明 once more, the papers without access with another school): in windows by the lane's
 * rules when its papers ran at once (user, 2026-11-29: "重试的内容不会继续并行吗？", they went one after another),
 * else one after another. ``anotherSchool``: the first paper alone in window 0, the others after it: going to another
 * school starts the browser again (the last school's sign-in forgotten), and a paper beginning meanwhile in another
 * window lost its browser (user's Mac, 2026-11-29: 浏览器被关闭, 2.5 s into it, in both rounds).
 */
export declare const atTheEnd: (state: BatchState, offsets: number[], visit: (offset: number, lane?: SchoolBackend) => Promise<void>, anotherSchool?: boolean) => Promise<void>;
//# sourceMappingURL=windows.d.ts.map