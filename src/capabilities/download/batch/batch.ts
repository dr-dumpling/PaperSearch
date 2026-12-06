import { resolveDownloadPath } from "../../../config/ConfigService.js";
import { randomUUID } from "node:crypto";
import type { Searchers } from "../../../core/searchers.js";
import { RunLedger, type RunItem } from "../../../infrastructure/runlog/RunLedger.js";
import {
  classifyFailureCode,
  FAILURE_CLASS_NAMES,
  type FailureClass,
} from "../../../infrastructure/runlog/failureClass.js";
import type { DownloadTier } from "../content/pdf/DownloadTier.js";
import {
  createDefaultDownloadTiers,
  downloadWithFallback,
} from "../content/pdf/OpenAccessFallbackService.js";
import { blockedBySite, isCnkiId, schoolAttemptDetails, schoolShortReason } from "../../../infrastructure/school/index.js";
import type { SchoolBackend, SchoolBatchLater, SchoolBatchUpdate, SchoolHeldPublisher, SchoolTurn } from "../../../infrastructure/school/index.js";
import { journalOfDoi, takeNext } from "./journalKey.js";
import { downloadSupplementsOnly, filesPastNetworkLoss } from "../content/supplements/fetch.js";
import { supplementShortfall } from "../content/supplements/shortfall.js";
import { fulltextPageVisit } from "../content/markdown/pageVisit.js";
import { figuresMissing, figuresOnceMore, fulltextAlone, fulltextForItem, markdownBeside, markdownPastNetworkLoss,
  type FulltextPageVisit } from "../content/markdown/step.js";
import { markdownDoubt, markdownMissing } from "../content/markdown/shortfall.js";
import { batchPaper, failure, reportBatchResults, stoppedItem } from "./batchSummary.js";
import { loadMarkdownPro, markdownBlocked } from "../content/markdown/pro.js";
import { PaperList } from "./batchPapers.js";
import { networkReachable, pastNetworkLoss, type NetworkWatch } from "./networkLoss.js";
import { openBatchFolder, type BatchFolderRecord } from "./batchFolder.js";
import { isParallel, publisherKey, WindowPlan, type ParallelSetting } from "./windowPlan.js";
import type {
  DownloadContent,
  DownloadBatchPosition,
  DownloadWithFallbackOptions,
  DownloadWithFallbackResult,
} from "../types.js";

/** From this many items the progress window opens at the start, in the open-access stretch. */
export const OPEN_PROGRESS_MIN_ITEMS = 5;
/** The open-access lane's papers checked at once (user, 2026-11-29: fixed, not a setting). */
export const OPEN_AT_ONCE = 3;
/** Every source that needs no browser: open access, publisher APIs, Sci-Hub when on (the guide's 开放下载). */
const OPEN_CHANNEL = "开放下载";

export interface DownloadBatchItem {
  source?: string;
  paperId?: string;
  doi?: string;
  title?: string;
  /** Overrides the batch savePath for this item. */
  savePath?: string;
  /** Going on with a batch (resume.ts): the paper's main text saved earlier, its files go beside it. */
  mainPath?: string;
  /** The journal the paper is named with, when the caller has it (a CNKI search's record): no lookup then. */
  journal?: string;
  /** When it came out ("2026-11-20", "2026-11", "2026"), named with the journal. */
  published?: string;
  /** Its kind, said before the journal in the window (a CNKI record's 期刊, 博士论文…; records.ts). */
  kind?: string;
}

/** An item's own journal and date as the paper's naming metadata (``outputMetadata``); undefined without a journal. */
function itemMetadata(item: DownloadBatchItem): DownloadWithFallbackOptions["outputMetadata"] {
  const journal = item.journal?.trim();
  if (!journal) return undefined;
  const date = /^(\d{4})(?:-(\d{2}))?/.exec(item.published?.trim() ?? "");
  return { journal, ...(item.title?.trim() ? { title: item.title.trim() } : {}),
    ...(date ? { year: Number(date[1]), issued: date[2] ? `${date[1]}-${date[2]}` : date[1] } : {}),
    ...(item.kind?.trim() ? { kind: item.kind.trim() } : {}) };
}

/**
 * two_phase (default): every item first tries the open stages; the items they
 * miss go through entitled access one after another, starting with the first
 * one missed while the open stages go on with the rest (the browser and the
 * school's login come within seconds, not after the whole open stretch).
 * per_item: each item runs the whole funnel before the next one starts.
 * entitled_only: skip the open stages; every item goes straight to entitled
 * access (testing the institutional route, or a list already known closed).
 */
export type DownloadBatchMode = "two_phase" | "per_item" | "entitled_only";

export interface DownloadBatchOptions {
  items: DownloadBatchItem[];
  savePath?: string;
  useEntitledAccess?: boolean;
  useSciHub?: boolean;
  mode?: DownloadBatchMode;
  /** main (default) / supplements / both / markdown (see DownloadContent). */
  content?: DownloadContent;
  /** Each paper's Markdown too (see ../content/markdown/step.ts); always for content "markdown". */
  fulltext?: boolean;
  /**
   * Another saved school for this batch alone, as the user asked (``paper-search-school
   * schools``); the configured one stays (user, 2026-11-17).
   */
  school?: string;
  /** The batch this one goes on with (resume.ts): its run ledger names it. */
  resumeOf?: string;
  /** The records kept in the batch's folder (batchFolder.ts), set by downloadBatch. */
  folderRecord?: BatchFolderRecord;
}

export interface DownloadBatchItemResult
  extends Omit<DownloadWithFallbackResult, "status"> {
  index: number;
  paperId: string;
  doi?: string;
  status: "ok" | "error";
}

export interface DownloadBatchResult {
  /** ok: every item succeeded; partial: some did; error: none did. */
  status: "ok" | "partial" | "error";
  mode: DownloadBatchMode;
  /** What was downloaded; "main" unless requested otherwise. */
  content: DownloadContent;
  batchId: string;
  /** two_phase only: items that went on to entitled access. */
  entitledAccessItems?: number;
  total: number;
  succeeded: number;
  failed: number;
  /** Of the failed ones, those the user's stop left undone (not tried, or cut short). */
  stoppedItems?: number;
  /** Directory of the local run ledger (run.json, items.jsonl, timeline.log). */
  runLog?: string;
  /** Failed institutional downloads by class (ADR 0012). */
  failureClasses?: Partial<Record<FailureClass, number>>;
  /** two_phase: the user pressed 终止 in the window before every paper was done. */
  stopped?: boolean;
  items: DownloadBatchItemResult[];
}

/**
 * One item of a serial batch. When the item reaches the entitled-access
 * backend, the backend records it in its progress window itself; items that
 * finish earlier (open access, Sci-Hub) and the last item are reported with
 * the batch totals so the window always shows "k / N" for the whole batch.
 */
export async function downloadBatchItem(
  searchers: Searchers,
  options: DownloadWithFallbackOptions & { batch: DownloadBatchPosition },
  tiers: DownloadTier[],
  backend?: SchoolBackend,
): Promise<DownloadWithFallbackResult> {
  const result = await downloadWithFallback(searchers, options, tiers);
  await reportBatchItem(options, result, backend);
  return result;
}

async function reportBatchItem(
  options: DownloadWithFallbackOptions & { batch: DownloadBatchPosition },
  result: DownloadWithFallbackResult,
  backend?: SchoolBackend,
): Promise<void> {
  const { batch } = options;
  if (!backend?.reportBatchProgress || rateLimitWait(result)) return;  // a waiting item runs again
  const reachedBackend = result.attempts.some(
    (attempt) =>
      attempt.stage === "entitled_access" && attempt.status !== "skipped",
  );
  const finished = batch.index >= batch.total;
  if (reachedBackend && !finished) return;
  const ok = result.status === "ok";
  try {
    await backend.reportBatchProgress({
      id: batch.id,
      total: batch.total,
      done: batch.done + 1,
      succeeded: batch.succeeded + (ok ? 1 : 0),
      failed: batch.failed + (ok ? 0 : 1),
      current: options.doi || options.paperId,
      finished,
    });
  } catch {
    // The progress window is optional; it never changes a download outcome.
  }
}

function itemOptions(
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
  };
}

/**
 * A school login that lapsed, and nothing else: the paper's wait ran out (login_timeout) on
 * the school's own sign-in page, a password box or the school's sign-in step, as the backend
 * says where the wait ended (trace.loginWaitPage). After the publisher's earlier articles came
 * through the school, one such paper holds its papers (user, 2026-11-15). A wait that ended
 * on the publisher's pages or a redirect, the network, a verification or a timeout elsewhere
 * is no lapsed login: Science once stalled on its sign-in redirect and 152 papers waited for
 * nothing (Windows, 2026-11-15). A backend that does not say where its wait ended holds none.
 */
const LOGIN_LAPSED_CODE = "login_timeout";
const SCHOOL_SIGN_IN_PAGE = "school_login";
/** How often a batch waiting for the user to go on with held publishers asks its window. */
const HOLD_POLL_MS = 3_000;
const HOLD_WAIT_PHASE = "其他篇目已完成，等你回来点“登录并继续”";
/**
 * How long a publisher's papers wait after its site blocked one of them (被网站拦截: its human verification not passed,
 * its block page): the batch goes on with the other publishers meanwhile, then tries them once more (user, 2026-11-23).
 * Ten minutes: JAMA's first block in the publisher sweep had cleared within five (the re-check interval the user set for
 * a blocked journal, 2026-11-16), its second held for the 47 minutes the batch went on hitting it; with one retry only,
 * twice that interval. Shorter than the half hour after which a publisher's school session lapsed unused (Wiley,
 * 2026-11-12), so nothing is loaded from the blocking site to keep it.
 */
export const BLOCKED_PAUSE_MS = 10 * 60_000;
/**
 * Without 失败后自动重试: a publisher's papers its site blocks in a row before its others are given up for the batch
 * (user, 2026-11-24: Wiley's one verification not passed, paper 85, gave its other 40 up untried). Each one blocked
 * fails on its own; one not blocked starts the count again.
 */
export const BLOCKED_IN_ROW = 3;
/** A time of day as the batch's lines say it ("01:05"). */
const clockTime = (at: number) => new Date(at).toTimeString().slice(0, 5);

const AWAY_NOTICE =
  "[批量] 这一篇等你登录或验证已到时限；后面的篇目遇到登录或验证只等 60 秒，你在登录页开始输入就照常等";

/**
 * Entitled access waited on the user (school login, verification) until its
 * time was up: the user seems away, so later articles of the batch wait briefly.
 */
function waitedOutOnUser(result: DownloadWithFallbackResult): boolean {
  return (
    result.status !== "ok" &&
    result.attempts.some(
      (attempt) =>
        attempt.stage === "entitled_access" &&
        (attempt.code === "login_timeout" || attempt.code === "download_timeout" || attempt.code === "captcha_required"),
    )
  );
}

/**
 * The seconds the backend asked this article to wait, and whose limit it is: the publisher's
 * hourly limit was reached before it opened (dependencies section 6, state L).
 */
function rateLimitWait(result: DownloadWithFallbackResult): { wait: number; publisher?: string } | undefined {
  if (result.status === "ok") return undefined;
  const attempt = result.attempts.find(
    (a) => a.stage === "entitled_access" && a.code === "rate_limited",
  );
  return attempt ? { wait: Math.max(1, Math.min(3600, attempt.retryAfterSec ?? 60)),
    ...(attempt.hourlyPublisher ? { publisher: attempt.hourlyPublisher } : {}) } : undefined;
}

/**
 * How often a batch waiting for the hourly limit keeps the publisher's session alive:
 * Wiley's institutional session lapsed after about half an hour without a request,
 * and the school's login had expired by then too (Windows, 2026-11-12).
 */
export const KEEP_SESSION_EVERY_MS = 10 * 60_000;

/**
 * How often a batch waiting for the hourly limit asks the backend how long it still waits: with
 * the settings window's 马上生效 on, a limit raised there, or none, goes on at once (the user,
 * 2026-11-19). Each ask reads the backend's settings and count only.
 */
export const HOURLY_RECHECK_EVERY_MS = 10_000;
/** How often a batch's first paper, starting the backend, has the batch ask it for 同时下载 (并行下载). */
export const PARALLEL_ASK_EVERY_MS = 1_000;

/**
 * Runs the item again after each wait the publisher's hourly limit asks for. During a
 * wait, the backend's keepSession runs every KEEP_SESSION_EVERY_MS.
 */
async function pastHourlyLimit(
  run: () => Promise<DownloadWithFallbackResult>,
  log: (line: string) => void,
  pause: (ms: number) => Promise<void>,
  backend?: SchoolBackend,
): Promise<DownloadWithFallbackResult> {
  let result = await run();
  for (let held = rateLimitWait(result); held; held = rateLimitWait(result)) {
    await waitOutHour(held.wait, log, pause, backend, held.publisher);
    result = await run();
  }
  return result;
}

/**
 * The wait the publisher's hourly limit asks for, said once, the session kept alive meanwhile.
 * A backend that can say how long ``publisher`` still waits is asked every
 * HOURLY_RECHECK_EVERY_MS: the wait ends as soon as the limit the user set allows the article.
 */
