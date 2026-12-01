/**
 * Zotero's own local interface: the Web API v3 that the desktop app serves on this computer
 * (http://127.0.0.1:23119/api/, https://www.zotero.org/support/dev/web_api/v3/local_api).
 *
 * Reading needs Zotero's option "Allow other applications on this computer to communicate with
 * Zotero" (off by default; without it every answer is 403). Writing needs Zotero 10 and a local
 * key, which Zotero gives when the user allows it in Zotero's own dialog: "Always Allow" gives a
 * key that lasts, "Allow" one that the first write spends. Nothing leaves this computer: no
 * zotero.org account, no API key of the web service, no plugin.
 *
 * Requests go straight to 127.0.0.1 with Node's own http, never through the proxy the other
 * requests use: a system proxy does not reach this computer's own port (Windows, 2026-11-30).
 */
import { createHash } from "node:crypto";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { request } from "node:http";
import { basename } from "node:path";

export const ZOTERO_DEFAULT_URL = "http://127.0.0.1:23119";
/** The user's own library: the local interface takes 0 for "the user of this Zotero". */
export const ZOTERO_LIBRARY = "/api/users/0";
/** Writing came with Zotero 10.0 (2026-08-17); 7 to 9 only read. */
export const ZOTERO_WRITES_FROM = 10;

export type ZoteroErrorCode =
  /** Nothing answers on Zotero's port. */
  | "zotero_not_running"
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

