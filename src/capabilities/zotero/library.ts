/**
 * Reading the user's Zotero library: its collections, its items (with whether each has a PDF),
 * whether a paper is already there (by DOI, PMID, or title and year), one item with its
 * attachments, notes and annotations, the items that are the same paper twice, and exports.
 * Nothing here writes.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { plainText } from "../../models/plainText.js";
import { ZoteroClient, ZoteroError } from "./ZoteroClient.js";
import type { ZoteroAttachment, ZoteroCollection, ZoteroDuplicateGroup, ZoteroItemDetails, ZoteroItemSummary, ZoteroObject } from "./types.js";

const KEY = /^[A-Z0-9]{8}$/;
/** What a quick search or a listing gives at most in a tool's answer, unless more is asked for. */
export const DEFAULT_LIMIT = 200;

export const normalDoi = (doi: unknown): string =>
  String(doi ?? "").trim().toLowerCase().replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/, "");

/** A title as two spellings of it compare: letters and digits only, lower case. */
export const normalTitle = (title: unknown): string =>
  plainText(String(title ?? "")).normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

const extraLine = (data: Record<string, any>, name: string): string =>
  new RegExp(`^${name}:\\s*(\\S+)`, "im").exec(String(data.extra ?? ""))?.[1] ?? "";
/** The DOI of an item: its field, or the line of Extra that item types without the field keep it in. */
export const doiOf = (data: Record<string, any>): string => normalDoi(data.DOI || extraLine(data, "DOI"));
/** The PMID: its own field since Zotero 10, a line of Extra before. */
export const pmidOf = (data: Record<string, any>): string => String(data.PMID || extraLine(data, "PMID")).trim();
export const yearOf = (item: ZoteroObject): string => /\d{4}/.exec(String(item.meta?.parsedDate ?? item.data.date ?? ""))?.[0] ?? "";

const isRegular = (item: ZoteroObject): boolean => !["attachment", "note", "annotation"].includes(item.data.itemType);
/**
 * The paper's PDF among an item's attachments: stored in Zotero or linked from disk, not a link to a
 * web page, and not a supplementary file that happens to be a PDF (its title says Supplementary).
 */
export const isPdf = (child: ZoteroObject): boolean =>
  child.data.itemType === "attachment" && child.data.contentType === "application/pdf" && child.data.linkMode !== "linked_url"
  && !/^supplementary\b/i.test(String(child.data.title ?? ""));

// --- collections ---------------------------------------------------------

/** Every collection with its path ("parent/child"). */
export async function listCollections(client: ZoteroClient): Promise<ZoteroCollection[]> {
  const raw = await client.readJson<ZoteroObject[]>("/collections");
  const byKey = new Map(raw.map((each) => [each.key, each]));
  const pathOf = (each: ZoteroObject, seen = new Set<string>()): string => {
    const parent = each.data.parentCollection ? byKey.get(each.data.parentCollection) : undefined;
    if (!parent || seen.has(each.key)) return each.data.name;
    return `${pathOf(parent, new Set([...seen, each.key]))}/${each.data.name}`;
  };
  return raw.map((each) => ({
    key: each.key, name: each.data.name, path: pathOf(each),
    ...(each.data.parentCollection ? { parent: each.data.parentCollection as string } : {}),
    items: Number(each.meta?.numItems ?? 0),
  })).sort((a, b) => a.path.localeCompare(b.path));
}

/** The collection meant by its key, its path ("parent/child") or its name when only one has it. */
export function findCollection(collections: ZoteroCollection[], wanted: string): ZoteroCollection {
  const asked = wanted.trim().replace(/^\/+|\/+$/g, "");
  const byKey = KEY.test(asked) ? collections.find((each) => each.key === asked) : undefined;
  if (byKey) return byKey;
  const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;
  const byPath = collections.filter((each) => same(each.path, asked));
  const found = byPath.length ? byPath : collections.filter((each) => same(each.name, asked));
  if (found.length === 1) return found[0];
  if (!found.length) throw new ZoteroError("zotero_collection_unknown", `No collection "${wanted}" in Zotero`);
  throw new ZoteroError("zotero_collection_ambiguous", `Several collections are named "${wanted}": ${found.map((each) => `${each.path} (${each.key})`).join("; ")}`);
}

