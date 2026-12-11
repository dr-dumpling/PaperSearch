import { fulltextForItem, markdownPastNetworkLoss } from "../../content/markdown/step.js";
import { downloadWithFallback } from "../../content/pdf/OpenAccessFallbackService.js";
import { filesPastNetworkLoss } from "../../content/supplements/fetch.js";
import { AWAY_NOTICE, itemResult, laneError, recorded } from "../batchItems.js";
import { pageVisit } from "../hourlyWait.js";
import { partsWithoutAccess, stoppedByUser } from "../itemOutcome.js";
import { pastNetworkLoss } from "../networkLoss.js";
import { afterBrowserPart, afterOpenCheck, LOGIN_LAPSED_CODE } from "./decide.js";
import { cameThrough, hold, hourlyWatch, learnPublisher, takeRequests, wentThrough } from "./holds.js";
import { nextPosition } from "./numbering.js";
import { reportCounts, reportProgress, sendPapers, settle } from "./progress.js";
import { answer } from "./settings.js";
import { countsOf, id, notify, record, withdrawMarkdown } from "./state.js";
/** The open-access lane's papers checked at once (user, 2026-11-29: fixed, not a setting). */
export const OPEN_AT_ONCE = 3;
/**
 * The open-access lane checks OPEN_AT_ONCE papers at once (user, 2026-11-29), each site within its own limit
 * (infrastructure/http/hostGate.ts); a paper it misses goes to the browser's lane as soon as it is known.
 */
export const openLane = async (state) => {
    try {
        await Promise.all(Array.from({ length: Math.min(OPEN_AT_ONCE, state.total) }, async () => {
            for (let offset = state.nextOpen++; offset < state.total && !state.stopped; offset = state.nextOpen++)
                await openItem(state, offset);
        }));
    }
    finally {
        state.openRunning = false;
        notify(state);
    }
    if (!state.stopped) {
        state.log(`[批量] 开放来源查完：获取 ${state.openFound}/${state.total} 篇；` +
            (state.missed.length ? `${state.missed.length} 篇转机构下载` : "无需机构下载"));
        state.ledger?.phase(`开放来源查完：${state.missed.length} 篇转机构下载`);
    }
};
/** One paper's open-access check, and where it goes then. */
export const openItem = async (state, offset) => {
    const request = state.requests[offset];
    state.log(`[批量] 开放来源 ${offset + 1}/${state.total}：${id(state, offset)}`);
    const tiers = state.createTiers(state.backend).filter((tier) => tier.stage !== "entitled_access" && tier.stage !== "preprint");
    let result;
    try {
        // A PDF its first page does not confirm waits for the school's lane, which may bring one confirmed (reviewLater).
        result = await pastNetworkLoss(() => downloadWithFallback(state.searchers, recorded({ ...request, reviewLater: true }, state.ledger, state.entries[offset]), tiers), state.watch);
    }
    catch (error) {
        result = laneError("open_access", error);
        state.log(`[批量] 开放来源出错（${id(state, offset)}）：${result.attempts[0].message}；这一篇转机构下载`);
    }
    state.results[offset] = itemResult(result, offset + 1, request);
    state.checked += 1;
    const found = result.status === "ok";
    if (found)
        state.openFound += 1;
    // Its Markdown from the open sources now; the browser's part, if any, in its queue.
    const later = found && (state.wantsFiles || state.wantsMarkdown &&
        await fulltextForItem(state.results[offset], recorded(request, state.ledger, state.entries[offset]), state.searchers, "later") === "later");
    const outcome = afterOpenCheck(found, later);
    if (outcome !== "to_school") {
        // The window lists its PDF as saved now, as it did (its files' shortfall, if any, later).
        settle(state, offset);
        if (outcome === "finish_in_browser") {
            state.finishing.add(offset);
            state.queue.push(offset);
            notify(state);
        }
        else {
            state.openSettled += 1;
            record(state, offset);
        }
    }
    else {
        settle(state, offset, "school");
        if (!state.missed.length) {
            state.log(`[批量] 开放来源没有找到 ${id(state, offset)}，机构下载同时开始`);
            state.ledger?.phase("机构下载开始，开放来源同时进行");
        }
        state.missed.push(offset);
        state.queue.push(offset);
        notify(state);
    }
    await reportProgress(state, id(state, offset));
    takeRequests(state);
    await sendPapers(state);
};
/**
 * The browser's part of an open-access paper: its supplementary files (the visit also
 * saves the page when the Markdown is wanted), then its Markdown.
 */
