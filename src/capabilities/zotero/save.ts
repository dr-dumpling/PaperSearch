/**
 * Papers into Zotero: a download folder's papers, or papers named by DOI or PMID, into a
 * collection. Each is looked for in the library first (DOI, PMID, title), so none is saved
 * twice: one that is there is used as it is, its PDF added only when it has none; one that is
 * not is made new from Crossref's or PubMed's record, or a CNKI article from its search record
 * (cnki/records.ts: none of those sources has CNKI's articles). What will be done is listed before
 * anything is written (dryRun), and what was written is read back.
 *
 * Only additions: new items, new attachments, an item put into a collection. Nothing is
 * deleted or replaced, and an item already there keeps its fields as its owner has them.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { RUN_FOLDER } from "../../infrastructure/runlog/runFolder.js";
import { folderPapers } from "../download/index.js";
import { ZoteroClient, ZoteroError, md5Of } from "./ZoteroClient.js";
import { bareItem, fitted, paperMetadata, type MetadataSource } from "./itemData.js";
import { findCollection, findPaper, isPdf as isPdfChild, listCollections, normalDoi } from "./library.js";
import { applyMetrics, lookMetrics, metricSettings, metricWords, type MetricSettings, type MetricSources } from "./metrics.js";
import type { ZoteroCollection, ZoteroObject } from "./types.js";
import { cnkiCited, cnkiItemData, readCnkiRecords } from "../cnki/index.js";

/** A paper to save, with the files there are for it. */
export interface PaperToSave {
  doi?: string;
  pmid?: string;
  title?: string;
  year?: string;
  /** Its full-text PDF on this computer. */
  pdf?: string;
  /** Its supplementary files. */
  supplements?: Array<{ file: string; label?: string }>;
  /** It comes from a download's records: with no file saved, there is nothing of it to put into Zotero. */
  fromDownload?: boolean;
  /** Its item as made already (a CNKI article's, from its search record): no metadata lookup. */
  record?: Record<string, unknown> & { itemType: string; title: string };
  /** How many cite it, as its source counts them (CNKI's 被引): its citations, without Crossref. */
  citedBy?: number;
}

export interface SaveOptions {
  /** A download_batch folder: its records say each paper's DOI, PDF and supplementary files. */
  folder?: string;
  dois?: string[];
  pmids?: string[];
  papers?: PaperToSave[];
  /** The collection to put them in: its name, path or key; made when it is not there. */
  collection?: string;
  /** Tags for the items made new. */
  tags?: string[];
  /** Supplementary files too; the user's switch when not given. */
  supplements?: boolean;
  /** An item that already has a PDF: left as it is ("skip"), or given this one too ("add"). */
  existingPdf?: "skip" | "add";
  /** Only what would be done. */
  dryRun?: boolean;
  /** The journal's impact factor and zone and the citations written into empty fields; the user's switch when not given. */
  metrics?: boolean;
  /** Where they go and which zone: the user's choice when not given. */
  metricSettings?: MetricSettings;
  metricSources?: MetricSources;
  metadata?: MetadataSource;
  /** How long after the writes the attachments' names are read again (a renaming plugin acts a moment later). */
  settleMs?: number;
}

/**
 * new: not in the library, made new. add_pdf: there without a PDF, this one added.
 * has_pdf: there with a PDF, left as it is unless existingPdf is "add". add_files: there, and only
 * supplementary files to add. in_library: there, nothing to add. not_downloaded: no file of it was saved.
 */
export type SaveKind = "new" | "add_pdf" | "has_pdf" | "add_files" | "in_library" | "not_downloaded";

export interface SaveRow {
  doi: string;
  pmid?: string;
  title: string;
  kind: SaveKind;
  /** The item it is, or was made. */
  item?: string;
  /** How it was found in the library. */
  foundBy?: "doi" | "pmid" | "title";
  /** Other items of the library that are the same paper. */
  alsoIn?: string[];
  pdf?: string;
  supplements: number;
  /** After the writes: what was done. */
  done?: "created" | "attached" | "left" | "collected" | "failed";
  attached?: Array<{ key: string; title: string; filename: string }>;
  /** Where Zotero shows it. */
  link?: string;
  error?: string;
  /** What to tell the user about it. */
  notes?: string[];
  /** The impact factor, zone and citations written: field → value. */
  metrics?: Record<string, string>;
}

