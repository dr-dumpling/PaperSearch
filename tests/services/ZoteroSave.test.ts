import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { ZoteroClient } from "../../src/capabilities/zotero/ZoteroClient.js";
import { itemFromPubMed, itemFromWork, type MetadataSource } from "../../src/capabilities/zotero/itemData.js";
import { countsLine, papersOfFolder, saveToZotero } from "../../src/capabilities/zotero/save.js";
import { startFakeZotero, type FakeZotero } from "../helpers/fakeZotero.js";

let zotero: FakeZotero;
let client: ZoteroClient;
let root = "";

/** A download_batch folder as its records keep it: each paper's PDF and supplementary files, and _run. */
function batchFolder(name: string, papers: Array<{ doi: string; title: string; pdf?: boolean; supplements?: string[] }>): string {
  const folder = join(root, name);
  const run = join(folder, "_run", "20261130-080000-abcd");
  mkdirSync(run, { recursive: true });
  writeFileSync(join(run, "run.json"), JSON.stringify({ kind: "download_batch", startedAt: "2026-11-30T08:00:00.000Z" }));
  const lines = papers.map((paper, index) => {
    const own = join(folder, paper.doi.split("/")[1]);
    mkdirSync(join(own, "supplements"), { recursive: true });
    const path = paper.pdf === false ? "" : join(own, `J Test_2025-03_${paper.title}.pdf`);
    if (path) writeFileSync(path, `%PDF ${paper.doi}`);
    const supplements = (paper.supplements ?? []).map((file) => {
      writeFileSync(join(own, "supplements", file), `supplement ${file} of ${paper.doi}`);
      return { label: `Table for ${file}`, status: "saved", file: join(own, "supplements", file) };
    });
    return JSON.stringify({ index, doi: paper.doi, title: paper.title, status: path ? "ok" : "error", path,
      ...(paper.supplements ? { supplements } : {}), stages: [{ stage: "unpaywall", status: path ? "ok" : "error", code: path ? undefined : "no_access" }] });
  });
  writeFileSync(join(run, "items.jsonl"), `${lines.join("\n")}\n`);
  return folder;
}

/** Crossref's record of the test DOIs; none for 10.1000/unknown. */
const metadata: MetadataSource = async ({ doi, pmid }) => {
  if (doi === "10.1000/unknown") return undefined;
  if (!doi && pmid) return itemFromPubMed({ title: "A PubMed only paper.", authors: [{ name: "Lin M" }, { name: "The OA Consortium" }], fulljournalname: "Journal of Tests", source: "J Test", sortpubdate: "2024/05/01 00:00" }, pmid);
  return itemFromWork({ type: doi === "10.1000/chapter" ? "book-chapter" : "journal-article", title: [`Title of ${doi}`], "container-title": ["Journal of Tests"],
    "short-container-title": ["J Test"], author: [{ given: "Mei", family: "Lin" }, { name: "The OA Consortium" }], volume: "12", issue: "3", page: "100-110",
    issued: { "date-parts": [[2025, 3, 1]] }, ISSN: ["1234-5678"], abstract: "<jats:p>An <jats:italic>abstract</jats:italic>.</jats:p>", DOI: doi?.toUpperCase() }, doi ?? "");
};

const childrenOf = (key: string) => [...zotero.items.values()].filter((item) => item.data.parentItem === key && !item.data.deleted);
const byDoi = (doi: string) => [...zotero.items.values()].filter((item) => item.data.DOI === doi);

beforeEach(async () => {
  zotero = await startFakeZotero();
  client = new ZoteroClient({ url: zotero.url });
  root = mkdtempSync(join(tmpdir(), "zotero-save-"));
});
afterEach(async () => { await zotero.close(); });

