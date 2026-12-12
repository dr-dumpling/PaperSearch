import type { DownloadWithFallbackResult } from "../types.js";
/**
 * Entitled access waited on the user (school login, verification) until its
 * time was up: the user seems away, so later articles of the batch wait briefly.
 */
export declare function waitedOutOnUser(result: DownloadWithFallbackResult): boolean;
/**
 * The seconds the backend asked this article to wait, and whose limit it is: the publisher's
 * hourly limit was reached before it opened (dependencies section 6, state L).
 */
export declare function rateLimitWait(result: DownloadWithFallbackResult): {
    wait: number;
    publisher?: string;
} | undefined;
/** The journal's site blocked the current network (state L): a protection page,
 * or the school paused for downloading too much. The backend answers the
 * journal's later items at once; every other item goes on (the user, 2026-11-02). */
/** The user pressed "终止任务" in the progress window: the batch ends after this item. */
export declare function stoppedByUser(result: DownloadWithFallbackResult): boolean;
/**
 * 没权限 (FailureClass no_access) at the school's stage: the publisher refused the signed-in school, the school's
 * sign-in is not enabled for the publisher, the publisher has no route for it, or the user marked the journal as
 * without access. Another saved school may have it (没权限时换下一所学校, user 2026-11-22: every paper under 没权限).
 */
export declare function withoutAccess(result: DownloadWithFallbackResult | undefined): boolean;
/** 没权限 for a paper's Markdown: the school's own reasons for no page (no route, refused, not enabled), or a page showing no access. */
export declare function markdownWithoutAccess(result: DownloadWithFallbackResult | undefined): boolean;
/**
 * 没权限 for a paper's supplementary files: none saved, the visit for them refused for the school (it fails for the page,
 * not file by file; a list with some saved is kept as it is).
 */
export declare function filesWithoutAccess(result: DownloadWithFallbackResult | undefined): boolean;
/**
 * A paper whose PDF stands (open access, Sci-Hub) still lacking its Markdown or supplementary files under 没权限: another
 * saved school may have them, and the batch's end asks it for those alone, the PDF not downloaded again (user,
 * 2026-11-29: five SAGE papers' PDFs from Sci-Hub, their Markdown 出版社没开通本校 with the default school, never tried
 * with the two others saved). ``saved``: no PDF in the batch (the Markdown or the files alone), whatever its status.
 */
export declare function partsWithoutAccess(result: DownloadWithFallbackResult | undefined, saved?: boolean): boolean;
/** What ``partsAgain`` asks for, as the log says it. */
export declare function partsNamed(result: DownloadWithFallbackResult): string;
/**
 * 原因不明 (FailureClass unexplained) at the school's stage: tried once more at the batch's end, with the school it had,
 * before any other school (user, 2026-11-22: "原因不明的也最后再试一次"); not a paper the user stopped.
 */
export declare function unexplainedFailure(result: DownloadWithFallbackResult | undefined): boolean;
/**
 * The publisher's own outage page still shown after networkLoss's short wait (``SITE_UNAVAILABLE_CODE``, IEEE Xplore's
 * maintenance page): held for one more try at the batch's end with the 原因不明 papers, its reason kept (review
 * 2026-12-08: a maintenance window runs for hours; the user's rule, a site's passing trouble is tried again later).
 */
export declare function publisherStillDown(result: DownloadWithFallbackResult | undefined): boolean;
/** A large PDF that had begun to come when its time ran out (pdf_transfer_timeout): tried once more at the end, alone. */
export declare function transferCut(result: DownloadWithFallbackResult | undefined): boolean;
/** The publisher's institution search that listed nothing for the school (institution_list_not_shown): once more at the end. */
export declare function schoolListNotShown(result: DownloadWithFallbackResult | undefined): boolean;
export declare function onceMoreAtEnd(result: DownloadWithFallbackResult | undefined): boolean;
/** That last try's line: "原因不明的 2 篇再试一次", "出版社暂时停止服务的 1 篇再试一次", or both kinds. */
export declare function onceMoreSaid(results: (DownloadWithFallbackResult | undefined)[]): string;
/**
 * 被网站拦截 at the school's stage (blockedBySite): the publisher's site blocked the network or its human verification was
 * not passed. Its publisher's papers wait (``BLOCKED_PAUSE_MS``); none goes to the end's retry or other schools.
 */
export declare function siteBlocked(result: DownloadWithFallbackResult | undefined): boolean;
/**
 * A paper saved with a PDF its first page did not confirm (PDF 待核对, the user 2026-12-11): the funnel found none
 * confirmed and saved this one as its main text (``review.saved``); counted saved, said apart.
 */
export declare function toReview(result: Pick<DownloadWithFallbackResult, "status" | "review" | "path">): boolean;
/** The attempt recorded for an item the batch did not reach because the user stopped it. */
export declare function notReached(): DownloadWithFallbackResult["attempts"][number];
/**
 * ``result``, of a paper the user's stop ended while it waited (its publisher's hour): its notes no longer say the batch
 * goes on with it (stoppedNote), the stop's mark last.
 */
export declare function endedByStop(result: DownloadWithFallbackResult): DownloadWithFallbackResult;
export declare function publisherBlocked(result: DownloadWithFallbackResult): boolean;
export declare function blockedNotice(doi: string): string;
//# sourceMappingURL=itemOutcome.d.ts.map