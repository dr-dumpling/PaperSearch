import { PRO_FEATURES_ENV, proFeatures } from "../../config/edition.js";
import { getConfigPath } from "../../config/ConfigService.js";
import { paperSearchCommand } from "../../config/selfCommand.js";
import { paperSearchVersion } from "../../config/version.js";
import type { ChildProcess } from "node:child_process";
import {
  mkdirSync,
  openSync,
  closeSync,
  writeFileSync,
  unlinkSync,
  existsSync,
  readFileSync,
  readdirSync,
  readlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  backendBaseEnvironment,
  RpcError,
  RpcErrorCode,
  StdioRpcClient,
  StdioRpcTransport,
  type StdioRpcTransportOptions,
} from "./StdioRpcClient.js";
import { sanitizeDoi } from "../security/SecurityUtils.js";
import { CHROME_SANDBOX_BLOCKED } from "./SchoolAttempt.js";
import { decodeSchoolProgress } from "./SchoolProgress.js";
import { CNKI_FIELDS, CNKI_MAX_CONDITIONS, CNKI_MAX_PAGES, CNKI_TYPES, cnkiToolOutcome, isCnkiId, type CnkiSearchOutcome, type CnkiSearchRequest } from "./cnki.js";
import {
  CLOSE_BATCH_BROWSER,
  CLOSE_WINDOW_TOOL,
  CNKI_SEARCH_TOOL,
  createSchoolDownloadArguments,
  selectSchoolBatchSupport,
  selectSchoolDownloadStrategy,
  validateSchoolContract,
  type SchoolBatchSupport,
  type SchoolDownloadStrategy,
} from "./SchoolReadiness.js";
import {
  normalizeCacheClearResult,
  errorDetail,
  normalizeDownloadResult,
  SchoolToolResultError,
} from "./SchoolResultNormalizer.js";
import type {
  SchoolBatchLater,
  SchoolBatchPapers,
  SchoolBatchUpdate,
  SchoolBatchRequests,
  SchoolDownloadRequest,
  SchoolBackend,
  SchoolInvocationOutcome,
  SchoolBackendClientOptions,
  SchoolReadiness,
  SchoolToolDefinition,
  SchoolTurn,
  SchoolParallel,
} from "./types.js";
import { SCHOOL_UPDATE_NEEDED, SCHOOL_UPDATE_NEEDED_MESSAGE } from "./types.js";

export const SCHOOL_STARTUP_TIMEOUT_MS = 15_000;
export const SCHOOL_TOOL_TIMEOUT_MS = 15_000;
/** school_keep_session: the article page loaded again (25 s), settling back on its site (22 s), a blank tab (5 s). */
const KEEP_SESSION_TOOL_TIMEOUT_MS = 60_000;
// Entitled access waits for a person (verification, login); the backend bounds
// each wait itself, so this outer limit only catches a hung backend.
export const SCHOOL_DOWNLOAD_TIMEOUT_MS = 1_200_000;
export const SCHOOL_CLEANUP_TIMEOUT_MS = 5_000;
/**
 * The backend process ended under a download (its stuck browser call ended it, browser/watchdog.py; or it crashed):
 * the paper did not finish, through no fault of its own. A batch's download is tried once more on its next backend.
 */
export const SCHOOL_BACKEND_EXITED = "backend_exited";

/**
 * For every backend process PaperSearch starts: its pipes in UTF-8, as PaperSearch
 * reads and writes them. Piped, Python otherwise uses the system code page (cp1252,
 * GBK on Windows), where a reply with Chinese or accented letters stops the backend
 * with UnicodeEncodeError or arrives garbled.
 */
export const SCHOOL_BACKEND_UTF8_ENV: Readonly<Record<string, string>> = { PYTHONIOENCODING: "utf-8" };

const SCHOOL_BACKEND_SOURCE = "school";

interface ActiveSession {
  client: StdioRpcClient;
  transport: TrackedStdioClientTransport;
  readiness: SchoolReadiness;
  downloadStrategy: SchoolDownloadStrategy;
  batchSupport: SchoolBatchSupport;
  protocolState: { failed: boolean };
  /** 并行下载: the batch's downloads on it now (several at once, one per window). */
  users?: number;
  /** A download on it found its browser broken: it closes once its last download ends, no new one starts on it. */
  broken?: boolean;
  /** Settles once it has closed (``broken``). */
  closed?: Promise<void>;
  settleClosed?: () => void;
}

const NO_BATCH_SUPPORT: SchoolBatchSupport = {
  downloadFields: false,
  supplementsField: false,
  userWaitField: false,
  progressTool: false,
};

class SchoolProtocolIntegrityError extends Error {}
class SchoolToolListError extends Error {}
class SchoolCleanupError extends Error {}

class SchoolProcessExitError extends Error {
  constructor(readonly exitCode: number | null) {
    super("School backend MCP process exited before the session was closed.");
    this.name = "SchoolProcessExitError";
  }
}

class TrackedStdioClientTransport extends StdioRpcTransport {
  spawnedPid: number | null = null;
  exitCode: number | null = null;
  exitObserved = false;
  exitedUnexpectedly = false;
  /** The command was not found (ENOENT from the spawn). */
  missingExecutable: Error | undefined;
  private spawnedProcess: ChildProcess | undefined;
  private closing = false;
  private resolveExit!: () => void;
  private readonly exitPromise = new Promise<void>((resolvePromise) => {
    this.resolveExit = resolvePromise;
  });

  constructor(
    params: StdioRpcTransportOptions,
    private readonly startupDeadline: number,
    private readonly startupSignal?: AbortSignal,
  ) {
    super(params);
    this.onclose = () => this.recordExit(null);
  }

  override async start(): Promise<void> {
    // Messages are handled in the order they arrive (StdioRpcClient): a call's progress before its answer.
    const startPromise = super.start();
    const child = this.process;
    this.spawnedProcess = child;
    this.spawnedPid = child?.pid ?? this.pid;
    child?.on("error", (error) => {
      if (isExecutableMissing(error)) this.missingExecutable = error;
    });
    if (!child) {
      this.recordExit(null);
    } else if (child.exitCode !== null) {
      this.recordExit(child.exitCode);
    } else {
      child.once("exit", (code) => this.recordExit(code));
    }
    await withinStartupDeadline(
      startPromise,
      this.startupDeadline,
      this.startupSignal,
    );
  }

  beginClose(): void {
    this.closing = true;
  }

  /** This client has begun to close it (``beginClose``): its pipe closing is no exit of its own. */
  get closeBegun(): boolean {
    return this.closing;
  }

  async waitForUnexpectedExit(timeoutMs: number): Promise<boolean> {
    if (this.exitObserved) return this.exitedUnexpectedly;
    await Promise.race([
      this.exitPromise,
      new Promise<void>((resolvePromise) =>
        setTimeout(resolvePromise, timeoutMs),
      ),
    ]);
    return this.exitObserved && this.exitedUnexpectedly;
  }

  async waitForExit(timeoutMs: number): Promise<boolean> {
    if (this.hasExited()) return true;
    if (timeoutMs > 0) {
      await Promise.race([
        this.exitPromise,
        new Promise<void>((resolvePromise) =>
          setTimeout(resolvePromise, timeoutMs),
        ),
      ]);
    }
    return this.hasExited();
  }

