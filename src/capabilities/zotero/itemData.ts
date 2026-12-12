/**
 * A paper's record as Zotero keeps an item: from Crossref for a DOI (doi.org's own answer for the
 * DOIs of other agencies), from PubMed for a PMID without one. Only for an item made new: an
 * item already in the library keeps what its owner made of it.
 */
import axios from "axios";
import { API_ENDPOINTS, DEFAULT_MAILTO, USER_AGENT } from "../../config/constants.js";
import { plainText } from "../../models/plainText.js";
import type { ZoteroClient } from "./ZoteroClient.js";
import { normalDoi } from "./library.js";

export type ZoteroItemData = Record<string, unknown> & { itemType: string; title: string };

/** Crossref's types, and CSL's (doi.org's answer), as Zotero's item types. */
const ITEM_TYPES: Readonly<Record<string, string>> = {
  "journal-article": "journalArticle", "article-journal": "journalArticle",
  "proceedings-article": "conferencePaper", "paper-conference": "conferencePaper",
  "book-chapter": "bookSection", chapter: "bookSection", "book-section": "bookSection", "book-part": "bookSection",
  book: "book", monograph: "book", "edited-book": "book", "reference-book": "book",
  "posted-content": "preprint", article: "preprint",
  report: "report", dissertation: "thesis", thesis: "thesis", dataset: "dataset",
};
/** Where the name of what the work is in goes, by item type. */
const CONTAINER_FIELD: Readonly<Record<string, string>> = {
  journalArticle: "publicationTitle", conferencePaper: "proceedingsTitle", bookSection: "bookTitle", preprint: "repository",
};

const first = (value: unknown): string => plainText(String((Array.isArray(value) ? value[0] : value) ?? ""));

/** "2025-03-01", "2025-03" or "2025" from date parts. */
function dateOf(issued: unknown): string {
  const parts = (issued as { "date-parts"?: unknown[][] } | undefined)?.["date-parts"]?.[0] ?? [];
  const [year, month, day] = parts.map(Number);
  if (!Number.isInteger(year) || year < 1000) return "";
  const two = (n: number) => String(n).padStart(2, "0");
  return month >= 1 && month <= 12 ? `${year}-${two(month)}${day >= 1 && day <= 31 ? `-${two(day)}` : ""}` : String(year);
}

function creatorsOf(people: unknown, creatorType: string): Array<Record<string, string>> {
  return (Array.isArray(people) ? people : []).flatMap((person: Record<string, unknown>): Array<Record<string, string>> => {
    const family = plainText(String(person.family ?? "")), given = plainText(String(person.given ?? ""));
    if (family) return [{ creatorType, firstName: given, lastName: family }];
    const name = plainText(String(person.name ?? person.literal ?? ""));
    return name ? [{ creatorType, name }] : [];
  });
}

/** A work as Crossref's API gives it, or as doi.org gives it in CSL JSON (the same fields, single or in lists). */
export function itemFromWork(work: Record<string, unknown>, doi: string): ZoteroItemData {
  const container = first(work["container-title"]);
  const itemType = ITEM_TYPES[String(work.type ?? "")] ?? (container ? "journalArticle" : "document");
  const isbn = first(work.ISBN);
  return {
    itemType,
    title: first(work.title),
    creators: [...creatorsOf(work.author, "author"), ...(itemType === "book" ? creatorsOf(work.editor, "editor") : [])],
    ...(container && CONTAINER_FIELD[itemType] ? { [CONTAINER_FIELD[itemType]]: container } : {}),
    journalAbbreviation: first(work["short-container-title"] ?? work["container-title-short"]),
    publisher: first(work.publisher),
    volume: first(work.volume), issue: first(work.issue), pages: first(work.page),
    date: dateOf(work.issued) || dateOf(work.published) || dateOf(work.created),
    DOI: normalDoi(work.DOI) || normalDoi(doi),
    ISSN: (Array.isArray(work.ISSN) ? work.ISSN : work.ISSN ? [work.ISSN] : []).map(String).join(", "),
    ...(isbn ? { ISBN: isbn } : {}),
    url: `https://doi.org/${normalDoi(work.DOI) || normalDoi(doi)}`,
    abstractNote: plainText(String(work.abstract ?? "").replace(/<jats:title>[^<]*<\/jats:title>/gi, "")),
    language: first(work.language),
  };
}

/** PubMed's summary of an article, for a paper with a PMID and no DOI. */
export function itemFromPubMed(summary: Record<string, unknown>, pmid: string): ZoteroItemData {
  const authors = (Array.isArray(summary.authors) ? summary.authors : []) as Array<{ name?: string }>;
  return {
    itemType: "journalArticle",
    title: plainText(String(summary.title ?? "")).replace(/\.$/, ""),
    // "Lin M": the family name, then initials.
    creators: authors.flatMap((author): Array<Record<string, string>> => {
      const name = String(author.name ?? "").trim();
      const split = /^(.+?)\s+([A-Z]{1,4})$/.exec(name);
      return !name ? [] : [split ? { creatorType: "author", firstName: split[2], lastName: split[1] } : { creatorType: "author", name }];
    }),
    publicationTitle: String(summary.fulljournalname ?? ""), journalAbbreviation: String(summary.source ?? ""),
    volume: String(summary.volume ?? ""), issue: String(summary.issue ?? ""), pages: String(summary.pages ?? ""),
    date: /^\d{4}/.exec(String(summary.sortpubdate ?? summary.pubdate ?? ""))?.[0] ?? "",
    PMID: pmid,
    url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
    ISSN: String(summary.issn || summary.essn || ""),
  };
}

