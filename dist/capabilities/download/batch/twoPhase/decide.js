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
export const LOGIN_LAPSED_CODE = "login_timeout";
export const SCHOOL_SIGN_IN_PAGE = "school_login";
/**
 * Without 失败后自动重试: a publisher's papers its site blocks in a row before its others are given up for the batch
 * (user, 2026-11-24: Wiley's one verification not passed, paper 85, gave its other 40 up untried). Each one blocked
 * fails on its own; one not blocked starts the count again.
 */
export const BLOCKED_IN_ROW = 3;
export function afterOpenCheck(found, browserPartLater) {
    if (!found)
        return "to_school";
    return browserPartLater ? "finish_in_browser" : "settled";
}
/**
 * Its publisher's papers wait for the user (登录并继续): the login lapsed on the school's own sign-in page after the
 * publisher's papers came through it, the window can hold it, and this paper did not hold it before.
 */
export function* holdsPublisher(facts) {
    return facts.lapsed && facts.cameThroughBefore && facts.waitEndedOn === SCHOOL_SIGN_IN_PAGE && !facts.stoppedByUser
        && !!(yield "canHold") && !(yield "heldBefore");
}
/** ``batchStopped`` is read when the decision gets to it: the other lane may stop the batch meanwhile. */
export function* afterBrowserPart(facts) {
    if (yield* holdsPublisher(facts))
        return "hold";
    if (!facts.batchStopped() && facts.partsWithoutAccess && schoolsIn(yield "otherSchools") > 0)
        return "parts_later";
    return "settled";
}
export function* schoolVisitHolds(facts) {
    const holding = yield* holdsPublisher(facts);
    const blocked = !holding && facts.siteBlocked;
    const pausing = blocked && !facts.triedAgain() && !!(yield "retry");
    return { holding, blocked, pausing };
}
export function* afterSchoolVisit(facts, holds) {
    if (facts.saved)
        return "saved";
    if (holds.holding)
        return "hold";
    if (holds.pausing)
        return "pause";
    if (holds.blocked)
        return "blocked";
    if (facts.withoutAccess && !facts.stoppedByUser && schoolsIn(yield "otherSchools") > 0)
        return "no_access_later";
    if (facts.onceMore && (yield "retry"))
        return "once_more_later";
    return "failed";
}
/** A blocked paper's publisher: given up when its pause was over already, else one more blocked in a row. */
export function whenBlocked(triedAgain) {
    return triedAgain ? "give_up" : "count_in_row";
}
/** Without 失败后自动重试: a publisher's papers blocked in a row give it up at BLOCKED_IN_ROW. */
export function blockedTooOften(inRow) {
    return inRow >= BLOCKED_IN_ROW;
}
/**
 * A saved paper whose files its publisher refused as too many requests (http_429): the publisher's papers pause (with
 * 失败后自动重试); nothing when its papers paused before or are pausing now. Without the setting, nothing either: the
 * paper is saved, no paper blocked (Windows, 2026-12-11: BMJ's and PLOS's saved papers were said "连续第 N 篇：这一篇记为
 * 失败" and counted toward giving their publisher up).
 */
export function* afterFilesRefused(facts) {
    if (!facts.refused || facts.paused || facts.triedAgain)
        return undefined;
    return (yield "retry") ? "pause" : undefined;
}
/** How many other saved schools an otherSchools ask was answered with. */
function schoolsIn(answer) {
    return Array.isArray(answer) ? answer.length : 0;
}
/** A paper the browser's lane takes: run now, wait with its held publisher, or end untried (its publisher given up). */
export function dispatch(publisher, held, givenUp) {
    if (held.has(publisher))
        return "join_held";
    if (givenUp.has(publisher))
        return "given_up";
    return "run";
}
/** The blocked publishers whose pause is over at ``now``, in the order they paused. */
export function pausesOver(blockedUntil, now) {
    return [...blockedUntil].filter(([, until]) => now >= until).map(([key]) => key);
}
/** The window a paper starts in: the lowest one not downloading now. */
export function firstFreeWindow(running) {
    let window = 0;
    while (running.has(window))
        window += 1;
    return window;
}
/** The windows no longer needed, highest first, down to ``keep`` open; never the first (it holds the browser) or a busy one. */
export function windowsToClose(opened, running, keep) {
    const closing = [];
    let open = opened.size;
    for (const window of [...opened].sort((a, b) => b - a)) {
        if (open <= keep)
            break;
        if (window === 0 || running.has(window))
            continue;
        closing.push(window);
        open -= 1;
    }
    return closing;
}
//# sourceMappingURL=decide.js.map