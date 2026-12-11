/**
 * The records search_cnki gave for a download_cnki batch, kept in its folder (``_run/cnki-records.json``, by each
 * article's cnki: id): CNKI's articles are in no metadata source PaperSearch asks (Crossref, PubMed), so these are
 * what names a paper again on 接着下 and what its Zotero item is made from (zotero_save of the folder).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isCnkiId, type CnkiRecord } from "../../infrastructure/school/index.js";
import { RUN_FOLDER } from "../../infrastructure/runlog/runFolder.js";

export const CNKI_RECORDS_FILE = "cnki-records.json";

const recordsPath = (folder: string) => join(folder, RUN_FOLDER, CNKI_RECORDS_FILE);

/** The folder's CNKI records by id; none when it has no file (or one that cannot be read). */
export function readCnkiRecords(folder: string): Map<string, CnkiRecord> {
  const path = recordsPath(folder);
  if (!folder || !existsSync(path)) return new Map();
  try {
    const read = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    return new Map(Object.entries(read).filter(([id, record]) => isCnkiId(id) && record && typeof record === "object"
      && typeof (record as CnkiRecord).title === "string").map(([id, record]) => [id, { ...(record as CnkiRecord), id }]));
  } catch {
    return new Map();
  }
}

/** Adds ``records`` to the folder's file (an article given again replaces its record). */
export function writeCnkiRecords(folder: string, records: CnkiRecord[]): void {
  if (!records.length) return;
  const kept = Object.fromEntries(readCnkiRecords(folder));
  for (const record of records) if (isCnkiId(record.id)) kept[record.id] = record;
  mkdirSync(join(folder, RUN_FOLDER), { recursive: true });
  writeFileSync(recordsPath(folder), `${JSON.stringify(kept, null, 2)}\n`);
}

/** CNKI's citation count of the article (its results' 被引, empty for none yet); undefined when not a number. */
export function cnkiCited(record: CnkiRecord): number | undefined {
  const text = String(record.cited ?? "").trim();
  if (!text) return 0;
  const count = Number(text.replace(/,/g, ""));
  return Number.isSafeInteger(count) && count >= 0 ? count : undefined;
}

/** Its kind as the window says it, from CNKI's 来源库: 期刊, 博士论文, 硕士论文, 会议论文, 报纸; others as CNKI names them. */
export function kindLabel(record: CnkiRecord | undefined): string {
  const database = String(record?.database ?? "").trim();
  if (!database) return "";
  if (database.includes("博士")) return "博士论文";
  if (database.includes("硕士")) return "硕士论文";
  if (database.includes("会议")) return "会议论文";
  if (database.includes("期刊")) return "期刊";
  return database.slice(0, 10);
}

/** Its journal and date for the paper's name, and its kind for the window (download_batch's item fields). */
export function namingOf(record: CnkiRecord | undefined): { journal?: string; published?: string; kind?: string } {
  if (!record) return {};
  const journal = record.journal || record.source;
  const published = record.published || record.date || record.year;
  const kind = kindLabel(record);
  return { ...(journal ? { journal } : {}), ...(published ? { published } : {}), ...(kind ? { kind } : {}) };
}

/**
 * The Zotero item a CNKI record makes: a journal article, or a thesis (硕士、博士: its university the results' source).
 * Authors as single-field names (Chinese names are not split into first and last), its keywords as automatic tags.
 * No library catalog: that field may be the one the user chose for the impact factor (zotero/metrics.ts).
 */
export function cnkiItemData(record: CnkiRecord): Record<string, unknown> & { itemType: string; title: string } {
  const thesis = /硕士|博士/.test(record.database ?? "");
  const doi = record.doi?.trim();
  const date = record.published || record.date || record.year || "";
  return {
    itemType: thesis ? "thesis" : "journalArticle",
    title: record.title,
    creators: (record.authors ?? []).map((name) => ({ creatorType: "author", name })),
    ...(thesis
      ? { university: record.source || record.journal || "", thesisType: /博士/.test(record.database ?? "") ? "博士学位论文" : "硕士学位论文" }
      : { publicationTitle: record.journal || record.source || "", ISSN: record.issn || "", volume: record.volume || "",
          issue: record.issue || "", pages: record.pages || "", ...(doi ? { DOI: doi } : {}) }),
    date,
    abstractNote: record.abstract || "",
    language: "zh-CN",
    ...(doi ? { url: `https://link.cnki.net/doi/${doi}` } : {}),
    tags: (record.keywords ?? []).map((tag) => ({ tag, type: 1 })),
  };
}
