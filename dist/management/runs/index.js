import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
const MESSAGE_LENGTH = 160;
function readJson(file) {
    try {
        return JSON.parse(readFileSync(file, "utf8"));
    }
    catch {
        return undefined;
    }
}
function readItems(dir) {
    let text = "";
    try {
        text = readFileSync(join(dir, "items.jsonl"), "utf8");
    }
    catch {
        return [];
    }
    return text.split("\n").filter(Boolean).flatMap((line) => {
        try {
            return [JSON.parse(line)];
        }
        catch {
            return [];
        }
    });
}
function alive(pid) {
    if (typeof pid !== "number" || pid <= 0)
        return false;
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error?.code === "EPERM";
    }
}
const seconds = (ms) => (typeof ms === "number" && Number.isFinite(ms) ? Math.round(ms / 100) / 10 : undefined);
function summary(dir, run, items) {
    const ended = typeof run.endedAt === "string" ? run.endedAt : undefined;
    const span = ended && run.startedAt ? Date.parse(ended) - Date.parse(run.startedAt) : undefined;
    return {
        runId: String(run.runId || dir.split(/[\\/]/).pop()),
        kind: String(run.kind || "download"),
        total: Number(run.total) || items.length,
        done: items.length,
        succeeded: typeof run.succeeded === "number" ? run.succeeded : items.filter((item) => item.status === "ok").length,
        failed: typeof run.failed === "number" ? run.failed : items.filter((item) => item.status !== "ok").length,
        running: !ended && alive(run.pid),
        ...(run.startedAt ? { startedAt: run.startedAt } : {}),
        ...(ended ? { endedAt: ended } : {}),
        ...(span !== undefined && span >= 0 ? { seconds: seconds(span) } : {}),
        ...(run.savePath ? { folder: run.savePath } : {}),
    };
}
/** Run folders under ``root``, newest first (their names begin with the start time). */
function runDirs(root) {
    if (!existsSync(root))
        return [];
    return readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, "run.json")))
        .map((entry) => entry.name)
        .sort()
        .reverse();
}
export function listRuns(root, limit = 10) {
    return runDirs(root).slice(0, Math.max(1, limit)).map((name) => {
        const dir = join(root, name);
        return summary(dir, readJson(join(dir, "run.json")) || {}, readItems(dir));
    });
}
/** One run, by its id or "latest"; undefined when there is no such run. */
export function showRun(root, id) {
    const names = runDirs(root);
    const name = id === "latest" ? names[0] : names.find((candidate) => candidate === id);
    if (!name)
        return undefined;
    const dir = join(root, name);
    const run = readJson(join(dir, "run.json")) || {};
    const items = readItems(dir);
    const base = summary(dir, run, items);
    const detail = {
        ...base,
        items: items.map((item) => ({
            index: Number(item.index),
            ...(item.doi ? { doi: String(item.doi) } : {}),
            ...(item.paperId && item.paperId !== "undefined" && item.paperId !== item.doi ? { paperId: String(item.paperId) } : {}),
            status: String(item.status || "unknown"),
            ...(seconds(item.durationMs) !== undefined ? { seconds: seconds(item.durationMs) } : {}),
            ...(item.path ? { path: String(item.path) } : {}),
            ...(item.failureClass ? { failureClass: String(item.failureClass) } : {}),
            stages: (Array.isArray(item.stages) ? item.stages : []).map((stage) => ({
                stage: String(stage.stage),
                status: String(stage.status),
                ...(seconds(stage.durationMs) !== undefined ? { seconds: seconds(stage.durationMs) } : {}),
                ...(stage.message ? { message: String(stage.message).slice(0, MESSAGE_LENGTH) } : {}),
            })),
        })),
    };
    if (base.running) {
        try {
            detail.latest = readFileSync(join(dir, "timeline.log"), "utf8").trim().split("\n").slice(-5);
        }
        catch {
            // A run that has written no step yet.
        }
    }
    return detail;
}
function duration(value) {
    if (value === undefined)
        return "";
    return value >= 60 ? `${Math.floor(value / 60)} 分 ${Math.round(value % 60)} 秒` : `${value} 秒`;
}
function headline(run) {
    const state = run.running ? `进行中，已完成 ${run.done}/${run.total}` : `已结束，${run.done}/${run.total}`;
    const time = run.seconds !== undefined ? `，用时 ${duration(run.seconds)}` : "";
    return `${run.runId}  ${run.kind}  ${state}（成功 ${run.succeeded}，失败 ${run.failed}）${time}`;
}
export function renderRunListText(runs) {
    if (runs.length === 0)
        return "还没有运行记录。";
    return runs.map(headline).join("\n");
}
export function renderRunText(run) {
    const lines = [headline(run)];
    if (run.folder)
        lines.push(`文件夹：${run.folder}`);
    for (const item of run.items) {
        const name = item.doi || item.paperId || `#${item.index}`;
        const slowest = [...item.stages].filter((stage) => stage.seconds !== undefined).sort((a, b) => (b.seconds ?? 0) - (a.seconds ?? 0))[0];
        lines.push(`#${item.index} ${name}  ${item.status}${item.seconds !== undefined ? `  ${duration(item.seconds)}` : ""}` +
            (slowest ? `  （最慢：${slowest.stage} ${duration(slowest.seconds)}）` : ""));
        if (item.status !== "ok") {
            // Every step that failed, in order (ETH's HTTP 500 was hidden behind the preprint's timeout, 2026-12-09); the
            // last step that ran when none did.
            const failed = item.stages.filter((stage) => stage.status === "error");
            const last = [...item.stages].reverse().find((stage) => stage.status !== "skipped") ?? item.stages.at(-1);
            for (const stage of failed.length ? failed : last ? [last] : []) {
                lines.push(`    ${stage.stage} ${stage.status}${stage.message ? `：${stage.message}` : ""}`);
            }
        }
    }
    if (run.latest?.length)
        lines.push("最近的步骤：", ...run.latest.map((line) => `  ${line}`));
    return lines.join("\n");
}
//# sourceMappingURL=index.js.map