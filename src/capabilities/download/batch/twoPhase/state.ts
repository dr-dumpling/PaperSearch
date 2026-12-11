/** A two-phase batch's state, made once per batch: its inputs, each paper's result and record, the counts and the lanes. */
import { randomUUID } from "node:crypto";
import { type RunItem, RunLedger } from "../../../../infrastructure/runlog/RunLedger.js";
import type { SchoolBackend } from "../../../../infrastructure/school/index.js";
import type { Searchers } from "../../../../registry/searchers.js";
import { figuresMissing } from "../../content/markdown/step.js";
import type { DownloadTier } from "../../content/pdf/DownloadTier.js";
import type { DownloadContent, DownloadWithFallbackOptions } from "../../types.js";
import { itemOptions, openLedger, recordItem, runItem } from "../batchItems.js";
import { PaperList } from "../batchPapers.js";
import { batchPaper, stoppedItem } from "../batchSummary.js";
import type { DownloadBatchItemResult, DownloadBatchOptions } from "../batchTypes.js";
import type { NetworkWatch } from "../networkLoss.js";
import { type BatchCounts, doneCount, savedCount } from "./numbering.js";
import type { ParallelSetting } from "../windowPlan.js";

/** From this many items the progress window opens at the start, in the open-access stretch. */
export const OPEN_PROGRESS_MIN_ITEMS = 5;

/** One two-phase batch's shared state (downloadTwoPhase makes it once with createBatchState; every step reads and changes it). */
export interface BatchState {
  // The batch's inputs.
  searchers: Searchers;
  options: DownloadBatchOptions;
  backend: SchoolBackend | undefined;
  log: (line: string) => void;
  createTiers: (backend?: SchoolBackend) => DownloadTier[];
  mode: "two_phase" | "entitled_only";
  pause: (ms: number) => Promise<void>;
  online: () => Promise<boolean>;
  now: () => number;
  batchId: string;
  total: number;
  ledger: RunLedger | null;
  /** Each paper's request and its run-record entry, by its offset in the batch. */
  requests: Array<DownloadWithFallbackOptions & { doi: string }>;
  entries: RunItem[];
  content: DownloadContent;
  wantsFiles: boolean;
  wantsMarkdown: boolean;
  /** A large batch shows the window from the start (OPEN_PROGRESS_MIN_ITEMS). */
  openProgress: boolean;
  /** The window's lists of the papers. */
  papers: PaperList;
  /** Without network the window says so, while it is open (a large batch, or the school's lane begun). */
  watch: NetworkWatch;

  // Each paper's result, and its record once it has settled.
  results: Array<DownloadBatchItemResult | undefined>;
  recordedOffsets: Set<number>;
  /** Papers whose Markdown lacks figures: recorded after their second try at the end (figuresAtTheEnd). */
  figuresLater: Set<number>;
  figuresTried: boolean;

  // The counts.
  checked: number;
  openFound: number;
  /** Open-access papers finished (the browser's part done, when they needed one). */
  openSettled: number;
  succeeded: number;
  failed: number;
  /** Papers the user's stop left undone: done, not failed (the window's end counts them apart). */
  stoppedPapers: number;
  /** Of the entitled lane's 成功: arXiv copies, open ones (as the finished card counts them). */
  preprints: number;
  /** Papers of the school lane being downloaded now (several in a batch whose papers run at once). */
  inFlight: number;

  // The two lanes.
  /** The papers the open lane missed, and the browser lane's queue. */
  missed: number[];
  queue: number[];
  /** Open-access papers in the browser's queue for their files or page. */
  finishing: Set<number>;
  openRunning: boolean;
  /** The open lane's next paper. */
  nextOpen: number;
  /** The user seems away: later papers wait briefly on a login or verification. */
  away: boolean;
  stopped: boolean;
  /** The one lane waiting for a paper to come in: woken by notify (one waiter, the last to wait). */
  wake: (() => void) | undefined;

