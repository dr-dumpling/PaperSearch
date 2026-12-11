/** A batch whose papers each run the whole funnel in turn (downloadBatch's per_item mode), the waiting ones at its end. */
import { randomUUID } from "node:crypto";
import { type RunItem, RunLedger } from "../../../infrastructure/runlog/RunLedger.js";
import type { SchoolBackend, SchoolBatchLater, SchoolTurn } from "../../../infrastructure/school/index.js";
import type { Searchers } from "../../../registry/searchers.js";
import { figuresMissing, markdownPastNetworkLoss } from "../content/markdown/step.js";
import type { DownloadTier } from "../content/pdf/DownloadTier.js";
import { downloadWithFallback } from "../content/pdf/OpenAccessFallbackService.js";
import { filesPastNetworkLoss } from "../content/supplements/fetch.js";
import type { DownloadContent, DownloadWithFallbackResult } from "../types.js";
import { AWAY_NOTICE, figuresAtTheEnd, itemOptions, itemResult, openLedger, recorded, recordItem, reportBatchItem, runItem, STOP_NOTICE,
  summary } from "./batchItems.js";
import { PaperList } from "./batchPapers.js";
import { batchPaper, stoppedItem } from "./batchSummary.js";
import type { DownloadBatchItemResult, DownloadBatchOptions, DownloadBatchResult } from "./batchTypes.js";
import { batchWatch, pageVisit, pastHourlyLimit } from "./hourlyWait.js";
import { blockedNotice, notReached, onceMoreAtEnd, onceMoreSaid, partsNamed, partsWithoutAccess, publisherBlocked, stoppedByUser, waitedOutOnUser, withoutAccess } from "./itemOutcome.js";
import { type NetworkWatch, pastNetworkLoss } from "./networkLoss.js";
import { accessStillMissing, laterSchools, partsAgain, retrySetting, schoolsAfterDefault, triedSchools } from "./otherSchools.js";

/** What a per-item batch shares while it runs: its inputs, papers and counts, the papers waiting for its end. */
interface PerItemRun {
  searchers: Searchers;
  options: DownloadBatchOptions;
  backend: SchoolBackend | undefined;
  log: (line: string) => void;
  createTiers: (backend?: SchoolBackend) => DownloadTier[];
  pause: (ms: number) => Promise<void>;
  online: () => Promise<boolean>;
  batchId: string;
  total: number;
  ledger: RunLedger | null;
  watch: NetworkWatch;
  content: DownloadContent;
  papers: PaperList;
  items: DownloadBatchItemResult[];
  succeeded: number;
  failed: number;
  /** Papers the user's stop left undone: done, not failed. */
  stoppedPapers: number;
  /** The user seems away: later papers wait briefly on a login or verification. */
  away: boolean;
  /** Papers without access, waiting for the other saved schools at the end. */
  waiting: Map<number, RunItem>;
  /** Of the waiting papers, those whose PDF stands, waiting for their Markdown or files alone (partsWithoutAccess). */
  partsOnly: Set<number>;
  /** Papers failed for a reason not known, waiting for their one more try at the end (user, 2026-11-22). */
  unexplainedYet: Map<number, RunItem>;
  /** What the window was last told of the papers held for a later try. */
  laterSaid: string;
  /** Papers whose Markdown lacks figures, recorded after their second try at the end (figuresAtTheEnd). */
  figuresLater: Map<number, RunItem>;
  stopped: boolean;
}

// 没权限时换下一所学校 and 失败后自动重试, asked each time they decide: a change in the window counts at once (settings
// audit, 2026-12-11).
const otherSchools = (run: PerItemRun) => schoolsAfterDefault(run.backend, run.options);

const retrying = (run: PerItemRun) => retrySetting(run.backend);

/** The window's counts of the papers finished: saved, failed, left by the stop (done, neither). */
const counts = (run: PerItemRun) => ({ done: run.succeeded + run.failed + run.stoppedPapers, succeeded: run.succeeded, failed: run.failed });

/** A finished paper counted: saved, failed, or left by the stop. */
const count = (run: PerItemRun, result: DownloadWithFallbackResult) => {
  if (result.status === "ok") run.succeeded += 1;
  else if (stoppedItem(result)) run.stoppedPapers += 1;
  else run.failed += 1;
};

