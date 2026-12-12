/**
 * 接着下: what an earlier batch left undone, from its run ledger, for one more batch into
 * the same download folder (user, 2026-11-15). A paper not saved is downloaded again with
 * the batch's content; a paper saved without all its supplementary files (missing, failed,
 * not reached when the batch stopped) or without its Markdown (not reached, failed, its
 * login lapsed) gets only those, beside its PDF. The runs that went on with a batch name it
 * (``resumeOf``): the batch and those runs are read together, the latest record of each
 * paper counting, so going on again asks only for what is still missing.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { classifyFailureCode, pdfToCheck } from "../../../infrastructure/runlog/failureClass.js";
import { paperSearchVersion, resolveRunLogRoot } from "../../../infrastructure/runlog/RunLedger.js";
import type { DownloadBatchItem, DownloadBatchMode } from "./batchTypes.js";
import { SCHOOL_UPDATE_NEEDED } from "../../../infrastructure/school/index.js";
import { markdownPro } from "../content/markdown/pro.js";
import { RUN_FOLDER } from "../../../infrastructure/runlog/runFolder.js";
import type { SupplementFile } from "../types.js";
import { namingOf, readCnkiRecords } from "../../cnki/index.js";
import { ARTICLE_TYPES, type ArticleType } from "../../../models/articleType.js";

/** The content kinds a batch asked for, as the ledger keeps them. */
export type ResumeContent = "main" | "supplements" | "both" | "markdown";

export interface ResumePlan {
  /** The batch gone on with (the first of its chain). */
  runId: string;
  /** Its download folder: the new files go there too. */
  folder: string;
  content: ResumeContent;
  /** Each paper's Markdown too (always for content "markdown"). */
  fulltext: boolean;
  /** The saved school the batch's latest run used, as the user asked: the same again. */
  school?: string;
  /** How the batch's latest run went (entitled_only: through the school alone, its Markdown too): the same again. */
  mode?: DownloadBatchMode;
  /** Papers not saved: downloaded again with ``content``. */
  retry: DownloadBatchItem[];
  /** Of ``retry``, the papers of the batch's list no run recorded (a batch killed outright). */
  unreached?: number;
  /** Papers not saved and not downloaded again, by why (``notAgain``): 没权限 3, 暂不支持 2 … */
  notRetried?: Record<string, number>;
  /** Papers saved without all their supplementary files: those only, beside ``mainPath``. */
  files: DownloadBatchItem[];
  /** Papers saved without their Markdown: it only, beside ``mainPath`` (some are in ``files`` too). */
  markdown: DownloadBatchItem[];
  /** Papers with nothing missing. */
  complete: number;
}

export interface LedgerPaper {
  index: number;
  doi: string;
  paperId: string;
  title: string;
  status: string;
  path: string;
  supplements?: SupplementFile[];
  /** How its Markdown went: its run's last "markdown" stage (the site it named, when one). */
  markdown?: { status: string; code?: string; host?: string; untried?: boolean;
    possiblyMissing?: { figures?: number; references?: number; text?: number; tables?: boolean };
    /** Saved without these figures (marked in it). */
    missingFigures?: string[];
    /** Not kept for a missing table: how the backend got the page's tables ready (tablesNote). */
    tablesPrepared?: string };
  /** Its PDF came from the institutional visit, which also checks the supplementary files. */
  byVisit?: boolean;
  /** The stage that saved its PDF (unpaywall, entitled_access, …). */
  source?: string;
  /** A paper not saved: the code of its last failed stage. */
  reason?: string;
  /** A paper not saved because the user stopped the batch first (its run record says so, RunLedger.item). */
  stopped?: boolean;
  /** The PaperSearch version of the run that recorded it (run.json; none before 2026-11-24). */
  version?: string;
  /** Its article.md, when its Markdown was saved. */
  markdownFile?: string;
  /** Saved with a PDF its first page did not confirm (PDF 待核对): that PDF (its ``path``; in a record before 2026-12-11, in the run's diagnostics). */
  review?: string;
  /** The search result's kind of paper the batch was given (article_type). */
  articleType?: string;
  /** Not saved for want of a PDF: the article page's own types (its failed stage's pageKind). */
  pageKind?: string;
  /** Not saved for a slow large PDF: its size in whole MB (its failed stage's pdfSizeMb). */
  pdfSizeMb?: number;
}

