/**
 * 并行下载 (user, 2026-11-29): which papers of a batch's browser lane run at once, each in a window of its own in the
 * one download browser (one profile, one school login). The settings window's 下载 page sets two numbers: 不同出版社, how
 * many publishers at once, and 同一出版社, how many papers of one publisher at once. The rules, as the user agreed them:
 *
 * - The windows open: min(不同出版社, the publishers with papers still to download) × 同一出版社. Fewer publishers than
 *   set open no more windows; a publisher done, its windows close.
 * - A window set free takes the publisher with the most papers waiting whose windows downloading now are fewer than
 *   同一出版社.
 * - A publisher at 每家出版社每小时最多 (its windows together): the window takes another publisher, it does not wait; only
 *   when that publisher alone has papers left does the batch wait for it.
 * - Papers come in at any time (the open-access lane hands over those it missed).
 * - One publisher: its DOI prefix, those of one publisher joined by the backend's table of publishers' prefixes.
 * - A paper that cannot start now (``startable``: its DOI downloading in another window) waits; the window takes the
 *   publisher's next paper, or another publisher's.
 *
 * Both numbers 1 is the batch as before, one paper after another. This file holds the rules alone (no browser, no
 * backend); download/batch/batch.ts runs the windows.
 */
/** The settings' two numbers; each at least 1, no upper bound (user, 2026-11-29). */
export interface ParallelSetting {
    /** 不同出版社: publishers at once. */
    publishers: number;
    /** 同一出版社: papers of one publisher at once. */
    perPublisher: number;
}
/** Whether ``setting`` lets more than one paper run at once. */
export declare function isParallel(setting: ParallelSetting | undefined): boolean;
/** A setting as the backend said it: whole numbers of at least 1, else serial's 1. */
export declare function parallelSetting(raw: unknown): ParallelSetting;
/**
 * A paper's publisher for the rules: its DOI prefix ("10.1016"), the publisher's name where the backend's table has
 * that prefix (Springer Nature's 10.1007, 10.1038 and 10.1186 are one); "" for what is no DOI.
 */
export declare function publisherKey(doi: string | undefined, prefixes?: Readonly<Record<string, string>>): string;
/**
 * The batch's browser lane under the rules above: papers added as they come, taken by the windows, done.
 * ``pick``: which of a publisher's waiting papers a window takes (the first, unless told otherwise).
 * ``startable``: whether a waiting paper may start now; one that may not stays waiting, its place kept.
 */
export declare class WindowPlan<T> {
    readonly setting: ParallelSetting;
    private readonly keyOf;
    private readonly now;
    private readonly pick;
    private readonly startable;
    private readonly publishers;
    private seen;
    constructor(setting: ParallelSetting, keyOf: (item: T) => string, now?: () => number, pick?: (waiting: T[], key: string) => number, startable?: (item: T) => boolean);
    private publisher;
    /** A paper to download; ``first``: ahead of its publisher's others (one going on after a pause). */
    add(item: T, first?: boolean): void;
    /** Papers waiting, not taken by a window yet. */
    get waiting(): number;
    /** Papers in windows now. */
    get running(): number;
    /** Whether no paper waits or runs. */
    get empty(): boolean;
    /** The papers waiting, in each publisher's order (for a stop: they end as not downloaded). */
    waitingItems(): T[];
    /** The papers waiting that ``keep`` says no to, taken out (their publisher's paused). */
    takeOut(keep: (item: T) => boolean): T[];
    /** The publishers with papers waiting or running. */
    private withPapers;
    /**
     * How many windows may be open now: min(不同出版社, the publishers with papers left) × 同一出版社 (at least one while
     * papers are left; none once all are done).
     */
    target(): number;
    private held;
    /**
     * The next paper for a window set free, with ``open`` windows downloading now (the one asking not among them): of the
     * publishers with papers waiting, fewer windows than 同一出版社 and not held by their hourly limit, the one with the
     * most papers waiting (the first come for a tie). A publisher none of whose papers is running is taken only while
     * fewer than 不同出版社 publishers are; one whose waiting papers none may start now (``startable``) is passed over.
     * None when the windows are as many as ``target`` allows, or none such is left.
     */
    take(open?: number): {
        item: T;
        key: string;
    } | undefined;
    /** A paper of ``key`` already downloading in a window (the batch's first, begun before the setting was known). */
    begin(key: string): void;
    /** A window's paper ended (done, failed, paused or put back): its publisher has one window fewer. */
    done(key: string): void;
    /** ``key`` reached its hourly limit: no window takes it until ``until`` (epoch ms). */
    limit(key: string, until: number): void;
    /** The limit lifted at once (the settings' 马上生效 with a limit raised, or none). */
    lift(key: string): void;
    /** The publishers with papers waiting that their hourly limit holds now, and until when, the first to go first. */
    hourlyHolds(): Array<{
        key: string;
        until: number;
    }>;
    /**
     * Papers wait and none can start only because their publishers are at their hourly limit, no window downloading:
     * the publisher whose hour ends first, and when. The batch waits for it then, and only then (the rules above).
     */
    hourlyWait(): {
        key: string;
        until: number;
    } | undefined;
}
//# sourceMappingURL=windowPlan.d.ts.map