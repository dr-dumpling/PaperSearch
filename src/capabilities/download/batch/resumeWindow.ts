/**
 * 接着下 in one progress window (backlog 32). A resume runs up to four batches one after another (the papers not saved,
 * then of those saved: their files and Markdown, their files, their Markdown), each a downloadBatch with a batch id of
 * its own: the window took each for a new batch and showed only the last (2026-12-08, D4: 8 papers, the card said
 * 共 1 篇). Each batch runs with a view of the backend that makes its reports the resume's: one id, its papers after
 * those of the batches before it, its counts going on from theirs, the whole resume's total. A batch's end is not the
 * window's: the window waits for the next batch, and its finished card comes once, at the resume's end, with every
 * batch's results.
 */
import { randomUUID } from "node:crypto";
import type {
  CnkiSearchRequest,
  SchoolBackend,
  SchoolBatchLater,
  SchoolBatchPaper,
  SchoolBatchPapers,
  SchoolBatchPosition,
  SchoolBatchResults,
  SchoolBatchUpdate,
} from "../../../infrastructure/school/index.js";
import { itemOptions } from "./batchItems.js";
import { batchPaper } from "./batchSummary.js";
import type { DownloadBatchItem, DownloadBatchResult } from "./batchTypes.js";

/** Where a batch of the resume stands: the papers and counts of the batches before it, its own papers. */
interface Stretch {
  offset: number;
  size: number;
  done: number;
  succeeded: number;
  /** Failed: not those the user's stop left undone, which are done and come apart at the end (``stopped_count``). */
  failed: number;
}

/** A batch's end clears the papers held for a later try, as the window's finished card would. */
const NONE_LATER: SchoolBatchLater = { noAccess: 0, unexplained: 0, blocked: 0, login: 0,
  papers: { noAccess: [], unexplained: [], blocked: [], login: [] } };

export class ResumeWindow {
  /** The one batch the window knows the resume as. */
  readonly id = randomUUID();
  private readonly total: number;
  /** Every paper of the resume, in the order its batches take them, as the window lists it while waiting. */
  private readonly papers: SchoolBatchPaper[];
  /** The batches run so far: their papers and counts. */
  private before = { offset: 0, done: 0, succeeded: 0, failed: 0 };
  /** Each batch's results, as its end would have shown them. */
  private readonly parts: SchoolBatchResults[] = [];
  /** The later batches' papers are in the window's lists (the first list that got through took them). */
  private announced = false;
  private folder = "";

  constructor(private readonly backend: SchoolBackend | undefined, items: DownloadBatchItem[]) {
    this.total = items.length;
    this.papers = items.map((item, offset) => ({ ...batchPaper(itemOptions(item, { items: [] }), undefined, "open", "main"),
      index: offset + 1 }));
  }

  /** One batch of the resume, of ``size`` papers: ``run`` downloads it with the backend whose reports are the resume's. */
  async batch(size: number, run: (backend: SchoolBackend | undefined) => Promise<DownloadBatchResult>): Promise<DownloadBatchResult> {
    const stretch: Stretch = { ...this.before, size };
    const result = await run(this.backend && this.view(this.backend, stretch));
    this.before = { offset: stretch.offset + size, done: stretch.done + result.total,
      succeeded: stretch.succeeded + result.succeeded, failed: stretch.failed + result.failed - (result.stoppedItems ?? 0) };
    return result;
  }

  /**
   * The resume's end: the window's finished card, every batch counted. Papers of batches a stop in the window left
   * unrun are left by the stop, as a batch's papers not reached are.
   */
  async finish(): Promise<void> {
    const backend = this.backend;
    if (!backend?.reportBatchProgress || !this.parts.length) return;
    const unrun = this.papers.slice(this.before.offset);
    if (unrun.length && this.folder) {
      await backend.reportBatchPapers?.({ id: this.id, folder: this.folder,
        papers: unrun.map((paper) => ({ ...paper, state: "stopped" as const })) }, true).catch(() => false);
    }
    // The papers left by a stop, unrun or in a batch, come as such (``stopped_count``), not as failed.
    await backend.reportBatchProgress({ id: this.id, total: this.total, done: this.before.done + unrun.length,
      succeeded: this.before.succeeded, failed: this.before.failed, finished: true,
      results: mergeResults(this.parts, unrun.length) }).catch(() => false);
  }

