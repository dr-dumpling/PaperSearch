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
import { spawn, type ChildProcess } from "node:child_process";
import { PassThrough, type Readable } from "node:stream";

/** JSON-RPC error codes as MCP numbers them. */
export const RpcErrorCode = {
  ConnectionClosed: -32000,
  RequestTimeout: -32001,
  MethodNotFound: -32601,
} as const;

export class RpcError extends Error {
  constructor(readonly code: number, message: string, readonly data?: unknown) {
    super(message);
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
const INHERITED: Record<string, readonly string[]> = {
  win32: ["APPDATA", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "PATH", "PROCESSOR_ARCHITECTURE", "SYSTEMDRIVE",
    "SYSTEMROOT", "TEMP", "USERNAME", "USERPROFILE", "PROGRAMFILES", "PROGRAMFILES(X86)"],
  other: ["HOME", "LOGNAME", "PATH", "SHELL", "TERM", "USER"],
};

export function backendBaseEnvironment(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
): Record<string, string> {
  const chosen: Record<string, string> = {};
  for (const name of INHERITED[platform === "win32" ? "win32" : "other"]) {
    const value = env[name];
    // A shell function exported into the environment ("() { ... }") is no value for a child.
    if (value === undefined || value.startsWith("()")) continue;
    chosen[name] = value;
  }
  return chosen;
}

export interface JsonRpcMessage {
  jsonrpc: "2.0";
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface StdioRpcTransportOptions {
  command: string;
  args?: string[];
  /** The child's whole environment (backendBaseEnvironment() and what the caller adds). */
  env?: Record<string, string>;
  /** "pipe": readable as `stderr` from construction on, so a listener can be set before start(). */
  stderr?: "pipe" | "inherit" | "ignore";
  cwd?: string;
}

/** The backend's process and its pipes, a message per line. */
export class StdioRpcTransport {
  onmessage?: (message: JsonRpcMessage) => void;
  onerror?: (error: Error) => void;
  onclose?: () => void;
  protected process: ChildProcess | undefined;
  private readonly stderrStream: PassThrough | undefined;
  private pending: Buffer = Buffer.alloc(0);

  constructor(private readonly options: StdioRpcTransportOptions) {
    if (options.stderr === "pipe") this.stderrStream = new PassThrough();
  }

  get stderr(): Readable | null {
    return this.stderrStream ?? null;
  }

  get pid(): number | null {
    return this.process?.pid ?? null;
  }

  async start(): Promise<void> {
    if (this.process) throw new Error("The backend process has already started.");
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
      child.stdout?.on("data", (chunk: Buffer) => this.receive(chunk));
      child.stdout?.on("error", (error) => this.onerror?.(error));
      if (this.stderrStream && child.stderr) child.stderr.pipe(this.stderrStream);
    });
  }

  send(message: JsonRpcMessage): Promise<void> {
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
  async close(): Promise<void> {
    const child = this.process;
    if (!child) return;
    this.process = undefined;
    const closed = new Promise<void>((resolvePromise) => child.once("close", () => resolvePromise()));
    const twoSeconds = () => new Promise<void>((resolvePromise) => setTimeout(resolvePromise, 2_000).unref());
    try {
      child.stdin?.end();
    } catch {
      // The pipe is already gone.
    }
    await Promise.race([closed, twoSeconds()]);
    for (const signal of ["SIGTERM", "SIGKILL"] as const) {
      if (child.exitCode !== null || child.signalCode !== null) break;
      try {
        child.kill(signal);
      } catch {
        // The process already exited.
      }
      if (signal === "SIGTERM") await Promise.race([closed, twoSeconds()]);
    }
    this.pending = Buffer.alloc(0);
  }

  private receive(chunk: Buffer): void {
    this.pending = this.pending.length ? Buffer.concat([this.pending, chunk]) : chunk;
    let end: number;
    while ((end = this.pending.indexOf(0x0a)) !== -1) {
      const line = this.pending.subarray(0, end).toString("utf8").replace(/\r$/, "");
      this.pending = this.pending.subarray(end + 1);
      if (!line.trim()) continue;
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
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

function isMessage(value: unknown): value is JsonRpcMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const message = value as Record<string, unknown>;
  if (message.jsonrpc !== "2.0") return false;
  if (typeof message.method === "string") return true;
  return "id" in message && ("result" in message || (typeof message.error === "object" && message.error !== null));
}

export interface RpcProgress {
  progress: number;
  total?: number;
  message?: string;
}

export interface RpcRequestOptions {
  /** Milliseconds until the request is given up (cancelled at the backend, rejected here); 60 s when absent. */
  timeout?: number;
  /** Accepted for the callers' option objects; the request never outlives `timeout` anyway. */
  maxTotalTimeout?: number;
  signal?: AbortSignal;
  /** Asks the backend for progress (`_meta.progressToken`) and receives it. */
  onprogress?: (progress: RpcProgress) => void;
}

interface Waiting {
  resolve: (value: Record<string, unknown>) => void;
  reject: (reason: unknown) => void;
  onprogress?: (progress: RpcProgress) => void;
  cleanup: () => void;
}

export interface RpcToolDefinition {
  name: string;
  description?: string;
  inputSchema: { type: "object"; properties?: Record<string, unknown>; required?: string[]; [key: string]: unknown };
  [key: string]: unknown;
}

/** The client: one per backend process. */
export class StdioRpcClient {
  onerror?: (error: Error) => void;
  private transport: StdioRpcTransport | undefined;
  private nextId = 0;
  private readonly waiting = new Map<number, Waiting>();
  private serverInfo: { name?: string; version?: string } | undefined;

  constructor(private readonly clientInfo: { name: string; version: string }) {}

  async connect(transport: StdioRpcTransport, options?: RpcRequestOptions): Promise<void> {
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
    if (typeof result.protocolVersion !== "string") throw new Error("The backend's initialize answer has no protocol version.");
    const info = result.serverInfo;
    this.serverInfo = info && typeof info === "object" ? info as { name?: string; version?: string } : undefined;
    await transport.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  }

  getServerVersion(): { name?: string; version?: string } | undefined {
    return this.serverInfo;
  }

  async listTools(params?: { cursor?: string }, options?: RpcRequestOptions):
  Promise<{ tools: RpcToolDefinition[]; nextCursor?: string }> {
    const result = await this.request("tools/list", params ?? {}, options);
    if (!Array.isArray(result.tools) || !result.tools.every(isToolDefinition)) {
      throw new Error("The backend's tool list is malformed.");
    }
    const cursor = result.nextCursor;
    return { tools: result.tools, ...(typeof cursor === "string" ? { nextCursor: cursor } : {}) };
  }

  /** The tool's result as the backend sent it ({content, isError, structuredContent}). */
  callTool(params: { name: string; arguments?: Record<string, unknown> }, _resultSchema?: unknown,
    options?: RpcRequestOptions): Promise<Record<string, unknown>> {
    return this.request("tools/call", params, options);
  }

  async close(): Promise<void> {
    const transport = this.transport;
    this.transport = undefined;
    await transport?.close();
    this.rejectAll(new RpcError(RpcErrorCode.ConnectionClosed, "Connection closed"));
  }

  private request(method: string, params: Record<string, unknown>, options: RpcRequestOptions = {}):
  Promise<Record<string, unknown>> {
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
        ? { ...params, _meta: { ...(params._meta as Record<string, unknown> | undefined), progressToken: id } }
        : params;
      const timeout = options.timeout ?? DEFAULT_REQUEST_TIMEOUT_MS;
      const cancel = (reason: unknown) => {
        if (!this.waiting.has(id)) return;
        this.waiting.get(id)!.cleanup();
        this.waiting.delete(id);
        transport.send({ jsonrpc: "2.0", method: "notifications/cancelled",
          params: { requestId: id, reason: String(reason instanceof Error ? reason.message : reason) } })
          .catch(() => undefined);
        rejectPromise(reason);
      };
      const timer = setTimeout(() => cancel(new RpcError(RpcErrorCode.RequestTimeout, "Request timed out",
        { timeout })), timeout);
      const onAbort = () => cancel(abortReason(signal!));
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
        if (!waiting) return;
        waiting.cleanup();
        this.waiting.delete(id);
        rejectPromise(error);
      });
    });
  }