  kill(signal: NodeJS.Signals): void {
    if (this.spawnedProcess && !this.hasExited()) {
      try {
        this.spawnedProcess.kill(signal);
        return;
      } catch {
        // Fall through to the PID guard for process edge cases.
      }
    }
    if (this.spawnedPid) safeKill(this.spawnedPid, signal);
  }

  hasExited(): boolean {
    if (this.exitObserved) return true;
    if (this.spawnedProcess) {
      return (
        this.spawnedProcess.exitCode !== null ||
        this.spawnedProcess.signalCode !== null
      );
    }
    return this.spawnedPid ? !isProcessAlive(this.spawnedPid) : true;
  }

  private recordExit(code: number | null): void {
    if (this.exitObserved) {
      if (this.exitCode === null && code !== null) this.exitCode = code;
      return;
    }
    this.exitCode = code;
    this.exitObserved = true;
    this.exitedUnexpectedly = !this.closing;
    this.resolveExit();
  }
}

export class SchoolBackendClient implements SchoolBackend {
  private readonly commandSource: string | (() => string);
  private readonly args: string[];
  private readonly profileDir: string;
  private readonly startupTimeoutMs: number;
  private readonly toolTimeoutMs: number;
  private readonly downloadTimeoutMs: number;
  private readonly cleanupTimeoutMs: number;
  private keepBatchBrowser = false;
  private retainedSession?: ActiveSession;
  /** Inside a batch, the session progress reports reuse until the first download. */
  private progressSession?: ActiveSession;
  /** The user's requests of a batch from its window, by batch id, until the batch takes them. */
  private readonly batchRequests = new Map<string, SchoolBatchRequests>();
  /** Downloads under way: a progress report then opens no backend process of its own. */
  private downloads = 0;
  /** 并行下载: the batch's backend while its first download opens it; the downloads at once wait for it. */
  private opening?: Promise<ActiveSession>;
  /** The backend answered once that it takes no paper lists: none are sent again. */
  private papersUnsupported = false;
  /**
   * The download browser did not start where this command runs, without its own sandbox either (chrome_sandbox_blocked):
   * it would not while the command runs, so no later download of this client starts it again (record 732).
   */
  private chromeBlocked = false;

  async withBatchSession<T>(run: (backend: SchoolBackend) => Promise<T>): Promise<T> {
    const scoped = new SchoolBackendClient({
      command: this.commandSource, args: this.args, profileDir: this.profileDir,
      startupTimeoutMs: this.startupTimeoutMs, toolTimeoutMs: this.toolTimeoutMs,
      downloadTimeoutMs: this.downloadTimeoutMs, cleanupTimeoutMs: this.cleanupTimeoutMs,
    });
    scoped.keepBatchBrowser = true;
    try {
      return await run(scoped);
    } finally {
      await scoped.closeProgressSession();
      const session = scoped.retainedSession;
      if (session) {
        await scoped.closeBatchBrowser(session);
        if (await scoped.closeSession(session)) {
          unlinkSync(join(scoped.profileDir, DOWNLOAD_LOCK_FILE));
        } else {
          throw new SchoolCleanupError();
        }
      }
    }
  }

  /** The executable a new backend process runs. */
  private get command(): string {
    const command = typeof this.commandSource === "function" ? this.commandSource() : this.commandSource;
    return command || "paper-search-school";
  }

  constructor(options: SchoolBackendClientOptions = {}) {
    this.commandSource = options.command || "paper-search-school";
    this.args = [...(options.args || ["run"])];
    this.profileDir = resolve(
      options.profileDir || resolveDefaultSchoolProfileDir(),
    );
    this.startupTimeoutMs = positiveTimeout(
      options.startupTimeoutMs,
      SCHOOL_STARTUP_TIMEOUT_MS,
    );
    this.toolTimeoutMs = positiveTimeout(
      options.toolTimeoutMs,
      SCHOOL_TOOL_TIMEOUT_MS,
    );
    this.downloadTimeoutMs = positiveTimeout(
      options.downloadTimeoutMs,
      SCHOOL_DOWNLOAD_TIMEOUT_MS,
    );
    this.cleanupTimeoutMs = positiveTimeout(
      options.cleanupTimeoutMs,
      SCHOOL_CLEANUP_TIMEOUT_MS,
    );
  }

  async probe(signal?: AbortSignal): Promise<SchoolReadiness> {
    let session: ActiveSession | undefined;
    let readiness: SchoolReadiness;

    try {
      session = await this.openSession(signal);
      readiness = session.readiness;
    } catch (error) {
      readiness = classifyStartupError(error, signal);
    }

    if (session && !(await this.closeSession(session))) {
      return incompatible(
        "cleanup_failed",
        "School backend MCP process cleanup failed.",
      );
    }
    return readiness;
  }

  async downloadLegalDoi(
    request: SchoolDownloadRequest,
  ): Promise<SchoolInvocationOutcome> {
    // Each later paper says so at once; the first one's note says what to do.
    if (this.chromeBlocked) {
      return { kind: "attempt_error", identifier: request.identifier, code: CHROME_SANDBOX_BLOCKED,
        message: "The download browser cannot start where this command runs; not tried again.",
        trace: { chromeBlockedBefore: true } };
    }
    this.downloads += 1;
    try {
      const outcome = await this.download(request);
      if (outcome.kind === "attempt_error" && outcome.code === CHROME_SANDBOX_BLOCKED) {
        // Another window's paper said it first (并行下载): this one's note is a later paper's.
        const before = this.chromeBlocked;
        this.chromeBlocked = true;
        if (before) return { ...outcome, trace: { ...outcome.trace, chromeBlockedBefore: true } };
      }
      // A batch's paper whose backend exited under it (并行下载: another window's browser got stuck and the backend
      // ended, Windows 2026-12-07: four papers in other windows failed as invalid_download_result): once more, on the
      // batch's next backend. Twice, it fails as backend_exited.
      if (!(outcome.kind === "attempt_error" && outcome.code === SCHOOL_BACKEND_EXITED) || !this.keepBatchBrowser
          || !request.batch || request.signal?.aborted) return outcome;
      process.stderr.write(`[学校订阅] 下载后端中途退出，换一个新的后端重下这一篇：${outcome.identifier}\n`);
      return await this.download(request);
    } finally {
      this.downloads -= 1;
    }
  }