  // The window's reports.
  reports: Promise<unknown>;
  /** What the window was last told of the papers held for a later try. */
  laterSaid: string;

  // Publishers and their holds (holds.ts).
  /** Where the school's login worked in this batch: each such paper's publisher and DOI prefix. */
  viaSchool: Set<string>;
  /** Each held publisher's papers, open-access ones still to be finished among them. */
  held: Map<string, number[]>;
  /**
   * The papers that held their publisher. Gone on with by 登录并继续 and stopped at the school's sign-in page again, such
   * a paper fails and its publisher's other papers go on, not held a second time (Windows, 2026-11-24: Nature Digest, a
   * site with only its subscribers' sign-in, held Springer Nature's 73 other papers again after each 登录并继续).
   */
  heldBy: Set<number>;
  /** Where each paper's wait on a school login ended, as the backend said (trace.loginWaitPage). */
  waitEnded: Map<number, string>;
  /** Each paper's publisher as its own school visit named it. */
  paperPublishers: Map<number, string>;
  /** Each DOI prefix's publisher as the school's stages named it ("Science"); the last one named. */
  publishers: Map<string, string>;
  holdOk: boolean | undefined;
  /** Each held publisher whose site blocked the batch: when its papers are tried again. */
  blockedUntil: Map<string, number>;
  /** Publishers whose papers went on after their pause: blocked again, the batch gives them up. */
  triedAgain: Set<string>;
  /** Publishers given up: their papers not tried yet end as 被网站拦截, untried; no visit of the batch's end goes to them. */
  givenUp: Set<string>;
  /** Without 失败后自动重试: each publisher's papers blocked in a row (BLOCKED_IN_ROW of them give it up). */
  blockedInRow: Map<string, number>;

  // The batch's end (endOfBatch.ts).
  /** Papers without access with the schools tried so far, waiting for the next one. */
  withoutAccessYet: Set<number>;
  /**
   * Open-access papers whose PDF stands, their Markdown or files without access with the schools tried so far
   * (partsWithoutAccess): waiting for the next one, for those alone.
   */
  partsYet: Set<number>;
  /** Papers failed for a reason not known, waiting for their one more try at the end. */
  unexplainedYet: Set<number>;

  // 并行下载 (windows.ts).
  /**
   * One journal's papers one after another when the backend says so (more than one school taking part, user 2026-11-21;
   * kept with the switch at the end, user 2026-11-22). Asked until the backend has run a paper and can say.
   */
  groupJournals: boolean | undefined;
  lastJournal: string;
  /**
   * 并行下载: each DOI in a window now, how many times. A batch may list a DOI twice; the second waits until the first
   * is done (``WindowPlan``'s ``startable``): the backend refuses a DOI it is downloading already, and the second
   * failed in a fraction of a second as 原因不明 (Windows, 2026-12-07: 17 of the 45 papers listed again in 270).
   */
  inWindows: Map<string, number>;
  /** 同时下载 as the backend says it: undefined until asked, null one after another. */
  parallel: (ParallelSetting & { prefixes: Record<string, string> }) | null | undefined;
}

/**
 * The state of one two-phase batch, its run record opened (openLedger says where). ``notice``: the window's line while
 * the network is lost (progress.ts's networkNotice).
 */
