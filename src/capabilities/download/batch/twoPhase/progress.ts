/** The progress window: its counts, lanes and lists, one report after another so that the counts never go back. */
import type { SchoolBatchLater, SchoolBatchUpdate, SchoolHeldPublisher, SchoolHourlyHold } from "../../../../infrastructure/school/index.js";
import { batchPaper } from "../batchSummary.js";
import { type BatchState, settledCount, settledOk } from "./state.js";

/** Every source that needs no browser: open access, publisher APIs, Sci-Hub when on (the guide's 开放下载). */
export const OPEN_CHANNEL = "开放下载";

export const HOLD_WAIT_PHASE = "其他篇目已完成，等你回来点“登录并继续”";

/** A time of day as the batch's lines say it ("01:05"). */
export const clockTime = (at: number) => new Date(at).toTimeString().slice(0, 5);

// The window's lines while the lanes run, one report after another so that
// the counts never go back. Beside a running download only the counts and
// the lanes lines change (a backend that cannot do that gets none of these).
// One line in the window: the papers each lane got, which add up to its 成功
// (失败 and 剩余 are the batch's alone; a lane's "left" read as all going to
// the school, the user's review 2026-11-10).
export const lanes = (state: BatchState) => `${OPEN_CHANNEL} ${state.openFound + state.preprints} 篇 · 机构下载 ${state.succeeded - state.preprints} 篇`;

/** The window's counts as they are now, the open lane's line while it runs and the lanes line. */
const progressNow = (state: BatchState, current: string) => withLater(state, {
  id: state.batchId, total: state.total, done: settledCount(state), succeeded: settledOk(state), failed: state.failed, current, finished: false,
  ...(state.openRunning ? { phase: `${OPEN_CHANNEL}：已查 ${state.checked}/${state.total} 篇，找到 ${state.openFound} 篇`, channel: OPEN_CHANNEL } : {}),
  ...(state.missed.length ? { lanes: lanes(state) } : {}),
});

export const reportProgress = (state: BatchState, current: string) => {
  if (!state.openProgress) return state.reports;
  const update = progressNow(state, current);
  state.reports = state.reports.then(() => state.backend!.reportBatchProgress!(update)).catch(() => false);
  return state.reports;
};

/**
 * After a paper, or a paper's part, through the school: the window's counts as they are now, whatever ran beside it (the
 * open lane, the other windows). The backend counts none of a batch's papers itself: it counted a paper the batch held
 * for another school, then the paper's Markdown as another, and the next paper's counts took them back (Windows,
 * 2026-12-10: 5/18, 4/18, 5/18). Not once every paper is done: the batch's end says that.
 */
export const reportCounts = (state: BatchState) => {
  if (!state.backend?.reportBatchProgress || settledCount(state) >= state.total) return state.reports;
  const update = progressNow(state, "");
  state.reports = state.reports.then(() => state.backend!.reportBatchProgress!(update)).catch(() => false);
  return state.reports;
};

// The window's lists, queued behind the progress reports in the order things happened.
export const sendPapers = (state: BatchState, last = false) => {
  state.reports = state.reports.then(() => state.papers.send(last));
  return state.reports;
};

export const settle = (state: BatchState, offset: number, waiting?: "school") =>
  state.papers.set(offset, batchPaper(state.requests[offset], state.results[offset], waiting, state.content));

// The papers held for a later try, by why, are in the window's ring beside those done, not in 剩余 unsaid (user,
// 2026-11-23): every report to it says them, and one of its own does before a paper's school visit when they changed.
/** The papers held for a later try now. */
export const later = (state: BatchState): SchoolBatchLater => {
  const waiting = (blocked: boolean) => [...state.held].filter(([key]) => state.blockedUntil.has(key) === blocked).flatMap(([, offsets]) => offsets);
  const until = [...state.blockedUntil].filter(([key]) => state.held.get(key)?.length).map(([, at]) => at);
  const dois = (offsets: Iterable<number>) => [...offsets].map((offset) => state.requests[offset].doi).filter(Boolean);
  const blocked = waiting(true), login = waiting(false);
  return { noAccess: state.withoutAccessYet.size + state.partsYet.size, unexplained: state.unexplainedYet.size, blocked: blocked.length,
    login: login.length, ...(until.length ? { blockedAt: Math.min(...until) } : {}),
    papers: { noAccess: dois([...state.withoutAccessYet, ...state.partsYet]), unexplained: dois(state.unexplainedYet), blocked: dois(blocked),
      login: dois(login) } };
};