/**
 * Why a paper not saved is not downloaded again: another try would end the same (user, 2026-11-24, after Nature Digest's
 * natureasia.com). Its site offers no school login (网站不提供学校登录), or no PDF (网站没有 PDF, CAA Reviews); the DOI
 * was never registered at doi.org; no access (没权限: the batch's end tried the other saved schools), unless this run
 * names another school; no rules for it yet
 * (待适配), unless PaperSearch has been updated since the run that recorded it (its rules may have been added). Undefined:
 * downloaded again.
 */
function notAgain(paper: LedgerPaper, otherSchool: boolean): string | undefined {
  const code = paper.reason ?? "";
  if (code === "no_institution_entry") return "网站不提供学校登录";
  if (code === "pdf_not_offered") return "网站没有 PDF";
  if (code === "cnki_caj_only") return "网站没有 PDF";
  if (code === "doi_not_registered") return "DOI 从没登记";
  const kind = code ? classifyFailureCode(code) : undefined;
  if (kind === "no_access" && !otherSchool) return "没权限";
  if (kind === "unsupported" && paper.version && paper.version === paperSearchVersion()) return "待适配";
  return undefined;
}

/** The stop's own entries, and a blocked publisher's papers the batch left untried: nothing was tried for these files. */
const NOT_TRIED = new Set(["batch_stopped", "user_skipped", "blocked_paused"]);
const notTried = (files: SupplementFile[]) =>
  files.length > 0 && files.every((file) => file.status !== "saved" && NOT_TRIED.has(String(file.reason ?? "")));

/**
 * A file not to ask for again: the site has no rule for its files, or listed none, or answered 404 for one its page
 * lists (a file it does not have; user, 2026-11-24). A file once
 * past the size limit is asked for again: files written to disk have none since 2026-11-17.
 */
const FINAL_FILE_REASONS = new Set(["supplements_not_supported", "no_supplements", "http_404"]);
/**
 * A Markdown not got for want of the login, an older extension or time (stopped), or not
 * kept for missing figures (user, 2026-11-16), not for want of a source: asked for again.
 * One with no source, or only an abstract, is not.
 */
const MARKDOWN_AGAIN_CODES = new Set([
  "login_timeout", "login_required", "sso_required", "login_not_reached", "institution_federation_unavailable",
  "idp_login_error", "idp_no_return_to_publisher", "captcha_required", "cloudflare_blocked", "download_timeout",
  "access_blocked", "rate_limited", "login_paused", SCHOOL_UPDATE_NEEDED, "batch_stopped", "user_skipped", "figures_missing",
  "institutional_not_run", "pmc_failed", "tables_missing", "page_not_saved",
  // The publisher's error page where its article page was read (网站出错, said page_not_saved before 2026-12-11).
  "publisher_temporarily_unavailable",
  // PaperSearch Pro was not installed, or could not be used then: once it is, 接着下 makes them.
  "markdown_pro_required", "markdown_pro_key_required", "markdown_pro_offline", "markdown_pro_unavailable",
]);

/**
 * A page from a site without rules, asked for again: one never tried (before 2026-11-16 such a
 * page was not converted at all, "has no converter": 432 papers of an ARD batch), as every site
 * is tried now; one tried and not complete, once its site has rules.
 */
const NOW_SUPPORTED_CODES = new Set(["page_not_supported", "unverified_incomplete"]);

/** The site a Markdown stage's message names ("The page the browser saved (ard.eular.org) …", "ard.eular.org is not yet supported…"). */
function siteNamed(message: string): string | undefined {
  return /\(([a-z0-9.-]+\.[a-z]{2,})\) has no converter/i.exec(message)?.[1]
    ?? /^([a-z0-9.-]+\.[a-z]{2,}) is not yet supported/i.exec(message)?.[1];
}