export interface SaveResult {
  dryRun: boolean;
  collection?: { path: string; key?: string; created?: boolean };
  counts: Record<SaveKind, number> & { papers: number; supplementFiles: number };
  /** The counts as the user is told them. */
  summary: string[];
  rows: SaveRow[];
  /** After the writes. */
  written?: { created: number; attached: number; files: number; failed: number; metrics?: number };
}

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".pdf": "application/pdf", ".doc": "application/msword", ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint", ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".csv": "text/csv", ".txt": "text/plain", ".tsv": "text/tab-separated-values", ".xml": "application/xml", ".json": "application/json",
  ".html": "text/html", ".htm": "text/html", ".zip": "application/zip", ".gz": "application/gzip", ".rar": "application/vnd.rar",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".tif": "image/tiff", ".tiff": "image/tiff",
  ".svg": "image/svg+xml", ".mp4": "video/mp4", ".mov": "video/quicktime", ".avi": "video/x-msvideo", ".mp3": "audio/mpeg",
};
const contentTypeOf = (file: string): string => CONTENT_TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";

/** What the full text is called in Zotero, as its own saves call it. */
const PDF_TITLE = "Full Text PDF";
/** A supplementary file's title and file name both say so: beside the full text they are told apart at a glance (user, 2026-10-30). */
const supplementName = (file: string, label?: string) => {
  const name = basename(file);
  const stem = basename(file, extname(file));
  return {
    title: `Supplementary – ${(label?.trim() || stem).slice(0, 120)}`,
    filename: /^supplementary\b/i.test(name) ? name : `Supplementary - ${name}`,
  };
};

/** Every file of a folder by its name: a folder moved since the download still has them. */
function filesByName(folder: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const walk = (dir: string, depth: number) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === RUN_FOLDER) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) { if (depth < 4) walk(path, depth + 1); } else found.set(entry.name, [...(found.get(entry.name) ?? []), path]);
    }
  };
  walk(folder, 0);
  return found;
}

/** The papers of a download_batch folder, from its records: each one's PDF and saved supplementary files. */
export function papersOfFolder(folder: string): PaperToSave[] {
  if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new ZoteroError("zotero_bad_request", `No such folder: ${folder}`);
  const recorded = folderPapers(folder);
  if (!recorded.length) {
    throw new ZoteroError("zotero_bad_request", `${folder} has no download records (${RUN_FOLDER}/): give a download_batch folder, or the papers with their DOIs and files`);
  }
  let names: Map<string, string[]> | undefined;
  // A path of the records, or the file of that name now in the folder (the folder moved or renamed since).
  const here = (path: string | undefined): string | undefined => {
    if (!path) return undefined;
    if (existsSync(path)) return path;
    names ??= filesByName(folder);
    const same = names.get(basename(path.replace(/\\/g, "/"))) ?? [];
    return same.length === 1 ? same[0] : undefined;
  };
  const cnki = readCnkiRecords(folder);
  return recorded.map((paper) => {
    const pdf = paper.status === "ok" && /\.pdf$/i.test(paper.path) ? here(paper.path) : undefined;
    const supplements = (paper.supplements ?? []).filter((file) => file.status === "saved" && file.file)
      .flatMap((file) => { const path = here(file.file); return path ? [{ file: path, label: file.label }] : []; });
    // A CNKI article: its search record makes its item, and its year helps find it in the library.
    const found = cnki.get(paper.paperId);
    const ofCnki = found ? { record: cnkiItemData(found), citedBy: cnkiCited(found),
      ...(found.year || found.published ? { year: String(found.year || found.published).slice(0, 4) } : {}) } : {};
    return { doi: paper.doi, title: paper.title, fromDownload: true, ...ofCnki, ...(pdf ? { pdf } : {}), ...(supplements.length ? { supplements } : {}) };
  });
}

interface Planned { paper: PaperToSave; row: SaveRow; found?: ZoteroObject; children: ZoteroObject[] }

