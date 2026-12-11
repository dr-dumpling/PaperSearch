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
import { type ChildProcess } from "node:child_process";
import { type Readable } from "node:stream";
/** JSON-RPC error codes as MCP numbers them. */
export declare const RpcErrorCode: {
    readonly ConnectionClosed: -32000;
    readonly RequestTimeout: -32001;
    readonly MethodNotFound: -32601;
};
export declare class RpcError extends Error {
    readonly code: number;
    readonly data?: unknown | undefined;
    constructor(code: number, message: string, data?: unknown | undefined);
}
/** The protocol version the client asks for; any version the backend answers with is taken. */
export declare const RPC_PROTOCOL_VERSION = "2025-06-18";
export declare function backendBaseEnvironment(env?: Record<string, string | undefined>, platform?: NodeJS.Platform): Record<string, string>;
export interface JsonRpcMessage {
    jsonrpc: "2.0";
    id?: string | number | null;
    method?: string;
    params?: Record<string, unknown>;
    result?: unknown;
    error?: {
        code: number;
        message: string;
        data?: unknown;
    };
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
export declare class StdioRpcTransport {
    private readonly options;
    onmessage?: (message: JsonRpcMessage) => void;
    onerror?: (error: Error) => void;
    onclose?: () => void;
    protected process: ChildProcess | undefined;
    private readonly stderrStream;
    private pending;
    constructor(options: StdioRpcTransportOptions);
    get stderr(): Readable | null;
    get pid(): number | null;
    start(): Promise<void>;
    send(message: JsonRpcMessage): Promise<void>;
    /** Standard input ended (the backend then stops by itself), then SIGTERM and SIGKILL, two seconds apart. */
    close(): Promise<void>;
    private receive;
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
export interface RpcToolDefinition {
    name: string;
    description?: string;
    inputSchema: {
        type: "object";
        properties?: Record<string, unknown>;
        required?: string[];
        [key: string]: unknown;
    };
    [key: string]: unknown;
}
/** The client: one per backend process. */
export declare class StdioRpcClient {
    private readonly clientInfo;
    onerror?: (error: Error) => void;
    private transport;
    private nextId;
    private readonly waiting;
    private serverInfo;
    constructor(clientInfo: {
        name: string;
        version: string;
    });
    connect(transport: StdioRpcTransport, options?: RpcRequestOptions): Promise<void>;
    getServerVersion(): {
        name?: string;
        version?: string;
    } | undefined;
    listTools(params?: {
        cursor?: string;
    }, options?: RpcRequestOptions): Promise<{
        tools: RpcToolDefinition[];
        nextCursor?: string;
    }>;
    /** The tool's result as the backend sent it ({content, isError, structuredContent}). */
    callTool(params: {
        name: string;
        arguments?: Record<string, unknown>;
    }, _resultSchema?: unknown, options?: RpcRequestOptions): Promise<Record<string, unknown>>;
    close(): Promise<void>;
    private request;
    private receive;
    private progress;
    private rejectAll;
}
//# sourceMappingURL=StdioRpcClient.d.ts.map