  private receive(message: JsonRpcMessage): void {
    if (typeof message.method === "string") {
      if (message.id === undefined || message.id === null) {
        if (message.method === "notifications/progress") this.progress(message.params ?? {});
        return;
      }
      // A request from the backend: PaperSearch offers none but ping.
      const answer: JsonRpcMessage = message.method === "ping"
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
    } else if (message.result && typeof message.result === "object" && !Array.isArray(message.result)) {
      waiting.resolve(message.result as Record<string, unknown>);
    } else {
      waiting.reject(new Error("The backend's response has no result object."));
    }
  }

  private progress(params: Record<string, unknown>): void {
    const token = params.progressToken;
    const waiting = this.waiting.get(typeof token === "number" ? token : Number(token));
    if (!waiting?.onprogress) {
      // As the SDK did: progress for no request that asked for it is a protocol fault.
      this.onerror?.(new Error(`Progress for an unknown token: ${JSON.stringify(token)}`));
      return;
    }
    if (typeof params.progress !== "number") return;
    waiting.onprogress({
      progress: params.progress,
      ...(typeof params.total === "number" ? { total: params.total } : {}),
      ...(typeof params.message === "string" ? { message: params.message } : {}),
    });
  }

  private rejectAll(reason: Error): void {
    for (const [id, waiting] of [...this.waiting]) {
      waiting.cleanup();
      this.waiting.delete(id);
      waiting.reject(reason);
    }
  }
}

function isToolDefinition(value: unknown): value is RpcToolDefinition {
  if (!value || typeof value !== "object") return false;
  const tool = value as Record<string, unknown>;
  const schema = tool.inputSchema as Record<string, unknown> | undefined;
  return typeof tool.name === "string" && !!schema && typeof schema === "object" && schema.type === "object";
}

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error("This operation was aborted");
  error.name = "AbortError";
  return error;
}
