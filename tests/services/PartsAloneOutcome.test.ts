import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "@jest/globals";
import { downloadBatch } from "../../src/capabilities/download/batch/batch.js";
import { INDEX_FILE } from "../../src/capabilities/download/batch/batchFolder.js";
import { planResume } from "../../src/capabilities/download/batch/resume.js";
import { useMarkdownPro } from "../../src/capabilities/download/content/markdown/pro.js";
import { RUN_FOLDER } from "../../src/infrastructure/runlog/runFolder.js";
import type { SchoolBackend, SchoolBatchPapers, SchoolBatchUpdate, SchoolDownloadRequest } from "../../src/infrastructure/school/types.js";
import { fakeMarkdownPro } from "../helpers/fakeMarkdownPro.js";

// PaperSearch Pro's features on, whatever the edition (src/config/edition.ts).
process.env.PAPER_SEARCH_PRO_FEATURES = "1";

/**
 * A batch of the supplementary files and the Markdown, the PDFs saved before (wintest44 s5a, Windows 2026-12-10):
 * a paper on a site with no rule for its files and its Markdown not made, was counted saved; ACS's and Sage's,
 * their Markdown saved and their files failed, failed. A paper is saved when something asked for was: its Markdown or
 * a file.
 */
const NO_RULE = "10.9999/no-rule";
const ACS = "10.1021/acs.est.0c07697";
const FILE_ONLY = "10.9999/file-only";
const NONE = "10.1000/no-files";

let data: string;
const roots: string[] = [];
beforeAll(() => {
  // A Markdown saved is counted in PaperSearch's data (stats.ts): a folder of the tests' own.
  data = mkdtempSync(join(tmpdir(), "parts-alone-data-"));
  process.env.XDG_DATA_HOME = data;
});
afterAll(() => {
  delete process.env.XDG_DATA_HOME;
  for (const dir of [data, ...roots]) rmSync(dir, { recursive: true, force: true });
});
afterEach(() => useMarkdownPro(undefined));

describe("a batch of the files and the Markdown without the PDF", () => {
  it("counts a paper saved only when its Markdown or a file was saved, and says so everywhere (wintest44 s5a)", async () => {
    const folder = mkdtempSync(join(tmpdir(), "parts-alone-"));
    roots.push(folder);
    // ACS's Markdown is made; the rule-less one and the one without files are on a site this batch gave up; the file-only paper's page gives none.
    useMarkdownPro(fakeMarkdownPro({
      givenUpForDoi: (doi) => (doi === NO_RULE || doi === NONE ? "www.no-rule.example" : undefined),
      fetchFulltext: async (request) => {
        if (request.doi !== ACS) return { status: "unavailable", code: "page_not_supported", message: "No rules." };
        mkdirSync(request.dir, { recursive: true });
        writeFileSync(join(request.dir, "article.md"), "# Article\n");
        return { status: "ok", source: "publisher_page", markdown: join(request.dir, "article.md"), message: "Saved." };
      },
    }));
    const updates: SchoolBatchUpdate[] = [];
    const lists: SchoolBatchPapers[] = [];
    const backend: SchoolBackend = {
      probe: async () => ({ state: "available", code: "ready", message: "", missing: [] }),
      downloadLegalDoi: async (request: SchoolDownloadRequest) => {
        const id = request.identifier;
        if (request.supplements !== "only") return { kind: "attempt_error", identifier: id, code: "fulltext_page_only", message: "" };
        const files = id === NO_RULE ? [{ status: "skipped" as const, label: "", reason: "supplements_not_supported" }]
          : id === ACS ? [{ status: "failed" as const, label: "S1", reason: "browser_unresponsive" }]
          : id === NONE ? []
          : (() => {
            mkdirSync(request.outputDir, { recursive: true });
            const file = join(request.outputDir, "S1.zip");
            writeFileSync(file, "zip");
            return [{ status: "saved" as const, label: "S1", file }];
          })();
        return { kind: "attempt_error", identifier: id, code: "supplements_only", message: "", supplements: files };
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
    const items = [NO_RULE, ACS, FILE_ONLY, NONE].map((doi) => ({ doi }));
    const result = await downloadBatch({} as never, { items, savePath: folder, content: "supplements", fulltext: true }, backend,
      () => {}, () => [], async () => {}, async () => true);

    // The rule-less one: nothing asked for came; ACS: its Markdown; the file-only one: its file; the last: no file listed and no Markdown.
    expect(result.items.map((item) => [item.doi, item.status])).toEqual([[NO_RULE, "error"], [ACS, "ok"], [FILE_ONLY, "ok"], [NONE, "error"]]);
    expect([result.succeeded, result.failed]).toEqual([2, 2]);
    // The finished card: the two failed by what failed them, their Markdown's reason; ACS's files apart, its Markdown saved.
    const card = updates.at(-1)!;
    expect(card).toMatchObject({ finished: true, succeeded: 2, failed: 2 });
    expect(card.results!.failures.map((failure) => [failure.doi, failure.reason])).toEqual([[NO_RULE, "网站暂未适配"], [NONE, "网站暂未适配"]]);
    expect(card.results!.supplement_failures.map((failure) => [failure.doi, failure.reason])).toEqual([[ACS, "中途卡住"]]);
    // The window's lists: the file-only one by the files it got, ACS by the way its Markdown came (not "没有补充材料（已核对）").
    const papers = Object.fromEntries(lists.flatMap((list) => list.papers).map((paper) => [paper.doi, paper]));
    expect(papers[FILE_ONLY]).toMatchObject({ state: "ok", supplements_saved: 1 });
    expect(papers[ACS].state).toBe("ok");
    expect(papers[ACS]).not.toHaveProperty("supplements_saved");
    expect(papers[NO_RULE].state).toBe("failed");
    // The batch's list: 失败 with the Markdown's reason where the files said nothing.
    const rows = readFileSync(join(folder, RUN_FOLDER, INDEX_FILE), "utf8").replace(/^﻿/, "").trim().split("\r\n").slice(1)
      .map((row) => row.split(",")).map((cells) => [cells[1], cells[3], cells.at(-2)]);
    // The list keeps each reason's own cause (2026-12-11).
    expect(rows).toEqual([[NO_RULE, "失败", "网站暂未适配（网站暂不支持转换）"], [ACS, "成功", ""], [FILE_ONLY, "成功", ""],
      [NONE, "失败", "网站暂未适配（网站暂不支持转换）"]]);
    // 接着下: the two failed downloaded again; ACS, saved for its Markdown, gets its files (it would never get them).
    const plan = planResume(basename(result.runLog!), { PAPER_SEARCH_RUNLOG_DIR: dirname(result.runLog!) });
    if (typeof plan === "string") throw new Error(plan);
    expect([plan.retry, plan.files].map((list) => list.map((item) => item.doi))).toEqual([[NO_RULE, NONE], [ACS]]);
  });
});
