import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { handleDownloadBatch } from "../../src/capabilities/download/handler.js";
import { DownloadBatchSchema } from "../../src/capabilities/download/schemas.js";
import { useMarkdownPro } from "../../src/capabilities/download/content/markdown/pro.js";
import { mergeResults } from "../../src/capabilities/download/batch/resumeWindow.js";
import { textPdf } from "../fixtures/textPdf.js";
import type { SchoolBackend, SchoolBatchPapers, SchoolBatchPosition, SchoolBatchResults, SchoolBatchUpdate }
  from "../../src/infrastructure/school/types.js";

/**
 * 接着下 runs in several batches one after another (the papers not saved, then the files or Markdown of those saved);
 * the window showed only the last one (2026-12-08 pre-release run D4: 8 papers, the card said 共 1 篇). The window
 * sees one batch: one id, the counts and the papers of the whole resume, one finished card at its end.
 */
describe("接着下 in one progress window", () => {
  let root: string;
  let folder: string;
  let runlog: string | undefined;
  const doi = (n: number) => `10.1000/d4.${n}`;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "papersearch-resume-window-"));
    folder = join(root, "Osteoarthritis Cartilage_2024-2026");
    mkdirSync(folder, { recursive: true });
    runlog = process.env.PAPER_SEARCH_RUNLOG_DIR;
    process.env.PAPER_SEARCH_RUNLOG_DIR = join(root, "runs");
    // No Markdown asked for: PaperSearch Pro, wherever installed, stays out of it.
    useMarkdownPro(undefined);
    // A journal batch of 10, stopped in the window: 3 papers not reached, 5 saved without their files, 2 complete.
    const run = join(root, "runs", "20261208-100000-d4d4d4");
    mkdirSync(run, { recursive: true });
    writeFileSync(join(run, "run.json"), JSON.stringify({ schema: 1, runId: "20261208-100000-d4d4d4", kind: "download_batch",
      savePath: folder, content: "both", mode: "entitled_only" }));
    const saved = (n: number, supplements: unknown[]) => ({ index: n, doi: doi(n), paperId: doi(n), title: `Paper ${n}`, status: "ok",
      path: join(folder, `P${n}.pdf`), supplements });
    writeFileSync(join(run, "items.jsonl"), [
      saved(1, [{ status: "saved", label: "S1", file: join(folder, "s1.xlsx") }]),
      saved(2, [{ status: "saved", label: "S1", file: join(folder, "s2.xlsx") }]),
      ...[3, 4, 5, 6, 7].map((n) => saved(n, [{ status: "skipped", label: "", reason: "batch_stopped" }])),
      ...[8, 9, 10].map((n) => ({ index: n, doi: doi(n), paperId: doi(n), title: `Paper ${n}`, status: "error",
        stages: [{ stage: "entitled_access", status: "error", code: "batch_stopped" }] })),
    ].map((item) => JSON.stringify(item)).join("\n") + "\n");
    for (const n of [3, 4, 5, 6, 7]) writeFileSync(join(folder, `P${n}.pdf`), "%PDF-1.4\n");
  });
  afterEach(() => {
    if (runlog === undefined) delete process.env.PAPER_SEARCH_RUNLOG_DIR;
    else process.env.PAPER_SEARCH_RUNLOG_DIR = runlog;
    rmSync(root, { recursive: true, force: true });
  });

  /** The school's side: the papers not reached have no access; the files come, but for one paper's. */
  function windowed(stopAt?: string) {
    const updates: SchoolBatchUpdate[] = [];
    const lists: SchoolBatchPapers[] = [];
    const visits: SchoolBatchPosition[] = [];
    const backend: SchoolBackend = {
      probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
      downloadLegalDoi: async (request) => {
        if (request.batch) visits.push(request.batch);
        if (request.identifier === stopAt) return { kind: "attempt_error", identifier: request.identifier, code: "batch_stopped", message: "" };
        if (request.supplements !== "only" || request.identifier === doi(7)) {
          return { kind: "attempt_error", identifier: request.identifier, code: "entitlement_missing", message: "" };
        }
        const file = join(request.outputDir, "S1.xlsx");
        mkdirSync(request.outputDir, { recursive: true });
        writeFileSync(file, "files");
        return { kind: "attempt_error", identifier: request.identifier, code: "supplements_only", message: "",
          supplements: [{ status: "saved", label: "S1", file }] };
      },
      reportBatchProgress: async (update) => {
        updates.push(structuredClone(update));
        return true;
      },
      reportBatchPapers: async (update) => {
        lists.push(structuredClone(update));
        return true;
      },
    };
    return { backend, updates, lists, visits };
  }

  /** Each paper of the window's lists as its last report left it, by index. */
  const listed = (lists: SchoolBatchPapers[]) =>
    Object.fromEntries(lists.flatMap((list) => list.papers).map((paper) => [paper.index, `${paper.doi} ${paper.state}`]));

  it("counts every batch of it, under one batch id, and shows its end once", async () => {
    const { backend, updates, lists, visits } = windowed();
    const response = await handleDownloadBatch(DownloadBatchSchema.parse({ resume: "latest" }), {} as never, backend);
    expect(response.content[0].text).toContain("0/3 papers saved; 4/5 papers got their files");

    const ids = new Set([...updates.map((update) => update.id), ...lists.map((list) => list.id), ...visits.map((visit) => visit.id)]);
    expect(ids.size).toBe(1);
    expect(updates.every((update) => update.total === 8)).toBe(true);
    // The first batch's end is not the window's: it waits for the next batch, counting on from what is done.
    expect(updates.filter((update) => update.finished)).toEqual([updates.at(-1)]);
    expect(updates.at(-1)).toMatchObject({ total: 8, done: 8, succeeded: 4, failed: 4, finished: true });
    const dones = updates.map((update) => update.done);
    expect(dones).toEqual([...dones].sort((a, b) => a - b));
    // The files' visits come after the 3 papers downloaded again: the 4th to the 8th of 8.
    expect(visits.filter((visit) => visit.index > 3).map(({ index, total, done }) => [index, total, done]))
      .toEqual([[4, 8, 3], [5, 8, 4], [6, 8, 5], [7, 8, 6], [8, 8, 7]]);
    // The finished card: the PDFs not saved, and the one paper whose files did not come beside its PDF saved before.
    const results = updates.at(-1)!.results!;
    expect(results).toMatchObject({ content: "both", folder, main: 0, supplements: 4, stopped: false });
    expect(results.failures.map((failure) => failure.doi)).toEqual([doi(8), doi(9), doi(10)]);
    expect(results.supplement_failures.map((failure) => failure.doi)).toEqual([doi(7)]);
    // The lists: every paper of the resume from the start, each as its batch ended it.
    expect(lists[0].papers.map((paper) => paper.index).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(listed(lists)).toEqual({
      1: `${doi(8)} failed`, 2: `${doi(9)} failed`, 3: `${doi(10)} failed`,
      4: `${doi(3)} ok`, 5: `${doi(4)} ok`, 6: `${doi(5)} ok`, 7: `${doi(6)} ok`, 8: `${doi(7)} failed`,
    });
  });

  it("stopped in the window, ends there: the papers of the batches not run counted as left by the stop", async () => {
    const { backend, updates, lists } = windowed(doi(9));
    await handleDownloadBatch(DownloadBatchSchema.parse({ resume: "latest" }), {} as never, backend);
    expect(updates.filter((update) => update.finished)).toEqual([updates.at(-1)]);
    // 8 failed (no access), 9 stopped, 10 not reached; the 5 papers' files never asked for: those left by the stop come
    // apart, not as failed (Windows, 2026-12-10).
    expect(updates.at(-1)).toMatchObject({ total: 8, done: 8, succeeded: 0, failed: 1, finished: true });
    expect(updates.filter((update) => update.failed > 1)).toEqual([]);
    expect(updates.at(-1)!.results).toMatchObject({ stopped: true, stopped_count: 7 });
    expect(listed(lists)).toMatchObject({ 1: `${doi(8)} failed`, 2: `${doi(9)} stopped`, 3: `${doi(10)} stopped`,
      4: `${doi(3)} stopped`, 8: `${doi(7)} stopped` });
  });

  it("says the PDFs to check in its reply's first line and its result, counted saved (PDF 待核对, 2026-12-11)", async () => {
    const backend: SchoolBackend = {
      probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
      downloadLegalDoi: async (request) => {
        // A PDF whose first page names neither the paper's DOI nor its title.
        const file = join(request.outputDir, "got.pdf");
        mkdirSync(request.outputDir, { recursive: true });
        writeFileSync(file, textPdf([["Proceedings of a meeting held somewhere in the spring", "Session overview and remarks"]]));
        return { kind: "success", identifier: request.identifier, path: file };
      },
    };
    const reply = await handleDownloadBatch(DownloadBatchSchema.parse({ items: [{ doi: doi(11) }], mode: "entitled_only", savePath: root }),
      {} as never, backend);
    const text = reply.content[0].text;
    expect(text.split("\n")[0]).toMatch(/^Download batch ok: 1\/1 succeeded \(1 PDF to check: saved, first page not matched; open to check\)\.( |$)/);
    expect(JSON.parse(text.slice(text.indexOf("{")))).toMatchObject({ succeeded: 1, failed: 0, pdfToReview: 1 });
  });

  it("says the papers a stop left undone apart from the failed in its reply's first line, as the window does (2026-12-10)", async () => {
    // The batch's failed counts them too (stoppedItems apart): an AI reading the reply said 失败 for papers stopped.
    const resumed = await handleDownloadBatch(DownloadBatchSchema.parse({ resume: "latest" }), {} as never, windowed(doi(9)).backend);
    expect(resumed.content[0].text.split("\n")[0]).toBe("Went on with 20261208-100000-d4d4d4: 0/3 papers saved, 1 failed, 2 stopped.");
    // A batch of its own: 8 without access, 9 stopped in its visit, 10 not reached.
    const batch = await handleDownloadBatch(DownloadBatchSchema.parse({ items: [8, 9, 10].map((n) => ({ doi: doi(n) })),
      mode: "entitled_only", savePath: root }), {} as never, windowed(doi(9)).backend);
    expect(batch.content[0].text.split("\n")[0]).toMatch(/^Download batch error: 0\/3 succeeded, 1 failed, 2 stopped\.( |$)/);
    // Nothing stopped: as before.
    const none = await handleDownloadBatch(DownloadBatchSchema.parse({ items: [{ doi: doi(8) }], mode: "entitled_only", savePath: root }),
      {} as never, windowed().backend);
    expect(none.content[0].text.split("\n")[0]).toMatch(/^Download batch error: 0\/1 succeeded\.( |$)/);
  });

  it("puts on the finished card what the later batches did not get beside the PDFs saved before as those parts", () => {
    const part = (content: SchoolBatchResults["content"], extra: Partial<SchoolBatchResults>): SchoolBatchResults => ({ content,
      folder: "/out", started: 100, stopped: false, main: 0, supplements: 0, no_supplements: 0, sources: [], failures: [],
      supplement_failures: [], ...extra });
    const merged = mergeResults([
      part("main", { started: 200, main: 2, markdown: 1, sources: [["机构下载", 2]], source_details: [["机构下载", "乙大学 1"]],
        failures: [{ cls: "no_access", reason: "学校没有订阅", doi: "10.1/a" }],
        markdown_failures: [{ cls: "unexplained", reason: "全文网页没读到", doi: "10.1/b" }] }),
      // Their files and Markdown: one paper's files kept out by the site.
      part("supplements", { started: 300, supplements: 3, no_supplements: 1, markdown: 2,
        failures: [{ cls: "external", reason: "网站人机验证拦截", doi: "10.1/c", note: "附录 1 个已保存" }] }),
      // Their Markdown alone: three made, one from a site not yet supported kept out, one left by the stop.
      part("markdown", { started: 400, main: 3, sources: [["开放下载", 3]], stopped: true, stopped_count: 1,
        failures: [{ cls: "unsupported", reason: "转换不完整", doi: "10.1/d", note: "x.example · 缺图 1 张", unverified: true }] }),
    ], 2);
    expect(merged).toEqual({ content: "main", folder: "/out", started: 200, stopped: true, main: 2, markdown: 6, supplements: 3,
      no_supplements: 1, sources: [["机构下载", 2]], source_details: [["机构下载", "乙大学 1"]], stopped_count: 3,
      failures: [{ cls: "no_access", reason: "学校没有订阅", doi: "10.1/a" }],
      supplement_failures: [{ cls: "external", reason: "网站人机验证拦截", doi: "10.1/c" }],
      markdown_failures: [{ cls: "unexplained", reason: "全文网页没读到", doi: "10.1/b" },
        { cls: "unsupported", reason: "转换不完整", doi: "10.1/d", note: "x.example · 缺图 1 张", unverified: true }] });
  });
});
