/** A batch of the supplementary files or the Markdown alone, one paper after another (downloadBatch's serial mode). */
import { randomUUID } from "node:crypto";
import { type RunItem, RunLedger } from "../../../infrastructure/runlog/RunLedger.js";
import type { SchoolBackend, SchoolBatchLater } from "../../../infrastructure/school/index.js";
import type { Searchers } from "../../../registry/searchers.js";
import { figuresMissing, fulltextAlone, markdownBeside, partsSaved } from "../content/markdown/step.js";
import type { DownloadTier } from "../content/pdf/DownloadTier.js";
import { downloadSupplementsOnly } from "../content/supplements/fetch.js";
import type { DownloadWithFallbackOptions, DownloadWithFallbackResult } from "../types.js";
import { AWAY_NOTICE, figuresAtTheEnd, itemOptions, itemResult, openLedger, recorded, recordItem, reportBatchItem, runItem, STOP_NOTICE,
  summary } from "./batchItems.js";
import { PaperList } from "./batchPapers.js";
import { batchPaper, stoppedItem } from "./batchSummary.js";
import type { DownloadBatchItem, DownloadBatchItemResult, DownloadBatchOptions, DownloadBatchResult } from "./batchTypes.js";
import { batchWatch, pageVisit } from "./hourlyWait.js";
import { filesWithoutAccess, markdownWithoutAccess, notReached, partsNamed, partsWithoutAccess, stoppedByUser, waitedOutOnUser } from "./itemOutcome.js";
import { type NetworkWatch, pastNetworkLoss } from "./networkLoss.js";
import { laterSchools, schoolsAfterDefault } from "./otherSchools.js";

/** What a serial batch shares while it runs: its inputs, its papers and counts, the papers waiting for other schools. */
interface SerialRun {
  options: DownloadBatchOptions;
  backend: SchoolBackend | undefined;
  log: (line: string) => void;
  searchers: Searchers;
  createTiers: (backend?: SchoolBackend) => DownloadTier[];
  pause: (ms: number) => Promise<void>;
  online: () => Promise<boolean>;
  content: "supplements" | "markdown";
  batchId: string;
  total: number;
  ledger: RunLedger | null;
  watch: NetworkWatch;
  papers: PaperList;
  items: DownloadBatchItemResult[];
  succeeded: number;
  failed: number;
  /** Papers the user's stop left undone: done, not failed. */
  stoppedPapers: number;
  /** The user seems away: later papers wait briefly on a login or verification. */
  away: boolean;
  /** Papers whose Markdown lacks figures, recorded after their second try at the end (figuresAtTheEnd). */
  figuresLater: Array<{ offset: number; entry: RunItem; request: DownloadWithFallbackOptions; mainPath?: string }>;
  stopped: boolean;
  /** Papers whose Markdown or files lacked access, waiting for the other saved schools. */
  waiting: Map<number, { entry: RunItem; request: DownloadWithFallbackOptions & { doi: string } }>;
}

// 没权限时换下一所学校, asked each time it decides: a change in the window counts at once (settings audit, 2026-12-11).
const otherSchools = (run: SerialRun) => schoolsAfterDefault(run.backend, run.options);

/** The window's counts of the papers finished: saved, failed, left by the stop (done, neither). */
const counts = (run: SerialRun) => ({ done: run.succeeded + run.failed + run.stoppedPapers, succeeded: run.succeeded, failed: run.failed });

const later = (run: SerialRun): SchoolBatchLater => ({ noAccess: run.waiting.size, unexplained: 0, blocked: 0, login: 0,
  papers: { noAccess: [...run.waiting.values()].map(({ request }) => request.doi ?? "").filter(Boolean), unexplained: [], blocked: [],
    login: [] } });

/**
 * A paper's files, its Markdown or both, with ``request``'s school. ``before``: what it had, at the batch's end with
 * another school; only what lacked access is asked for again, the rest kept.
 */