function markdownMissing(markdown: LedgerPaper["markdown"]): boolean {
  if (markdown && NOW_SUPPORTED_CODES.has(markdown.code ?? "") && (markdown.untried || (markdown.host && markdownPro()?.hasRulesForUrl(`https://${markdown.host}/`)))) return true;
  // Saved without figures that did not download (marked in it, user 2026-11-23): made again, as
  // one not kept for them was before.
  if (markdown?.status === "ok" && markdown.missingFigures?.length) return true;
  return !markdown || markdown.status === "error" || MARKDOWN_AGAIN_CODES.has(markdown.code ?? "");
}

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(readFileSync(file, "utf8")) as unknown;
    return value && typeof value === "object" ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

function readPapers(dir: string): LedgerPaper[] {
  const file = join(dir, "items.jsonl");
  if (!existsSync(file)) return [];
  const papers: LedgerPaper[] = [];
  const version = readJson(join(dir, "run.json"))?.paperSearchVersion;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const item = JSON.parse(line) as Record<string, unknown>;
      const markdown = (Array.isArray(item.stages) ? item.stages as Array<Record<string, unknown>> : [])
        .filter((stage) => stage.stage === "markdown").at(-1);
      const stages = (Array.isArray(item.stages) ? item.stages as Array<Record<string, unknown>> : []);
      const saved = stages.find((stage) => stage.status === "ok" && !["supplements", "markdown"].includes(String(stage.stage)));
      const failed = stages.filter((stage) => stage.status === "error" && stage.code && stage.stage !== "markdown").at(-1);
      // A PDF saved to check is saved (the user, 2026-12-11), also in a record from before, which said it failed.
      const review = pdfToCheck(item);
      const status = review ? "ok" : String(item.status ?? "");
      papers.push({
        index: Number(item.index) || 0,
        doi: String(item.doi ?? ""),
        paperId: String(item.paperId ?? item.doi ?? ""),
        title: String(item.title ?? ""),
        status,
        path: String(item.path ?? ""),
        ...(review ? { review } : {}),
        ...(Array.isArray(item.supplements) ? { supplements: item.supplements as SupplementFile[] } : {}),
        ...(markdown ? { markdown: { status: String(markdown.status ?? ""), ...(markdown.code ? { code: String(markdown.code) } : {}),
          ...(siteNamed(String(markdown.message ?? "")) ? { host: siteNamed(String(markdown.message ?? "")) } : {}),
          ...(/has no converter/i.test(String(markdown.message ?? "")) ? { untried: true } : {}),
          ...(markdown.possiblyMissing && typeof markdown.possiblyMissing === "object" ? { possiblyMissing: markdown.possiblyMissing } : {}),
          ...(Array.isArray(markdown.missingFigures) && markdown.missingFigures.length
            ? { missingFigures: markdown.missingFigures.map(String) } : {}),
          ...(typeof markdown.tablesPrepared === "string" && markdown.tablesPrepared ? { tablesPrepared: markdown.tablesPrepared } : {}) } } : {}),
        ...(Array.isArray(item.stages) && item.stages.some((stage) => (stage as Record<string, unknown>)?.stage === "entitled_access"
          && (stage as Record<string, unknown>)?.status === "ok") ? { byVisit: true } : {}),
        ...(status === "ok" && saved ? { source: String(saved.stage) } : {}),
        ...(status !== "ok" && failed ? { reason: String(failed.code) } : {}),
        ...(typeof item.articleType === "string" ? { articleType: item.articleType } : {}),
        ...(status !== "ok" && typeof (failed?.trace as Record<string, unknown> | undefined)?.pageKind === "string"
          ? { pageKind: String((failed!.trace as Record<string, unknown>).pageKind) } : {}),
        ...(status !== "ok" && typeof (failed?.trace as Record<string, unknown> | undefined)?.pdfSizeMb === "number"
          ? { pdfSizeMb: Number((failed!.trace as Record<string, unknown>).pdfSizeMb) } : {}),
        ...(status !== "ok" && item.stopped === true ? { stopped: true } : {}),
        ...(typeof version === "string" && version ? { version } : {}),
        ...(markdown?.status === "ok" && typeof markdown.path === "string" ? { markdownFile: markdown.path } : {}),
      });
    } catch {
      // A line cut short (a run ended mid-write): that paper is not counted as saved.
    }
  }
  return papers;
}

