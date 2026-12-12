import { type CnkiSearchOutcome, type CnkiSearchRequest } from "./cnki.js";
import type { SchoolBatchPapers, SchoolBatchUpdate, SchoolBatchRequests, SchoolDownloadRequest, SchoolBackend, SchoolInvocationOutcome, SchoolBackendClientOptions, SchoolReadiness, SchoolTurn, SchoolParallel } from "./types.js";
export declare const SCHOOL_STARTUP_TIMEOUT_MS = 15000;
export declare const SCHOOL_TOOL_TIMEOUT_MS = 15000;
export declare const SCHOOL_DOWNLOAD_TIMEOUT_MS = 1200000;
export declare const SCHOOL_CLEANUP_TIMEOUT_MS = 5000;
/**
 * The backend process ended under a download (its stuck browser call ended it, browser/watchdog.py; or it crashed):
 * the paper did not finish, through no fault of its own. A batch's download is tried once more on its next backend.
 */
export declare const SCHOOL_BACKEND_EXITED = "backend_exited";
/**
 * For every backend process PaperSearch starts: its pipes in UTF-8, as PaperSearch
 * reads and writes them. Piped, Python otherwise uses the system code page (cp1252,
 * GBK on Windows), where a reply with Chinese or accented letters stops the backend
 * with UnicodeEncodeError or arrives garbled.
 */
export declare const SCHOOL_BACKEND_UTF8_ENV: Readonly<Record<string, string>>;
export declare class SchoolBackendClient implements SchoolBackend {
    private readonly commandSource;
    private readonly args;
    private readonly profileDir;
    private readonly startupTimeoutMs;
    private readonly toolTimeoutMs;
    private readonly downloadTimeoutMs;
    private readonly cleanupTimeoutMs;
    private keepBatchBrowser;
    private retainedSession?;
    /** Inside a batch, the session progress reports reuse until the first download. */
    private progressSession?;
    /** The user's requests of a batch from its window, by batch id, until the batch takes them. */
    private readonly batchRequests;
    /** Downloads under way: a progress report then opens no backend process of its own. */
    private downloads;
    /** 并行下载: the batch's backend while its first download opens it; the downloads at once wait for it. */
    private opening?;
    /** The backend answered once that it takes no paper lists: none are sent again. */
    private papersUnsupported;
    /**
     * The download browser did not start where this command runs, without its own sandbox either (chrome_sandbox_blocked):
     * it would not while the command runs, so no later download of this client starts it again (record 732).
     */
    private chromeBlocked;
    /**
     * A batch's download found the profile held and could not free it (another download on it, or a browser of this
     * command's that would not end): the batch's later papers are not tried this way (PROFILE_BUSY_UNTRIED) but left for
     * 接着下, instead of each failing at once as 浏览器被占用 (52 papers in four minutes, 2026-12-12).
     */
    private profileStuck;
    /** Said once a command: the lock's file could not be deleted (the environment refused it). */
    private lockLeftNoted;
    withBatchSession<T>(run: (backend: SchoolBackend) => Promise<T>): Promise<T>;
    /** The executable a new backend process runs. */
    private get command();
    constructor(options?: SchoolBackendClientOptions);
    probe(signal?: AbortSignal): Promise<SchoolReadiness>;
    downloadLegalDoi(request: SchoolDownloadRequest): Promise<SchoolInvocationOutcome>;
    private download;
    /**
     * CNKI's search (school_cnki_search) in the download browser: on the batch's backend when one is open, else on one
     * of its own that holds the profile's lock as a download does and closes after it.
     */
    cnkiSearch(request: CnkiSearchRequest): Promise<CnkiSearchOutcome>;
    /** A download's backend closed after it (not reused), and the profile's lock let go. */
    private closeAfterDownload;
    /**
     * Update batch progress on the retained session, or on a short progress-only
     * session if the browser has not been opened.
     */
    reportBatchProgress(update: SchoolBatchUpdate, signal?: AbortSignal): Promise<boolean>;
    /** Whether the window can show held publishers with a button to go on (``held``). */
    holdSupported(): Promise<boolean>;
    takeBatchRequests(batchId: string): SchoolBatchRequests;
    /** The user's requests a progress report's answer brought ("resume", "stop"), kept until taken. */
    private noteBatchRequests;
    /**
     * While the batch waits (the hourly limit the user set): its browser loads the last
     * saved paper's article page again, so the publisher's institutional session does
     * not lapse (Wiley: about half an hour without a request, 2026-11-12). Only on the
     * backend the batch already has, never starting one.
     */
    keepSession(signal?: AbortSignal, window?: number): Promise<boolean>;
    /** 并行下载: window ``window`` of the batch closes, no longer needed. Only on the backend the batch already has. */
    closeWindow(window: number): Promise<boolean>;
    /**
     * While the batch waits for the hourly limit the user set: how long ``publisher`` still waits
     * under the setting as it is now (2026-11-19). Only on the backend the batch already has,
     * never starting one; undefined when it cannot say.
     */
    hourlyWait(publisher: string, signal?: AbortSignal): Promise<{
        waitSec: number;
        limit: number;
    } | undefined>;
    /**
     * The schools a batch's papers without access are tried with at its end, and whether it takes one journal's papers
     * one after another (school_switch_state), on its backend.
     */
    schoolSwitch(signal?: AbortSignal): Promise<{
        schools: SchoolTurn[];
        group: boolean;
        retry: boolean;
        parallel?: SchoolParallel;
    } | undefined>;
    /** 同时下载 (school_switch_state's ``parallel``), on a backend process the batch already has (never one of its own). */
    parallelSetting(signal?: AbortSignal): Promise<SchoolParallel | undefined>;
    private switchState;
    /** The batch's papers for the window's lists, on the backend the batch already has. */
    reportBatchPapers(update: SchoolBatchPapers, last?: boolean): Promise<boolean>;
    /**
     * A report on the batch's backend: its retained session, the session kept for
     * reports until the first download, or a short one of its own (``mayOpen``).
     */
    private report;
    private closeProgressSession;
    private clearThenDownload;
    private openSession;
    private closeSession;
    private closeBatchBrowser;
    private closeRaw;
}
/** One backend at a time per profile: downloads, and updating the extension, hold this lock. */
export declare const DOWNLOAD_LOCK_FILE = ".paper-search-download.lock";
/**
 * Take the profile's download lock, or throw (``EEXIST`` while another process
 * holds it). A lock is reclaimed only when its owner has exited and no browser
 * still holds a profile: the browser may outlive the process that started it.
 * This process's own lock, let go of but its file left (``releaseDownloadLock``),
 * is taken again once no browser holds the profile. A stale lock whose file cannot
 * be deleted is written over.
 */
