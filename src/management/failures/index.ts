import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  classifyFailureCode,
  describeFailure,
  FAILURE_CLASSES,
  FAILURE_CLASS_LABELS,
  hostOf,
  pdfToCheck,
  type FailureClass,
  type FailureDescription,
} from "../../infrastructure/runlog/failureClass.js";
import { picturesOf } from "../../infrastructure/runlog/RunLedger.js";
import { CHALLENGE_TYPE_LABELS, CHROME_BLOCKED_HINT, CHROME_SANDBOX_BLOCKED, schoolReasonDetail, schoolShortReason, supplementShortReason }
  from "../../infrastructure/school/index.js";
import { noPdfKind } from "../../models/articleType.js";

/**
 * Failure summary from the run ledgers (ADR 0012): every failed institutional
 * download by class, publisher, site and code, with the evidence for "no
 * access" and, for each failure PaperSearch is to look into (unexplained, a site not
 * supported yet), where it stopped, its diagnostic file and its screenshots. Run
 * after a batch; those are what to look into.
 */
export interface FailureQuery {
  /** A run id, or "latest" (the default when nothing else is given). */
  run?: string;
  /** Runs started on or after this day (YYYY-MM-DD). */
  since?: string;
  /** The last N runs. */
  runs?: number;
  doi?: string;
}

export interface FailureItem {
  doi: string;
  runId: string;
  evidence?: string;
  stoppedAt?: string;
  diagnostic?: string;
  /** The pages the backend kept as pictures when the item failed (the diagnostic's ``screenshots``). */
  screenshots?: string[];
  /** Only present for a supplementary-file failure. */
  part?: "supplements";
}

export interface FailureGroup {
  failureClass: FailureClass;
  publisher: string;
  site: string;
  code: string;
  /** The kind of verification that stopped these papers (a key of CHALLENGE_TYPE_LABELS), when recorded. */
  challengeType?: string;
  /** pdf_not_offered: these papers' kind in a few words (新闻, 视频, …). */
  kind?: string;
  count: number;
  /** no_access: the evidence of the first item. */
  evidence?: string;
  items: FailureItem[];
}

/**
 * Papers saved (the batch counts them succeeded) with some supplementary files missing: not
 * failures, told apart as the batch's last line does ("附录未下全"), each reason phrased as the
 * window's list phrases it (附录没下载成功 for a code without a phrasing of its own).
 */
export interface SupplementShortfallGroup {
  failureClass: FailureClass;
  publisher: string;
  site: string;
  code: string;
  reason: string;
  /** The code's own cause behind a merged ``reason`` (2026-12-11), e.g. 附录仓储拒绝访问 behind 被网站拦截. */
  detail?: string;
  count: number;
  items: FailureItem[];
}

/** A paper saved with a PDF its first page did not confirm (PDF 待核对): no failure, to be looked over. */
export interface ReviewItem {
  doi: string;
  runId: string;
  /** The PDF to open: saved as the paper's main text (before 2026-12-11, in the run's diagnostics alone). */
  path: string;
}

export interface FailureSummary {
  root: string;
  runs: string[];
  /** Failed items whose institutional download ran and failed. */
  failed: number;
  /** Failed items that never reached the institutional download. */
  notAttempted: number;
  /**
   * Papers the user's stop left undone (their run record says ``stopped``): no failures, as the batch counts them
   * (failureClasses) and its last line says them (已终止); 接着下 downloads them again.
   */
  stopped: number;
  classes: Record<FailureClass, number>;
  groups: FailureGroup[];
  /** Papers saved without all their supplementary files (not in ``failed``). */
  supplementsMissing: number;
  supplementGroups: SupplementShortfallGroup[];
  /**
   * Papers saved with a PDF their first page did not confirm (PDF 待核对, the user 2026-12-11): counted saved, not in
   * ``failed``, each with its PDF; a record from before said they failed.
   */
  pdfToReview: number;
  reviews: ReviewItem[];
}

