/**
 * What each version changed, in one sentence (user, 2026-12-01): the first sentence of its release notes ("本版…",
 * "This release …"), in Chinese, Traditional Chinese and English, kept in package.json's paperSearch.releaseSummaries
 * for the last ten versions. They come with the version npm or npmmirror gives the update check, so a computer that
 * reaches npm and not GitHub has them too; only a version's full notes are GitHub's (its Release).
 */
import axios from "axios";
export declare const RELEASES = "https://github.com/dr-dumpling/PaperSearch/releases";
/** The settings window lists at most this many versions; the command line all it has. */
export declare const SHOWN_IN_WINDOW = 5;
export interface ReleaseSummary {
    version: string;
    zh: string;
    "zh-Hant": string;
    en: string;
}
export type SummaryLanguage = "zh" | "zh-Hant" | "en";
/** "0.8.4" for "0.8.4" and "0.8.4-private"; "" for what is no version. */
export declare function releaseOf(version: string): string;
/** A package.json's summaries, newest first; anything malformed is left out. */
export declare function summariesOf(pkg: unknown): ReleaseSummary[];
/** Two lists in one, a version once (the first list's), newest first. */
export declare function mergeSummaries(first: ReleaseSummary[], second: ReleaseSummary[]): ReleaseSummary[];
/** The versions after ``after`` up to ``upTo`` (or every one after it), newest first. */
export declare function summariesAfter(summaries: ReleaseSummary[], after: string, upTo?: string): ReleaseSummary[];
/**
 * What a check shows: the versions after the one installed up to the newest (at most ``limit``); nothing when the one
 * installed is the newest (user, 2026-12-02: 更新内容 only when there is a newer version). `update notes` gives the
 * installed one's own sentence by itself.
 */
export declare function changesFor(summaries: ReleaseSummary[], current: string, latest: string, limit?: number): ReleaseSummary[];
/** A version's line: "0.8.2：本版…" in Chinese, "0.8.2: This release …" in English. */
export declare function summaryLine(summary: ReleaseSummary, language: SummaryLanguage): string;
export declare function releaseUrl(version: string): string;
/** A Release's text in its two parts: the Chinese before the line "---", the English after it. */
export declare function notesParts(body: string): {
    zh: string;
    en: string;
};
/**
 * The notes' first sentences, the one-sentence notes of their version: the Chinese part's up to its first 。, the
 * English part's up to the first full stop before the next sentence ("See the CHANGELOG …").
 */
export declare function firstSentences(notes: string): {
    zh: string;
    en: string;
};
/**
 * What is wrong with a package.json's notes for ``version``, released with ``notes`` (the tag's annotation); "" for
 * nothing: its own entry there, its sentences the notes' first ones word for word, ten versions at most. The publish
 * workflow stops on it before npm (user, 2026-12-01: every release has it, the same words as its Release).
 */
export declare function summaryProblem(pkg: unknown, version: string, notes?: string): string;
/** A version's full notes, from its Release on GitHub (public, no login). */
export declare function fetchReleaseNotes(version: string, options?: {
    get?: typeof axios.get;
    timeoutMs?: number;
}): Promise<{
    ok: true;
    version: string;
    zh: string;
    en: string;
    url: string;
} | {
    ok: false;
    version: string;
    code: string;
    message: string;
    url: string;
}>;
//# sourceMappingURL=releaseNotes.d.ts.map