/** What saving each paper would do, from what the library has now. Reads only. */
async function plan(client: ZoteroClient, papers: PaperToSave[], withSupplements: boolean): Promise<Planned[]> {
  const planned: Planned[] = [];
  const seen = new Set<string>();
  for (const paper of papers) {
    const doi = normalDoi(paper.doi);
    const id = doi || (paper.pmid ? `pmid:${paper.pmid}` : `title:${paper.title ?? ""}`);
    if (seen.has(id)) continue;  // asked twice
    seen.add(id);
    const supplements = withSupplements ? (paper.supplements ?? []).filter((each) => existsSync(each.file)) : [];
    const pdf = paper.pdf && existsSync(paper.pdf) ? paper.pdf : undefined;
    const row: SaveRow = { doi, ...(paper.pmid ? { pmid: String(paper.pmid) } : {}), title: paper.title ?? "", kind: "new",
      ...(pdf ? { pdf: basename(pdf) } : {}), supplements: supplements.length };
    const matches = await findPaper(client, { doi, pmid: paper.pmid, title: paper.title, year: paper.year });
    if (!matches.length) {
      if (paper.fromDownload && !pdf && !supplements.length) row.kind = "not_downloaded";
      planned.push({ paper: { ...paper, pdf, supplements }, row, children: [] });
      continue;
    }
    // Of several that are this paper, the one with a PDF: a second PDF on its twin helps nobody.
    const withChildren: Array<{ item: ZoteroObject; by: "doi" | "pmid" | "title"; children: ZoteroObject[] }> = [];
    for (const match of matches) withChildren.push({ ...match, children: await client.readJson<ZoteroObject[]>(`/items/${match.item.key}/children`) });
    const chosen = withChildren.find((each) => each.children.some(isPdfChild)) ?? withChildren[0];
    row.item = chosen.item.key;
    row.foundBy = chosen.by;
    row.title = row.title || String(chosen.item.data.title ?? "");
    if (withChildren.length > 1) row.alsoIn = withChildren.filter((each) => each !== chosen).map((each) => each.item.key);
    const hasPdf = chosen.children.some(isPdfChild);
    row.kind = pdf ? (hasPdf ? "has_pdf" : "add_pdf") : supplements.length ? "add_files" : "in_library";
    planned.push({ paper: { ...paper, pdf, supplements }, row, found: chosen.item, children: chosen.children });
  }
  return planned;
}

function countsOf(rows: SaveRow[], add: boolean): SaveResult["counts"] {
  const kinds: SaveKind[] = ["new", "add_pdf", "has_pdf", "add_files", "in_library", "not_downloaded"];
  const counts = Object.fromEntries(kinds.map((kind) => [kind, rows.filter((row) => row.kind === kind).length])) as Record<SaveKind, number>;
  const giving = rows.filter((row) => ["new", "add_pdf", "add_files"].includes(row.kind) || (row.kind === "has_pdf" && add));
  return { ...counts, papers: rows.length, supplementFiles: giving.reduce((sum, row) => sum + row.supplements, 0) };
}

function summaryOf(counts: SaveResult["counts"], collection: SaveResult["collection"], add: boolean, done: boolean): string[] {
  const made = collection && (collection.created || !collection.key) ? "（新建）" : "";
  const lines = [`${done ? "已存进" : "将存进"}${collection ? `分类“${collection.path}”${made}` : "“我的文库”"}，共 ${counts.papers} 篇：`];
  if (counts.new) lines.push(`  新建 ${counts.new} 篇`);
  if (counts.add_pdf) lines.push(`  已在库里、缺 PDF，补挂 ${counts.add_pdf} 篇`);
  if (counts.has_pdf) lines.push(add ? `  已在库里、已有 PDF，再挂一份 ${counts.has_pdf} 篇` : `  已在库里、已有 PDF，不动 ${counts.has_pdf} 篇`);
  if (counts.add_files) lines.push(`  已在库里，只补挂补充材料 ${counts.add_files} 篇`);
  if (counts.in_library) lines.push(`  已在库里，没有要挂的文件 ${counts.in_library} 篇`);
  if (counts.not_downloaded) lines.push(`  没有下载成功，不存 ${counts.not_downloaded} 篇`);
  if (counts.supplementFiles) lines.push(`  补充材料 ${counts.supplementFiles} 个文件`);
  return lines;
}

/**
 * The counts as zotero_save's first line says them, all in English (it read "将存进分类…，共 2 篇： 新建 1 篇 … Nothing
 * was written (dryRun).", 2026-12-09): where they go and how many of each kind, by the kinds' own names. ``summary``
 * stays the user's lines, in their words.
 */
