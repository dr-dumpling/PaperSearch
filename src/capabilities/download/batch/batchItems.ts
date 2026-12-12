/** A batch's papers as requests, run-record entries and results, and the batch's summary of them. */
import { type RunItem, RunLedger } from "../../../infrastructure/runlog/RunLedger.js";
import type { FailureClass } from "../../../infrastructure/runlog/failureClass.js";
import { type SchoolBackend, stoppedNote } from "../../../infrastructure/school/index.js";
import { figuresMissing, figuresOnceMore } from "../content/markdown/step.js";
import type { DownloadBatchPosition, DownloadWithFallbackOptions, DownloadWithFallbackResult } from "../types.js";
import { failure, stoppedItem } from "./batchSummary.js";
import type { DownloadBatchItem, DownloadBatchItemResult, DownloadBatchMode, DownloadBatchOptions, DownloadBatchResult } from "./batchTypes.js";
import { rateLimitWait, toReview } from "./itemOutcome.js";

export const AWAY_NOTICE =
  "[批量] 这一篇等你登录或验证已到时限；后面的篇目遇到登录或验证只等 60 秒，你在登录页开始输入就照常等";

export const STOP_NOTICE = "[批量] 已在进度窗口终止任务，剩下的篇目不再下载";

/** An item's own journal and date as the paper's naming metadata (``outputMetadata``); undefined without a journal. */
export function itemMetadata(item: DownloadBatchItem): DownloadWithFallbackOptions["outputMetadata"] {
  const journal = item.journal?.trim();
  if (!journal) return undefined;
  const date = /^(\d{4})(?:-(\d{2}))?/.exec(item.published?.trim() ?? "");
  return { journal, ...(item.title?.trim() ? { title: item.title.trim() } : {}),
    ...(date ? { year: Number(date[1]), issued: date[2] ? `${date[1]}-${date[2]}` : date[1] } : {}),
    ...(item.kind?.trim() ? { kind: item.kind.trim() } : {}) };
}

export function itemOptions(
  item: DownloadBatchItem,
  options: DownloadBatchOptions,
): DownloadWithFallbackOptions & { doi: string } {
  const doi = item.doi?.trim() || "";
  return {
    preprintIds: [],
    source: item.source?.trim() || "crossref",
    paperId: item.paperId?.trim() || doi,
    doi,
    title: item.title?.trim() || "",
    savePath: item.savePath?.trim() || options.savePath,
    useEntitledAccess: options.useEntitledAccess,
    useSciHub: options.useSciHub,
    ...(options.content && options.content !== "main" ? { content: options.content } : {}),
    ...(options.fulltext ? { fulltext: true } : {}),
    ...(options.fulltext && options.mode === "entitled_only" ? { fulltextPageOnly: true } : {}),
    ...(options.school?.trim() ? { school: options.school.trim() } : {}),
    ...(itemMetadata(item) ? { outputMetadata: itemMetadata(item) } : {}),
    ...(item.article_type ? { articleType: item.article_type } : {}),
  };
}

/**
 * A paper of a batch run one after another finished: the window's counts after it (``options.batch``: its position, the
 * counts before it). The backend counts none of a batch's papers itself, also those it downloaded: they come with
 * their counts, and the batch may hold one for a later try or ask for its Markdown next (Windows, 2026-12-10: counted
 * there, the counts went back). ``end``: the last one ends the window (a caller's own serial batch); a batch of
 * download_batch ends with its results alone (reportBatchResults), its last paper's counts with them: an end here
 * too showed the finished card twice, and ended a 接着下's window before its last batch (Windows, 2026-12-10).
 */
export async function reportBatchItem(
  options: DownloadWithFallbackOptions & { batch: DownloadBatchPosition },
  result: DownloadWithFallbackResult,
  backend?: SchoolBackend,
  end = false,
): Promise<void> {
  const { batch } = options;
  if (!backend?.reportBatchProgress || rateLimitWait(result)) return;  // a waiting item runs again
  const finished = end && batch.index >= batch.total;
  if (!finished && batch.done + 1 >= batch.total) return;
  const ok = result.status === "ok";
  // Left undone by the user's stop: done, not failed (the batch's end counts it apart).
  const failed = !ok && !stoppedItem(result);
  try {
    await backend.reportBatchProgress({
      id: batch.id,
      total: batch.total,
      done: batch.done + 1,
      succeeded: batch.succeeded + (ok ? 1 : 0),
      failed: batch.failed + (failed ? 1 : 0),
      current: options.doi || options.paperId,
      finished,
    });
  } catch {
    // The progress window is optional; it never changes a download outcome.
  }
}

export function runItem(index: number, request: DownloadWithFallbackOptions): RunItem {
  return {
    index,
    paperId: request.paperId,
    ...(request.doi ? { doi: request.doi } : {}),
    ...(request.title ? { title: request.title } : {}),
    ...(request.articleType ? { articleType: request.articleType } : {}),
  };
}

