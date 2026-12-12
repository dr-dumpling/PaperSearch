import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { updateSourceOf } from "../../src/management/updates/selfUpdate.js";

// The registry's check: an install from npm. The private install (its package.json names its repository) checks
// GitHub instead, tested in tests/services/SelfUpdate.test.ts.
const fromNpm = updateSourceOf(JSON.parse(readFileSync("package.json", "utf8"))).kind === "npm";

describe("CLI update notices", () => {
  let root: string;
  let guard: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "papersearch-update-cli-"));
    const data = join(root, "data/paper-search-cli");
    mkdirSync(data, { recursive: true });
    const now = Date.now();
    writeFileSync(join(data, "update-check.json"), JSON.stringify({
      schemaVersion: 1, checkedAt: now, latest: "99.0.0", latestCheckedAt: now,
    }));
    guard = join(root, "transport.cjs");
    writeFileSync(guard, 'globalThis.fetch = async () => { console.error("UNEXPECTED_NETWORK"); throw new Error("blocked in test"); };');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function cli(args: string[], env: Record<string, string | undefined> = {}) {
    return spawnSync(process.execPath, ["--require", guard, "--import", "tsx", "src/cli.ts", ...args], {
      env: { ...process.env, HOME: root, XDG_DATA_HOME: join(root, "data"), XDG_CONFIG_HOME: join(root, "config"),
        PAPER_SEARCH_CONFIG_FILE: join(root, "config.json"), PAPER_SEARCH_SKILL_AUTO_UPDATE: "false",
        PAPER_SEARCH_HIDE_SETUP_HINT: "1", PAPER_SEARCH_UPDATE_NOTIFY: "true", CI: "", ...env },
      encoding: "utf8", timeout: 10000,
    });
  }

  it("prints a cached reminder once a day without changing JSON or exit status", () => {
    // Once a day (user, 2026-11-16): the day's first command has it, the next ones not.
    const reminders = [["tools"], ["tools"], ["not-a-command"]].map((args) => {
      const result = cli(args);
      expect(result.status).toBe(args[0] === "tools" ? 0 : 1);
      expect(JSON.parse(result.stdout).ok).toBe(args[0] === "tools");
      expect(result.stderr).not.toContain("UNEXPECTED_NETWORK");
      return (result.stderr.match(/PaperSearch update available: \S+ → 99\.0\.0/g) ?? []).length;
    });
    expect(reminders).toEqual([1, 0, 0]);
  });

  it("honors the switch, CI and informational-command exemptions", () => {
    for (const [args, env] of [
      [["tools"], { PAPER_SEARCH_UPDATE_NOTIFY: "false" }],
      [["tools"], { CI: "true" }],
      [["--help"], {}], [["--version"], {}], [["config", "keys"], {}],
    ] as [string[], Record<string, string>][]) {
      const result = cli(args, env);
      expect(result.status).toBe(0);
      expect(result.stderr).not.toContain("PaperSearch update available:");
      expect(result.stderr).not.toContain("UNEXPECTED_NETWORK");
    }
    writeFileSync(join(root, "config.json"), JSON.stringify({ PAPER_SEARCH_UPDATE_NOTIFY: "false" }));
    expect(cli(["tools"], { PAPER_SEARCH_UPDATE_NOTIFY: undefined }).stderr).not.toContain("PaperSearch update available:");
  });

  (fromNpm ? it : it.skip)("checks explicitly even with automatic checks disabled and reports bounded failure", () => {
    writeFileSync(guard, `globalThis.fetch = async () => new Response(JSON.stringify({
      name: "papersearch", version: "99.0.0", dist: {tarball: "https://registry.npmjs.org/papersearch/-/papersearch-99.0.0.tgz"}
    }));`);
    const success = cli(["update", "check"], { PAPER_SEARCH_UPDATE_NOTIFY: "false" });
    expect(success.status).toBe(0);
    expect(JSON.parse(success.stdout)).toEqual(expect.objectContaining({ ok: true, latestVersion: "99.0.0", updateAvailable: true }));
    expect(success.stderr).not.toContain("PaperSearch update available:");
    writeFileSync(guard, 'globalThis.fetch = async () => { throw new Error("private proxy credentials"); };');
    const failure = cli(["update", "check"]);
    expect(failure.status).toBe(1);
    expect(JSON.parse(failure.stdout)).toEqual(expect.objectContaining({ ok: false, status: "unavailable", latestVersion: null }));
    expect(failure.stdout + failure.stderr).not.toContain("private proxy credentials");
  });

  // A range with no release in it (a test build's version, user 2026-12-12): said as an ok result, not an error.
  it("says there are no release notes in a range that holds none", () => {
    writeFileSync(guard, 'globalThis.fetch = async () => { throw new Error("offline"); };');
    const json = cli(["update", "notes", "--since", "99.0.0-test1"]);
    expect(json.status).toBe(0);
    const said = JSON.parse(json.stdout);
    expect(said).toEqual(expect.objectContaining({ ok: true, changes: [] }));
    expect(said.message).toBe("99.0.0 之后没有版本说明。");
    const english = cli(["update", "notes", "--since", "99.0.0", "--lang", "en", "--format", "text"]);
    expect(english.status).toBe(0);
    expect(english.stdout.trim()).toBe("No release notes after 99.0.0.");
    // A version asked for by itself without its sentence is still an error.
    expect(cli(["update", "notes", "1.2.3"]).status).toBe(1);
  });

  // Arguments over a cap (user, 2026-12-12): the CLI's error shape, in words, not zod's list of issues.
  it("reports a maxResults over the cap and a malformed date window as invalid arguments", () => {
    for (const args of [["search", "knee", "--max-results", "150"], ["search", "knee", "--from", "2026-13-01"]]) {
      const result = cli(args);
      expect(result.status).toBe(1);
      const error = JSON.parse(result.stdout).error;
      expect(error).toEqual(expect.objectContaining({ name: "ToolArgumentError", code: "INVALID_ARGUMENTS" }));
      expect(error.message).not.toContain("too_big");
      expect(result.stderr).toContain(args[2] === "--max-results"
        ? "maxResults 150 is over the limit: each source returns at most 100 papers per search. Narrow the search: a shorter date window (--from/--to) or a more specific query."
        : "from: must be a day written YYYY-MM-DD");
    }
  });

  // paper-search update notes (user, 2026-12-01): each version's one sentence, as npm's answer carries them.
  (fromNpm ? it : it.skip)("lists what each version changed from npm's answer, and the installed one's without it", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
    const said = (v: string) => ({ zh: `本版 ${v} 新增一项。`, "zh-Hant": `本版 ${v} 新增一項。`, en: `This release ${v} adds one thing.` });
    writeFileSync(guard, `globalThis.fetch = async () => new Response(JSON.stringify({
      name: "papersearch", version: "99.0.0", dist: {tarball: "https://registry.npmjs.org/papersearch/-/papersearch-99.0.0.tgz"},
      paperSearch: {releaseSummaries: ${JSON.stringify({ "99.0.0": said("99.0.0"), "98.0.0": said("98.0.0") })}}
    }));`);
    const listed = cli(["update", "notes"]);
    expect(listed.status).toBe(0);
    expect(JSON.parse(listed.stdout)).toEqual(expect.objectContaining({ ok: true, current: pkg.version, latest: "99.0.0",
      changes: [{ version: "99.0.0", ...said("99.0.0") }, { version: "98.0.0", ...said("98.0.0") }],
      releaseNotesUrl: "https://github.com/dr-dumpling/PaperSearch/releases" }));
    const english = cli(["update", "notes", "--since", "98.0.0", "--lang", "en", "--format", "text"]);
    expect(english.stdout.trim()).toBe("99.0.0: This release 99.0.0 adds one thing.\nFull notes: https://github.com/dr-dumpling/PaperSearch/releases");
    const missing = cli(["update", "notes", "1.2.3"]);
    expect(missing.status).toBe(1);
    expect(JSON.parse(missing.stdout)).toEqual(expect.objectContaining({ ok: false, code: "release_summary_missing" }));
    // npm not answering: the installed package's own sentence, said as such.
    writeFileSync(guard, 'globalThis.fetch = async () => { throw new Error("offline"); };');
    const offline = cli(["update", "notes", "--format", "text"]);
    expect(offline.status).toBe(0);
    expect(offline.stdout.split("\n")[0]).toMatch(new RegExp(`^${pkg.version.replace(/\./g, "\\.")}：本版`));
    expect(cli(["update", "notes", "--lang", "de"]).status).toBe(1);
  });
});