// The papers held for a later try are in the window's ring beside those done (user, 2026-11-23), told when they change.
const dois = (run: PerItemRun, entries: Map<number, RunItem>) => [...entries.values()].map((entry) => entry.doi ?? "").filter(Boolean);

const later = (run: PerItemRun): SchoolBatchLater => ({ noAccess: run.waiting.size, unexplained: run.unexplainedYet.size, blocked: 0, login: 0,
  papers: { noAccess: dois(run, run.waiting), unexplained: dois(run, run.unexplainedYet), blocked: [], login: [] } });

/** The window told of them, and at the switch to another school, its name; none once every paper is done. */
const reportLater = async (run: PerItemRun, school?: SchoolTurn) => {
  const held = later(run);
  if (!run.backend?.reportBatchProgress || counts(run).done >= run.total || !school && JSON.stringify(held) === run.laterSaid) return;
  run.laterSaid = JSON.stringify(held);
  await run.backend.reportBatchProgress({ id: run.batchId, total: run.total, ...counts(run), current: "",
    finished: false, later: held, ...(school ? { switchTo: school.name } : {}), laterOnly: true }).catch(() => false);
};

/** ``doi`` waits for its publisher's hour in place: the window says so, a stop pressed there ends the batch. */
const hourlyWatch = (run: PerItemRun, doi: string) => batchWatch(run, doi, () => ({ total: run.total, ...counts(run) }));

/** A finished paper into the run's records, unless its Markdown's figures wait for the end. */
const record = (run: PerItemRun, offset: number, entry: RunItem) => {
  if (figuresMissing(run.items[offset])) run.figuresLater.set(offset, entry);
  else recordItem(run.ledger, entry, run.items[offset]);
};

/** A paper's school stage once more (another saved school when given), its files and Markdown when it comes. */
const again = async (run: PerItemRun, offset: number, entry: RunItem, school?: SchoolTurn) => {
  await reportLater(run);
  const request = { ...itemOptions(run.options.items[offset], run.options), ...(school ? { school: school.entityId } : {}) };
  const batch = { id: run.batchId, index: offset + 1, total: run.total, ...counts(run) };
  run.log(school ? `[批量] 换${school.name}：${request.doi || request.paperId}` : `[批量] 再试一次：${request.doi || request.paperId}`);
  const result = await pastNetworkLoss(() => pastHourlyLimit(
    () => downloadWithFallback(run.searchers, recorded({ ...request, batch, ...(run.away ? { shortUserWait: true } : {}) }, run.ledger, entry),
      run.createTiers(run.backend).filter((tier) => tier.stage === "entitled_access")),
    run.log,
    run.pause,
    run.backend,
    hourlyWatch(run, request.doi),
  ), run.watch);
  const before = run.items[offset];
  // Another school's visit that settled nothing of access: the earlier 没权限 stays the conclusion.
  const kept = school ? accessStillMissing(before, result, school.name) : undefined;
  const finished = itemResult({ ...result, attempts: [...before.attempts, ...result.attempts, ...(kept ? [kept] : [])],
    ...(before.markdown ? { markdown: before.markdown } : {}) }, offset + 1, request);
  run.items[offset] = finished;
  if (result.status === "ok") {
    await filesPastNetworkLoss(finished, recorded({ ...request, batch }, run.ledger, entry), run.backend, run.searchers, run.watch);
    if (finished.markdown?.status !== "ok") {
      await markdownPastNetworkLoss(finished, recorded({ ...request, batch }, run.ledger, entry), run.searchers,
        pageVisit(run.backend, { ...request, batch }, run.log, run.pause, undefined, hourlyWatch(run, request.doi)), run.watch);
    }
  }
  if (stoppedByUser(result)) run.stopped = true;
  return finished;
};

/** A paper whose PDF stands, its Markdown or files without access, with another school: those alone. */
const partsAt = async (run: PerItemRun, offset: number, entry: RunItem, school: SchoolTurn) => {
  await reportLater(run);
  const request = { ...itemOptions(run.options.items[offset], run.options), school: school.entityId };
  const batch = { id: run.batchId, index: offset + 1, total: run.total, ...counts(run) };
  const item = run.items[offset];
  run.log(`[批量] 换${school.name}补${partsNamed(item)}：${request.doi || request.paperId}`);
  await partsAgain(item, recorded({ ...request, batch, ...(run.away ? { shortUserWait: true } : {}) }, run.ledger, entry), run.backend,
    run.searchers, pageVisit(run.backend, { ...request, batch, ...(run.away ? { shortUserWait: true } : {}) }, run.log, run.pause), run.watch);
  if (stoppedByUser(item)) run.stopped = true;
  return item;
};

