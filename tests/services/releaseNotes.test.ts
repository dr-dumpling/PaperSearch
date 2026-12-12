import { describe, expect, it } from "@jest/globals";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkForUpdate, queryLatestAnswer } from "../../src/management/updates/index.js";
import { NPM_OFFICIAL } from "../../src/management/mirrors.js";
import {
  changesFor, fetchReleaseNotes, firstSentences, mergeSummaries, RELEASES, summariesAfter, summariesOf, summaryLine, summaryProblem,
} from "../../src/management/updates/releaseNotes.js";
import { checkSelf } from "../../src/management/updates/selfUpdate.js";

// What each version changed, one sentence each (user, 2026-12-01): package.json's paperSearch.releaseSummaries, carried
// to the update check through npm, shown under 更新内容 and by `paper-search update notes`.
const said = (version: string) => ({ zh: `本版 ${version} 的说明。`, "zh-Hant": `本版 ${version} 的說明。`, en: `This release ${version}.` });
const pkgWith = (versions: string[], extra: Record<string, unknown> = {}) =>
  ({ version: versions[0], paperSearch: { proFeatures: false, releaseSummaries: { ...Object.fromEntries(versions.map((v) => [v, said(v)])), ...extra } } });
const NOTES = "本版调整首次配置和默认下载文件夹。完整改动见 [CHANGELOG](https://example.org/CHANGELOG.md)。\r\n\r\n"
  + "- **安装与配置**\r\n  - 新增：……\r\n\r\n---\r\n\r\n"
  + "This release adjusts the first setup and the default download folder. See the [CHANGELOG](https://example.org) for every change.\r\n\r\n- **Setup**\r\n";

