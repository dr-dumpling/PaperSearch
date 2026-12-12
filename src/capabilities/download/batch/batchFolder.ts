/**
 * A batch's own folder (user, 2026-11-17, after the ARD batch laid out so on Windows): named
 * for what it holds (Osteoarthritis Cartilage_2024-2026, the journal's abbreviation as its
 * papers' folders begin), the papers' folders straight inside it, beside one folder of its
 * records (user: the list too, not out among the papers):
 *
 *   _run/batch-args.json        what the batch was asked for (its first run)
 *   _run/batch.log              each run's progress lines, one after another
 *   _run/<run id>/              each run's records as the run ledger writes them (run.json,
 *                               items.jsonl, timeline.log, records/), 接着下 runs too
 *   _run/article_index.csv      every paper of the batch and how it went (成功, 失败, 已终止), as of
 *                               its latest run (its paths from the batch folder)
 *
 * Kept up as the batch goes: the run's files as they are written, the list every 25 papers
 * and at the end. Writing them never changes a download.
 */
import { proFeatures } from "../../../config/edition.js";
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { resolveRunLogRoot, type RunLedger } from "../../../infrastructure/runlog/RunLedger.js";
import { RUN_FOLDER } from "../../../infrastructure/runlog/runFolder.js";
import { markdownDoubt, markdownMissing } from "../content/markdown/shortfall.js";
import { latestPapers, type LedgerPaper } from "./resume.js";
import { schoolReasonDetail, schoolReasonWithDetail, schoolShortReason, supplementShortReason, transferReason } from "../../../infrastructure/school/index.js";
import { noPdfKind, withKind } from "../../../models/articleType.js";

export const INDEX_FILE = "article_index.csv";
/** The list is written again after this many papers. */
const INDEX_EVERY = 25;

/** A batch folder's name as given ("Osteoarthritis Cartilage_2024-2026"), safe on every system; undefined when none is left. */
export function batchFolderName(name: string | undefined): string | undefined {
  const safe = (name ?? "").replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "_").replace(/^[\s.]+|[\s.]+$/g, "").slice(0, 120);
  return safe && safe !== RUN_FOLDER ? safe : undefined;
}

export interface BatchFolderRecord {
  /** One progress line, into _run/batch.log. */
  log: (line: string) => void;
  /** The run's ledger, once open: its files are kept in _run/<run id> as they are written. */
  attach: (ledger: RunLedger | null) => void;
  /** The run's records and the folder's list, written again. */
  refresh: () => void;
}

