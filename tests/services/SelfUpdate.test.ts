import { describe, expect, it } from "@jest/globals";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkSelf, compareVersions, globalPrefixOf, installedCopies, installSelf, npmCommand, updateSourceOf } from "../../src/management/updates/selfUpdate.js";
import { findSystemNode, installedWithWorkBuddyNode, WORKBUDDY_NODE_NOTE, workBuddyNpm } from "../../src/management/workbuddy.js";
import { renderDoctorTextReport } from "../../src/management/reports/index.js";

// The settings window's 更新 (user, 2026-11-21: one version, one button).
describe("PaperSearch's own update", () => {
  it("installs from npmmirror when it answers faster, from npm's registry when that fails, and from the user's own", async () => {
    const npm = ["node", "npm-cli.js"];
    const checked = { ok: true as const, source: "npm" as const, current: "0.7.2", latest: "0.7.3", update: true, releaseNotesUrl: "" };
    const probe = async (url: string) => (url.startsWith("https://registry.npmmirror.com") ? 1_000_000 : 1_000);
    const argv = (...registry: string[]) => [...npm, "install", "-g", "--no-audit", "--no-fund", ...registry, "papersearch@0.7.3"];
    let runs: string[][] = [];
    const failingFirst = (stderr: string) => (command: string[]) => { runs.push(command); return { status: runs.length === 1 ? 1 : 0, stderr }; };
    expect(await installSelf(checked, { source: { kind: "npm" }, npm, env: {}, userRegistry: "", probe, run: failingFirst("npm ERR! code ETIMEDOUT") }))
      .toMatchObject({ ok: true });
    expect(runs).toEqual([argv("--registry=https://registry.npmmirror.com"), argv()]);
    // Permissions: the other registry would not help.
    runs = [];
    expect(await installSelf(checked, { source: { kind: "npm" }, npm, env: {}, userRegistry: "", probe, run: failingFirst("npm ERR! code EACCES") }))
      .toMatchObject({ ok: false, code: "npm_permission_denied" });
    expect(runs).toHaveLength(1);
    runs = [];
    await installSelf(checked, { source: { kind: "npm" }, npm, env: {}, userRegistry: "https://npm.corp.example", probe,
      run: (command) => { runs.push(command); return { status: 0, stderr: "" }; } });
    expect(runs).toEqual([argv()]);
    runs = [];
    await installSelf(checked, { source: { kind: "npm" }, npm, env: { PAPER_SEARCH_MIRROR: "official" }, userRegistry: "", probe,
      run: (command) => { runs.push(command); return { status: 0, stderr: "" }; } });
    expect(runs).toEqual([argv()]);
  });

  it("updates from where its package says: the private install from its repository, any other from npm", () => {
    expect(updateSourceOf({ paperSearch: { updateFrom: "github:dr-dumpling/PaperSearch-Private#main" } }))
      .toEqual({ kind: "github", owner: "dr-dumpling", repo: "PaperSearch-Private", branch: "main" });
    expect(updateSourceOf({ paperSearch: { updateFrom: "github:o/r" } })).toEqual({ kind: "github", owner: "o", repo: "r", branch: "main" });
    expect(updateSourceOf({ paperSearch: { proFeatures: true } })).toEqual({ kind: "npm" });
    expect(updateSourceOf({ paperSearch: { updateFrom: "https://example.com/x.tgz" } })).toEqual({ kind: "npm" });
    expect(updateSourceOf(undefined)).toEqual({ kind: "npm" });
  });

  it("orders versions as releases go, previews numbered", () => {
    expect(compareVersions("0.7.2-preview.10", "0.7.2-preview.9")).toBe(1);
    expect(compareVersions("0.7.2", "0.7.2-preview.4")).toBe(1);
    expect(compareVersions("0.7.2-preview.4", "0.7.3")).toBe(-1);
    expect(compareVersions("0.7.2-preview.4", "0.7.2-preview.4")).toBe(0);
    expect(compareVersions("0.10.0", "0.9.9")).toBe(1);
    expect(compareVersions("latest", "0.7.2")).toBeUndefined();
  });

  it("checks npm's stable release for a public install", async () => {
    const result = await checkSelf({ current: "0.7.2", source: { kind: "npm" }, queryNpm: async () => "0.7.3" });
    expect(result).toMatchObject({ ok: true, source: "npm", latest: "0.7.3", update: true });
    expect(await checkSelf({ current: "0.7.3", source: { kind: "npm" }, queryNpm: async () => "0.7.3" }))
      .toMatchObject({ ok: true, update: false });
    expect(await checkSelf({ current: "0.7.3", source: { kind: "npm" }, queryNpm: async () => { throw new Error("down"); } }))
      .toMatchObject({ ok: false, code: "update_check_failed" });
  });

  it("reads the private repository's package.json with the computer's GitHub login, and asks for one without it", async () => {
    const source = { kind: "github" as const, owner: "o", repo: "r", branch: "main" };
    const asked: Array<{ url: string; auth?: string }> = [];
    const get = (async (url: string, config: { headers: Record<string, string> }) => {
      asked.push({ url, auth: config.headers.Authorization });
      return { data: JSON.stringify({ version: "0.7.2-preview.5" }) };
    }) as never;
    const result = await checkSelf({ current: "0.7.2-preview.4", source, env: { GH_TOKEN: "t0ken" }, get, queryNpm: async () => "0.7.1" });
    expect(result).toMatchObject({ ok: true, source: "github", latest: "0.7.2-preview.5", update: true,
      releaseNotesUrl: "https://github.com/dr-dumpling/PaperSearch/releases" });
    expect(asked).toEqual([{ url: "https://api.github.com/repos/o/r/contents/package.json?ref=main", auth: "Bearer t0ken" }]);
    // No login: gh is looked for too; with none found (an empty PATH, no gh in its usual places) the answer says so.
    const none = await checkSelf({ current: "0.7.2-preview.4", source, env: { PATH: "" }, get });
    if (!none.ok) expect(none.code).toMatch(/^github_login_(required|unreadable)$/);
    // None at all: sign in. One gh has but cannot read here (macOS over SSH, the keychain shut; user 2026-11-21:
    // "我已经login了，还要我再login"): not to sign in again, but to do it on the computer itself.
    expect(await checkSelf({ current: "0.7.2-preview.4", source, githubToken: "", ghStatus: () => "You are not logged into any GitHub hosts.", get }))
      .toEqual({ ok: false, source: "github", current: "0.7.2-preview.4", code: "github_login_required", message: "请先在终端运行 gh auth login 登录 GitHub" });
    const shut = "github.com\n  X Timeout trying to log in to github.com account someone (default)\n  - Active account: true";
    expect(await checkSelf({ current: "0.7.2-preview.4", source, githubToken: "", ghStatus: () => shut, get }))
      .toEqual({ ok: false, source: "github", current: "0.7.2-preview.4", code: "github_login_unreadable",
        message: "读不到 GitHub 登录（远程连接读不到），请在这台电脑上直接操作" });
    expect(await installSelf({ ok: true, source: "github", current: "0.7.2-preview.4", latest: "0.7.2-preview.5", update: true, releaseNotesUrl: "" },
      { source, githubToken: "", ghStatus: () => shut, run: () => { throw new Error("no install"); } }))
      .toMatchObject({ ok: false, code: "github_login_unreadable" });
  });

  // A private install's newest version (2026-12-12: `update check` said 0.9.1, its repository's package.json, with 0.9.3
  // released): the newest release, npm's or the repository's; what it updates to is the repository's.
  it("gives a private install the newest release beside its repository's version, and a test build as newer", async () => {
    const source = { kind: "github" as const, owner: "o", repo: "r", branch: "main" };
    const repoAt = (version: string) => (async () => ({ data: JSON.stringify({ version }) })) as never;
    const npm = async () => "0.9.3";
    expect(await checkSelf({ current: "0.9.4-mac54", source, githubToken: "t", get: repoAt("0.9.1"), queryNpm: npm }))
      .toMatchObject({ ok: true, latest: "0.9.3", update: false, status: "newer_than_registry" });
    const behind = await checkSelf({ current: "0.9.2", source, githubToken: "t", get: repoAt("0.9.1"), queryNpm: npm });
    expect(behind).toMatchObject({ ok: true, latest: "0.9.3", offered: "0.9.1", update: false, status: "update_available" });
    expect((behind as { message?: string }).message).toBe("最新版本还没有推送到这个安装更新所用的仓库，推送后才能更新");
    expect(await checkSelf({ current: "0.9.3", source, githubToken: "t", get: repoAt("0.9.4-preview.1"), queryNpm: npm }))
      .toMatchObject({ ok: true, latest: "0.9.4-preview.1", update: true, status: "update_available" });
    expect(await checkSelf({ current: "0.9.0", source, githubToken: "t", get: repoAt("0.9.1"), queryNpm: async () => { throw new Error("down"); } }))
      .toMatchObject({ ok: true, latest: "0.9.1", update: true, status: "update_available" });
    expect(await checkSelf({ current: "0.9.4-mac54", source: { kind: "npm" }, queryNpm: npm }))
      .toMatchObject({ ok: true, latest: "0.9.3", update: false, status: "newer_than_registry" });
  });

  it("installs with the npm beside node: npm's release by its version, the repository's tarball as a file", async () => {
    const runs: string[][] = [];
    const run = (argv: string[]) => { runs.push(argv); return { status: 0, stderr: "" }; };
    const npm = ["node", "npm-cli.js"];
    expect(await installSelf({ ok: true, source: "npm", current: "0.7.2", latest: "0.7.3", update: true, releaseNotesUrl: "" },
      { source: { kind: "npm" }, npm, run })).toEqual({ ok: true, from: "0.7.2", to: "0.7.3" });
    expect(runs[0]).toEqual(["node", "npm-cli.js", "install", "-g", "--no-audit", "--no-fund", "papersearch@0.7.3"]);
    let kept = "";
    const get = (async () => ({ data: new TextEncoder().encode("tarball").buffer })) as never;
    const github = { kind: "github" as const, owner: "o", repo: "r", branch: "main" };
    const result = await installSelf({ ok: true, source: "github", current: "0.7.2-preview.4", latest: "0.7.2-preview.5", update: true, releaseNotesUrl: "" },
      { source: github, env: { GH_TOKEN: "t" }, npm, get, run: (argv) => { kept = argv.at(-1)!; return { status: 0, stderr: "" }; } });
    expect(result).toEqual({ ok: true, from: "0.7.2-preview.4", to: "0.7.2-preview.5" });
    expect(kept).toMatch(/papersearch-0\.7\.2-preview\.5\.tgz$/);
    expect(existsSync(kept)).toBe(false);  // the file gone once installed
    expect(await installSelf({ ok: true, source: "npm", current: "0.7.2", latest: "0.7.3", update: true, releaseNotesUrl: "" },
      { source: { kind: "npm" }, npm, run: () => ({ status: 243, stderr: "npm ERR! code EACCES" }) }))
      .toMatchObject({ ok: false, code: "npm_permission_denied" });
  });

  it("updates the copy that runs, where it is installed: not a second one beside another node (two on one Mac)", async () => {
    const root = mkdtempSync(join(tmpdir(), "ps-prefix-"));
    try {
      // Homebrew's or fnm's layout: <prefix>/lib/node_modules/papersearch, its command in <prefix>/bin.
      mkdirSync(join(root, "lib", "node_modules", "papersearch"), { recursive: true });
      mkdirSync(join(root, "bin"));
      writeFileSync(join(root, "bin", "paper-search"), "");
      expect(globalPrefixOf(join(root, "lib", "node_modules", "papersearch"), "darwin")).toBe(root);
      // Windows: <prefix>\node_modules\papersearch beside <prefix>\paper-search.cmd.
      mkdirSync(join(root, "win", "node_modules", "papersearch"), { recursive: true });
      writeFileSync(join(root, "win", "paper-search.cmd"), "");
      expect(globalPrefixOf(join(root, "win", "node_modules", "papersearch"), "win32")).toBe(join(root, "win"));
      // A checkout, or a project's own node_modules: no prefix, npm's own place as before.
      expect(globalPrefixOf(root, "darwin")).toBe("");
      mkdirSync(join(root, "project", "node_modules", "papersearch"), { recursive: true });
      expect(globalPrefixOf(join(root, "project", "node_modules", "papersearch"), "darwin")).toBe("");
      const runs: string[][] = [];
      await installSelf({ ok: true, source: "npm", current: "0.7.2", latest: "0.7.3", update: true, releaseNotesUrl: "" },
        { source: { kind: "npm" }, npm: ["node", "npm-cli.js"], prefix: root, run: (argv) => { runs.push(argv); return { status: 0, stderr: "" }; } });
      expect(runs[0]).toEqual(["node", "npm-cli.js", "install", "-g", "--prefix", root, "--no-audit", "--no-fund", "papersearch@0.7.3"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("finds each PaperSearch copy on the PATH once, and doctor says when there is more than one", () => {
    const root = mkdtempSync(join(tmpdir(), "ps-copies-"));
    try {
      const copy = (prefix: string, version: string) => {
        const pkg = join(root, prefix, "lib", "node_modules", "papersearch");
        mkdirSync(join(pkg, "dist"), { recursive: true });
        writeFileSync(join(pkg, "package.json"), JSON.stringify({ name: "papersearch", version, bin: { "paper-search": "dist/cli.js" } }));
        writeFileSync(join(pkg, "dist", "cli.js"), "");
        mkdirSync(join(root, prefix, "bin"));
        symlinkSync(join(pkg, "dist", "cli.js"), join(root, prefix, "bin", "paper-search"));
      };
      copy("fnm", "0.7.1-preview.1");
      copy("brew", "0.7.2-preview.5");
      // fnm's shell links to its node's bin: the same copy found twice counts once.
      symlinkSync(join(root, "fnm", "bin"), join(root, "shell-bin"));
      // Another program's paper-search is not PaperSearch.
      mkdirSync(join(root, "other", "bin"), { recursive: true });
      writeFileSync(join(root, "other", "bin", "paper-search"), "");
      const path = [join(root, "shell-bin"), join(root, "fnm", "bin"), join(root, "other", "bin"), join(root, "brew", "bin")].join(":");
      const copies = installedCopies(path, "darwin");
      const real = (prefix: string) => realpathSync(join(root, prefix, "lib", "node_modules", "papersearch"));
      expect(copies).toEqual([{ command: join(root, "shell-bin", "paper-search"), version: "0.7.1-preview.1", root: real("fnm") },
        { command: join(root, "brew", "bin", "paper-search"), version: "0.7.2-preview.5", root: real("brew") }]);
      const text = renderDoctorTextReport({ config: { path: "/c", configured: 0, missing: [], entries: [] },
        capabilityProfile: { entries: [] } as never, platformStatus: {}, copies });
      expect(text).toContain("PaperSearch copies on the PATH: 2");
      expect(text).toContain(`0.7.1-preview.1  ${real("fnm")}`);
      expect(renderDoctorTextReport({ config: { path: "/c", configured: 0, missing: [], entries: [] },
        capabilityProfile: { entries: [] } as never, platformStatus: {}, copies: copies.slice(1) })).not.toContain("copies on the PATH");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Moving out of WorkBuddy's Node.js (2026-12-08): WorkBuddy's npm, and another Node.js 22 or newer on the computer.
  it("finds WorkBuddy's npm and a system Node.js that is not WorkBuddy's", () => {
    expect(workBuddyNpm("/Users/a/.workbuddy/binaries/node/versions/22.23.4-6/lib/node_modules/papersearch", "darwin"))
      .toBe("/Users/a/.workbuddy/binaries/node/versions/22.23.4-6/bin/npm");
    expect(workBuddyNpm("C:\\Users\\a\\.workbuddy\\binaries\\node\\versions\\22.23.4-6\\node_modules\\papersearch", "win32"))
      .toBe("C:\\Users\\a\\.workbuddy\\binaries\\node\\versions\\22.23.4-6\\npm.cmd");
    expect(workBuddyNpm("/opt/homebrew/lib/node_modules/papersearch", "darwin")).toBe("");
    const files = new Set(["/Users/a/.workbuddy/binaries/node/versions/22.23.4-6/bin/node",
      "/Users/a/.workbuddy/binaries/node/versions/22.23.4-6/bin/npm", "/usr/local/bin/node", "/usr/local/bin/npm",
      "/opt/homebrew/bin/node", "/opt/homebrew/bin/npm"]);
    const versions: Record<string, string> = { "/usr/local/bin/node": "v20.11.0", "/opt/homebrew/bin/node": "v24.1.0" };
    const env = { PATH: "/Users/a/.workbuddy/binaries/node/versions/22.23.4-6/bin:/usr/local/bin:/usr/bin" };
    expect(findSystemNode({ env, platform: "darwin", home: "/Users/a", exists: (p) => files.has(p), version: (n) => versions[n] }))
      .toEqual({ node: "/opt/homebrew/bin/node", npm: "/opt/homebrew/bin/npm", version: "v24.1.0" });
    expect(findSystemNode({ env, platform: "darwin", home: "/Users/a", exists: (p) => p.includes(".workbuddy") && files.has(p),
      version: () => "v22.23.4" })).toBeUndefined();
    const windows = new Set(["C:\\Program Files\\nodejs\\node.exe", "C:\\Program Files\\nodejs\\npm.cmd"]);
    expect(findSystemNode({ env: { Path: "C:\\Users\\a\\.workbuddy\\binaries\\node\\versions\\22.23.4-6;C:\\Windows" },
      platform: "win32", exists: (p) => windows.has(p), version: () => "v22.12.0" }))
      .toEqual({ node: "C:\\Program Files\\nodejs\\node.exe", npm: "C:\\Program Files\\nodejs\\npm.cmd", version: "v22.12.0" });
  });

  // WorkBuddy's own Node.js: its global packages are on WorkBuddy's PATH alone (2026-12-07).
  it("tells apart an install made with WorkBuddy's Node.js, and doctor says it works there alone", () => {
    expect(installedWithWorkBuddyNode("/Users/a/.workbuddy/binaries/node/versions/22.23.4-6/lib/node_modules/papersearch")).toBe(true);
    expect(installedWithWorkBuddyNode("C:\\Users\\a\\.workbuddy\\binaries\\node\\versions\\22.23.4-6\\node_modules\\papersearch")).toBe(true);
    expect(installedWithWorkBuddyNode("/opt/homebrew/lib/node_modules/papersearch")).toBe(false);
    expect(installedWithWorkBuddyNode("/Users/a/.workbuddy/skills/papersearch")).toBe(false);
    const base = { config: { path: "/c", configured: 0, missing: [], entries: [] }, capabilityProfile: { entries: [] } as never, platformStatus: {} };
    expect(renderDoctorTextReport({ ...base, workBuddyNode: WORKBUDDY_NODE_NOTE })).toContain("只有 WorkBuddy 里的 AI 能用");
    const moved = renderDoctorTextReport({ ...base, workBuddyNode: WORKBUDDY_NODE_NOTE,
      workBuddyMove: { workBuddyNpm: "/w/bin/npm", systemNpm: "/opt/homebrew/bin/npm", systemNodeVersion: "v24.1.0" } });
    expect(moved).toContain("系统的 npm：/opt/homebrew/bin/npm（Node.js v24.1.0）");
    expect(moved).toContain("WorkBuddy 的 npm：/w/bin/npm");
    expect(renderDoctorTextReport({ ...base, workBuddyNode: WORKBUDDY_NODE_NOTE, workBuddyMove: { workBuddyNpm: "/w/bin/npm" } }))
      .toContain("没有 WorkBuddy 以外的 Node.js 22");
    // the Skill from WorkBuddy's marketplace: WorkBuddy updates it; no "not installed" line
    const skills = { autoUpdate: true, locations: [], version: "0.9.1", workbuddy: { path: "/h/.workbuddy/skills/papersearch", version: "0.9.1" } };
    const text = renderDoctorTextReport({ ...base, skills });
    expect(text).toContain("/h/.workbuddy/skills/papersearch（WorkBuddy）：0.9.1，由 WorkBuddy 更新");
    expect(text).not.toContain("还没有给 AI 工具安装");
    expect(text).not.toContain("Skill 跟随命令行更新");
    expect(renderDoctorTextReport({ ...base, skills: { ...skills, workbuddy: { ...skills.workbuddy, version: "0.9.2" } } }))
      .toContain("PaperSearch 有新版本 0.9.2，本机版本为 0.9.1");
  });

  it("finds node's own npm", () => {
    const found = npmCommand();
    expect(found.length === 2 ? readFileSync(found[1], "utf8").length > 0 : ["npm", "npm.cmd"].includes(found[0])).toBe(true);
  });
});
