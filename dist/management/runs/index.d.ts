/**
 * The run records (runlog/RunLedger.ts) as a command reads them: the recent runs, and one run paper by paper with
 * each stage's result and time (user 2026-12-07: a long batch could only be waited out, and timing a download took
 * a separate script). A run still going shows how far it is and its latest steps.
 */
export interface RunSummary {
    runId: string;
    kind: string;
    total: number;
    done: number;
    succeeded: number;
    failed: number;
    running: boolean;
    startedAt?: string;
    endedAt?: string;
    seconds?: number;
    folder?: string;
}
export interface RunStage {
    stage: string;
    status: string;
    seconds?: number;
    message?: string;
}
export interface RunItem {
    index: number;
    doi?: string;
    paperId?: string;
    status: string;
    seconds?: number;
    path?: string;
    failureClass?: string;
    stages: RunStage[];
}
export interface RunDetail extends RunSummary {
    items: RunItem[];
    /** The last lines of timeline.log while the run is going. */
    latest?: string[];
}
export declare function listRuns(root: string, limit?: number): RunSummary[];
/** One run, by its id or "latest"; undefined when there is no such run. */
export declare function showRun(root: string, id: string): RunDetail | undefined;
export declare function renderRunListText(runs: RunSummary[]): string;
export declare function renderRunText(run: RunDetail): string;
//# sourceMappingURL=index.d.ts.map