/** A paper finished at the end: counted, recorded, shown. */
const finish = async (run: PerItemRun, offset: number, entry: RunItem) => {
  const request = itemOptions(run.options.items[offset], run.options);
  const before = counts(run);
  const batch = { id: run.batchId, index: before.done + 1, total: run.total, ...before };
  count(run, run.items[offset]);
  await reportBatchItem({ ...request, batch }, run.items[offset], run.backend);
  record(run, offset, entry);
  run.papers.set(offset, batchPaper(request, run.items[offset], undefined, run.content));
  await run.papers.send();
};

/** per_item: each item runs the whole funnel before the next one starts; those waiting for the end go on there. */
export async function downloadPerItem(
  searchers: Searchers,
  options: DownloadBatchOptions,
  backend: SchoolBackend | undefined,
  log: (line: string) => void,
  createTiers: (backend?: SchoolBackend) => DownloadTier[],
  pause: (ms: number) => Promise<void>,
  online: () => Promise<boolean>,
): Promise<DownloadBatchResult> {
  const batchId = randomUUID();
  const total = options.items.length;
  const ledger = openLedger("per_item", batchId, options, log);
  const watch: NetworkWatch = { log, pause, online };
  const content = options.content ?? "main";
  const papers = new PaperList(backend, batchId, options.savePath!,
    options.items.map((item) => batchPaper(itemOptions(item, options), undefined, "open", content)));
  const run: PerItemRun = {
    searchers,
    options,
    backend,
    log,
    createTiers,
    pause,
    online,
    batchId,
    total,
    ledger,
    watch,
    content,
    papers,
    items: [],
    succeeded: 0,
    failed: 0,
    stoppedPapers: 0,
    away: false,
    waiting: new Map<number, RunItem>(),
    partsOnly: new Set<number>(),
    unexplainedYet: new Map<number, RunItem>(),
    laterSaid: "",
    figuresLater: new Map<number, RunItem>(),
    stopped: false,
  };
  run.laterSaid = JSON.stringify(later(run));
  await run.papers.send();
  for (const [offset, item] of run.options.items.entries()) {
    const index = offset + 1;
    const request = itemOptions(item, run.options);
    const entry = runItem(index, request);
    run.log(`[批量] 第 ${index}/${run.total} 篇：${request.doi || request.paperId}`);
    // Papers waiting for the end (without access, 原因不明) are not done yet: the counts are of those finished.
    const batch = { id: run.batchId, index, total: run.total, ...counts(run) };
    const result = await pastNetworkLoss(() => pastHourlyLimit(
      () =>
        downloadWithFallback(
          run.searchers,
          recorded({ ...request, batch, ...(run.away ? { shortUserWait: true } : {}) }, run.ledger, entry),
          run.createTiers(run.backend),
        ),
      run.log,
      run.pause,
      run.backend,
      hourlyWatch(run, request.doi),
    ), run.watch);
    if (!run.away && waitedOutOnUser(result)) {
      run.away = true;
      run.log(AWAY_NOTICE);
    }
    const finished = itemResult(result, index, request);
    if (!stoppedByUser(result)) await filesPastNetworkLoss(finished, recorded({ ...request, batch }, run.ledger, entry), run.backend, run.searchers, run.watch);
    if (!stoppedByUser(result)) {
      await markdownPastNetworkLoss(finished, recorded({ ...request, batch }, run.ledger, entry), run.searchers,
        pageVisit(run.backend, { ...request, batch }, run.log, run.pause, undefined, hourlyWatch(run, request.doi)), run.watch);
    }
    run.items.push(finished);
    const partsLacking = partsWithoutAccess(finished);
    if ((withoutAccess(finished) && !stoppedByUser(finished) || partsLacking) && (await otherSchools(run)).length) {
      // Not finished: it waits for the other schools at the end (its Markdown or files alone when its PDF stands).
      run.waiting.set(offset, entry);
      if (partsLacking) run.partsOnly.add(offset);
      run.papers.set(offset, batchPaper(request, finished, "school", run.content));
      await run.papers.send();
      await reportLater(run);
      continue;
    }
    if (onceMoreAtEnd(finished) && await retrying(run)) {
      // Not finished: once more at the end, with this school.
      run.unexplainedYet.set(offset, entry);
      run.papers.set(offset, batchPaper(request, finished, "school", run.content));
      await run.papers.send();
      await reportLater(run);
      continue;
    }
    count(run, finished);
    // The window's counts after it; its end comes with the batch's results (reportBatchResults).
    await reportBatchItem({ ...request, batch: { ...batch, index: batch.done + 1 } }, finished, run.backend);
    record(run, offset, entry);
    run.papers.set(offset, batchPaper(request, finished, undefined, run.content));
    if (publisherBlocked(result)) run.log(blockedNotice(request.doi || request.paperId));
    if (stoppedByUser(finished)) {
      run.stopped = true;
      for (const [rest, restItem] of run.options.items.entries()) {
        if (rest <= offset) continue;
        const restRequest = itemOptions(restItem, run.options);
        const restFinished = itemResult({ status: "error", attempts: [notReached()] }, rest + 1, restRequest);
        recordItem(run.ledger, runItem(rest + 1, restRequest), restFinished);
        run.items.push(restFinished);
        run.papers.set(rest, batchPaper(restRequest, restFinished, undefined, run.content));
      }
      run.log(STOP_NOTICE);
      break;
    }
    await run.papers.send();
  }
  return perItemEnd(run);
}

