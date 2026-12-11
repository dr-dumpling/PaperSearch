/** A two-phase batch's state, made once per batch: its inputs, each paper's result and record, the counts and the lanes. */
import { randomUUID } from "node:crypto";
import { figuresMissing } from "../../content/markdown/step.js";
import { itemOptions, openLedger, recordItem, runItem } from "../batchItems.js";
import { PaperList } from "../batchPapers.js";
import { batchPaper, stoppedItem } from "../batchSummary.js";
import { doneCount, savedCount } from "./numbering.js";
/** From this many items the progress window opens at the start, in the open-access stretch. */
export const OPEN_PROGRESS_MIN_ITEMS = 5;
/**
 * The state of one two-phase batch, its run record opened (openLedger says where). ``notice``: the window's line while
 * the network is lost (progress.ts's networkNotice).
 */
export function createBatchState(searchers, options, backend, log, createTiers, mode, pause, online, now, notice) {
    const batchId = randomUUID();
    const total = options.items.length;
    const ledger = openLedger(mode, batchId, options, log);
    const requests = options.items.map((item) => itemOptions(item, options));
    const entries = requests.map((request, offset) => runItem(offset + 1, request));
    const results = new Array(total);
    const content = options.content ?? "main";
    const papers = new PaperList(backend, batchId, options.savePath, requests.map((request) => batchPaper(request, undefined, mode === "entitled_only" ? "school" : "open", content)));
    const wantsFiles = options.content === "both";
    const wantsMarkdown = !!options.fulltext;
    const openProgress = mode !== "entitled_only" && total >= OPEN_PROGRESS_MIN_ITEMS && !!backend?.reportBatchProgress;
    const openRunning = mode !== "entitled_only";
    const state = {
        searchers,
        options,
        backend,
        log,
        createTiers,
        mode,
        pause,
        online,
        now,
        batchId,
        total,
        ledger,
        requests,
        entries,
        results,
        content,
        papers,
        recordedOffsets: new Set(),
        figuresLater: new Set(),
        figuresTried: false,
        wantsFiles,
        wantsMarkdown,
        finishing: new Set(),
        openProgress,
        missed: [],
        queue: [],
        openRunning,
        checked: 0,
        openFound: 0,
        openSettled: 0,
        succeeded: 0,
        failed: 0,
        stoppedPapers: 0,
        preprints: 0,
        away: false,
        stopped: false,
        wake: undefined,
        reports: Promise.resolve(),
        watch: { log, pause, online, notice: (phase) => notice(state, phase) },
        nextOpen: 0,
        viaSchool: new Set(),
        held: new Map(),
        heldBy: new Set(),
        waitEnded: new Map(),
        paperPublishers: new Map(),
        holdOk: undefined,
        publishers: new Map(),
        blockedUntil: new Map(),
        triedAgain: new Set(),
        givenUp: new Set(),
        blockedInRow: new Map(),
        withoutAccessYet: new Set(),
        partsYet: new Set(),
        unexplainedYet: new Set(),
        laterSaid: "",
        groupJournals: undefined,
        lastJournal: "",
        inWindows: new Map(),
        inFlight: 0,
        parallel: undefined,
    };
    return state;
}
export const id = (state, offset) => state.requests[offset].doi || state.requests[offset].paperId;
export const notify = (state) => {
    const resume = state.wake;
    state.wake = undefined;
    resume?.();
};
/** The counts a paper's numbers are read from (numbering.ts). */
export const countsOf = (state) => ({
    openSettled: state.openSettled, succeeded: state.succeeded, failed: state.failed, stoppedPapers: state.stoppedPapers,
    withoutAccessYet: state.withoutAccessYet.size,
    partsYet: state.partsYet.size, unexplainedYet: state.unexplainedYet.size, inFlight: state.inFlight,
});
export const settledOk = (state) => savedCount(countsOf(state));
/** Papers finished so far, as the window's done counts them. */
export const settledCount = (state) => doneCount(countsOf(state));
/** A paper ended through the school without its PDF: failed, or left by the user's stop (not a failure, 2026-11-16). */
export const countNotSaved = (state, offset) => {
    if (stoppedItem(state.results[offset]))
        state.stoppedPapers += 1;
    else
        state.failed += 1;
};
/** A paper ended at the batch's end: saved, failed or left by the stop. */
export const countEnded = (state, offset) => {
    if (state.results[offset].status === "ok")
        state.succeeded += 1;
    else
        countNotSaved(state, offset);
};
/** A paper's Markdown taken back (held with its publisher, fetched again when the user goes on): its attempts from ``from`` on too. */
export function withdrawMarkdown(item, from) {
    item.attempts.length = from;
    delete item.markdown;
}
/** A paper's supplementary files not fetched, for ``reason`` (its PDF stands). */
export function filesSkipped(item, reason) {
    item.supplements = [{ status: "skipped", label: "", reason }];
}
/** An item goes to the run record once, when it has settled. */
export const record = (state, offset) => {
    if (state.recordedOffsets.has(offset))
        return;
    if (!state.figuresTried && figuresMissing(state.results[offset])) {
        state.figuresLater.add(offset);
        return;
    }
    state.recordedOffsets.add(offset);
    recordItem(state.ledger, state.entries[offset], state.results[offset]);
};
//# sourceMappingURL=state.js.map