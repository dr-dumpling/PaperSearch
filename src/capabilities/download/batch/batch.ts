/** download_batch: a list of papers through the download funnel, in one of three modes; two_phase by default. */
import { resolveDownloadPath } from "../../../config/ConfigService.js";
import { FAILURE_CLASS_NAMES, type FailureClass } from "../../../infrastructure/runlog/failureClass.js";
import { CHROME_BLOCKED_HINT, CHROME_SANDBOX_BLOCKED, type SchoolBackend, schoolShortReason, supplementShortReason }
  from "../../../infrastructure/school/index.js";
import type { Searchers } from "../../../registry/searchers.js";
import { loadMarkdownPro, markdownBlocked, proSchoolLoginNotice } from "../content/markdown/pro.js";
import { markdownDoubt, markdownMissing } from "../content/markdown/shortfall.js";
import { figuresMissing } from "../content/markdown/step.js";
import type { DownloadTier } from "../content/pdf/DownloadTier.js";
import { createDefaultDownloadTiers, downloadWithFallback } from "../content/pdf/OpenAccessFallbackService.js";
import { filesAPart, supplementShortfall } from "../content/supplements/shortfall.js";
import type { DownloadBatchPosition, DownloadWithFallbackOptions, DownloadWithFallbackResult } from "../types.js";
import { openBatchFolder } from "./batchFolder.js";
import { failedAs, reportBatchItem } from "./batchItems.js";
import { chromeBlocked, reportBatchResults, stoppedItem } from "./batchSummary.js";
import type { DownloadBatchOptions, DownloadBatchResult } from "./batchTypes.js";
import { wait } from "./hourlyWait.js";
import { stoppedByUser } from "./itemOutcome.js";
import { networkReachable } from "./networkLoss.js";
import { downloadPerItem } from "./perItemBatch.js";
import { downloadSerialBatch } from "./serialBatch.js";
import { downloadTwoPhase } from "./twoPhase/run.js";
import { withoutKind } from "../../../models/articleType.js";

/**
 * One item of a caller's own serial batch: reported with the batch's totals after it, wherever it came from, so the
 * window shows "k / N" for the whole batch (the backend counts none itself); the last one ends the window.
 */
export async function downloadBatchItem(
  searchers: Searchers,
  options: DownloadWithFallbackOptions & { batch: DownloadBatchPosition },
  tiers: DownloadTier[],
  backend?: SchoolBackend,
): Promise<DownloadWithFallbackResult> {
  const result = await downloadWithFallback(searchers, options, tiers);
  await reportBatchItem(options, result, backend, true);
  return result;
}

/** The user pressed 终止 in the batch's window (papers not reached, or still paused, show it). */
export function batchStopped(result: DownloadBatchResult): boolean {
  return !!result.stopped || result.items.some((item) => stoppedByUser(item) || item.attempts.some((attempt) => attempt.code === "login_paused"));
}

