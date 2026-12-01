/**
 * A stand-in for Zotero's local interface (the desktop app's http://127.0.0.1:23119), for tests:
 * what Zotero 10.0.9 answered on a test library on 2026-11-30, as far as PaperSearch asks.
 * Reading without a key once the option is ticked; writing with the server's id and a key that
 * Zotero's dialog gives ("always", "once", "deny"); files in three steps.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface FakeZoteroOptions {
  version?: string;
  /** The option "Allow other applications on this computer to communicate with Zotero". */
  localApi?: boolean;
  /** What the user chooses in the dialog. */
  answer?: "always" | "once" | "deny" | "busy";
  /** The port to listen on; any free one when not given. */
  port?: number;
}

type Data = Record<string, any>;
interface Stored { key: string; version: number; data: Data }

export interface FakeZotero {
  url: string;
  options: Required<FakeZoteroOptions>;
  items: Map<string, Stored>;
  collections: Map<string, Stored>;
  /** Each attachment's stored file: its name and where it is. */
  files: Map<string, { name: string; path: string; md5: string }>;
  /** Keys Zotero takes: true for one that lasts. */
  keys: Map<string, boolean>;
  /** Dialogs shown. */
  prompts: number;
  /** Every request as "METHOD /path". */
  requests: string[];
  /** File names whose upload Zotero fails to take. */
  failUploads: Set<string>;
  /** Saved searches, each with the items it finds. */
  searches: Array<{ key: string; name: string; items: string[] }>;
  addItem(data: Data): string;
  addCollection(name: string, parent?: string): string;
  /** A stored file for an attachment already there (as Zotero has it after a download of its own). */
  addFile(attachmentKey: string, name: string, bytes: Buffer): void;
  close(): Promise<void>;
}

const SERVER_ID = "fakeServer01";
/** The fields of some item types (Zotero 10.0.9; PMID and PMCID are fields since 10). */
const COMMON = ["title", "abstractNote", "date", "shortTitle", "language", "url", "accessDate", "archive", "archiveLocation", "libraryCatalog", "callNumber", "rights", "extra"];
const TYPE_FIELDS: Record<string, string[]> = {
  journalArticle: [...COMMON, "publicationTitle", "publisher", "place", "volume", "issue", "pages", "series", "seriesTitle", "seriesText", "journalAbbreviation", "DOI", "citationKey", "PMID", "PMCID", "ISSN"],
  conferencePaper: [...COMMON, "proceedingsTitle", "conferenceName", "publisher", "place", "volume", "pages", "series", "DOI", "ISBN", "citationKey"],
  preprint: [...COMMON, "genre", "repository", "archiveID", "place", "series", "seriesNumber", "DOI", "citationKey"],
  bookSection: [...COMMON, "bookTitle", "series", "seriesNumber", "volume", "numberOfVolumes", "edition", "place", "publisher", "pages", "ISBN", "citationKey"],
  book: [...COMMON, "series", "seriesNumber", "volume", "numberOfVolumes", "edition", "place", "publisher", "numPages", "ISBN", "citationKey"],
  document: [...COMMON, "publisher", "citationKey"],
};
const NOT_FIELDS = new Set(["itemType", "creators", "tags", "collections", "relations", "parentItem"]);
const KEY_LETTERS = "23456789ABCDEFGHIJKLMNPQRSTUVWXYZ";
const newKey = (taken: (key: string) => boolean): string => {
  for (;;) {
    const key = Array.from(randomBytes(8), (byte) => KEY_LETTERS[byte % KEY_LETTERS.length]).join("");
    if (!taken(key)) return key;
  }
};
/** As Zotero before 10.0.6 read a form: a "+" stays a "+". */
const formOf = (body: string): Record<string, string> =>
  Object.fromEntries(body.split("&").filter(Boolean).map((pair) => {
    const [name, value = ""] = pair.split("=");
    return [decodeURIComponent(name), decodeURIComponent(value)];
  }));