export function countsLine(result: Pick<SaveResult, "dryRun" | "collection" | "counts">, add: boolean): string {
  const { counts, collection } = result;
  const made = result.dryRun ? (collection && !collection.key ? " (to be made)" : "") : collection?.created ? " (made)" : "";
  const where = collection ? `the collection "${collection.path}"${made}` : "My Library";
  const kinds: Array<[string, number]> = [["new", counts.new], ["add_pdf", counts.add_pdf],
    [add ? "has_pdf (another PDF added)" : "has_pdf (left as it is)", counts.has_pdf], ["add_files", counts.add_files],
    ["in_library", counts.in_library], ["not_downloaded", counts.not_downloaded], ["supplementary file(s)", counts.supplementFiles]];
  const each = kinds.filter(([, n]) => n).map(([kind, n]) => `${kind} ${n}`).join(", ");
  return `${result.dryRun ? "Would save" : "Saved"} ${counts.papers} paper(s) into ${where}${each ? `: ${each}` : ""}.`;
}

/** The collection of a path, each level made when it is not there ("parent/child"). */
export async function ensureCollection(client: ZoteroClient, wanted: string): Promise<{ collection: ZoteroCollection; created: boolean }> {
  let collections = await listCollections(client);
  try {
    return { collection: findCollection(collections, wanted), created: false };
  } catch (error) {
    if (!(error instanceof ZoteroError) || error.code !== "zotero_collection_unknown") throw error;
  }
  let parent: ZoteroCollection | undefined;
  for (const name of wanted.split("/").map((part) => part.trim()).filter(Boolean)) {
    const path: string = parent ? `${parent.path}/${name}` : name;
    let level: ZoteroCollection | undefined = collections.find((each) => each.path === path);
    if (!level) {
      const made = await client.writeJson<{ success?: Record<string, string>; failed?: Record<string, { message?: string }> }>(
        "POST", "/collections", [{ name, parentCollection: parent?.key ?? false }]);
      const key = made.success?.["0"];
      if (!key) throw new ZoteroError("zotero_error", `Zotero did not make the collection "${path}": ${made.failed?.["0"]?.message ?? "no key given"}`);
      level = { key, name, path, ...(parent ? { parent: parent.key } : {}), items: 0 };
      collections = [...collections, level];
    }
    parent = level;
  }
  if (!parent) throw new ZoteroError("zotero_bad_request", "The collection has no name");
  return { collection: parent, created: true };
}

/** A file as a new stored attachment of an item; "same": the item already holds this very file. */
async function attach(client: ZoteroClient, parent: string, file: string, title: string, filename: string, children: ZoteroObject[]):
  Promise<{ status: "attached" | "same"; key: string }> {
  const md5 = await md5Of(file);
  const same = children.find((child) => child.data.md5 === md5);
  if (same) return { status: "same", key: same.key };
  const contentType = contentTypeOf(file);
  const made = await client.writeJson<{ success?: Record<string, string>; failed?: Record<string, { message?: string }> }>("POST", "/items", [
    { itemType: "attachment", parentItem: parent, linkMode: "imported_file", title, contentType, filename, tags: [], relations: {} }]);
  const key = made.success?.["0"];
  if (!key) throw new ZoteroError("zotero_error", `Zotero did not make the attachment "${title}": ${made.failed?.["0"]?.message ?? "no key given"}`);
  try {
    await client.upload(key, file, filename, contentType);
  } catch (error) {
    // An attachment without its file is worse than none: into the trash, where the user can still see it.
    const empty = await client.readJson<ZoteroObject>(`/items/${key}`).catch(() => undefined);
    if (empty) await client.write("PATCH", `/items/${key}`, { deleted: 1 }, { headers: { "If-Unmodified-Since-Version": String(empty.version) } }).catch(() => undefined);
    throw error;
  }
  return { status: "attached", key };
}

/** An item into a collection it is not in yet; its other collections stay. */
async function collect(client: ZoteroClient, item: string, collection: string): Promise<boolean> {
  const now = await client.readJson<ZoteroObject>(`/items/${item}`);
  const inNow = (now.data.collections ?? []) as string[];
  if (inNow.includes(collection)) return false;
  await client.writeJson("PATCH", `/items/${item}`, { collections: [...inNow, collection] }, { headers: { "If-Unmodified-Since-Version": String(now.version) } });
  return true;
}

