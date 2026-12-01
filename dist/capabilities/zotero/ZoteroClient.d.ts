export declare const ZOTERO_DEFAULT_URL = "http://127.0.0.1:23119";
/** The user's own library: the local interface takes 0 for "the user of this Zotero". */
export declare const ZOTERO_LIBRARY = "/api/users/0";
/** Writing came with Zotero 10.0 (2026-08-17); 7 to 9 only read. */
export declare const ZOTERO_WRITES_FROM = 10;
export type ZoteroErrorCode = 
/** Nothing answers on Zotero's port. */
"zotero_not_running"
/** The option is not ticked: every answer is 403. */
 | "zotero_read_off"
/** No local interface at all (before Zotero 7). */
 | "zotero_too_old"
/** Writing asked of a Zotero before 10. */
 | "zotero_write_needs_10"
/** The user chose Deny in Zotero's dialog. */
 | "zotero_write_denied"
/** The user chose Allow, not Always Allow: one write, and this work needs more. */
 | "zotero_write_once"
/** Zotero shows no more dialogs for now (five a minute). */
 | "zotero_write_busy"
/** The dialog was not answered in time. */
 | "zotero_no_answer"
/** No collection of that name or key. */
 | "zotero_collection_unknown"
/** Several collections of that name: its path ("parent/child") or key tells them apart. */
 | "zotero_collection_ambiguous"
/** No item of that key or DOI. */
 | "zotero_item_unknown"
/** What was asked cannot be done as asked (a parameter missing or of no use). */
 | "zotero_bad_request"
/** Any other answer. */
 | "zotero_error";
export declare class ZoteroError extends Error {
    readonly code: ZoteroErrorCode;
    readonly status?: number | undefined;
    constructor(code: ZoteroErrorCode, message: string, status?: number | undefined);
}
export interface ZoteroAnswer {
    status: number;
    headers: Record<string, string>;
    body: string;
}
export interface ZoteroProbe {
    running: boolean;
    /** "10.0.9"; empty when Zotero is not running. */
    version: string;
    /** The local interface answers reads. */
    readable: boolean;
    /** This version can be written to (10 and later). */
    writes: boolean;
}
export interface ZoteroClientOptions {
    /** Zotero's address when it is not the usual one (a port changed by hand, a test). */
    url?: string;
    /** The key saved from an earlier "Always Allow". */
    key?: string;
    /** The key Zotero gave for good; "" when Zotero no longer takes the saved one. */
    onKey?: (key: string) => void;
    /** The name Zotero's dialog shows. */
    appName?: string;
    timeoutMs?: number;
    /** How long the user has to answer Zotero's dialog. */
    allowTimeoutMs?: number;
}
export declare const majorOf: (version: string) => number;
export declare function md5Of(file: string): Promise<string>;
export declare class ZoteroClient {
    private readonly host;
    private readonly port;
    private readonly appName;
    private readonly timeoutMs;
    private readonly allowTimeoutMs;
    private readonly onKey?;
    /** The key that lasts. */
    private key;
    /** A key for one write, from "Allow". */
    private onceKey;
    /** A key for one write was spent in this run: the next write would only ask again. */
    private onceSpent;
    private serverId;
    private seenVersion;
    constructor(options?: ZoteroClientOptions);
    /** One request to Zotero, as it is; an answer of any status. */
    private send;
    /** Whether Zotero is there, its version, and whether it answers reads. Never throws for a Zotero that is not running. */
    probe(): Promise<ZoteroProbe>;
    /** The version of the Zotero last heard from ("" before any answer). */
    get version(): string;
    /** What an answer that is not the one wanted means. */
    private failure;
    /** A read of the user's library ("/items/top"), its answer whatever the status. */
    read(path: string, query?: Record<string, string | number | undefined>, timeoutMs?: number): Promise<ZoteroAnswer>;
    /** A read that must succeed, as JSON. */
    readJson<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T>;
    /** A read that must succeed, as text (an export). */
    readText(path: string, query?: Record<string, string | number | undefined>, timeoutMs?: number): Promise<string>;
    /** Zotero is there, reads, and is one that can be written to; its server's id known (every write names it). */
    private writable;
    /**
     * Asks Zotero to let PaperSearch write: its dialog (允许 / 始终允许 / 拒绝), answered by the user.
     * "always": a key that lasts, kept (onKey); "once": a key the next write spends.
     */
    allow(): Promise<"always" | "once">;
    /** Whether Zotero still takes the saved key: an empty write, which a good key gets 400 for and no other 401. */
    keyTaken(): Promise<boolean>;
    private forgetKey;
    /**
     * Before work of many writes: a key that lasts, asked for when there is none. Allowed only
     * once, that key is spent on nothing and the work does not begin: half of it written and the
     * rest asking again each time is worse than none.
     */
    allowLasting(): Promise<void>;
    /**
     * A write to the user's library with the key, asked for when there is none. A key Zotero no
     * longer takes (its authorizations cleared in its settings) is dropped and asked for once more.
     */
    write(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown, extra?: {
        form?: Record<string, string>;
        headers?: Record<string, string>;
    }): Promise<ZoteroAnswer>;
    /** A write that must succeed, as JSON ({} for an answer without a body). */
    writeJson<T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown, extra?: {
        form?: Record<string, string>;
        headers?: Record<string, string>;
    }): Promise<T>;
    /**
     * A file into a stored-file attachment: Zotero's three steps (the upload asked for with the
     * file's md5, its bytes sent, the upload registered). "exists": Zotero already has this very file.
     */
    upload(attachmentKey: string, file: string, name?: string, contentType?: string): Promise<"uploaded" | "exists">;
}
//# sourceMappingURL=ZoteroClient.d.ts.map