  private async download(
    request: SchoolDownloadRequest,
  ): Promise<SchoolInvocationOutcome> {
    // A CNKI article by CNKI's own id (cnki.ts): its export id keeps its case.
    const cnki = isCnkiId(request.identifier);
    const validation = cnki ? undefined : sanitizeDoi(request.identifier);
    if (validation && !validation.valid) {
      return {
        kind: "attempt_error",
        identifier: "",
        code: "invalid_identifier",
        message: "A valid DOI is required for school subscription downloads.",
      };
    }
    const identifier = validation ? validation.sanitized.toLowerCase() : request.identifier.trim();
    // 并行下载: a batch's downloads at once share its one backend. While the first one opens it the others wait for it;
    // one whose browser broke closes once its last download ends, and the next download opens another.
    for (;;) {
      if (this.opening) {
        await this.opening.catch(() => undefined);
        continue;
      }
      const retained = this.retainedSession;
      if (retained?.broken) {
        await retained.closed;
        continue;
      }
      break;
    }
    // This one opens the batch's backend: the downloads coming meanwhile wait for it, claimed before any wait of its own.
    let claim: { resolve: (session: ActiveSession) => void; reject: (error: unknown) => void } | undefined;
    if (!this.retainedSession && this.keepBatchBrowser && request.batch) {
      const opening = new Promise<ActiveSession>((resolve, reject) => { claim = { resolve, reject }; });
      opening.catch(() => undefined);
      this.opening = opening;
    }
    const settleClaim = (session?: ActiveSession, error?: unknown) => {
      if (!claim) return;
      if (session) claim.resolve(session);
      else claim.reject(error ?? new Error("School backend not opened."));
      claim = undefined;
      this.opening = undefined;
    };
    // A download opens its own session and takes the profile lock as before.
    await this.closeProgressSession();

    // Cross-process exclusion covers cache clear, browser use, and child cleanup.
    const lockPath = join(this.profileDir, DOWNLOAD_LOCK_FILE);
    try {
      if (!this.retainedSession) takeDownloadLock(this.profileDir);
    } catch (error) {
      settleClaim(undefined, error);
      return attemptError(
        identifier,
        (error as NodeJS.ErrnoException).code === "EEXIST"
          ? "profile_busy"
          : "profile_unavailable",
        "School backend profile is busy or unavailable.",
      );
    }

    let session = this.retainedSession;
    let outcome: SchoolInvocationOutcome;

    try {
      session ??= await this.openSession(request.signal);
      // A batch's backend from its first download on: its other lane's progress
      // reports use it meanwhile (whether it stays is decided below).
      if (this.keepBatchBrowser && session.batchSupport.keepBrowser && request.batch) this.retainedSession = session;
      settleClaim(session);
      session.users = (session.users ?? 0) + 1;
      try {
        if (session.readiness.state !== "available") {
          outcome = { kind: "backend_unavailable", readiness: session.readiness };
        } else {
          outcome = await this.clearThenDownload(session, identifier, request);
        }
      } finally {
        session.users -= 1;
      }
    } catch (error) {
      settleClaim(undefined, error);
      if (isAbortError(error, request.signal)) {
        outcome = attemptError(
          identifier,
          "cancelled",
          "School backend download was cancelled.",
        );
      } else {
        outcome = {
          kind: "backend_unavailable",
          readiness: classifyStartupError(error, request.signal),
        };
      }
    }

    if (session && this.keepBatchBrowser && session.batchSupport.keepBrowser && request.batch &&
        !session.transport.exitedUnexpectedly && !session.broken && canReuseBatchBrowser(outcome)) {
      this.retainedSession = session;
      return outcome;
    }
    if (session && !session.broken) {
      // Not reused: no download starts on it any more (the next one waits until it has closed and opens another).
      session.broken = true;
      session.closed = new Promise<void>((resolve) => { session!.settleClosed = resolve; });
    }
    // Other windows' downloads still on it: the last of them closes it (its browser is gone for them too).
    if (session && (session.users ?? 0) > 0) return outcome;
    try {
      return await this.closeAfterDownload(session, outcome, identifier, lockPath);
    } finally {
      if (this.retainedSession === session) this.retainedSession = undefined;
      session?.settleClosed?.();
    }
  }