export async function saveToZotero(client: ZoteroClient, options: SaveOptions): Promise<SaveResult> {
  const papers: PaperToSave[] = [
    ...(options.folder ? papersOfFolder(options.folder) : []),
    ...(options.papers ?? []),
    ...(options.dois ?? []).map((doi) => ({ doi })),
    ...(options.pmids ?? []).map((pmid) => ({ pmid })),
  ];
  if (!papers.length) throw new ZoteroError("zotero_bad_request", "Nothing to save: give a download folder, papers, DOIs or PMIDs");
  const add = options.existingPdf === "add";
  const withSupplements = options.supplements !== false;
  const planned = await plan(client, papers, withSupplements);
  const rows = planned.map((each) => each.row);
  const counts = countsOf(rows, add);
  const metrics = options.metrics ? options.metricSettings ?? metricSettings() : undefined;
  const metricLine = (done: number | undefined) => (!metrics ? [] : done === undefined
    ? ["  写入影响因子、分区和被引次数（只填空着的字段）"] : done ? [`  写入影响因子、分区和被引次数 ${done} 篇`] : []);

  // Where they go: the collection as it is, or to be made.
  let target: SaveResult["collection"];
  let known: ZoteroCollection | undefined;
  if (options.collection) {
    try {
      known = findCollection(await listCollections(client), options.collection);
      target = { path: known.path, key: known.key };
    } catch (error) {
      if (!(error instanceof ZoteroError) || error.code !== "zotero_collection_unknown") throw error;
      target = { path: options.collection.split("/").map((part) => part.trim()).filter(Boolean).join("/") };
    }
  }
  if (options.dryRun) return { dryRun: true, ...(target ? { collection: target } : {}), counts, summary: [...summaryOf(counts, target, add, false), ...metricLine(undefined)], rows };

  const giving = planned.filter(({ row }) => row.kind !== "not_downloaded");
  if (!giving.length) return { dryRun: false, ...(target ? { collection: target } : {}), counts, summary: summaryOf(counts, target, add, true), rows, written: { created: 0, attached: 0, files: 0, failed: 0 } };
  await client.allowLasting();
  if (options.collection && !known) {
    const ensured = await ensureCollection(client, options.collection);
    known = ensured.collection;
    target = { path: known.path, key: known.key, created: ensured.created };
  }

  // The new items, fifty at a time (Zotero's limit for one write).
  const fresh = giving.filter(({ row }) => row.kind === "new");
  const metadata = options.metadata ?? paperMetadata;
  for (let start = 0; start < fresh.length; start += 50) {
    const batch = fresh.slice(start, start + 50);
    const items: Array<Record<string, unknown>> = [];
    for (const { paper, row } of batch) {
      const record = paper.record ?? await metadata({ doi: paper.doi, pmid: paper.pmid, title: paper.title });
      if (!record) row.notes = [...(row.notes ?? []), "没查到这篇的条目信息，只写了标题和 DOI；可以在 Zotero 里右键“重新抓取元数据”或手动补全。"];
      const item = await fitted(client, { ...(record ?? bareItem(paper)), ...(paper.pmid && !record?.PMID ? { PMID: String(paper.pmid) } : {}) });
      // The record's own tags (a CNKI article's keywords) beside the ones asked for.
      const tags = [...((item.tags as Array<{ tag: string; type?: number }> | undefined) ?? []), ...(options.tags ?? []).map((tag) => ({ tag }))];
      items.push({ ...item, creators: item.creators ?? [], tags, collections: known ? [known.key] : [], relations: {} });
      row.title = row.title || String(item.title ?? "");
    }
    const made = await client.writeJson<{ success?: Record<string, string>; failed?: Record<string, { message?: string }> }>("POST", "/items", items);
    batch.forEach(({ row }, at) => {
      const key = made.success?.[String(at)];
      if (key) { row.item = key; row.done = "created"; } else { row.done = "failed"; row.error = made.failed?.[String(at)]?.message ?? "Zotero did not make the item"; }
    });
  }

  // The files, and the collection of the items that were there already.
  for (const each of giving) {
    const { paper, row } = each;
    if (!row.item || row.done === "failed") continue;
    row.link = `zotero://select/library/items/${row.item}`;
    try {
      const collected = each.found && known ? await collect(client, row.item, known.key) : false;
      const leave = row.kind === "has_pdf" && !add;
      const attached: NonNullable<SaveRow["attached"]> = [];
      if (!leave) {
        if (paper.pdf && row.kind !== "add_files" && row.kind !== "in_library") {
          const put = await attach(client, row.item, paper.pdf, PDF_TITLE, basename(paper.pdf), each.children);
          if (put.status === "attached") attached.push({ key: put.key, title: PDF_TITLE, filename: basename(paper.pdf) });
          else row.notes = [...(row.notes ?? []), "库里已经是这个 PDF，没有重复挂。"];
        }
        for (const supplement of paper.supplements ?? []) {
          const name = supplementName(supplement.file, supplement.label);
          const put = await attach(client, row.item, supplement.file, name.title, name.filename, each.children);
          if (put.status === "attached") attached.push({ key: put.key, ...name });
        }
      }
      if (attached.length) row.attached = attached;
      row.done = row.done ?? (attached.length ? "attached" : collected ? "collected" : "left");
    } catch (error) {
      row.done = "failed";
      row.error = error instanceof Error ? error.message : String(error);
    }
  }

  // Read back: each attachment is there with the file it was given; and under the names it was given, a moment later.
  const written = giving.filter(({ row }) => row.attached?.length);
  if (written.length && (options.settleMs ?? 5_000) > 0 && written.some(({ row }) => row.attached!.some((file) => file.title !== PDF_TITLE))) {
    await new Promise((resolve) => setTimeout(resolve, options.settleMs ?? 5_000));
  }
  for (const { row } of written) {
    const now = await client.readJson<ZoteroObject[]>(`/items/${row.item}/children`);
    for (const file of row.attached!) {
      const child = now.find((each) => each.key === file.key);
      if (!child?.data.md5) { row.done = "failed"; row.error = `The attachment "${file.title}" is not in Zotero with its file`; continue; }
      if (child.data.title !== file.title || child.data.filename !== file.filename) {
        row.notes = [...(row.notes ?? []), `附件“${file.title}”在 Zotero 里现在叫“${child.data.title}”（文件名 ${child.data.filename}），可能被重命名插件改过。`];
      }
    }
  }
  // The journal's metrics, last: into the fields left empty (a plugin such as Zotero One may fill them first).
  let wroteMetrics = 0;
  if (metrics) {
    const keys = giving.filter(({ row }) => row.item && row.done !== "failed").map(({ row }) => row.item!);
    const items: ZoteroObject[] = [];
    for (const key of keys) items.push(await client.readJson<ZoteroObject>(`/items/${key}`));
    // Citations its source counted (a CNKI article's), by the item they went into.
    const citedBy = new Map(giving.flatMap(({ paper, row }) => (row.item && paper.citedBy !== undefined ? [[row.item, paper.citedBy] as const] : [])));
    const values = await lookMetrics(items, metrics, options.metricSources, citedBy);
    for (const [key, value] of values) {
      const row = rows.find((each) => each.item === key)!;
      try {
        const fields = await applyMetrics(client, key, value, metrics, false);
        if (Object.keys(fields).length) { row.metrics = fields; wroteMetrics += 1; }
      } catch (error) {
        row.notes = [...(row.notes ?? []), `影响因子和被引次数没写进去：${error instanceof Error ? error.message : String(error)}`];
      }
    }
    for (const row of rows) if (row.metrics) row.notes = [...(row.notes ?? []), `写入 ${metricWords(row.metrics)}`];
  }
  const did = (kind: SaveRow["done"]) => rows.filter((row) => row.done === kind).length;
  return {
    dryRun: false, ...(target ? { collection: target } : {}), counts, summary: [...summaryOf(counts, target, add, true), ...metricLine(wroteMetrics)], rows,
    written: { created: did("created"), attached: did("attached"), files: rows.reduce((sum, row) => sum + (row.attached?.length ?? 0), 0), failed: did("failed"),
      ...(metrics ? { metrics: wroteMetrics } : {}) },
  };
}
