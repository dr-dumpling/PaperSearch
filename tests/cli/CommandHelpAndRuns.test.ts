import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { renderDoctorTextReport } from "../../src/management/reports/index.js";

function cli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [join(process.cwd(), "node_modules/tsx/dist/cli.mjs"), "src/cli.ts", ...args], {
    cwd: process.cwd(), encoding: "utf8", env: { ...process.env, PAPER_SEARCH_HIDE_SETUP_HINT: "1", ...env },
  });
}

// User 2026-12-07: one command's own help, with the parameters of the tool it calls.
describe("one command's help", () => {
  it("shows that command's forms and its tool's parameters, not the whole usage", () => {
    const search = cli(["search", "--help"]).stdout;
    expect(search).toContain("paper-search search <query>");
    expect(search).toContain("Parameters (tool search_papers");
    expect(search).toContain("--max-results");
    expect(search).not.toContain("paper-search journal-metrics");
    expect(cli(["help", "download"]).stdout).toContain("Parameters (tool download_paper");
    const tool = cli(["run", "search_pubmed", "--help"]).stdout;
    expect(tool).toContain("Parameters of search_pubmed");
    expect(tool).toMatch(/\n {2}query \(/);
    expect(cli(["runs", "--help"]).stdout).toContain("paper-search runs show <run id|latest>");
  });

  it("lists the flags `cnki search` takes, and refuses one it does not by name (2026-12-09: --year-from was ignored)", () => {
    const help = cli(["cnki", "search", "--help"]).stdout;
    expect(help).toContain('--where (repeated, each "[AND|OR|NOT ]FIELD=value[|value…]")');
    expect(help).toMatch(/\n {2}--from \(number\)/);
    expect(help).toMatch(/\n {2}--to \(number\)/);
    expect(help).not.toMatch(/--year-from|--year-to|--conditions/);
    const wrong = cli(["cnki", "search", "骨关节炎", "--year-from", "2020", "--year-to=2024"]);
    expect(wrong.status).not.toBe(0);
    expect(JSON.parse(wrong.stdout).error).toMatchObject({ code: "UNKNOWN_FLAG" });
    expect(wrong.stderr).toContain("Unknown flags for cnki search: --year-from, --year-to.");
    // Every flag the help lists is one the command takes.
    const listed = [...help.matchAll(/\n {2}(--[a-z-]+)/g)].map((match) => match[1]);
    expect(listed.length).toBeGreaterThan(5);
    for (const flag of listed) expect(wrong.stderr).toContain(flag);
    expect(cli(["cnki", "download", "cnki:x", "--title", "t", "--folder", "a"]).stderr).toContain("Unknown flag for cnki download: --folder.");
  });

  it("falls back to the whole usage for a command it does not know", () => {
    expect(cli(["no-such-command", "--help"]).stdout).toContain("Global flags:");
  });
});

// User 2026-12-07: a long batch could only be waited out; timing a download took a separate script.
describe("run records", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "paper-search-runs-"));
    const write = (id: string, run: object, items: object[], timeline = "") => {
      mkdirSync(join(root, id));
      writeFileSync(join(root, id, "run.json"), JSON.stringify({ schema: 1, runId: id, ...run }));
      writeFileSync(join(root, id, "items.jsonl"), items.map((item) => JSON.stringify(item)).join("\n"));
      if (timeline) writeFileSync(join(root, id, "timeline.log"), timeline);
    };
    write("20261207-100000-aaaaaa", { kind: "download", total: 1, startedAt: "2026-12-07T02:00:00.000Z", endedAt: "2026-12-07T02:01:30.000Z",
      succeeded: 0, failed: 1, savePath: "/tmp/x" }, [{ index: 1, doi: "10.1000/a", status: "error", durationMs: 90000, stages: [
        { stage: "unpaywall", status: "skipped", durationMs: 1200 },
        { stage: "entitled_access", status: "error", message: "login_timeout: 等你登录超时", durationMs: 85000 }] }]);
    write("20261207-090000-cccccc", { kind: "download", total: 1, startedAt: "2026-12-07T01:00:00.000Z", endedAt: "2026-12-07T01:00:25.000Z",
      succeeded: 0, failed: 1, savePath: "/tmp/y" }, [{ index: 1, doi: "10.3929/ethz-c-1", status: "error", durationMs: 20700, stages: [
        { stage: "unpaywall", status: "skipped", message: "No OA PDF URL found or email not configured.", durationMs: 1200 },
        { stage: "doi_landing", status: "error", message: "www.research-collection.ethz.ch: PDF download request failed with HTTP 500.", durationMs: 7000 },
        { stage: "scihub", status: "skipped", message: "Sci-Hub fallback disabled by useSciHub=false.", durationMs: 1 },
        { stage: "preprint", status: "error", message: "timeout of 10000ms exceeded", durationMs: 10000 }] }]);
    write("20261207-110000-bbbbbb", { kind: "batch", total: 3, startedAt: "2026-12-07T03:00:00.000Z", pid: process.pid },
      [{ index: 1, doi: "10.1000/b", status: "ok", durationMs: 30000, stages: [{ stage: "repositories", status: "ok", durationMs: 2000 }] }],
      "2026-12-07 11:00:01 #2 10.1000/c unpaywall skipped 1.0s\n");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("lists the runs newest first and tells one still going", () => {
    const out = JSON.parse(cli(["runs"], { PAPER_SEARCH_RUNLOG_DIR: root }).stdout);
    expect(out.runs.map((run: any) => [run.runId, run.running, run.done, run.total])).toEqual([
      ["20261207-110000-bbbbbb", true, 1, 3], ["20261207-100000-aaaaaa", false, 1, 1], ["20261207-090000-cccccc", false, 1, 1]]);
  });

  it("shows a run paper by paper, each stage's result and time, and the latest steps of one going", () => {
    const failed = JSON.parse(cli(["runs", "show", "20261207-100000-aaaaaa"], { PAPER_SEARCH_RUNLOG_DIR: root }).stdout).run;
    expect(failed.items[0]).toEqual(expect.objectContaining({ doi: "10.1000/a", status: "error", seconds: 90 }));
    expect(failed.items[0].stages[1]).toEqual({ stage: "entitled_access", status: "error", seconds: 85, message: "login_timeout: 等你登录超时" });
    const text = cli(["runs", "show", "20261207-100000-aaaaaa", "--format", "text"], { PAPER_SEARCH_RUNLOG_DIR: root }).stdout;
    expect(text).toContain("（最慢：entitled_access 1 分 25 秒）");
    expect(text).toContain("entitled_access error：login_timeout: 等你登录超时");
    const going = cli(["runs", "show", "latest", "--format", "text"], { PAPER_SEARCH_RUNLOG_DIR: root }).stdout;
    expect(going).toContain("进行中，已完成 1/3");
    expect(going).toContain("#2 10.1000/c unpaywall skipped");
    expect(cli(["runs", "show", "nothing"], { PAPER_SEARCH_RUNLOG_DIR: root }).status).not.toBe(0);
  });

  it("shows every step that failed, not only the last (2026-12-09: ETH's HTTP 500 was hidden behind the preprint's timeout)", () => {
    const text = cli(["runs", "show", "20261207-090000-cccccc", "--format", "text"], { PAPER_SEARCH_RUNLOG_DIR: root }).stdout;
    expect(text.trimEnd().split("\n").slice(2)).toEqual([
      "#1 10.3929/ethz-c-1  error  20.7 秒  （最慢：preprint 10 秒）",
      "    doi_landing error：www.research-collection.ethz.ch: PDF download request failed with HTTP 500.",
      "    preprint error：timeout of 10000ms exceeded",
    ]);
  });
});

