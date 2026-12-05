/**
 * What each version changed, in one sentence (user, 2026-12-01): the first sentence of its release notes ("本版…",
 * "This release …"), in Chinese, Traditional Chinese and English, kept in package.json's paperSearch.releaseSummaries
 * for the last ten versions. They come with the version npm or npmmirror gives the update check, so a computer that
 * reaches npm and not GitHub has them too; only a version's full notes are GitHub's (its Release).
 */
import axios from "axios";
import { USER_AGENT } from "../../config/constants.js";

export const RELEASES = "https://github.com/dr-dumpling/PaperSearch/releases";
/** The settings window lists at most this many versions; the command line all it has. */
export const SHOWN_IN_WINDOW = 5;
const KEPT = 10;

export interface ReleaseSummary { version: string; zh: string; "zh-Hant": string; en: string }
export type SummaryLanguage = "zh" | "zh-Hant" | "en";

/** A version's numbers, its pre-release part left off (the private install's 0.8.4-private is 0.8.4). */
function numbers(version: string): number[] | undefined {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?$/.exec(String(version ?? "").trim());
  return match ? match.slice(1, 4).map(Number) : undefined;
}
function compare(a: number[], b: number[]): number {
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return Math.sign(a[i] - b[i]);
  return 0;
}
/** "0.8.4" for "0.8.4" and "0.8.4-private"; "" for what is no version. */
export function releaseOf(version: string): string {
  return numbers(version)?.join(".") ?? "";
}

/** A package.json's summaries, newest first; anything malformed is left out. */
export function summariesOf(pkg: unknown): ReleaseSummary[] {
  const given = (pkg as { paperSearch?: { releaseSummaries?: unknown } } | undefined)?.paperSearch?.releaseSummaries;
  if (!given || typeof given !== "object" || Array.isArray(given)) return [];
  const found: ReleaseSummary[] = [];
  for (const [version, said] of Object.entries(given as Record<string, unknown>).slice(0, 4 * KEPT)) {
    if (releaseOf(version) !== version || !said || typeof said !== "object") continue;
    const text = (key: SummaryLanguage) => {
      const value = (said as Record<string, unknown>)[key];
      return typeof value === "string" ? value.trim().slice(0, 600) : "";
    };
    const zh = text("zh"), en = text("en");
    if (zh && en) found.push({ version, zh, "zh-Hant": text("zh-Hant") || zh, en });
  }
  return found.sort((a, b) => compare(numbers(b.version)!, numbers(a.version)!));
}

/** Two lists in one, a version once (the first list's), newest first. */
export function mergeSummaries(first: ReleaseSummary[], second: ReleaseSummary[]): ReleaseSummary[] {
  const seen = new Set(first.map((s) => s.version));
  return [...first, ...second.filter((s) => !seen.has(s.version))]
    .sort((a, b) => compare(numbers(b.version)!, numbers(a.version)!));
}

/** The versions after ``after`` up to ``upTo`` (or every one after it), newest first. */
export function summariesAfter(summaries: ReleaseSummary[], after: string, upTo = ""): ReleaseSummary[] {
  const from = numbers(after), to = upTo ? numbers(upTo) : undefined;
  if (!from) return [];
  return summaries.filter((s) => compare(numbers(s.version)!, from) > 0 && (!to || compare(numbers(s.version)!, to) <= 0));
}

/**
 * What a check shows: the versions after the one installed up to the newest (at most ``limit``); nothing when the one
 * installed is the newest (user, 2026-12-02: 更新内容 only when there is a newer version). `update notes` gives the
 * installed one's own sentence by itself.
 */
export function changesFor(summaries: ReleaseSummary[], current: string, latest: string, limit = SHOWN_IN_WINDOW): ReleaseSummary[] {
  const installed = numbers(current), newest = numbers(latest);
  if (!installed || !newest || compare(newest, installed) <= 0) return [];
  return summariesAfter(summaries, current, latest).slice(0, limit);
}