async function waitOutHour(
  wait: number,
  log: (line: string) => void,
  pause: (ms: number) => Promise<void>,
  backend?: SchoolBackend,
  publisher?: string,
): Promise<void> {
  const resume = new Date(Date.now() + wait * 1000).toTimeString().slice(0, 5);
  log(`[批量] 这家出版社一小时内的下载已到上限（防止学校被暂停访问），${resume} 继续这一篇`);
  const recheck = publisher && backend?.hourlyWait ? () => backend.hourlyWait!(publisher) : undefined;
  let sinceKeep = 0;
  for (let left = wait * 1000; left > 0;) {
    const step = Math.min(left, KEEP_SESSION_EVERY_MS - sinceKeep, recheck ? HOURLY_RECHECK_EVERY_MS : Infinity);
    await pause(step);
    left -= step;
    sinceKeep += step;
    if (left <= 0) break;
    const now = recheck ? await recheck().catch(() => undefined) : undefined;
    if (now?.waitSec === 0) {
      log(`[批量] 按现在的每小时上限（${now.limit > 0 ? `${now.limit} 篇` : "不限"}）可以接着下这一篇`);
      return;
    }
    if (now) left = now.waitSec * 1000;
    if (sinceKeep >= KEEP_SESSION_EVERY_MS) {
      sinceKeep = 0;
      await backend?.keepSession?.().catch(() => false);
    }
  }
}

/**
 * A batch's visit for an article page alone (its Markdown), waiting out the publisher's
 * hourly limit as a download does: the page reads count toward it, and with no PDF in the
 * Markdown's place there is no download to wait in (user, 2026-11-16).
 */
function pageVisit(
  backend: SchoolBackend | undefined,
  request: Parameters<typeof fulltextPageVisit>[1],
  log: (line: string) => void,
  pause: (ms: number) => Promise<void>,
  seen?: (trace: Record<string, unknown> | undefined) => void,
): FulltextPageVisit | undefined {
  const visit = fulltextPageVisit(backend, request);
  if (!visit) return undefined;
  return async (doi, outputDir, diagnosticsDir) => {
    let outcome = await visit(doi, outputDir, diagnosticsDir);
    while (outcome?.code === "rate_limited") {
      await waitOutHour(Math.max(1, Math.min(3600, outcome.retryAfterSec ?? 60)), log, pause, backend,
        outcome.hourlyPublisher);
      outcome = await visit(doi, outputDir, diagnosticsDir);
    }
    seen?.(outcome?.trace);
    return outcome;
  };
}

/** The journal's site blocked the current network (state L): a protection page,
 * or the school paused for downloading too much. The backend answers the
 * journal's later items at once; every other item goes on (the user, 2026-11-02). */
/** The user pressed "终止任务" in the progress window: the batch ends after this item. */
function stoppedByUser(result: DownloadWithFallbackResult): boolean {
  return result.attempts.some((attempt) => attempt.code === "batch_stopped") ||
    !!result.supplements?.some((file) => file.reason === "batch_stopped");
}

const STOP_NOTICE = "[批量] 已在进度窗口终止任务，剩下的篇目不再下载";

/** The user pressed 终止 in the batch's window (papers not reached, or still paused, show it). */
export function batchStopped(result: DownloadBatchResult): boolean {
  return !!result.stopped || result.items.some((item) => stoppedByUser(item) || item.attempts.some((attempt) => attempt.code === "login_paused"));
}

/**
 * 没权限 (FailureClass no_access) at the school's stage: the publisher refused the signed-in school, the school's
 * sign-in is not enabled for the publisher, the publisher has no route for it, or the user marked the journal as
 * without access. Another saved school may have it (没权限时换下一所学校, user 2026-11-22: every paper under 没权限).
 */
function withoutAccess(result: DownloadWithFallbackResult | undefined): boolean {
  if (!result || result.status === "ok") return false;
  const school = [...result.attempts].reverse().find((attempt) => attempt.stage === "entitled_access");
  return school?.status === "error" && classifyFailureCode(school.code) === "no_access";
}

/** 没权限 for a paper's Markdown: the school's own reasons for no page (no route, refused, not enabled), or a page showing no access. */
function markdownWithoutAccess(result: DownloadWithFallbackResult | undefined): boolean {
  return !!result?.markdown && result.markdown.status !== "ok" && markdownMissing(result.markdown).cls === "no_access";
}

/**
 * 没权限 for a paper's supplementary files: none saved, the visit for them refused for the school (it fails for the page,
 * not file by file; a list with some saved is kept as it is).
 */
function filesWithoutAccess(result: DownloadWithFallbackResult | undefined): boolean {
  const files = result?.supplements ?? [];
  return files.some((file) => classifyFailureCode(file.reason) === "no_access") && !files.some((file) => file.status === "saved");
}

/**
 * A paper whose PDF stands (open access, Sci-Hub) still lacking its Markdown or supplementary files under 没权限: another
 * saved school may have them, and the batch's end asks it for those alone, the PDF not downloaded again (user,
 * 2026-11-29: five SAGE papers' PDFs from Sci-Hub, their Markdown 出版社没开通本校 with the default school, never tried
 * with the two others saved). ``saved``: no PDF in the batch (the Markdown or the files alone), whatever its status.
 */
function partsWithoutAccess(result: DownloadWithFallbackResult | undefined, saved = result?.status === "ok"): boolean {
  return !!result && saved && !stoppedByUser(result) && (markdownWithoutAccess(result) || filesWithoutAccess(result));
}

/** What ``partsAgain`` asks for, as the log says it. */
function partsNamed(result: DownloadWithFallbackResult): string {
  const files = filesWithoutAccess(result);
  const markdown = markdownWithoutAccess(result);
  return files && markdown ? "补充材料和 Markdown" : files ? "补充材料" : "Markdown";
}

/**
 * A saved paper's supplementary files and Markdown that lacked access, asked for again with ``request``'s school, its PDF
 * standing: the files' visit reads the page for the Markdown too when that is wanted again, as a paper's first visit
 * does (``finishOpenItem``); else the Markdown's own visit (``visit``).
 */
async function partsAgain(
  item: DownloadBatchItemResult,
  request: DownloadWithFallbackOptions,
  backend: SchoolBackend | undefined,
  searchers: Searchers,
  visit: FulltextPageVisit | undefined,
  watch: NetworkWatch,
): Promise<void> {
  const markdown = markdownWithoutAccess(item);
  if (filesWithoutAccess(item)) {
    delete item.supplements;
    await filesPastNetworkLoss(item, { ...request, fulltext: markdown && request.fulltext }, backend, searchers, watch);
  }
  if (markdown && !stoppedByUser(item)) await markdownPastNetworkLoss(item, request, searchers, visit, watch);
}

/**
 * 原因不明 (FailureClass unexplained) at the school's stage: tried once more at the batch's end, with the school it had,
 * before any other school (user, 2026-11-22: "原因不明的也最后再试一次"); not a paper the user stopped.
 */
function unexplainedFailure(result: DownloadWithFallbackResult | undefined): boolean {
  if (!result || result.status === "ok" || stoppedByUser(result)) return false;
  const school = [...result.attempts].reverse().find((attempt) => attempt.stage === "entitled_access");
  return school?.status === "error" && classifyFailureCode(school.code) === "unexplained";
}

/**
 * 被网站拦截 at the school's stage (blockedBySite): the publisher's site blocked the network or its human verification was
 * not passed. Its publisher's papers wait (``BLOCKED_PAUSE_MS``); none goes to the end's retry or other schools.
 */
function siteBlocked(result: DownloadWithFallbackResult | undefined): boolean {
  if (!result || result.status === "ok" || stoppedByUser(result)) return false;
  const school = [...result.attempts].reverse().find((attempt) => attempt.stage === "entitled_access");
  return school?.status === "error" && blockedBySite(school.code);
}

/** The other saved schools a batch's papers without access go to at its end: none for a batch given its school. */
async function schoolsAfterDefault(backend: SchoolBackend | undefined, options: DownloadBatchOptions): Promise<SchoolTurn[]> {
  if (options.school?.trim() || !backend?.schoolSwitch) return [];
  return (await backend.schoolSwitch().catch(() => undefined))?.schools.slice(1) ?? [];
}

/**
 * 失败后自动重试 (the settings' 等待和提醒 page; user, 2026-11-24: off by default, whoever wants it turns it on): 原因不明
 * tried once more at the batch's end, a publisher whose site blocked it paused and tried once more after BLOCKED_PAUSE_MS.
 * Off, or a backend that does not say: 原因不明 fails at once, and a blocking site's publisher is given up for the batch
 * (接着下 goes on with it). Neither 没权限时换下一所学校 (its own switch) nor a lapsed school login (登录并继续) is one.
 */
async function retrySetting(backend: SchoolBackend | undefined): Promise<boolean> {
  if (!backend?.schoolSwitch) return false;
  return (await backend.schoolSwitch().catch(() => undefined))?.retry === true;
}

/**
 * 没权限时换下一所学校 at a batch's end (PaperSearch Pro; user, 2026-11-22): the papers still without access go to each
 * other saved school in turn, all of them with one before the next, so that the school's login is switched once, not at
 * every paper (switching to and fro had a school's login ask for a picture code, Windows 2026-11-22). ``visit`` tries
 * one paper with a school.
 */
async function laterSchools(
  schools: SchoolTurn[],
  waiting: () => number[],
  announce: (school: SchoolTurn, count: number) => Promise<void>,
  visit: (offset: number, school: SchoolTurn, lane?: SchoolBackend) => Promise<void>,
  stopped: () => boolean,
  together?: (offsets: number[], each: (offset: number, lane?: SchoolBackend) => Promise<void>) => Promise<void>,
): Promise<void> {
  for (const school of schools) {
    const offsets = waiting();
    if (!offsets.length || stopped()) return;
    await announce(school, offsets.length);
    // A batch whose papers ran at once: a school's papers in its windows (``together``).
    if (together) {
      await together(offsets, (offset, lane) => visit(offset, school, lane));
      continue;
    }
    for (const offset of offsets) {
      if (stopped()) return;
      await visit(offset, school);
    }
  }
}

/** A paper without access with each of ``count`` schools: its last school stage says so (N 所学校都没有权限). */
function triedSchools(result: DownloadWithFallbackResult, count: number): void {
  const school = [...result.attempts].reverse().find((attempt) => attempt.stage === "entitled_access");
  if (school && count > 1) school.schools = count;
}

/** The attempt recorded for an item the batch did not reach because the user stopped it. */
function notReached(): DownloadWithFallbackResult["attempts"][number] {
  return { stage: "entitled_access", status: "skipped", message: "已终止任务，未下载", code: "batch_stopped" };
}

function publisherBlocked(result: DownloadWithFallbackResult): boolean {
  return (
    result.status !== "ok" &&
    result.attempts.some((a) => a.stage === "entitled_access" && a.code === "access_blocked")
  );
}

