import { HOURLY_RECHECK_EVERY_MS, HOURLY_STOP_EVERY_MS, KEEP_SESSION_EVERY_MS } from "../hourlyWait.js";
import { journalOfDoi } from "../journalKey.js";
import { dispatch, firstFreeWindow, windowsToClose } from "./decide.js";
import { givenUpHow, publisherOf, takeRequests, untried } from "./holds.js";
import { finishOpenItem } from "./openLane.js";
import { clockTime, lanes, reportHeld, reportHourly, reportLater, sendPapers, settle, withLater } from "./progress.js";
import { entitledLane, runEntitled } from "./schoolLane.js";
import { askParallel } from "./settings.js";
import { id, notify, record, settledCount, settledOk } from "./state.js";
import { publisherKey, WindowPlan } from "../windowPlan.js";
/** How often a batch's first paper, starting the backend, has the batch ask it for 同时下载 (并行下载). */
export const PARALLEL_ASK_EVERY_MS = 1_000;
export const paperKey = (state, offset) => (state.requests[offset].doi || state.requests[offset].paperId || `paper:${offset}`).trim().toLowerCase();
export const notInWindow = (state, offset) => !state.inWindows.has(paperKey(state, offset));
export const enterWindow = (state, offset) => state.inWindows.set(paperKey(state, offset), (state.inWindows.get(paperKey(state, offset)) ?? 0) + 1);
export const leaveWindow = (state, offset) => {
    const left = (state.inWindows.get(paperKey(state, offset)) ?? 1) - 1;
    if (left > 0)
        state.inWindows.set(paperKey(state, offset), left);
    else
        state.inWindows.delete(paperKey(state, offset));
};
/**
 * The batch's backend for a paper in window ``window`` (并行下载): its downloads name the window, and whether the batch
 * runs its papers at once (``parallel``: the first paper, before the batch knows, does not say).
 */
export const windowBackend = (state, window, parallel = true) => state.backend && new Proxy(state.backend, {
    get(target, name) {
        if (name === "downloadLegalDoi") {
            return (request) => target.downloadLegalDoi({ ...request, window, ...(parallel ? { parallel: true } : {}) });
        }
        const value = Reflect.get(target, name, target);
        return typeof value === "function" ? value.bind(target) : value;
    },
});
/**
 * Only ``name``'s papers are left, its hour's downloads used up: the batch waits until ``until``, going on at once when
 * the setting lets it (the backend's hourlyWait) or another paper comes in; the session kept alive meanwhile. The window
 * says which publishers' hours hold the batch and until when (``holds``), with 终止: told every HOURLY_STOP_EVERY_MS, a
 * stop pressed there is heard within that (a backend that passes on no requests is told every HOURLY_RECHECK_EVERY_MS).
 * Windows, 2026-12-10: the window said only "已完成 1/3 篇，等待下一篇" without 终止, and a stop asked for was still unread
 * six minutes later. True when the hour is over or the setting lets it go on.
 */
async function lastPublisherHour(state, name, until, holds) {
    // Every publisher held, each with its time (Windows, 2026-12-10: "只剩 IEEE 的篇目" while Wiley's paper waited too).
    const held = holds();
    const resume = held.length > 1 ? held.map((hold) => `${hold.publisher} ${clockTime(hold.until)} 继续`).join("，") : `${clockTime(until)} 继续`;
    state.log(`[批量] 只剩 ${(held.length ? held.map((hold) => hold.publisher) : [name]).join("、")} 的篇目，一小时内的下载已到上限，${resume}`);
    const every = state.backend?.takeBatchRequests ? HOURLY_STOP_EVERY_MS : HOURLY_RECHECK_EVERY_MS;
    let sinceKeep = 0;
    let sinceAsk = 0;
    let over = false;
    while (!over && !state.queue.length && !state.stopped) {
        await reportHourly(state, holds());
        takeRequests(state);
        if (state.stopped || state.queue.length)
            break;
        const step = Math.min(every, Math.max(1, until - state.now()));
        await state.pause(step);
        sinceKeep += step;
        sinceAsk += step;
        over = state.now() >= until;
        if (!over && sinceAsk >= HOURLY_RECHECK_EVERY_MS && state.backend?.hourlyWait) {
            sinceAsk = 0;
            over = (await state.backend.hourlyWait(name).catch(() => undefined))?.waitSec === 0;
        }
        if (sinceKeep >= KEEP_SESSION_EVERY_MS) {
            sinceKeep = 0;
            await state.backend?.keepSession?.().catch(() => false);
        }
        takeRequests(state);
    }
    return over;
}
/**
 * 并行下载 (user, 2026-11-29): the browser lane with several papers at once, each in a window of its own of the one
 * browser, as many and of which publishers as windowPlan.ts says. A window set free takes the next paper at once;
 * one no longer needed closes. Each paper goes as one after another would (``runEntitled``, ``finishOpenItem``), but
 * one its publisher's hour holds goes back and the window takes another publisher; only when nothing else is left
 * does the batch wait for that hour.
 */