export interface ExportFailure extends FailureItem {
  publisher: string;
  site: string;
  code: string;
  /** The kind of the last verification page the paper waited on (trace.challengeType), when recorded. */
  challengeType?: string;
  /** pdf_not_offered: the paper's kind in a few words (its page's own types, or the batch item's article_type). */
  kind?: string;
  failureClass: FailureClass;
  record?: string;
  /** part "supplements": the paper itself was saved (the batch counts it succeeded). */
  paperSaved?: true;
  detail: Record<string, unknown>;
  outcome: Record<string, unknown>;
}

/**
 * The codes of a paper the batch left untried while its publisher was paused (被网站拦截, 学校登录中途失效): its run
 * record has the school stage the batch gave it, no visit (batch.ts ``untried``).
 */
const UNTRIED = new Set(["blocked_paused", "login_paused"]);

/** One entry per failed paper, including a saved main text with incomplete attachments. */
export function selectFailures(root: string, query: FailureQuery = {}, options: { forExport?: boolean } = {}): {
  runs: string[]; papers: ExportFailure[]; notAttempted: number; stopped: number; reviews: ReviewItem[];
} {
  const runs = selectRuns(root, query);
  const papers: ExportFailure[] = [];
  const reviews: ReviewItem[] = [];
  let notAttempted = 0;
  let stopped = 0;
  let exportBytes = 0;
  for (const runId of runs) {
    for (const item of readItems(join(root, runId, "items.jsonl"))) {
      const doi = String(item.doi ?? item.paperId ?? "");
      if (query.doi && doi.toLowerCase() !== query.doi.toLowerCase()) continue;
      // Left undone by the user's stop: no failure (Windows, 2026-12-10: the paper waiting for its publisher's hour was
      // listed 外部原因 · 达到每小时下载上限, which the batch had not counted a failure).
      if (item.stopped === true) {
        stopped += 1;
        continue;
      }
      // Saved with a PDF to look over (PDF 待核对): no failure, also in a record from before that said it failed.
      const review = pdfToCheck(item);
      if (review) reviews.push({ doi, runId, path: review });
      const status = review ? "ok" : item.status;
      const supplements = Array.isArray(item.supplements) ? item.supplements as Record<string, unknown>[] : [];
      const incomplete = supplements.find((f) => f.status === "failed" ||
        (f.status === "skipped" && !["no_supplements", "not_requested"].includes(String(f.reason))));
      if (status === "ok" && !incomplete) continue;
      const stages = Array.isArray(item.stages) ? item.stages as Record<string, unknown>[] : [];
      // The batch's mark on a paper its publisher's pause left untried is no visit: the export keeps to the paper's
      // visits (an earlier one, or none: not attempted), the summary counts the mark as the batch's last line does.
      const visits = options.forExport
        ? stages.filter((s) => !(s.stage === "entitled_access" && UNTRIED.has(String(s.code)))) : stages;
      const main = [...visits].reverse().find((s) => s.stage === "entitled_access");
      const attachment = [...stages].reverse().find((s) => s.stage === "supplements");
      const part = incomplete && (status === "ok" || !main || main.status !== "error") ? "supplements" : undefined;
      const stage = part ? attachment ?? main : main;
      if (!stage || (!part && stage.status !== "error")) {
        notAttempted += 1;
        continue;
      }
      const trace = (stage.trace ?? {}) as Record<string, unknown>;
      const recorded = String((part ? incomplete?.reason : stage.code) || "download_failed");
      // Before 2026-11-22 a publisher's article page without the login entry its rules look for was
      // reported as download_failed; the backend's state kept what it was.
      const code = !part && recorded === "download_failed" && trace.state === "publisher_institution_entry_missing"
        ? trace.state : recorded;
      const backend = stage.backend as Record<string, unknown> | undefined;
      // A saved paper's missing file: its reason's class alone. The visit's last step was the
      // paper's own ("停在 pdf_saved"), not where the file failed (AHA, 2026-11-22).
      const paperSaved = part === "supplements" && status === "ok";
      const current = paperSaved ? { failureClass: classifyFailureCode(code) }
        : describeFailure(code, backend, stage.trace as Record<string, unknown> | undefined);
      // An unregistered entry's evidence as said now: records before 2026-11-19 may carry an old
      // inference of no subscription for it.
      const description: FailureDescription = !part && FAILURE_CLASSES.includes(stage.failureClass as FailureClass)
        && code !== "institution_not_registered"
        && (current.failureClass === "unexplained" || current.failureClass === stage.failureClass)
        ? { failureClass: stage.failureClass as FailureClass,
            ...(typeof stage.evidence === "string" ? { evidence: stage.evidence } : {}),
            ...(typeof stage.stoppedAt === "string" ? { stoppedAt: stage.stoppedAt } : {}) }
        : current;
      const detail = (backend?.diagnostic ?? backend?.record ?? {}) as Record<string, unknown>;
      const diagnostic = (backend?.diagnostic as Record<string, unknown> | undefined)?.file ?? trace.diagnostic;
      const record = (backend?.record as Record<string, unknown> | undefined)?.file ?? trace.record;
      const paper: ExportFailure = { doi, runId, ...description,
        publisher: typeof trace.publisher === "string" && trace.publisher ? trace.publisher : "-",
        site: hostOf(detail.final_url) || hostOf(detail.article_url) || "-", code,
        ...(!part && typeof trace.challengeType === "string" && Object.hasOwn(CHALLENGE_TYPE_LABELS, trace.challengeType)
          ? { challengeType: trace.challengeType } : {}),
        ...(!part && code === "pdf_transfer_timeout" && typeof trace.pdfSizeMb === "number" ? { kind: `${trace.pdfSizeMb} MB` } : {}),
        ...(!part && code === "pdf_not_offered" && noPdfKind(typeof trace.pageKind === "string" ? trace.pageKind : undefined,
          typeof item.articleType === "string" ? item.articleType : undefined)
          ? { kind: noPdfKind(typeof trace.pageKind === "string" ? trace.pageKind : undefined,
            typeof item.articleType === "string" ? item.articleType : undefined)!.label } : {}),
        ...(part ? { part } : {}),
        ...(paperSaved ? { paperSaved: true as const } : {}),
        ...(typeof diagnostic === "string" && diagnostic ? { diagnostic } : {}),
        // Local paths for the text summary; an export takes the pictures from the diagnostic itself.
        ...(!options.forExport && screenshotsOf(backend).length ? { screenshots: screenshotsOf(backend) } : {}),
        ...(typeof record === "string" && record ? { record } : {}),
        detail: options.forExport ? detail : {},
        outcome: options.forExport ? { status, supplements,
          stages: stages.map(({ stage, status, code, message, startedAt, durationMs }) =>
            ({ stage, status, code, message, startedAt, durationMs })) } : {},
      };
      if (options.forExport) {
        exportBytes += Buffer.byteLength(JSON.stringify(paper));
        if (papers.length >= 100 || exportBytes > 8 * 1024 * 1024 - 1024) {
          throw new Error("导出选择超过 100 篇或 8 MiB，请用 --run 或 --doi 缩小范围。");
        }
      }
      papers.push(paper);
    }
  }
  return { runs, papers, notAttempted, stopped, reviews };
}