const fetchOnce = async (run: SerialRun, item: DownloadBatchItem, request: DownloadWithFallbackOptions & { doi: string }, entry: RunItem,
  before?: DownloadWithFallbackResult): Promise<DownloadWithFallbackResult> => {
  // 接着下 (resume.ts): a paper whose PDF a batch saved before gets its Markdown beside it, not the PDF again.
  // Done again after a network loss, from what was there before it (``from`` copied each time).
  const markdown = (from: DownloadWithFallbackResult) => pastNetworkLoss(() => {
    const copy = { ...from, attempts: [...from.attempts] };
    // Waiting for the publisher's hour, the window says so and a stop pressed there ends the batch.
    const visit = pageVisit(run.backend, request, run.log, run.pause, undefined, batchWatch(run, request.doi, () => ({ total: run.total, ...counts(run) })));
    return item.mainPath
      ? markdownBeside(copy, item.mainPath, recorded(request, run.ledger, entry), run.searchers, visit)
      : fulltextAlone(copy, recorded(request, run.ledger, entry), run.searchers, visit);
  }, run.watch);
  if (run.content === "markdown") return markdown(before ?? { status: "error", attempts: [] });
  const markdownAgain = !before || markdownWithoutAccess(before);
  let result: DownloadWithFallbackResult = before ?? { status: "error", attempts: [] };
  if (!before || filesWithoutAccess(before)) {
    // The files' visit reads the page for the Markdown too, when that is asked for again.
    const files = await pastNetworkLoss(() => downloadSupplementsOnly(
      recorded({ ...request, ...(markdownAgain ? {} : { fulltext: false }) }, run.ledger, entry), run.backend, run.searchers, item.mainPath), run.watch);
    result = before ? { ...files, attempts: [...before.attempts, ...files.attempts], ...(before.markdown ? { markdown: before.markdown } : {}) }
      : files;
  }
  if (run.options.fulltext && markdownAgain && !stoppedByUser(result)) result = await markdown(result);
  // Its Markdown kept from before, its files asked for again: saved when either is (partsSaved).
  else if (run.options.fulltext && result.markdown) result = { ...result, status: partsSaved(result, result.markdown) };
  return result;
};

/** A paper finished: counted, shown, recorded (its figures once more at the end first). */
const finish = async (run: SerialRun, offset: number, entry: RunItem, request: DownloadWithFallbackOptions & { doi: string }, result: DownloadWithFallbackResult) => {
  const item = run.options.items[offset];
  const before = counts(run);
  // The window's counts after it; its end comes with the batch's results (reportBatchResults).
  await reportBatchItem({ ...request, batch: { id: run.batchId, index: before.done + 1, total: run.total, ...before } }, result, run.backend);
  if (result.status === "ok") run.succeeded += 1;
  else if (stoppedItem(result)) run.stoppedPapers += 1;
  else run.failed += 1;
  run.items[offset] = itemResult(result, offset + 1, request);
  if (figuresMissing(result)) run.figuresLater.push({ offset, entry, request, ...(item.mainPath ? { mainPath: item.mainPath } : {}) });
  else recordItem(run.ledger, entry, result);
  run.papers.set(offset, batchPaper(request, run.items[offset], undefined, run.content, item.mainPath));
};

/**
 * content "supplements" or "markdown": every item, one after another, without the main
 * text's stages: its supplementary files, its Markdown (the full-text package, no PDF in
 * its place: user, 2026-11-16), or both (user, 2026-11-14).
 */