/**
 * A failed paper's class and reason, as the failed list names them (batchSummary.failure);
 * undefined for a saved paper or one the stop left undone. Every failed paper is in a class: a
 * batch of the Markdown alone counted only those whose step ended in an error, "失败 6" beside
 * classes of 1 (AHA, 2026-11-17).
 */
export function failedAs(item: DownloadBatchItemResult, content?: DownloadBatchResult["content"]): ReturnType<typeof failure> | undefined {
  return item.status === "ok" || stoppedItem(item) ? undefined : failure(item, content ?? "main");
}

/**
 * A batch's paper into its run record, as the batch counts it: one the user's stop left undone (``stoppedItem``) says so,
 * its notes no longer saying the batch goes on with it (``stoppedNote``), and the batch folder's list writes 已终止 for
 * it (Windows, 2026-12-10: 失败 · 达到每小时下载上限 for the paper waiting for its hour, 失败 with no reason for those not
 * reached).
 */
export function recordItem(ledger: RunLedger | null | undefined, item: RunItem, result: DownloadWithFallbackResult): void {
  ledger?.item(item, result, stoppedItem(result) ? stoppedNote : undefined);
}

/** Request options that report each stage of ``item`` to the ledger. */
export function recorded<T extends DownloadWithFallbackOptions>(
  request: T,
  ledger: RunLedger | null,
  item: RunItem,
): T {
  return ledger
    ? { ...request, onStage: (record) => ledger.stage(item, record), recordsDir: ledger.records, diagnosticsDir: ledger.diagnostics }
    : request;
}

/**
 * A batch's end (user, 2026-11-23): the papers whose Markdown was saved without figures that did not download get
 * those figures once more (figuresOnceMore); still missing, the Markdown stays saved with them marked in it. Each
 * paper's record waits for this, to say how it ended.
 */
export async function figuresAtTheEnd(
  papers: Array<{ result: DownloadWithFallbackResult; request: DownloadWithFallbackOptions }>,
  log: (line: string) => void,
  ledger: RunLedger | null,
): Promise<void> {
  if (!papers.length) return;
  log(`[批量] Markdown 缺图的 ${papers.length} 篇再取一次图片`);
  ledger?.phase(`Markdown 缺图的 ${papers.length} 篇再取一次图片`);
  for (const { result, request } of papers) await figuresOnceMore(result, request);
  const still = papers.filter(({ result }) => figuresMissing(result)).length;
  log(`[批量] 再取图片：${papers.length - still} 篇补齐` + (still ? `，${still} 篇仍缺图（Markdown 已保存，缺的图在文中标明）` : ""));
}

export function openLedger(
  mode: string,
  batchId: string,
  options: DownloadBatchOptions,
  log: (line: string) => void,
): RunLedger | null {
  const ledger = RunLedger.open({
    kind: "download_batch",
    mode,
    batchId,
    total: options.items.length,
    ...(options.savePath ? { savePath: options.savePath } : {}),
    content: options.content ?? "main",
    ...(options.fulltext ? { fulltext: true } : {}),
    ...(options.school?.trim() ? { school: options.school.trim() } : {}),
    ...(options.resumeOf ? { resumeOf: options.resumeOf } : {}),
  });
  if (ledger) log(`[批量] 运行记录：${ledger.dir}`);
  options.folderRecord?.attach(ledger);
  return ledger;
}

export function itemResult(
  result: DownloadWithFallbackResult,
  index: number,
  options: DownloadWithFallbackOptions & { doi: string },
): DownloadBatchItemResult {
  return {
    ...result,
    index,
    paperId: options.paperId,
    ...(options.doi ? { doi: options.doi } : {}),
    ...(options.articleType ? { articleType: options.articleType } : {}),
  };
}

export function summary(
  mode: DownloadBatchMode,
  batchId: string,
  items: DownloadBatchItemResult[],
  extra: Partial<DownloadBatchResult> = {},
): DownloadBatchResult {
  const succeeded = items.filter((item) => item.status === "ok").length;
  // Saved with a PDF to check (the user, 2026-12-11): among the succeeded, said apart.
  const pdfToReview = items.filter(toReview).length;
  const failed = items.length - succeeded;
  const stopped = items.filter(stoppedItem).length;
  const failureClasses: Partial<Record<FailureClass, number>> = {};
  for (const item of items) {
    const failed = failedAs(item, extra.content);
    if (failed) failureClasses[failed.cls] = (failureClasses[failed.cls] ?? 0) + 1;
  }
  return {
    status: failed === 0 ? "ok" : succeeded === 0 ? "error" : "partial",
    mode,
    content: "main",
    batchId,
    total: items.length,
    succeeded,
    failed,
    ...(stopped ? { stoppedItems: stopped } : {}),
    ...(pdfToReview ? { pdfToReview } : {}),
    ...(Object.keys(failureClasses).length ? { failureClasses } : {}),
    ...extra,
    items,
  };
}

/** An item a lane could not finish: the error stands as its result; the other lane goes on. */
export function laneError(stage: string, error: unknown): DownloadWithFallbackResult {
  return {
    status: "error",
    attempts: [{ stage, status: "error", code: "stage_exception",
      message: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }],
  };
}
