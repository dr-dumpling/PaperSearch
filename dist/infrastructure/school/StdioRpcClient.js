/**
 * PaperSearch's side of its conversation with the school backend (school/paper_search_school/entrypoints/stdio_server.py):
 * the part of MCP's stdio protocol PaperSearch uses. The backend is a child process; each side writes one
 * JSON-RPC 2.0 message per line. The client sends initialize, tools/list and tools/call, takes
 * notifications/progress for a call that asked for it, and cancels a call (notifications/cancelled) when its
 * signal aborts or its time is up.
 *
 * It replaced the MCP SDK (2026-12-07): the messages are the same, so a backend from before the change
 * answers it too, without the SDK's seventy packages. What the SDK did and PaperSearch relied on is kept:
 * the platform variables the child gets, a line that is not a JSON-RPC message reported through `onerror`,
 * a response for an unknown request too, a cancelled or timed-out request answered with nothing more.
 */
import { spawn } from "node:child_process";
import { PassThrough } from "node:stream";
/** JSON-RPC error codes as MCP numbers them. */
export const RpcErrorCode = {
    ConnectionClosed: -32000,
    RequestTimeout: -32001,
    MethodNotFound: -32601,
};
export class RpcError extends Error {
    code;
    data;
    constructor(code, message, data) {
        super(message);
        this.code = code;
        this.data = data;
        this.name = "RpcError";
    }
}
/** The protocol version the client asks for; any version the backend answers with is taken. */
export const RPC_PROTOCOL_VERSION = "2025-06-18";
const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
/**
 * The variables a backend process gets from PaperSearch's own environment: the platform's basics, never
 * PaperSearch's keys (the list the MCP SDK passed before 2026-12-07), and on Windows PROGRAMFILES(X86), where
 * Microsoft Edge installs itself (the backend looks for its browser there, browser/backend.py).
 */
