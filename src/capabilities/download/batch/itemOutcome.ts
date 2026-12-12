/** What a paper's result says for its batch: saved, stopped, without access, blocked, to be tried once more. */
import { classifyFailureCode, pdfToCheck } from "../../../infrastructure/runlog/failureClass.js";
import { blockedBySite, stoppedNote } from "../../../infrastructure/school/index.js";
import { markdownMissing } from "../content/markdown/shortfall.js";
import type { DownloadWithFallbackResult } from "../types.js";
import { SITE_UNAVAILABLE_CODE } from "./networkLoss.js";

/**
 * Entitled access waited on the user (school login, verification) until its
 * time was up: the user seems away, so later articles of the batch wait briefly.
 */
export function waitedOutOnUser(result: DownloadWithFallbackResult): boolean {
  return (
    result.status !== "ok" &&
    result.attempts.some(
      (attempt) =>
        attempt.stage === "entitled_access" &&
        (attempt.code === "login_timeout" || attempt.code === "download_timeout" || attempt.code === "captcha_required"),
    )
  );
}

/**
 * The seconds the backend asked this article to wait, and whose limit it is: the publisher's
 * hourly limit was reached before it opened (dependencies section 6, state L).
 */
export function rateLimitWait(result: DownloadWithFallbackResult): { wait: number; publisher?: string } | undefined {
  if (result.status === "ok") return undefined;
  const attempt = result.attempts.find(
    (a) => a.stage === "entitled_access" && a.code === "rate_limited",
  );
  return attempt ? { wait: Math.max(1, Math.min(3600, attempt.retryAfterSec ?? 60)),
    ...(attempt.hourlyPublisher ? { publisher: attempt.hourlyPublisher } : {}) } : undefined;
}

/** The journal's site blocked the current network (state L): a protection page,
 * or the school paused for downloading too much. The backend answers the
 * journal's later items at once; every other item goes on (the user, 2026-11-02). */
/** The user pressed "终止任务" in the progress window: the batch ends after this item. */
export function stoppedByUser(result: DownloadWithFallbackResult): boolean {
  return result.attempts.some((attempt) => attempt.code === "batch_stopped") ||
    !!result.supplements?.some((file) => file.reason === "batch_stopped");
}

/**
 * 没权限 (FailureClass no_access) at the school's stage: the publisher refused the signed-in school, the school's
 * sign-in is not enabled for the publisher, the publisher has no route for it, or the user marked the journal as
 * without access. Another saved school may have it (没权限时换下一所学校, user 2026-11-22: every paper under 没权限).
 */
export function withoutAccess(result: DownloadWithFallbackResult | undefined): boolean {
  if (!result || result.status === "ok") return false;
  const school = [...result.attempts].reverse().find((attempt) => attempt.stage === "entitled_access");
  return school?.status === "error" && classifyFailureCode(school.code) === "no_access";
}

/** 没权限 for a paper's Markdown: the school's own reasons for no page (no route, refused, not enabled), or a page showing no access. */
export function markdownWithoutAccess(result: DownloadWithFallbackResult | undefined): boolean {
  return !!result?.markdown && result.markdown.status !== "ok" && markdownMissing(result.markdown).cls === "no_access";
}

/**
 * 没权限 for a paper's supplementary files: none saved, the visit for them refused for the school (it fails for the page,
 * not file by file; a list with some saved is kept as it is).
 */
export function filesWithoutAccess(result: DownloadWithFallbackResult | undefined): boolean {
  const files = result?.supplements ?? [];
  return files.some((file) => classifyFailureCode(file.reason) === "no_access") && !files.some((file) => file.status === "saved");
}

/**
 * A paper whose PDF stands (open access, Sci-Hub) still lacking its Markdown or supplementary files under 没权限: another
 * saved school may have them, and the batch's end asks it for those alone, the PDF not downloaded again (user,
 * 2026-11-29: five SAGE papers' PDFs from Sci-Hub, their Markdown 出版社没开通本校 with the default school, never tried
 * with the two others saved). ``saved``: no PDF in the batch (the Markdown or the files alone), whatever its status.
 */
export function partsWithoutAccess(result: DownloadWithFallbackResult | undefined, saved = result?.status === "ok"): boolean {
  return !!result && saved && !stoppedByUser(result) && (markdownWithoutAccess(result) || filesWithoutAccess(result));
}

/** What ``partsAgain`` asks for, as the log says it. */
export function partsNamed(result: DownloadWithFallbackResult): string {
  const files = filesWithoutAccess(result);
  const markdown = markdownWithoutAccess(result);
  return files && markdown ? "补充材料和 Markdown" : files ? "补充材料" : "Markdown";
}

/**
 * 原因不明 (FailureClass unexplained) at the school's stage: tried once more at the batch's end, with the school it had,
 * before any other school (user, 2026-11-22: "原因不明的也最后再试一次"); not a paper the user stopped.
 */
export function unexplainedFailure(result: DownloadWithFallbackResult | undefined): boolean {
  if (!result || result.status === "ok" || stoppedByUser(result)) return false;
  const school = [...result.attempts].reverse().find((attempt) => attempt.stage === "entitled_access");
  return school?.status === "error" && classifyFailureCode(school.code) === "unexplained";
}