export function summarizeFailures(root: string, query: FailureQuery = {}): FailureSummary {
  const { runs, papers, notAttempted, stopped, reviews } = selectFailures(root, query);
  const classes = Object.fromEntries(FAILURE_CLASSES.map((c) => [c, 0])) as Record<FailureClass, number>;
  const groups = new Map<string, FailureGroup>();
  const shortfalls = new Map<string, SupplementShortfallGroup>();
  let failed = 0;
  for (const paper of papers) {
    const { failureClass, publisher, site, code, challengeType, kind } = paper;
    const key = [failureClass, publisher, site, code, challengeType ?? "", kind ?? ""].join("\u0000");
    const entry: FailureItem = { doi: paper.doi, runId: paper.runId,
      ...(paper.evidence ? { evidence: paper.evidence } : {}),
      ...(paper.stoppedAt ? { stoppedAt: paper.stoppedAt } : {}),
      ...(paper.diagnostic ? { diagnostic: paper.diagnostic } : {}),
      ...(paper.screenshots ? { screenshots: paper.screenshots } : {}),
      ...(paper.part ? { part: paper.part } : {}),
    };
    if (paper.paperSaved) {
      // Saved, a file short: not a failure of the paper (the batch counts it succeeded).
      // Its merged wording's own cause (one said 附录没下载成功 in place of the PDF's words has none).
      const reason = supplementShortReason(code);
      const detail = reason === schoolShortReason(code, "") ? schoolReasonDetail(code) : undefined;
      const group = shortfalls.get(key) ?? { failureClass, publisher, site, code, reason, ...(detail ? { detail } : {}), count: 0, items: [] };
      group.count += 1;
      group.items.push(entry);
      shortfalls.set(key, group);
      continue;
    }
    failed += 1;
    classes[failureClass] += 1;
    const group = groups.get(key) ?? { failureClass, publisher, site, code,
      ...(challengeType ? { challengeType } : {}), ...(kind ? { kind } : {}), count: 0, items: [] };
    group.count += 1;
    if (!group.evidence && paper.evidence) group.evidence = paper.evidence;
    group.items.push(entry);
    groups.set(key, group);
  }
  const order = (c: FailureClass) => FAILURE_CLASSES.indexOf(c);
  const byClass = <T extends { failureClass: FailureClass; count: number }>(list: Iterable<T>) =>
    [...list].sort((a, b) => order(a.failureClass) - order(b.failureClass) || b.count - a.count);
  return { root, runs, failed, notAttempted, stopped, classes, groups: byClass(groups.values()),
    supplementsMissing: papers.length - failed, supplementGroups: byClass(shortfalls.values()), pdfToReview: reviews.length, reviews };
}