/** A collection and every collection inside it. */
const withDescendants = (collections: ZoteroCollection[], top: ZoteroCollection): ZoteroCollection[] => {
  const found = [top];
  for (const each of found) found.push(...collections.filter((other) => other.parent === each.key && !found.includes(other)));
  return found;
};

// --- items ---------------------------------------------------------------

/** One item as a listing shows it. pdf: whether it has the paper's PDF (withPdf for many, its children for one). */
export function summarize(item: ZoteroObject, pdf: boolean, collectionPaths: ReadonlyMap<string, string> = new Map()): ZoteroItemSummary {
  const data = item.data;
  const first = data.creators?.[0];
  return {
    key: item.key, itemType: data.itemType, title: plainText(String(data.title ?? "")),
    firstAuthor: String(item.meta?.creatorSummary ?? first?.lastName ?? first?.name ?? ""),
    year: yearOf(item),
    journal: String(data.publicationTitle || data.journalAbbreviation || data.bookTitle || data.proceedingsTitle || data.publisher || ""),
    doi: doiOf(data), pmid: pmidOf(data),
    collections: ((data.collections ?? []) as string[]).map((key) => collectionPaths.get(key) ?? key),
    tags: ((data.tags ?? []) as Array<{ tag: string }>).map((each) => each.tag),
    pdf, children: Number(item.meta?.numChildren ?? 0),
  };
}

const childrenOf = (client: ZoteroClient, key: string): Promise<ZoteroObject[]> => client.readJson<ZoteroObject[]>(`/items/${key}/children`);

