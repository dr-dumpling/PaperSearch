/** Holding a publisher's papers: a school login lapsed mid-batch, its site blocking the batch; the publisher a paper is counted under. */
import { blockedUntriedDetails, type BlockedUntried, isCnkiId, schoolAttemptDetails } from "../../../../infrastructure/school/index.js";
import type { DownloadWithFallbackOptions } from "../../types.js";
import { itemResult } from "../batchItems.js";
import type { HourlyWatch } from "../hourlyWait.js";
import { BLOCKED_IN_ROW, blockedTooOften, pausesOver } from "./decide.js";
import { clockTime, reportBlocked, reportHeld, reportHourly } from "./progress.js";
import { type BatchState, filesSkipped, id, notify } from "./state.js";

/**
 * How long a publisher's papers wait after its site blocked one of them (被网站拦截: its human verification not passed,
 * its block page): the batch goes on with the other publishers meanwhile, then tries them once more (user, 2026-11-23).
 * Ten minutes: JAMA's first block in the publisher sweep had cleared within five (the re-check interval the user set for
 * a blocked journal, 2026-11-16), its second held for the 47 minutes the batch went on hitting it; with one retry only,
 * twice that interval. Shorter than the half hour after which a publisher's school session lapsed unused (Wiley,
 * 2026-11-12), so nothing is loaded from the blocking site to keep it.
 */
export const BLOCKED_PAUSE_MS = 10 * 60_000;


