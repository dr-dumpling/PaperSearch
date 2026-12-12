import type { DownloadStageRecord, DownloadWithFallbackResult } from "../../models/DownloadResult.js";
/**
 * Local record of every download run, so a failure can be traced afterwards:
 * which stages ran, how long each took, what the backend's browser reached and
 * where it stopped. One directory per run:
 *
 *   run.json      what was run, when, and the final counts
 *   items.jsonl   one line per finished item with all its stages and the
 *                 backend's collapsed page events
 *   timeline.log  human-readable, appended as each stage finishes
 *
 * Root: PAPER_SEARCH_RUNLOG_DIR, else $XDG_DATA_HOME/paper-search-cli/runs
 * (default ~/.local/share/paper-search-cli/runs). PAPER_SEARCH_RUNLOG=0
 * turns it off. Write failures are reported once on stderr and never change a
 * download outcome.
 */
export declare function resolveRunLogRoot(env?: Record<string, string | undefined>, home?: string): string | null;
/** Run folders (records, diagnostics) are kept this long, then removed as a new run starts (user, 2026-11-11). */
export declare const RUN_KEEP_DAYS = 30;
/** Remove the run folders started more than RUN_KEEP_DAYS ago; only run folders, nothing else in ``root``. */
export declare function pruneOldRuns(root: string, now?: Date): string[];
/** The PaperSearch version a run ran with, kept in run.json (config/version.ts); unset (tests), runs say none. */
export { paperSearchVersion, setPaperSearchVersion } from "../../config/version.js";
export interface RunLedgerStart {
    kind: "download" | "download_batch";
    total: number;
    mode?: string;
    batchId?: string;
    savePath?: string;
    /** What the batch downloads (main, supplements, both, markdown): 接着下 asks for the same. */
    content?: string;
    /** Each paper's Markdown too. */
    fulltext?: boolean;
    /** Another saved school this batch used, as the user asked: 接着下 uses it too. */
    school?: string;
    /** The batch this run goes on with (接着下). */
    resumeOf?: string;
}
export interface RunItem {
    /** 1-based position in the run. */
    index: number;
    paperId: string;
    doi?: string;
    title?: string;
    /** The search result's kind of paper (article_type), as the caller passed it. */
    articleType?: string;
}
interface CollapsedEvent {
    state: string;
    at?: string;
    detail?: string;
    /** Consecutive repeats of the same state (e.g. challenge_wait). */
    count?: number;
    lastAt?: string;
}
export declare class RunLedger {
    readonly dir: string;
    private readonly run;
    private readonly stages;
    private readonly started;
    private succeeded;
    private failed;
    private warned;
    /** A copy of the run's files, written as they are (the batch folder's _run/<run id>, user 2026-11-17). */
    private mirror?;
    /** Called after each paper is recorded. */
    onItem?: () => void;
    private constructor();
    static open(start: RunLedgerStart, env?: Record<string, string | undefined>, now?: Date): RunLedger | null;
    phase(text: string): void;
    stage(item: RunItem, record: DownloadStageRecord): void;
    /**
     * ``result``'s line. ``stopped``: the user's stop left the paper undone (as the batch counts it, batchItems.recordItem),
     * with how a failed stage's note reads then (undefined: as it is). The line says so, for the batch folder's list to
     * write 已终止, not 失败, and no note says the batch goes on with the paper later (Windows 2026-12-10: a paper waiting for
     * its publisher's hour when 终止 was pressed).
     */
    item(item: RunItem, result: DownloadWithFallbackResult, stopped?: (code: string | undefined) => string | undefined): void;
    /** Keeps a copy of run.json, items.jsonl and timeline.log in ``dir`` too, from now on. */
    mirrorTo(dir: string): void;
    /** Where the run's papers that went fine keep their backend records. */
    get records(): string;
    /**
     * Where the run's other papers keep their diagnostics: the run's folder, not the
     * download folder, which holds only papers (user, 2026-11-11).
     */
    get diagnostics(): string;
    close(extra?: Record<string, unknown>): void;
    private writeRun;
    private line;
    private append;
    private warn;
}
/**
 * The pictures among ``candidates`` that go with the backend file ``file``: in a folder of its own (the backend's
 * <run>/diagnostics/<doi>/diagnostic.json), every picture there; in the run's shared diagnostics folder, where each
 * placement of a paper's files is named <paper>_<stamp>_…, only those of the file's own placement (Windows
 * 2026-11-26: each failure listed the pictures of every paper before it in the batch as well, more each paper).
 */
export declare function picturesOf(file: string, candidates: string[]): string[];
/**
 * Consecutive events of one state whose details differ only in their numbers become one, with its count. Events
 * whose details say different things stay apart: two notes of a verification in a row ("service request", then the
 * answer's clicks) were one event, the second's words lost (Emerald, Windows, 2026-12-08).
 */
export declare function collapseEvents(events: unknown[]): CollapsedEvent[];
//# sourceMappingURL=RunLedger.d.ts.map