  private view(inner: SchoolBackend, at: Stretch): SchoolBackend {
    // The batch's counts after those of the batches before it, of the whole resume.
    const counts = (batch: Pick<SchoolBatchPosition, "done" | "succeeded" | "failed">) => ({ id: this.id, total: this.total,
      done: at.done + batch.done, succeeded: at.succeeded + batch.succeeded, failed: at.failed + batch.failed });
    const position = (batch: SchoolBatchPosition): SchoolBatchPosition => ({ ...counts(batch), index: at.offset + batch.index });
    return {
      probe: (signal) => inner.probe(signal),
      downloadLegalDoi: (request) => inner.downloadLegalDoi(request.batch ? { ...request, batch: position(request.batch) } : request),
      ...(inner.withBatchSession
        ? { withBatchSession: <T>(run: (scoped: SchoolBackend) => Promise<T>) =>
            inner.withBatchSession!((scoped) => run(this.view(scoped, at))) }
        : {}),
      ...(inner.reportBatchProgress
        ? { reportBatchProgress: (update: SchoolBatchUpdate, signal?: AbortSignal) => {
            // Its end: the results wait for the resume's, the window for the next batch.
            if (update.finished && update.results) this.parts.push(update.results);
            const { results: _results, ...said } = update;
            return inner.reportBatchProgress!({ ...said, ...counts(update), finished: false,
              ...(update.finished ? { held: [], later: NONE_LATER } : {}) }, signal);
          } }
        : {}),
      ...(inner.reportBatchPapers
        ? { reportBatchPapers: (update: SchoolBatchPapers, last?: boolean) => this.list(inner, at, update, last) }
        : {}),
      ...(inner.takeBatchRequests ? { takeBatchRequests: () => inner.takeBatchRequests!(this.id) } : {}),
      ...(inner.keepSession ? { keepSession: (signal?: AbortSignal, window?: number) => inner.keepSession!(signal, window) } : {}),
      ...(inner.closeWindow ? { closeWindow: (window: number) => inner.closeWindow!(window) } : {}),
      ...(inner.parallelSetting ? { parallelSetting: (signal?: AbortSignal) => inner.parallelSetting!(signal) } : {}),
      ...(inner.hourlyWait ? { hourlyWait: (publisher: string, signal?: AbortSignal) => inner.hourlyWait!(publisher, signal) } : {}),
      ...(inner.schoolSwitch ? { schoolSwitch: (signal?: AbortSignal) => inner.schoolSwitch!(signal) } : {}),
      ...(inner.holdSupported ? { holdSupported: () => inner.holdSupported!() } : {}),
      ...(inner.cnkiSearch ? { cnkiSearch: (request: CnkiSearchRequest) => inner.cnkiSearch!(request) } : {}),
    };
  }

  /** A batch's papers after those before it; the first list that gets through brings the later batches' papers too. */
  private async list(inner: SchoolBackend, at: Stretch, update: SchoolBatchPapers, last?: boolean): Promise<boolean> {
    this.folder = update.folder;
    const later = this.announced ? [] : this.papers.slice(at.offset + at.size);
    const sent = await inner.reportBatchPapers!({ id: this.id, folder: update.folder,
      papers: [...update.papers.map((paper) => ({ ...paper, index: at.offset + paper.index })), ...later] }, last);
    if (sent) this.announced = true;
    return sent;
  }
}

/**
 * The resume's results from its batches', as one batch of the first one's content. A later batch of the files alone or
 * of the Markdown alone went on with papers saved before: what it did not get is what they still lack (补充材料, Markdown),
 * not their PDF, and a Markdown saved alone is counted as Markdown. ``unrun``: papers of batches a stop left unrun.
 */
export function mergeResults(parts: SchoolBatchResults[], unrun = 0): SchoolBatchResults {
  const [first] = parts;
  const merged: SchoolBatchResults = { content: first.content, folder: first.folder,
    started: Math.min(...parts.map((part) => part.started)), stopped: unrun > 0 || parts.some((part) => part.stopped),
    main: 0, supplements: 0, no_supplements: 0, sources: [], failures: [], supplement_failures: [] };
  const sources = new Map<string, number>();
  const details = new Map<string, string[]>();
  const markdownFailures: NonNullable<SchoolBatchResults["markdown_failures"]> = [];
  const doubts: NonNullable<SchoolBatchResults["markdown_doubts"]> = [];
  let markdown: number | undefined;
  let stoppedCount = unrun;
  for (const part of parts) {
    const filesAlone = part.content === "supplements" && first.content !== "supplements";
    const markdownAlone = part.content === "markdown" && first.content !== "markdown";
    merged.supplements += part.supplements;
    merged.no_supplements += part.no_supplements;
    stoppedCount += part.stopped_count ?? 0;
    if (part.markdown !== undefined || markdownAlone) markdown = (markdown ?? 0) + (part.markdown ?? 0) + (markdownAlone ? part.main : 0);
    if (filesAlone) {
      merged.supplement_failures.push(...part.failures.map(({ cls, reason, title, journal, doi }) =>
        ({ cls, reason, ...(title ? { title } : {}), ...(journal ? { journal } : {}), ...(doi ? { doi } : {}) })));
    } else if (markdownAlone) {
      markdownFailures.push(...part.failures);
    } else {
      merged.main += part.main;
      merged.failures.push(...part.failures);
      for (const [label, count] of part.sources) sources.set(label, (sources.get(label) ?? 0) + count);
      for (const [label, said] of part.source_details ?? []) details.set(label, [...(details.get(label) ?? []), said]);
    }
    merged.supplement_failures.push(...part.supplement_failures);
    markdownFailures.push(...(part.markdown_failures ?? []));
    doubts.push(...(part.markdown_doubts ?? []));
  }
  merged.sources = [...sources].sort((a, b) => b[1] - a[1]);
  return {
    ...merged,
    ...(details.size ? { source_details: [...details].map(([label, said]) => [label, said.join("、")] as [string, string]) } : {}),
    ...(markdown !== undefined ? { markdown } : {}),
    ...(stoppedCount ? { stopped_count: stoppedCount } : {}),
    ...(markdownFailures.length ? { markdown_failures: markdownFailures } : {}),
    ...(doubts.length ? { markdown_doubts: doubts } : {}),
  };
}