export declare function takeDownloadLock(profileDir: string): string;
/**
 * Let go of the profile's download lock: its file deleted, true; false when the file is left (the environment refused
 * to delete it, WorkBuddy 2026-12-12), which this process takes again and a later one finds its owner gone.
 */
export declare function releaseDownloadLock(lockPath: string): boolean;
/**
 * Before this process takes the lock it let go of: a browser of its own still on the profile ended
 * (``endLeftoverBrowser``). Nothing when the lock is another process's or not on disk.
 */
export declare function endOwnLeftoverBrowser(profileDir: string): Promise<void>;
/**
 * The download browser left on the profile after its backend has gone: given a moment to quit by itself, then ended,
 * but only a process whose command line names this profile's directory (``ps``; where that cannot be read, nothing is
 * ended). True when no browser holds the profile afterwards. Chrome's ``SingletonLock`` names the holder on macOS and
 * Linux; on Windows nothing is found and nothing is ended.
 */
export declare function endLeftoverBrowser(profileDir: string, graceMs?: number): Promise<boolean>;
/**
 * True when the lock's recorded owner process no longer exists and no
 * browser profile under ``profileDir/browser_profiles`` is held by a live
 * process (Chrome keeps a ``SingletonLock`` symlink to "host-pid" on macOS and
 * Linux). Anything unreadable or unexpected counts as not stale.
 */
export declare function isStaleDownloadLock(lockPath: string, profileDir: string): boolean;
/**
 * True when a browser profile under ``profileDir/browser_profiles`` is held by a
 * live process (Chrome's ``SingletonLock`` symlink to "host-pid" on macOS and
 * Linux); a lock that cannot be read counts as held.
 */
export declare function browserProfileInUse(profileDir: string): boolean;
/** Where PaperSearch keeps its own data: ``${XDG_DATA_HOME:-~/.local/share}/paper-search-cli``. */
export declare function paperSearchDataHome(env?: Record<string, string | undefined>, home?: string): string;
/**
 * Where PaperSearch Pro (the Markdown converter) is installed: ``PAPER_SEARCH_PRO_PATH``, else
 * ``pro/index.js`` in PaperSearch's data. The command line loads it from here and hands the same
 * path to the backend and the settings window, which show whether it is there.
 */
/** PaperSearch Pro's school sign-in for the backend: its file and the maintainers' trial and survey switches, when set. */
export declare function schoolLoginEnv(env?: Record<string, string | undefined>): Record<string, string>;
export declare function markdownProEntry(env?: Record<string, string | undefined>, home?: string): string;
/** The backend's data directory before 0.6.1, named for CARSI (management/school/legacy.ts moves it). */
export declare const LEGACY_SCHOOL_DATA_DIR = "carsi";
/**
 * The backend's data directory (school, logins, progress): ``paper-search-cli/school``,
 * or 0.6.0's ``paper-search-cli/carsi`` while it has not been moved (it waits while
 * a download or its browser uses it).
 */
export declare function resolveDefaultSchoolProfileDir(env?: Record<string, string | undefined>, home?: string): string;
//# sourceMappingURL=SchoolBackendClient.d.ts.map