  /**
   * CNKI's search (school_cnki_search) in the download browser: on the batch's backend when one is open, else on one
   * of its own that holds the profile's lock as a download does and closes after it.
   */
  async cnkiSearch(request: CnkiSearchRequest): Promise<CnkiSearchOutcome> {
    const query = String(request.query ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    const conditions = (request.conditions ?? []).slice(0, CNKI_MAX_CONDITIONS);
    if (!query && !conditions.length) return { kind: "failed", reason: "empty_query" };
    const field = request.field && (CNKI_FIELDS as readonly string[]).includes(request.field) ? request.field : "SU";
    const pages = Math.min(CNKI_MAX_PAGES, Math.max(1, Math.trunc(Number(request.pages) || 1)));
    const type = request.type && (CNKI_TYPES as readonly string[]).includes(request.type) ? request.type : "all";
    const year = (value: unknown) => (Number.isSafeInteger(value) ? Number(value) : 0);
    const combined = {
      ...(conditions.length ? { conditions } : {}),
      ...(year(request.yearFrom) ? { year_from: year(request.yearFrom) } : {}),
      ...(year(request.yearTo) ? { year_to: year(request.yearTo) } : {}),
      ...(request.degree ? { degree: request.degree } : {}),
    };
    const search = async (session: ActiveSession): Promise<CnkiSearchOutcome> => {
      if (session.readiness.state !== "available") return { kind: "backend_unavailable", readiness: session.readiness };
      if (!session.batchSupport.cnkiSearchTool) return { kind: "update_needed" };
      // One kind of literature, or a combined search, asks a backend that knows it.
      if (type !== "all" && !session.batchSupport.cnkiKindField) return { kind: "update_needed" };
      if (Object.keys(combined).length && !session.batchSupport.cnkiConditionsField) return { kind: "update_needed" };
      assertProtocolIntegrity(session.protocolState);
      const result = await session.client.callTool(
        { name: CNKI_SEARCH_TOOL, arguments: { ...(query ? { query } : {}), field, pages, ...(type !== "all" ? { kind: type } : {}),
          ...combined, ...(request.diagnosticsDir ? { diagnostics_dir: resolve(request.diagnosticsDir) } : {}) } },
        undefined, requestOptions(this.downloadTimeoutMs, request.signal));
      assertProtocolIntegrity(session.protocolState);
      return cnkiToolOutcome(result);
    };
    const retained = this.retainedSession;
    if (retained && !retained.broken) {
      try {
        return await search(retained);
      } catch (error) {
        return { kind: "failed", reason: isAbortError(error, request.signal) ? "cancelled" : "cnki_search_failed" };
      }
    }
    await this.closeProgressSession();
    const lockPath = join(this.profileDir, DOWNLOAD_LOCK_FILE);
    try {
      takeDownloadLock(this.profileDir);
    } catch (error) {
      return { kind: "failed", reason: (error as NodeJS.ErrnoException).code === "EEXIST" ? "profile_busy" : "profile_unavailable" };
    }
    let session: ActiveSession | undefined;
    let outcome: CnkiSearchOutcome;
    try {
      session = await this.openSession(request.signal);
      outcome = await search(session);
    } catch (error) {
      outcome = isAbortError(error, request.signal) ? { kind: "failed", reason: "cancelled" }
        : session ? { kind: "failed", reason: "cnki_search_failed" }
        : { kind: "backend_unavailable", readiness: classifyStartupError(error, request.signal) };
    }
    if (session && !(await this.closeSession(session))) {
      // A failed cleanup keeps the lock for inspection, as a download's does.
      return { kind: "backend_unavailable", readiness: incompatible("cleanup_failed", "School backend MCP process cleanup failed.") };
    }
    try {
      unlinkSync(lockPath);
    } catch {
      // The search's answer stands; the next download reports a lock it cannot take.
    }
    return outcome;
  }

  /** A download's backend closed after it (not reused), and the profile's lock let go. */
  private async closeAfterDownload(session: ActiveSession | undefined, outcome: SchoolInvocationOutcome,
    identifier: string, lockPath: string): Promise<SchoolInvocationOutcome> {
    if (session && !(await this.closeSession(session))) {
      return {
        kind: "backend_unavailable",
        readiness: incompatible(
          "cleanup_failed",
          "School backend MCP process cleanup failed.",
        ),
      };
    }
    // openSession also performs cleanup on startup failure; retain its lock if
    // that cleanup failed even though no ActiveSession was returned to us.
    if (
      outcome.kind === "backend_unavailable" &&
      outcome.readiness.code === "cleanup_failed"
    )
      return outcome;
    // A failed cleanup intentionally retains the lock for operator inspection.
    try {
      unlinkSync(lockPath);
    } catch {
      return attemptError(
        identifier,
        "profile_unavailable",
        "School backend profile lock could not be released.",
      );
    }
    return outcome;
  }

  /**
   * Update batch progress on the retained session, or on a short progress-only
   * session if the browser has not been opened.
   */
  async reportBatchProgress(
    update: SchoolBatchUpdate,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const count = (value: number) => Number.isSafeInteger(value) && value >= 0;
    if (
      typeof update.id !== "string" ||
      !update.id.trim() ||
      update.id.length > 128 ||
      ![update.total, update.done, update.succeeded, update.failed,
        ...(update.later ? [update.later.noAccess, update.later.unexplained, update.later.blocked, update.later.login] : [])].every(
        count,
      ) ||
      update.total < 1 ||
      update.done > update.total ||
      (update.hourly && !update.hourly.every((hold) => typeof hold.publisher === "string" && !!hold.publisher.trim()
        && Number.isFinite(hold.until) && hold.until > 0))
    ) {
      return false;
    }
    const current = update.current ? sanitizeDoi(update.current) : undefined;
    // The lanes line rides on the batch's backend once there, never starting one of its own; so does a report of the
    // papers held for a later try alone, sent only to a backend that shows them, and one of the publishers' hourly
    // limits the batch waits for (a backend that cannot show them has no 终止 to hear either).
    return this.report(update.lanes === undefined && !update.laterOnly && !update.hourly, signal, async (session) => {
      if (!session.batchSupport.progressTool || (update.lanes !== undefined && !session.batchSupport.progressLanes)
        || (update.laterOnly && !session.batchSupport.progressLater) || (update.hourly && !session.batchSupport.progressHourly)) {
        return false;
      }
      assertProtocolIntegrity(session.protocolState);
      const result = await session.client.callTool(
        {
          name: "school_batch_progress",
          arguments: {
            batch_id: update.id,
            total: update.total,
            done: update.done,
            succeeded: update.succeeded,
            failed: update.failed,
            current: current?.valid ? current.sanitized.toLowerCase() : "",
            finished: update.finished,
            ...(update.finished && update.results && session.batchSupport.progressResults
              ? { results: update.results } : {}),
            ...(!update.finished && session.batchSupport.progressPhase
              ? { phase: update.phase ?? "", channel: update.channel ?? "" } : {}),
            ...(!update.finished && update.lanes !== undefined ? { lanes: update.lanes } : {}),
            ...(update.held !== undefined && session.batchSupport.progressHeld ? { held: update.held } : {}),
            ...(update.heldWait && session.batchSupport.progressHeldWait ? { held_wait: true } : {}),
            ...(update.later && session.batchSupport.progressLater ? { later: laterArgument(update.later) } : {}),
            ...(update.switchTo && session.batchSupport.progressLater ? { switch_to: update.switchTo } : {}),
            ...(update.hourly
              ? { hourly: update.hourly.map((hold) => ({ publisher: hold.publisher, until: Math.round(hold.until / 1000) })) } : {}),
          },
        },
        undefined,
        requestOptions(this.toolTimeoutMs, signal),
      );
      assertProtocolIntegrity(session.protocolState);
      this.noteBatchRequests(update.id, result);
      return batchProgressUpdated(result);
    });
  }

  /** Whether the window can show held publishers with a button to go on (``held``). */
  async holdSupported(): Promise<boolean> {
    return this.report(true, undefined, async (session) => session.batchSupport.progressHeld === true);
  }

  takeBatchRequests(batchId: string): SchoolBatchRequests {
    const requests = this.batchRequests.get(batchId) ?? { resume: [], stop: false };
    this.batchRequests.delete(batchId);
    return requests;
  }

  /** The user's requests a progress report's answer brought ("resume", "stop"), kept until taken. */
  private noteBatchRequests(batchId: string, result: unknown): void {
    const answer = batchProgressAnswer(result);
    const resume = Array.isArray(answer?.resume) ? answer.resume.filter((key): key is string => typeof key === "string") : [];
    if (!resume.length && answer?.stop !== true) return;
    const kept = this.batchRequests.get(batchId) ?? { resume: [], stop: false };
    this.batchRequests.set(batchId, { resume: [...new Set([...kept.resume, ...resume])], stop: kept.stop || answer?.stop === true });
  }

  /**
   * While the batch waits (the hourly limit the user set): its browser loads the last
   * saved paper's article page again, so the publisher's institutional session does
   * not lapse (Wiley: about half an hour without a request, 2026-11-12). Only on the
   * backend the batch already has, never starting one.
   */
  async keepSession(signal?: AbortSignal, window?: number): Promise<boolean> {
    const session = this.retainedSession;
    if (!session || session.readiness.state !== "available" || !session.batchSupport.keepSessionTool) return false;
    try {
      assertProtocolIntegrity(session.protocolState);
      const result = await session.client.callTool(
        { name: "school_keep_session", arguments: window && session.batchSupport.parallelWindows ? { window } : {} },
        undefined,
        // Loading the page and letting it settle back on the article's site take up to 52 s.
        requestOptions(Math.max(this.toolTimeoutMs, KEEP_SESSION_TOOL_TIMEOUT_MS), signal),
      );
      assertProtocolIntegrity(session.protocolState);
      return sessionKept(result);
    } catch {
      return false;
    }
  }

  /** 并行下载: window ``window`` of the batch closes, no longer needed. Only on the backend the batch already has. */
  async closeWindow(window: number): Promise<boolean> {
    const session = this.retainedSession;
    if (!session || session.broken || session.readiness.state !== "available" || !session.batchSupport.parallelWindows
        || !Number.isSafeInteger(window) || window < 1) return false;
    try {
      assertProtocolIntegrity(session.protocolState);
      const result = await session.client.callTool(
        { name: CLOSE_WINDOW_TOOL, arguments: { window } }, undefined, requestOptions(this.cleanupTimeoutMs));
      assertProtocolIntegrity(session.protocolState);
      const content = (result as { content?: unknown })?.content;
      const block = Array.isArray(content) && content.length === 1 ? content[0] as { type?: unknown; text?: unknown } : undefined;
      return block?.type === "text" && typeof block.text === "string" && (JSON.parse(block.text) as { closed?: unknown }).closed === true;
    } catch {
      return false;
    }
  }

  /**
   * While the batch waits for the hourly limit the user set: how long ``publisher`` still waits
   * under the setting as it is now (2026-11-19). Only on the backend the batch already has,
   * never starting one; undefined when it cannot say.
   */
  async hourlyWait(publisher: string, signal?: AbortSignal): Promise<{ waitSec: number; limit: number } | undefined> {
    const session = this.retainedSession;
    if (!session || session.readiness.state !== "available" || !session.batchSupport.hourlyWaitTool) return undefined;
    try {
      assertProtocolIntegrity(session.protocolState);
      const result = await session.client.callTool(
        { name: "school_hourly_wait", arguments: { publisher } }, undefined, requestOptions(this.toolTimeoutMs, signal));
      assertProtocolIntegrity(session.protocolState);
      return hourlyWaitAnswer(result);
    } catch {
      return undefined;
    }
  }

  /**
   * The schools a batch's papers without access are tried with at its end, and whether it takes one journal's papers
   * one after another (school_switch_state), on its backend.
   */
  async schoolSwitch(signal?: AbortSignal): Promise<{ schools: SchoolTurn[]; group: boolean; retry: boolean;
    parallel?: SchoolParallel } | undefined> {
    const session = this.retainedSession;
    if (!session || session.readiness.state !== "available" || !session.batchSupport.switchStateTool) return undefined;
    return this.switchState(session, signal);
  }

  /** 同时下载 (school_switch_state's ``parallel``), on a backend process the batch already has (never one of its own). */
  async parallelSetting(signal?: AbortSignal): Promise<SchoolParallel | undefined> {
    const session = this.retainedSession ?? this.progressSession;
    if (!session || session.broken || session.readiness.state !== "available" || !session.batchSupport.switchStateTool
        || !session.batchSupport.parallelWindows) return undefined;
    return (await this.switchState(session, signal))?.parallel;
  }

  private async switchState(session: ActiveSession, signal?: AbortSignal): Promise<{ schools: SchoolTurn[]; group: boolean;
    retry: boolean; parallel?: SchoolParallel } | undefined> {
    try {
      assertProtocolIntegrity(session.protocolState);
      const result = await session.client.callTool(
        { name: "school_switch_state", arguments: {} }, undefined, requestOptions(this.toolTimeoutMs, signal));
      assertProtocolIntegrity(session.protocolState);
      const content = (result as { content?: unknown })?.content;
      const block = Array.isArray(content) && content.length === 1 ? content[0] as { type?: unknown; text?: unknown } : undefined;
      if ((result as { isError?: unknown })?.isError === true || block?.type !== "text" || typeof block.text !== "string") return undefined;
      const state = JSON.parse(block.text) as { schools?: unknown; group?: unknown; retry?: unknown; parallel?: unknown };
      const listed = state.schools;
      // Names to show and entityIDs to name them by; anything else is left out.
      const schools = (Array.isArray(listed) ? listed : []).flatMap((entry) => {
        const { name, entity_id: entityId } = (entry ?? {}) as { name?: unknown; entity_id?: unknown };
        return typeof name === "string" && name.trim() && name.length <= 200 && typeof entityId === "string" && /^https?:\/\/\S{1,500}$/.test(entityId)
          ? [{ name: name.trim(), entityId }] : [];
      });
      // 同时下载 only where this backend can run a batch's papers in windows of their own.
      const parallel = session.batchSupport.parallelWindows ? parallelAnswer(state.parallel) : undefined;
      return { schools, group: state.group === true, retry: state.retry === true, ...(parallel ? { parallel } : {}) };
    } catch {
      return undefined;
    }
  }

  /** The batch's papers for the window's lists, on the backend the batch already has. */
  async reportBatchPapers(
    update: SchoolBatchPapers,
    last = false,
  ): Promise<boolean> {
    if (this.papersUnsupported || typeof update.id !== "string" || !update.id.trim() || update.id.length > 128) {
      return false;
    }
    return this.report(last, undefined, async (session) => {
      if (!session.batchSupport.papersTool) {
        this.papersUnsupported = true;
        return false;
      }
      assertProtocolIntegrity(session.protocolState);
      const result = await session.client.callTool(
        { name: "school_batch_papers", arguments: { batch_id: update.id, folder: update.folder, papers: update.papers } },
        undefined,
        requestOptions(this.toolTimeoutMs),
      );
      assertProtocolIntegrity(session.protocolState);
      return batchProgressUpdated(result);
    });
  }

  /**
   * A report on the batch's backend: its retained session, the session kept for
   * reports until the first download, or a short one of its own (``mayOpen``).
   */
  private async report(
    mayOpen: boolean,
    signal: AbortSignal | undefined,
    call: (session: ActiveSession) => Promise<boolean>,
  ): Promise<boolean> {
    let session = this.retainedSession ?? this.progressSession;
    // A download is opening its own backend process; a second one only for a
    // report would write the same window's state.
    if (!session && (this.downloads || !mayOpen)) return false;
    let opened = false;
    let updated = false;
    try {
      if (!session) {
        session = await this.openSession(signal);
        opened = true;
        // One backend process serves a batch's reports until its first download.
        if (this.keepBatchBrowser && !this.downloads) this.progressSession = session;
      }
      if (session.readiness.state === "available") updated = await call(session);
    } catch {
      updated = false;
      if (session && session === this.progressSession) {
        await this.closeProgressSession();
        session = undefined;
      }
    }
    // Only a process opened for this report, and not kept for the next ones.
    if (opened && session && session !== this.progressSession &&
        !(await this.closeSession(session))) return false;
    return updated;
  }

  private async closeProgressSession(): Promise<void> {
    const session = this.progressSession;
    if (!session) return;
    this.progressSession = undefined;
    // Progress is optional: a failed cleanup does not fail the batch.
    await this.closeSession(session).catch(() => false);
  }

  private async clearThenDownload(
    session: ActiveSession,
    identifier: string,
    request: SchoolDownloadRequest,
  ): Promise<SchoolInvocationOutcome> {
    // A backend from before the Markdown full text saves no page: a visit for the page
    // alone would open the article for nothing (a PaperSearch upgrade whose extension
    // was not updated with it, 2026-11-15). A visit for the PDF goes on without the page.
    if (request.fulltext === "only" && !session.batchSupport.fulltextField) {
      return { kind: "attempt_error", identifier, code: SCHOOL_UPDATE_NEEDED, message: SCHOOL_UPDATE_NEEDED_MESSAGE };
    }
    // The school the user named for this batch: a backend that cannot take it would use the
    // configured one instead, so it is not asked (2026-11-17).
    if (request.school && !session.batchSupport.schoolField) {
      return { kind: "attempt_error", identifier, code: SCHOOL_UPDATE_NEEDED, message: SCHOOL_UPDATE_NEEDED_MESSAGE };
    }
    try {
      assertProtocolIntegrity(session.protocolState);
      const clearResult = await session.client.callTool(
        {
          name: "school_cache_clear",
          arguments: { identifier },
        },
        undefined,
        requestOptions(this.toolTimeoutMs, request.signal),
      );
      assertProtocolIntegrity(session.protocolState);
      normalizeCacheClearResult(clearResult);
    } catch (error) {
      if (isAbortError(error, request.signal)) {
        return attemptError(
          identifier,
          "cancelled",
          "School backend download was cancelled.",
        );
      }
      if (backendGone(session, error)) {
        return attemptError(identifier, SCHOOL_BACKEND_EXITED, "School backend exited during the download.");
      }
      return {
        kind: "backend_unavailable",
        readiness: incompatible(
          "cache_clear_failed",
          "School backend DOI-scoped cache clear failed.",
        ),
      };
    }

    let receivingProgress = true;
    let lastProgress = 0;
    let lastStage = "";
    try {
      assertProtocolIntegrity(session.protocolState);
      const downloadResult = await session.client.callTool(
        {
          name: "school_download",
          arguments: {
            ...createSchoolDownloadArguments(
              identifier,
              request.outputDir,
              session.downloadStrategy,
              session.batchSupport.downloadFields ? request.batch : undefined,
              session.batchSupport.supplementsField ? request.supplements : undefined,
              session.batchSupport.userWaitField ? request.userWait : undefined,
              session.batchSupport.diagnosticsDirField ? request.diagnosticsDir : undefined,
              session.batchSupport.titleField ? request.title : undefined,
              session.batchSupport.fulltextField ? request.fulltext : undefined,
              session.batchSupport.schoolField ? request.school : undefined,
              session.batchSupport.doiField && isCnkiId(identifier) && request.doi && sanitizeDoi(request.doi).valid
                ? sanitizeDoi(request.doi).sanitized : undefined,
            ),
            ...(this.keepBatchBrowser && session.batchSupport.keepBrowser && request.batch ? { keep_browser: true } : {}),
            // 并行下载: the batch's window for this paper, and whether the batch runs its papers at once.
            ...(this.keepBatchBrowser && session.batchSupport.parallelWindows && request.batch && request.window !== undefined
              ? { window: request.window, ...(request.parallel ? { parallel: true } : {}) } : {}),
          },
        },
        undefined,
        {
          ...requestOptions(this.downloadTimeoutMs, request.signal),
          // The SDK supplies a request-specific _meta.progressToken, outside
          // the seven fixed download arguments. Old servers may ignore it.
          onprogress: (value) => {
            if (!receivingProgress || request.signal?.aborted) return;
            if (
              !Number.isSafeInteger(value.progress) ||
              value.progress <= lastProgress
            )
              return;
            const event = decodeSchoolProgress(value, identifier);
            if (!event) return;
            lastProgress = value.progress;
            if (event.stage === lastStage) return;
            lastStage = event.stage;
            try {
              request.onProgress?.(event);
            } catch {
              // An optional UI observer cannot change the download outcome.
            }
          },
        },
      );
      assertProtocolIntegrity(session.protocolState);
      return normalizeDownloadResult(downloadResult, identifier, request.outputDir,
        session.batchSupport.diagnosticsDirField ? request.diagnosticsDir : undefined);
    } catch (error) {
      if (isAbortError(error, request.signal)) {
        return attemptError(
          identifier,
          "cancelled",
          "School backend download was cancelled.",
        );
      }
      if (isTimeoutError(error)) {
        return attemptError(
          identifier,
          "download_timeout",
          "School backend download timed out.",
        );
      }
      if (backendGone(session, error)) {
        return attemptError(identifier, SCHOOL_BACKEND_EXITED, "School backend exited during the download.");
      }
      // What the call met, kept in the paper's record (errorDetail).
      if (error instanceof SchoolToolResultError) {
        return attemptError(
          identifier,
          "invalid_download_result",
          "School backend returned an unusable download result." + (error.detail ? ` ${error.detail}` : ""),
        );
      }
      const detail = errorDetail(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
      return attemptError(
        identifier,
        "invalid_download_result",
        "School backend download failed." + (detail ? ` ${detail}` : ""),
      );
    } finally {
      receivingProgress = false;
    }
  }

  private async openSession(signal?: AbortSignal): Promise<ActiveSession> {
    mkdirSync(this.profileDir, { recursive: true, mode: 0o700 });
    const startupDeadline = Date.now() + this.startupTimeoutMs;
    const transport = new TrackedStdioClientTransport(
      {
        command: this.command,
        args: this.args,
        env: {
          // The platform's basics, PROGRAMFILES(X86) among them on Windows; never PaperSearch's keys.
          ...backendBaseEnvironment(),
          ...SCHOOL_BACKEND_UTF8_ENV,
          SCHOOL_DATA_DIR: this.profileDir,
          PAPER_SEARCH_CONFIG_FILE: getConfigPath(),
          // The progress window's key test runs this same CLI.
          PAPER_SEARCH_CLI: paperSearchCommand(),
          // This command's version (package.json's, config/version.ts): the settings window's update check, the Markdown report.
          ...(paperSearchVersion() ? { PAPER_SEARCH_VERSION: paperSearchVersion() } : {}),
          // The settings window shows whether PaperSearch Pro is installed (pro_status.py).
          PAPER_SEARCH_PRO_PATH: markdownProEntry(),
          // Whether it has the Markdown page at all: this command's edition (config/edition.ts).
          [PRO_FEATURES_ENV]: proFeatures() ? "1" : "0",
          // PaperSearch Pro's school sign-in, once this command has prepared it (markdown/pro.ts).
          ...schoolLoginEnv(),
        },
        stderr: "pipe",
      },
      startupDeadline,
      signal,
    );
    transport.stderr?.on("data", () => {
      // Drain upstream diagnostics without forwarding cookies, tokens, URLs, or profile content.
    });

    const client = new StdioRpcClient({ name: "papersearch", version: paperSearchVersion() || "0.0.0" });
    const protocolState = { failed: false };
    client.onerror = () => {
      protocolState.failed = true;
    };

    try {
      await withinStartupDeadline(
        client.connect(
          transport,
          requestOptions(remainingTimeout(startupDeadline), signal),
        ),
        startupDeadline,
        signal,
      );
      assertProtocolIntegrity(protocolState);
      const tools: SchoolToolDefinition[] = [];
      const seenCursors = new Set<string>();
      let cursor: string | undefined;
      do {
        const result = await client.listTools(
          cursor === undefined ? undefined : { cursor },
          requestOptions(remainingTimeout(startupDeadline), signal),
        );
        assertProtocolIntegrity(protocolState);
        tools.push(...result.tools);
        cursor = result.nextCursor;
        if (cursor !== undefined) {
          if (seenCursors.has(cursor) || seenCursors.size >= 64) {
            throw new SchoolToolListError();
          }
          seenCursors.add(cursor);
        }
      } while (cursor !== undefined);
      if (await transport.waitForUnexpectedExit(25)) {
        throw new SchoolProcessExitError(transport.exitCode);
      }
      const readiness = validateSchoolContract(
        client.getServerVersion()?.name,
        tools,
      );
      const downloadTool = tools.find(
        (tool) => tool.name === "school_download",
      );
      const downloadStrategy =
        readiness.state === "available" && downloadTool
          ? selectSchoolDownloadStrategy(downloadTool.inputSchema)
          : "legal_only";
      const batchSupport =
        readiness.state === "available"
          ? selectSchoolBatchSupport(tools, downloadStrategy)
          : NO_BATCH_SUPPORT;
      return {
        client,
        transport,
        readiness,
        downloadStrategy,
        batchSupport,
        protocolState,
      };
    } catch (error) {
      const failure =
        transport.missingExecutable ??
        (transport.exitedUnexpectedly &&
        !shouldPreserveStartupError(error, signal)
          ? new SchoolProcessExitError(transport.exitCode)
          : error);
      if (!(await this.closeRaw(client, transport))) {
        throw new SchoolCleanupError();
      }
      throw failure;
    }
  }

  private async closeSession(session: ActiveSession): Promise<boolean> {
    return this.closeRaw(session.client, session.transport);
  }

  private async closeBatchBrowser(session: ActiveSession): Promise<void> {
    try {
      await session.client.callTool({ name: CLOSE_BATCH_BROWSER, arguments: {} }, undefined,
        requestOptions(this.cleanupTimeoutMs));
    } catch {
      // Closing the owning process also closes its Playwright pipe.
    }
  }

  private async closeRaw(
    client: StdioRpcClient,
    transport: TrackedStdioClientTransport,
  ): Promise<boolean> {
    const cleanupDeadline = Date.now() + this.cleanupTimeoutMs;
    const killReserve = Math.min(
      500,
      Math.max(20, Math.floor(this.cleanupTimeoutMs / 2)),
    );
    const gracefulBudget = Math.max(1, this.cleanupTimeoutMs - killReserve);
    transport.beginClose();
    await settlesWithin(client.close(), gracefulBudget);

    if (!transport.hasExited()) {
      transport.kill("SIGTERM");
      await transport.waitForExit(
        Math.min(250, Math.floor(remainingMillis(cleanupDeadline) / 2)),
      );
    }
    if (!transport.hasExited()) {
      transport.kill("SIGKILL");
      await transport.waitForExit(remainingMillis(cleanupDeadline));
    }

    return transport.hasExited();
  }
}

/** 同时下载 as the backend said it: whole numbers of at least 1, its prefixes' publishers as names; undefined if unusable. */
function parallelAnswer(raw: unknown): SchoolParallel | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { publishers, per_publisher: perPublisher, prefixes } = raw as { publishers?: unknown; per_publisher?: unknown; prefixes?: unknown };
  const count = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value >= 1 ? value : undefined);
  if (count(publishers) === undefined || count(perPublisher) === undefined) return undefined;
  const table: Record<string, string> = {};
  if (prefixes && typeof prefixes === "object") {
    for (const [prefix, name] of Object.entries(prefixes as Record<string, unknown>)) {
      if (/^10\.\d{4,9}$/.test(prefix) && typeof name === "string" && name.trim() && name.length <= 100) table[prefix] = name.trim();
    }
  }
  return { publishers: count(publishers)!, perPublisher: count(perPublisher)!, prefixes: table };
}

