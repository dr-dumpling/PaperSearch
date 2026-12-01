import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { SCHOOL_BACKEND_UTF8_ENV } from "../../infrastructure/school/index.js";
import { speedProbe } from "../mirrors.js";
/** A download that receives nothing for this long has stalled: it stops, and the next source is tried. */
const STALL_MS = 60_000;
/** The real machine: processes, downloads and the user's answers on the terminal. */
export function createNodeHost(prompt) {
    return {
        platform: process.platform,
        arch: process.arch,
        home: homedir(),
        env: process.env,
        run: (command, args, options = {}) => new Promise((resolve, reject) => {
            const child = spawn(command, args, {
                // The backend's replies (a school's name among them) are read as UTF-8.
                env: { ...process.env, ...SCHOOL_BACKEND_UTF8_ENV, ...(options.env ?? {}) },
                stdio: ["ignore", "pipe", "pipe"],
                windowsHide: true,
            });
            let stdout = "";
            let stderr = "";
            child.stdout.on("data", (chunk) => {
                stdout += chunk.toString();
                if (options.echo)
                    process.stderr.write(chunk);
            });
            child.stderr.on("data", (chunk) => {
                stderr += chunk.toString();
                if (options.echo)
                    process.stderr.write(chunk);
            });
            child.on("error", reject);
            child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
        }),
        async download(url, file) {
            const controller = new AbortController();
            let timer = setTimeout(() => controller.abort(), STALL_MS);
            const alive = () => { clearTimeout(timer); timer = setTimeout(() => controller.abort(), STALL_MS); };
            try {
                const response = await fetch(url, { redirect: "follow", signal: controller.signal });
                if (!response.ok || !response.body)
                    throw new Error(`下载失败：${url}（HTTP ${response.status}）`);
                const body = Readable.fromWeb(response.body);
                body.on("data", alive);
                await pipeline(body, createWriteStream(file));
            }
            catch (error) {
                if (controller.signal.aborted)
                    throw new Error(`下载停住了（${STALL_MS / 1000} 秒没有收到数据）：${url}`);
                throw error;
            }
            finally {
                clearTimeout(timer);
            }
        },
        probe: speedProbe(),
        sha256: (file) => new Promise((resolve, reject) => {
            const hash = createHash("sha256");
            createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("error", reject)
                .on("end", () => resolve(hash.digest("hex")));
        }),
        freeBytes(path) {
            let existing = path;
            while (!existsSync(existing) && dirname(existing) !== existing)
                existing = dirname(existing);
            // statfs arrived in Node 18.15; on an older Node the space is not checked.
            if (typeof fs.statfsSync !== "function")
                return Number.POSITIVE_INFINITY;
            const stats = fs.statfsSync(existing);
            return stats.bavail * stats.bsize;
        },
        async confirm(question) {
            return /^y(?:es)?$/i.test((await prompt(question)).trim());
        },
        ask: (question) => prompt(question),
        log: (line) => process.stderr.write(`${line}\n`),
    };
}
//# sourceMappingURL=host.js.map