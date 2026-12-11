import { markdownPastNetworkLoss } from "../../content/markdown/step.js";
import { downloadWithFallback } from "../../content/pdf/OpenAccessFallbackService.js";
import { AWAY_NOTICE, itemResult, laneError, recorded } from "../batchItems.js";
import { pageVisit, pastHourlyLimit } from "../hourlyWait.js";
import { onceMoreAtEnd, rateLimitWait, siteBlocked, stoppedByUser, waitedOutOnUser, withoutAccess } from "../itemOutcome.js";
import { journalOfDoi, takeNext } from "../journalKey.js";
import { pastNetworkLoss } from "../networkLoss.js";
import { afterFilesRefused, afterSchoolVisit, dispatch, LOGIN_LAPSED_CODE, schoolVisitHolds, whenBlocked } from "./decide.js";
import { blockedOnce, cameThrough, givenUpHow, giveUp, hold, hourlyWatch, pauseBlocked, publisherOf, takeRequests, untried, watchingSchool, wentThrough } from "./holds.js";
import { schoolStep, schoolVisitPosition } from "./numbering.js";
import { finishOpenItem } from "./openLane.js";
import { reportCounts, reportHeld, reportLater, reportProgress, sendPapers, settle } from "./progress.js";
import { answer } from "./settings.js";
import { countNotSaved, countsOf, id, record } from "./state.js";
/** Where a paper not saved goes after its school visit (decide.ts's afterSchoolVisit): held, paused, failed, or to the end. */
function settleNotSaved(state, offset, outcome) {
    if (outcome === "hold") {
        hold(state, offset);
    }
    else if (outcome === "pause") {
        pauseBlocked(state, publisherOf(state, offset), `${id(state, offset)}：人机验证没过或拦截页`, offset);
    }
    else if (outcome === "blocked") {
        // Blocked again after its pause: this one fails 被网站拦截, its publisher's others are not tried. Without 失败后自动
        // 重试: this one fails, its publisher's others go on until BLOCKED_IN_ROW in a row (blockedOnce).
        if (whenBlocked(state.triedAgain.has(publisherOf(state, offset))) === "give_up")
            giveUp(state, offset);
        else
            blockedOnce(state, offset);
        state.failed += 1;
        record(state, offset);
        settle(state, offset);
    }
    else if (outcome === "no_access_later") {
        state.withoutAccessYet.add(offset);
        settle(state, offset, "school");
    }
    else if (outcome === "once_more_later") {
        state.unexplainedYet.add(offset);
        settle(state, offset, "school");
    }
    else {
        countNotSaved(state, offset);
        record(state, offset);
        settle(state, offset);
    }
}
/**
 * One paper's school visit (``offset``, not an open-access paper's browser part: ``finishOpenItem``), its Markdown,
 * and where it ends: saved, failed, held with its publisher, waiting for the end. ``lane``: a window of a batch whose
 * papers run at once (并行下载): its backend names the window, and a paper its publisher's hour holds goes back
 * (``lane.limited``) instead of waiting.
 */