export const parallelLane = async (state, setting, publishersOf, first) => {
    const keyOf = (offset) => publisherKey(state.requests[offset].doi, publishersOf) || `paper:${offset}`;
    /** Each publisher's last journal taken, for one journal's papers one after another (``groupJournals``). */
    const lastOf = new Map();
    const plan = new WindowPlan(setting, keyOf, state.now, (waiting, key) => {
        if (!state.groupJournals)
            return 0;
        const at = waiting.findIndex((offset) => journalOfDoi(state.requests[offset].doi) === lastOf.get(key));
        return at < 0 ? 0 : at;
    }, ((offset) => notInWindow(state, offset)));
    /** Papers that went to a window before: one coming back (its publisher's pause over, 登录并继续) goes first. */
    const dispatched = new Set();
    /** Each publisher's name as its hour was counted (rate_limited's hourlyPublisher), for its wait. */
    const hourlyName = new Map();
    /** Windows downloading now, each its paper's run; the windows opened (closed again when no longer needed). */
    const running = new Map();
    const opened = new Set([0]);
    const limited = (offset, waitSec, publisher) => {
        const key = keyOf(offset);
        if (publisher)
            hourlyName.set(key, publisher);
        plan.limit(key, state.now() + waitSec * 1000);
        plan.add(offset, true);
        state.log(`[批量] ${publisher || key} 一小时内的下载已到上限（防止学校被暂停访问），${clockTime(state.now() + waitSec * 1000)} 前改下其他出版社`);
    };
    /** The papers that came in (the open-access lane's, those going on again) join the plan. */
    const feed = () => {
        while (state.queue.length) {
            const offset = state.queue.shift();
            plan.add(offset, dispatched.has(offset));
        }
    };
    /** After a paper: the window's counts and lines (the backend counts none of a window's papers itself). */
    const reportCounts = () => {
        if (!state.backend?.reportBatchProgress || settledCount(state) >= state.total)
            return state.reports;
        const update = withLater(state, { id: state.batchId, total: state.total, done: settledCount(state), succeeded: settledOk(state), failed: state.failed, current: "",
            finished: false, lanes: lanes(state) });
        state.reports = state.reports.then(() => state.backend.reportBatchProgress(update)).catch(() => false);
        return state.reports;
    };
    /** One paper in ``window``: the paper's run, then the window is free for the next. */
    const inWindow = (window, offset, key) => (async () => {
        opened.add(window);
        dispatched.add(offset);
        enterWindow(state, offset);
        lastOf.set(key, journalOfDoi(state.requests[offset].doi));
        try {
            await reportLater(state);
            if (state.finishing.has(offset))
                await finishOpenItem(state, offset, windowBackend(state, window));
            else
                await runEntitled(state, offset, { backend: windowBackend(state, window), limited });
        }
        catch (error) {
            state.log(`[批量] 机构下载出错（${id(state, offset)}）：${error instanceof Error ? error.message : String(error)}`);
        }
        finally {
            plan.done(key);
            leaveWindow(state, offset);
            running.delete(window);
            await reportCounts();
            if (state.held.size)
                await reportHeld(state);
            notify(state);
        }
    })();
    /** Windows no longer needed close (the first stays: it holds the browser). */
    const closeIdle = () => {
        for (const window of windowsToClose(opened, running, Math.max(1, plan.target()))) {
            opened.delete(window);
            void state.backend?.closeWindow?.(window);
        }
    };
    /** A paper the plan gave a window that needs none: its publisher held or given up. True when it was one. */
    const noWindow = async (offset, key) => {
        const next = dispatch(publisherOf(state, offset), state.held, state.givenUp);
        if (next === "join_held") {
            state.held.get(publisherOf(state, offset)).push(offset);
            plan.done(key);
            return true;
        }
        if (next === "given_up") {
            untried(state, offset, "blocked_paused", "blocked_paused", givenUpHow(state, offset));
            if (state.finishing.delete(offset))
                state.openSettled += 1;
            else
                state.failed += 1;
            record(state, offset);
            settle(state, offset);
            plan.done(key);
            await sendPapers(state);
            return true;
        }
        return false;
    };
    if (first) {
        // The batch's first paper, still downloading in window 0: its publisher has that window.
        const key = keyOf(first.offset);
        plan.begin(key);
        dispatched.add(first.offset);
        enterWindow(state, first.offset);
        lastOf.set(key, journalOfDoi(state.requests[first.offset].doi));
        running.set(0, first.run.catch(() => undefined).finally(async () => {
            plan.done(key);
            leaveWindow(state, first.offset);
            running.delete(0);
            await reportCounts();
            notify(state);
        }));
    }
    for (;;) {
        takeRequests(state);
        feed();
        if (!state.stopped) {
            for (let next = plan.take(running.size); next; next = plan.take(running.size)) {
                if (await noWindow(next.item, next.key))
                    continue;
                const window = firstFreeWindow(running);
                running.set(window, inWindow(window, next.item, next.key));
            }
        }
        closeIdle();
        if (!running.size) {
            if (state.stopped || (!plan.waiting && !state.queue.length && !state.openRunning))
                break;
            if (state.queue.length)
                continue; // came in meanwhile
            const hour = plan.hourlyWait();
            if (hour) {
                // The hour over, or the setting lets it go on now; a paper come in meanwhile goes first, the limit kept.
                const holds = () => plan.hourlyHolds().map(({ key, until }) => ({ publisher: hourlyName.get(key) ?? key, until }));
                if (await lastPublisherHour(state, hourlyName.get(hour.key) ?? hour.key, hour.until, holds))
                    plan.lift(hour.key);
                continue;
            }
        }
        await new Promise((resume) => { state.wake = resume; });
    }
    await Promise.all(running.values());
    // Stopped: the papers no window took are as the lane left them (not reached).
    for (const offset of plan.waitingItems())
        if (!state.queue.includes(offset))
            state.queue.push(offset);
};
export const lane = async (state) => {
    while (!state.queue.length && state.openRunning && !state.stopped)
        await new Promise((resume) => { state.wake = resume; });
    if (!state.queue.length || state.stopped)
        return;
    if (state.parallel === undefined)
        await askParallel(state);
    if (state.parallel === undefined && state.backend?.parallelSetting) {
        // No backend process to ask yet (none is started for it): the first paper goes in window 0 and starts it, the
        // backend launching the browser as its own settings say. As soon as the backend is up the batch asks, and papers
        // at once open the other windows beside the first while it goes on (user, 2026-11-29: "为什么只有一篇在开始呢？",
        // they waited for it to end, 1 min 45 s on a school sign-in); one after another, the lane goes on after it. The
        // school's sign-in asks the user in one window at a time whatever the windows (user_turn.py).
        let firstOffset;
        let firstDone = false;
        const firstRun = entitledLane(state, windowBackend(state, 0, false), (offset) => { firstOffset = offset; })
            .finally(() => { firstDone = true; });
        // ``parallel`` as askParallel left it (set there, not here).
        const said = () => state.parallel;
        while (!firstDone && said() === undefined && !state.stopped) {
            await Promise.race([firstRun.catch(() => undefined), state.pause(PARALLEL_ASK_EVERY_MS)]);
            if (!firstDone)
                await askParallel(state);
        }
        const setting = said();
        if (setting && !firstDone && firstOffset !== undefined) {
            return parallelLane(state, setting, setting.prefixes, { offset: firstOffset, run: firstRun });
        }
        await firstRun;
        if (state.stopped)
            return;
        if (state.parallel === undefined)
            await askParallel(state);
        state.parallel ??= null;
        return lane(state);
    }
    return state.parallel ? parallelLane(state, state.parallel, state.parallel.prefixes) : entitledLane(state);
};
/**
 * The batch's end (原因不明 once more, the papers without access with another school): in windows by the lane's
 * rules when its papers ran at once (user, 2026-11-29: "重试的内容不会继续并行吗？", they went one after another),
 * else one after another. ``anotherSchool``: the first paper alone in window 0, the others after it: going to another
 * school starts the browser again (the last school's sign-in forgotten), and a paper beginning meanwhile in another
 * window lost its browser (user's Mac, 2026-11-29: 浏览器被关闭, 2.5 s into it, in both rounds).
 */
