import { type MirrorMode } from "../mirrors.js";
import { type ReleaseSummary } from "./releaseNotes.js";
export declare const RELEASE_NOTES = "https://github.com/dr-dumpling/PaperSearch/releases";
/** Only recommend stable releases. A newer local prerelease is never downgraded. */
export declare function compareStableRelease(current: string, latest: string): number | undefined;
/**
 * Upgrade the installation being used, including temporary npx and local installs. ``registry``: npmmirror when the
 * version came from it (npm's own registry slower or not answering) and the user set no registry of their own.
 */
export declare function upgradeCommand(latest: string, packageRoot?: string, registry?: string): string;
/** A version and the registry that gave it, with the versions' one-sentence notes its package.json has (releaseNotes.ts). */
export interface LatestAnswer {
    version: string;
    registry: string;
    summaries?: ReleaseSummary[];
}
export interface UpdateOptions {
    current: string;
    packageRoot?: string;
    dataRoot?: string;
    now?: () => number;
    queryLatest?: (signal: AbortSignal) => Promise<string | LatestAnswer>;
    /** The registry the user set for npm ("" for none); read from npm's settings when not given. */
    userRegistry?: string;
    /** The installed package's own one-sentence notes, for the versions the registry's answer does not have. */
    summaries?: ReleaseSummary[];
}
export interface UpdateResult {
    ok: boolean;
    currentVersion: string;
    latestVersion: string | null;
    updateAvailable: boolean | null;
    status: "update_available" | "up_to_date" | "newer_than_registry" | "unavailable";
    source: "npm";
    checkedAt: string | null;
    upgradeCommand?: string;
    releaseNotesUrl: string;
    /** What changed: each version after the installed one up to the newest (at most five), or the installed one. */
    changes?: ReleaseSummary[];
}
/** A fixed public endpoint (npm's registry or npmmirror), no credentials, bounded response and no redirects. */
export declare function queryLatestFrom(registry: string, signal: AbortSignal): Promise<string>;
/**
 * The newest stable version. auto: npm's registry and npmmirror asked at once, the first valid answer (one of them
 * may be slow or unreachable); official: npm's only; china: npmmirror, then npm's.
 */
export declare function queryLatestAnswer(signal: AbortSignal, mode?: MirrorMode): Promise<LatestAnswer>;
export declare function queryLatestStable(signal: AbortSignal): Promise<string>;
export declare function checkForUpdate(options: UpdateOptions): Promise<UpdateResult>;
export declare function renderUpdateNotice(result: UpdateResult): string;
/**
 * Runs alongside the original command. finish() at command completion lets a
 * check still under way end within its own timeout (at most once a day), so a
 * quick command (journal-metrics, doctor) still gets the reminder; stop() cancels.
 *
 * A command tells a newer version once, then none for 24 h (user, 2026-11-16; it came
 * with every command); nothing is told without a command. A newer version once found is
 * told so until the update, also when npm does not answer later: a Mac whose checks all
 * timed out went days without one.
 */
export declare function beginUpdateNotification(options: UpdateOptions & {
    enabled: boolean;
    allowNetwork: boolean;
    write: (text: string) => void;
}): {
    stop(): void;
    done: Promise<void>;
    finish(): Promise<void>;
};
//# sourceMappingURL=index.d.ts.map