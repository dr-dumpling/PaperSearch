import { spawnSync } from "child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { pathToFileURL } from "url";
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { textPdf } from "../fixtures/textPdf.js";
import type { SchoolBatchPaper } from "../../src/infrastructure/school/types.js";

// Each download saves into its own <YYYYMMDD-HHmmss>_PaperSearchDownload folder inside the download folder (2026-11-11).
const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const runFolder = (root: string, below = "") =>
  new RegExp("^" + escapeRe(root) + "[\\\\/]\\d{8}-\\d{6}_PaperSearchDownload" + below);

const shellQuote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

describe("School backend serial batch through the CLI", () => {
  let tempDir: string;
  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), "paper-search-school-batch-"));
  });
  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  function run(scenario: string, tool: string, args: Record<string, unknown>, extraEnv: NodeJS.ProcessEnv = {},
    timeoutMs = 150_000) {
    const binDir = join(tempDir, "bin");
    const logPath = join(tempDir, "fake.log");
    const pdfPath = join(tempDir, "fake.pdf");
    const windows = process.platform === "win32";
    const wrapper = join(binDir, windows ? "paper-search-school.cmd" : "paper-search-school");
    const fixture = join(process.cwd(), "tests/fixtures/school/fake/fake-school-mcp.mjs");
    mkdirSync(binDir, { recursive: true });
    writeFileSync(pdfPath, textPdf([["Example article", "https://doi.org/10.1000/one"]]));
    writeFileSync(
      wrapper,
      windows
        ? `@echo off\r\n"${process.execPath}" "${fixture}" --scenario ${scenario} --log "${logPath}" --file "${pdfPath}" %*\r\n`
        : `#!/bin/sh\nexec ${shellQuote(process.execPath)} ${shellQuote(fixture)} --scenario ${scenario} --log ${shellQuote(logPath)} --file ${shellQuote(pdfPath)} "$@"\n`,
    );
    chmodSync(wrapper, 0o755);
    writeFileSync(join(tempDir, "config.json"), JSON.stringify({ PAPER_SEARCH_SCHOOL_EXECUTABLE: wrapper }));
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      PATH: windows ? process.env.PATH : "",
      HOME: tempDir,
      XDG_DATA_HOME: join(tempDir, "xdg"),
      PAPER_SEARCH_CONFIG_FILE: join(tempDir, "config.json"),
      PAPER_SEARCH_HIDE_SETUP_HINT: "1",
      PAPER_SEARCH_SCHOOL_ENABLED: "true",
      ...extraEnv,
    };
    delete env.PAPER_SEARCH_UNPAYWALL_EMAIL;
    delete env.UNPAYWALL_EMAIL;
    delete env.PAPER_SEARCH_SCHOOL_EXECUTABLE;
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "--import", pathToFileURL(join(process.cwd(), "tests/fixtures/school/fake/empty-pmc.mjs")).href,
        "src/cli.ts", "run", tool, "--json-args", JSON.stringify(args)],
      // 150 s: a batch's papers failed for a reason not known go once more at its end (2026-11-22).
      { cwd: process.cwd(), env, encoding: "utf8", timeout: timeoutMs },
    );
    if (!existsSync(logPath)) {
      throw new Error(`Fake school backend did not start (exit ${result.status}): ${result.error || result.stderr || result.stdout}`);
    }
    const events = readFileSync(logPath, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    return { result, events, calls: events.filter((event) => event.event === "call"),
      starts: events.filter((event) => event.event === "start").length };
  }

  it("download_batch sends every item's position and reports the batch end", () => {
    const { result, calls } = run("batch_capable", "download_batch", {
      // The preload gives these synthetic DOIs an empty PMC lookup; the real
      // CLI still executes the full funnel and the fake backend contract.
      items: [
        { source: "no_searcher", paperId: "10.1000/one" },
        { source: "no_searcher", paperId: "10.1000/two" },
      ],
      savePath: join(tempDir, "out"),
      useSciHub: false,
    });
    expect(result.status).toBe(0);
    const data = JSON.parse(result.stdout).data;
    // the fake returns the same PDF twice; only item 1 carries its DOI
    expect(data).toEqual(expect.objectContaining({ status: "partial", total: 2, succeeded: 1, failed: 1 }));
    const downloads = calls.filter((call) => call.tool === "school_download").map((call) => call.arguments);
    // Item two's PDF not its own (原因不明): failed, no retry at the end with 失败后自动重试 off (the default, user 2026-11-24;
    // the retry itself: BatchOtherSchools.test.ts, DownloadBatch.test.ts).
    // Each paper once, in the order the open-access lane missed them (it checks three at once since 2026-11-29).
    expect(downloads.map((args) => args.identifier).sort()).toEqual(["10.1000/one", "10.1000/two"]);
    const oneFirst = downloads[0].identifier === "10.1000/one";
    expect(downloads).toEqual([
      expect.objectContaining({ batch_index: 1, batch_total: 2, batch_done: 0, batch_succeeded: 0 }),
      expect.objectContaining({ batch_index: 2, batch_total: 2, batch_done: 1, batch_succeeded: oneFirst ? 1 : 0 }),
    ]);
    expect(downloads[0].batch_id).toBe(downloads[1].batch_id);
    // The whole batch's end, once, for the finished window (the last paper's own end showed the card twice, Windows
    // 2026-12-10); this backend declares no ``results`` field, so it gets the totals only.
    const progress = calls.filter((call) => call.tool === "school_batch_progress").map((call) => call.arguments);
    expect(progress).toEqual([
      expect.objectContaining({ batch_id: downloads[0].batch_id, total: 2, done: 2, succeeded: 1, failed: 1, finished: true }),
    ]);
    expect(progress[0]).not.toHaveProperty("results");
    // Item two's open-access check may still run when item one's download starts.
    expect(result.stderr).toMatch(/\[批量\] 机构下载( 2\/2|第 2 篇（开放来源还在查）)：10\.1000\/(one|two)/);
  });

  it("keeps one backend through the CLI progress wrapper until the batch ends", () => {
    const { result, calls, starts } = run("batch_browser", "download_batch", {
      items: [
        { source: "no_searcher", paperId: "10.1000/one" },
        { source: "no_searcher", paperId: "10.1000/two" },
      ],
      mode: "entitled_only",
      savePath: join(tempDir, "out"),
      useSciHub: false,
    });
    expect(result.status).toBe(0);
    expect(starts).toBe(1);
    expect(calls.filter((call) => call.tool === "school_download").map((call) => call.arguments.keep_browser))
      .toEqual([true, true, true]);  // item two (原因不明) once more at the end
    expect(calls.at(-1)?.tool).toBe("school_close_batch_browser");
    expect(result.stderr).toContain("[批量] 机构下载 2/2：10.1000/two");
  });

  it.each(["batch_browser", "batch_browser_phase"])(
    "%s: a backend that cannot show both lanes gets no open-access line beside its downloads", (scenario) => {
    const { result, calls, starts } = run(scenario, "download_batch", {
      items: ["one", "two", "three", "four", "five"].map((id) => ({ source: "no_searcher", paperId: `10.1000/${id}` })),
      savePath: join(tempDir, "out"),
      useSciHub: false,
    });
    expect(result.status).toBe(0);
    // No open-access copy: the first item goes to the school at once, and every
    // open-access report then carries the lanes line this backend does not declare.
    const progress = calls.filter((call) => call.tool === "school_batch_progress").map((call) => call.arguments);
    expect(progress.every((args) => args.finished)).toBe(true);
    const downloads = calls.filter((call) => call.tool === "school_download").map((call) => call.arguments);
    // Every paper takes the first one's PDF: 2 to 5 (原因不明) once more at the end, in turn.
    expect(downloads.map((args) => [args.batch_index, args.batch_total])).toEqual(
      [1, 2, 3, 4, 5, 2, 3, 4, 5].map((k) => [k, 5]));
    // Nor the papers' lists, which cost it no backend start of their own.
    expect(calls.some((call) => call.tool === "school_batch_papers")).toBe(false);
    expect(starts).toBe(1);
  }, 180_000);

  it("batch_browser_lanes: open access reports both lanes while the school's downloads run, through their backend", () => {
    // The open-access lane's papers after its first wait until the first download has begun (the fake backend
    // writes this file then): the lane has papers left to report beside it, however slowly the backend starts.
    const { result, events, calls, starts } = run("batch_browser_lanes", "download_batch", {
      items: ["one", "two", "three", "four", "five"].map((id) => ({ source: "no_searcher", paperId: `10.1000/${id}` })),
      savePath: join(tempDir, "out"),
      useSciHub: false,
    }, { PAPER_SEARCH_TEST_PMC_HOLD_UNTIL: join(tempDir, "fake.log.downloading") });
    expect(result.status).toBe(0);
    const progress = calls.filter((call) => call.tool === "school_batch_progress").map((call) => call.arguments);
    const lanes = progress.filter((args) => !args.finished);
    expect(lanes.length).toBeGreaterThan(0);
    expect(lanes.every((args) => /^开放下载 0 篇 · 机构下载 [0-5] 篇$/.test(args.lanes))).toBe(true);
    expect(lanes.map((args) => args.done)).toEqual(lanes.map((args) => args.done).sort((a, b) => a - b));
    // At least one arrived while a download ran (between its call and its end).
    const during = events.some((event, at) => event.event === "call" && event.tool === "school_batch_progress"
      && !event.arguments.finished
      && events.slice(0, at).filter((e) => e.event === "call" && e.tool === "school_download").length
        > events.slice(0, at).filter((e) => e.event === "done").length);
    expect(during).toBe(true);
    const downloads = calls.filter((call) => call.tool === "school_download").map((call) => call.arguments);
    expect(downloads.map((args) => [args.batch_index, args.batch_total, args.keep_browser])).toEqual(
      [1, 2, 3, 4, 5, 2, 3, 4, 5].map((k) => [k, 5, true]));  // 2 to 5 (原因不明) once more at the end
    // The window's lists ride on the same backend: every paper first, then as each ended.
    const papers = calls.filter((call) => call.tool === "school_batch_papers")
      .map((call) => call.arguments as { folder: string; papers: SchoolBatchPaper[] });
    expect(papers[0].papers.map((paper) => paper.index)).toEqual([1, 2, 3, 4, 5]);
    expect(papers[0].folder).toMatch(runFolder(join(tempDir, "out"), "$"));
    const ended = new Map(papers.flatMap((args) => args.papers).map((paper) => [paper.index, paper]));
    // Each as the batch ended it (the fake gives every paper the first one's PDF). The batch tells
    // its totals and where each paper's result is, not every paper (2026-11-17).
    const data = JSON.parse(result.stdout).data as { succeeded: number; index?: string; items?: unknown };
    expect(data.items).toBeUndefined();
    expect(existsSync(data.index ?? "")).toBe(true);
    expect([...ended.keys()].sort()).toEqual([1, 2, 3, 4, 5]);
    expect([...ended.values()].filter((paper) => paper.state === "ok").length).toBe(data.succeeded);
    expect(data.succeeded).toBeGreaterThan(0);
    for (const paper of ended.values()) {
      if (paper.state === "ok") expect(paper).toMatchObject({ via: "机构下载", path: expect.any(String) });
      else expect(paper.reason).toBeTruthy();
    }
    // One backend for the downloads and the reports beside them.
    expect(starts).toBe(1);
  }, 180_000);

  it("a publisher's maintenance page: the paper again after 15 s, then once more at the batch's end, its reason kept", () => {
    // IEEE Xplore's "temporarily unavailable" page (Windows, 2026-12-08; record 535). The fake backend serves /one's
    // PDF from its third try on, /two never. 失败后自动重试 on (the fake's switch state).
    const { result, calls } = run("batch_browser_site_down", "download_batch", {
      items: [
        { source: "no_searcher", paperId: "10.1000/one" },
        { source: "no_searcher", paperId: "10.1000/two" },
      ],
      savePath: join(tempDir, "out"),
      useSciHub: false,
    }, {}, 240_000);  // three 15 s waits besides the batch's own time (97 s on the Mac)
    expect(result.status).toBe(0);
    const data = JSON.parse(result.stdout).data;
    expect(data).toEqual(expect.objectContaining({ total: 2, succeeded: 1, failed: 1 }));
    // Each: a try, the try after 15 s; at the end /one once (its PDF), /two once and again after 15 s.
    const downloads = calls.filter((call) => call.tool === "school_download").map((call) => call.arguments.identifier);
    expect(downloads.filter((id) => id === "10.1000/one")).toHaveLength(3);
    expect(downloads.filter((id) => id === "10.1000/two")).toHaveLength(4);
    const lines = result.stderr.split("\n");
    expect(lines.filter((line) => line.includes("[批量] 出版社网站暂时停止服务（它自己的维护或故障页面）：15 秒后重下这一篇")))
      .toHaveLength(3);
    expect(result.stderr).toContain("[批量] 出版社暂时停止服务的 2 篇再试一次");
    // /two ends on the publisher's outage, as the backend said it (出版社网站出错, an outside cause), not as 原因不明.
    expect(data.failureClasses).toEqual({ external: 1 });
    // The list's rows by the items' order (these synthetic DOIs have no metadata, their doi cells empty).
    const rows = readFileSync(data.index, "utf8").split("\r\n");
    expect(rows[1]).toMatch(/^1,.*,成功,/);
    // The merged wording, its own cause after it (2026-12-11).
    expect(rows[2]).toMatch(/^2,.*,失败,.*,网站出错（出版社网站出错）,/);
  });

  it("a backend without batch support gets the plain contract", () => {
    const { result, calls } = run("success", "download_with_fallback", {
      source: "no_searcher",
      paperId: "10.1000/one",
      savePath: join(tempDir, "out"),
      useSciHub: false,
      batch: { id: "b", index: 1, total: 1 },
    });
    expect(result.status).toBe(0);
    const download = calls.find((call) => call.tool === "school_download");
    expect(Object.keys(download.arguments).filter((key) => key.startsWith("batch_"))).toEqual([]);
    expect(calls.some((call) => call.tool === "school_batch_progress")).toBe(false);
  });
});
