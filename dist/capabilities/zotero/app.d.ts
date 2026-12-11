import { ZoteroClient, type ZoteroErrorCode } from "./ZoteroClient.js";
import { type MetricName, type MetricField, type ZoneTable } from "./metrics.js";
/** Zotero's own words for its option (zh-CN, 10.0.9), as the user finds it in 设置 → 高级. */
export declare const ZOTERO_OPTION = "\u5141\u8BB8\u6B64\u8BA1\u7B97\u673A\u4E0A\u7684\u5176\u4ED6\u5E94\u7528\u7A0B\u5E8F\u4E0E Zotero \u901A\u8BAF";
/** Zotero's address when it is not the usual one: a port changed by hand in its hidden settings, or a test. */
export declare const zoteroUrl: () => string | undefined;
/** The client with the saved key; a key Zotero gives for good is saved, one it no longer takes dropped. */
export declare function zoteroClient(options?: {
    allowTimeoutMs?: number;
}): ZoteroClient;
/** Supplementary files go into Zotero with the paper unless the user turned it off (the settings window's switch). */
export declare const supplementsOn: () => boolean;
export interface ZoteroState {
    running: boolean;
    /** "10.0.9"; "" when Zotero is not open. */
    version: string;
    /** The library can be read (the option is ticked). */
    read: boolean;
    /** allowed: the saved key is taken; none: not allowed yet; old: before Zotero 10; unknown: cannot be told (not open, not readable). */
    write: "allowed" | "none" | "old" | "unknown";
    /** The switch: supplementary files are saved into Zotero too. */
    supplements: boolean;
    /** The journal's metrics written into the items: on or not, the zone's table (absent when not chosen), each one's field. */
    metrics: {
        on: boolean;
        zone?: ZoneTable;
        fields: Record<MetricName, MetricField>;
    };
    /** EasyScholar's key is there: the impact factor and the zone can be looked up. */
    easyscholar: boolean;
    /** The user's library, when it can be read. */
    library?: {
        items: number;
        collections: number;
    };
    /** This call opened Zotero. */
    opened?: boolean;
    /** What is in the way, when something is. */
    code?: ZoteroErrorCode;
    /** What to do next, in the user's words. */
    next?: string;
}
/** What each thing in the way asks of the user. */
export declare const ZOTERO_NEXT: Readonly<Record<ZoteroErrorCode, string>>;
/**
 * What each thing in the way asks, in the tools' own language: their first line reads "No collection "x" in Zotero.
 * <this>", all in English (it read "…in Zotero Zotero 里没有这个分类。…", 2026-12-09). ``next`` stays the user's words.
 */
export declare const ZOTERO_NEXT_EN: Readonly<Record<ZoteroErrorCode, string>>;
/** A failure as the tools report it: its code, what happened, what to do. */
export declare function zoteroProblem(error: unknown): {
    ok: false;
    code: ZoteroErrorCode;
    message: string;
    next: string;
};
/** Starts the Zotero app, in the background where the system lets it; false when it is not to be found. */
export declare function launchZotero(platform?: NodeJS.Platform, env?: NodeJS.ProcessEnv): Promise<boolean>;
export interface OpenOptions {
    launch?: () => Promise<boolean>;
    /** How long Zotero has to answer after it was started. */
    waitMs?: number;
    everyMs?: number;
}
/**
 * Zotero open: as it is when it runs; started for the user when it does not, and waited for
 * until it answers (about 2 s on a Mac, 2026-11-30). opened: this call started it.
 */
export declare function openZotero(client: ZoteroClient, options?: OpenOptions): Promise<{
    running: boolean;
    opened: boolean;
}>;
/** Before a tool's work: Zotero open (started when it is not) and reading; otherwise why not. */
export declare function zoteroReady(client: ZoteroClient, options?: OpenOptions): Promise<{
    opened: boolean;
}>;
/** What can be done with Zotero now. It opens nothing: `open` does. */
export declare function zoteroState(client?: ZoteroClient): Promise<ZoteroState>;
/** The state as `paper-search zotero --format text` says it. */
export declare function zoteroStateText(state: ZoteroState): string;
//# sourceMappingURL=app.d.ts.map