function canReuseBatchBrowser(outcome: SchoolInvocationOutcome): boolean {
  if (outcome.kind === "backend_unavailable") return false;
  // browser_connection_lost: the driver process is gone, and every later call of this backend
  // failed at once (Windows, 2026-11-18: 88 papers in two minutes).
  const broken = (code?: string) => code === "browser_unresponsive" || code === "browser_operation_timeout" ||
    code === "browser_connection_lost" || code === SCHOOL_BACKEND_EXITED;
  if (broken(outcome.trace?.state) || outcome.supplements?.some((file) => broken(file.reason))) return false;
  // Its watchdog ended the browser's calls after the PDF was saved: the Markdown's visit for the page
  // alone went to it and failed within seconds (IEEE, 2026-11-18).
  if (outcome.trace?.browserStopped) return false;
  if (outcome.kind === "success") return true;
  // A site's verification timeout ended normally. Only a stalled transport
  // (no completed browser diagnostic) needs a new process for the next item.
  return !broken(outcome.code) && outcome.code !== "cancelled" && outcome.code !== "invalid_download_result" &&
    (outcome.code !== "download_timeout" || outcome.trace?.state === "challenge_or_viewer_timeout");
}

/** One backend at a time per profile: downloads, and updating the extension, hold this lock. */
export const DOWNLOAD_LOCK_FILE = ".paper-search-download.lock";