export const runOne = async (state, offset, lane, first) => {
    const laneBackend = lane ? lane.backend : first ?? state.backend;
    const request = state.requests[offset];
    // Papers waiting for the end (without access, 原因不明) counted too: the log goes 1/7, 2/7 … as the window does
    // (Windows 2026-11-22: every line said 1/7 while the papers waited); those downloading beside it too (并行下载: four
    // starting at once each said 2/21, user's Mac 2026-11-29).
    const step = schoolStep(countsOf(state));
    state.log(state.openRunning
        ? `[批量] 机构下载第 ${step} 篇（开放来源还在查）：${id(state, offset)}`
        : `[批量] 机构下载 ${step}/${state.missed.length}：${id(state, offset)}`);
    // Its place among the papers gone through, those waiting for the end counted (the window's "k / N" goes on);
    // the counts are of those finished.
    const batch = schoolVisitPosition(state.batchId, state.total, countsOf(state));
    // The open lane's PDF to check, saved by this visit when it brings none confirmed (PDF 待核对).
    const toCheck = state.results[offset]?.review;
    let result;
    try {
        // Reported to the window once it is known whether the paper waits for the end (``reportBatchItem`` below).
        const visit = () => downloadWithFallback(state.searchers, watchingSchool(state, recorded({ ...request, batch, ...(state.away ? { shortUserWait: true } : {}), ...(toCheck ? { reviewSoFar: toCheck } : {}) }, state.ledger, state.entries[offset]), offset), state.createTiers(laneBackend).filter((tier) => tier.stage === "entitled_access" || state.mode !== "entitled_only" && tier.stage === "preprint"));
        // A window of a batch whose papers run at once does not wait for its publisher's hour: the paper goes back and
        // the window takes another publisher (windowPlan.ts); one after another, the batch waits for it here, the window
        // saying so and its 终止 heard.
        result = await pastNetworkLoss(() => lane ? visit() : pastHourlyLimit(visit, state.log, state.pause, state.backend, hourlyWatch(state, offset)), state.watch);
    }
    catch (error) {
        result = laneError("entitled_access", error);
        state.log(`[批量] 机构下载出错（${id(state, offset)}）：${result.attempts[0].message}`);
    }
    const hourly = lane ? rateLimitWait(result) : undefined;
    if (lane && hourly) {
        lane.limited(offset, hourly.wait, hourly.publisher);
        return;
    }
    if (result.status === "ok" && result.version === "preprint")
        state.preprints += 1;
    if (!state.away && waitedOutOnUser(result)) {
        state.away = true;
        state.log(AWAY_NOTICE);
    }
    const open = state.results[offset];
    state.results[offset] = itemResult({
        ...result,
        attempts: [...open.attempts, ...result.attempts],
        ...(result.review ?? open.review ? { review: result.review ?? open.review } : {}),
    }, offset + 1, request);
    const school = result.attempts.find((attempt) => attempt.stage === "entitled_access");
    const facts = {
        saved: result.status === "ok", lapsed: result.status !== "ok" && school?.code === LOGIN_LAPSED_CODE,
        cameThroughBefore: wentThrough(state, offset), waitEndedOn: state.waitEnded.get(offset), stoppedByUser: stoppedByUser(result),
        siteBlocked: siteBlocked(result), triedAgain: () => state.triedAgain.has(publisherOf(state, offset)),
        withoutAccess: withoutAccess(result), onceMore: onceMoreAtEnd(result),
    };
    // Its publisher's site blocked it: it waits with the publisher's other papers, once (BLOCKED_PAUSE_MS). Each setting a
    // decision asks for is awaited where it asks, as before.
    const holdsDecision = schoolVisitHolds(facts);
    let holdsStep = holdsDecision.next();
    while (!holdsStep.done) {
        const said = answer(state, offset, holdsStep.value);
        holdsStep = holdsDecision.next(said instanceof Promise ? await said : said);
    }
    const holds = holdsStep.value;
    const { holding, blocked, pausing } = holds;
    if (!blocked)
        state.blockedInRow.delete(publisherOf(state, offset));
    // Its Markdown now, from the page this visit saved, or the open sources (only these
    // while its school login is in doubt or its site blocks); a paused paper's when it is tried again.
    if (state.wantsMarkdown && !stoppedByUser(result) && !pausing) {
        await markdownPastNetworkLoss(state.results[offset], recorded({ ...request, batch }, state.ledger, state.entries[offset]), state.searchers, holding || blocked ? undefined
            : pageVisit(laneBackend, { ...request, batch, ...(state.away ? { shortUserWait: true } : {}) }, state.log, state.pause, undefined, hourlyWatch(state, offset)), state.watch);
    }
    const outcomeDecision = afterSchoolVisit(facts, holds);
    let outcomeStep = outcomeDecision.next();
    while (!outcomeStep.done) {
        const said = answer(state, offset, outcomeStep.value);
        outcomeStep = outcomeDecision.next(said instanceof Promise ? await said : said);
    }
    const outcome = outcomeStep.value;
    if (outcome === "saved") {
        state.succeeded += 1;
        record(state, offset);
        settle(state, offset);
        if (school?.status === "ok")
            cameThrough(state, offset);
        // Saved, its files refused as too many requests (BMJ Open's, 2026-11-23, the paper before gut.bmj.com's check):
        // the publisher's other papers wait all the same (with 失败后自动重试). The paper is saved, no paper blocked: never
        // one of BLOCKED_IN_ROW in a row.
        const key = publisherOf(state, offset);
        const filesRefused = !!result.supplements?.some((file) => file.reason === "http_429");
        const refusedDecision = afterFilesRefused({ refused: filesRefused, paused: state.blockedUntil.has(key), triedAgain: state.triedAgain.has(key) });
        let refusedStep = refusedDecision.next();
        while (!refusedStep.done) {
            const said = answer(state, offset, refusedStep.value);
            refusedStep = refusedDecision.next(said instanceof Promise ? await said : said);
        }
        if (refusedStep.value === "pause")
            pauseBlocked(state, key, `${id(state, offset)} 的附录：请求太多`);
        else if (filesRefused)
            state.log(`[批量] ${key} 的网站以请求太多拒绝了 ${id(state, offset)} 的附录：PDF 已保存，附录记为被网站拦截`);
    }
    else
        settleNotSaved(state, offset, outcome);
    // The window's counts after it, one after another (a window's paper: its lane's, after each paper); the lanes line
    // goes on. A paper that waits for the end or its publisher's pause is not counted yet, the window says it held.
    if (lane)
        await reportProgress(state, "");
    else
        await reportCounts(state);
    if (stoppedByUser(result)) {
        state.stopped = true;
        return;
    }
    if (state.held.size)
        await reportHeld(state);
    takeRequests(state);
    await sendPapers(state);
};
export const runEntitled = async (state, ...args) => {
    state.inFlight += 1;
    try {
        return await runOne(state, ...args);
    }
    finally {
        state.inFlight -= 1;
    }
};
/**
 * ``first``: the lane's first paper goes through it (window 0, the batch not knowing yet whether it runs papers at
 * once), ``taken`` told which paper that is.
 */
