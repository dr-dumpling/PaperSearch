import type { Ask } from "./decide.js";
import type { BatchState } from "./state.js";
/** A publisher is held only where the window can show it with its button (登录并继续); else its papers fail as before. */
export declare const canHold: (state: BatchState) => Promise<boolean>;
/**
 * 没权限时换下一所学校 (PaperSearch Pro): the other saved schools, asked each time a paper has gone without access and at
 * the batch's end (the backend the batch has by then can say). Such papers wait, not finished, and go to them at the
 * end, all of them with one school before the next (``laterSchools``, user 2026-11-22). Turned on during the batch, the
 * papers without access from then on wait for them; turned off, those waiting fail at the end.
 */
export declare const otherSchools: (state: BatchState) => Promise<import("../../../../infrastructure/school/types.js").SchoolTurn[]>;
/** 失败后自动重试 (retrySetting): asked each time a paper might be tried again, so a change in the window counts at once. */
export declare const retrying: (state: BatchState) => Promise<boolean>;
/**
 * 同时下载 (the settings' 下载 page), asked once the browser has a first paper: its papers at once when the backend can and
 * the user set it, else one after another. As the batch's backend says it, once it can (a backend process the batch has);
 * undefined until then.
 */
export declare const askParallel: (state: BatchState) => Promise<void>;
/**
 * A decision's ask about ``offset`` answered (decide.ts): the check at once, a setting as the promise the batch always
 * awaited for it, so a decision costs the batch no turn of its own.
 */
export declare const answer: (state: BatchState, offset: number, ask: Ask) => unknown;
//# sourceMappingURL=settings.d.ts.map