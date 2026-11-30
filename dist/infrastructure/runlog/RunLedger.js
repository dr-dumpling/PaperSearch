import { randomBytes } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { describeFailure } from "./failureClass.js";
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
export function resolveRunLogRoot(env = process.env, home = homedir()) {
    if (env.PAPER_SEARCH_RUNLOG === "0")
        return null;
    if (env.PAPER_SEARCH_RUNLOG_DIR)
        return resolve(env.PAPER_SEARCH_RUNLOG_DIR);
    const base = env.XDG_DATA_HOME
        ? resolve(env.XDG_DATA_HOME)
        : join(home, ".local", "share");
    return join(base, "paper-search-cli", "runs");
}
/** Run folders (records, diagnostics) are kept this long, then removed as a new run starts (user, 2026-11-11). */
export const RUN_KEEP_DAYS = 30;
/** Remove the run folders started more than RUN_KEEP_DAYS ago; only run folders, nothing else in ``root``. */
export function pruneOldRuns(root, now = new Date()) {
    const cutoff = now.getTime() - RUN_KEEP_DAYS * 86_400_000;
    const removed = [];
    let names = [];
    try {
        names = readdirSync(root);
    }
    catch {
        return removed;
    }
    for (const name of names) {
        const started = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})-[0-9a-f]{6}$/.exec(name);
        if (!started)
            continue;
        const [year, month, day, hour, minute, second] = started.slice(1).map(Number);
        if (new Date(year, month - 1, day, hour, minute, second).getTime() >= cutoff)
            continue;
        try {
            rmSync(join(root, name), { recursive: true, force: true });
            removed.push(name);
        }
        catch {
            // A file still in use (Windows): the next run removes it.
        }
    }
    return removed;
}
let version = "";
/**
 * The PaperSearch version this run ran with, kept in run.json: 接着下 downloads again a paper not supported then only
 * once PaperSearch has been updated since (resume.ts, user 2026-11-24). The command line sets it from its package.json
 * as it starts (cli.ts, as it does the edition); unset (tests), runs say none.
 */