describe("papers saved into Zotero", () => {
  it("lists what it would do and writes nothing, then writes it: new items with their PDF and supplementary files", async () => {
    const folder = batchFolder("J Test_2025", [
      { doi: "10.1000/a", title: "Knees", supplements: ["table S1.xlsx", "methods.docx"] },
      { doi: "10.1000/b", title: "Hips" },
      { doi: "10.1000/c", title: "Not saved", pdf: false },
    ]);
    const before = await saveToZotero(client, { folder, collection: "骨关节炎/运动干预", dryRun: true });
    expect(before.dryRun).toBe(true);
    expect(before.summary).toEqual(["将存进分类“骨关节炎/运动干预”（新建），共 3 篇：", "  新建 2 篇", "  没有下载成功，不存 1 篇", "  补充材料 2 个文件"]);
    // The tools' line, in English (2026-12-09: it was the Chinese summary followed by English).
    expect(countsLine(before, false)).toBe('Would save 3 paper(s) into the collection "骨关节炎/运动干预" (to be made): new 2, not_downloaded 1, supplementary file(s) 2.');
    expect(before.rows.map((row) => [row.doi, row.kind, row.supplements])).toEqual([["10.1000/a", "new", 2], ["10.1000/b", "new", 0], ["10.1000/c", "not_downloaded", 0]]);
    // Looking is not writing: no dialog, no collection, no item.
    expect(zotero.prompts).toBe(0);
    expect(zotero.items.size + zotero.collections.size).toBe(0);
    expect(zotero.requests.every((line) => line.startsWith("GET "))).toBe(true);

    const done = await saveToZotero(client, { folder, collection: "骨关节炎/运动干预", tags: ["papersearch"], metadata, settleMs: 0 });
    expect(done.written).toEqual({ created: 2, attached: 0, files: 4, failed: 0 });
    expect(countsLine(done, false)).toBe('Saved 3 paper(s) into the collection "骨关节炎/运动干预" (made): new 2, not_downloaded 1, supplementary file(s) 2.');
    expect(done.collection).toMatchObject({ path: "骨关节炎/运动干预", created: true });
    expect([...zotero.collections.values()].map((each) => each.data.name).sort()).toEqual(["运动干预", "骨关节炎"].sort());
    const target = done.collection!.key!;
    expect(zotero.collections.get(target)!.data.parentCollection).toBe([...zotero.collections.values()].find((each) => each.data.name === "骨关节炎")!.key);
    const [a] = byDoi("10.1000/a");
    expect(a.data).toMatchObject({ itemType: "journalArticle", title: "Title of 10.1000/a", publicationTitle: "Journal of Tests", journalAbbreviation: "J Test",
      volume: "12", issue: "3", pages: "100-110", date: "2025-03-01", ISSN: "1234-5678", url: "https://doi.org/10.1000/a", abstractNote: "An abstract.",
      collections: [target], tags: [{ tag: "papersearch" }] });
    expect(a.data.creators).toEqual([{ creatorType: "author", firstName: "Mei", lastName: "Lin" }, { creatorType: "author", name: "The OA Consortium" }]);
    const files = childrenOf(a.key).map((child) => [child.data.title, zotero.files.get(child.key)?.name, child.data.contentType]);
    expect(files).toEqual([
      ["Full Text PDF", "J Test_2025-03_Knees.pdf", "application/pdf"],
      ["Supplementary – Table for table S1.xlsx", "Supplementary - table S1.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
      ["Supplementary – Table for methods.docx", "Supplementary - methods.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ]);
    expect(readFileSync(zotero.files.get(childrenOf(a.key)[0].key)!.path, "utf8")).toBe("%PDF 10.1000/a");
    expect(done.rows[0]).toMatchObject({ done: "created", item: a.key, link: `zotero://select/library/items/${a.key}` });
    expect(done.rows[2]).toMatchObject({ kind: "not_downloaded" });
    expect(done.rows[2].done).toBeUndefined();
    expect(zotero.prompts).toBe(1);

    // The same folder again: every paper is there, nothing is made or attached twice.
    const again = await saveToZotero(client, { folder, collection: "骨关节炎/运动干预", metadata, settleMs: 0 });
    expect(again.rows.map((row) => row.kind)).toEqual(["has_pdf", "has_pdf", "not_downloaded"]);
    expect(again.written).toEqual({ created: 0, attached: 0, files: 0, failed: 0 });
    expect(byDoi("10.1000/a")).toHaveLength(1);
    expect(childrenOf(a.key)).toHaveLength(3);
  });

  it("uses the item already there: its PDF added when it has none, the item left alone when it has one", async () => {
    const elsewhere = zotero.addCollection("旧分类");
    const bare = zotero.addItem({ itemType: "journalArticle", title: "My own title", DOI: "10.1000/A", shortTitle: "我整理过的短标题", collections: [elsewhere] });
    const full = zotero.addItem({ itemType: "journalArticle", title: "Hips", extra: "DOI: 10.1000/b" });
    const preprint = zotero.addItem({ itemType: "attachment", parentItem: full, linkMode: "imported_file", title: "Preprint PDF", contentType: "application/pdf" });
    zotero.addFile(preprint, "preprint.pdf", Buffer.from("%PDF preprint"));
    const folder = batchFolder("batch", [{ doi: "10.1000/a", title: "Knees", supplements: ["s1.csv"] }, { doi: "10.1000/b", title: "Hips", supplements: ["s2.csv"] }]);

    const before = await saveToZotero(client, { folder, collection: "新分类", dryRun: true });
    expect(before.rows.map((row) => [row.kind, row.item, row.foundBy])).toEqual([["add_pdf", bare, "doi"], ["has_pdf", full, "doi"]]);
    expect(before.summary).toEqual(["将存进分类“新分类”（新建），共 2 篇：", "  已在库里、缺 PDF，补挂 1 篇", "  已在库里、已有 PDF，不动 1 篇", "  补充材料 1 个文件"]);

    const done = await saveToZotero(client, { folder, collection: "新分类", tags: ["papersearch"], metadata, settleMs: 0 });
    const target = done.collection!.key!;
    // The item that was there: what its owner made of it stays; it is in both collections, one item.
    expect(zotero.items.get(bare)!.data).toMatchObject({ title: "My own title", shortTitle: "我整理过的短标题", tags: [], collections: [elsewhere, target] });
    expect(childrenOf(bare).map((child) => child.data.title)).toEqual(["Full Text PDF", "Supplementary – Table for s1.csv"]);
    expect(done.rows[0]).toMatchObject({ done: "attached" });
    // The one with a PDF: not a file more, though it is put into the collection asked for.
    expect(childrenOf(full).map((child) => child.data.title)).toEqual(["Preprint PDF"]);
    expect(zotero.items.get(full)!.data.collections).toEqual([target]);
    expect(done.rows[1]).toMatchObject({ kind: "has_pdf", done: "collected" });
    expect(zotero.items.size).toBe(5);

    // Asked to add it all the same: beside the one there, which stays.
    const added = await saveToZotero(client, { folder, existingPdf: "add", metadata, settleMs: 0 });
    expect(added.summary).toEqual(["将存进“我的文库”，共 2 篇：".replace("将存进", "已存进"), "  已在库里、已有 PDF，再挂一份 2 篇", "  补充材料 2 个文件"]);
    expect(countsLine(added, true)).toBe("Saved 2 paper(s) into My Library: has_pdf (another PDF added) 2, supplementary file(s) 2.");
    expect(childrenOf(full).map((child) => child.data.title)).toEqual(["Preprint PDF", "Full Text PDF", "Supplementary – Table for s2.csv"]);
    // The very file an item already holds is not attached again.
    expect(childrenOf(bare)).toHaveLength(2);
    expect(added.rows[0].notes).toEqual(["库里已经是这个 PDF，没有重复挂。"]);
  });

  it("leaves supplementary files out when the switch is off, and saves items by DOI or PMID without files", async () => {
    const folder = batchFolder("batch", [{ doi: "10.1000/a", title: "Knees", supplements: ["s1.csv"] }]);
    const without = await saveToZotero(client, { folder, supplements: false, metadata, settleMs: 0 });
    expect(without.counts.supplementFiles).toBe(0);
    expect(childrenOf(byDoi("10.1000/a")[0].key).map((child) => child.data.title)).toEqual(["Full Text PDF"]);

    const ids = await saveToZotero(client, { dois: ["10.1000/a", "10.1000/chapter", "10.1000/unknown"], pmids: ["40000001"], metadata, settleMs: 0 });
    expect(ids.rows.map((row) => [row.kind, row.done])).toEqual([["in_library", "left"], ["new", "created"], ["new", "created"], ["new", "created"]]);
    // A type without a DOI field keeps it in Extra; a paper no registry knows is made of what there is, and said so.
    expect([...zotero.items.values()].find((item) => item.data.itemType === "bookSection")!.data).toMatchObject({ bookTitle: "Journal of Tests", extra: "DOI: 10.1000/chapter" });
    expect(byDoi("10.1000/unknown")[0].data).toMatchObject({ title: "10.1000/unknown", url: "https://doi.org/10.1000/unknown" });
    expect(ids.rows[2].notes?.[0]).toContain("没查到这篇的条目信息");
    const pubmed = [...zotero.items.values()].find((item) => item.data.PMID === "40000001")!;
    expect(pubmed.data).toMatchObject({ title: "A PubMed only paper", publicationTitle: "Journal of Tests", date: "2024" });
    expect(pubmed.data.creators).toEqual([{ creatorType: "author", firstName: "M", lastName: "Lin" }, { creatorType: "author", name: "The OA Consortium" }]);
  });

  it("does not take a supplementary PDF for the paper's PDF", async () => {
    const item = zotero.addItem({ itemType: "journalArticle", title: "Knees", DOI: "10.1000/a" });
    const appendix = zotero.addItem({ itemType: "attachment", parentItem: item, linkMode: "imported_file", title: "Supplementary – appendix", contentType: "application/pdf" });
    zotero.addFile(appendix, "Supplementary - appendix.pdf", Buffer.from("%PDF appendix"));
    const folder = batchFolder("batch", [{ doi: "10.1000/a", title: "Knees" }]);
    const done = await saveToZotero(client, { folder, metadata, settleMs: 0 });
    expect(done.rows.map((row) => [row.kind, row.done])).toEqual([["add_pdf", "attached"]]);
    expect(childrenOf(item).map((child) => child.data.title)).toEqual(["Supplementary – appendix", "Full Text PDF"]);
  });

  it("takes a file that fails away again and goes on with the rest", async () => {
    const folder = batchFolder("batch", [{ doi: "10.1000/a", title: "Knees" }, { doi: "10.1000/b", title: "Hips" }]);
    zotero.failUploads.add("J Test_2025-03_Knees.pdf");
    const done = await saveToZotero(client, { folder, metadata, settleMs: 0 });
    expect(done.rows.map((row) => row.done)).toEqual(["failed", "created"]);
    expect(done.rows[0].error).toContain("Sending the file to Zotero");
    expect(done.written).toMatchObject({ created: 1, failed: 1, files: 1 });
    // The item is there without a PDF, its empty attachment in the trash: saving again adds the PDF.
    const [a] = byDoi("10.1000/a");
    expect(childrenOf(a.key)).toEqual([]);
    zotero.failUploads.clear();
    const again = await saveToZotero(client, { folder, metadata, settleMs: 0 });
    expect(again.rows.map((row) => [row.kind, row.done])).toEqual([["add_pdf", "attached"], ["has_pdf", "left"]]);
    expect(childrenOf(a.key)).toHaveLength(1);
  });

  it("finds a moved folder's files by their names, and says what is not a download folder", async () => {
    const folder = batchFolder("before", [{ doi: "10.1000/a", title: "Knees", supplements: ["s1.csv"] }]);
    const moved = join(root, "after");
    renameSync(folder, moved);
    const papers = papersOfFolder(moved);
    expect(papers.map((paper) => [basename(paper.pdf!), paper.supplements?.map((each) => basename(each.file))])).toEqual([["J Test_2025-03_Knees.pdf", ["s1.csv"]]]);
    expect(papers[0].pdf!.startsWith(moved)).toBe(true);
    await expect(saveToZotero(client, { folder: root })).rejects.toMatchObject({ code: "zotero_bad_request" });
    await expect(saveToZotero(client, {})).rejects.toMatchObject({ code: "zotero_bad_request" });
  });

  it("writes nothing to a Zotero before 10, and nothing when Always Allow is not chosen", async () => {
    const folder = batchFolder("batch", [{ doi: "10.1000/a", title: "Knees" }]);
    zotero.options.version = "9.0.5";
    expect((await saveToZotero(client, { folder, dryRun: true })).rows[0].kind).toBe("new");
    await expect(saveToZotero(new ZoteroClient({ url: zotero.url }), { folder, metadata })).rejects.toMatchObject({ code: "zotero_write_needs_10" });
    zotero.options.version = "10.0.9";
    zotero.options.answer = "once";
    await expect(saveToZotero(new ZoteroClient({ url: zotero.url }), { folder, collection: "新", metadata })).rejects.toMatchObject({ code: "zotero_write_once" });
    expect(zotero.items.size + zotero.collections.size).toBe(0);
  });
});
