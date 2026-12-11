/**
 * The two-phase batch's decisions, apart from what they set off: where a paper goes after each step, when a publisher's
 * papers pause or are given up, which window a paper takes and which windows close. A decision that needs one of the
 * batch's settings is a generator that yields the setting (an Ask) when it gets to it, in the order its conditions are
 * read, and goes on with the answer: a branch that does not need a setting never asks, and the batch answers each ask
 * as it always did (settings.ts's answer), each setting asked of the backend once a batch.
 */
/**
 * A school login that lapsed, and nothing else: the paper's wait ran out (login_timeout) on
 * the school's own sign-in page, a password box or the school's sign-in step, as the backend
 * says where the wait ended (trace.loginWaitPage). After the publisher's earlier articles came
 * through the school, one such paper holds its papers (user, 2026-11-15). A wait that ended
 * on the publisher's pages or a redirect, the network, a verification or a timeout elsewhere
 * is no lapsed login: Science once stalled on its sign-in redirect and 152 papers waited for
 * nothing (Windows, 2026-11-15). A backend that does not say where its wait ended holds none.
 */
export declare const LOGIN_LAPSED_CODE = "login_timeout";
export declare const SCHOOL_SIGN_IN_PAGE = "school_login";
/**
 * Without 失败后自动重试: a publisher's papers its site blocks in a row before its others are given up for the batch
 * (user, 2026-11-24: Wiley's one verification not passed, paper 85, gave its other 40 up untried). Each one blocked
 * fails on its own; one not blocked starts the count again.
 */
export declare const BLOCKED_IN_ROW = 3;
/**
 * What a decision may ask: canHold, the window can show a held publisher with its 登录并继续 (the backend's
 * holdSupported); heldBefore, the paper held its publisher before and stopped at the school's sign-in page again, so it
 * is not held twice (the batch says so); retry, 失败后自动重试 is on; otherSchools, the other saved schools
 * 没权限时换下一所学校 goes on to (the answer is their list).
 */
export type Ask = "canHold" | "heldBefore" | "retry" | "otherSchools";
/** A decision that may ask before it gives its outcome (``T``). */
export type Decision<T> = Generator<Ask, T, unknown>;
/** After the open-access check: saved and finished, saved with the browser's part still to do, or to the school's lane. */
export type OpenCheckOutcome = "settled" | "finish_in_browser" | "to_school";
export declare function afterOpenCheck(found: boolean, browserPartLater: boolean): OpenCheckOutcome;
/** A school login that may have lapsed for this paper (its stage said login_timeout), as the hold decision reads it. */
export interface LapseFacts {
    /** The stage that waited ended as a lapsed login (login_timeout), and the paper was not saved. */
    lapsed: boolean;
    /** Its publisher's papers came through the school's login in this batch (holds.ts's wentThrough). */
    cameThroughBefore: boolean;
    /** Where its wait on the school's login ended (trace.loginWaitPage). */
    waitEndedOn: unknown;
    stoppedByUser: boolean;
}
/**
 * Its publisher's papers wait for the user (登录并继续): the login lapsed on the school's own sign-in page after the
 * publisher's papers came through it, the window can hold it, and this paper did not hold it before.
 */
export declare function holdsPublisher(facts: LapseFacts): Decision<boolean>;
/** After an open-access paper's browser part (its files, its Markdown): held with its publisher, waiting for other schools, or finished. */
export type BrowserPartOutcome = "hold" | "parts_later" | "settled";
/** ``batchStopped`` is read when the decision gets to it: the other lane may stop the batch meanwhile. */
export declare function afterBrowserPart(facts: LapseFacts & {
    batchStopped: () => boolean;
    partsWithoutAccess: boolean;
}): Decision<BrowserPartOutcome>;
/** What a paper's school visit came to, as the decisions read it. */
export interface SchoolVisitFacts extends LapseFacts {
    saved: boolean;
    /** Its publisher's site blocked it (被网站拦截). */
    siteBlocked: boolean;
    /** Its publisher's papers were paused once already and went on: read when the decision gets to it (other windows go on meanwhile). */
    triedAgain: () => boolean;
    /** 没权限 at the school's stage. */
    withoutAccess: boolean;
    /** 原因不明, or the publisher's outage page: tried once more at the end. */
    onceMore: boolean;
}
/** Before the paper's Markdown: its publisher held, its site blocking it, its publisher's papers paused. */
export interface SchoolVisitHolds {
    holding: boolean;
    blocked: boolean;
    pausing: boolean;
}
export declare function schoolVisitHolds(facts: SchoolVisitFacts): Decision<SchoolVisitHolds>;
/** Where a paper goes after its school visit (and its Markdown). */
export type SchoolVisitOutcome = "saved" | "hold" | "pause" | "blocked" | "no_access_later" | "once_more_later" | "failed";
export declare function afterSchoolVisit(facts: SchoolVisitFacts, holds: SchoolVisitHolds): Decision<SchoolVisitOutcome>;
/** A blocked paper's publisher: given up when its pause was over already, else one more blocked in a row. */
export declare function whenBlocked(triedAgain: boolean): "give_up" | "count_in_row";
/** Without 失败后自动重试: a publisher's papers blocked in a row give it up at BLOCKED_IN_ROW. */
export declare function blockedTooOften(inRow: number): boolean;
/**
 * A saved paper whose files its publisher refused as too many requests (http_429): the publisher's papers pause (with
 * 失败后自动重试); nothing when its papers paused before or are pausing now. Without the setting, nothing either: the
 * paper is saved, no paper blocked (Windows, 2026-12-11: BMJ's and PLOS's saved papers were said "连续第 N 篇：这一篇记为
 * 失败" and counted toward giving their publisher up).
 */
export declare function afterFilesRefused(facts: {
    refused: boolean;
    paused: boolean;
    triedAgain: boolean;
}): Decision<"pause" | undefined>;
/** A paper the browser's lane takes: run now, wait with its held publisher, or end untried (its publisher given up). */
export declare function dispatch(publisher: string, held: ReadonlyMap<string, unknown>, givenUp: ReadonlySet<string>): "join_held" | "given_up" | "run";
/** The blocked publishers whose pause is over at ``now``, in the order they paused. */
export declare function pausesOver(blockedUntil: ReadonlyMap<string, number>, now: number): string[];
/** The window a paper starts in: the lowest one not downloading now. */
export declare function firstFreeWindow(running: ReadonlyMap<number, unknown>): number;
/** The windows no longer needed, highest first, down to ``keep`` open; never the first (it holds the browser) or a busy one. */
export declare function windowsToClose(opened: ReadonlySet<number>, running: ReadonlyMap<number, unknown>, keep: number): number[];
//# sourceMappingURL=decide.d.ts.map