function localTime(now: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())} ${p(now.getHours())}:${p(now.getMinutes())}:${p(now.getSeconds())}`;
}

/**
 * The batch's records in ``folder`` from now on: what it was asked (``args``), its lines, and
 * its run's files once the run ledger is attached. Undefined when the folder cannot be written.
 */
export function openBatchFolder(folder: string, args: Record<string, unknown>): BatchFolderRecord | undefined {
  const runs = join(folder, RUN_FOLDER);
  try {
    mkdirSync(runs, { recursive: true });
    const first = join(runs, "batch-args.json");
    if (!existsSync(first)) writeFileSync(first, `${JSON.stringify(args, null, 2)}\n`);
  } catch {
    return undefined;
  }
  let ledger: RunLedger | null = null;
  let own: string | undefined;
  const attach = (opened: RunLedger | null) => {
    if (!opened) return;
    ledger = opened;
    own = join(runs, basename(opened.dir));
    opened.mirrorTo(own);
    try {
      writeFileSync(join(own, "batch-args.json"), `${JSON.stringify(args, null, 2)}\n`);
    } catch {
      // The run's own copy of its arguments is a convenience; run.json says what ran.
    }
    let recorded = 0;
    opened.onItem = () => {
      if ((recorded += 1) % INDEX_EVERY === 0) refresh();
    };
  };
  const refresh = () => {
    if (ledger && own) {
      try {
        if (existsSync(ledger.records)) cpSync(ledger.records, join(own, "records"), { recursive: true, force: true });
      } catch {
        // The records stay in the run ledger.
      }
    }
    writeIndex(folder);
  };
  return {
    log: (line) => {
      try {
        appendFileSync(join(runs, "batch.log"), `${localTime(new Date())} ${line}\n`);
      } catch {
        // The lines still go to the caller.
      }
    },
    attach,
    refresh,
  };
}

/**
 * The runs of ``folder`` not yet in its _run (from before the folder kept them): copied from the
 * run ledger, so the list counts them too.
 */
function adoptEarlierRuns(folder: string): void {
  const root = resolveRunLogRoot();
  if (!root || !existsSync(root)) return;
  const here = resolve(folder);
  for (const name of readdirSync(root)) {
    if (!/^\d{8}-\d{6}-/.test(name) || existsSync(join(folder, RUN_FOLDER, name))) continue;
    try {
      const run = JSON.parse(readFileSync(join(root, name, "run.json"), "utf8")) as Record<string, unknown>;
      if (run.kind !== "download_batch" || typeof run.savePath !== "string" || resolve(run.savePath) !== here) continue;
      mkdirSync(join(folder, RUN_FOLDER, name), { recursive: true });
      for (const file of ["run.json", "items.jsonl", "timeline.log", "records"]) {
        const from = join(root, name, file);
        if (existsSync(from)) cpSync(from, join(folder, RUN_FOLDER, name, file), { recursive: true, force: true });
      }
    } catch {
      // A run that cannot be read is left out of the list.
    }
  }
}

const SOURCES: Readonly<Record<string, string>> = {
  entitled_access: "机构下载",
  publisher_api: "开放下载 · 出版社 API",
  scihub: "开放下载 · Sci-Hub",
  preprint: "开放下载 · 预印本",
};

/** A wording with its own cause after it (the user, 2026-12-11: merged wordings, each code's cause kept in the list). */
function withCause({ reason, detail }: { reason: string; detail?: string }): string {
  return detail && detail !== reason ? `${reason}（${detail}）` : reason;
}

/** A supplementary file's reason with its cause; one said 附录没下载成功 in place of the PDF's words has none. */
function fileReason(code: string): string {
  const reason = supplementShortReason(code);
  return withCause({ reason, ...(reason === schoolShortReason(code, "") ? { detail: schoolReasonDetail(code) } : {}) });
}

function markdownReason(markdown: NonNullable<LedgerPaper["markdown"]>): string {
  return withCause(markdownMissing({ status: markdown.status, code: markdown.code, message: "",
    ...(markdown.tablesPrepared ? { tablesPrepared: markdown.tablesPrepared } : {}) } as Parameters<typeof markdownMissing>[0]));
}

function supplementsCell(paper: LedgerPaper): string {
  const files = paper.supplements;
  if (!files) return "";
  if (!files.length) return "没有附录";
  const saved = files.filter((file) => file.status === "saved").length;
  if (saved === files.length) return `已保存 ${saved}`;
  const reason = files.find((file) => file.status !== "saved")?.reason ?? "";
  if (reason === "supplements_not_supported") return saved ? `已保存 ${saved}/${files.length}` : fileReason(reason);
  return `已保存 ${saved}/${files.length}：${fileReason(reason)}`;
}

function markdownCell(paper: LedgerPaper): string {
  const markdown = paper.markdown;
  if (!markdown) return "";
  if (markdown.status === "ok") {
    // Its checks against a registered site's page found something short (user, 2026-11-17), or
    // figures did not download (marked in it, user 2026-11-23).
    const doubt = markdownDoubt({ status: "ok", possiblyMissing: markdown.possiblyMissing, missingFigures: markdown.missingFigures });
    return doubt ? `已保存（${doubt.note}）` : "已保存";
  }
  return `未生成：${markdownReason(markdown)}`;
}

/**
 * A paper the user's stop left undone (已终止, as the window's finished card and the batch's last line say it): where the
 * stop found it. Windows, 2026-12-10: the paper waiting for its publisher's hour was listed 失败 · 达到每小时下载上限,
 * those not reached 失败 with no reason.
 */
function stoppedReason(paper: LedgerPaper): string {
  if (paper.reason === "rate_limited") return "等每小时下载上限时终止";
  // Its visit under way: the backend's stop, the files' visit or the page's for the Markdown cut short.
  if (paper.reason === "batch_stopped" || paper.reason === "supplements_failed" || paper.markdown?.code === "batch_stopped") return "下载中途终止";
  return "终止时还没轮到";
}

/**
 * Why a paper not saved failed: its last failed step's code, in a few words; none (its files skipped as having no rule
 * for the site, or none listed), its Markdown's reason (a paper of a batch of the files and the Markdown, wintest44).
 */
function failedReason(paper: LedgerPaper): string {
  if (paper.reason === "pdf_transfer_timeout") return transferReason(paper.pdfSizeMb);
  if (paper.reason === "pdf_not_offered") return withKind(schoolReasonWithDetail(paper.reason), noPdfKind(paper.pageKind, paper.articleType));
  if (paper.reason) return schoolReasonWithDetail(paper.reason, paper.reason);
  const markdown = paper.markdown;
  return markdown && markdown.status !== "ok" ? markdownReason(markdown) : "";
}

/**
 * A paper saved with a PDF its first page did not confirm (成功（待核对）): what to do, its PDF in the pdf column (one
 * recorded before 2026-12-11 is in the run's diagnostics alone).
 */
function toReviewNote(paper: LedgerPaper): string {
  return paper.path ? "PDF 首页没认出这篇，请打开看一眼是不是这篇" : "PDF 首页没认出这篇，文件在运行记录的诊断文件夹，请打开看一眼";
}

function csvCell(value: string | number): string {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Every paper of the runs kept in ``folder``'s _run, as of the latest record of each (the list's rows; what is saved into Zotero). */
export function folderPapers(folder: string): LedgerPaper[] {
  const runs = join(folder, RUN_FOLDER);
  // Oldest first, by when each began (two runs in one second sort by their random ends).
  const began = (dir: string) => {
    try {
      return String((JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) as Record<string, unknown>).startedAt ?? "");
    } catch {
      return "";
    }
  };
  const dirs = (existsSync(runs) ? readdirSync(runs).filter((name) => /^\d{8}-\d{6}-/.test(name)) : [])
    .map((name) => join(runs, name))
    .map((dir) => ({ dir, at: began(dir) }))
    .sort((a, b) => a.at.localeCompare(b.at) || a.dir.localeCompare(b.dir))
    .map(({ dir }) => dir);
  return [...latestPapers(dirs).values()].sort((a, b) => a.index - b.index);
}

/** _run/article_index.csv of ``folder``: every paper of its runs, as of the latest, its paths from ``folder``. */
export function writeIndex(folder: string): void {
  try {
    adoptEarlierRuns(folder);
    const runs = join(folder, RUN_FOLDER);
    const papers = folderPapers(folder);
    if (!papers.length) return;
    const within = (path: string) => (path && isAbsolute(path) ? relative(folder, path) : path).replace(/\\/g, "/");
    const rows = papers.map((paper, offset) => {
      // A PDF to check recorded before 2026-12-11: where it is kept (the run's diagnostics, outside the batch folder).
      const pdf = paper.status === "ok" && /\.pdf$/i.test(paper.path) ? within(paper.path) : paper.review ?? "";
      // The paper's folder: its PDF's, or its Markdown's (markdown/article.md inside it).
      const inside = paper.status === "ok" && paper.path ? join(paper.path, "..")
        : paper.markdownFile ? join(paper.markdownFile, "..", "..") : "";
      const paperFolder = inside ? within(inside) : "";
      const status = paper.status === "ok" ? (paper.review ? "成功（待核对）" : "成功") : paper.stopped ? "已终止" : "失败";
      return [offset + 1, paper.doi, paper.title, status, pdf,
        paper.source ? SOURCES[paper.source] ?? "开放下载 · 开放获取" : "",
        supplementsCell(paper), markdownCell(paper),
        paper.status === "ok" ? (paper.review ? toReviewNote(paper) : "") : paper.stopped ? stoppedReason(paper) : failedReason(paper),
        paperFolder === "." ? "" : paperFolder];
    });
    const header = ["index", "doi", "title", "status", "pdf", "source", "supplements", "markdown", "reason", "folder"];
    // The markdown column only with PaperSearch Pro's features (config/edition.ts).
    const pro = proFeatures();
    const shown = (row: Array<string | number>) => pro ? row : row.filter((_, at) => header[at] !== "markdown");
    // With a byte-order mark, so that Excel reads it as UTF-8.
    writeFileSync(join(runs, INDEX_FILE), `﻿${[header, ...rows].map((row) => shown(row).map(csvCell).join(",")).join("\r\n")}\r\n`);
  } catch {
    // The list is a convenience; the run's records stand.
  }
}