export const entitledLane = async (state, first, taken) => {
    for (;;) {
        while (!state.queue.length && state.openRunning && !state.stopped)
            await new Promise((resume) => { state.wake = resume; });
        if (state.groupJournals === undefined && state.backend?.schoolSwitch) {
            state.groupJournals = (await state.backend.schoolSwitch().catch(() => undefined))?.group;
        }
        const offset = state.stopped ? undefined
            : takeNext(state.queue, (at) => journalOfDoi(state.requests[at].doi), state.lastJournal, state.groupJournals === true);
        if (offset === undefined)
            return;
        state.lastJournal = journalOfDoi(state.requests[offset].doi);
        const next = dispatch(publisherOf(state, offset), state.held, state.givenUp);
        if (next === "join_held") {
            state.held.get(publisherOf(state, offset)).push(offset);
            continue;
        }
        if (next === "given_up") {
            // Its publisher's site still blocks after the pause: not tried, 被网站拦截.
            untried(state, offset, "blocked_paused", "blocked_paused", givenUpHow(state, offset));
            if (state.finishing.delete(offset))
                state.openSettled += 1;
            else
                state.failed += 1;
            record(state, offset);
            settle(state, offset);
            await sendPapers(state);
            continue;
        }
        await reportLater(state);
        taken?.(offset);
        if (state.finishing.has(offset)) {
            await finishOpenItem(state, offset, first ?? state.backend);
            if (state.stopped)
                return;
            if (first)
                return;
            if (state.held.size)
                await reportHeld(state);
            takeRequests(state);
            continue;
        }
        await runEntitled(state, offset, undefined, first);
        if (state.stopped)
            return;
        if (first)
            return; // the first paper alone: the batch asks for 同时下载 now (``lane``)
    }
};
//# sourceMappingURL=schoolLane.js.map