/** A version's line: "0.8.2：本版…" in Chinese, "0.8.2: This release …" in English. */
export function summaryLine(summary: ReleaseSummary, language: SummaryLanguage): string {
  return language === "en" ? `${summary.version}: ${summary.en}` : `${summary.version}：${summary[language]}`;
}

export function releaseUrl(version: string): string {
  return `${RELEASES}/tag/v${releaseOf(version)}`;
}

/** A Release's text in its two parts: the Chinese before the line "---", the English after it. */
export function notesParts(body: string): { zh: string; en: string } {
  const [zh = "", en = ""] = String(body ?? "").replace(/\r\n/g, "\n").split(/\n-{3,}\n/, 2);
  return { zh: zh.trim(), en: en.trim() };
}

/**
 * The notes' first sentences, the one-sentence notes of their version: the Chinese part's up to its first 。, the
 * English part's up to the first full stop before the next sentence ("See the CHANGELOG …").
 */
export function firstSentences(notes: string): { zh: string; en: string } {
  const parts = notesParts(notes);
  const paragraph = (text: string) => text.split(/\n\s*\n/)[0].replace(/\s+/g, " ").trim();
  const zh = paragraph(parts.zh), en = paragraph(parts.en);
  const stop = zh.indexOf("。");
  return { zh: stop >= 0 ? zh.slice(0, stop + 1) : zh, en: /^(.+?[.!?])(?=\s+[A-Z]|$)/.exec(en)?.[1] ?? en };
}

/**
 * What is wrong with a package.json's notes for ``version``, released with ``notes`` (the tag's annotation); "" for
 * nothing: its own entry there, its sentences the notes' first ones word for word, ten versions at most. The publish
 * workflow stops on it before npm (user, 2026-12-01: every release has it, the same words as its Release).
 */
export function summaryProblem(pkg: unknown, version: string, notes?: string): string {
  const given = (pkg as { paperSearch?: { releaseSummaries?: Record<string, unknown> } } | undefined)?.paperSearch?.releaseSummaries;
  const count = given && typeof given === "object" ? Object.keys(given).length : 0;
  const own = summariesOf(pkg).find((s) => s.version === releaseOf(version));
  const entry = own && (given as Record<string, Record<string, unknown>>)[own.version];
  if (!own || typeof entry?.["zh-Hant"] !== "string" || !entry["zh-Hant"].trim()) {
    return `package.json's paperSearch.releaseSummaries has no zh, zh-Hant and en for ${version}`;
  }
  if (count > KEPT) return `package.json's paperSearch.releaseSummaries keeps ${count} versions, ${KEPT} at most`;
  if (!own.zh.startsWith("本版") || !own.en.startsWith("This release")) {
    return `${version}'s one-sentence notes do not open with 本版 and This release`;
  }
  if (notes !== undefined) {
    const first = firstSentences(notes);
    if (first.zh !== own.zh) return `${version}: the notes open with "${first.zh}", package.json says "${own.zh}"`;
    if (first.en !== own.en) return `${version}: the notes open with "${first.en}", package.json says "${own.en}"`;
  }
  return "";
}

/** A version's full notes, from its Release on GitHub (public, no login). */
export async function fetchReleaseNotes(version: string, options: { get?: typeof axios.get; timeoutMs?: number } = {}):
    Promise<{ ok: true; version: string; zh: string; en: string; url: string } | { ok: false; version: string; code: string; message: string; url: string }> {
  const release = releaseOf(version);
  const url = releaseUrl(release);
  try {
    const response = await (options.get ?? axios.get)<{ body?: unknown }>(
      `https://api.github.com/repos/dr-dumpling/PaperSearch/releases/tags/v${release}`,
      { timeout: options.timeoutMs ?? 15_000, maxContentLength: 512 * 1024, maxRedirects: 0,
        headers: { "User-Agent": USER_AGENT, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" } });
    const parts = notesParts(String(response.data?.body ?? ""));
    if (parts.zh || parts.en) return { ok: true, version: release, ...parts, url };
  } catch { /* said below */ }
  return { ok: false, version: release, code: "release_notes_unavailable", message: `取不到 ${release} 的完整说明，请打开 ${url} 查看`, url };
}