export function setPaperSearchVersion(value) {
    version = value;
}
export function paperSearchVersion() {
    return version;
}
const MAX_BACKEND_FILE_BYTES = 8 * 1024 * 1024;
const MAX_EVENTS = 400;
const BACKEND_FIELDS = [
    "status",
    "state",
    "reason",
    "article_url",
    "final_url",
    "pdf_url",
    "title",
    "access_state",
    "access_evidence",
    "adapter",
    "browser",
    "size_bytes",
    "verified_match",
    "events_truncated",
    "browser_start",
    "phases",
    "pdf_attempts",
    "snapshots",
];
export class RunLedger {
    dir;
    run;
    stages = new Map();
    started = new Map();
    succeeded = 0;
    failed = 0;
    warned = false;
    /** A copy of the run's files, written as they are (the batch folder's _run/<run id>, user 2026-11-17). */
    mirror;
    /** Called after each paper is recorded. */
    onItem;
    constructor(dir, run) {
        this.dir = dir;
        this.run = run;
    }
    static open(start, env = process.env, now = new Date()) {
        const root = resolveRunLogRoot(env);
        if (!root)
            return null;
        const runId = `${stamp(now)}-${randomBytes(3).toString("hex")}`;
        const dir = join(root, runId);
        try {
            mkdirSync(dir, { recursive: true });
        }
        catch (error) {
            process.stderr.write(`[运行记录] 无法创建目录 ${dir}：${describe(error)}\n`);
            return null;
        }
        pruneOldRuns(root, now);
        const ledger = new RunLedger(dir, {
            schema: 1,
            runId,
            ...start,
            startedAt: now.toISOString(),
            ...(paperSearchVersion() ? { paperSearchVersion: paperSearchVersion() } : {}),
            pid: process.pid,
            cwd: process.cwd(),
        });
        ledger.writeRun();
        ledger.line(`run ${runId} ${start.kind}${start.mode ? ` ${start.mode}` : ""} total=${start.total}`);
        return ledger;
    }
    phase(text) {
        this.line(`== ${text}`);
    }
    stage(item, record) {
        if (!this.started.has(item.index)) {
            this.started.set(item.index, Date.parse(record.startedAt) || Date.now());
        }
        const backend = record.trace ? readBackendRecords(record.trace) : undefined;
        // A failed institutional download is classified (ADR 0012).
        const failure = record.stage === "entitled_access" && record.status === "error"
            ? describeFailure(record.code, backend, record.trace)
            : undefined;
        const entry = {
            ...record,
            ...(backend ? { backend } : {}),
            ...(failure ?? {}),
        };
        const list = this.stages.get(item.index) ?? [];
        list.push(entry);
        this.stages.set(item.index, list);
        this.line(`#${item.index} ${label(item)} ${record.stage} ${record.status}` +
            `${record.code ? ` ${record.code}` : ""}${failure ? ` class=${failure.failureClass}` : ""}` +
            ` ${(record.durationMs / 1000).toFixed(1)}s` +
            backendSummary(record.trace, backend));
    }
    item(item, result) {
        if (result.status === "ok")
            this.succeeded += 1;
        else
            this.failed += 1;
        const endedAt = Date.now();
        const startedAt = this.started.get(item.index) ?? endedAt;
        const line = {
            index: item.index,
            paperId: item.paperId,
            ...(item.doi ? { doi: item.doi } : {}),
            ...(item.title ? { title: item.title } : {}),
            status: result.status,
            ...(result.path ? { path: result.path } : {}),
            ...(result.format ? { format: result.format } : {}),
            ...(result.version ? { version: result.version, arxivId: result.arxivId } : {}),
            ...(result.publishedDoi ? { publishedDoi: result.publishedDoi } : {}),
            ...(result.review ? { review: result.review } : {}),
            ...(result.supplements ? { supplements: result.supplements } : {}),
            startedAt: new Date(startedAt).toISOString(),
            endedAt: new Date(endedAt).toISOString(),
            durationMs: endedAt - startedAt,
            stages: this.stages.get(item.index) ?? [],
        };
        this.append("items.jsonl", `${JSON.stringify(line)}\n`);
        this.line(`#${item.index} ${label(item)} => ${result.status}` +
            (result.path ? ` ${result.path}` : "") +
            (result.review ? ` review=${result.review.reason} ${result.review.path}` : "") +
            (result.supplements
                ? ` supplements=${result.supplements.filter((f) => f.status === "saved").length}/${result.supplements.length}`
                : ""));
        this.stages.delete(item.index);
        this.started.delete(item.index);
        this.onItem?.();
    }
    /** Keeps a copy of run.json, items.jsonl and timeline.log in ``dir`` too, from now on. */
    mirrorTo(dir) {
        try {
            mkdirSync(dir, { recursive: true });
            for (const file of ["run.json", "items.jsonl", "timeline.log"]) {
                const from = join(this.dir, file);
                if (existsSync(from))
                    copyFileSync(from, join(dir, file));
            }
            this.mirror = dir;
        }
        catch (error) {
            this.warn(error);
        }
    }
    /** Where the run's papers that went fine keep their backend records. */
    get records() {
        return join(this.dir, "records");
    }
    /**
     * Where the run's other papers keep their diagnostics: the run's folder, not the
     * download folder, which holds only papers (user, 2026-11-11).
     */
    get diagnostics() {
        return join(this.dir, "diagnostics");
    }
    close(extra = {}) {
        Object.assign(this.run, extra, {
            endedAt: new Date().toISOString(),
            succeeded: this.succeeded,
            failed: this.failed,
        });
        this.writeRun();
        this.line(`end succeeded=${this.succeeded} failed=${this.failed}`);
    }
    writeRun() {
        for (const dir of [this.dir, this.mirror]) {
            if (!dir)
                continue;
            try {
                writeFileSync(join(dir, "run.json"), `${JSON.stringify(this.run, null, 2)}\n`);
            }
            catch (error) {
                this.warn(error);
            }
        }
    }
    line(text) {
        this.append("timeline.log", `${localTime(new Date())} ${text}\n`);
    }
    append(file, text) {
        for (const dir of [this.dir, this.mirror]) {
            if (!dir)
                continue;
            try {
                appendFileSync(join(dir, file), text);
            }
            catch (error) {
                this.warn(error);
            }
        }
    }
    warn(error) {
        if (this.warned)
            return;
        this.warned = true;
        process.stderr.write(`[运行记录] 写入 ${this.dir} 失败：${describe(error)}\n`);
    }
}
/** The backend's record/diagnostic JSON, reduced to what explains the outcome. */
function readBackendRecords(trace) {
    const out = {};
    for (const key of ["record", "diagnostic"]) {
        const file = trace[key];
        if (typeof file !== "string" || !file)
            continue;
        out[key] = readBackendFile(file);
    }
    return Object.keys(out).length ? out : undefined;
}
function readBackendFile(file) {
    try {
        const size = statSync(file).size;
        if (size > MAX_BACKEND_FILE_BYTES)
            return { file, error: `too large (${size} bytes)` };
        const data = JSON.parse(readFileSync(file, "utf8"));
        const picked = { file };
        for (const field of BACKEND_FIELDS) {
            if (data[field] !== undefined && data[field] !== null && data[field] !== "") {
                picked[field] = data[field];
            }
        }
        if (Array.isArray(data.events))
            picked.events = collapseEvents(data.events);
        const screenshots = picturesOf(file, readdirSync(dirname(file)).map((name) => join(dirname(file), name)));
        if (screenshots.length)
            picked.screenshots = screenshots;
        return picked;
    }
    catch (error) {
        return { file, error: describe(error) };
    }
}
/**
 * The pictures among ``candidates`` that go with the backend file ``file``: in a folder of its own (the backend's
 * <run>/diagnostics/<doi>/diagnostic.json), every picture there; in the run's shared diagnostics folder, where each
 * placement of a paper's files is named <paper>_<stamp>_…, only those of the file's own placement (Windows
 * 2026-11-26: each failure listed the pictures of every paper before it in the batch as well, more each paper).
 */