/**
 * Take the profile's download lock, or throw (``EEXIST`` while another process
 * holds it). A lock is reclaimed only when its owner has exited and no browser
 * still holds a profile: the browser may outlive the process that started it.
 */
export function takeDownloadLock(profileDir: string): string {
  const lockPath = join(profileDir, DOWNLOAD_LOCK_FILE);
  mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  if (existsSync(lockPath) && isStaleDownloadLock(lockPath, profileDir)) {
    unlinkSync(lockPath);
    process.stderr.write("[学校订阅] 已回收上次异常退出留下的下载锁。\n");
  }
  const descriptor = openSync(lockPath, "wx", 0o600);
  try {
    writeFileSync(descriptor, `${JSON.stringify({ pid: process.pid })}\n`);
  } catch (error) {
    unlinkSync(lockPath);
    throw error;
  } finally {
    closeSync(descriptor);
  }
  return lockPath;
}

/**
 * True when the lock's recorded owner process no longer exists and no
 * browser profile under ``profileDir/browser_profiles`` is held by a live
 * process (Chrome keeps a ``SingletonLock`` symlink to "host-pid" on macOS and
 * Linux). Anything unreadable or unexpected counts as not stale.
 */
export function isStaleDownloadLock(lockPath: string, profileDir: string): boolean {
  let owner: number;
  try {
    owner = Number((JSON.parse(readFileSync(lockPath, "utf8")) as { pid?: unknown }).pid);
  } catch {
    return false;
  }
  if (!Number.isSafeInteger(owner) || owner <= 0 || processAlive(owner)) return false;
  return !browserProfileInUse(profileDir);
}