export class ZoteroError extends Error {
  constructor(public readonly code: ZoteroErrorCode, message: string, public readonly status?: number) {
    super(message);
    this.name = "ZoteroError";
  }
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

interface Sent {
  headers?: Record<string, string>;
  body?: string | Buffer;
  /** A file sent as the body, as it is read. */
  file?: string;
  timeoutMs?: number;
  /** What a request that got no answer in time is called. */
  onTimeout?: ZoteroErrorCode;
}

export const majorOf = (version: string): number => Number.parseInt(version, 10) || 0;

/** application/x-www-form-urlencoded with %20 for a space: before 10.0.6 Zotero kept a "+" as it was. */
const formBody = (fields: Record<string, string>): string =>
  Object.entries(fields).map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`).join("&");

export function md5Of(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("md5");
    createReadStream(file).on("data", (chunk) => hash.update(chunk)).on("error", reject).on("end", () => resolve(hash.digest("hex")));
  });
}

export class ZoteroClient {
  private readonly host: string;
  private readonly port: number;
  private readonly appName: string;
  private readonly timeoutMs: number;
  private readonly allowTimeoutMs: number;
  private readonly onKey?: (key: string) => void;
  /** The key that lasts. */
  private key: string;
  /** A key for one write, from "Allow". */
  private onceKey = "";
  /** A key for one write was spent in this run: the next write would only ask again. */
  private onceSpent = false;
  private serverId = "";
  private seenVersion = "";

  constructor(options: ZoteroClientOptions = {}) {
    const url = new URL(options.url || ZOTERO_DEFAULT_URL);
    this.host = url.hostname;
    this.port = Number(url.port) || 80;
    this.key = options.key ?? "";
    this.onKey = options.onKey;
    this.appName = options.appName ?? "PaperSearch";
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.allowTimeoutMs = options.allowTimeoutMs ?? 5 * 60_000;
  }

  /** One request to Zotero, as it is; an answer of any status. */
  private send(method: string, path: string, sent: Sent = {}): Promise<ZoteroAnswer> {
    return new Promise((resolve, reject) => {
      const body = typeof sent.body === "string" ? Buffer.from(sent.body, "utf8") : sent.body;
      const length = sent.file ? statSync(sent.file).size : body ? body.length : undefined;
      const outgoing = request({
        host: this.host, port: this.port, method, path, agent: false,
        headers: { "Zotero-API-Version": "3", ...(length === undefined ? {} : { "Content-Length": String(length) }), ...sent.headers },
      }, (incoming) => {
        const chunks: Buffer[] = [];
        incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
        incoming.on("error", (error) => reject(new ZoteroError("zotero_error", `Zotero's answer broke off: ${error.message}`)));
        incoming.on("end", () => {
          const headers: Record<string, string> = {};
          for (const [name, value] of Object.entries(incoming.headers)) headers[name] = Array.isArray(value) ? value.join(", ") : value ?? "";
          if (headers["x-zotero-version"]) this.seenVersion = headers["x-zotero-version"];
          if (headers["zotero-server-id"]) this.serverId = headers["zotero-server-id"];
          resolve({ status: incoming.statusCode ?? 0, headers, body: Buffer.concat(chunks).toString("utf8") });
        });
      });
      outgoing.setTimeout(sent.timeoutMs ?? this.timeoutMs, () => {
        outgoing.destroy(new ZoteroError(sent.onTimeout ?? "zotero_error", `Zotero did not answer ${method} ${path.split("?")[0]} in time`));
      });
      outgoing.on("error", (error: NodeJS.ErrnoException) => {
        if (error instanceof ZoteroError) return reject(error);
        // Refused: nothing listens there. Reset: Zotero is closing.
        const gone = ["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENOTFOUND"].includes(error.code ?? "");
        reject(new ZoteroError(gone ? "zotero_not_running" : "zotero_error", gone ? "Zotero is not running" : `Zotero could not be reached: ${error.message}`));
      });
      if (sent.file) createReadStream(sent.file).on("error", (error) => outgoing.destroy(error)).pipe(outgoing);
      else outgoing.end(body);
    });
  }

  /** Whether Zotero is there, its version, and whether it answers reads. Never throws for a Zotero that is not running. */
  async probe(): Promise<ZoteroProbe> {
    let answer: ZoteroAnswer;
    try {
      answer = await this.send("GET", "/api/", { timeoutMs: Math.min(this.timeoutMs, 5_000) });
    } catch (error) {
      if (error instanceof ZoteroError && error.code === "zotero_not_running") return { running: false, version: "", readable: false, writes: false };
      throw error;
    }
    const version = answer.headers["x-zotero-version"] ?? "";
    return { running: true, version, readable: answer.status === 200, writes: majorOf(version) >= ZOTERO_WRITES_FROM };
  }

  /** The version of the Zotero last heard from ("" before any answer). */
  get version(): string {
    return this.seenVersion;
  }

  /** What an answer that is not the one wanted means. */
  private failure(answer: ZoteroAnswer, what: string): ZoteroError {
    if (answer.status === 403 && /local api is not enabled/i.test(answer.body)) {
      return new ZoteroError("zotero_read_off", "Zotero's option to let other applications communicate with it is not ticked", 403);
    }
    // No /api/ at all: before Zotero 7.
    if (answer.status === 404 && /no endpoint found/i.test(answer.body)) {
      return new ZoteroError("zotero_too_old", "This Zotero is too old; Zotero 10 or later is needed", 404);
    }
    return new ZoteroError("zotero_error", `${what}: Zotero answered ${answer.status} ${answer.body.slice(0, 300).trim()}`, answer.status);
  }

  /** A read of the user's library ("/items/top"), its answer whatever the status. */
  read(path: string, query: Record<string, string | number | undefined> = {}, timeoutMs?: number): Promise<ZoteroAnswer> {
    const pairs = Object.entries(query).filter(([, value]) => value !== undefined && value !== "") as Array<[string, string | number]>;
    const search = pairs.map(([name, value]) => `${encodeURIComponent(name)}=${encodeURIComponent(String(value))}`).join("&");
    const root = path.startsWith("/api/") ? "" : ZOTERO_LIBRARY;
    return this.send("GET", `${root}${path}${search ? `?${search}` : ""}`, { timeoutMs });
  }

  /** A read that must succeed, as JSON. */
  async readJson<T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
    const answer = await this.read(path, query);
    if (answer.status < 200 || answer.status >= 300) throw this.failure(answer, `GET ${path}`);
    return JSON.parse(answer.body) as T;
  }

  /** A read that must succeed, as text (an export). */
  async readText(path: string, query: Record<string, string | number | undefined> = {}, timeoutMs?: number): Promise<string> {
    const answer = await this.read(path, query, timeoutMs);
    if (answer.status < 200 || answer.status >= 300) throw this.failure(answer, `GET ${path}`);
    return answer.body;
  }

  /** Zotero is there, reads, and is one that can be written to; its server's id known (every write names it). */
  private async writable(): Promise<void> {
    if (this.serverId && majorOf(this.seenVersion) >= ZOTERO_WRITES_FROM) return;
    const answer = await this.send("GET", "/api/");
    if (answer.status !== 200) throw this.failure(answer, "GET /api/");
    if (majorOf(this.seenVersion) < ZOTERO_WRITES_FROM || !this.serverId) {
      throw new ZoteroError("zotero_write_needs_10", `Zotero ${this.seenVersion || "of this version"} cannot be written to; Zotero 10 or later is needed`);
    }
  }

  /**
   * Asks Zotero to let PaperSearch write: its dialog (允许 / 始终允许 / 拒绝), answered by the user.
   * "always": a key that lasts, kept (onKey); "once": a key the next write spends.
   */
  async allow(): Promise<"always" | "once"> {
    await this.writable();
    const answer = await this.send("POST", "/api/local/authorize", {
      headers: { "Content-Type": "application/json", "Zotero-Server-ID": this.serverId },
      body: JSON.stringify({ appName: this.appName }),
      timeoutMs: this.allowTimeoutMs,
      onTimeout: "zotero_no_answer",
    });
    if (answer.status === 403) throw new ZoteroError("zotero_write_denied", "Writing was denied in Zotero's dialog", 403);
    if (answer.status === 429) throw new ZoteroError("zotero_write_busy", "Zotero shows no more dialogs for a minute; try again then", 429);
    if (answer.status !== 200) throw this.failure(answer, "Asking Zotero to allow writing");
    const given = JSON.parse(answer.body) as { key?: string; remember?: boolean };
    if (!given.key) throw new ZoteroError("zotero_error", "Zotero allowed writing but gave no key");
    if (given.remember) {
      this.key = given.key;
      this.onceKey = "";
      this.onKey?.(given.key);
      return "always";
    }
    this.onceKey = given.key;
    return "once";
  }

  /** Whether Zotero still takes the saved key: an empty write, which a good key gets 400 for and no other 401. */
  async keyTaken(): Promise<boolean> {
    if (!this.key) return false;
    await this.writable();
    const answer = await this.send("POST", `${ZOTERO_LIBRARY}/items`, {
      headers: { "Content-Type": "application/json", "Zotero-Server-ID": this.serverId, "Zotero-API-Key": this.key }, body: "[]",
    });
    if (answer.status !== 401) return true;
    this.forgetKey();
    return false;
  }

  private forgetKey(): void {
    this.key = "";
    this.onKey?.("");
  }

  /**
   * Before work of many writes: a key that lasts, asked for when there is none. Allowed only
   * once, that key is spent on nothing and the work does not begin: half of it written and the
   * rest asking again each time is worse than none.
   */
  async allowLasting(): Promise<void> {
    if (await this.keyTaken()) return;
    if ((await this.allow()) === "always") return;
    const spent = this.onceKey;
    this.onceKey = "";
    await this.send("POST", `${ZOTERO_LIBRARY}/items`, {
      headers: { "Content-Type": "application/json", "Zotero-Server-ID": this.serverId, "Zotero-API-Key": spent }, body: "[]",
    });
    throw new ZoteroError("zotero_write_once", "Writing was allowed once; this needs \"Always Allow\" in Zotero's dialog");
  }

  /**
   * A write to the user's library with the key, asked for when there is none. A key Zotero no
   * longer takes (its authorizations cleared in its settings) is dropped and asked for once more.
   */
  async write(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown,
              extra: { form?: Record<string, string>; headers?: Record<string, string> } = {}): Promise<ZoteroAnswer> {
    await this.writable();
    for (let attempt = 0; attempt < 2; attempt++) {
      let key = this.key || this.onceKey;
      if (!key) {
        if (this.onceSpent) throw new ZoteroError("zotero_write_once", "Writing was allowed once; this needs \"Always Allow\" in Zotero's dialog");
        await this.allow();
        key = this.key || this.onceKey;
      }
      const answer = await this.send(method, `${ZOTERO_LIBRARY}${path}`, {
        headers: {
          "Content-Type": extra.form ? "application/x-www-form-urlencoded" : "application/json",
          "Zotero-Server-ID": this.serverId, "Zotero-API-Key": key, ...extra.headers,
        },
        body: extra.form ? formBody(extra.form) : body === undefined ? undefined : JSON.stringify(body),
      });
      if (key === this.onceKey) {
        // Zotero spends it on whatever it was sent with.
        this.onceKey = "";
        this.onceSpent = true;
      }
      if (answer.status !== 401) return answer;
      if (key === this.key) this.forgetKey();
    }
    throw new ZoteroError("zotero_error", "Zotero did not take the key it gave", 401);
  }

  /** A write that must succeed, as JSON ({} for an answer without a body). */
  async writeJson<T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown,
                     extra: { form?: Record<string, string>; headers?: Record<string, string> } = {}): Promise<T> {
    const answer = await this.write(method, path, body, extra);
    if (answer.status < 200 || answer.status >= 300) throw this.failure(answer, `${method} ${path}`);
    return (answer.body.trim() ? JSON.parse(answer.body) : {}) as T;
  }

  /**
   * A file into a stored-file attachment: Zotero's three steps (the upload asked for with the
   * file's md5, its bytes sent, the upload registered). "exists": Zotero already has this very file.
   */
  async upload(attachmentKey: string, file: string, name: string = basename(file), contentType?: string): Promise<"uploaded" | "exists"> {
    const stat = statSync(file);
    const md5 = await md5Of(file);
    const first = await this.write("POST", `/items/${attachmentKey}/file`, undefined, {
      form: { md5, filename: name, filesize: String(stat.size), mtime: String(Math.round(stat.mtimeMs)), ...(contentType ? { contentType } : {}) },
      headers: { "If-None-Match": "*" },
    });
    if (first.status === 412) {
      // The attachment has a file already (Zotero 10.0.9 says so before it compares): this very one, or another.
      const there = await this.readJson<{ data?: { md5?: string } }>(`/items/${attachmentKey}`);
      if (there.data?.md5 === md5) return "exists";
      throw new ZoteroError("zotero_error", `The attachment ${attachmentKey} already holds another file`, 412);
    }
    if (first.status !== 200) throw this.failure(first, "Asking Zotero for a place to upload the file");
    const asked = JSON.parse(first.body) as { exists?: number; url?: string; uploadKey?: string; prefix?: string; suffix?: string; contentType?: string };
    if (asked.exists) return "exists";
    if (!asked.url || !asked.uploadKey) throw new ZoteroError("zotero_error", "Zotero gave no place to upload the file to");
    // The bytes go to Zotero itself: the place's path, at the address this client talks to.
    const place = new URL(asked.url).pathname;
    const type = { "Content-Type": asked.contentType || contentType || "application/octet-stream" };
    const wrapped = Boolean(asked.prefix || asked.suffix);
    const sent = await this.send("POST", place, wrapped
      ? { headers: type, body: Buffer.concat([Buffer.from(asked.prefix ?? "", "utf8"), readFileSync(file), Buffer.from(asked.suffix ?? "", "utf8")]), timeoutMs: 10 * 60_000 }
      : { headers: type, file, timeoutMs: 10 * 60_000 });
    if (sent.status !== 201) throw this.failure(sent, "Sending the file to Zotero");
    const registered = await this.write("POST", `/items/${attachmentKey}/file`, undefined, {
      form: { upload: asked.uploadKey }, headers: { "If-None-Match": "*" },
    });
    if (registered.status !== 204) throw this.failure(registered, "Registering the file with Zotero");
    return "uploaded";
  }
}