/**
 * The latest record of each paper over the runs in ``dirs`` (oldest first). A saved paper is
 * gone on with only for its files or Markdown: those runs change what they got, the saved PDF
 * stands.
 */
export function latestPapers(dirs: string[]): Map<string, LedgerPaper> {
  const papers = new Map<string, LedgerPaper>();
  for (const dir of dirs) {
    for (const paper of readPapers(dir)) {
      const key = (paper.doi || paper.paperId).toLowerCase();
      if (!key) continue;
      const before = papers.get(key);
      // A run the user stopped before it tried this paper's files leaves what was known (2026-11-16).
      const tried = paper.supplements !== undefined && !notTried(paper.supplements);
      // A PDF saved for review, its PDF saved since: the review is over.
      const reviewed = before?.review && paper.status === "ok" && paper.path && !paper.review;
      papers.set(key, before?.status === "ok"
        ? { ...before, path: paper.path || before.path, ...(reviewed ? { review: undefined } : {}),
            // Its PDF saved again (another batch into the same folder): where this one came from
            // (a preprint went on listed after the published PDF replaced it, 2026-11-19).
            ...(paper.status === "ok" && paper.source ? { source: paper.source, byVisit: paper.byVisit } : {}),
            ...(tried ? { supplements: paper.supplements } : {}),
            ...(paper.markdown ? { markdown: paper.markdown } : {}),
            ...(paper.markdownFile ? { markdownFile: paper.markdownFile } : {}) }
        : { ...paper, index: before?.index ?? paper.index, path: paper.path || before?.path || "", title: paper.title || before?.title || "" });
    }
  }
  return papers;
}

/**
 * The papers the batch was asked for: its first run's own copy of its arguments in the batch's
 * folder (batchFolder.ts); none for a batch from before the folder kept them.
 */
function askedItems(folder: string, runId: string): DownloadBatchItem[] {
  const args = readJson(join(folder, RUN_FOLDER, runId, "batch-args.json"));
  if (!Array.isArray(args?.items)) return [];
  const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : undefined);
  return (args.items as unknown[]).flatMap((given) => {
    if (!given || typeof given !== "object") return [];
    const item = given as Record<string, unknown>;
    const fields = { source: text(item.source), paperId: text(item.paperId), doi: text(item.doi), title: text(item.title),
      savePath: text(item.savePath) };
    return [Object.fromEntries(Object.entries(fields).filter(([, value]) => value)) as DownloadBatchItem];
  });
}

/** Download batches in the ledger root, oldest first (their folders sort by start time). */
function batchRuns(root: string): Array<{ name: string; run: Record<string, unknown> }> {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d{8}-\d{6}-/.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .map((name) => ({ name, run: readJson(join(root, name, "run.json")) ?? {} }))
    .filter(({ run }) => run.kind === "download_batch");
}

/**
 * What ``which`` ("latest", or a run id as ``paper-search failures`` names it) left undone;
 * a string saying why there is nothing to go on with otherwise.
 */
/**
 * ``markdownAgain: "possibly_short"``: the Markdown saved with a note of what it may lack
 * (possiblyMissing) is made again too, e.g. after the rules were fixed (user, 2026-11-18: 94
 * Cell papers saved before the tables' fix); a whole new package replaces it in the paper's folder.
 */