/**
 * True when a browser profile under ``profileDir/browser_profiles`` is held by a
 * live process (Chrome's ``SingletonLock`` symlink to "host-pid" on macOS and
 * Linux); a lock that cannot be read counts as held.
 */
export function browserProfileInUse(profileDir: string): boolean {
  const profiles = join(profileDir, "browser_profiles");
  let entries: string[] = [];
  try {
    entries = readdirSync(profiles);
  } catch {
    return false; // no browser profiles at all
  }
  for (const entry of entries) {
    let target: string;
    try {
      target = readlinkSync(join(profiles, entry, "SingletonLock"));
    } catch {
      continue; // no Chrome lock in this profile
    }
    const pid = Number(/-(\d+)$/.exec(target)?.[1]);
    if (!Number.isSafeInteger(pid) || pid <= 0 || processAlive(pid)) return true;
  }
  return false;
}

function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Where PaperSearch keeps its own data: ``${XDG_DATA_HOME:-~/.local/share}/paper-search-cli``. */
export function paperSearchDataHome(
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
): string {
  return join(env.XDG_DATA_HOME ? resolve(env.XDG_DATA_HOME) : join(home, ".local", "share"), "paper-search-cli");
}

/**
 * Where PaperSearch Pro (the Markdown converter) is installed: ``PAPER_SEARCH_PRO_PATH``, else
 * ``pro/index.js`` in PaperSearch's data. The command line loads it from here and hands the same
 * path to the backend and the settings window, which show whether it is there.
 */
/** PaperSearch Pro's school sign-in for the backend: its file and the maintainers' trial and survey switches, when set. */
export function schoolLoginEnv(env: Record<string, string | undefined> = process.env): Record<string, string> {
  return Object.fromEntries(["PAPER_SEARCH_PRO_SCHOOL_LOGIN", "PAPER_SEARCH_PRO_SCHOOL_LOGIN_OFF", "PAPER_SEARCH_SCHOOL_LOGIN_TRIAL",
    "PAPER_SEARCH_SCHOOL_LOGIN_SURVEY"]
    .filter((name) => env[name]).map((name) => [name, env[name] as string]));
}

export function markdownProEntry(
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
): string {
  return env.PAPER_SEARCH_PRO_PATH?.trim() || join(paperSearchDataHome(env, home), "pro", "index.js");
}

/** The backend's data directory before 0.6.1, named for CARSI (management/school/legacy.ts moves it). */
export const LEGACY_SCHOOL_DATA_DIR = "carsi";

/**
 * The backend's data directory (school, logins, progress): ``paper-search-cli/school``,
 * or 0.6.0's ``paper-search-cli/carsi`` while it has not been moved (it waits while
 * a download or its browser uses it).
 */
export function resolveDefaultSchoolProfileDir(
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
): string {
  const base = paperSearchDataHome(env, home);
  const current = join(base, "school");
  const legacy = join(base, LEGACY_SCHOOL_DATA_DIR);
  return !existsSync(current) && existsSync(legacy) ? legacy : current;
}

function requestOptions(timeout: number, signal?: AbortSignal) {
  return {
    timeout,
    maxTotalTimeout: timeout,
    ...(signal ? { signal } : {}),
  };
}