export function createBatchState(
  searchers: Searchers,
  options: DownloadBatchOptions,
  backend: SchoolBackend | undefined,
  log: (line: string) => void,
  createTiers: (backend?: SchoolBackend) => DownloadTier[],
  mode: "two_phase" | "entitled_only",
  pause: (ms: number) => Promise<void>,
  online: () => Promise<boolean>,
  now: () => number,
  notice: (state: BatchState, phase: string) => unknown,
): BatchState {
  const batchId = randomUUID();
  const total = options.items.length;
  const ledger = openLedger(mode, batchId, options, log);
  const requests = options.items.map((item) => itemOptions(item, options));
  const entries = requests.map((request, offset) => runItem(offset + 1, request));
  const results: Array<DownloadBatchItemResult | undefined> = new Array(total);
  const content = options.content ?? "main";
  const papers = new PaperList(backend, batchId, options.savePath!, requests.map((request) =>
    batchPaper(request, undefined, mode === "entitled_only" ? "school" : "open", content)));
  const wantsFiles = options.content === "both";
  const wantsMarkdown = !!options.fulltext;
  const openProgress = mode !== "entitled_only" && total >= OPEN_PROGRESS_MIN_ITEMS && !!backend?.reportBatchProgress;
  const openRunning = mode !== "entitled_only";
  const state: BatchState = {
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
    recordedOffsets: new Set<number>(),
    figuresLater: new Set<number>(),
    figuresTried: false,
    wantsFiles,
    wantsMarkdown,
    finishing: new Set<number>(),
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
    viaSchool: new Set<string>(),
    held: new Map<string, number[]>(),
    heldBy: new Set<number>(),
    waitEnded: new Map<number, string>(),
    paperPublishers: new Map<number, string>(),
    holdOk: undefined,
    publishers: new Map<string, string>(),
    blockedUntil: new Map<string, number>(),
    triedAgain: new Set<string>(),
    givenUp: new Set<string>(),
    blockedInRow: new Map<string, number>(),
    withoutAccessYet: new Set<number>(),
    partsYet: new Set<number>(),
    unexplainedYet: new Set<number>(),
    laterSaid: "",
    groupJournals: undefined,
    lastJournal: "",
    inWindows: new Map<string, number>(),
    inFlight: 0,
    parallel: undefined,
  };
  return state;
}

export const id = (state: BatchState, offset: number) => state.requests[offset].doi || state.requests[offset].paperId;

export const notify = (state: BatchState) => {
  const resume = state.wake;
  state.wake = undefined;
  resume?.();
};

/** The counts a paper's numbers are read from (numbering.ts). */
export const countsOf = (state: BatchState): BatchCounts => ({
  openSettled: state.openSettled, succeeded: state.succeeded, failed: state.failed, stoppedPapers: state.stoppedPapers,
  withoutAccessYet: state.withoutAccessYet.size,
  partsYet: state.partsYet.size, unexplainedYet: state.unexplainedYet.size, inFlight: state.inFlight,
});

export const settledOk = (state: BatchState) => savedCount(countsOf(state));

/** Papers finished so far, as the window's done counts them. */
export const settledCount = (state: BatchState) => doneCount(countsOf(state));

/** A paper ended through the school without its PDF: failed, or left by the user's stop (not a failure, 2026-11-16). */
export const countNotSaved = (state: BatchState, offset: number) => {
  if (stoppedItem(state.results[offset]!)) state.stoppedPapers += 1;
  else state.failed += 1;
};

/** A paper ended at the batch's end: saved, failed or left by the stop. */
export const countEnded = (state: BatchState, offset: number) => {
  if (state.results[offset]!.status === "ok") state.succeeded += 1;
  else countNotSaved(state, offset);
};

/** A paper's Markdown taken back (held with its publisher, fetched again when the user goes on): its attempts from ``from`` on too. */
export function withdrawMarkdown(item: DownloadBatchItemResult, from: number): void {
  item.attempts.length = from;
  delete item.markdown;
}

/** A paper's supplementary files not fetched, for ``reason`` (its PDF stands). */
export function filesSkipped(item: DownloadBatchItemResult, reason: string): void {
  item.supplements = [{ status: "skipped", label: "", reason }];
}

/** An item goes to the run record once, when it has settled. */
export const record = (state: BatchState, offset: number) => {
  if (state.recordedOffsets.has(offset)) return;
  if (!state.figuresTried && figuresMissing(state.results[offset])) {
    state.figuresLater.add(offset);
    return;
  }
  state.recordedOffsets.add(offset);
  recordItem(state.ledger, state.entries[offset], state.results[offset]!);
};