describe("one-sentence release notes", () => {
  it("reads a package.json's notes, newest first, leaving out what is malformed", () => {
    const summaries = summariesOf(pkgWith(["0.8.2", "0.8.10", "0.8.3"], {
      "0.9.0-beta.1": said("0.9.0"), latest: said("1.0.0"), "0.7.0": { zh: "本版只有中文。" }, "0.6.0": { zh: "本版。", en: "This release." },
    }));
    expect(summaries.map((s) => s.version)).toEqual(["0.8.10", "0.8.3", "0.8.2", "0.6.0"]);
    // No Traditional Chinese of its own: the Chinese stands in.
    expect(summaries[3]["zh-Hant"]).toBe("本版。");
    expect(summariesOf({ paperSearch: { releaseSummaries: ["0.8.2"] } })).toEqual([]);
    expect(summariesOf(undefined)).toEqual([]);
  });

  it("shows the versions after the installed one, five at most, and nothing when it is the newest", () => {
    const all = summariesOf(pkgWith(["0.9.0", "0.8.9", "0.8.8", "0.8.7", "0.8.6", "0.8.5", "0.8.4", "0.8.3"]));
    expect(changesFor(all, "0.8.3", "0.8.6").map((s) => s.version)).toEqual(["0.8.6", "0.8.5", "0.8.4"]);
    expect(changesFor(all, "0.8.3", "0.9.0").map((s) => s.version)).toEqual(["0.9.0", "0.8.9", "0.8.8", "0.8.7", "0.8.6"]);
    // Up to date, or the newest not known: nothing (更新内容 only when there is a newer version).
    expect(changesFor(all, "0.8.6", "0.8.6")).toEqual([]);
    expect(changesFor(all, "0.8.6", "")).toEqual([]);
    // The private install's versions: their releases'.
    expect(changesFor(all, "0.8.5-private", "0.8.6-private").map((s) => s.version)).toEqual(["0.8.6"]);
    expect(changesFor(all, "0.8.6-private", "0.8.6-private")).toEqual([]);
    expect(changesFor(all, "1.0.0", "0.9.0")).toEqual([]);
    expect(summariesAfter(all, "0.8.7").map((s) => s.version)).toEqual(["0.9.0", "0.8.9", "0.8.8"]);
    expect(mergeSummaries(summariesOf(pkgWith(["0.8.5"])), all.slice(0, 2)).map((s) => s.version)).toEqual(["0.9.0", "0.8.9", "0.8.5"]);
    expect(summaryLine(all[0], "zh")).toBe("0.9.0：本版 0.9.0 的说明。");
    expect(summaryLine(all[0], "zh-Hant")).toBe("0.9.0：本版 0.9.0 的說明。");
    expect(summaryLine(all[0], "en")).toBe("0.9.0: This release 0.9.0.");
  });

  it("takes the first sentences of the notes, the way the publish workflow checks them", () => {
    expect(firstSentences(NOTES)).toEqual({ zh: "本版调整首次配置和默认下载文件夹。",
      en: "This release adjusts the first setup and the default download folder." });
    const pkg = { version: "0.8.3", paperSearch: { releaseSummaries: { "0.8.3": {
      zh: "本版调整首次配置和默认下载文件夹。", "zh-Hant": "本版調整首次配置和預設下載資料夾。",
      en: "This release adjusts the first setup and the default download folder." } } } };
    expect(summaryProblem(pkg, "0.8.3", NOTES)).toBe("");
    expect(summaryProblem(pkg, "0.8.3", NOTES.replace("默认下载文件夹", "下载文件夹"))).toMatch(/the notes open with/);
    expect(summaryProblem(pkg, "0.8.4")).toMatch(/no zh, zh-Hant and en for 0\.8\.4/);
    const versions = ["0.8.11", "0.8.10", "0.8.9", "0.8.8", "0.8.7", "0.8.6", "0.8.5", "0.8.4", "0.8.3", "0.8.2", "0.8.1"];
    expect(summaryProblem(pkgWith(versions), "0.8.11")).toMatch(/keeps 11 versions/);
    expect(summaryProblem({ version: "0.8.3", paperSearch: { releaseSummaries: { "0.8.3": { zh: "本版。", en: "This release." } } } }, "0.8.3"))
      .toMatch(/no zh, zh-Hant and en/);
  });

  it("this package.json carries its own version's notes", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
    expect(summaryProblem(pkg, pkg.version)).toBe("");
  });

  it("carries the notes from npm's answer into the check", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () => new Response(JSON.stringify({ ...pkgWith(["0.8.5", "0.8.4", "0.8.3"]), name: "papersearch",
      dist: { tarball: `${NPM_OFFICIAL}/papersearch/-/papersearch-0.8.5.tgz` } }))) as typeof fetch;
    try {
      const answer = await queryLatestAnswer(new AbortController().signal, "official");
      expect(answer.summaries?.map((s) => s.version)).toEqual(["0.8.5", "0.8.4", "0.8.3"]);
    } finally { globalThis.fetch = original; }
    const dataRoot = mkdtempSync(join(tmpdir(), "papersearch-notes-"));
    const result = await checkForUpdate({ current: "0.8.3", dataRoot, summaries: summariesOf(pkgWith(["0.8.3"])),
      queryLatest: async () => ({ version: "0.8.5", registry: NPM_OFFICIAL, summaries: summariesOf(pkgWith(["0.8.5", "0.8.4"])) }) });
    expect(result).toMatchObject({ ok: true, updateAvailable: true, releaseNotesUrl: RELEASES });
    expect(result.changes?.map((s) => s.version)).toEqual(["0.8.5", "0.8.4"]);
    // Up to date: none, though its own package.json has its sentence (更新内容 only when there is a newer version).
    const same = await checkForUpdate({ current: "0.8.3", dataRoot, summaries: summariesOf(pkgWith(["0.8.3"])),
      queryLatest: async () => "0.8.3" });
    expect(same).toMatchObject({ ok: true, updateAvailable: false, changes: [] });
    rmSync(dataRoot, { recursive: true, force: true });
  });

  it("carries them from the private repository's package.json too, and links the Releases", async () => {
    const get = (async () => ({ data: JSON.stringify(pkgWith(["0.8.5", "0.8.4"])) })) as never;
    const result = await checkSelf({ current: "0.8.4", source: { kind: "github", owner: "o", repo: "r", branch: "main" }, githubToken: "t", get,
      queryNpm: async () => "0.8.5" });
    expect(result).toMatchObject({ ok: true, latest: "0.8.5", update: true, releaseNotesUrl: RELEASES });
    if (result.ok) expect(result.changes?.map((s) => s.version)).toEqual(["0.8.5"]);
    const npm = await checkSelf({ current: "0.8.4", source: { kind: "npm" },
      queryNpm: async () => ({ version: "0.8.5", registry: NPM_OFFICIAL, summaries: summariesOf(pkgWith(["0.8.5"])) }) });
    if (npm.ok) expect(npm.changes?.map((s) => s.version)).toEqual(["0.8.5"]);
    else throw new Error("npm check failed");
  });

  it("reads a version's full notes from its Release, and says so with its link when it cannot", async () => {
    const asked: string[] = [];
    const get = (async (url: string) => { asked.push(url); return { data: { body: NOTES } }; }) as never;
    const notes = await fetchReleaseNotes("0.8.3", { get });
    expect(asked).toEqual(["https://api.github.com/repos/dr-dumpling/PaperSearch/releases/tags/v0.8.3"]);
    expect(notes).toMatchObject({ ok: true, version: "0.8.3", url: `${RELEASES}/tag/v0.8.3` });
    if (notes.ok) expect([notes.zh.split("\n")[0].slice(0, 8), notes.en.slice(0, 12)]).toEqual(["本版调整首次配置", "This release"]);
    const down = await fetchReleaseNotes("0.8.3", { get: (async () => { throw new Error("timeout"); }) as never });
    expect(down).toEqual({ ok: false, version: "0.8.3", code: "release_notes_unavailable",
      message: `取不到 0.8.3 的完整说明，请打开 ${RELEASES}/tag/v0.8.3 查看`, url: `${RELEASES}/tag/v0.8.3` });
  });
});