export const finishOpenItem = async (state, offset, laneBackend = state.backend) => {
    state.finishing.delete(offset);
    const request = { ...state.requests[offset], batch: nextPosition(state.batchId, state.total, countsOf(state)),
        ...(state.away ? { shortUserWait: true } : {}) };
    const item = state.results[offset];
    state.log(`[批量] ${state.wantsFiles ? (state.wantsMarkdown ? "补充材料和 Markdown" : "补充材料") : "Markdown"}（PDF 已从开放来源取得）：${id(state, offset)}`);
    /** Where the visit for the Markdown's page ended its wait on a school login (trace.loginWaitPage). */
    let pageWait;
    let markdownFrom = item.attempts.length;
    try {
        await filesPastNetworkLoss(item, recorded(request, state.ledger, state.entries[offset]), laneBackend, state.searchers, state.watch);
        markdownFrom = item.attempts.length;
        if (state.wantsMarkdown && !stoppedByUser(item)) {
            await markdownPastNetworkLoss(item, recorded(request, state.ledger, state.entries[offset]), state.searchers, pageVisit(laneBackend, request, state.log, state.pause, (trace) => { pageWait = trace?.loginWaitPage; learnPublisher(state, offset, trace?.publisher); }, hourlyWatch(state, offset)), state.watch);
        }
    }
    catch (error) {
        state.log(`[批量] 补充材料或 Markdown 出错（${id(state, offset)}）：${error instanceof Error ? error.message : String(error)}`);
    }
    // Its full text read on the publisher's page in the browser: the school's login worked for
    // this publisher in this batch, as a PDF through it shows (OAC, 2026-11-17: the login
    // lapsed at 02:39 before any of its PDFs had come through the school, and 44 papers each
    // waited it out until the user signed in again at 08:05).
    if (item.markdown?.status === "ok" && item.markdown.source === "publisher_page")
        cameThrough(state, offset);
    const lapsed = item.markdown?.code === LOGIN_LAPSED_CODE;
    if (lapsed && !state.away) {
        state.away = true;
        state.log(AWAY_NOTICE);
    }
    // Each setting the decision asks for is awaited where it asks, as before.
    const decision = afterBrowserPart({ lapsed, cameThroughBefore: wentThrough(state, offset), waitEndedOn: pageWait,
        stoppedByUser: stoppedByUser(item), batchStopped: () => state.stopped, partsWithoutAccess: partsWithoutAccess(item) });
    let outcomeStep = decision.next();
    while (!outcomeStep.done) {
        const said = answer(state, offset, outcomeStep.value);
        outcomeStep = decision.next(said instanceof Promise ? await said : said);
    }
    const outcome = outcomeStep.value;
    // Its page stopped at the school's own sign-in page: held with its publisher, its Markdown
    // fetched again when the user goes on (the files it got stand).
    if (outcome === "hold") {
        withdrawMarkdown(item, markdownFrom);
        state.finishing.add(offset);
        hold(state, offset);
        settle(state, offset);
        await sendPapers(state);
        return;
    }
    // Its Markdown or files without access (partsWithoutAccess): not finished, it waits for the other schools at the end.
    if (outcome === "parts_later") {
        state.partsYet.add(offset);
        settle(state, offset, "school");
        await sendPapers(state);
        return;
    }
    state.openSettled += 1;
    // The window's counts now (its position's were those before it, and other windows' papers may have ended since).
    await reportCounts(state);
    record(state, offset);
    // The window's 失败 list shows a missing supplementary file as it happens (user, 2026-11-11).
    settle(state, offset);
    if (stoppedByUser(item)) {
        state.stopped = true;
        return;
    }
    if (state.openRunning || state.queue.length)
        await reportProgress(state, "");
    await sendPapers(state);
};
//# sourceMappingURL=openLane.js.map