/** The diagnostic's screenshots: the page when it failed, then the pages kept on the way; only its own, also in a
 *  run recorded before 0.8.1, whose list held the pictures of the papers before it (picturesOf). */
function screenshotsOf(backend: Record<string, unknown> | undefined): string[] {
  const diagnostic = backend?.diagnostic as Record<string, unknown> | undefined;
  const listed = Array.isArray(diagnostic?.screenshots) ? diagnostic.screenshots : [];
  const files = [...new Set(listed.filter((file): file is string => typeof file === "string" && file !== ""))];
  return typeof diagnostic?.file === "string" && diagnostic.file ? picturesOf(diagnostic.file, files) : files;
}

/** Run directories are named <yyyymmdd>-<hhmmss>-<id>, so names sort by start time. */
export function selectRuns(root: string, query: FailureQuery): string[] {
  if (!existsSync(root)) return [];
  const all = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d{8}-\d{6}-/.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  if (query.run && query.run !== "latest") return all.filter((name) => name === query.run);
  if (query.since) {
    const day = query.since.replace(/-/g, "");
    return all.filter((name) => name.slice(0, 8) >= day);
  }
  if (query.runs && query.runs > 0) return all.slice(-query.runs);
  return all.slice(-1);
}

export function readItems(file: string): Array<Record<string, unknown>> {
  if (!existsSync(file)) return [];
  if (statSync(file).size > 64 * 1024 * 1024) throw new Error("运行记录超过 64 MiB，无法安全汇总此批次。");
  const items: Array<Record<string, unknown>> = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const item: unknown = JSON.parse(line);
      if (item && typeof item === "object" && !Array.isArray(item)) items.push(item as Record<string, unknown>);
    } catch {
      // A line cut off by an interrupted run.
    }
  }
  return items;
}