function remainingTimeout(deadline: number): number {
  const remaining = remainingMillis(deadline);
  if (remaining <= 0) {
    throw new RpcError(
      RpcErrorCode.RequestTimeout,
      "School backend startup deadline exceeded.",
    );
  }
  return remaining;
}

function remainingMillis(deadline: number): number {
  return Math.max(0, deadline - Date.now());
}

async function withinStartupDeadline<T>(
  promise: Promise<T>,
  deadline: number,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = remainingMillis(deadline);
  if (timeout <= 0) {
    void promise.catch(() => undefined);
    throw new RpcError(
      RpcErrorCode.RequestTimeout,
      "School backend process spawn timed out.",
    );
  }
  return new Promise<T>((resolvePromise, rejectPromise) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      callback();
    };
    const onAbort = () =>
      finish(() => {
        const error = new Error("School backend startup was aborted.");
        error.name = "AbortError";
        rejectPromise(error);
      });
    const timer = setTimeout(
      () =>
        finish(() =>
          rejectPromise(
            new RpcError(
              RpcErrorCode.RequestTimeout,
              "School backend process spawn timed out.",
            ),
          ),
        ),
      timeout,
    );

    promise.then(
      (value) => finish(() => resolvePromise(value)),
      (error) => finish(() => rejectPromise(error)),
    );
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function positiveTimeout(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

function classifyStartupError(
  error: unknown,
  signal?: AbortSignal,
): SchoolReadiness {
  if (error instanceof SchoolCleanupError) {
    return incompatible(
      "cleanup_failed",
      "School backend MCP process cleanup failed.",
    );
  }
  if (isExecutableMissing(error)) {
    return {
      state: "absent",
      code: "executable_missing",
      message: "School backend executable was not found.",
      missing: [SCHOOL_BACKEND_SOURCE],
    };
  }
  if (isAbortError(error, signal)) {
    return incompatible(
      "probe_cancelled",
      "School backend MCP readiness probe was cancelled.",
    );
  }
  if (error instanceof SchoolProcessExitError) {
    return error.exitCode !== null && error.exitCode !== 0
      ? incompatible(
          "process_exited_nonzero",
          "School backend MCP process exited with an error.",
        )
      : incompatible(
          "process_exited",
          "School backend MCP process exited before readiness completed.",
        );
  }
  if (isTimeoutError(error)) {
    return incompatible("startup_timeout", "School backend MCP startup timed out.");
  }
  if (error instanceof SchoolToolListError) {
    return incompatible(
      "tools_list_incomplete",
      "School backend did not provide a complete, consistent tool list.",
    );
  }
  if (error instanceof SchoolProtocolIntegrityError) {
    return incompatible(
      "protocol_error",
      "School backend MCP stdout contained invalid protocol data.",
    );
  }
  return incompatible("probe_failed", "School backend MCP readiness probe failed.");
}

function shouldPreserveStartupError(
  error: unknown,
  signal?: AbortSignal,
): boolean {
  return (
    error instanceof SchoolCleanupError ||
    error instanceof SchoolProtocolIntegrityError ||
    isExecutableMissing(error) ||
    isAbortError(error, signal) ||
    isTimeoutError(error)
  );
}

function incompatible(code: string, message: string): SchoolReadiness {
  return { state: "incompatible", code, message, missing: [] };
}

function attemptError(
  identifier: string,
  code: string,
  message: string,
): SchoolInvocationOutcome {
  return { kind: "attempt_error", identifier, code, message };
}

function isExecutableMissing(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === "object" &&
    (error as { code?: unknown }).code === "ENOENT",
  );
}

/** The backend process went away under a call (it exited, or its pipe closed), not closed by this client. */
function backendGone(session: ActiveSession, error: unknown): boolean {
  return session.transport.exitedUnexpectedly
    || (error instanceof RpcError && error.code === RpcErrorCode.ConnectionClosed && !session.transport.closeBegun);
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof RpcError
    ? error.code === RpcErrorCode.RequestTimeout
    : error instanceof Error && /timed?\s*out|timeout/i.test(error.message);
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  return Boolean(
    signal?.aborted ||
    (error instanceof Error &&
      (error.name === "AbortError" ||
        /aborted|cancelled/i.test(error.message))),
  );
}

async function settlesWithin(
  promise: Promise<unknown>,
  timeoutMs: number,
): Promise<boolean> {
  return new Promise((resolvePromise) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolvePromise(false);
    }, timeoutMs);

    promise.then(
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolvePromise(true);
      },
      () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolvePromise(false);
      },
    );
  });
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function safeKill(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(pid, signal);
  } catch {
    // The process already exited.
  }
}

function assertProtocolIntegrity(state: { failed: boolean }): void {
  if (state.failed) throw new SchoolProtocolIntegrityError();
}

/** The batch progress tool answers {"updated": boolean} as one text block. */
function sessionKept(result: unknown): boolean {
  const content = (result as { content?: unknown; isError?: unknown })?.content;
  if ((result as { isError?: unknown })?.isError === true || !Array.isArray(content) || content.length !== 1) return false;
  const block = content[0] as { type?: unknown; text?: unknown };
  if (block?.type !== "text" || typeof block.text !== "string") return false;
  try {
    return (JSON.parse(block.text) as { kept?: unknown }).kept === true;
  } catch {
    return false;
  }
}

/** The hourly-wait tool answers {"wait_sec": n, "limit": n} as one text block. */
function hourlyWaitAnswer(result: unknown): { waitSec: number; limit: number } | undefined {
  const content = (result as { content?: unknown; isError?: unknown })?.content;
  if ((result as { isError?: unknown })?.isError === true || !Array.isArray(content) || content.length !== 1) return undefined;
  const block = content[0] as { type?: unknown; text?: unknown };
  if (block?.type !== "text" || typeof block.text !== "string") return undefined;
  try {
    const answer = JSON.parse(block.text) as { wait_sec?: unknown; limit?: unknown };
    const count = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value >= 0;
    return count(answer.wait_sec) && count(answer.limit)
      ? { waitSec: Math.min(3600, answer.wait_sec as number), limit: answer.limit as number } : undefined;
  } catch {
    return undefined;
  }
}

function batchProgressAnswer(result: unknown): { updated?: unknown; resume?: unknown; stop?: unknown } | undefined {
  const content = (result as { content?: unknown; isError?: unknown })
    ?.content;
  if ((result as { isError?: unknown })?.isError === true) return undefined;
  if (!Array.isArray(content) || content.length !== 1) return undefined;
  const block = content[0] as { type?: unknown; text?: unknown };
  if (block?.type !== "text" || typeof block.text !== "string") return undefined;
  try {
    const answer = JSON.parse(block.text) as unknown;
    return answer && typeof answer === "object" ? answer as { updated?: unknown; resume?: unknown; stop?: unknown } : undefined;
  } catch {
    return undefined;
  }
}

/** The papers a batch holds for a later try as school_batch_progress takes them (``blocked_at`` in epoch seconds). */
function laterArgument(later: SchoolBatchLater) {
  return { no_access: later.noAccess, unexplained: later.unexplained, blocked: later.blocked, login: later.login,
    ...(later.blockedAt ? { blocked_at: Math.round(later.blockedAt / 1000) } : {}),
    ...(later.papers ? { papers: { no_access: later.papers.noAccess, unexplained: later.papers.unexplained,
      blocked: later.papers.blocked, login: later.papers.login } } : {}) };
}

function batchProgressUpdated(result: unknown): boolean {
  return batchProgressAnswer(result)?.updated === true;
}