/** Download a list serially; one batch id ties it to one progress window. */
export async function downloadBatch(
  searchers: Searchers,
  options: DownloadBatchOptions,
  backend?: SchoolBackend,
  log: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
  createTiers: (backend?: SchoolBackend) => DownloadTier[] = createDefaultDownloadTiers,
  pause: (ms: number) => Promise<void> = wait,
  online: () => Promise<boolean> = networkReachable,
  now: () => number = Date.now,
): Promise<DownloadBatchResult> {
  options = { ...options, savePath: resolveDownloadPath(options.savePath) };
  // The batch's own folder keeps its records beside its papers (user, 2026-11-17).
  const { folderRecord: _given, ...asked } = options;
  const folderRecord = openBatchFolder(options.savePath!, asked as Record<string, unknown>);
  if (folderRecord) {
    const out = log;
    log = (line) => {
      out(line);
      folderRecord.log(line);
    };
    options = { ...options, folderRecord };
  }
  const startedAt = Date.now();
  // The Markdown is PaperSearch Pro's (content/markdown/pro.ts): without it, or while it cannot
  // be used, the batch says so once and its papers' Markdown says why.
  const wantsMarkdown = !!options.fulltext || options.content === "markdown";
  const pro = wantsMarkdown ? await loadMarkdownPro() : undefined;
  const blocked = wantsMarkdown ? markdownBlocked(pro) : undefined;
  if (blocked) log(`[批量] ${blocked.code === "markdown_pro_required" ? "Markdown 全文是 PaperSearch Pro 的功能，本机没有安装 Pro（设置窗口的“Markdown 全文”页点“安装”，或运行 paper-search pro install）" : `PaperSearch Pro 暂不可用：${blocked.message}`}；PDF 和补充材料照常下载`);
  // Saved schools whose sign-in Pro will not fill in this time (its access lapsed, or it is gone): said at the start.
  const signInOff = backend ? proSchoolLoginNotice() : undefined;
  if (signInOff) log(`[批量] ${signInOff}`);
  // Each batch tries the sites not yet supported afresh (three failures in a row give one up).
  if (pro && !blocked) pro.batchStarted();
  // Their first papers go first, so how they convert shows early (landingScan.ts, user 2026-11-16).
  if (pro && !blocked && backend && options.items.length > pro.triedFirstCount) {
    const dois = options.items.flatMap((item) => (item.doi ? [item.doi] : []));
    const { items, sites } = pro.triedFirst(options.items, await pro.landingHosts(dois));
    if (sites.length) {
      options = { ...options, items };
      log(`[批量] 预查：${sites.map((site) => `${site.host} ${site.papers} 篇`).join("、")}，这些网站没有登记 Markdown 规则，`
        + `各先试前 ${pro.triedFirstCount} 篇（先用出版社的规则）；转换完整才保存，前 ${pro.triedFirstCount} 篇都不完整的本批不再尝试`);
    }
  }
  const run = async (backend?: SchoolBackend) => {
    const result = await (options.content === "supplements" || options.content === "markdown"
      ? downloadSerialBatch(options, backend, log, searchers, createTiers, pause, online)
      : options.mode === "per_item"
        ? downloadPerItem(searchers, options, backend, log, createTiers, pause, online)
        : downloadTwoPhase(searchers, options, backend, log, createTiers,
            options.mode === "entitled_only" ? "entitled_only" : "two_phase", pause, online, now));
    await reportBatchResults(result, backend, startedAt, options.savePath!);
    return result;
  };
  const result = await (backend?.withBatchSession ? backend.withBatchSession(run) : run(backend));
  // Each class with its reasons: "原因不明 1（PDF 身份未确认 1）", not a class alone beside the
  // list's reason (Windows, 2026-11-17).
  const reasons = new Map<FailureClass, Map<string, number>>();
  for (const item of result.items) {
    const failed = failedAs(item, result.content);
    if (!failed) continue;
    const byReason = reasons.get(failed.cls) ?? new Map<string, number>();
    // Papers without a PDF counted together, whatever their kind (网站没有 PDF（新闻） in the lists).
    // A slow large PDF counted together whatever its size (PDF 很大（69 MB），传输超时 in the lists).
    const counted = withoutKind(failed.reason).replace(/^PDF 很大（\d+ MB），传输超时$/, "PDF 很大传输超时");
    byReason.set(counted, (byReason.get(counted) ?? 0) + 1);
    reasons.set(failed.cls, byReason);
  }
  const byClass = Object.entries(result.failureClasses ?? {})
    .map(([failureClass, count]) => {
      const said = [...(reasons.get(failureClass as FailureClass) ?? [])].sort((a, b) => b[1] - a[1]);
      const listed = said.slice(0, 3).map(([reason, n]) => `${reason} ${n}`).join("、") + (said.length > 3 ? " 等" : "");
      return `${FAILURE_CLASS_NAMES[failureClass as FailureClass]} ${count}` + (listed ? `（${listed}）` : "");
    })
    .join("、");
  // Main text and supplementary files apart: "附录未下全 2 篇：网站人机验证拦截 2".
  const shortfalls = new Map<string, number>();
  for (const item of result.items.filter((each) => filesAPart(each, result.content))) {
    const code = supplementShortfall(item);
    if (!code) continue;
    const reason = supplementShortReason(code);
    shortfalls.set(reason, (shortfalls.get(reason) ?? 0) + 1);
  }
  const missed = [...shortfalls.values()].reduce((sum, n) => sum + n, 0);
  // The Markdown not saved, by reason: beside the PDF or the files, for a paper saved without
  // it (432 such went unsaid at the end of an ARD batch, user 2026-11-16); in a batch of the
  // Markdown alone, for each paper it failed.
  const noMarkdown = new Map<string, number>();
  for (const item of result.items) {
    if (!item.markdown || item.markdown.status === "ok" || stoppedItem(item)) continue;
    if (result.content !== "markdown" && item.status !== "ok") continue;
    const { reason } = markdownMissing(item.markdown);
    const site = item.markdown.unverified ? `（${item.markdown.unverified.host}）` : "";
    noMarkdown.set(reason + site, (noMarkdown.get(reason + site) ?? 0) + 1);
  }
  const incomplete = [...noMarkdown.values()].reduce((sum, n) => sum + n, 0);
  // Saved, its checks finding something short (a registered site's page, user 2026-11-17).
  const doubts = new Map<string, number>();
  for (const item of result.items) {
    const doubt = item.status === "ok" ? markdownDoubt(item.markdown) : undefined;
    if (doubt) doubts.set(doubt.reason, (doubts.get(doubt.reason) ?? 0) + 1);
  }
  const doubtful = [...doubts.values()].reduce((sum, n) => sum + n, 0);
  // Saved, the PDF's first page not showing it is the paper: counted saved, said apart (the user, 2026-12-11).
  const toCheck = result.pdfToReview ?? 0;
  // Papers the stop left undone are told apart, not counted as failed (user, 2026-11-16).
  const stopped = result.stoppedItems ?? 0;
  // Saved papers whose supplementary files or Markdown the stop left undone: no failures either, but said, with
  // 接着下 for them (Windows, 2026-12-08: the PDFs of 9 papers saved, the files and Markdown of 6 cut short, unsaid).
  const cutFiles = result.items.filter((item) => item.status === "ok"
    && !!item.supplements?.some((file) => file.reason === "batch_stopped")).length;
  const cutMarkdown = result.stopped && wantsMarkdown
    ? result.items.filter((item) => item.status === "ok" && !item.markdown).length : 0;
  const cutShort = result.items.filter((item) => item.status === "ok" && (
    !!item.supplements?.some((file) => file.reason === "batch_stopped") || (!!result.stopped && wantsMarkdown && !item.markdown))).length;
  const cutParts = [cutFiles ? `补充材料 ${cutFiles}` : "", cutMarkdown ? `Markdown ${cutMarkdown}` : ""].filter(Boolean).join("、");
  log(`[批量] 完成：成功 ${result.succeeded}，失败 ${result.failed - stopped}` + (stopped ? `，已终止 ${stopped}` : "")
    + `，共 ${result.total} 篇` +
    (byClass ? `。失败分类：${byClass}；详情：paper-search failures --format text` : "") +
    // The app running the command kept the download browser from starting: what to do, once (record 732).
    (result.items.some(chromeBlocked) ? `。${schoolShortReason(CHROME_SANDBOX_BLOCKED)}：${CHROME_BLOCKED_HINT}` : "") +
    (cutShort ? `。终止时还没做完 ${cutShort} 篇（${cutParts}）` : "") +
    (missed ? `。附录未下全 ${missed} 篇：${[...shortfalls].map(([reason, n]) => `${reason} ${n}`).join("、")}` : "") +
    (incomplete ? `。Markdown 未生成 ${incomplete} 篇：${[...noMarkdown].map(([reason, n]) => `${reason} ${n}`).join("、")}` : "") +
    (doubtful ? `。Markdown 可能不全 ${doubtful} 篇（已保存，请核对）：${[...doubts].map(([reason, n]) => `${reason} ${n}`).join("、")}` : "") +
    (toCheck ? `。PDF 待核对 ${toCheck} 篇（已保存，算成功；首页没认出是这篇，请打开看一眼）` : ""));
  // What is left goes on later with one word (user, 2026-11-15): a Markdown's missing figures too.
  if ((result.failed || missed || incomplete || cutShort || result.items.some(figuresMissing)) && result.runLog) {
    log("[批量] 没下全的篇目：回来后对 AI 说“接着下”即可补（download_batch 的 resume: \"latest\"，同一套环境变量）");
  }
  folderRecord?.refresh();
  return result;
}