export function renderFailuresText(summary: FailureSummary, options: { all?: boolean } = {}): string {
  const shown = options.all ? Infinity : 5;
  const span = summary.runs.length
    ? `${day(summary.runs[0])} 至 ${day(summary.runs[summary.runs.length - 1])}，${summary.runs.length} 个批次`
    : "没有运行记录";
  const aside = [summary.notAttempted ? `另有 ${summary.notAttempted} 篇没有走到机构下载` : "",
    summary.stopped ? `已终止 ${summary.stopped} 篇，不算失败，说“接着下”会重下` : ""].filter(Boolean).join("；");
  const lines = [
    `失败汇总：${span}；机构下载失败 ${summary.failed} 篇${aside ? `（${aside}）` : ""}`,
    `运行记录：${summary.root}`,
  ];
  for (const failureClass of FAILURE_CLASSES) {
    const groups = summary.groups.filter((g) => g.failureClass === failureClass);
    if (!groups.length) continue;
    lines.push("", `${FAILURE_CLASS_LABELS[failureClass]}  ${summary.classes[failureClass]}`);
    for (const group of groups) {
      const kind = group.challengeType ? ` · ${CHALLENGE_TYPE_LABELS[group.challengeType]}` : group.kind ? ` · ${group.kind}` : "";
      lines.push(`  ${group.publisher} · ${group.site} · ${group.code}${kind}  ${group.count}`);
      if (failureClass === "no_access" && group.evidence) lines.push(`    依据：${group.evidence}`);
      if (failureClass !== "unexplained" && failureClass !== "unsupported") continue;
      for (const item of group.items.slice(0, shown)) {
        lines.push(
          `    ${item.doi}` +
            (item.stoppedAt ? `  停在 ${item.stoppedAt}` : "") +
            (item.diagnostic ? `\n      ${item.diagnostic}` : "") +
            (item.screenshots ?? []).map((file) => `\n      截图：${file}`).join(""),
        );
      }
      if (group.items.length > shown) lines.push(`    …另 ${group.items.length - shown} 篇（--all 全部列出）`);
    }
  }
  // The app running the command kept the download browser from starting: what to do, once (record 732).
  if (summary.groups.some((group) => group.code === CHROME_SANDBOX_BLOCKED)) {
    lines.push("", `${schoolShortReason(CHROME_SANDBOX_BLOCKED)}：${CHROME_BLOCKED_HINT}`);
  }
  // Saved papers short of some files, apart from the failures (the batch's last line: 附录未下全).
  if (summary.supplementsMissing) {
    lines.push("", `附录未下全  ${summary.supplementsMissing}（正文已保存，不算失败）`);
    for (const group of summary.supplementGroups) {
      const reason = group.detail ? `${group.reason}（${group.detail}）` : group.reason;
      lines.push(`  ${group.publisher} · ${group.site} · ${reason} · ${group.code}  ${group.count}`);
      for (const item of group.items.slice(0, shown)) lines.push(`    ${item.doi}`);
      if (group.items.length > shown) lines.push(`    …另 ${group.items.length - shown} 篇（--all 全部列出）`);
    }
  }
  // Saved, the PDF's first page not showing the paper: its own short section, no failure (the user, 2026-12-11).
  if (summary.pdfToReview) {
    lines.push("", `PDF 待核对  ${summary.pdfToReview}（已保存，不算失败；首页没认出是这篇，请打开看一眼）`);
    for (const item of summary.reviews.slice(0, shown)) lines.push(`    ${item.doi}\n      ${item.path}`);
    if (summary.reviews.length > shown) lines.push(`    …另 ${summary.reviews.length - shown} 篇（--all 全部列出）`);
  }
  const toLookInto = (c: FailureClass) => c === "unsupported" || c === "unexplained";
  if (summary.classes.unsupported || summary.classes.unexplained
    || summary.supplementGroups.some((group) => toLookInto(group.failureClass))) {
    lines.push("", "要我们排查：paper-search failures --export <文件.zip> 导出记录（发出前先看一遍），发给我们。");
  }
  return lines.join("\n");
}

function day(runId: string): string {
  return `${runId.slice(0, 4)}-${runId.slice(4, 6)}-${runId.slice(6, 8)}`;
}
