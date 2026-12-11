/** A two-phase batch's end: the held publishers, 原因不明 once more, the other schools, the figures, the stop's marks and the summary. */
import { blockedBySite } from "../../../../infrastructure/school/index.js";
import { markdownPastNetworkLoss } from "../../content/markdown/step.js";
import { downloadWithFallback } from "../../content/pdf/OpenAccessFallbackService.js";
import { figuresAtTheEnd, itemResult, laneError, recorded, STOP_NOTICE, summary } from "../batchItems.js";
import { pageVisit, pastHourlyLimit } from "../hourlyWait.js";
import { notReached, onceMoreSaid, partsNamed, partsWithoutAccess, siteBlocked, stoppedByUser, withoutAccess } from "../itemOutcome.js";
import { pastNetworkLoss } from "../networkLoss.js";
import { accessStillMissing, laterSchools, partsAgain, triedSchools } from "../otherSchools.js";
import { dropEmptyPauses, giveUp, hourlyWatch, learnPublisher, markPaused, publisherOf, takeRequests, watchingSchool } from "./holds.js";
import { nextPosition } from "./numbering.js";
import { clockTime, heldList, reportBlocked, reportCounts, reportHeld, reportLater, sendPapers, settle, withLater } from "./progress.js";
import { otherSchools } from "./settings.js";
import { countEnded, countsOf, filesSkipped, id, record, settledCount, settledOk } from "./state.js";
import { atTheEnd, lane } from "./windows.js";
/** How often a batch waiting for the user to go on with held publishers asks its window. */
export const HOLD_POLL_MS = 3_000;
/** A paper's school stage once more, with another saved school when given; merged into its result. */
export const visitAgain = async (state, offset, school, lane) => {
    const visitBackend = lane ?? state.backend;
    await reportLater(state);
    const request = { ...state.requests[offset], ...(school ? { school: school.entityId } : {}) };
    const batch = nextPosition(state.batchId, state.total, countsOf(state));
    state.log(school ? `[批量] 换${school.name}：${id(state, offset)}` : `[批量] 再试一次：${id(state, offset)}`);
    let result;
    try {
        result = await pastNetworkLoss(() => pastHourlyLimit(() => downloadWithFallback(state.searchers, watchingSchool(state, recorded({ ...request, batch, ...(state.away ? { shortUserWait: true } : {}) }, state.ledger, state.entries[offset]), offset), state.createTiers(visitBackend).filter((tier) => tier.stage === "entitled_access")), state.log, state.pause, state.backend, hourlyWatch(state, offset)), state.watch);
    }
    catch (error) {
        result = laneError("entitled_access", error);
        state.log(`[批量] 机构下载出错（${id(state, offset)}）：${result.attempts[0].message}`);
    }
    const before = state.results[offset];
    const markdown = result.markdown ?? before.markdown;
    // Another school's visit that settled nothing of access: the earlier 没权限 stays the conclusion.
    const kept = school ? accessStillMissing(before, result, school.name) : undefined;
    state.results[offset] = itemResult({
        ...result,
        attempts: [...before.attempts, ...result.attempts, ...(kept ? [kept] : [])],
        ...(result.review ?? before.review ? { review: result.review ?? before.review } : {}),
        ...(markdown ? { markdown } : {}),
    }, offset + 1, state.requests[offset]);
    const item = state.results[offset];
    // Its Markdown from the page this visit saved, unless the open sources gave it already.
    if (state.wantsMarkdown && result.status === "ok" && item.markdown?.status !== "ok") {
        await markdownPastNetworkLoss(item, recorded({ ...request, batch }, state.ledger, state.entries[offset]), state.searchers, pageVisit(visitBackend, { ...request, batch, ...(state.away ? { shortUserWait: true } : {}) }, state.log, state.pause, undefined, hourlyWatch(state, offset)), state.watch);
    }
    if (stoppedByUser(result))
        state.stopped = true;
    // Its publisher's site blocks the batch's end too: no more visits go there (no pause at the end).
    if (siteBlocked(result))
        giveUp(state, offset);
    return item;
};
/** Not visited again at the batch's end: its publisher's site still blocks (``giveUp``). */
export const visitable = (state, offset) => !state.givenUp.has(publisherOf(state, offset));
/** An open-access paper's Markdown or files done, at the end: its PDF stood all along. */
export const partsSettled = async (state, offset) => {
    state.openSettled += 1;
    await reportCounts(state);
    record(state, offset);
    settle(state, offset);
};
/** A paper waiting for its Markdown or files (``partsYet``) with ``school``: those alone, its PDF standing. */
export const partsWithSchool = async (state, offset, school, lane) => {
    const visitBackend = lane ?? state.backend;
    await reportLater(state);
    const item = state.results[offset];
    const request = { ...state.requests[offset], school: school.entityId,
        batch: nextPosition(state.batchId, state.total, countsOf(state)), ...(state.away ? { shortUserWait: true } : {}) };
    state.log(`[批量] 换${school.name}补${partsNamed(item)}：${id(state, offset)}`);
    await partsAgain(item, recorded(request, state.ledger, state.entries[offset]), visitBackend, state.searchers, pageVisit(visitBackend, request, state.log, state.pause, (trace) => learnPublisher(state, offset, trace?.publisher), hourlyWatch(state, offset)), state.watch);
    if (stoppedByUser(item))
        state.stopped = true;
    // Its publisher's site blocks the batch's end: no more visits go there.
    if (item.markdown?.code && blockedBySite(item.markdown.code))
        giveUp(state, offset);
    if (!state.stopped && partsWithoutAccess(item))
        return;
    state.partsYet.delete(offset);
    await partsSettled(state, offset);
    await sendPapers(state);
};
// The papers without access go to the other saved schools, one school at a time; not where the site still blocks
// (they end without access, with the schools tried so far).
export const withSchool = async (state, offset, school, lane) => {
    if (state.stopped || !visitable(state, offset))
        return;
    if (state.partsYet.has(offset))
        return partsWithSchool(state, offset, school, lane);
    const item = await visitAgain(state, offset, school, lane);
    if (!state.stopped && withoutAccess(item)) {
        triedSchools(item);
    }
    else {
        state.withoutAccessYet.delete(offset);
        countEnded(state, offset);
        await reportCounts(state);
        record(state, offset);
        settle(state, offset);
    }
    await sendPapers(state);
};
/** The held publishers wait for the user (登录并继续, 终止), those blocked by their site for their pause; then go on. */
export async function waitForHeld(state) {
    // The held publishers wait for the user as long as it takes (user, 2026-11-15): the
    // window shows 登录并继续 and 终止. 登录并继续 downloads them, the school's login asking
    // the user where it lapsed; held again, the wait starts over. 终止 ends them as paused.
    // Those blocked by their site wait out their pause and go on by themselves (user, 2026-11-23).
    dropEmptyPauses(state);
    if (state.held.size && !state.stopped) {
        const waiting = heldList(state).reduce((sum, publisher) => sum + publisher.count, 0);
        if (waiting) {
            state.log(`[批量] 其他篇目已完成，暂停的 ${waiting} 篇等你回来：在进度窗口点“登录并继续”，或点“终止”结束`);
            state.ledger?.phase(`等你回来：暂停的 ${waiting} 篇`);
        }
        const blockedWaiting = [...state.blockedUntil.keys()].reduce((sum, key) => sum + (state.held.get(key)?.length ?? 0), 0);
        if (blockedWaiting) {
            state.log(`[批量] 其他篇目已完成，被网站拦截暂停的 ${blockedWaiting} 篇 ${clockTime(Math.min(...state.blockedUntil.values()))} 再试一次`);
            state.ledger?.phase(`等网站解除拦截：暂停的 ${blockedWaiting} 篇`);
        }
    }
    while (state.held.size && !state.stopped) {
        await (heldList(state).length ? reportHeld(state, true) : reportBlocked(state));
        await state.pause(HOLD_POLL_MS);
        takeRequests(state);
        if (state.queue.length && !state.stopped) {
            await lane(state);
        }
        dropEmptyPauses(state);
    }
}
/** 原因不明 once more, with the default school, before any other school; then those still waiting fail. */
export async function retryUnexplained(state) {
    // 原因不明 once more, the default school still signed in, before any other school (user, 2026-11-22). Not where the
    // site still blocks: those end as they were.
    const unexplainedAgain = [...state.unexplainedYet].filter((offset) => visitable(state, offset));
    if (unexplainedAgain.length && !state.stopped) {
        const said = onceMoreSaid(unexplainedAgain.map((offset) => state.results[offset]));
        state.log(`[批量] ${said}`);
        state.ledger?.phase(said);
        await atTheEnd(state, unexplainedAgain, async (offset, lane) => {
            if (state.stopped || !visitable(state, offset))
                return;
            const item = await visitAgain(state, offset, undefined, lane);
            state.unexplainedYet.delete(offset);
            if (!state.stopped && item.status !== "ok" && withoutAccess(item) && (await otherSchools(state)).length) {
                state.withoutAccessYet.add(offset);
            }
            else {
                countEnded(state, offset);
                await reportCounts(state);
                record(state, offset);
                settle(state, offset);
            }
            await sendPapers(state);
        });
    }
    for (const offset of state.unexplainedYet) {
        state.failed += 1;
        await reportCounts(state);
        record(state, offset);
    }
    state.unexplainedYet.clear();
}
/** The papers without access, and those lacking only their Markdown or files, with each other saved school in turn. */
export async function toOtherSchools(state) {
    if ((state.withoutAccessYet.size || state.partsYet.size) && !state.stopped) {
        await laterSchools(await otherSchools(state), () => [...state.withoutAccessYet, ...state.partsYet].filter((offset) => visitable(state, offset)), async (school, count) => {
            state.log(`[批量] 没权限的 ${count} 篇换${school.name}再试`);
            state.ledger?.phase(`没权限的 ${count} 篇换${school.name}再试`);
            if (!state.backend?.reportBatchProgress)
                return;
            // The card names the school a moment (switchTo), in place of a line saying so.
            const update = withLater(state, { id: state.batchId, total: state.total, done: settledCount(state), succeeded: settledOk(state), failed: state.failed, current: "",
                finished: false, switchTo: school.name, laterOnly: true });
            state.reports = state.reports.then(() => state.backend.reportBatchProgress(update)).catch(() => false);
            await state.reports;
        }, ((offset, school, lane) => withSchool(state, offset, school, lane)), () => state.stopped, (offsets, each) => atTheEnd(state, offsets, each, true));
    }
    // Without access with every school (or the batch stopped first): failed.
    for (const offset of state.withoutAccessYet) {
        state.failed += 1;
        await reportCounts(state);
        record(state, offset);
    }
    state.withoutAccessYet.clear();
    // Their Markdown or files without access with every school: saved all the same, their PDF standing.
    for (const offset of state.partsYet)
        await partsSettled(state, offset);
    state.partsYet.clear();
}
/** The figures once more, the stop's marks, every paper as it ended, the run record closed: the batch's result. */
export async function finishBatch(state) {
    // Markdown saved without some figures: those once more, unless the user stopped the batch (user, 2026-11-23);
    // recorded before a stop's own marks on the papers not recorded yet.
    state.figuresTried = true;
    if (!state.stopped) {
        await figuresAtTheEnd([...state.figuresLater].map((offset) => ({ result: state.results[offset], request: recorded(state.requests[offset], state.ledger, state.entries[offset]) })), state.log, state.ledger);
    }
    for (const offset of state.figuresLater) {
        record(state, offset);
        settle(state, offset);
    }
    await state.reports;
    // Stopped in the window: the items neither lane reached end as not downloaded, the held as paused.
    if (state.stopped) {
        markPaused(state);
        for (const [offset, request] of state.requests.entries()) {
            const item = state.results[offset];
            if (!item)
                state.results[offset] = itemResult({ status: "error", attempts: [notReached()] }, offset + 1, request);
            else if (state.finishing.has(offset)) {
                // Its PDF stands; its browser's part was not reached.
                if (state.wantsFiles)
                    filesSkipped(item, "batch_stopped");
            }
            else if (state.queue.includes(offset)) {
                state.results[offset] = itemResult({ ...item, status: "error", attempts: [...item.attempts, notReached()] }, offset + 1, request);
            }
            else if (!state.recordedOffsets.has(offset) && item.status === "ok") {
                filesSkipped(item, "batch_stopped");
            }
            record(state, offset);
        }
        state.log(STOP_NOTICE);
    }
    const items = state.results;
    const remaining = state.missed.length;
    // Every paper as it ended, before the window's finished card.
    state.requests.forEach((_, offset) => settle(state, offset));
    await sendPapers(state, true);
    state.ledger?.close({ entitledAccessItems: remaining });
    return summary(state.mode, state.batchId, items, {
        content: state.options.content ?? "main",
        entitledAccessItems: remaining,
        ...(state.ledger ? { runLog: state.ledger.dir } : {}),
        ...(state.stopped ? { stopped: true } : {}),
    });
}
//# sourceMappingURL=endOfBatch.js.map