export async function downloadSerialBatch(
  options: DownloadBatchOptions,
  backend: SchoolBackend | undefined,
  log: (line: string) => void,
  searchers: Searchers,
  createTiers: (backend?: SchoolBackend) => DownloadTier[],
  pause: (ms: number) => Promise<void>,
  online: () => Promise<boolean>,
): Promise<DownloadBatchResult> {
  const content = options.content === "markdown" ? "markdown" : "supplements";
  const batchId = randomUUID();
  const total = options.items.length;
  const ledger = openLedger(content, batchId, options, log);
  const watch: NetworkWatch = { log, pause, online };
  const papers = new PaperList(backend, batchId, options.savePath!,
    options.items.map((item) => batchPaper(itemOptions(item, options), undefined, "open", content, item.mainPath)));
  const run: SerialRun = {
    options,
    backend,
    log,
    searchers,
    createTiers,
    pause,
    online,
    content,
    batchId,
    total,
    ledger,
    watch,
    papers,
    items: [],
    succeeded: 0,
    failed: 0,
    stoppedPapers: 0,
    away: false,
    figuresLater: [],
    stopped: false,
    waiting: new Map<number, { entry: RunItem; request: DownloadWithFallbackOptions & { doi: string } }>(),
  };
  await run.papers.send();
  for (const [offset, item] of run.options.items.entries()) {
    // Papers waiting for the end are not done yet: the counts are of those finished.
    const batch = { id: run.batchId, index: offset + 1, total: run.total, ...counts(run) };
    const request = { ...itemOptions(item, run.options), batch, ...(run.away ? { shortUserWait: true } : {}) };
    const entry = runItem(offset + 1, request);
    run.log(`[批量] ${run.content === "markdown" ? "Markdown" : run.options.fulltext ? "补充材料和 Markdown" : "补充材料"} ${offset + 1}/${run.total}：${request.doi || request.paperId}`);
    const result = await fetchOnce(run, item, request, entry);
    if (!run.away && waitedOutOnUser(result)) {
      run.away = true;
      run.log(AWAY_NOTICE);
    }
    if (partsWithoutAccess(result, true) && (await otherSchools(run)).length) {
      // Not finished: it waits for the other schools at the end.
      run.items[offset] = itemResult(result, offset + 1, request);
      run.waiting.set(offset, { entry, request });
      run.papers.set(offset, batchPaper(request, run.items[offset], "school", run.content, item.mainPath));
      await run.papers.send();
      continue;
    }
    await finish(run, offset, entry, request, result);
    if (stoppedByUser(result)) {
      run.stopped = true;
      for (const [rest, item] of run.options.items.entries()) {
        if (rest <= offset) continue;
        const request = itemOptions(item, run.options);
        const skipped = itemResult({ status: "error", attempts: [notReached()],
          ...(run.content === "supplements" ? { supplements: [{ status: "skipped" as const, label: "", reason: "batch_stopped" }] } : {}) },
          rest + 1, request);
        run.items[rest] = skipped;
        recordItem(run.ledger, runItem(rest + 1, request), skipped);
        run.papers.set(rest, batchPaper(request, skipped, undefined, run.content, item.mainPath));
      }
      run.log(STOP_NOTICE);
      break;
    }
    await run.papers.send();
  }
  // The papers whose Markdown or files lacked access go to the other saved schools, one school at a time.
  if (run.waiting.size && !run.stopped) {
    await laterSchools(await otherSchools(run), () => [...run.waiting.keys()], async (school, count) => {
      run.log(`[批量] 没权限的 ${count} 篇换${school.name}再试`);
      run.ledger?.phase(`没权限的 ${count} 篇换${school.name}再试`);
      await run.backend?.reportBatchProgress?.({ id: run.batchId, total: run.total, ...counts(run), current: "",
        finished: false, switchTo: school.name, laterOnly: true, later: later(run) }).catch(() => false);
    }, async (offset, school) => {
      const { entry } = run.waiting.get(offset)!;
      const item = run.options.items[offset];
      const batch = { id: run.batchId, index: offset + 1, total: run.total, ...counts(run) };
      const request = { ...itemOptions(item, run.options), school: school.entityId, batch, ...(run.away ? { shortUserWait: true } : {}) };
      run.log(`[批量] 换${school.name}补${partsNamed(run.items[offset])}：${request.doi || request.paperId}`);
      const result = await fetchOnce(run, item, request, entry, run.items[offset]);
      run.items[offset] = itemResult(result, offset + 1, request);
      if (stoppedByUser(result)) run.stopped = true;
      if (!run.stopped && partsWithoutAccess(result, true)) return;
      const { request: asked } = run.waiting.get(offset)!;
      run.waiting.delete(offset);
      await finish(run, offset, entry, asked, result);
      await run.papers.send();
    }, () => run.stopped);
  }
  // Without access with every school (or the batch stopped first): as they were.
  for (const [offset, { entry, request }] of run.waiting) await finish(run, offset, entry, request, run.items[offset]);
  run.waiting.clear();
  // Markdown saved without some figures: those once more, unless the user stopped the batch (user, 2026-11-23).
  if (!run.stopped) {
    await figuresAtTheEnd(run.figuresLater.map(({ offset, entry, request }) =>
      ({ result: run.items[offset], request: recorded(request, run.ledger, entry) })), run.log, run.ledger);
  }
  for (const { offset, entry, request, mainPath } of run.figuresLater) {
    recordItem(run.ledger, entry, run.items[offset]);
    run.papers.set(offset, batchPaper(request, run.items[offset], undefined, run.content, mainPath));
  }
  await run.papers.send(true);
  run.ledger?.close();
  return summary(run.options.mode ?? "two_phase", run.batchId, run.items, {
    content: run.content,
    ...(run.ledger ? { runLog: run.ledger.dir } : {}),
  });
}