export function picturesOf(file, candidates) {
    const pictures = candidates.filter((path) => /\.(?:png|jpe?g)$/i.test(path));
    const name = basename(file);
    if (name === "diagnostic.json")
        return pictures;
    // The last stamp in the name ends its placement's prefix (a title may hold digits, never "_<8>-<6>_").
    const prefix = /^(?:.*_)?\d{8}-\d{6}_/.exec(name)?.[0] ?? `${basename(name, ".json")}_`;
    return pictures.filter((path) => basename(path).startsWith(prefix));
}
export function collapseEvents(events) {
    const out = [];
    for (const raw of events) {
        if (!raw || typeof raw !== "object")
            continue;
        const event = raw;
        const state = String(event.state ?? "");
        const at = typeof event.at === "string" ? event.at : undefined;
        const previous = out[out.length - 1];
        if (previous && previous.state === state) {
            previous.count = (previous.count ?? 1) + 1;
            if (at)
                previous.lastAt = at;
            continue;
        }
        const detail = event.detail === undefined || event.detail === "" ? undefined : String(event.detail);
        out.push({
            state,
            ...(at ? { at } : {}),
            ...(detail ? { detail: detail.length > 500 ? `${detail.slice(0, 500)}…` : detail } : {}),
        });
    }
    return out.length > MAX_EVENTS
        ? [...out.slice(0, MAX_EVENTS / 2), { state: "…", count: out.length - MAX_EVENTS }, ...out.slice(-MAX_EVENTS / 2)]
        : out;
}
function backendSummary(trace, backend) {
    if (!trace)
        return "";
    const parts = [];
    const who = [trace.publisher, trace.driver].filter((v) => typeof v === "string" && v).join("/");
    if (who)
        parts.push(who);
    if (typeof trace.state === "string" && trace.state)
        parts.push(`state=${trace.state}`);
    if (typeof trace.identity === "string")
        parts.push(`identity=${trace.identity}`);
    if (typeof trace.exception === "string")
        parts.push(`exception=${trace.exception}`);
    const detail = (backend?.diagnostic ?? backend?.record);
    if (detail) {
        const events = detail.events;
        const last = events?.length ? events[events.length - 1].state : "";
        if (last)
            parts.push(`last=${last}`);
        if (typeof detail.final_url === "string")
            parts.push(`url=${detail.final_url.slice(0, 160)}`);
    }
    return parts.length ? ` [${parts.join(" ")}]` : "";
}
function label(item) {
    return item.doi || item.paperId;
}
function stamp(now) {
    const pad = (n) => String(n).padStart(2, "0");
    return (`${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
        `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`);
}
function localTime(now) {
    const pad = (n) => String(n).padStart(2, "0");
    return (`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
        `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`);
}
function describe(error) {
    return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}
//# sourceMappingURL=RunLedger.js.map