/** A per-item batch's end: 原因不明 once more, the papers without access with the other schools, the figures, the summary. */
async function perItemEnd(run: PerItemRun): Promise<DownloadBatchResult> {
  // 原因不明 once more, with this school, before any other school (user, 2026-11-22).
  if (run.unexplainedYet.size && !run.stopped) {
    const said = onceMoreSaid([...run.unexplainedYet.keys()].map((offset) => run.items[offset]));
    run.log(`[批量] ${said}`);
    run.ledger?.phase(said);
    for (const [offset, entry] of [...run.unexplainedYet]) {
      if (run.stopped) break;
      const finished = await again(run, offset, entry);
      run.unexplainedYet.delete(offset);
      if (!run.stopped && withoutAccess(finished) && (await otherSchools(run)).length) run.waiting.set(offset, entry);
      else await finish(run, offset, entry);
    }
  }
  for (const [offset, entry] of run.unexplainedYet) await finish(run, offset, entry);
  // The papers without access go to the other saved schools, one school at a time.
  if (run.waiting.size && !run.stopped) {
    await laterSchools(await otherSchools(run), () => [...run.waiting.keys()], async (school, count) => {
      run.log(`[批量] 没权限的 ${count} 篇换${school.name}再试`);
      run.ledger?.phase(`没权限的 ${count} 篇换${school.name}再试`);
      await reportLater(run, school);
    }, async (offset, school) => {
      const entry = run.waiting.get(offset)!;
      if (run.partsOnly.has(offset)) {
        if (!run.stopped && partsWithoutAccess(await partsAt(run, offset, entry, school))) return;
        run.waiting.delete(offset);
        await finish(run, offset, entry);
        return;
      }
      const finished = await again(run, offset, entry, school);
      if (!run.stopped && withoutAccess(finished)) {
        triedSchools(finished);
        return;
      }
      run.waiting.delete(offset);
      await finish(run, offset, entry);
    }, () => run.stopped);
  }
  // Without access with every school (or the batch stopped first): failed.
  for (const [offset, entry] of run.waiting) await finish(run, offset, entry);
  // Markdown saved without some figures: those once more, unless the user stopped the batch (user, 2026-11-23).
  if (!run.stopped) {
    await figuresAtTheEnd([...run.figuresLater].map(([offset, entry]) =>
      ({ result: run.items[offset], request: recorded(itemOptions(run.options.items[offset], run.options), run.ledger, entry) })), run.log, run.ledger);
  }
  for (const [offset, entry] of run.figuresLater) {
    recordItem(run.ledger, entry, run.items[offset]);
    run.papers.set(offset, batchPaper(itemOptions(run.options.items[offset], run.options), run.items[offset], undefined, run.content));
  }
  await run.papers.send(true);
  run.ledger?.close();
  return summary("per_item", run.batchId, run.items, {
    content: run.options.content ?? "main",
    ...(run.ledger ? { runLog: run.ledger.dir } : {}),
  });
}