/** A report to the window with them (``later``). */
export const withLater = <T extends SchoolBatchUpdate>(state: BatchState, update: T): T => {
  const counts = later(state);
  state.laterSaid = JSON.stringify(counts);
  return { ...update, later: counts };
};

/** The window told of papers held for a later try, or back from it, when no report has said so; none once all are done. */
export const reportLater = (state: BatchState) => {
  if (!state.backend?.reportBatchProgress || JSON.stringify(later(state)) === state.laterSaid || settledCount(state) >= state.total) return state.reports;
  const update = withLater(state, { id: state.batchId, total: state.total, done: settledCount(state), succeeded: settledOk(state), failed: state.failed, current: "",
    finished: false, laterOnly: true });
  state.reports = state.reports.then(() => state.backend!.reportBatchProgress!(update)).catch(() => false);
  return state.reports;
};

/** The held publishers waiting for the user (登录并继续), not those blocked. */
export const heldList = (state: BatchState): SchoolHeldPublisher[] => [...state.held.entries()].filter(([key]) => !state.blockedUntil.has(key)).map(([key, offsets]) => ({
  key, name: state.publishers.get(key) ?? key, count: offsets.length,
}));

/** The window's line and button for the held publishers (none: cleared). */
export const reportHeld = (state: BatchState, waiting = false) => {
  if (!state.backend?.reportBatchProgress || !state.holdOk) return state.reports;
  const update = withLater(state, { id: state.batchId, total: state.total, done: settledCount(state), succeeded: settledOk(state), failed: state.failed, current: "",
    finished: false, held: heldList(state), ...(waiting ? { phase: HOLD_WAIT_PHASE, heldWait: true } : { lanes: lanes(state) }) });
  state.reports = state.reports.then(() => state.backend!.reportBatchProgress!(update)).catch(() => false);
  return state.reports;
};

/** The window's line while blocked publishers' papers wait: when they are tried again, how many. */
export const reportBlocked = (state: BatchState) => {
  if (!state.backend?.reportBatchProgress || !state.blockedUntil.size) return state.reports;
  const until = Math.min(...state.blockedUntil.values());
  const count = [...state.blockedUntil.keys()].reduce((sum, key) => sum + (state.held.get(key)?.length ?? 0), 0);
  if (!count) return state.reports;
  const update = withLater(state, { id: state.batchId, total: state.total, done: settledCount(state), succeeded: settledOk(state), failed: state.failed, current: "",
    finished: false, phase: `被网站拦截，${clockTime(until)} 再试暂停的 ${count} 篇` });
  state.reports = state.reports.then(() => state.backend!.reportBatchProgress!(update)).catch(() => false);
  return state.reports;
};

/**
 * The window's line while the batch waits for publishers' hourly limits (``holds``, the first to go first): ``current``,
 * the paper waiting in place (one after another), else none. The answer brings a stop pressed in the window (终止).
 */
export const reportHourly = (state: BatchState, holds: SchoolHourlyHold[], current = "") => {
  if (!state.backend?.reportBatchProgress) return state.reports;
  const update = withLater(state, { id: state.batchId, total: state.total, done: settledCount(state), succeeded: settledOk(state), failed: state.failed,
    current, finished: false, hourly: holds });
  state.reports = state.reports.then(() => state.backend!.reportBatchProgress!(update)).catch(() => false);
  return state.reports;
};

/** The window's line while the network is lost, while the window is open (a large batch, or the school's lane begun). */
export const networkNotice = (state: BatchState, phase: string) => {
  if (!state.backend?.reportBatchProgress || !(state.openProgress || state.missed.length)) return state.reports;
  const update = withLater(state, { id: state.batchId, total: state.total, done: settledCount(state), succeeded: settledOk(state), failed: state.failed, current: "",
    finished: false, phase });
  state.reports = state.reports.then(() => state.backend!.reportBatchProgress!(update)).catch(() => false);
  return state.reports;
};