export interface PaperIds { doi?: string; pmid?: string; title?: string }
export type MetadataSource = (ids: PaperIds) => Promise<ZoteroItemData | undefined>;

const get = async <T>(url: string, options: { params?: Record<string, string>; headers?: Record<string, string> } = {}): Promise<T | undefined> => {
  const answer = await axios.get<T>(url, { timeout: 20_000, validateStatus: () => true,
    headers: { "User-Agent": `${USER_AGENT} (mailto:${DEFAULT_MAILTO})`, Accept: "application/json", ...options.headers }, params: options.params });
  return answer.status === 200 ? answer.data : undefined;
};

/** A PMID's summary at PubMed: its DOI when it has one. */
async function pubmedSummary(pmid: string): Promise<Record<string, unknown> | undefined> {
  const params: Record<string, string> = { db: "pubmed", id: pmid, retmode: "json" };
  if (process.env.PUBMED_API_KEY) params.api_key = process.env.PUBMED_API_KEY;
  const data = await get<{ result?: Record<string, Record<string, unknown>> }>(`${API_ENDPOINTS.PUBMED}/esummary.fcgi`, { params });
  const summary = data?.result?.[pmid];
  return summary && !summary.error ? summary : undefined;
}

/** The record of a paper from its DOI or PMID; undefined when neither registry has it (or the network does not answer). */
export const paperMetadata: MetadataSource = async (ids) => {
  let doi = normalDoi(ids.doi);
  const pmid = String(ids.pmid ?? "").trim();
  let summary: Record<string, unknown> | undefined;
  try {
    if (!doi && pmid) {
      summary = await pubmedSummary(pmid);
      const own = (Array.isArray(summary?.articleids) ? summary?.articleids : []) as Array<{ idtype?: string; value?: string }>;
      doi = normalDoi(own.find((id) => id.idtype === "doi")?.value);
    }
    if (doi) {
      const crossref = await get<{ message?: Record<string, unknown> }>(`${API_ENDPOINTS.CROSSREF}/${encodeURIComponent(doi)}`, { params: { mailto: DEFAULT_MAILTO } });
      // A DOI of another agency (DataCite, mEDRA): doi.org answers for all of them.
      const work = crossref?.message ?? await get<Record<string, unknown>>(`https://doi.org/${encodeURI(doi)}`, { headers: { Accept: "application/vnd.citationstyles.csl+json" } });
      if (work) return { ...itemFromWork(work, doi), ...(pmid ? { PMID: pmid } : {}) };
    }
    if (summary && pmid) return itemFromPubMed(summary, pmid);
  } catch {
    // No record: the caller makes the item of what it has (the DOI and the title of the download).
  }
  return undefined;
};

/** What is known without a registry: the identifiers and the title the download recorded. */
export function bareItem(ids: PaperIds): ZoteroItemData {
  const doi = normalDoi(ids.doi);
  return { itemType: "journalArticle", title: plainText(String(ids.title ?? "")) || doi || `PMID ${ids.pmid}`,
    ...(doi ? { DOI: doi, url: `https://doi.org/${doi}` } : {}), ...(ids.pmid ? { PMID: String(ids.pmid) } : {}) };
}

const validFields = new Map<string, Promise<Set<string>>>();

/** The fields this Zotero has for an item type (asked once a type). */
export function fieldsOf(client: ZoteroClient, type: string): Promise<Set<string>> {
  const key = `${client.version}|${type}`;
  if (!validFields.has(key)) {
    validFields.set(key, client.readJson<Array<{ field: string }>>("/api/itemTypeFields", { itemType: type })
      .then((fields) => new Set(fields.map((each) => each.field))));
  }
  return validFields.get(key)!;
}

/**
 * The item with only the fields this Zotero has for its type: empty ones dropped, a DOI or PMID
 * the type has no field for kept as a line of Extra (where Zotero itself reads them from).
 */
export async function fitted(client: ZoteroClient, item: ZoteroItemData): Promise<ZoteroItemData> {
  const valid = await fieldsOf(client, item.itemType);
  const extra: string[] = [];
  const kept: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(item)) {
    if (["itemType", "creators", "tags", "collections", "relations"].includes(name)) { kept[name] = value; continue; }
    if (value === "" || value === undefined || value === null) continue;
    if (valid.has(name)) kept[name] = value;
    else if (name === "DOI" || name === "PMID") extra.push(`${name}: ${String(value)}`);
  }
  if (extra.length && valid.has("extra")) kept.extra = [String(kept.extra ?? ""), ...extra].filter(Boolean).join("\n");
  return kept as ZoteroItemData;
}
