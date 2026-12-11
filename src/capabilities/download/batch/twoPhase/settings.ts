/**
 * The batch's settings, asked of the backend when needed: 失败后自动重试 and 没权限时换下一所学校 each time they decide
 * (the window shows a change at once, and the batch's end follows it: settings audit, 2026-12-11), the others once.
 */
import { isCnkiId } from "../../../../infrastructure/school/index.js";
import { retrySetting, schoolsAfterDefault } from "../otherSchools.js";
import type { Ask } from "./decide.js";
import { heldAgain } from "./holds.js";
import type { BatchState } from "./state.js";
import { isParallel } from "../windowPlan.js";

/** A publisher is held only where the window can show it with its button (登录并继续); else its papers fail as before. */
export const canHold = async (state: BatchState) => (state.holdOk ??= await state.backend?.holdSupported?.().catch(() => false) ?? false);

/**
 * 没权限时换下一所学校 (PaperSearch Pro): the other saved schools, asked each time a paper has gone without access and at
 * the batch's end (the backend the batch has by then can say). Such papers wait, not finished, and go to them at the
 * end, all of them with one school before the next (``laterSchools``, user 2026-11-22). Turned on during the batch, the
 * papers without access from then on wait for them; turned off, those waiting fail at the end.
 */
export const otherSchools = (state: BatchState) => schoolsAfterDefault(state.backend, state.options);

/** 失败后自动重试 (retrySetting): asked each time a paper might be tried again, so a change in the window counts at once. */
export const retrying = (state: BatchState) => retrySetting(state.backend);

/**
 * 同时下载 (the settings' 下载 page), asked once the browser has a first paper: its papers at once when the backend can and
 * the user set it, else one after another. As the batch's backend says it, once it can (a backend process the batch has);
 * undefined until then.
 */
export const askParallel = async (state: BatchState) => {
  const said = state.backend?.parallelSetting ? await state.backend.parallelSetting().catch(() => undefined) : undefined;
  if (said === undefined) return;
  // CNKI's articles one after another whatever the setting: it blocks a school's network for bulk downloading.
  const cnki = state.requests.some((request) => isCnkiId(request.paperId));
  state.parallel = isParallel(said) && !cnki ? said : null;
  if (cnki && isParallel(said)) state.log("[批量] 知网的文章一篇接一篇下载，不同时下载");
  if (state.parallel) {
    state.log(`[批量] 同时下载：不同出版社 ${state.parallel.publishers} 家 × 同一出版社 ${state.parallel.perPublisher} 篇`);
    state.ledger?.phase(`同时下载：${state.parallel.publishers} 家 × ${state.parallel.perPublisher} 篇`);
  }
};

/**
 * A decision's ask about ``offset`` answered (decide.ts): the check at once, a setting as the promise the batch always
 * awaited for it, so a decision costs the batch no turn of its own.
 */
export const answer = (state: BatchState, offset: number, ask: Ask): unknown =>
  ask === "heldBefore" ? heldAgain(state, offset) : ask === "canHold" ? canHold(state) : ask === "retry" ? retrying(state) : otherSchools(state);