export async function startFakeZotero(given: FakeZoteroOptions = {}): Promise<FakeZotero> {
  const options = { version: "10.0.9", localApi: true, answer: "always" as const, port: 0, ...given };
  const storage = mkdtempSync(join(tmpdir(), "fake-zotero-"));
  const items = new Map<string, Stored>();
  const collections = new Map<string, Stored>();
  const files = new Map<string, { name: string; path: string; md5: string }>();
  const keys = new Map<string, boolean>();
  const uploads = new Map<string, { item: string; md5: string; name: string; bytes?: Buffer }>();
  const requests: string[] = [];
  let libraryVersion = 0;
  let port = 0;
  const major = () => Number.parseInt(options.version, 10);
  const base = () => `http://localhost:${port}/api/users/0`;

  const childrenOf = (key: string) => [...items.values()].filter((item) => item.data.parentItem === key && !item.data.deleted);
  // The attachment Zotero opens first (Zotero.Items.getBestAttachments): a file, not a link; a PDF first, then the oldest.
  const bestOf = (key: string) => childrenOf(key).filter((child) => child.data.itemType === "attachment" && child.data.linkMode !== "linked_url")
    .sort((a, b) => Number(b.data.contentType === "application/pdf") - Number(a.data.contentType === "application/pdf") || a.version - b.version)[0];
  const shown = (item: Stored) => {
    const file = files.get(item.key);
    const first = item.data.creators?.[0];
    return {
      key: item.key, version: item.version,
      library: { type: "user", id: 0, name: "My Library", links: { self: { href: base(), type: "application/json" } } },
      links: {
        self: { href: `${base()}/items/${item.key}`, type: "application/json" },
        ...(item.data.parentItem ? { up: { href: `${base()}/items/${item.data.parentItem}`, type: "application/json" } } : {}),
        ...(!item.data.parentItem && bestOf(item.key) ? { attachment: { href: `${base()}/items/${bestOf(item.key)!.key}`, type: "application/json",
          attachmentType: bestOf(item.key)!.data.contentType } } : {}),
        ...(file ? { enclosure: { href: `file://${file.path}`, type: item.data.contentType, title: file.name, length: 1 } } : {}),
      },
      meta: { numChildren: childrenOf(item.key).length, ...(first ? { creatorSummary: first.lastName ?? first.name } : {}),
        ...(item.data.date ? { parsedDate: String(item.data.date) } : {}) },
      data: { key: item.key, version: item.version, ...item.data, ...(file ? { filename: file.name, md5: file.md5 } : {}) },
    };
  };
  const shownCollection = (collection: Stored) => ({
    key: collection.key, version: collection.version,
    library: { type: "user", id: 0, name: "My Library", links: { self: { href: base(), type: "application/json" } } },
    links: { self: { href: `${base()}/collections/${collection.key}`, type: "application/json" } },
    meta: {
      numCollections: [...collections.values()].filter((other) => other.data.parentCollection === collection.key).length,
      numItems: [...items.values()].filter((item) => !item.data.parentItem && !item.data.deleted && (item.data.collections ?? []).includes(collection.key)).length,
    },
    data: { key: collection.key, version: collection.version, ...collection.data },
  });

  const addItem = (data: Data): string => {
    const key = newKey((candidate) => items.has(candidate));
    libraryVersion += 1;
    const regular = !["attachment", "note", "annotation"].includes(data.itemType);
    items.set(key, { key, version: libraryVersion, data: { tags: [], relations: {}, ...(regular ? { collections: [] } : {}), ...data,
      dateAdded: "2026-11-30T00:00:00Z", dateModified: "2026-11-30T00:00:00Z" } });
    return key;
  };
  const addCollection = (name: string, parent?: string): string => {
    const key = newKey((candidate) => collections.has(candidate));
    libraryVersion += 1;
    collections.set(key, { key, version: libraryVersion, data: { name, parentCollection: parent ?? false, relations: {} } });
    return key;
  };
  const addFile = (attachmentKey: string, name: string, bytes: Buffer): void => {
    const path = join(storage, `${attachmentKey}-${name}`);
    writeFileSync(path, bytes);
    files.set(attachmentKey, { name, path, md5: createHash("md5").update(bytes).digest("hex") });
  };

  /** The items a listing gives: by path, then the filters of its query. */
  const listed = (path: string, query: URLSearchParams): Stored[] | undefined => {
    let found = [...items.values()];
    const inCollection = /^\/collections\/([^/]+)\/items(\/top)?$/.exec(path);
    const trashed = path === "/items/trash";
    if (inCollection) {
      if (!collections.has(inCollection[1])) return undefined;
      const members = new Set(found.filter((item) => (item.data.collections ?? []).includes(inCollection[1])).map((item) => item.key));
      found = found.filter((item) => members.has(item.key) || members.has(item.data.parentItem));
    }
    found = found.filter((item) => {
      const parent = item.data.parentItem ? items.get(item.data.parentItem) : undefined;
      return trashed ? Boolean(item.data.deleted) : !item.data.deleted && !parent?.data.deleted;
    });
    if (path.endsWith("/top")) found = found.filter((item) => !item.data.parentItem);
    const wanted = query.get("itemKey");
    if (wanted) found = found.filter((item) => wanted.split(",").includes(item.key));
    const tag = query.get("tag");
    if (tag) found = found.filter((item) => (item.data.tags ?? []).some((each: Data) => each.tag === tag));
    const type = query.get("itemType");
    if (type) found = found.filter((item) => (type.startsWith("-") ? item.data.itemType !== type.slice(1) : item.data.itemType === type));
    const q = query.get("q")?.toLowerCase();
    if (q) {
      // The quick search: by title, creator and year it finds regular items only; by every field ("fields", and
      // "everything" with the full text) attachments and notes too (Windows, Zotero 10.0.8, 2026-12-01).
      const anyField = ["fields", "everything"].includes(query.get("qmode") ?? "");
      found = found.filter((item) => {
        if (item.data.parentItem && !anyField) return false;
        const data = item.data;
        const text = anyField ? JSON.stringify(data) : [data.title, ...(data.creators ?? []).map((c: Data) => `${c.firstName ?? ""} ${c.lastName ?? c.name ?? ""}`), data.date].join(" ");
        return text.toLowerCase().includes(q);
      });
    }
    return found;
  };

  const handle = (request: IncomingMessage, response: ServerResponse, raw: Buffer): void => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const method = request.method ?? "GET";
    requests.push(`${method} ${url.pathname}`);
    const reply = (status: number, body: unknown = "", headers: Record<string, string> = {}) => {
      const json = typeof body !== "string";
      response.writeHead(status, {
        "X-Zotero-Version": options.version,
        ...(url.pathname.startsWith("/api/") ? { "Zotero-API-Version": "3", ...(major() >= 10 ? { "Zotero-Server-ID": SERVER_ID } : {}) } : {}),
        "Content-Type": json ? "application/json" : "text/plain", ...headers,
      });
      response.end(json ? JSON.stringify(body) : body);
    };
    if (!url.pathname.startsWith("/api/") || major() < 7) return reply(404, "No endpoint found");
    if (!options.localApi) return reply(403, "Local API is not enabled");
    if (url.pathname === "/api/") return reply(200, "Nothing to see here.");
    if (url.pathname === "/api/itemTypeFields") {
      const fields = (TYPE_FIELDS[url.searchParams.get("itemType") ?? ""] ?? []).filter((field) => major() >= 10 || !["PMID", "PMCID"].includes(field));
      return fields.length ? reply(200, fields.map((field) => ({ field, localized: field }))) : reply(400, "Invalid item type");
    }
    const text = raw.toString("utf8");
    const write = method !== "GET";

    const upload = /^\/api\/local\/uploads\/(\w+)$/.exec(url.pathname);
    if (upload) {
      const pending = uploads.get(upload[1]);
      if (!pending) return reply(404, "Unknown or expired upload key");
      if (fake.failUploads.has(pending.name)) return reply(500, "Upload failed: disk full");
      if (createHash("md5").update(raw).digest("hex") !== pending.md5) return reply(400, "File MD5 does not match expected");
      pending.bytes = raw;
      return reply(201);
    }
    if (write) {
      if (major() < 10) return reply(url.pathname === "/api/local/authorize" ? 404 : 405, url.pathname === "/api/local/authorize" ? "No endpoint found" : "Method not allowed");
      const id = request.headers["zotero-server-id"];
      if (!id) return reply(428, "Zotero-Server-ID not provided");
      if (id !== SERVER_ID) return reply(412, "Zotero-Server-ID does not match this server");
    }
    if (url.pathname === "/api/local/authorize") {
      fake.prompts += 1;
      if (options.answer === "busy") return reply(429, "Too many authorization requests", { "Retry-After": "60" });
      if (options.answer === "deny") return reply(403, { denied: true });
      const key = randomBytes(16).toString("hex");
      keys.set(key, options.answer === "always");
      return reply(200, { key, remember: options.answer === "always" });
    }
    if (write) {
      const key = String(request.headers["zotero-api-key"] ?? "");
      if (!key) return reply(401, "API key required -- POST /api/local/authorize to obtain one");
      if (!keys.has(key)) return reply(401, "Invalid or expired API key");
      if (!keys.get(key)) keys.delete(key);  // a key for one write
    }
    if (!url.pathname.startsWith("/api/users/0")) return reply(404, "Not found");
    const path = url.pathname.slice("/api/users/0".length);
    const query = url.searchParams;
    const lastVersion = { "Last-Modified-Version": String(libraryVersion) };
    /** A change needs the version it was read at (If-Unmodified-Since-Version, or version in the body). */
    const stale = (stored: Stored, body: Data): [number, string] | undefined => {
      const given = request.headers["if-unmodified-since-version"] ?? body.version;
      if (given === undefined) return [428, "If-Unmodified-Since-Version not provided"];
      return Number(given) === stored.version ? undefined : [412, `item has been modified since specified version (expected ${given}, found ${stored.version})`];
    };
    const created = (made: Stored[], show: (stored: Stored) => unknown, failed: Record<string, unknown>) => reply(200, {
      successful: Object.fromEntries(made.map((stored, at) => [String(at), show(stored)])),
      success: Object.fromEntries(made.map((stored, at) => [String(at), stored.key])), unchanged: {}, failed,
    }, { "Last-Modified-Version": String(libraryVersion) });

    // Collections.
    if (path === "/collections" && method === "GET") {
      const limit = Number(query.get("limit")) || collections.size;
      return reply(200, [...collections.values()].slice(0, limit).map(shownCollection), { ...lastVersion, "Total-Results": String(collections.size) });
    }
    if (path === "/collections" && method === "POST") {
      const made = (JSON.parse(text) as Data[]).map((each) => collections.get(addCollection(each.name, each.parentCollection || undefined))!);
      return created(made, shownCollection, {});
    }
    const oneCollection = /^\/collections\/([^/]+)$/.exec(path);
    if (oneCollection) {
      const stored = collections.get(oneCollection[1]);
      if (!stored) return reply(404, "Not found");
      if (method === "GET") return reply(200, shownCollection(stored), lastVersion);
      if (method === "PATCH") {
        const body = JSON.parse(text) as Data;
        const refused = stale(stored, body);
        if (refused) return reply(...refused);
        libraryVersion += 1;
        const { version: _version, ...changes } = body;
        stored.data = { ...stored.data, ...changes };
        stored.version = libraryVersion;
        return reply(204, "", { "Last-Modified-Version": String(libraryVersion) });
      }
    }

    // A file of an attachment.
    const file = /^\/items\/([^/]+)\/file(\/view\/url)?$/.exec(path);
    if (file) {
      const stored = items.get(file[1]);
      if (!stored) return reply(404, "Not found");
      if (method === "GET") return files.has(stored.key) ? reply(200, `file://${files.get(stored.key)!.path}`) : reply(404, "Not found");
      if (!["imported_file", "imported_url"].includes(stored.data.linkMode)) return reply(400, "Cannot upload files for non-imported attachments");
      const form = formOf(text);
      if (!request.headers["if-none-match"] && !request.headers["if-match"]) return reply(428, "If-Match/If-None-Match header not provided");
      if (form.upload !== undefined) {
        const pending = uploads.get(form.upload);
        if (!pending?.bytes) return reply(400, "Upload not found or not completed");
        addFile(stored.key, pending.name, pending.bytes);
        uploads.delete(form.upload);
        libraryVersion += 1;
        stored.version = libraryVersion;
        return reply(204, "", { "Last-Modified-Version": String(libraryVersion) });
      }
      // Zotero 10.0.9 refuses before it compares the file (checked on a test library, 2026-11-30).
      if (files.has(stored.key)) return reply(412, "If-None-Match: * set but file exists");
      if (!/^[a-f0-9]{32}$/.test(form.md5 ?? "") || !form.filename || !form.filesize || !(Number(form.mtime) > 10_000_000_000)) return reply(400, "Upload parameters not provided");
      const uploadKey = randomBytes(16).toString("hex");
      uploads.set(uploadKey, { item: stored.key, md5: form.md5, name: form.filename });
      return reply(200, { url: `http://${request.headers.host}/api/local/uploads/${uploadKey}`, uploadKey, contentType: stored.data.contentType ?? "application/octet-stream", prefix: "", suffix: "" });
    }

    // Items.
    if (path === "/items" && method === "POST") {
      const asked = JSON.parse(text) as Data[];
      if (!asked.length) return reply(400, "No items provided");
      if (asked.length > 50) return reply(413, "Cannot add more than 50 items at a time");
      const made: Stored[] = [];
      const failed: Record<string, unknown> = {};
      const ok: Record<string, unknown> = {};
      asked.forEach((each, at) => {
        if (!each.itemType) failed[String(at)] = { code: 400, message: "'itemType' property not provided" };
        else if (each.parentItem && !items.has(each.parentItem)) failed[String(at)] = { key: each.parentItem, code: 409, message: `Parent item ${each.parentItem} not found` };
        else if ((each.collections ?? []).some((key: string) => !collections.has(key))) failed[String(at)] = { code: 409, message: "Collection not found" };
        else if (TYPE_FIELDS[each.itemType] && Object.keys(each).some((name) => !NOT_FIELDS.has(name) && !TYPE_FIELDS[each.itemType].includes(name))) {
          const bad = Object.keys(each).find((name) => !NOT_FIELDS.has(name) && !TYPE_FIELDS[each.itemType].includes(name));
          failed[String(at)] = { code: 400, message: `Invalid property '${bad}'` };
        }
        else { const stored = items.get(addItem(each))!; made.push(stored); ok[String(at)] = stored; }
      });
      return reply(200, {
        successful: Object.fromEntries(Object.entries(ok).map(([at, stored]) => [at, shown(stored as Stored)])),
        success: Object.fromEntries(Object.entries(ok).map(([at, stored]) => [at, (stored as Stored).key])), unchanged: {}, failed,
      }, { "Last-Modified-Version": String(libraryVersion) });
    }
    const children = /^\/items\/([^/]+)\/children$/.exec(path);
    if (children && method === "GET") return items.has(children[1]) ? reply(200, childrenOf(children[1]).map(shown), lastVersion) : reply(404, "Not found");
    const fulltext = /^\/items\/([^/]+)\/fulltext$/.exec(path);
    if (fulltext && method === "GET") {
      const content = items.get(fulltext[1])?.data.fulltext;
      return content ? reply(200, { content, indexedPages: 1, totalPages: 1 }) : reply(404, "Not found");
    }
    const one = /^\/items\/([A-Z0-9]{8})$/.exec(path);
    if (one) {
      const stored = items.get(one[1]);
      if (!stored) return reply(404, "Not found");
      if (method === "GET") return reply(200, shown(stored), lastVersion);
      if (method === "PATCH") {
        const body = JSON.parse(text) as Data;
        const refused = stale(stored, body);
        if (refused) return reply(...refused);
        if ((body.collections ?? []).some((key: string) => !collections.has(key))) return reply(409, "Collection not found");
        libraryVersion += 1;
        const { version: _version, deleted, ...changes } = body;
        stored.data = { ...stored.data, ...changes };
        if (deleted !== undefined) { if (deleted) stored.data.deleted = 1; else delete stored.data.deleted; }
        stored.version = libraryVersion;
        return reply(204, "", { "Last-Modified-Version": String(libraryVersion) });
      }
    }
    if (path === "/tags" && method === "GET") {
      const counts = new Map<string, number>();
      for (const item of items.values()) for (const tag of item.data.tags ?? []) counts.set(tag.tag, (counts.get(tag.tag) ?? 0) + 1);
      return reply(200, [...counts].map(([tag, numItems]) => ({ tag, meta: { type: 0, numItems } })), lastVersion);
    }
    if (path === "/searches" && method === "GET") return reply(200, fake.searches.map((search) => ({ key: search.key, data: { key: search.key, name: search.name, conditions: [] } })), lastVersion);
    const search = /^\/searches\/([^/]+)\/items$/.exec(path);
    if (search && method === "GET") {
      const saved = fake.searches.find((each) => each.key === search[1]);
      return saved ? reply(200, saved.items.map((key) => shown(items.get(key)!)), lastVersion) : reply(404, "Not found");
    }
    if (method === "GET") {
      const found = listed(path, query);
      if (found) {
        const format = query.get("format") ?? "json";
        const total = { ...lastVersion, "Total-Results": String(found.length) };
        if (format === "keys") return reply(200, found.map((item) => item.key).join("\n"), total);
        if (format === "bib") return reply(200, `<div class="csl-bib-body">${found.map((item) => `<div class="csl-entry">${item.data.title} [${query.get("style") ?? "chicago-notes-bibliography"}]</div>`).join("")}</div>`, { ...total, "Content-Type": "text/html" });
        if (format !== "json") return reply(200, found.map((item) => `${format}:${item.key}:${item.data.title ?? ""}`).join("\n"), total);
        const include = (query.get("include") ?? "").split(",");
        const limit = Number(query.get("limit")) || found.length;
        return reply(200, found.slice(0, limit).map((item) => ({ ...shown(item),
          ...(include.includes("citation") ? { citation: `(${item.data.creators?.[0]?.lastName ?? "?"}, ${String(item.data.date ?? "").slice(0, 4)})` } : {}),
          ...(include.includes("bib") ? { bib: `<div class="csl-entry">${item.data.title}</div>` } : {}) })), total);
      }
    }
    return reply(404, "Not found");
  };

  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      try {
        handle(request, response, Buffer.concat(chunks));
      } catch (error) {
        response.writeHead(500, { "Content-Type": "text/plain" });
        response.end(`fake Zotero failed: ${error instanceof Error ? error.stack : String(error)}`);
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(options.port, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
  const fake: FakeZotero = {
    url: `http://127.0.0.1:${port}`, options, items, collections, files, keys, prompts: 0, requests, searches: [], failUploads: new Set<string>(),
    addItem, addCollection, addFile,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
  return fake;
}