const INHERITED = {
    win32: ["APPDATA", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "PATH", "PROCESSOR_ARCHITECTURE", "SYSTEMDRIVE",
        "SYSTEMROOT", "TEMP", "USERNAME", "USERPROFILE", "PROGRAMFILES", "PROGRAMFILES(X86)"],
    other: ["HOME", "LOGNAME", "PATH", "SHELL", "TERM", "USER"],
};
export function backendBaseEnvironment(env = process.env, platform = process.platform) {
    const chosen = {};
    for (const name of INHERITED[platform === "win32" ? "win32" : "other"]) {
        const value = env[name];
        // A shell function exported into the environment ("() { ... }") is no value for a child.
        if (value === undefined || value.startsWith("()"))
            continue;
        chosen[name] = value;
    }
    return chosen;
}
/** The backend's process and its pipes, a message per line. */
export class StdioRpcTransport {
    options;
    onmessage;
    onerror;
    onclose;
    process;
    stderrStream;
    pending = Buffer.alloc(0);
    constructor(options) {
        this.options = options;
        if (options.stderr === "pipe")
            this.stderrStream = new PassThrough();
    }
    get stderr() {
        return this.stderrStream ?? null;
    }
    get pid() {
        return this.process?.pid ?? null;
    }
    async start() {
        if (this.process)
            throw new Error("The backend process has already started.");
        return new Promise((resolvePromise, rejectPromise) => {
            const child = spawn(this.options.command, this.options.args ?? [], {
                env: this.options.env ?? {},
                stdio: ["pipe", "pipe", this.options.stderr === "pipe" ? "pipe" : this.options.stderr ?? "inherit"],
                shell: false,
                windowsHide: process.platform === "win32",
                cwd: this.options.cwd,
            });
            this.process = child;
            child.on("error", (error) => {
                rejectPromise(error);
                this.onerror?.(error);
            });
            child.on("spawn", () => resolvePromise());
            child.on("close", () => {
                this.process = undefined;
                this.onclose?.();
            });
            child.stdin?.on("error", (error) => this.onerror?.(error));
            child.stdout?.on("data", (chunk) => this.receive(chunk));
            child.stdout?.on("error", (error) => this.onerror?.(error));
            if (this.stderrStream && child.stderr)
                child.stderr.pipe(this.stderrStream);
        });
    }
    send(message) {
        return new Promise((resolvePromise, rejectPromise) => {
            const stdin = this.process?.stdin;
            if (!stdin || stdin.destroyed || stdin.writableEnded) {
                rejectPromise(new RpcError(RpcErrorCode.ConnectionClosed, "The backend process is not running."));
                return;
            }
            stdin.write(`${JSON.stringify(message)}\n`, "utf8", (error) => (error ? rejectPromise(error) : resolvePromise()));
        });
    }
    /** Standard input ended (the backend then stops by itself), then SIGTERM and SIGKILL, two seconds apart. */
    async close() {
        const child = this.process;
        if (!child)
            return;
        this.process = undefined;
        const closed = new Promise((resolvePromise) => child.once("close", () => resolvePromise()));
        const twoSeconds = () => new Promise((resolvePromise) => setTimeout(resolvePromise, 2_000).unref());
        try {
            child.stdin?.end();
        }
        catch {
            // The pipe is already gone.
        }
        await Promise.race([closed, twoSeconds()]);
        for (const signal of ["SIGTERM", "SIGKILL"]) {
            if (child.exitCode !== null || child.signalCode !== null)
                break;
            try {
                child.kill(signal);
            }
            catch {
                // The process already exited.
            }
            if (signal === "SIGTERM")
                await Promise.race([closed, twoSeconds()]);
        }
        this.pending = Buffer.alloc(0);
    }
    receive(chunk) {
        this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
        let end;
        while ((end = this.pending.indexOf(0x0a)) !== -1) {
            const line = this.pending.subarray(0, end).toString("utf8").replace(/\r$/, "");
            this.pending = this.pending.subarray(end + 1);
            if (!line.trim())
                continue;
            let message;
            try {
                message = JSON.parse(line);
            }
            catch {
                this.onerror?.(new Error("The backend wrote a line that is not JSON."));
                continue;
            }
            if (!isMessage(message)) {
                this.onerror?.(new Error("The backend wrote a line that is not a JSON-RPC message."));
                continue;
            }
            this.onmessage?.(message);
        }
    }
}
function isMessage(value) {
    if (!value || typeof value !== "object" || Array.isArray(value))
        return false;
    const message = value;
    if (message.jsonrpc !== "2.0")
        return false;
    if (typeof message.method === "string")
        return true;
    return "id" in message && ("result" in message || (typeof message.error === "object" && message.error !== null));
}
/** The client: one per backend process. */
export class StdioRpcClient {
    clientInfo;
    onerror;
    transport;
    nextId = 0;
    waiting = new Map();
    serverInfo;
    constructor(clientInfo) {
        this.clientInfo = clientInfo;
    }
    async connect(transport, options) {
        this.transport = transport;
        transport.onmessage = (message) => this.receive(message);
        transport.onerror = (error) => this.onerror?.(error);
        transport.onclose = () => this.rejectAll(new RpcError(RpcErrorCode.ConnectionClosed, "Connection closed"));
        await transport.start();
        const result = await this.request("initialize", {
            protocolVersion: RPC_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: this.clientInfo,
        }, options);
        if (typeof result.protocolVersion !== "string")
            throw new Error("The backend's initialize answer has no protocol version.");
        const info = result.serverInfo;
        this.serverInfo = info && typeof info === "object" ? info : undefined;
        await transport.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    }
    getServerVersion() {
        return this.serverInfo;
    }
    async listTools(params, options) {
        const result = await this.request("tools/list", params ?? {}, options);
        if (!Array.isArray(result.tools) || !result.tools.every(isToolDefinition)) {
            throw new Error("The backend's tool list is malformed.");
        }
        const cursor = result.nextCursor;
        return { tools: result.tools, ...(typeof cursor === "string" ? { nextCursor: cursor } : {}) };
    }
    /** The tool's result as the backend sent it ({content, isError, structuredContent}). */
    callTool(params, _resultSchema, options) {
        return this.request("tools/call", params, options);
    }
    async close() {
        const transport = this.transport;
        this.transport = undefined;
        await transport?.close();
        this.rejectAll(new RpcError(RpcErrorCode.ConnectionClosed, "Connection closed"));
    }
    request(method, params, options = {}) {
        return new Promise((resolvePromise, rejectPromise) => {
            const transport = this.transport;
            if (!transport) {
                rejectPromise(new RpcError(RpcErrorCode.ConnectionClosed, "Not connected"));
                return;
            }
            const { signal } = options;
            if (signal?.aborted) {
                rejectPromise(abortReason(signal));
                return;
            }
            const id = this.nextId++;
            const sent = options.onprogress
                ? { ...params, _meta: { ...params._meta, progressToken: id } }
                : params;
            const timeout = options.timeout ?? DEFAULT_REQUEST_TIMEOUT_MS;
            const cancel = (reason) => {
                if (!this.waiting.has(id))
                    return;
                this.waiting.get(id).cleanup();
                this.waiting.delete(id);
                transport.send({ jsonrpc: "2.0", method: "notifications/cancelled",
                    params: { requestId: id, reason: String(reason instanceof Error ? reason.message : reason) } })
                    .catch(() => undefined);
                rejectPromise(reason);
            };
            const timer = setTimeout(() => cancel(new RpcError(RpcErrorCode.RequestTimeout, "Request timed out", { timeout })), timeout);
            const onAbort = () => cancel(abortReason(signal));
            signal?.addEventListener("abort", onAbort, { once: true });
            this.waiting.set(id, {
                resolve: resolvePromise,
                reject: rejectPromise,
                onprogress: options.onprogress,
                cleanup: () => {
                    clearTimeout(timer);
                    signal?.removeEventListener("abort", onAbort);
                },
            });
            transport.send({ jsonrpc: "2.0", id, method, params: sent }).catch((error) => {
                const waiting = this.waiting.get(id);
                if (!waiting)
                    return;
                waiting.cleanup();
                this.waiting.delete(id);
                rejectPromise(error);
            });
        });
    }
    receive(message) {
        if (typeof message.method === "string") {
            if (message.id === undefined || message.id === null) {
                if (message.method === "notifications/progress")
                    this.progress(message.params ?? {});
                return;
            }
            // A request from the backend: PaperSearch offers none but ping.
            const answer = message.method === "ping"
                ? { jsonrpc: "2.0", id: message.id, result: {} }
                : { jsonrpc: "2.0", id: message.id, error: { code: RpcErrorCode.MethodNotFound, message: "Method not found" } };
            void this.transport?.send(answer).catch(() => undefined);
            return;
        }
        const id = typeof message.id === "number" ? message.id : Number(message.id);
        const waiting = this.waiting.get(id);
        if (!waiting) {
            this.onerror?.(new Error(`A response for an unknown request: ${JSON.stringify(message.id)}`));
            return;
        }
        waiting.cleanup();
        this.waiting.delete(id);
        if (message.error) {
            waiting.reject(new RpcError(message.error.code, message.error.message, message.error.data));
        }
        else if (message.result && typeof message.result === "object" && !Array.isArray(message.result)) {
            waiting.resolve(message.result);
        }
        else {
            waiting.reject(new Error("The backend's response has no result object."));
        }
    }
    progress(params) {
        const token = params.progressToken;
        const waiting = this.waiting.get(typeof token === "number" ? token : Number(token));
        if (!waiting?.onprogress) {
            // As the SDK did: progress for no request that asked for it is a protocol fault.
            this.onerror?.(new Error(`Progress for an unknown token: ${JSON.stringify(token)}`));
            return;
        }
        if (typeof params.progress !== "number")
            return;
        waiting.onprogress({
            progress: params.progress,
            ...(typeof params.total === "number" ? { total: params.total } : {}),
            ...(typeof params.message === "string" ? { message: params.message } : {}),
        });
    }
    rejectAll(reason) {
        for (const [id, waiting] of [...this.waiting]) {
            waiting.cleanup();
            this.waiting.delete(id);
            waiting.reject(reason);
        }
    }
}
function isToolDefinition(value) {
    if (!value || typeof value !== "object")
        return false;
    const tool = value;
    const schema = tool.inputSchema;
    return typeof tool.name === "string" && !!schema && typeof schema === "object" && schema.type === "object";
}
function abortReason(signal) {
    if (signal.reason !== undefined)
        return signal.reason;
    const error = new Error("This operation was aborted");
    error.name = "AbortError";
    return error;
}
//# sourceMappingURL=StdioRpcClient.js.map