export function planResume(which: string, env: Record<string, string | undefined> = process.env,
  options: { markdownAgain?: "possibly_short"; school?: string } = {}): ResumePlan | string {
  const root = resolveRunLogRoot(env);
  if (!root) return "运行记录已关闭（PAPER_SEARCH_RUNLOG=0），无法接着下。";
  const runs = batchRuns(root);
  const picked = which === "latest" ? runs.at(-1) : runs.find(({ name }) => name === which);
  if (!picked) return which === "latest" ? "没有找到批量下载的运行记录。" : `没有找到运行记录 ${which}。`;
  const first = String(picked.run.resumeOf || picked.name);
  const chain = runs.filter(({ name, run }) => name === first || run.resumeOf === first);
  const original = chain.find(({ name }) => name === first)?.run ?? picked.run;
  const folder = String(original.savePath ?? "");
  if (!folder) return `运行记录 ${first} 没有记下载文件夹，无法接着下。`;

  const papers = latestPapers(chain.map(({ name }) => join(root, name)));
  const content = (["main", "supplements", "both", "markdown"] as const).find((kind) => kind === original.content)
    ?? ([...papers.values()].some((paper) => paper.supplements !== undefined) ? "both" : "main");
  const fulltext = content === "markdown" || original.fulltext === true
    || original.fulltext === undefined && [...papers.values()].some((paper) => paper.markdown);

  const retry: DownloadBatchItem[] = [];
  const files: DownloadBatchItem[] = [];
  const markdown: DownloadBatchItem[] = [];
  let complete = 0;
  const notRetried: Record<string, number> = {};
  const batchSchool = [...chain].reverse().map(({ run }) => run.school).find((name): name is string => typeof name === "string" && !!name.trim());
  // Another saved school named for this run: the papers without access go to it.
  const otherSchool = !!options.school?.trim() && options.school.trim() !== batchSchool?.trim();
  // A CNKI batch's records (cnki/records.ts): its papers named by their journal and date again.
  const cnki = readCnkiRecords(folder);
  const item = (paper: LedgerPaper): DownloadBatchItem => ({
    ...(paper.doi ? { doi: paper.doi } : {}), paperId: paper.paperId, ...(paper.title ? { title: paper.title } : {}),
    ...(cnki.has(paper.paperId) ? { source: "cnki", ...namingOf(cnki.get(paper.paperId)) } : {}),
    ...(paper.articleType && (ARTICLE_TYPES as readonly string[]).includes(paper.articleType)
      ? { article_type: paper.articleType as ArticleType } : {}),
  });
  for (const paper of [...papers.values()].sort((a, b) => a.index - b.index)) {
    if (paper.status !== "ok") {
      const why = notAgain(paper, otherSchool);
      if (why) notRetried[why] = (notRetried[why] ?? 0) + 1;
      else retry.push(item(paper));
      continue;
    }
    // No record of its files after the institutional visit for its PDF: that visit checked the
    // page and it listed none; versions before 0.6.11 did not record an empty list (2026-11-16).
    const unchecked = paper.supplements === undefined && !paper.byVisit;
    // Its files beside its PDF, or beside its Markdown (a batch of both without the PDF: saved for its Markdown alone).
    const filesMissing = (content === "both" || (content === "supplements" && fulltext)) && (unchecked
      || (paper.supplements ?? []).some((file) => file.status !== "saved" && !FINAL_FILE_REASONS.has(String(file.reason ?? ""))));
    const besides = { ...item(paper), ...(paper.path ? { mainPath: paper.path } : {}) };
    if (filesMissing) files.push(besides);
    const again = options.markdownAgain === "possibly_short" && paper.markdown?.status === "ok" && !!paper.markdown.possiblyMissing;
    if (fulltext && (markdownMissing(paper.markdown) || again)) markdown.push(besides);
    else if (!filesMissing) complete += 1;
  }
  // A batch killed outright (Windows restarted for an update, 2026-11-19) recorded nothing of the
  // papers it had not reached: those of its list with no record are downloaded again too.
  let unreached = 0;
  const seen = new Set(papers.keys());
  for (const asked of askedItems(folder, first)) {
    const key = (asked.doi || asked.paperId || "").toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    retry.push(asked);
    unreached += 1;
  }
  const school = batchSchool;
  // The serial runs (supplements or Markdown alone) record their content as their mode, not a batch mode.
  const mode = [...chain].reverse().map(({ run }) => run.mode).find((value): value is DownloadBatchMode =>
    value === "two_phase" || value === "per_item" || value === "entitled_only");
  return { runId: first, folder, content, fulltext, ...(school ? { school } : {}), ...(mode ? { mode } : {}),
    retry, ...(unreached ? { unreached } : {}), ...(Object.keys(notRetried).length ? { notRetried } : {}), files, markdown, complete };
}