/**
 * The publisher's own outage page still shown after networkLoss's short wait (``SITE_UNAVAILABLE_CODE``, IEEE Xplore's
 * maintenance page): held for one more try at the batch's end with the 原因不明 papers, its reason kept (review
 * 2026-12-08: a maintenance window runs for hours; the user's rule, a site's passing trouble is tried again later).
 */
export function publisherStillDown(result: DownloadWithFallbackResult | undefined): boolean {
  if (!result || result.status === "ok" || stoppedByUser(result)) return false;
  const school = [...result.attempts].reverse().find((attempt) => attempt.stage === "entitled_access");
  return school?.status === "error" && school.code === SITE_UNAVAILABLE_CODE;
}

/** Tried once more at the batch's end, with the school it had (with 失败后自动重试): 原因不明, or the publisher's outage. */
/** The school stage's failure code of a paper not saved (not stopped by the user); undefined otherwise. */
function schoolFailed(result: DownloadWithFallbackResult | undefined): string | undefined {
  if (!result || result.status === "ok" || stoppedByUser(result)) return undefined;
  const school = [...result.attempts].reverse().find((attempt) => attempt.stage === "entitled_access");
  return school?.status === "error" ? school.code : undefined;
}

/** A large PDF that had begun to come when its time ran out (pdf_transfer_timeout): tried once more at the end, alone. */
export function transferCut(result: DownloadWithFallbackResult | undefined): boolean {
  return schoolFailed(result) === "pdf_transfer_timeout";
}

/** The publisher's institution search that listed nothing for the school (institution_list_not_shown): once more at the end. */
export function schoolListNotShown(result: DownloadWithFallbackResult | undefined): boolean {
  return schoolFailed(result) === "institution_list_not_shown";
}

export function onceMoreAtEnd(result: DownloadWithFallbackResult | undefined): boolean {
  return unexplainedFailure(result) || publisherStillDown(result) || transferCut(result) || schoolListNotShown(result);
}

/** That last try's line: "原因不明的 2 篇再试一次", "出版社暂时停止服务的 1 篇再试一次", or both kinds. */
export function onceMoreSaid(results: (DownloadWithFallbackResult | undefined)[]): string {
  const down = results.filter(publisherStillDown).length;
  const slow = results.filter(transferCut).length;
  const list = results.filter(schoolListNotShown).length;
  const parts = [...(results.length > down + slow + list ? [`原因不明的 ${results.length - down - slow - list} 篇`] : []),
    ...(down ? [`出版社暂时停止服务的 ${down} 篇`] : []), ...(slow ? [`PDF 很大、传输超时的 ${slow} 篇`] : []),
    ...(list ? [`学校列表没出来的 ${list} 篇`] : [])];
  return `${parts.join("、")}再试一次`;
}

/**
 * 被网站拦截 at the school's stage (blockedBySite): the publisher's site blocked the network or its human verification was
 * not passed. Its publisher's papers wait (``BLOCKED_PAUSE_MS``); none goes to the end's retry or other schools.
 */
export function siteBlocked(result: DownloadWithFallbackResult | undefined): boolean {
  if (!result || result.status === "ok" || stoppedByUser(result)) return false;
  const school = [...result.attempts].reverse().find((attempt) => attempt.stage === "entitled_access");
  return school?.status === "error" && blockedBySite(school.code);
}

/**
 * A paper saved with a PDF its first page did not confirm (PDF 待核对, the user 2026-12-11): the funnel found none
 * confirmed and saved this one as its main text (``review.saved``); counted saved, said apart.
 */
export function toReview(result: Pick<DownloadWithFallbackResult, "status" | "review" | "path">): boolean {
  return result.status === "ok" && !!pdfToCheck(result);
}

/** The attempt recorded for an item the batch did not reach because the user stopped it. */
export function notReached(): DownloadWithFallbackResult["attempts"][number] {
  return { stage: "entitled_access", status: "skipped", message: "已终止任务，未下载", code: "batch_stopped" };
}

/**
 * ``result``, of a paper the user's stop ended while it waited (its publisher's hour): its notes no longer say the batch
 * goes on with it (stoppedNote), the stop's mark last.
 */
export function endedByStop(result: DownloadWithFallbackResult): DownloadWithFallbackResult {
  const attempts = result.attempts.map((attempt) => {
    const note = attempt.status === "error" ? stoppedNote(attempt.code) : undefined;
    return note ? { ...attempt, message: note } : attempt;
  });
  return { ...result, status: "error", attempts: [...attempts, notReached()] };
}

export function publisherBlocked(result: DownloadWithFallbackResult): boolean {
  return (
    result.status !== "ok" &&
    result.attempts.some((a) => a.stage === "entitled_access" && a.code === "access_blocked")
  );
}

export function blockedNotice(doi: string): string {
  return (
    `[批量] 出版社网站拦截了当前网络（${doi}）：可能是当前网络被网站防护拦截，也可能是下载过多被暂停；` +
    "同一期刊的后续文章暂时直接跳过，每 5 分钟拿一篇再试一次网站（换了网络就会接着下），其他照常继续"
  );
}