export const atTheEnd = async (state, offsets, visit, anotherSchool = false) => {
    if (!state.parallel) {
        for (const offset of offsets) {
            if (state.stopped)
                return;
            await visit(offset);
        }
        return;
    }
    if (anotherSchool && offsets.length > 1) {
        await visit(offsets[0], windowBackend(state, 0)).catch((error) => {
            state.log(`[批量] 机构下载出错（${id(state, offsets[0])}）：${error instanceof Error ? error.message : String(error)}`);
        });
        offsets = offsets.slice(1);
    }
    const prefixes = state.parallel.prefixes;
    const plan = new WindowPlan(state.parallel, (offset) => publisherKey(state.requests[offset].doi, prefixes) || `paper:${offset}`, state.now, undefined, ((offset) => notInWindow(state, offset)));
    for (const offset of offsets)
        plan.add(offset);
    const running = new Map();
    while (!state.stopped) {
        for (let next = plan.take(running.size); next && !state.stopped; next = plan.take(running.size)) {
            const { item, key } = next;
            const window = firstFreeWindow(running);
            enterWindow(state, item);
            running.set(window, visit(item, windowBackend(state, window)).catch((error) => {
                state.log(`[批量] 机构下载出错（${id(state, item)}）：${error instanceof Error ? error.message : String(error)}`);
            }).finally(() => {
                plan.done(key);
                leaveWindow(state, item);
                running.delete(window);
            }));
        }
        if (!running.size)
            break;
        await Promise.race(running.values());
    }
    await Promise.all(running.values());
};
//# sourceMappingURL=windows.js.map