export const prefixOf = (state: BatchState, offset: number) => (/^10\.\d{4,9}\//.exec(state.requests[offset].doi.toLowerCase()) ?? [""])[0];

/**
 * A paper's publisher: its own visit's, else CNKI for a CNKI article (its site's verification holds all of them, whatever
 * their DOI: user, 2026-12-06), else its DOI prefix's as learned so far, else the prefix.
 */
export const publisherOf = (state: BatchState, offset: number) => state.paperPublishers.get(offset)
  ?? (isCnkiId(state.requests[offset].paperId) ? "CNKI" : undefined) ?? state.publishers.get(prefixOf(state, offset)) ?? prefixOf(state, offset);

export const learnPublisher = (state: BatchState, offset: number, name: unknown) => {
  if (typeof name !== "string" || !name) return;
  state.paperPublishers.set(offset, name);
  if (prefixOf(state, offset)) state.publishers.set(prefixOf(state, offset), name);
};

export const cameThrough = (state: BatchState, offset: number) => {
  if (prefixOf(state, offset)) state.viaSchool.add(prefixOf(state, offset));
  state.viaSchool.add(publisherOf(state, offset));
};

export const wentThrough = (state: BatchState, offset: number) => state.viaSchool.has(publisherOf(state, offset)) || (!!prefixOf(state, offset) && state.viaSchool.has(prefixOf(state, offset)));

/**
 * The request, its school stage also naming its publisher (``learnPublisher``)
 * and where its wait on a school login ended (``waitEnded``).
 */
export const watchingSchool = <T extends DownloadWithFallbackOptions>(state: BatchState, request: T, offset: number): T => {
  const forward = request.onStage;
  return { ...request, onStage: (record) => {
    if (record.stage === "entitled_access") {
      learnPublisher(state, offset, record.trace?.publisher);
      const page = record.trace?.loginWaitPage;
      if (typeof page === "string") state.waitEnded.set(offset, page);
      else state.waitEnded.delete(offset);
    }
    forward?.(record);
  } };
};

/**
 * ``offset`` stopped at the school's sign-in page: its publisher's papers wait for the user. A publisher whose school login
 * stops working mid-batch (its papers came through the school, then one stops at the school's own sign-in page): its
 * papers wait, their PDF, supplementary files and Markdown alike, the others go on, and they go on when the user presses
 * 登录并继续 in the window (the user, 2026-11-15: Science's session lapsed after 84 articles and a misread login page
 * failed the other 540). Publishers by name (user, 2026-11-17: a publisher's journals of other DOI prefixes, Elsevier's
 * 10.1053/ and ARD's 10.1136/ beside 10.1016/, wait with it), each paper's as its school visit named it, else its DOI
 * prefix's as learned so far, else the prefix itself (publisherOf).
 */
export const hold = (state: BatchState, offset: number) => {
  const key = publisherOf(state, offset);
  if (state.held.has(key)) {
    state.held.get(key)!.push(offset);
    return;
  }
  state.held.set(key, [offset]);
  state.heldBy.add(offset);
  state.log(`[批量] ${key} 的文章前面经学校登录下到了，这一篇停在学校登录页没有完成登录：` +
    "这家出版社的篇目先暂停，其他照常下载；回来后在进度窗口点“登录并继续”");
  state.ledger?.phase(`暂停 ${key}：学校登录中途失效`);
  void reportHeld(state);
};

/** ``offset`` held its publisher before and stopped at the school's sign-in page again after 登录并继续: not held again. */
export const heldAgain = (state: BatchState, offset: number) => {
  if (!state.heldBy.has(offset)) return false;
  state.log(`[批量] ${id(state, offset)} 点“登录并继续”后仍停在学校登录页：这一篇记为失败，${publisherOf(state, offset)} 的其他篇目接着下载`);
  return true;
};

/**
 * ``key``'s site blocked the batch (``why``): the publisher's papers wait, the others go on. ``offset``, the paper it
 * blocked, waits with them; none when the paper was saved and only its files were refused as too many requests.
 * A publisher whose site blocks the batch (被网站拦截: its human verification not passed, its block page): its papers
 * wait in ``held`` too, the others go on, and they are tried once more after BLOCKED_PAUSE_MS, without the user; blocked
 * again then, the publisher is given up for this batch (user, 2026-11-23: JAMA blocked after about 15 papers, and 21
 * of 28 each waited out its verification, at the end again with the retry of 原因不明 and with the next school).
 */
export const pauseBlocked = (state: BatchState, key: string, why: string, offset?: number) => {
  const until = state.now() + BLOCKED_PAUSE_MS;
  state.held.set(key, [...(state.held.get(key) ?? []), ...(offset === undefined ? [] : [offset])]);
  state.blockedUntil.set(key, until);
  state.log(`[批量] ${key} 的网站拦截了访问（${why}）：这家出版社的篇目先暂停，${clockTime(until)} 再试一次，其他照常下载`);
  state.ledger?.phase(`暂停 ${key}：被网站拦截`);
  void reportBlocked(state);
};

/** Pauses with none of their publisher's papers left to wait (its files refused on its last paper): not waited out. */
export const dropEmptyPauses = (state: BatchState) => {
  for (const key of [...state.blockedUntil.keys()]) {
    if (state.held.get(key)?.length) continue;
    state.blockedUntil.delete(key);
    state.held.delete(key);
  }
};

/** ``offset``'s publisher's site blocked it again after the pause, or at the batch's end: given up for this batch. */
export const giveUp = (state: BatchState, offset: number) => {
  const key = publisherOf(state, offset);
  if (state.givenUp.has(key)) return;
  state.givenUp.add(key);
  state.log(`[批量] ${key} 的网站${state.triedAgain.has(key) ? "暂停后仍" : ""}拦截了访问（${id(state, offset)}）：这家出版社余下的篇目本批不再试` +
    "（没试的记为被网站拦截，原因不明的不再重试，没权限的不再换学校）；过一阵说“接着下”再补");
  state.ledger?.phase(`不再试 ${key}：仍被网站拦截`);
};

/**
 * ``offset``, not saved, blocked by its publisher's site, without 失败后自动重试: one of BLOCKED_IN_ROW in a row. Its
 * publisher given up already (the paper was still in a window then): failed, counted for nothing, and not said to leave
 * the others going on (Windows, 2026-12-11: "连续第 1 篇……其他篇目接着试" after "本批不再试").
 */
export const blockedOnce = (state: BatchState, offset: number) => {
  const key = publisherOf(state, offset);
  if (state.givenUp.has(key)) {
    state.log(`[批量] ${key} 的网站拦截了 ${id(state, offset)}：这一篇记为失败（这家出版社本批已不再试）`);
    return;
  }
  const count = (state.blockedInRow.get(key) ?? 0) + 1;
  state.blockedInRow.set(key, count);
  if (blockedTooOften(count)) giveUp(state, offset);
  else state.log(`[批量] ${key} 的网站拦截了 ${id(state, offset)}（连续第 ${count} 篇）：这一篇记为失败，这家出版社的其他篇目接着试`);
};

/** Blocked publishers whose pause is over: their papers go first, once more. */
export const releaseBlocked = (state: BatchState) => {
  let released = 0;
  for (const key of pausesOver(state.blockedUntil, state.now())) {
    const offsets = state.held.get(key) ?? [];
    state.blockedUntil.delete(key);
    state.held.delete(key);
    // A pause nothing waited in (only a paper's files were refused) is no try: its next block pauses again.
    if (!offsets.length) continue;
    state.triedAgain.add(key);
    state.queue.unshift(...offsets);
    released += offsets.length;
    state.log(`[批量] ${key} 已暂停 ${BLOCKED_PAUSE_MS / 60_000} 分钟：暂停的 ${offsets.length} 篇再试一次`);
    state.ledger?.phase(`再试 ${key} 暂停的 ${offsets.length} 篇`);
  }
  if (released) notify(state);
};

/** The user pressed 登录并继续 (or 终止) in the window: held papers go on first. Blocked ones whose pause is over too. */
export const takeRequests = (state: BatchState) => {
  releaseBlocked(state);
  const asked = state.backend?.takeBatchRequests?.(state.batchId);
  if (!asked) return;
  if (asked.stop) state.stopped = true;
  let resumed = 0;
  for (const key of asked.resume) {
    if (state.blockedUntil.has(key)) continue;
    const offsets = state.held.get(key) ?? [];
    state.held.delete(key);
    state.queue.unshift(...offsets);
    resumed += offsets.length;
  }
  if (resumed) {
    state.log(`[批量] 已点“登录并继续”：暂停的 ${resumed} 篇接着下载`);
    state.ledger?.phase(`接着下载暂停的 ${resumed} 篇`);
    void reportHeld(state);
    notify(state);
  }
};

/**
 * ``offset`` waits in place for its publisher's hour (one after another, or a page read at the batch's end): the window
 * says so every second and the user's stop there is heard (``takeRequests``). None for a backend that passes on no
 * requests: it would hear no stop.
 */
export const hourlyWatch = (state: BatchState, offset: number): HourlyWatch | undefined => state.backend?.takeBatchRequests ? {
  say: async (publisher, until) => {
    await reportHourly(state, [{ publisher: publisher || publisherOf(state, offset), until }], state.requests[offset].doi);
    takeRequests(state);
  },
  stopped: () => state.stopped,
} : undefined;

/**
 * How a paper of a publisher given up was left untried (blocked_paused): its papers paused and blocked again when tried
 * once more (``triedAgain``), else BLOCKED_IN_ROW of them blocked one after another (giveUp, blockedOnce).
 */
export const givenUpHow = (state: BatchState, offset: number): BlockedUntried =>
  state.triedAgain.has(publisherOf(state, offset)) ? "after_pause" : "in_row";

/**
 * A paper its publisher's pause left untried: its school stage says so (``code``; ``how``, for blocked_paused, as it
 * came to it), or, its PDF from open access standing, its files.
 */
export const untried = (state: BatchState, offset: number, code: "login_paused" | "blocked_paused", files: string,
  how: BlockedUntried) => {
  const item = state.results[offset]!;
  if (state.finishing.has(offset)) {
    // Its PDF stands; its browser's part waited.
    if (state.wantsFiles) filesSkipped(item, files);
  } else {
    const stage = { stage: "entitled_access", status: "error" as const,
      ...(code === "blocked_paused" ? blockedUntriedDetails(how, BLOCKED_IN_ROW) : schoolAttemptDetails(code)) };
    state.results[offset] = itemResult({ ...item, status: "error", attempts: [...item.attempts, stage] }, offset + 1, state.requests[offset]);
    // The run record says it too, as `paper-search failures` reads it: there such a paper had no school stage, "没有走到
    // 机构下载" beside the batch's 被网站拦截 (BMJ, 2026-11-23: 1 + 47 against 48).
    state.ledger?.stage(state.entries[offset], { ...stage, startedAt: new Date().toISOString(), durationMs: 0,
      trace: { publisher: publisherOf(state, offset) } });
  }
};

/** The held papers end as paused (the batch stopped): returns them, no longer held. */
export const markPaused = (state: BatchState) => {
  const paused = [...state.held.values()].flat();
  for (const [key, offsets] of state.held) {
    for (const offset of offsets) untried(state, offset, state.blockedUntil.has(key) ? "blocked_paused" : "login_paused", "batch_stopped", "stopped");
  }
  state.held.clear();
  state.blockedUntil.clear();
  return paused;
};