/** The attachment Zotero opens first for an item (a PDF before any other file, then the oldest), as the item's own record names it. */
const bestOf = (item: ZoteroObject): { key: string; type: string } | undefined => {
  const best = item.links?.attachment;
  return best?.href ? { key: best.href.replace(/.*\//, ""), type: String(best.attachmentType ?? "") } : undefined;
};

/**
 * Which of these items have the paper's PDF, their attachments unread: Zotero takes about 15 ms an
 * attachment, 100 s for the 8,242 of a library of 6,694 items (Mac, 2026-12-01). The attachment an
 * item names as its first is a PDF whenever it has one; only when that PDF is a supplementary file
 * (a title or field that says Supplementary, as PaperSearch names them) are its attachments looked through.
 */
async function withPdf(client: ZoteroClient, items: ZoteroObject[]): Promise<Set<string>> {
  const first = items.filter((item) => bestOf(item)?.type === "application/pdf");
  if (!first.length) return new Set();
  // "fields": every field of the attachment itself, not the full text (where most papers say "supplementary").
  const supplementary = new Set((await client.readText("/items", { itemType: "attachment", q: "Supplementary", qmode: "fields", format: "keys" }))
    .split(/\s+/).filter(Boolean));
  const having = new Set<string>();
  for (const item of first) {
    if (!supplementary.has(bestOf(item)!.key) || (await childrenOf(client, item.key)).some(isPdf)) having.add(item.key);
  }
  return having;
}

export interface ListOptions {
  collection?: string;
  /** The collections inside it too. */
  subcollections?: boolean;
  query?: string;
  /** The query also against every field and the indexed full text, not title, creator and year alone. */
  fulltext?: boolean;
  tag?: string;
  /** Only the items without a PDF. */
  missingPdf?: boolean;
  /** The trash, not the library. */
  trash?: boolean;
  /** A saved search, by its name or key. */
  savedSearch?: string;
  limit?: number;
}

export interface Listing {
  collection?: string;
  /** How many items fit what was asked; ``items`` holds at most ``limit`` of them. */
  count: number;
  truncated?: boolean;
  items: ZoteroItemSummary[];
  /** The DOIs of all of them (not only the ones shown): what a download is asked for. */
  dois: string[];
  /** How many of them have no DOI. */
  withoutDoi: number;
}

/** The items of a collection, a search, a tag, the trash or a saved search; the whole library when nothing is asked. */
export async function listItems(client: ZoteroClient, options: ListOptions = {}): Promise<Listing> {
  const collections = await listCollections(client);
  const paths = new Map(collections.map((each) => [each.key, each.path]));
  const search = { ...(options.query ? { q: options.query, ...(options.fulltext ? { qmode: "everything" } : {}) } : {}), ...(options.tag ? { tag: options.tag } : {}) };
  // The items themselves, never their attachments and notes (see withPdf).
  let items: ZoteroObject[];
  let collection: ZoteroCollection | undefined;
  if (options.trash) {
    // What is in the trash, each thing by itself: a trashed attachment or note is listed beside its item.
    items = await client.readJson<ZoteroObject[]>("/items/trash");
  } else if (options.savedSearch) {
    const searches = await client.readJson<ZoteroObject[]>("/searches");
    const wanted = options.savedSearch.trim();
    const found = searches.filter((each) => each.key === wanted || each.data.name === wanted);
    if (found.length !== 1) throw new ZoteroError("zotero_bad_request", `${found.length ? "Several saved searches are" : "No saved search is"} named "${wanted}"`);
    items = (await client.readJson<ZoteroObject[]>(`/searches/${found[0].key}/items`)).filter((item) => !item.data.parentItem && isRegular(item));
  } else if (options.collection) {
    collection = findCollection(collections, options.collection);
    items = [];
    const seen = new Set<string>();
    for (const each of options.subcollections ? withDescendants(collections, collection) : [collection]) {
      for (const item of await client.readJson<ZoteroObject[]>(`/collections/${each.key}/items/top`, search)) {
        if (!seen.has(item.key) && isRegular(item)) { seen.add(item.key); items.push(item); }
      }
    }
  } else {
    items = (await client.readJson<ZoteroObject[]>("/items/top", search)).filter(isRegular);
  }
  const having = await withPdf(client, items);
  let rows = items.map((item) => summarize(item, having.has(item.key), paths));
  if (options.missingPdf) rows = rows.filter((row) => !row.pdf && !["attachment", "note", "annotation"].includes(row.itemType));
  const limit = Math.max(1, options.limit ?? DEFAULT_LIMIT);
  const dois = [...new Set(rows.map((row) => row.doi).filter(Boolean))];
  return {
    ...(collection ? { collection: collection.path } : {}), count: rows.length, ...(rows.length > limit ? { truncated: true } : {}),
    items: rows.slice(0, limit), dois, withoutDoi: rows.filter((row) => !row.doi).length,
  };
}

// --- is this paper in the library? ----------------------------------------

export interface Wanted { doi?: string; pmid?: string; title?: string; year?: string }

/** The quick search takes words; a title's punctuation is not among them. */
const titleWords = (title: string): string =>
  plainText(title).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1).slice(0, 8).join(" ");

/**
 * The items of the library that are this paper: by DOI, then by PMID, then by title and year
 * (the same title, and the same year when both have one). Every match is listed; the first is
 * the one a save uses.
 */
export async function findPaper(client: ZoteroClient, wanted: Wanted): Promise<Array<{ item: ZoteroObject; by: "doi" | "pmid" | "title" }>> {
  const tops = async (query: Record<string, string>) => (await client.readJson<ZoteroObject[]>("/items/top", query)).filter(isRegular);
  const doi = normalDoi(wanted.doi);
  if (doi) {
    const same = (await tops({ q: doi, qmode: "everything" })).filter((item) => doiOf(item.data) === doi);
    if (same.length) return same.map((item) => ({ item, by: "doi" as const }));
  }
  const pmid = String(wanted.pmid ?? "").trim();
  if (pmid) {
    const same = (await tops({ q: pmid, qmode: "everything" })).filter((item) => pmidOf(item.data) === pmid);
    if (same.length) return same.map((item) => ({ item, by: "pmid" as const }));
  }
  const title = normalTitle(wanted.title);
  if (title.length >= 12) {
    const same = (await tops({ q: titleWords(String(wanted.title)) })).filter((item) => {
      const year = yearOf(item);
      return normalTitle(item.data.title) === title && (!wanted.year || !year || year === String(wanted.year));
    });
    // A paper of the same title with another DOI is another paper (an erratum, a second part).
    return same.filter((item) => !doi || !doiOf(item.data)).map((item) => ({ item, by: "title" as const }));
  }
  return [];
}

/** For each DOI and PMID asked, the items that are it; and the ones not in the library. */
export async function lookup(client: ZoteroClient, ids: { dois?: string[]; pmids?: string[] }): Promise<{
  found: Array<{ id: string; items: ZoteroItemSummary[] }>; missing: string[] }> {
  const paths = new Map((await listCollections(client)).map((each) => [each.key, each.path]));
  const found: Array<{ id: string; items: ZoteroItemSummary[] }> = [];
  const missing: string[] = [];
  const asked = [...(ids.dois ?? []).map((doi) => ({ id: doi, wanted: { doi } })), ...(ids.pmids ?? []).map((pmid) => ({ id: pmid, wanted: { pmid } }))];
  for (const { id, wanted } of asked) {
    const matches = await findPaper(client, wanted);
    if (!matches.length) { missing.push(id); continue; }
    const items: ZoteroItemSummary[] = [];
    for (const { item } of matches) items.push(summarize(item, (await childrenOf(client, item.key)).some(isPdf), paths));
    found.push({ id, items });
  }
  return { found, missing };
}

// --- one item --------------------------------------------------------------

function attachmentOf(child: ZoteroObject): ZoteroAttachment {
  const href = child.links?.enclosure?.href;
  let path: string | undefined;
  try {
    path = href?.startsWith("file:") ? fileURLToPath(href) : undefined;
  } catch {
    path = undefined;
  }
  return {
    key: child.key, title: String(child.data.title ?? ""), linkMode: String(child.data.linkMode ?? ""),
    ...(child.data.contentType ? { contentType: String(child.data.contentType) } : {}),
    ...(child.data.filename ? { filename: String(child.data.filename) } : {}),
    ...(path ? { path } : {}), ...(child.data.url ? { url: String(child.data.url) } : {}),
    ...(child.data.md5 ? { md5: String(child.data.md5) } : {}),
  };
}

/** The item of a key, a DOI, a PMID or a title; with ``trash``, one in the trash too (to restore it). */
export async function itemOf(client: ZoteroClient, wanted: string, options: { trash?: boolean } = {}): Promise<ZoteroObject> {
  const asked = wanted.trim();
  if (KEY.test(asked)) {
    const answer = await client.read(`/items/${asked}`);
    if (answer.status === 200) return JSON.parse(answer.body) as ZoteroObject;
    if (answer.status !== 404) throw new ZoteroError("zotero_error", `GET /items/${asked}: Zotero answered ${answer.status} ${answer.body.slice(0, 200)}`, answer.status);
  }
  // A PMID, a DOI, or else the title (a title searched as a DOI took 17 s of full-text search to find nothing, Mac 2026-12-01).
  const ids: Wanted = /^\d+$/.test(asked) ? { pmid: asked } : /^10\.\d{4,9}\//.test(normalDoi(asked)) ? { doi: asked } : { title: asked };
  const found = await findPaper(client, ids);
  if (found.length) return found[0].item;
  if (options.trash) {
    // The searches leave the trash out: its own list is looked through.
    const same = (item: ZoteroObject) => (ids.pmid ? pmidOf(item.data) === ids.pmid
      : ids.doi ? doiOf(item.data) === normalDoi(ids.doi) : normalTitle(item.data.title) === normalTitle(ids.title));
    const trashed = (await client.readJson<ZoteroObject[]>("/items/trash")).find((item) => !item.data.parentItem && same(item));
    if (trashed) return trashed;
  }
  throw new ZoteroError("zotero_item_unknown", `No item "${wanted}" in Zotero`);
}

/** One item: its fields, where its attachments are on this computer, its notes and its annotations. */
/** A note's text, a line for each paragraph and line break (plainText alone makes one line of it). */
const noteText = (html: string): string =>
  html.replace(/\s+/g, " ").replace(/<\/(p|div|h\d|li)>|<br\s*\/?>/gi, "$&\n").split("\n").map(plainText).filter(Boolean).join("\n");

export async function itemDetails(client: ZoteroClient, wanted: string, options: { fulltext?: boolean; maxChars?: number } = {}): Promise<ZoteroItemDetails> {
  const item = await itemOf(client, wanted);
  const paths = new Map((await listCollections(client)).map((each) => [each.key, each.path]));
  const children = await childrenOf(client, item.key);
  const attachments = children.filter((child) => child.data.itemType === "attachment");
  const annotations: ZoteroItemDetails["annotations"] = [];
  let fulltext: ZoteroItemDetails["fulltext"];
  for (const attachment of attachments.filter(isPdf)) {
    // Annotations are the attachment's own children.
    for (const mark of (await childrenOf(client, attachment.key)).filter((child) => child.data.itemType === "annotation")) {
      annotations.push({
        key: mark.key, attachment: attachment.key, type: String(mark.data.annotationType ?? ""),
        ...(mark.data.annotationText ? { text: String(mark.data.annotationText) } : {}),
        ...(mark.data.annotationComment ? { comment: String(mark.data.annotationComment) } : {}),
        ...(mark.data.annotationColor ? { color: String(mark.data.annotationColor) } : {}),
        ...(mark.data.annotationPageLabel ? { page: String(mark.data.annotationPageLabel) } : {}),
      });
    }
    if (options.fulltext && !fulltext) {
      const answer = await client.read(`/items/${attachment.key}/fulltext`);
      if (answer.status === 200) {
        const content = String((JSON.parse(answer.body) as { content?: string }).content ?? "");
        const most = options.maxChars ?? 20_000;
        fulltext = { attachment: attachment.key, chars: content.length, text: content.slice(0, most), ...(content.length > most ? { truncated: true } : {}) };
      }
    }
  }
  const { key: _key, version: _version, collections: _collections, tags: _tags, relations: _relations, ...fields } = item.data;
  return {
    ...summarize(item, attachments.some(isPdf), paths), fields,
    attachments: attachments.map(attachmentOf),
    notes: children.filter((child) => child.data.itemType === "note").map((note) => ({ key: note.key, text: noteText(String(note.data.note ?? "")) })),
    annotations, ...(fulltext ? { fulltext } : {}),
  };
}

// --- the same paper twice ---------------------------------------------------

/** The items that are one paper more than once: by DOI, then by title and year among the rest. Listed, never merged. */
export async function findDuplicates(client: ZoteroClient, options: { collection?: string } = {}): Promise<{ collection?: string; groups: ZoteroDuplicateGroup[] }> {
  const collections = await listCollections(client);
  const paths = new Map(collections.map((each) => [each.key, each.path]));
  const collection = options.collection ? findCollection(collections, options.collection) : undefined;
  const items = (await client.readJson<ZoteroObject[]>(collection ? `/collections/${collection.key}/items/top` : "/items/top")).filter(isRegular);
  const having = await withPdf(client, items);
  const rows = items.map((item) => ({ ...summarize(item, having.has(item.key), paths), dateAdded: String(item.data.dateAdded ?? "") }));
  const groups: ZoteroDuplicateGroup[] = [];
  const taken = new Set<string>();
  const gather = (by: "doi" | "title", keyOf: (row: typeof rows[number]) => string) => {
    const sets = new Map<string, typeof rows>();
    for (const row of rows) {
      const key = taken.has(row.key) ? "" : keyOf(row);
      if (key) sets.set(key, [...(sets.get(key) ?? []), row]);
    }
    for (const [value, same] of sets) {
      if (same.length < 2) continue;
      for (const row of same) taken.add(row.key);
      groups.push({ by, value: by === "doi" ? value : same[0].title, items: same.sort((a, b) => a.dateAdded.localeCompare(b.dateAdded)) });
    }
  };
  gather("doi", (row) => row.doi);
  // The same title and year, and no two different DOIs among them (a correction carries its paper's title).
  gather("title", (row) => (normalTitle(row.title).length >= 12 && row.year ? `${normalTitle(row.title)}|${row.year}` : ""));
  const kept = groups.filter((group) => group.by === "doi" || new Set(group.items.map((row) => row.doi).filter(Boolean)).size <= 1);
  return { ...(collection ? { collection: collection.path } : {}), groups: kept };
}

// --- exports -----------------------------------------------------------------

/** The formats Zotero's translators write. */
export const EXPORT_FORMATS = ["bibtex", "biblatex", "ris", "csljson", "csv", "mods", "refer", "tei", "rdf_zotero"] as const;

export interface ExportOptions {
  items?: string[];
  collection?: string;
  /** One of EXPORT_FORMATS; "bibliography" (the entries, in a citation style); "citation" (the in-text citations). */
  format: string;
  /** A citation style ("apa", "vancouver", "nature"); Zotero's default when not given. */
  style?: string;
  /** A file to write the result into. */
  output?: string;
}

/** Zotero's own export of items or a collection; a bibliography or citations in a style. */
export async function exportItems(client: ZoteroClient, options: ExportOptions): Promise<{ format: string; count: number; text: string; html?: string; output?: string }> {
  if (!options.items?.length && !options.collection) throw new ZoteroError("zotero_bad_request", "Give the items' keys or a collection to export");
  const collection = options.collection ? findCollection(await listCollections(client), options.collection) : undefined;
  const path = collection ? `/collections/${collection.key}/items/top` : "/items/top";
  // Each item by its key, or by its DOI or PMID: Zotero takes a filter that is no key for no filter at all, and a DOI
  // given here exported the whole library (Windows, 2026-12-01).
  const keys: string[] = [];
  for (const wanted of options.items ?? []) keys.push(KEY.test(wanted.trim()) ? wanted.trim() : (await itemOf(client, wanted)).key);
  const which = keys.length ? { itemKey: keys.join(",") } : {};
  const style = options.style ? { style: options.style } : {};
  // The first bibliography of a run loads Zotero's citation processor: given two minutes.
  const slow = 120_000;
  let text: string;
  let html: string | undefined;
  let count: number;
  if (options.format === "bibliography") {
    html = await client.readText(path, { ...which, ...style, format: "bib" }, slow);
    const entries = [...html.matchAll(/<div class="csl-entry"[^>]*>([\s\S]*?)<\/div>/g)].map((match) => plainText(match[1]));
    text = entries.join("\n");
    count = entries.length;
  } else if (options.format === "citation") {
    const cited = await client.readJson<Array<{ key: string; citation?: string }>>(path, { ...which, ...style, include: "citation" }, );
    text = cited.map((each) => `${each.key}\t${plainText(String(each.citation ?? ""))}`).join("\n");
    count = cited.length;
  } else {
    if (!(EXPORT_FORMATS as readonly string[]).includes(options.format)) {
      throw new ZoteroError("zotero_bad_request", `Unknown export format "${options.format}": one of ${[...EXPORT_FORMATS, "bibliography", "citation"].join(", ")}`);
    }
    const answer = await client.read(path, { ...which, format: options.format }, slow);
    if (answer.status !== 200) throw new ZoteroError("zotero_error", `Zotero did not export as ${options.format}: ${answer.status} ${answer.body.slice(0, 200)}`, answer.status);
    text = answer.body;
    count = Number(answer.headers["total-results"] ?? 0);
  }
  if (options.output) {
    writeFileSync(options.output, options.format === "bibliography" && /\.html?$/i.test(options.output) ? html ?? text : text, "utf8");
    return { format: options.format, count, text: "", output: options.output };
  }
  return { format: options.format, count, text, ...(html ? { html } : {}) };
}
