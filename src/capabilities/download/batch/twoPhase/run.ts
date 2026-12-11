/** A two-phase batch run: its state made, its two lanes, its end. */
import type { SchoolBackend } from "../../../../infrastructure/school/index.js";
import type { Searchers } from "../../../../registry/searchers.js";
import type { DownloadTier } from "../../content/pdf/DownloadTier.js";
import { itemResult } from "../batchItems.js";
import type { DownloadBatchOptions, DownloadBatchResult } from "../batchTypes.js";
import { wait } from "../hourlyWait.js";
import { networkReachable } from "../networkLoss.js";
import { finishBatch, retryUnexplained, toOtherSchools, waitForHeld } from "./endOfBatch.js";
import { openLane } from "./openLane.js";
import { later, networkNotice, sendPapers } from "./progress.js";
import { createBatchState } from "./state.js";
import { lane } from "./windows.js";

/**
 * two_phase (and entitled_only): the open-access lane and the browser's lane at once, then the batch's end
 * (endOfBatch.ts). Every step works on one BatchState (state.ts).
 */
export async function downloadTwoPhase(
  searchers: Searchers,
  options: DownloadBatchOptions,
  backend: SchoolBackend | undefined,
  log: (line: string) => void,
  createTiers: (backend?: SchoolBackend) => DownloadTier[],
  mode: "two_phase" | "entitled_only" = "two_phase",
  pause: (ms: number) => Promise<void> = wait,
  online: () => Promise<boolean> = networkReachable,
  now: () => number = Date.now,
): Promise<DownloadBatchResult> {
  const state = createBatchState(searchers, options, backend, log, createTiers, mode, pause, online, now, networkNotice);
  state.laterSaid = JSON.stringify(later(state));
  if (state.mode === "entitled_only") {
    for (const [offset, request] of state.requests.entries()) {
      state.results[offset] = itemResult({ status: "error", attempts: [] }, offset + 1, request);
      state.missed.push(offset);
      state.queue.push(offset);
    }
    state.log(`[批量] 跳过开放来源，${state.total} 篇直接进入机构下载`);
    state.ledger?.phase(`机构下载 ${state.total} 篇`);
  } else state.ledger?.phase(`开放来源 ${state.total} 篇`);
  void sendPapers(state);
  // Two lanes at once. The open lane checks every item in turn, needing no browser; each item it misses joins the queue
  // of the browser's lane, which starts on the first one at once and takes them one after another (one browser, one
  // school login). Each paper is finished in its turn, its PDF, its supplementary files and its Markdown, never left for
  // a later round (user, 2026-11-15): an open-access paper whose files or page need the browser joins the same queue, to
  // be finished there. A large batch shows the window from the start: one count for the whole batch, where an item
  // counts once it is finished.
  await Promise.all([state.mode === "entitled_only" ? undefined : openLane(state), lane(state)]);
  await waitForHeld(state);
  await retryUnexplained(state);
  await toOtherSchools(state);
  return finishBatch(state);
}