describe("doctor in a source checkout", () => {
  it("says it is the development version and which switches were turned on by hand", () => {
    const base = { config: { path: "/c", configured: 0, missing: [], entries: [] }, capabilityProfile: { entries: [] } as never, platformStatus: {} };
    expect(renderDoctorTextReport({ ...base, sourceCheckout: { path: "/repo", on: [] } }))
      .toContain("开发版（从源码目录运行：/repo）：默认不自动更新 Skill 和桌面扩展、不提示新版本");
    expect(renderDoctorTextReport({ ...base, sourceCheckout: { path: "/repo", on: ["PAPER_SEARCH_UPDATE_NOTIFY"] } }))
      .toContain("；已手动打开 PAPER_SEARCH_UPDATE_NOTIFY");
    expect(renderDoctorTextReport(base)).not.toContain("开发版");
  });

  it("says when the shell's environment wins over a value saved in the settings window (settings audit, 2026-12-11)", () => {
    const report = { config: { path: "/c", configured: 1, missing: [], environmentOverrides: ["DEFAULT_DOWNLOAD_PATH"],
      entries: [{ key: "DEFAULT_DOWNLOAD_PATH", configured: true, source: "environment", value: "/fro...hell", savedButOverridden: "/fro...ndow" }] },
    capabilityProfile: { entries: [] } as never, platformStatus: {} };
    const text = renderDoctorTextReport(report);
    expect(text).toContain("The shell environment sets DEFAULT_DOWNLOAD_PATH, over the value saved in the config file");
    expect(text).toContain("- DEFAULT_DOWNLOAD_PATH: /fro...hell (environment, over the saved /fro...ndow)");
  });
});
