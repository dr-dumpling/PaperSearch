import type { SchoolBatchPosition, SchoolReadiness, SchoolToolDefinition } from "./types.js";
export declare const CLOSE_BATCH_BROWSER = "school_close_batch_browser";
/** 并行下载: a window of a batch whose papers run at once, no longer needed. */
export declare const CLOSE_WINDOW_TOOL = "school_close_window";
/** CNKI's search in the download browser (cnki.ts). */
export declare const CNKI_SEARCH_TOOL = "school_cnki_search";
/** The MCP server name of the bundled backend (school/). */
export declare const ACCEPTED_SERVER_NAMES: Set<string>;
/** Request policy sent to the backend. legal_only is the baseline every backend must accept. */
export type SchoolDownloadStrategy = "legal_only" | "institutional_only";
/** The probe and real invocation must validate and send the same policy. */
export declare function createSchoolDownloadArguments(identifier: string, outputDir: string, strategy?: SchoolDownloadStrategy, batch?: SchoolBatchPosition, supplements?: "with" | "only", userWait?: "short", diagnosticsDir?: string, title?: string, fulltext?: "with" | "only", school?: string, doi?: string): Record<string, string | boolean | number>;
/** Batch progress support advertised by the backend (both optional extensions). */
export interface SchoolBatchSupport {
    /** The download tool declares and accepts the batch_* fields. */
    downloadFields: boolean;
    /** school_batch_progress exists with the expected arguments. */
    progressTool: boolean;
    /** The download tool declares the supplements field. */
    supplementsField: boolean;
    /** The download tool declares the user_wait field. */
    userWaitField: boolean;
    diagnosticsDirField?: boolean;
    /** The download tool declares ``title`` (the paper's title for the PDF identity check). */
    titleField?: boolean;
    /** The download tool declares ``fulltext`` (save the article's full-text page and figures). */
    fulltextField?: boolean;
    /** The download tool declares ``school`` (another saved school for this download alone). */
    schoolField?: boolean;
    /** The download tool declares ``doi`` (a CNKI article's DOI beside its cnki: identifier). */
    doiField?: boolean;
    /** school_cnki_search exists (CNKI's search in the download browser, cnki.ts). */
    cnkiSearchTool?: boolean;
    /** school_cnki_search declares ``kind`` (one kind of literature: journal, thesis, conference, newspaper). */
    cnkiKindField?: boolean;
    /** school_cnki_search declares ``conditions`` (a combined search: conditions, years, degree; 2026-12-06). */
    cnkiConditionsField?: boolean;
    keepBrowser?: boolean;
    /** school_batch_progress declares ``results`` (the finished window's summary). */
    progressResults?: boolean;
    /** school_batch_progress declares ``phase`` and ``channel`` (the open-access stretch). */
    progressPhase?: boolean;
    /** school_batch_progress declares ``lanes`` (the open-access lane beside a running download). */
    progressLanes?: boolean;
    /** school_batch_progress declares ``held`` (publishers held, a button to go on with them). */
    progressHeld?: boolean;
    /** school_batch_progress declares ``held_wait`` (only the held publishers left, waiting for the user). */
    progressHeldWait?: boolean;
    /** school_batch_progress declares ``later`` and ``switch_to`` (the papers held for a later try, the next school). */
    progressLater?: boolean;
    /** school_batch_progress declares ``hourly`` (the batch waits for publishers' hourly limits, with 终止). */
    progressHourly?: boolean;
    /** school_batch_papers exists (the papers behind the window's 成功, 失败 and 剩余). */
    papersTool?: boolean;
    /** school_keep_session exists (a batch's wait keeps the publisher's session alive). */
    keepSessionTool?: boolean;
    /** school_hourly_wait exists (a batch's wait for the hourly limit follows the setting as it changes). */
    hourlyWaitTool?: boolean;
    /** school_switch_state exists (a batch may take one journal's papers one after another). */
    switchStateTool?: boolean;
    /**
     * The download tool takes ``window`` and ``parallel`` with ``keep_browser``, and school_close_window exists: a batch
     * may download several papers at once, each in a window of its own (并行下载).
     */
    parallelWindows?: boolean;
}
export declare function selectSchoolBatchSupport(tools: readonly SchoolToolDefinition[], strategy: SchoolDownloadStrategy): SchoolBatchSupport;
export declare function validateSchoolContract(serverName: string | undefined, tools: readonly SchoolToolDefinition[]): SchoolReadiness;
/**
 * institutional_only tells the backend to skip its own public/OA race, which
 * PaperSearch has already run. It is only sent when the schema explicitly
 * enumerates the value; a plain string schema keeps legal_only.
 */
export declare function selectSchoolDownloadStrategy(schema: SchoolToolDefinition["inputSchema"]): SchoolDownloadStrategy;
export declare function isCompatibleDownloadSchema(schema: SchoolToolDefinition["inputSchema"]): boolean;
export declare function isCompatibleCacheClearSchema(schema: SchoolToolDefinition["inputSchema"]): boolean;
//# sourceMappingURL=SchoolReadiness.d.ts.map