function blockedNotice(doi: string): string {
  return (
    `[批量] 出版社网站拦截了当前网络（${doi}）：可能是当前网络被网站防护拦截，也可能是下载过多被暂停；` +
    "同一期刊的后续文章暂时直接跳过，每 5 分钟拿一篇再试一次网站（换了网络就会接着下），其他照常继续"
  );
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function runItem(index: number, request: DownloadWithFallbackOptions): RunItem {
  return {
    index,
    paperId: request.paperId,
    ...(request.doi ? { doi: request.doi } : {}),
    ...(request.title ? { title: request.title } : {}),
  };
}

/**
 * A failed paper's class and reason, as the failed list names them (batchSummary.failure);
 * undefined for a saved paper or one the stop left undone. Every failed paper is in a class: a
 * batch of the Markdown alone counted only those whose step ended in an error, "失败 6" beside
 * classes of 1 (AHA, 2026-11-17).
 */
function failedAs(item: DownloadBatchItemResult, content?: DownloadBatchResult["content"]): ReturnType<typeof failure> | undefined {
  return item.status === "ok" || stoppedItem(item) ? undefined : failure(item, content ?? "main");
}

/** Request options that report each stage of ``item`` to the ledger. */
function recorded<T extends DownloadWithFallbackOptions>(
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
async function figuresAtTheEnd(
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

function openLedger(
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

function itemResult(
  result: DownloadWithFallbackResult,
  index: number,
  options: DownloadWithFallbackOptions & { doi: string },
): DownloadBatchItemResult {
  return {
    ...result,
    index,
    paperId: options.paperId,
    ...(options.doi ? { doi: options.doi } : {}),
  };
}

function summary(
  mode: DownloadBatchMode,
  batchId: string,
  items: DownloadBatchItemResult[],
  extra: Partial<DownloadBatchResult> = {},
): DownloadBatchResult {
  const succeeded = items.filter((item) => item.status === "ok").length;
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
    ...(Object.keys(failureClasses).length ? { failureClasses } : {}),
    ...extra,
    items,
  };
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
    byReason.set(failed.reason, (byReason.get(failed.reason) ?? 0) + 1);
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
  for (const item of result.content === "both" ? result.items : []) {
    const code = supplementShortfall(item);
    if (!code) continue;
    const reason = schoolShortReason(code, "附录没下载成功");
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
  // Papers the stop left undone are told apart, not counted as failed (user, 2026-11-16).
  const stopped = result.stoppedItems ?? 0;
  log(`[批量] 完成：成功 ${result.succeeded}，失败 ${result.failed - stopped}` + (stopped ? `，已终止 ${stopped}` : "")
    + `，共 ${result.total} 篇` +
    (byClass ? `。失败分类：${byClass}；详情：paper-search failures --format text` : "") +
    (missed ? `。附录未下全 ${missed} 篇：${[...shortfalls].map(([reason, n]) => `${reason} ${n}`).join("、")}` : "") +
    (incomplete ? `。Markdown 未生成 ${incomplete} 篇：${[...noMarkdown].map(([reason, n]) => `${reason} ${n}`).join("、")}` : "") +
    (doubtful ? `。Markdown 可能不全 ${doubtful} 篇（已保存，请核对）：${[...doubts].map(([reason, n]) => `${reason} ${n}`).join("、")}` : ""));
  // What is left goes on later with one word (user, 2026-11-15): a Markdown's missing figures too.
  if ((result.failed || missed || incomplete || result.items.some(figuresMissing)) && result.runLog) {
    log("[批量] 没下全的篇目：回来后对 AI 说“接着下”即可补（download_batch 的 resume: \"latest\"，同一套环境变量）");
  }
  folderRecord?.refresh();
  return result;
}

/**
 * content "supplements" or "markdown": every item, one after another, without the main
 * text's stages: its supplementary files, its Markdown (the full-text package, no PDF in
 * its place: user, 2026-11-16), or both (user, 2026-11-14).
 */
async function downloadSerialBatch(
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
  // The window's lists (成功, 失败, 剩余 open on a click), as the other batches send them: a
  // batch of the Markdown or the files alone sent none (Windows, 2026-11-15).
  const papers = new PaperList(backend, batchId, options.savePath!,
    options.items.map((item) => batchPaper(itemOptions(item, options), undefined, "open", content, item.mainPath)));
  await papers.send();
  const items: DownloadBatchItemResult[] = [];
  let succeeded = 0;
  let failed = 0;
  let away = false;
  /** Papers whose Markdown lacks figures, recorded after their second try at the end (figuresAtTheEnd). */
  const figuresLater: Array<{ offset: number; entry: RunItem; request: DownloadWithFallbackOptions; mainPath?: string }> = [];
  let stopped = false;
  // 没权限时换下一所学校 (PaperSearch Pro): papers whose Markdown or files lacked access wait for the other saved schools,
  // tried at the end for those alone, one school at a time (``laterSchools``; user, 2026-11-29: the Markdown's 没权限
  // said so and none was tried).
  let turns: Promise<SchoolTurn[]> | undefined;
  const otherSchools = () => (turns ??= schoolsAfterDefault(backend, options));
  const waiting = new Map<number, { entry: RunItem; request: DownloadWithFallbackOptions & { doi: string } }>();
  const later = (): SchoolBatchLater => ({ noAccess: waiting.size, unexplained: 0, blocked: 0, login: 0,
    papers: { noAccess: [...waiting.values()].map(({ request }) => request.doi ?? "").filter(Boolean), unexplained: [], blocked: [],
      login: [] } });
  /**
   * A paper's files, its Markdown or both, with ``request``'s school. ``before``: what it had, at the batch's end with
   * another school; only what lacked access is asked for again, the rest kept.
   */
  const fetchOnce = async (item: DownloadBatchItem, request: DownloadWithFallbackOptions & { doi: string }, entry: RunItem,
    before?: DownloadWithFallbackResult): Promise<DownloadWithFallbackResult> => {
    // 接着下 (resume.ts): a paper whose PDF a batch saved before gets its Markdown beside it, not the PDF again.
    // Done again after a network loss, from what was there before it (``from`` copied each time).
    const markdown = (from: DownloadWithFallbackResult) => pastNetworkLoss(() => {
      const copy = { ...from, attempts: [...from.attempts] };
      return item.mainPath
        ? markdownBeside(copy, item.mainPath, recorded(request, ledger, entry), searchers, pageVisit(backend, request, log, pause))
        : fulltextAlone(copy, recorded(request, ledger, entry), searchers, pageVisit(backend, request, log, pause));
    }, watch);
    if (content === "markdown") return markdown(before ?? { status: "error", attempts: [] });
    const markdownAgain = !before || markdownWithoutAccess(before);
    let result: DownloadWithFallbackResult = before ?? { status: "error", attempts: [] };
    if (!before || filesWithoutAccess(before)) {
      // The files' visit reads the page for the Markdown too, when that is asked for again.
      const files = await pastNetworkLoss(() => downloadSupplementsOnly(
        recorded({ ...request, ...(markdownAgain ? {} : { fulltext: false }) }, ledger, entry), backend, searchers, item.mainPath), watch);
      result = before ? { ...files, attempts: [...before.attempts, ...files.attempts], ...(before.markdown ? { markdown: before.markdown } : {}) }
        : files;
    }
    if (options.fulltext && markdownAgain && !stoppedByUser(result)) result = await markdown(result);
    return result;
  };
  /** A paper finished: counted, shown, recorded (its figures once more at the end first). */
  const finish = async (offset: number, entry: RunItem, request: DownloadWithFallbackOptions & { doi: string }, result: DownloadWithFallbackResult) => {
    const item = options.items[offset];
    const done = succeeded + failed;
    // The window's end when the last paper is finished, not the last in the list (some wait for the end).
    await reportBatchItem({ ...request, batch: { id: batchId, index: done + 1, total, done, succeeded, failed } }, result, backend);
    if (result.status === "ok") succeeded += 1;
    else failed += 1;
    items[offset] = itemResult(result, offset + 1, request);
    if (figuresMissing(result)) figuresLater.push({ offset, entry, request, ...(item.mainPath ? { mainPath: item.mainPath } : {}) });
    else ledger?.item(entry, result);
    papers.set(offset, batchPaper(request, items[offset], undefined, content, item.mainPath));
  };
  for (const [offset, item] of options.items.entries()) {
    // Papers waiting for the end are not done yet: the counts are of those finished.
    const batch = { id: batchId, index: offset + 1, total, done: succeeded + failed, succeeded, failed };
    const request = { ...itemOptions(item, options), batch, ...(away ? { shortUserWait: true } : {}) };
    const entry = runItem(offset + 1, request);
    log(`[批量] ${content === "markdown" ? "Markdown" : options.fulltext ? "补充材料和 Markdown" : "补充材料"} ${offset + 1}/${total}：${request.doi || request.paperId}`);
    const result = await fetchOnce(item, request, entry);
    if (!away && waitedOutOnUser(result)) {
      away = true;
      log(AWAY_NOTICE);
    }
    if (partsWithoutAccess(result, true) && (await otherSchools()).length) {
      // Not finished: it waits for the other schools at the end.
      items[offset] = itemResult(result, offset + 1, request);
      waiting.set(offset, { entry, request });
      papers.set(offset, batchPaper(request, items[offset], "school", content, item.mainPath));
      await papers.send();
      continue;
    }
    await finish(offset, entry, request, result);
    if (stoppedByUser(result)) {
      stopped = true;
      for (const [rest, item] of options.items.entries()) {
        if (rest <= offset) continue;
        const request = itemOptions(item, options);
        const skipped = itemResult({ status: "error", attempts: [notReached()],
          ...(content === "supplements" ? { supplements: [{ status: "skipped" as const, label: "", reason: "batch_stopped" }] } : {}) },
          rest + 1, request);
        items[rest] = skipped;
        ledger?.item(runItem(rest + 1, request), skipped);
        papers.set(rest, batchPaper(request, skipped, undefined, content, item.mainPath));
      }
      log(STOP_NOTICE);
      break;
    }
    await papers.send();
  }
  // The papers whose Markdown or files lacked access go to the other saved schools, one school at a time.
  if (waiting.size && !stopped) {
    await laterSchools(await otherSchools(), () => [...waiting.keys()], async (school, count) => {
      log(`[批量] 没权限的 ${count} 篇换${school.name}再试`);
      ledger?.phase(`没权限的 ${count} 篇换${school.name}再试`);
      await backend?.reportBatchProgress?.({ id: batchId, total, done: succeeded + failed, succeeded, failed, current: "",
        finished: false, switchTo: school.name, laterOnly: true, later: later() }).catch(() => false);
    }, async (offset, school) => {
      const { entry } = waiting.get(offset)!;
      const item = options.items[offset];
      const batch = { id: batchId, index: offset + 1, total, done: succeeded + failed, succeeded, failed };
      const request = { ...itemOptions(item, options), school: school.entityId, batch, ...(away ? { shortUserWait: true } : {}) };
      log(`[批量] 换${school.name}补${partsNamed(items[offset])}：${request.doi || request.paperId}`);
      const result = await fetchOnce(item, request, entry, items[offset]);
      items[offset] = itemResult(result, offset + 1, request);
      if (stoppedByUser(result)) stopped = true;
      if (!stopped && partsWithoutAccess(result, true)) return;
      const { request: asked } = waiting.get(offset)!;
      waiting.delete(offset);
      await finish(offset, entry, asked, result);
      await papers.send();
    }, () => stopped);
  }
  // Without access with every school (or the batch stopped first): as they were.
  for (const [offset, { entry, request }] of waiting) await finish(offset, entry, request, items[offset]);
  waiting.clear();
  // Markdown saved without some figures: those once more, unless the user stopped the batch (user, 2026-11-23).
  if (!stopped) {
    await figuresAtTheEnd(figuresLater.map(({ offset, entry, request }) =>
      ({ result: items[offset], request: recorded(request, ledger, entry) })), log, ledger);
  }
  for (const { offset, entry, request, mainPath } of figuresLater) {
    ledger?.item(entry, items[offset]);
    papers.set(offset, batchPaper(request, items[offset], undefined, content, mainPath));
  }
  await papers.send(true);
  ledger?.close();
  return summary(options.mode ?? "two_phase", batchId, items, {
    content,
    ...(ledger ? { runLog: ledger.dir } : {}),
  });
}

async function downloadPerItem(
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
  await papers.send();
  const items: DownloadBatchItemResult[] = [];
  let succeeded = 0;
  let failed = 0;
  let away = false;
  // 没权限时换下一所学校 (PaperSearch Pro): papers without access wait for the other saved schools, tried at the end, one
  // school at a time (``laterSchools``, user 2026-11-22).
  let turns: Promise<SchoolTurn[]> | undefined;
  const otherSchools = () => (turns ??= schoolsAfterDefault(backend, options));
  let retryOn: Promise<boolean> | undefined;
  const retrying = () => (retryOn ??= retrySetting(backend));
  const waiting = new Map<number, RunItem>();
  /** Of the waiting papers, those whose PDF stands, waiting for their Markdown or files alone (partsWithoutAccess). */
  const partsOnly = new Set<number>();
  const schoolsTried = new Map<number, number>();
  /** Papers failed for a reason not known, waiting for their one more try at the end (user, 2026-11-22). */
  const unexplainedYet = new Map<number, RunItem>();
  // The papers held for a later try are in the window's ring beside those done (user, 2026-11-23), told when they change.
  const dois = (entries: Map<number, RunItem>) => [...entries.values()].map((entry) => entry.doi ?? "").filter(Boolean);
  const later = (): SchoolBatchLater => ({ noAccess: waiting.size, unexplained: unexplainedYet.size, blocked: 0, login: 0,
    papers: { noAccess: dois(waiting), unexplained: dois(unexplainedYet), blocked: [], login: [] } });
  let laterSaid = JSON.stringify(later());
  /** The window told of them, and at the switch to another school, its name; none once every paper is done. */
  const reportLater = async (school?: SchoolTurn) => {
    const counts = later();
    if (!backend?.reportBatchProgress || succeeded + failed >= total || !school && JSON.stringify(counts) === laterSaid) return;
    laterSaid = JSON.stringify(counts);
    await backend.reportBatchProgress({ id: batchId, total, done: succeeded + failed, succeeded, failed, current: "",
      finished: false, later: counts, ...(school ? { switchTo: school.name } : {}), laterOnly: true }).catch(() => false);
  };
  /** Papers whose Markdown lacks figures, recorded after their second try at the end (figuresAtTheEnd). */
  const figuresLater = new Map<number, RunItem>();
  /** A finished paper into the run's records, unless its Markdown's figures wait for the end. */
  const record = (offset: number, entry: RunItem) => {
    if (figuresMissing(items[offset])) figuresLater.set(offset, entry);
    else ledger?.item(entry, items[offset]);
  };
  let stopped = false;
  for (const [offset, item] of options.items.entries()) {
    const index = offset + 1;
    const request = itemOptions(item, options);
    const entry = runItem(index, request);
    log(`[批量] 第 ${index}/${total} 篇：${request.doi || request.paperId}`);
    // Papers waiting for the end (without access, 原因不明) are not done yet: the counts are of those finished.
    const batch = { id: batchId, index, total, done: succeeded + failed, succeeded, failed };
    const result = await pastNetworkLoss(() => pastHourlyLimit(
      () =>
        downloadWithFallback(
          searchers,
          recorded({ ...request, batch, ...(away ? { shortUserWait: true } : {}) }, ledger, entry),
          createTiers(backend),
        ),
      log,
      pause,
      backend,
    ), watch);
    if (!away && waitedOutOnUser(result)) {
      away = true;
      log(AWAY_NOTICE);
    }
    const finished = itemResult(result, index, request);
    if (!stoppedByUser(result)) await filesPastNetworkLoss(finished, recorded({ ...request, batch }, ledger, entry), backend, searchers, watch);
    if (!stoppedByUser(result)) {
      await markdownPastNetworkLoss(finished, recorded({ ...request, batch }, ledger, entry), searchers,
        pageVisit(backend, { ...request, batch }, log, pause), watch);
    }
    items.push(finished);
    const partsLacking = partsWithoutAccess(finished);
    if ((withoutAccess(finished) && !stoppedByUser(finished) || partsLacking) && (await otherSchools()).length) {
      // Not finished: it waits for the other schools at the end (its Markdown or files alone when its PDF stands).
      waiting.set(offset, entry);
      if (partsLacking) partsOnly.add(offset);
      papers.set(offset, batchPaper(request, finished, "school", content));
      await papers.send();
      await reportLater();
      continue;
    }
    if (unexplainedFailure(finished) && await retrying()) {
      // Not finished: once more at the end, with this school.
      unexplainedYet.set(offset, entry);
      papers.set(offset, batchPaper(request, finished, "school", content));
      await papers.send();
      await reportLater();
      continue;
    }
    if (result.status === "ok") succeeded += 1;
    else failed += 1;
    // The window's end when the last paper is finished, not the last in the list (some wait for the end).
    await reportBatchItem({ ...request, batch: { ...batch, index: batch.done + 1 } }, finished, backend);
    record(offset, entry);
    papers.set(offset, batchPaper(request, finished, undefined, content));
    if (publisherBlocked(result)) log(blockedNotice(request.doi || request.paperId));
    if (stoppedByUser(finished)) {
      stopped = true;
      for (const [rest, restItem] of options.items.entries()) {
        if (rest <= offset) continue;
        const restRequest = itemOptions(restItem, options);
        const restFinished = itemResult({ status: "error", attempts: [notReached()] }, rest + 1, restRequest);
        ledger?.item(runItem(rest + 1, restRequest), restFinished);
        items.push(restFinished);
        papers.set(rest, batchPaper(restRequest, restFinished, undefined, content));
      }
      log(STOP_NOTICE);
      break;
    }
    await papers.send();
  }
  /** A paper's school stage once more (another saved school when given), its files and Markdown when it comes. */
  const again = async (offset: number, entry: RunItem, school?: SchoolTurn) => {
    await reportLater();
    const request = { ...itemOptions(options.items[offset], options), ...(school ? { school: school.entityId } : {}) };
    const batch = { id: batchId, index: offset + 1, total, done: succeeded + failed, succeeded, failed };
    log(school ? `[批量] 换${school.name}：${request.doi || request.paperId}` : `[批量] 再试一次：${request.doi || request.paperId}`);
    const result = await pastNetworkLoss(() => pastHourlyLimit(
      () => downloadWithFallback(searchers, recorded({ ...request, batch, ...(away ? { shortUserWait: true } : {}) }, ledger, entry),
        createTiers(backend).filter((tier) => tier.stage === "entitled_access")),
      log,
      pause,
      backend,
    ), watch);
    const before = items[offset];
    const finished = itemResult({ ...result, attempts: [...before.attempts, ...result.attempts],
      ...(before.markdown ? { markdown: before.markdown } : {}) }, offset + 1, request);
    items[offset] = finished;
    if (result.status === "ok") {
      await filesPastNetworkLoss(finished, recorded({ ...request, batch }, ledger, entry), backend, searchers, watch);
      if (finished.markdown?.status !== "ok") {
        await markdownPastNetworkLoss(finished, recorded({ ...request, batch }, ledger, entry), searchers,
          pageVisit(backend, { ...request, batch }, log, pause), watch);
      }
    }
    if (stoppedByUser(result)) stopped = true;
    return finished;
  };
  /** A paper whose PDF stands, its Markdown or files without access, with another school: those alone. */
  const partsAt = async (offset: number, entry: RunItem, school: SchoolTurn) => {
    await reportLater();
    const request = { ...itemOptions(options.items[offset], options), school: school.entityId };
    const batch = { id: batchId, index: offset + 1, total, done: succeeded + failed, succeeded, failed };
    const item = items[offset];
    log(`[批量] 换${school.name}补${partsNamed(item)}：${request.doi || request.paperId}`);
    await partsAgain(item, recorded({ ...request, batch, ...(away ? { shortUserWait: true } : {}) }, ledger, entry), backend,
      searchers, pageVisit(backend, { ...request, batch, ...(away ? { shortUserWait: true } : {}) }, log, pause), watch);
    if (stoppedByUser(item)) stopped = true;
    return item;
  };
  /** A paper finished at the end: counted, recorded, shown. */
  const finish = async (offset: number, entry: RunItem) => {
    const request = itemOptions(options.items[offset], options);
    const done = succeeded + failed;
    const batch = { id: batchId, index: done + 1, total, done, succeeded, failed };
    if (items[offset].status === "ok") succeeded += 1;
    else failed += 1;
    await reportBatchItem({ ...request, batch }, items[offset], backend);
    record(offset, entry);
    papers.set(offset, batchPaper(request, items[offset], undefined, content));
    await papers.send();
  };
  // 原因不明 once more, with this school, before any other school (user, 2026-11-22).
  if (unexplainedYet.size && !stopped) {
    log(`[批量] 原因不明的 ${unexplainedYet.size} 篇再试一次`);
    ledger?.phase(`原因不明的 ${unexplainedYet.size} 篇再试一次`);
    for (const [offset, entry] of [...unexplainedYet]) {
      if (stopped) break;
      const finished = await again(offset, entry);
      unexplainedYet.delete(offset);
      if (!stopped && withoutAccess(finished) && (await otherSchools()).length) waiting.set(offset, entry);
      else await finish(offset, entry);
    }
  }
  for (const [offset, entry] of unexplainedYet) await finish(offset, entry);
  // The papers without access go to the other saved schools, one school at a time.
  if (waiting.size && !stopped) {
    await laterSchools(await otherSchools(), () => [...waiting.keys()], async (school, count) => {
      log(`[批量] 没权限的 ${count} 篇换${school.name}再试`);
      ledger?.phase(`没权限的 ${count} 篇换${school.name}再试`);
      await reportLater(school);
    }, async (offset, school) => {
      const entry = waiting.get(offset)!;
      if (partsOnly.has(offset)) {
        if (!stopped && partsWithoutAccess(await partsAt(offset, entry, school))) return;
        waiting.delete(offset);
        await finish(offset, entry);
        return;
      }
      const finished = await again(offset, entry, school);
      schoolsTried.set(offset, (schoolsTried.get(offset) ?? 1) + 1);
      if (!stopped && withoutAccess(finished)) {
        triedSchools(finished, schoolsTried.get(offset)!);
        return;
      }
      waiting.delete(offset);
      await finish(offset, entry);
    }, () => stopped);
  }
  // Without access with every school (or the batch stopped first): failed.
  for (const [offset, entry] of waiting) await finish(offset, entry);
  // Markdown saved without some figures: those once more, unless the user stopped the batch (user, 2026-11-23).
  if (!stopped) {
    await figuresAtTheEnd([...figuresLater].map(([offset, entry]) =>
      ({ result: items[offset], request: recorded(itemOptions(options.items[offset], options), ledger, entry) })), log, ledger);
  }
  for (const [offset, entry] of figuresLater) {
    ledger?.item(entry, items[offset]);
    papers.set(offset, batchPaper(itemOptions(options.items[offset], options), items[offset], undefined, content));
  }
  await papers.send(true);
  ledger?.close();
  return summary("per_item", batchId, items, {
    content: options.content ?? "main",
    ...(ledger ? { runLog: ledger.dir } : {}),
  });
}

/** An item a lane could not finish: the error stands as its result; the other lane goes on. */
function laneError(stage: string, error: unknown): DownloadWithFallbackResult {
  return {
    status: "error",
    attempts: [{ stage, status: "error", code: "stage_exception",
      message: error instanceof Error ? `${error.name}: ${error.message}` : String(error) }],
  };
}

async function downloadTwoPhase(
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
  const batchId = randomUUID();
  const total = options.items.length;
  const ledger = openLedger(mode, batchId, options, log);
  const requests = options.items.map((item) => itemOptions(item, options));
  const entries = requests.map((request, offset) => runItem(offset + 1, request));
  const results: Array<DownloadBatchItemResult | undefined> = new Array(total);
  const content = options.content ?? "main";
  const papers = new PaperList(backend, batchId, options.savePath!, requests.map((request) =>
    batchPaper(request, undefined, mode === "entitled_only" ? "school" : "open", content)));
  const recordedOffsets = new Set<number>();
  /** Papers whose Markdown lacks figures: recorded after their second try at the end (figuresAtTheEnd). */
  const figuresLater = new Set<number>();
  let figuresTried = false;
  /** An item goes to the run record once, when it has settled. */
  const record = (offset: number) => {
    if (recordedOffsets.has(offset)) return;
    if (!figuresTried && figuresMissing(results[offset])) {
      figuresLater.add(offset);
      return;
    }
    recordedOffsets.add(offset);
    ledger?.item(entries[offset], results[offset]!);
  };
  const id = (offset: number) => requests[offset].doi || requests[offset].paperId;

  // Two lanes at once. The open lane checks every item in turn, needing no
  // browser; each item it misses joins the queue of the browser's lane, which
  // starts on the first one at once and takes them one after another (one
  // browser, one school login). Each paper is finished in its turn, its PDF, its
  // supplementary files and its Markdown, never left for a later round (user,
  // 2026-11-15): an open-access paper whose files or page need the browser joins
  // the same queue, to be finished there. A large batch shows the window from the
  // start: one count for the whole batch, where an item counts once it is finished.
  const wantsFiles = options.content === "both";
  const wantsMarkdown = !!options.fulltext;
  /** Open-access papers in the browser's queue for their files or page. */
  const finishing = new Set<number>();
  const openProgress = mode !== "entitled_only" && total >= OPEN_PROGRESS_MIN_ITEMS && !!backend?.reportBatchProgress;
  const missed: number[] = [];
  const queue: number[] = [];
  let openRunning = mode !== "entitled_only";
  let checked = 0;
  let openFound = 0;
  /** Open-access papers finished (the browser's part done, when they needed one). */
  let openSettled = 0;
  let succeeded = 0;
  let failed = 0;
  /** Of the entitled lane's 成功: arXiv copies, open ones (as the finished card counts them). */
  let preprints = 0;
  let away = false;
  let stopped = false;
  let wake: (() => void) | undefined;
  const notify = () => {
    const resume = wake;
    wake = undefined;
    resume?.();
  };
  const settledOk = () => openSettled + succeeded;

  // The window's lines while the lanes run, one report after another so that
  // the counts never go back. Beside a running download only the counts and
  // the lanes lines change (a backend that cannot do that gets none of these).
  // One line in the window: the papers each lane got, which add up to its 成功
  // (失败 and 剩余 are the batch's alone; a lane's "left" read as all going to
  // the school, the user's review 2026-11-10).
  const lanes = () => `${OPEN_CHANNEL} ${openFound + preprints} 篇 · 机构下载 ${succeeded - preprints} 篇`;
  let reports: Promise<unknown> = Promise.resolve();
  const reportProgress = (current: string) => {
    if (!openProgress) return reports;
    const update = withLater({
      id: batchId, total, done: settledOk() + failed, succeeded: settledOk(), failed, current, finished: false,
      ...(openRunning ? { phase: `${OPEN_CHANNEL}：已查 ${checked}/${total} 篇，找到 ${openFound} 篇`, channel: OPEN_CHANNEL } : {}),
      ...(missed.length ? { lanes: lanes() } : {}),
    });
    reports = reports.then(() => backend!.reportBatchProgress!(update)).catch(() => false);
    return reports;
  };
  // The window's lists, queued behind the progress reports in the order things happened.
  const sendPapers = (last = false) => {
    reports = reports.then(() => papers.send(last));
    return reports;
  };
  const settle = (offset: number, waiting?: "school") =>
    papers.set(offset, batchPaper(requests[offset], results[offset], waiting, content));
  // Without network the window says so, while it is open (a large batch, or the school's lane begun).
  const watch: NetworkWatch = { log, pause, online, notice: (phase) => {
    if (!backend?.reportBatchProgress || !(openProgress || missed.length)) return reports;
    const update = withLater({ id: batchId, total, done: settledOk() + failed, succeeded: settledOk(), failed, current: "",
      finished: false, phase });
    reports = reports.then(() => backend.reportBatchProgress!(update)).catch(() => false);
    return reports;
  } };

  // The open-access lane checks OPEN_AT_ONCE papers at once (user, 2026-11-29), each site within its own limit
  // (infrastructure/http/hostGate.ts); a paper it misses goes to the browser's lane as soon as it is known.
  let nextOpen = 0;
  const openLane = async () => {
    try {
      await Promise.all(Array.from({ length: Math.min(OPEN_AT_ONCE, total) }, async () => {
        for (let offset = nextOpen++; offset < total && !stopped; offset = nextOpen++) await openItem(offset);
      }));
    } finally {
      openRunning = false;
      notify();
    }
    if (!stopped) {
      log(`[批量] 开放来源查完：获取 ${openFound}/${total} 篇；` +
        (missed.length ? `${missed.length} 篇转机构下载` : "无需机构下载"));
      ledger?.phase(`开放来源查完：${missed.length} 篇转机构下载`);
    }
  };
  /** One paper's open-access check, and where it goes then. */
  const openItem = async (offset: number) => {
    const request = requests[offset];
    log(`[批量] 开放来源 ${offset + 1}/${total}：${id(offset)}`);
    const tiers = createTiers(backend).filter((tier) => tier.stage !== "entitled_access" && tier.stage !== "preprint");
    let result: DownloadWithFallbackResult;
    try {
      result = await pastNetworkLoss(() => downloadWithFallback(searchers, recorded(request, ledger, entries[offset]), tiers), watch);
    } catch (error) {
      result = laneError("open_access", error);
      log(`[批量] 开放来源出错（${id(offset)}）：${result.attempts[0].message}；这一篇转机构下载`);
    }
    results[offset] = itemResult(result, offset + 1, request);
    checked += 1;
    if (result.status === "ok") {
      openFound += 1;
      // Its Markdown from the open sources now; the browser's part, if any, in its queue.
      const later = wantsFiles || wantsMarkdown &&
        await fulltextForItem(results[offset]!, recorded(request, ledger, entries[offset]), searchers, "later") === "later";
      // The window lists its PDF as saved now, as it did (its files' shortfall, if any, later).
      settle(offset);
      if (later) {
        finishing.add(offset);
        queue.push(offset);
        notify();
      } else {
        openSettled += 1;
        record(offset);
      }
    } else {
      settle(offset, "school");
      if (!missed.length) {
        log(`[批量] 开放来源没有找到 ${id(offset)}，机构下载同时开始`);
        ledger?.phase("机构下载开始，开放来源同时进行");
      }
      missed.push(offset);
      queue.push(offset);
      notify();
    }
    await reportProgress(id(offset));
    takeRequests();
    await sendPapers();
  };

  /**
   * The browser's part of an open-access paper: its supplementary files (the visit also
   * saves the page when the Markdown is wanted), then its Markdown.
   */
  const finishOpenItem = async (offset: number, laneBackend: SchoolBackend | undefined = backend) => {
    finishing.delete(offset);
    const done = settledOk() + failed;
    const request = { ...requests[offset], batch: { id: batchId, index: done + 1, total, done, succeeded: settledOk(), failed },
      ...(away ? { shortUserWait: true } : {}) };
    const item = results[offset]!;
    log(`[批量] ${wantsFiles ? (wantsMarkdown ? "补充材料和 Markdown" : "补充材料") : "Markdown"}（PDF 已从开放来源取得）：${id(offset)}`);
    let extra: DownloadWithFallbackResult | undefined;
    /** Where the visit for the Markdown's page ended its wait on a school login (trace.loginWaitPage). */
    let pageWait: unknown;
    let markdownFrom = item.attempts.length;
    try {
      extra = await filesPastNetworkLoss(item, recorded(request, ledger, entries[offset]), laneBackend, searchers, watch);
      markdownFrom = item.attempts.length;
      if (wantsMarkdown && !stoppedByUser(item)) {
        await markdownPastNetworkLoss(item, recorded(request, ledger, entries[offset]), searchers,
          pageVisit(laneBackend, request, log, pause, (trace) => { pageWait = trace?.loginWaitPage; learnPublisher(offset, trace?.publisher); }), watch);
      }
    } catch (error) {
      log(`[批量] 补充材料或 Markdown 出错（${id(offset)}）：${error instanceof Error ? error.message : String(error)}`);
    }
    // Its full text read on the publisher's page in the browser: the school's login worked for
    // this publisher in this batch, as a PDF through it shows (OAC, 2026-11-17: the login
    // lapsed at 02:39 before any of its PDFs had come through the school, and 44 papers each
    // waited it out until the user signed in again at 08:05).
    if (item.markdown?.status === "ok" && item.markdown.source === "publisher_page") cameThrough(offset);
    if (item.markdown?.code === LOGIN_LAPSED_CODE) {
      if (!away) {
        away = true;
        log(AWAY_NOTICE);
      }
      // Its page stopped at the school's own sign-in page: held with its publisher, its Markdown
      // fetched again when the user goes on (the files it got stand).
      if (pageWait === SCHOOL_SIGN_IN_PAGE && wentThrough(offset) && !stoppedByUser(item) && await canHold()
        && !heldAgain(offset)) {
        item.attempts.length = markdownFrom;
        delete item.markdown;
        finishing.add(offset);
        if (extra) await reportBatchItem(request, extra, backend);
        hold(offset);
        settle(offset);
        await sendPapers();
        return;
      }
    }
    // Its Markdown or files without access (partsWithoutAccess): not finished, it waits for the other schools at the end.
    if (!stopped && partsWithoutAccess(item) && (await otherSchools()).length) {
      partsYet.add(offset);
      settle(offset, "school");
      await sendPapers();
      return;
    }
    openSettled += 1;
    if (extra) await reportBatchItem(request, extra, backend);
    record(offset);
    // The window's 失败 list shows a missing supplementary file as it happens (user, 2026-11-11).
    settle(offset);
    if (stoppedByUser(item)) {
      stopped = true;
      return;
    }
    if (openRunning || queue.length) await reportProgress("");
    await sendPapers();
  };

  // A publisher whose school login stops working mid-batch (its papers came through the
  // school, then one stops at the school's own sign-in page): its papers wait, their PDF, supplementary files
  // and Markdown alike, the others go on, and they go on when the user presses 登录并继续 in
  // the window (the user, 2026-11-15: Science's session lapsed after 84 articles and a
  // misread login page failed the other 540). Publishers by name (user, 2026-11-17: a publisher's
  // journals of other DOI prefixes, Elsevier's 10.1053/ and ARD's 10.1136/ beside 10.1016/, wait
  // with it), each paper's as its school visit named it, else its DOI prefix's as learned so far,
  // else the prefix itself.
  /** Where the school's login worked in this batch: each such paper's publisher and DOI prefix. */
  const viaSchool = new Set<string>();
  /** Each held publisher's papers, open-access ones still to be finished among them. */
  const held = new Map<string, number[]>();
  /**
   * The papers that held their publisher. Gone on with by 登录并继续 and stopped at the school's sign-in page again, such
   * a paper fails and its publisher's other papers go on, not held a second time (Windows, 2026-11-24: Nature Digest, a
   * site with only its subscribers' sign-in, held Springer Nature's 73 other papers again after each 登录并继续).
   */
  const heldBy = new Set<number>();
  /** Where each paper's wait on a school login ended, as the backend said (trace.loginWaitPage). */
  const waitEnded = new Map<number, string>();
  const prefixOf = (offset: number) => (/^10\.\d{4,9}\//.exec(requests[offset].doi.toLowerCase()) ?? [""])[0];
  /** Each paper's publisher as its own school visit named it. */
  const paperPublishers = new Map<number, string>();
  /**
   * A paper's publisher: its own visit's, else CNKI for a CNKI article (its site's verification holds all of them, whatever
   * their DOI: user, 2026-12-06), else its DOI prefix's as learned so far, else the prefix.
   */
  const publisherOf = (offset: number) => paperPublishers.get(offset)
    ?? (isCnkiId(requests[offset].paperId) ? "CNKI" : undefined) ?? publishers.get(prefixOf(offset)) ?? prefixOf(offset);
  const learnPublisher = (offset: number, name: unknown) => {
    if (typeof name !== "string" || !name) return;
    paperPublishers.set(offset, name);
    if (prefixOf(offset)) publishers.set(prefixOf(offset), name);
  };
  const cameThrough = (offset: number) => {
    if (prefixOf(offset)) viaSchool.add(prefixOf(offset));
    viaSchool.add(publisherOf(offset));
  };
  const wentThrough = (offset: number) => viaSchool.has(publisherOf(offset)) || (!!prefixOf(offset) && viaSchool.has(prefixOf(offset)));
  // Held only where the window can show it with its button; else they fail as before.
  let holdOk: boolean | undefined;
  const canHold = async () => (holdOk ??= await backend?.holdSupported?.().catch(() => false) ?? false);
  /** Each DOI prefix's publisher as the school's stages named it ("Science"); the last one named. */
  const publishers = new Map<string, string>();
  // A publisher whose site blocks the batch (被网站拦截: its human verification not passed, its block page): its papers
  // wait in ``held`` too, the others go on, and they are tried once more after BLOCKED_PAUSE_MS, without the user; blocked
  // again then, the publisher is given up for this batch (user, 2026-11-23: JAMA blocked after about 15 papers, and 21
  // of 28 each waited out its verification, at the end again with the retry of 原因不明 and with the next school).
  /** Each held publisher whose site blocked the batch: when its papers are tried again. */
  const blockedUntil = new Map<string, number>();
  /** Publishers whose papers went on after their pause: blocked again, the batch gives them up. */
  const triedAgain = new Set<string>();
  /** Publishers given up: their papers not tried yet end as 被网站拦截, untried; no visit of the batch's end goes to them. */
  const givenUp = new Set<string>();
  /** The held publishers waiting for the user (登录并继续), not those blocked. */
  const heldList = (): SchoolHeldPublisher[] => [...held.entries()].filter(([key]) => !blockedUntil.has(key)).map(([key, offsets]) => ({
    key, name: publishers.get(key) ?? key, count: offsets.length,
  }));
  /** The window's line and button for the held publishers (none: cleared). */
  const reportHeld = (waiting = false) => {
    if (!backend?.reportBatchProgress || !holdOk) return reports;
    const update = withLater({ id: batchId, total, done: settledOk() + failed, succeeded: settledOk(), failed, current: "",
      finished: false, held: heldList(), ...(waiting ? { phase: HOLD_WAIT_PHASE, heldWait: true } : { lanes: lanes() }) });
    reports = reports.then(() => backend.reportBatchProgress!(update)).catch(() => false);
    return reports;
  };
  /** ``offset`` stopped at the school's sign-in page: its publisher's papers wait for the user. */
  const hold = (offset: number) => {
    const key = publisherOf(offset);
    if (held.has(key)) {
      held.get(key)!.push(offset);
      return;
    }
    held.set(key, [offset]);
    heldBy.add(offset);
    log(`[批量] ${key} 的文章前面经学校登录下到了，这一篇停在学校登录页没有完成登录：` +
      "这家出版社的篇目先暂停，其他照常下载；回来后在进度窗口点“登录并继续”");
    ledger?.phase(`暂停 ${key}：学校登录中途失效`);
    void reportHeld();
  };
  /** ``offset`` held its publisher before and stopped at the school's sign-in page again after 登录并继续: not held again. */
  const heldAgain = (offset: number) => {
    if (!heldBy.has(offset)) return false;
    log(`[批量] ${id(offset)} 点“登录并继续”后仍停在学校登录页：这一篇记为失败，${publisherOf(offset)} 的其他篇目接着下载`);
    return true;
  };
  /** The window's line while blocked publishers' papers wait: when they are tried again, how many. */
  const reportBlocked = () => {
    if (!backend?.reportBatchProgress || !blockedUntil.size) return reports;
    const until = Math.min(...blockedUntil.values());
    const count = [...blockedUntil.keys()].reduce((sum, key) => sum + (held.get(key)?.length ?? 0), 0);
    if (!count) return reports;
    const update = withLater({ id: batchId, total, done: settledOk() + failed, succeeded: settledOk(), failed, current: "",
      finished: false, phase: `被网站拦截，${clockTime(until)} 再试暂停的 ${count} 篇` });
    reports = reports.then(() => backend.reportBatchProgress!(update)).catch(() => false);
    return reports;
  };
  /**
   * ``key``'s site blocked the batch (``why``): the publisher's papers wait, the others go on. ``offset``, the paper it
   * blocked, waits with them; none when the paper was saved and only its files were refused as too many requests.
   */
  const pauseBlocked = (key: string, why: string, offset?: number) => {
    const until = now() + BLOCKED_PAUSE_MS;
    held.set(key, [...(held.get(key) ?? []), ...(offset === undefined ? [] : [offset])]);
    blockedUntil.set(key, until);
    log(`[批量] ${key} 的网站拦截了访问（${why}）：这家出版社的篇目先暂停，${clockTime(until)} 再试一次，其他照常下载`);
    ledger?.phase(`暂停 ${key}：被网站拦截`);
    void reportBlocked();
  };
  /** Pauses with none of their publisher's papers left to wait (its files refused on its last paper): not waited out. */
  const dropEmptyPauses = () => {
    for (const key of [...blockedUntil.keys()]) {
      if (held.get(key)?.length) continue;
      blockedUntil.delete(key);
      held.delete(key);
    }
  };
  /** ``offset``'s publisher's site blocked it again after the pause, or at the batch's end: given up for this batch. */
  const giveUp = (offset: number) => {
    const key = publisherOf(offset);
    if (givenUp.has(key)) return;
    givenUp.add(key);
    log(`[批量] ${key} 的网站${triedAgain.has(key) ? "暂停后仍" : ""}拦截了访问（${id(offset)}）：这家出版社余下的篇目本批不再试` +
      "（没试的记为被网站拦截，原因不明的不再重试，没权限的不再换学校）；过一阵说“接着下”再补");
    ledger?.phase(`不再试 ${key}：仍被网站拦截`);
  };
  /** Without 失败后自动重试: each publisher's papers blocked in a row (BLOCKED_IN_ROW of them give it up). */
  const blockedInRow = new Map<string, number>();
  const blockedOnce = (offset: number) => {
    const key = publisherOf(offset);
    const count = (blockedInRow.get(key) ?? 0) + 1;
    blockedInRow.set(key, count);
    if (count >= BLOCKED_IN_ROW) giveUp(offset);
    else log(`[批量] ${key} 的网站拦截了 ${id(offset)}（连续第 ${count} 篇）：这一篇记为失败，这家出版社的其他篇目接着试`);
  };
  /** Blocked publishers whose pause is over: their papers go first, once more. */
  const releaseBlocked = () => {
    let released = 0;
    for (const [key, until] of blockedUntil) {
      if (now() < until) continue;
      const offsets = held.get(key) ?? [];
      blockedUntil.delete(key);
      held.delete(key);
      // A pause nothing waited in (only a paper's files were refused) is no try: its next block pauses again.
      if (!offsets.length) continue;
      triedAgain.add(key);
      queue.unshift(...offsets);
      released += offsets.length;
      log(`[批量] ${key} 已暂停 ${BLOCKED_PAUSE_MS / 60_000} 分钟：暂停的 ${offsets.length} 篇再试一次`);
      ledger?.phase(`再试 ${key} 暂停的 ${offsets.length} 篇`);
    }
    if (released) notify();
  };
  /** The user pressed 登录并继续 (or 终止) in the window: held papers go on first. Blocked ones whose pause is over too. */
  const takeRequests = () => {
    releaseBlocked();
    const asked = backend?.takeBatchRequests?.(batchId);
    if (!asked) return;
    if (asked.stop) stopped = true;
    let resumed = 0;
    for (const key of asked.resume) {
      if (blockedUntil.has(key)) continue;
      const offsets = held.get(key) ?? [];
      held.delete(key);
      queue.unshift(...offsets);
      resumed += offsets.length;
    }
    if (resumed) {
      log(`[批量] 已点“登录并继续”：暂停的 ${resumed} 篇接着下载`);
      ledger?.phase(`接着下载暂停的 ${resumed} 篇`);
      void reportHeld();
      notify();
    }
  };
  /** A paper its publisher's pause left untried: its school stage says so (``code``), or, its PDF from open access standing, its files. */
  const untried = (offset: number, code: "login_paused" | "blocked_paused", files: string = code) => {
    const item = results[offset]!;
    if (finishing.has(offset)) {
      // Its PDF stands; its browser's part waited.
      if (wantsFiles) item.supplements = [{ status: "skipped", label: "", reason: files }];
    } else {
      const stage = { stage: "entitled_access", status: "error" as const, ...schoolAttemptDetails(code) };
      results[offset] = itemResult({ ...item, status: "error", attempts: [...item.attempts, stage] }, offset + 1, requests[offset]);
      // The run record says it too, as `paper-search failures` reads it: there such a paper had no school stage, "没有走到
      // 机构下载" beside the batch's 被网站拦截 (BMJ, 2026-11-23: 1 + 47 against 48).
      ledger?.stage(entries[offset], { ...stage, startedAt: new Date().toISOString(), durationMs: 0,
        trace: { publisher: publisherOf(offset) } });
    }
  };
  /** The held papers end as paused (the batch stopped): returns them, no longer held. */
  const markPaused = () => {
    const paused = [...held.values()].flat();
    for (const [key, offsets] of held) {
      for (const offset of offsets) untried(offset, blockedUntil.has(key) ? "blocked_paused" : "login_paused", "batch_stopped");
    }
    held.clear();
    blockedUntil.clear();
    return paused;
  };

  /**
   * The request, its school stage also naming its publisher (``learnPublisher``)
   * and where its wait on a school login ended (``waitEnded``).
   */
  const watchingSchool = <T extends DownloadWithFallbackOptions>(request: T, offset: number): T => {
    const forward = request.onStage;
    return { ...request, onStage: (record) => {
      if (record.stage === "entitled_access") {
        learnPublisher(offset, record.trace?.publisher);
        const page = record.trace?.loginWaitPage;
        if (typeof page === "string") waitEnded.set(offset, page);
        else waitEnded.delete(offset);
      }
      forward?.(record);
    } };
  };

  // 没权限时换下一所学校 (PaperSearch Pro): the other saved schools, asked once a paper has gone without access (the
  // backend the batch has by then can say). Such papers wait, not finished, and go to them at the end, all of them with
  // one school before the next (``laterSchools``, user 2026-11-22).
  let turns: Promise<SchoolTurn[]> | undefined;
  const otherSchools = () => (turns ??= schoolsAfterDefault(backend, options));
  // 失败后自动重试 (retrySetting): asked once, when the first paper might be tried again.
  let retryOn: Promise<boolean> | undefined;
  const retrying = () => (retryOn ??= retrySetting(backend));
  /** Papers without access with the schools tried so far, waiting for the next one. */
  const withoutAccessYet = new Set<number>();
  /**
   * Open-access papers whose PDF stands, their Markdown or files without access with the schools tried so far
   * (partsWithoutAccess): waiting for the next one, for those alone.
   */
  const partsYet = new Set<number>();
  /** Papers failed for a reason not known, waiting for their one more try at the end. */
  const unexplainedYet = new Set<number>();
  /** Each waiting paper's schools tried, the default one counted. */
  const schoolsTried = new Map<number, number>();
  // The papers held for a later try, by why, are in the window's ring beside those done, not in 剩余 unsaid (user,
  // 2026-11-23): every report to it says them, and one of its own does before a paper's school visit when they changed.
  /** The papers held for a later try now. */
  const later = (): SchoolBatchLater => {
    const waiting = (blocked: boolean) => [...held].filter(([key]) => blockedUntil.has(key) === blocked).flatMap(([, offsets]) => offsets);
    const until = [...blockedUntil].filter(([key]) => held.get(key)?.length).map(([, at]) => at);
    const dois = (offsets: Iterable<number>) => [...offsets].map((offset) => requests[offset].doi).filter(Boolean);
    const blocked = waiting(true), login = waiting(false);
    return { noAccess: withoutAccessYet.size + partsYet.size, unexplained: unexplainedYet.size, blocked: blocked.length,
      login: login.length, ...(until.length ? { blockedAt: Math.min(...until) } : {}),
      papers: { noAccess: dois([...withoutAccessYet, ...partsYet]), unexplained: dois(unexplainedYet), blocked: dois(blocked),
        login: dois(login) } };
  };
  /** What the window was last told of them. */
  let laterSaid = JSON.stringify(later());
  /** A report to the window with them (``later``). */
  const withLater = <T extends SchoolBatchUpdate>(update: T): T => {
    const counts = later();
    laterSaid = JSON.stringify(counts);
    return { ...update, later: counts };
  };
  /** The window told of papers held for a later try, or back from it, when no report has said so; none once all are done. */
  const reportLater = () => {
    if (!backend?.reportBatchProgress || JSON.stringify(later()) === laterSaid || settledOk() + failed >= total) return reports;
    const update = withLater({ id: batchId, total, done: settledOk() + failed, succeeded: settledOk(), failed, current: "",
      finished: false, laterOnly: true });
    reports = reports.then(() => backend.reportBatchProgress!(update)).catch(() => false);
    return reports;
  };
  // One journal's papers one after another when the backend says so (more than one school taking part, user
  // 2026-11-21; kept with the switch at the end, user 2026-11-22). Asked until the backend has run a paper and can say.
  let groupJournals: boolean | undefined;
  let lastJournal = "";
  /**
   * One paper's school visit (``offset``, not an open-access paper's browser part: ``finishOpenItem``), its Markdown,
   * and where it ends: saved, failed, held with its publisher, waiting for the end. ``lane``: a window of a batch whose
   * papers run at once (并行下载): its backend names the window, and a paper its publisher's hour holds goes back
   * (``lane.limited``) instead of waiting.
   */
  /** Papers of the school lane being downloaded now (several in a batch whose papers run at once). */
  let inFlight = 0;
  const runOne = async (offset: number, lane?: { backend: SchoolBackend | undefined;
    limited: (offset: number, waitSec: number, publisher?: string) => void }, first?: SchoolBackend) => {
    const laneBackend = lane ? lane.backend : first ?? backend;
    const request = requests[offset];
    // Papers waiting for the end (without access, 原因不明) counted too: the log goes 1/7, 2/7 … as the window does
    // (Windows 2026-11-22: every line said 1/7 while the papers waited); those downloading beside it too (并行下载: four
    // starting at once each said 2/21, user's Mac 2026-11-29).
    const step = succeeded + failed + withoutAccessYet.size + unexplainedYet.size + inFlight;
    log(openRunning
      ? `[批量] 机构下载第 ${step} 篇（开放来源还在查）：${id(offset)}`
      : `[批量] 机构下载 ${step}/${missed.length}：${id(offset)}`);
    const done = settledOk() + failed;
    // Its place among the papers gone through, those waiting for the end counted (the window's "k / N" goes on);
    // the counts are of those finished.
    const batch = { id: batchId, index: done + withoutAccessYet.size + partsYet.size + unexplainedYet.size + 1, total, done,
      succeeded: settledOk(), failed };
    let result: DownloadWithFallbackResult;
    try {
      // Reported to the window once it is known whether the paper waits for the end (``reportBatchItem`` below).
      const visit = () =>
        downloadWithFallback(
          searchers,
          watchingSchool(recorded({ ...request, batch, ...(away ? { shortUserWait: true } : {}) }, ledger, entries[offset]), offset),
          createTiers(laneBackend).filter((tier) => tier.stage === "entitled_access" || mode !== "entitled_only" && tier.stage === "preprint"),
        );
      // A window of a batch whose papers run at once does not wait for its publisher's hour: the paper goes back and
      // the window takes another publisher (windowPlan.ts); one after another, the batch waits for it here.
      result = await pastNetworkLoss(() => lane ? visit() : pastHourlyLimit(visit, log, pause, backend), watch);
    } catch (error) {
      result = laneError("entitled_access", error);
      log(`[批量] 机构下载出错（${id(offset)}）：${result.attempts[0].message}`);
    }
    const hourly = lane ? rateLimitWait(result) : undefined;
    if (lane && hourly) {
      lane.limited(offset, hourly.wait, hourly.publisher);
      return;
    }
    if (result.status === "ok" && result.version === "preprint") preprints += 1;
    if (!away && waitedOutOnUser(result)) {
      away = true;
      log(AWAY_NOTICE);
    }
    const open = results[offset]!;
    results[offset] = itemResult(
      {
        ...result,
        attempts: [...open.attempts, ...result.attempts],
        ...(result.review ?? open.review ? { review: result.review ?? open.review } : {}),
      },
      offset + 1,
      request,
    );
    const school = result.attempts.find((attempt) => attempt.stage === "entitled_access");
    const holding = result.status !== "ok" && wentThrough(offset) && school?.code === LOGIN_LAPSED_CODE
      && waitEnded.get(offset) === SCHOOL_SIGN_IN_PAGE && !stoppedByUser(result) && await canHold() && !heldAgain(offset);
    // Its publisher's site blocked it: it waits with the publisher's other papers, once (BLOCKED_PAUSE_MS).
    const blocked = !holding && siteBlocked(result);
    const pausing = blocked && !triedAgain.has(publisherOf(offset)) && await retrying();
    if (!blocked) blockedInRow.delete(publisherOf(offset));
    // Its Markdown now, from the page this visit saved, or the open sources (only these
    // while its school login is in doubt or its site blocks); a paused paper's when it is tried again.
    if (wantsMarkdown && !stoppedByUser(result) && !pausing) {
      await markdownPastNetworkLoss(results[offset]!, recorded({ ...request, batch }, ledger, entries[offset]), searchers,
        holding || blocked ? undefined
          : pageVisit(laneBackend, { ...request, batch, ...(away ? { shortUserWait: true } : {}) }, log, pause), watch);
    }
    if (result.status === "ok") {
      succeeded += 1;
      record(offset);
      settle(offset);
      if (school?.status === "ok") cameThrough(offset);
      // Saved, its files refused as too many requests (BMJ Open's, 2026-11-23, the paper before gut.bmj.com's check):
      // the publisher's other papers wait all the same.
      const key = publisherOf(offset);
      if (result.supplements?.some((file) => file.reason === "http_429") && !blockedUntil.has(key) && !triedAgain.has(key)) {
        // Without 失败后自动重试: no pause; one of BLOCKED_IN_ROW in a row (blockedOnce).
        if (await retrying()) pauseBlocked(key, `${id(offset)} 的附录：请求太多`);
        else blockedOnce(offset);
      }
    } else if (holding) {
      hold(offset);
    } else if (pausing) {
      pauseBlocked(publisherOf(offset), `${id(offset)}：人机验证没过或拦截页`, offset);
    } else if (blocked) {
      // Blocked again after its pause: this one fails 被网站拦截, its publisher's others are not tried. Without 失败后自动
      // 重试: this one fails, its publisher's others go on until BLOCKED_IN_ROW in a row (blockedOnce).
      if (triedAgain.has(publisherOf(offset))) giveUp(offset);
      else blockedOnce(offset);
      failed += 1;
      record(offset);
      settle(offset);
    } else if (withoutAccess(result) && !stoppedByUser(result) && (await otherSchools()).length) {
      withoutAccessYet.add(offset);
      settle(offset, "school");
    } else if (unexplainedFailure(result) && await retrying()) {
      unexplainedYet.add(offset);
      settle(offset, "school");
    } else {
      failed += 1;
      record(offset);
      settle(offset);
    }
    // The window's line, not for a paper that waits for the end or its publisher's pause (it would close the batch
    // early when last).
    if (!withoutAccessYet.has(offset) && !unexplainedYet.has(offset) && !pausing) {
      await reportBatchItem({ ...request, batch: { ...batch, index: batch.done + 1 } }, result, backend);
    }
    if (stoppedByUser(result)) {
      stopped = true;
      return;
    }
    // More to come: the lanes line goes on (after the last item the window has its end).
    if (openRunning || queue.length || lane) await reportProgress("");
    if (held.size) await reportHeld();
    takeRequests();
    await sendPapers();
  };

  const runEntitled = async (...args: Parameters<typeof runOne>) => {
    inFlight += 1;
    try {
      return await runOne(...args);
    } finally {
      inFlight -= 1;
    }
  };

  /**
   * The batch's backend for a paper in window ``window`` (并行下载): its downloads name the window, and whether the batch
   * runs its papers at once (``parallel``: the first paper, before the batch knows, does not say).
   */
  const windowBackend = (window: number, parallel = true): SchoolBackend | undefined => backend && new Proxy(backend, {
    get(target, name) {
      if (name === "downloadLegalDoi") {
        return (request: Parameters<SchoolBackend["downloadLegalDoi"]>[0]) =>
          target.downloadLegalDoi({ ...request, window, ...(parallel ? { parallel: true } : {}) });
      }
      const value = Reflect.get(target, name, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  /**
   * ``first``: the lane's first paper goes through it (window 0, the batch not knowing yet whether it runs papers at
   * once), ``taken`` told which paper that is.
   */
  const entitledLane = async (first?: SchoolBackend, taken?: (offset: number) => void) => {
    for (;;) {
      while (!queue.length && openRunning && !stopped) await new Promise<void>((resume) => { wake = resume; });
      if (groupJournals === undefined && backend?.schoolSwitch) {
        groupJournals = (await backend.schoolSwitch().catch(() => undefined))?.group;
      }
      const offset = stopped ? undefined
        : takeNext(queue, (at) => journalOfDoi(requests[at].doi), lastJournal, groupJournals === true);
      if (offset === undefined) return;
      lastJournal = journalOfDoi(requests[offset].doi);
      if (held.has(publisherOf(offset))) {
        held.get(publisherOf(offset))!.push(offset);
        continue;
      }
      if (givenUp.has(publisherOf(offset))) {
        // Its publisher's site still blocks after the pause: not tried, 被网站拦截.
        untried(offset, "blocked_paused");
        if (finishing.delete(offset)) openSettled += 1;
        else failed += 1;
        record(offset);
        settle(offset);
        await sendPapers();
        continue;
      }
      await reportLater();
      taken?.(offset);
      if (finishing.has(offset)) {
        await finishOpenItem(offset, first ?? backend);
        if (stopped) return;
        if (first) return;
        if (held.size) await reportHeld();
        takeRequests();
        continue;
      }
      await runEntitled(offset, undefined, first);
      if (stopped) return;
      if (first) return;  // the first paper alone: the batch asks for 同时下载 now (``lane``)
    }
  };

  /**
   * 并行下载 (user, 2026-11-29): the browser lane with several papers at once, each in a window of its own of the one
   * browser, as many and of which publishers as windowPlan.ts says. A window set free takes the next paper at once;
   * one no longer needed closes. Each paper goes as one after another would (``runEntitled``, ``finishOpenItem``), but
   * one its publisher's hour holds goes back and the window takes another publisher; only when nothing else is left
   * does the batch wait for that hour.
   */
  const parallelLane = async (setting: ParallelSetting, publishersOf: Record<string, string>,
    first?: { offset: number; run: Promise<void> }) => {
    const keyOf = (offset: number) => publisherKey(requests[offset].doi, publishersOf) || `paper:${offset}`;
    /** Each publisher's last journal taken, for one journal's papers one after another (``groupJournals``). */
    const lastOf = new Map<string, string>();
    const plan = new WindowPlan<number>(setting, keyOf, now, (waiting, key) => {
      if (!groupJournals) return 0;
      const at = waiting.findIndex((offset) => journalOfDoi(requests[offset].doi) === lastOf.get(key));
      return at < 0 ? 0 : at;
    });
    /** Papers that went to a window before: one coming back (its publisher's pause over, 登录并继续) goes first. */
    const dispatched = new Set<number>();
    /** Each publisher's name as its hour was counted (rate_limited's hourlyPublisher), for its wait. */
    const hourlyName = new Map<string, string>();
    /** Windows downloading now, each its paper's run; the windows opened (closed again when no longer needed). */
    const running = new Map<number, Promise<void>>();
    const opened = new Set<number>([0]);
    const limited = (offset: number, waitSec: number, publisher?: string) => {
      const key = keyOf(offset);
      if (publisher) hourlyName.set(key, publisher);
      plan.limit(key, now() + waitSec * 1000);
      plan.add(offset, true);
      log(`[批量] ${publisher || key} 一小时内的下载已到上限（防止学校被暂停访问），${clockTime(now() + waitSec * 1000)} 前改下其他出版社`);
    };
    /** The papers that came in (the open-access lane's, those going on again) join the plan. */
    const feed = () => {
      while (queue.length) {
        const offset = queue.shift()!;
        plan.add(offset, dispatched.has(offset));
      }
    };
    /** After a paper: the window's counts and lines (the backend counts none of a window's papers itself). */
    const reportCounts = () => {
      if (!backend?.reportBatchProgress || settledOk() + failed >= total) return reports;
      const update = withLater({ id: batchId, total, done: settledOk() + failed, succeeded: settledOk(), failed, current: "",
        finished: false, lanes: lanes() });
      reports = reports.then(() => backend.reportBatchProgress!(update)).catch(() => false);
      return reports;
    };
    /** One paper in ``window``: the paper's run, then the window is free for the next. */
    const inWindow = (window: number, offset: number, key: string) => (async () => {
      opened.add(window);
      dispatched.add(offset);
      lastOf.set(key, journalOfDoi(requests[offset].doi));
      try {
        await reportLater();
        if (finishing.has(offset)) await finishOpenItem(offset, windowBackend(window));
        else await runEntitled(offset, { backend: windowBackend(window), limited });
      } catch (error) {
        log(`[批量] 机构下载出错（${id(offset)}）：${error instanceof Error ? error.message : String(error)}`);
      } finally {
        plan.done(key);
        running.delete(window);
        await reportCounts();
        if (held.size) await reportHeld();
        notify();
      }
    })();
    /** Windows no longer needed close (the first stays: it holds the browser). */
    const closeIdle = () => {
      const keep = Math.max(1, plan.target());
      for (const window of [...opened].sort((a, b) => b - a)) {
        if (opened.size <= keep) break;
        if (window === 0 || running.has(window)) continue;
        opened.delete(window);
        void backend?.closeWindow?.(window);
      }
    };
    /** A paper the plan gave a window that needs none: its publisher held or given up. True when it was one. */
    const noWindow = async (offset: number, key: string) => {
      if (held.has(publisherOf(offset))) {
        held.get(publisherOf(offset))!.push(offset);
        plan.done(key);
        return true;
      }
      if (givenUp.has(publisherOf(offset))) {
        untried(offset, "blocked_paused");
        if (finishing.delete(offset)) openSettled += 1;
        else failed += 1;
        record(offset);
        settle(offset);
        plan.done(key);
        await sendPapers();
        return true;
      }
      return false;
    };
    if (first) {
      // The batch's first paper, still downloading in window 0: its publisher has that window.
      const key = keyOf(first.offset);
      plan.begin(key);
      dispatched.add(first.offset);
      lastOf.set(key, journalOfDoi(requests[first.offset].doi));
      running.set(0, first.run.catch(() => undefined).finally(async () => {
        plan.done(key);
        running.delete(0);
        await reportCounts();
        notify();
      }));
    }
    for (;;) {
      takeRequests();
      feed();
      if (!stopped) {
        for (let next = plan.take(running.size); next; next = plan.take(running.size)) {
          if (await noWindow(next.item, next.key)) continue;
          let window = 0;
          while (running.has(window)) window += 1;
          running.set(window, inWindow(window, next.item, next.key));
        }
      }
      closeIdle();
      if (!running.size) {
        if (stopped || (!plan.waiting && !queue.length && !openRunning)) break;
        if (queue.length) continue;  // came in meanwhile
        const hour = plan.hourlyWait();
        if (hour) {
          // Only that publisher is left: the batch waits for its hour, going on at once when the setting lets it
          // or another paper comes in.
          const name = hourlyName.get(hour.key) ?? hour.key;
          log(`[批量] 只剩 ${name} 的篇目，一小时内的下载已到上限，${clockTime(hour.until)} 继续`);
          let sinceKeep = 0;
          let over = false;
          while (!over && !queue.length && !stopped) {
            const step = Math.min(HOURLY_RECHECK_EVERY_MS, Math.max(1, hour.until - now()));
            await pause(step);
            sinceKeep += step;
            const asked = backend?.hourlyWait ? await backend.hourlyWait(name).catch(() => undefined) : undefined;
            over = now() >= hour.until || asked?.waitSec === 0;
            if (sinceKeep >= KEEP_SESSION_EVERY_MS) {
              sinceKeep = 0;
              await backend?.keepSession?.().catch(() => false);
            }
            takeRequests();
          }
          // The hour over, or the setting lets it go on now; a paper come in meanwhile goes first, the limit kept.
          if (over) plan.lift(hour.key);
          continue;
        }
      }
      await new Promise<void>((resume) => { wake = resume; });
    }
    await Promise.all(running.values());
    // Stopped: the papers no window took are as the lane left them (not reached).
    for (const offset of plan.waitingItems()) if (!queue.includes(offset)) queue.push(offset);
  };

  if (mode === "entitled_only") {
    for (const [offset, request] of requests.entries()) {
      results[offset] = itemResult({ status: "error", attempts: [] }, offset + 1, request);
      missed.push(offset);
      queue.push(offset);
    }
    log(`[批量] 跳过开放来源，${total} 篇直接进入机构下载`);
    ledger?.phase(`机构下载 ${total} 篇`);
  } else ledger?.phase(`开放来源 ${total} 篇`);
  void sendPapers();
  // 同时下载 (the settings' 下载 page), asked once the browser has a first paper: its papers at once when the backend
  // can and the user set it, else one after another.
  let parallel: ParallelSetting & { prefixes: Record<string, string> } | null | undefined;
  /** 同时下载 as the batch's backend says it, once it can (a backend process the batch has); undefined until then. */
  const askParallel = async () => {
    const said = backend?.parallelSetting ? await backend.parallelSetting().catch(() => undefined) : undefined;
    if (said === undefined) return;
    // CNKI's articles one after another whatever the setting: it blocks a school's network for bulk downloading.
    const cnki = requests.some((request) => isCnkiId(request.paperId));
    parallel = isParallel(said) && !cnki ? said : null;
    if (cnki && isParallel(said)) log("[批量] 知网的文章一篇接一篇下载，不同时下载");
    if (parallel) {
      log(`[批量] 同时下载：不同出版社 ${parallel.publishers} 家 × 同一出版社 ${parallel.perPublisher} 篇`);
      ledger?.phase(`同时下载：${parallel.publishers} 家 × ${parallel.perPublisher} 篇`);
    }
  };
  const lane = async (): Promise<void> => {
    while (!queue.length && openRunning && !stopped) await new Promise<void>((resume) => { wake = resume; });
    if (!queue.length || stopped) return;
    if (parallel === undefined) await askParallel();
    if (parallel === undefined && backend?.parallelSetting) {
      // No backend process to ask yet (none is started for it): the first paper goes in window 0 and starts it, the
      // backend launching the browser as its own settings say. As soon as the backend is up the batch asks, and papers
      // at once open the other windows beside the first while it goes on (user, 2026-11-29: "为什么只有一篇在开始呢？",
      // they waited for it to end, 1 min 45 s on a school sign-in); one after another, the lane goes on after it. The
      // school's sign-in asks the user in one window at a time whatever the windows (user_turn.py).
      let firstOffset: number | undefined;
      let firstDone = false;
      const firstRun = entitledLane(windowBackend(0, false), (offset) => { firstOffset = offset; })
        .finally(() => { firstDone = true; });
      // ``parallel`` as askParallel left it (set there, not here).
      const said = () => parallel;
      while (!firstDone && said() === undefined && !stopped) {
        await Promise.race([firstRun.catch(() => undefined), pause(PARALLEL_ASK_EVERY_MS)]);
        if (!firstDone) await askParallel();
      }
      const setting = said();
      if (setting && !firstDone && firstOffset !== undefined) {
        return parallelLane(setting, setting.prefixes, { offset: firstOffset, run: firstRun });
      }
      await firstRun;
      if (stopped) return;
      if (parallel === undefined) await askParallel();
      parallel ??= null;
      return lane();
    }
    return parallel ? parallelLane(parallel, parallel.prefixes) : entitledLane();
  };
  await Promise.all([mode === "entitled_only" ? undefined : openLane(), lane()]);

  // The held publishers wait for the user as long as it takes (user, 2026-11-15): the
  // window shows 登录并继续 and 终止. 登录并继续 downloads them, the school's login asking
  // the user where it lapsed; held again, the wait starts over. 终止 ends them as paused.
  // Those blocked by their site wait out their pause and go on by themselves (user, 2026-11-23).
  dropEmptyPauses();
  if (held.size && !stopped) {
    const waiting = heldList().reduce((sum, publisher) => sum + publisher.count, 0);
    if (waiting) {
      log(`[批量] 其他篇目已完成，暂停的 ${waiting} 篇等你回来：在进度窗口点“登录并继续”，或点“终止”结束`);
      ledger?.phase(`等你回来：暂停的 ${waiting} 篇`);
    }
    const blockedWaiting = [...blockedUntil.keys()].reduce((sum, key) => sum + (held.get(key)?.length ?? 0), 0);
    if (blockedWaiting) {
      log(`[批量] 其他篇目已完成，被网站拦截暂停的 ${blockedWaiting} 篇 ${clockTime(Math.min(...blockedUntil.values()))} 再试一次`);
      ledger?.phase(`等网站解除拦截：暂停的 ${blockedWaiting} 篇`);
    }
  }
  while (held.size && !stopped) {
    await (heldList().length ? reportHeld(true) : reportBlocked());
    await pause(HOLD_POLL_MS);
    takeRequests();
    if (queue.length && !stopped) {
      await lane();
    }
    dropEmptyPauses();
  }

  /** A paper's school stage once more, with another saved school when given; merged into its result. */
  const visitAgain = async (offset: number, school?: SchoolTurn, lane?: SchoolBackend) => {
    const visitBackend = lane ?? backend;
    await reportLater();
    const request = { ...requests[offset], ...(school ? { school: school.entityId } : {}) };
    const done = settledOk() + failed;
    const batch = { id: batchId, index: done + 1, total, done, succeeded: settledOk(), failed };
    log(school ? `[批量] 换${school.name}：${id(offset)}` : `[批量] 再试一次：${id(offset)}`);
    let result: DownloadWithFallbackResult;
    try {
      result = await pastNetworkLoss(() => pastHourlyLimit(
        () => downloadWithFallback(
          searchers,
          watchingSchool(recorded({ ...request, batch, ...(away ? { shortUserWait: true } : {}) }, ledger, entries[offset]), offset),
          createTiers(visitBackend).filter((tier) => tier.stage === "entitled_access"),
        ),
        log,
        pause,
        backend,
      ), watch);
    } catch (error) {
      result = laneError("entitled_access", error);
      log(`[批量] 机构下载出错（${id(offset)}）：${result.attempts[0].message}`);
    }
    const before = results[offset]!;
    const markdown = result.markdown ?? before.markdown;
    results[offset] = itemResult({
      ...result,
      attempts: [...before.attempts, ...result.attempts],
      ...(result.review ?? before.review ? { review: result.review ?? before.review } : {}),
      ...(markdown ? { markdown } : {}),
    }, offset + 1, requests[offset]);
    const item = results[offset]!;
    // Its Markdown from the page this visit saved, unless the open sources gave it already.
    if (wantsMarkdown && result.status === "ok" && item.markdown?.status !== "ok") {
      await markdownPastNetworkLoss(item, recorded({ ...request, batch }, ledger, entries[offset]), searchers,
        pageVisit(visitBackend, { ...request, batch, ...(away ? { shortUserWait: true } : {}) }, log, pause), watch);
    }
    if (stoppedByUser(result)) stopped = true;
    // Its publisher's site blocks the batch's end too: no more visits go there (no pause at the end).
    if (siteBlocked(result)) giveUp(offset);
    return item;
  };
  /** Not visited again at the batch's end: its publisher's site still blocks (``giveUp``). */
  const visitable = (offset: number) => !givenUp.has(publisherOf(offset));

  /** The window's line for a paper finished at the end (the counts before it, as ``reportBatchItem`` takes them). */
  const reportSettled = async (offset: number) => {
    const done = settledOk() + failed;
    await reportBatchItem({ ...requests[offset], batch: { id: batchId, index: done + 1, total, done, succeeded: settledOk(), failed } },
      results[offset]!, backend);
  };

  /**
   * The batch's end (原因不明 once more, the papers without access with another school): in windows by the lane's
   * rules when its papers ran at once (user, 2026-11-29: "重试的内容不会继续并行吗？", they went one after another),
   * else one after another. ``anotherSchool``: the first paper alone in window 0, the others after it: going to another
   * school starts the browser again (the last school's sign-in forgotten), and a paper beginning meanwhile in another
   * window lost its browser (user's Mac, 2026-11-29: 浏览器被关闭, 2.5 s into it, in both rounds).
   */
  const atTheEnd = async (offsets: number[], visit: (offset: number, lane?: SchoolBackend) => Promise<void>,
    anotherSchool = false) => {
    if (!parallel) {
      for (const offset of offsets) {
        if (stopped) return;
        await visit(offset);
      }
      return;
    }
    if (anotherSchool && offsets.length > 1) {
      await visit(offsets[0], windowBackend(0)).catch((error) => {
        log(`[批量] 机构下载出错（${id(offsets[0])}）：${error instanceof Error ? error.message : String(error)}`);
      });
      offsets = offsets.slice(1);
    }
    const prefixes = parallel.prefixes;
    const plan = new WindowPlan<number>(parallel, (offset) => publisherKey(requests[offset].doi, prefixes) || `paper:${offset}`, now);
    for (const offset of offsets) plan.add(offset);
    const running = new Map<number, Promise<void>>();
    while (!stopped) {
      for (let next = plan.take(running.size); next && !stopped; next = plan.take(running.size)) {
        const { item, key } = next;
        let window = 0;
        while (running.has(window)) window += 1;
        running.set(window, visit(item, windowBackend(window)).catch((error) => {
          log(`[批量] 机构下载出错（${id(item)}）：${error instanceof Error ? error.message : String(error)}`);
        }).finally(() => {
          plan.done(key);
          running.delete(window);
        }));
      }
      if (!running.size) break;
      await Promise.race(running.values());
    }
    await Promise.all(running.values());
  };

  // 原因不明 once more, the default school still signed in, before any other school (user, 2026-11-22). Not where the
  // site still blocks: those end as they were.
  const unexplainedAgain = [...unexplainedYet].filter(visitable);
  if (unexplainedAgain.length && !stopped) {
    log(`[批量] 原因不明的 ${unexplainedAgain.length} 篇再试一次`);
    ledger?.phase(`原因不明的 ${unexplainedAgain.length} 篇再试一次`);
    await atTheEnd(unexplainedAgain, async (offset, lane) => {
      if (stopped || !visitable(offset)) return;
      const item = await visitAgain(offset, undefined, lane);
      unexplainedYet.delete(offset);
      if (!stopped && item.status !== "ok" && withoutAccess(item) && (await otherSchools()).length) {
        withoutAccessYet.add(offset);
      } else {
        await reportSettled(offset);
        if (item.status === "ok") succeeded += 1;
        else failed += 1;
        record(offset);
        settle(offset);
      }
      await sendPapers();
    });
  }
  for (const offset of unexplainedYet) {
    await reportSettled(offset);
    failed += 1;
    record(offset);
  }
  unexplainedYet.clear();

  /** An open-access paper's Markdown or files done, at the end: its PDF stood all along. */
  const partsSettled = async (offset: number) => {
    await reportSettled(offset);
    openSettled += 1;
    record(offset);
    settle(offset);
  };
  /** A paper waiting for its Markdown or files (``partsYet``) with ``school``: those alone, its PDF standing. */
  const partsWithSchool = async (offset: number, school: SchoolTurn, lane?: SchoolBackend) => {
    const visitBackend = lane ?? backend;
    await reportLater();
    const item = results[offset]!;
    const done = settledOk() + failed;
    const request = { ...requests[offset], school: school.entityId,
      batch: { id: batchId, index: done + 1, total, done, succeeded: settledOk(), failed }, ...(away ? { shortUserWait: true } : {}) };
    log(`[批量] 换${school.name}补${partsNamed(item)}：${id(offset)}`);
    await partsAgain(item, recorded(request, ledger, entries[offset]), visitBackend, searchers,
      pageVisit(visitBackend, request, log, pause, (trace) => learnPublisher(offset, trace?.publisher)), watch);
    if (stoppedByUser(item)) stopped = true;
    // Its publisher's site blocks the batch's end: no more visits go there.
    if (item.markdown?.code && blockedBySite(item.markdown.code)) giveUp(offset);
    if (!stopped && partsWithoutAccess(item)) return;
    partsYet.delete(offset);
    await partsSettled(offset);
    await sendPapers();
  };
  // The papers without access go to the other saved schools, one school at a time; not where the site still blocks
  // (they end without access, with the schools tried so far).
  const withSchool = async (offset: number, school: SchoolTurn, lane?: SchoolBackend) => {
    if (stopped || !visitable(offset)) return;
    if (partsYet.has(offset)) return partsWithSchool(offset, school, lane);
    const item = await visitAgain(offset, school, lane);
    schoolsTried.set(offset, (schoolsTried.get(offset) ?? 1) + 1);
    if (!stopped && withoutAccess(item)) {
      triedSchools(item, schoolsTried.get(offset)!);
    } else {
      withoutAccessYet.delete(offset);
      await reportSettled(offset);
      if (item.status === "ok") succeeded += 1;
      else failed += 1;
      record(offset);
      settle(offset);
    }
    await sendPapers();
  };
  if ((withoutAccessYet.size || partsYet.size) && !stopped) {
    await laterSchools(await otherSchools(), () => [...withoutAccessYet, ...partsYet].filter(visitable), async (school, count) => {
      log(`[批量] 没权限的 ${count} 篇换${school.name}再试`);
      ledger?.phase(`没权限的 ${count} 篇换${school.name}再试`);
      if (!backend?.reportBatchProgress) return;
      // The card names the school a moment (switchTo), in place of a line saying so.
      const update = withLater({ id: batchId, total, done: settledOk() + failed, succeeded: settledOk(), failed, current: "",
        finished: false, switchTo: school.name, laterOnly: true });
      reports = reports.then(() => backend.reportBatchProgress!(update)).catch(() => false);
      await reports;
    }, withSchool, () => stopped, (offsets, each) => atTheEnd(offsets, each, true));
  }
  // Without access with every school (or the batch stopped first): failed.
  for (const offset of withoutAccessYet) {
    await reportSettled(offset);
    failed += 1;
    record(offset);
  }
  withoutAccessYet.clear();
  // Their Markdown or files without access with every school: saved all the same, their PDF standing.
  for (const offset of partsYet) await partsSettled(offset);
  partsYet.clear();
  // Markdown saved without some figures: those once more, unless the user stopped the batch (user, 2026-11-23);
  // recorded before a stop's own marks on the papers not recorded yet.
  figuresTried = true;
  if (!stopped) {
    await figuresAtTheEnd([...figuresLater].map((offset) =>
      ({ result: results[offset]!, request: recorded(requests[offset], ledger, entries[offset]) })), log, ledger);
  }
  for (const offset of figuresLater) {
    record(offset);
    settle(offset);
  }
  await reports;

  // Stopped in the window: the items neither lane reached end as not downloaded, the held as paused.
  if (stopped) {
    markPaused();
    for (const [offset, request] of requests.entries()) {
      const item = results[offset];
      if (!item) results[offset] = itemResult({ status: "error", attempts: [notReached()] }, offset + 1, request);
      else if (finishing.has(offset)) {
        // Its PDF stands; its browser's part was not reached.
        if (wantsFiles) item.supplements = [{ status: "skipped", label: "", reason: "batch_stopped" }];
      } else if (queue.includes(offset)) {
        results[offset] = itemResult({ ...item, status: "error", attempts: [...item.attempts, notReached()] }, offset + 1, request);
      } else if (!recordedOffsets.has(offset) && item.status === "ok") {
        item.supplements = [{ status: "skipped", label: "", reason: "batch_stopped" }];
      }
      record(offset);
    }
    log(STOP_NOTICE);
  }
  const items = results as DownloadBatchItemResult[];
  const remaining = missed.length;

  // Every paper as it ended, before the window's finished card.
  requests.forEach((_, offset) => settle(offset));
  await sendPapers(true);
  ledger?.close({ entitledAccessItems: remaining });
  return summary(mode, batchId, items, {
    content: options.content ?? "main",
    entitledAccessItems: remaining,
    ...(ledger ? { runLog: ledger.dir } : {}),
    ...(stopped ? { stopped: true } : {}),
  });
}
