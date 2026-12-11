/** 没权限时换下一所学校 and 失败后自动重试 at a batch's end: the settings, the papers going to each other school. */
import { classifyFailureCode } from "../../../infrastructure/runlog/failureClass.js";
import { schoolReasonDetail, schoolShortReason, type SchoolBackend, type SchoolTurn } from "../../../infrastructure/school/index.js";
import type { Searchers } from "../../../registry/searchers.js";
import { type FulltextPageVisit, markdownPastNetworkLoss } from "../content/markdown/step.js";
import { filesPastNetworkLoss } from "../content/supplements/fetch.js";
import type { DownloadWithFallbackOptions, DownloadWithFallbackResult } from "../types.js";
import type { DownloadBatchItemResult, DownloadBatchOptions } from "./batchTypes.js";
import { filesWithoutAccess, markdownWithoutAccess, stoppedByUser, withoutAccess } from "./itemOutcome.js";
import type { NetworkWatch } from "./networkLoss.js";

/** The other saved schools a batch's papers without access go to at its end: none for a batch given its school. */
export async function schoolsAfterDefault(backend: SchoolBackend | undefined, options: DownloadBatchOptions): Promise<SchoolTurn[]> {
  if (options.school?.trim() || !backend?.schoolSwitch) return [];
  return (await backend.schoolSwitch().catch(() => undefined))?.schools.slice(1) ?? [];
}

/**
 * 失败后自动重试 (the settings' 等待和提醒 page; user, 2026-11-24: off by default, whoever wants it turns it on): 原因不明
 * tried once more at the batch's end, a publisher whose site blocked it paused and tried once more after BLOCKED_PAUSE_MS.
 * Off, or a backend that does not say: 原因不明 fails at once, and a blocking site's publisher is given up for the batch
 * (接着下 goes on with it). Neither 没权限时换下一所学校 (its own switch) nor a lapsed school login (登录并继续) is one.
 */
export async function retrySetting(backend: SchoolBackend | undefined): Promise<boolean> {
  if (!backend?.schoolSwitch) return false;
  return (await backend.schoolSwitch().catch(() => undefined))?.retry === true;
}

/**
 * 没权限时换下一所学校 at a batch's end (PaperSearch Pro; user, 2026-11-22): the papers still without access go to each
 * other saved school in turn, all of them with one before the next, so that the school's login is switched once, not at
 * every paper (switching to and fro had a school's login ask for a picture code, Windows 2026-11-22). ``visit`` tries
 * one paper with a school.
 */
export async function laterSchools(
  schools: SchoolTurn[],
  waiting: () => number[],
  announce: (school: SchoolTurn, count: number) => Promise<void>,
  visit: (offset: number, school: SchoolTurn, lane?: SchoolBackend) => Promise<void>,
  stopped: () => boolean,
  together?: (offsets: number[], each: (offset: number, lane?: SchoolBackend) => Promise<void>) => Promise<void>,
): Promise<void> {
  for (const school of schools) {
    const offsets = waiting();
    if (!offsets.length || stopped()) return;
    await announce(school, offsets.length);
    // A batch whose papers ran at once: a school's papers in its windows (``together``).
    if (together) {
      await together(offsets, (offset, lane) => visit(offset, school, lane));
      continue;
    }
    for (const offset of offsets) {
      if (stopped()) return;
      await visit(offset, school);
    }
  }
}

/**
 * A paper still without access after its schools: its last school stage says how many said so (N 所学校都没有权限); a
 * school whose visit settled nothing of access is not one of them (``accessStillMissing``).
 */
export function triedSchools(result: DownloadWithFallbackResult): void {
  const school = [...result.attempts].reverse().find((attempt) => attempt.stage === "entitled_access");
  const count = result.attempts.filter((attempt) => attempt.stage === "entitled_access" && !attempt.kept
    && attempt.status === "error" && classifyFailureCode(attempt.code) === "no_access").length;
  if (school && count > 1) school.schools = count;
}

/**
 * The paper's conclusion after its visit with another saved school (``school``, its name): when that visit failed
 * without saying anything of access (the school's login system's error, a timeout, the user's turn: not 没权限, not
 * saved, not stopped), the earlier schools' 没权限 stands, the visit's end said in its message. The attempt to add after
 * the visit's own, its last school stage; undefined when the visit's outcome is the conclusion. C (Windows,
 * 2026-12-10): 出版社没开通本校 with the first school, 学校没有订阅 with the second, the third's login not back to the
 * publisher; the paper ended 外部原因 · 学校登录系统出错, where 12-08 it ended 学校没有订阅.
 */
export function accessStillMissing(before: DownloadWithFallbackResult, result: DownloadWithFallbackResult,
  school: string): DownloadWithFallbackResult["attempts"][number] | undefined {
  if (result.status === "ok" || stoppedByUser(result) || withoutAccess(result) || !withoutAccess(before)) return undefined;
  const earlier = [...before.attempts].reverse().find((attempt) => attempt.stage === "entitled_access")!;
  const visit = [...result.attempts].reverse().find((attempt) => attempt.stage === "entitled_access");
  return { ...earlier, kept: true,
    message: `${earlier.message} 换${school}再试没有得出有没有权限（${schoolReasonDetail(visit?.code) ?? schoolShortReason(visit?.code)}），仍按没权限记。` };
}

/**
 * A saved paper's supplementary files and Markdown that lacked access, asked for again with ``request``'s school, its PDF
 * standing: the files' visit reads the page for the Markdown too when that is wanted again, as a paper's first visit
 * does (``finishOpenItem``); else the Markdown's own visit (``visit``).
 */
export async function partsAgain(
  item: DownloadBatchItemResult,
  request: DownloadWithFallbackOptions,
  backend: SchoolBackend | undefined,
  searchers: Searchers,
  visit: FulltextPageVisit | undefined,
  watch: NetworkWatch,
): Promise<void> {
  const markdown = markdownWithoutAccess(item);
  if (filesWithoutAccess(item)) {
    delete item.supplements;
    await filesPastNetworkLoss(item, { ...request, fulltext: markdown && request.fulltext }, backend, searchers, watch);
  }
  if (markdown && !stoppedByUser(item)) await markdownPastNetworkLoss(item, request, searchers, visit, watch);
}
